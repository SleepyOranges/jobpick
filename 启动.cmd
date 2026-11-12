@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
set APPDIR=%~dp0app
cd /d "%APPDIR%"
if errorlevel 1 (
  echo 进不去目录：%APPDIR%
  pause
  exit /b 1
)
if not exist "%APPDIR%\node_modules\electron\dist\electron.exe" (
  echo 依赖没装好，先在 app 目录运行 npm install
  pause
  exit /b 1
)
if not exist "%APPDIR%\out\main\index.js" (
  echo 还没有构建产物，先构建……
  call npm run build
)
set LOG=%~dp0启动日志.txt
set ELECTRON_ENABLE_LOGGING=1
set EXE=%APPDIR%\node_modules\electron\dist\electron.exe
set APP=%APPDIR%\out\main\index.js

>"%LOG%" 2>&1 (
  echo ==== %DATE% %TIME%
  echo cwd: %CD%
  echo electron 30.5.1  log: %LOG%
)

call :run
if not "!CODE!"=="0" (
  >>"%LOG%" echo.
  >>"%LOG%" echo ==== 第一次失败 code=!CODE!，换成 --disable-gpu --no-sandbox 再试一次
  call :run2
)

echo.
type "%LOG%"
echo.
echo 如果还是没看到窗口：把 启动日志.txt 和 %APPDATA%\岗位拾取\boot.log 发我。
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
