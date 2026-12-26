import type {
  BarData,
  StrategyAnalysisResult,
  StrategyLine,
  StrategyMarker,
  StrategyParamValues,
  StrategyZone,
} from '@trading-board/shared';
import type { StrategyPlugin } from '../types.js';
import { resolveParams } from '../types.js';

interface MergedBar {
  idx: number;
  high: number;
  low: number;
  highTime: number;
  lowTime: number;
  highRawIdx: number;
  lowRawIdx: number;
}

interface Fractal {
  type: 'top' | 'bottom';
  mergedIdx: number;
  rawIdx: number;
  timestamp: number;
  price: number;
}

interface Bi {
  idx: number;
  direction: 'up' | 'down';
  start: Fractal;
  end: Fractal;
  high: number;
  low: number;
  macdArea: number;
}

interface Segment {
  idx: number;
  direction: 'up' | 'down';
  start: Fractal;
  end: Fractal;
}

interface ZhongShu {
  idx: number;
  startBiIdx: number;
  endBiIdx: number;
  startTime: number;
  endTime: number;
  zg: number; // 中枢上沿 min(high)
  zd: number; // 中枢下沿 max(low)
  gg: number; // 区间最高 max(high)
  dd: number; // 区间最低 min(low)
  enterBiIdx: number;
}

function calcMacdHistogram(bars: BarData[]): number[] {
  const n = bars.length;
  const hist = new Array<number>(n).fill(0);
  if (n === 0) return hist;

  const k12 = 2 / 13;
  const k26 = 2 / 27;
  const k9 = 2 / 10;
  let ema12 = bars[0]!.close;
  let ema26 = bars[0]!.close;
  let dea = 0;

  for (let i = 0; i < n; i++) {
    const c = bars[i]!.close;
    ema12 = i === 0 ? c : c * k12 + ema12 * (1 - k12);
    ema26 = i === 0 ? c : c * k26 + ema26 * (1 - k26);
    const dif = ema12 - ema26;
    dea = i === 0 ? dif : dif * k9 + dea * (1 - k9);
    hist[i] = 2 * (dif - dea);
  }
  return hist;
}

function mergeInclusionBars(bars: BarData[]): MergedBar[] {
  if (bars.length === 0) return [];
  const merged: MergedBar[] = [];
  let trend: 'up' | 'down' = 'up';

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!;
    if (merged.length === 0) {
      merged.push({
        idx: 0,
        high: b.high,
        low: b.low,
        highTime: b.timestamp,
        lowTime: b.timestamp,
        highRawIdx: i,
        lowRawIdx: i,
      });
      continue;
    }

    const last = merged[merged.length - 1]!;
    const isIncluded =
      (b.high <= last.high && b.low >= last.low) ||
      (b.high >= last.high && b.low <= last.low);

    if (isIncluded) {
      if (trend === 'up') {
        if (b.high >= last.high) {
          last.high = b.high;
          last.highTime = b.timestamp;
          last.highRawIdx = i;
        }
        if (b.low >= last.low) {
          last.low = b.low;
          last.lowTime = b.timestamp;
          last.lowRawIdx = i;
        }
      } else {
        if (b.high <= last.high) {
          last.high = b.high;
          last.highTime = b.timestamp;
          last.highRawIdx = i;
        }
        if (b.low <= last.low) {
          last.low = b.low;
          last.lowTime = b.timestamp;
          last.lowRawIdx = i;
        }
      }
    } else {
      if (b.high > last.high && b.low > last.low) {
        trend = 'up';
      } else if (b.high < last.high && b.low < last.low) {
        trend = 'down';
      }
      merged.push({
        idx: merged.length,
        high: b.high,
        low: b.low,
        highTime: b.timestamp,
        lowTime: b.timestamp,
        highRawIdx: i,
        lowRawIdx: i,
      });
    }
  }

  return merged;
}

function detectFractals(merged: MergedBar[]): Fractal[] {
  const fractals: Fractal[] = [];
  for (let i = 1; i < merged.length - 1; i++) {
    const prev = merged[i - 1]!;
    const curr = merged[i]!;
    const next = merged[i + 1]!;

    const isTop =
      curr.high > prev.high &&
      curr.high > next.high &&
      curr.low >= prev.low &&
      curr.low >= next.low;
    const isBottom =
      curr.low < prev.low &&
      curr.low < next.low &&
      curr.high <= prev.high &&
      curr.high <= next.high;

    if (isTop) {
      fractals.push({
        type: 'top',
        mergedIdx: curr.idx,
        rawIdx: curr.highRawIdx,
        timestamp: curr.highTime,
        price: curr.high,
      });
    } else if (isBottom) {
      fractals.push({
        type: 'bottom',
        mergedIdx: curr.idx,
        rawIdx: curr.lowRawIdx,
        timestamp: curr.lowTime,
        price: curr.low,
      });
    }
  }
  return fractals;
}

