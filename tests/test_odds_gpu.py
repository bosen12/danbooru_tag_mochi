"""查機率用顯示卡加速（scripts/odds_gpu.py、server.py 的 odds_gpu）：偵測、小幫手、接手、退回 CPU。

不需要真的顯示卡：顯示卡和 PyTorch 都是假的。有真的 PyTorch 和顯示卡時，用那個 Python 跑 scripts/odds_gpu.py 會跟 CPU 對分數。
"""
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import ModuleType, SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "scripts"), str(ROOT)]
sys.dont_write_bytecode = True

import numpy as np  # noqa: E402

import odds_gpu  # noqa: E402
import server  # noqa: E402

XS, NT = [np.zeros((6, 4), np.float32)], [0]


def address():
    return os.path.join(r"\\.\pipe" if os.name == "nt" else tempfile.gettempdir(), f"mochi-test-{os.getpid()}-{time.monotonic_ns()}")


def fake_torch(cards, hip=None):
    """cards：[(名稱, 顯存 GB)]。"""
    torch = ModuleType("torch")
    torch.set_num_threads = lambda n: None
    torch.device = lambda kind, i=0: f"{kind}:{i}"
    torch.version = SimpleNamespace(hip=hip)
    torch.cuda = SimpleNamespace(
        is_available=lambda: bool(cards), device_count=lambda: len(cards), get_device_name=lambda i: cards[i][0],
        get_device_properties=lambda i: SimpleNamespace(total_memory=cards[i][1] << 30))
    return torch


def engine_python(root):
    return server.engine_host.python_candidates(root)[2]


class DetectTest(unittest.TestCase):
    def look(self, torch, directml=None):
        with patch.dict(sys.modules, {"torch": torch, "torch_directml": directml}):
            return odds_gpu.device()[1:]

    def test_nvidia(self):
        self.assertEqual(self.look(fake_torch([("NVIDIA GeForce RTX 5070 Ti", 16)])), ("cuda:0", "NVIDIA GeForce RTX 5070 Ti", "cuda"))

    def test_amd_rocm_skips_the_built_in_graphics(self):
        torch = fake_torch([("AMD Radeon(TM) Graphics", 2), ("AMD Radeon RX 9070 XT", 16)], hip="7.2.1")
        self.assertEqual(self.look(torch), ("cuda:1", "AMD Radeon RX 9070 XT", "rocm"))

    def test_amd_directml(self):
        dml = ModuleType("torch_directml")
        dml.is_available, dml.default_device, dml.device = (lambda: True), (lambda: 0), (lambda i: f"dml:{i}")
        dml.device_name = lambda i: "AMD Radeon RX 6700 XT\0"
        self.assertEqual(self.look(fake_torch([]), dml), ("dml:0", "AMD Radeon RX 6700 XT", "directml"))
        dml.is_available = lambda: False
        self.assertRaises(RuntimeError, self.look, fake_torch([]), dml)

    def test_no_card_or_no_torch(self):
        self.assertRaises(RuntimeError, self.look, fake_torch([]))
        self.assertRaises(ImportError, self.look, None)


