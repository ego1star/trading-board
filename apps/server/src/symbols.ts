import {
  makeSymbolId,
  type MarketType,
  type SymbolInfo,
} from '@trading-board/shared';

export const DEFAULT_CRYPTO_SYMBOLS: SymbolInfo[] = [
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
    id: makeSymbolId('crypto', 'XRP-USDT'),
    market: 'crypto',
    symbol: 'XRP-USDT',
    ticker: 'XRP/USDT',
    name: 'Ripple',
    exchange: 'OKX',
    currency: 'USDT',
    pricePrecision: 4,
    volumePrecision: 1,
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
    id: makeSymbolId('crypto', 'SUI-USDT'),
    market: 'crypto',
    symbol: 'SUI-USDT',
    ticker: 'SUI/USDT',
    name: 'Sui',
    exchange: 'OKX',
    currency: 'USDT',
    pricePrecision: 4,
    volumePrecision: 1,
  },
  {
    id: makeSymbolId('crypto', 'LINK-USDT'),
    market: 'crypto',
    symbol: 'LINK-USDT',
    ticker: 'LINK/USDT',
    name: 'Chainlink',
    exchange: 'OKX',
    currency: 'USDT',
    pricePrecision: 3,
    volumePrecision: 2,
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
];

export const DEFAULT_US_STOCK_SYMBOLS: SymbolInfo[] = [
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
    id: makeSymbolId('us_stock', 'AMZN'),
    market: 'us_stock',
    symbol: 'AMZN',
    ticker: 'AMZN',
    name: 'Amazon.com, Inc.',
    exchange: 'NASDAQ',
    currency: 'USD',
    pricePrecision: 2,
    volumePrecision: 0,
  },
  {
    id: makeSymbolId('us_stock', 'META'),
    market: 'us_stock',
    symbol: 'META',
    ticker: 'META',
    name: 'Meta Platforms, Inc.',
    exchange: 'NASDAQ',
    currency: 'USD',
    pricePrecision: 2,
    volumePrecision: 0,
  },
  {
    id: makeSymbolId('us_stock', 'GOOGL'),
    market: 'us_stock',
    symbol: 'GOOGL',
    ticker: 'GOOGL',
    name: 'Alphabet Inc.',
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
  {
    id: makeSymbolId('us_stock', 'MSTR'),
    market: 'us_stock',
    symbol: 'MSTR',
    ticker: 'MSTR',
    name: 'Strategy (MicroStrategy)',
    exchange: 'NASDAQ',
    currency: 'USD',
    pricePrecision: 2,
    volumePrecision: 0,
  },
  {
    id: makeSymbolId('us_stock', 'AMD'),
    market: 'us_stock',
    symbol: 'AMD',
    ticker: 'AMD',
    name: 'Advanced Micro Devices',
    exchange: 'NASDAQ',
    currency: 'USD',
    pricePrecision: 2,
    volumePrecision: 0,
  },
];

const symbolRegistry = new Map<string, SymbolInfo>();

for (const item of [...DEFAULT_CRYPTO_SYMBOLS, ...DEFAULT_US_STOCK_SYMBOLS]) {
  symbolRegistry.set(item.id, item);
}

export function registerSymbol(info: SymbolInfo): void {
  symbolRegistry.set(info.id, info);
}

export function registerSymbols(list: SymbolInfo[]): void {
  for (const item of list) {
    // 保留内置更友好的中文/英文全称，但允许更新实时精度
    const existing = symbolRegistry.get(item.id);
    if (existing) {
      symbolRegistry.set(item.id, {
        ...item,
        name: existing.name || item.name,
      });
    } else {
      symbolRegistry.set(item.id, item);
    }
  }
}

export function getSymbolInfo(market: MarketType, symbol: string): SymbolInfo {
  const normalized = symbol.toUpperCase();
  const id = makeSymbolId(market, normalized);
  const found = symbolRegistry.get(id);
  if (found) return found;

  if (market === 'crypto') {
    const ticker = normalized.includes('-') ? normalized.replace('-', '/') : normalized;
    return {
      id,
      market: 'crypto',
      symbol: normalized,
      ticker,
      name: ticker.split('/')[0] ?? normalized,
      exchange: 'OKX',
      currency: normalized.split('-')[1] ?? 'USDT',
      pricePrecision: 4,
      volumePrecision: 2,
    };
  }

  return {
    id,
    market: 'us_stock',
    symbol: normalized,
    ticker: normalized,
    name: normalized,
    exchange: 'US',
    currency: 'USD',
    pricePrecision: 2,
    volumePrecision: 0,
  };
}

export function listLocalSymbols(market?: MarketType | 'all', query = ''): SymbolInfo[] {
  const q = query.trim().toLowerCase();
  const list = Array.from(symbolRegistry.values()).filter((item) => {
    if (market && market !== 'all' && item.market !== market) return false;
    if (!q) return true;
    return (
      item.symbol.toLowerCase().includes(q) ||
      item.ticker.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q)
    );
  });

  // 默认把精选标的排在最前面
  const defaultOrder = new Map<string, number>();
  [...DEFAULT_CRYPTO_SYMBOLS, ...DEFAULT_US_STOCK_SYMBOLS].forEach((s, idx) => {
    defaultOrder.set(s.id, idx);
  });

  return list.sort((a, b) => {
    const aExact = q && (a.symbol.toLowerCase() === q || a.ticker.toLowerCase() === q) ? 0 : 1;
    const bExact = q && (b.symbol.toLowerCase() === q || b.ticker.toLowerCase() === q) ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;

    const aOrd = defaultOrder.has(a.id) ? defaultOrder.get(a.id)! : 9999;
    const bOrd = defaultOrder.has(b.id) ? defaultOrder.get(b.id)! : 9999;
    if (aOrd !== bOrd) return aOrd - bOrd;
    return a.symbol.localeCompare(b.symbol);
  });
}

export function precisionFromStep(stepStr: string | undefined, fallback = 2): number {
  if (!stepStr) return fallback;
  const n = Number(stepStr);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  if (n >= 1) return 0;
  // 处理科学计数法如 1e-8
  const normalized = n.toFixed(12).replace(/0+$/, '');
  const dot = normalized.indexOf('.');
  return dot === -1 ? 0 : normalized.length - dot - 1;
}
