@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0.." || exit /b 1
set "PYTHONUTF8=1"
set "DEFAULT_PY="
set "HAS_ARGS=0"
if not "%~1"=="" set "HAS_ARGS=1"

if /i "%~1"=="--help" goto :help
if /i "%~1"=="-h" goto :help
if "%~1"=="/?" goto :help

if defined PY set "PY=%PY:"=%"
if not defined PY if defined DEFAULT_PY set "PY=%DEFAULT_PY:"=%"
if not defined PY if exist ".venv\Scripts\python.exe" set "PY=%CD%\.venv\Scripts\python.exe"
if not defined PY set "PY=python"
"%PY%" --version >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Python not found. Set PY or DEFAULT_PY to the path of python.exe.
  goto :fail
)

if /i "%~1"=="--monitor" goto :monitor
if /i "%~1"=="--prep-only" goto :prepare_only
if /i "%~1"=="--trainer-help" goto :trainer_help

"%PY%" -c "import torch" >nul 2>&1
if errorlevel 1 call :detect_torch_py
"%PY%" -c "import torch; print('[env] PyTorch', torch.__version__, '|', torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU only (training will be slow)')"
if errorlevel 1 (
  echo [ERROR] PyTorch is not installed in: %PY%
  echo Set PY or edit DEFAULT_PY at the top of this .bat to a Python environment with PyTorch.
  goto :fail
)

set "AUTO_MON=1"
if defined NO_MONITOR set "AUTO_MON=0"
set "MON_PORT=8799"
set "MON_LIVE="
set "TRAIN_ARGS="
set "EXPECT_VAL="
:parse_args
if "%~1"=="" goto :args_done
if defined EXPECT_VAL (
  if "%EXPECT_VAL%"=="live" (
    set "MON_LIVE=%~1"
    set "TRAIN_ARGS=%TRAIN_ARGS% %1"
  ) else if "%EXPECT_VAL%"=="port" (
    set "MON_PORT=%~1"
  )
  set "EXPECT_VAL="
  shift
  goto :parse_args
)
if /i "%~1"=="--no-monitor" (
  set "AUTO_MON=0"
  shift
  goto :parse_args
)
if /i "%~1"=="--no-live" (
  set "AUTO_MON=0"
  set "TRAIN_ARGS=%TRAIN_ARGS% %1"
  shift
  goto :parse_args
)
if /i "%~1"=="--live-dir" (
  set "EXPECT_VAL=live"
  set "TRAIN_ARGS=%TRAIN_ARGS% %1"
  shift
  goto :parse_args
)
if /i "%~1"=="--monitor-port" (
  set "EXPECT_VAL=port"
  shift
  goto :parse_args
)
set "TRAIN_ARGS=%TRAIN_ARGS% %1"
shift
goto :parse_args
:args_done

call :prepare_dataset
if errorlevel 1 goto :fail

set "MON_OPEN=--open"
if defined NO_BROWSER set "MON_OPEN="
if "%AUTO_MON%"=="1" (
  if defined MON_LIVE (
    start "Mochi V9 Monitor" /min "%PY%" scripts\v9_train_monitor.py --port %MON_PORT% --live-dir "%MON_LIVE%" %MON_OPEN%
  ) else (
    start "Mochi V9 Monitor" /min "%PY%" scripts\v9_train_monitor.py --port %MON_PORT% %MON_OPEN%
  )
  echo [V9] Monitor started at http://127.0.0.1:%MON_PORT%/ ^(use --no-monitor to skip^)
)
echo [V9] Two-stage training ^(NPZ version 7^). Default output is data\v9_models\tag_completer_v9.npz ^(never overwrites web\tag_completer.npz^).
"%PY%" scripts\train_tag_completer_v9.py --fetch-wiki %TRAIN_ARGS%
set "TRAIN_V9_EXIT=%errorlevel%"
if not "%TRAIN_V9_EXIT%"=="0" goto :finish
goto :done

:prepare_only
call :prepare_dataset
if errorlevel 1 goto :fail
"%PY%" scripts\train_tag_completer_v9.py --prep-only --fetch-wiki %2 %3 %4 %5 %6 %7 %8 %9
if errorlevel 1 goto :fail
echo [DONE] Dataset and V9 wiki cache are ready.
goto :done

:detect_torch_py
for /f "usebackq delims=" %%P in (`"%PY%" scripts\v9_train_monitor.py --detect-py 2^>nul`) do (
  if exist "%%~P" (
    "%%~P" -c "import torch" >nul 2>&1
    if not errorlevel 1 (
      set "PY=%%~P"
      echo [env] Auto-detected PyTorch Python: %%~P
      exit /b 0
    )
  )
)
exit /b 0

:prepare_dataset
setlocal
set "NO_PAUSE=1"
call scripts\train-completer.bat --prep-only
endlocal & exit /b %errorlevel%

:monitor
set "MON_OPEN=--open"
if defined NO_BROWSER set "MON_OPEN="
"%PY%" scripts\v9_train_monitor.py %MON_OPEN% %2 %3 %4 %5 %6 %7 %8 %9
if errorlevel 1 goto :fail
goto :done

:trainer_help
"%PY%" scripts\train_tag_completer_v9.py --help
if errorlevel 1 goto :fail
goto :done

:help
echo Mochi V9 two-stage training ^(NPZ version 7^)
echo.
echo   scripts\train-completer-v9.bat                              Full V9 ^(Stage 1 + C1/C2 Cal + Stage 2A Rank^) + monitor UI
echo   scripts\train-completer-v9.bat --stage2-only                Fast ~20m V9 ^(freeze web\tag_completer.npz, run Cal + Stage 2A^)
echo   scripts\train-completer-v9.bat --train-pair                 Also train Stage 2B Rank-32 Pair Head ^(off by default^)
echo   scripts\train-completer-v9.bat --dry-run-steps 15           Quick end-to-end smoke test ^(export + monitor^)
echo   scripts\train-completer-v9.bat --no-monitor                 Train without launching the V9 monitor web UI
echo   scripts\train-completer-v9.bat --prep-only                  Download Danbooru 2026 tags, metadata, aliases and wiki cache
echo   scripts\train-completer-v9.bat --monitor                    Open http://127.0.0.1:8799/ standalone
echo   scripts\train-completer-v9.bat --trainer-help               See all Python training options
echo.
echo Auto-detects PY, .venv, sibling waifu-score\.venv, or ComfyUI python_embeded.
echo Output defaults to data\v9_models\tag_completer_v9.npz ^(does NOT overwrite web\tag_completer.npz^).
echo Monitor logs default to data\v9_train_live ^(port 8799^).
goto :done

:fail
set "TRAIN_V9_EXIT=1"
goto :finish

:done
set "TRAIN_V9_EXIT=0"

:finish
popd
if not defined NO_PAUSE (
  if "%HAS_ARGS%"=="0" pause
)
exit /b %TRAIN_V9_EXIT%
