import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import {
  INTERVAL_META,
  type BarData,
  type MarketType,
  type StrategyAnalysisResult,
  type StrategyMarker,
  type StrategyParamValues,
  type WebhookChannel,
} from '@trading-board/shared';
import type { FetchKlinesParams, MarketAdapter } from '../src/adapters/types.js';
import { AlertService, registerAlertRoutes } from '../src/alerts/alertService.js';
import {
  buildFeishuSign,
  buildWebhookRequest,
  sendWebhookNotification,
  type WebhookSignalPayload,
} from '../src/alerts/webhookSender.js';
import { StrategyRegistry } from '../src/strategies/registry.js';
import type { StrategyExecutionContext } from '../src/strategies/types.js';

function makeSamplePayload(
  overrides: Partial<WebhookSignalPayload> = {},
): WebhookSignalPayload {
  return {
    ruleName: 'BTC 15m 监控',
    market: 'crypto',
    symbol: 'BTC-USDT',
    interval: '15m',
    strategyName: '缠论结构',
    signal: 'buy',
    signalText: '1B 买点',
    price: 95123.45,
    barTimestamp: Date.UTC(2026, 11, 27, 0, 15, 0),
    summary: { 笔数: 12, 中枢: 2 },
    ...overrides,
  };
}

function makeBars(count: number, startMs: number, intervalMs: number): BarData[] {
  return Array.from({ length: count }, (_, i) => {
    const base = 100 + i * 0.5;
    return {
      timestamp: startMs + i * intervalMs,
      open: base,
      high: base + 1,
      low: base - 1,
      close: base + 0.4,
      volume: 1000 + i * 10,
    };
  });
}

function createMockAdapter(
  market: MarketType,
  getBars: (params: FetchKlinesParams) => BarData[],
): MarketAdapter {
  return {
    market,
    providerName: 'MockAdapter',
    isRealtime: false,
    isConnected: () => true,
    async fetchKlines(params) {
      return {
        bars: getBars(params),
        hasMore: false,
        provider: 'MockAdapter',
      };
    },
    async fetchTickers() {
      return [];
    },
    async searchSymbols() {
      return [];
    },
    subscribeBar() {
      return () => {};
    },
    close() {},
  };
}

class MockStrategyRegistry extends StrategyRegistry {
  public lastReceivedBars: BarData[] = [];

  constructor(
    private readonly produceMarkers: (
      bars: BarData[],
      strategyId: string,
      ctx: StrategyExecutionContext,
    ) => StrategyMarker[],
  ) {
    super();
  }

  override async runBatch(
    bars: BarData[],
    items: Array<{ id: string; params?: StrategyParamValues }>,
    ctx: StrategyExecutionContext,
  ): Promise<StrategyAnalysisResult[]> {
    this.lastReceivedBars = [...bars];
    return items.map((item) => ({
      strategyId: item.id,
      strategyName: `Mock:${item.id}`,
      computedAt: Date.now(),
      durationMs: 1,
      lines: [],
      zones: [],
      markers: this.produceMarkers(bars, item.id, ctx),
      plots: [],
      summary: { K线数: bars.length },
    }));
  }
}

