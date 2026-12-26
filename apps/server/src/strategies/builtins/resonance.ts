import {
  classifyMarkerSignal,
  type BarData,
  type StrategyAnalysisResult,
  type StrategyLine,
  type StrategyMarker,
  type StrategyParamValues,
  type StrategyZone,
} from '@trading-board/shared';
import type { StrategyExecutionContext, StrategyPlugin } from '../types.js';
import { resolveParams } from '../types.js';
import { chanlunPlugin } from './chanlun.js';
import { smcPlugin } from './smc.js';

interface StructureBiasEvent {
  confirmTime: number;
  bias: 'bull' | 'bear';
  label: string;
}

function extractStructureEvents(lines: StrategyLine[]): StructureBiasEvent[] {
  const events: StructureBiasEvent[] = [];
  for (const line of lines) {
    if (line.points.length === 0) continue;
    let bias: 'bull' | 'bear' | null = null;
    if (line.id.startsWith('smc_struct_up_')) {
      bias = 'bull';
    } else if (line.id.startsWith('smc_struct_dn_')) {
      bias = 'bear';
    }
    if (!bias) continue;
    const confirmPoint = line.points[line.points.length - 1]!;
    events.push({
      confirmTime: confirmPoint.timestamp,
      bias,
      label: line.label || 'BOS',
    });
  }
  events.sort((a, b) => a.confirmTime - b.confirmTime);
  return events;
}

function getBiasAtTime(
  events: StructureBiasEvent[],
  timestamp: number,
): StructureBiasEvent | null {
  let latest: StructureBiasEvent | null = null;
  for (const ev of events) {
    if (ev.confirmTime <= timestamp) {
      latest = ev;
    } else {
      break;
    }
  }
  return latest;
}

function isZoneDirectionMatch(zone: StrategyZone, signal: 'buy' | 'sell'): boolean {
  if (signal === 'buy') {
    return (
      zone.id.startsWith('smc_ob_bull_') ||
      zone.id.startsWith('smc_fvg_bull_') ||
      zone.label === 'Bull OB' ||
      zone.label === 'FVG+'
    );
  }
  return (
    zone.id.startsWith('smc_ob_bear_') ||
    zone.id.startsWith('smc_fvg_bear_') ||
    zone.label === 'Bear OB' ||
    zone.label === 'FVG-'
  );
}

function extractBspCode(text: string): string {
  const match = text.toUpperCase().match(/\b([123][BS])\b/);
  return match?.[1] ?? '';
}

function isRightSideBsp(code: string): boolean {
  return code === '2B' || code === '3B' || code === '2S' || code === '3S';
}

function highlightZone(zone: StrategyZone, signal: 'buy' | 'sell'): StrategyZone {
  const isOb = zone.group === 'ob' || zone.id.includes('_ob_');
  if (signal === 'buy') {
    return {
      ...zone,
      id: `res_${zone.id}`,
      fillColor: isOb ? 'rgba(16, 185, 129, 0.24)' : 'rgba(56, 189, 248, 0.22)',
      borderColor: isOb ? 'rgba(16, 185, 129, 0.95)' : 'rgba(56, 189, 248, 0.9)',
      borderStyle: isOb ? 'solid' : 'dashed',
      label: `共振 ${zone.label ?? (isOb ? 'Bull OB' : 'FVG+')}`,
      labelColor: isOb ? '#a7f3d0' : '#bae6fd',
      group: 'resonance_zone',
    };
  }
  return {
    ...zone,
    id: `res_${zone.id}`,
    fillColor: isOb ? 'rgba(244, 63, 94, 0.24)' : 'rgba(251, 146, 60, 0.22)',
    borderColor: isOb ? 'rgba(244, 63, 94, 0.95)' : 'rgba(251, 146, 60, 0.9)',
    borderStyle: isOb ? 'solid' : 'dashed',
    label: `共振 ${zone.label ?? (isOb ? 'Bear OB' : 'FVG-')}`,
    labelColor: isOb ? '#fecdd3' : '#fed7aa',
    group: 'resonance_zone',
  };
}

