import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  makeSymbolId,
  type IntervalKey,
  type MarketType,
  type StrategyAnalysisResult,
  type StrategyMeta,
  type StrategyParamValues,
  type SymbolInfo,
  type SystemStatusResponse,
  type TickerQuote,
} from '@trading-board/shared';

export type CandleStyleType =
  | 'candle_solid'
  | 'candle_stroke'
  | 'candle_up_stroke'
  | 'ohlc'
  | 'area';

export type MainIndicatorKey = 'MA' | 'EMA' | 'BOLL';
export type SubIndicatorKey = 'VOL' | 'MACD' | 'RSI' | 'KDJ';
export type ColorScheme = 'intl' | 'cn'; // intl: 绿涨红跌, cn: 红涨绿跌

export interface TimezoneOption {
  id: string;
  label: string;
  short: string;
}

export const TIMEZONE_OPTIONS: TimezoneOption[] = [
  { id: 'Asia/Shanghai', label: '北京时间 (UTC+8)', short: 'UTC+8' },
  { id: 'America/New_York', label: '美东时间 (ET)', short: 'ET' },
  { id: 'Etc/UTC', label: '协调世界时 (UTC)', short: 'UTC' },
];

export const INITIAL_WATCHLIST: SymbolInfo[] = [
  {
    id: makeSymbolId('crypto', 'BTC-USDT'),
    market: 'crypto',
    symbol: 'BTC-USDT',
    ticker: 'BTC/USDT',
    name: 'Bitcoin',
    exchange: 'OKX',
    currency: 'USDT',
    pricePrecision: 1,
    volumePrecision: 4,
  },
  {
    id: makeSymbolId('crypto', 'ETH-USDT'),
    market: 'crypto',
    symbol: 'ETH-USDT',
    ticker: 'ETH/USDT',
    name: 'Ethereum',
    exchange: 'OKX',
    currency: 'USDT',
    pricePrecision: 2,
    volumePrecision: 4,
  },
  {
    id: makeSymbolId('crypto', 'SOL-USDT'),
    market: 'crypto',
    symbol: 'SOL-USDT',
    ticker: 'SOL/USDT',
    name: 'Solana',
    exchange: 'OKX',
    currency: 'USDT',
    pricePrecision: 2,
    volumePrecision: 2,
  },
  {
    id: makeSymbolId('crypto', 'DOGE-USDT'),
    market: 'crypto',
    symbol: 'DOGE-USDT',
    ticker: 'DOGE/USDT',
    name: 'Dogecoin',
    exchange: 'OKX',
    currency: 'USDT',
    pricePrecision: 5,
    volumePrecision: 0,
  },
  {
    id: makeSymbolId('crypto', 'PEPE-USDT'),
    market: 'crypto',
    symbol: 'PEPE-USDT',
    ticker: 'PEPE/USDT',
    name: 'Pepe',
    exchange: 'OKX',
    currency: 'USDT',
    pricePrecision: 8,
    volumePrecision: 0,
  },
  {
    id: makeSymbolId('us_stock', 'NVDA'),
    market: 'us_stock',
    symbol: 'NVDA',
    ticker: 'NVDA',
    name: 'NVIDIA Corporation',
    exchange: 'NASDAQ',
    currency: 'USD',
    pricePrecision: 2,
    volumePrecision: 0,
  },
  {
    id: makeSymbolId('us_stock', 'AAPL'),
    market: 'us_stock',
    symbol: 'AAPL',
    ticker: 'AAPL',
    name: 'Apple Inc.',
    exchange: 'NASDAQ',
    currency: 'USD',
    pricePrecision: 2,
    volumePrecision: 0,
  },
  {
    id: makeSymbolId('us_stock', 'TSLA'),
    market: 'us_stock',
    symbol: 'TSLA',
    ticker: 'TSLA',
    name: 'Tesla, Inc.',
    exchange: 'NASDAQ',
    currency: 'USD',
    pricePrecision: 2,
    volumePrecision: 0,
  },
  {
    id: makeSymbolId('us_stock', 'MSFT'),
    market: 'us_stock',
    symbol: 'MSFT',
    ticker: 'MSFT',
    name: 'Microsoft Corporation',
    exchange: 'NASDAQ',
    currency: 'USD',
    pricePrecision: 2,
    volumePrecision: 0,
  },
  {
    id: makeSymbolId('us_stock', 'SPY'),
    market: 'us_stock',
    symbol: 'SPY',
    ticker: 'SPY',
    name: 'SPDR S&P 500 ETF Trust',
    exchange: 'NYSE ARCA',
    currency: 'USD',
    pricePrecision: 2,
    volumePrecision: 0,
  },
  {
    id: makeSymbolId('us_stock', 'QQQ'),
    market: 'us_stock',
    symbol: 'QQQ',
    ticker: 'QQQ',
    name: 'Invesco QQQ Trust',
    exchange: 'NASDAQ',
    currency: 'USD',
    pricePrecision: 2,
    volumePrecision: 0,
  },
  {
    id: makeSymbolId('us_stock', 'COIN'),
    market: 'us_stock',
    symbol: 'COIN',
    ticker: 'COIN',
    name: 'Coinbase Global, Inc.',
    exchange: 'NASDAQ',
    currency: 'USD',
    pricePrecision: 2,
    volumePrecision: 0,
  },
];

