import { KitchenOptions } from './KitchenOptions';
import {isKitchen,modules,planKitchen,type KitchenShape,type KitchenKind} from '../services/kitchen';
import type {EmptySpaceLayout,RoomFurniture} from '../types';
import { kindOf, type SizePreview } from '../services/furnitureSize';
import { FurnitureSizeEditor } from './FurnitureSizeEditor';
import type { FurnitureSizes } from '../types';
import React, { useEffect, useMemo, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Armchair, Bath, BedDouble, BookOpen, CheckCircle2, ChevronDown, Circle, Coffee, Droplets, Flower2, ImageIcon, LampDesk, LampFloor, Leaf, Lightbulb, Monitor, Move, PackagePlus, PanelsTopLeft, RectangleHorizontal, RotateCcw, Shirt, Sofa, Tv, Utensils, Wind } from 'lucide-react';
import { DesignStyle, DESIGN_STYLE_LABELS, EmptyRoomFurnishingKey, EmptySpaceRoom, FloorPlanFurnitureTransform, FloorPlanFurnitureTransforms } from '../types';

type FurnishingCategory = 'kitchen' | 'all' | 'core_furniture' | 'storage' | 'textiles' | 'lighting' | 'accents';

type FloorPlanFurnishingItem = {
  key: EmptyRoomFurnishingKey;
  name: string;
  icon: LucideIcon;
  category: Exclude<FurnishingCategory, 'all'>;
  recLabel: string;
  desc: string;
};

interface FloorPlanFurnishingPanelProps {
  layout:EmptySpaceLayout;
  heightCm:number;
  sharedObjects:boolean;
  onKitchen:(furniture:RoomFurniture[string])=>void;
  measurements: FurnitureSizes;
  onPreview:(draft:SizePreview|null)=>void;
  onDuplicate:(key:EmptyRoomFurnishingKey)=>void;
  selected: EmptyRoomFurnishingKey[];
  style: DesignStyle;
  wallCount: number;
  openingCount: number;
  rooms: EmptySpaceRoom[];
  selectedRoomId: string | null;
  furnitureTransforms: FloorPlanFurnitureTransforms;
  placementWarnings?: string[];
  selectedFurnitureKey?: EmptyRoomFurnishingKey | null;
  onFurnitureSelect?: (key: EmptyRoomFurnishingKey) => void;
  onRoomChange: (roomId: string | null) => void;
  onToggle: (key: EmptyRoomFurnishingKey) => void;
  onTransformChange: (key: EmptyRoomFurnishingKey, transform: FloorPlanFurnitureTransform) => void;
  onClear: () => void;
}

const CATEGORY_TABS: { id: FurnishingCategory; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'core_furniture', label: '主要家具' },
  { id: 'kitchen', label: '廚具' },
  { id: 'storage', label: '收納家具' },
  { id: 'textiles', label: '織品/材質' },
  { id: 'lighting', label: '燈飾' },
  { id: 'accents', label: '擺飾/綠植' },
];

