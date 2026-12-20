import React, { useEffect, useRef } from 'react';
import { hasAI } from '../services/geminiService';
import { selectedModel } from '../services/aiModels';
import { ArrowRight, Sparkles, X } from 'lucide-react';

const choices = [
  {
    id: 'restore',
    name: '還原原始設計',
    action: '快速建模 · 本機免費',
    detail: '圖上已有家具？核對尺寸、門窗和家具位置，再放進模型。',
    color: 'text-[#b8c9a5]',
    panel: 'bg-[#e3eadc] text-[#2e432c]',
  },
  {
    id: 'design',
    name: '重新設計空間',
    action: '產生配置提案',
    detail: '保留格局，依居住人數和預算，比較三套家具配置。',
    color: 'text-amber-200',
    panel: 'bg-[#f3e4c8] text-[#795134]',
  },
  {
    id: 'manual',
    name: '自己動手設計',
    action: '從空屋開始',
    detail: '只建立牆面與門窗，自己挑選家具、調整尺寸和位置。',
    color: 'text-sky-200',
    panel: 'bg-[#dbe6f6] text-[#375478]',
  },
] as const;
export type PlanIntent = (typeof choices)[number]['id'];

// Use the same room outline in all three diagrams so the change in furnishings is visible.
function PlanSketch({ mode }: { mode: PlanIntent }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 152 100"
      fill="none"
      stroke="currentColor"
      strokeLinejoin="round"
      className="h-full w-full"
    >
      <path d="M25 21H126V80H77M57 80H25ZM82 21V45M82 62V80" strokeWidth="4" strokeLinecap="square" />
      <path d="M57 80V60A20 20 0 0 1 77 80M82 45H99A17 17 0 0 1 82 62" opacity=".65" />
      <path d="M41 21H64M126 37V56" strokeWidth="2" stroke="white" />
      {mode === 'restore' && (
        <>
          <path strokeDasharray="3 2" d="M17 30H134M17 67H134" opacity=".36" />
          <rect x="32" y="27" width="29" height="36" rx="2" fill="white" />
          <path d="M32 39H61M36 30H45V36H36ZM48 30H57V36H48Z" />
          <path d="M105 31H119V67H105ZM115 31V67M105 49H115" fill="white" />
          <path d="M22 10H130M25 7V14M126 7V14" />
          <path strokeWidth="2" d="M11 26V14H21M132 14H142V26M11 73V86H21M132 86H142V73" />
        </>
      )}
      {mode === 'design' && (
        <>
          <rect x="32" y="28" width="41" height="16" rx="3" fill="white" />
          <path d="M37 44V33H68V44M52 33V44" />
          <rect x="43" y="50" width="19" height="10" rx="5" fill="white" />
          <path d="M106 30H119V71H106ZM110 30V71M110 44H119M110 57H119" fill="white" />
          <circle cx="68" cy="66" r="5" fill="currentColor" opacity=".5" />
          <path
            d="M126 5Q127 19 141 20Q127 21 126 35Q125 21 111 20Q125 19 126 5Z"
            fill="#fff9e8"
            strokeWidth="1.5"
          />
        </>
      )}
      {mode === 'manual' && (
        <>
          <rect x="33" y="31" width="36" height="19" rx="3" strokeDasharray="3 3" strokeWidth="1.5" />
          <path d="M44 40H58M51 33V47" strokeWidth="2" />
          <path fill="white" d="M57 42L79 57L69 59L75 70L69 73L64 62L57 70Z" strokeWidth="1.8" />
        </>
      )}
    </svg>
  );
}

type Props = {
  file: File;
  existing: boolean;
  inStudio: boolean;
  choose: (intent: PlanIntent, precise?: boolean) => void;
  settings: () => void;
  close: () => void;
};

