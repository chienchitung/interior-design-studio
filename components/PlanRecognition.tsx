import React, { useEffect, useRef, useState } from 'react';
import { ScanLine, Sparkles, X } from 'lucide-react';
import { hasAI, recognizePlanSymbols } from '../services/geminiService';
import { selectedModel } from '../services/aiModels';
import {
  applySuggestions,
  alreadyPlaced,
  sameSymbol,
  symbolId,
  canLabel,
  imagePoint,
  readLocalSymbols,
  symbols,
  uses,
  type Suggestion,
  type Use,
} from '../services/planRecognition';
import type { EmptySpaceLayout, RoomFurniture } from '../types';

interface Props {
  layout: EmptySpaceLayout;
  file: File;
  furniture: RoomFurniture;
  onApply: (result: ReturnType<typeof applySuggestions>) => void;
  onSettings: () => void;
}

export function PlanRecognition(props: Props) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [props.layout, props.file]);
  return (
    <>
      <button
        className="flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 text-[11px] font-medium text-neutral-200 transition-colors hover:bg-white/[0.12] hover:text-white"
        onClick={() => setOpen(true)}
      >
        <ScanLine size={13} className="text-[#96a585]" />
        辨識房間與家具
      </button>
      {open && <Review {...props} close={() => setOpen(false)} />}
    </>
  );
}

