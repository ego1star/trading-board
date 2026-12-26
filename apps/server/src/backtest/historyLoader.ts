import fs from 'node:fs/promises';
import path from 'node:path';
import type { BarData, IntervalKey, MarketType } from '@trading-board/shared';
import type { MarketAdapter } from '../adapters/types.js';
import { config } from '../config.js';

export interface LoadHistoricalBarsParams {
  market: MarketType;
  symbol: string;
  interval: IntervalKey;
  targetCount: number;
  extendedHours?: boolean;
  cacheDir?: string;
  cacheTtlMs?: number;
}

export interface LoadHistoricalBarsResult {
  bars: BarData[];
  provider: string;
  fromCache: boolean;
}

interface DiskBarsCachePayload {
  version: 1;
  market: MarketType;
  symbol: string;
  interval: IntervalKey;
  extendedHours: boolean;
  provider: string;
  savedAt: number;
  bars: BarData[];
}

const MIN_TARGET_COUNT = 120;
const MAX_TARGET_COUNT = 2000;
const DEFAULT_TARGET_COUNT = 600;
const MAX_PAGES = 15;
const PAGE_LIMIT = 300;
const INTRADAY_CACHE_TTL_MS = 5 * 60_000;
const DAILY_CACHE_TTL_MS = 30 * 60_000;

function clampTargetCount(raw: number): number {
  if (!Number.isFinite(raw)) return DEFAULT_TARGET_COUNT;
  return Math.max(MIN_TARGET_COUNT, Math.min(MAX_TARGET_COUNT, Math.round(raw)));
}

function sanitizeFilenamePart(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._-]/g, '_');
}

function isValidBar(bar: BarData | null | undefined): bar is BarData {
  return Boolean(
    bar &&
      Number.isFinite(bar.timestamp) &&
      Number.isFinite(bar.open) &&
      Number.isFinite(bar.high) &&
      Number.isFinite(bar.low) &&
      Number.isFinite(bar.close),
  );
}

function defaultCacheTtlMs(interval: IntervalKey): number {
  return interval === '1d' || interval === '1w'
    ? DAILY_CACHE_TTL_MS
    : INTRADAY_CACHE_TTL_MS;
}

async function readCacheFile(
  cachePath: string,
  ttlMs: number,
  targetCount: number,
): Promise<{ bars: BarData[]; provider: string } | null> {
  if (ttlMs <= 0) return null;
  try {
    const raw = await fs.readFile(cachePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<DiskBarsCachePayload>;
    if (
      !parsed ||
      typeof parsed.savedAt !== 'number' ||
      !Number.isFinite(parsed.savedAt) ||
      !Array.isArray(parsed.bars)
    ) {
      return null;
    }

    const ageMs = Date.now() - parsed.savedAt;
    if (ageMs < 0 || ageMs >= ttlMs) {
      return null;
    }

    const validBars = parsed.bars.filter(isValidBar);
    if (validBars.length < targetCount) {
      return null;
    }

    return {
      bars: validBars.slice(-targetCount),
      provider: typeof parsed.provider === 'string' ? parsed.provider : '',
    };
  } catch {
    return null;
  }
}

async function writeCacheFile(
  cacheDir: string,
  cachePath: string,
  payload: DiskBarsCachePayload,
): Promise<void> {
  try {
    await fs.mkdir(cacheDir, { recursive: true });
    await fs.writeFile(cachePath, JSON.stringify(payload), 'utf-8');
  } catch {
    // 磁盘缓存写入失败不应阻断回测流程
  }
}

export async function loadHistoricalBars(
  adapter: MarketAdapter,
  params: LoadHistoricalBarsParams,
): Promise<LoadHistoricalBarsResult> {
  const symbol = params.symbol.trim().toUpperCase();
  const targetCount = clampTargetCount(params.targetCount);
  const extendedHours = params.extendedHours !== false;
  const cacheDir = params.cacheDir ?? path.join(config.dataDir, 'cache');
  const safeSymbol = sanitizeFilenamePart(symbol);
  const cacheFile = path.join(
    cacheDir,
    `${params.market}_${safeSymbol}_${params.interval}_${extendedHours ? 'ext' : 'reg'}.json`,
  );

  const ttlMs =
    typeof params.cacheTtlMs === 'number' && Number.isFinite(params.cacheTtlMs)
      ? Math.max(0, params.cacheTtlMs)
      : defaultCacheTtlMs(params.interval);

  const cached = await readCacheFile(cacheFile, ttlMs, targetCount);
  if (cached) {
    return {
      bars: cached.bars,
      provider: cached.provider || adapter.providerName,
      fromCache: true,
    };
  }

  const barMap = new Map<number, BarData>();
  let before: number | undefined = undefined;
  let oldestTs: number | null = null;
  let provider = adapter.providerName;

  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await adapter.fetchKlines({
      symbol,
      interval: params.interval,
      before,
      limit: PAGE_LIMIT,
      extendedHours,
    });

    if (res.provider) {
      provider = res.provider;
    }

    const incoming = Array.isArray(res.bars) ? res.bars.filter(isValidBar) : [];
    if (incoming.length === 0) {
      break;
    }

    let pageOldest = Number.POSITIVE_INFINITY;
    for (const bar of incoming) {
      if (!barMap.has(bar.timestamp)) {
        barMap.set(bar.timestamp, bar);
      }
      if (bar.timestamp < pageOldest) {
        pageOldest = bar.timestamp;
      }
    }

    if (barMap.size >= targetCount) {
      break;
    }

    if (!res.hasMore) {
      break;
    }

    if (!Number.isFinite(pageOldest) || (oldestTs !== null && pageOldest >= oldestTs)) {
      // 最早时间戳不再推进，终止翻页防止死循环
      break;
    }

    oldestTs = pageOldest;
    before = pageOldest;
  }

  const dedupedSorted = Array.from(barMap.values()).sort(
    (a, b) => a.timestamp - b.timestamp,
  );

  if (dedupedSorted.length > 0) {
    await writeCacheFile(cacheDir, cacheFile, {
      version: 1,
      market: params.market,
      symbol,
      interval: params.interval,
      extendedHours,
      provider,
      savedAt: Date.now(),
      bars: dedupedSorted,
    });
  }

  return {
    bars: dedupedSorted.slice(-targetCount),
    provider,
    fromCache: false,
  };
}
