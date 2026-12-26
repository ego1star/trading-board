export function formatPrice(price: number | undefined | null, precision = 2): string {
  if (typeof price !== 'number' || !Number.isFinite(price)) return '--';
  const safePrec = Math.min(Math.max(precision, 0), 10);
  if (safePrec <= 2 && Math.abs(price) >= 1000) {
    return price.toLocaleString('en-US', {
      minimumFractionDigits: safePrec,
      maximumFractionDigits: safePrec,
    });
  }
  return price.toFixed(safePrec);
}

export function formatChangePercent(pct: number | undefined | null): string {
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return '--';
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

export function formatChangeValue(val: number | undefined | null, precision = 2): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '--';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(Math.min(Math.max(precision, 2), 8))}`;
}

export function formatCompactNumber(val: number | undefined | null): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '--';
  const abs = Math.abs(val);
  if (abs >= 1e12) return `${(val / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(val / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(val / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(val / 1e3).toFixed(2)}K`;
  return val.toFixed(2);
}

export function formatClockInTimezone(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toTimeString().slice(0, 8);
  }
}

export function inferPrecisionFromPrice(price: number, fallback = 2): number {
  if (!Number.isFinite(price) || price <= 0) return fallback;
  if (price >= 10000) return Math.min(fallback, 2);
  if (price >= 1) return Math.max(fallback, 2);
  if (price >= 0.01) return Math.max(fallback, 4);
  if (price >= 0.0001) return Math.max(fallback, 6);
  return Math.max(fallback, 8);
}
