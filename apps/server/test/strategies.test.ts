import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMarkerSignal, type BarData } from '@trading-board/shared';
import { config } from '../src/config.js';
import { chanlunPlugin } from '../src/strategies/builtins/chanlun.js';
import { resonancePlugin } from '../src/strategies/builtins/resonance.js';
import { loadLocalJsStrategies } from '../src/strategies/localLoader.js';
import { StrategyRegistry } from '../src/strategies/registry.js';

const CTX = {
  market: 'crypto' as const,
  symbol: 'BTC-USDT',
  interval: '15m' as const,
};

/**
 * Generates deterministic synthetic trend-reversal bars designed to trigger:
 * 1) Bullish regime above EMA with pullback + bear->bull SuperTrend flip (BUY)
 * 2) Bearish regime below EMA with bounce + bull->bear SuperTrend flip (SELL)
 */
function makeTrendReversalBars(): BarData[] {
  const bars: BarData[] = [];
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);
  let price = 100;

  const pushBar = (idx: number, delta: number, wick = 0.6) => {
    const open = price;
    const close = Math.max(5, price + delta);
    const high = Math.max(open, close) + wick;
    const low = Math.max(1, Math.min(open, close) - wick);
    price = close;
    bars.push({
      timestamp: start + idx * 900_000,
      open,
      high,
      low,
      close,
      volume: 1000 + (idx % 5) * 100,
    });
  };

  let idx = 0;
  // 1. Steady uptrend to build EMA base below price (80 bars: 100 -> ~180)
  for (let i = 0; i < 80; i++) {
    pushBar(idx++, 1.0 + (i % 3 === 0 ? 0.3 : -0.1), 0.5);
  }
  // 2. Sharp pullback to flip SuperTrend bearish while staying above EMA (10 bars)
  for (let i = 0; i < 10; i++) {
    pushBar(idx++, -2.2, 0.6);
  }
  // 3. Strong resumption rally to flip SuperTrend bullish above EMA with strong ADX (35 bars)
  for (let i = 0; i < 35; i++) {
    pushBar(idx++, 2.4, 0.5);
  }
  // 4. Deep sustained selloff to push price well below EMA (70 bars)
  for (let i = 0; i < 70; i++) {
    pushBar(idx++, -2.3, 0.6);
  }
  // 5. Sharp dead-cat bounce to flip SuperTrend bullish while staying below EMA (12 bars)
  for (let i = 0; i < 12; i++) {
    pushBar(idx++, 2.6, 0.5);
  }
  // 6. Strong breakdown to flip SuperTrend bearish below EMA with strong ADX (40 bars)
  for (let i = 0; i < 40; i++) {
    pushBar(idx++, -2.5, 0.6);
  }

  return bars;
}

/**
 * Generates multi-wave bars with clear Chanlun fractals, zhongshus, MACD divergence,
 * plus SMC BOS/CHoCH, Order Blocks, and Fair Value Gaps so both Chanlun BSPs and
 * SMC+Chanlun resonance triggers occur deterministically.
 */
