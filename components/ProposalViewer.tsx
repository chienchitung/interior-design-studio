import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Image,
  ScanLine,
  LoaderCircle,
  SplitSquareHorizontal,
  X,
} from 'lucide-react';
import { usePhotoAlignment } from './usePhotoAlignment';
import { alignmentCrop, type AlignmentCrop, type PhotoTransform } from '../services/photoAlignment';
import type { ComparisonSource } from '../services/proposalComparison';

interface Props {
  image: string;
  label: string;
  sources: ComparisonSource[];
  compare: boolean;
  onClose: () => void;
  onDownload: () => void;
}

const control =
  'inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full bg-black/70 text-sm font-medium text-white shadow-md ring-1 ring-white/15 backdrop-blur-md transition-colors hover:bg-black/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white';
const badge =
  'absolute top-[max(5rem,calc(env(safe-area-inset-top)+4.75rem))] max-w-[45%] truncate rounded-full bg-black/70 px-3 py-1.5 text-sm font-medium text-white shadow-sm backdrop-blur-md';

// Express the transform in the shared crop, independent of viewport size.
// The original stays fixed; only the design is rotated and uniformly scaled.
function fitLayer(crop: AlignmentCrop, ratio: number, transform?: PhotoTransform): React.CSSProperties {
  const { x, y, angle, scale } = transform ?? { x: 0, y: 0, angle: 0, scale: 1 };
  return {
    position: 'absolute',
    maxWidth: 'none',
    left: ((x - crop.left) / crop.width) * 100 + '%',
    top: ((y - crop.top) / crop.height) * 100 + '%',
    width: ((Math.min(1, ratio) * scale) / crop.width) * 100 + '%',
    height: ((Math.min(1, 1 / ratio) * scale) / crop.height) * 100 + '%',
    transform: `translate(-50%, -50%) rotate(${angle}rad)`,
  };
}

function Divider({
  source,
  after,
  afterLabel,
}: {
  source: ComparisonSource;
  after: string;
  afterLabel: string;
}) {
  const { image, label: beforeLabel } = source;
  const [before, setBefore] = useState(typeof image === 'string' ? image : '');
  useEffect(() => {
    if (typeof image === 'string') return;
    const url = URL.createObjectURL(image);
    setBefore(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);
  const [position, setPosition] = useState(50);
  const [ratios, setRatios] = useState([0, 0]);
  const [failed, setFailed] = useState(false);
  const pointer = useRef<number | null>(null);
  const ready = ratios.every(Boolean);
  const isPhoto = source.kind === 'photo';
  const { original, proposal, result } = usePhotoAlignment(isPhoto && ready && !failed);
  const [enabled, setEnabled] = useState(true);
  const transform = result.status === 'aligned' ? result.transform : undefined;
  const overlap = transform && alignmentCrop(ratios[1], ratios[0], transform);
  const crop = enabled && overlap;
  const width = (crop ? crop.width / crop.height : Math.max(...ratios)) * 100;

  function move(e: React.PointerEvent<HTMLDivElement>) {
    if (pointer.current !== e.pointerId) return;
    const bounds = e.currentTarget.getBoundingClientRect();
    if (bounds.width)
      setPosition(Math.max(0, Math.min(100, ((e.clientX - bounds.left) / bounds.width) * 100)));
  }
  if (!before) return null;
  if (failed)
    return (
      <p role="alert" className="px-6 text-center">
        無法載入對比圖片，請切換其他來源或返回單張檢視。
      </p>
    );
  return (
    <>
      <div
        role="slider"
        tabIndex={0}
        aria-label="拖曳比較原圖與風格提案"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(position)}
        aria-valuetext={`${beforeLabel} ${Math.round(position)}%，${afterLabel} ${100 - Math.round(position)}%`}
        className="relative h-full max-w-full cursor-ew-resize touch-none select-none overflow-hidden outline-none group"
        style={{ width: ready ? `${width}dvh` : '100%' }}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          e.currentTarget.focus({ preventScroll: true });
          e.currentTarget.setPointerCapture(e.pointerId);
          pointer.current = e.pointerId;
          move(e);
        }}
        onPointerMove={move}
        onPointerUp={(e) => {
          move(e);
          if (pointer.current === e.pointerId) pointer.current = null;
        }}
        onPointerCancel={() => {
          pointer.current = null;
        }}
        onLostPointerCapture={(e) => {
          if (pointer.current === e.pointerId) pointer.current = null;
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 10 : 1;
          const keys: Record<string, number> = {
            ArrowLeft: -step,
            ArrowDown: -step,
            ArrowRight: step,
            ArrowUp: step,
            PageDown: -10,
            PageUp: 10,
            Home: -100,
            End: 100,
          };
          if (!Object.hasOwn(keys, e.key)) return;
          e.preventDefault();
          setPosition((value) => Math.max(0, Math.min(100, value + keys[e.key])));
        }}
      >
        {/* Clip two complete, opaque layers. Resizing either image as the thumb
          moves would break alignment and expose the other photo in the margins. */}
        {[after, before].map((src, i) => (
          <div
            key={i}
            className="pointer-events-none absolute inset-0 bg-[#22211f]"
            style={{ clipPath: i ? `inset(0 ${100 - position}% 0 0)` : undefined }}
          >
            <div
              className="absolute left-0 top-1/2 w-full -translate-y-1/2 overflow-hidden"
              style={crop ? { aspectRatio: crop.width / crop.height } : { height: '100%' }}
            >
              <img
                ref={i ? original : proposal}
                style={crop ? fitLayer(crop, ratios[i], i ? undefined : transform) : undefined}
                src={src}
                alt={i ? beforeLabel : afterLabel}
                draggable={false}
                className="h-full w-full object-contain"
                onError={() => setFailed(true)}
                onLoad={({ currentTarget: img }) => {
                  const ratio = img.naturalWidth / img.naturalHeight;
                  setRatios((old) => old.map((v, j) => (i === j ? ratio : v)));
                }}
              />
            </div>
          </div>
        ))}
        {ready && (
          <>
            <div
              className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_5px_#0009]"
              style={{ left: position + '%' }}
            />
            <div
              className="pointer-events-none absolute top-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[#faf9f6] text-[#171715] shadow-[0_2px_14px_#0005] group-focus-visible:ring-4 group-focus-visible:ring-[#96a585]"
              style={{ left: `clamp(22px, ${position}%, 100% - 22px)` }}
            >
              <ChevronLeft size={19} />
              <ChevronRight size={19} />
            </div>
          </>
        )}
      </div>
      {isPhoto && (
        <div
          className="absolute bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 whitespace-nowrap"
          aria-live="polite"
        >
          {overlap ? (
            <button
              type="button"
              aria-pressed={enabled}
              aria-label="自動對齊"
              title={enabled ? '顯示兩張完整圖片' : '僅在對比時顯示對齊後的重疊範圍'}
              className={control + ' px-4'}
              onClick={() => setEnabled((value) => !value)}
            >
              <ScanLine size={17} className={enabled ? 'text-[#d5e2c8]' : ''} />
              自動對齊
              <span
                className={
                  'flex h-5 w-9 items-center rounded-full p-0.5 ' +
                  (enabled ? 'bg-[#bdd0a8]' : 'bg-neutral-600')
                }
                aria-hidden="true"
              >
                <span
                  className={
                    'block h-4 w-4 rounded-full transition-transform ' +
                    (enabled ? 'translate-x-4 bg-[#191e16]' : 'bg-white')
                  }
                />
              </span>
            </button>
          ) : (
            <span className="pointer-events-none inline-flex items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-xs text-white backdrop-blur-md">
              {result.status === 'pending' && <LoaderCircle size={14} className="animate-spin" />}
              {result.status === 'pending'
                ? '正在對齊畫面…'
                : result.status === 'unchanged'
                  ? '畫面已吻合，保留原圖'
                  : result.status === 'unavailable'
                    ? '無法對齊，保留原圖'
                    : '共同特徵不足，保留原圖'}
            </span>
          )}
        </div>
      )}
    </>
  );
}

