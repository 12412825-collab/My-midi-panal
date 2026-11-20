@echo off
setlocal
title MIDI Sketch Studio
pushd "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Please install Node.js 22.12 or later, then run this launcher again.
  pause
  exit /b 1
)
if not exist "dist\index.html" (
  if not exist "node_modules\.bin\vite.cmd" (
    call npm.cmd ci
    if errorlevel 1 goto failed
  )
  call npm.cmd run build
  if errorlevel 1 goto failed
)
node.exe scripts\serve.mjs --open
if errorlevel 1 goto failed
popd
exit /b 0

:failed
echo MIDI Sketch Studio could not start. See the error above.
pause
popd
exit /b 1
