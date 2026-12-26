import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import type {
  BacktestRequest,
  BarData,
  StrategyAnalysisResult,
  StrategyMarker,
} from '@trading-board/shared';
import type {
  FetchKlinesParams,
  FetchKlinesResult,
  MarketAdapter,
} from '../src/adapters/types.js';
import {
  registerBacktestRoutes,
  runBacktestOnBars,
} from '../src/backtest/backtestEngine.js';
import { loadHistoricalBars } from '../src/backtest/historyLoader.js';
import { StrategyRegistry } from '../src/strategies/registry.js';
import type { StrategyPlugin } from '../src/strategies/types.js';

const BASE_TS = Date.UTC(2026, 0, 1, 0, 0, 0);
const BAR_STEP_MS = 900_000; // 15m

function makeSyntheticBars(
  count: number,
  priceAt: (index: number) => { open: number; high: number; low: number; close: number },
): BarData[] {
  return Array.from({ length: count }, (_, i) => {
    const ohlc = priceAt(i);
    return {
      timestamp: BASE_TS + i * BAR_STEP_MS,
      open: ohlc.open,
      high: ohlc.high,
      low: ohlc.low,
      close: ohlc.close,
      volume: 1000,
    };
  });
}

function makeMockPlugin(
  id: string,
  buildMarkers: (bars: BarData[]) => StrategyMarker[],
): StrategyPlugin {
  return {
    meta: {
      id,
      name: `Mock ${id}`,
      description: 'Test mock plugin',
      category: 'signal',
      kind: 'builtin',
      overlay: true,
      removable: false,
      paramsSchema: [],
    },
    analyze(bars): StrategyAnalysisResult {
      return {
        strategyId: id,
        strategyName: `Mock ${id}`,
        computedAt: Date.now(),
        durationMs: 0,
        lines: [],
        zones: [],
        markers: buildMarkers(bars),
        plots: [],
      };
    },
  };
}

function assertAllFinite(obj: unknown, label = 'root'): void {
  if (typeof obj === 'number') {
    assert.ok(Number.isFinite(obj), `Expected finite number at ${label}, got ${obj}`);
    return;
  }
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => assertAllFinite(item, `${label}[${idx}]`));
    return;
  }
  if (obj && typeof obj === 'object') {
    for (const [key, val] of Object.entries(obj)) {
      assertAllFinite(val, `${label}.${key}`);
    }
  }
}

