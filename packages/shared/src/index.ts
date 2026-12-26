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
  /** 可选结构化交易方向，供告警推送与回测引擎精确识别 */
  signal?: 'buy' | 'sell';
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

// ===== 后台告警监控与 Webhook 推送协议 =====

export type WebhookChannelKind = 'feishu' | 'bark' | 'generic';

export interface WebhookChannel {
  id: string;
  name: string;
  kind: WebhookChannelKind;
  /** 飞书机器人 Webhook URL / Bark 推送地址 / 通用 POST URL */
  url: string;
  /** 可选：飞书加签密钥或通用 Webhook Bearer Token */
  secret?: string;
  enabled: boolean;
  createdAt: number;
}

export interface AlertRule {
  id: string;
  name: string;
  market: MarketType;
  symbol: string;
  interval: IntervalKey;
  strategyIds: string[];
  channelIds: string[];
  direction: 'both' | 'buy' | 'sell';
  cooldownMinutes: number;
  enabled: boolean;
  createdAt: number;
  lastCheckedAt?: number;
  lastTriggeredAt?: number;
  lastError?: string;
}

export interface AlertLogEntry {
  id: string;
  ruleId: string;
  ruleName: string;
  channelId: string;
  channelName: string;
  channelKind: WebhookChannelKind;
  market: MarketType;
  symbol: string;
  interval: IntervalKey;
  strategyId: string;
  strategyName: string;
  signal: 'buy' | 'sell';
  signalText: string;
  price: number;
  barTimestamp: number;
  sentAt: number;
  success: boolean;
  error?: string;
}

export interface AlertsStateResponse {
  watcherRunning: boolean;
  channels: WebhookChannel[];
  rules: AlertRule[];
  logs: AlertLogEntry[];
}

export interface CreateWebhookChannelRequest {
  name: string;
  kind: WebhookChannelKind;
  url: string;
  secret?: string;
  enabled?: boolean;
}

export interface CreateAlertRuleRequest {
  name: string;
  market: MarketType;
  symbol: string;
  interval: IntervalKey;
  strategyIds: string[];
  channelIds: string[];
  direction?: 'both' | 'buy' | 'sell';
  cooldownMinutes?: number;
  enabled?: boolean;
}

export interface TestWebhookRequest {
  channelId?: string;
  kind?: WebhookChannelKind;
  url?: string;
  secret?: string;
}

// ===== 内置历史回测协议 =====

export interface BacktestRequest {
  market: MarketType;
  symbol: string;
  interval: IntervalKey;
  strategyId: string;
  params?: StrategyParamValues;
  /** 拉取历史 K 线根数（120 ~ 2000，默认 600） */
  barCount?: number;
  /** 初始资金（默认 10000） */
  initialCapital?: number;
  /** 单边手续费率百分比，例如 0.1 表示 0.1% */
  feeRatePct?: number;
  /** 单边滑点百分比，例如 0.05 表示 0.05% */
  slippagePct?: number;
  /** 固定止损百分比（可选，例如 3 表示 -3%） */
  stopLossPct?: number;
  /** 固定止盈百分比（可选，例如 6 表示 +6%） */
  takeProfitPct?: number;
  /** 仓位占比百分比（10 ~ 100，默认 100） */
  positionSizePct?: number;
  /** 是否允许做空（默认 false，仅做多） */
  allowShort?: boolean;
  /** 严格逐根推进模式（防未来函数，适合缠论/SMC） */
  walkForward?: boolean;
  /** 美股是否包含盘前盘后 */
  extendedHours?: boolean;
}

export interface BacktestTrade {
  id: number;
  side: 'long' | 'short';
  entryTime: number;
  entryPrice: number;
  exitTime: number;
  exitPrice: number;
  quantity: number;
  pnl: number;
  pnlPct: number;
  fee: number;
  entryReason: string;
  exitReason: 'signal' | 'stop_loss' | 'take_profit' | 'end_of_test';
}

export interface BacktestEquityPoint {
  timestamp: number;
  equity: number;
  drawdownPct: number;
}

export interface BacktestMetrics {
  initialCapital: number;
  finalEquity: number;
  totalReturnPct: number;
  buyAndHoldReturnPct: number;
  maxDrawdownPct: number;
  winRatePct: number;
  profitFactor: number;
  sharpeRatio: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  avgWinPct: number;
  avgLossPct: number;
  totalFees: number;
}

export interface BacktestResponse {
  market: MarketType;
  symbol: string;
  interval: IntervalKey;
  strategyId: string;
  strategyName: string;
  provider: string;
  walkForward: boolean;
  barsTested: number;
  startTime: number;
  endTime: number;
  durationMs: number;
  metrics: BacktestMetrics;
  equityCurve: BacktestEquityPoint[];
  trades: BacktestTrade[];
  /** 可直接叠加回放到主 K 线图的开平仓标注与连线 */
  replayOverlay: StrategyAnalysisResult;
  warnings?: string[];
}

/** 从任意策略产出的 StrategyMarker 识别标准化买/卖方向 */
export function classifyMarkerSignal(marker: StrategyMarker): 'buy' | 'sell' | null {
  if (marker.signal === 'buy' || marker.signal === 'sell') {
    return marker.signal;
  }
  const t = (marker.text ?? '').trim().toUpperCase();
  if (!t) return null;

  // 优先匹配明确的卖出/平多/做空语义
  if (
    /\b(1S|2S|3S|SELL|SHORT|EXIT\s*L)\b/.test(t) ||
    /(一卖|二卖|三卖|共振卖|卖出|做空|死叉|下破|跌破|看空)/.test(t)
  ) {
    return 'sell';
  }

  // 匹配买入/做多/平空语义
  if (
    /\b(1B|2B|3B|BUY|LONG|EXIT\s*S)\b/.test(t) ||
    /(一买|二买|三买|共振买|买入|做多|金叉|上穿|突破|看多)/.test(t)
  ) {
    return 'buy';
  }

  return null;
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
