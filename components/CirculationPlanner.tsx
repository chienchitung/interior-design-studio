import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Route, X, Undo2, ArrowUpRight } from 'lucide-react';
import type { EmptySpaceLayout, Point2D } from '../types';
import { buildFloorPlanModel } from '../services/floorPlanModel';
import {
  corners,
  operationChecks,
  initialClearance,
  type CirculationHint,
  planRoutes,
  suggestMove,
  canSuggestMove,
  type MoveSuggestion,
  type Furnishing,
} from '../services/circulation';

type Props = {
  layout: EmptySpaceLayout;
  height: number;
  items: Furnishing[];
  initial?: CirculationHint;
  calibrated: boolean;
  onClose: () => void;
  onLocate: (item: Furnishing) => void;
  onMove?: (move: MoveSuggestion) => void;
};
const points = (ps: Point2D[]) => ps.map((p) => p.x + ',' + p.y).join(' ');
const metric = (w: number) => (w ? (w >= 160 ? '≥ ' : '約 ') + w + ' cm' : '未連通');
const same = (a: Furnishing, b?: Furnishing) =>
  b && a.roomId === b.roomId && a.key === b.key && a.custom === b.custom;
const active = 'bg-[#96a585]/20 ring-1 ring-[#96a585]/60 text-[#f4f1ea]';
const idle = 'bg-white/[0.055] text-neutral-200 hover:bg-white/10';

