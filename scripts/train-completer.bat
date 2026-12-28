@echo off
rem ==========================================================================
rem  Mochi Smart Fill (v4) - One-Click Training Script (From Scratch)
rem ==========================================================================
rem  What this script does automatically (cached files are skipped on re-run):
rem    [1/6] Install required Python packages (numpy, pyarrow, huggingface_hub, ...)
rem    [2/6] Download Danbooru 2026 tag dataset (~1.3 GB, text/ids only, no images)
rem    [3/6] Fetch Danbooru active tag aliases (~2-3 min)
rem    [4/6] Fetch Danbooru fav_count & rating quality metadata (~25 MB)
rem    [5/6] Train v4 model on GPU -> exports web\tag_completer.npz (~17.5 MB)
rem    [6/6] Run unit tests to verify the exported model works cleanly
rem
rem  Quick Usage (run in CMD from repo root):
rem    1) Default (~2.35M HQ images, 6 epochs, ~35 min on RTX 5070 Ti / ~28 min on 4090):
rem         scripts\train-completer.bat
rem
rem    2) Large dataset (~5M images, e.g. RTX 4090 24GB, ~55-65 min):
rem         scripts\train-completer.bat --min-id 1500000 --classic-min-fav 15 --min-raw-tags 18 --batch-size 2048 --lr 1.6e-3 --epochs 6
rem
rem    3) Also save full float32 checkpoint (.pt) for future fine-tuning:
rem         scripts\train-completer.bat --save-ckpt data\tag_completer_v4.pt
rem
rem    4) Download and prepare data only (do not start GPU training yet):
rem         scripts\train-completer.bat --prep-only
rem
rem  How to point to your PyTorch+CUDA Python environment:
rem    Option A (in CMD before running):
rem         set PY=C:\path\to\.venv\Scripts\python.exe
rem         scripts\train-completer.bat
rem    Option B: fill in DEFAULT_PY below and double-click this .bat file.
rem
rem  Note: Console text is ASCII on purpose so Windows CMD never shows garbled text.
rem ==========================================================================

setlocal EnableExtensions
cd /d "%~dp0.."
title Mochi Smart Fill v4 - Training Pipeline

rem --- OPTIONAL USER CONFIG (edit if you want to double-click with custom settings) ---
set "DEFAULT_PY="
set "EXTRA_ARGS="
rem Example for 5M images on a 24GB GPU:
rem   set "EXTRA_ARGS=--min-id 1500000 --classic-min-fav 15 --min-raw-tags 18 --batch-size 2048 --lr 1.6e-3 --epochs 6"

rem --- Quick help screen ---
if /i "%~1"=="--help" goto :show_help
if /i "%~1"=="-h" goto :show_help
if "%~1"=="/?" goto :show_help

rem --- Resolve Python executable (priority: PY env > DEFAULT_PY > .venv > python) ---
if defined PY (
  set "PY=%PY:"=%"
) else if defined DEFAULT_PY (
  set "PY=%DEFAULT_PY:"=%"
) else if exist ".venv\Scripts\python.exe" (
  set "PY=%CD%\.venv\Scripts\python.exe"
) else (
  set "PY=python"
)

echo ================================================================
echo  Mochi Smart Fill (v4) Training Pipeline
echo  Repo   : %CD%
echo  Python : %PY%
if defined EXTRA_ARGS echo  Args   : %EXTRA_ARGS% %*
echo ================================================================
echo.

"%PY%" --version >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Python executable not found: %PY%
  echo.
  echo Fix: set PY to your Python venv with PyTorch+CUDA, for example:
  echo   set PY=C:\path\to\.venv\Scripts\python.exe
  echo   scripts\train-completer.bat
  echo Or open this .bat in Notepad and set DEFAULT_PY near the top.
  goto :fail
)

rem --- Check PyTorch + CUDA GPU ---
if /i "%~1"=="--prep-only" goto :prep_data
"%PY%" -c "import torch; ok=torch.cuda.is_available(); print('[env] PyTorch', torch.__version__, '| CUDA:', ok, '| GPU:', torch.cuda.get_device_name(0) if ok else 'CPU ONLY')" 2>nul
if errorlevel 1 (
  echo [ERROR] PyTorch is NOT installed in: %PY%
  echo.
  echo Fix: either install PyTorch with CUDA in this Python, or point PY to your PyTorch venv:
  echo   set PY=C:\path\to\.venv\Scripts\python.exe
  echo   scripts\train-completer.bat
  goto :fail
)
"%PY%" -c "import sys, torch; sys.exit(0 if torch.cuda.is_available() else 1)" >nul 2>&1
if errorlevel 1 (
  echo [WARN] No CUDA GPU detected! Training on CPU will be extremely slow.
  echo        If you have an NVIDIA GPU, make sure PY points to a CUDA-enabled PyTorch venv.
  echo        Press Ctrl+C now to cancel, or continuing in 5 seconds...
  ping -n 6 127.0.0.1 >nul
)
echo.

rem --- [1/6] Install required data-prep Python packages if missing ---
:prep_data
set "CACHE_DIR=scripts\.cache_related_tags"
set "DATA_DIR=%CACHE_DIR%\hf\data"
set "HAVE_DATA=1"
if not exist "%DATA_DIR%\vocab.tsv" set "HAVE_DATA=0"
if not exist "%DATA_DIR%\tag_ids.npy" set "HAVE_DATA=0"
if not exist "%DATA_DIR%\offsets.npy" set "HAVE_DATA=0"
if not exist "%DATA_DIR%\image_ids.npy" set "HAVE_DATA=0"

