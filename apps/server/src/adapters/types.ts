import type {
  BarData,
  IntervalKey,
  MarketType,
  SymbolInfo,
  TickerQuote,
} from '@trading-board/shared';

export type BarUpdateHandler = (bar: BarData, provider: string) => void;

export interface FetchKlinesParams {
  symbol: string;
  interval: IntervalKey;
  /** 返回严格早于该毫秒时间戳的 K 线（用于向左拖动加载更多历史） */
  before?: number;
  limit?: number;
  /** 美股是否包含盘前盘后 */
  extendedHours?: boolean;
}

export interface FetchKlinesResult {
  bars: BarData[];
  hasMore: boolean;
  provider: string;
  /** 若上游返回了更精确的价格位数（如动态价格推算），可回传给前端 */
  inferredPrecision?: number;
}

export interface MarketAdapter {
  readonly market: MarketType;
  readonly providerName: string;
  readonly isRealtime: boolean;
  isConnected(): boolean;
  fetchKlines(params: FetchKlinesParams): Promise<FetchKlinesResult>;
  fetchTickers(symbols: string[]): Promise<TickerQuote[]>;
  searchSymbols(query: string): Promise<SymbolInfo[]>;
  subscribeBar(
    symbol: string,
    interval: IntervalKey,
    extendedHours: boolean,
    onUpdate: BarUpdateHandler,
  ): () => void;
  close(): void;
}
