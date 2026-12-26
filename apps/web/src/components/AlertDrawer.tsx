import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Webhook,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  INTERVAL_META,
  type AlertRule,
  type AlertsStateResponse,
  type IntervalKey,
  type MarketType,
  type WebhookChannelKind,
} from '@trading-board/shared';
import {
  checkAlertRuleNow,
  createAlertRule,
  createWebhookChannel,
  deleteAlertRule,
  deleteWebhookChannel,
  fetchAlertsState,
  sendTestWebhook,
  updateAlertRule,
  updateWebhookChannel,
} from '../services/alertsApi';
import { useBoardStore } from '../stores/useBoardStore';

type DrawerTab = 'channels' | 'rules' | 'logs';

interface ToastMessage {
  kind: 'success' | 'error';
  text: string;
}

const CHANNEL_KIND_META: Record<
  WebhookChannelKind,
  {
    label: string;
    short: string;
    badgeCls: string;
    defaultName: string;
    urlPlaceholder: string;
    secretLabel: string;
    secretPlaceholder: string;
    guide: string;
  }
> = {
  feishu: {
    label: '飞书机器人',
    short: '飞书',
    badgeCls: 'bg-sky-500/15 text-sky-300',
    defaultName: '飞书交易信号群',
    urlPlaceholder: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxxxxxxx',
    secretLabel: '加签密钥（可选）',
    secretPlaceholder: '开启签名校验时粘贴 SEC... 密钥',
    guide:
      '飞书群设置 → 群机器人 → 添加自定义机器人，复制 Webhook 地址。如勾选「签名校验」，将密钥填入下方即可自动 HMAC 加签。',
  },
  bark: {
    label: 'Bark (iOS)',
    short: 'Bark',
    badgeCls: 'bg-amber-500/15 text-amber-300',
    defaultName: 'iPhone Bark 强提醒',
    urlPlaceholder: 'https://api.day.app/你的Key',
    secretLabel: 'Bearer Token（可选）',
    secretPlaceholder: '官方服务器留空，自建鉴权可填写',
    guide:
      '在 iPhone 安装 Bark App 并复制形如 https://api.day.app/你的Key 的地址，推送自带 timeSensitive 强提醒铃声。',
  },
  generic: {
    label: '通用 Webhook',
    short: '通用',
    badgeCls: 'bg-emerald-500/15 text-emerald-300',
    defaultName: '自定义 Webhook',
    urlPlaceholder: 'https://your-server.example.com/tradingboard/webhook',
    secretLabel: '密钥 / Bearer Token（可选）',
    secretPlaceholder: '附加 Authorization 与 X-TradingBoard-Signature',
    guide:
      '接收 POST JSON ({ event, timestamp, data })。填写密钥后将自动附带 Bearer Token 与 HMAC-SHA256 签名请求头。',
  },
};

const DIRECTION_LABELS: Record<AlertRule['direction'], string> = {
  both: '双向信号',
  buy: '仅买入',
  sell: '仅卖出',
};

const INTERVAL_KEYS = Object.keys(INTERVAL_META) as IntervalKey[];

