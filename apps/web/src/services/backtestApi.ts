import type { BacktestRequest, BacktestResponse } from '@trading-board/shared';

export async function runBacktest(
  payload: BacktestRequest,
  signal?: AbortSignal,
): Promise<BacktestResponse> {
  const res = await fetch('/api/backtest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    let errText = `HTTP ${res.status}`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) errText = json.error;
    } catch {
      // ignore non-json error response
    }
    throw new Error(errText);
  }

  return (await res.json()) as BacktestResponse;
}
