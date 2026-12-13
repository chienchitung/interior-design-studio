import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, RotateCcw, Check } from 'lucide-react';

interface StrokePoint {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

interface MaskStroke {
  sizeNorm: number; // brush diameter relative to min(width, height)
  points: StrokePoint[];
}

interface MaskCanvasOverlayProps {
  active: boolean;
  brushSizePx: number;
  onBrushSizeChange: (size: number) => void;
  onMaskChange: (maskDataUrl: string | null) => void;
  onClose: () => void;
  clearTrigger?: number;
}

const BRUSH_PRESETS = [
  { label: '細', px: 20 },
  { label: '中', px: 42 },
  { label: '粗', px: 76 },
] as const;

export const MaskCanvasOverlay: React.FC<MaskCanvasOverlayProps> = ({
  active,
  brushSizePx,
  onBrushSizeChange,
  onMaskChange,
  onClose,
  clearTrigger = 0,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<MaskStroke[]>([]);
  const drawingRef = useRef<MaskStroke | null>(null);
  const [strokeCount, setStrokeCount] = useState(0);

  const drawStrokesOnContext = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      width: number,
      height: number,
      strokes: MaskStroke[],
      color: string,
    ) => {
      const minDim = Math.max(1, Math.min(width, height));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = color;
      ctx.fillStyle = color;

      for (const stroke of strokes) {
        if (stroke.points.length === 0) continue;
        const radius = Math.max(4, stroke.sizeNorm * minDim);
        ctx.lineWidth = radius;
        if (stroke.points.length === 1) {
          const p = stroke.points[0];
          ctx.beginPath();
          ctx.arc(p.x * width, p.y * height, radius / 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.moveTo(stroke.points[0].x * width, stroke.points[0].y * height);
          for (let i = 1; i < stroke.points.length; i++) {
            ctx.lineTo(stroke.points[i].x * width, stroke.points[i].y * height);
          }
          ctx.stroke();
        }
      }
    },
    [],
  );

  const renderDisplayCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    const allStrokes = drawingRef.current
      ? [...strokesRef.current, drawingRef.current]
      : strokesRef.current;
    if (allStrokes.length === 0) return;

    // Draw uniformly translucent mask so overlapping strokes don't stack alpha unevenly
    const offscreen = document.createElement('canvas');
    offscreen.width = width;
    offscreen.height = height;
    const offCtx = offscreen.getContext('2d');
    if (!offCtx) return;
    drawStrokesOnContext(offCtx, width, height, allStrokes, '#818cf8');

    ctx.save();
    ctx.globalAlpha = 0.48;
    ctx.drawImage(offscreen, 0, 0);
    ctx.restore();
  }, [drawStrokesOnContext]);

  const emitBinaryMask = useCallback(() => {
    const strokes = strokesRef.current;
    if (strokes.length === 0) {
      onMaskChange(null);
      return;
    }
    const canvas = canvasRef.current;
    const rect = canvas?.getBoundingClientRect();
    const aspect = rect && rect.height > 0 ? rect.width / rect.height : 4 / 3;
    const maxEdge = 1024;
    const width = aspect >= 1 ? maxEdge : Math.max(128, Math.round(maxEdge * aspect));
    const height = aspect >= 1 ? Math.max(128, Math.round(maxEdge / aspect)) : maxEdge;

    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = width;
    maskCanvas.height = height;
    const ctx = maskCanvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    drawStrokesOnContext(ctx, width, height, strokes, '#ffffff');
    onMaskChange(maskCanvas.toDataURL('image/png'));
  }, [drawStrokesOnContext, onMaskChange]);

  useEffect(() => {
    strokesRef.current = [];
    drawingRef.current = null;
    setStrokeCount(0);
    renderDisplayCanvas();
    onMaskChange(null);
  }, [clearTrigger, onMaskChange, renderDisplayCanvas]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => renderDisplayCanvas());
    observer.observe(canvas);
    renderDisplayCanvas();
    return () => observer.disconnect();
  }, [renderDisplayCanvas]);

  const toNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): StrokePoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!active) return;
    const pt = toNormalizedPoint(e);
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!pt || !rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const minDim = Math.max(1, Math.min(rect.width, rect.height));
    drawingRef.current = {
      sizeNorm: brushSizePx / minDim,
      points: [pt],
    };
    renderDisplayCanvas();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!active || !drawingRef.current) return;
    const pt = toNormalizedPoint(e);
    if (!pt) return;
    drawingRef.current.points.push(pt);
    renderDisplayCanvas();
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    strokesRef.current = [...strokesRef.current, drawingRef.current];
    drawingRef.current = null;
    setStrokeCount(strokesRef.current.length);
    renderDisplayCanvas();
    emitBinaryMask();
  };

  const handleUndoStroke = () => {
    if (strokesRef.current.length === 0) return;
    strokesRef.current = strokesRef.current.slice(0, -1);
    setStrokeCount(strokesRef.current.length);
    renderDisplayCanvas();
    emitBinaryMask();
  };

  const handleClear = () => {
    strokesRef.current = [];
    drawingRef.current = null;
    setStrokeCount(0);
    renderDisplayCanvas();
    onMaskChange(null);
  };

  if (!active && strokeCount === 0) return null;

  return (
    <>
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
        className={`absolute inset-0 h-full w-full touch-none ${
          active ? 'z-10 cursor-crosshair' : 'pointer-events-none z-10'
        }`}
        aria-label="局部修改塗抹遮罩"
      />
      {active && (
        <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-indigo-400/40 bg-neutral-950/92 px-3 py-1.5 text-[11px] text-white shadow-2xl backdrop-blur-md">
          <span className="hidden text-indigo-200 sm:inline">塗抹想修改的區域</span>
          <div className="flex items-center gap-0.5 rounded-full bg-neutral-900 p-0.5">
            {BRUSH_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => onBrushSizeChange(preset.px)}
                className={`rounded-full px-2 py-0.5 font-bold transition-colors ${
                  brushSizePx === preset.px
                    ? 'bg-indigo-500 text-white'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={strokeCount === 0}
            onClick={handleUndoStroke}
            className="rounded-full p-1 text-neutral-300 hover:bg-neutral-800 hover:text-white disabled:opacity-30"
            title="復原上一筆"
          >
            <RotateCcw size={12} />
          </button>
          <button
            type="button"
            disabled={strokeCount === 0}
            onClick={handleClear}
            className="rounded-full p-1 text-neutral-300 hover:bg-neutral-800 hover:text-white disabled:opacity-30"
            title="清除所有塗抹"
          >
            <Eraser size={12} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 font-bold text-black hover:bg-neutral-200"
          >
            <Check size={11} />
            完成
          </button>
        </div>
      )}
    </>
  );
};