function makeChanlunSmcWaveBars(): BarData[] {
  const bars: BarData[] = [];
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);

  // Each leg [steps, target, injectSmcZone] moves strictly bar-by-bar to target
  // so every turning point is a single crisp fractal bar (no duplicate-extreme inclusion).
  const legs: Array<[number, number, boolean]> = [
    [8, 160, false], // initial base
    [8, 120, false], // strong down enterBi (large negative MACD)
    [6, 134, false], // zs1 b1 up
    [6, 122, false], // zs1 b2 down
    [6, 133, false], // zs1 b3 up -> zs1 [122, 133]
    [6, 117, false], // divergent leaveBi down -> 1B
    [6, 129, false], // rebound
    [6, 121, false], // higher low -> 2B
    [8, 152, true], // impulse up -> Bull BOS + Bull OB + FVG+
    [6, 138, false], // zs2 b1 down
    [6, 148, false], // zs2 b2 up
    [6, 140, false], // zs2 b3 down -> zs2 [140, 148]
    [8, 166, true], // leaveBi up -> Bull BOS + Bull OB near ~148..150
    [6, 149.2, false], // retest above zs2 zg (148) touching Bull OB -> 3B + OB + BOS!
    [8, 192, false], // strong up enterBi (large positive MACD)
    [6, 178, false], // zs3 b1 down
    [6, 190, false], // zs3 b2 up
    [6, 179, false], // zs3 b3 down -> zs3 [179, 190]
    [6, 195, false], // divergent leaveBi up -> 1S
    [6, 182, false], // pullback
    [6, 191, false], // lower high -> 2S
    [8, 154, true], // breakdown -> Bear CHoCH/BOS + Bear OB
    [6, 166, false], // zs4 b1 up
    [6, 156, false], // zs4 b2 down
    [6, 165, false], // zs4 b3 up -> zs4 [156, 165]
    [8, 136, true], // leaveBi down -> Bear BOS + Bear OB near ~155..157
    [6, 154.6, false], // retest below zs4 zd (156) touching Bear OB -> 3S + OB + BOS!
    [7, 128, false], // continuation down
  ];

  let prevClose = 148;
  let barIdx = 0;

  for (const [steps, target, injectSmcZone] of legs) {
    const startPrice = prevClose;
    const totalDelta = target - startPrice;
    const stepDelta = totalDelta / steps;
    const isUp = totalDelta >= 0;

    for (let s = 1; s <= steps; s++) {
      const targetClose = startPrice + stepDelta * s;
      // Offset open slightly into the step so consecutive bars form clean rising/falling ladders
      // without identical high/low extremes at turning points.
      let open = prevClose + stepDelta * 0.15;
      let close = targetClose;

      if (injectSmcZone && s === 2) {
        // Counter-colored candle right before the BOS breakout candle at s=3/4
        // so SMC anchors its Bull/Bear OB right at the zhongshu edge for clean 3B/3S retests.
        if (isUp) {
          open = targetClose + Math.abs(stepDelta) * 0.45;
          close = targetClose - Math.abs(stepDelta) * 0.15;
        } else {
          open = targetClose - Math.abs(stepDelta) * 0.45;
          close = targetClose + Math.abs(stepDelta) * 0.15;
        }
      } else if (injectSmcZone && s === 5) {
        // Momentum candle creating a Fair Value Gap
        open = prevClose + stepDelta * 0.55;
        close = targetClose + stepDelta * 0.15;
      }

      const bodyHigh = Math.max(open, close);
      const bodyLow = Math.min(open, close);
      const wick = Math.max(0.15, Math.abs(stepDelta) * 0.12);
      const high = bodyHigh + wick;
      const low = bodyLow - wick;

      bars.push({
        timestamp: start + barIdx * 900_000,
        open,
        high,
        low,
        close,
        volume: 500 + (barIdx % 9) * 80,
      });

      prevClose = targetClose;
      barIdx++;
    }
  }

  return bars;
}

function makeShortBars(count: number, flat = false): BarData[] {
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);
  return Array.from({ length: count }, (_, i) => {
    const base = flat ? 100 : 100 + i * 0.5;
    return {
      timestamp: start + i * 900_000,
      open: base,
      high: flat ? 100 : base + 0.5,
      low: flat ? 100 : base - 0.5,
      close: base,
      volume: 100,
    };
  });
}

test('local:supertrend-ema200 loads via loadLocalJsStrategies with required schema', async () => {
  const plugins = await loadLocalJsStrategies(config.strategiesDir);
  const st = plugins.find((p) => p.meta.id === 'local:supertrend-ema200');
  assert.ok(st, 'Expected local:supertrend-ema200 to be loaded from strategies/');
  assert.equal(st.meta.name, 'SuperTrend + EMA200 顺势策略');
  assert.equal(st.meta.category, 'signal');
  assert.equal(st.meta.kind, 'local_js');
  assert.equal(st.meta.overlay, true);

  const paramKeys = st.meta.paramsSchema.map((p) => p.key);
  assert.deepEqual(paramKeys, [
    'atrPeriod',
    'multiplier',
    'emaPeriod',
    'adxPeriod',
    'minAdx',
  ]);
});

