import { useRef, useState } from 'react';
import { Code2, FileUp, Globe, Loader2, Terminal, X } from 'lucide-react';
import { importBridgeStrategy, importPineStrategy } from '../services/api';
import { useBoardStore } from '../stores/useBoardStore';

const PINE_TEMPLATES = [
  {
    name: 'EMA 9/21 金叉死叉信号',
    description: 'TradingView Pine Script v6 双均线交叉 + 买卖信号标注',
    code: `//@version=6
indicator("EMA 9/21 Cross", overlay=true)
fast = ta.ema(close, 9)
slow = ta.ema(close, 21)
plot(fast, "EMA 9", color.aqua)
plot(slow, "EMA 21", color.orange)
plotshape(ta.crossover(fast, slow), title="金叉", style=shape.triangleup, location=location.belowbar, color=color.green, text="金叉")
plotshape(ta.crossunder(fast, slow), title="死叉", style=shape.triangledown, location=location.abovebar, color=color.red, text="死叉")`,
  },
  {
    name: 'ATR 肯特纳通道突破',
    description: '基于 EMA20 ± 2×ATR14 绘制动态波动通道并标记突破信号',
    code: `//@version=6
indicator("Keltner ATR Channel", overlay=true)
mid = ta.ema(close, 20)
rng = ta.atr(14) * 2.0
upper = mid + rng
lower = mid - rng
plot(upper, "Upper", color.teal)
plot(mid, "Mid", color.gray)
plot(lower, "Lower", color.teal)
plotshape(ta.crossover(close, upper), title="向上突破", style=shape.triangleup, location=location.belowbar, color=color.lime, text="突破")
plotshape(ta.crossunder(close, lower), title="向下跌破", style=shape.triangledown, location=location.abovebar, color=color.red, text="跌破")`,
  },
];