function buildBis(
  fractals: Fractal[],
  macdHist: number[],
  strictMode: boolean,
): Bi[] {
  if (fractals.length < 2) return [];
  // 严格新笔要求顶底分型之间至少有 1 根独立合并 K（间隔 >= 4）；宽松老笔 >= 3
  const minSpan = strictMode ? 4 : 3;

  const pivots: Fractal[] = [fractals[0]!];

  for (let i = 1; i < fractals.length; i++) {
    const f = fractals[i]!;
    const last = pivots[pivots.length - 1]!;

    if (f.type === last.type) {
      // 同向分型取更极端者
      if (
        (f.type === 'top' && f.price >= last.price) ||
        (f.type === 'bottom' && f.price <= last.price)
      ) {
        pivots[pivots.length - 1] = f;
      }
      continue;
    }

    // 反向分型：校验间距与高低合法性
    if (f.mergedIdx - last.mergedIdx < minSpan) {
      continue;
    }
    if (last.type === 'bottom' && f.type === 'top' && f.price <= last.price) {
      continue;
    }
    if (last.type === 'top' && f.type === 'bottom' && f.price >= last.price) {
      continue;
    }

    pivots.push(f);
  }

  const bis: Bi[] = [];
  for (let i = 0; i < pivots.length - 1; i++) {
    const start = pivots[i]!;
    const end = pivots[i + 1]!;
    const direction: 'up' | 'down' = end.price >= start.price ? 'up' : 'down';

    const fromIdx = Math.min(start.rawIdx, end.rawIdx);
    const toIdx = Math.max(start.rawIdx, end.rawIdx);
    let macdArea = 0;
    for (let k = fromIdx; k <= toIdx; k++) {
      const h = macdHist[k] ?? 0;
      if (direction === 'up' && h > 0) macdArea += h;
      else if (direction === 'down' && h < 0) macdArea += Math.abs(h);
    }

    bis.push({
      idx: i,
      direction,
      start,
      end,
      high: Math.max(start.price, end.price),
      low: Math.min(start.price, end.price),
      macdArea,
    });
  }

  return bis;
}

function buildSegments(bis: Bi[]): Segment[] {
  if (bis.length < 3) return [];

  const segments: Segment[] = [];
  let segDir: 'up' | 'down' = bis[0]!.direction;
  let segStart = bis[0]!.start;
  let segStartBiIdx = 0;
  let extremePoint = bis[0]!.end;
  let extremeBiIdx = 0;

  for (let i = 1; i < bis.length; i++) {
    const bi = bis[i]!;
    const hasEnoughBis = i - segStartBiIdx >= 2;

    if (segDir === 'up') {
      if (bi.direction === 'up' && bi.end.price >= extremePoint.price) {
        extremePoint = bi.end;
        extremeBiIdx = i;
      } else if (bi.direction === 'down' && hasEnoughBis) {
        // 向下笔跌破前一个回调低点，确认上升线段结束
        const refLow =
          extremeBiIdx > segStartBiIdx
            ? bis[extremeBiIdx - 1]!.low
            : bis[segStartBiIdx]!.low;
        if (bi.end.price < refLow && extremePoint.timestamp !== segStart.timestamp) {
          segments.push({
            idx: segments.length,
            direction: 'up',
            start: segStart,
            end: extremePoint,
          });
          segDir = 'down';
          segStart = extremePoint;
          segStartBiIdx = extremeBiIdx + 1;
          extremePoint = bi.end;
          extremeBiIdx = i;
        }
      }
    } else {
      if (bi.direction === 'down' && bi.end.price <= extremePoint.price) {
        extremePoint = bi.end;
        extremeBiIdx = i;
      } else if (bi.direction === 'up' && hasEnoughBis) {
        // 向上笔突破前一个反弹高点，确认下降线段结束
        const refHigh =
          extremeBiIdx > segStartBiIdx
            ? bis[extremeBiIdx - 1]!.high
            : bis[segStartBiIdx]!.high;
        if (bi.end.price > refHigh && extremePoint.timestamp !== segStart.timestamp) {
          segments.push({
            idx: segments.length,
            direction: 'down',
            start: segStart,
            end: extremePoint,
          });
          segDir = 'up';
          segStart = extremePoint;
          segStartBiIdx = extremeBiIdx + 1;
          extremePoint = bi.end;
          extremeBiIdx = i;
        }
      }
    }
  }

  // 收尾当前延伸中的线段
  if (segStart.timestamp !== extremePoint.timestamp) {
    segments.push({
      idx: segments.length,
      direction: segDir,
      start: segStart,
      end: extremePoint,
    });
  }

  return segments;
}

