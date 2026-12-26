#!/usr/bin/env bash
set -euo pipefail

# Linux x64 裸机一键安装依赖、编译并以生产单端口模式启动 TradingBoard
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$PROJECT_ROOT"

if ! command -v node >/dev/null 2>&1; then
  echo "[Error] 未检测到 Node.js，请先安装 Node.js 20 或 22 LTS (https://nodejs.org/)"
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "[Error] 需要 Node.js >= 20，当前版本：$(node -v)"
  exit 1
fi

echo "[TradingBoard] 1/3 安装依赖..."
if [ -f "package-lock.json" ]; then
  npm ci
else
  npm install
fi

echo "[TradingBoard] 2/3 构建 shared / server / web..."
npm run build

export NODE_ENV=production
export HOST="${HOST:-0.0.0.0}"
export PORT="${PORT:-4100}"

echo "[TradingBoard] 3/3 启动生产服务：http://${HOST}:${PORT}"
exec node apps/server/dist/index.js