export const FLOOR_PLAN_FURNISHING_ITEMS: FloorPlanFurnishingItem[] = [
  ...(Object.keys(modules) as KitchenKind[]).map((key):FloorPlanFurnishingItem=>{
    const {name,base,lift}=modules[key];
    return {key,name,icon:key==='kitchen_sink'?Droplets:Utensils,category:'kitchen',
      recLabel:lift?'壁掛':'落地',desc:`寬 ${base.width} × 深 ${base.depth} × 高 ${base.height} cm${lift?'，離地 '+lift+' cm':''}`};
  }),
  {
    key: 'living_sofa',
    name: '客廳核心沙發組',
    icon: Sofa,
    category: 'core_furniture',
    recLabel: '客廳核心',
    desc: '沙發寬 234 cm，可在俯視模式拖曳定位。',
  },
  {
    key: 'living_coffee_table',
    name: '客廳圓形茶几',
    icon: Coffee,
    category: 'core_furniture',
    recLabel: '客廳核心',
    desc: '放在沙發前方，快速檢查客廳活動距離。',
  },
  {
    key: 'living_tv_console',
    name: '客廳懸空電視櫃',
    icon: Tv,
    category: 'core_furniture',
    recLabel: '電視牆',
    desc: '加入 170 cm 寬低櫃，用來判斷觀看面與走道餘裕。',
  },
  {
    key: 'bedroom_bed',
    name: '臥室主床鋪',
    icon: BedDouble,
    category: 'core_furniture',
    recLabel: '臥室核心',
    desc: '含床頭板約 162 × 210 cm，請確認床側走道。',
  },
  {
    key: 'bedroom_stands',
    name: '床頭櫃一組',
    icon: PanelsTopLeft,
    category: 'core_furniture',
    recLabel: '臥室核心',
    desc: '搭配主床兩側，檢查床側收納與通行距離。',
  },
  {
    key: 'dining_set',
    name: '餐桌椅組',
    icon: Utensils,
    category: 'core_furniture',
    recLabel: '餐廳核心',
    desc: '加入四人餐桌椅，確認餐椅拉出空間。',
  },
  {
    key: 'office_desk',
    name: '書房辦公桌椅',
    icon: Monitor,
    category: 'core_furniture',
    recLabel: '工作區',
    desc: '加入桌面與座椅，方便檢查工作區深度。',
  },
  {
    key: 'wardrobe',
    name: '臥室高衣櫃',
    icon: Shirt,
    category: 'storage',
    recLabel: '收納',
    desc: '靠牆加入衣櫃體量，先看門片開啟和床側距離。',
  },
  {
    key: 'bookcase',
    name: '滿牆書櫃',
    icon: BookOpen,
    category: 'storage',
    recLabel: '收納',
    desc: '加入書櫃，檢查空間是否壓迫。',
  },
  {
    key: 'area_rug',
    name: '風格區域地毯',
    icon: RectangleHorizontal,
    category: 'textiles',
    recLabel: '地面織品',
    desc: '以地毯標示主要生活區，協助判斷家具群邊界。',
  },
  {
    key: 'curtains',
    name: '柔性窗簾布幔',
    icon: PanelsTopLeft,
    category: 'textiles',
    recLabel: '窗邊織品',
    desc: '加入窗簾片，讓白模更接近實際空間感。',
  },
  {
    key: 'floor_lamp',
    name: '角落落地燈',
    icon: LampFloor,
    category: 'lighting',
    recLabel: '燈飾',
    desc: '在角落加入立燈，快速補足生活氛圍與比例參考。',
  },
  {
    key: 'table_lamp',
    name: '桌面檯燈',
    icon: LampDesk,
    category: 'lighting',
    recLabel: '燈飾',
    desc: '搭配桌面或床頭櫃，用小尺度物件校準細節感。',
  },
  {
    key: 'plant',
    name: '大型落地盆栽',
    icon: Leaf,
    category: 'accents',
    recLabel: '植物綠植',
    desc: '加入綠植，檢查角落利用與視覺高度。',
  },
  {
    key: 'wall_art',
    name: '牆面藝術畫',
    icon: ImageIcon,
    category: 'accents',
    recLabel: '牆面裝飾',
    desc: '主牆加入畫作比例，協助後續決定焦點牆。',
  },
  {
    key: 'mirror',
    name: '圓形金屬框牆鏡',
    icon: Circle,
    category: 'accents',
    recLabel: '牆面裝飾',
    desc: '加入鏡面位置，評估玄關或餐區視覺放大效果。',
  },
  {
    key: 'vase',
    name: '桌面花瓶',
    icon: Flower2,
    category: 'accents',
    recLabel: '桌面擺飾',
    desc: '在桌面加入小物，讓家具配置更容易讀比例。',
  },
  {
    key: 'diffuser',
    name: '香氛擴香',
    icon: Wind,
    category: 'accents',
    recLabel: '桌面擺飾',
    desc: '加入小尺度軟裝，預留櫃面與桌面的生活感。',
  },
  {
    key: 'bath_vanity',
    name: '北歐木紋洗手台浴櫃',
    icon: Droplets,
    category: 'core_furniture',
    recLabel: '衛浴核心',
    desc: '橡木懸浮浴櫃含面盆、黃銅龍頭與背光圓鏡，靠牆即可對齊。',
  },
  {
    key: 'bath_toilet',
    name: '一體式陶瓷馬桶',
    icon: Droplets,
    category: 'core_furniture',
    recLabel: '衛浴核心',
    desc: '現代簡約白色陶瓷馬桶，檢查衛浴動線與前側留白距離。',
  },
  {
    key: 'bath_tub',
    name: '獨立式橢圓浴缸',
    icon: Bath,
    category: 'core_furniture',
    recLabel: '衛浴核心',
    desc: '152 × 76 cm 北歐獨立式泡澡浴缸，附落地式黃銅龍頭。',
  },
];

