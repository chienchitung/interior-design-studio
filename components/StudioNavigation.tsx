import React, { useEffect, useRef } from 'react';
import { Armchair, Calculator, Eye, Paintbrush, Scan } from 'lucide-react';
import { createPortal } from 'react-dom';

export type StudioMenu = 'space' | 'design' | 'preview';
export type StudioControls = {
  host: HTMLElement | null;
  furnitureOpen: boolean;
  toggleFurniture: () => void;
  edit: () => void;
  design: () => void;
  reselect?: () => void;
  changeSource: () => void;
  dimensions: React.ReactNode;
  reset: React.ReactNode;
};

type Props = {
  controls: StudioControls;
  menu: StudioMenu | null;
  setMenu: (menu: StudioMenu | null) => void;
  budget: () => void;
  children: React.ReactNode;
};

const actions = [
  ['space', '空間', Scan],
  ['furniture', '家具', Armchair],
  ['design', '設計', Paintbrush],
  ['preview', '預覽', Eye],
  ['budget', '預算', Calculator],
] as const;

export function StudioNavigation({ controls, menu, setMenu, budget, children }: Props) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: Event) => {
      if (!nav.current?.contains(event.target as Node)) setMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      nav.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
      setMenu(null);
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [menu, setMenu]);
  if (!controls.host) return null;
  return createPortal(
    <nav ref={nav} aria-label="3D 工作區" className="flex flex-1 items-center sm:gap-1">
      {actions.map(([key, label, Icon]) => {
        const active = key === menu || (key === 'furniture' && controls.furnitureOpen);
        const expandable = key !== 'furniture' && key !== 'budget';
        return (
          <button
            key={key}
            type="button"
            aria-expanded={expandable ? active : undefined}
            aria-pressed={key === 'furniture' ? active : undefined}
            onClick={() => {
              if (key === 'furniture' || key === 'budget') {
                setMenu(null);
                if (key === 'furniture') controls.toggleFurniture();
                else budget();
              } else setMenu(active ? null : key);
            }}
            className={
              'flex flex-1 flex-col items-center justify-center gap-1 rounded-xl py-2 text-xs font-medium transition-colors sm:flex-none sm:flex-row sm:gap-2 sm:px-4 sm:py-2.5 sm:text-sm ' +
              (active ? 'bg-teal-100 text-teal-950' : 'text-neutral-200 hover:bg-white/10 hover:text-white')
            }
          >
            <Icon size={16} aria-hidden />
            {label}
          </button>
        );
      })}
      {menu && (
        <div
          className={
            'absolute top-full z-40 mt-2 max-h-[min(62dvh,36rem)] w-80 max-w-full overflow-y-auto overscroll-contain rounded-2xl border border-white/15 bg-[#191a1e] p-3.5 text-left text-xs text-neutral-100 shadow-2xl ' +
            (menu === 'space'
              ? 'left-0'
              : menu === 'preview'
                ? 'right-0 sm:left-48 sm:right-auto'
                : 'left-1/2 -translate-x-1/2 sm:left-32 sm:translate-x-0')
          }
        >
          {children}
        </div>
      )}
    </nav>,
    controls.host,
  );
}
