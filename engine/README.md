# 墨池內建生圖引擎

支援 SDXL 文字生圖、LoRA、CLIP 層設定，以及 latent2rgb 取樣預覽。引擎使用固定版本的 ComfyUI 推論核心，透過相容的 HTTP 與 WebSocket 介面接收墨池的工作流。

## 啟動

在專案根目錄執行。請使用已具備相容 PyTorch、SageAttention 與推論依賴的 Python 環境。可攜版環境請指定其 `python_embeded/python.exe`。

```powershell
& $python -B -s engine/__main__.py --comfy-root 'C:\path\to\ComfyUI' --listen 127.0.0.1
```

使用獨立的模型資料夾時，將底模放在其 `checkpoints/`，將 LoRA 放在 `loras/`。可用同一個參數指定已整理的模型庫。

```powershell
& $python -B -s engine/__main__.py --models-dir 'D:\models' --listen 127.0.0.1
```

將墨池的 ComfyUI 網址設為 `http://127.0.0.1:8190`。指定 `--comfy-root` 時，引擎會讀取該目錄的 `models/` 和 `extra_model_paths.yaml`。同時指定兩個模型參數時，`--models-dir` 取代原本的 `models/`，額外搜尋路徑仍會載入。預設模型資料夾為 `engine/models/`，輸出預設為 `engine/output/`，可透過 `--output-dir` 設定。

推論參數依裝的 PyTorch 而定（引擎讀 `torch/version.py`，不 import；`MOCHI_ENGINE_BACKEND=cuda|rocm|mps|cpu` 可以指定）：

- NVIDIA（CUDA）：`--force-fp16 --use-sage-attention --fast fp16_accumulation autotune --reserve-vram 1.0 --preview-method latent2rgb`。
- AMD（ROCm，實驗）：`--force-fp16 --reserve-vram 1.0`，不加 `--fast`。
- Apple Silicon（MPS，實驗）：精度交給核心挑，不加 `--fast`。
- CPU：`--cpu`，不強制 fp16，很慢。

獨立環境由 `scripts/fetch_engine_runtime.py` 安裝，會照 `engine_host.pick_backend()` 偵測到的顯示卡選 PyTorch；`--backend cpu` 可以強制裝 CPU 版。可用 `--port`、`--listen` 與 `--enable-cors-header` 設定服務。預設監聽 `0.0.0.0:8190` 並啟用 CORS。上方指令將監聽範圍限制在本機。

## 驗證

```powershell
& $python -B -s scripts/test_engine_api.py
& $python -B -s -u scripts/test_engine_parity.py
```

API 測試以假的生圖後端執行，可在 CPU 上驗證佇列、歷史、中斷及預覽。像素驗收使用本機 8188 埠的 ComfyUI 及模型庫。它會在佇列空閒時為每組工作流提交兩張基準圖，每組完成後用 `/free` 釋放 ComfyUI 的模型與顯示卡記憶體，再啟動測試專用的引擎程序。
