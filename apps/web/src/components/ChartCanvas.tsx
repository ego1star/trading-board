import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  dispose,
  init,
  type Chart,
  type DeepPartial,
  type KLineData,
  type OverlayCreate,
  type Point,
  type Styles,
} from 'klinecharts';
import { AlertCircle, ArrowRightToLine, Loader2, RefreshCw } from 'lucide-react';
import {
  INTERVAL_META,
  type BarData,
  type IntervalKey,
  type KlinesResponse,
  type MarketType,
  type SymbolInfo,
} from '@trading-board/shared';
import {
  clearStrategyOverlays,
  ensureStrategyOverlaysRegistered,
  renderStrategyResultsOnChart,
} from '../chart/strategyOverlays';
import { fetchKlines, runStrategiesBatch } from '../services/api';
import { marketWsClient } from '../services/wsClient';
import {
  getTrendColors,
  useBoardStore,
  type CandleStyleType,
  type ColorScheme,
  type MainIndicatorKey,
  type SubIndicatorKey,
} from '../stores/useBoardStore';
import { inferPrecisionFromPrice } from '../utils/format';

export interface ChartCanvasHandle {
  startDrawing: (overlayName: string) => void;
  cancelDrawing: () => void;
  clearDrawings: () => void;
  takeScreenshot: () => void;
}

interface SavedOverlay {
  name: string;
  points: Array<Partial<Point>>;
  mode?: 'normal' | 'weak_magnet' | 'strong_magnet';
}

const DRAWING_GROUP_ID = 'user_drawings';
const DRAWING_STORAGE_PREFIX = 'tb_drawings_v1:';