test('local:supertrend-ema200 handles < 20 bars and flat bars without error or NaN', async () => {
  const plugins = await loadLocalJsStrategies(config.strategiesDir);
  const st = plugins.find((p) => p.meta.id === 'local:supertrend-ema200');
  assert.ok(st);

  for (const len of [0, 5, 19]) {
    const res = await st.analyze(makeShortBars(len), {}, CTX);
    assert.equal(res.error, undefined);
    assert.equal(res.lines.length, 0);
    assert.equal(res.zones.length, 0);
    assert.equal(res.markers.length, 0);
    assert.equal(res.plots.length, 0);
    assert.equal(res.summary?.['状态'], 'K 线数量不足');
  }

  // Flat 35 bars (zero TR / zero DI) must never produce NaN or Infinity
  const flatRes = await st.analyze(makeShortBars(35, true), {}, CTX);
  assert.equal(flatRes.error, undefined);
  for (const plot of flatRes.plots) {
    for (const pt of plot.points) {
      assert.ok(
        pt.value === null || Number.isFinite(pt.value),
        `Plot ${plot.id} produced non-finite value: ${pt.value}`,
      );
    }
  }
  const adxSummary = flatRes.summary?.['当前ADX'];
  assert.ok(
    adxSummary === '--' || (typeof adxSummary === 'number' && Number.isFinite(adxSummary)),
    `Expected finite ADX or '--', got ${String(adxSummary)}`,
  );
});

test('local:supertrend-ema200 produces clean bull/bear plots, BUY/SELL signals, and respects minAdx', async () => {
  const plugins = await loadLocalJsStrategies(config.strategiesDir);
  const st = plugins.find((p) => p.meta.id === 'local:supertrend-ema200');
  assert.ok(st);

  const bars = makeTrendReversalBars();
  const res = await st.analyze(
    bars,
    { atrPeriod: 10, multiplier: 3, emaPeriod: 100, adxPeriod: 14, minAdx: 18 },
    CTX,
  );

  assert.equal(res.error, undefined);
  assert.equal(res.plots.length, 3);

  const bullPlot = res.plots.find((p) => p.color === '#10b981');
  const bearPlot = res.plots.find((p) => p.color === '#f43f5e');
  const emaPlot = res.plots.find((p) => p.color === '#f59e0b');
  assert.ok(bullPlot, 'Expected emerald bull SuperTrend plot');
  assert.ok(bearPlot, 'Expected rose bear SuperTrend plot');
  assert.ok(emaPlot && emaPlot.style === 'dashed', 'Expected amber dashed EMA plot');

  let bullNonNull = 0;
  let bearNonNull = 0;
  for (let i = 0; i < bars.length; i++) {
    const bVal = bullPlot.points[i]?.value ?? null;
    const sVal = bearPlot.points[i]?.value ?? null;
    const eVal = emaPlot.points[i]?.value ?? null;
    assert.ok(bVal === null || Number.isFinite(bVal));
    assert.ok(sVal === null || Number.isFinite(sVal));
    assert.ok(eVal === null || Number.isFinite(eVal));
    assert.ok(
      !(bVal !== null && sVal !== null),
      `Bull and bear SuperTrend plots must be mutually exclusive at index ${i}`,
    );
    if (bVal !== null) bullNonNull++;
    if (sVal !== null) bearNonNull++;
  }
  assert.ok(bullNonNull > 20, 'Expected bullish SuperTrend segments');
  assert.ok(bearNonNull > 20, 'Expected bearish SuperTrend segments');

  assert.ok(res.markers.length <= 40, 'Markers should be capped to 40');
  const buys = res.markers.filter((m) => m.signal === 'buy');
  const sells = res.markers.filter((m) => m.signal === 'sell');
  assert.ok(buys.length >= 1, 'Expected at least one BUY marker on trend reversal');
  assert.ok(sells.length >= 1, 'Expected at least one SELL marker on trend reversal');

  for (const m of buys) {
    assert.equal(m.signal, 'buy');
    assert.equal(m.text, 'ST 顺势买');
    assert.equal(m.position, 'below');
    assert.equal(m.color, '#089981');
    assert.equal(classifyMarkerSignal(m), 'buy');
  }
  for (const m of sells) {
    assert.equal(m.signal, 'sell');
    assert.equal(m.text, 'ST 顺势卖');
    assert.equal(m.position, 'above');
    assert.equal(m.color, '#f23645');
    assert.equal(classifyMarkerSignal(m), 'sell');
  }

  assert.ok(res.summary && '趋势方向' in res.summary);
  assert.ok(res.summary && '当前ADX' in res.summary);
  assert.ok(res.summary && '触发信号' in res.summary);

  // Check minAdx filtering: stricter minAdx produces fewer or equal signals,
  // and on moderate-volatility choppy-to-trend waves, high minAdx filters signals out.
  const looseRes = await st.analyze(
    bars,
    { atrPeriod: 10, multiplier: 2, emaPeriod: 100, adxPeriod: 14, minAdx: 0 },
    CTX,
  );
  const strictRes = await st.analyze(
    bars,
    { atrPeriod: 10, multiplier: 2, emaPeriod: 100, adxPeriod: 14, minAdx: 45 },
    CTX,
  );
  assert.ok(
    strictRes.markers.length <= looseRes.markers.length,
    'Higher minAdx should never emit more signals than minAdx=0',
  );
  assert.ok(
    strictRes.markers.length < looseRes.markers.length,
    `Expected minAdx=45 (${strictRes.markers.length}) to filter out at least one signal from minAdx=0 (${looseRes.markers.length})`,
  );
});