echo [1/6] Checking data-prep packages...
"%PY%" -c "import importlib.util, subprocess, sys; sys.exit(subprocess.call([sys.executable,'-m','pip','install','-q','numpy'])) if importlib.util.find_spec('numpy') is None else None"
if errorlevel 1 (
  echo [ERROR] Failed to install NumPy.
  goto :fail
)
if "%HAVE_DATA%"=="0" (
  call :require_packages huggingface_hub zstandard
  if errorlevel 1 goto :fail
)
if not exist "%DATA_DIR%\post_meta.npz" (
  call :require_packages huggingface_hub fsspec
  if errorlevel 1 goto :fail
  "%PY%" -c "import importlib.util, subprocess, sys, numpy; p='pyarrow==17.0.0' if int(numpy.__version__.split('.')[0]) < 2 else 'pyarrow'; sys.exit(subprocess.call([sys.executable,'-m','pip','install','-q',p])) if importlib.util.find_spec('pyarrow') is None else None"
  if errorlevel 1 (
    echo [ERROR] Failed to install pyarrow.
    goto :fail
  )
)
echo [OK] All required packages are ready.
echo.

rem --- [2/6] Download Danbooru 2026 pure tag dataset (~1.3 GB, cached) ---
if "%HAVE_DATA%"=="1" (
  echo [2/6] [SKIP] Danbooru 2026 tag dataset already cached in %DATA_DIR%
) else (
  echo [2/6] Downloading Danbooru 2026 tag dataset, ~1.3 GB...
  "%PY%" scripts\related_from_dataset.py --download
  if errorlevel 1 (
    echo [ERROR] Dataset download failed. Check network and retry.
    goto :fail
  )
)
echo.

rem --- [3/6] Fetch Danbooru active tag aliases (~2-3 min, cached) ---
if exist "%CACHE_DIR%\aliases.json" (
  echo [3/6] [SKIP] Tag aliases already cached in %CACHE_DIR%\aliases.json
) else (
  echo [3/6] Fetching Danbooru active tag aliases, ~2-3 min...
  "%PY%" scripts\related_from_dataset.py --aliases
  if errorlevel 1 (
    echo [ERROR] Alias fetch failed. Check network and retry.
    goto :fail
  )
)
echo.

rem --- [4/6] Fetch Danbooru 2026 fav_count and rating metadata (~25 MB, cached) ---
if exist "%DATA_DIR%\post_meta.npz" (
  echo [4/6] [SKIP] Quality metadata already cached in %DATA_DIR%\post_meta.npz
) else (
  echo [4/6] Fetching Danbooru 2026 fav_count and rating metadata...
  "%PY%" scripts\fetch_danbooru_meta.py
  if errorlevel 1 (
    echo [ERROR] Metadata fetch failed. Check network and retry.
    goto :fail
  )
)
echo.

if /i "%~1"=="--prep-only" (
  echo [DONE] Prep-only mode finished. All cached data is ready for GPU training.
  goto :done
)

rem --- [5/6] Train v4 Smart Fill model -> web\tag_completer.npz ---
echo [5/6] Training v4 Smart Fill model on GPU...
"%PY%" scripts\train_tag_completer.py %EXTRA_ARGS% %*
if errorlevel 1 (
  echo [ERROR] Training failed. See the traceback above for details.
  goto :fail
)
echo.

rem --- [6/6] Verify exported web\tag_completer.npz ---
echo [6/6] Running self-test on exported web\tag_completer.npz...
if exist "tests\test_tag_completer.py" (
  "%PY%" tests\test_tag_completer.py
) else if exist "scripts\test_tag_completer.py" (
  "%PY%" scripts\test_tag_completer.py
) else (
  echo [WARN] test_tag_completer.py not found; skipping self-test.
)
if errorlevel 1 (
  echo [ERROR] Verification tests failed.
  goto :fail
)

echo.
echo ================================================================
echo  ALL DONE!
echo  Exported model: %CD%\web\tag_completer.npz
echo  Restart Mochi server.py to load the newly trained v4 model.
echo ================================================================
goto :done

:require_packages
"%PY%" -c "import importlib.util, subprocess, sys; miss=[m for m in sys.argv[1:] if importlib.util.find_spec(m) is None]; sys.exit(subprocess.call([sys.executable,'-m','pip','install','-q',*miss])) if miss else None" %*
if errorlevel 1 (
  echo [ERROR] Failed to install required Python packages.
  exit /b 1
)
exit /b 0

:show_help
echo ================================================================
echo  Mochi Smart Fill (v4) - One-Click Training Script
echo ================================================================
echo.
echo  Default run (~2.35M HQ images, 6 epochs):
echo    scripts\train-completer.bat
echo.
echo  Large ~5M image run (recommended on 24GB GPU like RTX 4090):
echo    scripts\train-completer.bat --min-id 1500000 --classic-min-fav 15 --min-raw-tags 18 --batch-size 2048 --lr 1.6e-3 --epochs 6
echo.
echo  Also save float32 checkpoint (.pt):
echo    scripts\train-completer.bat --save-ckpt data\tag_completer_v4.pt
echo.
echo  Download and prepare data only (no training):
echo    scripts\train-completer.bat --prep-only
echo.
echo  Custom PyTorch+CUDA Python path:
echo    set PY=C:\path\to\.venv\Scripts\python.exe
echo    scripts\train-completer.bat
echo.
echo  All extra flags are forwarded directly to scripts\train_tag_completer.py.
goto :done

:fail
echo.
echo Pipeline stopped with an error.
if not defined NO_PAUSE (
  echo(%CMDCMDLINE%| find /i "/c" >nul && pause
)
exit /b 1

:done
if not defined NO_PAUSE (
  echo(%CMDCMDLINE%| find /i "/c" >nul && pause
)
exit /b 0
