import type {
  BarData,
  IntervalKey,
  MarketType,
  StrategyAnalysisResult,
  StrategyMeta,
  StrategyParamValues,
} from '@trading-board/shared';

export interface StrategyExecutionContext {
  market: MarketType;
  symbol: string;
  interval: IntervalKey;
}

export interface StrategyPlugin {
  meta: StrategyMeta;
  analyze(
    bars: BarData[],
    params: StrategyParamValues,
    ctx: StrategyExecutionContext,
  ): Promise<StrategyAnalysisResult> | StrategyAnalysisResult;
}

export function resolveParams(
  meta: StrategyMeta,
  incoming?: StrategyParamValues,
): StrategyParamValues {
  const out: StrategyParamValues = {};
  for (const field of meta.paramsSchema) {
    const val = incoming?.[field.key];
    if (val !== undefined) {
      out[field.key] = val;
    } else {
      out[field.key] = field.defaultValue;
    }
  }
  return out;
}
