import { useEffect, useMemo, useRef } from 'react';
import { AlertDrawer } from './components/AlertDrawer';
import { BacktestDrawer } from './components/BacktestDrawer';
import { ChartCanvas, type ChartCanvasHandle } from './components/ChartCanvas';
import { DrawingSidebar } from './components/DrawingSidebar';
import { StatusBar } from './components/StatusBar';
import { StrategyDrawer } from './components/StrategyDrawer';
import { StrategyImportModal } from './components/StrategyImportModal';
import { SymbolSearchModal } from './components/SymbolSearchModal';
import { TopToolbar } from './components/TopToolbar';
import { WatchlistPanel } from './components/WatchlistPanel';
import {
  fetchStrategies,
  fetchSystemStatus,
  fetchTickers,
} from './services/api';
import { marketWsClient } from './services/wsClient';
import { useBoardStore } from './stores/useBoardStore';

export function App() {
  const chartRef = useRef<ChartCanvasHandle>(null);

  const watchlist = useBoardStore((s) => s.watchlist);
  const activeSymbol = useBoardStore((s) => s.activeSymbol);
  const setWsConnection = useBoardStore((s) => s.setWsConnection);
  const mergeQuotes = useBoardStore((s) => s.mergeQuotes);
  const setSystemStatus = useBoardStore((s) => s.setSystemStatus);
  const setStrategies = useBoardStore((s) => s.setStrategies);
  const alertPanelOpen = useBoardStore((s) => s.alertPanelOpen);
  const setAlertPanelOpen = useBoardStore((s) => s.setAlertPanelOpen);
  const backtestPanelOpen = useBoardStore((s) => s.backtestPanelOpen);
  const setBacktestPanelOpen = useBoardStore((s) => s.setBacktestPanelOpen);
  const backtestOverlay = useBoardStore((s) => s.backtestOverlay);
  const setBacktestOverlay = useBoardStore((s) => s.setBacktestOverlay);

  // 需要订阅报价的全部标的（自选列表 + 当前正在看的标的）
  const watchedIds = useMemo(() => {
    const ids = new Set<string>(watchlist.map((w) => w.id));
    ids.add(activeSymbol.id);
    return Array.from(ids);
  }, [watchlist, activeSymbol.id]);

  // 建立全局 WS 连接 + 拉取系统状态 & 策略插件列表
  useEffect(() => {
    marketWsClient.connect();
    const unsubConn = marketWsClient.onConnectionChange((connected, latency) => {
      setWsConnection(connected, latency);
    });
    const unsubTickers = marketWsClient.onTickers((quotes) => {
      mergeQuotes(quotes);
    });

    fetchSystemStatus()
      .then((status) => setSystemStatus(status))
      .catch(() => {});

    fetchStrategies()
      .then((list) => setStrategies(list))
      .catch(() => {});

    return () => {
      unsubConn();
      unsubTickers();
    };
  }, [mergeQuotes, setStrategies, setSystemStatus, setWsConnection]);

  // 同步自选股订阅（先 REST 拉首帧，再由 WS 持续刷新）
  useEffect(() => {
    marketWsClient.setWatchedTickers(watchedIds);
    fetchTickers(watchedIds)
      .then((quotes) => {
        if (quotes.length > 0) mergeQuotes(quotes);
      })
      .catch(() => {});
  }, [watchedIds, mergeQuotes]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0d1017] text-[#d1d4dc]">
      <TopToolbar onScreenshot={() => chartRef.current?.takeScreenshot()} />

      <main className="flex min-h-0 flex-1 overflow-hidden">
        <DrawingSidebar
          onSelectTool={(name) => chartRef.current?.startDrawing(name)}
          onCancelDrawing={() => chartRef.current?.cancelDrawing()}
          onClearDrawings={() => chartRef.current?.clearDrawings()}
        />

        <ChartCanvas ref={chartRef} />

        <StrategyDrawer />
        <AlertDrawer
          open={alertPanelOpen}
          onClose={() => setAlertPanelOpen(false)}
        />
        <BacktestDrawer
          open={backtestPanelOpen}
          onClose={() => setBacktestPanelOpen(false)}
          onApplyOverlay={setBacktestOverlay}
          activeOverlay={backtestOverlay}
        />
        <WatchlistPanel />
      </main>

      <StatusBar />

      <SymbolSearchModal />
      <StrategyImportModal />
    </div>
  );
}

export default App;
