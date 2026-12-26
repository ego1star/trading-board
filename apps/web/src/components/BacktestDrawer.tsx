import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Eye,
  EyeOff,
  FlaskConical,
  Loader2,
  Play,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  INTERVAL_META,
  type BacktestEquityPoint,
  type BacktestResponse,
  type BacktestTrade,
  type IntervalKey,
  type StrategyAnalysisResult,
  type StrategyKind,
} from '@trading-board/shared';
import { runBacktest } from '../services/backtestApi';
import { getTrendColors, useBoardStore } from '../stores/useBoardStore';
import { formatPrice, inferPrecisionFromPrice } from '../utils/format';

export interface BacktestDrawerProps {
  open: boolean;
  onClose: () => void;
  onApplyOverlay: (overlay: StrategyAnalysisResult | null) => void;
  activeOverlay: StrategyAnalysisResult | null;
}

const BAR_COUNT_OPTIONS = [200, 400, 600, 1000, 1500] as const;

const KIND_LABEL: Record<StrategyKind, string> = {
  builtin: '内置',
  pine: 'Pine',
  local_js: '本地JS',
  http_bridge: 'Python桥',
};

function formatDateTime(ts: number, timezone: string, interval: IntervalKey): string {
  if (!Number.isFinite(ts) || ts <= 0) return '--';
  const date = new Date(ts);
  const isDailyOrMore = interval === '1d' || interval === '1w';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: timezone,
      year: isDailyOrMore ? '2-digit' : undefined,
      month: '2-digit',
      day: '2-digit',
      hour: isDailyOrMore ? undefined : '2-digit',
      minute: isDailyOrMore ? undefined : '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toISOString().slice(isDailyOrMore ? 2 : 5, isDailyOrMore ? 10 : 16);
  }
}

