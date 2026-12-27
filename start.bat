@echo off
setlocal EnableExtensions
cd /d "%~dp0"
rem Double-clicked inside the ZIP window: Windows copies only this file to a temp folder.
if not exist "server.py" (
  echo This is still inside the ZIP file. Close this window, extract the whole ZIP first
  echo ^(right-click it, Extract All^), then run start.bat in the extracted folder.
  pause
  exit /b 1
)
rem Port: PORT if set before launch, else server.port in config.json, else 8796 (server.py decides and prints it).
if not defined HOST set "HOST=0.0.0.0"
set "PYTHONUTF8=1"
set "PY="
rem Windows portable zip: a bundled Python sits next to this file (python\python.exe). Use it first.
if exist "python\python.exe" set "PY=python\python.exe"
if not defined PY (
  python -c "import sys; raise SystemExit(sys.version_info < (3, 9))" >nul 2>&1
  if not errorlevel 1 set "PY=python"
)
if not defined PY (
  py -3 -c "import sys; raise SystemExit(sys.version_info < (3, 9))" >nul 2>&1
  if not errorlevel 1 set "PY=py -3"
)
if not defined PY (
  echo Python 3.9 or newer not found.
  echo Opening the download page. Install Python 3.9 or newer and tick
  echo "Add python.exe to PATH" in the installer, then run start.bat again.
  start "" "https://www.python.org/downloads/windows/"
  pause
  exit /b 1
)
echo Mochi  card workbench for Danbooru tags + ComfyUI
set "TSIP="
if exist "%ProgramFiles%\Tailscale\tailscale.exe" for /f %%I in ('"%ProgramFiles%\Tailscale\tailscale.exe" ip -4 2^>nul') do set "TSIP=%%I"
if defined TSIP set "MOCHI_TAILSCALE_IP=%TSIP%"
rem First-time setup (card art, LoRA Manager, upscale model, pose reference, card baking)
rem runs inside the server and shows progress and questions in the page, so one launch
rem finishes it even if ComfyUI is started later (setup_tasks.py).
rem The server opens the browser once it accepts connections (OPEN_BROWSER=1);
rem opening it here first used to show "can't reach this page" on fast machines.
set "OPEN_BROWSER=1"
%PY% server.py
if errorlevel 1 pause