class ScorerTest(unittest.TestCase):
    def scorer(self, gpu, cpu_takes=0.0):
        """回 (scorer, 記錄)。CPU 一律回 1；gpu(第幾次) 回小幫手算出來的數字。"""
        log, calls = [], {"n": 0}

        def cpu(m, xs, nt):
            log.append("cpu")
            time.sleep(cpu_takes)
            return np.ones((1, 3), np.float32)

        def ask(conn, xs, nt):
            calls["n"] += 1
            log.append("gpu")
            return np.full((1, 3), gpu(calls["n"]), np.float32)

        p = patch.object(odds_gpu, "ask", ask)
        p.start()
        self.addCleanup(p.stop)
        s = odds_gpu.Scorer(cpu, lambda: SimpleNamespace(close=lambda: log.append("closed")), lambda: log.append("on"))
        s.linker.join(5)
        return s, log

    def run_it(self, s, times):
        return [round(float(s(None, XS, NT)[0, 0]), 3) for _ in range(times)]

    def test_takes_over_after_one_check(self):
        s, log = self.scorer(lambda n: 1.00001, cpu_takes=0.01)
        self.assertEqual(self.run_it(s, 20), [1] * 20)
        self.assertEqual(log, ["gpu", "cpu", "on", *["gpu"] * 19])

    def test_wrong_scores_never_take_over(self):
        for bad in (1.1, float("nan")):
            s, log = self.scorer(lambda n: bad)
            self.assertEqual(self.run_it(s, 3), [1] * 3)
            self.assertEqual(log, ["gpu", "cpu", "closed", "cpu", "cpu"])

    def test_error_goes_back_to_cpu(self):
        def boom(n):
            if n == 3:
                raise EOFError
            return 1

        s, log = self.scorer(boom, cpu_takes=0.01)
        self.assertEqual(self.run_it(s, 5), [1] * 5)
        self.assertEqual(log, ["gpu", "cpu", "on", "gpu", "gpu", "closed", "cpu", "cpu", "cpu"])

    def test_busy_card_goes_back_to_cpu(self):
        s, log = self.scorer(lambda n: time.sleep(0.02) or 1)
        self.run_it(s, odds_gpu.LOOK + 4)
        self.assertEqual(log[3:], ["gpu"] * odds_gpu.LOOK + ["closed"] + ["cpu"] * 3)

    def test_no_helper_stays_on_cpu(self):
        def nobody():
            raise FileNotFoundError

        with patch.object(odds_gpu, "JOIN", 0.3):
            s = odds_gpu.Scorer(lambda *a: XS[0], nobody)
            self.assertIs(s(None, XS, NT), XS[0])
            s.linker.join(5)
        self.assertFalse(s.linker.is_alive())
        self.assertIs(s(None, XS, NT), XS[0])


class HelperTest(unittest.TestCase):
    """小幫手那一邊：真的連線，分數是假的（每一條的總和、有幾個 token）。"""

    def test_answers_everyone_in_one_go_and_leaves_when_idle(self):
        sizes = []

        def score(xs, ntoks):
            sizes.append(len(xs))
            if ntoks[0] == 99:
                raise RuntimeError("out of memory")
            time.sleep(0.05)
            return np.array([[x.sum(), n] for x, n in zip(xs, ntoks)], np.float32)

        name, wrong = address(), []
        with odds_gpu.Listener(name) as listener:
            helper = threading.Thread(target=odds_gpu.serve, args=(listener, score, 4, 0.4), daemon=True)
            helper.start()

            def worker(k):
                with odds_gpu.Client(name) as conn:
                    for turn in range(6):
                        xs = [np.full((3 + k + j, 4), turn + j, np.float32) for j in range(k + 1)]
                        got = odds_gpu.ask(conn, xs, [k] * len(xs))
                        if got.tolist() != [[float(x.sum()), k] for x in xs]:
                            wrong.append((k, turn))

            crew = [threading.Thread(target=worker, args=(k,)) for k in range(5)]
            [t.start() for t in crew]
            [t.join(20) for t in crew]
            self.assertEqual(wrong, [])
            self.assertEqual(sum(sizes), 6 * 15)
            self.assertLess(len(sizes), 6 * 5, "waiting requests are scored together")
            with odds_gpu.Client(name) as conn:
                self.assertRaises(RuntimeError, odds_gpu.ask, conn, XS, [99])  # 顯存不夠：這次算不出來，小幫手還活著
                self.assertEqual(odds_gpu.ask(conn, XS, [1]).tolist(), [[0, 1]])
                helper.join(0.8)
                self.assertTrue(helper.is_alive(), "stays while somebody is connected")
            helper.join(5)
            self.assertFalse(helper.is_alive())

    def test_without_torch_it_says_no(self):
        code = "import sys; sys.modules['torch'] = None; sys.path.insert(0, 'scripts'); import odds_gpu; odds_gpu.main()"
        out = subprocess.run([sys.executable, "-B", "-c", code], cwd=ROOT, capture_output=True, timeout=60)
        self.assertNotEqual(out.returncode, 0)
        self.assertEqual(out.stdout, b"")