test('runBacktestOnBars executes next-bar-open fills with exact fee & slippage math on 2-trade sequence', async () => {
  const opens = Array.from({ length: 40 }, () => 100);
  opens[11] = 100; // Trade 1 entry open
  opens[16] = 120; // Trade 1 exit open
  opens[21] = 110; // Trade 2 entry open
  opens[26] = 99; // Trade 2 exit open

  const bars = makeSyntheticBars(40, (i) => {
    const p = opens[i]!;
    return { open: p, high: p + 1, low: p - 1, close: p };
  });

  const plugin = makeMockPlugin('test:two-trades', (input) => [
    {
      id: 'm1',
      timestamp: input[10]!.timestamp,
      price: input[10]!.close,
      text: 'BUY',
      position: 'below',
      color: '#089981',
      signal: 'buy',
    },
    {
      id: 'm2',
      timestamp: input[15]!.timestamp,
      price: input[15]!.close,
      text: 'SELL',
      position: 'above',
      color: '#f23645',
      signal: 'sell',
    },
    {
      id: 'm3',
      timestamp: input[20]!.timestamp,
      price: input[20]!.close,
      text: 'BUY',
      position: 'below',
      color: '#089981',
      signal: 'buy',
    },
    {
      id: 'm4',
      timestamp: input[25]!.timestamp,
      price: input[25]!.close,
      text: 'SELL',
      position: 'above',
      color: '#f23645',
      signal: 'sell',
    },
  ]);

  const initialCapital = 10_000;
  const feeRatePct = 0.1;
  const slippagePct = 0.05;
  const feeRate = feeRatePct / 100;
  const slip = slippagePct / 100;

  const res = await runBacktestOnBars(
    bars,
    plugin,
    {
      market: 'crypto',
      symbol: 'BTC-USDT',
      interval: '15m',
      strategyId: plugin.meta.id,
      initialCapital,
      feeRatePct,
      slippagePct,
      positionSizePct: 100,
      allowShort: false,
      walkForward: false,
    },
    'mock',
  );

  // Hand-computed exact math for Trade 1
  const t1EntryPrice = 100 * (1 + slip);
  const t1ExitPrice = 120 * (1 - slip);
  const t1Notional = initialCapital / (1 + feeRate);
  const t1Qty = t1Notional / t1EntryPrice;
  const t1EntryFee = t1Notional * feeRate;
  const t1ExitNotional = t1Qty * t1ExitPrice;
  const t1ExitFee = t1ExitNotional * feeRate;
  const t1Settlement = t1ExitNotional - t1ExitFee;
  const t1Pnl = t1Settlement - initialCapital;

  // Hand-computed exact math for Trade 2 (compounded)
  const t2EntryPrice = 110 * (1 + slip);
  const t2ExitPrice = 99 * (1 - slip);
  const t2Notional = t1Settlement / (1 + feeRate);
  const t2Qty = t2Notional / t2EntryPrice;
  const t2EntryFee = t2Notional * feeRate;
  const t2ExitNotional = t2Qty * t2ExitPrice;
  const t2ExitFee = t2ExitNotional * feeRate;
  const t2Settlement = t2ExitNotional - t2ExitFee;
  const t2Pnl = t2Settlement - t1Settlement;

  assert.equal(res.trades.length, 2);
  const [trade1, trade2] = res.trades;
  assert.ok(trade1 && trade2);

  // Next-bar open timestamps
  assert.equal(trade1.entryTime, bars[11]!.timestamp);
  assert.equal(trade1.exitTime, bars[16]!.timestamp);
  assert.equal(trade2.entryTime, bars[21]!.timestamp);
  assert.equal(trade2.exitTime, bars[26]!.timestamp);

  // Exact fill prices, fees, and PnL
  assert.ok(Math.abs(trade1.entryPrice - t1EntryPrice) < 1e-5);
  assert.ok(Math.abs(trade1.exitPrice - t1ExitPrice) < 1e-5);
  assert.ok(Math.abs(trade1.fee - (t1EntryFee + t1ExitFee)) < 1e-3);
  assert.ok(Math.abs(trade1.pnl - t1Pnl) < 0.02);

  assert.ok(Math.abs(trade2.entryPrice - t2EntryPrice) < 1e-5);
  assert.ok(Math.abs(trade2.exitPrice - t2ExitPrice) < 1e-5);
  assert.ok(Math.abs(trade2.fee - (t2EntryFee + t2ExitFee)) < 1e-3);
  assert.ok(Math.abs(trade2.pnl - t2Pnl) < 0.02);

  assert.equal(res.metrics.totalTrades, 2);
  assert.equal(res.metrics.winningTrades, 1);
  assert.equal(res.metrics.losingTrades, 1);
  assert.equal(res.metrics.winRatePct, 50);
  assert.ok(Math.abs(res.metrics.finalEquity - t2Settlement) < 0.02);
  assert.ok(
    Math.abs(res.metrics.finalEquity - (initialCapital + trade1.pnl + trade2.pnl)) < 0.05,
  );
  assert.ok(
    Math.abs(
      res.metrics.profitFactor - Math.round((t1Pnl / Math.abs(t2Pnl)) * 100) / 100,
    ) <= 0.01,
  );
  assert.equal(res.replayOverlay.markers.length, 4);
  assert.equal(res.replayOverlay.lines.length, 2);
  assertAllFinite(res.metrics, 'metrics');
});

