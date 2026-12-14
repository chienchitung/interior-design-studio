import { isKitchen, modules } from '../services/kitchen';
import React, { useState } from 'react';
import { Lock, Unlock, Copy, Trash2, RotateCcw } from 'lucide-react';
import { furnitureSize, kindOf, doorCount, type SizePreview } from '../services/furnitureSize';
import type { EmptyRoomFurnishingKey, FurnitureSize, FloorPlanFurnitureTransform } from '../types';

type Axis = keyof FurnitureSize;
const labels = { width: '寬度', depth: '深度', height: '高度' };

function Dimension({
  axis,
  value,
  locked,
  edited,
  onPreview,
  onCommit,
}: {
  axis: Axis | 'elevation';
  value: number;
  locked: boolean;
  edited: boolean;
  onPreview: (v: number | null) => void;
  onCommit: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [error, setError] = useState('');
  const label = axis === 'elevation' ? '離地' : labels[axis];
  const min = axis === 'elevation' ? 0 : 1,
    max = axis === 'elevation' ? 450 : 1000;
  const rounded = Math.round(value * 10) / 10;
  const finish = (n: number) => {
    setDraft(null);
    setDrag(null);
    onPreview(null);
    if (!Number.isFinite(n) || n < min || n > max) {
      setError(`請輸入 ${min} 到 ${max} 公分`);
      return;
    }
    setError('');
    const fixed = Math.round(n * 10) / 10;
    if (fixed !== rounded) onCommit(fixed);
  };
  return (
    <div>
      <div className="flex items-center gap-2">
        <span
          title={edited ? '已指定尺寸' : undefined}
          className={edited ? 'shrink-0 text-[#96a585]' : 'shrink-0 text-neutral-400'}
        >
          {label}
        </span>
        <input
          aria-label={label + '滑桿'}
          type="range"
          min={min}
          max={Math.max(
            Math.ceil(rounded),
            axis === 'width' ? 360 : axis === 'height' ? 300 : axis === 'elevation' ? 450 : 250,
          )}
          step="1"
          disabled={locked}
          value={drag ?? Math.round(rounded)}
          className="studio-slider w-0 flex-1 disabled:opacity-35"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrag(Math.round(rounded));
          }}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (drag === null) finish(n);
            else {
              setDrag(n);
              onPreview(n);
            }
          }}
          onPointerUp={(e) => {
            if (drag !== null) finish(Number(e.currentTarget.value));
          }}
          onPointerCancel={() => {
            setDrag(null);
            onPreview(null);
          }}
        />
        <input
          aria-label={label + '（公分）'}
          type="number"
          min={min}
          max={max}
          step="0.1"
          disabled={locked}
          value={draft ?? drag ?? rounded}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            setDraft(e.target.value);
            setError('');
          }}
          onBlur={() => {
            if (draft !== null) finish(draft.trim() ? Number(draft) : NaN);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              setDraft(null);
              setError('');
            }
          }}
          className="w-[64px] rounded-lg bg-[#0e0e10]/80 px-2 py-1.5 text-right tabular-nums text-[#f4f1ea] outline-none focus:ring-1 focus:ring-[#96a585] disabled:opacity-50"
        />
      </div>
      {error && (
        <p role="alert" className="text-[#d9b166]">
          {error}
        </p>
      )}
    </div>
  );
}

interface Props {
  id: EmptyRoomFurnishingKey;
  base: FurnitureSize;
  transform: FloorPlanFurnitureTransform;
  update: (patch: Partial<FloorPlanFurnitureTransform>) => void;
  preview: (draft: SizePreview | null) => void;
  duplicate: () => void;
  remove: () => void;
}

export function FurnitureSizeEditor({ id, base, transform, update, preview, duplicate, remove }: Props) {
  const size = furnitureSize(base, transform);
  const locked = !!transform.sizeLocked;
  const kind = kindOf(id);
  const lift = isKitchen(kind) ? modules[kind].lift : 0;
  const source = transform.planCenterPx
    ? '圖面估算，含預設值'
    : isKitchen(kind) && transform.dimensions
      ? '配置尺寸，請現場核對'
      : '模型預設';
  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center justify-between text-neutral-400">
        <span>
          尺寸（公分） ·{' '}
          {Object.keys(transform.dimensions ?? {}).length === Object.values(size).filter((n) => n > 0).length
            ? '手動調整'
            : source}
        </span>
        <button
          aria-pressed={locked}
          className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[#96a585] hover:bg-white/[0.06] transition-colors"
          onClick={() => update({ sizeLocked: !locked })}
        >
          {locked ? <Lock size={12} /> : <Unlock size={12} />}
          {locked ? '解鎖尺寸' : '鎖定尺寸'}
        </button>
      </div>
      {(Object.keys(labels) as Axis[])
        .filter((axis) => size[axis] > 0)
        .map((axis) => (
          <Dimension
            key={axis}
            axis={axis}
            edited={transform.dimensions?.[axis] !== undefined}
            value={size[axis]}
            locked={locked}
            onPreview={(v) => preview(v === null ? null : { key: id, size: { ...size, [axis]: v } })}
            onCommit={(v) => update({ dimensions: { ...transform.dimensions, [axis]: v } })}
          />
        ))}
      {lift > 0 && (
        <Dimension
          axis="elevation"
          edited={transform.elevationCm !== undefined}
          value={transform.elevationCm ?? lift}
          locked={locked}
          onPreview={(v) => preview(v === null ? null : { key: id, size, elevationCm: v })}
          onCommit={(v) => update({ elevationCm: v })}
        />
      )}
      {kindOf(id) === 'wardrobe' && (
        <p className="text-[#96a585]">依櫃寬配置 {doorCount(size.width)} 扇櫃門</p>
      )}
      <div className="flex items-center justify-between border-t border-white/[0.06] pt-2 text-neutral-400">
        <button
          className="flex items-center gap-1 hover:text-white disabled:opacity-35 transition-colors"
          disabled={locked || (!transform.dimensions && transform.elevationCm === undefined)}
          onClick={() => update({ dimensions: undefined, elevationCm: undefined })}
        >
          <RotateCcw size={12} />
          還原尺寸
        </button>
        <button className="flex items-center gap-1 hover:text-white transition-colors" onClick={duplicate}>
          <Copy size={12} />
          複製一件
        </button>
        <button className="flex items-center gap-1 text-red-300/80 hover:text-red-300 transition-colors" onClick={remove}>
          <Trash2 size={12} />
          移除
        </button>
      </div>
    </div>
  );
}