function detectZhongShus(bis: Bi[]): ZhongShu[] {
  const zss: ZhongShu[] = [];
  let i = 1; // bis[0] 作为进入笔，从 bis[1..3] 尝试构建第一个中枢

  while (i + 2 < bis.length) {
    const b1 = bis[i]!;
    const b2 = bis[i + 1]!;
    const b3 = bis[i + 2]!;

    const zd = Math.max(b1.low, b2.low, b3.low);
    const zg = Math.min(b1.high, b2.high, b3.high);

    if (zg > zd) {
      let endBiIdx = i + 2;
      let gg = Math.max(b1.high, b2.high, b3.high);
      let dd = Math.min(b1.low, b2.low, b3.low);

      // 延伸中枢：只要后续笔价格区间与 [ZD, ZG] 有交集则持续向右延伸
      let j = i + 3;
      while (j < bis.length) {
        const nextBi = bis[j]!;
        const overlaps = nextBi.low <= zg && nextBi.high >= zd;
        if (overlaps) {
          endBiIdx = j;
          gg = Math.max(gg, nextBi.high);
          dd = Math.min(dd, nextBi.low);
          j++;
        } else {
          break;
        }
      }

      zss.push({
        idx: zss.length,
        startBiIdx: i,
        endBiIdx,
        startTime: b1.start.timestamp,
        endTime: bis[endBiIdx]!.end.timestamp,
        zg,
        zd,
        gg,
        dd,
        enterBiIdx: Math.max(0, i - 1),
      });

      i = endBiIdx + 2;
    } else {
      i++;
    }
  }

  return zss;
}

