import type { FastifyInstance } from 'fastify';
import {
  INTERVAL_META,
  classifyMarkerSignal,
  type BacktestEquityPoint,
  type BacktestMetrics,
  type BacktestRequest,
  type BacktestResponse,
  type BacktestTrade,
  type BarData,
  type MarketType,
  type StrategyAnalysisResult,
  type StrategyLine,
  type StrategyMarker,
} from '@trading-board/shared';
import type { MarketAdapter } from '../adapters/types.js';
import type { StrategyRegistry } from '../strategies/registry.js';
import type { StrategyExecutionContext, StrategyPlugin } from '../strategies/types.js';
import { loadHistoricalBars } from './historyLoader.js';

const MIN_BARS_REQUIRED = 30;
const MAX_WALK_FORWARD_BARS = 500;
const MAX_EQUITY_POINTS = 240;
const MS_PER_YEAR = 365 * 86_400_000;
const REPAINT_PRONE_STRATEGY_IDS = new Set([
  'builtin:chanlun',
  'builtin:smc',
  'builtin:resonance',
]);

interface NormalizedBacktestConfig {
  initialCapital: number;
  feeRatePct: number;
  slippagePct: number;
  positionSizePct: number;
  stopLossPct?: number;
  takeProfitPct?: number;
  allowShort: boolean;
  walkForward: boolean;
}

interface ScheduledSignal {
  direction: 'buy' | 'sell';
  reason: string;
}

interface OpenPosition {
  side: 'long' | 'short';
  entryBarIndex: number;
  entryTime: number;
  entryPrice: number;
  quantity: number;
  entryFee: number;
  allocatedCapital: number;
  notional: number;
  entryReason: string;
  stopLossPrice?: number;
  takeProfitPrice?: number;
}

