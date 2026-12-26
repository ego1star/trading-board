import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import {
  INTERVAL_META,
  parseSymbolId,
  type ImportBridgeRequest,
  type ImportPineRequest,
  type IntervalKey,
  type KlinesResponse,
  type MarketType,
  type RunStrategiesRequest,
  type RunStrategiesResponse,
  type SymbolInfo,
  type SystemStatusResponse,
} from '@trading-board/shared';
import { config } from './config.js';
import { OkxCryptoAdapter } from './adapters/okx.js';
import { YahooUsStockAdapter } from './adapters/yahoo.js';
import { AlpacaUsStockAdapter } from './adapters/alpaca.js';
import type { MarketAdapter } from './adapters/types.js';
import { getSymbolInfo, listLocalSymbols, registerSymbol } from './symbols.js';
import { MarketWsHub } from './wsHub.js';
import { StrategyRegistry } from './strategies/registry.js';
import { AlertService, registerAlertRoutes } from './alerts/alertService.js';
import { registerBacktestRoutes } from './backtest/backtestEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST_DIR = path.resolve(__dirname, '../../web/dist');

const app = Fastify({ logger: false, bodyLimit: 5 * 1024 * 1024 });
await app.register(cors, { origin: config.corsOrigin });

const cryptoAdapter = new OkxCryptoAdapter();
const usStockAdapter: MarketAdapter = config.useAlpaca
  ? new AlpacaUsStockAdapter()
  : new YahooUsStockAdapter();

const adapters: Record<MarketType, MarketAdapter> = {
  crypto: cryptoAdapter,
  us_stock: usStockAdapter,
};

const strategyRegistry = new StrategyRegistry();
await strategyRegistry.init();

const alertService = new AlertService(adapters, strategyRegistry);
await alertService.init();

// ===== 健康检查与系统状态 =====
app.get('/api/status', async (): Promise<SystemStatusResponse> => {
  return {
    ok: true,
    serverTime: Date.now(),
    providers: {
      crypto: {
        name: cryptoAdapter.providerName,
        realtime: cryptoAdapter.isRealtime,
        connected: cryptoAdapter.isConnected(),
      },
      us_stock: {
        name: usStockAdapter.providerName,
        realtime: usStockAdapter.isRealtime,
        connected: usStockAdapter.isConnected(),
        mode: config.useAlpaca ? 'alpaca' : 'yahoo',
      },
    },
  };
});

// ===== 标的搜索 =====
app.get<{
  Querystring: { q?: string; market?: 'all' | MarketType };
}>('/api/symbols', async (req) => {
  const q = (req.query.q ?? '').trim();
  const market = req.query.market ?? 'all';

  const local = listLocalSymbols(market, q);
  if (!q) {
    return { symbols: local.slice(0, 40) };
  }

  const remoteTasks: Promise<SymbolInfo[]>[] = [];
  if (market === 'all' || market === 'crypto') {
    remoteTasks.push(cryptoAdapter.searchSymbols(q));
  }
  if (market === 'all' || market === 'us_stock') {
    remoteTasks.push(usStockAdapter.searchSymbols(q));
  }

  const remoteLists = await Promise.all(remoteTasks);
  const merged = new Map<string, SymbolInfo>();
  for (const item of local) merged.set(item.id, item);
  for (const list of remoteLists) {
    for (const item of list) {
      if (!merged.has(item.id)) merged.set(item.id, item);
    }
  }

  return { symbols: Array.from(merged.values()).slice(0, 40) };
});

