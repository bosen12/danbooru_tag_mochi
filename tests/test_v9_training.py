#!/usr/bin/env python3
"""墨池 V9 訓練管線、version 7 推論相容與監控網頁單元測試（純 CPU，不需 GPU 與完整資料集）。"""
from __future__ import annotations

import json
import math
import sys
import tempfile
import threading
import unittest
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

import tag_completer as tc  # noqa: E402
import train_tag_completer_v9 as v9  # noqa: E402
import v9_train_monitor as mon  # noqa: E402

WEB_NPZ = ROOT / "web" / "tag_completer.npz"
LEX_PATH = ROOT / "web" / "lexicon.json"


def _make_v7_from_v6(
    dst: Path,
    *,
    cal_mode: str = "c2",
    wa: np.ndarray | None = None,
    wb: np.ndarray | None = None,
    rank_wg: np.ndarray | None = None,
    rank_bg: np.ndarray | None = None,
    rank_wv: np.ndarray | None = None,
    rank_c: float = 0.6,
) -> Path:
    src = np.load(WEB_NPZ, allow_pickle=False)
    out = {k: src[k] for k in src.files}
    V = len(src["tags"])
    D = int(src["emb_q"].shape[1])
    n_f = 5 if cal_mode == "c2" else 4
    out["version"] = np.int32(7)
    out["cal_cont_mode"] = np.asarray(cal_mode, dtype="U")
    out["cal_cont_wa"] = np.zeros((36, n_f), dtype=np.float32) if wa is None else wa.astype(np.float32)
    out["cal_cont_wb"] = np.zeros((36, n_f), dtype=np.float32) if wb is None else wb.astype(np.float32)
    out["cal_tag_group"] = np.zeros(V, dtype=np.int8)
    if rank_wg is not None:
        out["rank_wg"] = rank_wg.astype(np.float16)
        out["rank_bg"] = np.zeros(rank_wg.shape[1], dtype=np.float16) if rank_bg is None else rank_bg.astype(np.float16)
        out["rank_wv"] = rank_wv.astype(np.float16)
        out["rank_c"] = np.float32(rank_c)
    else:
        out["rank_wg"] = np.zeros((D, 16), dtype=np.float16)
        out["rank_bg"] = np.zeros(16, dtype=np.float16)
        out["rank_wv"] = np.zeros((D, 16), dtype=np.float16)
        out["rank_c"] = np.float32(rank_c)
    np.savez(dst, **out)
    return dst


