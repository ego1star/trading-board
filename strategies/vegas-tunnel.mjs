/**
 * 本地热插拔策略插件示例：Vegas 维加斯隧道 (EMA12 / EMA144 / EMA169)
 *
 * 将任意符合此接口的 .mjs 文件放入仓库根目录 strategies/ 文件夹，
 * 在前端「策略插件」抽屉点击「刷新本地插件」即可自动加载，无需重新编译！
 */

function calcEma(bars, period) {
  const k = 2 / (period + 1);
  const out = [];
  let prev = null;
  for (let i = 0; i < bars.length; i++) {
    const close = bars[i].close;
    prev = prev === null ? close : close * k + prev * (1 - k);
    out.push({
      timestamp: bars[i].timestamp,
      value: i + 1 >= Math.min(period, 10) ? prev : null,
    });
  }
  return out;
}

export default {
  id: 'vegas-tunnel',
  name: 'Vegas 维加斯隧道 (本地热插拔示例)',
  description:
    '经典 EMA144 / EMA169 隧道 + EMA12 过滤线，自动标注价格金叉/死叉隧道信号（来自 strategies/vegas-tunnel.mjs）',
  category: 'indicator',
  author: 'TradingBoard Example',
  version: '1.0.0',
  overlay: true,
  paramsSchema: [
    { key: 'filterPeriod', label: '过滤均线 (EMA)', type: 'number', defaultValue: 12, min: 3, max: 50, step: 1 },
    { key: 'fastTunnel', label: '隧道快线 (EMA)', type: 'number', defaultValue: 144, min: 30, max: 300, step: 1 },
    { key: 'slowTunnel', label: '隧道慢线 (EMA)', type: 'number', defaultValue: 169, min: 50, max: 400, step: 1 },
    { key: 'showSignals', label: '显示突破信号', type: 'boolean', defaultValue: true },
  ],

  analyze(bars, params) {
    const filterN = Number(params.filterPeriod) || 12;
    const fastN = Number(params.fastTunnel) || 144;
    const slowN = Number(params.slowTunnel) || 169;
    const showSignals = params.showSignals !== false;

    const emaFilter = calcEma(bars, filterN);
    const emaFast = calcEma(bars, fastN);
    const emaSlow = calcEma(bars, slowN);

    const markers = [];
    if (showSignals) {
      for (let i = 1; i < bars.length; i++) {
        const prevF = emaFilter[i - 1]?.value;
        const currF = emaFilter[i]?.value;
        const prevTop = Math.max(emaFast[i - 1]?.value ?? -Infinity, emaSlow[i - 1]?.value ?? -Infinity);
        const currTop = Math.max(emaFast[i]?.value ?? -Infinity, emaSlow[i]?.value ?? -Infinity);
        const prevBot = Math.min(emaFast[i - 1]?.value ?? Infinity, emaSlow[i - 1]?.value ?? Infinity);
        const currBot = Math.min(emaFast[i]?.value ?? Infinity, emaSlow[i]?.value ?? Infinity);

        if (prevF === null || currF === null || !Number.isFinite(currTop)) continue;

        if (prevF <= prevTop && currF > currTop) {
          markers.push({
            id: `vegas_long_${bars[i].timestamp}`,
            timestamp: bars[i].timestamp,
            price: bars[i].low,
            text: '上穿隧道',
            position: 'below',
            color: '#089981',
            textColor: '#ffffff',
            shape: 'tag',
          });
        } else if (prevF >= prevBot && currF < currBot) {
          markers.push({
            id: `vegas_short_${bars[i].timestamp}`,
            timestamp: bars[i].timestamp,
            price: bars[i].high,
            text: '下破隧道',
            position: 'above',
            color: '#f23645',
            textColor: '#ffffff',
            shape: 'tag',
          });
        }
      }
    }

    const lastF = emaFilter[emaFilter.length - 1]?.value;
    const lastSlow = emaSlow[emaSlow.length - 1]?.value;
    const bias =
      lastF !== null && lastSlow !== null
        ? lastF > lastSlow
          ? '隧道上方 (偏多)'
          : '隧道下方 (偏空)'
        : '--';

    return {
      lines: [],
      zones: [],
      markers: markers.slice(-20),
      plots: [
        { id: 'vegas_filter', name: `EMA${filterN}`, color: '#38bdf8', width: 1.3, style: 'dashed', points: emaFilter },
        { id: 'vegas_fast', name: `EMA${fastN}`, color: '#f59e0b', width: 1.6, style: 'solid', points: emaFast },
        { id: 'vegas_slow', name: `EMA${slowN}`, color: '#ec4899', width: 1.6, style: 'solid', points: emaSlow },
      ],
      summary: {
        当前位置: bias,
        触发信号: markers.length,
      },
    };
  },
};