// ===== 历史 K 线 =====
app.get<{
  Querystring: {
    market?: MarketType;
    symbol?: string;
    interval?: IntervalKey;
    before?: string;
    limit?: string;
    extendedHours?: string;
  };
}>('/api/klines', async (req, reply): Promise<KlinesResponse | void> => {
  const market = req.query.market;
  const symbolRaw = (req.query.symbol ?? '').trim().toUpperCase();
  const interval = req.query.interval ?? '15m';

  if (market !== 'crypto' && market !== 'us_stock') {
    reply.code(400).send({ error: 'Invalid market, expected crypto or us_stock' });
    return;
  }
  if (!symbolRaw) {
    reply.code(400).send({ error: 'Missing symbol' });
    return;
  }
  if (!(interval in INTERVAL_META)) {
    reply.code(400).send({ error: `Invalid interval: ${interval}` });
    return;
  }

  const beforeNum = req.query.before ? Number(req.query.before) : undefined;
  const limitNum = req.query.limit ? Number(req.query.limit) : undefined;
  const extendedHours = req.query.extendedHours !== 'false';

  try {
    const adapter = adapters[market];
    const result = await adapter.fetchKlines({
      symbol: symbolRaw,
      interval,
      before: Number.isFinite(beforeNum) ? beforeNum : undefined,
      limit: Number.isFinite(limitNum) ? limitNum : undefined,
      extendedHours,
    });

    let symbolInfo = getSymbolInfo(market, symbolRaw);
    if (typeof result.inferredPrecision === 'number') {
      symbolInfo = { ...symbolInfo, pricePrecision: result.inferredPrecision };
      registerSymbol(symbolInfo);
    }

    return {
      symbol: symbolInfo,
      interval,
      provider: result.provider,
      bars: result.bars,
      hasMore: result.hasMore,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch klines';
    reply.code(502).send({ error: message });
  }
});

// ===== 批量自选报价 =====
app.get<{
  Querystring: { ids?: string };
}>('/api/tickers', async (req) => {
  const ids = (req.query.ids ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const cryptoSyms: string[] = [];
  const usSyms: string[] = [];
  for (const id of ids) {
    const parsed = parseSymbolId(id);
    if (!parsed) continue;
    if (parsed.market === 'crypto') cryptoSyms.push(parsed.symbol);
    else usSyms.push(parsed.symbol);
  }

  const [cryptoQuotes, usQuotes] = await Promise.all([
    cryptoSyms.length > 0 ? cryptoAdapter.fetchTickers(cryptoSyms) : [],
    usSyms.length > 0 ? usStockAdapter.fetchTickers(usSyms) : [],
  ]);

  return { quotes: [...cryptoQuotes, ...usQuotes] };
});

// ===== 插拔式看盘策略 API =====
app.get('/api/strategies', async () => {
  return { strategies: strategyRegistry.listMetas() };
});

app.post('/api/strategies/reload', async () => {
  const count = await strategyRegistry.reloadLocalPlugins();
  return {
    ok: true,
    localCount: count,
    strategies: strategyRegistry.listMetas(),
  };
});

app.post<{ Body: ImportPineRequest }>(
  '/api/strategies/import-pine',
  async (req, reply) => {
    try {
      const meta = await strategyRegistry.importPine(req.body);
      return { ok: true, strategy: meta, strategies: strategyRegistry.listMetas() };
    } catch (err) {
      reply.code(400).send({
        error: err instanceof Error ? err.message : 'Pine Script 解析失败',
      });
    }
  },
);

app.post<{ Body: ImportBridgeRequest }>(
  '/api/strategies/import-bridge',
  async (req, reply) => {
    try {
      const meta = await strategyRegistry.importBridge(req.body);
      return { ok: true, strategy: meta, strategies: strategyRegistry.listMetas() };
    } catch (err) {
      reply.code(400).send({
        error: err instanceof Error ? err.message : '外部策略桥注册失败',
      });
    }
  },
);

app.delete<{ Params: { id: string } }>('/api/strategies/:id', async (req, reply) => {
  const id = decodeURIComponent(req.params.id);
  const removed = await strategyRegistry.deleteCustom(id);
  if (!removed) {
    reply.code(404).send({ error: '未找到可删除的自定义策略' });
    return;
  }
  return { ok: true, strategies: strategyRegistry.listMetas() };
});

app.post<{ Body: RunStrategiesRequest }>(
  '/api/strategies/run',
  async (req, reply): Promise<RunStrategiesResponse | void> => {
    const body = req.body;
    if (!body || !Array.isArray(body.bars) || !Array.isArray(body.strategies)) {
      reply.code(400).send({ error: 'Invalid strategy run payload' });
      return;
    }
    const results = await strategyRegistry.runBatch(body.bars, body.strategies, {
      market: body.market,
      symbol: body.symbol,
      interval: body.interval,
    });
    return { results };
  },
);

// ===== 后台告警监控 / Webhook 推送与历史回测 API =====
registerAlertRoutes(app, alertService);
registerBacktestRoutes(app, adapters, strategyRegistry);

// ===== 生产一体化静态前端托管（自动检测 apps/web/dist） =====
const hasWebDist =
  config.serveStatic && fs.existsSync(path.join(WEB_DIST_DIR, 'index.html'));

if (hasWebDist) {
  await app.register(fastifyStatic, {
    root: WEB_DIST_DIR,
    prefix: '/',
  });

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || req.url.startsWith('/ws')) {
      reply.code(404).send({ error: 'Not Found' });
      return;
    }
    reply.sendFile('index.html');
  });
}

// 启动服务并挂载 WebSocket Hub
const wsHub = new MarketWsHub(app.server, adapters);

await app.listen({ port: config.port, host: config.host });
alertService.start();
console.log(
  `[TradingBoard Server] Listening on http://${config.host}:${config.port} ` +
    `(Crypto: ${cryptoAdapter.providerName} | US Stocks: ${usStockAdapter.providerName}` +
    `${hasWebDist ? ' | Static Web UI: enabled' : ''})`,
);

const shutdown = async () => {
  alertService.stop();
  wsHub.close();
  cryptoAdapter.close();
  usStockAdapter.close();
  await app.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
