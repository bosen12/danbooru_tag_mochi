"""查機率的合批：一個行程同時補好幾手，大家都等著模型打分時，把那一步合在一起算。

模型的權重約 80 MB，比 CPU 快取大，一手一手算等於每次都從記憶體重搬一遍；好幾個行程一起搬就塞住了。
合在一起只搬一次。補牌規則照舊是正式的 tag_completer.complete()，一手一條執行緒，但同一時間只有一條在跑：
跑到要打分就停下來交棒，所以 complete() 裡的共用快取不會互相打架，每次跑的順序也固定。

install() 會換掉 tag_completer 的兩個打分函式，只能在專門查機率的行程（replay_odds.py）裡用，伺服器不可以載入。
"""
from __future__ import annotations

import math
import threading
from collections import OrderedDict

import numpy as np

import tag_completer as tc

WIDTH = 16   # 一個行程同時補幾手
MEMORY = 64  # 記住最近幾筆分數：起手牌、空手每手都會問一次
_LAST_BATCH_H = None  # 最近一次 forward() 產出的 h_global（供 V9 Rank Head 與單筆前向同源）


def forward(m, xs, ntoks):
    """很多條長短不同的牌列一次打分。整疊一起過權重，注意力只在自己那一條裡算。算式跟 tag_completer 的一樣。"""
    global _LAST_BATCH_H
    heads, ffn, dim = m["heads"], m["ffn"], xs[0].shape[1]
    size = dim // heads
    scale = 1.0 / math.sqrt(size)
    lens = [len(x) for x in xs]
    at = np.cumsum([0, *lens])
    x = np.concatenate(xs).astype(np.float32, copy=False)
    same: dict[int, list[int]] = {}  # 一樣長的一起算注意力
    for i, n in enumerate(lens):
        same.setdefault(n, []).append(i)
    groups = [(n, np.concatenate([np.arange(at[i], at[i + 1]) for i in ids])) for n, ids in same.items()]
    for ln1_w, ln1_b, qkv_w, proj_w, ln2_w, ln2_b, w12, w3 in m["layers"]:
        qkv = tc._ln2d(x, ln1_w, ln1_b) @ qkv_w
        out = np.empty_like(x)
        for n, rows in groups:
            part = qkv[rows].reshape(-1, n, 3, heads, size)
            q, k, v = (part[:, :, j].transpose(0, 2, 1, 3) for j in range(3))
            w = np.matmul(q, k.transpose(0, 1, 3, 2)) * scale
            w -= w.max(axis=-1, keepdims=True)
            w = np.exp(w)
            w /= w.sum(axis=-1, keepdims=True)
            out[rows] = np.matmul(w, v).transpose(0, 2, 1, 3).reshape(-1, dim)
        x = x + out @ proj_w
        both = tc._ln2d(x, ln2_w, ln2_b) @ w12
        gate = both[:, :ffn]
        s = np.clip(gate, -20.0, 20.0)
        np.negative(s, out=s)
        np.exp(s, out=s)
        s += 1.0
        np.divide(gate, s, out=s)
        s *= both[:, ffn:]
        x = x + s @ w3

    first = at[:-1]
    whole = x[first]
    h_global = tc._ln2d(whole, m["out_ln_w"], m["out_ln_b"])
    logits = np.broadcast_to(m["out_bias"][None, :], (len(xs), len(m["out_bias"]))).copy()
    for s, idxs in enumerate(m["sec_indices"]):
        if len(idxs):
            sec_h = h_global if s == 5 else tc._ln2d(whole + x[first + s + 1], m["out_ln_w"], m["out_ln_b"])
            logits[:, idxs] += sec_h @ m["emb_by_sec"][s].T
    logits = tc._apply_cal_batch(logits, m, ntoks)
    _LAST_BATCH_H = h_global
    return logits


class _Hand:
    """正在補的一條：go 輪到它跑；need 是它等著要的分數；got 是算好的。"""

    def __init__(self, work):
        self.work, self.go = work, threading.Semaphore(0)
        self.need, self.got, self.got_h, self.model, self.done, self.error = [], [], [], None, False, None


