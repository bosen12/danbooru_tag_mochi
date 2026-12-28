"""Portable release checks. Python standard library and Node 22.15+; no downloads or real ComfyUI.

Browser checks (they load Playwright) run when Playwright is installed and are skipped otherwise;
Python checks that import NumPy (or scene_plan) are skipped the same way when NumPy is missing.
--playwright runs only those (the CI job that installs Chromium); --browser adds the longer UI suite."""
from __future__ import annotations

import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

for stream in (sys.stdout, sys.stderr):
    if hasattr(stream, "reconfigure"):
        stream.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parents[1]
standalone = (ROOT / "tests/test_i18n.mjs").exists()
checks = [
    ("test_engine_release.mjs", "test_mochi_engine.mjs"), ("test_i18n.mjs", "test_web6_i18n.mjs"),
    ("test_ux.mjs", "test_web6_ux.mjs"),
    ("test_gen_completion.py", "test_gen_completion.py"),
    ("test_supplement.mjs", "test_supplement.mjs"),
    ("test_fetch_lora_manager.py", "test_fetch_lora_manager.py"), ("test_setup_tasks.py", "test_setup_tasks.py"),
    ("test_tag_stats.py", "test_tag_stats.py"),
    ("test_image_parse.py", "test_image_parse.py"),
    ("test_fetch_card_art.py", "test_fetch_card_art.py"), ("test_fetch_upscale.py", "test_fetch_upscale.py"),
    ("test_fetch_pose.py", "test_fetch_pose.py"), ("test_fetch_face.py", "test_fetch_face.py"),
    ("test_fetch_tagger.py", "test_fetch_tagger.py"),
    ("test_server.py", "test_server.py"),
    ("test_discord_routes.py", "test_discord_routes.py"),
    ("test_negative_prompts.py", "test_negative_prompts.py"),
    ("test_card_groups.py", "test_card_groups.py"),
    ("test_data_import.py", "test_data_import.py"),
    ("test_card_groups_engine.mjs", "test_card_groups_engine.mjs"),
    ("test_slot_subs.mjs", "test_slot_subs.mjs"),
    ("test_slot_subs_browser.mjs", "test_slot_subs_browser.mjs"),
    ("test_character_groups.mjs", "test_character_groups.mjs"),
    ("test_motion_runtime.mjs", "test_motion_runtime.mjs"),
    ("test_batch.mjs", "test_web6_batch.mjs"),
    ("test_wall_trim.mjs", "test_wall_trim.mjs"),
    ("test_card_groups_client.mjs", "test_card_groups_client.mjs"),
    ("test_copy_text.mjs", "test_copy_text.mjs"),
    ("test_draw_pool_ready.mjs", "test_draw_pool_ready.mjs"),
    ("test_parse_race.mjs", "test_parse_race.mjs"),
    ("test_prerender_handoff.mjs", "test_prerender_handoff.mjs"),
    ("test_custom_cards.py", "test_custom_cards.py"),
    ("test_era_mix_rating_free.mjs", "test_era_mix_rating_free.mjs"),
    ("test_tab_sync.mjs", "test_tab_sync.mjs"),
    ("test_card_search.mjs", "test_card_search.mjs"),
    ("test_tagmap_view.mjs", "test_tagmap_view.mjs"),
    ("test_skel_random.mjs", "test_skel_random.mjs"),
    ("test_hires_stop_browser.mjs", "test_hires_stop_browser.mjs"),
    ("test_ai_reference.mjs", "test_ai_reference.mjs"),
    ("test_grok_polish_browser.mjs", "test_grok_polish_browser.mjs"),
    ("test_astra5_a_browser.mjs", "test_astra5_a_browser.mjs"),
    ("test_astra5_b_browser.mjs", "test_astra5_b_browser.mjs"),
    ("test_astra6_a_browser.mjs", "test_astra6_a_browser.mjs"),
    ("test_astra6_b_browser.mjs", "test_astra6_b_browser.mjs"),
    ("test_astra6_c.py", "test_astra6_c.py"),
    ("test_odds_gpu.py", "test_odds_gpu.py"),
    ("test_motion_transitions_browser.mjs", "test_motion_transitions_browser.mjs"),
    ("test_hand_reflow_browser.mjs", "test_hand_reflow_browser.mjs"),
    ("test_fav_chars_browser.mjs", "test_fav_chars_browser.mjs"),
    ("test_mcp.mjs", "test_mochi_mcp.mjs"),
    ("test_mobile_bridge.mjs", "test_mobile_bridge.mjs"),
    ("test_fav_chars_sync.mjs", "test_fav_chars_sync.mjs"),
    ("test_assistant.py", "test_assistant.py"),
    ("test_assistant_tools.mjs", "test_assistant_tools.mjs"),
    ("test_round6_storage.py", "test_round6_storage.py"),
    ("test_round6_mcp.mjs", "test_round6_mcp.mjs"),
    ("test_gen_log_cap.py", "test_gen_log_cap.py"),
    ("test_gen_log_bytag_rating.py", "test_gen_log_bytag_rating.py"),
    # V7.3 避開重複：hand-memory.js 單元、真瀏覽器（記憶＋面板＋疊印台請求）、核心扣分（沒有補牌模型時那幾項 skip）。
    ("test_hand_memory.mjs", "test_hand_memory.mjs"),
    ("test_v73_browser.mjs", "test_v73_browser.mjs"),
    ("test_v73_variety.py", "test_v73_variety.py"),
    ("test_v8_inference.py", "test_v8_inference.py"),
    ("test_launchers.py", "test_mochi_launchers.py"), ("test_smoke.py", "test_mochi_smoke.py"),
    ("test_lexicon_rebuild.py", "test_lexicon_rebuild.py"),
    ("test_ink_intro_browser.mjs", "test_ink_intro_browser.mjs"),
    ("test_build_desktop.py", "test_build_desktop.py"),
]
# AI補牌的核心：真模型，三支合起來要好幾分鐘。GitHub 上各自一關（test.yml 的 smart-fill），平常不拖慢這裡。
SMART_FILL = ["test_tag_completer.py", "test_fill_replay.py", "test_v72_variety.py"]
if "--smart-fill" in sys.argv:
    checks = [(f, f) for f in SMART_FILL if f in sys.argv or not any(a in SMART_FILL for a in sys.argv)]