test('Stop-loss and take-profit execution honors conservative SL-first ordering when both hit in same candle', async () => {
  // Case 1: Take-profit hit cleanly
  const tpBars = makeSyntheticBars(35, (i) => {
    if (i === 13) return { open: 100, high: 108, low: 99, close: 107 };
    return { open: 100, high: 101, low: 99, close: 100 };
  });
  const buyAt10 = makeMockPlugin('test:sl-tp', (input) => [
    {
      id: 'buy-10',
      timestamp: input[10]!.timestamp,
      price: input[10]!.close,
      text: 'BUY',
      position: 'below',
      color: '#089981',
      signal: 'buy',
    },
  ]);

  const tpRes = await runBacktestOnBars(tpBars, buyAt10, {
    market: 'crypto',
    symbol: 'ETH-USDT',
    interval: '15m',
    strategyId: buyAt10.meta.id,
    initialCapital: 10_000,
    feeRatePct: 0,
    slippagePct: 0,
    stopLossPct: 3,
    takeProfitPct: 6,
  });

  assert.equal(tpRes.trades.length, 1);
  assert.equal(tpRes.trades[0]!.exitReason, 'take_profit');
  assert.equal(tpRes.trades[0]!.exitPrice, 106);
  assert.equal(tpRes.trades[0]!.exitTime, tpBars[13]!.timestamp);
  assert.ok(tpRes.trades[0]!.pnl > 0);

  // Case 2: Both SL (97) and TP (106) crossed inside bar 13 -> SL MUST trigger conservatively!
  const bothHitLongBars = makeSyntheticBars(35, (i) => {
    if (i === 13) return { open: 100, high: 112, low: 94, close: 110 };
    return { open: 100, high: 101, low: 99, close: 100 };
  });

  const bothLongRes = await runBacktestOnBars(bothHitLongBars, buyAt10, {
    market: 'crypto',
    symbol: 'ETH-USDT',
    interval: '15m',
    strategyId: buyAt10.meta.id,
    initialCapital: 10_000,
    feeRatePct: 0,
    slippagePct: 0,
    stopLossPct: 3,
    takeProfitPct: 6,
  });

  assert.equal(bothLongRes.trades.length, 1);
  assert.equal(bothLongRes.trades[0]!.exitReason, 'stop_loss');
  assert.equal(bothLongRes.trades[0]!.exitPrice, 97);
  assert.equal(bothLongRes.trades[0]!.exitTime, bothHitLongBars[13]!.timestamp);
  assert.ok(bothLongRes.trades[0]!.pnl < 0);

  // Case 3: Short position where same bar crosses both SL (103) and TP (94) -> SL MUST trigger!
  const sellAt10 = makeMockPlugin('test:short-sl-tp', (input) => [
    {
      id: 'sell-10',
      timestamp: input[10]!.timestamp,
      price: input[10]!.close,
      text: 'SELL',
      position: 'above',
      color: '#f23645',
      signal: 'sell',
    },
  ]);

  const bothShortRes = await runBacktestOnBars(bothHitLongBars, sellAt10, {
    market: 'crypto',
    symbol: 'ETH-USDT',
    interval: '15m',
    strategyId: sellAt10.meta.id,
    initialCapital: 10_000,
    feeRatePct: 0,
    slippagePct: 0,
    stopLossPct: 3,
    takeProfitPct: 6,
    allowShort: true,
  });

  assert.equal(bothShortRes.trades.length, 1);
  assert.equal(bothShortRes.trades[0]!.side, 'short');
  assert.equal(bothShortRes.trades[0]!.exitReason, 'stop_loss');
  assert.equal(bothShortRes.trades[0]!.exitPrice, 103);
  assert.ok(bothShortRes.trades[0]!.pnl < 0);
});

test('allowShort: true opens short on sell signal and profits on downward move', async () => {
  const bars = makeSyntheticBars(40, (i) => {
    let price = 120;
    if (i >= 11 && i <= 20) {
      price = 120 - (i - 11) * 3; // drops toward 90
    } else if (i >= 21) {
      price = 90 + (i - 21) * 1; // bounces after bar 21
    }
    return { open: price, high: price + 1, low: price - 1, close: price };
  });

  const plugin = makeMockPlugin('test:short-profit', (input) => [
    {
      id: 's1',
      timestamp: input[10]!.timestamp,
      price: input[10]!.close,
      text: 'SHORT',
      position: 'above',
      color: '#f23645',
      signal: 'sell',
    },
    {
      id: 'b1',
      timestamp: input[20]!.timestamp,
      price: input[20]!.close,
      text: 'BUY',
      position: 'below',
      color: '#089981',
      signal: 'buy',
    },
  ]);

  const res = await runBacktestOnBars(bars, plugin, {
    market: 'crypto',
    symbol: 'SOL-USDT',
    interval: '1h',
    strategyId: plugin.meta.id,
    initialCapital: 10_000,
    feeRatePct: 0.1,
    slippagePct: 0.05,
    allowShort: true,
  });

  assert.equal(res.trades.length, 2);
  const [shortTrade, longTrade] = res.trades;
  assert.ok(shortTrade && longTrade);

  assert.equal(shortTrade.side, 'short');
  assert.equal(shortTrade.entryTime, bars[11]!.timestamp);
  assert.equal(shortTrade.exitTime, bars[21]!.timestamp);
  assert.equal(shortTrade.exitReason, 'signal');
  assert.ok(shortTrade.pnl > 2000, `Expected strong short profit, got ${shortTrade.pnl}`);
  assert.ok(shortTrade.pnlPct > 20);

  // Opposite buy signal reversed into a long closed at end_of_test
  assert.equal(longTrade.side, 'long');
  assert.equal(longTrade.entryTime, bars[21]!.timestamp);
  assert.equal(longTrade.exitReason, 'end_of_test');
  assert.ok(longTrade.pnl > 0);
  assert.ok(res.metrics.finalEquity > 13_000);
});

