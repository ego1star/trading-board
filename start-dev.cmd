@echo off
chcp 65001 >nul
setlocal

cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [Error] 未找到 Node.js，请安装 Node.js 20+ (https://nodejs.org/) 并确保已加入 PATH。
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [TradingBoard] 正在安装依赖...
  set "REG_ARG="
  if not "%NPM_REGISTRY%"=="" set "REG_ARG=--registry=%NPM_REGISTRY%"
  if exist "package-lock.json" (
    call npm.cmd ci %REG_ARG%
  ) else (
    call npm.cmd install %REG_ARG%
  )
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

echo [TradingBoard] 正在启动行情网关 (4100) 与前端工作台 (5173)...
echo 打开浏览器访问: http://127.0.0.1:5173/
call npm.cmd run dev
pause
