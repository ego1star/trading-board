import WebSocket from 'ws';
import {
  INTERVAL_META,
  makeSymbolId,
  type BarData,
  type IntervalKey,
  type SymbolInfo,
  type TickerQuote,
} from '@trading-board/shared';
import { config } from '../config.js';
import type {
  BarUpdateHandler,
  FetchKlinesParams,
  FetchKlinesResult,
  MarketAdapter,
} from './types.js';
import { YahooUsStockAdapter } from './yahoo.js';

const ALPACA_DATA_REST = 'https://data.alpaca.markets/v2';

const ALPACA_TIMEFRAME_MAP: Record<IntervalKey, string> = {
  '1m': '1Min',
  '5m': '5Min',
  '15m': '15Min',
  '30m': '30Min',
  '1h': '1Hour',
  '4h': '4Hour',
  '1d': '1Day',
  '1w': '1Week',
};

// 1970-01-05 00:00:00 UTC 是周一，用来对齐周线避免落到周四
const MONDAY_EPOCH_MS = Date.UTC(1970, 0, 5);

export function alignTradeTimestamp(ts: number, interval: IntervalKey): number {
  const bucketMs = INTERVAL_META[interval].ms;
  if (interval === '1w') {
    return Math.floor((ts - MONDAY_EPOCH_MS) / bucketMs) * bucketMs + MONDAY_EPOCH_MS;
  }
  return Math.floor(ts / bucketMs) * bucketMs;
}

export function detectUsMarketState(now: Date = new Date()): TickerQuote['marketState'] {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);

    const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
    if (weekday === 'Sat' || weekday === 'Sun') return 'CLOSED';

    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const minutesOfDay = hour * 60 + minute;

    if (minutesOfDay >= 9 * 60 + 30 && minutesOfDay < 16 * 60) return 'REGULAR';
    if (minutesOfDay >= 4 * 60 && minutesOfDay < 9 * 60 + 30) return 'PRE';
    if (minutesOfDay >= 16 * 60 && minutesOfDay < 20 * 60) return 'POST';
    return 'CLOSED';
  } catch {
    return 'CLOSED';
  }
}

interface AlpacaBar {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

interface AlpacaSnapshot {
  latestTrade?: { p: number; t: string };
  dailyBar?: AlpacaBar;
  prevDailyBar?: AlpacaBar;
}

interface ActiveBarSub {
  symbol: string;
  interval: IntervalKey;
  listeners: Set<BarUpdateHandler>;
  currentBar: BarData | null;
}

export class AlpacaUsStockAdapter implements MarketAdapter {
  readonly market = 'us_stock' as const;
  readonly providerName = `Alpaca (${config.alpacaDataFeed.toUpperCase()} 实时)`;
  readonly isRealtime = true;

  private ws: WebSocket | null = null;
  private wsAuthenticated = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelayMs = 2000;
  private closing = false;

  /** symbol -> interval -> ActiveBarSub */
  private symbolSubs = new Map<string, Map<IntervalKey, ActiveBarSub>>();
  /** 缓存各标的/周期最近一根历史 K 线，避免实时首笔成交覆盖开高低收 */
  private latestBars = new Map<string, BarData>();
  // 搜索复用 Yahoo（免费且支持中文/拼音/公司名模糊检索）
  private fallbackSearch = new YahooUsStockAdapter();

  isConnected(): boolean {
    return this.wsAuthenticated;
  }

  private get headers(): Record<string, string> {
    return {
      'APCA-API-KEY-ID': config.alpacaApiKey,
      'APCA-API-SECRET-KEY': config.alpacaApiSecret,
      Accept: 'application/json',
    };
  }

