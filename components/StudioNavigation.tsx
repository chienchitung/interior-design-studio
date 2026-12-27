import React, { useEffect, useRef } from 'react';
import {
  Armchair,
  Calculator,
  ChevronDown,
  Download,
  Eye,
  Home,
  Layers,
  Paintbrush,
  Scan,
  Sparkles,
} from 'lucide-react';
import { createPortal } from 'react-dom';

export type StudioMenu = 'home' | 'materials' | 'export';

export type StudioControls = {
  host: HTMLElement | null;
  railHost: HTMLElement | null;
  bottomHost: HTMLElement | null;
  furnitureOpen: boolean;
  toggleFurniture: () => void;
  openFurniture: () => void;
  edit: () => void;
  design: () => void;
  reselect?: () => void;
  uploadFloorPlan: () => void;
  changeSource: () => void;
  dimensions: React.ReactNode;
  reset: React.ReactNode;
};

type Props = {
  controls: StudioControls;
  projectName: string;
  menu: StudioMenu | null;
  setMenu: (menu: StudioMenu | null) => void;
  cameraView: 'perspective' | 'top' | 'front';
  onCameraViewChange: (view: 'perspective' | 'top' | 'front') => void;
  lowWalls: boolean;
  onToggleLowWalls: () => void;
  canWalk: boolean;
  onWalk: () => void;
  budget: () => void;
  homeMenuContent: React.ReactNode;
  exportMenuContent: React.ReactNode;
  bottomBarContent: React.ReactNode;
};

const RAIL_ACTIONS = [
  ['layout', '格局', Scan],
  ['furniture', '家具', Armchair],
  ['materials', '材質', Paintbrush],
  ['design', 'AI 設計', Sparkles],
  ['budget', '預算', Calculator],
] as const;

