@echo off
setlocal
title MIDI Sketch Studio
set "STUDIO_ROOT=%~dp0"
if not exist "%STUDIO_ROOT%app\package.json" (
  echo Studio app folder not found beside this launcher.
  pause
  exit /b 1
)
pushd "%STUDIO_ROOT%app"
set "npm_config_cache=%STUDIO_ROOT%caches\npm"
where node.exe >nul 2>&1
if errorlevel 1 if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node.exe >nul 2>&1
if errorlevel 1 goto dependency
node.exe -e "const [major,minor]=process.versions.node.split('.').map(Number);process.exit(major<22||(major===22&&minor<12)?1:0)"
if errorlevel 1 goto dependency
if not exist "dist\index.html" (
  if not exist "node_modules\.bin\vite.cmd" (
    call npm.cmd ci
    if errorlevel 1 goto failed
  )
  call npm.cmd run build
  if errorlevel 1 goto failed
)
if /i "%~1"=="--no-browser" (
  node.exe scripts\serve.mjs
) else (
  node.exe scripts\serve.mjs --open
)
if errorlevel 1 goto failed
popd
exit /b 0

:dependency
echo Node.js 22.12 or newer is required.
:failed
echo MIDI Sketch Studio could not start. Inspect the error above.
pause
popd
exit /b 1