class TestV9InferenceAndCalibration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not WEB_NPZ.is_file():
            raise unittest.SkipTest("web/tag_completer.npz not present")

    def test_v7_zero_init_bit_identical_to_v6(self):
        with tempfile.TemporaryDirectory() as td:
            # 先從現行權重剝離所有 V9 鍵構造純 v6，再從它構造零初始化 v7（確保無論線上模型是 v6 或 v7 測試皆成立）
            v6p = Path(td) / "pure_v6.npz"
            with np.load(WEB_NPZ, allow_pickle=False) as s:
                d6 = {k: s[k] for k in s.files if k not in v9._V9_OWNED_NPZ_KEYS}
            d6["version"] = np.int32(6)
            np.savez(v6p, **d6)

            v7p = _make_v7_from_v6(Path(td) / "v7_zero.npz", cal_mode="c2")
            m6 = tc._load_model(v6p)
            m7 = tc._load_model(v7p)
            self.assertIsNotNone(m7)
            self.assertEqual(m7["version"], 7)
            self.assertEqual(m7["cal_cont_mode"], "c2")
            self.assertIn("_rank_ev", m7)

            # 1. 直接比對原始 logits 位元同源（np.array_equal）
            in_idxs = [m6["tag2idx"]["1girl"], m6["tag2idx"]["rain"]]
            z6 = tc._forward_v4(m6, in_idxs, (0, 2), 0, 0, len(in_idxs), 4, [])
            z7 = tc._forward_v4(m7, in_idxs, (0, 2), 0, 0, len(in_idxs), 4, [])
            z7_cal = tc._v9_cont_cal_row(z7, m7, in_idxs, len(in_idxs), [])
            self.assertTrue(np.array_equal(z6, z7), "v7 _forward_v4 logits must be bit-identical to v6")
            self.assertTrue(np.array_equal(z6, z7_cal), "zero-init C2 must preserve logits bit-identically")

            # 2. 完整推論完全同源（chain=False & chain=True）
            for chain in (False, True):
                r6 = tc.complete(["1girl", "rain"], limit=8, chain=chain, seed=11, rating="general", model_path=v6p)
                r7 = tc.complete(["1girl", "rain"], limit=8, chain=chain, seed=11, rating="general", model_path=v7p)
                self.assertEqual(
                    [(x["tag"], x["prob"]) for x in r6["items"]],
                    [(x["tag"], x["prob"]) for x in r7["items"]],
                    f"zero-init v7 must match v6 identically (chain={chain})",
                )

    def test_v9_cont_cal_m0_and_truncation(self):
        V = 10
        m = {
            "version": 7,
            "cal_cont_mode": "c2",
            "cal_cont_wa": np.zeros((36, 5), dtype=np.float32),
            "cal_cont_wb": np.zeros((36, 5), dtype=np.float32),
            "cal_tag_group": np.zeros(V, dtype=np.int8),
        }
        # 讓第 5 欄（M_0 係數）對 wb 生效，確認 M_0 排除 in_idxs 且受截斷規則控制
        m["cal_cont_wb"][0, 4] = 1.0
        z = np.zeros(V, dtype=np.float32)  # sigmoid(0) = 0.5
        # 2 個已觀察詞 -> 未觀察 8 個 -> M_0 = 8 * 0.5 = 4.0 -> log1p(4.0)
        z_out = tc._v9_cont_cal_row(z, m, [0, 1], n_anchors=2, oov_idxs=[])
        expected = math.log1p(4.0)
        self.assertTrue(np.allclose(z_out, expected, atol=1e-5))

        # 截斷檢查：90 個 lex + 10 個 oov -> 截斷為 n_lex=80, n_oov=0
        m["cal_cont_wb"][0, 4] = 0.0
        m["cal_cont_wb"][0, 3] = 1.0  # oov 欄
        z_oov = tc._v9_cont_cal_row(z, m, list(range(90)), n_anchors=85, oov_idxs=[0, 1, 2])
        self.assertTrue(np.allclose(z_oov, 0.0, atol=1e-6), "n_lex>=80 時 n_oov 必須截斷為 0")

    def test_v9_cont_cal_torch_numpy_parity_nonzero(self):
        try:
            import torch
        except ImportError:
            self.skipTest("torch not installed in this Python")
        rng = np.random.default_rng(123)
        V = 120
        wa = rng.normal(0.0, 0.08, size=(36, 5)).astype(np.float32)
        wb = rng.normal(0.0, 0.05, size=(36, 5)).astype(np.float32)
        grp = rng.integers(0, 36, size=V, dtype=np.int8)
        zc0_np = rng.normal(-1.0, 2.0, size=V).astype(np.float32)
        # 構造 77 個 lex + 6 個 oov -> 截斷後應為 n_lex=77, n_oov=3
        cur_idxs = list(range(77))
        oov_idxs = [0, 1, 2, 3, 4, 5]
        m = {"version": 7, "cal_cont_mode": "c2", "cal_cont_wa": wa, "cal_cont_wb": wb, "cal_tag_group": grp}
        out_np = tc._v9_cont_cal_row(zc0_np, m, cur_idxs, n_anchors=5, oov_idxs=oov_idxs)

        obs_t = torch.tensor([cur_idxs + [V + o for o in oov_idxs[:3]]], dtype=torch.long)
        out_pt = v9.apply_v9_cont_cal_torch(
            torch.from_numpy(zc0_np[None, :]),
            obs_t,
            torch.tensor([5], dtype=torch.long),
            torch.tensor([72], dtype=torch.long),
            torch.tensor([3], dtype=torch.long),
            "c2",
            torch.from_numpy(wa),
            torch.from_numpy(wb),
            torch.from_numpy(grp.astype(np.int64)),
            V,
            torch,
        )[0].numpy()
        max_err = float(np.max(np.abs(out_np - out_pt)))
        self.assertLess(max_err, 1e-5, f"Torch vs NumPy C2 non-zero parity failed: max_err={max_err}")

    def test_v9_rank_head_isolated_from_probs(self):
        with tempfile.TemporaryDirectory() as td:
            m6 = tc._load_model(WEB_NPZ)
            D = m6["emb"].shape[1]
            # 取一個原本排在前 40 但不是第 1 名的詞，構造指向它的 rank 殘差
            base = tc.complete(["1girl", "rain"], limit=20, chain=False, seed=0, rating="general", model_path=WEB_NPZ)
            self.assertGreaterEqual(len(base["items"]), 10)
            target_tag = base["items"][8]["tag"]
            target_prob = base["items"][8]["prob"]
            tid = m6["tag2idx"][tc._norm(target_tag)]

            # rank_bg 全為 +2.0 -> tanh(2.0) ≈ 0.964，rank_wv[:, 0] 指向 emb[tid]
            wg = np.zeros((D, 16), dtype=np.float32)
            bg = np.full(16, 2.0, dtype=np.float32)
            wv = np.zeros((D, 16), dtype=np.float32)
            e_t = m6["emb"][tid]
            wv[:, :] = (e_t / (np.linalg.norm(e_t) + 1e-6))[:, None] * 2.0

            v7p = _make_v7_from_v6(Path(td) / "v7_rank.npz", cal_mode="c0", rank_wg=wg, rank_bg=bg, rank_wv=wv, rank_c=0.6)
            r_off = tc.complete(["1girl", "rain"], limit=20, chain=False, seed=0, rating="general", model_path=v7p, v9_rank=False)
            r_zero = tc.complete(["1girl", "rain"], limit=20, chain=False, seed=0, rating="general", model_path=v7p, v9_rank=True, v9_rank_scale=0.0)
            r_on = tc.complete(["1girl", "rain"], limit=20, chain=False, seed=0, rating="general", model_path=v7p, v9_rank=True)

            self.assertEqual([x["tag"] for x in r_off["items"]], [x["tag"] for x in r_zero["items"]])
            on_map = {x["tag"]: (idx, x["prob"]) for idx, x in enumerate(r_on["items"])}
            self.assertIn(target_tag, on_map)
            new_idx, new_prob = on_map[target_tag]
            self.assertLess(new_idx, 8, "Rank Head 應該把目標詞往上提")
            self.assertAlmostEqual(new_prob, target_prob, places=4, msg="Rank Head 絕不可修改 probs")

            # 測試第二次呼叫（命中 _fwd_memo / _fwd_h_memo）與 chain=True 皆能穩定套用 Rank Head
            r_on_2 = tc.complete(["1girl", "rain"], limit=20, chain=False, seed=0, rating="general", model_path=v7p, v9_rank=True)
            self.assertEqual(
                [(x["tag"], x["prob"]) for x in r_on["items"]],
                [(x["tag"], x["prob"]) for x in r_on_2["items"]],
                "memo 命中時 Rank Head 結果必須與首次一致",
            )
            r_ch_1 = tc.complete(["1girl", "rain"], limit=8, chain=True, seed=7, rating="general", model_path=v7p, v9_rank=True, v9_rank_full=True)
            r_ch_2 = tc.complete(["1girl", "rain"], limit=8, chain=True, seed=7, rating="general", model_path=v7p, v9_rank=True, v9_rank_full=True)
            r_ch_off_full = tc.complete(["1girl", "rain"], limit=8, chain=True, seed=7, rating="general", model_path=v7p, v9_rank=True, v9_rank_full=False)
            self.assertGreater(len(r_ch_1["items"]), 0)
            self.assertEqual([(x["tag"], x["prob"]) for x in r_ch_1["items"]], [(x["tag"], x["prob"]) for x in r_ch_2["items"]])
            self.assertGreater(len(r_ch_off_full["items"]), 0)
            # 確認 _forward_v4_memo 命中快取時也會寫入 _THREAD_STATE.last_h
            m_v7 = tc._load_model(v7p)
            tc._THREAD_STATE.last_h = None
            tc._forward_v4_memo(m_v7, [m_v7["tag2idx"]["1girl"]], (0, 2), 0, 0, 1, 4, [])
            h_first = getattr(tc._THREAD_STATE, "last_h", None)
            self.assertIsNotNone(h_first)
            tc._THREAD_STATE.last_h = None
            tc._forward_v4_memo(m_v7, [m_v7["tag2idx"]["1girl"]], (0, 2), 0, 0, 1, 4, [])
            h_hit = getattr(tc._THREAD_STATE, "last_h", None)
            self.assertIsNotNone(h_hit)
            self.assertTrue(np.array_equal(h_first, h_hit), "_forward_v4_memo 命中快取時也必須還原 _THREAD_STATE.last_h")

    def test_v9_export_roundtrip_strips_stale_keys_and_protects_web_npz(self):
        with tempfile.TemporaryDirectory() as td:
            tdp = Path(td)
            v7_with_pair = _make_v7_from_v6(tdp / "base_v7.npz", cal_mode="c2")
            # 手動塞入舊 pair 鍵，確認再匯出且 pair_res=None 時會清乾淨
            with np.load(v7_with_pair, allow_pickle=False) as s:
                d0 = {k: s[k] for k in s.files}
            d0["pair_wu"] = np.ones((8, 4), dtype=np.float16)
            np.savez(v7_with_pair, **d0)

            V = len(d0["tags"])
            cal_res = {"chosen": "c1", "wa": np.zeros((36, 4), dtype=np.float32), "wb": np.zeros((36, 4), dtype=np.float32)}
            grp = np.zeros(V, dtype=np.int8)
            # 1. 禁止覆蓋 web/tag_completer.npz
            with self.assertRaises(ValueError):
                v9.export_v7_npz(v7_with_pair, WEB_NPZ, cal_res, grp, None, None, {"test": True})

            # 2. 正常匯出並清除舊 rank_* / pair_* 鍵
            out_p = tdp / "clean_v7.npz"
            sz = v9.export_v7_npz(v7_with_pair, out_p, cal_res, grp, None, None, {"test": True})
            self.assertGreater(sz, 1.0)
            with np.load(out_p, allow_pickle=False) as res:
                self.assertEqual(int(res["version"]), 7)
                self.assertEqual(str(res["cal_cont_mode"]), "c1")
                self.assertNotIn("rank_wg", res.files)
                self.assertNotIn("pair_wu", res.files)


