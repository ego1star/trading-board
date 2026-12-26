import {
  ArrowUpRight,
  Columns2,
  Eye,
  EyeOff,
  GitCommitHorizontal,
  Magnet,
  Minus,
  MousePointer2,
  MoveDiagonal,
  MoveHorizontal,
  MoveVertical,
  Pencil,
  SlidersHorizontal,
  Tag,
  Trash2,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { useBoardStore } from '../stores/useBoardStore';

interface DrawingToolDef {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

const DRAWING_TOOLS: DrawingToolDef[] = [
  { id: 'segment', label: '趋势线段', icon: MoveDiagonal },
  { id: 'rayLine', label: '趋势射线', icon: ArrowUpRight },
  { id: 'straightLine', label: '无限直线', icon: GitCommitHorizontal },
  { id: 'horizontalStraightLine', label: '水平支撑/阻力线', icon: Minus },
  { id: 'horizontalRayLine', label: '水平射线', icon: MoveHorizontal },
  { id: 'verticalStraightLine', label: '垂直时间线', icon: MoveVertical },
  { id: 'parallelStraightLine', label: '平行通道', icon: Columns2 },
  { id: 'fibonacciLine', label: '斐波那契回撤', icon: SlidersHorizontal },
  { id: 'priceLine', label: '价格标注线', icon: Tag },
  { id: 'brush', label: '自由画笔', icon: Pencil },
];

interface DrawingSidebarProps {
  onSelectTool: (overlayName: string) => void;
  onCancelDrawing: () => void;
  onClearDrawings: () => void;
}

export function DrawingSidebar({
  onSelectTool,
  onCancelDrawing,
  onClearDrawings,
}: DrawingSidebarProps) {
  const activeDrawingTool = useBoardStore((s) => s.activeDrawingTool);
  const setActiveDrawingTool = useBoardStore((s) => s.setActiveDrawingTool);
  const magnetMode = useBoardStore((s) => s.magnetMode);
  const toggleMagnetMode = useBoardStore((s) => s.toggleMagnetMode);
  const drawingsVisible = useBoardStore((s) => s.drawingsVisible);
  const toggleDrawingsVisible = useBoardStore((s) => s.toggleDrawingsVisible);

  return (
    <aside className="flex w-11 shrink-0 select-none flex-col items-center justify-between border-r border-[#242b3d] bg-[#131722] py-2">
      <div className="flex flex-col items-center gap-1">
        {/* 指针 / 取消画线 */}
        <button
          title="十字光标（取消画线，Esc）"
          onClick={onCancelDrawing}
          className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
            activeDrawingTool === null
              ? 'bg-[#2962ff]/20 text-[#5c8dff]'
              : 'text-[#8a94a7] hover:bg-[#1e2538] hover:text-white'
          }`}
        >
          <MousePointer2 className="h-4 w-4" />
        </button>

        <div className="my-1 h-px w-6 bg-[#242b3d]" />

        {DRAWING_TOOLS.map((tool) => {
          const Icon = tool.icon;
          const active = activeDrawingTool === tool.id;
          return (
            <button
              key={tool.id}
              title={tool.label}
              onClick={() => {
                setActiveDrawingTool(tool.id);
                onSelectTool(tool.id);
              }}
              className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                active
                  ? 'bg-[#2962ff] text-white shadow-sm'
                  : 'text-[#8a94a7] hover:bg-[#1e2538] hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" />
            </button>
          );
        })}
      </div>

      {/* 底部控制区：磁吸 / 显隐 / 清空 */}
      <div className="flex flex-col items-center gap-1 border-t border-[#242b3d] pt-2">
        <button
          title={magnetMode ? '磁吸吸附 OHLC：已开启' : '磁吸吸附 OHLC：已关闭'}
          onClick={toggleMagnetMode}
          className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
            magnetMode
              ? 'bg-[#2962ff]/20 text-[#5c8dff]'
              : 'text-[#8a94a7] hover:bg-[#1e2538] hover:text-white'
          }`}
        >
          <Magnet className="h-4 w-4" />
        </button>

        <button
          title={drawingsVisible ? '隐藏全部画线' : '显示全部画线'}
          onClick={toggleDrawingsVisible}
          className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
            !drawingsVisible
              ? 'bg-amber-500/20 text-amber-400'
              : 'text-[#8a94a7] hover:bg-[#1e2538] hover:text-white'
          }`}
        >
          {drawingsVisible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
        </button>

        <button
          title="清空当前标的全部画线"
          onClick={onClearDrawings}
          className="flex h-8 w-8 items-center justify-center rounded-md text-[#8a94a7] transition-colors hover:bg-rose-500/15 hover:text-rose-400"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </aside>
  );
}
