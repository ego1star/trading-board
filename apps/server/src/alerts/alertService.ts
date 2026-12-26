import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import {
  INTERVAL_META,
  classifyMarkerSignal,
  type AlertLogEntry,
  type AlertRule,
  type AlertsStateResponse,
  type CreateAlertRuleRequest,
  type CreateWebhookChannelRequest,
  type IntervalKey,
  type MarketType,
  type TestWebhookRequest,
  type WebhookChannel,
  type WebhookChannelKind,
} from '@trading-board/shared';
import type { MarketAdapter } from '../adapters/types.js';
import { config, validateBridgeUrl } from '../config.js';
import type { StrategyRegistry } from '../strategies/registry.js';
import {
  sendWebhookNotification,
  type WebhookSignalPayload,
} from './webhookSender.js';

const MAX_LOGS = 100;
const MAX_SENT_KEYS = 2000;
const MIN_CLOSED_BARS = 15;
const FETCH_BAR_LIMIT = 260;

const VALID_CHANNEL_KINDS = new Set<WebhookChannelKind>([
  'feishu',
  'bark',
  'generic',
]);

const VALID_DIRECTIONS = new Set<AlertRule['direction']>(['both', 'buy', 'sell']);

interface PersistedAlertsStore {
  channels: WebhookChannel[];
  rules: AlertRule[];
  logs: AlertLogEntry[];
}

export interface AlertServiceOptions {
  storeFile?: string;
  pollIntervalMs?: number;
  fetchImpl?: typeof fetch;
}

export type UpdateWebhookChannelPatch = Partial<
  Pick<WebhookChannel, 'name' | 'url' | 'secret' | 'enabled'>
>;

export type UpdateAlertRulePatch = Partial<
  Pick<
    AlertRule,
    'name' | 'enabled' | 'direction' | 'cooldownMinutes' | 'strategyIds' | 'channelIds'
  >
>;

function normalizeIdList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function isValidMarket(market: unknown): market is MarketType {
  return market === 'crypto' || market === 'us_stock';
}

function isValidInterval(interval: unknown): interval is IntervalKey {
  return (
    typeof interval === 'string' &&
    Object.prototype.hasOwnProperty.call(INTERVAL_META, interval)
  );
}

function isValidChannelKind(kind: unknown): kind is WebhookChannelKind {
  return typeof kind === 'string' && VALID_CHANNEL_KINDS.has(kind as WebhookChannelKind);
}

function isValidDirection(direction: unknown): direction is AlertRule['direction'] {
  return (
    typeof direction === 'string' &&
    VALID_DIRECTIONS.has(direction as AlertRule['direction'])
  );
}

export class AlertService {
  private readonly storeFile: string;
  private readonly pollIntervalMs: number;
  private readonly fetchImpl: typeof fetch;

  private channels: WebhookChannel[] = [];
  private rules: AlertRule[] = [];
  private logs: AlertLogEntry[] = [];

  private sentKeys = new Set<string>();
  private lastSuccessByTrigger = new Map<string, number>();

