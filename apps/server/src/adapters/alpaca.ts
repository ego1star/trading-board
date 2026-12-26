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
  private closing = false;

  /** symbol -> Set<ActiveBarSub> */
  private symbolSubs = new Map<string, Map<IntervalKey, ActiveBarSub>>();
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
    // 美股非 7x24，扩大 4 倍时间跨度确保能拿足根数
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
        marketState: 'REGULAR',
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
      sub = { symbol: sym, interval, listeners: new Set(), currentBar: null };
      byInterval.set(interval, sub);
    }
    sub.listeners.add(onUpdate);

    this.ensureWs();
    if (isNewSymbol && this.wsAuthenticated) {
      this.sendWs({ action: 'subscribe', trades: [sym], bars: [sym] });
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
          this.sendWs({ action: 'unsubscribe', trades: [sym], bars: [sym] });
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
            const syms = Array.from(this.symbolSubs.keys());
            if (syms.length > 0) {
              this.sendWs({ action: 'subscribe', trades: syms, bars: syms });
            }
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
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.ensureWs();
        }, 3000);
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
      const barTs = Math.floor(ts / bucketMs) * bucketMs;

      if (!sub.currentBar || sub.currentBar.timestamp !== barTs) {
        sub.currentBar = {
          timestamp: barTs,
          open: price,
          high: price,
          low: price,
          close: price,
          volume: size,
        };
      } else {
        sub.currentBar.high = Math.max(sub.currentBar.high, price);
        sub.currentBar.low = Math.min(sub.currentBar.low, price);
        sub.currentBar.close = price;
        sub.currentBar.volume += size;
      }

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