test('chanlunPlugin emits explicit signal buy/sell on every BSP marker', async () => {
  const bars = makeChanlunSmcWaveBars();
  const res = await chanlunPlugin.analyze(
    bars,
    { biMode: 'loose', showBi: true, showSegment: true, showZhongshu: true, showBsp: true },
    CTX,
  );

  assert.equal(res.error, undefined);
  assert.ok(res.markers.length >= 2, `Expected >= 2 Chanlun BSP markers, got ${res.markers.length}`);

  let buyCount = 0;
  let sellCount = 0;
  for (const m of res.markers) {
    if (/\b[123]B\b/.test(m.text)) {
      assert.equal(m.signal, 'buy', `Expected signal='buy' on marker ${m.text}`);
      assert.equal(classifyMarkerSignal(m), 'buy');
      buyCount++;
    } else if (/\b[123]S\b/.test(m.text)) {
      assert.equal(m.signal, 'sell', `Expected signal='sell' on marker ${m.text}`);
      assert.equal(classifyMarkerSignal(m), 'sell');
      sellCount++;
    } else {
      assert.fail(`Unexpected Chanlun marker text: ${m.text}`);
    }
  }
  assert.ok(buyCount >= 1, 'Expected at least one Chanlun buy BSP marker');
  assert.ok(sellCount >= 1, 'Expected at least one Chanlun sell BSP marker');
});