test('walkForward: true prevents look-ahead bias on retroactive repainting plugin', async () => {
  const bars = makeSyntheticBars(40, (i) => {
    const p = 100 + i * 2;
    return { open: p, high: p + 1, low: p - 1, close: p };
  });

  // Repainting plugin: emits retroactive buy signal at bars[10] ONLY once bars.length >= 25
  const repaintPlugin = makeMockPlugin('test:repainting', (prefix) => {
    if (prefix.length < 25) return [];
    return [
      {
        id: 'retro-1b',
        timestamp: prefix[10]!.timestamp,
        price: prefix[10]!.low,
        text: '1B',
        position: 'below',
        color: '#089981',
        signal: 'buy',
      },
    ];
  });

  // Fast mode sees the retroactive marker at bar 10 and executes at bar 11
  const fastRes = await runBacktestOnBars(bars, repaintPlugin, {
    market: 'us_stock',
    symbol: 'NVDA',
    interval: '15m',
    strategyId: repaintPlugin.meta.id,
    feeRatePct: 0,
    slippagePct: 0,
    walkForward: false,
  });
  assert.equal(fastRes.trades.length, 1);
  assert.equal(fastRes.trades[0]!.entryTime, bars[11]!.timestamp);

  // Walk-forward mode discovers the signal at step i=24 (prefix.length===25) and executes at bar 25!
  const wfRes = await runBacktestOnBars(bars, repaintPlugin, {
    market: 'us_stock',
    symbol: 'NVDA',
    interval: '15m',
    strategyId: repaintPlugin.meta.id,
    feeRatePct: 0,
    slippagePct: 0,
    walkForward: true,
  });
  assert.equal(wfRes.walkForward, true);
  assert.equal(wfRes.trades.length, 1);
  assert.equal(wfRes.trades[0]!.entryTime, bars[25]!.timestamp);
  assert.equal(wfRes.trades[0]!.entryPrice, bars[25]!.open);
  assert.notEqual(wfRes.trades[0]!.entryTime, bars[11]!.timestamp);
});

test('Long histories downsample equityCurve to <= 240 points preserving endpoints, and walkForward caps at 500 bars', async () => {
  const longBars = makeSyntheticBars(620, (i) => {
    const p = 100 + Math.sin(i / 8) * 6 + i * 0.05;
    return { open: p, high: p + 1, low: p - 1, close: p };
  });
  const noop = makeMockPlugin('test:long', () => []);

  const fastRes = await runBacktestOnBars(longBars, noop, {
    market: 'crypto',
    symbol: 'BTC-USDT',
    interval: '15m',
    strategyId: noop.meta.id,
    walkForward: false,
  });
  assert.equal(fastRes.barsTested, 620);
  assert.ok(fastRes.equityCurve.length <= 240);
  assert.equal(fastRes.equityCurve[0]!.timestamp, longBars[0]!.timestamp);
  assert.equal(
    fastRes.equityCurve[fastRes.equityCurve.length - 1]!.timestamp,
    longBars[619]!.timestamp,
  );

  const wfRes = await runBacktestOnBars(longBars, noop, {
    market: 'crypto',
    symbol: 'BTC-USDT',
    interval: '15m',
    strategyId: noop.meta.id,
    walkForward: true,
  });
  assert.equal(wfRes.barsTested, 500);
  assert.equal(wfRes.startTime, longBars[120]!.timestamp);
  assert.equal(wfRes.endTime, longBars[619]!.timestamp);
  assert.ok(wfRes.warnings && wfRes.warnings.some((w) => w.includes('500')));
  assertAllFinite(wfRes.metrics, 'wfLong.metrics');
});

