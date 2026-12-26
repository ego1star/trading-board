# TradingBoard — 美股 & 加密看盘工作台（支持插拔式开源策略）

基于 **KLineChart v10 + React 19 + TypeScript + Fastify + PineTS** 的纯看盘分析工作台。
专注高信息密度的行情与结构可视化（不绑交易下单），支持 **Linux x64** 与 **Windows** 跨平台部署，内置 GitHub Actions 与 GitLab CI 流水线。

---

## 核心特性

### 1. 专业看盘前端（KLineChart v10）
- **美股 + 加密货币统一看盘**：
  - 加密货币：默认接入 **OKX** 公开 REST + Business WebSocket（443 端口），零配置实时跳动，自动匹配全市场 USDT 币对与 `tickSz` 精度（如 BTC 1 位、PEPE 8~10 位）。
  - 美股：默认接入 **Yahoo Finance** 免费公共行情（含历史 K 线、4H 自动聚合、盘前盘后开关）；在 `.env` 中填入免费 [Alpaca](https://app.alpaca.markets/) API Key 后自动无缝升级为 **IEX 实时 WebSocket**。
- **完整看盘交互**：`1m / 5m / 15m / 30m / 1H / 4H / 1D / 1W`、5 种蜡烛样式、主副图技术指标（`MA / EMA / BOLL / VOL / MACD / RSI / KDJ`）、全套画线工具（按标的持久化）、OHLC 磁吸、时区切换（`UTC+8 / ET / UTC`）、红绿涨跌色切换、`Ctrl+K` 全局搜票、高清 PNG 截图。

### 2. 插拔式策略引擎（统一绘图协议）
所有策略插件解耦为 4 种通用画布原语（`lines` / `zones` / `markers` / `plots`），在 KLineChart Canvas 上 60 FPS 同步渲染、支持多策略叠加共振：

| 接入方式 | 位置 / 入口 | 说明 |
| :--- | :--- | :--- |
| **内置缠论结构** | `apps/server/src/strategies/builtins/chanlun.ts` | K 线包含合并 → 顶底分型 → 严格/宽松成笔 → 线段 → 中枢矩形（ZG/ZD 自动延伸）→ MACD 面积背驰 & **1B/2B/3B / 1S/2S/3S 买卖点** |
| **内置 SMC 聪明钱** | `apps/server/src/strategies/builtins/smc.ts` | 自动绘制 **BOS / CHoCH** 结构线、看涨/看跌 **Order Block 订单块**、**FVG 公允价值缺口**（可一键过滤已回补区） |
| **Pine Script 导入** | 界面「策略 → 导入 → Pine Script」 | 基于开源 **LuxAlgo/PineTS**，支持上传或粘贴 TradingView `.pine` (v5/v6) 指标脚本，自动渲染 `plot()` 与 `plotshape()` |
| **本地目录热插拔** | 仓库根目录 `strategies/*.mjs` | 放入符合导出规范的 `.mjs` 插件，在界面点击刷新零重启热加载（内置示范：`strategies/vegas-tunnel.mjs` 维加斯隧道） |
| **Python / 开源框架桥** | `python-bridges/` + 界面注册 URL | 通过标准 `POST /analyze` JSON 协议接入任意开源 Python 策略：内置 **Freqtrade `IStrategy` 适配器**（`freqtrade_bridge.py`）与 **`waditu/czsc` / `chan.py` 缠论适配器**（`chanpy_bridge.py`） |

---

## 目录结构

```text
trading-board/
├── packages/shared/            # 前后端共享类型与统一策略绘图协议
├── apps/server/                # Fastify + ws 行情网关 + 策略引擎（生产单端口托管前端）
├── apps/web/                   # Vite + React 19 + Tailwind + KLineChart v10 前端
├── strategies/                 # 本地热插拔 .mjs 策略目录（内置 Vegas 隧道示例）
├── python-bridges/             # 开源 Freqtrade / CZSC / chan.py Python HTTP 桥模板
├── deploy/
│   ├── linux/                  # Linux x64 一键脚本、systemd 服务、Nginx 反代配置
│   └── windows/                # Windows 生产模式一键启动脚本
├── Dockerfile                  # Linux x64 / Windows Docker 多阶段生产镜像
├── docker-compose.yml          # 容器一键编排（含可选 Python 策略桥 sidecar）
├── .github/workflows/ci.yml    # GitHub Actions 自动类型检查、测试与构建流水线
└── .gitlab-ci.yml              # GitLab CI 自动类型检查、测试、构建与镜像发布流水线
```

---

## 快速开始与跨平台部署

### 方式 A：Docker 一键部署（推荐，Linux x64 & Windows 通用）

```bash
cp .env.example .env            # 可选：按需填写 Alpaca API Key 或修改端口
docker compose up -d --build
```
访问：**`http://<服务器IP>:4100/`**（前后端与 WebSocket 单端口一体化提供）。
宿主机直接往 `./strategies/` 放 `.mjs` 策略文件，在网页点「刷新」即可热加载。

### 方式 B：Linux x64 裸机部署（Ubuntu / Debian / CentOS / Rocky）

要求：**Node.js 20+ 或 22 LTS**。

```bash
chmod +x deploy/linux/install-and-run.sh
./deploy/linux/install-and-run.sh
```
需要常驻后台与域名反代时：
1. 复制并修改 [`deploy/linux/trading-board.service`](./deploy/linux/trading-board.service) 到 `/etc/systemd/system/`，执行 `systemctl enable --now trading-board`。
2. 参考 [`deploy/linux/nginx.conf.example`](./deploy/linux/nginx.conf.example) 配置 Nginx（已包含 `/ws` WebSocket 升级头）。

### 方式 C：Windows 部署与本地开发

- **生产模式（单端口 `4100`）**：双击 [`deploy/windows/start-prod.cmd`](./deploy/windows/start-prod.cmd)
- **开发模式（热更新 `5173` + 网关 `4100`）**：双击 [`start-dev.cmd`](./start-dev.cmd)

---

## CI 与仓库维护

项目已配置好 `.gitignore`（自动忽略 `.env`、`node_modules`、`dist` 与本地运行时导入数据）、`.gitattributes`（保证 `.sh` / `.yml` 恒为 LF、`.cmd` 恒为 CRLF，跨平台不炸脚本），并同时提供：

- **GitHub Actions** ([`.github/workflows/ci.yml`](./.github/workflows/ci.yml))：推送或 PR 到 `main` 时自动在 `Node 22` 中执行 `npm ci` → `npm run typecheck` → `npm test` → `npm run build`。
- **GitLab CI** ([`.gitlab-ci.yml`](./.gitlab-ci.yml))：镜像同步至私有 GitLab 时同样执行完整校验，打 Tag（如 `git tag v0.2.0 && git push --tags`）后可手动触发 `docker_release` 构建 `linux/amd64` 镜像。

常用开发校验命令：

```bash
npm run typecheck   # 全工作区 TypeScript 静态类型检查
npm test            # 运行后端核心策略与适配器单元测试
npm run build       # 构建 shared / server / web 生产产物
```
