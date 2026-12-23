@echo off
setlocal
pushd "%~dp0" || exit /b 1
if exist "runtime\node.exe" (
  "runtime\node.exe" start.mjs
  goto done
)
where node >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 22.13 or newer from https://nodejs.org/
  popd
  pause
  exit /b 1
)
node start.mjs
:done
if errorlevel 1 (
  popd
  pause
  exit /b 1
)
popd
