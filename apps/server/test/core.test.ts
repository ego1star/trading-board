import assert from 'node:assert/strict';
import test from 'node:test';
import type { BarData } from '@trading-board/shared';
import { alignTradeTimestamp, detectUsMarketState } from '../src/adapters/alpaca.js';
import { aggregateBarsTo4h } from '../src/adapters/yahoo.js';
import { validateBridgeUrl } from '../src/config.js';
import { chanlunPlugin } from '../src/strategies/builtins/chanlun.js';
import { smcPlugin } from '../src/strategies/builtins/smc.js';
import { precisionFromStep } from '../src/symbols.js';
import { validateClientWsMessage } from '../src/wsHub.js';

function makeSwingAndGapBars(count: number): BarData[] {
  const bars: BarData[] = [];
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);
  let price = 100;

  for (let i = 0; i < count; i++) {
    const phase = i % 24;
    let open = price;
    let close = price;
    let high = price;
    let low = price;

    if (phase < 10) {
      // 上涨波段并刻意制造跳空 FVG + 夹杂阴线形成看涨 OB
      if (phase === 4) {
        open = price + 0.4;
        close = price - 0.5;
        high = open + 0.3;
        low = close - 0.3;
      } else {
        open = price + (phase % 2 === 0 ? 1.8 : 0.4);
        close = open + 1.5;
        high = close + 0.3;
        low = open - 0.2;
      }
    } else if (phase < 16) {
      // 回调并形成下破结构与熊市 FVG
      if (phase === 12) {
        open = price - 0.3;
        close = price + 0.6;
        high = close + 0.2;
        low = open - 0.2;
      } else {
        open = price - (phase % 2 === 0 ? 1.6 : 0.3);
        close = open - 1.4;
        high = open + 0.2;
        low = close - 0.3;
      }
    } else {
      // 震荡抬升
      open = price + 0.2;
      close = open + 0.9;
      high = close + 0.3;
      low = open - 0.2;
    }

    price = close;
    bars.push({
      timestamp: start + i * 900_000,
      open,
      high,
      low,
      close,
      volume: 100 + (i % 7) * 15,
    });
  }

  return bars;
}

test('SMC retains OB zones even when many FVG zones exist', () => {
  const bars = makeSwingAndGapBars(260);
  const res = smcPlugin.analyze(
    bars,
    {
      swingLength: 3,
      showStructure: true,
      showOb: true,
      showFvg: true,
      onlyActiveZones: false,
    },
    { market: 'crypto', symbol: 'BTC-USDT', interval: '15m' },
  );

  const obZones = res.zones.filter((z) => z.group === 'ob');
  const fvgZones = res.zones.filter((z) => z.group === 'fvg');

  assert.ok(fvgZones.length > 0, 'Expected FVG zones');
  assert.ok(obZones.length > 0, 'Expected OB zones not to be truncated by FVG zones');
  assert.ok(obZones.length <= 10, 'OB zones should be capped at 10');
  assert.ok(fvgZones.length <= 10, 'FVG zones should be capped at 10');
});

test('Chanlun produces valid structure output on multi-wave bars', () => {
  const bars = makeSwingAndGapBars(220);
  const res = chanlunPlugin.analyze(
    bars,
    { biMode: 'strict', showBi: true, showSegment: true, showZhongshu: true, showBsp: true },
    { market: 'crypto', symbol: 'BTC-USDT', interval: '15m' },
  );

  assert.equal(res.error, undefined);
  assert.ok(res.lines.length >= 1, 'Expected at least bi lines');
  assert.ok(Number(res.summary?.['笔数']) >= 2);
});

test('Alpaca alignTradeTimestamp aligns 1w bars to Monday 00:00 UTC', () => {
  // 2026-06-17 是周三
  const wedTs = Date.UTC(2026, 5, 17, 15, 30, 0);
  const aligned = alignTradeTimestamp(wedTs, '1w');
  const d = new Date(aligned);
  assert.equal(d.getUTCDay(), 1, '1w bar should start on Monday');
  assert.equal(d.toISOString(), '2026-06-15T00:00:00.000Z');
});

