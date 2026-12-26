import { useEffect, useState } from 'react';
import { TIMEZONE_OPTIONS, useBoardStore } from '../stores/useBoardStore';
import { formatClockInTimezone } from '../utils/format';

export function StatusBar() {
  const wsConnected = useBoardStore((s) => s.wsConnected);
  const wsLatencyMs = useBoardStore((s) => s.wsLatencyMs);
  const activeProvider = useBoardStore((s) => s.activeProvider);
  const barCount = useBoardStore((s) => s.barCount);
  const activeSymbol = useBoardStore((s) => s.activeSymbol);
  const timezone = useBoardStore((s) => s.timezone);
  const systemStatus = useBoardStore((s) => s.systemStatus);

  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const tzInfo = TIMEZONE_OPTIONS.find((t) => t.id === timezone) ?? TIMEZONE_OPTIONS[0];
  const usMode = systemStatus?.providers.us_stock.mode;

  return (
    <footer className="flex h-6 shrink-0 select-none items-center justify-between border-t border-[#242b3d] bg-[#10141e] px-3 text-[11px] text-[#7c879e]">
      <div className="flex items-center gap-3 overflow-hidden">
        <div className="flex items-center gap-1.5">
          <span
            className={`inline-block h-2 w-2 rounded-full ${
              wsConnected ? 'bg-emerald-400 shadow-[0_0_6px_#34d399]' : 'bg-amber-400 animate-pulse'
            }`}
          />
          <span className="text-[#b8c1d4]">
            {wsConnected ? '行情网关已连接' : '重连中...'}
          </span>
          {wsConnected && wsLatencyMs !== null && (
            <span className="tabular-nums font-mono text-[#647087]">{wsLatencyMs}ms</span>
          )}
        </div>

        <span className="text-[#2c3448]">|</span>

        <span className="truncate">
          数据源：<strong className="font-medium text-[#b8c1d4]">{activeProvider}</strong>
        </span>

        <span className="hidden text-[#2c3448] sm:inline">|</span>

        <span className="tabular-nums hidden sm:inline">已加载 {barCount} 根 K 线</span>

        {activeSymbol.market === 'us_stock' && usMode === 'yahoo' && (
          <span className="hidden rounded bg-sky-500/10 px-1.5 py-0.2 text-[10px] text-sky-400 md:inline">
            免费公共源 · 配置 .env Alpaca Key 可切 IEX 实时流
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-3">
        <span className="hidden text-[#647087] lg:inline">
          滚轮缩放 · 左拖加载历史 · 右键画线可删除
        </span>
        <span className="tabular-nums font-mono text-[#b8c1d4]">
          {formatClockInTimezone(now, timezone)} ({tzInfo.short})
        </span>
      </div>
    </footer>
  );
}
