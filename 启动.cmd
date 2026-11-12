@echo off
setlocal enabledelayedexpansion
set APPDIR=%~dp0app
set LOG=%~dp0launch-log.txt
cd /d "%APPDIR%"

if not exist "%APPDIR%\node_modules\electron\dist\electron.exe" (
  echo [error] dependencies missing, run: npm install
  pause
  exit /b 1
)
if not exist "%APPDIR%\out\main\index.js" (
  echo [info] building...
  call npm run build
)

set ELECTRON_ENABLE_LOGGING=1
set EXE=%APPDIR%\node_modules\electron\dist\electron.exe
set APP=%APPDIR%\out\main\index.js

>"%LOG%" 2>&1 echo ==== %DATE% %TIME% cwd=%APPDIR%

call :run
if not "!CODE!"=="0" (
  >>"%LOG%" echo.
  >>"%LOG%" echo ==== first attempt failed code=!CODE! retry with --disable-gpu --no-sandbox
  call :run2
)

echo.
echo ---------------- launch-log.txt ----------------
type "%LOG%"
echo -----------------------------------------------
echo.
echo If the window did not appear, send me launch-log.txt
echo and the boot.log under %%APPDATA%%
pause
exit /b

:run
"%EXE%" "%APP%" >>"%LOG%" 2>&1
set CODE=!ERRORLEVEL!
>>"%LOG%" echo exit=!CODE!
exit /b

:run2
"%EXE%" "%APP%" --disable-gpu --no-sandbox --disable-software-rasterizer >>"%LOG%" 2>&1
set CODE=!ERRORLEVEL!
>>"%LOG%" echo exit=!CODE!
exit /b
