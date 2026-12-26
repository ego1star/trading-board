/**
 * 推荐趋势买卖点策略：SuperTrend + EMA200 + ADX 顺势策略
 *
 * - Wilder ATR + SuperTrend 捕捉趋势翻转与动态止损轨道
 * - EMA200 过滤逆势杂波（多头仅在 EMA 上方做多，空头仅在 EMA 下方做空）
 * - Wilder ADX 过滤震荡盘整行情（仅当 ADX >= minAdx 时触发顺势买卖信号）
 */

function toNumber(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function calcTrueRange(bars) {
  const n = bars.length;
  const tr = new Array(n).fill(0);
  if (n === 0) return tr;

  tr[0] = Math.max(0, bars[0].high - bars[0].low);
  for (let i = 1; i < n; i++) {
    const curr = bars[i];
    const prevClose = bars[i - 1].close;
    const hl = curr.high - curr.low;
    const hc = Math.abs(curr.high - prevClose);
    const lc = Math.abs(curr.low - prevClose);
    tr[i] = Math.max(0, hl, hc, lc);
  }
  return tr;
}

function calcWilderAtr(bars, period) {
  const n = bars.length;
  const atr = new Array(n).fill(null);
  if (n === 0) return atr;

  const p = Math.min(period, Math.max(2, n - 1));
  const tr = calcTrueRange(bars);

  let sum = 0;
  for (let i = 0; i < p; i++) {
    sum += tr[i];
  }
  let prev = sum / p;
  atr[p - 1] = prev;

  for (let i = p; i < n; i++) {
    prev = (prev * (p - 1) + tr[i]) / p;
    atr[i] = prev;
  }
  return atr;
}

function calcEma(bars, period) {
  const n = bars.length;
  const out = new Array(n).fill(null);
  if (n === 0) return out;

  const warmup = Math.max(1, Math.min(period, Math.floor(n / 3)));
  const k = 2 / (period + 1);

  let sum = 0;
  for (let i = 0; i < warmup; i++) {
    sum += bars[i].close;
  }
  let prev = sum / warmup;
  out[warmup - 1] = prev;

  for (let i = warmup; i < n; i++) {
    prev = bars[i].close * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function calcWilderAdx(bars, period) {
  const n = bars.length;
  const adx = new Array(n).fill(null);
  if (n < 2 * period) return adx;

  const tr = calcTrueRange(bars);
  const plusDm = new Array(n).fill(0);
  const minusDm = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const upMove = bars[i].high - bars[i - 1].high;
    const downMove = bars[i - 1].low - bars[i].low;
    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
  }

  let smoothTr = 0;
  let smoothPlusDm = 0;
  let smoothMinusDm = 0;
  for (let i = 1; i <= period; i++) {
    smoothTr += tr[i];
    smoothPlusDm += plusDm[i];
    smoothMinusDm += minusDm[i];
  }

  const dx = new Array(n).fill(null);
  const computeDx = (sTr, sPlus, sMinus) => {
    if (sTr <= 0) return 0;
    const plusDi = (100 * sPlus) / sTr;
    const minusDi = (100 * sMinus) / sTr;
    const diSum = plusDi + minusDi;
    return diSum > 0 ? (100 * Math.abs(plusDi - minusDi)) / diSum : 0;
  };

  dx[period] = computeDx(smoothTr, smoothPlusDm, smoothMinusDm);
  for (let i = period + 1; i < n; i++) {
    smoothTr = smoothTr - smoothTr / period + tr[i];
    smoothPlusDm = smoothPlusDm - smoothPlusDm / period + plusDm[i];
    smoothMinusDm = smoothMinusDm - smoothMinusDm / period + minusDm[i];
    dx[i] = computeDx(smoothTr, smoothPlusDm, smoothMinusDm);
  }

  const firstAdxIdx = 2 * period - 1;
  let dxSum = 0;
  for (let i = period; i <= firstAdxIdx; i++) {
    dxSum += dx[i] ?? 0;
  }
  let prevAdx = dxSum / period;
  adx[firstAdxIdx] = prevAdx;

  for (let i = firstAdxIdx + 1; i < n; i++) {
    prevAdx = (prevAdx * (period - 1) + (dx[i] ?? 0)) / period;
    adx[i] = prevAdx;
  }

  return adx;
}

export default {
  id: 'supertrend-ema200',
  name: 'SuperTrend + EMA200 顺势策略',
  description:
    '结合 Wilder SuperTrend 趋势翻转、EMA200 大周期方向过滤与 ADX 趋势强度验证，有效减少震荡期假突破信号',
  category: 'signal',
  author: 'TradingBoard',
  version: '1.0.0',
  overlay: true,
  paramsSchema: [
    { key: 'atrPeriod', label: 'ATR 周期', type: 'number', defaultValue: 10, min: 5, max: 30, step: 1 },
    { key: 'multiplier', label: 'SuperTrend 倍数', type: 'number', defaultValue: 3, min: 1, max: 6, step: 0.2 },
    { key: 'emaPeriod', label: '趋势过滤 EMA', type: 'number', defaultValue: 200, min: 50, max: 400, step: 10 },
    { key: 'adxPeriod', label: 'ADX 周期', type: 'number', defaultValue: 14, min: 7, max: 30, step: 1 },
    { key: 'minAdx', label: '最小 ADX 强度', type: 'number', defaultValue: 18, min: 0, max: 45, step: 1 },
  ],

  analyze(bars, params = {}) {
    if (!Array.isArray(bars) || bars.length < 20) {
      return {
        lines: [],
        zones: [],
        markers: [],
        plots: [],
        summary: { 状态: 'K 线数量不足' },
      };
    }

    const atrPeriod = Math.round(toNumber(params.atrPeriod, 10, 5, 30));
    const multiplier = toNumber(params.multiplier, 3, 1, 6);
    const emaPeriod = Math.round(toNumber(params.emaPeriod, 200, 50, 400));
    const adxPeriod = Math.round(toNumber(params.adxPeriod, 14, 7, 30));
    const minAdx = toNumber(params.minAdx, 18, 0, 45);

    const n = bars.length;
    const atr = calcWilderAtr(bars, atrPeriod);
    const ema = calcEma(bars, emaPeriod);
    const adx = calcWilderAdx(bars, adxPeriod);

    const bullPoints = new Array(n);
    const bearPoints = new Array(n);
    const emaPoints = new Array(n);
    const markers = [];

    let prevUpper = null;
    let prevLower = null;
    let prevDir = null;
    let lastDir = null;

    for (let i = 0; i < n; i++) {
      const bar = bars[i];
      const emaVal = ema[i];
      emaPoints[i] = {
        timestamp: bar.timestamp,
        value: emaVal !== null && Number.isFinite(emaVal) ? emaVal : null,
      };

      const atrVal = atr[i];
      if (atrVal === null || !Number.isFinite(atrVal)) {
        bullPoints[i] = { timestamp: bar.timestamp, value: null };
        bearPoints[i] = { timestamp: bar.timestamp, value: null };
        continue;
      }

      const hl2 = (bar.high + bar.low) / 2;
      const basicUpper = hl2 + multiplier * atrVal;
      const basicLower = hl2 - multiplier * atrVal;

      let finalUpper;
      let finalLower;
      let dir;

      if (prevUpper === null || prevLower === null || prevDir === null) {
        finalUpper = basicUpper;
        finalLower = basicLower;
        dir = bar.close >= hl2 ? 1 : -1;
      } else {
        const prevClose = bars[i - 1].close;
        finalUpper =
          basicUpper < prevUpper || prevClose > prevUpper ? basicUpper : prevUpper;
        finalLower =
          basicLower > prevLower || prevClose < prevLower ? basicLower : prevLower;

        if (prevDir === 1) {
          dir = bar.close < finalLower ? -1 : 1;
        } else {
          dir = bar.close > finalUpper ? 1 : -1;
        }
      }

      bullPoints[i] = {
        timestamp: bar.timestamp,
        value: dir === 1 && Number.isFinite(finalLower) ? finalLower : null,
      };
      bearPoints[i] = {
        timestamp: bar.timestamp,
        value: dir === -1 && Number.isFinite(finalUpper) ? finalUpper : null,
      };

      const adxVal = adx[i];
      const adxReady = adxVal !== null && Number.isFinite(adxVal) && adxVal >= minAdx;
      const emaReady = emaVal !== null && Number.isFinite(emaVal);

      if (prevDir === -1 && dir === 1 && emaReady && adxReady && bar.close > emaVal) {
        markers.push({
          id: `st_buy_${bar.timestamp}`,
          timestamp: bar.timestamp,
          price: bar.low,
          text: 'ST 顺势买',
          position: 'below',
          color: '#089981',
          textColor: '#ffffff',
          shape: 'tag',
          group: 'signal',
          signal: 'buy',
        });
      } else if (prevDir === 1 && dir === -1 && emaReady && adxReady && bar.close < emaVal) {
        markers.push({
          id: `st_sell_${bar.timestamp}`,
          timestamp: bar.timestamp,
          price: bar.high,
          text: 'ST 顺势卖',
          position: 'above',
          color: '#f23645',
          textColor: '#ffffff',
          shape: 'tag',
          group: 'signal',
          signal: 'sell',
        });
      }

      prevUpper = finalUpper;
      prevLower = finalLower;
      prevDir = dir;
      lastDir = dir;
    }

    const cappedMarkers = markers.slice(-40);
    const lastBar = bars[n - 1];
    const lastEma = ema[n - 1];
    const lastAdx = adx[n - 1];

    let trendLabel = '中性';
    if (lastDir === 1) {
      trendLabel =
        lastEma !== null && lastBar.close > lastEma ? '顺势多头 (Bull)' : '偏多 (EMA下方)';
    } else if (lastDir === -1) {
      trendLabel =
        lastEma !== null && lastBar.close < lastEma ? '顺势空头 (Bear)' : '偏空 (EMA上方)';
    }

    return {
      lines: [],
      zones: [],
      markers: cappedMarkers,
      plots: [
        {
          id: 'st_bull',
          name: 'SuperTrend 多',
          color: '#10b981',
          width: 1.8,
          style: 'solid',
          points: bullPoints,
        },
        {
          id: 'st_bear',
          name: 'SuperTrend 空',
          color: '#f43f5e',
          width: 1.8,
          style: 'solid',
          points: bearPoints,
        },
        {
          id: 'st_ema',
          name: `EMA${emaPeriod}`,
          color: '#f59e0b',
          width: 1.5,
          style: 'dashed',
          points: emaPoints,
        },
      ],
      summary: {
        趋势方向: trendLabel,
        当前ADX: lastAdx !== null && Number.isFinite(lastAdx) ? Number(lastAdx.toFixed(1)) : '--',
        触发信号: cappedMarkers.length,
      },
    };
  },
};
