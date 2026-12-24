import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Image,
  SplitSquareHorizontal,
  X,
} from 'lucide-react';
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
  const width = Math.max(...ratios) * 100;
  const ready = ratios.every(Boolean);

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
          <img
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
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    value={index}
                    onChange={(e) => setIndex(Number(e.target.value))}
                  >
                    {sources.map((item, i) => (
                      <option key={i} value={i}>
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