  async fetchKlines(params: FetchKlinesParams): Promise<FetchKlinesResult> {
    const sym = params.symbol.toUpperCase();
    const timeframe = ALPACA_TIMEFRAME_MAP[params.interval];
    const limit = Math.min(Math.max(params.limit ?? 300, 10), 1000);
    const intervalMs = INTERVAL_META[params.interval].ms;

    const endMs = params.before ? params.before - 1000 : Date.now();
    // 美股非 7x24，扩大 4.5 倍时间跨度确保能拿足根数
    const lookbackMs = Math.max(limit * intervalMs * 4.5, 5 * 86_400_000);
    const startMs = endMs - lookbackMs;

    const qs = new URLSearchParams({
      timeframe,
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      limit: String(limit),
      adjustment: 'split',
      feed: config.alpacaDataFeed,
      sort: 'desc',
    });

    const res = await fetch(
      `${ALPACA_DATA_REST}/stocks/${encodeURIComponent(sym)}/bars?${qs.toString()}`,
      {
        headers: this.headers,
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) {
      throw new Error(`Alpaca HTTP ${res.status} for ${sym}`);
    }

    const json = (await res.json()) as { bars?: AlpacaBar[] };
    const bars: BarData[] = (json.bars ?? [])
      .map((b) => ({
        timestamp: Date.parse(b.t),
        open: b.o,
        high: b.h,
        low: b.l,
        close: b.c,
        volume: b.v,
      }))
      .filter((b) => Number.isFinite(b.timestamp))
      .sort((a, b) => a.timestamp - b.timestamp);

    if (!params.before && bars.length > 0) {
      const latest = bars[bars.length - 1]!;
      this.latestBars.set(`${sym}|${params.interval}`, { ...latest });
      const activeSub = this.symbolSubs.get(sym)?.get(params.interval);
      if (activeSub && (!activeSub.currentBar || activeSub.currentBar.timestamp <= latest.timestamp)) {
        activeSub.currentBar = { ...latest };
      }
    }

    return {
      bars,
      hasMore: bars.length >= Math.min(limit, 50),
      provider: this.providerName,
    };
  }

  async fetchTickers(symbols: string[]): Promise<TickerQuote[]> {
    if (symbols.length === 0) return [];
    const normalized = symbols.map((s) => s.toUpperCase());
    const qs = new URLSearchParams({
      symbols: normalized.join(','),
      feed: config.alpacaDataFeed,
    });
    const res = await fetch(`${ALPACA_DATA_REST}/stocks/snapshots?${qs.toString()}`, {
      headers: this.headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];

    const json = (await res.json()) as Record<string, AlpacaSnapshot>;
    const marketState = detectUsMarketState();
    const quotes: TickerQuote[] = [];
    for (const [sym, snap] of Object.entries(json)) {
      const price = snap.latestTrade?.p ?? snap.dailyBar?.c;
      if (typeof price !== 'number') continue;
      const prevClose = snap.prevDailyBar?.c ?? snap.dailyBar?.o ?? price;
      const change = price - prevClose;
      const changePercent = prevClose > 0 ? (change / prevClose) * 100 : 0;

      quotes.push({
        id: makeSymbolId('us_stock', sym),
        market: 'us_stock',
        symbol: sym,
        price,
        change,
        changePercent,
        high24h: snap.dailyBar?.h,
        low24h: snap.dailyBar?.l,
        volume24h: snap.dailyBar?.v,
        prevClose,
        marketState,
        provider: this.providerName,
        updatedAt: snap.latestTrade?.t ? Date.parse(snap.latestTrade.t) : Date.now(),
      });
    }
    return quotes;
  }

  async searchSymbols(query: string): Promise<SymbolInfo[]> {
    return this.fallbackSearch.searchSymbols(query);
  }

  subscribeBar(
    symbol: string,
    interval: IntervalKey,
    _extendedHours: boolean,
    onUpdate: BarUpdateHandler,
  ): () => void {
    const sym = symbol.toUpperCase();
    let byInterval = this.symbolSubs.get(sym);
    const isNewSymbol = !byInterval;
    if (!byInterval) {
      byInterval = new Map();
      this.symbolSubs.set(sym, byInterval);
    }

    let sub = byInterval.get(interval);
    if (!sub) {
      const seeded = this.latestBars.get(`${sym}|${interval}`);
      sub = {
        symbol: sym,
        interval,
        listeners: new Set(),
        currentBar: seeded ? { ...seeded } : null,
      };
      byInterval.set(interval, sub);
    }
    sub.listeners.add(onUpdate);

    this.ensureWs();
    if (isNewSymbol && this.wsAuthenticated) {
      this.sendWs({ action: 'subscribe', trades: [sym] });
    }

    return () => {
      const map = this.symbolSubs.get(sym);
      const entry = map?.get(interval);
      if (!entry) return;
      entry.listeners.delete(onUpdate);
      if (entry.listeners.size === 0) {
        map?.delete(interval);
      }
      if (map && map.size === 0) {
        this.symbolSubs.delete(sym);
        if (this.wsAuthenticated) {
          this.sendWs({ action: 'unsubscribe', trades: [sym] });
        }
      }
    };
  }

  private ensureWs(): void {
    if (this.closing) return;
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    const ws = new WebSocket(`wss://stream.data.alpaca.markets/v2/${config.alpacaDataFeed}`);
    this.ws = ws;

    ws.on('open', () => {
      this.sendWs({
        action: 'auth',
        key: config.alpacaApiKey,
        secret: config.alpacaApiSecret,
      });
    });

    ws.on('message', (raw) => {
      try {
        const events = JSON.parse(raw.toString()) as Array<Record<string, unknown>>;
        if (!Array.isArray(events)) return;

        for (const ev of events) {
          if (ev.T === 'success' && ev.msg === 'authenticated') {
            this.wsAuthenticated = true;
            this.reconnectDelayMs = 2000;
            const syms = Array.from(this.symbolSubs.keys());
            if (syms.length > 0) {
              this.sendWs({ action: 'subscribe', trades: syms });
            }
          } else if (ev.T === 'error') {
            console.warn('[Alpaca WS] Server error:', ev.code, ev.msg);
          } else if (ev.T === 't') {
            // 实时成交 Tick 聚合到当前订阅周期的实时 K 线
            const sym = String(ev.S ?? '').toUpperCase();
            const price = Number(ev.p);
            const size = Number(ev.s ?? 0);
            const ts = Date.parse(String(ev.t ?? ''));
            if (!Number.isFinite(price) || !Number.isFinite(ts)) continue;
            this.applyTradeToSubs(sym, price, size, ts);
          }
        }
      } catch {
        // 忽略非法帧
      }
    });

    ws.on('close', () => {
      this.wsAuthenticated = false;
      if (!this.closing && this.symbolSubs.size > 0 && !this.reconnectTimer) {
        const delay = this.reconnectDelayMs;
        this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 1.8, 30_000);
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.ensureWs();
        }, delay);
      }
    });

