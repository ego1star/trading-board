import WebSocket from 'ws';
import {
  makeSymbolId,
  type BarData,
  type IntervalKey,
  type SymbolInfo,
  type TickerQuote,
} from '@trading-board/shared';
import { precisionFromStep, registerSymbols } from '../symbols.js';
import type {
  BarUpdateHandler,
  FetchKlinesParams,
  FetchKlinesResult,
  MarketAdapter,
} from './types.js';

const OKX_REST_BASE = 'https://www.okx.com';
// OKX 已公告 8443 端口即将下线，直接使用官方 443 端口
const OKX_BUSINESS_WS = 'wss://ws.okx.com/ws/v5/business';

const OKX_BAR_MAP: Record<IntervalKey, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1H',
  '4h': '4H',
  '1d': '1Dutc',
  '1w': '1Wutc',
};

interface OkxApiResponse<T> {
  code: string;
  msg: string;
  data: T;
}

interface OkxInstrument {
  instId: string;
  baseCcy: string;
  quoteCcy: string;
  tickSz: string;
  lotSz: string;
  state: string;
}

interface OkxTicker {
  instId: string;
  last: string;
  open24h: string;
  high24h: string;
  low24h: string;
  vol24h: string;
  volCcy24h: string;
  ts: string;
}

interface SubRecord {
  channel: string;
  instId: string;
  listeners: Set<BarUpdateHandler>;
}

export class OkxCryptoAdapter implements MarketAdapter {
  readonly market = 'crypto' as const;
  readonly providerName = 'OKX';
  readonly isRealtime = true;

  private ws: WebSocket | null = null;
  private wsConnected = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectDelayMs = 1500;
  private closing = false;

  /** key = `${channel}|${instId}` */
  private subs = new Map<string, SubRecord>();

  // 缓存全量 SPOT 币对与 Tickers，减少重复请求
  private instrumentsCache: SymbolInfo[] = [];
  private instrumentsLoadedAt = 0;
  private tickersCache = new Map<string, TickerQuote>();
  private tickersLoadedAt = 0;

  constructor() {
    // 启动时后台静默预热 OKX 币对元数据（用于获取准确 tickSz 精度）
    this.loadInstruments().catch(() => {});
  }

  isConnected(): boolean {
    return this.wsConnected;
  }

  private async okxGet<T>(path: string): Promise<T> {
    const res = await fetch(`${OKX_REST_BASE}${path}`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'TradingBoard/0.2',
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new Error(`OKX HTTP ${res.status}: ${path}`);
    }
    const json = (await res.json()) as OkxApiResponse<T>;
    if (json.code !== '0') {
      throw new Error(`OKX API error ${json.code}: ${json.msg}`);
    }
    return json.data;
  }

  private async loadInstruments(): Promise<SymbolInfo[]> {
    const now = Date.now();
    if (this.instrumentsCache.length > 0 && now - this.instrumentsLoadedAt < 3_600_000) {
      return this.instrumentsCache;
    }

    const list = await this.okxGet<OkxInstrument[]>(
      '/api/v5/public/instruments?instType=SPOT',
    );
    const usdtPairs: SymbolInfo[] = list
      .filter((item) => item.state === 'live' && item.quoteCcy === 'USDT')
      .map((item) => ({
        id: makeSymbolId('crypto', item.instId),
        market: 'crypto' as const,
        symbol: item.instId,
        ticker: `${item.baseCcy}/${item.quoteCcy}`,
        name: item.baseCcy,
        exchange: 'OKX',
        currency: item.quoteCcy,
        pricePrecision: precisionFromStep(item.tickSz, 2),
        volumePrecision: precisionFromStep(item.lotSz, 2),
      }));

    this.instrumentsCache = usdtPairs;
    this.instrumentsLoadedAt = now;
    registerSymbols(usdtPairs);
    return usdtPairs;
  }

  async searchSymbols(query: string): Promise<SymbolInfo[]> {
    try {
      const all = await this.loadInstruments();
      const q = query.trim().toLowerCase();
      if (!q) return all.slice(0, 20);
      return all
        .filter(
          (item) =>
            item.symbol.toLowerCase().includes(q) ||
            item.ticker.toLowerCase().includes(q) ||
            item.name.toLowerCase().includes(q),
        )
        .slice(0, 25);
    } catch {
      return [];
    }
  }

  async fetchKlines(params: FetchKlinesParams): Promise<FetchKlinesResult> {
    const instId = params.symbol.toUpperCase();
    const okxBar = OKX_BAR_MAP[params.interval];
    // OKX /history-candles 单次最大 limit 为 100，/candles 为 300
    const maxLimit = params.before ? 100 : 300;
    const limit = Math.min(Math.max(params.limit ?? 260, 10), maxLimit);

    // 注意：OKX API 的 `after` 参数表示“返回时间戳早于该值的历史记录”
    const qs = new URLSearchParams({
      instId,
      bar: okxBar,
      limit: String(limit),
    });

    const endpoint = params.before
      ? '/api/v5/market/history-candles'
      : '/api/v5/market/candles';
    if (params.before) {
      qs.set('after', String(params.before));
    }

    const raw = await this.okxGet<string[][]>(`${endpoint}?${qs.toString()}`);

    // OKX 返回由新到旧倒序，转换为升序
    const bars: BarData[] = raw
      .map((row) => ({
        timestamp: Number(row[0]),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
        turnover: Number(row[7] ?? row[6] ?? 0),
      }))
      .filter((b) => Number.isFinite(b.timestamp) && Number.isFinite(b.close))
      .sort((a, b) => a.timestamp - b.timestamp);

    return {
      bars,
      hasMore: raw.length >= limit,
      provider: this.providerName,
    };
  }