export function PlanStart({ file, existing, inStudio, choose, settings, close }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const aiNotice = `AI 精準建模會將整張圖面、牆線與區域輪廓傳給 Google 比對，可能計費。模型為 ${selectedModel()}。`;
  const preview = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const url = URL.createObjectURL(file);
    preview.current!.src = url;
    el.showModal();
    return () => {
      el.close();
      URL.revokeObjectURL(url);
    };
  }, [file]);
  return (
    <dialog
      ref={ref}
      aria-labelledby="plan-start-title"
      onCancel={close}
      className="m-auto max-h-[94dvh] w-[880px] max-w-[94vw] overflow-y-auto rounded-3xl border border-white/15 bg-[#17181b] p-0 text-left text-white shadow-2xl backdrop:bg-black/75 backdrop:backdrop-blur-sm"
    >
      <div className="p-4 sm:p-7">
        <header className="flex items-center gap-3 sm:gap-4">
          <img
            ref={preview}
            alt=""
            className="h-12 w-12 shrink-0 rounded-xl bg-white object-contain p-1 sm:h-16 sm:w-16"
          />
          <div className="min-w-0 flex-1">
            <p className="mb-1 truncate text-xs text-neutral-400" title={file.name}>
              {file.name}
            </p>
            <h2 id="plan-start-title" className="text-base font-semibold text-[#f4f1ea] sm:text-2xl">
              你想如何使用這張平面圖？
            </h2>
          </div>
          <button
            type="button"
            aria-label="關閉設計方式"
            onClick={close}
            className="self-start rounded-full p-2 text-neutral-300 hover:bg-white/10"
          >
            <X size={18} />
          </button>
        </header>
        <div className="mt-5 grid gap-3 md:mt-7 md:grid-cols-3 md:gap-4">
          {choices.map((c) => {
            const edit = c.id === 'manual' && existing;
            return (
              <div key={c.id} className="flex flex-col rounded-2xl border border-white/10 bg-[#232428]">
                <button
                  type="button"
                  onClick={() => choose(c.id)}
                  aria-labelledby={'intent-' + c.id}
                  aria-describedby={'detail-' + c.id}
                  className="group flex flex-1 items-center gap-3 rounded-2xl p-3 text-left transition-colors hover:bg-[#2a2c31] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f4f1ea] md:flex-col md:items-stretch md:gap-4"
                >
                  <span
                    className={
                      'flex h-20 w-[27%] shrink-0 items-center rounded-xl md:h-36 md:w-full ' + c.panel
                    }
                  >
                    <PlanSketch mode={c.id} />
                  </span>
                  <span className="flex flex-col md:px-1 md:pb-1">
                    <strong id={'intent-' + c.id} className="text-base font-semibold md:text-lg">
                      {c.name}
                    </strong>
                    <span
                      id={'detail-' + c.id}
                      className="mt-1 text-xs leading-5 md:min-h-12 text-neutral-300 md:mt-2 md:text-sm md:leading-6"
                    >
                      {edit ? '保留現有配置，繼續新增、移動或調整家具。' : c.detail}
                    </span>
                    <span
                      className={
                        'mt-2 flex items-center justify-between text-xs font-semibold md:mt-5 md:text-sm ' +
                        c.color
                      }
                    >
                      {edit ? '繼續手動編輯' : c.action}
                      <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </span>
                </button>
                {c.id === 'restore' && (
                  <div className="mx-3 border-t border-white/10 py-3 md:mx-4">
                    <button
                      type="button"
                      aria-describedby="ai-transfer"
                      onClick={() => (hasAI() ? choose('restore', true) : settings())}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#96a585]/15 px-2 py-2.5 text-sm font-semibold text-[#d5e0c8] hover:bg-[#96a585]/25"
                    >
                      <Sparkles size={14} aria-hidden />
                      {hasAI() ? 'AI 精準建模' : 'AI 精準建模 · 設定金鑰'}
                    </button>
                    <p aria-hidden="true" className="mt-2 text-xs leading-5 text-neutral-300 md:hidden">
                      {aiNotice}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <footer className="mt-4 flex items-center justify-between gap-3 text-xs leading-5 text-neutral-400 md:mt-6">
          <div className="space-y-1">
            <p id="ai-transfer" className="hidden text-neutral-300 md:block">
              {aiNotice}
            </p>
            {existing && <p>現有家具會保留，重新配置前可先預覽。</p>}
          </div>
          <button
            type="button"
            onClick={close}
            className="shrink-0 rounded-lg px-2 py-1 text-neutral-200 hover:bg-white/10"
          >
            {inStudio ? '返回工作區' : '留在 2D'}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