  private timer: ReturnType<typeof setInterval> | null = null;
  private checking = false;
  private saveChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly adapters: Record<MarketType, MarketAdapter>,
    private readonly strategyRegistry: StrategyRegistry,
    options?: AlertServiceOptions,
  ) {
    this.storeFile = options?.storeFile ?? path.join(config.dataDir, 'alerts.json');
    this.pollIntervalMs = options?.pollIntervalMs ?? 20_000;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  async init(): Promise<void> {
    this.channels = [];
    this.rules = [];
    this.logs = [];
    this.sentKeys.clear();
    this.lastSuccessByTrigger.clear();

    try {
      const raw = await fs.readFile(this.storeFile, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedAlertsStore>;
      if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed.channels)) {
          this.channels = parsed.channels;
        }
        if (Array.isArray(parsed.rules)) {
          this.rules = parsed.rules;
        }
        if (Array.isArray(parsed.logs)) {
          this.logs = parsed.logs.slice(0, MAX_LOGS);
        }
      }
    } catch {
      // 文件不存在或损坏时安全回退为空状态
      this.channels = [];
      this.rules = [];
      this.logs = [];
    }

    this.rehydrateTrackingFromLogs();
  }

  private rehydrateTrackingFromLogs(): void {
    this.sentKeys.clear();
    this.lastSuccessByTrigger.clear();

    for (const entry of this.logs) {
      if (!entry.success) continue;
      const dedupeKey = this.makeDedupeKey(
        entry.ruleId,
        entry.market,
        entry.symbol,
        entry.interval,
        entry.strategyId,
        entry.barTimestamp,
        entry.signal,
      );
      this.recordSentKey(dedupeKey);

      const triggerKey = this.makeTriggerKey(
        entry.ruleId,
        entry.strategyId,
        entry.signal,
      );
      const prevTs = this.lastSuccessByTrigger.get(triggerKey) ?? 0;
      if (entry.sentAt > prevTs) {
        this.lastSuccessByTrigger.set(triggerKey, entry.sentAt);
      }
    }
  }

  private makeDedupeKey(
    ruleId: string,
    market: MarketType,
    symbol: string,
    interval: IntervalKey,
    strategyId: string,
    barTimestamp: number,
    signal: 'buy' | 'sell',
  ): string {
    return `${ruleId}|${market}|${symbol}|${interval}|${strategyId}|${barTimestamp}|${signal}`;
  }

  private makeTriggerKey(
    ruleId: string,
    strategyId: string,
    signal: 'buy' | 'sell',
  ): string {
    return `${ruleId}|${strategyId}|${signal}`;
  }

  private recordSentKey(key: string): void {
    this.sentKeys.add(key);
    while (this.sentKeys.size > MAX_SENT_KEYS) {
      const oldest = this.sentKeys.values().next().value;
      if (oldest === undefined) break;
      this.sentKeys.delete(oldest);
    }
  }

  private isInCooldown(
    ruleId: string,
    strategyId: string,
    signal: 'buy' | 'sell',
    cooldownMinutes: number,
    nowMs: number,
  ): boolean {
    if (cooldownMinutes <= 0) return false;
    const cooldownMs = cooldownMinutes * 60_000;
    const triggerKey = this.makeTriggerKey(ruleId, strategyId, signal);
    const lastSentAt = this.lastSuccessByTrigger.get(triggerKey);
    if (lastSentAt === undefined) return false;
    return nowMs >= lastSentAt && nowMs - lastSentAt < cooldownMs;
  }

  private async save(): Promise<void> {
    if (this.logs.length > MAX_LOGS) {
      this.logs = this.logs.slice(0, MAX_LOGS);
    }
    const snapshot: PersistedAlertsStore = {
      channels: this.channels,
      rules: this.rules,
      logs: this.logs,
    };
    const serialized = JSON.stringify(snapshot, null, 2);

    this.saveChain = this.saveChain
      .catch(() => {})
      .then(async () => {
        await fs.mkdir(path.dirname(this.storeFile), { recursive: true });
        await fs.writeFile(this.storeFile, serialized, 'utf-8');
      });

    await this.saveChain;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runScheduledTick();
    }, this.pollIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  private async runScheduledTick(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      const enabledRules = this.rules.filter((r) => r.enabled);
      for (const rule of enabledRules) {
        try {
          await this.evaluateRuleNow(rule);
        } catch {
          // 单条规则异常不影响其余规则继续巡检
        }
      }
    } finally {
      this.checking = false;
    }
  }

  getState(): AlertsStateResponse {
    return {
      watcherRunning: this.timer !== null,
      channels: [...this.channels],
      rules: [...this.rules],
      logs: [...this.logs],
    };
  }

  getRuleById(id: string): AlertRule | undefined {
    return this.rules.find((r) => r.id === id);
  }

  async createChannel(req: CreateWebhookChannelRequest): Promise<WebhookChannel> {
    const name = (req?.name ?? '').trim();
    if (!name) {
      throw new Error('推送渠道名称不能为空');
    }
    if (!isValidChannelKind(req?.kind)) {
      throw new Error('不支持的推送渠道类型，仅支持 feishu / bark / generic');
    }
    const url = (req?.url ?? '').trim();
    validateBridgeUrl(url);

    const secret = req.secret?.trim() || undefined;
    const channel: WebhookChannel = {
      id: `ch_${crypto.randomBytes(6).toString('hex')}`,
      name,
      kind: req.kind,
      url,
      secret,
      enabled: req.enabled ?? true,
      createdAt: Date.now(),
    };

    this.channels.push(channel);
    await this.save();
    return channel;
  }

  async updateChannel(
    id: string,
    patch: UpdateWebhookChannelPatch,
  ): Promise<WebhookChannel | null> {
    const channel = this.channels.find((c) => c.id === id);
    if (!channel) return null;

    let nextName = channel.name;
    let nextUrl = channel.url;
    let nextSecret = channel.secret;
    let nextEnabled = channel.enabled;

    if (patch.name !== undefined) {
      const trimmed = patch.name.trim();
      if (!trimmed) throw new Error('推送渠道名称不能为空');
      nextName = trimmed;
    }

    if (patch.url !== undefined) {
      const trimmed = patch.url.trim();
      validateBridgeUrl(trimmed);
      nextUrl = trimmed;
    }

    if (patch.secret !== undefined) {
      nextSecret = patch.secret.trim() || undefined;
    }

    if (patch.enabled !== undefined) {
      nextEnabled = Boolean(patch.enabled);
    }

    channel.name = nextName;
    channel.url = nextUrl;
    channel.secret = nextSecret;
    channel.enabled = nextEnabled;

    await this.save();
    return channel;
  }

  async deleteChannel(id: string): Promise<boolean> {
    const idx = this.channels.findIndex((c) => c.id === id);
    if (idx < 0) return false;

    this.channels.splice(idx, 1);
    for (const rule of this.rules) {
      if (rule.channelIds.includes(id)) {
        rule.channelIds = rule.channelIds.filter((cid) => cid !== id);
      }
    }

    await this.save();
    return true;
  }

  async createRule(req: CreateAlertRuleRequest): Promise<AlertRule> {
    const name = (req?.name ?? '').trim();
    if (!name) {
      throw new Error('监控规则名称不能为空');
    }
    if (!isValidMarket(req?.market)) {
      throw new Error('无效的市场类型，仅支持 crypto 或 us_stock');
    }
    const symbol = (req?.symbol ?? '').trim().toUpperCase();
    if (!symbol) {
      throw new Error('监控标的代码不能为空');
    }
    if (!isValidInterval(req?.interval)) {
      throw new Error(`无效的 K 线周期: ${String(req?.interval)}`);
    }

    const strategyIds = normalizeIdList(req.strategyIds);
    if (strategyIds.length === 0) {
      throw new Error('请至少选择一个监控策略');
    }

    const channelIds = normalizeIdList(req.channelIds);
    if (channelIds.length === 0) {
      throw new Error('请至少选择一个推送渠道');
    }

    const direction = req.direction ?? 'both';
    if (!isValidDirection(direction)) {
      throw new Error('无效的信号方向，仅支持 both / buy / sell');
    }

    const rawCooldown = req.cooldownMinutes ?? 30;
    if (typeof rawCooldown !== 'number' || !Number.isFinite(rawCooldown) || rawCooldown < 0) {
      throw new Error('冷却时间必须为非负数字（分钟）');
    }
    const cooldownMinutes = Math.min(1440, Math.floor(rawCooldown));

    const rule: AlertRule = {
      id: `rule_${crypto.randomBytes(6).toString('hex')}`,
      name,
      market: req.market,
      symbol,
      interval: req.interval,
      strategyIds,
      channelIds,
      direction,
      cooldownMinutes,
      enabled: req.enabled ?? true,
      createdAt: Date.now(),
    };

    this.rules.push(rule);
    await this.save();
    return rule;
  }

  async updateRule(
    id: string,
    patch: UpdateAlertRulePatch,
  ): Promise<AlertRule | null> {
    const rule = this.rules.find((r) => r.id === id);
    if (!rule) return null;

    let nextName = rule.name;
    let nextEnabled = rule.enabled;
    let nextDirection = rule.direction;
    let nextCooldown = rule.cooldownMinutes;
    let nextStrategyIds = rule.strategyIds;
    let nextChannelIds = rule.channelIds;

    if (patch.name !== undefined) {
      const trimmed = patch.name.trim();
      if (!trimmed) throw new Error('监控规则名称不能为空');
      nextName = trimmed;
    }

    if (patch.enabled !== undefined) {
      nextEnabled = Boolean(patch.enabled);
    }

    if (patch.direction !== undefined) {
      if (!isValidDirection(patch.direction)) {
        throw new Error('无效的信号方向，仅支持 both / buy / sell');
      }
      nextDirection = patch.direction;
    }

    if (patch.cooldownMinutes !== undefined) {
      if (
        typeof patch.cooldownMinutes !== 'number' ||
        !Number.isFinite(patch.cooldownMinutes) ||
        patch.cooldownMinutes < 0
      ) {
        throw new Error('冷却时间必须为非负数字（分钟）');
      }
      nextCooldown = Math.min(1440, Math.floor(patch.cooldownMinutes));
    }

    if (patch.strategyIds !== undefined) {
      const normalized = normalizeIdList(patch.strategyIds);
      if (normalized.length === 0) {
        throw new Error('请至少选择一个监控策略');
      }
      nextStrategyIds = normalized;
    }

    if (patch.channelIds !== undefined) {
      const normalized = normalizeIdList(patch.channelIds);
      if (normalized.length === 0) {
        throw new Error('请至少选择一个推送渠道');
      }
      nextChannelIds = normalized;
    }

    rule.name = nextName;
    rule.enabled = nextEnabled;
    rule.direction = nextDirection;
    rule.cooldownMinutes = nextCooldown;
    rule.strategyIds = nextStrategyIds;
    rule.channelIds = nextChannelIds;

    await this.save();
    return rule;
  }

  async deleteRule(id: string): Promise<boolean> {
    const idx = this.rules.findIndex((r) => r.id === id);
    if (idx < 0) return false;
    this.rules.splice(idx, 1);
    await this.save();
    return true;
  }

  async testWebhook(
    req: TestWebhookRequest,
  ): Promise<{ ok: true; channelName: string }> {
    let channel: WebhookChannel;

    if (req?.channelId) {
      const existing = this.channels.find((c) => c.id === req.channelId);
      if (!existing) {
        throw new Error('未找到指定的推送渠道');
      }
      channel = existing;
    } else {
      if (!isValidChannelKind(req?.kind)) {
        throw new Error('请选择有效的推送渠道类型 (feishu / bark / generic)');
      }
      const url = (req?.url ?? '').trim();
      validateBridgeUrl(url);
      channel = {
        id: 'preview',
        name: '临时测试渠道',
        kind: req.kind,
        url,
        secret: req.secret?.trim() || undefined,
        enabled: true,
        createdAt: Date.now(),
      };
    }

    const payload: WebhookSignalPayload = {
      ruleName: '推送通道连通性测试',
      market: 'crypto',
      symbol: 'BTC-USDT',
      interval: '15m',
      strategyName: 'TradingBoard 测试探针',
      signal: 'buy',
      signalText: 'TEST · 通道验证成功',
      price: 95000,
      barTimestamp: Date.now(),
      summary: {
        状态: '连接正常',
        渠道类型: channel.kind,
      },
      isTest: true,
    };

    await sendWebhookNotification(channel, payload, this.fetchImpl);
    return { ok: true, channelName: channel.name };
  }

  async evaluateRuleNow(
    rule: AlertRule,
    nowMs: number = Date.now(),
  ): Promise<AlertLogEntry[]> {
    const targetRule = this.rules.find((r) => r.id === rule.id) ?? rule;
    const adapter = this.adapters[targetRule.market];

    if (!adapter) {
      targetRule.lastCheckedAt = nowMs;
      targetRule.lastError = `未找到市场数据源适配器: ${targetRule.market}`;
      await this.save();
      return [];
    }

    let bars;
    try {
      const res = await adapter.fetchKlines({
        symbol: targetRule.symbol,
        interval: targetRule.interval,
        limit: FETCH_BAR_LIMIT,
      });
      bars = res.bars;
    } catch (err) {
      targetRule.lastCheckedAt = nowMs;
      targetRule.lastError =
        err instanceof Error ? `拉取 K 线失败: ${err.message}` : '拉取 K 线失败';
      await this.save();
      return [];
    }

    if (!Array.isArray(bars) || bars.length < MIN_CLOSED_BARS) {
      targetRule.lastCheckedAt = nowMs;
      targetRule.lastError = undefined;
      await this.save();
      return [];
    }

    // 防重绘：若最后一根 K 线仍在形成中，则剔除，仅评估已确认收盘的 K 线
    const intervalMs = INTERVAL_META[targetRule.interval].ms;
    const lastBar = bars[bars.length - 1]!;
    const isForming = lastBar.timestamp + intervalMs > nowMs;
    const closedBars = isForming ? bars.slice(0, -1) : bars;

    if (closedBars.length < MIN_CLOSED_BARS) {
      targetRule.lastCheckedAt = nowMs;
      targetRule.lastError = undefined;
      await this.save();
      return [];
    }

    const latestClosedBar = closedBars[closedBars.length - 1]!;
    const cutoffTimestamp = closedBars[closedBars.length - 2]!.timestamp;

    const strategyResults = await this.strategyRegistry.runBatch(
      closedBars,
      targetRule.strategyIds.map((id) => ({ id })),
      {
        market: targetRule.market,
        symbol: targetRule.symbol,
        interval: targetRule.interval,
      },
    );

    const enabledChannels = targetRule.channelIds
      .map((cid) => this.channels.find((c) => c.id === cid))
      .filter((c): c is WebhookChannel => Boolean(c && c.enabled));

    const barCloseByTs = new Map<number, number>();
    for (const bar of closedBars) {
      barCloseByTs.set(bar.timestamp, bar.close);
    }

    const triggeredLogs: AlertLogEntry[] = [];
    const errors: string[] = [];

    for (const res of strategyResults) {
      if (res.error) {
        errors.push(`${res.strategyName}: ${res.error}`);
        continue;
      }

      const recentMarkers = res.markers
        .filter(
          (m) =>
            m.timestamp >= cutoffTimestamp && m.timestamp <= latestClosedBar.timestamp,
        )
        .sort((a, b) => a.timestamp - b.timestamp);

      for (const marker of recentMarkers) {
        const signal = classifyMarkerSignal(marker);
        if (!signal) continue;

        if (targetRule.direction !== 'both' && targetRule.direction !== signal) {
          continue;
        }

        const dedupeKey = this.makeDedupeKey(
          targetRule.id,
          targetRule.market,
          targetRule.symbol,
          targetRule.interval,
          res.strategyId,
          marker.timestamp,
          signal,
        );
        if (this.sentKeys.has(dedupeKey)) {
          continue;
        }

        if (
          this.isInCooldown(
            targetRule.id,
            res.strategyId,
            signal,
            targetRule.cooldownMinutes,
            nowMs,
          )
        ) {
          continue;
        }

        if (enabledChannels.length === 0) {
          errors.push('未关联已启用的推送渠道');
          continue;
        }

        const matchedClose = barCloseByTs.get(marker.timestamp);
        const price =
          matchedClose !== undefined
            ? matchedClose
            : Number.isFinite(marker.price)
              ? marker.price
              : latestClosedBar.close;

        const payload: WebhookSignalPayload = {
          ruleName: targetRule.name,
          market: targetRule.market,
          symbol: targetRule.symbol,
          interval: targetRule.interval,
          strategyName: res.strategyName,
          signal,
          signalText: marker.text || (signal === 'buy' ? 'BUY' : 'SELL'),
          price,
          barTimestamp: marker.timestamp,
          summary: res.summary,
        };

        let anySuccess = false;
        for (const channel of enabledChannels) {
          let success = true;
          let errorText: string | undefined;

          try {
            await sendWebhookNotification(channel, payload, this.fetchImpl);
            anySuccess = true;
          } catch (err) {
            success = false;
            errorText = err instanceof Error ? err.message : String(err);
            errors.push(`${channel.name}: ${errorText}`);
          }

          const entry: AlertLogEntry = {
            id: `log_${crypto.randomBytes(6).toString('hex')}`,
            ruleId: targetRule.id,
            ruleName: targetRule.name,
            channelId: channel.id,
            channelName: channel.name,
            channelKind: channel.kind,
            market: targetRule.market,
            symbol: targetRule.symbol,
            interval: targetRule.interval,
            strategyId: res.strategyId,
            strategyName: res.strategyName,
            signal,
            signalText: payload.signalText,
            price,
            barTimestamp: marker.timestamp,
            sentAt: nowMs,
            success,
            error: errorText,
          };

          triggeredLogs.push(entry);
          this.logs.unshift(entry);
        }

        if (anySuccess) {
          this.recordSentKey(dedupeKey);
          const triggerKey = this.makeTriggerKey(
            targetRule.id,
            res.strategyId,
            signal,
          );
          this.lastSuccessByTrigger.set(triggerKey, nowMs);
          targetRule.lastTriggeredAt = nowMs;
        }
      }
    }

    targetRule.lastCheckedAt = nowMs;
    const uniqueErrors = Array.from(new Set(errors));
    targetRule.lastError = uniqueErrors.length > 0 ? uniqueErrors.join('; ') : undefined;
    if (this.logs.length > MAX_LOGS) {
      this.logs = this.logs.slice(0, MAX_LOGS);
    }

    await this.save();
    return triggeredLogs;
  }
}