    ws.on('error', (err) => {
      console.warn('[Alpaca WS] Error:', err.message);
    });
  }

  private applyTradeToSubs(sym: string, price: number, size: number, ts: number): void {
    const byInterval = this.symbolSubs.get(sym);
    if (!byInterval) return;

    for (const sub of byInterval.values()) {
      const bucketMs = INTERVAL_META[sub.interval].ms;
      const barTs = alignTradeTimestamp(ts, sub.interval);

      // 若已缓存的最后一根历史 K 线恰好覆盖当前成交时间，保持原时间戳避免生成重复柱子
      if (
        sub.currentBar &&
        ts >= sub.currentBar.timestamp &&
        ts < sub.currentBar.timestamp + bucketMs
      ) {
        sub.currentBar.high = Math.max(sub.currentBar.high, price);
        sub.currentBar.low = Math.min(sub.currentBar.low, price);
        sub.currentBar.close = price;
        sub.currentBar.volume += size;
      } else if (!sub.currentBar || barTs > sub.currentBar.timestamp) {
        sub.currentBar = {
          timestamp: barTs,
          open: price,
          high: price,
          low: price,
          close: price,
          volume: size,
        };
      } else {
        // 忽略早于当前最新柱的乱序补发成交
        continue;
      }

      this.latestBars.set(`${sym}|${sub.interval}`, { ...sub.currentBar });
      for (const listener of sub.listeners) {
        listener({ ...sub.currentBar }, this.providerName);
      }
    }
  }

  private sendWs(payload: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  close(): void {
    this.closing = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.ws?.close();
    this.fallbackSearch.close();
  }
}