  async fetchTickers(symbols: string[]): Promise<TickerQuote[]> {
    if (symbols.length === 0) return [];
    const now = Date.now();

    if (now - this.tickersLoadedAt > 2500 || this.tickersCache.size === 0) {
      try {
        const list = await this.okxGet<OkxTicker[]>(
          '/api/v5/market/tickers?instType=SPOT',
        );
        const nextMap = new Map<string, TickerQuote>();
        for (const t of list) {
          if (!t.instId.endsWith('-USDT')) continue;
          const last = Number(t.last);
          const open24h = Number(t.open24h);
          if (!Number.isFinite(last)) continue;
          const change = Number.isFinite(open24h) ? last - open24h : 0;
          const changePercent =
            Number.isFinite(open24h) && open24h > 0 ? (change / open24h) * 100 : 0;
          nextMap.set(t.instId, {
            id: makeSymbolId('crypto', t.instId),
            market: 'crypto',
            symbol: t.instId,
            price: last,
            change,
            changePercent,
            high24h: Number(t.high24h),
            low24h: Number(t.low24h),
            volume24h: Number(t.volCcy24h || t.vol24h),
            prevClose: open24h,
            marketState: 'OPEN_24_7',
            provider: this.providerName,
            updatedAt: Number(t.ts) || now,
          });
        }
        this.tickersCache = nextMap;
        this.tickersLoadedAt = now;
      } catch (err) {
        console.warn('[OKX] fetchTickers failed:', err instanceof Error ? err.message : err);
      }
    }

    const result: TickerQuote[] = [];
    for (const sym of symbols) {
      const quote = this.tickersCache.get(sym.toUpperCase());
      if (quote) result.push(quote);
    }
    return result;
  }

  subscribeBar(
    symbol: string,
    interval: IntervalKey,
    _extendedHours: boolean,
    onUpdate: BarUpdateHandler,
  ): () => void {
    const instId = symbol.toUpperCase();
    const channel = `candle${OKX_BAR_MAP[interval]}`;
    const key = `${channel}|${instId}`;

    let record = this.subs.get(key);
    const isNewChannel = !record;
    if (!record) {
      record = { channel, instId, listeners: new Set() };
      this.subs.set(key, record);
    }
    record.listeners.add(onUpdate);

    this.ensureWs();
    if (isNewChannel && this.ws?.readyState === WebSocket.OPEN) {
      this.sendWs({
        op: 'subscribe',
        args: [{ channel, instId }],
      });
    }

    return () => {
      const current = this.subs.get(key);
      if (!current) return;
      current.listeners.delete(onUpdate);
      if (current.listeners.size === 0) {
        this.subs.delete(key);
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.sendWs({
            op: 'unsubscribe',
            args: [{ channel, instId }],
          });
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

    const ws = new WebSocket(OKX_BUSINESS_WS);
    this.ws = ws;

    ws.on('open', () => {
      this.wsConnected = true;
      this.reconnectDelayMs = 1500;
      console.log('[OKX WS] Connected to business stream');

      // 恢复所有活跃订阅
      const args = Array.from(this.subs.values()).map((s) => ({
        channel: s.channel,
        instId: s.instId,
      }));
      if (args.length > 0) {
        this.sendWs({ op: 'subscribe', args });
      }

      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send('ping');
        }
      }, 24_000);
    });

    ws.on('message', (rawBuf) => {
      const text = rawBuf.toString();
      if (text === 'pong') return;
      try {
        const msg = JSON.parse(text) as {
          event?: string;
          arg?: { channel: string; instId: string };
          data?: string[][];
        };
        if (msg.event || !msg.arg || !Array.isArray(msg.data)) return;

        const key = `${msg.arg.channel}|${msg.arg.instId}`;
        const record = this.subs.get(key);
        if (!record) return;

        for (const row of msg.data) {
          const bar: BarData = {
            timestamp: Number(row[0]),
            open: Number(row[1]),
            high: Number(row[2]),
            low: Number(row[3]),
            close: Number(row[4]),
            volume: Number(row[5]),
            turnover: Number(row[7] ?? row[6] ?? 0),
          };
          if (!Number.isFinite(bar.timestamp) || !Number.isFinite(bar.close)) continue;
          for (const listener of record.listeners) {
            listener(bar, this.providerName);
          }
        }
      } catch {
        // 忽略非 JSON 消息
      }
    });

    ws.on('close', () => {
      this.wsConnected = false;
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      this.scheduleReconnect();
    });

    ws.on('error', (err) => {
      console.warn('[OKX WS] Error:', err.message);
    });
  }

  private sendWs(payload: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private scheduleReconnect(): void {
    if (this.closing || this.subs.size === 0 || this.reconnectTimer) return;
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 1.8, 15_000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.ensureWs();
    }, delay);
  }

  close(): void {
    this.closing = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.ws?.close();
    this.ws = null;
    this.wsConnected = false;
  }
}