export function CirculationPlanner({
  layout,
  height,
  items,
  initial,
  calibrated,
  onClose,
  onLocate,
  onMove,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  const [operations, setOperations] = useState(initial?.issue !== undefined);
  const [width, setWidth] = useState(initialClearance.passage);
  const [front, setFront] = useState(initialClearance.front);
  const [entryId, setEntryId] = useState<string>();
  const [room, setRoom] = useState<string>(initial?.room);
  const [issue, setIssue] = useState(initial?.issue ?? 0);
  const [picked, setPicked] = useState<Furnishing>(initial?.item);
  const [removed, setRemoved] = useState<Furnishing>();
  const current = useMemo(() => (removed ? items.filter((i) => !same(i, removed)) : items), [items, removed]);
  const original = useMemo(
    () => planRoutes(layout, items, height, entryId),
    [layout, height, items, entryId],
  );
  const report = useMemo(
    () => (removed ? planRoutes(layout, current, height, entryId) : original),
    [layout, height, current, entryId, original, removed],
  );
  const { routes, entries, entry, error } = report;
  const { checks, frontZones, swingZones, warnings } = useMemo(
    () => operationChecks(layout, current, height, front),
    [layout, current, height, front],
  );
  const { pieces } = useMemo(() => buildFloorPlanModel(layout, height), [layout, height]);
  const route =
    routes.find((r) => r.id === room) ??
    routes.filter((r) => r.width > 0).sort((a, b) => a.width - b.width)[0] ??
    routes[0];
  const problem = checks[issue] ?? checks[0];
  const selected =
    picked ??
    (operations ? (problem?.blocker ?? problem?.item) : route?.width < width ? route?.near : undefined);
  const { minX, minY, maxX, maxY } = layout.bounds;
  const unit = Math.max(maxX - minX, maxY - minY) / 520;
  const margin = unit * 30;
  const target = operations ? front : width;
  const unknown = layout.openings.filter(
    (o) =>
      o.type === 'door' &&
      o.openingStyle !== 'sliding' &&
      o.openingStyle !== 'open' &&
      (!o.swingSide || !o.swingDirection || o.swingDirection === 'unknown'),
  ).length;
  const changeTrial = (next?: Furnishing) => {
    setAdvice(undefined);
    setRemoved(next);
    setPicked(undefined);
    setIssue(0);
    setRoom(route?.id);
  };
  const [advice, setAdvice] = useState<{ context: string; move?: MoveSuggestion }>();
  const context = [operations, issue, front, entryId, route?.id, width, items.indexOf(selected)].join('/');
  const eligible =
    onMove &&
    !removed &&
    !error &&
    canSuggestMove(selected) &&
    (operations
      ? problem && !problem.uncertain && (selected === problem.item || selected === problem.blocker)
      : route && route.width < width);
  const preview = eligible && advice?.context === context ? advice : null;
  const move = preview?.move;
  function recommend() {
    const goal = operations ? { problem } : { roomId: route.id, target: width };
    setAdvice({ context, move: suggestMove(layout, items, height, selected, goal, front, entryId) });
  }
  const openedHint = useRef(false);
  useEffect(() => {
    if (!initial || openedHint.current || !eligible) return;
    openedHint.current = true;
    recommend();
  }, [initial, eligible, context]);
  const color = route?.width < width ? '#b74319' : '#00796e';
  return (
    <dialog
      ref={dialog}
      aria-label="檢查空間與動線"
      onCancel={onClose}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className="m-auto w-[1100px] max-w-[96vw] overflow-hidden rounded-2xl border border-white/10 bg-[#151517] p-0 text-left text-sm text-[#f4f1ea] shadow-2xl backdrop:bg-black/70"
    >
      <div className="flex h-[min(790px,92dvh)] flex-col">
        <header className="flex items-center gap-2 border-b border-white/10 px-4 py-2.5">
          <Route size={19} className="text-[#96a585]" />
          <h2 className="text-base font-bold text-[#f4f1ea]">檢查空間與動線</h2>
          <span className="text-xs text-neutral-400">{calibrated ? '依模型比例估算' : '比例待校正'}</span>
          <button
            type="button"
            aria-label="關閉檢查空間與動線"
            onClick={onClose}
            className="ml-auto rounded-full p-2 hover:bg-white/10"
          >
            <X size={18} />
          </button>
        </header>
        <div className="grid min-h-0 flex-1 grid-rows-[38%_1fr] md:grid-cols-[1fr_360px] md:grid-rows-1">
          <section className="relative flex min-h-0 flex-col bg-[#f5f3ec] text-neutral-800">
            <svg
              className="min-h-0 w-full flex-1"
              aria-label="動線平面圖"
              viewBox={[
                minX - margin,
                minY - margin,
                maxX - minX + margin * 2,
                maxY - minY + margin * 2,
              ].join(' ')}
            >
              {layout.rooms.map((r) => (
                <polygon
                  key={r.id}
                  points={points(r.polygon)}
                  fill={!operations && route?.id === r.id ? (route.width ? '#d4eee6' : '#ffdfcc') : '#fffdf9'}
                />
              ))}
              {pieces.map((p, i) =>
                p.opening?.type === 'door' ? null : (
                  <rect
                    key={i}
                    transform={`translate(${p.x} ${p.z}) rotate(${(-p.angle * 180) / Math.PI})`}
                    x={-p.length / 2}
                    y={-p.thickness / 2}
                    width={p.length}
                    height={p.thickness}
                    fill={p.opening ? '#87a7b4' : '#343b3d'}
                  />
                ),
              )}
              {operations &&
                [...frontZones, ...swingZones].map((z, i) => (
                  <polygon
                    key={i}
                    points={points(z)}
                    fill="#0b877918"
                    stroke="#168477"
                    strokeWidth={unit}
                    strokeDasharray={4 * unit}
                  />
                ))}
              {items.map((item, i) => {
                const focused = same(item, selected),
                  hidden = same(item, removed);
                return (
                  <polygon
                    key={i}
                    points={points(corners(item))}
                    strokeWidth={unit * (focused ? 2 : 1)}
                    stroke={focused ? '#ab470e' : '#857760'}
                    strokeDasharray={hidden ? 4 * unit : undefined}
                    fill={hidden ? 'transparent' : focused ? '#ffbe80' : '#e0d8cb'}
                    role="button"
                    tabIndex={0}
                    aria-label={'選取' + item.label}
                    className="cursor-pointer hover:stroke-black"
                    onClick={() => setPicked(item)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setPicked(item);
                      }
                    }}
                  >
                    <title>{item.label}</title>
                  </polygon>
                );
              })}
              <g pointerEvents="none">
                {move && (
                  <polygon
                    points={points(corners(move.to))}
                    stroke="#006858"
                    fill="#6de1c577"
                    strokeDasharray={5 * unit}
                    strokeWidth={2.5 * unit}
                  />
                )}
                {!move && operations && problem && (
                  <polygon
                    points={points(problem.zone)}
                    stroke="#c53517"
                    fill="#f4603740"
                    strokeWidth={2 * unit}
                  />
                )}
                {!operations && route?.path.length > 0 && (
                  <>
                    {['white', color].map((stroke, i) => (
                      <polyline
                        key={i}
                        points={points(route.path)}
                        stroke={stroke}
                        strokeWidth={(i ? 4 : 8) * unit}
                        fill="none"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    ))}
                    <circle
                      cx={route.path.at(-1).x}
                      cy={route.path.at(-1).y}
                      r={6 * unit}
                      fill={color}
                      stroke="white"
                      strokeWidth={2 * unit}
                    />
                    {route.pinch && (
                      <circle
                        cx={route.pinch.x}
                        cy={route.pinch.y}
                        r={12 * unit}
                        fill="none"
                        stroke="#cb4918"
                        strokeWidth={3 * unit}
                      />
                    )}
                  </>
                )}
                {!operations &&
                  entries.map((e, i) => (
                    <g
                      key={e.id}
                      transform={`translate(${e.x - e.nx * 17 * unit} ${e.y - e.ny * 17 * unit})`}
                    >
                      <circle r={12 * unit} fill={e === entry ? '#144a48' : '#747474'} />
                      <text y={5 * unit} fill="white" textAnchor="middle" fontSize={14 * unit}>
                        {i + 1}
                      </text>
                    </g>
                  ))}
              </g>
            </svg>
            <div className="pb-2 text-center text-xs font-medium text-neutral-700 md:pb-5">
              {move
                ? '橘色為原位 · 綠色虛線為建議位置'
                : operations
                  ? problem
                    ? '虛線為操作區 · 紅色為選取的衝突範圍'
                    : '虛線為平開門與櫃前操作範圍'
                  : route?.width
                    ? '數字為入口 · 橘圈為路線最窄處'
                    : route
                      ? '淡橘色為未連通的房間'
                      : '請先確認格局與入口'}
            </div>
          </section>
          <section className="flex min-h-0 flex-col">
            <div className="grid grid-cols-2 gap-2 p-3">
              {['通行路線', '開門與櫃前'].map((name, i) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={operations === !!i}
                  className={'rounded-lg py-2 font-semibold ' + (operations === !!i ? active : idle)}
                  onClick={() => {
                    setOperations(!!i);
                    setPicked(undefined);
                  }}
                >
                  {name}
                  {i
                    ? ' · ' + checks.length
                    : routes.some((r) => r.width < width)
                      ? ' · ' + routes.filter((r) => r.width < width).length + ' 待查'
                      : ''}
                </button>
              ))}
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto px-4 pb-4">
              {!operations && entries.length > 1 && (
                <label className="flex items-center justify-between">
                  起點
                  <select
                    className="rounded-lg bg-neutral-800 p-2"
                    value={entry?.id}
                    onChange={(e) => {
                      setEntryId(e.target.value);
                      setPicked(undefined);
                    }}
                  >
                    {entries.map((e, i) => (
                      <option key={e.id} value={e.id}>
                        入口 {i + 1} · 淨寬 {Math.round(e.width)} cm
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <details className="text-xs text-neutral-300">
                <summary className="cursor-pointer py-1">
                  進階設定 · {operations ? '櫃前預留' : '目標淨寬'} {target} cm
                </summary>
                <div className="mt-2 flex items-center justify-between gap-1 text-xs">
                  <span>{operations ? '櫃前預留' : '目標淨寬'} (cm)</span>
                  {(operations ? [45, 60, 90] : [60, 75, 90]).map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={target === n}
                      onClick={() => {
                        if (operations) {
                          setFront(n);
                          setIssue(0);
                        } else setWidth(n);
                        setPicked(undefined);
                      }}
                      className={'rounded-lg px-4 py-2 font-semibold ' + (target === n ? active : idle)}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </details>
              {removed && (
                <div
                  role="status"
                  className="flex items-center justify-between gap-2 rounded-lg bg-amber-900/40 p-2 text-xs text-amber-100"
                >
                  <span>
                    試算移開「{removed.label}」<br />
                    未更動 3D 配置
                  </span>
                  <button
                    type="button"
                    className="flex shrink-0 items-center gap-1 rounded-md bg-amber-100 p-2 text-black"
                    onClick={() => changeTrial()}
                  >
                    <Undo2 size={14} />
                    還原
                  </button>
                </div>
              )}
              {operations ? (
                <div className="space-y-2">
                  {!checks.length && <p className="text-[#b8c9a5]">目前檢查範圍內未發現阻擋。</p>}
                  {checks.map((c, i) => (
                    <button
                      type="button"
                      key={i}
                      aria-pressed={c === problem}
                      className={'block w-full rounded-xl p-3 text-left ' + (c === problem ? active : idle)}
                      onClick={() => {
                        setIssue(i);
                        setPicked(undefined);
                      }}
                    >
                      <strong className="text-[#e5ad60]">{c.title}</strong>
                      <span className="mt-1 block text-xs leading-5">{c.detail}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  {error && <p className="text-[#f0cb8b]">{error}</p>}
                  {route && (
                    <div role="status" className="text-sm leading-6">
                      <strong>{route.name}</strong> ·{' '}
                      {!route.width
                        ? '找不到通路，請檢查門洞與家具。'
                        : 'step' in report && Math.abs(route.width - width) < report.step
                          ? '淨寬接近目標，請實測橘圈處。'
                          : route.width < width
                            ? `最窄處距目標差約 ${width - route.width} cm，${route.near ? '可試移開' + route.near.label + '。' : '請核對門洞或走道。'}`
                            : '這條路線達到目標淨寬。'}
                    </div>
                  )}
                  <div className="space-y-2">
                    {routes.map((r, i) => (
                      <button
                        type="button"
                        key={r.id}
                        aria-pressed={route === r}
                        className={
                          'flex w-full items-center justify-between gap-2 rounded-xl p-3 text-left ' +
                          (route === r ? active : idle)
                        }
                        onClick={() => {
                          setRoom(r.id);
                          setPicked(undefined);
                        }}
                      >
                        <span>{r.name}</span>
                        <span
                          className={
                            'shrink-0 font-medium tabular-nums ' +
                            (r.width < width ? 'text-[#e5ad60]' : 'text-[#b8c9a5]')
                          }
                        >
                          {removed && original.routes[i]?.width !== r.width && (
                            <span className="mr-1 text-xs text-neutral-300">
                              {metric(original.routes[i].width)} →{' '}
                            </span>
                          )}
                          {metric(r.width)}
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
              <div className="space-y-1 text-xs leading-5 text-neutral-400">
                {warnings.length > 0 && (
                  <p className="text-[#e5ad60]">{warnings.length} 處開口需校正，結果可能不完整。</p>
                )}
                {operations && unknown > 0 && (
                  <p className="text-[#e5ad60]">{unknown} 扇門的方向待確認，已試算可能開向。</p>
                )}
                <p>
                  {operations
                    ? '檢查平開門 90° 掃過區與內建櫃體正面空間。'
                    : '從入口尋找通往各房間的最寬路線，假設門已開啟。' +
                      ('step' in report ? `每約 ${report.step} cm 取樣，低於 30 cm 視為未連通。` : '')}
                  家具按外框估算，請以現場實測為準。
                </p>
              </div>
            </div>
            <footer className="border-t border-white/10 p-3 text-xs">
              {preview ? (
                <div className="space-y-2">
                  <div role="status" className="leading-5">
                    {move ? (
                      <>
                        <strong className="text-[#d5e0c8]">
                          {move.item.label} 往
                          {move.dx ? (move.dx > 0 ? '右' : '左') : move.dy > 0 ? '下' : '上'}移{' '}
                          {Math.abs(move.dx || move.dy)} cm
                        </strong>
                        <div>
                          {move.result}。{calibrated ? '套用後可復原。' : '比例尚未校正，請先核對尺寸。'}
                        </div>
                      </>
                    ) : (
                      '附近未找到合適的位置。可手動調整尺寸或試算移開其他家具。'
                    )}
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      className={'rounded-lg p-2.5 ' + idle}
                      onClick={() => setAdvice(undefined)}
                    >
                      返回檢查
                    </button>
                    {move && (
                      <button
                        type="button"
                        className="rounded-lg bg-[#f4f1ea] p-2.5 font-semibold text-[#141413] hover:bg-[#e5e0d5]"
                        onClick={() => onMove(move)}
                      >
                        套用移動
                      </button>
                    )}
                  </div>
                </div>
              ) : selected ? (
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="min-w-[5em] flex-1 truncate">{selected.label}</strong>
                  {eligible && (
                    <button
                      type="button"
                      onClick={recommend}
                      className="shrink-0 rounded-lg border border-[#96a585]/45 bg-[#96a585]/15 p-2 text-[#d5e0c8] hover:bg-[#96a585]/25"
                    >
                      建議調整
                    </button>
                  )}
                  {!same(selected, removed) && (
                    <button
                      type="button"
                      onClick={() => changeTrial(selected)}
                      className={'shrink-0 rounded-lg p-2.5 ' + idle}
                    >
                      試算移開
                    </button>
                  )}
                  <button
                    type="button"
                    className="flex shrink-0 items-center gap-1 rounded-lg bg-[#f4f1ea] p-2.5 font-semibold text-[#141413] hover:bg-[#e5e0d5]"
                    onClick={() => onLocate(selected)}
                  >
                    定位家具
                    <ArrowUpRight size={14} />
                  </button>
                </div>
              ) : (
                <p className="py-1 text-center text-neutral-300">
                  {items.length ? '點選圖上的家具，可試算移開後的動線' : '加入家具後，可試算擺設對動線的影響'}
                </p>
              )}
            </footer>
          </section>
        </div>
      </div>
    </dialog>
  );
}
