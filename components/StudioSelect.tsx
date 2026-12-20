import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface StudioSelectOption<T extends string> {
  value: T;
  label: string;
}

interface StudioSelectProps<T extends string> {
  ariaLabel: string;
  value: T;
  options: StudioSelectOption<T>[];
  onChange: (value: T) => void;
  className?: string;
}

/**
 * Custom dark architectural dropdown that stays anchored beneath its trigger.
 * Avoids the macOS Chrome native <select> popup positioning bug inside
 * scrolling sidebars adjacent to WebGL canvases.
 */
export function StudioSelect<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
  className = '',
}: StudioSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const toggleOpen = () => {
    setOpen((prev) => {
      if (!prev && rootRef.current) {
        const rect = rootRef.current.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom;
        const spaceAbove = rect.top;
        setOpenUpward(spaceBelow < 260 && spaceAbove > spaceBelow);
      }
      return !prev;
    });
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const active = options.find((o) => o.value === value) ?? options[0];

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggleOpen}
        className="flex w-full items-center justify-between gap-1.5 rounded-xl bg-white/[0.05] pl-3 pr-2.5 py-2 text-left text-[0.8125rem] font-medium text-[#f4f1ea] outline-none transition-colors hover:bg-white/[0.08] focus-visible:ring-1 focus-visible:ring-[#96a585] cursor-pointer"
      >
        <span className="min-w-0 truncate">{active?.label ?? value}</span>
        <ChevronDown
          size={13}
          className={`flex-shrink-0 text-neutral-400 transition-transform ${open ? 'rotate-180 text-[#f4f1ea]' : ''}`}
        />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-label={ariaLabel}
          className={`absolute left-0 z-50 max-h-64 min-w-full overflow-y-auto rounded-xl border border-white/10 bg-[#1c1c1f] p-1 shadow-2xl ring-1 ring-black/40 ${
            openUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          }`}
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <li key={opt.value} role="option" aria-selected={isSelected}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                    isSelected
                      ? 'bg-[#96a585]/20 font-semibold text-[#f4f1ea]'
                      : 'text-neutral-300 hover:bg-white/[0.07] hover:text-[#f4f1ea]'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check size={12} className="flex-shrink-0 text-[#96a585]" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
