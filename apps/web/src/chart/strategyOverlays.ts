import {
  registerOverlay,
  type Chart,
  type OverlayCreate,
  type OverlayFigure,
} from 'klinecharts';
import type { StrategyAnalysisResult } from '@trading-board/shared';

export const STRATEGY_OVERLAY_GROUP_ID = 'strategy_layer';

interface ZoneExtendData {
  fillColor: string;
  borderColor: string;
  borderStyle?: 'solid' | 'dashed';
  label?: string;
  labelColor?: string;
}

interface PolylineExtendData {
  color: string;
  width?: number;
  style?: 'solid' | 'dashed';
  label?: string;
  labelColor?: string;
}

interface MarkerExtendData {
  text: string;
  position: 'above' | 'below' | 'exact';
  color: string;
  textColor?: string;
}

let registered = false;

export function ensureStrategyOverlaysRegistered(): void {
  if (registered) return;
  registered = true;

  // 1. 通用半透明矩形区域（缠论中枢、SMC 订单块 OB、FVG 缺口）
  registerOverlay<ZoneExtendData>({
    name: 'strategy_zone',
    totalStep: 2,
    lock: true,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const [c1, c2] = coordinates;
      if (!c1 || !c2) return [];
      const ext = overlay.extendData;
      const x = Math.min(c1.x, c2.x);
      const y = Math.min(c1.y, c2.y);
      const width = Math.max(4, Math.abs(c2.x - c1.x));
      const height = Math.max(3, Math.abs(c2.y - c1.y));

      const figures: OverlayFigure[] = [
        {
          type: 'rect',
          ignoreEvent: true,
          attrs: { x, y, width, height },
          styles: {
            style: 'stroke_fill',
            color: ext?.fillColor ?? 'rgba(99, 102, 241, 0.16)',
            borderColor: ext?.borderColor ?? 'rgba(129, 140, 248, 0.75)',
            borderSize: 1,
            borderStyle: ext?.borderStyle ?? 'solid',
            borderDashedValue: [4, 3],
            borderRadius: 2,
          },
        },
      ];

      if (ext?.label && width >= 22) {
        figures.push({
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: x + width - 4,
            y: y + 3,
            text: ext.label,
            align: 'right',
            baseline: 'top',
          },
          styles: {
            style: 'fill',
            color: ext.labelColor ?? '#e2e8f0',
            backgroundColor: 'rgba(13, 16, 23, 0.65)',
            size: 10,
            weight: 600,
            paddingLeft: 4,
            paddingRight: 4,
            paddingTop: 1,
            paddingBottom: 1,
            borderRadius: 2,
          },
        });
      }

      return figures;
    },
  });

  // 2. 通用多点折线 / 连续曲线（缠论笔、线段、BOS/CHoCH 突破线、Pine plot()、Vegas 隧道）
  registerOverlay<PolylineExtendData>({
    name: 'strategy_polyline',
    totalStep: 2,
    lock: true,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const ext = overlay.extendData;

      const figures: OverlayFigure[] = [
        {
          type: 'line',
          ignoreEvent: true,
          attrs: { coordinates },
          styles: {
            style: ext?.style ?? 'solid',
            size: ext?.width ?? 1.5,
            color: ext?.color ?? '#38bdf8',
            dashedValue: [4, 3],
          },
        },
      ];

      if (ext?.label && coordinates.length >= 2) {
        const first = coordinates[0]!;
        const last = coordinates[coordinates.length - 1]!;
        const midX = (first.x + last.x) / 2;
        const midY = Math.min(first.y, last.y) - 4;
        figures.push({
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: midX,
            y: midY,
            text: ext.label,
            align: 'center',
            baseline: 'bottom',
          },
          styles: {
            style: 'fill',
            color: ext.labelColor ?? ext.color ?? '#e2e8f0',
            backgroundColor: 'rgba(13, 16, 23, 0.72)',
            size: 10,
            weight: 700,
            paddingLeft: 4,
            paddingRight: 4,
            paddingTop: 1,
            paddingBottom: 1,
            borderRadius: 2,
          },
        });
      }

      return figures;
    },
  });

  // 3. 通用信号点位标注（缠论 1B/2B/3B/1S/2S/3S、Pine BUY/SELL、Freqtrade LONG/SHORT）
  registerOverlay<MarkerExtendData>({
    name: 'strategy_marker',
    totalStep: 1,
    lock: true,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, overlay }) => {
      const pt = coordinates[0];
      if (!pt) return [];
      const ext = overlay.extendData;
      const pos = ext?.position ?? 'below';
      const color = ext?.color ?? '#089981';
      const textColor = ext?.textColor ?? '#ffffff';
      const offsetY = pos === 'below' ? 14 : pos === 'above' ? -14 : 0;

      const figures: OverlayFigure[] = [];

      // 小三角锚点指示方向
      if (pos === 'below') {
        figures.push({
          type: 'polygon',
          ignoreEvent: true,
          attrs: {
            coordinates: [
              { x: pt.x, y: pt.y + 4 },
              { x: pt.x - 4, y: pt.y + 11 },
              { x: pt.x + 4, y: pt.y + 11 },
            ],
          },
          styles: { style: 'fill', color },
        });
      } else if (pos === 'above') {
        figures.push({
          type: 'polygon',
          ignoreEvent: true,
          attrs: {
            coordinates: [
              { x: pt.x, y: pt.y - 4 },
              { x: pt.x - 4, y: pt.y - 11 },
              { x: pt.x + 4, y: pt.y - 11 },
            ],
          },
          styles: { style: 'fill', color },
        });
      }

      figures.push({
        type: 'text',
        ignoreEvent: true,
        attrs: {
          x: pt.x,
          y: pt.y + offsetY,
          text: ext?.text ?? 'SIG',
          align: 'center',
          baseline: pos === 'below' ? 'top' : pos === 'above' ? 'bottom' : 'middle',
        },
        styles: {
          style: 'fill',
          color: textColor,
          backgroundColor: color,
          size: 10,
          weight: 700,
          paddingLeft: 5,
          paddingRight: 5,
          paddingTop: 2,
          paddingBottom: 2,
          borderRadius: 3,
        },
      });

      return figures;
    },
  });
}

