@echo off
setlocal
pushd "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22.12 or a newer LTS release, then run first-time setup from README.md.
  popd
  exit /b 1
)
node scripts\serve.mjs --open
set "PYMASTER_EXIT=%ERRORLEVEL%"
popd
if not "%PYMASTER_EXIT%"=="0" if not "%PYMASTER_NO_OPEN%"=="1" pause
exit /b %PYMASTER_EXIT%
