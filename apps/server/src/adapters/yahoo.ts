import {
  makeSymbolId,
  type BarData,
  type IntervalKey,
  type SymbolInfo,
  type TickerQuote,
} from '@trading-board/shared';
import { registerSymbols } from '../symbols.js';
import type {
  BarUpdateHandler,
  FetchKlinesParams,
  FetchKlinesResult,
  MarketAdapter,
} from './types.js';

const YAHOO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

const US_EXCHANGES = new Set([
  'NMS',
  'NGM',
  'NCM',
  'NYQ',
  'ASE',
  'PCX',
  'BTS',
  'NASDAQ',
  'NYSE',
  'AMEX',
  'ARCA',
]);

// Yahoo 各周期最大允许回溯窗口（秒）与默认单次窗口（秒）
const YAHOO_WINDOW_SPEC: Record<
  IntervalKey,
  { yahooInterval: string; windowSec: number; maxLookbackSec: number; aggregate4h?: boolean }
> = {
  '1m': { yahooInterval: '1m', windowSec: 5 * 86400, maxLookbackSec: 7 * 86400 },
  '5m': { yahooInterval: '5m', windowSec: 20 * 86400, maxLookbackSec: 58 * 86400 },
  '15m': { yahooInterval: '15m', windowSec: 35 * 86400, maxLookbackSec: 58 * 86400 },
  '30m': { yahooInterval: '30m', windowSec: 45 * 86400, maxLookbackSec: 58 * 86400 },
  '1h': { yahooInterval: '60m', windowSec: 120 * 86400, maxLookbackSec: 700 * 86400 },
  '4h': {
    yahooInterval: '60m',
    windowSec: 240 * 86400,
    maxLookbackSec: 700 * 86400,
    aggregate4h: true,
  },
  '1d': { yahooInterval: '1d', windowSec: 450 * 86400, maxLookbackSec: 3650 * 86400 },
  '1w': { yahooInterval: '1wk', windowSec: 1800 * 86400, maxLookbackSec: 7300 * 86400 },
};

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        regularMarketVolume?: number;
        regularMarketTime?: number;
        exchangeName?: string;
        currentTradingPeriod?: {
          pre?: { start: number; end: number };
          regular?: { start: number; end: number };
          post?: { start: number; end: number };
        };
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
    error?: { code: string; description: string } | null;
  };
}

interface YahooSearchResponse {
  quotes?: Array<{
    symbol?: string;
    shortname?: string;
    longname?: string;
    exchange?: string;
    exchDisp?: string;
    quoteType?: string;
  }>;
}

interface PollSub {
  symbol: string;
  interval: IntervalKey;
  extendedHours: boolean;
  listeners: Set<BarUpdateHandler>;
  timer: ReturnType<typeof setInterval>;
  lastSignature: string;
}

export function aggregateBarsTo4h(hourlyBars: BarData[]): BarData[] {
  const bucketMs = 4 * 3_600_000;
  const buckets = new Map<number, BarData>();

  for (const bar of hourlyBars) {
    const key = Math.floor(bar.timestamp / bucketMs) * bucketMs;
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        timestamp: bar.timestamp,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
      });
    } else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume += bar.volume;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function detectMarketState(
  meta: NonNullable<NonNullable<YahooChartResponse['chart']>['result']>[0]['meta'],
): TickerQuote['marketState'] {
  const nowSec = Math.floor(Date.now() / 1000);
  const periods = meta?.currentTradingPeriod;
  if (!periods) return 'CLOSED';
  if (periods.regular && nowSec >= periods.regular.start && nowSec <= periods.regular.end) {
    return 'REGULAR';
  }
  if (periods.pre && nowSec >= periods.pre.start && nowSec <= periods.pre.end) {
    return 'PRE';
  }
  if (periods.post && nowSec >= periods.post.start && nowSec <= periods.post.end) {
    return 'POST';
  }
  return 'CLOSED';
}

export class YahooUsStockAdapter implements MarketAdapter {
  readonly market = 'us_stock' as const;
  readonly providerName = 'Yahoo Finance (免费)';
  readonly isRealtime = false;

  private quoteCache = new Map<string, { quote: TickerQuote; fetchedAt: number }>();
  private pollSubs = new Map<string, PollSub>();
  private healthy = true;

  isConnected(): boolean {
    return this.healthy;
  }