function detectBuySellPoints(
  bis: Bi[],
  zss: ZhongShu[],
): StrategyMarker[] {
  const markers: StrategyMarker[] = [];
  const usedBi = new Set<number>();

  const addMarker = (
    biIdx: number,
    text: string,
    isBuy: boolean,
    color: string,
  ) => {
    if (usedBi.has(biIdx)) return;
    const bi = bis[biIdx];
    if (!bi) return;
    usedBi.add(biIdx);
    markers.push({
      id: `chan_bsp_${biIdx}_${text}`,
      timestamp: bi.end.timestamp,
      price: bi.end.price,
      text,
      position: isBuy ? 'below' : 'above',
      color,
      textColor: '#ffffff',
      shape: 'tag',
      group: 'bsp',
      signal: isBuy ? 'buy' : 'sell',
    });
  };

  for (const zs of zss) {
    const enterBi = bis[zs.enterBiIdx];
    const b1 = bis[zs.startBiIdx]!;
    const b2 = bis[zs.startBiIdx + 1]!;
    const b3 = bis[zs.startBiIdx + 2]!;
    const coreDd = Math.min(b1.low, b2.low, b3.low);
    const coreGg = Math.max(b1.high, b2.high, b3.high);

    // 1. 检测中枢延伸过程中向下/向上创极值且 MACD 背驰的 1B/2B 与 1S/2S
    let found1B = false;
    let found1S = false;
    let runningLow = coreDd;
    let runningHigh = coreGg;

    for (let k = zs.startBiIdx + 3; k <= zs.endBiIdx; k++) {
      const bi = bis[k];
      if (!bi) continue;

      if (!found1B && bi.direction === 'down' && bi.low < zs.zd && bi.low < runningLow) {
        runningLow = bi.low;
        const refArea =
          enterBi && enterBi.direction === 'down' && enterBi.macdArea > 0
            ? enterBi.macdArea
            : bis[k - 2]?.macdArea ?? 0;

        if (refArea > 0 && bi.macdArea < refArea * 0.92) {
          found1B = true;
          addMarker(k, '1B 一买', true, '#089981');

          const secondPullback = bis[k + 2];
          if (
            secondPullback &&
            secondPullback.direction === 'down' &&
            secondPullback.low > bi.low
          ) {
            addMarker(k + 2, '2B 二买', true, '#10b981');
          }
        }
      }

      if (!found1S && bi.direction === 'up' && bi.high > zs.zg && bi.high > runningHigh) {
        runningHigh = bi.high;
        const refArea =
          enterBi && enterBi.direction === 'up' && enterBi.macdArea > 0
            ? enterBi.macdArea
            : bis[k - 2]?.macdArea ?? 0;

        if (refArea > 0 && bi.macdArea < refArea * 0.92) {
          found1S = true;
          addMarker(k, '1S 一卖', false, '#f23645');

          const secondBounce = bis[k + 2];
          if (
            secondBounce &&
            secondBounce.direction === 'up' &&
            secondBounce.high < bi.high
          ) {
            addMarker(k + 2, '2S 二卖', false, '#ef4444');
          }
        }
      }
    }

    // 2. 检测中枢末笔离开 (zs.endBiIdx) 及其不回中枢的回踩/反抽笔 (zs.endBiIdx + 1)
    const leaveIdx = zs.endBiIdx;
    const leaveBi = bis[leaveIdx];
    if (!leaveBi) continue;

    const retestBi = bis[leaveIdx + 1];

    // 向下离开中枢下沿 ZD
    if (leaveBi.direction === 'down' && leaveBi.low < zs.zd) {
      if (!found1B) {
        // 1B（一买）：向下离开跌破中枢下沿 + MACD 绿柱面积背驰
        const refArea =
          enterBi && enterBi.direction === 'down' && enterBi.macdArea > 0
            ? enterBi.macdArea
            : bis[leaveIdx - 2]?.macdArea ?? 0;

        if (refArea > 0 && leaveBi.macdArea < refArea * 0.92) {
          addMarker(leaveIdx, '1B 一买', true, '#089981');

          // 2B（二买）：1B 后反弹一笔再回调一笔不破 1B 低点
          const secondPullback = bis[leaveIdx + 2];
          if (
            secondPullback &&
            secondPullback.direction === 'down' &&
            secondPullback.low > leaveBi.low
          ) {
            addMarker(leaveIdx + 2, '2B 二买', true, '#10b981');
          }
        }
      }

      // 3S（三卖）：向下离开中枢后紧接着反弹一笔高点不触及中枢下沿 ZD
      if (retestBi && retestBi.direction === 'up' && retestBi.high < zs.zd) {
        addMarker(leaveIdx + 1, '3S 三卖', false, '#f97316');
      }
    }

    // 向上离开中枢上沿 ZG
    if (leaveBi.direction === 'up' && leaveBi.high > zs.zg) {
      if (!found1S) {
        // 1S（一卖）：向上离开突破中枢上沿 + MACD 红柱面积背驰
        const refArea =
          enterBi && enterBi.direction === 'up' && enterBi.macdArea > 0
            ? enterBi.macdArea
            : bis[leaveIdx - 2]?.macdArea ?? 0;

        if (refArea > 0 && leaveBi.macdArea < refArea * 0.92) {
          addMarker(leaveIdx, '1S 一卖', false, '#f23645');

          // 2S（二卖）：1S 后下跌一笔再反弹不破 1S 高点
          const secondBounce = bis[leaveIdx + 2];
          if (
            secondBounce &&
            secondBounce.direction === 'up' &&
            secondBounce.high < leaveBi.high
          ) {
            addMarker(leaveIdx + 2, '2S 二卖', false, '#ef4444');
          }
        }
      }

      // 3B（三买）：向上离开中枢后回踩低点不触及中枢上沿 ZG
      if (retestBi && retestBi.direction === 'down' && retestBi.low > zs.zg) {
        addMarker(leaveIdx + 1, '3B 三买', true, '#06b6d4');
      }
    }
  }

  markers.sort((a, b) => a.timestamp - b.timestamp);
  return markers;
}

