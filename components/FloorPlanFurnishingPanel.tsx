import React, { useMemo, useState } from 'react';
import { Armchair, CheckCircle2, Lightbulb, PackagePlus, RotateCcw } from 'lucide-react';
import { DesignStyle, DESIGN_STYLE_LABELS, EmptyRoomFurnishingKey, EmptySpaceRoom } from '../types';

type FurnishingCategory = 'all' | 'core_furniture' | 'storage' | 'textiles' | 'lighting' | 'accents';

type FloorPlanFurnishingItem = {
  key: EmptyRoomFurnishingKey;
  name: string;
  category: Exclude<FurnishingCategory, 'all'>;
  recLabel: string;
  desc: string;
};

interface FloorPlanFurnishingPanelProps {
  selected: EmptyRoomFurnishingKey[];
  style: DesignStyle;
  wallCount: number;
  openingCount: number;
  rooms: EmptySpaceRoom[];
  selectedRoomId: string | null;
  onRoomChange: (roomId: string | null) => void;
  onToggle: (key: EmptyRoomFurnishingKey) => void;
  onClear: () => void;
}

const CATEGORY_TABS: { id: FurnishingCategory; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'core_furniture', label: '主要家具' },
  { id: 'storage', label: '收納家具' },
  { id: 'textiles', label: '織品/材質' },
  { id: 'lighting', label: '燈飾' },
  { id: 'accents', label: '擺飾/綠植' },
];

const FLOOR_PLAN_FURNISHING_ITEMS: FloorPlanFurnishingItem[] = [
  {
    key: 'living_sofa',
    name: '客廳核心沙發組',
    category: 'core_furniture',
    recLabel: '客廳核心',
    desc: '以空屋最大公共區域為基準，放入主沙發與坐感比例。',
  },
  {
    key: 'living_coffee_table',
    name: '客廳圓形茶几',
    category: 'core_furniture',
    recLabel: '客廳核心',
    desc: '放在沙發前方，快速檢查客廳活動距離。',
  },
  {
    key: 'living_tv_console',
    name: '客廳懸空電視櫃',
    category: 'core_furniture',
    recLabel: '電視牆',
    desc: '沿長牆加入低櫃，用來判斷觀看面與走道餘裕。',
  },
  {
    key: 'bedroom_bed',
    name: '臥室主床鋪',
    category: 'core_furniture',
    recLabel: '臥室核心',
    desc: '在較安靜的房間區域放入雙人床尺度。',
  },
  {
    key: 'bedroom_stands',
    name: '床頭櫃一組',
    category: 'core_furniture',
    recLabel: '臥室核心',
    desc: '搭配主床兩側，檢查床側收納與通行距離。',
  },
  {
    key: 'dining_set',
    name: '餐桌椅組',
    category: 'core_furniture',
    recLabel: '餐廳核心',
    desc: '以四到六人餐桌比例放入，確認餐椅拉出空間。',
  },
  {
    key: 'office_desk',
    name: '書房辦公桌椅',
    category: 'core_furniture',
    recLabel: '工作區',
    desc: '加入桌面與座椅，方便檢查工作區深度。',
  },
  {
    key: 'wardrobe',
    name: '臥室高衣櫃',
    category: 'storage',
    recLabel: '收納',
    desc: '靠牆加入衣櫃體量，先看門片開啟和床側距離。',
  },
  {
    key: 'bookcase',
    name: '滿牆書櫃',
    category: 'storage',
    recLabel: '收納',
    desc: '在牆面放入書櫃深度，檢查空間是否壓迫。',
  },
  {
    key: 'area_rug',
    name: '風格區域地毯',
    category: 'textiles',
    recLabel: '地面織品',
    desc: '以地毯標示主要生活區，協助判斷家具群邊界。',
  },
  {
    key: 'curtains',
    name: '柔性窗簾布幔',
    category: 'textiles',
    recLabel: '窗邊織品',
    desc: '沿外側牆加入窗簾片，讓白模更接近實際空間感。',
  },
  {
    key: 'floor_lamp',
    name: '角落落地燈',
    category: 'lighting',
    recLabel: '燈飾',
    desc: '在角落加入立燈，快速補足生活氛圍與比例參考。',
  },
  {
    key: 'table_lamp',
    name: '桌面檯燈',
    category: 'lighting',
    recLabel: '燈飾',
    desc: '搭配桌面或床頭櫃，用小尺度物件校準細節感。',
  },
  {
    key: 'plant',
    name: '大型落地盆栽',
    category: 'accents',
    recLabel: '植物綠植',
    desc: '在採光角落放入綠植，檢查角落利用與視覺高度。',
  },
  {
    key: 'wall_art',
    name: '牆面藝術畫',
    category: 'accents',
    recLabel: '牆面裝飾',
    desc: '主牆加入畫作比例，協助後續決定焦點牆。',
  },
  {
    key: 'mirror',
    name: '圓形金屬框牆鏡',
    category: 'accents',
    recLabel: '牆面裝飾',
    desc: '加入鏡面位置，評估玄關或餐區視覺放大效果。',
  },
  {
    key: 'vase',
    name: '桌面花瓶',
    category: 'accents',
    recLabel: '桌面擺飾',
    desc: '在桌面加入小物，讓家具配置更容易讀比例。',
  },
  {
    key: 'diffuser',
    name: '香氛擴香',
    category: 'accents',
    recLabel: '桌面擺飾',
    desc: '加入小尺度軟裝，預留櫃面與桌面的生活感。',
  },
];

