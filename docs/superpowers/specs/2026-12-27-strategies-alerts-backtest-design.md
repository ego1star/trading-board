# TradingBoard 三大增强功能设计文档（策略 + Webhook 预警 + 历史回测）

## 目标与背景

在现有实时看盘工作台基础上，并行落地三项用户已确认的核心能力：
1. **推荐买卖点策略**：新增 `SuperTrend + EMA200 + ADX` 趋势策略（本地热插拔 `.mjs`）与 `SMC + 缠论共振` 复合策略（内置插件）。
2. **后台监控与 Webhook 手机推送**：支持关掉浏览器后 7×24 监控指定标的/周期/策略，在 K 线收盘确认时去重推送到 **飞书机器人（支持加签）**、**Bark（iOS 强提醒）** 与 **通用 JSON Webhook**，并提供网页配置抽屉与测试推送。
3. **内置历史回测引擎与报告面板**：支持自动翻页拉取长历史 K 线并本地缓存，提供标准下一根开盘价撮合（含手续费、滑点、固定止盈/止损）与防未来函数逐根推进模式（Walk-Forward），输出绩效指标、资金曲线、交易明细，并支持一键叠加回放到主 K 线图。

## 架构方案与并发拆分

采用**先锁共享契约、再三线独立并行开发、最后统一胶水集成**的方案：
- 备选方案 A（单线程顺次开发）：慢，且三项功能天然解耦。
- 备选方案 B（三线直接编辑共享入口文件）：`index.ts` / `App.tsx` / `TopToolbar.tsx` 必然产生合并冲突。
- **采用方案 C（共享契约前置 + 零冲突文件所有权拆分）**：先在 `packages/shared` 锁定 `WebhookChannel / AlertRule / AlertLogEntry / BacktestRequest / BacktestResponse / classifyMarkerSignal`，三个 Orca Worker 分别在独立 Git child worktree 开发各自独立文件并导出注册函数/React 抽屉组件，最后主控合并并完成 `index.ts`、`App.tsx`、`TopToolbar.tsx`、`ChartCanvas.tsx`、`useBoardStore.ts` 接入。

## 全局约束
- TypeScript strict 模式通过全工作区 `npm run typecheck`。
- 零新增运行时 npm 依赖（直接复用 Node 22 内置 `crypto`/`fetch`/`fs`、Fastify、React 19、Tailwind v4、lucide-react、KLineChart v10）。
- 所有外部 Webhook URL 必须复用 `validateBridgeUrl` 防止云元数据 SSRF。
- 告警与回测共享 `classifyMarkerSignal` 统一识别所有内置、本地、Pine 与 Python 桥策略的买卖信号。
- 每条开发线必须附带独立单元测试文件并通过 `npm test`。
