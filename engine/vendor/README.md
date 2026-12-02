# ComfyUI 推論核心來源

- 上游專案為 [ComfyUI](https://github.com/Comfy-Org/ComfyUI)，版本 `0.45.2`。
- 來源 commit 為 `6e8488ef986067631e9c86e2a14360644b105663`。
- 授權為 GPL-3.0。上游授權全文位於同目錄的 `LICENSE`。來源檔保留原有作者與版權聲明。

## 匯入清單

- `comfy/**` 的完整目錄，共 382 個檔案，包含推論、模型格式、取樣器及 tokenizer 資料。
- `cuda_malloc.py` 和 `comfyui_version.py` 供啟動設定與版本回報使用。
- `folder_paths.py`、`utils/__init__.py` 和 `utils/extra_config.py` 供模型目錄、輸出目錄及額外搜尋路徑使用。
- `node_helpers.py` 供推論核心的 conditioning hooks 使用。
- `latent_preview.py` 供取樣預覽使用。
- `comfy_extras/mediapipe/face_landmarker.py` 是完整核心內 SAM3D 模組引用的相依檔案。
- `LICENSE` 是上游授權原文。

以 `git -c core.autocrlf=false archive` 從指定 commit 匯出上述路徑。391 個匯入檔案皆核對 Git blob ID。引擎目錄的 `.gitattributes` 保留這些檔案的原始位元組。

## 本地修改

匯入檔案皆保持上游原樣。本說明是本地新增檔案。節點的對應實作與來源註記位於外層的 `engine/nodes.py`。