export const FloorPlanFurnishingPanel: React.FC<FloorPlanFurnishingPanelProps> = ({
  selected,
  style,
  wallCount,
  openingCount,
  rooms,
  selectedRoomId,
  onRoomChange,
  onToggle,
  onClear,
}) => {
  const [selectedTab, setSelectedTab] = useState<FurnishingCategory>('all');
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const filteredItems = FLOOR_PLAN_FURNISHING_ITEMS.filter(item =>
    selectedTab === 'all' || item.category === selectedTab,
  );

  return (
    <aside className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-neutral-800 bg-neutral-950/90 shadow-xl shadow-black/25">
      <div className="flex flex-shrink-0 items-start justify-between gap-3 border-b border-neutral-800 px-4 py-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-extrabold text-white">
            <Armchair size={16} strokeWidth={2} />
            空屋軟裝配置
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-neutral-500">
            {DESIGN_STYLE_LABELS[style]} · 牆體 {wallCount} 段 · 開口 {openingCount} 處
          </p>
        </div>
        <button
          type="button"
          onClick={onClear}
          disabled={selected.length === 0}
          className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg border border-neutral-800 text-neutral-500 transition-colors hover:border-neutral-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
          title="清除空屋軟裝"
        >
          <RotateCcw size={14} />
        </button>
      </div>

      <div className="flex flex-shrink-0 flex-wrap gap-1 border-b border-neutral-900 px-3 py-2">
        {CATEGORY_TABS.map(tab => (
          <button
            type="button"
            key={tab.id}
            onClick={() => setSelectedTab(tab.id)}
            className={`rounded-full px-2.5 py-1 text-xs font-bold transition-all ${
              selectedTab === tab.id
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-neutral-900 text-neutral-400 hover:bg-neutral-800 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="flex-shrink-0 border-b border-neutral-900 px-4 py-3">
        {rooms.length > 0 ? (
          <label className="mb-3 block text-[11px] font-bold text-neutral-400">
            家具配置範圍
            <select
              value={selectedRoomId ?? ''}
              onChange={event => onRoomChange(event.target.value || null)}
              className="mt-1.5 w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
            >
              <option value="">整屋比例草稿</option>
              {rooms.map(room => (
                <option key={room.id} value={room.id}>{room.name}</option>
              ))}
            </select>
          </label>
        ) : (
          <p className="mb-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200">
            目前沒有已確認的房間邊界。家具只作整屋比例草稿，不代表實際放得下或動線通過。
          </p>
        )}
        <div className="flex items-center justify-between rounded-lg border border-indigo-500/25 bg-indigo-500/10 px-3 py-2">
          <span className="flex items-center gap-2 text-[11px] font-bold text-indigo-200">
            <PackagePlus size={13} />
            已加入 {selected.length} 件配置
          </span>
          <span className="text-[10px] text-indigo-300/70">即時同步到 3D 空屋</span>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3">
        {filteredItems.map(item => {
          const active = selectedSet.has(item.key);
          return (
            <button
              type="button"
              key={item.key}
              onClick={() => onToggle(item.key)}
              aria-pressed={active}
              className={`w-full rounded-lg border p-2.5 text-left transition-all hover:bg-neutral-900/70 ${
                active
                  ? 'border-indigo-500/80 bg-indigo-950/25 shadow-md shadow-indigo-950/15'
                  : 'border-neutral-800 bg-neutral-900/35'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[13px] font-bold leading-snug text-neutral-100">{item.name}</span>
                <span className={`flex-shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                  active
                    ? 'border-indigo-500/30 bg-indigo-500/20 text-indigo-300'
                    : 'border-neutral-800 bg-neutral-950 text-neutral-500'
                }`}>
                  {item.recLabel}
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-neutral-500">{item.desc}</p>
              <div className="mt-2 flex items-center justify-between border-t border-neutral-800/60 pt-2">
                <span className="text-[11px] text-neutral-600">{active ? '已加入配置' : '可加入配置'}</span>
                <span className={`flex items-center gap-1 text-[11px] font-bold ${active ? 'text-emerald-400' : 'text-neutral-300'}`}>
                  {active ? <CheckCircle2 size={11} /> : <Lightbulb size={11} />}
                  {active ? '移除' : '加入'}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
};