export function ProposalViewer({ image, label, sources, compare, onClose, onDownload }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [split, setSplit] = useState(compare);
  const [index, setIndex] = useState(0);
  const source = sources[index];
  const showing = split && !!source;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label="風格提案檢視器"
      onCancel={onClose}
      className="fixed inset-0 m-0 h-[100dvh] max-h-none w-full max-w-none overflow-hidden border-0 bg-[#22211f] p-0 text-[#f4f1ea] backdrop:bg-black"
    >
      <div className="relative flex h-full w-full items-center justify-center">
        {showing ? (
          <Divider key={index} source={source} after={image} afterLabel={label} />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-black/80" onClick={onClose}>
            <img
              src={image}
              alt={label}
              className="max-h-full max-w-full object-contain"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        )}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/35 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 top-[max(1rem,env(safe-area-inset-top))] flex items-center justify-between gap-3 px-4">
          <button
            type="button"
            className={control + ' pointer-events-auto'}
            onClick={onClose}
            aria-label="關閉檢視"
          >
            <X size={21} />
          </button>
          {sources.length > 0 && (
            <button
              type="button"
              className={control + ' pointer-events-auto px-4'}
              onClick={() => setSplit((v) => !v)}
            >
              {showing ? <Image size={16} /> : <SplitSquareHorizontal size={16} />}
              {showing ? '單張檢視' : '前後對比'}
            </button>
          )}
          <button
            type="button"
            className={control + ' pointer-events-auto'}
            onClick={onDownload}
            title="下載目前提案"
            aria-label="下載目前提案"
          >
            <Download size={19} />
          </button>
        </div>
        {showing && (
          <>
            <div
              className={
                badge +
                ' left-4 ' +
                (sources.length > 1
                  ? 'pr-8 focus-within:ring-2 focus-within:ring-white'
                  : 'pointer-events-none')
              }
            >
              {source.label}
              {sources.length > 1 && (
                <>
                  <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2" size={16} />
                  <select
                    aria-label="選擇對比來源"
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0 [color-scheme:dark]"
                    value={index}
                    onChange={(e) => setIndex(Number(e.target.value))}
                  >
                    {sources.map((item, i) => (
                      <option key={i} value={i} className="bg-[#1c1c1f] text-[#f4f1ea]">
                        {item.label}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
            <span className={badge + ' pointer-events-none right-4'}>{label}</span>
          </>
        )}
      </div>
    </dialog>
  );
}
