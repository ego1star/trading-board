import crypto from 'node:crypto';
import {
  INTERVAL_META,
  type IntervalKey,
  type MarketType,
  type WebhookChannel,
} from '@trading-board/shared';
import { validateBridgeUrl } from '../config.js';

export interface WebhookSignalPayload {
  ruleName: string;
  market: MarketType;
  symbol: string;
  interval: IntervalKey;
  strategyName: string;
  signal: 'buy' | 'sell';
  signalText: string;
  price: number;
  barTimestamp: number;
  summary?: Record<string, string | number>;
  isTest?: boolean;
}

export interface BuiltWebhookRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/**
 * 飞书自定义机器人官方加签算法：
 * 使用 `${timestampSec}\n${secret}` 作为 HMAC-SHA256 密钥，对空字符串签名并做 Base64 编码。
 */
export function buildFeishuSign(timestampSec: number, secret: string): string {
  const stringToSign = `${timestampSec}\n${secret}`;
  return crypto.createHmac('sha256', stringToSign).update('').digest('base64');
}

function formatUtc8Time(timestampMs: number): string {
  const d = new Date(timestampMs + 8 * 3_600_000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} UTC+8`;
}

function formatPrice(price: number): string {
  if (!Number.isFinite(price)) return '—';
  const abs = Math.abs(price);
  if (abs >= 1000) return price.toFixed(2);
  if (abs >= 1) return price.toFixed(4).replace(/\.?0+$/, '');
  return price.toFixed(8).replace(/\.?0+$/, '');
}

function formatSummaryEntries(
  summary?: Record<string, string | number>,
): Array<[string, string]> {
  if (!summary) return [];
  return Object.entries(summary)
    .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
    .map(([k, v]) => [k, String(v)]);
}

export function buildWebhookRequest(
  channel: WebhookChannel,
  payload: WebhookSignalPayload,
  nowMs: number = Date.now(),
): BuiltWebhookRequest {
  const parsedUrl = validateBridgeUrl(channel.url);
  const secret = channel.secret?.trim() ?? '';
  const marketLabel = payload.market === 'crypto' ? '加密货币' : '美股';
  const intervalLabel = INTERVAL_META[payload.interval]?.label ?? payload.interval;
  const signalAction = payload.signal === 'buy' ? '买入 / 做多' : '卖出 / 做空';
  const signalShort = payload.signal === 'buy' ? '买入' : '卖出';
  const priceText = formatPrice(payload.price);
  const timeText = formatUtc8Time(payload.barTimestamp);
  const summaryEntries = formatSummaryEntries(payload.summary);

  if (channel.kind === 'feishu') {
    const template = payload.isTest
      ? 'blue'
      : payload.signal === 'buy'
        ? 'green'
        : 'red';
    const headerTitle = payload.isTest
      ? `[测试推送] TradingBoard 预警通知`
      : `[${signalShort}信号] ${payload.symbol} (${intervalLabel}) · ${payload.signalText}`;

    const elements: Array<Record<string, unknown>> = [
      {
        tag: 'div',
        fields: [
          {
            is_short: true,
            text: {
              tag: 'lark_md',
              content: `**标的**\n${payload.symbol} (${marketLabel})`,
            },
          },
          {
            is_short: true,
            text: {
              tag: 'lark_md',
              content: `**周期**\n${intervalLabel}`,
            },
          },
          {
            is_short: true,
            text: {
              tag: 'lark_md',
              content: `**策略**\n${payload.strategyName}`,
            },
          },
          {
            is_short: true,
            text: {
              tag: 'lark_md',
              content: `**信号**\n${signalAction} · ${payload.signalText}`,
            },
          },
          {
            is_short: true,
            text: {
              tag: 'lark_md',
              content: `**参考价格**\n${priceText}`,
            },
          },
          {
            is_short: true,
            text: {
              tag: 'lark_md',
              content: `**K线时间**\n${timeText}`,
            },
          },
        ],
      },
    ];

    if (summaryEntries.length > 0) {
      elements.push({ tag: 'hr' });
      elements.push({
        tag: 'div',
        text: {
          tag: 'lark_md',
          content: `**策略摘要**\n${summaryEntries
            .map(([k, v]) => `• ${k}: ${v}`)
            .join('\n')}`,
        },
      });
    }

    elements.push({
      tag: 'note',
      elements: [
        {
          tag: 'plain_text',
          content: `规则：${payload.ruleName} · TradingBoard 后台监控`,
        },
      ],
    });

    const feishuBody: Record<string, unknown> = {
      msg_type: 'interactive',
      card: {
        config: { wide_screen_mode: true },
        header: {
          template,
          title: {
            tag: 'plain_text',
            content: headerTitle,
          },
        },
        elements,
      },
    };

    if (secret) {
      const tsSec = Math.floor(nowMs / 1000);
      feishuBody.timestamp = String(tsSec);
      feishuBody.sign = buildFeishuSign(tsSec, secret);
    }

    return {
      url: parsedUrl.toString(),
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(feishuBody),
    };
  }

  if (channel.kind === 'bark') {
    const normalizedUrl = new URL(parsedUrl.toString());
    if (normalizedUrl.pathname.length > 1) {
      normalizedUrl.pathname = normalizedUrl.pathname.replace(/\/+$/, '');
    }

    const title = payload.isTest
      ? `[测试推送] TradingBoard 预警通知`
      : `[${signalShort}] ${payload.symbol} ${intervalLabel} · ${payload.signalText}`;

    const bodyLines = [
      `策略：${payload.strategyName}`,
      `方向：${signalAction} | 价格：${priceText}`,
      `时间：${timeText}`,
      `规则：${payload.ruleName}`,
    ];
    if (summaryEntries.length > 0) {
      bodyLines.push(
        `摘要：${summaryEntries.map(([k, v]) => `${k}=${v}`).join(' · ')}`,
      );
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
    };
    if (secret) {
      headers.Authorization = `Bearer ${secret}`;
    }

    const barkBody = {
      title,
      body: bodyLines.join('\n'),
      group: 'TradingBoard',
      level: 'timeSensitive',
      sound: payload.signal === 'buy' ? 'minuet' : 'alarm',
    };

    return {
      url: normalizedUrl.toString(),
      headers,
      body: JSON.stringify(barkBody),
    };
  }

  if (channel.kind === 'generic') {
    const body = JSON.stringify({
      event: payload.isTest ? 'tradingboard.test' : 'tradingboard.signal',
      timestamp: nowMs,
      data: payload,
    });

    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
    };
    if (secret) {
      headers.Authorization = `Bearer ${secret}`;
      headers['X-TradingBoard-Signature'] = crypto
        .createHmac('sha256', secret)
        .update(body)
        .digest('hex');
    }

    return {
      url: parsedUrl.toString(),
      headers,
      body,
    };
  }

  throw new Error(`不支持的 Webhook 渠道类型: ${String(channel.kind)}`);
}

export async function sendWebhookNotification(
  channel: WebhookChannel,
  payload: WebhookSignalPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const req = buildWebhookRequest(channel, payload);

  const res = await fetchImpl(req.url, {
    method: 'POST',
    headers: req.headers,
    body: req.body,
    signal: AbortSignal.timeout(10_000),
  });

  const rawText = await res.text().catch(() => '');

  if (!res.ok) {
    const detail = rawText.trim().slice(0, 200) || res.statusText || 'Unknown Error';
    throw new Error(`Webhook 推送失败 (HTTP ${res.status}): ${detail}`);
  }

  if (channel.kind === 'feishu') {
    let parsed: Record<string, unknown> | null = null;
    try {
      const json = JSON.parse(rawText) as unknown;
      if (json && typeof json === 'object') {
        parsed = json as Record<string, unknown>;
      }
    } catch {
      throw new Error(
        `飞书返回非 JSON 响应: ${rawText.trim().slice(0, 200) || '(empty)'}`,
      );
    }

    if (!parsed || (parsed.code !== 0 && parsed.StatusCode !== 0)) {
      const errCode = parsed?.code ?? parsed?.StatusCode ?? 'unknown';
      const errMsg =
        parsed?.msg ?? parsed?.StatusMessage ?? rawText.trim().slice(0, 200);
      throw new Error(`飞书推送返回错误 (code=${String(errCode)}): ${String(errMsg)}`);
    }
    return;
  }

  if (channel.kind === 'bark' && rawText.trim()) {
    try {
      const json = JSON.parse(rawText) as Record<string, unknown>;
      if (
        json &&
        typeof json === 'object' &&
        typeof json.code === 'number' &&
        json.code !== 200 &&
        json.code !== 0
      ) {
        const msg = typeof json.message === 'string' ? json.message : rawText.slice(0, 200);
        throw new Error(`Bark 推送返回错误 (code=${json.code}): ${msg}`);
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Bark 推送返回错误')) {
        throw err;
      }
      // 非 JSON 成功响应时按 HTTP 2xx 视为成功
    }
  }
}