function Review({ layout, file, furniture, onApply, onSettings, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [matches, setMatches] = useState<Suggestion[]>([]);
  const [busy, setBusy] = useState<'local' | 'ai' | null>('local');
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [aiDone, setAiDone] = useState(false);
  const [excluded, setExcluded] = useState(new Set<string>());
  const [choices, setChoices] = useState<Record<string, Use | ''>>({});
  const [focus, setFocus] = useState('');
  const { widthPx: w, heightPx: h } = layout.sourceImage;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const c = canvas.current!,
          ctx = c.getContext('2d')!;
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        setReady(true);
        setMatches(readLocalSymbols(layout, c));
      } catch {
        setError('無法讀取線稿，可返回原圖校正手動設定。');
      } finally {
        setBusy(null);
      }
    };
    img.onerror = () => {
      setError('無法讀取原圖，請重新上傳。');
      setBusy(null);
    };
    // Strict Mode may clean up the first mount before the image request begins.
    queueMicrotask(() => {
      if (img.onload) img.src = url;
    });
    return () => {
      img.onload = null;
      img.onerror = null;
      URL.revokeObjectURL(url);
      el.close();
    };
  }, [file, layout, h, w]);

  const requestAI = async () => {
    setBusy('ai');
    setError('');
    try {
      const additional = await recognizePlanSymbols(canvas.current!, layout);
      // Keep local matches and choices. Only fill gaps from one explicit request.
      setMatches((old) =>
        layout.rooms.map(({ id }) => {
          const base = old.find((g) => g.id === id),
            ai = additional.find((g) => g.id === id);
          const items = base?.items ?? [];
          return {
            id,
            use: base?.use ?? ai?.use,
            items: [
              ...items,
              ...(ai?.items ?? []).filter((i) => !items.some((item) => sameSymbol(layout, i, item))),
            ],
          };
        }),
      );
      setAiDone(true);
    } catch {
      setError('AI 沒有回傳可用的建議。已保留本機結果，請檢查模型與金鑰設定。');
    } finally {
      setBusy(null);
    }
  };
  const toggle = (k: string) =>
    setExcluded((old) => {
      const next = new Set(old);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  const rows = layout.rooms.map((room) => {
    const match = matches.find((g) => g.id === room.id);
    return {
      id: room.id,
      use: canLabel(layout, room) ? (choices[room.id] ?? match?.use) || undefined : undefined,
      items: (match?.items ?? []).filter((item) => !alreadyPlaced(layout, furniture[room.id], item)),
    };
  });
  function itemLabel(id: string, item: Suggestion['items'][number]) {
    const same = rows.find((r) => r.id === id)?.items.filter((m) => m.key === item.key) ?? [];
    return symbols[item.key][0] + (same.length > 1 ? ' ' + (same.indexOf(item) + 1) : '');
  }
  const selected = rows.map((row) => ({
    ...row,
    items: row.items.filter((item) => !excluded.has(row.id + '/' + symbolId(item))),
  }));
  const labels = selected.filter((row) => row.use).length;
  const count = selected.reduce((sum, row) => sum + row.items.length, 0);
  const size = Math.max(w, h) * 0.018;
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      aria-labelledby="recognition-title"
      className="m-auto flex h-[88dvh] max-h-[94dvh] w-[96vw] max-w-5xl flex-col overflow-hidden rounded-2xl border border-neutral-700 bg-neutral-950 p-0 text-sm text-white shadow-2xl backdrop:bg-black/80"
    >
      <header className="flex items-center justify-between border-b border-neutral-800 px-5 py-4">
        <div>
          <h2 id="recognition-title" className="font-bold text-base">
            核對房間與家具
          </h2>
          <p className="mt-1 text-xs text-neutral-400">
            保留自訂房名、已設用途及同區既有家具。選擇用途並勾選要加入 3D 的家具。
          </p>
        </div>
        <button onClick={close} aria-label="關閉辨識" className="p-2">
          <X size={18} />
        </button>
      </header>
      <div className="grid min-h-0 flex-1 grid-rows-[37%_1fr] md:grid-cols-[1fr_350px] md:grid-rows-1">
        <div className="relative min-h-0 bg-white">
          <canvas
            ref={canvas}
            width={w}
            height={h}
            className="absolute inset-0 h-full w-full object-contain"
          />
          <svg viewBox={`0 0 ${w} ${h}`} className="absolute inset-0 h-full w-full">
            {layout.rooms.map((room, i) => {
              const points = room.polygon.map((p) => imagePoint(layout, p));
              const first = points.slice().sort((a, b) => a.x + a.y - b.x - b.y)[0];
              if (!first) return null;
              const x = first.x + size * 1.3,
                y = first.y + size * 1.4;
              return (
                <g
                  key={room.id}
                  onClick={() => {
                    setFocus(room.id);
                    document.getElementById('match-' + i)?.scrollIntoView({ block: 'nearest' });
                  }}
                  className="cursor-pointer"
                >
                  <polygon
                    points={points.map((p) => [p.x, p.y].join(',')).join(' ')}
                    stroke="#0f766e"
                    strokeWidth={size * 0.12}
                    fill="#14b8a6"
                    fillOpacity={focus === room.id ? 0.23 : 0.035}
                  />
                  <circle cx={x} cy={y} r={size} fill="#115e59" />
                  <text x={x} y={y + size * 0.35} fontSize={size * 1.1} fill="white" textAnchor="middle">
                    {i + 1}
                  </text>
                  {selected[i].items.map((item) => {
                    const { key, center, rotation, scale } = item;
                    const width = item.footprint?.width ?? symbols[key][1];
                    const depth = item.footprint?.depth ?? symbols[key][2];
                    const label = itemLabel(room.id, item);
                    const k = scale / layout.scale.cmPerPixel;
                    return (
                      <g key={symbolId(item)} transform={`translate(${center.x} ${center.y})`}>
                        <rect
                          transform={`rotate(${-rotation})`}
                          x={(-width * k) / 2}
                          y={(-depth * k) / 2}
                          width={width * k}
                          height={depth * k}
                          fill="#4f46e5"
                          fillOpacity=".16"
                          stroke="#4f46e5"
                          strokeWidth={size * 0.13}
                        />
                        <rect
                          x={-size * 1.9}
                          y={-size * 0.71}
                          width={size * 3.8}
                          height={size * 1.42}
                          rx={size * 0.3}
                          fill="#4338ca"
                        />
                        <text textAnchor="middle" fill="white" y={size * 0.33} fontSize={size}>
                          {label}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </svg>
        </div>
        <div className="min-h-0 overflow-y-auto p-4 text-xs">
          <p role="status" className="mb-3 leading-relaxed text-teal-200">
            {busy === 'local'
              ? '正在本機分析線條…'
              : busy === 'ai'
                ? '正在等待 Gemini…'
                : aiDone
                  ? '已合併本機與 AI 建議'
                  : '本機辨識 · 不使用 AI 額度'}
          </p>
          {layout.scale.confidence === 'estimated' && (
            <p className="mb-3 text-amber-300">比例待校正。尺寸不合時請先回原圖校正。</p>
          )}
          <div className="space-y-2">
            {rows.map(({ id, use, items }, i) => (
              <div
                id={'match-' + i}
                key={id}
                className={`rounded-lg border p-3 ${focus === id ? 'border-teal-500' : 'border-neutral-800'}`}
                onFocus={() => setFocus(id)}
                onClick={() => setFocus(id)}
              >
                <div className="flex items-center gap-2 font-medium">
                  <span className="rounded bg-teal-900 px-1.5 py-1">{i + 1}</span>
                  {layout.rooms[i].name}
                </div>
                {canLabel(layout, layout.rooms[i]) && (
                  <label className="mt-2 flex items-center gap-2 text-neutral-300">
                    {choices[id] !== undefined || !use ? '房間用途' : '建議用途'}
                    <select
                      value={use ?? ''}
                      aria-label={`第 ${i + 1} 區用途`}
                      onChange={(e) => {
                        const value = e.target.value as Use | '';
                        setChoices((old) => ({ ...old, [id]: value }));
                      }}
                      className="min-w-0 flex-1 rounded border border-neutral-700 bg-neutral-900 p-1.5 text-white"
                    >
                      <option value="">暫不指定</option>
                      {Object.entries(uses).map(([key, [label]]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {items.map((item) => (
                  <label key={symbolId(item)} className="mt-2 flex items-center gap-2 text-indigo-200">
                    <input
                      type="checkbox"
                      checked={!excluded.has(id + '/' + symbolId(item))}
                      onChange={() => toggle(id + '/' + symbolId(item))}
                    />
                    <span>
                      {itemLabel(id, item)}
                      {item.footprint && (
                        <span className="block text-neutral-300">
                          估寬 {item.footprint.width} × 深 {item.footprint.depth} cm · 高度用預設值
                        </span>
                      )}
                    </span>
                  </label>
                ))}
                {!canLabel(layout, layout.rooms[i]) && !items.length && (
                  <p className="mt-1 text-neutral-400">保留原設定 · 無新增家具</p>
                )}
              </div>
            ))}
          </div>
          <div className="mt-4 border-t border-neutral-800 pt-3">
            <p className="leading-relaxed text-neutral-400">
              選用 Gemini 會傳送這張平面圖和區域輪廓至 Google，可能產生費用。模型為 {selectedModel()}。
            </p>
            {!aiDone &&
              (hasAI() ? (
                <button
                  disabled={!!busy || !ready}
                  onClick={requestAI}
                  className="mt-2 flex items-center gap-2 rounded-lg bg-indigo-950 px-3 py-2 text-indigo-100 disabled:opacity-50"
                >
                  <Sparkles size={14} />
                  傳送圖面給 AI 補辨識
                </button>
              ) : (
                <button
                  onClick={() => {
                    close();
                    onSettings();
                  }}
                  className="mt-2 text-indigo-300"
                >
                  設定 Gemini 金鑰
                </button>
              ))}
            {error && (
              <p role="alert" className="mt-2 text-amber-300">
                {error}
              </p>
            )}
          </div>
        </div>
      </div>
      <footer className="flex items-center justify-between gap-2 border-t border-neutral-800 p-4 text-xs">
        <span className="text-neutral-300">
          已選 {labels} 個用途、{count} 組家具。位置與比例可在 3D 調整。
        </span>
        <button
          disabled={!!busy || !(labels + count)}
          className="shrink-0 rounded-full bg-[#f4f1ea] px-4 py-2 font-semibold text-[#141413] hover:bg-white disabled:opacity-40 transition-colors"
          onClick={() => {
            onApply(applySuggestions(layout, furniture, selected));
            close();
          }}
        >
          套用至 3D
        </button>
      </footer>
    </dialog>
  );
}