async function withTempStore<T>(fn: (storeFile: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'trading-board-alerts-'));
  const storeFile = path.join(dir, 'alerts.json');
  try {
    return await fn(storeFile);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('buildFeishuSign matches official HMAC-SHA256 base64 specification', () => {
  const ts = 1766794500;
  const secret = 'SEC_test_secret_12345';
  const expected = crypto
    .createHmac('sha256', `${ts}\n${secret}`)
    .update('')
    .digest('base64');

  assert.equal(buildFeishuSign(ts, secret), expected);
});

test('buildWebhookRequest formats Feishu cards (with & without secret), Bark, and Generic payloads', () => {
  const nowMs = Date.UTC(2026, 11, 27, 1, 0, 0);
  const nowSec = Math.floor(nowMs / 1000);

  // 1. Feishu without secret (buy -> green)
  const feishuPlain: WebhookChannel = {
    id: 'ch_1',
    name: '飞书测试',
    kind: 'feishu',
    url: 'https://open.feishu.cn/open-apis/bot/v2/hook/demo-token',
    enabled: true,
    createdAt: nowMs,
  };
  const feishuReqNoSecret = buildWebhookRequest(
    feishuPlain,
    makeSamplePayload({ signal: 'buy' }),
    nowMs,
  );
  const feishuJsonNoSecret = JSON.parse(feishuReqNoSecret.body) as Record<string, any>;
  assert.equal(feishuJsonNoSecret.msg_type, 'interactive');
  assert.equal(feishuJsonNoSecret.card.header.template, 'green');
  assert.equal(feishuJsonNoSecret.timestamp, undefined);
  assert.equal(feishuJsonNoSecret.sign, undefined);
  assert.match(feishuReqNoSecret.body, /UTC\+8/);
  assert.match(feishuReqNoSecret.body, /BTC-USDT/);

  // 2. Feishu with secret (sell -> red, test -> blue)
  const feishuSigned: WebhookChannel = {
    ...feishuPlain,
    secret: 'SEC_my_signing_key',
  };
  const feishuReqSigned = buildWebhookRequest(
    feishuSigned,
    makeSamplePayload({ signal: 'sell', signalText: '2S 卖点' }),
    nowMs,
  );
  const feishuJsonSigned = JSON.parse(feishuReqSigned.body) as Record<string, any>;
  assert.equal(feishuJsonSigned.card.header.template, 'red');
  assert.equal(feishuJsonSigned.timestamp, String(nowSec));
  assert.equal(
    feishuJsonSigned.sign,
    buildFeishuSign(nowSec, 'SEC_my_signing_key'),
  );

  const feishuTestReq = buildWebhookRequest(
    feishuSigned,
    makeSamplePayload({ isTest: true }),
    nowMs,
  );
  const feishuTestJson = JSON.parse(feishuTestReq.body) as Record<string, any>;
  assert.equal(feishuTestJson.card.header.template, 'blue');

  // 3. Bark (normalizes trailing slash + sound + Bearer header)
  const barkChannel: WebhookChannel = {
    id: 'ch_2',
    name: 'Bark iPhone',
    kind: 'bark',
    url: 'https://api.day.app/myDeviceKey123/',
    secret: 'bark-token',
    enabled: true,
    createdAt: nowMs,
  };
  const barkBuyReq = buildWebhookRequest(
    barkChannel,
    makeSamplePayload({ signal: 'buy' }),
    nowMs,
  );
  assert.equal(barkBuyReq.url, 'https://api.day.app/myDeviceKey123');
  assert.equal(barkBuyReq.headers.Authorization, 'Bearer bark-token');
  const barkBuyJson = JSON.parse(barkBuyReq.body) as Record<string, any>;
  assert.equal(barkBuyJson.group, 'TradingBoard');
  assert.equal(barkBuyJson.level, 'timeSensitive');
  assert.equal(barkBuyJson.sound, 'minuet');

  const barkSellReq = buildWebhookRequest(
    barkChannel,
    makeSamplePayload({ signal: 'sell' }),
    nowMs,
  );
  const barkSellJson = JSON.parse(barkSellReq.body) as Record<string, any>;
  assert.equal(barkSellJson.sound, 'alarm');

  // 4. Generic webhook with HMAC signature
  const genericChannel: WebhookChannel = {
    id: 'ch_3',
    name: 'Generic Hook',
    kind: 'generic',
    url: 'https://hooks.example.com/signals',
    secret: 'top-secret-hmac',
    enabled: true,
    createdAt: nowMs,
  };
  const genericReq = buildWebhookRequest(genericChannel, makeSamplePayload(), nowMs);
  assert.equal(genericReq.headers.Authorization, 'Bearer top-secret-hmac');
  const expectedSig = crypto
    .createHmac('sha256', 'top-secret-hmac')
    .update(genericReq.body)
    .digest('hex');
  assert.equal(genericReq.headers['X-TradingBoard-Signature'], expectedSig);
  const genericJson = JSON.parse(genericReq.body) as Record<string, any>;
  assert.equal(genericJson.event, 'tradingboard.signal');
  assert.equal(genericJson.data.symbol, 'BTC-USDT');
});

test('buildWebhookRequest blocks metadata SSRF and file:// URLs', () => {
  const payload = makeSamplePayload();
  const base: Omit<WebhookChannel, 'url'> = {
    id: 'ch_bad',
    name: 'SSRF Test',
    kind: 'generic',
    enabled: true,
    createdAt: Date.now(),
  };

  assert.throws(() =>
    buildWebhookRequest(
      { ...base, url: 'http://169.254.169.254/latest/meta-data/' },
      payload,
    ),
  );
  assert.throws(() =>
    buildWebhookRequest({ ...base, url: 'file:///etc/passwd' }, payload),
  );
  assert.throws(() =>
    buildWebhookRequest(
      { ...base, url: 'http://metadata.google.internal/computeMetadata/v1/' },
      payload,
    ),
  );
});

test('sendWebhookNotification treats Feishu HTTP 200 with non-zero code as failure', async () => {
  const feishuChannel: WebhookChannel = {
    id: 'ch_feishu',
    name: '飞书群',
    kind: 'feishu',
    url: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
    secret: 'wrong-secret',
    enabled: true,
    createdAt: Date.now(),
  };

  const failingFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ code: 19021, msg: 'sign match fail' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  await assert.rejects(
    () => sendWebhookNotification(feishuChannel, makeSamplePayload(), failingFetch),
    /19021.*sign match fail/,
  );

  const okFetchV2: typeof fetch = async () =>
    new Response(JSON.stringify({ code: 0, msg: 'success' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  await sendWebhookNotification(feishuChannel, makeSamplePayload(), okFetchV2);

  const okFetchV1: typeof fetch = async () =>
    new Response(JSON.stringify({ StatusCode: 0, StatusMessage: 'success' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  await sendWebhookNotification(feishuChannel, makeSamplePayload(), okFetchV1);

  const http500Fetch: typeof fetch = async () =>
    new Response('Internal Error', { status: 500 });
  await assert.rejects(
    () => sendWebhookNotification(feishuChannel, makeSamplePayload(), http500Fetch),
    /HTTP 500/,
  );
});

test('AlertService persists CRUD changes to JSON file and reloads cleanly', async () => {
  await withTempStore(async (storeFile) => {
    const sentRequests: Array<{ url: string; body: string }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      sentRequests.push({ url: String(input), body: String(init?.body ?? '') });
      return new Response(JSON.stringify({ code: 0, msg: 'success' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const adapters: Record<MarketType, MarketAdapter> = {
      crypto: createMockAdapter('crypto', () => []),
      us_stock: createMockAdapter('us_stock', () => []),
    };
    const registry = new MockStrategyRegistry(() => []);

    const svc = new AlertService(adapters, registry, {
      storeFile,
      fetchImpl: mockFetch,
    });
    await svc.init();

    // SSRF rejected on createChannel
    await assert.rejects(() =>
      svc.createChannel({
        name: 'Bad SSRF',
        kind: 'generic',
        url: 'http://169.254.169.254/latest/meta-data/',
      }),
    );

    const ch1 = await svc.createChannel({
      name: '飞书主群',
      kind: 'feishu',
      url: 'https://open.feishu.cn/open-apis/bot/v2/hook/main',
      secret: 'SEC_abc',
    });
    const ch2 = await svc.createChannel({
      name: 'Bark',
      kind: 'bark',
      url: 'https://api.day.app/deviceKey/',
    });

    // SSRF rejected on updateChannel
    await assert.rejects(() =>
      svc.updateChannel(ch1.id, { url: 'file:///etc/hosts' }),
    );
    const updatedCh1 = await svc.updateChannel(ch1.id, { name: '飞书 VIP 群' });
    assert.equal(updatedCh1?.name, '飞书 VIP 群');

    const rule = await svc.createRule({
      name: 'BTC 15m 规则',
      market: 'crypto',
      symbol: 'btc-usdt',
      interval: '15m',
      strategyIds: ['builtin:chanlun'],
      channelIds: [ch1.id, ch2.id],
      direction: 'buy',
      cooldownMinutes: 15,
    });
    assert.equal(rule.symbol, 'BTC-USDT');

    // Inline testWebhook & saved channel testWebhook
    const previewRes = await svc.testWebhook({
      kind: 'generic',
      url: 'https://hooks.example.com/preview',
    });
    assert.equal(previewRes.ok, true);

    const savedRes = await svc.testWebhook({ channelId: ch1.id });
    assert.equal(savedRes.channelName, '飞书 VIP 群');
    assert.equal(sentRequests.length, 2);

    // Reload from disk in a brand-new instance
    const reloaded = new AlertService(adapters, registry, {
      storeFile,
      fetchImpl: mockFetch,
    });
    await reloaded.init();
    const state = reloaded.getState();
    assert.equal(state.channels.length, 2);
    assert.equal(state.channels[0]?.name, '飞书 VIP 群');
    assert.equal(state.rules.length, 1);
    assert.deepEqual(state.rules[0]?.channelIds, [ch1.id, ch2.id]);

    // Deleting channel cleans up references in rules
    const deleted = await reloaded.deleteChannel(ch1.id);
    assert.equal(deleted, true);
    assert.deepEqual(reloaded.getState().rules[0]?.channelIds, [ch2.id]);
  });
});

test('AlertService.evaluateRuleNow ignores still-forming bar, fires on closed bar, and dedupes across restarts', async () => {
  await withTempStore(async (storeFile) => {
    const intervalMs = INTERVAL_META['15m'].ms;
    const startMs = Date.UTC(2026, 11, 27, 0, 0, 0);
    const bars = makeBars(20, startMs, intervalMs);
    const lastBar = bars[19]!; // timestamp = startMs + 19 * 15m

    const sentPayloads: Array<Record<string, any>> = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      sentPayloads.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    // 策略仅在收到最后那根 bar (bars[19]) 时发出买入信号
    const registry = new MockStrategyRegistry((receivedBars) => {
      const latest = receivedBars[receivedBars.length - 1]!;
      if (latest.timestamp === lastBar.timestamp) {
        return [
          {
            id: 'm1',
            timestamp: lastBar.timestamp,
            price: lastBar.close,
            text: '1B 买点',
            position: 'below',
            color: '#089981',
            signal: 'buy',
          },
        ];
      }
      return [];
    });

    const adapters: Record<MarketType, MarketAdapter> = {
      crypto: createMockAdapter('crypto', () => bars),
      us_stock: createMockAdapter('us_stock', () => []),
    };

    const svc = new AlertService(adapters, registry, {
      storeFile,
      fetchImpl: mockFetch,
    });
    await svc.init();

    const ch = await svc.createChannel({
      name: 'Generic',
      kind: 'generic',
      url: 'https://hooks.example.com/alert',
    });
    const rule = await svc.createRule({
      name: '防重绘测试',
      market: 'crypto',
      symbol: 'BTC-USDT',
      interval: '15m',
      strategyIds: ['builtin:chanlun'],
      channelIds: [ch.id],
      direction: 'both',
      cooldownMinutes: 0,
    });

    // 1. 当前时间还在最后一根 K 线收盘前 -> 必须剔除 bars[19]，不触发推送
    const formingNow = lastBar.timestamp + 5 * 60_000;
    const formingLogs = await svc.evaluateRuleNow(rule, formingNow);
    assert.equal(registry.lastReceivedBars.length, 19);
    assert.equal(formingLogs.length, 0);
    assert.equal(sentPayloads.length, 0);

    // 2. 当前时间已过最后一根 K 线收盘 -> 评估 bars[19]，触发 1 次买入推送
    const closedNow = lastBar.timestamp + intervalMs + 1000;
    const closedLogs = await svc.evaluateRuleNow(rule, closedNow);
    assert.equal(registry.lastReceivedBars.length, 20);
    assert.equal(closedLogs.length, 1);
    assert.equal(closedLogs[0]?.success, true);
    assert.equal(closedLogs[0]?.signal, 'buy');
    assert.equal(sentPayloads.length, 1);

    // 3. 同一根已收盘 K 线再次评估 -> 内存去重，不重复发送
    const repeatLogs = await svc.evaluateRuleNow(rule, closedNow + 20_000);
    assert.equal(repeatLogs.length, 0);
    assert.equal(sentPayloads.length, 1);

    // 4. 模拟服务重启后从磁盘恢复 -> 依然去重，不重复发送
    const restartedSvc = new AlertService(adapters, registry, {
      storeFile,
      fetchImpl: mockFetch,
    });
    await restartedSvc.init();
    const restartedRule = restartedSvc.getRuleById(rule.id)!;
    const afterRestartLogs = await restartedSvc.evaluateRuleNow(
      restartedRule,
      closedNow + 60_000,
    );
    assert.equal(afterRestartLogs.length, 0);
    assert.equal(sentPayloads.length, 1);
  });
});

test('AlertService.evaluateRuleNow respects direction filter and cooldownMinutes', async () => {
  await withTempStore(async (storeFile) => {
    const intervalMs = INTERVAL_META['15m'].ms;
    const startMs = Date.UTC(2026, 11, 27, 0, 0, 0);
    let currentBars = makeBars(20, startMs, intervalMs);
    let nextSignal: 'buy' | 'sell' = 'sell';

    let sendCount = 0;
    const mockFetch: typeof fetch = async () => {
      sendCount += 1;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const registry = new MockStrategyRegistry((receivedBars) => {
      const latest = receivedBars[receivedBars.length - 1]!;
      return [
        {
          id: `sig-${latest.timestamp}-${nextSignal}`,
          timestamp: latest.timestamp,
          price: latest.close,
          text: nextSignal === 'buy' ? 'BUY' : 'SELL',
          position: nextSignal === 'buy' ? 'below' : 'above',
          color: nextSignal === 'buy' ? '#089981' : '#f23645',
          signal: nextSignal,
        },
      ];
    });

    const adapters: Record<MarketType, MarketAdapter> = {
      crypto: createMockAdapter('crypto', () => currentBars),
      us_stock: createMockAdapter('us_stock', () => []),
    };

    const svc = new AlertService(adapters, registry, {
      storeFile,
      fetchImpl: mockFetch,
    });
    await svc.init();

    const ch = await svc.createChannel({
      name: 'Generic',
      kind: 'generic',
      url: 'https://hooks.example.com/cooldown',
    });
    const rule = await svc.createRule({
      name: '仅买+冷却30m',
      market: 'crypto',
      symbol: 'BTC-USDT',
      interval: '15m',
      strategyIds: ['builtin:smc'],
      channelIds: [ch.id],
      direction: 'buy',
      cooldownMinutes: 30,
    });

    const t0 = currentBars[19]!.timestamp + intervalMs + 1000;

    // 1. direction='buy' 时忽略 sell 信号
    nextSignal = 'sell';
    const sellLogs = await svc.evaluateRuleNow(rule, t0);
    assert.equal(sellLogs.length, 0);
    assert.equal(sendCount, 0);

    // 2. 切换为 buy 信号 -> 首次触发成功
    nextSignal = 'buy';
    const buyLogs1 = await svc.evaluateRuleNow(rule, t0);
    assert.equal(buyLogs1.length, 1);
    assert.equal(sendCount, 1);

    // 3. 15 分钟后新 K 线收盘又出 buy 信号 -> 仍在 30 分钟冷却期内，跳过
    currentBars = makeBars(21, startMs, intervalMs);
    const t15 = currentBars[20]!.timestamp + intervalMs + 1000;
    const buyLogsCooldown = await svc.evaluateRuleNow(rule, t15);
    assert.equal(buyLogsCooldown.length, 0);
    assert.equal(sendCount, 1);

    // 4. 30+ 分钟后新 K 线收盘出 buy 信号 -> 冷却结束，再次推送
    currentBars = makeBars(22, startMs, intervalMs);
    const t30Plus = t0 + 31 * 60_000;
    const buyLogsAfterCooldown = await svc.evaluateRuleNow(rule, t30Plus);
    assert.equal(buyLogsAfterCooldown.length, 1);
    assert.equal(sendCount, 2);
  });
});

test('AlertService.evaluateRuleNow skips cleanly when fewer than 15 bars are returned', async () => {
  await withTempStore(async (storeFile) => {
    const shortBars = makeBars(10, Date.UTC(2026, 11, 27, 0, 0, 0), 900_000);
    let sendCount = 0;
    const mockFetch: typeof fetch = async () => {
      sendCount += 1;
      return new Response('ok', { status: 200 });
    };
    const registry = new MockStrategyRegistry(() => {
      throw new Error('Should not run strategies when bars < 15');
    });
    const adapters: Record<MarketType, MarketAdapter> = {
      crypto: createMockAdapter('crypto', () => shortBars),
      us_stock: createMockAdapter('us_stock', () => []),
    };

    const svc = new AlertService(adapters, registry, {
      storeFile,
      fetchImpl: mockFetch,
    });
    await svc.init();
    const ch = await svc.createChannel({
      name: 'Generic',
      kind: 'generic',
      url: 'https://hooks.example.com/short',
    });
    const rule = await svc.createRule({
      name: '短数据测试',
      market: 'crypto',
      symbol: 'BTC-USDT',
      interval: '15m',
      strategyIds: ['builtin:chanlun'],
      channelIds: [ch.id],
    });

    const logs = await svc.evaluateRuleNow(rule, Date.UTC(2026, 11, 28, 0, 0, 0));
    assert.equal(logs.length, 0);
    assert.equal(sendCount, 0);
    assert.equal(svc.getRuleById(rule.id)?.lastError, undefined);
  });
});

test('registerAlertRoutes exposes full REST CRUD, check, and test endpoints', async () => {
  await withTempStore(async (storeFile) => {
    const intervalMs = INTERVAL_META['15m'].ms;
    const bars = makeBars(20, Date.UTC(2025, 0, 1, 0, 0, 0), intervalMs);

    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ code: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const registry = new MockStrategyRegistry((receivedBars) => {
      const latest = receivedBars[receivedBars.length - 1]!;
      return [
        {
          id: 'route-buy',
          timestamp: latest.timestamp,
          price: latest.close,
          text: 'BUY',
          position: 'below',
          color: '#089981',
          signal: 'buy',
        },
      ];
    });

    const adapters: Record<MarketType, MarketAdapter> = {
      crypto: createMockAdapter('crypto', () => bars),
      us_stock: createMockAdapter('us_stock', () => []),
    };

    const svc = new AlertService(adapters, registry, {
      storeFile,
      fetchImpl: mockFetch,
    });
    await svc.init();

    const app = Fastify({ logger: false });
    registerAlertRoutes(app, svc);

    try {
      // GET /api/alerts
      const initial = await app.inject({ method: 'GET', url: '/api/alerts' });
      assert.equal(initial.statusCode, 200);
      assert.deepEqual(initial.json().channels, []);

      // POST /api/alerts/channels (invalid SSRF -> 400)
      const badCh = await app.inject({
        method: 'POST',
        url: '/api/alerts/channels',
        payload: {
          name: 'Bad',
          kind: 'generic',
          url: 'http://169.254.169.254/latest/meta-data/',
        },
      });
      assert.equal(badCh.statusCode, 400);

      // POST /api/alerts/channels (valid)
      const chRes = await app.inject({
        method: 'POST',
        url: '/api/alerts/channels',
        payload: {
          name: 'Feishu Route Test',
          kind: 'feishu',
          url: 'https://open.feishu.cn/open-apis/bot/v2/hook/test',
        },
      });
      assert.equal(chRes.statusCode, 200);
      const chId = chRes.json().channel.id as string;

      // PATCH /api/alerts/channels/:id (missing -> 404)
      const missingPatch = await app.inject({
        method: 'PATCH',
        url: '/api/alerts/channels/nonexistent',
        payload: { enabled: false },
      });
      assert.equal(missingPatch.statusCode, 404);

      // POST /api/alerts/rules
      const ruleRes = await app.inject({
        method: 'POST',
        url: '/api/alerts/rules',
        payload: {
          name: 'Route Rule',
          market: 'crypto',
          symbol: 'BTC-USDT',
          interval: '15m',
          strategyIds: ['builtin:chanlun'],
          channelIds: [chId],
        },
      });
      assert.equal(ruleRes.statusCode, 200);
      const ruleId = ruleRes.json().rule.id as string;

      // POST /api/alerts/rules/:id/check
      const checkRes = await app.inject({
        method: 'POST',
        url: `/api/alerts/rules/${encodeURIComponent(ruleId)}/check`,
      });
      assert.equal(checkRes.statusCode, 200);
      assert.equal(checkRes.json().ok, true);
      assert.equal(checkRes.json().triggered.length, 1);

      // POST /api/alerts/test
      const testRes = await app.inject({
        method: 'POST',
        url: '/api/alerts/test',
        payload: { channelId: chId },
      });
      assert.equal(testRes.statusCode, 200);
      assert.equal(testRes.json().ok, true);

      // DELETE /api/alerts/rules/:id & /api/alerts/channels/:id
      const delRule = await app.inject({
        method: 'DELETE',
        url: `/api/alerts/rules/${encodeURIComponent(ruleId)}`,
      });
      assert.equal(delRule.statusCode, 200);

      const delCh = await app.inject({
        method: 'DELETE',
        url: `/api/alerts/channels/${encodeURIComponent(chId)}`,
      });
      assert.equal(delCh.statusCode, 200);
      assert.equal(delCh.json().state.channels.length, 0);
    } finally {
      await app.close();
    }
  });
});
