import React from 'react';
import type { EmptySpaceLayout } from '../types';
import { accessReviews, applyAccess, type AccessReview, type PanelSide } from '../services/planAccess';

export function useSlidingAccess(layout: EmptySpaceLayout) {
  const [panels, setPanels] = React.useState<Record<string, PanelSide>>({});
  const reviews = React.useMemo(() => accessReviews(layout), [layout]);
  const reviewed = React.useMemo(() => applyAccess(layout, panels), [layout, panels]);
  const choose = (review: AccessReview, side?: PanelSide) =>
    setPanels((prev) => {
      const next = { ...prev };
      for (const r of reviews) if (r.room === review.room) delete next[r.opening.id];
      if (side) next[review.opening.id] = side;
      return next;
    });
  return { reviews, reviewed, panels, choose, clearPanels: () => setPanels({}) };
}

export function SlidingAccess({
  review,
  side,
  onChange,
  mode = 'restore',
}: {
  review: AccessReview;
  side?: PanelSide;
  onChange: (side?: PanelSide) => void;
  mode?: 'edit' | 'restore' | 'design';
}) {
  const { room, neighbor, vertical, balcony, passage } = review;
  return (
    <section className="mb-3 rounded-xl border border-[#e5ad60]/30 bg-[#e5ad60]/[0.07] p-3 text-xs leading-relaxed text-neutral-200">
      <h3 className="font-semibold text-[#f0cfa0]">
        {room.name} · {balcony ? '疑似陽台推拉門' : '疑似玻璃推拉門'}
      </h3>
      <p className="mt-1">
        {side ? '預覽已開啟一扇門。' : '此區未連通。'}與{neighbor.name}
        之間有雙軌玻璃。若能走過，請選擇通行側。
      </p>
      <div role="group" aria-label={room.name + '通行側'} className="mt-2 flex flex-wrap gap-1">
        {([undefined, 'start', 'end'] as const).map((value, i) => (
          <button
            type="button"
            key={i}
            aria-pressed={side === value}
            onClick={() => onChange(value)}
            className={
              'flex-1 whitespace-nowrap rounded-lg px-2 py-2 font-medium transition-colors ' +
              (side === value
                ? 'bg-[#f4f1ea] font-semibold text-[#141413]'
                : 'bg-white/[0.06] text-neutral-200 hover:bg-white/[0.12]')
            }
          >
            {i === 0
              ? '保留窗戶'
              : (vertical ? (i === 1 ? '上側' : '下側') : i === 1 ? '左側' : '右側') + '通行'}
          </button>
        ))}
      </div>
      <p className="mt-2 text-neutral-300">
        {mode === 'edit'
          ? '選擇通行側會立即更新，可復原。'
          : mode === 'design'
            ? '選擇後會重新試排。'
            : side
              ? '綠色為通行側。'
              : '橘線標示待核對的玻璃。'}
        單扇約 {Math.round(passage)} cm，另一扇保留玻璃。
      </p>
    </section>
  );
}