  private async fetchYahooChart(
    symbol: string,
    params: Record<string, string>,
  ): Promise<NonNullable<NonNullable<YahooChartResponse['chart']>['result']>[0]> {
    const qs = new URLSearchParams(params);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      symbol.toUpperCase(),
    )}?${qs.toString()}`;

    const res = await fetch(url, {
      headers: YAHOO_HEADERS,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new Error(`Yahoo HTTP ${res.status} for ${symbol}`);
    }
    const json = (await res.json()) as YahooChartResponse;
    if (json.chart?.error) {
      throw new Error(`Yahoo error: ${json.chart.error.description}`);
    }
    const first = json.chart?.result?.[0];
    if (!first) {
      throw new Error(`Yahoo returned empty chart for ${symbol}`);
    }
    this.healthy = true;
    return first;
  }

  async fetchKlines(params: FetchKlinesParams): Promise<FetchKlinesResult> {
    const spec = YAHOO_WINDOW_SPEC[params.interval];
    const nowSec = Math.floor(Date.now() / 1000);
    const earliestAllowed = nowSec - spec.maxLookbackSec;

    const period2 = params.before
      ? Math.floor(params.before / 1000) - 1
      : nowSec;

    if (period2 <= earliestAllowed) {
      return {
        bars: [],
        hasMore: false,
        provider: this.providerName,
      };
    }

    const period1 = Math.max(earliestAllowed, period2 - spec.windowSec);

    const result = await this.fetchYahooChart(params.symbol, {
      interval: spec.yahooInterval,
      period1: String(period1),
      period2: String(period2),
      includePrePost: params.extendedHours ? 'true' : 'false',
    });

    const timestamps = result.timestamp ?? [];
    const quote = result.indicators?.quote?.[0];
    const opens = quote?.open ?? [];
    const highs = quote?.high ?? [];
    const lows = quote?.low ?? [];
    const closes = quote?.close ?? [];
    const volumes = quote?.volume ?? [];

    let bars: BarData[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const ts = timestamps[i];
      const o = opens[i];
      const h = highs[i];
      const l = lows[i];
      const c = closes[i];
      if (
        typeof ts !== 'number' ||
        typeof o !== 'number' ||
        typeof h !== 'number' ||
        typeof l !== 'number' ||
        typeof c !== 'number' ||
        !Number.isFinite(o) ||
        !Number.isFinite(c)
      ) {
        continue;
      }
      const ms = ts * 1000;
      if (params.before && ms >= params.before) continue;
      bars.push({
        timestamp: ms,
        open: o,
        high: h,
        low: l,
        close: c,
        volume: typeof volumes[i] === 'number' && Number.isFinite(volumes[i]) ? volumes[i]! : 0,
      });
    }

    bars.sort((a, b) => a.timestamp - b.timestamp);
    if (spec.aggregate4h) {
      bars = aggregateBarsTo4h(bars);
    }

    const lastClose = bars[bars.length - 1]?.close;
    const inferredPrecision = typeof lastClose === 'number' && lastClose < 1 ? 4 : 2;

    return {
      bars,
      hasMore: period1 > earliestAllowed && bars.length > 0,
      provider: this.providerName,
      inferredPrecision,
    };
  }

  async fetchTickers(symbols: string[]): Promise<TickerQuote[]> {
    const now = Date.now();
    const quotes: TickerQuote[] = [];
    const toFetch: string[] = [];

    for (const raw of symbols) {
      const sym = raw.toUpperCase();
      const cached = this.quoteCache.get(sym);
      if (cached && now - cached.fetchedAt < 8_000) {
        quotes.push(cached.quote);
      } else {
        toFetch.push(sym);
      }
    }

    if (toFetch.length > 0) {
      const settled = await Promise.allSettled(
        toFetch.map(async (sym) => {
          const data = await this.fetchYahooChart(sym, {
            interval: '1d',
            range: '5d',
          });
          const meta = data.meta;
          const price = meta?.regularMarketPrice;
          if (typeof price !== 'number' || !Number.isFinite(price)) return null;

          // 优先取上一个交易日收盘作为涨跌基准
          const closes = (data.indicators?.quote?.[0]?.close ?? []).filter(
            (v): v is number => typeof v === 'number' && Number.isFinite(v),
          );
          const prevClose =
            meta?.previousClose ??
            (closes.length >= 2 ? closes[closes.length - 2] : meta?.chartPreviousClose) ??
            price;

          const change = price - prevClose;
          const changePercent = prevClose > 0 ? (change / prevClose) * 100 : 0;

          const quote: TickerQuote = {
            id: makeSymbolId('us_stock', sym),
            market: 'us_stock',
            symbol: sym,
            price,
            change,
            changePercent,
            high24h: meta?.regularMarketDayHigh,
            low24h: meta?.regularMarketDayLow,
            volume24h: meta?.regularMarketVolume,
            prevClose,
            marketState: detectMarketState(meta),
            provider: this.providerName,
            updatedAt: (meta?.regularMarketTime ? meta.regularMarketTime * 1000 : now),
          };
          this.quoteCache.set(sym, { quote, fetchedAt: Date.now() });
          return quote;
        }),
      );

      for (const item of settled) {
        if (item.status === 'fulfilled' && item.value) {
          quotes.push(item.value);
        }
      }
    }

    return quotes;
  }

  async searchSymbols(query: string): Promise<SymbolInfo[]> {
    const q = query.trim();
    if (!q) return [];
    try {
      const qs = new URLSearchParams({
        q,
        quotesCount: '12',
        newsCount: '0',
      });
      const res = await fetch(
        `https://query2.finance.yahoo.com/v1/finance/search?${qs.toString()}`,
        {
          headers: YAHOO_HEADERS,
          signal: AbortSignal.timeout(8_000),
        },
      );
      if (!res.ok) return [];
      const json = (await res.json()) as YahooSearchResponse;
      const results: SymbolInfo[] = (json.quotes ?? [])
        .filter((item) => {
          const type = item.quoteType ?? '';
          const exch = (item.exchange ?? '').toUpperCase();
          return (
            Boolean(item.symbol) &&
            !item.symbol!.includes('.') &&
            (type === 'EQUITY' || type === 'ETF') &&
            (US_EXCHANGES.has(exch) || exch === '')
          );
        })
        .map((item) => {
          const sym = item.symbol!.toUpperCase();
          return {
            id: makeSymbolId('us_stock', sym),
            market: 'us_stock' as const,
            symbol: sym,
            ticker: sym,
            name: item.shortname || item.longname || sym,
            exchange: item.exchDisp || item.exchange || 'US',
            currency: 'USD',
            pricePrecision: 2,
            volumePrecision: 0,
          };
        });

      registerSymbols(results);
      return results;
    } catch {
      return [];
    }
  }

  subscribeBar(
    symbol: string,
    interval: IntervalKey,
    extendedHours: boolean,
    onUpdate: BarUpdateHandler,
  ): () => void {
    const sym = symbol.toUpperCase();
    const key = `${sym}|${interval}|${extendedHours ? 'ext' : 'reg'}`;

    let sub = this.pollSubs.get(key);
    if (!sub) {
      const pollOnce = async () => {
        try {
          const spec = YAHOO_WINDOW_SPEC[interval];
          const nowSec = Math.floor(Date.now() / 1000);
          // 仅拉取最近极短窗口用于刷新最后一根 K 线
          const lookbackSec =
            interval === '1w'
              ? 35 * 86400
              : interval === '1d'
                ? 14 * 86400
                : interval === '4h'
                  ? 5 * 86400
                  : 2 * 86400;
          const result = await this.fetchYahooChart(sym, {
            interval: spec.yahooInterval,
            period1: String(nowSec - lookbackSec),
            period2: String(nowSec),
            includePrePost: extendedHours ? 'true' : 'false',
          });
          const timestamps = result.timestamp ?? [];
          const q = result.indicators?.quote?.[0];
          if (!q || timestamps.length === 0) return;

          const tailCount = spec.aggregate4h ? 32 : 8;
          let bars: BarData[] = [];
          for (let i = Math.max(0, timestamps.length - tailCount); i < timestamps.length; i++) {
            const o = q.open?.[i];
            const h = q.high?.[i];
            const l = q.low?.[i];
            const c = q.close?.[i];
            if (typeof o !== 'number' || typeof h !== 'number' || typeof l !== 'number' || typeof c !== 'number') {
              continue;
            }
            bars.push({
              timestamp: timestamps[i]! * 1000,
              open: o,
              high: h,
              low: l,
              close: c,
              volume: typeof q.volume?.[i] === 'number' ? q.volume[i]! : 0,
            });
          }
          if (spec.aggregate4h) {
            bars = aggregateBarsTo4h(bars);
          }
          const latest = bars[bars.length - 1];
          if (!latest) return;

          const sig = `${latest.timestamp}:${latest.close}:${latest.high}:${latest.low}:${latest.volume}`;
          const current = this.pollSubs.get(key);
          if (!current || current.lastSignature === sig) return;
          current.lastSignature = sig;

          for (const listener of current.listeners) {
            listener(latest, this.providerName);
          }
        } catch {
          // 静默等待下次轮询
        }
      };

      const timer = setInterval(pollOnce, 6_000);
      sub = {
        symbol: sym,
        interval,
        extendedHours,
        listeners: new Set(),
        timer,
        lastSignature: '',
      };
      this.pollSubs.set(key, sub);
    }

    sub.listeners.add(onUpdate);

    return () => {
      const current = this.pollSubs.get(key);
      if (!current) return;
      current.listeners.delete(onUpdate);
      if (current.listeners.size === 0) {
        clearInterval(current.timer);
        this.pollSubs.delete(key);
      }
    };
  }

  close(): void {
    for (const sub of this.pollSubs.values()) {
      clearInterval(sub.timer);
    }
    this.pollSubs.clear();
  }
}
