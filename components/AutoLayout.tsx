import { SlidingAccess, useSlidingAccess } from './SlidingAccess';
import { clearDoorWidth } from '../services/floorPlanModel';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Sparkles, X } from 'lucide-react';
import { DESIGN_STYLE_LABELS, type DesignStyle, type EmptySpaceLayout, type RoomFurniture } from '../types';
import {
  catalog,
  designOptions,
  modes,
  roles,
  roomRole,
  labelDesignedRooms,
  symbolRoles,
  strategies,
  type Advice,
  type Options,
  type Role,
} from '../services/autoLayout';
import { adviseFurniture, hasAI } from '../services/geminiService';
import { selectedModel } from '../services/aiModels';

type Props = {
  layout: EmptySpaceLayout;
  close: () => void;
  back: () => void;
  file: File | null;
  furniture: RoomFurniture;
  height: number;
  style: DesignStyle;
  custom: boolean;
  apply: (furniture: RoomFurniture, style: DesignStyle, updated: EmptySpaceLayout) => void;
};
const money = (n: number) => 'NT$ ' + n.toLocaleString('zh-TW');
const field = 'block w-full rounded-xl border border-white/[0.1] bg-[#0e0e10] px-3 py-2 text-sm text-[#f4f1ea] outline-none focus:border-[#96a585]';
export function AutoLayout({ layout: original, file, furniture, height, style, custom, apply, close, back }: Props) {
  const { reviews, reviewed: layout, panels, choose } = useSlidingAccess(original);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const [people, setPeople] = useState(2);
  const [budget, setBudget] = useState('100000');
  const [finish, setFinish] = useState(style);
  const [uses, setUses] = useState<Record<string, Role>>(() =>
    Object.fromEntries(layout.rooms.map((r) => [r.id, roomRole(layout, r)])),
  );
  const [reading, setReading] = useState(!!file);
  useEffect(() => {
    if (!file) return;
    let alive = true;
    symbolRoles(original, file)
      .then((roles) => {
        if (alive) setUses((current) => ({ ...current, ...roles }));
      })
      .catch(() => {
        /* Keep geometry-only predictions for unreadable images. */
      })
      .finally(() => {
        if (alive) setReading(false);
      });
    return () => {
      alive = false;
    };
  }, [file, original]);
  const multipleKitchens = Object.values(uses).filter((role) => role === 'kitchen').length > 1;
  const occupied = layout.rooms.filter((r) => furniture[r.id]?.items.length);
  // Allow immediate preview of redesign options even when rooms already have furniture;
  // protect existing layout at Apply time with an explicit confirmation step.
  const [replace, setReplace] = useState(() => occupied.length > 0 && occupied.length === layout.rooms.length);
  const [confirmApply, setConfirmApply] = useState(false);
  const doors = useMemo(
    () =>
      layout.openings
        .filter((o) => o.type === 'door')
        .map((o) => ({ ...o, clear: clearDoorWidth(layout, o) })),
    [layout],
  );
  const [showDoors, setShowDoors] = useState(false);
  const [active, setActive] = useState(0);
  const [hints, setHints] = useState<Advice[]>([]);
  const [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const valid = Number.isSafeInteger(Number(budget)) && Number(budget) > 0;
  const options = useMemo<Options>(
    () => ({ people, budget: valid ? Number(budget) : 0, height, uses, replace }),
    [people, budget, height, uses, replace, valid],
  );
  const plans = useMemo(
    () => designOptions(layout, furniture, options, hints),
    [layout, furniture, options, hints],
  );
  const plan = plans[active];
  const { minX, minY, maxX, maxY } = layout.bounds;
  const unit = Math.max(maxX - minX, maxY - minY) / 42;
  const previewRooms = layout.rooms.filter((r) => plan.placed.some((p) => p.room === r.id));
  const changing = previewRooms.filter((r) => furniture[r.id]?.items.length);
  function reset() {
    setFailed(false);
    setHints([]);
    setConfirmApply(false);
  }
  async function ask() {
    setBusy(true);
    setFailed(false);
    try {
      setHints(await adviseFurniture(layout, options, finish));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const nothing = occupied.length === layout.rooms.length && !replace;
  const contents = (
    <>
      <fieldset disabled={busy || reading} className="space-y-3" onChange={reset}>
        <div className="grid grid-cols-[1fr_1.45fr] gap-3">
          <label className="space-y-1">
            <span className="text-neutral-400">居住人數</span>
            <select className={field} value={people} onChange={(e) => setPeople(Number(e.target.value))}>
              {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                <option key={n} value={n}>
                  {n} 人
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-neutral-400">新增家具預算（元）</span>
            <input
              type="number"
              min="1"
              step="1"
              className={field + ' no-spinner tabular-nums'}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
            />
          </label>
        </div>
        {!valid && <p className="text-[#e5ad60]">請填入正整數預算。</p>}
        <label className="block space-y-1">
          <span className="text-neutral-400">3D 家具風格</span>
          <select className={field} value={finish} onChange={(e) => setFinish(e.target.value as DesignStyle)}>
            {Object.entries(DESIGN_STYLE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        {!!occupied.length && (
          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[#e5ad60]/25 bg-[#e5ad60]/10 p-3 leading-relaxed text-[#f0cfa0]">
            <input
              type="checkbox"
              className="accent-[#96a585]"
              checked={replace}
              onChange={(e) => {
                setReplace(e.target.checked);
                setConfirmApply(false);
              }}
            />
            包含重新配置已有家具的房間（{occupied.length} 間）
          </label>
        )}
        <details
          className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3"
          open={layout.rooms.some((r) => !r.type || r.type === 'unknown')}
        >
          <summary className="cursor-pointer font-semibold text-white">
            核對 {layout.rooms.length} 間房的用途
          </summary>
          <p className="my-2 text-neutral-400">系統會依格局和家具推估用途。無法判斷的區域會先保留，你可以手動改選。</p>
          {multipleKitchens && <p className="mb-2 text-amber-200">有多間廚房，請對照原圖確認衛浴與廚房。</p>}
          {layout.rooms.map((r, i) => (
            <label key={r.id} className="mt-1 flex items-center gap-2">
              <span className="flex-1 truncate">
                {i + 1} · {r.name}
              </span>
              <select
                value={uses[r.id]}
                className="w-28 rounded bg-neutral-800 p-2"
                onChange={(e) => setUses({ ...uses, [r.id]: e.target.value as Role })}
              >
                {Object.entries(roles).map(([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </details>
        {reviews.map(review=>(
          <SlidingAccess key={review.opening.id} mode="design" review={review} side={panels[review.opening.id]}
            onChange={side=>{choose(review,side);reset();}}/>
        ))}
      </fieldset>
      {layout.issues.some((i) => i.id === 'projected-rooms') && (
        <p className="text-amber-200">部分房間跨越短缺口推估，請先核對邊界和通道。</p>
      )}
      {layout.scale.confidence !== 'calibrated' && (
        <p className="text-amber-200">
          {layout.dimensionHint
            ? '比例由圖面標註推估。'
            : layout.diagnostics.scaleFromDoors
              ? '比例由門洞推估。'
              : layout.diagnostics.assumedLongSideCm
                ? `無法判斷比例，暫用長邊 ${layout.diagnostics.assumedLongSideCm / 100} 公尺。`
                : '比例尚未校正。'}
          請先核對實際長度，避免家具比例失真。
        </p>
      )}
      {hasAI() && !hints.length && (
        <div className="space-y-2 border-t border-white/[0.08] pt-3">
          <p className="leading-relaxed text-neutral-400">
            本機已試排。也可傳送格局座標、用途、人數、風格及預算給 Google 取得擺放建議。使用 {selectedModel()}
            ，可能收費。
          </p>
          <button
            disabled={busy || reading || !valid || nothing}
            className="flex items-center gap-1.5 rounded-full bg-[#96a585]/20 px-3.5 py-2 font-semibold text-[#d5e0c8] transition-colors hover:bg-[#96a585]/30 disabled:opacity-45"
            onClick={ask}
          >
            <Sparkles size={14} />
            {busy ? '分析中…' : '請 Gemini 建議配置'}
          </button>
          {failed && (
            <p role="alert" className="text-[#e5ad60]">
              未取得可用建議，保留本機試排。
            </p>
          )}
        </div>
      )}
      {!!hints.length && (
        <p className="text-[#b8c9a5]">已收到 Gemini 優先順序與靠牆方向建議，依空間限制試排。</p>
      )}
    </>
  );
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      onKeyDown={(event) => event.stopPropagation()}
      aria-label="AI 幫我設計"
      className="m-auto flex h-[92dvh] max-h-[96dvh] w-[96vw] max-w-6xl flex-col overflow-hidden rounded-3xl border border-white/[0.1] bg-[#151517] p-0 text-xs text-neutral-200 shadow-2xl backdrop:bg-black/80 backdrop:backdrop-blur-sm"
    >
      <header className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
        <button
          type="button"
          onClick={back}
          aria-label="重新選擇設計方式"
          title="重新選擇設計方式"
          className="mr-3 flex shrink-0 items-center gap-1 rounded-full bg-white/[0.06] p-2 text-xs text-neutral-200 transition-colors hover:bg-white/[0.12] sm:px-3"
        >
          <ArrowLeft size={16} />
          <span className="hidden sm:inline">重選</span>
        </button>
        <div className="flex-1">
          <h2 className="text-base font-semibold text-[#f4f1ea]">AI 空間配置提案</h2>
          <p className="mt-0.5 text-neutral-400">
            即時比較三套配置方案，套用後可隨時 Ctrl+Z 復原。{hints.length ? '含 Gemini 建議' : '本機試排不消耗 AI 額度'}
          </p>
        </div>
        <button aria-label="關閉配置" className="rounded-full p-2 text-neutral-400 transition-colors hover:bg-white/[0.08] hover:text-white" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="grid min-h-0 flex-1 grid-rows-[42%_1fr] md:grid-cols-[1fr_360px] md:grid-rows-1">
        <div className="relative min-h-0 bg-[#f6f4ee]">
          <svg
            aria-label="新家具與門口平面預覽"
            viewBox={`${minX - 2 * unit} ${minY - 2 * unit} ${maxX - minX + 4 * unit} ${maxY - minY + 4 * unit}`}
            className="absolute inset-0 h-[calc(100%-24px)] w-full"
          >
            {layout.rooms.map((r, i) => {
              const first = r.polygon.slice().sort((a, b) => a.x + a.y - b.x - b.y)[0];
              if (!first) return null;
              return (
                <g key={r.id}>
                  <polygon
                    points={r.polygon.map((p) => p.x + ',' + p.y).join(' ')}
                    fill={previewRooms.includes(r) ? '#fffefa' : '#e3e2de'}
                  />
                  {!showDoors && (
                    <text
                      x={first.x + unit * 0.9}
                      y={first.y + unit * 1.8}
                      fontSize={unit * 1.2}
                      fill="#57534e"
                    >
                      {i + 1}
                    </text>
                  )}
                </g>
              );
            })}
            {layout.walls.map((w) => (
              <polyline
                key={w.id}
                points={[[w.x1, w.y1], ...(w.controlPoints ?? []).map((p) => [p.x, p.y]), [w.x2, w.y2]]
                  .map((p) => p.join(','))
                  .join(' ')}
                stroke="#403e39"
                strokeWidth={w.thicknessCm}
                fill="none"
              />
            ))}
            {layout.openings.map((o) => (
              <g key={o.id} transform={`translate(${o.x} ${o.y}) rotate(${(o.rotation * 180) / Math.PI})`}>
                <line
                  x1={-o.widthCm / 2}
                  x2={o.widthCm / 2}
                  stroke={o.type === 'door' ? '#df9d4c' : reviews.some(r=>r.opening===o) ? '#b45309' : '#71a4b3'}
                  strokeWidth={layout.walls.find((w) => w.id === o.hostWallId)?.thicknessCm ?? 16}
                />
              </g>
            ))}
            {plan.placed.map((p) => {
              const b = p.box,
                w = b.maxX - b.minX,
                h = b.maxY - b.minY;
              return (
                <g key={p.room + p.key}>
                  <rect
                    x={b.minX}
                    y={b.minY}
                    width={w}
                    height={h}
                    rx={5}
                    fill="#dce5d2"
                    stroke="#5a6b4c"
                    strokeWidth={2}
                  />
                  <text
                    x={p.x}
                    y={p.y}
                    transform={h > w * 1.5 ? `rotate(-90 ${p.x} ${p.y})` : undefined}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={Math.min(unit * 1.1, Math.max(w, h) / 3.3, Math.min(w, h) * 0.65)}
                    fill="#2b3623"
                  >
                    {catalog[p.key][4]}
                  </text>
                </g>
              );
            })}
            {showDoors &&
              doors.map((o, i) => (
                <g key={o.id} transform={`translate(${o.x},${o.y})`}>
                  <circle fill="#8c440f" r={unit * 1.1} stroke="white" strokeWidth={unit * 0.1} />
                  <text textAnchor="middle" fontSize={unit * 1.2} fill="white" y={unit * 0.4}>
                    {i + 1}
                  </text>
                </g>
              ))}
          </svg>
          <div className="absolute bottom-1 left-2 rounded-lg bg-white/90 px-2.5 py-1 text-[11px] font-medium text-stone-700">
            僅顯示提案配置 · <span className="text-amber-800">橙色為門</span> ·{' '}
            <span className="text-sky-800">藍色為窗</span>
          </div>
        </div>
        <div className="min-h-0 space-y-4 overflow-y-auto p-4">
          <div className="grid grid-cols-3 gap-1.5">
            {modes.map((m, i) => (
              <button
                key={m}
                aria-pressed={active === i}
                className={`rounded-xl px-1.5 py-3 transition-all ${
                  active === i
                    ? 'bg-[#f4f1ea] text-[#141413] shadow-sm'
                    : 'bg-white/[0.05] text-neutral-300 hover:bg-white/[0.1] hover:text-white'
                }`}
                onClick={() => {
                  setActive(i);
                  setConfirmApply(false);
                }}
              >
                <span className="block font-bold">{strategies[m][0]}</span>
                <span className={`mt-1 block tabular-nums ${active === i ? 'text-[#40403b]' : 'text-neutral-400'}`}>
                  {plans[i].spent.toLocaleString('zh-TW')} 元
                </span>
              </button>
            ))}
          </div>
          <p className="font-semibold text-[#c8d4ba]">{strategies[plan.mode][1]}</p>
          {!!doors.length && (
            <details
              className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3"
              onToggle={(e) => setShowDoors(e.currentTarget.open)}
            >
              <summary className="cursor-pointer font-semibold text-[#f4f1ea]">
                核對 {doors.length} 處門洞與淨寬
              </summary>
              <table className="mt-2 w-full text-left tabular-nums">
                <thead className="text-neutral-400">
                  <tr>
                    <th>圖上編號</th>
                    <th>門洞 cm</th>
                    <th>模型淨寬 cm</th>
                  </tr>
                </thead>
                <tbody>
                  {doors.map((o, i) => (
                    <tr key={o.id} className="border-t border-white/10">
                      <td className="py-2">
                        {i + 1} ·{' '}
                        {o.openingStyle === 'open'
                          ? '開口'
                          : o.openingStyle === 'sliding'
                            ? '拉門'
                            : '平開門'}
                      </td>
                      <td>{+o.widthCm.toFixed(1)}</td>
                      <td className={o.clear === null || o.clear < 75 ? 'text-[#e5ad60]' : 'text-[#b8c9a5]'}>
                        {o.clear === null ? '檢查牆端' : +o.clear.toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 leading-relaxed text-neutral-400">
                淨寬已扣除模型門框。請至「調整格局與尺寸」核對實測尺寸。琥珀色提示小於 75 cm 或開口有重疊。
              </p>
            </details>
          )}
          {contents}
          {changing.length > 0 && (
            <p className="rounded-xl bg-[#e5ad60]/10 px-3 py-2 text-[#f0cfa0]">
              套用將替換現有家具：{changing.map((r) => r.name).join('、')}（套用後可隨時 Ctrl+Z 復原）
            </p>
          )}
          {plan.improved && (
            <p className="text-[#b8c9a5]">
              試排已調整{plan.improved.item}位置，往{plan.improved.room}的最窄處從約 {plan.improved.before} cm
              增至 {plan.improved.after} cm。套用後可用底部「空間檢查」查看路線。
            </p>
          )}
          {(plan.kept || custom) && (
            <p className="text-neutral-400">保留的家具或自訂模型未納入試排碰撞檢查，請在 3D 核對。</p>
          )}
          {plan.unreachable === undefined ? (
            <p className="text-[#e5ad60]">無法驗證從入口出發的動線，請在漫遊中確認。</p>
          ) : (
            plan.unreachable.length > 0 && (
              <p className="text-[#e5ad60]">請檢查未連通的入口　{plan.unreachable.join('、')}</p>
            )
          )}
          {plan.skipped.length > 0 && (
            <details>
              <summary className="cursor-pointer text-[#e5ad60]">
                {plan.skipped.length} 件未放入，查看原因
              </summary>
              <p className="mt-2 leading-relaxed text-neutral-400">{plan.skipped.join('、')}</p>
            </details>
          )}
          {!!plan.placed.length && (
            <details>
              <summary className="cursor-pointer text-neutral-300">家具尺寸與預算明細</summary>
              {plan.placed.map((p) => (
                <div key={p.room + p.key} className="mt-2 flex justify-between text-neutral-300">
                  <span>
                    {layout.rooms.find((r) => r.id === p.room)?.name} · {catalog[p.key][4]} {p.width}×
                    {p.depth}
                  </span>
                  <span className="tabular-nums">{money(p.cost)}</span>
                </div>
              ))}
            </details>
          )}
          <p className="leading-relaxed text-neutral-500">
            金額為內建家具預算假設，未含施工、配送及安裝。廚衛請核對管線。風格會套用至全屋家具。
          </p>
        </div>
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#191a1e] px-5 py-3.5">
        <span role="status" className="text-neutral-300">
          {reading
            ? '正在比對平面圖符號…'
            : nothing
              ? '目前僅保留既有家具，勾選上方「包含重新配置」即可預覽新配置'
              : !plan.placed.length
                ? '無可用配置，請調整用途或預算'
                : confirmApply
                  ? `即將覆蓋 ${changing.length} 間既有家具（可隨時 Ctrl+Z 復原）`
                  : `${plan.placed.length} 件 · ${money(plan.spent)}`}
        </span>
        <div className="flex items-center gap-2">
          {confirmApply && (
            <button
              type="button"
              onClick={() => setConfirmApply(false)}
              className="rounded-full bg-white/[0.07] px-4 py-2 font-medium text-neutral-300 transition-colors hover:bg-white/[0.12] hover:text-white"
            >
              取消
            </button>
          )}
          <button
            disabled={!plan.placed.length || busy || reading || !valid}
            onClick={() => {
              if (changing.length > 0 && !confirmApply) {
                setConfirmApply(true);
                return;
              }
              apply(plan.furniture, finish, labelDesignedRooms(layout, options, plan.placed));
              close();
            }}
            className={`shrink-0 rounded-full px-5 py-2.5 font-semibold transition-colors disabled:opacity-40 ${
              confirmApply
                ? 'bg-[#e5ad60] text-[#141413] hover:bg-[#efc07a]'
                : 'bg-[#f4f1ea] text-[#141413] hover:bg-white'
            }`}
          >
            {confirmApply ? '確認覆蓋並套用' : '套用至 3D'}
          </button>
        </div>
      </footer>
    </dialog>
  );
}