class Batch:
    def __init__(self, width: int = WIDTH, memory: int = MEMORY):
        self.width, self.memory = width, memory
        self.forward = forward  # 有顯示卡時 replay_odds.py 換成 odds_gpu.Scorer
        self.seen: OrderedDict = OrderedDict()
        self.seen_h: OrderedDict = OrderedDict()
        self.back = threading.Semaphore(0)
        self.now: _Hand | None = None
        self.ready = True  # False：先只補一手，等 open() 才放其他手進來

    def install(self):
        def _single(m, ids, *a):
            res = self._ask(m, [ids], *a)
            me = self.now
            tc._THREAD_STATE.last_h = me.got_h[0] if (me is not None and me.got_h) else None
            return res[0]

        tc._forward_v4 = _single
        tc._forward_v4_batch = self._ask
        return self

    def open(self):
        self.ready = True

    def _ask(self, m, seqs, heat, rating, era, anchors, qual=4, oov=None):
        """補牌程式要分數時跑到這裡：留下要問的，交棒，等算好再接著跑。"""
        me = self.now
        me.model = m
        me.need = [(id(m), tuple(ids), heat, rating, era, anchors, qual, tuple(oov or ())) for ids in seqs]
        self.back.release()
        me.go.acquire()
        return np.stack(me.got)

    def _step(self, hand):
        """讓這一手跑到下一次要分數，或跑完。出錯要在主執行緒丟出來：只結束那條執行緒的話，少了幾手還會被當成抽完。"""
        self.now, hand.need = hand, []
        hand.go.release()
        self.back.acquire()
        if hand.error is not None:
            raise hand.error

    def _body(self, hand):
        hand.go.acquire()
        try:
            hand.work()
        except BaseException as err:
            hand.error = err
        hand.done = True
        self.back.release()

    def _score(self, live):
        global _LAST_BATCH_H
        want = {key: hand.model for hand in live for key in hand.need}
        have, have_h = {}, {}
        for key in want:
            if key in self.seen:
                have[key] = self.seen[key]
                have_h[key] = self.seen_h.get(key)
                self.seen.move_to_end(key)
                if key in self.seen_h:
                    self.seen_h.move_to_end(key)
        todo = [key for key in want if key not in have]
        for model in {id(want[key]): want[key] for key in todo}.values():
            keys = [key for key in todo if want[key] is model]
            rows, counts = [], []
            for _model, ids, heat, rating, era, anchors, qual, oov in keys:
                parts, n = tc._v4_tokens_matrix(model, list(ids), anchors, list(oov))
                rows.append(np.concatenate([tc._v4_queries(model, heat, rating, era, qual), *parts]))
                counts.append(n)
            _LAST_BATCH_H = None
            out_rows = self.forward(model, rows, counts)
            h_rows = _LAST_BATCH_H
            for idx_k, (key, row) in enumerate(zip(keys, out_rows)):
                have[key] = self.seen[key] = row.copy()
                if h_rows is not None and idx_k < len(h_rows):
                    have_h[key] = self.seen_h[key] = h_rows[idx_k].copy()
                else:
                    have_h[key] = None
        while len(self.seen) > self.memory:
            old_k, _ = self.seen.popitem(last=False)
            self.seen_h.pop(old_k, None)
        for hand in live:
            hand.got = [have[key] for key in hand.need]
            hand.got_h = [have_h.get(key) for key in hand.need]

    def run(self, works):
        """把每件工作（一條 chain）都做完。照順序放進來，一步多放一手，完成的時間才會錯開。"""
        works, live, room, more = iter(works), [], 1, True
        while True:
            while more and len(live) < min(self.width, room):
                work = next(works, None)
                if work is None:
                    more = False
                    break
                hand = _Hand(work)
                threading.Thread(target=self._body, args=(hand,), daemon=True).start()
                self._step(hand)
                if not hand.done:
                    live.append(hand)
            if not live:
                return
            self._score(live)
            for hand in live:
                self._step(hand)
            live = [hand for hand in live if not hand.done]
            room += self.ready
