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

interface SwingPoint {
  type: 'high' | 'low';
  index: number;
  timestamp: number;
  price: number;
  broken: boolean;
}

function detectSwings(bars: BarData[], length: number): SwingPoint[] {
  const swings: SwingPoint[] = [];
  for (let i = length; i < bars.length - length; i++) {
    const curr = bars[i]!;
    let isHigh = true;
    let isLow = true;
    for (let k = i - length; k <= i + length; k++) {
      if (k === i) continue;
      const b = bars[k]!;
      if (b.high >= curr.high) isHigh = false;
      if (b.low <= curr.low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) {
      swings.push({
        type: 'high',
        index: i,
        timestamp: curr.timestamp,
        price: curr.high,
        broken: false,
      });
    }
    if (isLow) {
      swings.push({
        type: 'low',
        index: i,
        timestamp: curr.timestamp,
        price: curr.low,
        broken: false,
      });
    }
  }
  return swings;
}

export const smcPlugin: StrategyPlugin = {
  meta: {
    id: 'builtin:smc',
    name: 'SMC 聪明钱 (OB订单块 / FVG缺口 / BOS)',
    description:
      '自动识别市场结构突破 BOS、趋势性质转变 CHoCH、机构订单块 Order Block 与公允价值缺口 FVG',
    category: 'structure',
    kind: 'builtin',
    author: 'TradingBoard',
    version: '1.0.0',
    overlay: true,
    removable: false,
    paramsSchema: [
      {
        key: 'swingLength',
        label: '波段周期 (Swing)',
        type: 'number',
        defaultValue: 5,
        min: 2,
        max: 20,
        step: 1,
      },
      { key: 'showStructure', label: '显示 BOS / CHoCH', type: 'boolean', defaultValue: true },
      { key: 'showOb', label: '显示订单块 (OB)', type: 'boolean', defaultValue: true },
      { key: 'showFvg', label: '显示缺口 (FVG)', type: 'boolean', defaultValue: true },
      {
        key: 'onlyActiveZones',
        label: '仅保留未回补有效区',
        type: 'boolean',
        defaultValue: true,
      },
    ],
  },

  analyze(bars: BarData[], incomingParams: StrategyParamValues): StrategyAnalysisResult {
    const t0 = performance.now();
    const params = resolveParams(this.meta, incomingParams);
    const swingLength = Math.max(2, Math.min(25, Number(params.swingLength) || 5));
    const showStructure = Boolean(params.showStructure);
    const showOb = Boolean(params.showOb);
    const showFvg = Boolean(params.showFvg);
    const onlyActiveZones = Boolean(params.onlyActiveZones);

    const lines: StrategyLine[] = [];
    const obZones: StrategyZone[] = [];
    const fvgZones: StrategyZone[] = [];
    const markers: StrategyMarker[] = [];

    if (bars.length < swingLength * 2 + 5) {
      return {
        strategyId: this.meta.id,
        strategyName: this.meta.name,
        computedAt: Date.now(),
        durationMs: 0,
        lines,
        zones: [],
        markers,
        plots: [],
        summary: { 状态: 'K 线数量不足' },
      };
    }

    const lastBarTime = bars[bars.length - 1]!.timestamp;
    const swings = detectSwings(bars, swingLength);

    let lastSwingHigh: SwingPoint | null = null;
    let lastSwingLow: SwingPoint | null = null;
    let swingPtr = 0;
    let trend: 'bull' | 'bear' | null = null;

    let bosCount = 0;
    let chochCount = 0;
    let obCount = 0;
    let fvgCount = 0;

    // 1. 顺序扫描结构突破（BOS / CHoCH）与 Order Block（订单块）
    for (let i = swingLength; i < bars.length; i++) {
      const bar = bars[i]!;

      // 把在当前 K 线之前已确认的 Swing 点更新进来
      while (swingPtr < swings.length && swings[swingPtr]!.index + swingLength <= i) {
        const sp = swings[swingPtr]!;
        if (sp.type === 'high') lastSwingHigh = sp;
        else lastSwingLow = sp;
        swingPtr++;
      }

      // 向上收盘突破最近 Swing High
      if (lastSwingHigh && !lastSwingHigh.broken && bar.close > lastSwingHigh.price) {
        lastSwingHigh.broken = true;
        const isChoch = trend === 'bear';
        trend = 'bull';
        if (isChoch) chochCount++;
        else bosCount++;

        if (showStructure) {
          const tag = isChoch ? 'CHoCH' : 'BOS';
          lines.push({
            id: `smc_struct_up_${i}`,
            points: [
              { timestamp: lastSwingHigh.timestamp, price: lastSwingHigh.price },
              { timestamp: bar.timestamp, price: lastSwingHigh.price },
            ],
            color: isChoch ? '#22d3ee' : '#10b981',
            width: isChoch ? 1.6 : 1.2,
            style: 'dashed',
            label: tag,
            labelColor: isChoch ? '#22d3ee' : '#10b981',
            group: 'structure',
          });
        }

        // 回溯寻找突破前最后一根阴线作为看涨订单块 (Bullish OB)
        if (showOb) {
          let obIdx = -1;
          for (let k = i - 1; k >= Math.max(0, lastSwingHigh.index - 2); k--) {
            if (bars[k]!.close < bars[k]!.open) {
              obIdx = k;
              break;
            }
          }
          if (obIdx >= 0) {
            const obBar = bars[obIdx]!;
            let mitigatedAt: number | null = null;
            for (let m = i + 1; m < bars.length; m++) {
              if (bars[m]!.low <= obBar.high) {
                mitigatedAt = bars[m]!.timestamp;
                break;
              }
            }
            if (!onlyActiveZones || mitigatedAt === null) {
              obCount++;
              obZones.push({
                id: `smc_ob_bull_${obIdx}`,
                startTime: obBar.timestamp,
                endTime: mitigatedAt ?? lastBarTime,
                high: obBar.high,
                low: obBar.low,
                fillColor: 'rgba(16, 185, 129, 0.16)',
                borderColor: 'rgba(16, 185, 129, 0.7)',
                borderStyle: mitigatedAt ? 'dashed' : 'solid',
                label: 'Bull OB',
                labelColor: '#6ee7b7',
                group: 'ob',
              });
            }
          }
        }
      }

      // 向下收盘跌破最近 Swing Low
      if (lastSwingLow && !lastSwingLow.broken && bar.close < lastSwingLow.price) {
        lastSwingLow.broken = true;
        const isChoch = trend === 'bull';
        trend = 'bear';
        if (isChoch) chochCount++;
        else bosCount++;

        if (showStructure) {
          const tag = isChoch ? 'CHoCH' : 'BOS';
          lines.push({
            id: `smc_struct_dn_${i}`,
            points: [
              { timestamp: lastSwingLow.timestamp, price: lastSwingLow.price },
              { timestamp: bar.timestamp, price: lastSwingLow.price },
            ],
            color: isChoch ? '#f59e0b' : '#f43f5e',
            width: isChoch ? 1.6 : 1.2,
            style: 'dashed',
            label: tag,
            labelColor: isChoch ? '#fbbf24' : '#fb7185',
            group: 'structure',
          });
        }

        // 回溯寻找跌破前最后一根阳线作为看跌订单块 (Bearish OB)
        if (showOb) {
          let obIdx = -1;
          for (let k = i - 1; k >= Math.max(0, lastSwingLow.index - 2); k--) {
            if (bars[k]!.close > bars[k]!.open) {
              obIdx = k;
              break;
            }
          }
          if (obIdx >= 0) {
            const obBar = bars[obIdx]!;
            let mitigatedAt: number | null = null;
            for (let m = i + 1; m < bars.length; m++) {
              if (bars[m]!.high >= obBar.low) {
                mitigatedAt = bars[m]!.timestamp;
                break;
              }
            }
            if (!onlyActiveZones || mitigatedAt === null) {
              obCount++;
              obZones.push({
                id: `smc_ob_bear_${obIdx}`,
                startTime: obBar.timestamp,
                endTime: mitigatedAt ?? lastBarTime,
                high: obBar.high,
                low: obBar.low,
                fillColor: 'rgba(244, 63, 94, 0.15)',
                borderColor: 'rgba(244, 63, 94, 0.7)',
                borderStyle: mitigatedAt ? 'dashed' : 'solid',
                label: 'Bear OB',
                labelColor: '#fda4af',
                group: 'ob',
              });
            }
          }
        }
      }
    }

    // 2. 扫描 FVG（Fair Value Gap 公允价值缺口，仅保留较显著的缺口避免画面杂乱）
    if (showFvg) {
      const avgRange =
        bars.slice(-50).reduce((acc, b) => acc + (b.high - b.low), 0) /
        Math.min(50, bars.length);
      const minGap = avgRange * 0.25;

      for (let i = 2; i < bars.length; i++) {
        const bPrev = bars[i - 2]!;
        const bCurr = bars[i]!;

        // 看涨 FVG：bCurr.low > bPrev.high
        if (bCurr.low - bPrev.high > minGap) {
          const gapHigh = bCurr.low;
          const gapLow = bPrev.high;
          let filledAt: number | null = null;
          for (let m = i + 1; m < bars.length; m++) {
            if (bars[m]!.low <= gapLow) {
              filledAt = bars[m]!.timestamp;
              break;
            }
          }
          if (!onlyActiveZones || filledAt === null) {
            fvgCount++;
            fvgZones.push({
              id: `smc_fvg_bull_${i}`,
              startTime: bars[i - 1]!.timestamp,
              endTime: filledAt ?? lastBarTime,
              high: gapHigh,
              low: gapLow,
              fillColor: 'rgba(56, 189, 248, 0.14)',
              borderColor: 'rgba(56, 189, 248, 0.45)',
              borderStyle: 'dashed',
              label: 'FVG+',
              labelColor: '#7dd3fc',
              group: 'fvg',
            });
          }
        }

        // 看跌 FVG：bPrev.low > bCurr.high
        if (bPrev.low - bCurr.high > minGap) {
          const gapHigh = bPrev.low;
          const gapLow = bCurr.high;
          let filledAt: number | null = null;
          for (let m = i + 1; m < bars.length; m++) {
            if (bars[m]!.high >= gapHigh) {
              filledAt = bars[m]!.timestamp;
              break;
            }
          }
          if (!onlyActiveZones || filledAt === null) {
            fvgCount++;
            fvgZones.push({
              id: `smc_fvg_bear_${i}`,
              startTime: bars[i - 1]!.timestamp,
              endTime: filledAt ?? lastBarTime,
              high: gapHigh,
              low: gapLow,
              fillColor: 'rgba(251, 146, 60, 0.14)',
              borderColor: 'rgba(251, 146, 60, 0.45)',
              borderStyle: 'dashed',
              label: 'FVG-',
              labelColor: '#fdba74',
              group: 'fvg',
            });
          }
        }
      }
    }

    // 分别保留最近 10 个 OB 与最近 10 个 FVG，避免 FVG 数量过多把 OB 全部裁掉
    const trimmedObZones = obZones.slice(-10);
    const trimmedFvgZones = fvgZones.slice(-10);
    const trimmedZones = [...trimmedObZones, ...trimmedFvgZones].sort(
      (a, b) => a.startTime - b.startTime,
    );
    const trimmedLines = lines.slice(-24);

    return {
      strategyId: this.meta.id,
      strategyName: this.meta.name,
      computedAt: Date.now(),
      durationMs: Math.round((performance.now() - t0) * 100) / 100,
      lines: trimmedLines,
      zones: trimmedZones,
      markers,
      plots: [],
      summary: {
        结构趋势: trend === 'bull' ? '偏多 (Bull)' : trend === 'bear' ? '偏空 (Bear)' : '中性',
        BOS: bosCount,
        CHoCH: chochCount,
        有效OB: obCount,
        有效FVG: fvgCount,
      },
    };
  },
};