export function clearStrategyOverlays(chart: Chart): void {
  chart.removeOverlay({ groupId: STRATEGY_OVERLAY_GROUP_ID });
}

export function renderStrategyResultsOnChart(
  chart: Chart,
  results: StrategyAnalysisResult[],
): void {
  ensureStrategyOverlaysRegistered();
  chart.removeOverlay({ groupId: STRATEGY_OVERLAY_GROUP_ID });

  const toCreate: OverlayCreate[] = [];

  for (const res of results) {
    if (res.error) continue;

    // 1. 区域最底层 (zLevel = -2)，不遮挡 K 线和笔
    for (const z of res.zones) {
      toCreate.push({
        name: 'strategy_zone',
        groupId: STRATEGY_OVERLAY_GROUP_ID,
        paneId: 'candle_pane',
        zLevel: -2,
        fixedZLevel: true,
        lock: true,
        points: [
          { timestamp: z.startTime, value: z.high },
          { timestamp: z.endTime, value: z.low },
        ],
        extendData: {
          fillColor: z.fillColor,
          borderColor: z.borderColor,
          borderStyle: z.borderStyle,
          label: z.label,
          labelColor: z.labelColor,
        } satisfies ZoneExtendData,
      });
    }

    // 2. 连续曲线 plot()（按非空连续段切片渲染，支持断点）
    for (const p of res.plots) {
      let segment: Array<{ timestamp: number; value: number }> = [];
      const flushSegment = () => {
        if (segment.length >= 2) {
          toCreate.push({
            name: 'strategy_polyline',
            groupId: STRATEGY_OVERLAY_GROUP_ID,
            paneId: 'candle_pane',
            zLevel: -1,
            fixedZLevel: true,
            lock: true,
            points: segment,
            extendData: {
              color: p.color,
              width: p.width ?? 1.5,
              style: p.style ?? 'solid',
            } satisfies PolylineExtendData,
          });
        }
        segment = [];
      };

      for (const pt of p.points) {
        if (typeof pt.value === 'number' && Number.isFinite(pt.value)) {
          segment.push({ timestamp: pt.timestamp, value: pt.value });
        } else {
          flushSegment();
        }
      }
      flushSegment();
    }

    // 3. 折线 / 笔 / 线段 / BOS 突破线
    for (const l of res.lines) {
      if (l.points.length < 2) continue;
      toCreate.push({
        name: 'strategy_polyline',
        groupId: STRATEGY_OVERLAY_GROUP_ID,
        paneId: 'candle_pane',
        zLevel: 1,
        fixedZLevel: true,
        lock: true,
        points: l.points.map((pt) => ({ timestamp: pt.timestamp, value: pt.price })),
        extendData: {
          color: l.color,
          width: l.width ?? 1.5,
          style: l.style ?? 'solid',
          label: l.label,
          labelColor: l.labelColor,
        } satisfies PolylineExtendData,
      });
    }

    // 4. 买卖点 / 结构信号标签最顶层 (zLevel = 3)
    for (const m of res.markers) {
      toCreate.push({
        name: 'strategy_marker',
        groupId: STRATEGY_OVERLAY_GROUP_ID,
        paneId: 'candle_pane',
        zLevel: 3,
        fixedZLevel: true,
        lock: true,
        points: [{ timestamp: m.timestamp, value: m.price }],
        extendData: {
          text: m.text,
          position: m.position,
          color: m.color,
          textColor: m.textColor,
        } satisfies MarkerExtendData,
      });
    }
  }

  if (toCreate.length > 0) {
    chart.createOverlay(toCreate);
  }
}