export function StudioNavigation({
  controls,
  projectName,
  menu,
  setMenu,
  cameraView,
  onCameraViewChange,
  lowWalls,
  onToggleLowWalls,
  canWalk,
  onWalk,
  budget,
  homeMenuContent,
  exportMenuContent,
  bottomBarContent,
}: Props) {
  const topRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: Event) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (topRef.current?.contains(target) || railRef.current?.contains(target)) return;
      // Keep docked materials panel open when interacting with its own controls inside the viewer
      if (menu === 'materials' && (target as HTMLElement).closest?.('[data-studio-materials-panel="true"]')) {
        return;
      }
      setMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setMenu(null);
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('keydown', escape);
    };
  }, [menu, setMenu]);

  const cleanName = projectName.replace(/\.[^.]+$/, '') || '我的住宅';

  return (
    <>
      {/* 1. Top Single-Row 3D Toolbar (Left: Project Menu | Center: Views + Hero Walkthrough | Right: Export) */}
      {controls.host &&
        createPortal(
          <div ref={topRef} className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-1.5 sm:gap-2">
            {/* Left: Project / Space Dropdown */}
            <div className="order-1 relative flex min-w-0 items-center">
              <button
                type="button"
                aria-expanded={menu === 'home'}
                onClick={() => setMenu(menu === 'home' ? null : 'home')}
                className={`flex max-w-[148px] sm:max-w-[220px] items-center gap-1.5 rounded-full px-2.5 sm:px-3 py-1 sm:py-1.5 text-xs font-semibold transition-colors ${
                  menu === 'home'
                    ? 'bg-primary text-on-primary shadow-sm'
                    : 'bg-tint/[0.05] text-ink hover:bg-tint/[0.1]'
                }`}
                title={`${cleanName} — 調整格局、上傳平面圖、更換來源或匯入 GLB`}
              >
                <Home size={13} className="flex-shrink-0 text-accent" />
                <span className="truncate">{cleanName}</span>
                <ChevronDown
                  size={13}
                  className={`flex-shrink-0 transition-transform ${menu === 'home' ? 'rotate-180 text-on-primary' : 'text-muted'}`}
                />
              </button>
              {menu === 'home' && (
                <div className="absolute left-0 top-full z-40 mt-2 max-h-[min(70dvh,34rem)] w-[min(calc(100vw-24px),18rem)] overflow-y-auto overscroll-contain rounded-2xl border border-line bg-panel p-3.5 text-left text-xs text-ink shadow-2xl">
                  {homeMenuContent}
                </div>
              )}
            </div>

            {/* Center: Direct 1-Click Camera Views + Low Walls + Hero Walkthrough */}
            <div className="order-3 sm:order-2 flex w-full sm:w-auto items-center justify-between sm:justify-center gap-1 sm:gap-1.5">
              <div
                className="flex items-center gap-0.5 rounded-full bg-tint/[0.05] p-0.5"
                role="group"
                aria-label="視角切換"
              >
                {(
                  [
                    { key: 'perspective' as const, label: '3D 透視' },
                    { key: 'top' as const, label: '俯視' },
                    { key: 'front' as const, label: '正面' },
                  ] as const
                ).map((view) => (
                  <button
                    type="button"
                    key={view.key}
                    aria-pressed={cameraView === view.key}
                    onClick={() => onCameraViewChange(view.key)}
                    className={`whitespace-nowrap rounded-full px-2 sm:px-3 py-1 text-[11px] sm:text-xs font-semibold transition-all ${
                      cameraView === view.key
                        ? 'bg-primary text-on-primary shadow-sm'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {view.label}
                  </button>
                ))}
              </div>

              {cameraView !== 'top' && (
                <button
                  type="button"
                  aria-pressed={lowWalls}
                  onClick={onToggleLowWalls}
                  title={lowWalls ? '目前為低牆透視（點擊恢復完整牆高）' : '降低牆面高度以減少遮擋'}
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 sm:px-2.5 py-1 sm:py-1.5 text-xs font-medium transition-colors ${
                    lowWalls
                      ? 'bg-sage/20 text-accent'
                      : 'text-muted hover:bg-tint/[0.07] hover:text-ink'
                  }`}
                >
                  <Layers size={13} />
                  <span className="hidden md:inline">低牆透視</span>
                </button>
              )}

              <button
                type="button"
                disabled={!canWalk}
                onClick={() => {
                  setMenu(null);
                  onWalk();
                }}
                title={canWalk ? '進入第一人稱室內漫遊' : '請先建立牆面，且牆高需至少 180 cm'}
                className="flex items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-2.5 sm:px-3.5 py-1 sm:py-1.5 text-[11px] sm:text-xs font-semibold text-on-primary shadow-sm transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Eye size={13} />
                <span>走進室內</span>
              </button>
            </div>

            {/* Right: Export Dropdown (sits right beside Undo / Redo / Reset in App.tsx) */}
            <div className="order-2 sm:order-3 relative flex items-center">
              <button
                type="button"
                aria-expanded={menu === 'export'}
                onClick={() => setMenu(menu === 'export' ? null : 'export')}
                className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 sm:px-3 py-1 sm:py-1.5 text-xs font-medium transition-colors ${
                  menu === 'export'
                    ? 'bg-primary text-on-primary'
                    : 'bg-tint/[0.05] text-ink hover:bg-tint/[0.1] hover:text-ink'
                }`}
              >
                <Download size={13} />
                <span className="hidden sm:inline">匯出</span>
                <ChevronDown size={12} className={menu === 'export' ? 'rotate-180 text-on-primary' : 'text-muted'} />
              </button>
              {menu === 'export' && (
                <div className="absolute right-0 top-full z-40 mt-2 w-[min(calc(100vw-24px),16rem)] rounded-2xl border border-line bg-panel p-2.5 text-left text-xs text-ink shadow-2xl">
                  {exportMenuContent}
                </div>
              )}
            </div>
          </div>,
          controls.host,
        )}

      {/* 2. Left Slim 5-Tool Studio Rail (Vertical on Desktop, Compact Row on Mobile) */}
      {controls.railHost &&
        createPortal(
          <nav
            ref={railRef}
            aria-label="3D 工作室工具列"
            className="flex w-full flex-row items-center justify-around gap-1 rounded-2xl bg-panel p-1.5 sm:h-full sm:w-[64px] sm:flex-col sm:justify-start sm:gap-1.5 sm:py-2"
          >
            {RAIL_ACTIONS.map(([key, label, Icon]) => {
              const active =
                (key === 'furniture' && controls.furnitureOpen) ||
                (key === 'materials' && menu === 'materials');
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={key === 'furniture' || key === 'materials' ? active : undefined}
                  onClick={() => {
                    if (key === 'layout') {
                      setMenu(null);
                      controls.edit();
                    } else if (key === 'furniture') {
                      setMenu(null);
                      controls.toggleFurniture();
                    } else if (key === 'materials') {
                      setMenu(menu === 'materials' ? null : 'materials');
                    } else if (key === 'design') {
                      setMenu(null);
                      controls.design();
                    } else if (key === 'budget') {
                      setMenu(null);
                      budget();
                    }
                  }}
                  className={`flex flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2 text-[11px] font-medium transition-colors sm:w-full sm:flex-none sm:py-2.5 ${
                    active
                      ? 'bg-primary font-semibold text-on-primary shadow-sm'
                      : 'text-muted hover:bg-tint/[0.07] hover:text-ink'
                  }`}
                >
                  <Icon size={16} strokeWidth={active ? 2 : 1.75} aria-hidden />
                  <span className="leading-none">{label}</span>
                </button>
              );
            })}
          </nav>,
          controls.railHost,
        )}

      {/* 3. Bottom Unified Status Strip (Ping | Wall Height | Snap | Circulation | Budget) */}
      {controls.bottomHost &&
        createPortal(
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-2xl bg-panel px-3 py-1.5 text-xs text-body">
            {bottomBarContent}
          </div>,
          controls.bottomHost,
        )}
    </>
  );
}
