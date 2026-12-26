# TradingBoard 策略 + Webhook 预警 + 历史回测 并发实施计划

> **For agentic workers:** Three independent tracks run concurrently in separate Git child worktrees (`track-strategies`, `track-alerts`, `track-backtest`) from the shared contract commit on `main`. Each worker edits ONLY its owned files and verifies with `npm.cmd run typecheck`, `npm.cmd test`, and `npm.cmd run build`.

**Goal:** Deliver 2 recommended buy/sell strategies, 24/7 closed-bar Webhook alerting (Feishu/Bark/Generic + UI), and an anti-lookahead historical backtest engine + report UI with chart replay.

**Architecture:** Lock shared types & `classifyMarkerSignal` in `packages/shared/src/index.ts`, execute 3 disjoint worktrees in parallel, merge into `main`, wire glue points in `apps/server/src/index.ts` and `apps/web/src/{App,TopToolbar,ChartCanvas,useBoardStore}`, then verify and redeploy locally on port 4100.

**Tech Stack:** TypeScript 5.9, Fastify 5, React 19, Zustand 5, Tailwind CSS 4, KLineChart 10, Node built-in `node:test` + `tsx`.

**Spec:** `docs/superpowers/specs/2026-12-27-strategies-alerts-backtest-design.md`

## Global Constraints
- Zero new npm dependencies; use Node built-in APIs (`node:crypto`, `node:fs/promises`, `fetch`).
- Strict TypeScript compilation (`npm.cmd run typecheck`) and `npm.cmd test` must exit 0.
- All outbound Webhook URLs validated via `validateBridgeUrl` from `apps/server/src/config.ts`.
- All strategies emit `StrategyMarker` with explicit `signal: 'buy' | 'sell'` where applicable.
- Disjoint file ownership across the 3 parallel tracks so merges are conflict-free.

## Review Focus
- **SSRF / invalid webhook URLs:** Reject `file://`, `169.254.169.254`, and malformed URLs on both channel creation and test-push.
- **Alert spam & repainting:** Evaluate only closed bars (`bars.slice(0, -1)` when last bar is still forming) and dedupe by `(ruleId, symbol, interval, strategyId, barTimestamp, signal)` + cooldown window.
- **Look-ahead bias in backtesting:** In `walkForward: true` mode, only execute signals whose timestamp is confirmed on or before the current bar (recomputing on prefix slices), and always fill at next bar open.
- **Short history / insufficient bars:** Both new strategies, alert watcher, and backtest engine handle `< 20` bars gracefully without throwing or dividing by zero (`NaN`/`Infinity` metrics).
- **Stop-loss & take-profit intra-bar ordering:** When both SL and TP are hit inside the same candle, take the conservative adverse outcome (stop-loss first) to avoid optimistic bias.

---

### Track 1: 推荐买卖点策略 (`track-strategies`)

**Owned Files:**
- Create: `strategies/supertrend-ema200.mjs`
- Create: `apps/server/src/strategies/builtins/resonance.ts`
- Modify: `apps/server/src/strategies/builtins/chanlun.ts` (add `signal: 'buy' | 'sell'` on BSP markers)
- Modify: `apps/server/src/strategies/registry.ts` (register `resonancePlugin` in `builtins`)
- Create: `apps/server/test/strategies.test.ts`

**Interfaces:**
- Consumes: `chanlunPlugin`, `smcPlugin`, `@trading-board/shared` (`StrategyMarker`, `classifyMarkerSignal`).
- Produces:
  - Local hot-plug strategy `local:supertrend-ema200` (`strategies/supertrend-ema200.mjs`) with params `atrPeriod`, `multiplier`, `emaPeriod`, `adxPeriod`, `minAdx`.
  - Builtin strategy `builtin:resonance` (`resonancePlugin` in `apps/server/src/strategies/builtins/resonance.ts`) with params `swingLength`, `biMode`, `requireZoneTouch`, `lookbackBars`.

---

### Track 2: 后台监控与 Webhook 手机推送 (`track-alerts`)

**Owned Files:**
- Create: `apps/server/src/alerts/webhookSender.ts`
- Create: `apps/server/src/alerts/alertService.ts`
- Create: `apps/web/src/services/alertsApi.ts`
- Create: `apps/web/src/components/AlertDrawer.tsx`
- Create: `apps/server/test/alerts.test.ts`

**Interfaces:**
- Consumes: `MarketAdapter`, `StrategyRegistry`, `config`, `validateBridgeUrl`, `@trading-board/shared` alert types & `classifyMarkerSignal`.
- Produces:
  - `sendWebhookNotification(channel, payload)` & `buildFeishuSign(timestampSec, secret)` in `apps/server/src/alerts/webhookSender.ts`.
  - `AlertService` class + `registerAlertRoutes(app, alertService)` in `apps/server/src/alerts/alertService.ts`.
  - `<AlertDrawer open={boolean} onClose={() => void} />` in `apps/web/src/components/AlertDrawer.tsx`.

---

### Track 3: 内置历史回测引擎与报告面板 (`track-backtest`)

**Owned Files:**
- Create: `apps/server/src/backtest/historyLoader.ts`
- Create: `apps/server/src/backtest/backtestEngine.ts`
- Create: `apps/web/src/services/backtestApi.ts`
- Create: `apps/web/src/components/BacktestDrawer.tsx`
- Create: `apps/server/test/backtest.test.ts`

**Interfaces:**
- Consumes: `MarketAdapter`, `StrategyRegistry`, `config`, `@trading-board/shared` backtest types & `classifyMarkerSignal`.
- Produces:
  - `loadHistoricalBars(adapter, params)` with local cache in `config.dataDir/cache` (`apps/server/src/backtest/historyLoader.ts`).
  - `runBacktestOnBars(bars, plugin, req)` & `registerBacktestRoutes(app, adapters, strategyRegistry)` in `apps/server/src/backtest/backtestEngine.ts`.
  - `<BacktestDrawer open={boolean} onClose={() => void} onApplyOverlay={(overlay: StrategyAnalysisResult | null) => void} activeOverlay={StrategyAnalysisResult | null} />` in `apps/web/src/components/BacktestDrawer.tsx`.

---

### Final Integration (Coordinator on `main`)

**Files:**
- Modify: `apps/server/src/index.ts` (init/start/stop `AlertService`, call `registerAlertRoutes` & `registerBacktestRoutes`)
- Modify: `apps/web/src/stores/useBoardStore.ts` (add `alertPanelOpen`, `backtestPanelOpen`, `backtestOverlay`)
- Modify: `apps/web/src/components/TopToolbar.tsx` (add 「预警推送」 and 「回测」 buttons)
- Modify: `apps/web/src/components/ChartCanvas.tsx` (render `backtestOverlay` alongside active strategy overlays)
- Modify: `apps/web/src/App.tsx` (mount `<AlertDrawer />` and `<BacktestDrawer />`)
