import type {
  AlertLogEntry,
  AlertRule,
  AlertsStateResponse,
  CreateAlertRuleRequest,
  CreateWebhookChannelRequest,
  TestWebhookRequest,
  WebhookChannel,
} from '@trading-board/shared';

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let errText = `HTTP ${res.status}`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) errText = json.error;
    } catch {
      // ignore non-json error bodies
    }
    throw new Error(errText);
  }
  return (await res.json()) as T;
}

export function fetchAlertsState(): Promise<AlertsStateResponse> {
  return apiRequest<AlertsStateResponse>('/api/alerts');
}

export function createWebhookChannel(
  payload: CreateWebhookChannelRequest,
): Promise<{ ok: true; channel: WebhookChannel; state: AlertsStateResponse }> {
  return apiRequest('/api/alerts/channels', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function updateWebhookChannel(
  id: string,
  patch: Partial<Pick<WebhookChannel, 'name' | 'url' | 'secret' | 'enabled'>>,
): Promise<{ ok: true; channel: WebhookChannel; state: AlertsStateResponse }> {
  return apiRequest(`/api/alerts/channels/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export function deleteWebhookChannel(
  id: string,
): Promise<{ ok: true; state: AlertsStateResponse }> {
  return apiRequest(`/api/alerts/channels/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function createAlertRule(
  payload: CreateAlertRuleRequest,
): Promise<{ ok: true; rule: AlertRule; state: AlertsStateResponse }> {
  return apiRequest('/api/alerts/rules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function updateAlertRule(
  id: string,
  patch: Partial<
    Pick<
      AlertRule,
      'name' | 'enabled' | 'direction' | 'cooldownMinutes' | 'strategyIds' | 'channelIds'
    >
  >,
): Promise<{ ok: true; rule: AlertRule; state: AlertsStateResponse }> {
  return apiRequest(`/api/alerts/rules/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export function deleteAlertRule(
  id: string,
): Promise<{ ok: true; state: AlertsStateResponse }> {
  return apiRequest(`/api/alerts/rules/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function checkAlertRuleNow(
  id: string,
): Promise<{ ok: true; triggered: AlertLogEntry[]; state: AlertsStateResponse }> {
  return apiRequest(`/api/alerts/rules/${encodeURIComponent(id)}/check`, {
    method: 'POST',
  });
}

export function sendTestWebhook(
  payload: TestWebhookRequest,
): Promise<{ ok: true; channelName: string }> {
  return apiRequest('/api/alerts/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}