function safeRound(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function normalizeConfig(req: BacktestRequest): NormalizedBacktestConfig {
  const rawCapital = Number(req.initialCapital);
  const initialCapital =
    Number.isFinite(rawCapital) && rawCapital > 0
      ? Math.max(100, rawCapital)
      : 10_000;

  const rawFee = req.feeRatePct === undefined ? 0.1 : Number(req.feeRatePct);
  const feeRatePct = Number.isFinite(rawFee)
    ? Math.max(0, Math.min(5, rawFee))
    : 0.1;

  const rawSlip = req.slippagePct === undefined ? 0.05 : Number(req.slippagePct);
  const slippagePct = Number.isFinite(rawSlip)
    ? Math.max(0, Math.min(5, rawSlip))
    : 0.05;

  const rawPosSize =
    req.positionSizePct === undefined ? 100 : Number(req.positionSizePct);
  const positionSizePct = Number.isFinite(rawPosSize)
    ? Math.max(10, Math.min(100, rawPosSize))
    : 100;

  const rawSl = req.stopLossPct === undefined ? NaN : Number(req.stopLossPct);
  const stopLossPct =
    Number.isFinite(rawSl) && rawSl > 0 ? Math.min(99, rawSl) : undefined;

  const rawTp = req.takeProfitPct === undefined ? NaN : Number(req.takeProfitPct);
  const takeProfitPct =
    Number.isFinite(rawTp) && rawTp > 0 ? rawTp : undefined;

  return {
    initialCapital,
    feeRatePct,
    slippagePct,
    positionSizePct,
    stopLossPct,
    takeProfitPct,
    allowShort: Boolean(req.allowShort),
    walkForward: Boolean(req.walkForward),
  };
}

function sanitizeBars(bars: BarData[]): BarData[] {
  const map = new Map<number, BarData>();
  for (const b of bars) {
    if (
      b &&
      Number.isFinite(b.timestamp) &&
      Number.isFinite(b.open) &&
      Number.isFinite(b.high) &&
      Number.isFinite(b.low) &&
      Number.isFinite(b.close) &&
      b.open > 0 &&
      b.close > 0
    ) {
      map.set(b.timestamp, b);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function findBarIndexForTimestamp(
  bars: BarData[],
  tsToIndex: Map<number, number>,
  timestamp: number,
): number | undefined {
  const exact = tsToIndex.get(timestamp);
  if (exact !== undefined) return exact;
  if (bars.length === 0) return undefined;
  if (timestamp < bars[0]!.timestamp || timestamp > bars[bars.length - 1]!.timestamp) {
    return undefined;
  }

  let lo = 0;
  let hi = bars.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid]!.timestamp <= timestamp) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans >= 0 ? ans : undefined;
}

function downsampleEquityCurve(
  points: BacktestEquityPoint[],
  maxPoints: number,
): BacktestEquityPoint[] {
  if (points.length <= maxPoints) {
    return points.map((p) => ({
      timestamp: p.timestamp,
      equity: safeRound(p.equity, 2),
      drawdownPct: safeRound(p.drawdownPct, 2),
    }));
  }

  const sampled: BacktestEquityPoint[] = [];
  const lastIndex = points.length - 1;
  let prevIdx = -1;
  for (let k = 0; k < maxPoints; k++) {
    const idx = Math.round((k * lastIndex) / (maxPoints - 1));
    if (idx === prevIdx) continue;
    prevIdx = idx;
    const pt = points[idx]!;
    sampled.push({
      timestamp: pt.timestamp,
      equity: safeRound(pt.equity, 2),
      drawdownPct: safeRound(pt.drawdownPct, 2),
    });
  }
  return sampled;
}

function computeSharpeRatio(
  equityPoints: BacktestEquityPoint[],
  intervalMs: number,
): number {
  if (equityPoints.length < 3 || !Number.isFinite(intervalMs) || intervalMs <= 0) {
    return 0;
  }

  const returns: number[] = [];
  for (let i = 1; i < equityPoints.length; i++) {
    const prev = equityPoints[i - 1]!.equity;
    const curr = equityPoints[i]!.equity;
    if (prev > 0 && Number.isFinite(curr)) {
      returns.push((curr - prev) / prev);
    }
  }

  if (returns.length < 2) return 0;

  let sum = 0;
  for (const r of returns) sum += r;
  const mean = sum / returns.length;

  let sqDiff = 0;
  for (const r of returns) {
    const d = r - mean;
    sqDiff += d * d;
  }
  const variance = sqDiff / (returns.length - 1);
  const std = Math.sqrt(variance);

  if (!Number.isFinite(std) || std <= 1e-12) return 0;

  const periodsPerYear = MS_PER_YEAR / intervalMs;
  const annualized = (mean / std) * Math.sqrt(periodsPerYear);
  return safeRound(annualized, 2);
}

function formatExitLabel(trade: BacktestTrade): string {
  const sign = trade.pnlPct >= 0 ? '+' : '';
  const pct = `${sign}${trade.pnlPct.toFixed(1)}%`;
  switch (trade.exitReason) {
    case 'stop_loss':
      return `止损 ${pct}`;
    case 'take_profit':
      return `止盈 ${pct}`;
    case 'end_of_test':
      return `收盘平仓 ${pct}`;
    case 'signal':
    default:
      return `${trade.side === 'long' ? '平多' : '平空'} ${pct}`;
  }
}

function buildReplayOverlay(
  plugin: StrategyPlugin,
  trades: BacktestTrade[],
  metrics: BacktestMetrics,
  durationMs: number,
): StrategyAnalysisResult {
  const markers: StrategyMarker[] = [];
  const lines: StrategyLine[] = [];

  for (const trade of trades) {
    const isLong = trade.side === 'long';
    const isWin = trade.pnl >= 0;

    markers.push({
      id: `bt-entry-${trade.id}`,
      timestamp: trade.entryTime,
      price: trade.entryPrice,
      text: isLong ? 'LONG' : 'SHORT',
      position: isLong ? 'below' : 'above',
      color: isLong ? '#089981' : '#f23645',
      textColor: '#ffffff',
      shape: isLong ? 'arrow_up' : 'arrow_down',
      group: 'backtest_entry',
      signal: isLong ? 'buy' : 'sell',
    });

    markers.push({
      id: `bt-exit-${trade.id}`,
      timestamp: trade.exitTime,
      price: trade.exitPrice,
      text: formatExitLabel(trade),
      position: isLong ? 'above' : 'below',
      color: isWin ? '#10b981' : '#ef4444',
      textColor: '#ffffff',
      shape: 'tag',
      group: 'backtest_exit',
    });

    lines.push({
      id: `bt-line-${trade.id}`,
      points: [
        { timestamp: trade.entryTime, price: trade.entryPrice },
        { timestamp: trade.exitTime, price: trade.exitPrice },
      ],
      color: isWin ? '#089981' : '#f23645',
      width: 1.5,
      style: 'dashed',
      group: 'backtest_trade',
    });
  }

  return {
    strategyId: `backtest:${plugin.meta.id}`,
    strategyName: `回测回放 · ${plugin.meta.name}`,
    computedAt: Date.now(),
    durationMs,
    lines,
    zones: [],
    markers,
    plots: [],
    summary: {
      总收益: `${metrics.totalReturnPct >= 0 ? '+' : ''}${metrics.totalReturnPct.toFixed(2)}%`,
      最大回撤: `${metrics.maxDrawdownPct.toFixed(2)}%`,
      胜率: `${metrics.winRatePct.toFixed(1)}%`,
      交易数: metrics.totalTrades,
    },
  };
}

async function extractSignalsFast(
  bars: BarData[],
  plugin: StrategyPlugin,
  req: BacktestRequest,
  ctx: StrategyExecutionContext,
  warnings: string[],
): Promise<Map<number, ScheduledSignal>> {
  const signalsByBar = new Map<number, ScheduledSignal>();
  const tsToIndex = new Map<number, number>();
  for (let i = 0; i < bars.length; i++) {
    tsToIndex.set(bars[i]!.timestamp, i);
  }

  if (REPAINT_PRONE_STRATEGY_IDS.has(plugin.meta.id)) {
    warnings.push(
      `当前策略（${plugin.meta.name}）包含右肩/结构确认逻辑，快速模式可能存在轻微重绘；建议开启「严格防未来函数（Walk-Forward）」模式消除右肩确认偏差。`,
    );
  }

  const analysis = await plugin.analyze(bars, req.params ?? {}, ctx);
  if (analysis.error) {
    warnings.push(`策略执行返回警告：${analysis.error}`);
  }

  const markers = Array.isArray(analysis.markers) ? analysis.markers : [];
  for (const marker of markers) {
    const direction = classifyMarkerSignal(marker);
    if (!direction) continue;
    const barIdx = findBarIndexForTimestamp(bars, tsToIndex, marker.timestamp);
    if (barIdx === undefined || barIdx < 0 || barIdx >= bars.length - 1) continue;
    signalsByBar.set(barIdx, {
      direction,
      reason: (marker.text ?? '').trim() || direction.toUpperCase(),
    });
  }

  return signalsByBar;
}

async function extractSignalsWalkForward(
  bars: BarData[],
  plugin: StrategyPlugin,
  req: BacktestRequest,
  ctx: StrategyExecutionContext,
  warnings: string[],
): Promise<Map<number, ScheduledSignal>> {
  const signalsByBar = new Map<number, ScheduledSignal>();
  const seenSignals = new Set<string>();
  const warmup = Math.min(20, Math.floor(bars.length / 4));
  let lastError: string | undefined;
  let successSteps = 0;

  // 先在 warmup 边界记录已有历史信号，避免开盘瞬间集中触发陈旧信号
  if (warmup > 0 && warmup < bars.length) {
    try {
      const seedSlice = bars.slice(0, warmup);
      const seedCutoffTs = seedSlice[seedSlice.length - 1]!.timestamp;
      const seedAnalysis = await plugin.analyze(seedSlice, req.params ?? {}, ctx);
      if (!seedAnalysis.error) {
        successSteps++;
        for (const marker of seedAnalysis.markers ?? []) {
          const direction = classifyMarkerSignal(marker);
          if (!direction || marker.timestamp > seedCutoffTs) continue;
          seenSignals.add(`${marker.timestamp}|${direction}`);
        }
      }
    } catch {
      // 忽略预热阶段异常
    }
  }

  for (let i = warmup; i <= bars.length - 2; i++) {
    const windowStart = Math.max(0, i + 1 - MAX_WALK_FORWARD_BARS);
    const prefix = bars.slice(windowStart, i + 1);
    const currentTs = bars[i]!.timestamp;

    let analysis: StrategyAnalysisResult;
    try {
      analysis = await plugin.analyze(prefix, req.params ?? {}, ctx);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      continue;
    }

    if (analysis.error) {
      lastError = analysis.error;
      continue;
    }

    successSteps++;
    const markers = Array.isArray(analysis.markers) ? analysis.markers : [];
    const newlyConfirmed: Array<{
      timestamp: number;
      direction: 'buy' | 'sell';
      reason: string;
    }> = [];

    for (const marker of markers) {
      const direction = classifyMarkerSignal(marker);
      if (!direction) continue;
      if (!Number.isFinite(marker.timestamp) || marker.timestamp > currentTs) {
        continue;
      }
      const key = `${marker.timestamp}|${direction}`;
      if (seenSignals.has(key)) continue;
      seenSignals.add(key);
      newlyConfirmed.push({
        timestamp: marker.timestamp,
        direction,
        reason: (marker.text ?? '').trim() || direction.toUpperCase(),
      });
    }

    if (newlyConfirmed.length > 0) {
      newlyConfirmed.sort((a, b) => a.timestamp - b.timestamp);
      const latest = newlyConfirmed[newlyConfirmed.length - 1]!;
      signalsByBar.set(i, {
        direction: latest.direction,
        reason: latest.reason,
      });
    }
  }

  if (successSteps === 0 && lastError) {
    warnings.push(`Walk-Forward 策略执行异常：${lastError}`);
  }

  return signalsByBar;
}

export async function runBacktestOnBars(
  bars: BarData[],
  plugin: StrategyPlugin,
  req: BacktestRequest,
  provider?: string,
): Promise<BacktestResponse> {
  const t0 = performance.now();
  const cfg = normalizeConfig(req);
  const cleanBars = sanitizeBars(bars);
  const warnings: string[] = [];

  if (cleanBars.length < MIN_BARS_REQUIRED) {
    const durationMs = Math.max(0, Math.round(performance.now() - t0));
    const firstClose = cleanBars[0]?.close ?? 0;
    const lastClose = cleanBars[cleanBars.length - 1]?.close ?? 0;
    const buyAndHoldReturnPct =
      cleanBars.length >= 2 && firstClose > 0
        ? safeRound(((lastClose - firstClose) / firstClose) * 100, 2)
        : 0;

    warnings.push(
      `历史 K 线数量不足（当前 ${cleanBars.length} 根，至少需要 ${MIN_BARS_REQUIRED} 根），未执行交易模拟。`,
    );

    const metrics: BacktestMetrics = {
      initialCapital: safeRound(cfg.initialCapital, 2),
      finalEquity: safeRound(cfg.initialCapital, 2),
      totalReturnPct: 0,
      buyAndHoldReturnPct,
      maxDrawdownPct: 0,
      winRatePct: 0,
      profitFactor: 0,
      sharpeRatio: 0,
      totalTrades: 0,
      winningTrades: 0,
      losingTrades: 0,
      avgWinPct: 0,
      avgLossPct: 0,
      totalFees: 0,
    };

    const equityCurve: BacktestEquityPoint[] = cleanBars.map((b) => ({
      timestamp: b.timestamp,
      equity: safeRound(cfg.initialCapital, 2),
      drawdownPct: 0,
    }));

    return {
      market: req.market,
      symbol: req.symbol.trim().toUpperCase(),
      interval: req.interval,
      strategyId: plugin.meta.id,
      strategyName: plugin.meta.name,
      provider: provider || 'local',
      walkForward: cfg.walkForward,
      barsTested: cleanBars.length,
      startTime: cleanBars[0]?.timestamp ?? 0,
      endTime: cleanBars[cleanBars.length - 1]?.timestamp ?? 0,
      durationMs,
      metrics,
      equityCurve,
      trades: [],
      replayOverlay: buildReplayOverlay(plugin, [], metrics, durationMs),
      warnings,
    };
  }

  let activeBars = cleanBars;
  if (cfg.walkForward && cleanBars.length > MAX_WALK_FORWARD_BARS) {
    activeBars = cleanBars.slice(-MAX_WALK_FORWARD_BARS);
    warnings.push(
      `严格防未来函数（Walk-Forward）模式为保证响应速度，已截取最近 ${MAX_WALK_FORWARD_BARS} 根 K 线执行逐根推进（原始共 ${cleanBars.length} 根）。`,
    );
  }

  const ctx: StrategyExecutionContext = {
    market: req.market,
    symbol: req.symbol.trim().toUpperCase(),
    interval: req.interval,
  };

  const signalsByBar = cfg.walkForward
    ? await extractSignalsWalkForward(activeBars, plugin, req, ctx, warnings)
    : await extractSignalsFast(activeBars, plugin, req, ctx, warnings);

  // ===== 组合与撮合模拟器（严格下一根开盘价成交，无未来函数） =====
  const feeRate = cfg.feeRatePct / 100;
  const slip = cfg.slippagePct / 100;
  const posFraction = cfg.positionSizePct / 100;

  let cash = cfg.initialCapital;
  const posState: { current: OpenPosition | null } = { current: null };
  let nextTradeId = 1;
  const trades: BacktestTrade[] = [];
  const rawEquityCurve: BacktestEquityPoint[] = [];
  let peakEquity = cfg.initialCapital;
  let maxDrawdownPct = 0;

  const openPosition = (
    side: 'long' | 'short',
    barIndex: number,
    bar: BarData,
    reason: string,
  ): void => {
    const allocatedCapital = cash * posFraction;
    if (allocatedCapital <= 0 || bar.open <= 0) return;

    const entryPrice =
      side === 'long' ? bar.open * (1 + slip) : bar.open * (1 - slip);
    if (!Number.isFinite(entryPrice) || entryPrice <= 0) return;

    const notional = allocatedCapital / (1 + feeRate);
    const quantity = notional / entryPrice;
    const entryFee = notional * feeRate;
    if (!Number.isFinite(quantity) || quantity <= 0) return;

    cash = Math.max(0, cash - allocatedCapital);

    const stopLossPrice =
      cfg.stopLossPct !== undefined
        ? side === 'long'
          ? entryPrice * (1 - cfg.stopLossPct / 100)
          : entryPrice * (1 + cfg.stopLossPct / 100)
        : undefined;

    const takeProfitPrice =
      cfg.takeProfitPct !== undefined
        ? side === 'long'
          ? entryPrice * (1 + cfg.takeProfitPct / 100)
          : entryPrice * (1 - cfg.takeProfitPct / 100)
        : undefined;

    posState.current = {
      side,
      entryBarIndex: barIndex,
      entryTime: bar.timestamp,
      entryPrice,
      quantity,
      entryFee,
      allocatedCapital,
      notional,
      entryReason: reason,
      stopLossPrice,
      takeProfitPrice,
    };
  };

  const closePosition = (
    rawExitPrice: number,
    applySlippage: boolean,
    exitTime: number,
    exitReason: BacktestTrade['exitReason'],
  ): void => {
    const pos = posState.current;
    if (!pos) return;
    posState.current = null;

    let exitPrice = rawExitPrice;
    if (applySlippage) {
      exitPrice =
        pos.side === 'long'
          ? rawExitPrice * (1 - slip)
          : rawExitPrice * (1 + slip);
    }
    if (!Number.isFinite(exitPrice) || exitPrice < 0) {
      exitPrice = 0;
    }

    const exitNotional = pos.quantity * exitPrice;
    const exitFee = exitNotional * feeRate;
    const totalFee = pos.entryFee + exitFee;

    let settlement: number;
    if (pos.side === 'long') {
      settlement = Math.max(0, exitNotional - exitFee);
    } else {
      const grossPnl = pos.notional - exitNotional;
      settlement = Math.max(0, pos.notional + grossPnl - exitFee);
    }

    cash += settlement;

    const pnl = settlement - pos.allocatedCapital;
    const pnlPct =
      pos.allocatedCapital > 0 ? (pnl / pos.allocatedCapital) * 100 : 0;

    trades.push({
      id: nextTradeId++,
      side: pos.side,
      entryTime: pos.entryTime,
      entryPrice: safeRound(pos.entryPrice, 8),
      exitTime,
      exitPrice: safeRound(exitPrice, 8),
      quantity: safeRound(pos.quantity, 8),
      pnl: safeRound(pnl, 2),
      pnlPct: safeRound(pnlPct, 2),
      fee: safeRound(totalFee, 4),
      entryReason: pos.entryReason,
      exitReason,
    });
  };

  for (let i = 0; i < activeBars.length; i++) {
    const bar = activeBars[i]!;

    // 1. 执行上一根 K 线 (i - 1) 产生的信号（严格在本根开盘价成交）
    if (i > 0) {
      const pending = signalsByBar.get(i - 1);
      if (pending) {
        const cur = posState.current;
        if (!cur) {
          if (pending.direction === 'buy') {
            openPosition('long', i, bar, pending.reason);
          } else if (pending.direction === 'sell' && cfg.allowShort) {
            openPosition('short', i, bar, pending.reason);
          }
        } else if (cur.side === 'long' && pending.direction === 'sell') {
          closePosition(bar.open, true, bar.timestamp, 'signal');
          if (cfg.allowShort) {
            openPosition('short', i, bar, pending.reason);
          }
        } else if (cur.side === 'short' && pending.direction === 'buy') {
          closePosition(bar.open, true, bar.timestamp, 'signal');
          openPosition('long', i, bar, pending.reason);
        }
      }
    }

    // 2. 持仓期间逐根检查日内固定止损 / 止盈（同根同时触发时保守优先止损）
    if (posState.current) {
      const pos = posState.current;
      const isEntryBar = pos.entryBarIndex === i;

      if (pos.side === 'long') {
        const slHit =
          pos.stopLossPrice !== undefined && bar.low <= pos.stopLossPrice;
        const tpHit =
          pos.takeProfitPrice !== undefined && bar.high >= pos.takeProfitPrice;

        if (slHit) {
          const triggerPrice = isEntryBar
            ? pos.stopLossPrice!
            : Math.min(bar.open, pos.stopLossPrice!);
          closePosition(triggerPrice, true, bar.timestamp, 'stop_loss');
        } else if (tpHit) {
          const triggerPrice = isEntryBar
            ? pos.takeProfitPrice!
            : Math.max(bar.open, pos.takeProfitPrice!);
          closePosition(triggerPrice, true, bar.timestamp, 'take_profit');
        }
      } else {
        const slHit =
          pos.stopLossPrice !== undefined && bar.high >= pos.stopLossPrice;
        const tpHit =
          pos.takeProfitPrice !== undefined && bar.low <= pos.takeProfitPrice;

        if (slHit) {
          const triggerPrice = isEntryBar
            ? pos.stopLossPrice!
            : Math.max(bar.open, pos.stopLossPrice!);
          closePosition(triggerPrice, true, bar.timestamp, 'stop_loss');
        } else if (tpHit) {
          const triggerPrice = isEntryBar
            ? pos.takeProfitPrice!
            : Math.min(bar.open, pos.takeProfitPrice!);
          closePosition(triggerPrice, true, bar.timestamp, 'take_profit');
        }
      }
    }

    // 3. 回测最后一根按收盘价盯市平仓
    if (i === activeBars.length - 1 && posState.current) {
      closePosition(bar.close, false, bar.timestamp, 'end_of_test');
    }

    // 4. 记录当前权益与回撤
    let equity = cash;
    if (posState.current) {
      const pos = posState.current;
      if (pos.side === 'long') {
        equity = cash + pos.quantity * bar.close;
      } else {
        const unrealized = (pos.entryPrice - bar.close) * pos.quantity;
        equity = Math.max(0, cash + pos.notional + unrealized);
      }
    }

    if (equity > peakEquity) {
      peakEquity = equity;
    }
    const drawdownPct =
      peakEquity > 0 ? Math.max(0, ((peakEquity - equity) / peakEquity) * 100) : 0;
    if (drawdownPct > maxDrawdownPct) {
      maxDrawdownPct = drawdownPct;
    }

    rawEquityCurve.push({
      timestamp: bar.timestamp,
      equity,
      drawdownPct,
    });
  }

  // ===== 绩效指标汇总 =====
  const finalEquityRaw = cash;
  const totalReturnPct =
    ((finalEquityRaw - cfg.initialCapital) / cfg.initialCapital) * 100;

  const firstClose = activeBars[0]!.close;
  const lastClose = activeBars[activeBars.length - 1]!.close;
  const buyAndHoldReturnPct =
    firstClose > 0 ? ((lastClose - firstClose) / firstClose) * 100 : 0;

  const winningTradesList = trades.filter((t) => t.pnl > 0);
  const losingTradesList = trades.filter((t) => t.pnl < 0);
  const totalTrades = trades.length;
  const winningTrades = winningTradesList.length;
  const losingTrades = losingTradesList.length;
  const winRatePct = totalTrades > 0 ? (winningTrades / totalTrades) * 100 : 0;

  const grossProfit = winningTradesList.reduce((acc, t) => acc + t.pnl, 0);
  const grossLoss = losingTradesList.reduce((acc, t) => acc + Math.abs(t.pnl), 0);
  const profitFactor =
    grossLoss === 0
      ? grossProfit > 0
        ? 99.99
        : 0
      : Math.min(99.99, grossProfit / grossLoss);

  const avgWinPct =
    winningTrades > 0
      ? winningTradesList.reduce((acc, t) => acc + t.pnlPct, 0) / winningTrades
      : 0;
  const avgLossPct =
    losingTrades > 0
      ? losingTradesList.reduce((acc, t) => acc + t.pnlPct, 0) / losingTrades
      : 0;

  const totalFees = trades.reduce((acc, t) => acc + t.fee, 0);
  const intervalMs = INTERVAL_META[req.interval]?.ms ?? 900_000;
  const sharpeRatio = computeSharpeRatio(rawEquityCurve, intervalMs);

  const metrics: BacktestMetrics = {
    initialCapital: safeRound(cfg.initialCapital, 2),
    finalEquity: safeRound(finalEquityRaw, 2),
    totalReturnPct: safeRound(totalReturnPct, 2),
    buyAndHoldReturnPct: safeRound(buyAndHoldReturnPct, 2),
    maxDrawdownPct: safeRound(maxDrawdownPct, 2),
    winRatePct: safeRound(winRatePct, 2),
    profitFactor: safeRound(profitFactor, 2),
    sharpeRatio: safeRound(sharpeRatio, 2),
    totalTrades,
    winningTrades,
    losingTrades,
    avgWinPct: safeRound(avgWinPct, 2),
    avgLossPct: safeRound(avgLossPct, 2),
    totalFees: safeRound(totalFees, 2),
  };

  const durationMs = Math.max(0, Math.round(performance.now() - t0));
  const equityCurve = downsampleEquityCurve(rawEquityCurve, MAX_EQUITY_POINTS);
  const replayOverlay = buildReplayOverlay(plugin, trades, metrics, durationMs);

  return {
    market: req.market,
    symbol: req.symbol.trim().toUpperCase(),
    interval: req.interval,
    strategyId: plugin.meta.id,
    strategyName: plugin.meta.name,
    provider: provider || 'local',
    walkForward: cfg.walkForward,
    barsTested: activeBars.length,
    startTime: activeBars[0]!.timestamp,
    endTime: activeBars[activeBars.length - 1]!.timestamp,
    durationMs,
    metrics,
    equityCurve,
    trades,
    replayOverlay,
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}

export function registerBacktestRoutes(
  app: FastifyInstance,
  adapters: Record<MarketType, MarketAdapter>,
  strategyRegistry: StrategyRegistry,
  options?: { cacheDir?: string },
): void {
  app.post<{ Body: BacktestRequest }>(
    '/api/backtest',
    async (req, reply): Promise<BacktestResponse | void> => {
      const body = req.body;
      if (!body || typeof body !== 'object') {
        reply.code(400).send({ error: 'Invalid backtest payload' });
        return;
      }

      const market = body.market;
      const symbol = typeof body.symbol === 'string' ? body.symbol.trim().toUpperCase() : '';
      const interval = body.interval;
      const strategyId =
        typeof body.strategyId === 'string' ? body.strategyId.trim() : '';

      if (market !== 'crypto' && market !== 'us_stock') {
        reply.code(400).send({ error: 'Invalid market, expected crypto or us_stock' });
        return;
      }
      if (!symbol) {
        reply.code(400).send({ error: 'Missing symbol' });
        return;
      }
      if (!interval || !(interval in INTERVAL_META)) {
        reply.code(400).send({ error: `Invalid interval: ${String(interval)}` });
        return;
      }
      if (!strategyId) {
        reply.code(400).send({ error: 'Missing strategyId' });
        return;
      }

      const plugin = strategyRegistry.getPlugin(strategyId);
      if (!plugin) {
        reply.code(404).send({ error: `未找到策略插件: ${strategyId}` });
        return;
      }

      const adapter = adapters[market];
      let loaded;
      try {
        loaded = await loadHistoricalBars(adapter, {
          market,
          symbol,
          interval,
          targetCount: body.barCount ?? 600,
          extendedHours: body.extendedHours !== false,
          cacheDir: options?.cacheDir,
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : '拉取历史 K 线数据失败';
        reply.code(502).send({ error: message });
        return;
      }

      try {
        return await runBacktestOnBars(
          loaded.bars,
          plugin,
          {
            ...body,
            market,
            symbol,
            interval,
            strategyId,
          },
          loaded.provider,
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : '回测执行失败';
        reply.code(500).send({ error: message });
      }
    },
  );
}
