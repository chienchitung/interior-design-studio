import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Decisions, Difference } from '../services/planCrossCheck';

export function PlanDifferences({
  differences,
  current,
  decisions,
  select,
  decide,
}: {
  differences: Difference[];
  current: Difference;
  decisions: Decisions;
  select: (id: string) => void;
  decide: (value: 'local' | 'ai') => void;
}) {
  const i = differences.indexOf(current),
    n = differences.length;
  const pending = differences.filter((d) => !decisions[d.id]);
  const next = differences.slice(i + 1).find((d) => !decisions[d.id]) ?? pending.find((d) => d !== current);
  const action = decisions[current.id];
  const wall = current.kind === 'wall';
  const navigation = 'rounded-lg bg-white/10 p-2 text-neutral-100 hover:bg-white/20 disabled:opacity-30';
  return (
    <section
      aria-label="交叉辨識差異"
      className="mb-4 rounded-xl border border-neutral-700 bg-neutral-900 p-3"
    >
      <div className="flex items-center justify-between gap-1">
        <h3 className="font-semibold text-white">
          差異核對 · {i + 1} / {n}
        </h3>
        <div className="flex gap-1">
          <button
            type="button"
            aria-label="上一處差異"
            className={navigation}
            disabled={!i}
            onClick={() => select(differences[i - 1].id)}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            aria-label="下一處差異"
            className={navigation}
            disabled={i === n - 1}
            onClick={() => select(differences[i + 1].id)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
      <p aria-live="polite" className="my-2 text-sm font-semibold">
        {current.title}
      </p>
      {(['local', 'ai'] as const).map((k) => (
        <button
          key={k}
          type="button"
          aria-pressed={action === k}
          onClick={() => decide(k)}
          className={
            'mb-1.5 flex w-full items-center gap-2 rounded-lg border px-2.5 py-2.5 text-left ' +
            (action === k
              ? 'border-teal-400 bg-teal-950'
              : 'border-neutral-700 bg-neutral-950 hover:bg-neutral-800')
          }
        >
          <span className={'shrink-0 font-semibold ' + (k === 'ai' ? 'text-violet-300' : 'text-amber-200')}>
            {k === 'ai' ? 'AI' : '本機'}
          </span>
          <span className="flex-1 leading-relaxed">{current[k]}</span>
          <span className="shrink-0 text-teal-100">
            {k === 'ai'
              ? wall
                ? action === k
                  ? '已標記'
                  : '標記核對'
                : action === k
                  ? '已採用'
                  : '採用'
              : action === k
                ? '已保留'
                : '保留'}
          </span>
        </button>
      ))}
      <p className="mt-2 leading-relaxed text-neutral-300">
        {wall
          ? '標記後請到「調整格局與尺寸」→「牆線」核對，牆面不會自動移動或刪除。'
          : '橘色為本機，紫色為 AI。未選擇時保留本機結果。'}
      </p>
      <div className="mt-2 flex items-center justify-between gap-1">
        <span className="text-neutral-300">
          {pending.length ? '尚有 ' + pending.length + ' 處未核對' : '已核對全部差異'}
        </span>
        {next && (
          <button
            type="button"
            className="rounded-lg px-2 py-2 font-semibold text-teal-200 hover:bg-teal-950"
            onClick={() => select(next.id)}
          >
            下一處待核對 →
          </button>
        )}
      </div>
    </section>
  );
}

export function DifferenceOverlay({ difference, size }: { difference: Difference; size: number }) {
  return (
    <g pointerEvents="none">
      {[difference.original, difference.proposed].map((line, i) => {
        if (!line.length) return null;
        const pts = line.map((p) => p.x + ',' + p.y).join(' ');
        const color = i ? '#7c3aed' : '#d97706';
        return (
          <g key={i} fill={color} stroke={color} strokeLinejoin="round">
            {line.length > 2 ? (
              <polygon
                points={pts}
                fillOpacity=".13"
                strokeWidth={size * (i ? 0.21 : 0.43)}
                strokeDasharray={i ? size * 0.5 : undefined}
              />
            ) : (
              <polyline
                points={pts}
                fill="none"
                strokeWidth={size * (i ? 0.36 : 0.72)}
                strokeDasharray={i ? size * 0.55 : undefined}
              />
            )}
            {line.length === 2 &&
              line.map((p, k) => (
                <circle
                  key={k}
                  cx={p.x}
                  cy={p.y}
                  r={size * (i ? 0.35 : 0.53)}
                  stroke="white"
                  strokeWidth={size * 0.08}
                />
              ))}
          </g>
        );
      })}
    </g>
  );
}