if "--full" in sys.argv:
    # test_engine.mjs split into parallel shards (about 7 minutes instead of 28).
    checks.append(("test_engine_shards.mjs", "test_engine_shards.mjs"))
if "--browser" in sys.argv:
    checks.append(("test_i18n_browser.mjs", "test_web6_i18n_browser.mjs"))
    checks.append(("test_setup_browser.mjs", "test_mochi_setup_browser.mjs"))
    checks.append(("test_warm_browser.mjs", "test_mochi_warm_browser.mjs"))
    checks.append(("test_ux_browser.mjs", "test_web6_ux_browser.mjs"))
    checks.append(("test_pool_state_browser.mjs", "test_web6_pool_state_browser.mjs"))
    checks.append(("test_replay_browser.mjs", "test_replay_browser.mjs"))
    checks.append(("test_small_fixes_browser.mjs", "test_web6_small_fixes_browser.mjs"))
    checks.append(("test_flight_browser.mjs", "test_web6_flight_browser.mjs"))
    checks.append(("test_motion_details_browser.mjs", "test_web6_motion_details_browser.mjs"))
    checks.append(("test_shared_interactions_browser.mjs", "test_web6_shared_interactions_browser.mjs"))
    checks.append(("test_collection_interactions_browser.mjs", "test_web6_collection_interactions_browser.mjs"))
    checks.append(("test_deep_ux_browser.mjs", "test_web6_deep_ux_browser.mjs"))
    checks.append(("test_discord_routes_browser.mjs", "test_web6_discord_routes_browser.mjs"))
    checks.append(("test_custom_cards_browser.mjs", "test_web6_custom_cards_browser.mjs"))
    checks.append(("test_assistant_browser.mjs", "test_web6_assistant_browser.mjs"))
    checks.append(("test_round6_album.mjs", "test_round6_album.mjs"))
    checks.append(("test_round6_ui.mjs", "test_web6_round6_ui.mjs"))
    checks.append(("test_go_float_scroll_browser.mjs", "test_go_float_scroll_browser.mjs"))
    checks.append(("test_ai_polish_chat.mjs", "test_ai_polish_chat.mjs"))
    checks.append(("test_ai_sol_ui.mjs", "test_ai_sol_ui.mjs"))
    checks.append(("test_ai_found_float.mjs", "test_ai_found_float.mjs"))
    checks.append(("test_ai_polish_grok.mjs", "test_ai_polish_grok.mjs"))
    checks.append(("test_perf_browser.mjs", "test_web6_perf_browser.mjs"))
    checks.append(("test_pwa_browser.mjs", "test_web6_pwa_browser.mjs"))
    checks.append(("test_theme_browser.mjs", "test_web6_theme_browser.mjs"))
