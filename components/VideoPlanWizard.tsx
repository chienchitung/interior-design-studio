import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Film,
  LoaderCircle,
  Plus,
  Sparkles,
  Upload,
  X,
  Maximize2,
} from 'lucide-react';
import { hasAI, proposeVideoRooms } from '../services/geminiService';
import { selectedModel } from '../services/aiModels';
import { uses } from '../services/planRecognition';
import {
  blankRoom,
  buildVideoPlan,
  floorDepthRatio,
  roomLimit,
  sides,
  type Side,
  type VideoRoom,
} from '../services/videoPlan';
import { extractFrames, type VideoFrame } from '../services/videoFrames';
import { createSampleApartmentFloorPlanFile } from '../services/sampleFloorPlan';
import type { EmptySpaceLayout, Point2D } from '../types';

const button =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-3 py-2 font-semibold text-[#f4f1ea] hover:bg-white/[0.12] disabled:opacity-45';
const primary =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#f4f1ea] px-4 py-2 font-bold text-[#141413] hover:bg-[#e5e0d5] disabled:opacity-45';
const field =
  'mt-1 block w-full min-w-0 rounded-lg border border-white/10 bg-[#121215] px-2 py-2 text-base md:text-sm text-[#f4f1ea] focus:border-[#96a585] focus:outline-none';
const sideOptions = Object.entries(sides).map(([id, text]) => (
  <option value={id} key={id}>
    {text}
  </option>
));
const time = (s: number) =>
  Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') + '.' + Math.floor((s % 1) * 10);

function Diagram({
  layout,
  index,
  select,
}: {
  layout: EmptySpaceLayout;
  index: number;
  select: (n: number) => void;
}) {
  const b = layout.bounds;
  const w = b.maxX - b.minX,
    h = b.maxY - b.minY;
  const pad = Math.max(w, h) * 0.07;
  return (
    <svg
      className="h-52 w-full rounded-xl bg-[#0e0e10] md:h-64"
      viewBox={[b.minX - pad, b.minY - pad, w + 2 * pad, h + 2 * pad].join(' ')}
      aria-label="影片平面圖預覽"
    >
      {layout.rooms.map((r, i) => {
        const [p, , q] = r.polygon;
        const center = r.polygon.reduce(
          (a, p) => ({ x: a.x + p.x / r.polygon.length, y: a.y + p.y / r.polygon.length }),
          { x: 0, y: 0 },
        );
        const font = Math.min(pad * 0.58, Math.abs(p.x - q.x) / (r.name.length + 3), Math.abs(p.y - q.y) / 3);
        return (
          <g key={r.id} onClick={() => select(i)} className="cursor-pointer">
            <polygon
              points={r.polygon.map((p) => p.x + ',' + p.y).join(' ')}
              fill={i === index ? '#46563b' : '#232427'}
            />
            <text x={center.x} y={center.y - font * 0.12} textAnchor="middle" fontSize={font} fill="#f4f1ea">
              {i + 1} {r.name}
            </text>
            <text
              x={center.x}
              y={center.y + font * 1.12}
              textAnchor="middle"
              fontSize={font * 0.75}
              fill="#d5e0c8"
            >
              {Math.round(Math.abs(p.x - q.x))} × {Math.round(Math.abs(p.y - q.y))}
            </text>
          </g>
        );
      })}
      {layout.walls.map((p) => (
        <line
          key={p.id}
          x1={p.x1}
          y1={p.y1}
          x2={p.x2}
          y2={p.y2}
          stroke="#e5e7eb"
          strokeWidth={pad * 0.22}
          strokeLinecap="square"
        />
      ))}
      {layout.openings.map((o) => (
        <line
          key={o.id}
          transform={'translate(' + o.x + ' ' + o.y + ') rotate(' + (o.rotation * 180) / Math.PI + ')'}
          x1={-o.widthCm / 2}
          x2={o.widthCm / 2}
          stroke={o.type === 'door' ? '#96a585' : '#7ea8c4'}
          strokeWidth={pad * 0.35}
        />
      ))}
    </svg>
  );
}

function NumberField({
  label,
  value,
  change,
  min = 0,
  max = 1600,
}: {
  label: string;
  value: number;
  change: (v: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <label className="min-w-0">
      {label}
      <input
        type="number"
        min={min}
        max={max}
        step="1"
        className={field}
        value={Number.isFinite(value) ? value : ''}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </label>
  );
}

function FrameMeasure({
  frame,
  room,
  apply,
}: {
  frame: VideoFrame;
  room: VideoRoom;
  apply: (depth: number) => void;
}) {
  const [points, setPoints] = useState<Point2D[]>([]);
  const ratio = floorDepthRatio(points, frame.width, frame.height);
  const estimate = ratio ? Math.round(ratio * room.width) : 0;
  return (
    <details className="rounded-xl border border-white/10 p-3">
      <summary className="cursor-pointer font-medium text-[#d5e0c8]">從畫面估算房間深度</summary>
      <p className="my-2 leading-relaxed">
        限完整矩形地板。先在房間寬度填入已知邊長，沿著該邊點選兩端，再依序點其餘兩角。請用斜拍畫面，避開超廣角。
      </p>
      <svg
        className="mx-auto max-h-80 w-full cursor-crosshair rounded-lg bg-black"
        viewBox={'0 0 ' + frame.width + ' ' + frame.height}
        onClick={(e) => {
          if (points.length === 4) return;
          const matrix = e.currentTarget.getScreenCTM();
          if (!matrix) return;
          const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
          if (pt.x >= 0 && pt.y >= 0 && pt.x <= frame.width && pt.y <= frame.height)
            setPoints([...points, { x: pt.x, y: pt.y }]);
        }}
      >
        <image href={frame.src} width={frame.width} height={frame.height} />
        <polyline
          points={(points.length === 4 ? [...points, points[0]] : points)
            .map((p) => p.x + ',' + p.y)
            .join(' ')}
          stroke="#96a585"
          strokeWidth="4"
          fill="none"
        />
        {points.map((p, i) => (
          <g key={i}>
            <circle cx={p.x} cy={p.y} r="14" fill="#46563b" stroke="#f4f1ea" strokeWidth="2" />
            <text x={p.x} y={p.y + 6} fontSize="18" fill="#f4f1ea" textAnchor="middle">
              {i + 1}
            </text>
          </g>
        ))}
      </svg>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <button className={button} onClick={() => setPoints([])}>
          重畫 · {points.length}/4
        </button>
        {points.length === 4 &&
          (estimate >= 100 && estimate <= 1600 ? (
            <button className={primary} onClick={() => apply(estimate)}>
              套用估深 {estimate} cm
            </button>
          ) : (
            <span className="text-amber-200">角度不足或比例異常，請換畫面或手動輸入。</span>
          ))}
      </div>
    </details>
  );
}

interface Props {
  close: () => void;
  settings: () => void;
  existing: boolean;
  apply: (layout: EmptySpaceLayout, file: File, height: number) => void;
}
export function VideoPlanWizard({ close, settings, existing, apply }: Props) {
  const [frames, setFrames] = useState<VideoFrame[]>([]);
  const [excluded, setExcluded] = useState(new Set<number>());
  const [rooms, setRooms] = useState<VideoRoom[]>([]);
  const [review, setReview] = useState(false);
  const [index, setIndex] = useState(0);
  const [height, setHeight] = useState(260);
  const [reference, setReference] = useState('');
  const [anchor, setAnchor] = useState('0-width');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [aiDraft, setAiDraft] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const controller = useRef<AbortController | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [review, frames]);
  const chosen = frames.filter((_, i) => !excluded.has(i));
  const room = rooms[index];
  const update = (values: Partial<VideoRoom>) =>
    setRooms(rooms.map((r, i) => (i === index ? { ...r, ...values } : r)));
  const result = useMemo(() => {
    if (!review) return {};
    const [id, axis] = anchor.split('-');
    try {
      const layout = buildVideoPlan(
        rooms,
        reference ? { room: Number(id), axis: axis as 'width' | 'depth', cm: Number(reference) } : undefined,
      );
      return { layout };
    } catch (e) {
      return { issue: (e as Error).message };
    }
  }, [rooms, review, anchor, reference]);
  const layout = result.layout;
  async function load(file?: File) {
    if (!file) return;
    controller.current?.abort();
    const job = new AbortController();
    controller.current = job;
    setError('');
    setBusy('正在讀取影片…');
    try {
      const data = await extractFrames(file, job.signal, (n) => setBusy('正在擷取畫面 ' + n + '%'));
      if (job.signal.aborted) return;
      setZoom(null);
      setFrames(data);
      setExcluded(new Set());
      setRooms([]);
      setIndex(0);
      setReference('');
      setAnchor('0-width');
      setConfirmed(false);
    } catch (e) {
      if (!job.signal.aborted) setError((e as Error).message);
    } finally {
      if (!job.signal.aborted) setBusy('');
    }
  }
  async function begin(ai: boolean) {
    setError('');
    if (!chosen.length) return;
    setBusy('正在比對房間、門窗和行走順序…');
    const signal = controller.current?.signal;
    try {
      const data = ai ? await proposeVideoRooms(chosen) : [blankRoom(0)];
      if (signal?.aborted) return;
      setRooms(data.map((r) => ({ ...r, frame: frames.indexOf(chosen[(r.frame ?? 1) - 1]) })));
      setIndex(0);
      setReference('');
      setAnchor('0-width');
      setReview(true);
      setAiDraft(ai);
    } catch (e) {
      if (!signal?.aborted)
        setError(
          (e as Error).message.startsWith('Gemini')
            ? 'Gemini 無法完成辨識，請核對模型或金鑰，也可改用手動標記。'
            : /^(第 |窗戶|未取得)/.test((e as Error).message)
              ? (e as Error).message
              : '無法連線或讀取 AI 回覆，請核對金鑰與網路，或改用手動標記。',
        );
    } finally {
      if (!signal?.aborted) setBusy('');
    }
  }
  async function finish(download: boolean) {
    if (!layout) return;
    setBusy('正在建立平面圖…');
    setError('');
    try {
      const file = await createSampleApartmentFloorPlanFile(layout);
      if (controller.current?.signal.aborted) return;
      if (!download) {
        apply(layout, file, height);
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch {
      setError('無法建立圖檔，請縮小格局後再試。');
    } finally {
      setBusy('');
    }
  }
  function toggleFrame(i: number) {
    const next = new Set(excluded);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    setExcluded(next);
  }
  const isTouchDevice =
    typeof window !== 'undefined' &&
    (window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768);
  const fileInput = (capture: boolean, isPrimary: boolean) => (
    <label className={`cursor-pointer ${isPrimary ? primary : button}`}>
      {capture ? <Camera size={17} /> : <Upload size={17} />}
      {capture ? '拍攝影片' : '選擇影片'}
      <input
        className="sr-only"
        type="file"
        accept="video/*"
        capture={capture ? 'environment' : undefined}
        disabled={!!busy}
        onChange={(e) => {
          void load(e.currentTarget.files?.[0]);
          e.currentTarget.value = '';
        }}
      />
    </label>
  );
  const frame = frames[room?.frame ?? 0];
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="影片建立格局"
      className="fixed inset-0 z-[250] flex items-center justify-center bg-black/85 sm:p-4"
    >
      <div className="flex max-h-full w-full max-w-4xl flex-col overflow-hidden border border-white/10 bg-[#151517] text-sm text-neutral-200 shadow-2xl sm:rounded-2xl">
        <header className="flex items-center justify-between border-b border-white/10 p-4">
          <div className="flex items-center gap-2">
            {frames.length > 0 && (
              <button
                className="rounded-lg p-2 hover:bg-white/10"
                aria-label="上一步"
                disabled={!!busy}
                onClick={() => {
                  setError('');
                  if (review) setReview(false);
                  else {
                    setFrames([]);
                    setRooms([]);
                  }
                }}
              >
                <ArrowLeft size={17} />
              </button>
            )}
            <Film size={18} className="text-[#96a585]" />
            <strong className="text-[#f4f1ea]">影片建立格局</strong>
            <span className="text-xs text-neutral-400">
              {review ? '3 / 3 核對平面圖' : frames.length ? '2 / 3 挑選畫面' : '1 / 3 拍攝'}
            </span>
          </div>
          <button aria-label="關閉影片建模" onClick={close} className="rounded-lg p-2 hover:bg-white/10">
            <X size={19} />
          </button>
        </header>
        {zoom !== null && !review && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/95 p-4">
            <img
              className="max-h-[76dvh] max-w-full rounded-xl object-contain"
              alt="放大檢視畫面"
              src={frames[zoom].src}
            />
            <div className="flex items-center gap-2">
              <span>{time(frames[zoom].seconds)}</span>
              <button className={button} onClick={() => toggleFrame(zoom)}>
                {excluded.has(zoom) ? '加入選取' : '取消選取'}
              </button>
              <button className={primary} onClick={() => setZoom(null)}>
                完成
              </button>
            </div>
          </div>
        )}
        <div ref={scroll} className="min-h-0 overflow-y-auto p-4 md:p-6">
          {!frames.length ? (
            <div className="mx-auto max-w-xl space-y-5 py-4">
              <h2 className="text-xl font-bold text-[#f4f1ea]">從入口開始，慢慢走過每個房間</h2>
              <svg
                viewBox="0 0 450 142"
                className="w-full rounded-xl bg-[#1c1c1f]"
                aria-label="拍攝路線示意"
              >
                <path
                  d="M85 122H38V20H243V122H132M243 90H413V20H243M243 20V43M243 82V122"
                  fill="none"
                  stroke="#a3a3a3"
                  strokeWidth="4"
                />
                <path d="M243 43V82" stroke="#1c1c1f" strokeWidth="6" />
                <path
                  d="M108 133V70Q108 51 128 51H171Q188 51 188 65H332"
                  fill="none"
                  stroke="#96a585"
                  strokeWidth="3"
                  strokeDasharray="6 5"
                />
                {[
                  [108, 112],
                  [169, 51],
                  [330, 65],
                ].map(([x, y], i) => (
                  <g key={i}>
                    <circle cx={x} cy={y} r="12" fill="#46563b" />
                    <text x={x} y={y + 4} fill="#f4f1ea" textAnchor="middle" fontSize="13">
                      {i + 1}
                    </text>
                  </g>
                ))}
              </svg>
              <ol className="list-decimal space-y-2 pl-5 leading-relaxed">
                <li>用 1× 鏡頭，保持手機平穩，先拍到大門和地板。</li>
                <li>每間房慢慢轉一圈，拍清楚牆角、門窗與地板交界。</li>
                <li>穿過房門時保持錄影。記下一段牆的實際長度，方便校正。</li>
              </ol>
              <div className="flex flex-wrap gap-3">
                {isTouchDevice ? (
                  <>
                    {fileInput(true, true)}
                    {fileInput(false, false)}
                  </>
                ) : (
                  <>
                    {fileInput(false, true)}
                    {fileInput(true, false)}
                  </>
                )}
              </div>
              <p className="text-xs leading-relaxed text-neutral-400">
                最長 3 分鐘、512
                MB。先在裝置上擷取畫面，原始影片與聲音不會上傳。桌機可直接選擇手機錄好的影片。
              </p>
            </div>
          ) : !review ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <b>
                  已選 {chosen.length} / {frames.length} 張
                </b>
                <button
                  disabled={!!busy}
                  className="text-[#d5e0c8] hover:text-[#f4f1ea]"
                  onClick={() => setExcluded(new Set(excluded.size ? [] : frames.map((_, i) => i)))}
                >
                  {excluded.size ? '全選' : '全部取消'}
                </button>
              </div>
              <p className="text-xs text-neutral-300">
                保留不同房間、出入口與牆角，取消勾選模糊或含私人物品的畫面。
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {frames.map((f, i) => (
                  <div className="relative" key={i}>
                    <button
                      aria-pressed={!excluded.has(i)}
                      disabled={!!busy}
                      aria-label={'畫面 ' + (i + 1)}
                      onClick={() => toggleFrame(i)}
                      className={
                        'relative block w-full overflow-hidden rounded-xl border-2 ' +
                        (excluded.has(i) ? 'border-white/10 opacity-45' : 'border-[#96a585]')
                      }
                    >
                      <img
                        alt=""
                        src={f.src}
                        className={
                          f.height > f.width
                            ? 'aspect-square w-full bg-black object-contain'
                            : 'aspect-video w-full bg-black object-contain'
                        }
                      />
                      <span className="absolute bottom-1 left-1 rounded bg-black/85 px-1 text-xs">
                        {time(f.seconds)}
                      </span>
                      {!excluded.has(i) && (
                        <Check
                          size={20}
                          className="absolute right-1 top-1 rounded-full bg-[#687a59] p-0.5 text-[#f4f1ea]"
                        />
                      )}
                    </button>
                    <button
                      className="absolute bottom-1 right-1 rounded-lg bg-black/80 p-2"
                      disabled={!!busy}
                      aria-label={'放大畫面 ' + (i + 1)}
                      onClick={() => setZoom(i)}
                    >
                      <Maximize2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-white/10 bg-[#1c1c1f] p-3 text-xs leading-relaxed">
                <p>
                  AI 會把所選 {chosen.length} 張畫面傳給 Google Gemini（{selectedModel()}
                  ），可能產生費用。請勿傳送私密畫面。
                </p>
                <p className="mt-1 text-neutral-300">
                  手動標記全程在本機進行。兩種方式都需核對房間連接與尺寸。
                </p>
              </div>
            </div>
          ) : (
            <div className="grid gap-5 md:grid-cols-2">
              <div className="space-y-3 md:sticky md:top-0 md:self-start">
                {layout ? (
                  <>
                    <Diagram layout={layout} index={index} select={setIndex} />
                    <div className="flex flex-wrap gap-3 text-xs">
                      <span className="text-[#b8c9a5]">━ 門</span>
                      <span className="text-sky-300">━ 窗</span>
                      <span>{reference ? '比例已校正' : '估算尺寸'} · 公分</span>
                      <span>約 {layout.rooms.reduce((n, r) => n + (r.areaSqM ?? 0), 0).toFixed(1)} m²</span>
                    </div>
                    {layout.issues
                      .filter((issue) => issue.targetType === 'opening')
                      .map((issue) => (
                        <p key={issue.id} className="text-xs text-[#e5ad60]">
                          {issue.detail}
                        </p>
                      ))}
                  </>
                ) : (
                  <p className="rounded-xl bg-[#e5ad60]/15 p-3 text-[#f0cb8b]" role="alert">
                    {result.issue}
                  </p>
                )}
                <div className="space-y-2 rounded-xl border border-white/10 bg-[#1c1c1f] p-3 text-xs">
                  <b>用一段實測長度校正全圖</b>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      aria-label="校正基準"
                      className={field}
                      value={anchor}
                      onChange={(e) => {
                        setAnchor(e.target.value);
                        setReference('');
                      }}
                    >
                      {rooms.map((_, i) =>
                        ['width', 'depth'].map((axis) => (
                          <option value={i + '-' + axis} key={i + axis}>
                            房間 {i + 1} · {axis === 'width' ? '寬' : '深'}
                          </option>
                        )),
                      )}
                    </select>
                    <input
                      aria-label="實測長度（公分）"
                      type="number"
                      min={1}
                      className={field}
                      placeholder="實測 cm（選填）"
                      value={reference}
                      onChange={(e) => setReference(e.target.value)}
                    />
                  </div>
                  <p className="text-neutral-300">
                    輸入後依同一比例縮放所有房間和開口。牆高另計。影片草稿僅供規劃，施工前請逐一實測。
                  </p>
                </div>
                <NumberField label="牆高（公分）" min={200} max={450} value={height} change={setHeight} />
                {!(height >= 200 && height <= 450) && (
                  <p className="text-xs text-[#e5ad60]">牆高須為 200 至 450 公分。</p>
                )}
              </div>
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  {rooms.map((_, i) => (
                    <button
                      key={i}
                      aria-pressed={index === i}
                      className={
                        'rounded-lg border px-2 py-2 ' +
                        (index === i
                          ? 'border-[#96a585] bg-[#96a585]/20 text-[#f4f1ea]'
                          : 'border-white/10 text-neutral-300 hover:bg-white/[0.06]')
                      }
                      onClick={() => setIndex(i)}
                    >
                      房間 {i + 1}
                    </button>
                  ))}
                  {rooms.length < roomLimit && (
                    <button
                      className="inline-flex items-center gap-1 text-[#d5e0c8] hover:text-[#f4f1ea]"
                      onClick={() => {
                        setRooms([...rooms, { ...blankRoom(rooms.length), frame: room.frame }]);
                        setIndex(rooms.length);
                      }}
                    >
                      <Plus size={15} />
                      新增房間
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label>
                    房間用途
                    <select
                      className={field}
                      value={room.use}
                      onChange={(e) => update({ use: e.target.value as VideoRoom['use'] })}
                    >
                      <option value="unknown">未指定</option>
                      {Object.entries(uses).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v[0]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    對照畫面
                    <select
                      className={field}
                      value={room.frame}
                      onChange={(e) => update({ frame: Number(e.target.value) })}
                    >
                      {frames.map((f, i) => (
                        <option value={i} key={i}>
                          {time(f.seconds)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <img
                  className="h-36 w-full rounded-xl bg-black object-contain"
                  alt="房間對照畫面"
                  src={frame.src}
                />
                <p className="text-neutral-300">
                  {aiDraft ? 'AI 推估，請逐間核對' : '初始尺寸為範例，請依畫面或實測修改'} ·
                  以下為校正前公分數
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <NumberField
                    label="房間寬度"
                    value={room.width}
                    min={100}
                    change={(width) => update({ width })}
                  />
                  <NumberField
                    label="房間深度"
                    value={room.depth}
                    min={100}
                    change={(depth) => update({ depth })}
                  />
                </div>
                <FrameMeasure
                  key={index + '-' + room.frame}
                  frame={frame}
                  room={room}
                  apply={(depth) => update({ depth })}
                />
                <div className="grid grid-cols-2 gap-2">
                  {index > 0 && (
                    <label>
                      連接房間
                      <select
                        className={field}
                        value={room.parent}
                        onChange={(e) => update({ parent: Number(e.target.value) })}
                      >
                        {rooms.slice(0, index).map((_, i) => (
                          <option key={i} value={i}>
                            房間 {i + 1}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    {index ? '位於相鄰房間的' : '大門方向'}
                    <select
                      className={field}
                      value={room.side}
                      onChange={(e) => update({ side: e.target.value as Side })}
                    >
                      {sideOptions}
                    </select>
                  </label>
                  {index > 0 && (
                    <NumberField
                      label={
                        room.side === 'top' || room.side === 'bottom'
                          ? '向右偏移（負值向左）'
                          : '向下偏移（負值向上）'
                      }
                      value={room.offset}
                      min={-1600}
                      change={(offset) => update({ offset })}
                    />
                  )}
                  <NumberField
                    label={index ? '連通門寬' : '大門寬（0 表示無）'}
                    value={room.doorWidth}
                    min={index ? 55 : 0}
                    max={240}
                    change={(doorWidth) => update({ doorWidth })}
                  />
                  <NumberField
                    label="門位置（左或上起 %）"
                    value={room.doorAt}
                    max={100}
                    change={(doorAt) => update({ doorAt })}
                  />
                </div>
                {room.windows.map((w, j) => {
                  const edit = (patch: Partial<typeof w>) =>
                    update({ windows: room.windows.map((v, k) => (j === k ? { ...v, ...patch } : v)) });
                  return (
                    <div className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-1" key={j}>
                      <label>
                        窗戶
                        <select
                          className={field}
                          value={w.side}
                          onChange={(e) => edit({ side: e.target.value as Side })}
                        >
                          {sideOptions}
                        </select>
                      </label>
                      <NumberField
                        label="窗寬"
                        min={35}
                        max={480}
                        value={w.width}
                        change={(width) => edit({ width })}
                      />
                      <NumberField label="位置 %" max={100} value={w.at} change={(at) => edit({ at })} />
                      <button
                        aria-label="移除窗戶"
                        className={button}
                        onClick={() => update({ windows: room.windows.filter((_, k) => j !== k) })}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  );
                })}
                <div className="flex justify-between">
                  <button
                    className="py-1 text-[#d5e0c8] hover:text-[#f4f1ea]"
                    disabled={room.windows.length >= 6}
                    onClick={() =>
                      update({ windows: [...room.windows, { side: 'top', width: 120, at: 50 }] })
                    }
                  >
                    ＋ 新增窗戶
                  </button>
                  {index > 0 && index === rooms.length - 1 && (
                    <button
                      className="py-1 text-red-200"
                      onClick={() => {
                        setRooms(rooms.slice(0, -1));
                        setIndex(index - 1);
                        if (anchor.startsWith(index + '-')) {
                          setAnchor('0-width');
                          setReference('');
                        }
                      }}
                    >
                      移除最後房間
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
        <footer className="space-y-2 border-t border-white/10 p-4">
          {error && (
            <p role="alert" className="text-xs text-[#e5ad60]">
              {error}
            </p>
          )}
          {busy ? (
            <p role="status" className="flex items-center gap-2 text-[#d5e0c8]">
              <LoaderCircle size={16} className="animate-spin" />
              {busy}
            </p>
          ) : review ? (
            <>
              {existing && (
                <label className="flex items-center gap-2 text-xs text-amber-200">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  確認以新格局取代目前平面圖、家具和匯入模型
                </label>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                <button className={button} disabled={!layout} onClick={() => finish(true)}>
                  下載平面圖
                </button>
                <button
                  className={primary}
                  disabled={!layout || !(height >= 200 && height <= 450) || (existing && !confirmed)}
                  onClick={() => finish(false)}
                >
                  建立 3D 模型
                </button>
              </div>
            </>
          ) : frames.length > 0 ? (
            <div className="flex flex-wrap justify-end gap-2">
              {rooms.length > 0 && (
                <button
                  className={button}
                  onClick={() => {
                    setError('');
                    setReview(true);
                  }}
                >
                  繼續編輯草稿
                </button>
              )}
              <button className={button} disabled={!chosen.length} onClick={() => begin(false)}>
                手動標記格局
              </button>
              {hasAI() ? (
                <button className={primary} disabled={chosen.length < 2} onClick={() => begin(true)}>
                  <Sparkles size={16} />
                  傳送 {chosen.length} 張給 Gemini
                </button>
              ) : (
                <button className={primary} onClick={settings}>
                  設定 Gemini 金鑰
                </button>
              )}
            </div>
          ) : (
            <p className="text-xs text-neutral-400">若室內光線不足或房間被遮擋，請補拍後再建立格局。</p>
          )}
        </footer>
      </div>
    </div>
  );
}
