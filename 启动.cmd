@echo off
chcp 65001 >nul
cd /d "%~dp0app"

if not exist "node_modules\electron\dist\electron.exe" (
  echo 还没有安装依赖，先运行：npm install
  pause
  exit /b 1
)
if not exist "out\main\index.js" (
  echo 正在构建...
  call npm run build || (pause & exit /b 1)
)

rem 从桌面双击本文件启动，窗口会跟着出现；关掉窗口即退出。
start "" "node_modules\electron\dist\electron.exe" "out\main\index.js"
