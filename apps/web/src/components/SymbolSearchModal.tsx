import { useEffect, useRef, useState } from 'react';
import { Search, Star, X } from 'lucide-react';
import type { MarketType, SymbolInfo } from '@trading-board/shared';
import { searchSymbols } from '../services/api';
import { useBoardStore } from '../stores/useBoardStore';

const MARKET_TABS: Array<{ key: 'all' | MarketType; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'crypto', label: '加密货币' },
  { key: 'us_stock', label: '美股' },
];

export function SymbolSearchModal() {
  const open = useBoardStore((s) => s.searchModalOpen);
  const setOpen = useBoardStore((s) => s.setSearchModalOpen);
  const activeSymbol = useBoardStore((s) => s.activeSymbol);
  const setActiveSymbol = useBoardStore((s) => s.setActiveSymbol);
  const watchlist = useBoardStore((s) => s.watchlist);
  const addToWatchlist = useBoardStore((s) => s.addToWatchlist);
  const removeFromWatchlist = useBoardStore((s) => s.removeFromWatchlist);

  const [query, setQuery] = useState('');
  const [market, setMarket] = useState<'all' | MarketType>('all');
  const [results, setResults] = useState<SymbolInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!open);
      } else if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [open, setOpen]);

  useEffect(() => {
    if (!open) return;
    setSelectedIndex(0);
    setTimeout(() => inputRef.current?.focus(), 20);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const list = await searchSymbols(query, market, ctrl.signal);
        setResults(list);
        setSelectedIndex(0);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setResults([]);
        }
      } finally {
        setLoading(false);
      }
    }, query.trim() ? 220 : 0);

    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [open, query, market]);

  if (!open) return null;

  const watchlistIds = new Set(watchlist.map((w) => w.id));

  const handleSelect = (item: SymbolInfo) => {
    setActiveSymbol(item);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => Math.min(prev + 1, Math.max(0, results.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter' && results[selectedIndex]) {
      e.preventDefault();
      handleSelect(results[selectedIndex]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 pt-[10vh] backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        className="flex w-full max-w-[620px] flex-col overflow-hidden rounded-xl border border-[#2a3347] bg-[#131722] shadow-2xl"
        onKeyDown={handleKeyDown}
      >
        {/* 搜索框 */}
        <div className="flex items-center gap-3 border-b border-[#242b3d] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[#8a94a7]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索代码或名称，例如 BTC、ETH、SOL、NVDA、AAPL、PLTR..."
            className="w-full bg-transparent text-sm text-[#e2e8f0] placeholder-[#647087] outline-none"
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              className="rounded p-1 text-[#8a94a7] hover:bg-[#1f2637] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            onClick={() => setOpen(false)}
            className="rounded border border-[#2d364d] px-1.5 py-0.5 text-[11px] text-[#8a94a7] hover:text-white"
          >
            ESC
          </button>
        </div>

        {/* 市场过滤 Tabs */}
        <div className="flex items-center justify-between border-b border-[#242b3d] px-4 py-2">
          <div className="flex items-center gap-1.5">
            {MARKET_TABS.map((tab) => {
              const active = market === tab.key;
              return (
                <button
                  key={tab.key}
                  onClick={() => setMarket(tab.key)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[#2962ff] text-white'
                      : 'text-[#8a94a7] hover:bg-[#1c2333] hover:text-[#e2e8f0]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          <span className="text-[11px] text-[#647087]">
            支持 OKX 全部 USDT 币对与美股代码
          </span>
        </div>

        {/* 结果列表 */}
        <div className="max-h-[380px] overflow-y-auto py-1">
          {loading ? (
            <div className="px-4 py-10 text-center text-xs text-[#8a94a7]">
              正在检索行情标的...
            </div>
          ) : results.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-[#8a94a7]">
              未找到匹配标的，试试输入标准代码（如 BTC-USDT、NVDA、TSLA）
            </div>
          ) : (
            results.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              const isCurrent = item.id === activeSymbol.id;
              const inWatchlist = watchlistIds.has(item.id);
              return (
                <div
                  key={item.id}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => handleSelect(item)}
                  className={`flex cursor-pointer items-center justify-between px-4 py-2.5 transition-colors ${
                    isSelected ? 'bg-[#1e2638]' : 'hover:bg-[#192030]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`inline-flex w-12 shrink-0 justify-center rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${
                        item.market === 'crypto'
                          ? 'bg-amber-500/15 text-amber-400'
                          : 'bg-sky-500/15 text-sky-400'
                      }`}
                    >
                      {item.market === 'crypto' ? 'CRYPTO' : 'US'}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-[#f1f5f9]">
                          {item.ticker}
                        </span>
                        {isCurrent && (
                          <span className="rounded bg-[#2962ff]/20 px-1.5 py-0.2 text-[10px] text-[#5b8cff]">
                            当前
                          </span>
                        )}
                      </div>
                      <div className="truncate text-xs text-[#8a94a7]">{item.name}</div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <span className="text-[11px] text-[#647087]">{item.exchange}</span>
                    <button
                      title={inWatchlist ? '移出自选' : '加入自选'}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (inWatchlist) removeFromWatchlist(item.id);
                        else addToWatchlist(item);
                      }}
                      className={`rounded p-1 transition-colors ${
                        inWatchlist
                          ? 'text-amber-400 hover:bg-amber-400/10'
                          : 'text-[#647087] hover:bg-[#2a3347] hover:text-[#e2e8f0]'
                      }`}
                    >
                      <Star
                        className="h-3.5 w-3.5"
                        fill={inWatchlist ? 'currentColor' : 'none'}
                      />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