export const resonancePlugin: StrategyPlugin = {
  meta: {
    id: 'builtin:resonance',
    name: 'SMC + 缠论结构共振 (精选买卖点)',
    description:
      '融合缠论 1/2/3 类买卖点与 SMC 市场结构（BOS/CHoCH）及机构订单块（OB/FVG），过滤逆势噪点并高亮高胜率共振信号',
    category: 'signal',
    kind: 'builtin',
    author: 'TradingBoard',
    version: '1.0.0',
    overlay: true,
    removable: false,
    paramsSchema: [
      {
        key: 'biMode',
        label: '缠论成笔标准',
        type: 'select',
        defaultValue: 'strict',
        options: [
          { label: '严格新笔 (≥5根合并K)', value: 'strict' },
          { label: '宽松老笔 (≥4根合并K)', value: 'loose' },
        ],
      },
      {
        key: 'swingLength',
        label: 'SMC 波段周期',
        type: 'number',
        defaultValue: 5,
        min: 2,
        max: 15,
        step: 1,
      },
      {
        key: 'zoneTolerancePct',
        label: 'OB/FVG 贴近容差 (%)',
        type: 'number',
        defaultValue: 0.8,
        min: 0,
        max: 3,
        step: 0.2,
      },
      {
        key: 'requireZoneConfluence',
        label: '严格要求踩中 OB/FVG',
        type: 'boolean',
        defaultValue: false,
      },
      {
        key: 'showSupportZones',
        label: '高亮共振 OB/FVG 区',
        type: 'boolean',
        defaultValue: true,
      },
    ],
  },

  async analyze(
    bars: BarData[],
    incomingParams: StrategyParamValues,
    ctx: StrategyExecutionContext,
  ): Promise<StrategyAnalysisResult> {
    const t0 = performance.now();
    const params = resolveParams(this.meta, incomingParams);
    const biMode = params.biMode === 'loose' ? 'loose' : 'strict';
    const rawSwing = Number(params.swingLength);
    const swingLength = Number.isFinite(rawSwing)
      ? Math.max(2, Math.min(15, Math.round(rawSwing)))
      : 5;
    const rawTol = Number(params.zoneTolerancePct);
    const zoneTolerancePct = Number.isFinite(rawTol)
      ? Math.max(0, Math.min(3, rawTol))
      : 0.8;
    const requireZoneConfluence = Boolean(params.requireZoneConfluence);
    const showSupportZones = params.showSupportZones !== false;

    if (!Array.isArray(bars) || bars.length < 20) {
      return {
        strategyId: this.meta.id,
        strategyName: this.meta.name,
        computedAt: Date.now(),
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        lines: [],
        zones: [],
        markers: [],
        plots: [],
        summary: {
          SMC方向: '中性',
          缠论原信号: 0,
          共振精选: 0,
          最新共振: 'K 线数量不足',
        },
      };
    }

    const [chanRes, smcRes] = await Promise.all([
      chanlunPlugin.analyze(
        bars,
        {
          biMode,
          showBi: true,
          showSegment: false,
          showZhongshu: false,
          showBsp: true,
        },
        ctx,
      ),
      smcPlugin.analyze(
        bars,
        {
          swingLength,
          showStructure: true,
          showOb: true,
          showFvg: true,
          onlyActiveZones: false,
        },
        ctx,
      ),
    ]);

    const structureEvents = extractStructureEvents(smcRes.lines);
    const latestEvent = structureEvents[structureEvents.length - 1] ?? null;
    const smcDirectionLabel =
      latestEvent?.bias === 'bull'
        ? '偏多 (Bull)'
        : latestEvent?.bias === 'bear'
          ? '偏空 (Bear)'
          : '中性';

    const barIndexByTime = new Map<number, number>();
    for (let i = 0; i < bars.length; i++) {
      barIndexByTime.set(bars[i]!.timestamp, i);
    }

    const tolRatio = zoneTolerancePct / 100;
    const chanBspMarkers = chanRes.markers.filter((m) => classifyMarkerSignal(m) !== null);
    const resonanceMarkers: StrategyMarker[] = [];
    const highlightedZones = new Map<string, StrategyZone>();

    for (const m of chanBspMarkers) {
      const signal = classifyMarkerSignal(m);
      if (!signal) continue;

      const biasEvent = getBiasAtTime(structureEvents, m.timestamp);
      const hasBiasAlign =
        (signal === 'buy' && biasEvent?.bias === 'bull') ||
        (signal === 'sell' && biasEvent?.bias === 'bear');

      const markerBarIdx = barIndexByTime.get(m.timestamp) ?? -1;
      const bar = markerBarIdx >= 0 ? bars[markerBarIdx] : undefined;
      const tol = Math.abs(m.price) * tolRatio;

      const matchedZones: StrategyZone[] = [];
      for (const z of smcRes.zones) {
        if (!isZoneDirectionMatch(z, signal)) continue;
        if (z.startTime >= m.timestamp) continue;

        const endBarIdx = barIndexByTime.get(z.endTime) ?? -1;
        const withinTimeWindow =
          m.timestamp <= z.endTime ||
          (z.group === 'ob' &&
            markerBarIdx >= 0 &&
            endBarIdx >= 0 &&
            markerBarIdx <= endBarIdx + 3);
        if (!withinTimeWindow) continue;

        const zoneLow = z.low - tol;
        const zoneHigh = z.high + tol;
        const touchesZone = bar
          ? bar.low <= zoneHigh && bar.high >= zoneLow
          : m.price >= zoneLow && m.price <= zoneHigh;

        if (touchesZone) {
          matchedZones.push(z);
        }
      }

      const hasZoneAlign = matchedZones.length > 0;
      const passed = requireZoneConfluence
        ? hasZoneAlign
        : hasBiasAlign || hasZoneAlign;

      if (!passed) continue;

      const bspCode = extractBspCode(m.text);
      const rightSide = isRightSideBsp(bspCode);
      const hasOb = matchedZones.some(
        (z) => z.group === 'ob' || z.id.includes('_ob_'),
      );
      const hasFvg = matchedZones.some(
        (z) => z.group === 'fvg' || z.id.includes('_fvg_'),
      );

      const reasons: string[] = [];
      if (bspCode) reasons.push(bspCode);
      if (hasOb) reasons.push('OB');
      if (hasFvg) reasons.push('FVG');
      if (hasBiasAlign && biasEvent) reasons.push(biasEvent.label);

      const confidence =
        (hasBiasAlign ? 1 : 0) + (hasZoneAlign ? 1 : 0) + (rightSide ? 1 : 0);
      const isBuy = signal === 'buy';
      const prefix =
        confidence >= 3
          ? isBuy
            ? '★共振买'
            : '★共振卖'
          : isBuy
            ? '共振买'
            : '共振卖';
      const tagText =
        reasons.length > 0 ? `${prefix} (${reasons.join('+')})` : prefix;

      const color = isBuy
        ? confidence >= 2
          ? '#089981'
          : '#10b981'
        : confidence >= 2
          ? '#f23645'
          : '#f97316';

      resonanceMarkers.push({
        id: `res_${signal}_${m.timestamp}_${bspCode || 'sig'}`,
        timestamp: m.timestamp,
        price: m.price,
        text: tagText,
        position: isBuy ? 'below' : 'above',
        color,
        textColor: '#ffffff',
        shape: 'tag',
        group: 'resonance',
        signal,
      });

      if (showSupportZones) {
        for (const z of matchedZones) {
          if (!highlightedZones.has(z.id)) {
            highlightedZones.set(z.id, highlightZone(z, signal));
          }
        }
      }
    }

    const biLines: StrategyLine[] = chanRes.lines
      .filter((l) => l.group === 'bi')
      .map((l) => ({
        ...l,
        id: `res_${l.id}`,
        width: 1.2,
      }));

    const zones = showSupportZones
      ? Array.from(highlightedZones.values()).sort((a, b) => a.startTime - b.startTime)
      : [];

    const latestResonance =
      resonanceMarkers[resonanceMarkers.length - 1]?.text ?? '暂无';

    return {
      strategyId: this.meta.id,
      strategyName: this.meta.name,
      computedAt: Date.now(),
      durationMs: Math.round((performance.now() - t0) * 100) / 100,
      lines: biLines,
      zones,
      markers: resonanceMarkers,
      plots: [],
      summary: {
        SMC方向: smcDirectionLabel,
        缠论原信号: chanBspMarkers.length,
        共振精选: resonanceMarkers.length,
        最新共振: latestResonance,
      },
    };
  },
};
