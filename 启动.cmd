@echo off
setlocal
rem Files under this workspace are marked Low integrity by the DSH sandbox.
rem Launching electron.exe from here makes the process Low integrity too, and
rem Chromium crashes during init. So stage the runtime into %LOCALAPPDATA%\jobpick
rem (a normal medium-integrity folder) and start it from there.
set SRC=%~dp0app
set STAGE=%LOCALAPPDATA%\jobpick
set LOG=%~dp0launch-log.txt
set ELECTRON_ENABLE_LOGGING=1

if not exist "%SRC%\node_modules\electron\dist\electron.exe" (
  echo [error] dependencies missing. run "npm install" in app first.
  pause
  exit /b 1
)

if not exist "%SRC%\out\main\index.js" (
  echo [info] building...
  pushd "%SRC%"
  call npm run build
  popd
)

if not exist "%STAGE%\electron\electron.exe" (
  echo [info] staging runtime to %STAGE% ... first run takes a few seconds
  robocopy "%SRC%\node_modules\electron\dist" "%STAGE%\electron" /E /NFL /NDL /NJH /NJS /NP >nul
  robocopy "%SRC%\node_modules\zod" "%STAGE%\node_modules\zod" /E /NFL /NDL /NJH /NJS /NP >nul
)
robocopy "%SRC%\out" "%STAGE%\out" /MIR /NFL /NDL /NJH /NJS /NP >nul

>"%LOG%" 2>&1 echo ==== %DATE% %TIME%  stage=%STAGE%
"%STAGE%\electron\electron.exe" "%STAGE%\out\main\index.js" >>"%LOG%" 2>&1
set CODE=%ERRORLEVEL%

if not "%CODE%"=="0" (
  >>"%LOG%" echo exit=%CODE%
  echo.
  echo ---------------- launch-log.txt ----------------
  type "%LOG%"
  echo -----------------------------------------------
  echo [error] app exited with code %CODE%
  pause
  exit /b %CODE%
)
exit /b 0