class ServerTest(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.home = Path(home.name)
        engine = SimpleNamespace(runtime=lambda: None, _saved=lambda: {})
        state = {"proc": None, "address": "", "card": "", "bad": set(), "busy": False}
        for p in (patch.dict(server._ODDS_GPU, state), patch.object(server, "ODDS_GPU", True), patch.object(server, "ENGINE", engine), patch.object(server, "_ckpt_dir", ""),
                  patch.object(server, "ODDS_GPU_STATE", self.home / "data" / "odds_gpu.json"), patch.object(server, "comfy_root_dir", return_value=None)):
            p.start()
            self.addCleanup(p.stop)

    def helper(self, code):
        """小幫手換成這段程式；回 (開過的 Python, 開好後的狀態)。"""
        real, used = subprocess.Popen, []

        def spawn(cmd, **kw):
            used.append(cmd[0])
            proc = real([sys.executable, "-c", code[len(used) - 1] if isinstance(code, list) else code], **kw)
            self.addCleanup(lambda: (proc.kill(), proc.wait(), proc.stdin.close(), proc.stdout.close()))
            return proc

        with patch.object(server.subprocess, "Popen", spawn):
            server._odds_gpu_start("x")
        return used

    READY = "print('{\"name\": \"AMD Radeon RX 9070 XT\"}', flush=True); input()"

    def test_starts_once_in_the_background(self):
        with patch.object(server.threading, "Thread") as thread, patch.object(server, "_odds_gpu_free", return_value=True) as free:
            self.assertEqual(server.odds_gpu(50), ("", False))
            free.assert_not_called()  # 補幾手而已，不必問
            free.return_value = False
            self.assertEqual(server.odds_gpu(800), ("", False))
            thread.assert_not_called()
            free.return_value = True
            name, ready = server.odds_gpu(800)
            self.assertTrue(name and not ready)
            self.assertEqual(server.odds_gpu(800), (name, False))
            thread.assert_called_once()
            server._ODDS_GPU.update(busy=False, card="Card", proc=SimpleNamespace(poll=lambda: None))
            self.assertEqual(server.odds_gpu(200), (name, True))
            server._ODDS_GPU["proc"] = SimpleNamespace(poll=lambda: 0)  # 閒太久自己結束了：再開一個
            again, ready = server.odds_gpu(200)
            self.assertTrue(again != name and not ready)
            with patch.object(server, "ODDS_GPU", False):
                self.assertEqual(server.odds_gpu(800), ("", False))

    def test_tries_each_python_until_one_works(self):
        with patch.object(server, "_odds_gpu_pythons", return_value=["a", "b", "c"]):
            self.assertEqual(self.helper(["raise SystemExit(1)", self.READY]), ["a", "b"])
            self.assertEqual((server._ODDS_GPU["card"], server._ODDS_GPU["bad"], server._ODDS_GPU["busy"]), ("AMD Radeon RX 9070 XT", {"a"}, False))
            self.assertEqual(json.loads(server.ODDS_GPU_STATE.read_text(encoding="utf-8")), {"python": "b"})
            self.assertEqual(self.helper(self.READY), ["b"])  # 壞的不再試

    def test_no_room_now_is_not_broken_for_good(self):
        with patch.object(server, "_odds_gpu_pythons", return_value=["a"]):
            self.helper("raise SystemExit(4)")
            self.assertEqual((server._ODDS_GPU["card"], server._ODDS_GPU["bad"]), ("", set()))

    def test_finds_comfyui_while_it_is_closed(self):
        """ComfyUI 沒開：從模型資料夾的設定找到它的 Python；找到過一次的記著，設定拿掉也還在。"""
        python = server.engine_host.python_candidates(self.home / "ComfyUI")[2]
        python.parent.mkdir(parents=True)
        python.touch()
        with patch.object(server, "_ckpt_dir", str(self.home / "ComfyUI" / "models" / "checkpoints")):
            self.assertEqual(server._odds_gpu_pythons(), [str(python), sys.executable])
        self.assertEqual(server._odds_gpu_pythons(), [sys.executable])
        server.ODDS_GPU_STATE.parent.mkdir()
        server.ODDS_GPU_STATE.write_text(json.dumps({"python": str(python)}), encoding="utf-8")
        self.assertEqual(server._odds_gpu_pythons(), [str(python), sys.executable])
        for bad in ("[broken", "[]", '{"python": 1}', '{"python": "/nowhere/python"}'):
            server.ODDS_GPU_STATE.write_text(bad, encoding="utf-8")
            self.assertEqual(server._odds_gpu_pythons(), [sys.executable], bad)

    def test_leaves_a_busy_card_alone(self):
        free = dict(vram_free=9 << 30, torch_vram_free=1 << 30)
        for knock, queue, card, want in (
                ("refused", None, None, True), ("silent", None, None, False),
                ("up", {}, free, True), ("up", {"queue_running": [1]}, free, False), ("up", {"queue_pending": [1]}, free, False),
                ("up", {}, dict(vram_free=5 << 30, torch_vram_free=4 << 30), False), ("up", OSError(), free, False)):
            def api(_method, path, **_kw):
                if isinstance(queue, Exception):
                    raise queue
                return queue if path == "/queue" else {"devices": [card]}

            with self.subTest(knock=knock, queue=queue, card=card), patch.object(server, "comfy_base", return_value="http://127.0.0.1:1"), \
                    patch.object(server.engine_host, "_knock", return_value=knock), patch.object(server, "api", api):
                self.assertEqual(server._odds_gpu_free(), want)
        with patch.object(server, "comfy_base", return_value="http://192.0.2.1:8188"), patch.object(server, "api", side_effect=AssertionError):
            self.assertTrue(server._odds_gpu_free())  # ComfyUI 在別台電腦：這台的顯示卡沒有人在用

    @unittest.skipUnless(server.tag_completer.MODEL_PATH.is_file(), "沒有補牌模型")
    def test_real_hands_through_a_helper_that_dies_halfway(self):
        """真的補牌、真的小幫手程式，只有「顯示卡」是 CPU 假扮的，算到一半斷線：一手不缺、不重複，每一手跟平常一模一樣。"""
        request = dict(runs=[{"tags": ["1girl", "rain"], "rounds": 3, "chains": 8, "from": 0, "avoid": True}], rating="general", heat="tease", mode="balanced", seed=7, exclude=[])
        code = """import sys, os; sys.path[:0] = ['scripts', '.']
import numpy as np, odds_batch, odds_gpu, tag_completer as tc
left = [12]
class Fake:
    name, kind = 'Fake', 'cuda'
    def __init__(self, m): self.m = m
    def __call__(self, xs, ntoks):
        left[0] -= 1
        if left[0] < 0: os._exit(9)
        z = odds_batch.forward(self.m, xs, ntoks)
        if 'rank_wg' in self.m and odds_batch._LAST_BATCH_H is not None:
            return np.concatenate([z, odds_batch._LAST_BATCH_H], axis=1)
        return z
odds_gpu.Gpu = Fake
odds_gpu.main(sys.argv[1])"""
        name = address()
        fake_env = {**os.environ, "OPENBLAS_NUM_THREADS": "4", "OMP_NUM_THREADS": "4"}
        proc = subprocess.Popen([sys.executable, "-B", "-c", code, name], cwd=ROOT, env=fake_env, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self.addCleanup(lambda: (proc.kill(), proc.wait(), proc.stdin.close(), proc.stdout.close()))
        self.assertEqual(json.loads(proc.stdout.readline()), {"name": "Fake", "kind": "cuda"})
        server._ODDS_GPU["card"] = "Fake"
        rows = []
        for got in ((name, True), ("", False)):
            with patch.object(server, "odds_gpu", return_value=got), patch.object(odds_gpu, "JOIN", 1):
                rows.append([json.loads(x) for x in server.odds_lines(request, lambda: False)])
        self.assertEqual(proc.wait(10), 9, "the helper was used, then died")
        self.assertIn({"gpu": "Fake"}, rows[0])
        hands = [[x for x in r if isinstance(x, list)] for r in rows]
        self.assertEqual([len(h) for h in hands], [24, 24])
        self.assertEqual(sorted(hands[0]), sorted(hands[1]))
        self.assertEqual([r[-1] for r in rows], [{"done": True}] * 2)

    def test_the_helper_leaves_with_mochi(self):
        """墨池關了（stdin 斷掉），小幫手跟著結束，不留在背景占顯存。"""
        code = """import sys, time; sys.path[:0] = ['scripts', '.']
import odds_gpu
odds_gpu.device = lambda: time.sleep(60)
odds_gpu.main('x')"""
        proc = subprocess.Popen([sys.executable, "-B", "-c", code], cwd=ROOT, stdin=subprocess.PIPE)
        self.addCleanup(lambda: (proc.kill(), proc.wait()))
        proc.stdin.close()
        self.assertEqual(proc.wait(20), 0)


if __name__ == "__main__":
    unittest.main()
