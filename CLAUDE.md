# danbooru_tag_mochi（墨池 Mochi）

這個 repo 是從 **`../danbooru_tag_random`** 的 `web6/` 同步出來的開源版。

## 改程式要改上游，不要在這邊改

`web/`、`server.py` 與其他 Python 模組、`scripts/`、`tests/` 都由上游的
`scripts/sync_mochi.py` 產生，在這邊直接改，下次同步就會被蓋掉。

1. 到 `../danbooru_tag_random` 改（前端是 `web6/`，共用檔是 `web/`）。
2. 那邊跑 `python scripts/sync_mochi.py`。
3. 回這邊跑 `python tests/run.py`，有介面改動再跑 `python tests/run.py --browser`；完整引擎回歸用 `--full`。檢查 `git diff` 後依使用者授權 commit、push。

對應：上游 `web6/X` 與 web6 會載入的 `web/X` → 這邊的 `web/X`（伺服器本來就先找 web6 再找 web，合成一個資料夾後路徑不變）。
這邊不一樣的字樣（`start.bat`、預設埠 8796、卡面 Release 網址、影片裡的 clone 網址）寫在上游腳本的 `REWRITES`。

## 詞庫

`web/lexicon.json` 不手改：原料 `web/lexicon_parts/`、`scripts/merge_lexicon.py` 一夥、`scripts/characters.json` 都從上游同步（上游 `sync_mochi.py` 的 `LEXICON_FILES`）。要改詞庫一樣到上游改、重產再同步；`tests/test_lexicon_rebuild.py` 守著兩邊對得上。

## 授權

Mochi 目前以 GPLv3（GPL-3.0-only）發布，見 LICENSE 與 NOTICE。新 GPL 貢獻搬回上游時必須保留授權聲明，並確保上游相應發布符合 GPLv3；不可因上游的舊 MIT 聲明，把 GPL 貢獻重新授權為 MIT。先前已公開的 MIT 程式碼保留原有使用權。卡圖、字型與第三方程式庫維持各自授權。

## 外人的 PR

開源版收到 PR 時：先在這邊審、合併，**再把同樣的改動搬回上游**（`../danbooru_tag_random` 的 `web6/`、`web/`…），不然下次 `sync_mochi.py` 會把它蓋掉。搬回去之後跑一次同步，`--check` 應該是 0 個檔。

## 只屬於這個 repo 的檔（在這邊改）

`README.md`（**英文在上、中文在下**）、`CLAUDE.md`、`start.bat`、`start.sh`、`.gitignore`、`.gitattributes`、`LICENSE`、`.github/`、`CONTRIBUTING.md`、`CHANGELOG.md`、`docs/RELEASE_VERIFICATION.md`。

- CI（GitHub Actions）：Linux Python 3.9／3.13、Windows Python 3.13 跑編譯與 `tests/run.py`；macOS 另在 `macos.yml`，每週一次或手動跑（GitHub 常排不到 Mac 機器，放在每次推送會一直紅），發版前手動跑一次；另一個 Linux 工作跑兩套 Playwright 中英文瀏覽器測試。手動 dispatch 另跑完整歷史引擎回歸。新增頁面或唯讀 API 時加進 smoke test 的清單。新 CI 必須推送後才有遠端結果，不能拿舊版綠燈當作新版證明。

- `.bat` 一律 CRLF（`.gitattributes` 管）：LF 的批次檔 `goto` 會失效。
- 卡面插畫從**這個 repo 的 Release** `card-art-v14` 下載：`card-art-thumbs.zip`（縮圖＋清單，約 96 MB，先抓）、`card-art-full.zip`（原圖，約 313 MB），以及只放新增、重畫那些卡的 `card-art-update.zip`（有上一版的人只抓這包）。上游發新卡面包時，這邊也要發同樣三個檔（`gh release create card-art-vN card-art-thumbs.zip card-art-full.zip card-art-update.zip -R bosen12/danbooru_tag_mochi`）。
- 給陌生人用：改了啟動流程、第一次啟動會下載或安裝的東西，README 的〈Prepared on first start〉兩種語言都要跟著改。

## 第一次使用的準備

`start.bat`／`start.sh` 只開伺服器；卡面下載、LoRA Manager、放大模型、姿勢參考、烘焙卡面都在伺服器背景做（`setup_tasks.py`，從上游同步），網頁左下角的面板（`web/setup-panel.js`）顯示進度和詢問。不要把這些步驟加回啟動檔：那樣又會變成要啟動兩次。

## 本機社群草稿

`COMMUNITY_POSTS.md` 是維護者的本機草稿，已加入 `.gitignore`；保留在本機，不要提交或推送。
