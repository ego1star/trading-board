import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Code2,
  Cpu,
  FolderSync,
  Layers,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { StrategyKind, StrategyMeta } from '@trading-board/shared';
import { deleteCustomStrategy, reloadLocalStrategies } from '../services/api';
import { useBoardStore } from '../stores/useBoardStore';

const KIND_BADGE: Record<StrategyKind, { label: string; cls: string }> = {
  builtin: { label: '内置', cls: 'bg-indigo-500/15 text-indigo-300' },
  pine: { label: 'Pine', cls: 'bg-emerald-500/15 text-emerald-300' },
  local_js: { label: '本地JS', cls: 'bg-amber-500/15 text-amber-300' },
  http_bridge: { label: 'Python桥', cls: 'bg-sky-500/15 text-sky-300' },
};

function clampNumber(val: number, min?: number, max?: number): number {
  let out = val;
  if (typeof min === 'number') out = Math.max(min, out);
  if (typeof max === 'number') out = Math.min(max, out);
  return out;
}

function NumericParamInput({
  value,
  min,
  max,
  step,
  onCommit,
}: {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const commitNow = (raw: string) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      setDraft(String(value));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = clampNumber(parsed, min, max);
    setDraft(String(clamped));
    if (clamped !== value) {
      onCommit(clamped);
    }
  };

  return (
    <input
      type="number"
      value={draft}
      min={min}
      max={max}
      step={step ?? 1}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (timerRef.current) clearTimeout(timerRef.current);
        if (raw.trim() === '') return;
        const parsed = Number(raw);
        if (!Number.isFinite(parsed)) return;
        if (typeof min === 'number' && parsed < min) return;
        if (typeof max === 'number' && parsed > max) return;
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          onCommit(parsed);
        }, 280);
      }}
      onBlur={() => commitNow(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          commitNow(draft);
        }
      }}
      className="tabular-nums w-20 rounded border border-[#2a3347] bg-[#161c2c] px-2 py-0.5 text-right font-mono text-[11px] text-[#e2e8f0] outline-none focus:border-[#2962ff]"
    />
  );
}

