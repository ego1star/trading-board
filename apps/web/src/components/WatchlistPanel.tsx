import { Plus, Trash2 } from 'lucide-react';
import type { MarketType } from '@trading-board/shared';
import { getTrendColors, useBoardStore } from '../stores/useBoardStore';
import {
  formatChangePercent,
  formatCompactNumber,
  formatPrice,
} from '../utils/format';

const FILTER_TABS: Array<{ key: 'all' | MarketType; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'crypto', label: '加密' },
  { key: 'us_stock', label: '美股' },
];

const MARKET_STATE_LABELS: Record<string, { text: string; cls: string }> = {
  OPEN_24_7: { text: '7×24 实时交易', cls: 'bg-emerald-500/15 text-emerald-400' },
  REGULAR: { text: '美股盘中', cls: 'bg-emerald-500/15 text-emerald-400' },
  PRE: { text: '盘前交易', cls: 'bg-sky-500/15 text-sky-400' },
  POST: { text: '盘后交易', cls: 'bg-purple-500/15 text-purple-400' },
  CLOSED: { text: '已休市', cls: 'bg-slate-500/15 text-slate-400' },
};

export function WatchlistPanel() {
  const showWatchlist = useBoardStore((s) => s.showWatchlist);
  const watchlist = useBoardStore((s) => s.watchlist);
  const filter = useBoardStore((s) => s.watchlistFilter);
  const setFilter = useBoardStore((s) => s.setWatchlistFilter);
  const activeSymbol = useBoardStore((s) => s.activeSymbol);
  const setActiveSymbol = useBoardStore((s) => s.setActiveSymbol);
  const removeFromWatchlist = useBoardStore((s) => s.removeFromWatchlist);
  const setSearchModalOpen = useBoardStore((s) => s.setSearchModalOpen);
  const quotes = useBoardStore((s) => s.quotes);
  const colorScheme = useBoardStore((s) => s.colorScheme);

  if (!showWatchlist) return null;

  const colors = getTrendColors(colorScheme);
  const filtered = watchlist.filter((item) =>
    filter === 'all' ? true : item.market === filter,
  );
  const activeQuote = quotes[activeSymbol.id];
  const stateBadge =
    MARKET_STATE_LABELS[
      activeQuote?.marketState ??
        (activeSymbol.market === 'crypto' ? 'OPEN_24_7' : 'CLOSED')
    ];

  return (
    <aside className="flex w-[276px] shrink-0 select-none flex-col border-l border-[#242b3d] bg-[#131722]">
      {/* 标题栏 */}
      <div className="flex items-center justify-between border-b border-[#242b3d] px-3 py-2.5">
        <span className="text-xs font-semibold tracking-wide text-[#e2e8f0]">自选列表</span>
        <button
          onClick={() => setSearchModalOpen(true)}
          title="添加标的 (Ctrl+K)"
          className="rounded p-1 text-[#8a94a7] transition-colors hover:bg-[#1f273a] hover:text-white"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      {/* 市场分组 Tabs */}
      <div className="grid grid-cols-3 gap-1 border-b border-[#242b3d] p-1.5">
        {FILTER_TABS.map((tab) => {
          const active = filter === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setFilter(tab.key)}
              className={`rounded py-1 text-[11px] font-medium transition-colors ${
                active
                  ? 'bg-[#232c42] text-white'
                  : 'text-[#8a94a7] hover:bg-[#1a2030] hover:text-[#d1d4dc]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* 列头 */}
      <div className="grid grid-cols-[1fr_80px_68px] border-b border-[#1d2333] px-3 py-1.5 text-[10px] font-medium text-[#647087]">
        <span>代码</span>
        <span className="text-right">最新价</span>
        <span className="text-right">涨跌幅</span>
      </div>

      {/* 列表项 */}
      <div className="flex-1 overflow-y-auto">
        {filtered.map((item) => {
          const isActive = item.id === activeSymbol.id;
          const q = quotes[item.id];
          const isUp = (q?.changePercent ?? 0) >= 0;

          return (
            <div
              key={item.id}
              onClick={() => setActiveSymbol(item)}
              className={`group relative grid cursor-pointer grid-cols-[1fr_80px_68px] items-center border-b border-[#191f2e]/70 px-3 py-2 transition-colors ${
                isActive ? 'bg-[#1e273d]' : 'hover:bg-[#181e2d]'
              }`}
            >
              {isActive && (
                <div className="absolute inset-y-0 left-0 w-0.5 bg-[#2962ff]" />
              )}

              <div className="min-w-0 pr-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-mono text-xs font-semibold text-[#f1f5f9]">
                    {item.ticker}
                  </span>
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      item.market === 'crypto' ? 'bg-amber-400/80' : 'bg-sky-400/80'
                    }`}
                  />
                </div>
                <div className="truncate text-[10px] text-[#6d778c]">{item.name}</div>
              </div>

              <div className="tabular-nums text-right font-mono text-xs font-medium text-[#e2e8f0]">
                {formatPrice(q?.price, item.pricePrecision)}
              </div>

              <div className="flex items-center justify-end gap-1">
                <span
                  className={`tabular-nums rounded px-1.5 py-0.5 font-mono text-[11px] font-medium ${
                    q
                      ? isUp
                        ? colors.upBgClass
                        : colors.downBgClass
                      : 'text-[#647087]'
                  }`}
                >
                  {formatChangePercent(q?.changePercent)}
                </span>
                <button
                  title="移出自选"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeFromWatchlist(item.id);
                  }}
                  className="hidden rounded p-0.5 text-[#647087] hover:bg-[#2a3347] hover:text-rose-400 group-hover:inline-flex"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* 底部当前标的详情卡片 */}
      <div className="border-t border-[#242b3d] bg-[#10141e] p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate font-mono text-sm font-bold text-white">
              {activeSymbol.ticker}
            </div>
            <div className="truncate text-[11px] text-[#8a94a7]">
              {activeSymbol.name} · {activeSymbol.exchange}
            </div>
          </div>
          {stateBadge && (
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${stateBadge.cls}`}
            >
              {stateBadge.text}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
          <div className="flex items-center justify-between">
            <span className="text-[#647087]">
              {activeSymbol.market === 'crypto' ? '24H 最高' : '日内最高'}
            </span>
            <span className="tabular-nums font-mono text-[#d1d4dc]">
              {formatPrice(activeQuote?.high24h, activeSymbol.pricePrecision)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#647087]">
              {activeSymbol.market === 'crypto' ? '24H 最低' : '日内最低'}
            </span>
            <span className="tabular-nums font-mono text-[#d1d4dc]">
              {formatPrice(activeQuote?.low24h, activeSymbol.pricePrecision)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#647087]">
              {activeSymbol.market === 'crypto' ? '24H 成交额' : '日内成交量'}
            </span>
            <span className="tabular-nums font-mono text-[#d1d4dc]">
              {formatCompactNumber(activeQuote?.volume24h)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#647087]">价格精度</span>
            <span className="tabular-nums font-mono text-[#d1d4dc]">
              {activeSymbol.pricePrecision} 位
            </span>
          </div>
        </div>
      </div>
    </aside>
  );
}
