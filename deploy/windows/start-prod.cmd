@echo off
chcp 65001 >nul
setlocal

cd /d "%~dp0..\.."

where node >nul 2>nul
if errorlevel 1 (
  echo [Error] 未找到 Node.js，请安装 Node.js 20+ (https://nodejs.org/) 并确保已加入 PATH。
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [TradingBoard] 首次运行，正在安装依赖...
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

echo [TradingBoard] 正在构建生产包 (shared + server + web)...
call npm.cmd run build
if errorlevel 1 (
  pause
  exit /b 1
)

set "NODE_ENV=production"
if "%PORT%"=="" set "PORT=4100"
if "%HOST%"=="" set "HOST=0.0.0.0"

echo.
echo [TradingBoard] 生产模式已启动（一体化单端口托管前端 + API + WebSocket）
echo 浏览器打开: http://127.0.0.1:%PORT%/
echo.
node apps\server\dist\index.js
pause