export const FloorPlanFurnishingPanel: React.FC<FloorPlanFurnishingPanelProps> = ({
  selected, layout,heightCm,sharedObjects,onKitchen,
  style,
  wallCount,
  openingCount,
  rooms,
  selectedRoomId,
  furnitureTransforms,
  placementWarnings = [], measurements, onPreview, onDuplicate,
  selectedFurnitureKey = null,
  onFurnitureSelect,
  onRoomChange,
  onToggle,
  onTransformChange,
  onClear,
}) => {
  const scrollRef=React.useRef<HTMLDivElement>(null);
  const kitchenRoom=rooms.find(r=>r.id===selectedRoomId)?.type==='Kitchen';
  const [selectedTab, setSelectedTab] = useState<FurnishingCategory>(kitchenRoom?'kitchen':'core_furniture');
  const [shape,setShape]=useState<KitchenShape>('corner');
  const [island,setIsland]=useState(false);
  const onlyKitchenSelected = selected.length === 0 || selected.every((key) => isKitchen(kindOf(key)));
  const plan=useMemo(()=>selectedTab==='kitchen'&&selectedRoomId&&onlyKitchenSelected&&!sharedObjects
    ?planKitchen(layout,selectedRoomId,heightCm,shape,island):null,
    [selectedTab,layout,selectedRoomId,heightCm,shape,island,onlyKitchenSelected,sharedObjects]);
  const [editingKey, setEditingKey] = useState<EmptyRoomFurnishingKey | null>(selected[0] ?? null);
  const [isTransformOpen, setIsTransformOpen] = useState(false);
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);
  const selectedSet = useMemo(() => new Set(selected.map(kindOf)), [selected]);
  const filteredItems = FLOOR_PLAN_FURNISHING_ITEMS.filter(item =>
    (selectedTab === 'all' || item.category === selectedTab)
    && (!showSelectedOnly || selectedSet.has(kindOf(item.key))),
  );
  const editingItem = FLOOR_PLAN_FURNISHING_ITEMS.find(item => editingKey && item.key === kindOf(editingKey));
  const EditingIcon = editingItem?.icon;
  const editingTransform: FloorPlanFurnitureTransform = editingKey && furnitureTransforms[editingKey]
    ? furnitureTransforms[editingKey]!
    : { offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 };

  useEffect(() => {
    if (kitchenRoom) {
      setSelectedTab('kitchen');
      setShowSelectedOnly(false);
    }
  }, [kitchenRoom, selectedRoomId]);

  useEffect(() => {
    if (editingKey && selected.includes(editingKey)) return;
    setEditingKey(selected[0] ?? null);
  }, [editingKey, selected]);

  useEffect(() => {
    if (!selectedFurnitureKey || !selected.includes(selectedFurnitureKey)) return;
    setEditingKey(selectedFurnitureKey);
    setIsTransformOpen(true);
    if(scrollRef.current)scrollRef.current.scrollTop=0;
  }, [selected, selectedFurnitureKey]);

  const updateTransform = (updates: Partial<FloorPlanFurnitureTransform>) => {
    if (!editingKey) return;
    onTransformChange(editingKey, { ...editingTransform, ...updates });
  };

  return (
    <aside className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-neutral-800 bg-neutral-950/95 shadow-xl shadow-black/25">
      <header className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-neutral-800 px-4 py-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-extrabold text-white">
            <Armchair size={16} strokeWidth={2} />
            軟裝與家具
          </p>
          <p className="mt-0.5 truncate text-xs text-neutral-500">
            {DESIGN_STYLE_LABELS[style]} · {wallCount} 段牆 · {openingCount} 個開口
          </p>
        </div>
        <button
          type="button"
          onClick={onClear}
          disabled={selected.length === 0}
          className="flex h-9 flex-shrink-0 items-center gap-1.5 rounded-lg border border-neutral-800 px-2.5 text-xs text-neutral-400 transition-colors hover:border-neutral-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
          title="清除目前範圍的家具"
        >
          <RotateCcw size={13} />清除
        </button>
      </header>

      <nav className="flex flex-shrink-0 gap-1 overflow-x-auto border-b border-neutral-900 px-3 py-2 scrollbar-none" aria-label="軟裝分類">
        {CATEGORY_TABS.map(tab => (
          <button
            type="button"
            key={tab.id}
            onClick={() => { setSelectedTab(tab.id); setShowSelectedOnly(false); }}
            className={`flex-shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-bold transition-all ${
              selectedTab === tab.id && !showSelectedOnly
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'bg-neutral-900 text-neutral-400 hover:bg-neutral-800 hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
        <div className="space-y-2">
          {rooms.length > 0 ? (
            <label className="flex items-center gap-2 rounded-lg border border-neutral-800 bg-neutral-900/55 px-3 py-2 text-xs font-bold text-neutral-400">
              <span className="flex-shrink-0">配置範圍</span>
              <select
                value={selectedRoomId ?? ''}
                onChange={event => onRoomChange(event.target.value || null)}
                className="min-w-0 flex-1 rounded-md border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-white outline-none focus:border-indigo-500"
              >
                <option value="">整屋比例草稿</option>
                {rooms.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}
              </select>
            </label>
          ) : (
            <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-200">
              尚未確認房間邊界，目前僅供整屋比例預覽。
            </div>
          )}

          {selectedTab==='kitchen' && (plan ? <>
            <KitchenOptions shape={shape} setShape={setShape} island={island} setIsland={setIsland} plan={plan}/>
            {plan.shape&&<button type="button" onClick={()=>onKitchen(plan.furniture)} className="w-full rounded-lg bg-indigo-600 py-2 text-xs font-bold text-white hover:bg-indigo-500">{selected.length > 0 ? '重新套用廚具配置（取代現有廚具）' : '套用廚具配置'}</button>}
          </> : <p className="text-xs text-neutral-300">{sharedObjects ? '整屋已有家具或匯入模型，請逐件加入廚具。' : !selectedRoomId ? '選擇房間即可自動試排廚具。' : '此區含非廚具家具，請先清除或逐件加入廚具。'}</p>)}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-500/25 bg-indigo-500/10 px-3 py-2">
            <span className="flex items-center gap-2 text-xs font-bold text-indigo-100">
              <PackagePlus size={14} />已加入 {selected.length} 件
            </span>
            <button
              type="button"
              onClick={() => { setShowSelectedOnly(prev => !prev); if (!showSelectedOnly) setSelectedTab('all'); }}
              disabled={selected.length === 0}
              className={`rounded-md px-2 py-1 text-xs font-bold transition-colors ${showSelectedOnly ? 'bg-indigo-500 text-white' : 'text-indigo-300 hover:bg-indigo-500/15'} disabled:opacity-40`}
            >
              {showSelectedOnly ? '顯示全部' : '只看已加入'}
            </button>
          </div>

          {selected.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-neutral-800 bg-neutral-900/45">
              <button
                type="button"
                onClick={() => setIsTransformOpen(prev => !prev)}
                aria-expanded={isTransformOpen}
                className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-neutral-900"
              >
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-neutral-200"><Move size={13} />尺寸與位置</span>
                  <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-neutral-500">
                    {EditingIcon && <EditingIcon size={12} className="flex-shrink-0" />}
                    {editingItem?.name ?? '選擇已加入的家具'}
                  </span>
                </span>
                <ChevronDown size={15} className={`flex-shrink-0 text-neutral-500 transition-transform ${isTransformOpen ? 'rotate-180' : ''}`} />
              </button>

              {isTransformOpen && editingItem && (
                <div className="border-t border-neutral-800 px-3 py-3">
                  <div className="mb-3 flex gap-2">
                    <select
                      aria-label="選擇家具" value={editingKey ?? ''}
                      onChange={event => {
                        const key = event.target.value as EmptyRoomFurnishingKey;
                        setEditingKey(key);
                        onFurnitureSelect?.(key);
                      }}
                      className="min-w-0 flex-1 rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-2 text-xs text-white outline-none focus:border-indigo-500"
                    >
                      {selected.map(key => {
                        const item = FLOOR_PLAN_FURNISHING_ITEMS.find(candidate => candidate.key === kindOf(key));
                        return <option key={key} value={key}>{item?.name ?? key}{key.includes('#')?' '+key.split('#')[1]:''}</option>;
                      })}
                    </select>
                  </div>
                  {editingKey && measurements[editingKey] && <FurnitureSizeEditor key={(selectedRoomId??'whole')+editingKey}
                    id={editingKey} base={measurements[editingKey]!} transform={editingTransform}
                    update={updateTransform} preview={onPreview} duplicate={()=>onDuplicate(editingKey)}
                    remove={()=>onToggle(editingKey)}/>}
                  <div className="mt-3 flex items-center gap-2 text-xs">
                    <button className="rounded border border-neutral-700 px-2 py-1.5 text-white" onClick={()=>updateTransform({rotationDeg:(editingTransform.rotationDeg+90)%360})}>旋轉 90°</button>
                    <span className="text-neutral-300">3D / 俯視皆可直接拖曳</span>
                  </div>
                  <details className="mt-3 text-xs">
                    <summary className="cursor-pointer text-neutral-300">位置微調</summary>
                    <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                    <label className="text-neutral-500">左右位移（cm）
                      <input type="number" step="5" value={editingTransform.offsetXcm} onChange={event => updateTransform({ offsetXcm: Number(event.target.value) || 0 })} className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-2 text-white" />
                    </label>
                    <label className="text-neutral-500">前後位移（cm）
                      <input type="number" step="5" value={editingTransform.offsetZcm} onChange={event => updateTransform({ offsetZcm: Number(event.target.value) || 0 })} className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-2 py-2 text-white" />
                    </label>
                    </div>
                    <button className="mt-2 text-indigo-300" onClick={()=>updateTransform({offsetXcm:0,offsetZcm:0,rotationDeg:0})}>還原位置及方向</button>
                  </details>
                </div>
              )}
            </div>
          )}

          {placementWarnings.length > 0 && (
            <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2">
              <p className="text-xs font-bold text-amber-200">配置位置待確認</p>
              <ul className="mt-1 space-y-1 text-xs leading-relaxed text-amber-100/75">
                {placementWarnings.map((warning,index) => <li key={index+warning}>• {warning}</li>)}
              </ul>
            </div>
          )}
        </div>

        <section className="mt-4">
          <div className="mb-2 flex items-center justify-between gap-2 px-1">
            <h3 className="text-xs font-bold text-neutral-300">{showSelectedOnly ? '已加入的配置' : '選擇家具與軟裝'}</h3>
            <span className="text-xs text-neutral-600">{filteredItems.length} 項</span>
          </div>
          <div className="space-y-2 pb-3">
            {filteredItems.length === 0 && (
              <p className="rounded-lg border border-dashed border-neutral-800 px-3 py-6 text-center text-xs text-neutral-500">目前沒有已加入的項目。</p>
            )}
            {filteredItems.map(item => {
              const active = selectedSet.has(kindOf(item.key));
              const ItemIcon = item.icon;
              return (
                <button
                  type="button"
                  key={item.key}
                  onClick={() => {
                    if(active){
                      const key=selected.find(key=>kindOf(key)===item.key)!;
                      setEditingKey(key);
                      setIsTransformOpen(true);
                      onFurnitureSelect?.(key);
                      if(scrollRef.current)scrollRef.current.scrollTop=0;
                    }else{
                      onToggle(item.key);
                      onFurnitureSelect?.(item.key);
                    }
                  }}
                  aria-pressed={active}
                  className={`w-full rounded-lg border px-3 py-2.5 text-left transition-all hover:bg-neutral-900/70 ${
                    active ? 'border-indigo-500/80 bg-indigo-950/25' : 'border-neutral-800 bg-neutral-900/35'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2 text-[13px] font-bold leading-snug text-neutral-100">
                      <span className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg border ${active ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200' : 'border-neutral-800 bg-neutral-950 text-neutral-400'}`}>
                        <ItemIcon size={16} strokeWidth={1.8} />
                      </span>
                      <span>{item.name}</span>
                    </span>
                    <span className={`flex-shrink-0 rounded-md border px-1.5 py-0.5 text-xs font-semibold leading-none ${
                      active ? 'border-indigo-500/30 bg-indigo-500/20 text-indigo-300' : 'border-neutral-800 bg-neutral-950 text-neutral-500'
                    }`}>{item.recLabel}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-neutral-500">{item.desc}</p>
                  <div className="mt-2 flex items-center justify-end border-t border-neutral-800/60 pt-2">
                    <span className={`flex items-center gap-1 text-xs font-bold ${active ? 'text-emerald-400' : 'text-neutral-300'}`}>
                      {active ? <CheckCircle2 size={12} /> : <Lightbulb size={12} />}
                      {active ? '編輯' : '加入'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </aside>
  );
};