export function StrategyImportModal() {
  const open = useBoardStore((s) => s.strategyImportOpen);
  const setOpen = useBoardStore((s) => s.setStrategyImportOpen);
  const setStrategies = useBoardStore((s) => s.setStrategies);
  const enableStrategy = useBoardStore((s) => s.enableStrategy);
  const setStrategyPanelOpen = useBoardStore((s) => s.setStrategyPanelOpen);

  const [tab, setTab] = useState<'pine' | 'bridge' | 'local'>('pine');
  const [pineName, setPineName] = useState(PINE_TEMPLATES[0]!.name);
  const [pineDesc, setPineDesc] = useState(PINE_TEMPLATES[0]!.description);
  const [pineCode, setPineCode] = useState(PINE_TEMPLATES[0]!.code);

  const [bridgeName, setBridgeName] = useState('Freqtrade Python 策略');
  const [bridgeUrl, setBridgeUrl] = useState('http://127.0.0.1:8001/analyze');
  const [bridgeDesc, setBridgeDesc] = useState(
    '连接本地 python-bridges/freqtrade_bridge.py 或 chanpy_bridge.py',
  );

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const handlePineFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setPineCode(text);
    const cleanName = file.name.replace(/\.(pine|txt|pinescript)$/i, '');
    if (cleanName) setPineName(cleanName);
    e.target.value = '';
  };

  const handleImportPine = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await importPineStrategy({
        name: pineName,
        description: pineDesc,
        sourceCode: pineCode,
      });
      setStrategies(res.strategies);
      enableStrategy(res.strategy.id);
      setStrategyPanelOpen(true);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入 Pine Script 失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleImportBridge = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await importBridgeStrategy({
        name: bridgeName,
        description: bridgeDesc,
        endpointUrl: bridgeUrl,
      });
      setStrategies(res.strategies);
      enableStrategy(res.strategy.id);
      setStrategyPanelOpen(true);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '注册外部策略桥失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-[680px] flex-col overflow-hidden rounded-xl border border-[#2a3347] bg-[#131722] shadow-2xl">
        {/* 顶部标题 */}
        <div className="flex items-center justify-between border-b border-[#242b3d] px-4 py-3">
          <div>
            <div className="text-sm font-semibold text-white">插拔式导入开源策略</div>
            <div className="text-[11px] text-[#8a94a7]">
              支持 TradingView Pine Script v5/v6、Python 开源桥（Freqtrade / CZSC / chan.py）及本地 JS 插件
            </div>
          </div>
          <button
            onClick={() => setOpen(false)}
            className="rounded p-1 text-[#8a94a7] hover:bg-[#1f2637] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab 导航 */}
        <div className="flex border-b border-[#242b3d] bg-[#10141f] px-4 pt-2 text-xs">
          <button
            onClick={() => {
              setTab('pine');
              setError(null);
            }}
            className={`flex items-center gap-1.5 border-b-2 px-3 pb-2 font-medium transition-colors ${
              tab === 'pine'
                ? 'border-[#2962ff] text-white'
                : 'border-transparent text-[#8a94a7] hover:text-[#d1d4dc]'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            Pine Script (.pine)
          </button>
          <button
            onClick={() => {
              setTab('bridge');
              setError(null);
            }}
            className={`flex items-center gap-1.5 border-b-2 px-3 pb-2 font-medium transition-colors ${
              tab === 'bridge'
                ? 'border-[#2962ff] text-white'
                : 'border-transparent text-[#8a94a7] hover:text-[#d1d4dc]'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            Python / Freqtrade 外部桥
          </button>
          <button
            onClick={() => {
              setTab('local');
              setError(null);
            }}
            className={`flex items-center gap-1.5 border-b-2 px-3 pb-2 font-medium transition-colors ${
              tab === 'local'
                ? 'border-[#2962ff] text-white'
                : 'border-transparent text-[#8a94a7] hover:text-[#d1d4dc]'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            本地目录热插拔
          </button>
        </div>

        {/* 内容区 */}
        <div className="flex-1 overflow-y-auto p-4 text-xs">
          {tab === 'pine' && (
            <div className="space-y-3">
              {/* 模板快捷填充 + 本地上传 */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[#8a94a7]">快速模板：</span>
                  {PINE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.name}
                      onClick={() => {
                        setPineName(tpl.name);
                        setPineDesc(tpl.description);
                        setPineCode(tpl.code);
                        setError(null);
                      }}
                      className="rounded border border-[#2a3347] bg-[#192032] px-2 py-1 text-[11px] text-[#cbd5e1] hover:border-[#3f5075] hover:text-white"
                    >
                      {tpl.name}
                    </button>
                  ))}
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pine,.txt,.pinescript"
                  onChange={handlePineFile}
                  className="hidden"
                />
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1 rounded border border-[#2a3347] bg-[#1a2235] px-2.5 py-1 text-[11px] text-[#d1d4dc] hover:border-[#3d4c6b] hover:text-white"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  上传 .pine 文件
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] text-[#8a94a7]">
                    策略名称
                  </label>
                  <input
                    value={pineName}
                    onChange={(e) => setPineName(e.target.value)}
                    className="w-full rounded-md border border-[#2a3347] bg-[#0e121b] px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#2962ff]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#8a94a7]">
                    简要说明
                  </label>
                  <input
                    value={pineDesc}
                    onChange={(e) => setPineDesc(e.target.value)}
                    className="w-full rounded-md border border-[#2a3347] bg-[#0e121b] px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#2962ff]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[#8a94a7]">
                  Pine Script 源码（基于 PineTS 运行，支持 plot / plotshape / ta.*）
                </label>
                <textarea
                  value={pineCode}
                  onChange={(e) => setPineCode(e.target.value)}
                  rows={10}
                  spellCheck={false}
                  className="w-full rounded-md border border-[#2a3347] bg-[#0b0e15] p-3 font-mono text-xs leading-relaxed text-[#e2e8f0] outline-none focus:border-[#2962ff]"
                />
              </div>
            </div>
          )}

          {tab === 'bridge' && (
            <div className="space-y-3">
              <div className="rounded-lg border border-sky-500/20 bg-sky-500/5 p-3 text-[11px] leading-relaxed text-[#cbd5e1]">
                仓库内置 <code className="text-sky-300">python-bridges/</code> 适配器，可直接对接开源{' '}
                <strong>Freqtrade IStrategy (.py)</strong>、<strong>waditu/czsc</strong> 或{' '}
                <strong>Vespa314/chan.py</strong>。启动本地 Python 服务后填入下方地址即可实时上屏：
                <pre className="mt-2 overflow-x-auto rounded bg-[#0b0e15] p-2 font-mono text-[11px] text-emerald-300">
                  {`cd python-bridges && pip install -r requirements.txt\nSTRATEGY_FILE=./YourStrategy.py uvicorn freqtrade_bridge:app --port 8001`}
                </pre>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[#8a94a7]">
                  策略显示名称
                </label>
                <input
                  value={bridgeName}
                  onChange={(e) => setBridgeName(e.target.value)}
                  className="w-full rounded-md border border-[#2a3347] bg-[#0e121b] px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#2962ff]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[#8a94a7]">
                  策略分析接口 URL (POST JSON)
                </label>
                <input
                  value={bridgeUrl}
                  onChange={(e) => setBridgeUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8001/analyze"
                  className="w-full rounded-md border border-[#2a3347] bg-[#0e121b] px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-[#2962ff]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[#8a94a7]">
                  描述信息
                </label>
                <input
                  value={bridgeDesc}
                  onChange={(e) => setBridgeDesc(e.target.value)}
                  className="w-full rounded-md border border-[#2a3347] bg-[#0e121b] px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#2962ff]"
                />
              </div>
            </div>
          )}

          {tab === 'local' && (
            <div className="space-y-3 text-[11px] leading-relaxed text-[#cbd5e1]">
              <p>
                将任意 ES Module 插件文件（<code>.mjs</code>）放入项目根目录的{' '}
                <code className="rounded bg-[#1a2235] px-1.5 py-0.5 text-amber-300">
                  strategies/
                </code>{' '}
                目录，然后点击策略面板顶部的「刷新」按钮即可零重启热加载。参考仓库已内置的{' '}
                <code>strategies/vegas-tunnel.mjs</code>：
              </p>
              <pre className="overflow-x-auto rounded-lg border border-[#242b3d] bg-[#0b0e15] p-3 font-mono text-[11px] text-[#e2e8f0]">
{`export default {
  id: 'my-breakout',
  name: '我的突破策略',
  description: '输出通用 lines / zones / markers / plots 绘图原语',
  paramsSchema: [
    { key: 'period', label: '周期', type: 'number', defaultValue: 20 }
  ],
  analyze(bars, params, ctx) {
    return {
      lines: [],   // 折线/突破线
      zones: [],   // 矩形色带（中枢/OB/FVG）
      markers: [], // 买卖点标签
      plots: [],   // 连续曲线
      summary: { 状态: '运行正常' },
    };
  },
};`}
              </pre>
            </div>
          )}

          {error && (
            <div className="mt-3 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}
        </div>

        {/* 底部操作按钮 */}
        <div className="flex items-center justify-end gap-2 border-t border-[#242b3d] bg-[#10141f] px-4 py-3">
          <button
            onClick={() => setOpen(false)}
            className="rounded-md border border-[#2a3347] px-3 py-1.5 text-xs text-[#9aa4b8] hover:text-white"
          >
            取消
          </button>
          {tab === 'pine' && (
            <button
              disabled={submitting}
              onClick={handleImportPine}
              className="flex items-center gap-1.5 rounded-md bg-[#2962ff] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#1e53e5] disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              校验并导入 Pine 策略
            </button>
          )}
          {tab === 'bridge' && (
            <button
              disabled={submitting}
              onClick={handleImportBridge}
              className="flex items-center gap-1.5 rounded-md bg-[#2962ff] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#1e53e5] disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              注册外部策略桥
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