function buildChartStyles(
  candleStyle: CandleStyleType,
  colorScheme: ColorScheme,
): DeepPartial<Styles> {
  const c = getTrendColors(colorScheme);
  return {
    grid: {
      show: true,
      horizontal: {
        show: true,
        size: 1,
        color: '#1b2131',
        style: 'solid',
      },
      vertical: {
        show: true,
        size: 1,
        color: '#1b2131',
        style: 'solid',
      },
    },
    candle: {
      type: candleStyle,
      bar: {
        compareRule: 'current_open',
        upColor: c.up,
        downColor: c.down,
        noChangeColor: '#888888',
        upBorderColor: c.up,
        downBorderColor: c.down,
        noChangeBorderColor: '#888888',
        upWickColor: c.up,
        downWickColor: c.down,
        noChangeWickColor: '#888888',
      },
      area: {
        lineSize: 2,
        lineColor: '#2962ff',
        value: 'close',
        smooth: false,
        backgroundColor: [
          { offset: 0, color: 'rgba(41, 98, 255, 0.02)' },
          { offset: 1, color: 'rgba(41, 98, 255, 0.28)' },
        ],
        point: {
          show: true,
          color: '#2962ff',
          radius: 4,
          rippleColor: 'rgba(41, 98, 255, 0.35)',
          rippleRadius: 8,
          animation: true,
          animationDuration: 1000,
        },
      },
      priceMark: {
        show: true,
        high: {
          show: true,
          color: '#9aa4b8',
          textOffset: 5,
          textSize: 10,
        },
        low: {
          show: true,
          color: '#9aa4b8',
          textOffset: 5,
          textSize: 10,
        },
        last: {
          show: true,
          upColor: c.up,
          downColor: c.down,
          noChangeColor: '#888888',
          line: {
            show: true,
            style: 'dashed',
            dashedValue: [4, 4],
            size: 1,
          },
          text: {
            show: true,
            size: 11,
            paddingLeft: 5,
            paddingTop: 3,
            paddingRight: 5,
            paddingBottom: 3,
            color: '#ffffff',
            borderRadius: 3,
          },
        },
      },
      tooltip: {
        showRule: 'always',
        showType: 'standard',
        offsetLeft: 8,
        offsetTop: 6,
        title: {
          show: true,
          size: 12,
          color: '#cbd5e1',
          weight: 600,
        },
        legend: {
          size: 11,
          color: '#9aa4b8',
          marginTop: 4,
          marginRight: 10,
        },
      },
    },
    indicator: {
      bars: [
        {
          style: 'fill',
          borderStyle: 'solid',
          borderSize: 1,
          borderDashedValue: [2, 2],
          upColor: c.upAlpha,
          downColor: c.downAlpha,
          noChangeColor: 'rgba(136,136,136,0.35)',
        },
      ],
      lines: [
        { size: 1.2, style: 'solid', smooth: false, color: '#f59e0b', dashedValue: [2, 2] },
        { size: 1.2, style: 'solid', smooth: false, color: '#a855f7', dashedValue: [2, 2] },
        { size: 1.2, style: 'solid', smooth: false, color: '#38bdf8', dashedValue: [2, 2] },
        { size: 1.2, style: 'solid', smooth: false, color: '#ec4899', dashedValue: [2, 2] },
        { size: 1.2, style: 'solid', smooth: false, color: '#22c55e', dashedValue: [2, 2] },
      ],
      tooltip: {
        showRule: 'always',
        showType: 'standard',
        title: {
          show: true,
          showName: true,
          showParams: true,
          size: 11,
          color: '#8a94a7',
        },
        legend: {
          size: 11,
          color: '#9aa4b8',
        },
      },
    },
    xAxis: {
      axisLine: { show: true, color: '#242b3d', size: 1 },
      tickLine: { show: true, size: 1, length: 3, color: '#242b3d' },
      tickText: { color: '#7c879e', size: 11 },
    },
    yAxis: {
      axisLine: { show: true, color: '#242b3d', size: 1 },
      tickLine: { show: true, size: 1, length: 3, color: '#242b3d' },
      tickText: { color: '#7c879e', size: 11 },
    },
    separator: {
      size: 1,
      color: '#242b3d',
      fill: true,
      activeBackgroundColor: 'rgba(41, 98, 255, 0.25)',
    },
    crosshair: {
      show: true,
      horizontal: {
        show: true,
        line: { show: true, style: 'dashed', dashedValue: [4, 3], size: 1, color: '#5b6782' },
        text: {
          show: true,
          color: '#ffffff',
          size: 11,
          backgroundColor: '#2962ff',
          borderRadius: 3,
          paddingLeft: 5,
          paddingRight: 5,
          paddingTop: 3,
          paddingBottom: 3,
        },
      },
      vertical: {
        show: true,
        line: { show: true, style: 'dashed', dashedValue: [4, 3], size: 1, color: '#5b6782' },
        text: {
          show: true,
          color: '#ffffff',
          size: 11,
          backgroundColor: '#2962ff',
          borderRadius: 3,
          paddingLeft: 5,
          paddingRight: 5,
          paddingTop: 3,
          paddingBottom: 3,
        },
      },
    },
    overlay: {
      line: { color: '#3b82f6', size: 1.5, style: 'solid', smooth: false, dashedValue: [4, 4] },
      point: {
        color: '#3b82f6',
        borderColor: 'rgba(59, 130, 246, 0.35)',
        borderSize: 3,
        radius: 4,
        activeColor: '#60a5fa',
        activeBorderColor: 'rgba(96, 165, 250, 0.45)',
        activeBorderSize: 4,
        activeRadius: 5,
      },
      text: {
        color: '#ffffff',
        backgroundColor: '#2962ff',
        size: 11,
        borderRadius: 3,
        paddingLeft: 5,
        paddingRight: 5,
        paddingTop: 2,
        paddingBottom: 2,
      },
    },
  };
}

