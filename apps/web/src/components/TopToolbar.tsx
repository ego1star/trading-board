import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Camera,
  CandlestickChart,
  Check,
  Clock,
  FlaskConical,
  Layers,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Sparkles,
} from 'lucide-react';
import { INTERVAL_META, type IntervalKey } from '@trading-board/shared';
import {
  getTrendColors,
  TIMEZONE_OPTIONS,
  useBoardStore,
  type CandleStyleType,
  type MainIndicatorKey,
  type SubIndicatorKey,
} from '../stores/useBoardStore';
import { formatChangePercent, formatChangeValue, formatPrice } from '../utils/format';

const INTERVALS: IntervalKey[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

const CANDLE_STYLES: Array<{ key: CandleStyleType; label: string }> = [
  { key: 'candle_solid', label: '实心蜡烛' },
  { key: 'candle_stroke', label: '空心蜡烛' },
  { key: 'candle_up_stroke', label: '阳线空心' },
  { key: 'ohlc', label: '美国线 (OHLC)' },
  { key: 'area', label: '分时面积图' },
];

const MAIN_INDICATORS: Array<{ key: MainIndicatorKey; label: string; desc: string }> = [
  { key: 'MA', label: 'MA', desc: '简单移动平均线' },
  { key: 'EMA', label: 'EMA', desc: '指数移动平均线' },
  { key: 'BOLL', label: 'BOLL', desc: '布林带通道' },
];

const SUB_INDICATORS: Array<{ key: SubIndicatorKey; label: string; desc: string }> = [
  { key: 'VOL', label: 'VOL', desc: '成交量柱状图' },
  { key: 'MACD', label: 'MACD', desc: '指数平滑异同均线' },
  { key: 'RSI', label: 'RSI', desc: '相对强弱指标' },
  { key: 'KDJ', label: 'KDJ', desc: '随机指标' },
];

interface TopToolbarProps {
  onScreenshot: () => void;
}

export function TopToolbar({ onScreenshot }: TopToolbarProps) {
  const activeSymbol = useBoardStore((s) => s.activeSymbol);
  const interval = useBoardStore((s) => s.interval);
  const setInterval = useBoardStore((s) => s.setInterval);
  const candleStyle = useBoardStore((s) => s.candleStyle);
  const setCandleStyle = useBoardStore((s) => s.setCandleStyle);
  const mainIndicators = useBoardStore((s) => s.mainIndicators);
  const subIndicators = useBoardStore((s) => s.subIndicators);
  const toggleMainIndicator = useBoardStore((s) => s.toggleMainIndicator);
  const toggleSubIndicator = useBoardStore((s) => s.toggleSubIndicator);
  const timezone = useBoardStore((s) => s.timezone);
  const setTimezone = useBoardStore((s) => s.setTimezone);
  const colorScheme = useBoardStore((s) => s.colorScheme);
  const toggleColorScheme = useBoardStore((s) => s.toggleColorScheme);
  const extendedHours = useBoardStore((s) => s.extendedHours);
  const toggleExtendedHours = useBoardStore((s) => s.toggleExtendedHours);
  const showWatchlist = useBoardStore((s) => s.showWatchlist);
  const toggleWatchlist = useBoardStore((s) => s.toggleWatchlist);
  const setSearchModalOpen = useBoardStore((s) => s.setSearchModalOpen);
  const enabledStrategyIds = useBoardStore((s) => s.enabledStrategyIds);
  const strategyPanelOpen = useBoardStore((s) => s.strategyPanelOpen);
  const setStrategyPanelOpen = useBoardStore((s) => s.setStrategyPanelOpen);
  const strategiesComputing = useBoardStore((s) => s.strategiesComputing);
  const alertPanelOpen = useBoardStore((s) => s.alertPanelOpen);
  const setAlertPanelOpen = useBoardStore((s) => s.setAlertPanelOpen);
  const backtestPanelOpen = useBoardStore((s) => s.backtestPanelOpen);
  const setBacktestPanelOpen = useBoardStore((s) => s.setBacktestPanelOpen);
  const backtestOverlay = useBoardStore((s) => s.backtestOverlay);
  const quote = useBoardStore((s) => s.quotes[s.activeSymbol.id]);

  const [openMenu, setOpenMenu] = useState<'style' | 'indicator' | 'tz' | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const colors = getTrendColors(colorScheme);
  const isUp = (quote?.change ?? 0) >= 0;
  const activeTz = TIMEZONE_OPTIONS.find((t) => t.id === timezone) ?? TIMEZONE_OPTIONS[0];
  const indicatorCount = mainIndicators.length + subIndicators.length;

  return (
    <header
      ref={toolbarRef}
      className="flex h-11 shrink-0 select-none items-center justify-between border-b border-[#242b3d] bg-[#131722] px-2.5 text-xs"
    >
      {/* 左侧：标的切换 + 实时价格 + 周期 + 图表样式 + 指标 */}
      <div className="flex min-w-0 items-center gap-1.5">
        {/* 标的搜索触发按钮 */}
        <button
          onClick={() => setSearchModalOpen(true)}
          className="group flex items-center gap-2 rounded-md border border-[#2a3347] bg-[#1a2030] px-2.5 py-1.5 transition-colors hover:border-[#3d4c6b] hover:bg-[#20283c]"
        >
          <Search className="h-3.5 w-3.5 text-[#8a94a7] group-hover:text-white" />
          <span className="font-mono text-[13px] font-bold tracking-tight text-white">
            {activeSymbol.ticker}
          </span>
          <span
            className={`rounded px-1 py-0.2 text-[10px] font-semibold ${
              activeSymbol.market === 'crypto'
                ? 'bg-amber-500/15 text-amber-400'
                : 'bg-sky-500/15 text-sky-400'
            }`}
          >
            {activeSymbol.market === 'crypto' ? 'CRYPTO' : 'US'}
          </span>
          <kbd className="hidden rounded bg-[#0f131d] px-1 py-0.2 text-[10px] text-[#647087] sm:inline">
            Ctrl+K
          </kbd>
        </button>

        {/* 实时报价摘要 */}
        <div className="hidden items-baseline gap-2 border-r border-[#242b3d] px-2.5 xl:flex">
          <span
            className={`tabular-nums font-mono text-sm font-bold ${
              quote ? (isUp ? colors.upTextClass : colors.downTextClass) : 'text-[#e2e8f0]'
            }`}
          >
            {formatPrice(quote?.price, activeSymbol.pricePrecision)}
          </span>
          {quote && (
            <span
              className={`tabular-nums rounded px-1.5 py-0.5 font-mono text-[11px] font-medium ${
                isUp ? colors.upBgClass : colors.downBgClass
              }`}
            >
              {formatChangeValue(quote.change, activeSymbol.pricePrecision)} (
              {formatChangePercent(quote.changePercent)})
            </span>
          )}
        </div>

        {/* 周期按钮组 */}
        <div className="flex items-center gap-0.5 border-r border-[#242b3d] pr-2">
          {INTERVALS.map((iv) => {
            const active = interval === iv;
            return (
              <button
                key={iv}
                onClick={() => setInterval(iv)}
                className={`rounded px-2 py-1 font-mono text-[11px] font-medium transition-colors ${
                  active
                    ? 'bg-[#2962ff]/20 text-[#5c8dff]'
                    : 'text-[#9aa4b8] hover:bg-[#1d2436] hover:text-white'
                }`}
              >
                {INTERVAL_META[iv].label}
              </button>
            );
          })}
        </div>

        {/* 图表样式下拉 */}
        <div className="relative">
          <button
            onClick={() => setOpenMenu(openMenu === 'style' ? null : 'style')}
            title="图表样式"
            className={`flex items-center gap-1 rounded px-2 py-1.5 transition-colors ${
              openMenu === 'style'
                ? 'bg-[#232b40] text-white'
                : 'text-[#9aa4b8] hover:bg-[#1d2436] hover:text-white'
            }`}
          >
            <CandlestickChart className="h-3.5 w-3.5" />
            <span className="hidden md:inline">样式</span>
          </button>
          {openMenu === 'style' && (
            <div className="absolute left-0 top-full z-40 mt-1.5 w-40 rounded-lg border border-[#2a3347] bg-[#161b28] p-1 shadow-xl">
              {CANDLE_STYLES.map((st) => (
                <button
                  key={st.key}
                  onClick={() => {
                    setCandleStyle(st.key);
                    setOpenMenu(null);
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-[#d1d4dc] hover:bg-[#232c42]"
                >
                  <span>{st.label}</span>
                  {candleStyle === st.key && <Check className="h-3.5 w-3.5 text-[#5c8dff]" />}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 技术指标弹窗 */}
        <div className="relative">
          <button
            onClick={() => setOpenMenu(openMenu === 'indicator' ? null : 'indicator')}
            className={`flex items-center gap-1.5 rounded px-2 py-1.5 transition-colors ${
              openMenu === 'indicator'
                ? 'bg-[#232b40] text-white'
                : 'text-[#9aa4b8] hover:bg-[#1d2436] hover:text-white'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>指标</span>
            <span className="rounded-full bg-[#2962ff]/20 px-1.5 text-[10px] font-semibold text-[#6b98ff]">
              {indicatorCount}
            </span>
          </button>
          {openMenu === 'indicator' && (
            <div className="absolute left-0 top-full z-40 mt-1.5 w-60 rounded-lg border border-[#2a3347] bg-[#161b28] p-2 shadow-2xl">
              <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#647087]">
                主图叠加指标
              </div>
              {MAIN_INDICATORS.map((ind) => {
                const checked = mainIndicators.includes(ind.key);
                return (
                  <button
                    key={ind.key}
                    onClick={() => toggleMainIndicator(ind.key)}
                    className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left hover:bg-[#232c42]"
                  >
                    <div>
                      <span className="font-mono font-semibold text-[#e2e8f0]">{ind.label}</span>
                      <span className="ml-2 text-[11px] text-[#8a94a7]">{ind.desc}</span>
                    </div>
                    {checked && <Check className="h-3.5 w-3.5 text-[#5c8dff]" />}
                  </button>
                );
              })}

              <div className="my-1.5 border-t border-[#242b3d]" />
              <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#647087]">
                副图指标窗口
              </div>
              {SUB_INDICATORS.map((ind) => {
                const checked = subIndicators.includes(ind.key);
                return (
                  <button
                    key={ind.key}
                    onClick={() => toggleSubIndicator(ind.key)}
                    className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left hover:bg-[#232c42]"
                  >
                    <div>
                      <span className="font-mono font-semibold text-[#e2e8f0]">{ind.label}</span>
                      <span className="ml-2 text-[11px] text-[#8a94a7]">{ind.desc}</span>
                    </div>
                    {checked && <Check className="h-3.5 w-3.5 text-[#5c8dff]" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 策略插件抽屉按钮 */}
        <button
          onClick={() => setStrategyPanelOpen(!strategyPanelOpen)}
          title="打开/关闭插拔式看盘策略（缠论 / SMC / 共振 / SuperTrend / Pine / Python桥）"
          className={`flex items-center gap-1.5 rounded px-2 py-1.5 transition-colors ${
            strategyPanelOpen || enabledStrategyIds.length > 0
              ? 'bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/35 hover:bg-indigo-500/30'
              : 'text-[#9aa4b8] hover:bg-[#1d2436] hover:text-white'
          }`}
        >
          {strategiesComputing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Layers className="h-3.5 w-3.5" />
          )}
          <span>策略</span>
          {enabledStrategyIds.length > 0 && (
            <span className="rounded-full bg-indigo-500/30 px-1.5 text-[10px] font-semibold text-indigo-200">
              {enabledStrategyIds.length}
            </span>
          )}
        </button>

        {/* 历史回测抽屉按钮 */}
        <button
          onClick={() => setBacktestPanelOpen(!backtestPanelOpen)}
          title="历史数据回测与资金曲线回放"
          className={`flex items-center gap-1.5 rounded px-2 py-1.5 transition-colors ${
            backtestPanelOpen || backtestOverlay
              ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/35 hover:bg-emerald-500/30'
              : 'text-[#9aa4b8] hover:bg-[#1d2436] hover:text-white'
          }`}
        >
          <FlaskConical className="h-3.5 w-3.5" />
          <span>回测</span>
          {backtestOverlay && (
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          )}
        </button>

        {/* Webhook 预警推送抽屉按钮 */}
        <button
          onClick={() => setAlertPanelOpen(!alertPanelOpen)}
          title="后台监控与飞书 / Bark / Webhook 手机推送"
          className={`flex items-center gap-1.5 rounded px-2 py-1.5 transition-colors ${
            alertPanelOpen
              ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/35 hover:bg-amber-500/30'
              : 'text-[#9aa4b8] hover:bg-[#1d2436] hover:text-white'
          }`}
        >
          <Bell className="h-3.5 w-3.5" />
          <span>预警</span>
        </button>

        {/* 美股盘前盘后开关 */}
        {activeSymbol.market === 'us_stock' && (
          <button
            onClick={toggleExtendedHours}
            title="美股是否包含盘前与盘后交易时段"
            className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] transition-colors ${
              extendedHours
                ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30'
                : 'text-[#8a94a7] hover:bg-[#1d2436] hover:text-white'
            }`}
          >
            <Sparkles className="h-3 w-3" />
            <span>盘前盘后</span>
          </button>
        )}
      </div>

      {/* 右侧：时区、涨跌色、截图、侧栏开关 */}
      <div className="flex shrink-0 items-center gap-1">
        {/* 涨跌配色切换 */}
        <button
          onClick={toggleColorScheme}
          title="切换绿涨红跌 / 红涨绿跌"
          className="hidden items-center gap-1.5 rounded px-2 py-1.5 text-[11px] text-[#9aa4b8] transition-colors hover:bg-[#1d2436] hover:text-white lg:flex"
        >
          <span
            className="inline-block h-2 w-2 rounded-full"
            style={{ backgroundColor: colors.up }}
          />
          <span>{colorScheme === 'intl' ? '绿涨红跌' : '红涨绿跌'}</span>
        </button>

        {/* 时区选择 */}
        <div className="relative">
          <button
            onClick={() => setOpenMenu(openMenu === 'tz' ? null : 'tz')}
            title="切换图表时区"
            className="flex items-center gap-1 rounded px-2 py-1.5 text-[11px] text-[#9aa4b8] transition-colors hover:bg-[#1d2436] hover:text-white"
          >
            <Clock className="h-3.5 w-3.5" />
            <span className="font-mono">{activeTz.short}</span>
          </button>
          {openMenu === 'tz' && (
            <div className="absolute right-0 top-full z-40 mt-1.5 w-44 rounded-lg border border-[#2a3347] bg-[#161b28] p-1 shadow-xl">
              {TIMEZONE_OPTIONS.map((tz) => (
                <button
                  key={tz.id}
                  onClick={() => {
                    setTimezone(tz.id);
                    setOpenMenu(null);
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-[#d1d4dc] hover:bg-[#232c42]"
                >
                  <span>{tz.label}</span>
                  {timezone === tz.id && <Check className="h-3.5 w-3.5 text-[#5c8dff]" />}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 导出图表截图 */}
        <button
          onClick={onScreenshot}
          title="保存高清图表截图 (PNG)"
          className="rounded p-1.5 text-[#9aa4b8] transition-colors hover:bg-[#1d2436] hover:text-white"
        >
          <Camera className="h-4 w-4" />
        </button>

        {/* 折叠/展开右侧自选股 */}
        <button
          onClick={toggleWatchlist}
          title={showWatchlist ? '收起自选列表' : '展开自选列表'}
          className={`rounded p-1.5 transition-colors ${
            showWatchlist
              ? 'bg-[#1f273a] text-[#5c8dff]'
              : 'text-[#9aa4b8] hover:bg-[#1d2436] hover:text-white'
          }`}
        >
          {showWatchlist ? (
            <PanelRightClose className="h-4 w-4" />
          ) : (
            <PanelRightOpen className="h-4 w-4" />
          )}
        </button>
      </div>
    </header>
  );
}