test('resonancePlugin registers in StrategyRegistry, handles < 20 bars, and filters Chanlun signals with SMC', async () => {
  const registry = new StrategyRegistry();
  await registry.init();

  const metas = registry.listMetas();
  const resMeta = metas.find((m) => m.id === 'builtin:resonance');
  assert.ok(resMeta, 'Expected builtin:resonance in StrategyRegistry');
  assert.equal(resMeta.name, 'SMC + 缠论结构共振 (精选买卖点)');
  assert.equal(resMeta.category, 'signal');
  assert.equal(resMeta.kind, 'builtin');
  assert.equal(resMeta.overlay, true);
  assert.equal(resMeta.removable, false);
  assert.deepEqual(
    resMeta.paramsSchema.map((p) => p.key),
    [
      'biMode',
      'swingLength',
      'zoneTolerancePct',
      'requireZoneConfluence',
      'showSupportZones',
    ],
  );
  assert.ok(
    metas.some((m) => m.id === 'local:supertrend-ema200'),
    'Expected local:supertrend-ema200 in StrategyRegistry',
  );

  // Short bars (< 20) safety check via runBatch
  const [shortRes] = await registry.runBatch(
    makeShortBars(12),
    [{ id: 'builtin:resonance' }],
    CTX,
  );
  assert.ok(shortRes);
  assert.equal(shortRes.error, undefined);
  assert.equal(shortRes.markers.length, 0);
  assert.equal(shortRes.zones.length, 0);
  assert.equal(shortRes.lines.length, 0);
  assert.equal(shortRes.summary?.['缠论原信号'], 0);
  assert.equal(shortRes.summary?.['共振精选'], 0);

  // Multi-wave dataset: compare loose confluence vs strict OB/FVG zone confluence
  const bars = makeChanlunSmcWaveBars();
  const [normalRes, strictZoneRes, hiddenZoneRes] = await registry.runBatch(
    bars,
    [
      {
        id: 'builtin:resonance',
        params: {
          biMode: 'loose',
          swingLength: 3,
          zoneTolerancePct: 1.5,
          requireZoneConfluence: false,
          showSupportZones: true,
        },
      },
      {
        id: 'builtin:resonance',
        params: {
          biMode: 'loose',
          swingLength: 3,
          zoneTolerancePct: 1.5,
          requireZoneConfluence: true,
          showSupportZones: true,
        },
      },
      {
        id: 'builtin:resonance',
        params: {
          biMode: 'loose',
          swingLength: 3,
          zoneTolerancePct: 1.5,
          requireZoneConfluence: false,
          showSupportZones: false,
        },
      },
    ],
    CTX,
  );

  assert.ok(normalRes && strictZoneRes && hiddenZoneRes);
  assert.equal(normalRes.error, undefined);
  assert.equal(strictZoneRes.error, undefined);
  assert.equal(hiddenZoneRes.error, undefined);

  const rawChanCount = Number(normalRes.summary?.['缠论原信号'] ?? 0);
  const resCount = Number(normalRes.summary?.['共振精选'] ?? 0);
  assert.ok(rawChanCount >= 2, `Expected >= 2 raw Chanlun signals, got ${rawChanCount}`);
  assert.ok(resCount >= 1, `Expected >= 1 resonance signal, got ${resCount}`);
  assert.ok(resCount <= rawChanCount, 'Resonance signals must not exceed raw Chanlun signals');
  assert.equal(resCount, normalRes.markers.length);
  assert.ok(normalRes.lines.length >= 1, 'Expected Chanlun bi lines for visual context');

  for (const m of normalRes.markers) {
    assert.ok(
      m.signal === 'buy' || m.signal === 'sell',
      `Expected explicit signal on resonance marker: ${m.text}`,
    );
    assert.equal(classifyMarkerSignal(m), m.signal);
    assert.ok(
      m.text.includes('共振买') || m.text.includes('共振卖'),
      `Expected resonance marker text, got ${m.text}`,
    );
  }

  // requireZoneConfluence: true must be at least as strict as false and match real OB/FVG zones
  assert.ok(
    strictZoneRes.markers.length >= 1,
    `Expected >= 1 strict OB/FVG zone-confluent resonance marker, got ${strictZoneRes.markers.length}`,
  );
  assert.ok(
    strictZoneRes.markers.length < normalRes.markers.length,
    `Expected requireZoneConfluence=true (${strictZoneRes.markers.length}) < false (${normalRes.markers.length})`,
  );
  assert.ok(
    normalRes.zones.length >= 1 && strictZoneRes.zones.length >= 1,
    'Expected highlighted resonance OB/FVG zones when showSupportZones=true',
  );
  const normalTimestamps = new Set(normalRes.markers.map((m) => `${m.timestamp}:${m.signal}`));
  for (const m of strictZoneRes.markers) {
    assert.ok(
      normalTimestamps.has(`${m.timestamp}:${m.signal}`),
      'Every strict zone-confluence marker must also appear in normal mode',
    );
    assert.ok(
      m.text.includes('OB') || m.text.includes('FVG'),
      `Strict zone marker should cite OB or FVG: ${m.text}`,
    );
  }

  // showSupportZones=false hides zones
  assert.equal(hiddenZoneRes.zones.length, 0);

  // Direct plugin invocation sanity check
  const directRes = await resonancePlugin.analyze(makeShortBars(5), {}, CTX);
  assert.equal(directRes.markers.length, 0);
  assert.ok(directRes.summary && 'SMC方向' in directRes.summary);
  assert.ok(directRes.summary && '最新共振' in directRes.summary);
});
