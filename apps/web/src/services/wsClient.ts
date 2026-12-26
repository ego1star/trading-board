import type {
  BarData,
  ClientWsMessage,
  IntervalKey,
  MarketType,
  ServerWsMessage,
  TickerQuote,
} from '@trading-board/shared';

type BarListener = (bar: BarData, provider: string) => void;
type TickersListener = (quotes: TickerQuote[]) => void;
type ConnectionListener = (connected: boolean, latencyMs: number | null) => void;
type ReconnectListener = () => void;

interface ActiveBarSubscription {
  market: MarketType;
  symbol: string;
  interval: IntervalKey;
  extendedHours: boolean;
  listeners: Set<BarListener>;
}

class MarketWsClient {
  private ws: WebSocket | null = null;
  private connected = false;
  private hasConnectedOnce = false;
  private reconnectDelay = 1200;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private latencyMs: number | null = null;

  private barSubs = new Map<string, ActiveBarSubscription>();
  private watchedTickerIds: string[] = [];

  private tickerListeners = new Set<TickersListener>();
  private connectionListeners = new Set<ConnectionListener>();
  private reconnectListeners = new Set<ReconnectListener>();

  connect(): void {
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      const isReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.connected = true;
      this.reconnectDelay = 1200;
      this.emitConnection();

      // 恢复所有 K 线订阅
      for (const sub of this.barSubs.values()) {
        this.send({
          type: 'subscribe_bar',
          market: sub.market,
          symbol: sub.symbol,
          interval: sub.interval,
          extendedHours: sub.extendedHours,
        });
      }

      // 恢复自选股订阅
      if (this.watchedTickerIds.length > 0) {
        this.send({ type: 'subscribe_tickers', ids: this.watchedTickerIds });
      }

      // 通知图表执行断线补帧
      if (isReconnect) {
        for (const fn of this.reconnectListeners) fn();
      }

      this.startHeartbeat();
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as ServerWsMessage;
        if (msg.type === 'pong') {
          this.latencyMs = Math.max(1, Date.now() - msg.ts);
          this.emitConnection();
        } else if (msg.type === 'bar_update') {
          const key = this.barKey(msg.market, msg.symbol, msg.interval);
          const sub = this.barSubs.get(key);
          if (sub) {
            for (const listener of sub.listeners) {
              listener(msg.bar, msg.provider);
            }
          }
        } else if (msg.type === 'tickers_update') {
          for (const listener of this.tickerListeners) {
            listener(msg.quotes);
          }
        }
      } catch {
        // ignore invalid json
      }
    };

    ws.onclose = () => {
      this.connected = false;
      this.latencyMs = null;
      this.stopHeartbeat();
      this.emitConnection();
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose 会处理重连
    };
  }

  private barKey(market: MarketType, symbol: string, interval: IntervalKey): string {
    return `${market}|${symbol.toUpperCase()}|${interval}`;
  }

  subscribeBar(
    market: MarketType,
    symbol: string,
    interval: IntervalKey,
    extendedHours: boolean,
    listener: BarListener,
  ): () => void {
    const sym = symbol.toUpperCase();
    const key = this.barKey(market, sym, interval);
    let sub = this.barSubs.get(key);
    const needSend = !sub || sub.extendedHours !== extendedHours;

    if (!sub) {
      sub = { market, symbol: sym, interval, extendedHours, listeners: new Set() };
      this.barSubs.set(key, sub);
    } else {
      sub.extendedHours = extendedHours;
    }
    sub.listeners.add(listener);

    this.connect();
    if (needSend && this.connected) {
      this.send({
        type: 'subscribe_bar',
        market,
        symbol: sym,
        interval,
        extendedHours,
      });
    }

    return () => {
      const current = this.barSubs.get(key);
      if (!current) return;
      current.listeners.delete(listener);
      if (current.listeners.size === 0) {
        this.barSubs.delete(key);
        if (this.connected) {
          this.send({ type: 'unsubscribe_bar', market, symbol: sym, interval });
        }
      }
    };
  }

  setWatchedTickers(ids: string[]): void {
    this.watchedTickerIds = Array.from(new Set(ids));
    this.connect();
    if (this.connected) {
      this.send({ type: 'subscribe_tickers', ids: this.watchedTickerIds });
    }
  }

  onTickers(listener: TickersListener): () => void {
    this.tickerListeners.add(listener);
    return () => this.tickerListeners.delete(listener);
  }

  onConnectionChange(listener: ConnectionListener): () => void {
    this.connectionListeners.add(listener);
    listener(this.connected, this.latencyMs);
    return () => this.connectionListeners.delete(listener);
  }

  onReconnect(listener: ReconnectListener): () => void {
    this.reconnectListeners.add(listener);
    return () => this.reconnectListeners.delete(listener);
  }

  private send(msg: ClientWsMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private emitConnection(): void {
    for (const fn of this.connectionListeners) {
      fn(this.connected, this.latencyMs);
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.send({ type: 'ping', ts: Date.now() });
    this.pingTimer = setInterval(() => {
      this.send({ type: 'ping', ts: Date.now() });
    }, 15_000);
  }

  private stopHeartbeat(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 1.7, 12_000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }
}

export const marketWsClient = new MarketWsClient();