export const chanlunPlugin: StrategyPlugin = {
  meta: {
    id: 'builtin:chanlun',
    name: '缠论结构 (笔/线段/中枢/买卖点)',
    description:
      '包含 K 线合并、顶底分型、严格/宽松成笔、线段划分、笔中枢矩形及 MACD 背驰 1/2/3 类买卖点识别',
    category: 'structure',
    kind: 'builtin',
    author: 'TradingBoard',
    version: '1.0.0',
    overlay: true,
    removable: false,
    paramsSchema: [
      {
        key: 'biMode',
        label: '成笔标准',
        type: 'select',
        defaultValue: 'strict',
        options: [
          { label: '严格新笔 (≥5根合并K)', value: 'strict' },
          { label: '宽松老笔 (≥4根合并K)', value: 'loose' },
        ],
      },
      { key: 'showBi', label: '显示缠论笔', type: 'boolean', defaultValue: true },
      { key: 'showSegment', label: '显示缠论线段', type: 'boolean', defaultValue: true },
      { key: 'showZhongshu', label: '显示中枢矩形', type: 'boolean', defaultValue: true },
      { key: 'showBsp', label: '显示 1/2/3 买卖点', type: 'boolean', defaultValue: true },
    ],
  },

  analyze(bars: BarData[], incomingParams: StrategyParamValues): StrategyAnalysisResult {
    const t0 = performance.now();
    const params = resolveParams(this.meta, incomingParams);
    const strictMode = params.biMode !== 'loose';
    const showBi = Boolean(params.showBi);
    const showSegment = Boolean(params.showSegment);
    const showZhongshu = Boolean(params.showZhongshu);
    const showBsp = Boolean(params.showBsp);

    const macdHist = calcMacdHistogram(bars);
    const merged = mergeInclusionBars(bars);
    const fractals = detectFractals(merged);
    const bis = buildBis(fractals, macdHist, strictMode);
    const segments = buildSegments(bis);
    const zss = detectZhongShus(bis);
    const markers = showBsp ? detectBuySellPoints(bis, zss) : [];

    const lines: StrategyLine[] = [];
    const zones: StrategyZone[] = [];

    // 1. 绘制笔（连续折线，最新未完成笔用虚线区分）
    if (showBi && bis.length > 0) {
      const confirmedPoints = bis.slice(0, Math.max(1, bis.length - 1)).map((b) => ({
        timestamp: b.start.timestamp,
        price: b.start.price,
      }));
      const lastConfirmed = bis[Math.max(0, bis.length - 2)]!;
      confirmedPoints.push({
        timestamp: lastConfirmed.end.timestamp,
        price: lastConfirmed.end.price,
      });

      lines.push({
        id: 'chan_bi_confirmed',
        points: confirmedPoints,
        color: '#38bdf8',
        width: 1.5,
        style: 'solid',
        group: 'bi',
      });

      if (bis.length >= 2) {
        const lastBi = bis[bis.length - 1]!;
        lines.push({
          id: 'chan_bi_forming',
          points: [
            { timestamp: lastBi.start.timestamp, price: lastBi.start.price },
            { timestamp: lastBi.end.timestamp, price: lastBi.end.price },
          ],
          color: '#7dd3fc',
          width: 1.5,
          style: 'dashed',
          group: 'bi',
        });
      }
    }

    // 2. 绘制线段（粗明黄折线，清晰区分于笔）
    if (showSegment && segments.length > 0) {
      const segPoints = segments.map((s) => ({
        timestamp: s.start.timestamp,
        price: s.start.price,
      }));
      const lastSeg = segments[segments.length - 1]!;
      segPoints.push({
        timestamp: lastSeg.end.timestamp,
        price: lastSeg.end.price,
      });

      lines.push({
        id: 'chan_segment_chain',
        points: segPoints,
        color: '#facc15',
        width: 2.3,
        style: 'solid',
        group: 'segment',
      });
    }

    // 3. 绘制笔中枢（半透明紫蓝矩形带 + 标注）
    if (showZhongshu) {
      for (const zs of zss) {
        const enterDir = bis[zs.enterBiIdx]?.direction ?? 'up';
        const isBull = enterDir === 'up';
        zones.push({
          id: `chan_zs_${zs.idx}`,
          startTime: zs.startTime,
          endTime: zs.endTime,
          high: zs.zg,
          low: zs.zd,
          fillColor: isBull ? 'rgba(99, 102, 241, 0.16)' : 'rgba(236, 72, 153, 0.14)',
          borderColor: isBull ? 'rgba(129, 140, 248, 0.8)' : 'rgba(244, 114, 182, 0.8)',
          borderStyle: 'solid',
          label: `中枢#${zs.idx + 1}`,
          labelColor: isBull ? '#c7d2fe' : '#fbcfe8',
          group: 'zhongshu',
        });
      }
    }

    const latestBsp = markers[markers.length - 1]?.text ?? '暂无';

    return {
      strategyId: this.meta.id,
      strategyName: this.meta.name,
      computedAt: Date.now(),
      durationMs: Math.round((performance.now() - t0) * 100) / 100,
      lines,
      zones,
      markers,
      plots: [],
      summary: {
        笔数: bis.length,
        线段: segments.length,
        中枢: zss.length,
        买卖点: markers.length,
        最新信号: latestBsp,
      },
    };
  },
};
