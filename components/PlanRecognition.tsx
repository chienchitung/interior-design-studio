import { preparePlanFusion, suggestNearestRoom } from '../services/planFusion';
import { crossCheckPlan, resolveChecks, type Decisions } from '../services/planCrossCheck';
import { DifferenceOverlay, PlanDifferences } from './PlanDifferences';
import { SlidingAccess, useSlidingAccess } from './SlidingAccess';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Sparkles, X, ZoomIn, ZoomOut } from 'lucide-react';
import { hasAI, recognizePlanSymbols } from '../services/geminiService';
import {
  applySuggestions,
  areaNumber,
  symbolOutline,
  alreadyPlaced,
  symbolId,
  canLabel,
  imagePoint,
  readLocalSymbols,
  symbols,
  uses,
  type Suggestion,
  type Use,
} from '../services/planRecognition';
import {
  analyzeScaleReferences,
  calibrateReference,
  scaleReferences,
} from '../services/planPrecision';
import type { EmptySpaceLayout, RoomFurniture } from '../types';

interface Props {
  layout: EmptySpaceLayout;
  close: () => void;
  back: () => void;
  file: File;
  furniture: RoomFurniture;
  onApply: (result: ReturnType<typeof applySuggestions>) => void;
  startAI: boolean;
  consumeAI: () => void;
}

