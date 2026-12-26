import type {
  BarData,
  StrategyAnalysisResult,
  StrategyParamValues,
} from '@trading-board/shared';
import { validateBridgeUrl } from '../config.js';
import type { StrategyExecutionContext } from './types.js';

export async function runHttpBridgeStrategy(
  strategyId: string,
  strategyName: string,
  endpointUrl: string,
  bars: BarData[],
  params: StrategyParamValues,
  ctx: StrategyExecutionContext,
): Promise<StrategyAnalysisResult> {
  const t0 = performance.now();
  const safeUrl = validateBridgeUrl(endpointUrl).toString();

  const res = await fetch(safeUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      strategyId,
      market: ctx.market,
      symbol: ctx.symbol,
      interval: ctx.interval,
      params,
      bars,
    }),
    signal: AbortSignal.timeout(12_000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP Bridge ${res.status}: ${text.slice(0, 180) || res.statusText}`);
  }

  const raw = (await res.json()) as Partial<StrategyAnalysisResult>;

  return {
    strategyId,
    strategyName,
    computedAt: Date.now(),
    durationMs: Math.round((performance.now() - t0) * 100) / 100,
    lines: Array.isArray(raw.lines) ? raw.lines : [],
    zones: Array.isArray(raw.zones) ? raw.zones : [],
    markers: Array.isArray(raw.markers) ? raw.markers : [],
    plots: Array.isArray(raw.plots) ? raw.plots : [],
    summary: raw.summary ?? { 桥接状态: '已连接' },
    warnings: raw.warnings,
  };
}
