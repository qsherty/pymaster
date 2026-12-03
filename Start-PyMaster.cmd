@echo off
setlocal
pushd "%~dp0"
if errorlevel 1 (
  echo Could not open the PyMaster folder.
  if not "%PYMASTER_NO_OPEN%"=="1" pause
  exit /b 1
)
set "PYMASTER_NODE=%CD%\runtime\node.exe"
if not exist "%PYMASTER_NODE%" (
  where.exe node.exe >nul 2>nul
  if errorlevel 1 (
    echo Install Node.js 22.12 or a newer LTS release, then run the source setup from README.md.
    popd
    if not "%PYMASTER_NO_OPEN%"=="1" pause
    exit /b 1
  )
  set "PYMASTER_NODE=node.exe"
)
"%PYMASTER_NODE%" scripts\serve.mjs --open
set "PYMASTER_EXIT=%ERRORLEVEL%"
popd
if not "%PYMASTER_EXIT%"=="0" if not "%PYMASTER_NO_OPEN%"=="1" pause
exit /b %PYMASTER_EXIT%