node = shutil.which("node")
# 有幾支測試用 node:module 的 registerHooks（22.15 才有）：版本太舊就先講，不要跑到一半才冒 SyntaxError。
if not node or subprocess.run([node, "-e", "process.exit(require('node:module').registerHooks ? 0 : 1)"]).returncode:
    sys.exit("Node.js 22.15+ is required to run the development tests")
stage = Path(tempfile.mkdtemp(prefix="mochi-checks-"))
env = {**os.environ, "PYTHONUTF8": "1", "APP_CONFIG": str(stage / "config.json"), "APP_SETTINGS": str(stage / "settings.json")}
# 整支抽幾千張的引擎測試：詞庫 8179 字之後，GitHub 的 Windows 機器跑引擎 release 超過 600 秒。
# test_v73_variety：真模型連抽，單獨跑就要 11 分鐘。
SLOW = {"test_engine_shards.mjs", "test_engine_release.mjs", "test_v73_variety.py", "test_tag_completer.py", "test_fill_replay.py", "test_v72_variety.py"}


def needs_browser(file: Path) -> bool:
    """要開真的瀏覽器的測試：程式裡載入 'playwright' 這個模組（只在註解提到的不算）。"""
    try:
        text = file.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return False
    return bool(re.search(r"""['"]playwright['"]""", text))


def needs_numpy(file: Path) -> bool:
    """Python 測試直接 import numpy、scene_plan 或 tag_completer（都要 numpy）。"""
    if file.suffix != ".py":
        return False
    try:
        text = file.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return False
    return bool(re.search(r"^\s*(?:import|from)\s+(?:numpy|scene_plan|tag_completer)\b", text, re.M))


def has_numpy() -> bool:
    try:
        return subprocess.run([sys.executable, "-c", "import numpy"], capture_output=True, timeout=60).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def has_playwright() -> bool:
    if os.environ.get("PLAYWRIGHT_MODULE"):
        return True
    if (Path.home() / ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright").exists():
        return True
    try:
        return subprocess.run([node, "-e", "require.resolve('playwright')"], cwd=ROOT, capture_output=True, timeout=60).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


# 畫面測試要 Playwright（npm install playwright、npx playwright install chromium）。沒裝就略過、照樣算過：
# 只要 Python 和 Node 就能跑這套。GitHub CI 的一般關卡（Windows、macOS、Linux）沒裝，這些測試在裝了瀏覽器的
# 那一關用 --playwright 跑（只跑要瀏覽器的）。以前沒裝也照跑，每次都「Install Playwright」失敗，CI 一直是紅的。
only_browser = "--playwright" in sys.argv
browser_ok = has_playwright()
if only_browser and not browser_ok:
    sys.exit("--playwright needs Playwright: npm install --no-save playwright, then npx playwright install chromium")
# 補牌核心（scene_plan）要 NumPy。只裝 Python 標準庫的機器跟 Playwright 一樣略過，不算失敗。
numpy_ok = None
failed = []
skipped = []
ran = 0
for target, source in checks:
    file = ROOT / ("tests" if standalone else "scripts") / (target if standalone else source)
    browser = needs_browser(file)
    if only_browser and not browser:
        continue
    if browser and not browser_ok:
        skipped.append(target)
        print(f"SKIP {target} (needs Playwright)", flush=True)
        continue
    if needs_numpy(file):
        if numpy_ok is None:
            numpy_ok = has_numpy()
        if not numpy_ok:
            skipped.append(target)
            print(f"SKIP {target} (needs NumPy)", flush=True)
            continue
    ran += 1
    command = [node if file.suffix == ".mjs" else sys.executable, str(file)]
    try:
        result = subprocess.run(command, cwd=ROOT, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=1800 if target in SLOW else 600)
        print(("PASS " if result.returncode == 0 else "FAIL ") + target, flush=True)
        if result.returncode:
            failed.append(target)
            print(result.stdout + result.stderr)
    except subprocess.TimeoutExpired:
        failed.append(target)
        print("FAIL " + target + " (timed out)", flush=True)
print(f"{ran-len(failed)}/{ran} checks passed" + (f", {len(skipped)} skipped (no Playwright or NumPy)" if skipped else ""), flush=True)
sys.exit(1 if failed else 0)