test('detectUsMarketState distinguishes PRE, REGULAR, POST, and CLOSED', () => {
  // 2026-01-15 是周四（冬令时 EST = UTC-5）
  assert.equal(detectUsMarketState(new Date('2026-01-15T12:00:00Z')), 'PRE'); // 07:00 ET
  assert.equal(detectUsMarketState(new Date('2026-01-15T16:00:00Z')), 'REGULAR'); // 11:00 ET
  assert.equal(detectUsMarketState(new Date('2026-01-15T22:00:00Z')), 'POST'); // 17:00 ET
  assert.equal(detectUsMarketState(new Date('2026-01-15T02:00:00Z')), 'CLOSED'); // 21:00 ET prev day
  // 2026-01-17 是周六
  assert.equal(detectUsMarketState(new Date('2026-01-17T16:00:00Z')), 'CLOSED');
});

test('Yahoo aggregateBarsTo4h merges hourly OHLCV into 4-hour buckets', () => {
  const base = Date.UTC(2026, 0, 2, 12, 0, 0);
  const hourly: BarData[] = [
    { timestamp: base, open: 10, high: 12, low: 9, close: 11, volume: 100 },
    { timestamp: base + 3_600_000, open: 11, high: 15, low: 10, close: 14, volume: 200 },
    { timestamp: base + 4 * 3_600_000, open: 14, high: 16, low: 13, close: 15, volume: 50 },
  ];
  const merged = aggregateBarsTo4h(hourly);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0], {
    timestamp: base,
    open: 10,
    high: 15,
    low: 9,
    close: 14,
    volume: 300,
  });
  assert.equal(merged[1]?.close, 15);
});

test('validateClientWsMessage accepts valid messages and rejects malformed ones', () => {
  assert.deepEqual(
    validateClientWsMessage({
      type: 'subscribe_bar',
      market: 'crypto',
      symbol: 'btc-usdt',
      interval: '15m',
      extendedHours: false,
    }),
    {
      type: 'subscribe_bar',
      market: 'crypto',
      symbol: 'BTC-USDT',
      interval: '15m',
      extendedHours: false,
    },
  );

  assert.equal(
    validateClientWsMessage({
      type: 'subscribe_bar',
      market: 'forex',
      symbol: 'EURUSD',
      interval: '15m',
    }),
    null,
  );
  assert.equal(
    validateClientWsMessage({
      type: 'subscribe_bar',
      market: 'crypto',
      symbol: 'BTC-USDT',
      interval: '99m',
    }),
    null,
  );
  assert.equal(
    validateClientWsMessage({
      type: 'subscribe_tickers',
      ids: 'not-an-array',
    }),
    null,
  );
  assert.deepEqual(
    validateClientWsMessage({
      type: 'subscribe_tickers',
      ids: ['crypto:BTC-USDT', 'bad-id', 123, 'us_stock:NVDA'],
    }),
    {
      type: 'subscribe_tickers',
      ids: ['crypto:BTC-USDT', 'us_stock:NVDA'],
    },
  );
});

test('validateBridgeUrl allows local/remote HTTP(S) and blocks metadata/non-http URLs', () => {
  assert.equal(
    validateBridgeUrl('http://127.0.0.1:8001/analyze').hostname,
    '127.0.0.1',
  );
  assert.equal(
    validateBridgeUrl('https://bridge.example.com/analyze').protocol,
    'https:',
  );
  assert.throws(() => validateBridgeUrl('file:///etc/passwd'));
  assert.throws(() => validateBridgeUrl('http://169.254.169.254/latest/meta-data/'));
  assert.throws(() => validateBridgeUrl('http://metadata.google.internal/computeMetadata/v1/'));
});

test('precisionFromStep handles decimals and scientific notation', () => {
  assert.equal(precisionFromStep('0.1'), 1);
  assert.equal(precisionFromStep('0.0001'), 4);
  assert.equal(precisionFromStep('1e-8'), 8);
  assert.equal(precisionFromStep('1'), 0);
});