function formatSignedPct(val: number): string {
  if (!Number.isFinite(val)) return '0.00%';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

function formatMoney(val: number, signed = false): string {
  if (!Number.isFinite(val)) return '$0.00';
  const abs = Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (signed) {
    if (val > 0) return `+$${abs}`;
    if (val < 0) return `-$${abs}`;
    return `$${abs}`;
  }
  return val < 0 ? `-$${abs}` : `$${abs}`;
}

function exitReasonBadge(reason: BacktestTrade['exitReason']): {
  label: string;
  cls: string;
} {
  switch (reason) {
    case 'stop_loss':
      return { label: '止损', cls: 'bg-rose-500/15 text-rose-300' };
    case 'take_profit':
      return { label: '止盈', cls: 'bg-emerald-500/15 text-emerald-300' };
    case 'end_of_test':
      return { label: '期末', cls: 'bg-slate-500/20 text-slate-300' };
    case 'signal':
    default:
      return { label: '信号', cls: 'bg-indigo-500/15 text-indigo-300' };
  }
}

function EquityCurveSvg({
  points,
  initialCapital,
  upColor,
  downColor,
  timezone,
  interval,
}: {
  points: BacktestEquityPoint[];
  initialCapital: number;
  upColor: string;
  downColor: string;
  timezone: string;
  interval: IntervalKey;
}) {
  const gradientId = useId();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 380;
  const height = 166;
  const padLeft = 8;
  const padRight = 8;
  const eqTop = 14;
  const eqHeight = 96;
  const eqBottom = eqTop + eqHeight;
  const ddTop = eqBottom + 10;
  const ddHeight = 28;
  const ddBottom = ddTop + ddHeight;
  const plotWidth = width - padLeft - padRight;

  const geometry = useMemo(() => {
    if (points.length === 0) return null;

    let minEq = initialCapital;
    let maxEq = initialCapital;
    let maxDd = 0;
    for (const p of points) {
      if (p.equity < minEq) minEq = p.equity;
      if (p.equity > maxEq) maxEq = p.equity;
      if (p.drawdownPct > maxDd) maxDd = p.drawdownPct;
    }

    const eqSpan = maxEq - minEq;
    const padVal = eqSpan > 0 ? eqSpan * 0.08 : Math.max(1, initialCapital * 0.02);
    const yMin = minEq - padVal;
    const yMax = maxEq + padVal;
    const safeSpan = Math.max(1e-6, yMax - yMin);
    const ddScale = Math.max(1, maxDd);

    const mapX = (idx: number) =>
      points.length <= 1
        ? padLeft + plotWidth / 2
        : padLeft + (idx / (points.length - 1)) * plotWidth;

    const mapEqY = (val: number) =>
      eqTop + ((yMax - val) / safeSpan) * eqHeight;

    const mapDdY = (dd: number) =>
      ddTop + (Math.min(ddScale, Math.max(0, dd)) / ddScale) * ddHeight;

    const coords = points.map((p, idx) => ({
      x: mapX(idx),
      eqY: mapEqY(p.equity),
      ddY: mapDdY(p.drawdownPct),
      point: p,
    }));

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.eqY.toFixed(1)}`)
      .join(' ');

    const first = coords[0]!;
    const last = coords[coords.length - 1]!;
    const areaPath =
      coords.length >= 2
        ? `${linePath} L${last.x.toFixed(1)},${eqBottom.toFixed(1)} L${first.x.toFixed(1)},${eqBottom.toFixed(1)} Z`
        : '';

    const ddLinePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.ddY.toFixed(1)}`)
      .join(' ');
    const ddAreaPath =
      coords.length >= 2
        ? `${ddLinePath} L${last.x.toFixed(1)},${ddTop.toFixed(1)} L${first.x.toFixed(1)},${ddTop.toFixed(1)} Z`
        : '';

    const baseY = mapEqY(initialCapital);
    const finalEquity = last.point.equity;
    const isProfit = finalEquity >= initialCapital;

    return {
      coords,
      linePath,
      areaPath,
      ddLinePath,
      ddAreaPath,
      baseY,
      minEq,
      maxEq,
      maxDd,
      isProfit,
    };
  }, [points, initialCapital, plotWidth]);

  if (!geometry) {
    return (
      <div className="flex h-[120px] items-center justify-center rounded-lg border border-[#242b3d] bg-[#10141e] text-[11px] text-[#6d778c]">
        暂无资金曲线数据
      </div>
    );
  }

  const strokeColor = geometry.isProfit ? upColor : downColor;
  const hovered =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < geometry.coords.length
      ? geometry.coords[hoverIdx]
      : null;

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || points.length === 0) return;
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    const ratio = Math.max(0, Math.min(1, (relX - padLeft) / plotWidth));
    const idx = Math.round(ratio * (points.length - 1));
    setHoverIdx(idx);
  };

  return (
    <div className="rounded-lg border border-[#242b3d] bg-[#10141e] p-2">
      <div className="mb-1 flex items-center justify-between text-[10px] text-[#8a94a7]">
        <span className="font-medium text-[#cbd5e1]">资金曲线 &amp; 回撤</span>
        {hovered ? (
          <span className="tabular-nums font-mono text-[#e2e8f0]">
            {formatDateTime(hovered.point.timestamp, timezone, interval)} ·{' '}
            {formatMoney(hovered.point.equity)} · 回撤{' '}
            {hovered.point.drawdownPct.toFixed(2)}%
          </span>
        ) : (
          <span className="tabular-nums font-mono">
            最高 {formatMoney(geometry.maxEq)} / 最低 {formatMoney(geometry.minEq)}
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="block h-[166px] w-full cursor-crosshair select-none"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.32" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* 背景网格线 */}
        <line
          x1={padLeft}
          y1={eqTop}
          x2={width - padRight}
          y2={eqTop}
          stroke="#1d2436"
          strokeWidth="1"
        />
        <line
          x1={padLeft}
          y1={eqTop + eqHeight / 2}
          x2={width - padRight}
          y2={eqTop + eqHeight / 2}
          stroke="#1d2436"
          strokeWidth="1"
        />
        <line
          x1={padLeft}
          y1={eqBottom}
          x2={width - padRight}
          y2={eqBottom}
          stroke="#242b3d"
          strokeWidth="1"
        />

        {/* 初始资金虚线基准 */}
        <line
          x1={padLeft}
          y1={geometry.baseY}
          x2={width - padRight}
          y2={geometry.baseY}
          stroke="#64748b"
          strokeWidth="1"
          strokeDasharray="4 3"
          opacity="0.7"
        />

        {/* 权益曲线面积填充与主线 */}
        {geometry.areaPath && (
          <path d={geometry.areaPath} fill={`url(#${gradientId})`} />
        )}
        <path
          d={geometry.linePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="1.75"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* 回撤子带 */}
        <line
          x1={padLeft}
          y1={ddTop}
          x2={width - padRight}
          y2={ddTop}
          stroke="#242b3d"
          strokeWidth="1"
        />
        {geometry.ddAreaPath && (
          <path d={geometry.ddAreaPath} fill="rgba(242, 54, 69, 0.2)" />
        )}
        {geometry.coords.length >= 2 && (
          <path
            d={geometry.ddLinePath}
            fill="none"
            stroke="#f23645"
            strokeWidth="1"
            opacity="0.75"
          />
        )}

        {/* 标签 */}
        <text
          x={padLeft + 2}
          y={eqTop + 9}
          fill="#6d778c"
          fontSize="9"
          fontFamily="monospace"
        >
          {formatMoney(geometry.maxEq)}
        </text>
        <text
          x={padLeft + 2}
          y={eqBottom - 3}
          fill="#6d778c"
          fontSize="9"
          fontFamily="monospace"
        >
          {formatMoney(geometry.minEq)}
        </text>
        <text
          x={width - padRight - 2}
          y={Math.max(eqTop + 9, Math.min(eqBottom - 3, geometry.baseY - 3))}
          textAnchor="end"
          fill="#94a3b8"
          fontSize="9"
          fontFamily="monospace"
        >
          基准 {formatMoney(initialCapital)}
        </text>
        <text
          x={padLeft + 2}
          y={ddBottom - 2}
          fill="#f87171"
          fontSize="8.5"
          fontFamily="monospace"
          opacity="0.85"
        >
          回撤峰值 -{geometry.maxDd.toFixed(2)}%
        </text>

        {/* 起止日期 */}
        <text
          x={padLeft + 2}
          y={height - 3}
          fill="#647087"
          fontSize="8.5"
          fontFamily="monospace"
        >
          {formatDateTime(points[0]!.timestamp, timezone, interval)}
        </text>
        <text
          x={width - padRight - 2}
          y={height - 3}
          textAnchor="end"
          fill="#647087"
          fontSize="8.5"
          fontFamily="monospace"
        >
          {formatDateTime(points[points.length - 1]!.timestamp, timezone, interval)}
        </text>

        {/* 悬停十字线与圆点 */}
        {hovered && (
          <>
            <line
              x1={hovered.x}
              y1={eqTop}
              x2={hovered.x}
              y2={ddBottom}
              stroke="#5c8dff"
              strokeWidth="1"
              strokeDasharray="3 2"
              opacity="0.85"
            />
            <circle
              cx={hovered.x}
              cy={hovered.eqY}
              r="3"
              fill={strokeColor}
              stroke="#0f1420"
              strokeWidth="1.5"
            />
          </>
        )}
      </svg>
    </div>
  );
}

export function BacktestDrawer({
  open,
  onClose,
  onApplyOverlay,
  activeOverlay,
}: BacktestDrawerProps) {
  const activeSymbol = useBoardStore((s) => s.activeSymbol);
  const interval = useBoardStore((s) => s.interval);
  const extendedHours = useBoardStore((s) => s.extendedHours);
  const strategies = useBoardStore((s) => s.strategies);
  const enabledStrategyIds = useBoardStore((s) => s.enabledStrategyIds);
  const strategyParams = useBoardStore((s) => s.strategyParams);
  const timezone = useBoardStore((s) => s.timezone);
  const colorScheme = useBoardStore((s) => s.colorScheme);

  const colors = getTrendColors(colorScheme);

  const [strategyId, setStrategyId] = useState<string>(
    enabledStrategyIds[0] ?? strategies[0]?.id ?? 'builtin:chanlun',
  );
  const [barCount, setBarCount] = useState<number>(600);
  const [initialCapital, setInitialCapital] = useState<string>('10000');
  const [feeRatePct, setFeeRatePct] = useState<string>('0.1');
  const [slippagePct, setSlippagePct] = useState<string>('0.05');
  const [positionSizePct, setPositionSizePct] = useState<string>('100');
  const [stopLossPct, setStopLossPct] = useState<string>('');
  const [takeProfitPct, setTakeProfitPct] = useState<string>('');
  const [allowShort, setAllowShort] = useState<boolean>(false);
  const [walkForward, setWalkForward] = useState<boolean>(false);

  const [running, setRunning] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BacktestResponse | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  // 策略列表加载后确保选中项有效
  useEffect(() => {
    if (strategies.length === 0) return;
    if (!strategies.some((s) => s.id === strategyId)) {
      const preferred =
        enabledStrategyIds.find((id) => strategies.some((s) => s.id === id)) ??
        strategies[0]!.id;
      setStrategyId(preferred);
    }
  }, [strategies, enabledStrategyIds, strategyId]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  const parseOptionalPositive = (raw: string): number | undefined => {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const n = Number(trimmed);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };

  const handleRunBacktest = async () => {
    if (!strategyId) {
      setError('请先选择一个回测策略');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setError(null);

    try {
      const capNum = Number(initialCapital);
      const feeNum = Number(feeRatePct);
      const slipNum = Number(slippagePct);
      const posNum = Number(positionSizePct);

      const res = await runBacktest(
        {
          market: activeSymbol.market,
          symbol: activeSymbol.symbol,
          interval,
          strategyId,
          params: strategyParams[strategyId],
          barCount,
          initialCapital: Number.isFinite(capNum) && capNum > 0 ? capNum : 10000,
          feeRatePct: Number.isFinite(feeNum) && feeNum >= 0 ? feeNum : 0.1,
          slippagePct: Number.isFinite(slipNum) && slipNum >= 0 ? slipNum : 0.05,
          positionSizePct: Number.isFinite(posNum) && posNum > 0 ? posNum : 100,
          stopLossPct: parseOptionalPositive(stopLossPct),
          takeProfitPct: parseOptionalPositive(takeProfitPct),
          allowShort,
          walkForward,
          extendedHours,
        },
        controller.signal,
      );

      if (controller.signal.aborted) return;
      setResult(res);
      // 若此前已开启主图回放，则同步刷新叠加层
      if (activeOverlay) {
        onApplyOverlay(res.replayOverlay);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : '回测执行失败');
    } finally {
      if (abortRef.current === controller) {
        setRunning(false);
      }
    }
  };

  const isOverlayApplied = Boolean(
    activeOverlay &&
      result &&
      activeOverlay.strategyId === result.replayOverlay.strategyId &&
      activeOverlay.computedAt === result.replayOverlay.computedAt,
  );

  const isStaleContext = Boolean(
    result &&
      (result.symbol !== activeSymbol.symbol ||
        result.market !== activeSymbol.market ||
        result.interval !== interval),
  );

  const handleToggleOverlay = () => {
    if (isOverlayApplied || (!result && activeOverlay)) {
      onApplyOverlay(null);
    } else if (result) {
      onApplyOverlay(result.replayOverlay);
    }
  };

  return (
    <aside className="flex w-[420px] shrink-0 select-none flex-col border-l border-[#242b3d] bg-[#131722]">
      {/* 头部 */}
      <div className="flex items-center justify-between border-b border-[#242b3d] bg-[#10141e] px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <FlaskConical className="h-4 w-4 text-[#5c8dff]" />
          <span className="text-xs font-semibold tracking-wide text-[#e2e8f0]">
            历史回测引擎
          </span>
          <span className="rounded bg-[#1a2236] px-1.5 py-0.5 font-mono text-[10px] text-[#9aa4b8]">
            {activeSymbol.ticker} · {INTERVAL_META[interval].label}
          </span>
        </div>
        <button
          onClick={onClose}
          className="rounded p-1 text-[#8a94a7] hover:bg-[#1f273a] hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 主内容滚动区 */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {/* 参数配置面板 */}
        <section className="space-y-2.5 rounded-lg border border-[#242b3d] bg-[#151a27] p-3">
          {/* 策略选择 */}
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[#9aa4b8]">
              回测策略
            </label>
            <select
              value={strategyId}
              onChange={(e) => setStrategyId(e.target.value)}
              className="w-full rounded-md border border-[#2a3347] bg-[#161c2c] px-2.5 py-1.5 text-xs text-[#e2e8f0] outline-none focus:border-[#2962ff]"
            >
              {strategies.length === 0 ? (
                <option value={strategyId}>{strategyId}</option>
              ) : (
                strategies.map((meta) => (
                  <option key={meta.id} value={meta.id}>
                    [{KIND_LABEL[meta.kind]}] {meta.name}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* K 线根数 */}
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="font-medium text-[#9aa4b8]">历史 K 线根数</span>
              <span className="tabular-nums font-mono text-[10px] text-[#6d778c]">
                自动翻页缓存
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1">
              {BAR_COUNT_OPTIONS.map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => setBarCount(cnt)}
                  className={`tabular-nums rounded border py-1 font-mono text-[11px] transition-colors ${
                    barCount === cnt
                      ? 'border-[#2962ff] bg-[#2962ff]/20 font-semibold text-[#8fb0ff]'
                      : 'border-[#2a3347] bg-[#161c2c] text-[#9aa4b8] hover:border-[#3d4c6b] hover:text-white'
                  }`}
                >
                  {cnt}
                </button>
              ))}
            </div>
          </div>

          {/* 资金、费率、滑点、仓位 */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-[10px] text-[#8a94a7]">
                初始资金 (USD)
              </label>
              <input
                type="number"
                min={100}
                step={1000}
                value={initialCapital}
                onChange={(e) => setInitialCapital(e.target.value)}
                className="tabular-nums w-full rounded border border-[#2a3347] bg-[#161c2c] px-2 py-1 font-mono text-xs text-[#e2e8f0] outline-none focus:border-[#2962ff]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] text-[#8a94a7]">
                仓位占比 (%)
              </label>
              <input
                type="number"
                min={10}
                max={100}
                step={5}
                value={positionSizePct}
                onChange={(e) => setPositionSizePct(e.target.value)}
                className="tabular-nums w-full rounded border border-[#2a3347] bg-[#161c2c] px-2 py-1 font-mono text-xs text-[#e2e8f0] outline-none focus:border-[#2962ff]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] text-[#8a94a7]">
                单边费率 (%)
              </label>
              <input
                type="number"
                min={0}
                max={5}
                step={0.01}
                value={feeRatePct}
                onChange={(e) => setFeeRatePct(e.target.value)}
                className="tabular-nums w-full rounded border border-[#2a3347] bg-[#161c2c] px-2 py-1 font-mono text-xs text-[#e2e8f0] outline-none focus:border-[#2962ff]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] text-[#8a94a7]">
                单边滑点 (%)
              </label>
              <input
                type="number"
                min={0}
                max={5}
                step={0.01}
                value={slippagePct}
                onChange={(e) => setSlippagePct(e.target.value)}
                className="tabular-nums w-full rounded border border-[#2a3347] bg-[#161c2c] px-2 py-1 font-mono text-xs text-[#e2e8f0] outline-none focus:border-[#2962ff]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] text-[#8a94a7]">
                固定止损 (%)
              </label>
              <input
                type="number"
                min={0.1}
                max={99}
                step={0.5}
                placeholder="不设"
                value={stopLossPct}
                onChange={(e) => setStopLossPct(e.target.value)}
                className="tabular-nums w-full rounded border border-[#2a3347] bg-[#161c2c] px-2 py-1 font-mono text-xs text-[#e2e8f0] placeholder:text-[#556078] outline-none focus:border-[#2962ff]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] text-[#8a94a7]">
                固定止盈 (%)
              </label>
              <input
                type="number"
                min={0.1}
                max={500}
                step={0.5}
                placeholder="不设"
                value={takeProfitPct}
                onChange={(e) => setTakeProfitPct(e.target.value)}
                className="tabular-nums w-full rounded border border-[#2a3347] bg-[#161c2c] px-2 py-1 font-mono text-xs text-[#e2e8f0] placeholder:text-[#556078] outline-none focus:border-[#2962ff]"
              />
            </div>
          </div>

          {/* 开关选项 */}
          <div className="space-y-1.5 rounded-md border border-[#202738] bg-[#10141f] px-2.5 py-2 text-[11px]">
            <label className="flex cursor-pointer items-center justify-between text-[#cbd5e1]">
              <span>允许做空 (双向交易)</span>
              <input
                type="checkbox"
                checked={allowShort}
                onChange={(e) => setAllowShort(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#2962ff]"
              />
            </label>
            <label
              className="flex cursor-pointer items-center justify-between text-[#cbd5e1]"
              title="逐根推进计算前缀 K 线，仅在信号确认后下一根开盘成交，消除缠论/SMC 右肩重绘"
            >
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                <span>严格防未来函数 (Walk-Forward)</span>
              </span>
              <input
                type="checkbox"
                checked={walkForward}
                onChange={(e) => setWalkForward(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#2962ff]"
              />
            </label>
          </div>

          {/* 开始回测按钮 */}
          <button
            type="button"
            disabled={running}
            onClick={handleRunBacktest}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-[#2962ff] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1e53e5] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {running ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>回测计算中...</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>开始回测</span>
              </>
            )}
          </button>
        </section>

        {/* 错误提示 */}
        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 p-2.5 text-[11px] text-rose-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="flex-1 break-all">{error}</span>
            <button
              onClick={() => setError(null)}
              className="shrink-0 text-rose-300/80 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* 若主图已有历史回放叠加但当前面板尚未有结果，提供快捷清除入口 */}
        {!result && activeOverlay && (
          <button
            type="button"
            onClick={() => onApplyOverlay(null)}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/25"
          >
            <EyeOff className="h-3.5 w-3.5" />
            <span>清除主图回放 ({activeOverlay.strategyName})</span>
          </button>
        )}

        {/* 回测结果区 */}
        {result && (
          <div className="space-y-3">
            {/* 标的一致性提示 & 回测元信息 */}
            <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-[#242b3d] bg-[#151a27] px-3 py-2 text-[11px]">
              <div className="flex items-center gap-1.5 text-[#cbd5e1]">
                <Activity className="h-3.5 w-3.5 text-[#5c8dff]" />
                <span className="font-semibold">
                  {result.symbol} · {INTERVAL_META[result.interval].label}
                </span>
                <span className="tabular-nums text-[#7c879e]">
                  ({result.barsTested} 根 / {result.durationMs}ms)
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {result.walkForward && (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                    Walk-Forward
                  </span>
                )}
                {isStaleContext && (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                    图表已切换
                  </span>
                )}
              </div>
            </div>

            {/* 警告横幅 */}
            {result.warnings && result.warnings.length > 0 && (
              <div className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] leading-relaxed text-amber-200">
                {result.warnings.map((warn, idx) => (
                  <div key={idx} className="flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>{warn}</span>
                  </div>
                ))}
              </div>
            )}

            {/* 主图回放叠加切换按钮 */}
            <button
              type="button"
              onClick={handleToggleOverlay}
              className={`flex w-full items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                isOverlayApplied
                  ? 'border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                  : 'border-[#2962ff]/50 bg-[#2962ff]/15 text-[#8fb0ff] hover:bg-[#2962ff]/25'
              }`}
            >
              {isOverlayApplied ? (
                <>
                  <EyeOff className="h-3.5 w-3.5" />
                  <span>清除主图回放</span>
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" />
                  <span>叠加到主图回放 ({result.trades.length} 笔)</span>
                </>
              )}
            </button>

            {/* 核心指标网格 */}
            <div className="grid grid-cols-2 gap-2">
              {/* 总收益率 vs 买入持有 */}
              <div className="rounded-lg border border-[#242b3d] bg-[#151a27] p-2.5">
                <div className="flex items-center justify-between text-[10px] text-[#8a94a7]">
                  <span>总收益率</span>
                  {result.metrics.totalReturnPct >= 0 ? (
                    <TrendingUp className={`h-3 w-3 ${colors.upTextClass}`} />
                  ) : (
                    <TrendingDown className={`h-3 w-3 ${colors.downTextClass}`} />
                  )}
                </div>
                <div
                  className={`tabular-nums mt-1 font-mono text-base font-bold ${
                    result.metrics.totalReturnPct >= 0
                      ? colors.upTextClass
                      : colors.downTextClass
                  }`}
                >
                  {formatSignedPct(result.metrics.totalReturnPct)}
                </div>
                <div className="tabular-nums mt-0.5 text-[10px] text-[#7c879e]">
                  买入持有:{' '}
                  <span
                    className={`font-mono ${
                      result.metrics.buyAndHoldReturnPct >= 0
                        ? colors.upTextClass
                        : colors.downTextClass
                    }`}
                  >
                    {formatSignedPct(result.metrics.buyAndHoldReturnPct)}
                  </span>
                </div>
              </div>

              {/* 最大回撤 */}
              <div className="rounded-lg border border-[#242b3d] bg-[#151a27] p-2.5">
                <div className="text-[10px] text-[#8a94a7]">最大回撤</div>
                <div
                  className={`tabular-nums mt-1 font-mono text-base font-bold ${
                    result.metrics.maxDrawdownPct > 0
                      ? colors.downTextClass
                      : 'text-[#cbd5e1]'
                  }`}
                >
                  -{result.metrics.maxDrawdownPct.toFixed(2)}%
                </div>
                <div className="tabular-nums mt-0.5 font-mono text-[10px] text-[#7c879e]">
                  净值 {formatMoney(result.metrics.finalEquity)}
                </div>
              </div>

              {/* 胜率 */}
              <div className="rounded-lg border border-[#242b3d] bg-[#151a27] p-2.5">
                <div className="text-[10px] text-[#8a94a7]">胜率</div>
                <div className="tabular-nums mt-1 font-mono text-sm font-semibold text-[#e2e8f0]">
                  {result.metrics.winRatePct.toFixed(1)}%
                </div>
                <div className="tabular-nums mt-0.5 font-mono text-[10px] text-[#7c879e]">
                  盈 {result.metrics.winningTrades} / 亏 {result.metrics.losingTrades}
                </div>
              </div>

              {/* 盈亏比 */}
              <div className="rounded-lg border border-[#242b3d] bg-[#151a27] p-2.5">
                <div className="text-[10px] text-[#8a94a7]">盈亏比 (PF)</div>
                <div
                  className={`tabular-nums mt-1 font-mono text-sm font-semibold ${
                    result.metrics.profitFactor >= 1.2
                      ? colors.upTextClass
                      : result.metrics.profitFactor > 0 &&
                          result.metrics.profitFactor < 1
                        ? colors.downTextClass
                        : 'text-[#e2e8f0]'
                  }`}
                >
                  {result.metrics.profitFactor.toFixed(2)}
                </div>
                <div className="tabular-nums mt-0.5 font-mono text-[10px] text-[#7c879e]">
                  均盈 {formatSignedPct(result.metrics.avgWinPct)} / 均亏{' '}
                  {formatSignedPct(result.metrics.avgLossPct)}
                </div>
              </div>

              {/* 夏普比率 */}
              <div className="rounded-lg border border-[#242b3d] bg-[#151a27] p-2.5">
                <div className="text-[10px] text-[#8a94a7]">年化夏普比率</div>
                <div
                  className={`tabular-nums mt-1 font-mono text-sm font-semibold ${
                    result.metrics.sharpeRatio >= 1
                      ? colors.upTextClass
                      : result.metrics.sharpeRatio < 0
                        ? colors.downTextClass
                        : 'text-[#e2e8f0]'
                  }`}
                >
                  {result.metrics.sharpeRatio.toFixed(2)}
                </div>
                <div className="tabular-nums mt-0.5 font-mono text-[10px] text-[#7c879e]">
                  数据源: {result.provider}
                </div>
              </div>

              {/* 总交易次数与手续费 */}
              <div className="rounded-lg border border-[#242b3d] bg-[#151a27] p-2.5">
                <div className="text-[10px] text-[#8a94a7]">交易笔数与费用</div>
                <div className="tabular-nums mt-1 font-mono text-sm font-semibold text-[#e2e8f0]">
                  {result.metrics.totalTrades} 笔
                </div>
                <div className="tabular-nums mt-0.5 font-mono text-[10px] text-[#7c879e]">
                  累计手续费 {formatMoney(result.metrics.totalFees)}
                </div>
              </div>
            </div>

            {/* SVG 资金曲线 */}
            <EquityCurveSvg
              points={result.equityCurve}
              initialCapital={result.metrics.initialCapital}
              upColor={colors.up}
              downColor={colors.down}
              timezone={timezone}
              interval={result.interval}
            />

            {/* 交易明细表 */}
            <section className="overflow-hidden rounded-lg border border-[#242b3d] bg-[#151a27]">
              <div className="flex items-center justify-between border-b border-[#242b3d] bg-[#10141e] px-3 py-2 text-[11px]">
                <span className="font-semibold text-[#e2e8f0]">
                  交易明细 ({result.trades.length} 笔)
                </span>
                <span className="text-[10px] text-[#7c879e]">
                  下一根开盘成交
                </span>
              </div>

              {result.trades.length === 0 ? (
                <div className="px-3 py-6 text-center text-[11px] text-[#6d778c]">
                  当前回测区间未触发交易信号
                </div>
              ) : (
                <div className="max-h-[260px] overflow-auto">
                  <table className="w-full border-collapse text-left text-[10px]">
                    <thead className="sticky top-0 bg-[#121725] text-[#7c879e]">
                      <tr className="border-b border-[#242b3d]">
                        <th className="px-2 py-1.5 font-medium">方向</th>
                        <th className="px-2 py-1.5 font-medium">入场 / 出场</th>
                        <th className="px-2 py-1.5 text-right font-medium">盈亏</th>
                        <th className="px-2 py-1.5 text-right font-medium">平仓</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1e2536]">
                      {result.trades.map((trade) => {
                        const badge = exitReasonBadge(trade.exitReason);
                        const isWin = trade.pnl >= 0;
                        const pricePrec =
                          result.symbol === activeSymbol.symbol
                            ? activeSymbol.pricePrecision
                            : inferPrecisionFromPrice(trade.entryPrice, 2);

                        return (
                          <tr
                            key={trade.id}
                            className="hover:bg-[#1a2134]/70"
                          >
                            <td className="px-2 py-1.5 align-top">
                              <span
                                className={`inline-block rounded px-1.5 py-0.5 font-semibold ${
                                  trade.side === 'long'
                                    ? colors.upBgClass
                                    : colors.downBgClass
                                }`}
                              >
                                {trade.side === 'long' ? '多' : '空'}
                              </span>
                              <div className="mt-0.5 max-w-[54px] truncate text-[9px] text-[#6d778c]">
                                {trade.entryReason}
                              </div>
                            </td>
                            <td className="tabular-nums px-2 py-1.5 align-top font-mono text-[#cbd5e1]">
                              <div className="flex items-center gap-1">
                                <span className="text-[#7c879e]">
                                  {formatDateTime(
                                    trade.entryTime,
                                    timezone,
                                    result.interval,
                                  )}
                                </span>
                                <span>{formatPrice(trade.entryPrice, pricePrec)}</span>
                              </div>
                              <div className="mt-0.5 flex items-center gap-1">
                                <span className="text-[#7c879e]">
                                  {formatDateTime(
                                    trade.exitTime,
                                    timezone,
                                    result.interval,
                                  )}
                                </span>
                                <span>{formatPrice(trade.exitPrice, pricePrec)}</span>
                              </div>
                            </td>
                            <td
                              className={`tabular-nums px-2 py-1.5 text-right align-top font-mono font-medium ${
                                isWin ? colors.upTextClass : colors.downTextClass
                              }`}
                            >
                              <div>{formatSignedPct(trade.pnlPct)}</div>
                              <div className="mt-0.5 text-[9.5px] opacity-85">
                                {formatMoney(trade.pnl, true)}
                              </div>
                            </td>
                            <td className="px-2 py-1.5 text-right align-top">
                              <span
                                className={`inline-block rounded px-1.5 py-0.5 text-[9.5px] font-medium ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {/* 底部说明 */}
      <div className="border-t border-[#242b3d] bg-[#10141e] px-3 py-2 text-[10px] leading-relaxed text-[#6d778c]">
        撮合规则：信号产生后严格在下一根 K 线开盘价计入滑点与手续费成交；同根同时触及止损与止盈时保守优先执行止损。
      </div>
    </aside>
  );
}
