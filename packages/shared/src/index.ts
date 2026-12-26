export type MarketType = 'crypto' | 'us_stock';

export type IntervalKey =
  | '1m'
  | '5m'
  | '15m'
  | '30m'
  | '1h'
  | '4h'
  | '1d'
  | '1w';

export interface SymbolInfo {
  /** 唯一标识：market:symbol，避免美股和加密重名（如 SOL vs SOL-USDT） */
  id: string;
  market: MarketType;
  /** 标准化代码，加密如 BTC-USDT，美股如 NVDA */
  symbol: string;
  /** 显示简称，如 BTC/USDT 或 NVDA */
  ticker: string;
  name: string;
  exchange: string;
  currency: string;
  pricePrecision: number;
  volumePrecision: number;
}

export interface BarData {
  /** 毫秒时间戳 (UTC) */
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  turnover?: number;
}

export interface TickerQuote {
  id: string;
  market: MarketType;
  symbol: string;
  price: number;
  /** 相对昨收（美股）或 24h 前（加密）的涨跌额 */
  change: number;
  /** 涨跌幅百分比，如 2.35 表示 +2.35% */
  changePercent: number;
  high24h?: number;
  low24h?: number;
  volume24h?: number;
  prevClose?: number;
  marketState?: 'REGULAR' | 'PRE' | 'POST' | 'CLOSED' | 'OPEN_24_7';
  provider: string;
  updatedAt: number;
}

export interface KlinesResponse {
  symbol: SymbolInfo;
  interval: IntervalKey;
  provider: string;
  bars: BarData[];
  hasMore: boolean;
}

export interface SystemStatusResponse {
  ok: boolean;
  serverTime: number;
  providers: {
    crypto: {
      name: string;
      realtime: boolean;
      connected: boolean;
    };
    us_stock: {
      name: string;
      realtime: boolean;
      connected: boolean;
      mode: 'alpaca' | 'yahoo';
    };
  };
}

// ===== 统一插拔式看盘策略协议 =====

export type StrategyKind = 'builtin' | 'pine' | 'local_js' | 'http_bridge';

export type StrategyCategory = 'structure' | 'indicator' | 'signal' | 'custom';

export interface StrategyParamSchema {
  key: string;
  label: string;
  type: 'number' | 'boolean' | 'select';
  defaultValue: number | boolean | string;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ label: string; value: string }>;
}

export type StrategyParamValues = Record<string, number | boolean | string>;

export interface StrategyMeta {
  id: string;
  name: string;
  description: string;
  category: StrategyCategory;
  kind: StrategyKind;
  author?: string;
  version?: string;
  overlay: boolean;
  removable: boolean;
  paramsSchema: StrategyParamSchema[];
  sourceCode?: string;
  endpointUrl?: string;
}

/** 绘图原语 1：折线 / 线段 / 突破水平线（如缠论笔、线段、BOS/CHoCH） */
export interface StrategyLine {
  id: string;
  points: Array<{ timestamp: number; price: number }>;
  color: string;
  width?: number;
  style?: 'solid' | 'dashed';
  label?: string;
  labelColor?: string;
  group?: string;
}

/** 绘图原语 2：半透明矩形区域（如缠论中枢、SMC 订单块 OB、FVG 缺口） */
export interface StrategyZone {
  id: string;
  startTime: number;
  endTime: number;
  high: number;
  low: number;
  fillColor: string;
  borderColor: string;
  borderStyle?: 'solid' | 'dashed';
  label?: string;
  labelColor?: string;
  group?: string;
}

/** 绘图原语 3：点位信号标注（如 1B/2B/3B、1S/2S/3S、BUY/SELL、分型） */
export interface StrategyMarker {
  id: string;
  timestamp: number;
  price: number;
  text: string;
  position: 'above' | 'below' | 'exact';
  color: string;
  textColor?: string;
  shape?: 'tag' | 'arrow_up' | 'arrow_down' | 'circle';
  group?: string;
}

/** 绘图原语 4：连续曲线（如 Pine Script plot()、Vegas 隧道、SuperTrend） */
export interface StrategyPlotSeries {
  id: string;
  name: string;
  color: string;
  width?: number;
  style?: 'solid' | 'dashed';
  points: Array<{ timestamp: number; value: number | null }>;
}

export interface StrategyAnalysisResult {
  strategyId: string;
  strategyName: string;
  computedAt: number;
  durationMs: number;
  lines: StrategyLine[];
  zones: StrategyZone[];
  markers: StrategyMarker[];
  plots: StrategyPlotSeries[];
  summary?: Record<string, string | number>;
  warnings?: string[];
  error?: string;
}

export interface RunStrategiesRequest {
  market: MarketType;
  symbol: string;
  interval: IntervalKey;
  bars: BarData[];
  strategies: Array<{
    id: string;
    params?: StrategyParamValues;
  }>;
}

export interface RunStrategiesResponse {
  results: StrategyAnalysisResult[];
}

export interface ImportPineRequest {
  name: string;
  description?: string;
  sourceCode: string;
}

export interface ImportBridgeRequest {
  name: string;
  description?: string;
  endpointUrl: string;
  category?: StrategyCategory;
}

// ===== WebSocket 通信协议 =====

export type ClientWsMessage =
  | {
      type: 'subscribe_bar';
      market: MarketType;
      symbol: string;
      interval: IntervalKey;
      extendedHours?: boolean;
    }
  | {
      type: 'unsubscribe_bar';
      market: MarketType;
      symbol: string;
      interval: IntervalKey;
    }
  | {
      type: 'subscribe_tickers';
      ids: string[];
    }
  | {
      type: 'ping';
      ts: number;
    };

export type ServerWsMessage =
  | {
      type: 'bar_update';
      market: MarketType;
      symbol: string;
      interval: IntervalKey;
      bar: BarData;
      provider: string;
    }
  | {
      type: 'tickers_update';
      quotes: TickerQuote[];
    }
  | {
      type: 'status';
      providers: SystemStatusResponse['providers'];
    }
  | {
      type: 'pong';
      ts: number;
      serverTime: number;
    }
  | {
      type: 'error';
      message: string;
    };

export const INTERVAL_META: Record<
  IntervalKey,
  { label: string; ms: number; span: number; type: 'minute' | 'hour' | 'day' | 'week' }
> = {
  '1m': { label: '1m', ms: 60_000, span: 1, type: 'minute' },
  '5m': { label: '5m', ms: 5 * 60_000, span: 5, type: 'minute' },
  '15m': { label: '15m', ms: 15 * 60_000, span: 15, type: 'minute' },
  '30m': { label: '30m', ms: 30 * 60_000, span: 30, type: 'minute' },
  '1h': { label: '1H', ms: 3_600_000, span: 1, type: 'hour' },
  '4h': { label: '4H', ms: 4 * 3_600_000, span: 4, type: 'hour' },
  '1d': { label: '1D', ms: 86_400_000, span: 1, type: 'day' },
  '1w': { label: '1W', ms: 7 * 86_400_000, span: 1, type: 'week' },
};

export function makeSymbolId(market: MarketType, symbol: string): string {
  return `${market}:${symbol.toUpperCase()}`;
}

export function parseSymbolId(id: string): { market: MarketType; symbol: string } | null {
  const idx = id.indexOf(':');
  if (idx <= 0) return null;
  const market = id.slice(0, idx) as MarketType;
  const symbol = id.slice(idx + 1).toUpperCase();
  if (market !== 'crypto' && market !== 'us_stock') return null;
  if (!symbol) return null;
  return { market, symbol };
}