function formatTime(ts?: number): string {
  if (!ts) return '—';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatPrice(price: number): string {
  if (!Number.isFinite(price)) return '—';
  const abs = Math.abs(price);
  if (abs >= 1000) return price.toFixed(2);
  if (abs >= 1) return price.toFixed(4).replace(/\.?0+$/, '');
  return price.toFixed(8).replace(/\.?0+$/, '');
}

export function AlertDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const activeSymbol = useBoardStore((s) => s.activeSymbol);
  const activeInterval = useBoardStore((s) => s.interval);
  const strategies = useBoardStore((s) => s.strategies);
  const enabledStrategyIds = useBoardStore((s) => s.enabledStrategyIds);

  const [tab, setTab] = useState<DrawerTab>('channels');
  const [state, setState] = useState<AlertsStateResponse>({
    watcherRunning: false,
    channels: [],
    rules: [],
    logs: [],
  });
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // 渠道表单状态
  const [channelFormOpen, setChannelFormOpen] = useState(false);
  const [chKind, setChKind] = useState<WebhookChannelKind>('feishu');
  const [chName, setChName] = useState(CHANNEL_KIND_META.feishu.defaultName);
  const [chUrl, setChUrl] = useState('');
  const [chSecret, setChSecret] = useState('');
  const [chSubmitting, setChSubmitting] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  // 规则表单状态
  const [ruleFormOpen, setRuleFormOpen] = useState(false);
  const [ruleName, setRuleName] = useState('');
  const [ruleMarket, setRuleMarket] = useState<MarketType>(activeSymbol.market);
  const [ruleSymbol, setRuleSymbol] = useState(activeSymbol.symbol);
  const [ruleInterval, setRuleInterval] = useState<IntervalKey>(activeInterval);
  const [ruleDirection, setRuleDirection] = useState<AlertRule['direction']>('both');
  const [ruleCooldown, setRuleCooldown] = useState(30);
  const [ruleStrategyIds, setRuleStrategyIds] = useState<string[]>([]);
  const [ruleChannelIds, setRuleChannelIds] = useState<string[]>([]);
  const [ruleSubmitting, setRuleSubmitting] = useState(false);
  const [checkingRuleId, setCheckingRuleId] = useState<string | null>(null);
  const ruleInitializedRef = useRef(false);

  const strategyNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of strategies) map.set(s.id, s.name);
    return map;
  }, [strategies]);

  const channelMap = useMemo(() => {
    const map = new Map<string, (typeof state.channels)[number]>();
    for (const c of state.channels) map.set(c.id, c);
    return map;
  }, [state.channels]);

  const showToast = useCallback((kind: ToastMessage['kind'], text: string) => {
    setToast({ kind, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const loadState = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const next = await fetchAlertsState();
        setState(next);
        if (next.channels.length === 0) {
          setChannelFormOpen(true);
        } else {
          setRuleChannelIds((prev) => {
            const validPrev = prev.filter((id) =>
              next.channels.some((c) => c.id === id),
            );
            if (validPrev.length > 0) return validPrev;
            const enabled = next.channels.filter((c) => c.enabled).map((c) => c.id);
            return enabled.length > 0 ? enabled : next.channels.map((c) => c.id);
          });
        }
        if (next.rules.length === 0) {
          setRuleFormOpen(true);
        }
      } catch (err) {
        showToast(
          'error',
          err instanceof Error ? err.message : '加载预警配置失败',
        );
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    if (open) {
      void loadState();
    }
  }, [open, loadState]);

  const fillRuleFromCurrentChart = useCallback(() => {
    const defaultStrategies =
      enabledStrategyIds.length > 0
        ? [...enabledStrategyIds]
        : strategies.length > 0
          ? [strategies[0]!.id]
          : [];
    const defaultChannels = state.channels
      .filter((c) => c.enabled)
      .map((c) => c.id);

    setRuleMarket(activeSymbol.market);
    setRuleSymbol(activeSymbol.symbol);
    setRuleInterval(activeInterval);
    setRuleName(
      `${activeSymbol.ticker} ${INTERVAL_META[activeInterval].label} 策略预警`,
    );
    setRuleStrategyIds(defaultStrategies);
    setRuleChannelIds(
      defaultChannels.length > 0
        ? defaultChannels
        : state.channels.map((c) => c.id),
    );
    setRuleFormOpen(true);
  }, [
    activeInterval,
    activeSymbol.market,
    activeSymbol.symbol,
    activeSymbol.ticker,
    enabledStrategyIds,
    state.channels,
    strategies,
  ]);

  // 初次打开抽屉时自动预填一次当前图表标的（避免清空输入框时被覆盖）
  useEffect(() => {
    if (open && !ruleInitializedRef.current && activeSymbol) {
      ruleInitializedRef.current = true;
      fillRuleFromCurrentChart();
    }
  }, [open, activeSymbol, fillRuleFromCurrentChart]);

  if (!open) return null;

  const handleSelectChannelKind = (nextKind: WebhookChannelKind) => {
    const prevDefault = CHANNEL_KIND_META[chKind].defaultName;
    setChKind(nextKind);
    if (!chName.trim() || chName === prevDefault) {
      setChName(CHANNEL_KIND_META[nextKind].defaultName);
    }
  };

  const handleCreateChannel = async () => {
    setChSubmitting(true);
    try {
      const res = await createWebhookChannel({
        name: chName,
        kind: chKind,
        url: chUrl,
        secret: chSecret.trim() || undefined,
      });
      setState(res.state);
      setChUrl('');
      setChSecret('');
      setChannelFormOpen(false);
      showToast('success', `已添加推送渠道「${res.channel.name}」`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '添加渠道失败');
    } finally {
      setChSubmitting(false);
    }
  };

  const handlePreviewTestChannel = async () => {
    setTestingId('__preview__');
    try {
      await sendTestWebhook({
        kind: chKind,
        url: chUrl,
        secret: chSecret.trim() || undefined,
      });
      showToast('success', '测试消息已发送，请检查飞书 / Bark / 目标端是否收到');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '测试发送失败');
    } finally {
      setTestingId(null);
    }
  };

  const handleTestSavedChannel = async (channelId: string) => {
    setTestingId(channelId);
    try {
      const res = await sendTestWebhook({ channelId });
      showToast('success', `测试推送成功：${res.channelName}`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '测试推送失败');
    } finally {
      setTestingId(null);
    }
  };

  const handleToggleChannel = async (id: string, enabled: boolean) => {
    try {
      const res = await updateWebhookChannel(id, { enabled });
      setState(res.state);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '更新渠道状态失败');
    }
  };

  const handleDeleteChannel = async (id: string, name: string) => {
    try {
      const res = await deleteWebhookChannel(id);
      setState(res.state);
      setRuleChannelIds((prev) => prev.filter((cid) => cid !== id));
      showToast('success', `已删除渠道「${name}」`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '删除渠道失败');
    }
  };

  const toggleRuleSelection = (
    id: string,
    setter: React.Dispatch<React.SetStateAction<string[]>>,
  ) => {
    setter((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleCreateRule = async () => {
    setRuleSubmitting(true);
    try {
      const res = await createAlertRule({
        name: ruleName,
        market: ruleMarket,
        symbol: ruleSymbol,
        interval: ruleInterval,
        strategyIds: ruleStrategyIds,
        channelIds: ruleChannelIds,
        direction: ruleDirection,
        cooldownMinutes: Number.isFinite(ruleCooldown) ? Math.max(0, ruleCooldown) : 30,
      });
      setState(res.state);
      setRuleFormOpen(false);
      showToast('success', `已创建监控规则「${res.rule.name}」`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '创建监控规则失败');
    } finally {
      setRuleSubmitting(false);
    }
  };

  const handleToggleRule = async (id: string, enabled: boolean) => {
    try {
      const res = await updateAlertRule(id, { enabled });
      setState(res.state);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '更新规则状态失败');
    }
  };

  const handleCheckRuleNow = async (rule: AlertRule) => {
    setCheckingRuleId(rule.id);
    try {
      const res = await checkAlertRuleNow(rule.id);
      setState(res.state);
      if (res.triggered.length > 0) {
        const okCount = res.triggered.filter((l) => l.success).length;
        const failCount = res.triggered.length - okCount;
        if (failCount > 0) {
          showToast(
            'error',
            `检测到信号：成功 ${okCount} 条，失败 ${failCount} 条（详见日志）`,
          );
        } else {
          showToast('success', `检测完成：已触发并成功推送 ${okCount} 条信号`);
        }
      } else {
        showToast('success', `检测完成：${rule.symbol} 最近已收盘 K 线暂无新信号`);
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '立即检测失败');
    } finally {
      setCheckingRuleId(null);
    }
  };

  const handleDeleteRule = async (id: string, name: string) => {
    try {
      const res = await deleteAlertRule(id);
      setState(res.state);
      showToast('success', `已删除监控规则「${name}」`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '删除规则失败');
    }
  };

  const kindMeta = CHANNEL_KIND_META[chKind];

  return (
    <aside className="flex w-[380px] shrink-0 select-none flex-col border-l border-[#242b3d] bg-[#131722]">
      {/* 顶部标题栏 */}
      <div className="flex items-center justify-between border-b border-[#242b3d] px-3 py-2.5">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-[#5c8dff]" />
          <span className="text-xs font-semibold tracking-wide text-[#e2e8f0]">
            后台预警与 Webhook 推送
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
              state.watcherRunning
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'bg-[#1f273a] text-[#8a94a7]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                state.watcherRunning ? 'bg-emerald-400' : 'bg-[#647087]'
              }`}
            />
            {state.watcherRunning ? '巡检中' : '未启动'}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => void loadState()}
            disabled={loading}
            title="刷新预警状态"
            className="rounded p-1 text-[#8a94a7] hover:bg-[#1f273a] hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={onClose}
            className="rounded p-1 text-[#8a94a7] hover:bg-[#1f273a] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 3 Tab 切换栏 */}
      <div className="grid grid-cols-3 border-b border-[#242b3d] bg-[#10141e] text-xs">
        {(
          [
            { key: 'channels', label: '推送渠道', count: state.channels.length },
            { key: 'rules', label: '监控规则', count: state.rules.length },
            { key: 'logs', label: '推送日志', count: state.logs.length },
          ] as const
        ).map((item) => {
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              onClick={() => setTab(item.key)}
              className={`flex items-center justify-center gap-1.5 border-b-2 py-2.5 font-medium transition-colors ${
                active
                  ? 'border-[#2962ff] text-white'
                  : 'border-transparent text-[#8a94a7] hover:text-[#d1d4dc]'
              }`}
            >
              <span>{item.label}</span>
              <span
                className={`tabular-nums rounded px-1.5 py-0.2 text-[10px] ${
                  active
                    ? 'bg-[#2962ff]/20 text-[#8db1ff]'
                    : 'bg-[#1a2030] text-[#7c879e]'
                }`}
              >
                {item.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* 内联 Toast 反馈条 */}
      {toast && (
        <div
          className={`mx-2.5 mt-2.5 flex items-start justify-between gap-2 rounded-md border px-2.5 py-2 text-[11px] leading-relaxed ${
            toast.kind === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
          }`}
        >
          <div className="flex items-start gap-1.5">
            {toast.kind === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            ) : (
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            )}
            <span className="break-all">{toast.text}</span>
          </div>
          <button
            onClick={() => setToast(null)}
            className="shrink-0 opacity-75 hover:opacity-100"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* 主体内容区 */}
      <div className="flex-1 space-y-2.5 overflow-y-auto p-2.5">
        {/* ===== Tab 1: 推送渠道 ===== */}
        {tab === 'channels' && (
          <>
            {state.channels.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#2a3347] bg-[#10141e] p-4 text-center text-[11px] text-[#8a94a7]">
                <Webhook className="mx-auto mb-1.5 h-5 w-5 text-[#5c8dff]/80" />
                尚未配置推送渠道，请在下方添加飞书、Bark 或通用 Webhook。
              </div>
            ) : (
              <div className="space-y-2">
                {state.channels.map((ch) => {
                  const meta = CHANNEL_KIND_META[ch.kind];
                  const isTesting = testingId === ch.id;
                  return (
                    <div
                      key={ch.id}
                      className={`rounded-lg border p-2.5 transition-colors ${
                        ch.enabled
                          ? 'border-[#2962ff]/40 bg-[#182034]'
                          : 'border-[#242b3d] bg-[#151a27] opacity-80'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={ch.enabled}
                          onChange={(e) =>
                            void handleToggleChannel(ch.id, e.target.checked)
                          }
                          className="mt-0.5 h-3.5 w-3.5 cursor-pointer accent-[#2962ff]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate text-xs font-semibold text-[#f1f5f9]">
                              {ch.name}
                            </span>
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.2 text-[10px] font-medium ${meta.badgeCls}`}
                            >
                              {meta.short}
                            </span>
                          </div>
                          <div className="mt-1 truncate font-mono text-[10px] text-[#8a94a7]">
                            {ch.url}
                          </div>
                          <div className="mt-2 flex items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5 text-[10px] text-[#6d778c]">
                              {ch.secret ? (
                                <span className="inline-flex items-center gap-0.5 text-emerald-400/90">
                                  <ShieldCheck className="h-3 w-3" />
                                  已配置密钥
                                </span>
                              ) : (
                                <span>无签名密钥</span>
                              )}
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => void handleTestSavedChannel(ch.id)}
                                disabled={isTesting}
                                className="inline-flex items-center gap-1 rounded border border-[#2a3347] bg-[#1a2235] px-2 py-1 text-[11px] text-[#cbd5e1] transition-colors hover:border-[#3d4c6b] hover:text-white disabled:opacity-50"
                              >
                                {isTesting ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Send className="h-3 w-3" />
                                )}
                                发送测试
                              </button>
                              <button
                                onClick={() => void handleDeleteChannel(ch.id, ch.name)}
                                title="删除渠道"
                                className="rounded p-1 text-[#7c879e] hover:bg-rose-500/15 hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* 折叠/展开新增渠道表单 */}
            <div className="overflow-hidden rounded-lg border border-[#242b3d] bg-[#10141e]">
              <button
                onClick={() => setChannelFormOpen((v) => !v)}
                className="flex w-full items-center justify-between px-3 py-2.5 text-xs font-medium text-[#e2e8f0] hover:bg-[#161c2c]"
              >
                <span className="flex items-center gap-1.5">
                  <Plus className="h-3.5 w-3.5 text-[#5c8dff]" />
                  新增推送渠道
                </span>
                {channelFormOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#8a94a7]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#8a94a7]" />
                )}
              </button>

              {channelFormOpen && (
                <div className="space-y-2.5 border-t border-[#242b3d] p-3 text-[11px]">
                  {/* 渠道类型切换 */}
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['feishu', 'bark', 'generic'] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => handleSelectChannelKind(k)}
                        className={`rounded-md border px-2 py-1.5 text-center font-medium transition-colors ${
                          chKind === k
                            ? 'border-[#2962ff] bg-[#2962ff]/15 text-white'
                            : 'border-[#242b3d] bg-[#151a27] text-[#8a94a7] hover:text-white'
                        }`}
                      >
                        {CHANNEL_KIND_META[k].label}
                      </button>
                    ))}
                  </div>

                  {/* 配置指引 */}
                  <div className="rounded-md border border-[#242b3d] bg-[#0c1018] px-2.5 py-2 leading-relaxed text-[#8a94a7]">
                    {kindMeta.guide}
                  </div>

                  <div>
                    <label className="mb-1 block text-[#9aa4b8]">渠道名称</label>
                    <input
                      value={chName}
                      onChange={(e) => setChName(e.target.value)}
                      placeholder={kindMeta.defaultName}
                      className="w-full rounded-md border border-[#2a3347] bg-[#161c2c] px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#2962ff]"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[#9aa4b8]">Webhook 地址</label>
                    <input
                      value={chUrl}
                      onChange={(e) => setChUrl(e.target.value)}
                      placeholder={kindMeta.urlPlaceholder}
                      className="w-full rounded-md border border-[#2a3347] bg-[#161c2c] px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-[#2962ff]"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[#9aa4b8]">
                      {kindMeta.secretLabel}
                    </label>
                    <input
                      type="password"
                      value={chSecret}
                      onChange={(e) => setChSecret(e.target.value)}
                      placeholder={kindMeta.secretPlaceholder}
                      className="w-full rounded-md border border-[#2a3347] bg-[#161c2c] px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-[#2962ff]"
                    />
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={!chUrl.trim() || testingId === '__preview__'}
                      onClick={() => void handlePreviewTestChannel()}
                      className="flex items-center justify-center gap-1 rounded-md border border-[#2a3347] bg-[#1a2235] px-2.5 py-1.5 text-xs text-[#cbd5e1] transition-colors hover:border-[#3d4c6b] hover:text-white disabled:opacity-50"
                    >
                      {testingId === '__preview__' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      发送测试
                    </button>
                    <button
                      type="button"
                      disabled={chSubmitting || !chName.trim() || !chUrl.trim()}
                      onClick={() => void handleCreateChannel()}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-[#2962ff] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1e53e5] disabled:opacity-50"
                    >
                      {chSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      保存推送渠道
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* ===== Tab 2: 监控规则 ===== */}
        {tab === 'rules' && (
          <>
            {/* 一键快速新建按钮 */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={fillRuleFromCurrentChart}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-[#2962ff] px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1e53e5]"
              >
                <Zap className="h-3.5 w-3.5" />
                使用当前图表 ({activeSymbol.ticker} ·{' '}
                {INTERVAL_META[activeInterval].label}) 新建规则
              </button>
            </div>

            {/* 折叠/展开新建规则表单 */}
            <div className="overflow-hidden rounded-lg border border-[#242b3d] bg-[#10141e]">
              <button
                onClick={() => setRuleFormOpen((v) => !v)}
                className="flex w-full items-center justify-between px-3 py-2.5 text-xs font-medium text-[#e2e8f0] hover:bg-[#161c2c]"
              >
                <span className="flex items-center gap-1.5">
                  <Plus className="h-3.5 w-3.5 text-[#5c8dff]" />
                  新建监控规则
                </span>
                {ruleFormOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#8a94a7]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#8a94a7]" />
                )}
              </button>

              {ruleFormOpen && (
                <div className="space-y-2.5 border-t border-[#242b3d] p-3 text-[11px]">
                  <div>
                    <label className="mb-1 block text-[#9aa4b8]">规则名称</label>
                    <input
                      value={ruleName}
                      onChange={(e) => setRuleName(e.target.value)}
                      placeholder="例如：BTC 15m 缠论买卖点监控"
                      className="w-full rounded-md border border-[#2a3347] bg-[#161c2c] px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#2962ff]"
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="mb-1 block text-[#9aa4b8]">市场</label>
                      <select
                        value={ruleMarket}
                        onChange={(e) => setRuleMarket(e.target.value as MarketType)}
                        className="w-full rounded-md border border-[#2a3347] bg-[#161c2c] px-2 py-1.5 text-xs text-white outline-none focus:border-[#2962ff]"
                      >
                        <option value="crypto">加密</option>
                        <option value="us_stock">美股</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[#9aa4b8]">标的代码</label>
                      <input
                        value={ruleSymbol}
                        onChange={(e) => setRuleSymbol(e.target.value.toUpperCase())}
                        placeholder="BTC-USDT"
                        className="w-full rounded-md border border-[#2a3347] bg-[#161c2c] px-2 py-1.5 font-mono text-xs text-white outline-none focus:border-[#2962ff]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[#9aa4b8]">周期</label>
                      <select
                        value={ruleInterval}
                        onChange={(e) => setRuleInterval(e.target.value as IntervalKey)}
                        className="w-full rounded-md border border-[#2a3347] bg-[#161c2c] px-2 py-1.5 font-mono text-xs text-white outline-none focus:border-[#2962ff]"
                      >
                        {INTERVAL_KEYS.map((iv) => (
                          <option key={iv} value={iv}>
                            {INTERVAL_META[iv].label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[#9aa4b8]">信号方向</label>
                      <select
                        value={ruleDirection}
                        onChange={(e) =>
                          setRuleDirection(e.target.value as AlertRule['direction'])
                        }
                        className="w-full rounded-md border border-[#2a3347] bg-[#161c2c] px-2 py-1.5 text-xs text-white outline-none focus:border-[#2962ff]"
                      >
                        <option value="both">双向（买入 + 卖出）</option>
                        <option value="buy">仅买入信号</option>
                        <option value="sell">仅卖出信号</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[#9aa4b8]">
                        冷却间隔（分钟）
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={1440}
                        value={ruleCooldown}
                        onChange={(e) => setRuleCooldown(Number(e.target.value))}
                        className="tabular-nums w-full rounded-md border border-[#2a3347] bg-[#161c2c] px-2 py-1.5 font-mono text-xs text-white outline-none focus:border-[#2962ff]"
                      />
                    </div>
                  </div>

                  {/* 多选策略 */}
                  <div>
                    <label className="mb-1.5 block text-[#9aa4b8]">
                      监控策略（多选）
                    </label>
                    {strategies.length === 0 ? (
                      <div className="rounded border border-[#242b3d] bg-[#151a27] px-2.5 py-2 text-[#6d778c]">
                        暂无可用策略列表
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {strategies.map((s) => {
                          const selected = ruleStrategyIds.includes(s.id);
                          return (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() =>
                                toggleRuleSelection(s.id, setRuleStrategyIds)
                              }
                              className={`rounded-md border px-2 py-1 text-[11px] transition-colors ${
                                selected
                                  ? 'border-[#2962ff] bg-[#2962ff]/20 text-white'
                                  : 'border-[#242b3d] bg-[#151a27] text-[#8a94a7] hover:text-white'
                              }`}
                            >
                              {s.name}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* 多选推送渠道 */}
                  <div>
                    <label className="mb-1.5 block text-[#9aa4b8]">
                      推送渠道（多选）
                    </label>
                    {state.channels.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => setTab('channels')}
                        className="w-full rounded-md border border-dashed border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-left text-amber-300 hover:bg-amber-500/15"
                      >
                        尚未配置推送渠道，点击前往「推送渠道」添加 →
                      </button>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {state.channels.map((c) => {
                          const selected = ruleChannelIds.includes(c.id);
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() =>
                                toggleRuleSelection(c.id, setRuleChannelIds)
                              }
                              className={`rounded-md border px-2 py-1 text-[11px] transition-colors ${
                                selected
                                  ? 'border-[#2962ff] bg-[#2962ff]/20 text-white'
                                  : 'border-[#242b3d] bg-[#151a27] text-[#8a94a7] hover:text-white'
                              }`}
                            >
                              {c.name}
                              {!c.enabled && ' (已停用)'}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={
                      ruleSubmitting ||
                      !ruleName.trim() ||
                      !ruleSymbol.trim() ||
                      ruleStrategyIds.length === 0 ||
                      ruleChannelIds.length === 0
                    }
                    onClick={() => void handleCreateRule()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[#2962ff] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1e53e5] disabled:opacity-50"
                  >
                    {ruleSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    创建监控规则
                  </button>
                </div>
              )}
            </div>

            {/* 规则列表 */}
            {state.rules.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#2a3347] bg-[#10141e] p-4 text-center text-[11px] text-[#8a94a7]">
                暂无监控规则，可点击上方按钮一键以当前图表创建。
              </div>
            ) : (
              <div className="space-y-2">
                {state.rules.map((rule) => {
                  const isChecking = checkingRuleId === rule.id;
                  return (
                    <div
                      key={rule.id}
                      className={`rounded-lg border p-2.5 transition-colors ${
                        rule.enabled
                          ? 'border-[#2962ff]/40 bg-[#182034]'
                          : 'border-[#242b3d] bg-[#151a27] opacity-80'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={(e) =>
                            void handleToggleRule(rule.id, e.target.checked)
                          }
                          className="mt-0.5 h-3.5 w-3.5 cursor-pointer accent-[#2962ff]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate text-xs font-semibold text-[#f1f5f9]">
                              {rule.name}
                            </span>
                            <span className="shrink-0 rounded bg-[#0f1420] px-1.5 py-0.5 font-mono text-[10px] text-[#8db1ff]">
                              {rule.symbol} · {INTERVAL_META[rule.interval]?.label ?? rule.interval}
                            </span>
                          </div>

                          <div className="mt-1.5 flex flex-wrap gap-1 text-[10px]">
                            <span className="rounded bg-[#0f1420] px-1.5 py-0.5 text-[#cbd5e1]">
                              {rule.market === 'crypto' ? '加密' : '美股'}
                            </span>
                            <span className="rounded bg-[#0f1420] px-1.5 py-0.5 text-[#cbd5e1]">
                              {DIRECTION_LABELS[rule.direction]}
                            </span>
                            <span className="tabular-nums rounded bg-[#0f1420] px-1.5 py-0.5 text-[#9aa4b8]">
                              冷却 {rule.cooldownMinutes}m
                            </span>
                          </div>

                          {/* 策略与渠道标签 */}
                          <div className="mt-1.5 flex flex-wrap gap-1 text-[10px]">
                            {rule.strategyIds.map((sid) => (
                              <span
                                key={sid}
                                className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-indigo-300"
                              >
                                {strategyNameMap.get(sid) ?? sid}
                              </span>
                            ))}
                            {rule.channelIds.map((cid) => {
                              const ch = channelMap.get(cid);
                              return (
                                <span
                                  key={cid}
                                  className="rounded bg-sky-500/15 px-1.5 py-0.5 text-sky-300"
                                >
                                  {ch ? ch.name : cid}
                                </span>
                              );
                            })}
                          </div>

                          {/* 报错状态 */}
                          {rule.lastError && (
                            <div className="mt-2 flex items-start gap-1.5 rounded bg-rose-500/10 p-1.5 text-[10px] text-rose-300">
                              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                              <span className="break-all">{rule.lastError}</span>
                            </div>
                          )}

                          {/* 底部巡检时间与操作按钮 */}
                          <div className="mt-2 flex items-center justify-between gap-1 text-[10px] text-[#7c879e]">
                            <div className="flex flex-col">
                              <span className="inline-flex items-center gap-1">
                                <Clock className="h-3 w-3" />
                                检查: {formatTime(rule.lastCheckedAt)}
                              </span>
                              {rule.lastTriggeredAt && (
                                <span className="text-emerald-400/90">
                                  触发: {formatTime(rule.lastTriggeredAt)}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => void handleCheckRuleNow(rule)}
                                disabled={isChecking}
                                className="inline-flex items-center gap-1 rounded border border-[#2a3347] bg-[#1a2235] px-2 py-1 text-[11px] text-[#cbd5e1] transition-colors hover:border-[#3d4c6b] hover:text-white disabled:opacity-50"
                              >
                                {isChecking ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Play className="h-3 w-3" />
                                )}
                                立即检测
                              </button>
                              <button
                                onClick={() => void handleDeleteRule(rule.id, rule.name)}
                                title="删除规则"
                                className="rounded p-1 text-[#7c879e] hover:bg-rose-500/15 hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* ===== Tab 3: 推送日志 ===== */}
        {tab === 'logs' && (
          <>
            <div className="flex items-center justify-between text-[11px] text-[#8a94a7]">
              <span>最近推送记录（最多保留 100 条）</span>
              <button
                onClick={() => void loadState()}
                disabled={loading}
                className="inline-flex items-center gap-1 rounded border border-[#2a3347] bg-[#1a2235] px-2 py-1 text-[11px] text-[#cbd5e1] hover:border-[#3d4c6b] hover:text-white disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                刷新
              </button>
            </div>

            {state.logs.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#2a3347] bg-[#10141e] p-6 text-center text-[11px] text-[#8a94a7]">
                暂无推送日志，触发买卖信号后将在此显示发送结果。
              </div>
            ) : (
              <div className="space-y-2">
                {state.logs.map((entry) => {
                  const kindInfo = CHANNEL_KIND_META[entry.channelKind];
                  return (
                    <div
                      key={entry.id}
                      className={`rounded-lg border p-2.5 text-[11px] ${
                        entry.success
                          ? 'border-[#242b3d] bg-[#151a27]'
                          : 'border-rose-500/30 bg-rose-500/5'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex min-w-0 items-center gap-1.5">
                          {entry.success ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                          )}
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.2 text-[10px] font-semibold ${
                              entry.signal === 'buy'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {entry.signal === 'buy' ? '买入' : '卖出'}
                          </span>
                          <span className="truncate font-mono font-semibold text-[#f1f5f9]">
                            {entry.symbol}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-[#8a94a7]">
                            {INTERVAL_META[entry.interval]?.label ?? entry.interval}
                          </span>
                        </div>
                        <span className="tabular-nums shrink-0 font-mono text-[10px] text-[#6d778c]">
                          {formatTime(entry.sentAt)}
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 text-[10px] text-[#9aa4b8]">
                        <span className="truncate">
                          {entry.strategyName} ·{' '}
                          <strong className="text-[#e2e8f0]">{entry.signalText}</strong>
                        </span>
                        <span className="tabular-nums font-mono text-[#cbd5e1]">
                          @{formatPrice(entry.price)}
                        </span>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-1 text-[10px] text-[#7c879e]">
                        <span className="truncate">规则：{entry.ruleName}</span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.2 ${kindInfo.badgeCls}`}
                        >
                          {entry.channelName}
                        </span>
                      </div>

                      {!entry.success && entry.error && (
                        <div className="mt-1.5 rounded bg-rose-500/10 px-2 py-1 text-[10px] text-rose-300 break-all">
                          {entry.error}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* 底部说明 */}
      <div className="border-t border-[#242b3d] bg-[#10141e] px-3 py-2 text-[10px] leading-relaxed text-[#6d778c]">
        后台每 20 秒检测已收盘 K 线并按 (规则/策略/K线/方向) 去重防重绘，关闭浏览器后仍持续推送。
      </div>
    </aside>
  );
}