class TestV9TrainingHelpersAndMonitor(unittest.TestCase):
    def test_salience_weights_and_replay_classifier(self):
        lex_raw = json.loads(LEX_PATH.read_text(encoding="utf-8"))
        lex_by_tag = {it["tag"]: it for it in lex_raw["tags"]}
        lex_by_tag.update({tc._norm(it["tag"]): it for it in lex_raw["tags"]})
        tags = ["1girl", "smile", "school uniform", "classroom", "looking at viewer", "highres", "white border", "sex"]
        raw_prior = np.array([0.8, 0.4, 0.05, 0.02, 0.5, 0.85, 0.08, 0.06], dtype=np.float32)
        w = v9.build_salience_weights(tags, lex_by_tag, raw_prior)
        self.assertAlmostEqual(float(w[0]), 0.65, places=5)  # 1girl filler
        self.assertAlmostEqual(float(w[1]), 0.65, places=5)  # smile filler
        self.assertAlmostEqual(float(w[3]), 1.40, places=5)  # classroom place
        self.assertAlmostEqual(float(w[5]), 0.0, places=5)   # highres quality boost excluded
        self.assertAlmostEqual(float(w[6]), 0.0, places=5)   # white border excluded
        self.assertAlmostEqual(float(w[7]), 1.40, places=5)  # sex main action

        self.assertEqual(v9.classify_replay_draft(["1girl", "smile", "rain"], ["smile", "rain"], lex_by_tag), "compatible")
        self.assertEqual(v9.classify_replay_draft(["1girl"], ["smile", "rain"], lex_by_tag), "noisy")
        self.assertEqual(v9.classify_replay_draft(["1girl", "classroom"], ["bedroom"], lex_by_tag), "diverged")

    def test_v9_livelog_keep_preserves_stage1(self):
        with tempfile.TemporaryDirectory() as td:
            ld = Path(td) / "live"
            rid = "v9-test-keep"
            # 模擬 Stage 1 寫入 status / metrics / epochs
            s1 = v9.v8.LiveLog(ld, rid)
            s1.update(state="done", phase="Stage 1 完成", split={"train": 100, "cal": 20, "test": 10}, hyper={"dim": 512})
            s1.append("metrics.jsonl", {"global_step": 1, "loss_total": 70.0})
            s1.append("epochs.jsonl", {"epoch": 1, "train_loss": 70.0})
            s1.close()

            # Stage 2 以 keep=True 接續
            s2 = v9.V9LiveLog(ld, rid, keep=True)
            s2.update(state="calibrating", phase="Stage 1.5")
            s2.append("stage2_metrics.jsonl", {"stage": "2A", "step": 1, "loss": 3.5})
            s2.close()

            st = json.loads((ld / rid / "status.json").read_text(encoding="utf-8"))
            self.assertEqual(st["split"]["train"], 100)
            self.assertEqual(st["hyper"]["dim"], 512)
            self.assertEqual(st["state"], "calibrating")
            self.assertTrue((ld / rid / "metrics.jsonl").read_text(encoding="utf-8").strip())
            self.assertTrue((ld / rid / "epochs.jsonl").read_text(encoding="utf-8").strip())
            self.assertTrue((ld / rid / "stage2_metrics.jsonl").read_text(encoding="utf-8").strip())

    def test_v9_monitor_http_api(self):
        with tempfile.TemporaryDirectory() as td:
            ld = Path(td) / "v9_live"
            rid = "v9-mon-test"
            live = v9.V9LiveLog(ld, rid)
            live.update(
                state="done",
                phase="V9 完成",
                arch_version=7,
                stages={"prep": "done", "stage1": "skipped", "cal": "done", "stage2a": "done", "stage2b": "done", "export": "done"},
                v9_cal_chosen="c2",
                v9_cal={"c0": {"overall_nll": 50.0, "buckets": {"empty": {"n": 10, "nll": 40.0, "mass": 1.0}}},
                        "c1": {"overall_nll": 49.5, "buckets": {"empty": {"n": 10, "nll": 39.5, "mass": 1.0}}},
                        "c2": {"overall_nll": 49.2, "buckets": {"empty": {"n": 10, "nll": 39.2, "mass": 1.0}}}},
                v9_gates={"npz_under_32mib": {"pass": True, "val": 21.0, "target": "≤ 32 MiB"}},
            )
            live.append("stage2_metrics.jsonl", {"stage": "2A", "step": 10, "total_steps": 10, "loss": 3.2, "skel_top10_before": 0.4, "skel_top10_after": 0.5})
            live.append("rank_samples.jsonl", {"step": 10, "image_id": 12345, "alpha": 0.24, "anchors": [], "drafts": [], "before": [], "after": []})
            live.close()

            store = mon.Store(ld)
            httpd = ThreadingHTTPServer(("127.0.0.1", 0), mon.make_handler(store))
            port = httpd.server_address[1]
            th = threading.Thread(target=httpd.serve_forever, daemon=True)
            th.start()
            try:
                base = f"http://127.0.0.1:{port}"
                html = urllib.request.urlopen(base + "/").read().decode("utf-8")
                self.assertIn("墨池 V9", html)
                self.assertIn("Stage 2A 排序前後透視", html)

                hz = json.loads(urllib.request.urlopen(base + "/healthz").read().decode("utf-8"))
                self.assertTrue(hz["ok"])

                st = json.loads(urllib.request.urlopen(base + "/api/state").read().decode("utf-8"))
                self.assertEqual(st["run_id"], rid)
                self.assertEqual(len(st["stage2_metrics"]), 1)
                self.assertEqual(len(st["rank_sample_index"]), 1)

                rk = json.loads(urllib.request.urlopen(base + "/api/rank_sample?i=0").read().decode("utf-8"))
                self.assertEqual(rk["image_id"], 12345)

                # 不合法查詢參數應回 400、不合法 run 名稱（含 Windows 磁碟代號）應被拒絕
                for bad_url in (base + "/api/state?samples=abc", base + "/api/sample?i=abc", base + "/api/rank_sample?i=xyz"):
                    with self.assertRaises(urllib.error.HTTPError) as ctx:
                        urllib.request.urlopen(bad_url)
                    self.assertEqual(ctx.exception.code, 400)
                self.assertIsNone(store.resolve("C:foo"))
                self.assertIsNone(store.resolve("..\\evil"))
            finally:
                httpd.shutdown()
                httpd.server_close()


if __name__ == "__main__":
    unittest.main()
