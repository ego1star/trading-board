import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import {
  INTERVAL_META,
  parseSymbolId,
  type ClientWsMessage,
  type IntervalKey,
  type MarketType,
  type ServerWsMessage,
} from '@trading-board/shared';
import type { MarketAdapter } from './adapters/types.js';

interface ClientState {
  ws: WebSocket;
  barUnsubs: Map<string, () => void>;
  tickerIds: Set<string>;
}

function isValidMarket(v: unknown): v is MarketType {
  return v === 'crypto' || v === 'us_stock';
}

function isValidInterval(v: unknown): v is IntervalKey {
  return typeof v === 'string' && v in INTERVAL_META;
}

function normalizeSymbol(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const trimmed = v.trim().toUpperCase();
  if (!trimmed || trimmed.length > 32) return null;
  return trimmed;
}

export function validateClientWsMessage(raw: unknown): ClientWsMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const msg = raw as Record<string, unknown>;

  if (msg.type === 'ping') {
    const ts = typeof msg.ts === 'number' && Number.isFinite(msg.ts) ? msg.ts : Date.now();
    return { type: 'ping', ts };
  }

  if (msg.type === 'subscribe_bar') {
    if (!isValidMarket(msg.market) || !isValidInterval(msg.interval)) return null;
    const symbol = normalizeSymbol(msg.symbol);
    if (!symbol) return null;
    return {
      type: 'subscribe_bar',
      market: msg.market,
      symbol,
      interval: msg.interval,
      extendedHours: Boolean(msg.extendedHours),
    };
  }

  if (msg.type === 'unsubscribe_bar') {
    if (!isValidMarket(msg.market) || !isValidInterval(msg.interval)) return null;
    const symbol = normalizeSymbol(msg.symbol);
    if (!symbol) return null;
    return {
      type: 'unsubscribe_bar',
      market: msg.market,
      symbol,
      interval: msg.interval,
    };
  }

  if (msg.type === 'subscribe_tickers') {
    if (!Array.isArray(msg.ids)) return null;
    const ids = msg.ids
      .filter((id): id is string => typeof id === 'string' && parseSymbolId(id) !== null)
      .slice(0, 60);
    return { type: 'subscribe_tickers', ids };
  }

  return null;
}

export class MarketWsHub {
  private wss: WebSocketServer;
  private clients = new Map<WebSocket, ClientState>();
  private tickerTimer: ReturnType<typeof setInterval>;

  constructor(
    server: HttpServer,
    private adapters: Record<MarketType, MarketAdapter>,
  ) {
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (ws) => {
      const state: ClientState = {
        ws,
        barUnsubs: new Map(),
        tickerIds: new Set(),
      };
      this.clients.set(ws, state);

      ws.on('message', (raw) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw.toString());
        } catch {
          this.send(ws, { type: 'error', message: 'Invalid JSON payload' });
          return;
        }
        const msg = validateClientWsMessage(parsed);
        if (!msg) {
          this.send(ws, { type: 'error', message: 'Invalid WebSocket message schema' });
          return;
        }
        this.handleMessage(state, msg);
      });

      ws.on('close', () => {
        for (const unsub of state.barUnsubs.values()) {
          unsub();
        }
        state.barUnsubs.clear();
        this.clients.delete(ws);
      });
    });

    // 每 3.5 秒聚合刷新所有客户端订阅的自选股行情（后端自带缓存，不会压垮上游）
    this.tickerTimer = setInterval(() => {
      this.broadcastTickers().catch(() => {});
    }, 3_500);
  }

  private handleMessage(state: ClientState, msg: ClientWsMessage): void {
    if (msg.type === 'ping') {
      this.send(state.ws, {
        type: 'pong',
        ts: msg.ts,
        serverTime: Date.now(),
      });
      return;
    }

    if (msg.type === 'subscribe_bar') {
      const symbol = msg.symbol;
      const key = `${msg.market}|${symbol}|${msg.interval}`;
      // 如果重复订阅，先取消旧的
      state.barUnsubs.get(key)?.();

      const adapter = this.adapters[msg.market];
      const unsub = adapter.subscribeBar(
        symbol,
        msg.interval,
        Boolean(msg.extendedHours),
        (bar, provider) => {
          this.send(state.ws, {
            type: 'bar_update',
            market: msg.market,
            symbol,
            interval: msg.interval,
            bar,
            provider,
          });
        },
      );
      state.barUnsubs.set(key, unsub);
      return;
    }

    if (msg.type === 'unsubscribe_bar') {
      const key = `${msg.market}|${msg.symbol}|${msg.interval}`;
      state.barUnsubs.get(key)?.();
      state.barUnsubs.delete(key);
      return;
    }

    if (msg.type === 'subscribe_tickers') {
      state.tickerIds = new Set(msg.ids);
      // 订阅后立即推一次最新报价，避免首屏等待
      this.pushTickersToClient(state).catch(() => {});
    }
  }

  private async pushTickersToClient(state: ClientState): Promise<void> {
    if (state.tickerIds.size === 0 || state.ws.readyState !== WebSocket.OPEN) return;
    const cryptoSyms: string[] = [];
    const usSyms: string[] = [];

    for (const id of state.tickerIds) {
      const parsed = parseSymbolId(id);
      if (!parsed) continue;
      if (parsed.market === 'crypto') cryptoSyms.push(parsed.symbol);
      else usSyms.push(parsed.symbol);
    }

    const [cryptoQuotes, usQuotes] = await Promise.all([
      cryptoSyms.length > 0 ? this.adapters.crypto.fetchTickers(cryptoSyms) : [],
      usSyms.length > 0 ? this.adapters.us_stock.fetchTickers(usSyms) : [],
    ]);

    const quotes = [...cryptoQuotes, ...usQuotes];
    if (quotes.length > 0) {
      this.send(state.ws, { type: 'tickers_update', quotes });
    }
  }

  private async broadcastTickers(): Promise<void> {
    if (this.clients.size === 0) return;

    const allCrypto = new Set<string>();
    const allUs = new Set<string>();
    for (const state of this.clients.values()) {
      for (const id of state.tickerIds) {
        const parsed = parseSymbolId(id);
        if (!parsed) continue;
        if (parsed.market === 'crypto') allCrypto.add(parsed.symbol);
        else allUs.add(parsed.symbol);
      }
    }

    if (allCrypto.size === 0 && allUs.size === 0) return;

    const [cryptoQuotes, usQuotes] = await Promise.all([
      allCrypto.size > 0 ? this.adapters.crypto.fetchTickers(Array.from(allCrypto)) : [],
      allUs.size > 0 ? this.adapters.us_stock.fetchTickers(Array.from(allUs)) : [],
    ]);

    const quoteById = new Map(
      [...cryptoQuotes, ...usQuotes].map((q) => [q.id, q]),
    );

    for (const state of this.clients.values()) {
      if (state.ws.readyState !== WebSocket.OPEN || state.tickerIds.size === 0) continue;
      const matched = [];
      for (const id of state.tickerIds) {
        const q = quoteById.get(id);
        if (q) matched.push(q);
      }
      if (matched.length > 0) {
        this.send(state.ws, { type: 'tickers_update', quotes: matched });
      }
    }
  }

  private send(ws: WebSocket, msg: ServerWsMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  close(): void {
    clearInterval(this.tickerTimer);
    for (const state of this.clients.values()) {
      for (const unsub of state.barUnsubs.values()) {
        unsub();
      }
      state.ws.close();
    }
    this.wss.close();
  }
}