export function StrategyDrawer() {
  const open = useBoardStore((s) => s.strategyPanelOpen);
  const setOpen = useBoardStore((s) => s.setStrategyPanelOpen);
  const setImportOpen = useBoardStore((s) => s.setStrategyImportOpen);
  const strategies = useBoardStore((s) => s.strategies);
  const setStrategies = useBoardStore((s) => s.setStrategies);
  const enabledIds = useBoardStore((s) => s.enabledStrategyIds);
  const toggleEnabled = useBoardStore((s) => s.toggleStrategyEnabled);
  const strategyParams = useBoardStore((s) => s.strategyParams);
  const setStrategyParam = useBoardStore((s) => s.setStrategyParam);
  const strategyResults = useBoardStore((s) => s.strategyResults);
  const computing = useBoardStore((s) => s.strategiesComputing);

  const [expandedId, setExpandedId] = useState<string | null>('builtin:chanlun');
  const [previewCodeMeta, setPreviewCodeMeta] = useState<StrategyMeta | null>(null);
  const [reloading, setReloading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  if (!open) return null;

  const handleReloadLocal = async () => {
    setReloading(true);
    setActionError(null);
    try {
      const next = await reloadLocalStrategies();
      setStrategies(next);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '热重载本地插件失败');
    } finally {
      setReloading(false);
    }
  };

  const handleDelete = async (id: string) => {
    setActionError(null);
    try {
      const next = await deleteCustomStrategy(id);
      setStrategies(next);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '移除策略失败');
    }
  };

  return (
    <aside className="flex w-[320px] shrink-0 select-none flex-col border-l border-[#242b3d] bg-[#131722]">
      {/* 头部 */}
      <div className="flex items-center justify-between border-b border-[#242b3d] px-3 py-2.5">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[#5c8dff]" />
          <span className="text-xs font-semibold tracking-wide text-[#e2e8f0]">
            看盘策略插件
          </span>
          {computing && (
            <span className="rounded bg-[#2962ff]/20 px-1.5 py-0.2 text-[10px] text-[#7ea4ff]">
              计算中...
            </span>
          )}
        </div>
        <button
          onClick={() => setOpen(false)}
          className="rounded p-1 text-[#8a94a7] hover:bg-[#1f273a] hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 操作栏 */}
      <div className="flex items-center gap-1.5 border-b border-[#242b3d] p-2">
        <button
          onClick={() => setImportOpen(true)}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-[#2962ff] px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1e53e5]"
        >
          <Plus className="h-3.5 w-3.5" />
          导入 Pine / Python 策略
        </button>
        <button
          onClick={handleReloadLocal}
          disabled={reloading}
          title="热重载本地 strategies/ 目录下的 .mjs 插件"
          className="flex items-center gap-1 rounded-md border border-[#2a3347] bg-[#1a2030] px-2 py-1.5 text-xs text-[#b8c1d4] transition-colors hover:border-[#3d4c6b] hover:text-white disabled:opacity-50"
        >
          <FolderSync className={`h-3.5 w-3.5 ${reloading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* 操作报错提示 */}
      {actionError && (
        <div className="mx-2.5 mt-2 flex items-center justify-between gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
          <span className="truncate">{actionError}</span>
          <button
            onClick={() => setActionError(null)}
            className="shrink-0 text-rose-300/80 hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* 插件列表 */}
      <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
        {strategies.map((meta) => {
          const enabled = enabledIds.includes(meta.id);
          const expanded = expandedId === meta.id;
          const badge = KIND_BADGE[meta.kind];
          const res = strategyResults[meta.id];
          const userParams = strategyParams[meta.id] ?? {};

          return (
            <div
              key={meta.id}
              className={`rounded-lg border transition-colors ${
                enabled
                  ? 'border-[#2962ff]/50 bg-[#182034]'
                  : 'border-[#242b3d] bg-[#151a27]'
              }`}
            >
              {/* 插件主行 */}
              <div className="flex items-start gap-2 p-2.5">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={() => toggleEnabled(meta.id)}
                  className="mt-0.5 h-3.5 w-3.5 cursor-pointer accent-[#2962ff]"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span
                      onClick={() => toggleEnabled(meta.id)}
                      className="cursor-pointer truncate text-xs font-semibold text-[#f1f5f9]"
                    >
                      {meta.name}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.2 text-[10px] font-medium ${badge.cls}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#8a94a7]">
                    {meta.description}
                  </p>

                  {/* 实时运行摘要 */}
                  {enabled && res && !res.error && res.summary && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {Object.entries(res.summary).map(([k, v]) => (
                        <span
                          key={k}
                          className="tabular-nums rounded bg-[#0f1420] px-1.5 py-0.5 text-[10px] text-[#cbd5e1]"
                        >
                          <span className="text-[#7c879e]">{k}: </span>
                          <span className="font-mono font-medium">{String(v)}</span>
                        </span>
                      ))}
                      <span className="tabular-nums rounded bg-[#0f1420] px-1.5 py-0.5 font-mono text-[10px] text-[#647087]">
                        {res.durationMs}ms
                      </span>
                    </div>
                  )}

                  {/* 错误提示 */}
                  {enabled && res?.error && (
                    <div className="mt-2 flex items-start gap-1.5 rounded bg-rose-500/10 p-1.5 text-[11px] text-rose-300">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span className="break-all">{res.error}</span>
                    </div>
                  )}

                  {/* 底部操作条：参数展开 / 查看代码 / 删除 */}
                  <div className="mt-2 flex items-center justify-between text-[11px] text-[#7c879e]">
                    {meta.paramsSchema.length > 0 ? (
                      <button
                        onClick={() => setExpandedId(expanded ? null : meta.id)}
                        className="flex items-center gap-1 hover:text-white"
                      >
                        {expanded ? (
                          <ChevronDown className="h-3 w-3" />
                        ) : (
                          <ChevronRight className="h-3 w-3" />
                        )}
                        <SlidersHorizontal className="h-3 w-3" />
                        <span>参数设置</span>
                      </button>
                    ) : (
                      <span className="flex items-center gap-1 text-[10px] text-[#647087]">
                        <Cpu className="h-3 w-3" />
                        {meta.endpointUrl
                          ? meta.endpointUrl
                          : meta.version ?? '开源接口'}
                      </span>
                    )}

                    <div className="flex items-center gap-1">
                      {meta.sourceCode && (
                        <button
                          title="查看 Pine Script 源码"
                          onClick={() => setPreviewCodeMeta(meta)}
                          className="rounded p-1 hover:bg-[#242e47] hover:text-white"
                        >
                          <Code2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {meta.removable && (
                        <button
                          title="移除策略"
                          onClick={() => handleDelete(meta.id)}
                          className="rounded p-1 hover:bg-rose-500/15 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* 动态参数表单 */}
              {expanded && meta.paramsSchema.length > 0 && (
                <div className="space-y-2 border-t border-[#242b3d] bg-[#10141f] px-3 py-2.5 text-[11px]">
                  {meta.paramsSchema.map((field) => {
                    const currentVal =
                      userParams[field.key] ?? field.defaultValue;

                    if (field.type === 'boolean') {
                      return (
                        <label
                          key={field.key}
                          className="flex cursor-pointer items-center justify-between text-[#cbd5e1]"
                        >
                          <span>{field.label}</span>
                          <input
                            type="checkbox"
                            checked={Boolean(currentVal)}
                            onChange={(e) =>
                              setStrategyParam(meta.id, field.key, e.target.checked)
                            }
                            className="h-3.5 w-3.5 accent-[#2962ff]"
                          />
                        </label>
                      );
                    }

                    if (field.type === 'select' && field.options) {
                      return (
                        <div
                          key={field.key}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="text-[#cbd5e1]">{field.label}</span>
                          <select
                            value={String(currentVal)}
                            onChange={(e) =>
                              setStrategyParam(meta.id, field.key, e.target.value)
                            }
                            className="rounded border border-[#2a3347] bg-[#161c2c] px-2 py-1 text-[11px] text-[#e2e8f0] outline-none focus:border-[#2962ff]"
                          >
                            {field.options.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={field.key}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="text-[#cbd5e1]">{field.label}</span>
                        <NumericParamInput
                          value={Number(currentVal)}
                          min={field.min}
                          max={field.max}
                          step={field.step}
                          onCommit={(n) => setStrategyParam(meta.id, field.key, n)}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* 底部协议提示 */}
      <div className="border-t border-[#242b3d] bg-[#10141e] px-3 py-2 text-[10px] leading-relaxed text-[#6d778c]">
        支持叠加对比（如缠论中枢 + SMC 订单块共振）。放入{' '}
        <code className="rounded bg-[#1a2133] px-1 text-[#9aa4b8]">strategies/</code>{' '}
        的 <code className="rounded bg-[#1a2133] px-1 text-[#9aa4b8]">.mjs</code>{' '}
        插件可点击右上角热重载。
      </div>

      {/* 源码预览弹窗 */}
      {previewCodeMeta && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPreviewCodeMeta(null);
          }}
        >
          <div className="flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#2a3347] bg-[#131722] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#242b3d] px-4 py-3">
              <span className="text-xs font-semibold text-white">
                {previewCodeMeta.name} — 源码
              </span>
              <button
                onClick={() => setPreviewCodeMeta(null)}
                className="rounded p-1 text-[#8a94a7] hover:bg-[#1f2637] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="flex-1 overflow-auto bg-[#0b0e15] p-4 font-mono text-xs leading-relaxed text-[#cbd5e1]">
              {previewCodeMeta.sourceCode}
            </pre>
          </div>
        </div>
      )}
    </aside>
  );
}