test('Insufficient bars (< 30) returns finite zero metrics with warning and no NaN/Infinity', async () => {
  const shortBars = makeSyntheticBars(12, (i) => {
    const p = 100 + i;
    return { open: p, high: p + 1, low: p - 1, close: p };
  });
  const plugin = makeMockPlugin('test:noop', () => []);

  const res = await runBacktestOnBars(shortBars, plugin, {
    market: 'crypto',
    symbol: 'BTC-USDT',
    interval: '1d',
    strategyId: plugin.meta.id,
    initialCapital: 25_000,
  });

  assert.equal(res.barsTested, 12);
  assert.equal(res.trades.length, 0);
  assert.equal(res.metrics.totalTrades, 0);
  assert.equal(res.metrics.initialCapital, 25_000);
  assert.equal(res.metrics.finalEquity, 25_000);
  assert.equal(res.metrics.totalReturnPct, 0);
  assert.equal(res.metrics.maxDrawdownPct, 0);
  assert.equal(res.metrics.profitFactor, 0);
  assert.equal(res.metrics.sharpeRatio, 0);
  assert.equal(res.equityCurve.length, 12);
  assert.ok(res.warnings && res.warnings.length >= 1);
  assertAllFinite(res.metrics, 'shortBars.metrics');
  assertAllFinite(res.equityCurve, 'shortBars.equityCurve');

  // Empty bars edge case
  const emptyRes = await runBacktestOnBars([], plugin, {
    market: 'crypto',
    symbol: 'BTC-USDT',
    interval: '1d',
    strategyId: plugin.meta.id,
  });
  assert.equal(emptyRes.barsTested, 0);
  assert.equal(emptyRes.trades.length, 0);
  assertAllFinite(emptyRes.metrics, 'emptyBars.metrics');
});