interface BoardState {
  // ===== 持久化工作台冷状态 =====
  activeSymbol: SymbolInfo;
  interval: IntervalKey;
  watchlist: SymbolInfo[];
  watchlistFilter: 'all' | MarketType;
  candleStyle: CandleStyleType;
  mainIndicators: MainIndicatorKey[];
  subIndicators: SubIndicatorKey[];
  timezone: string;
  colorScheme: ColorScheme;
  extendedHours: boolean;
  showWatchlist: boolean;
  drawingsVisible: boolean;
  magnetMode: boolean;

  // ===== 策略 / 预警 / 回测抽屉状态 =====
  enabledStrategyIds: string[];
  strategyParams: Record<string, StrategyParamValues>;
  strategyPanelOpen: boolean;
  strategyImportOpen: boolean;
  alertPanelOpen: boolean;
  backtestPanelOpen: boolean;
  backtestOverlay: StrategyAnalysisResult | null;

  // ===== 运行期瞬态状态 =====
  strategies: StrategyMeta[];
  strategyResults: Record<string, StrategyAnalysisResult>;
  strategiesComputing: boolean;
  activeDrawingTool: string | null;
  searchModalOpen: boolean;
  wsConnected: boolean;
  wsLatencyMs: number | null;
  activeProvider: string;
  barCount: number;
  quotes: Record<string, TickerQuote>;
  systemStatus: SystemStatusResponse | null;

  // ===== Actions =====
  setActiveSymbol: (symbol: SymbolInfo) => void;
  updateActiveSymbolMeta: (patch: Partial<SymbolInfo>) => void;
  setInterval: (interval: IntervalKey) => void;
  addToWatchlist: (symbol: SymbolInfo) => void;
  removeFromWatchlist: (id: string) => void;
  setWatchlistFilter: (filter: 'all' | MarketType) => void;
  setCandleStyle: (style: CandleStyleType) => void;
  toggleMainIndicator: (name: MainIndicatorKey) => void;
  toggleSubIndicator: (name: SubIndicatorKey) => void;
  setTimezone: (tz: string) => void;
  toggleColorScheme: () => void;
  toggleExtendedHours: () => void;
  toggleWatchlist: () => void;
  setActiveDrawingTool: (tool: string | null) => void;
  toggleDrawingsVisible: () => void;
  toggleMagnetMode: () => void;
  setSearchModalOpen: (open: boolean) => void;
  setWsConnection: (connected: boolean, latencyMs: number | null) => void;
  setChartMeta: (provider: string, barCount: number) => void;
  mergeQuotes: (quotes: TickerQuote[]) => void;
  patchSingleQuoteFromBar: (
    id: string,
    market: MarketType,
    symbol: string,
    price: number,
    provider: string,
  ) => void;
  setSystemStatus: (status: SystemStatusResponse) => void;

  // 策略插件 Actions
  setStrategies: (strategies: StrategyMeta[]) => void;
  toggleStrategyEnabled: (id: string) => void;
  enableStrategy: (id: string) => void;
  setStrategyParam: (
    strategyId: string,
    key: string,
    value: number | boolean | string,
  ) => void;
  setStrategyResults: (results: StrategyAnalysisResult[]) => void;
  setStrategiesComputing: (computing: boolean) => void;
  setStrategyPanelOpen: (open: boolean) => void;
  setStrategyImportOpen: (open: boolean) => void;
  setAlertPanelOpen: (open: boolean) => void;
  setBacktestPanelOpen: (open: boolean) => void;
  setBacktestOverlay: (overlay: StrategyAnalysisResult | null) => void;
}

