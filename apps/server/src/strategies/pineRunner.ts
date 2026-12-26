import { PineTS } from 'pinets';
import type {
  BarData,
  IntervalKey,
  StrategyAnalysisResult,
  StrategyLine,
  StrategyMarker,
  StrategyPlotSeries,
  StrategyZone,
} from '@trading-board/shared';
import type { StrategyExecutionContext } from './types.js';

const PINE_TIMEFRAME_MAP: Record<IntervalKey, string> = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '30m': '30',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
  '1w': 'W',
};

const PALETTE = [
  '#38bdf8',
  '#f59e0b',
  '#a855f7',
  '#10b981',
  '#f43f5e',
  '#ec4899',
  '#22d3ee',
];

interface PinePlotEntry {
  options?: {
    color?: string;
    style?: string;
    location?: string;
    text?: string;
    shape?: string;
    linewidth?: number;
    overlay?: boolean;
  };
  data?: Array<{
    time?: number;
    value?: unknown;
    options?: {
      color?: string;
      text?: string;
    };
  }>;
}

function normalizeColor(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim();
  }
  return fallback;
}

export async function runPineScript(
  strategyId: string,
  strategyName: string,
  sourceCode: string,
  bars: BarData[],
  ctx: StrategyExecutionContext,
): Promise<StrategyAnalysisResult> {
  const t0 = performance.now();

  if (bars.length < 5) {
    return {
      strategyId,
      strategyName,
      computedAt: Date.now(),
      durationMs: 0,
      lines: [],
      zones: [],
      markers: [],
      plots: [],
      summary: { 状态: 'K 线数量不足' },
    };
  }

  const pineBars = bars.map((b) => ({
    openTime: b.timestamp,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume,
  }));

  const barByTime = new Map<number, BarData>();
  for (const b of bars) barByTime.set(b.timestamp, b);

  const pts = new PineTS(
    pineBars,
    ctx.symbol,
    PINE_TIMEFRAME_MAP[ctx.interval] ?? '15',
  );
  pts.setMaxLoops(120_000);

  const runCtx = await pts.run(sourceCode);
  const rawPlots = (runCtx.plots ?? {}) as Record<string, PinePlotEntry>;

  const plots: StrategyPlotSeries[] = [];
  const markers: StrategyMarker[] = [];
  const lines: StrategyLine[] = [];
  const zones: StrategyZone[] = [];

  let colorIdx = 0;

  for (const [title, entry] of Object.entries(rawPlots)) {
    if (!entry || !Array.isArray(entry.data)) continue;

    // 跳过内部保留绘图槽（后续按需解析 __lines__/__boxes__/__labels__）
    if (title.startsWith('__') && title.endsWith('__')) {
      continue;
    }

    const opts = entry.options ?? {};
    const style = (opts.style ?? '').toLowerCase();
    const fallbackColor = PALETTE[colorIdx % PALETTE.length]!;
    colorIdx++;

    // 1. plotshape / plotchar 信号点转换 -> markers
    if (style === 'shape' || style === 'char') {
      const location = (opts.location ?? '').toLowerCase();
      const position: StrategyMarker['position'] = location.includes('above')
        ? 'above'
        : location.includes('below')
          ? 'below'
          : 'exact';

      for (let i = 0; i < entry.data.length; i++) {
        const pt = entry.data[i];
        if (!pt || !pt.value) continue;
        const ts = typeof pt.time === 'number' ? pt.time : bars[i]?.timestamp;
        if (!ts) continue;
        const bar = barByTime.get(ts) ?? bars[i];
        if (!bar) continue;

        const price =
          position === 'above'
            ? bar.high
            : position === 'below'
              ? bar.low
              : typeof pt.value === 'number' && Number.isFinite(pt.value)
                ? pt.value
                : bar.close;

        markers.push({
          id: `${strategyId}_shape_${title}_${ts}`,
          timestamp: ts,
          price,
          text: pt.options?.text || opts.text || title,
          position,
          color: normalizeColor(pt.options?.color ?? opts.color, fallbackColor),
          textColor: '#ffffff',
          shape: 'tag',
          group: title,
        });
      }
      continue;
    }

    // 2. 普通 plot() 数值曲线 -> StrategyPlotSeries
    const seriesPoints: Array<{ timestamp: number; value: number | null }> = [];
    let validCount = 0;
    let detectedColor = normalizeColor(opts.color, fallbackColor);

    for (let i = 0; i < entry.data.length; i++) {
      const pt = entry.data[i];
      const ts = typeof pt?.time === 'number' ? pt.time : bars[i]?.timestamp;
      if (!ts) continue;
      if (pt?.options?.color) {
        detectedColor = normalizeColor(pt.options.color, detectedColor);
      }
      const val =
        typeof pt?.value === 'number' && Number.isFinite(pt.value) ? pt.value : null;
      if (val !== null) validCount++;
      seriesPoints.push({ timestamp: ts, value: val });
    }

    if (validCount > 0) {
      plots.push({
        id: `${strategyId}_plot_${title}`,
        name: title,
        color: detectedColor,
        width: typeof opts.linewidth === 'number' ? Math.max(1, opts.linewidth) : 1.5,
        style: 'solid',
        points: seriesPoints,
      });
    }
  }

  const warnings = ((runCtx.warnings ?? []) as Array<{ message?: string }>)
    .slice(0, 5)
    .map((w) => w.message ?? '')
    .filter(Boolean);

  return {
    strategyId,
    strategyName,
    computedAt: Date.now(),
    durationMs: Math.round((performance.now() - t0) * 100) / 100,
    lines,
    zones,
    markers: markers.slice(-60),
    plots,
    summary: {
      曲线数: plots.length,
      信号数: markers.length,
      引擎: 'PineTS',
    },
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}