test('loadHistoricalBars paginates, deduplicates, enforces targetCount, and serves from cache on 2nd call', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tb-backtest-cache-'));
  try {
    // 220 unique bars sorted oldest -> newest
    const allBars = makeSyntheticBars(220, (i) => {
      const p = 50 + i * 0.5;
      return { open: p, high: p + 1, low: p - 1, close: p };
    });

    let fetchCalls = 0;
    const beforeArgs: Array<number | undefined> = [];

    const mockAdapter: MarketAdapter = {
      market: 'crypto',
      providerName: 'MockOKX',
      isRealtime: false,
      isConnected: () => true,
      async fetchKlines(params: FetchKlinesParams): Promise<FetchKlinesResult> {
        fetchCalls++;
        beforeArgs.push(params.before);

        // Return 70 bars per page with 5 overlapping bars to verify deduplication
        const eligible =
          params.before === undefined
            ? allBars
            : allBars.filter((b) => b.timestamp <= params.before!);
        const slice = eligible.slice(-70);
        const earliest = slice[0]?.timestamp ?? 0;
        const hasMore = earliest > allBars[0]!.timestamp;

        return {
          bars: slice,
          hasMore,
          provider: 'MockOKX',
        };
      },
      async fetchTickers() {
        return [];
      },
      async searchSymbols() {
        return [];
      },
      subscribeBar() {
        return () => {};
      },
      close() {},
    };

    // First call: must paginate across multiple pages
    const first = await loadHistoricalBars(mockAdapter, {
      market: 'crypto',
      symbol: 'BTC-USDT',
      interval: '15m',
      targetCount: 150,
      cacheDir: tmpDir,
      cacheTtlMs: 60_000,
    });

    assert.equal(first.fromCache, false);
    assert.equal(first.provider, 'MockOKX');
    assert.equal(first.bars.length, 150);
    assert.ok(fetchCalls >= 3, `Expected >= 3 paginated calls, got ${fetchCalls}`);
    assert.equal(beforeArgs[0], undefined);
    assert.ok(typeof beforeArgs[1] === 'number');

    // Strictly increasing timestamps (no duplicates)
    for (let i = 1; i < first.bars.length; i++) {
      assert.ok(first.bars[i]!.timestamp > first.bars[i - 1]!.timestamp);
    }
    assert.equal(first.bars[first.bars.length - 1]!.timestamp, allBars[219]!.timestamp);

    // Second call: served from temp disk cache without re-calling adapter
    const callsBeforeSecond = fetchCalls;
    const second = await loadHistoricalBars(mockAdapter, {
      market: 'crypto',
      symbol: 'BTC-USDT',
      interval: '15m',
      targetCount: 150,
      cacheDir: tmpDir,
      cacheTtlMs: 60_000,
    });

    assert.equal(second.fromCache, true);
    assert.equal(second.bars.length, 150);
    assert.equal(fetchCalls, callsBeforeSecond);
    assert.deepEqual(second.bars, first.bars);

    // Infinite-loop guard: adapter keeps returning same timestamps with hasMore: true
    let stuckCalls = 0;
    const stuckAdapter: MarketAdapter = {
      ...mockAdapter,
      async fetchKlines(): Promise<FetchKlinesResult> {
        stuckCalls++;
        return {
          bars: allBars.slice(0, 40),
          hasMore: true,
          provider: 'StuckProvider',
        };
      },
    };

    const stuckRes = await loadHistoricalBars(stuckAdapter, {
      market: 'us_stock',
      symbol: 'STUCK',
      interval: '1h',
      targetCount: 200,
      cacheDir: tmpDir,
      cacheTtlMs: 0,
    });
    assert.equal(stuckRes.fromCache, false);
    assert.equal(stuckRes.bars.length, 40);
    assert.equal(stuckCalls, 2, 'Should stop immediately when oldest timestamp stops decreasing');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('registerBacktestRoutes validates inputs, returns 404 for unknown strategy, and runs backtest', async () => {
  const bars = makeSyntheticBars(140, (i) => {
    const wave = 100 + Math.sin(i / 5) * 10 + i * 0.2;
    return { open: wave, high: wave + 1.5, low: wave - 1.5, close: wave + 0.5 };
  });

  const mockAdapter: MarketAdapter = {
    market: 'crypto',
    providerName: 'MockAdapter',
    isRealtime: false,
    isConnected: () => true,
    async fetchKlines(): Promise<FetchKlinesResult> {
      return { bars, hasMore: false, provider: 'MockAdapter' };
    },
    async fetchTickers() {
      return [];
    },
    async searchSymbols() {
      return [];
    },
    subscribeBar() {
      return () => {};
    },
    close() {},
  };

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tb-backtest-route-'));
  const registry = new StrategyRegistry();
  const app = Fastify({ logger: false });
  registerBacktestRoutes(
    app,
    { crypto: mockAdapter, us_stock: mockAdapter },
    registry,
    { cacheDir: tmpDir },
  );

  try {
    // Invalid market -> 400
    const badMarket = await app.inject({
      method: 'POST',
      url: '/api/backtest',
      payload: {
        market: 'forex',
        symbol: 'EURUSD',
        interval: '15m',
        strategyId: 'builtin:chanlun',
      },
    });
    assert.equal(badMarket.statusCode, 400);

    // Unknown strategy -> 404
    const missingStrategy = await app.inject({
      method: 'POST',
      url: '/api/backtest',
      payload: {
        market: 'crypto',
        symbol: 'BTC-USDT',
        interval: '15m',
        strategyId: 'builtin:nonexistent',
      } satisfies BacktestRequest,
    });
    assert.equal(missingStrategy.statusCode, 404);

    // Valid request -> 200
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/backtest',
      payload: {
        market: 'crypto',
        symbol: 'BTC-USDT',
        interval: '15m',
        strategyId: 'builtin:chanlun',
        barCount: 140,
        walkForward: false,
      } satisfies BacktestRequest,
    });
    assert.equal(okRes.statusCode, 200);
    const body = okRes.json();
    assert.equal(body.strategyId, 'builtin:chanlun');
    assert.equal(body.barsTested, 140);
    assert.ok(Array.isArray(body.warnings) && body.warnings.length >= 1);
    assertAllFinite(body.metrics, 'route.metrics');
  } finally {
    await app.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