export const useBoardStore = create<BoardState>()(
  persist(
    (set) => ({
      activeSymbol: INITIAL_WATCHLIST[0],
      interval: '15m',
      watchlist: INITIAL_WATCHLIST,
      watchlistFilter: 'all',
      candleStyle: 'candle_solid',
      mainIndicators: ['MA'],
      subIndicators: ['VOL', 'MACD'],
      timezone: 'Asia/Shanghai',
      colorScheme: 'intl',
      extendedHours: true,
      showWatchlist: true,
      drawingsVisible: true,
      magnetMode: true,

      // 默认启用内置缠论结构，开箱即见笔/线段/中枢/买卖点
      enabledStrategyIds: ['builtin:chanlun'],
      strategyParams: {},
      strategyPanelOpen: false,
      strategyImportOpen: false,
      alertPanelOpen: false,
      backtestPanelOpen: false,
      backtestOverlay: null,

      strategies: [],
      strategyResults: {},
      strategiesComputing: false,
      activeDrawingTool: null,
      searchModalOpen: false,
      wsConnected: false,
      wsLatencyMs: null,
      activeProvider: 'OKX',
      barCount: 0,
      quotes: {},
      systemStatus: null,

      setActiveSymbol: (symbol) => set({ activeSymbol: symbol, backtestOverlay: null }),
      updateActiveSymbolMeta: (patch) =>
        set((state) => {
          const updated = { ...state.activeSymbol, ...patch };
          return {
            activeSymbol: updated,
            watchlist: state.watchlist.map((item) =>
              item.id === updated.id ? { ...item, ...patch } : item,
            ),
          };
        }),
      setInterval: (interval) => set({ interval, backtestOverlay: null }),
      addToWatchlist: (symbol) =>
        set((state) => {
          if (state.watchlist.some((item) => item.id === symbol.id)) return state;
          return { watchlist: [symbol, ...state.watchlist] };
        }),
      removeFromWatchlist: (id) =>
        set((state) => ({
          watchlist: state.watchlist.filter((item) => item.id !== id),
        })),
      setWatchlistFilter: (watchlistFilter) => set({ watchlistFilter }),
      setCandleStyle: (candleStyle) => set({ candleStyle }),
      toggleMainIndicator: (name) =>
        set((state) => ({
          mainIndicators: state.mainIndicators.includes(name)
            ? state.mainIndicators.filter((i) => i !== name)
            : [...state.mainIndicators, name],
        })),
      toggleSubIndicator: (name) =>
        set((state) => ({
          subIndicators: state.subIndicators.includes(name)
            ? state.subIndicators.filter((i) => i !== name)
            : [...state.subIndicators, name],
        })),
      setTimezone: (timezone) => set({ timezone }),
      toggleColorScheme: () =>
        set((state) => ({
          colorScheme: state.colorScheme === 'intl' ? 'cn' : 'intl',
        })),
      toggleExtendedHours: () =>
        set((state) => ({ extendedHours: !state.extendedHours })),
      toggleWatchlist: () =>
        set((state) => ({ showWatchlist: !state.showWatchlist })),
      setActiveDrawingTool: (activeDrawingTool) => set({ activeDrawingTool }),
      toggleDrawingsVisible: () =>
        set((state) => ({ drawingsVisible: !state.drawingsVisible })),
      toggleMagnetMode: () =>
        set((state) => ({ magnetMode: !state.magnetMode })),
      setSearchModalOpen: (searchModalOpen) => set({ searchModalOpen }),
      setWsConnection: (wsConnected, wsLatencyMs) =>
        set({ wsConnected, wsLatencyMs }),
      setChartMeta: (activeProvider, barCount) =>
        set({ activeProvider, barCount }),
      mergeQuotes: (incoming) =>
        set((state) => {
          const next = { ...state.quotes };
          for (const q of incoming) {
            next[q.id] = q;
          }
          return { quotes: next };
        }),
      patchSingleQuoteFromBar: (id, market, symbol, price, provider) =>
        set((state) => {
          const prev = state.quotes[id];
          if (!prev) {
            return {
              quotes: {
                ...state.quotes,
                [id]: {
                  id,
                  market,
                  symbol,
                  price,
                  change: 0,
                  changePercent: 0,
                  provider,
                  updatedAt: Date.now(),
                },
              },
            };
          }
          const base =
            prev.prevClose && prev.prevClose > 0
              ? prev.prevClose
              : prev.price - prev.change;
          const change = base > 0 ? price - base : prev.change;
          const changePercent = base > 0 ? (change / base) * 100 : prev.changePercent;
          return {
            quotes: {
              ...state.quotes,
              [id]: {
                ...prev,
                price,
                change,
                changePercent,
                updatedAt: Date.now(),
              },
            },
          };
        }),
      setSystemStatus: (systemStatus) => set({ systemStatus }),

      setStrategies: (strategies) =>
        set((state) => {
          const validIds = new Set(strategies.map((s) => s.id));
          const nextParams: Record<string, StrategyParamValues> = {};
          for (const [k, v] of Object.entries(state.strategyParams)) {
            if (validIds.has(k)) nextParams[k] = v;
          }
          const nextResults: Record<string, StrategyAnalysisResult> = {};
          for (const [k, v] of Object.entries(state.strategyResults)) {
            if (validIds.has(k)) nextResults[k] = v;
          }
          return {
            strategies,
            enabledStrategyIds: state.enabledStrategyIds.filter((id) =>
              validIds.has(id),
            ),
            strategyParams: nextParams,
            strategyResults: nextResults,
          };
        }),
      toggleStrategyEnabled: (id) =>
        set((state) => ({
          enabledStrategyIds: state.enabledStrategyIds.includes(id)
            ? state.enabledStrategyIds.filter((item) => item !== id)
            : [...state.enabledStrategyIds, id],
        })),
      enableStrategy: (id) =>
        set((state) => ({
          enabledStrategyIds: state.enabledStrategyIds.includes(id)
            ? state.enabledStrategyIds
            : [...state.enabledStrategyIds, id],
        })),
      setStrategyParam: (strategyId, key, value) =>
        set((state) => ({
          strategyParams: {
            ...state.strategyParams,
            [strategyId]: {
              ...(state.strategyParams[strategyId] ?? {}),
              [key]: value,
            },
          },
        })),
      setStrategyResults: (results) =>
        set(() => {
          const map: Record<string, StrategyAnalysisResult> = {};
          for (const r of results) {
            map[r.strategyId] = r;
          }
          return { strategyResults: map };
        }),
      setStrategiesComputing: (strategiesComputing) => set({ strategiesComputing }),
      setStrategyPanelOpen: (strategyPanelOpen) =>
        set(
          strategyPanelOpen
            ? { strategyPanelOpen: true, alertPanelOpen: false, backtestPanelOpen: false }
            : { strategyPanelOpen: false },
        ),
      setStrategyImportOpen: (strategyImportOpen) => set({ strategyImportOpen }),
      setAlertPanelOpen: (alertPanelOpen) =>
        set(
          alertPanelOpen
            ? { alertPanelOpen: true, strategyPanelOpen: false, backtestPanelOpen: false }
            : { alertPanelOpen: false },
        ),
      setBacktestPanelOpen: (backtestPanelOpen) =>
        set(
          backtestPanelOpen
            ? { backtestPanelOpen: true, strategyPanelOpen: false, alertPanelOpen: false }
            : { backtestPanelOpen: false },
        ),
      setBacktestOverlay: (backtestOverlay) => set({ backtestOverlay }),
    }),
    {
      name: 'trading-board-workspace-v2',
      partialize: (state) => ({
        activeSymbol: state.activeSymbol,
        interval: state.interval,
        watchlist: state.watchlist,
        watchlistFilter: state.watchlistFilter,
        candleStyle: state.candleStyle,
        mainIndicators: state.mainIndicators,
        subIndicators: state.subIndicators,
        timezone: state.timezone,
        colorScheme: state.colorScheme,
        extendedHours: state.extendedHours,
        showWatchlist: state.showWatchlist,
        magnetMode: state.magnetMode,
        enabledStrategyIds: state.enabledStrategyIds,
        strategyParams: state.strategyParams,
      }),
    },
  ),
);

export function getTrendColors(scheme: ColorScheme) {
  if (scheme === 'cn') {
    return {
      up: '#f23645',
      down: '#089981',
      upAlpha: 'rgba(242, 54, 69, 0.35)',
      downAlpha: 'rgba(8, 153, 129, 0.35)',
      upTextClass: 'text-[#f23645]',
      downTextClass: 'text-[#089981]',
      upBgClass: 'bg-[#f23645]/15 text-[#f23645]',
      downBgClass: 'bg-[#089981]/15 text-[#089981]',
    };
  }
  return {
    up: '#089981',
    down: '#f23645',
    upAlpha: 'rgba(8, 153, 129, 0.35)',
    downAlpha: 'rgba(242, 54, 69, 0.35)',
    upTextClass: 'text-[#089981]',
    downTextClass: 'text-[#f23645]',
    upBgClass: 'bg-[#089981]/15 text-[#089981]',
    downBgClass: 'bg-[#f23645]/15 text-[#f23645]',
  };
}
