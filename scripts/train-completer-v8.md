# 在 Windows 自行訓練墨池 V8a

在 Git checkout 的根目錄開啟命令提示字元。指定已安裝 PyTorch 的 Python，建議使用支援 CUDA 的 NVIDIA 顯示卡。可以使用自己的虛擬環境，或已有 PyTorch 的 ComfyUI Python。第一次準備需要連網，並保留數 GB 磁碟空間給壓縮檔與解開的資料。[PyTorch 安裝](https://pytorch.org/get-started/locally/)

```bat
set "PY=C:\path\to\.venv\Scripts\python.exe"
scripts\train-completer-v8.bat --prep-only
scripts\train-completer-v8.bat --dry-run-steps 15 --log-every 5 --sample-every 5
```

`--prep-only` 可用一般 Python 執行。它會安裝缺少的資料準備套件，下載 Danbooru 的標籤資料、分級與收藏數等中繼資料、別名，以及詞表尚缺的 wiki 頁面。快取在 `scripts/.cache_related_tags/`，再次執行會沿用。資料準備下載的是文字與數值資料。

V8a 是實驗權重。完整訓練預設跑六個 epoch，目前尚未驗證全量訓練結果。若顯示卡記憶體不足，可調低 `--batch-size`，例如 256。可用 `--trainer-help` 查看其它參數。

```bat
scripts\train-completer-v8.bat
```

開始訓練時會自動在背景啟動監控伺服器，並自動用瀏覽器打開 [本機訓練監控](http://127.0.0.1:8798/)（若傳入 `--live-dir` 會自動帶入相同路徑；不想自動開網頁可加 `--no-monitor`，或設 `NO_BROWSER=1` 僅開伺服器不彈瀏覽器）。關掉瀏覽器或監控視窗後，訓練仍會在原視窗繼續。也可以隨時單獨開監控：

```bat
scripts\train-completer-v8.bat --monitor
```

正式輸出為 `data/v8_models/tag_completer_v8a.npz` 和同名 `_report.json`。試跑使用帶 `_dryrun` 的檔名。每次訓練的監控資料預設在 `data/v8_train_live/`。V8a 匯出的是第 6 版權重格式，目前墨池 V7.4 使用第 5 版格式，請保留專案內的 `web/tag_completer.npz`。
