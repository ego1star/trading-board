import type {
  ImportBridgeRequest,
  ImportPineRequest,
  IntervalKey,
  KlinesResponse,
  MarketType,
  RunStrategiesRequest,
  RunStrategiesResponse,
  StrategyMeta,
  SymbolInfo,
  SystemStatusResponse,
  TickerQuote,
} from '@trading-board/shared';

async function apiRequest<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let errText = `HTTP ${res.status}`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) errText = json.error;
    } catch {
      // ignore
    }
    throw new Error(errText);
  }
  return (await res.json()) as T;
}

export function fetchSystemStatus(): Promise<SystemStatusResponse> {
  return apiRequest<SystemStatusResponse>('/api/status');
}

export async function searchSymbols(
  query: string,
  market: 'all' | MarketType = 'all',
  signal?: AbortSignal,
): Promise<SymbolInfo[]> {
  const qs = new URLSearchParams({ q: query, market });
  const data = await apiRequest<{ symbols: SymbolInfo[] }>(
    `/api/symbols?${qs.toString()}`,
    { signal },
  );
  return data.symbols;
}

export function fetchKlines(params: {
  market: MarketType;
  symbol: string;
  interval: IntervalKey;
  before?: number;
  limit?: number;
  extendedHours?: boolean;
  signal?: AbortSignal;
}): Promise<KlinesResponse> {
  const qs = new URLSearchParams({
    market: params.market,
    symbol: params.symbol,
    interval: params.interval,
    extendedHours: params.extendedHours === false ? 'false' : 'true',
  });
  if (params.before) qs.set('before', String(params.before));
  if (params.limit) qs.set('limit', String(params.limit));

  return apiRequest<KlinesResponse>(`/api/klines?${qs.toString()}`, {
    signal: params.signal,
  });
}

export async function fetchTickers(ids: string[]): Promise<TickerQuote[]> {
  if (ids.length === 0) return [];
  const qs = new URLSearchParams({ ids: ids.join(',') });
  const data = await apiRequest<{ quotes: TickerQuote[] }>(
    `/api/tickers?${qs.toString()}`,
  );
  return data.quotes;
}

// ===== 策略插件 API =====

export async function fetchStrategies(): Promise<StrategyMeta[]> {
  const data = await apiRequest<{ strategies: StrategyMeta[] }>('/api/strategies');
  return data.strategies;
}

export async function reloadLocalStrategies(): Promise<StrategyMeta[]> {
  const data = await apiRequest<{ strategies: StrategyMeta[] }>(
    '/api/strategies/reload',
    { method: 'POST' },
  );
  return data.strategies;
}

export async function importPineStrategy(
  payload: ImportPineRequest,
): Promise<{ strategy: StrategyMeta; strategies: StrategyMeta[] }> {
  return apiRequest('/api/strategies/import-pine', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function importBridgeStrategy(
  payload: ImportBridgeRequest,
): Promise<{ strategy: StrategyMeta; strategies: StrategyMeta[] }> {
  return apiRequest('/api/strategies/import-bridge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function deleteCustomStrategy(id: string): Promise<StrategyMeta[]> {
  const data = await apiRequest<{ strategies: StrategyMeta[] }>(
    `/api/strategies/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
  return data.strategies;
}

export function runStrategiesBatch(
  payload: RunStrategiesRequest,
  signal?: AbortSignal,
): Promise<RunStrategiesResponse> {
  return apiRequest<RunStrategiesResponse>('/api/strategies/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
}