export function PlanRecognition({
  layout,
  file,
  furniture,
  onApply,
  startAI,
  consumeAI,
  close,
  back,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [aiRows, setAiRows] = useState<unknown[]>([]);
  const [requested, setRequested] = useState(false);
  const [refIndex, setRefIndex] = useState(0);
  const [length, setLength] = useState<string>();
  const [zoomed, setZoomed] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [decisions, setDecisions] = useState<Decisions>({});
  const [currentId, setCurrentId] = useState('');
  const [focusScale, setFocusScale] = useState(false);
  const reviewPanel = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<'local' | 'ai' | null>('local');
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const aiDone = aiRows.length > 0;
  const [excluded, setExcluded] = useState(new Set<string>());
  const [choices, setChoices] = useState<Record<string, Use | ''>>({});
  const [focus, setFocus] = useState('');
  const [manualAssignments, setManualAssignments] = useState<Record<number, string>>({});
  const [focusedUnassigned, setFocusedUnassigned] = useState<number | null>(null);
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
      } catch {
        setError('無法讀取線稿，可返回「調整格局與尺寸」手動設定。');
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

  const refs = useMemo(() => scaleReferences(layout, aiRows), [layout, aiRows]);
  const scaleAnalysis = useMemo(() => analyzeScaleReferences(refs), [refs]);
  useEffect(() => {
    if (scaleAnalysis && scaleAnalysis.recommendedIndex < refs.length) {
      setRefIndex(scaleAnalysis.recommendedIndex);
      setLength(undefined);
    }
  }, [scaleAnalysis?.recommendedIndex, refs.length]);
  const ref = refs[refIndex] ?? refs[0];
  const cm = Number(length ?? ref?.cm);
  const calibrated = useMemo(() => ref && calibrateReference(layout, ref, cm), [layout, ref, cm]);
  const preview = (confirmed && calibrated) || layout;
  const [areaIds, setAreaIds] = useState<string[]>([]);
  const pixels = useMemo(() => {
    if (!aiRows.length || !ready) return;
    try {
      return canvas.current?.getContext('2d')?.getImageData(0, 0, w, h);
    } catch {
      return;
    }
  }, [aiRows, ready, w, h]);
  const fusion = useMemo(() => preparePlanFusion(preview, aiRows, pixels), [preview, aiRows, pixels]);
  const active = useMemo(() => {
    const extra = fusion.proposals.filter((r) => areaIds.includes(r.id));
    return extra.length ? { ...preview, rooms: [...preview.rooms, ...extra] } : preview;
  }, [preview, fusion, areaIds]);
  const unassignedSuggestions = useMemo(
    () => fusion.unassigned.map((item) => suggestNearestRoom(preview, item.box, active.rooms)),
    [fusion.unassigned, preview, active.rooms],
  );
  const recoveredCount = useMemo(
    () =>
      Object.entries(manualAssignments).filter(
        ([idx, roomId]) =>
          Boolean(roomId) &&
          Number(idx) < fusion.unassigned.length &&
          active.rooms.some((r) => r.id === roomId),
      ).length,
    [manualAssignments, fusion.unassigned.length, active.rooms],
  );
  const remainingUnassignedCount = Math.max(0, fusion.unassigned.length - recoveredCount);
  const { reviews, reviewed, panels, choose, clearPanels } = useSlidingAccess(active);
  const changedPanels = reviewed.openings.length - preview.openings.length;
  const local = useMemo(() => {
    if (!ready || !canvas.current) return [];
    try {
      return readLocalSymbols(active, canvas.current);
    } catch {
      return [];
    }
  }, [active, ready]);
  const localIds = new Set(local.flatMap((g) => g.items.map(symbolId)));
  const report = useMemo(
    () => crossCheckPlan(reviewed, local, fusion.forRooms(active.rooms, manualAssignments), furniture),
    [reviewed, local, fusion, active, manualAssignments, furniture],
  );
  const differences = report.differences.filter((d) => d.kind !== 'use' || choices[d.room] === undefined);
  const wallMarks = differences.filter((d) => d.kind === 'wall' && decisions[d.id] === 'ai').length;
  const current = differences.find((d) => d.id === currentId) ?? differences[0];
  const {
    layout: checked,
    groups: matches,
    applied,
  } = resolveChecks(reviewed, local, differences, decisions);
  const hasNewEvidence =
    fusion.proposals.length > 0 ||
    fusion.unassigned.length > 0 ||
    fusion.sizeWarnings.length > 0 ||
    report.agreed > 0 ||
    report.differences.length > 0 ||
    refs.some((r) => r.source === 'AI');
  function resetChecks() {
    setDecisions({});
    setCurrentId('');
    setManualAssignments({});
    clearPanels();
  }
  const target = focusScale ? undefined : current?.proposed.length ? current.proposed : current?.original;

  // Match object-contain and SVG viewBox when centering on a dimension line.
  React.useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || !zoomed) return;
    const ratio = Math.min(el.scrollWidth / w, el.scrollHeight / h);
    const center = (axis: 'x' | 'y') =>
      target?.length
        ? target.reduce((s, p) => s + p[axis], 0) / target.length
        : ref
          ? (ref.from[axis] + ref.to[axis]) / 2
          : (axis === 'x' ? w : h) / 2;
    const x = center('x'),
      y = center('y');
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2 + (x - w / 2) * ratio;
    el.scrollTop = (el.scrollHeight - el.clientHeight) / 2 + (y - h / 2) * ratio;
  }, [zoomed, ref, w, h, target]);
  const sent = useRef(false);
  useEffect(() => {
    if (!startAI || !ready || sent.current || !canvas.current) return;
    sent.current = true;
    consumeAI();
    setRequested(true);
    if (!hasAI()) {
      setError('尚未設定 Gemini 金鑰，已保留本機結果。');
      return;
    }
    setBusy('ai');
    setError('');
    void recognizePlanSymbols(canvas.current, layout)
      .then((rows) => {
        setAiRows(rows);
        setFocusScale(false);
      })
      .catch(() => setError('AI 沒有回傳可用的建議。已保留本機結果，請檢查模型與金鑰設定。'))
      .finally(() => setBusy(null));
  }, [startAI, ready, layout, consumeAI]);
  const toggle = (k: string) =>
    setExcluded((old) => {
      const next = new Set(old);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  const rows = active.rooms.map((room) => {
    const match = matches.find((g) => g.id === room.id);
    return {
      id: room.id,
      use: canLabel(layout, room) ? (choices[room.id] ?? match?.use) || undefined : undefined,
      items: (match?.items ?? []).filter((item) => !alreadyPlaced(preview, furniture[room.id], item)),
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
  const hasChanges = !!(labels || count || applied || changedPanels || confirmed || active !== preview || recoveredCount > 0);
  const size = Math.max(w, h) * 0.018;
  const assignAllUnassigned = () => {
    const next: Record<number, string> = { ...manualAssignments };
    unassignedSuggestions.forEach((s, idx) => {
      if (s && !next[idx]) next[idx] = s.roomId;
    });
    setManualAssignments(next);
  };
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      onKeyDown={(event) => event.stopPropagation()}
      aria-labelledby="recognition-title"
      className="m-auto flex h-[88dvh] max-h-[94dvh] w-[96vw] max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#151517] p-0 text-sm text-[#f4f1ea] shadow-2xl backdrop:bg-black/80"
    >
      <header className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-3.5">
        <button
          type="button"
          onClick={back}
          aria-label="重新選擇設計方式"
          title="重新選擇設計方式"
          className="flex shrink-0 items-center gap-1 rounded-full bg-white/[0.08] p-2 text-xs text-neutral-200 transition-colors hover:bg-white/[0.15] sm:px-3"
        >
          <ArrowLeft size={16} />
          <span className="hidden sm:inline">重選</span>
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="recognition-title" className="text-base font-bold text-[#f4f1ea]">
              依照原圖建立 3D
            </h2>
            <span className="hidden items-center gap-1.5 rounded-full bg-white/[0.05] px-2.5 py-0.5 text-[11px] text-neutral-300 md:inline-flex">
              <span className={preview.scale.confidence === 'calibrated' ? 'text-[#b8c9a5]' : 'text-[#e5ad60]'}>
                ① 核對比例
              </span>
              <span className="text-neutral-600">→</span>
              <span>② 確認房名與門窗</span>
              <span className="text-neutral-600">→</span>
              <span>③ 歸位並套用</span>
            </span>
          </div>
          <p className="mt-0.5 truncate text-xs text-neutral-400">
            先核對比例，再選擇要加入的門窗與家具；保留既有配置。
          </p>
        </div>
        <button
          onClick={close}
          aria-label="關閉辨識"
          className="rounded-lg p-2 text-neutral-400 transition-colors hover:bg-white/10 hover:text-[#f4f1ea]"
        >
          <X size={18} />
        </button>
      </header>
      <div className="grid min-h-0 flex-1 grid-rows-[37%_1fr] md:grid-cols-[1fr_360px] md:grid-rows-1">
        <div className="relative min-h-0 min-w-0 bg-white">
          <div className="absolute inset-0 overflow-auto overscroll-contain" ref={viewport}>
            <div className={zoomed ? 'relative h-[300%] w-[300%]' : 'relative h-full w-full'}>
              <canvas
                ref={canvas}
                width={w}
                height={h}
                className="absolute inset-0 h-full w-full object-contain"
              />
              <svg viewBox={`0 0 ${w} ${h}`} className="absolute inset-0 h-full w-full">
                {fusion.proposals
                  .filter((r) => !areaIds.includes(r.id))
                  .map((room) => {
                    const points = room.polygon.map((p) => imagePoint(preview, p));
                    const first = points.slice().sort((a, b) => a.x + a.y - b.x - b.y)[0];
                    return (
                      <g key={room.id}>
                        <polygon
                          points={points.map((p) => [p.x, p.y].join(',')).join(' ')}
                          stroke="#687a59"
                          fill="#96a585"
                          fillOpacity=".10"
                          strokeWidth={size * 0.13}
                          strokeDasharray="6 4"
                        />
                        <text
                          x={first.x + size * 0.6}
                          y={first.y + size * 1.4}
                          fontSize={size}
                          fill="#2e432c"
                          stroke="white"
                          strokeWidth={size * 0.2}
                          paintOrder="stroke"
                        >
                          {room.name}
                        </text>
                      </g>
                    );
                  })}
                {fusion.unassigned.map(({ box: [top, left, bottom, right], key }, i) => {
                  const assignedRoomId = manualAssignments[i];
                  const isFocused = focusedUnassigned === i;
                  return (
                    <rect
                      key={'unassigned-' + i}
                      x={(left * w) / 1000}
                      y={(top * h) / 1000}
                      width={((right - left) * w) / 1000}
                      height={((bottom - top) * h) / 1000}
                      stroke={assignedRoomId ? '#46563b' : '#b45309'}
                      strokeWidth={size * (isFocused ? 0.22 : 0.12)}
                      strokeDasharray={assignedRoomId ? undefined : '4 3'}
                      fill={assignedRoomId ? '#96a585' : '#f59e0b'}
                      fillOpacity={assignedRoomId ? '.20' : '.14'}
                      className="cursor-pointer"
                      onClick={() => {
                        setFocusedUnassigned(i);
                        document.getElementById('unassigned-' + i)?.scrollIntoView({ block: 'nearest' });
                      }}
                    >
                      <title>
                        {symbols[key][0]} · {assignedRoomId ? '已指定歸屬房間' : '點此快速指定房間'}
                      </title>
                    </rect>
                  );
                })}
                {fusion.sizeWarnings.map(({ box: [top, left, bottom, right], key }, i) => (
                  <rect
                    key={'size-warn-' + i}
                    x={(left * w) / 1000}
                    y={(top * h) / 1000}
                    width={((right - left) * w) / 1000}
                    height={((bottom - top) * h) / 1000}
                    stroke="#b45309"
                    strokeWidth={size * 0.1}
                    strokeDasharray="3 3"
                    fill="#f59e0b"
                    fillOpacity=".10"
                  >
                    <title>{symbols[key][0]} · 待核對比例</title>
                  </rect>
                ))}
                {active.rooms.map((room, i) => {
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
                        stroke="#46563b"
                        strokeWidth={size * 0.12}
                        fill="#96a585"
                        fillOpacity={focus === room.id ? 0.24 : 0.04}
                      />
                      <circle cx={x} cy={y} r={size} fill="#2e432c" />
                      <text x={x} y={y + size * 0.35} fontSize={size * 1.1} fill="white" textAnchor="middle">
                        {areaNumber(room, i)}
                      </text>
                      {selected[i].items.map((item) => {
                        const { center, rotation } = item;
                        const { width, depth } = symbolOutline(preview, item);
                        const label = itemLabel(room.id, item);
                        return (
                          <g key={symbolId(item)} transform={`translate(${center.x} ${center.y})`}>
                            <rect
                              transform={`rotate(${-rotation})`}
                              x={-width / 2}
                              y={-depth / 2}
                              width={width}
                              height={depth}
                              rx={
                                item.profile?.kind === 'coffee'
                                  ? item.profile.radiusFraction * Math.min(width, depth)
                                  : 0
                              }
                              fill="#46563b"
                              fillOpacity=".18"
                              stroke="#2e432c"
                              strokeWidth={size * 0.13}
                            />
                            {(item.profile?.kind === 'dining' || item.profile?.kind === 'desk') && (
                              <rect
                                transform={`rotate(${-rotation})`}
                                x={-width / 2}
                                y={
                                  item.profile.kind === 'desk'
                                    ? -depth / 2
                                    : (-depth * item.profile.topDepthRatio) / 2
                                }
                                width={width}
                                height={depth * item.profile.topDepthRatio}
                                fill="#46563b"
                                fillOpacity=".20"
                                stroke="#2e432c"
                                strokeDasharray="5 3"
                              />
                            )}
                            <rect
                              x={-size * 1.9}
                              y={-size * 0.71}
                              width={size * 3.8}
                              height={size * 1.42}
                              rx={size * 0.3}
                              fill="#242c22"
                            />
                            <text textAnchor="middle" fill="#f4f1ea" y={size * 0.33} fontSize={size}>
                              {label}
                            </text>
                          </g>
                        );
                      })}
                    </g>
                  );
                })}
                {reviews.map(({ opening: o, vertical }) => {
                  const p = imagePoint(preview, o);
                  const half = o.widthCm / preview.scale.cmPerPixel / 2;
                  const door = reviewed.openings.find((a) => a.id === o.id && a.type === 'door');
                  const sign = panels[o.id] === 'start' ? -1 : 1;
                  return (
                    <g
                      key={o.id}
                      transform={`translate(${p.x} ${p.y}) rotate(${vertical ? 90 : 0})`}
                      className="cursor-pointer"
                      onClick={() =>
                        document.getElementById('review-' + o.id)?.scrollIntoView({ block: 'nearest' })
                      }
                    >
                      <line x1={-half} x2={half} stroke="white" strokeWidth={size * 0.85} />
                      <line
                        x1={-half}
                        x2={half}
                        stroke={door ? '#0369a1' : '#b45309'}
                        strokeWidth={size * 0.57}
                        strokeDasharray={door ? undefined : size * 0.38}
                      />
                      {door && (
                        <line
                          x1={sign * half}
                          x2={sign * (half - door.widthCm / preview.scale.cmPerPixel)}
                          stroke="#46563b"
                          strokeWidth={size * 0.9}
                        />
                      )}
                    </g>
                  );
                })}
                {ref && (
                  <g stroke="#be123c" strokeWidth={size * 0.17} fill="white" pointerEvents="none">
                    <line x1={ref.from.x} y1={ref.from.y} x2={ref.to.x} y2={ref.to.y} />
                    {[ref.from, ref.to].map((p, i) => (
                      <circle key={i} cx={p.x} cy={p.y} r={size * 0.32} />
                    ))}
                  </g>
                )}
                {current && !focusScale && <DifferenceOverlay difference={current} size={size} />}
              </svg>
            </div>
          </div>
          <button
            className="absolute left-2 top-2 flex items-center gap-1 rounded-full border border-neutral-200 bg-white px-3 py-2 text-xs font-medium text-neutral-900 shadow"
            aria-pressed={zoomed}
            onClick={() => setZoomed(!zoomed)}
          >
            {zoomed ? <ZoomOut size={16} /> : <ZoomIn size={16} />} {zoomed ? '全圖' : '放大'}
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto p-4 text-xs">
          <div className="mb-3 rounded-xl border border-[#96a585]/25 bg-[#96a585]/[0.08] p-3">
            <p role="status" className="font-semibold leading-relaxed text-[#f4f1ea]">
              {busy === 'local'
                ? '正在本機分析線條…'
                : busy === 'ai'
                  ? 'AI 精準建模 · Gemini 正在核對圖面…'
                  : aiDone
                    ? hasNewEvidence
                      ? `交叉辨識完成 · ${report.agreed} 項相符 · ${differences.length} 處差異`
                      : 'AI 未提供可比對的資料，已保留本機結果'
                    : requested
                      ? 'AI 分析未完成 · 可套用本機結果'
                      : '快速建模 · 本機辨識完成 · 未使用 AI 額度'}
            </p>
            {fusion.refined > 0 && (
              <p className="mt-1 text-[#d5e0c8]">本機依圖面線條微調了 {fusion.refined} 個候選外框。</p>
            )}
            {fusion.proposals.length > 0 && (
              <fieldset className="mt-3 rounded-lg border border-[#96a585]/40 bg-[#151517]/60 p-2.5 text-[#f4f1ea]">
                <legend className="px-1 font-semibold text-[#d5e0c8]">核對 AI 補出的區域</legend>
                <p className="leading-relaxed text-neutral-300">勾選虛線區域，再核對家具。套用區域不會新增牆線。</p>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {fusion.proposals.map((room) => (
                    <label
                      key={room.id}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1.5 hover:bg-white/[0.1]"
                    >
                      <input
                        type="checkbox"
                        checked={areaIds.includes(room.id)}
                        onChange={() => {
                          setAreaIds((old) =>
                            old.includes(room.id) ? old.filter((id) => id !== room.id) : [...old, room.id],
                          );
                          setCurrentId('');
                          clearPanels();
                          setDecisions((old) =>
                            Object.fromEntries(
                              Object.entries(old).filter(([id]) => !id.includes('/' + room.id + '/')),
                            ),
                          );
                        }}
                      />
                      {room.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {fusion.unassigned.length > 0 && (
              <div className="mt-3 rounded-xl border border-[#e5ad60]/35 bg-[#151517]/80 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-[#f0cfa0]">
                    未定位家具快速歸位（{recoveredCount}/{fusion.unassigned.length}）
                  </p>
                  {remainingUnassignedCount > 0 && active.rooms.length > 0 && (
                    <button
                      type="button"
                      onClick={assignAllUnassigned}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#f4f1ea] px-2.5 py-1 text-[11px] font-semibold text-[#141413] transition-colors hover:bg-white"
                    >
                      <Sparkles size={11} />
                      一鍵歸位
                    </button>
                  )}
                </div>
                <p className="mt-1 leading-relaxed text-neutral-400">
                  點選下方或圖面橘框，直接指定歸屬房間即可保留進 3D，不需重畫格局。
                </p>
                <div className="mt-2 space-y-1.5">
                  {fusion.unassigned.map((item, idx) => {
                    const suggestion = unassignedSuggestions[idx];
                    const chosenRoomId = manualAssignments[idx] ?? '';
                    return (
                      <div
                        id={'unassigned-' + idx}
                        key={idx}
                        onClick={() => setFocusedUnassigned(idx)}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5 transition-colors ${
                          focusedUnassigned === idx
                            ? 'border-[#e5ad60]/60 bg-[#e5ad60]/10'
                            : chosenRoomId
                              ? 'border-[#96a585]/35 bg-[#96a585]/10'
                              : 'border-white/10 bg-white/[0.03]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-medium text-[#f4f1ea]">
                            {chosenRoomId && <CheckCircle2 size={12} className="shrink-0 text-[#96a585]" />}
                            <span className="truncate">{symbols[item.key][0]}</span>
                          </div>
                          {suggestion && (
                            <div className="text-[10px] text-neutral-400">
                              最近：{suggestion.roomName}（約 {suggestion.distanceCm} cm）
                            </div>
                          )}
                        </div>
                        <select
                          aria-label={`指定 ${symbols[item.key][0]} 的歸屬房間`}
                          value={chosenRoomId}
                          onChange={(e) => {
                            const val = e.target.value;
                            setManualAssignments((old) => {
                              const next = { ...old };
                              if (!val) delete next[idx];
                              else next[idx] = val;
                              return next;
                            });
                          }}
                          className="max-w-[130px] rounded-md border border-white/15 bg-[#121215] px-2 py-1 text-[11px] text-[#f4f1ea] focus:border-[#96a585] focus:outline-none"
                        >
                          <option value="">暫不加入</option>
                          {active.rooms.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                              {suggestion?.roomId === r.id ? '（建議）' : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            {fusion.sizeWarnings.length > 0 && (
              <p className="mt-2 leading-relaxed text-[#f0cfa0]">
                {fusion.sizeWarnings.length} 個橘框物件的推估尺寸超出範圍，暫不加入 3D。請核對圖面比例。
              </p>
            )}
            {aiDone && hasNewEvidence && (
              <p className="mt-1.5 leading-relaxed text-neutral-300">
                只列出可比對的差異與新增建議。AI 未提到的項目會保留。
                {current && (
                  <button
                    type="button"
                    className="mt-2 block w-full rounded-lg bg-[#f4f1ea] p-2.5 font-semibold text-[#141413] hover:bg-white"
                    onClick={() => {
                      setFocusScale(false);
                      reviewPanel.current?.scrollIntoView({ block: 'nearest' });
                    }}
                  >
                    查看差異
                  </button>
                )}
              </p>
            )}
            {error && (
              <p role="alert" className="mt-2 text-[#e5ad60]">
                {error}
              </p>
            )}
          </div>
          <section
            className="mb-4 space-y-2 rounded-xl border border-white/10 bg-[#1c1c1f] p-3"
            onFocus={() => setFocusScale(true)}
            onBlur={() => setFocusScale(false)}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#f4f1ea]">① 圖面比例</h3>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  preview.scale.confidence === 'calibrated'
                    ? 'bg-[#96a585]/20 text-[#d5e0c8]'
                    : 'bg-[#e5ad60]/15 text-[#f0cfa0]'
                }`}
              >
                {preview.scale.confidence === 'calibrated' ? '已校正實測' : 'AI 推估'}
              </span>
            </div>
            {aiDone && ref && (
              <p className="text-neutral-400">變更比例會重新比對並清除差異選擇，不會再次傳送圖面。</p>
            )}
            {ref ? (
              <>
                <p className="text-neutral-300">請核對原圖上紅線兩端的距離，單位為公分。</p>
                {refs.length > 1 && (
                  <select
                    aria-label="選擇尺寸線"
                    className="w-full rounded-lg border border-white/15 bg-[#121215] p-2 text-[#f4f1ea] focus:border-[#96a585] focus:outline-none"
                    value={refIndex}
                    onChange={(e) => {
                      setRefIndex(Number(e.target.value));
                      setLength(undefined);
                      setConfirmed(false);
                      resetChecks();
                    }}
                  >
                    {refs.map((r, i) => (
                      <option key={i} value={i}>
                        {r.source} · {r.label} cm
                        {scaleAnalysis?.recommendedIndex === i ? '（推薦基準）' : ''}
                      </option>
                    ))}
                  </select>
                )}
                {scaleAnalysis && refs.length > 1 && (
                  scaleAnalysis.conflicting ? (
                    <p className="rounded-lg bg-[#e5ad60]/15 px-2.5 py-1.5 text-[#f0cfa0]">
                      多組標註比例相差 {scaleAnalysis.maxDiscrepancyPct}%（超過 5%），已自動推薦最長基準線，請核對單位與端點。
                    </p>
                  ) : (
                    <p className="rounded-lg bg-[#96a585]/15 px-2.5 py-1.5 text-[#d5e0c8]">
                      ✓ {scaleAnalysis.inlierCount} 組尺寸線交叉吻合（誤差 {scaleAnalysis.maxDiscrepancyPct}%）
                    </p>
                  )
                )}
                <label className="flex items-center gap-2 text-neutral-200">
                  {refs.length === 1 ? ref.source + ' · ' + ref.label + ' cm' : '紅線實長'}
                  <input
                    aria-label="紅線實長"
                    type="number"
                    min="10"
                    max="5000"
                    step="0.1"
                    className="ml-auto w-24 rounded-lg border border-white/15 bg-[#121215] p-2 text-right text-[#f4f1ea] focus:border-[#96a585] focus:outline-none"
                    value={length ?? ref.cm}
                    onChange={(e) => {
                      setLength(e.target.value);
                      setConfirmed(false);
                      resetChecks();
                    }}
                  />{' '}
                  cm
                </label>
                {!calibrated && <p className="text-[#e5ad60]">比例超出範圍，請回「調整格局與尺寸」。</p>}
                <label className="flex cursor-pointer items-center gap-2 py-1 text-[#f4f1ea]">
                  <input
                    type="checkbox"
                    disabled={!calibrated}
                    checked={confirmed}
                    onChange={(e) => {
                      setConfirmed(e.target.checked);
                      resetChecks();
                    }}
                  />
                  確認紅線長度並校正全圖
                </label>
              </>
            ) : (
              <p className="leading-relaxed text-neutral-300">
                {layout.locked
                  ? '格局已鎖定，沿用原本比例與門窗。'
                  : layout.scale.confidence === 'calibrated'
                    ? '沿用已校正的圖面比例。'
                    : '找不到可用標註，可在「調整格局與尺寸」選兩點輸入實際長度。'}
              </p>
            )}
            {preview.scale.confidence === 'estimated' && (
              <p className="text-[#f0cfa0]">比例尚未確認，家具先用模型預設尺寸。</p>
            )}
          </section>
          {current && (
            <div ref={reviewPanel}>
              <PlanDifferences
                differences={differences}
                current={current}
                decisions={decisions}
                select={setCurrentId}
                decide={(value) => setDecisions((old) => ({ ...old, [current.id]: value }))}
              />
            </div>
          )}
          {reviews.map((review) => (
            <div key={review.opening.id} id={'review-' + review.opening.id}>
              <SlidingAccess
                review={review}
                side={panels[review.opening.id]}
                onChange={(side) => choose(review, side)}
              />
            </div>
          ))}
          <h3 className="mb-2 text-sm font-semibold text-[#f4f1ea]">② 房間與家具</h3>
          <div className="space-y-2">
            {rows.map(({ id, use, items }, i) => (
              <div
                id={'match-' + i}
                key={id}
                className={`rounded-xl border p-3 transition-colors ${
                  focus === id
                    ? 'border-[#96a585]/60 bg-[#96a585]/[0.07]'
                    : 'border-white/10 bg-[#1c1c1f]'
                }`}
                onFocus={() => setFocus(id)}
                onClick={() => setFocus(id)}
              >
                <div className="flex items-center gap-2 font-medium text-[#f4f1ea]">
                  <span className="rounded bg-[#96a585]/25 px-1.5 py-0.5 text-[#d5e0c8]">
                    {areaNumber(active.rooms[i], i)}
                  </span>
                  {active.rooms[i].name}
                </div>
                {canLabel(layout, active.rooms[i]) && (
                  <label className="mt-2 flex items-center gap-2 text-neutral-300">
                    {choices[id] !== undefined || !use ? '房間用途' : '建議用途'}
                    <select
                      value={use ?? ''}
                      aria-label={`第 ${i + 1} 區用途`}
                      onChange={(e) => {
                        const value = e.target.value as Use | '';
                        setChoices((old) => ({ ...old, [id]: value }));
                      }}
                      className="min-w-0 flex-1 rounded-lg border border-white/15 bg-[#121215] p-1.5 text-[#f4f1ea] focus:border-[#96a585] focus:outline-none"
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
                  <label key={symbolId(item)} className="mt-2 flex items-center gap-2 text-[#d5e0c8]">
                    <input
                      type="checkbox"
                      checked={!excluded.has(id + '/' + symbolId(item))}
                      onChange={() => toggle(id + '/' + symbolId(item))}
                    />
                    <span>
                      {itemLabel(id, item)}
                      {aiDone &&
                        (!localIds.has(symbolId(item)) ||
                          differences.some((d) => d.kind === 'item' && d.after === item)) && (
                          <span className="ml-2 rounded bg-[#96a585]/20 px-1.5 py-0.5 text-[11px] text-[#d5e0c8]">
                            AI
                          </span>
                        )}
                      {(item.key === 'dining_set' || item.profile?.kind === 'desk') && (
                        <span className="block text-neutral-400">
                          {(item.profile?.kind === 'dining' || item.profile?.kind === 'desk') &&
                          item.footprint
                            ? `桌面約 ${item.footprint.width} × ${Math.round(item.footprint.depth * item.profile.topDepthRatio * 10) / 10} cm`
                            : '含椅子，採用整組預設尺寸'}
                        </span>
                      )}
                      {item.key === 'kitchen_fridge' && (
                        <span className="block text-[#f0cfa0]">請核對是否為冰箱，以及開門方向。</span>
                      )}
                      {(item.key === 'kitchen_sink' || item.key === 'bath_vanity') && item.footprint && (
                        <span className="block text-neutral-400">依盆緣推估櫃寬，請核對實際櫃體。</span>
                      )}
                      {item.profile?.kind === 'media' && item.footprint && (
                        <span className="block text-neutral-400">
                          螢幕寬約 {Math.round(item.profile.screenWidthCm)} cm · 高度依 16:9 推估
                        </span>
                      )}
                      {item.footprint && (
                        <span className="block text-neutral-400">
                          {item.profile?.kind === 'dining' || item.profile?.kind === 'desk' ? '含椅子' : ''}
                          估寬 {item.footprint.width} × 深 {item.footprint.depth} cm ·{' '}
                          {item.profile?.kind === 'media' ? '櫃高用預設值' : '高度用預設值'}
                        </span>
                      )}
                    </span>
                  </label>
                ))}
                {!canLabel(layout, active.rooms[i]) && !items.length && (
                  <p className="mt-1 text-neutral-400">保留原設定 · 無新增家具</p>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <footer className="flex items-center justify-between gap-2 border-t border-white/10 bg-[#121215] p-4 text-xs">
        <span className="text-neutral-300">
          {!busy && !hasChanges ? (
            '尚未選取項目，可先查看格局。'
          ) : (
            <>
              用途 {labels} · 家具 {count} · 門窗調整{' '}
              {changedPanels +
                differences.filter((d) => d.kind === 'opening' && decisions[d.id] === 'ai').length}
            </>
          )}
          {!!recoveredCount && <> · 已歸位 {recoveredCount}</>}
          {!!wallMarks && <> · 牆線標記 {wallMarks}</>}
          {confirmed ? ' · 已校正' : ''}
        </span>
        <button
          disabled={!!busy}
          className="shrink-0 rounded-full bg-[#f4f1ea] px-4 py-2 font-semibold text-[#141413] transition-colors hover:bg-white disabled:opacity-40"
          onClick={() => {
            if (hasChanges) onApply(applySuggestions(checked, furniture, selected));
            close();
          }}
        >
          {hasChanges ? '套用至 3D' : '查看 3D 格局'}
        </button>
      </footer>
    </dialog>
  );
}
