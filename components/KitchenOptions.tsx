import React from 'react';
import { kitchenShapes, type KitchenShape, type KitchenPlan } from '../services/kitchen';

export function KitchenOptions({
  shape,
  island,
  setShape,
  setIsland,
  plan,
}: {
  shape: KitchenShape;
  island: boolean;
  setShape: (s: KitchenShape) => void;
  setIsland: (v: boolean) => void;
  plan?: KitchenPlan;
}) {
  return (
    <fieldset className="space-y-2 rounded-xl border border-neutral-700 bg-neutral-950 p-3 text-xs">
      <legend className="px-1 font-semibold text-neutral-200">廚具配置</legend>
      <div className="grid grid-cols-3 gap-1.5">
        {(Object.keys(kitchenShapes) as KitchenShape[]).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={shape === k}
            onClick={() => setShape(k)}
            className={`flex flex-col items-center gap-1 rounded-lg border py-2 ${shape === k ? 'border-indigo-400 bg-indigo-900 text-white' : 'border-neutral-700 bg-neutral-900 text-neutral-300 hover:bg-neutral-800'}`}
          >
            <svg aria-hidden="true" width="36" height="22" viewBox="0 0 36 22" fill="none">
              <rect x="1" y="1" width="34" height="20" rx="2" stroke="currentColor" opacity=".35" />
              <path
                d={k === 'straight' ? 'M4 4H32' : k === 'corner' ? 'M4 4H32V18' : 'M4 18V4H32V18'}
                stroke="currentColor"
                strokeWidth="4"
                strokeLinecap="square"
              />
            </svg>
            {kitchenShapes[k]}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-2 text-neutral-200">
        <input
          className="accent-indigo-500"
          type="checkbox"
          checked={island}
          onChange={(e) => setIsland(e.target.checked)}
        />
        預留 90 cm 走道後試放中島
      </label>
      {plan && (
        <div role="status" className="space-y-1 leading-relaxed">
          {plan.shape && (
            <p className="text-teal-200">
              {kitchenShapes[plan.shape]} · 預計加入 {plan.furniture.items.length} 件
            </p>
          )}
          {plan.notes.map((n) => (
            <p key={n} className="text-amber-200">
              {n}
            </p>
          ))}
          {plan.shape && <p className="text-neutral-300">試排尺寸請依現場門窗、水電位置與設備規格調整。</p>}
        </div>
      )}
    </fieldset>
  );
}