function loadSavedDrawings(symbolId: string): SavedOverlay[] {
  try {
    const raw = localStorage.getItem(`${DRAWING_STORAGE_PREFIX}${symbolId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedOverlay[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistDrawings(chart: Chart, symbolId: string): void {
  try {
    const overlays = chart.getOverlays({ groupId: DRAWING_GROUP_ID });
    const serialized: SavedOverlay[] = overlays
      .filter((ov) => ov.points && ov.points.length > 0)
      .map((ov) => ({
        name: ov.name,
        mode: ov.mode,
        points: ov.points.map((pt) => ({
          timestamp: pt.timestamp,
          value: pt.value,
        })),
      }));
    localStorage.setItem(
      `${DRAWING_STORAGE_PREFIX}${symbolId}`,
      JSON.stringify(serialized),
    );
  } catch {
    // 忽略存储限额异常
  }
}

function toChartSymbol(s: SymbolInfo) {
  return {
    ticker: s.ticker,
    pricePrecision: s.pricePrecision,
    volumePrecision: s.volumePrecision,
    market: s.market,
    rawSymbol: s.symbol,
    symbolId: s.id,
  };
}

function toChartPeriod(interval: IntervalKey) {
  const meta = INTERVAL_META[interval];
  return {
    span: meta.span,
    type: meta.type,
  };
}

export const ChartCanvas = forwardRef<ChartCanvasHandle>(function ChartCanvas(_, ref) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<Chart | null>(null);
  const activeWsUnsubRef = useRef<(() => void) | null>(null);
  const subPaneMapRef = useRef<Map<SubIndicatorKey, string>>(new Map());
  const requestSeqRef = useRef(0);
  const realtimeStrategyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDrawingIdRef = useRef<string | null>(null);
  const prefetchedInitRef = useRef<{
    key: string;
    response: KlinesResponse;
    at: number;
  } | null>(null);

  const activeSymbol = useBoardStore((s) => s.activeSymbol);
  const interval = useBoardStore((s) => s.interval);
  const candleStyle = useBoardStore((s) => s.candleStyle);
  const mainIndicators = useBoardStore((s) => s.mainIndicators);
  const subIndicators = useBoardStore((s) => s.subIndicators);
  const timezone = useBoardStore((s) => s.timezone);
  const colorScheme = useBoardStore((s) => s.colorScheme);
  const extendedHours = useBoardStore((s) => s.extendedHours);
  const drawingsVisible = useBoardStore((s) => s.drawingsVisible);
  const magnetMode = useBoardStore((s) => s.magnetMode);
  const enabledStrategyIds = useBoardStore((s) => s.enabledStrategyIds);
  const strategyParams = useBoardStore((s) => s.strategyParams);
  const strategyResults = useBoardStore((s) => s.strategyResults);
  const backtestOverlay = useBoardStore((s) => s.backtestOverlay);

  const [barsRevision, setBarsRevision] = useState(0);

  // 用 ref 给 KLineChart 异步 DataLoader 闭包读取最新设置
  const latestStateRef = useRef({
    activeSymbol,
    interval,
    extendedHours,
    drawingsVisible,
    magnetMode,
  });
  latestStateRef.current = {
    activeSymbol,
    interval,
    extendedHours,
    drawingsVisible,
    magnetMode,
  };

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const attachOverlayCallbacks = useCallback(
    (symbolId: string, base: OverlayCreate): OverlayCreate => ({
      ...base,
      groupId: DRAWING_GROUP_ID,
      visible: latestStateRef.current.drawingsVisible,
      onDrawEnd: ({ chart, overlay }) => {
        if (pendingDrawingIdRef.current === overlay.id) {
          pendingDrawingIdRef.current = null;
        }
        useBoardStore.getState().setActiveDrawingTool(null);
        persistDrawings(chart, symbolId);
      },
      onPressedMoveEnd: ({ chart }) => {
        persistDrawings(chart, symbolId);
      },
      onRightClick: ({ chart, overlay }) => {
        if (pendingDrawingIdRef.current === overlay.id) {
          pendingDrawingIdRef.current = null;
          useBoardStore.getState().setActiveDrawingTool(null);
        }
        chart.removeOverlay({ id: overlay.id });
        persistDrawings(chart, symbolId);
      },
      onRemoved: ({ chart, overlay }) => {
        if (pendingDrawingIdRef.current === overlay.id) {
          pendingDrawingIdRef.current = null;
        }
        persistDrawings(chart, symbolId);
      },
    }),
    [],
  );

  const restoreDrawingsForSymbol = useCallback(
    (chart: Chart, symbolId: string) => {
      chart.removeOverlay({ groupId: DRAWING_GROUP_ID });
      const saved = loadSavedDrawings(symbolId);
      if (saved.length === 0) return;

      for (const item of saved) {
        chart.createOverlay(
          attachOverlayCallbacks(symbolId, {
            name: item.name,
            mode: item.mode ?? 'normal',
            points: item.points,
          }),
        );
      }
    },
    [attachOverlayCallbacks],
  );

  const cancelPendingDrawing = useCallback(() => {
    const chart = chartRef.current;
    if (chart && pendingDrawingIdRef.current) {
      chart.removeOverlay({ id: pendingDrawingIdRef.current });
      pendingDrawingIdRef.current = null;
    }
    useBoardStore.getState().setActiveDrawingTool(null);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      startDrawing: (overlayName: string) => {
        const chart = chartRef.current;
        if (!chart) return;
        if (pendingDrawingIdRef.current) {
          chart.removeOverlay({ id: pendingDrawingIdRef.current });
          pendingDrawingIdRef.current = null;
        }
        const symbolId = latestStateRef.current.activeSymbol.id;
        const created = chart.createOverlay(
          attachOverlayCallbacks(symbolId, {
            name: overlayName,
            mode: latestStateRef.current.magnetMode ? 'weak_magnet' : 'normal',
          }),
        );
        if (typeof created === 'string') {
          pendingDrawingIdRef.current = created;
        }
      },
      cancelDrawing: () => {
        cancelPendingDrawing();
      },
      clearDrawings: () => {
        const chart = chartRef.current;
        if (!chart) return;
        pendingDrawingIdRef.current = null;
        const symbolId = latestStateRef.current.activeSymbol.id;
        chart.removeOverlay({ groupId: DRAWING_GROUP_ID });
        persistDrawings(chart, symbolId);
        useBoardStore.getState().setActiveDrawingTool(null);
      },
      takeScreenshot: () => {
        const chart = chartRef.current;
        if (!chart) return;
        const url = chart.getConvertPictureUrl(true, 'png', '#0d1017');
        const link = document.createElement('a');
        const s = latestStateRef.current.activeSymbol;
        link.href = url;
        link.download = `${s.symbol}_${latestStateRef.current.interval}_${Date.now()}.png`;
        link.click();
      },
    }),
    [attachOverlayCallbacks, cancelPendingDrawing],
  );

  // 按 ESC 取消当前未完成的画线工具
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const st = useBoardStore.getState();
      if (st.searchModalOpen || st.strategyImportOpen) return;
      if (pendingDrawingIdRef.current || st.activeDrawingTool) {
        cancelPendingDrawing();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cancelPendingDrawing]);

  // 1. 初始化 KLineChart v10 实例与 DataLoader
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    ensureStrategyOverlaysRegistered();
    const initialState = useBoardStore.getState();
    const chart = init(el, {
      locale: 'zh-CN',
      timezone: initialState.timezone,
      styles: buildChartStyles(initialState.candleStyle, initialState.colorScheme),
      zoomAnchor: 'cursor',
    });
    if (!chart) return;
    chartRef.current = chart;

    chart.setDataLoader({
      getBars: async ({ type, timestamp, symbol, callback }) => {
        if (type === 'backward') {
          callback([], { backward: false });
          return;
        }

        const market = (symbol.market as MarketType) ?? latestStateRef.current.activeSymbol.market;
        const rawSymbol =
          (symbol.rawSymbol as string) ?? latestStateRef.current.activeSymbol.symbol;
        const symbolId =
          (symbol.symbolId as string) ?? latestStateRef.current.activeSymbol.id;
        const curInterval = latestStateRef.current.interval;
        const extHours = latestStateRef.current.extendedHours;

        const seq = type === 'init' ? ++requestSeqRef.current : requestSeqRef.current;
        const cacheKey = `${symbolId}|${curInterval}|${extHours}`;
        const cached =
          type === 'init' &&
          prefetchedInitRef.current &&
          prefetchedInitRef.current.key === cacheKey &&
          Date.now() - prefetchedInitRef.current.at < 3_000
            ? prefetchedInitRef.current.response
            : null;
        if (cached) {
          prefetchedInitRef.current = null;
        }

        if (type === 'init' && !cached) {
          setLoading(true);
          setError(null);
        }

        try {
          const res =
            cached ??
            (await fetchKlines({
              market,
              symbol: rawSymbol,
              interval: curInterval,
              before: type === 'forward' && timestamp ? timestamp : undefined,
              limit: 260,
              extendedHours: extHours,
            }));

          // 防止快速切换标的导致旧请求覆盖新图表
          if (seq !== requestSeqRef.current) return;

          const bars: KLineData[] = res.bars.map((b) => ({ ...b }));

          // 如果上游返回了动态精度（如小币种/低价股），缓存首屏数据并切换精度，避免重复 HTTP 请求
          const latestBar = bars[bars.length - 1];
          if (type === 'init' && latestBar) {
            const bestPrecision =
              res.symbol.pricePrecision ??
              inferPrecisionFromPrice(latestBar.close, symbol.pricePrecision);
            if (
              bestPrecision !== symbol.pricePrecision &&
              bestPrecision !== latestStateRef.current.activeSymbol.pricePrecision
            ) {
              prefetchedInitRef.current = { key: cacheKey, response: res, at: Date.now() };
              useBoardStore
                .getState()
                .updateActiveSymbolMeta({ pricePrecision: bestPrecision });
              return;
            }
            useBoardStore
              .getState()
              .patchSingleQuoteFromBar(
                symbolId,
                market,
                rawSymbol,
                latestBar.close,
                res.provider,
              );
          }

          callback(bars, {
            forward: res.hasMore,
            backward: false,
          });

          const total = chart.getDataList().length;
          useBoardStore.getState().setChartMeta(res.provider, total);
          setBarsRevision((v) => v + 1);

          if (type === 'init') {
            setLoading(false);
            restoreDrawingsForSymbol(chart, symbolId);
          }
        } catch (err) {
          if (seq !== requestSeqRef.current) return;
          callback([], { forward: false, backward: false });
          if (type === 'init') {
            setLoading(false);
            setError(err instanceof Error ? err.message : '加载 K 线失败');
          }
        }
      },

      subscribeBar: ({ symbol, callback }) => {
        activeWsUnsubRef.current?.();
        const market = (symbol.market as MarketType) ?? latestStateRef.current.activeSymbol.market;
        const rawSymbol =
          (symbol.rawSymbol as string) ?? latestStateRef.current.activeSymbol.symbol;
        const symbolId =
          (symbol.symbolId as string) ?? latestStateRef.current.activeSymbol.id;
        const curInterval = latestStateRef.current.interval;
        const extHours = latestStateRef.current.extendedHours;

        activeWsUnsubRef.current = marketWsClient.subscribeBar(
          market,
          rawSymbol,
          curInterval,
          extHours,
          (bar, provider) => {
            callback({ ...bar });
            const total = chart.getDataList().length;
            useBoardStore.getState().setChartMeta(provider, total);
            useBoardStore
              .getState()
              .patchSingleQuoteFromBar(symbolId, market, rawSymbol, bar.close, provider);
            // 实时行情节流刷新策略（每 900ms 最多重算一次，保证丝滑不抖动）
            if (!realtimeStrategyTimerRef.current) {
              realtimeStrategyTimerRef.current = setTimeout(() => {
                realtimeStrategyTimerRef.current = null;
                setBarsRevision((v) => v + 1);
              }, 900);
            }
          },
        );
      },

      unsubscribeBar: () => {
        activeWsUnsubRef.current?.();
        activeWsUnsubRef.current = null;
      },
    });

    // 首次绑定标的与周期（触发 init 加载）
    chart.setSymbol(toChartSymbol(initialState.activeSymbol));
    chart.setPeriod(toChartPeriod(initialState.interval));

    // 容器尺寸变化自适应
    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    // WS 断线重连后自动补帧，避免出现 K 线缺口
    const unsubReconnect = marketWsClient.onReconnect(() => {
      chart.resetData();
    });

    return () => {
      if (realtimeStrategyTimerRef.current) {
        clearTimeout(realtimeStrategyTimerRef.current);
        realtimeStrategyTimerRef.current = null;
      }
      unsubReconnect();
      ro.disconnect();
      activeWsUnsubRef.current?.();
      activeWsUnsubRef.current = null;
      subPaneMapRef.current.clear();
      dispose(el);
      chartRef.current = null;
    };
  }, [restoreDrawingsForSymbol]);

  // 2. 切换标的 / 周期 / 精度 / 盘前盘后开关
  const prevKeyRef = useRef<string>('');
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const nextKey = `${activeSymbol.id}|${activeSymbol.pricePrecision}|${interval}|${extendedHours}`;
    if (!prevKeyRef.current) {
      prevKeyRef.current = nextKey;
      return;
    }
    if (prevKeyRef.current === nextKey) return;
    const prevParts = prevKeyRef.current.split('|');
    prevKeyRef.current = nextKey;

    const symbolChanged = prevParts[0] !== activeSymbol.id || prevParts[1] !== String(activeSymbol.pricePrecision);
    const intervalChanged = prevParts[2] !== interval;
    const extChanged = prevParts[3] !== String(extendedHours);

    if (symbolChanged) {
      chart.setSymbol(toChartSymbol(activeSymbol));
    }
    if (intervalChanged) {
      chart.setPeriod(toChartPeriod(interval));
    }
    if (extChanged && !symbolChanged && !intervalChanged && activeSymbol.market === 'us_stock') {
      chart.resetData();
    }
  }, [activeSymbol, interval, extendedHours]);

  // 3. 同步蜡烛样式与涨跌配色
  useEffect(() => {
    chartRef.current?.setStyles(buildChartStyles(candleStyle, colorScheme));
  }, [candleStyle, colorScheme]);

  // 4. 同步时区
  useEffect(() => {
    chartRef.current?.setTimezone(timezone);
  }, [timezone]);

  // 5. 同步主图指标
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const allMain: MainIndicatorKey[] = ['MA', 'EMA', 'BOLL'];
    const existing = new Set(
      chart.getIndicators({ paneId: 'candle_pane' }).map((i) => i.name),
    );

    for (const name of allMain) {
      const wanted = mainIndicators.includes(name);
      if (wanted && !existing.has(name)) {
        chart.createIndicator({ name, paneId: 'candle_pane' }, true);
      } else if (!wanted && existing.has(name)) {
        chart.removeIndicator({ paneId: 'candle_pane', name });
      }
    }
  }, [mainIndicators]);

  // 6. 同步副图指标
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const allSub: SubIndicatorKey[] = ['VOL', 'MACD', 'RSI', 'KDJ'];
    const paneMap = subPaneMapRef.current;

    for (const name of allSub) {
      const wanted = subIndicators.includes(name);
      const existingPaneId = paneMap.get(name);
      if (wanted && !existingPaneId) {
        const createdId = chart.createIndicator({ name }, false);
        if (createdId) {
          const found = chart.getIndicators({ id: createdId })[0];
          if (found) {
            paneMap.set(name, found.paneId);
            chart.setPaneOptions({
              id: found.paneId,
              height: name === 'VOL' ? 96 : 112,
              minHeight: 68,
            });
          }
        }
      } else if (!wanted && existingPaneId) {
        chart.removeIndicator({ paneId: existingPaneId, name });
        paneMap.delete(name);
      }
    }
  }, [subIndicators]);

  // 7. 同步画线显隐与磁吸模式
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.overrideOverlay({
      groupId: DRAWING_GROUP_ID,
      visible: drawingsVisible,
      mode: magnetMode ? 'weak_magnet' : 'normal',
    });
  }, [drawingsVisible, magnetMode]);

  // 8. 自动运行已启用的插拔式策略（缠论 / SMC / 共振 / SuperTrend / Pine / Python桥）
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    if (enabledStrategyIds.length === 0) {
      useBoardStore.getState().setStrategyResults([]);
      useBoardStore.getState().setStrategiesComputing(false);
      return;
    }

    const rawList = chart.getDataList();
    if (rawList.length < 5) {
      useBoardStore.getState().setStrategyResults([]);
      return;
    }

    // 后端策略单次最多计算最近 800 根 K 线，前端提前裁剪避免拖长历史后传输过大 JSON
    const recentList = rawList.length > 800 ? rawList.slice(-800) : rawList;
    const bars: BarData[] = recentList.map((b) => ({
      timestamp: b.timestamp,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume ?? 0,
    }));

    const ctrl = new AbortController();
    useBoardStore.getState().setStrategiesComputing(true);

    runStrategiesBatch(
      {
        market: activeSymbol.market,
        symbol: activeSymbol.symbol,
        interval,
        bars,
        strategies: enabledStrategyIds.map((id) => ({
          id,
          params: strategyParams[id],
        })),
      },
      ctrl.signal,
    )
      .then((res) => {
        if (ctrl.signal.aborted || chartRef.current !== chart) return;
        useBoardStore.getState().setStrategyResults(res.results);
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') {
          console.warn('[StrategyRunner] error:', err);
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) {
          useBoardStore.getState().setStrategiesComputing(false);
        }
      });

    return () => {
      ctrl.abort();
    };
  }, [
    barsRevision,
    enabledStrategyIds,
    strategyParams,
    activeSymbol.market,
    activeSymbol.symbol,
    interval,
  ]);

  // 9. 统一渲染策略结果与回测回放图层（互不覆盖）
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (chart.getDataList().length < 5) {
      clearStrategyOverlays(chart);
      return;
    }

    const combined = [
      ...Object.values(strategyResults),
      ...(backtestOverlay ? [backtestOverlay] : []),
    ];
    if (combined.length === 0) {
      clearStrategyOverlays(chart);
      return;
    }
    renderStrategyResultsOnChart(chart, combined);
  }, [barsRevision, strategyResults, backtestOverlay]);

  return (
    <div className="relative flex-1 overflow-hidden bg-[#0d1017]">
      <div ref={containerRef} className="h-full w-full" />

      {/* 首次切换加载遮罩 */}
      {loading && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-[#0d1017]/55 backdrop-blur-[1px]">
          <div className="flex items-center gap-2 rounded-lg border border-[#2a3347] bg-[#131722] px-3.5 py-2 text-xs text-[#d1d4dc] shadow-xl">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#5c8dff]" />
            <span>正在加载 {activeSymbol.ticker} ({INTERVAL_META[interval].label}) K 线...</span>
          </div>
        </div>
      )}

      {/* 错误提示与重试 */}
      {error && !loading && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0d1017]/75">
          <div className="flex max-w-sm flex-col items-center gap-3 rounded-xl border border-rose-500/30 bg-[#151a27] p-5 text-center shadow-2xl">
            <AlertCircle className="h-7 w-7 text-rose-400" />
            <div className="text-sm font-medium text-white">行情加载失败</div>
            <div className="text-xs text-[#9aa4b8]">{error}</div>
            <button
              onClick={() => {
                setError(null);
                chartRef.current?.resetData();
              }}
              className="flex items-center gap-1.5 rounded-md bg-[#2962ff] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1e53e5]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              重新加载
            </button>
          </div>
        </div>
      )}

      {/* 快捷定位回最新 K 线按钮 */}
      <button
        onClick={() => chartRef.current?.scrollToRealTime(220)}
        title="回到最新 K 线"
        className="absolute bottom-8 right-16 z-10 flex h-7 w-7 items-center justify-center rounded-md border border-[#2a3347] bg-[#161c2b]/90 text-[#9aa4b8] shadow-md backdrop-blur transition-colors hover:border-[#3d4c6b] hover:text-white"
      >
        <ArrowRightToLine className="h-3.5 w-3.5" />
      </button>
    </div>
  );
});