export function registerAlertRoutes(
  app: FastifyInstance,
  alertService: AlertService,
): void {
  app.get('/api/alerts', async (): Promise<AlertsStateResponse> => {
    return alertService.getState();
  });

  app.post<{ Body: CreateWebhookChannelRequest }>(
    '/api/alerts/channels',
    async (req, reply) => {
      try {
        const channel = await alertService.createChannel(req.body);
        return { ok: true, channel, state: alertService.getState() };
      } catch (err) {
        reply.code(400).send({
          error: err instanceof Error ? err.message : '创建推送渠道失败',
        });
      }
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdateWebhookChannelPatch }>(
    '/api/alerts/channels/:id',
    async (req, reply) => {
      try {
        const id = decodeURIComponent(req.params.id);
        const channel = await alertService.updateChannel(id, req.body ?? {});
        if (!channel) {
          reply.code(404).send({ error: '未找到指定推送渠道' });
          return;
        }
        return { ok: true, channel, state: alertService.getState() };
      } catch (err) {
        reply.code(400).send({
          error: err instanceof Error ? err.message : '更新推送渠道失败',
        });
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/alerts/channels/:id',
    async (req, reply) => {
      const id = decodeURIComponent(req.params.id);
      const removed = await alertService.deleteChannel(id);
      if (!removed) {
        reply.code(404).send({ error: '未找到指定推送渠道' });
        return;
      }
      return { ok: true, state: alertService.getState() };
    },
  );

  app.post<{ Body: CreateAlertRuleRequest }>(
    '/api/alerts/rules',
    async (req, reply) => {
      try {
        const rule = await alertService.createRule(req.body);
        return { ok: true, rule, state: alertService.getState() };
      } catch (err) {
        reply.code(400).send({
          error: err instanceof Error ? err.message : '创建监控规则失败',
        });
      }
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdateAlertRulePatch }>(
    '/api/alerts/rules/:id',
    async (req, reply) => {
      try {
        const id = decodeURIComponent(req.params.id);
        const rule = await alertService.updateRule(id, req.body ?? {});
        if (!rule) {
          reply.code(404).send({ error: '未找到指定监控规则' });
          return;
        }
        return { ok: true, rule, state: alertService.getState() };
      } catch (err) {
        reply.code(400).send({
          error: err instanceof Error ? err.message : '更新监控规则失败',
        });
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/alerts/rules/:id',
    async (req, reply) => {
      const id = decodeURIComponent(req.params.id);
      const removed = await alertService.deleteRule(id);
      if (!removed) {
        reply.code(404).send({ error: '未找到指定监控规则' });
        return;
      }
      return { ok: true, state: alertService.getState() };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/alerts/rules/:id/check',
    async (req, reply) => {
      const id = decodeURIComponent(req.params.id);
      const rule = alertService.getRuleById(id);
      if (!rule) {
        reply.code(404).send({ error: '未找到指定监控规则' });
        return;
      }
      const triggered = await alertService.evaluateRuleNow(rule);
      return {
        ok: true,
        triggered,
        state: alertService.getState(),
      };
    },
  );

  app.post<{ Body: TestWebhookRequest }>('/api/alerts/test', async (req, reply) => {
    try {
      const result = await alertService.testWebhook(req.body ?? {});
      return result;
    } catch (err) {
      reply.code(400).send({
        error: err instanceof Error ? err.message : '测试推送发送失败',
      });
    }
  });
}
