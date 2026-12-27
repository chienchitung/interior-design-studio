import { KitchenOptions } from './KitchenOptions';
import {isKitchen,modules,planKitchen,type KitchenShape,type KitchenKind} from '../services/kitchen';
import type {EmptySpaceLayout,RoomFurniture} from '../types';
import { kindOf, type SizePreview } from '../services/furnitureSize';
import { normalizeAngleDeg } from '../services/rotationGizmo';
import { FurnitureSizeEditor } from './FurnitureSizeEditor';
import type { FurnitureSizes } from '../types';
import React, { useEffect, useMemo, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { AlertTriangle, Armchair, Bath, BedDouble, BookOpen, CheckCircle2, ChevronDown, Circle, Coffee, Droplets, Flower2, ImageIcon, LampDesk, LampFloor, Leaf, Monitor, Move, PackagePlus, PanelsTopLeft, Plus, RectangleHorizontal, RotateCcw, Shirt, Sofa, Tv, Utensils, Wind, X } from 'lucide-react';
import { DesignStyle, DESIGN_STYLE_LABELS, EmptyRoomFurnishingKey, EmptySpaceRoom, FloorPlanFurnitureTransform, FloorPlanFurnitureTransforms } from '../types';
import { FURNITURE_FINISH_PRESETS, getFurnitureFinishOptionsForKind } from '../services/pbrMaterials';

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
  onClose?: () => void;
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
    key: 'living_sofa_l',
    name: '北歐 L 型轉角沙發組',
    icon: Sofa,
    category: 'core_furniture',
    recLabel: '客廳核心',
    desc: '寬 261 × 深 169 cm 貴妃轉角沙發，含布料垂墜蓋毯與抱枕組。',
  },
  {
    key: 'lounge_chair',
    name: '北歐單人休閒椅組',
    icon: Armchair,
    category: 'core_furniture',
    recLabel: '閱讀角落',
    desc: '曲木扶手單人休閒椅配同色腳凳，適合客廳或臥室窗邊角落。',
  },
  {
    key: 'living_coffee_table',
    name: '客廳茶几',
    icon: Coffee,
    category: 'core_furniture',
    recLabel: '客廳核心',
    desc: '放在沙發前方，快速檢查客廳活動距離。',
  },
  {
    key: 'living_tv_console',
    name: '客廳電視櫃',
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
    desc: '標準雙人床含床頭板約 162 × 210 cm，適合 3.5 坪以上主臥。',
  },
  {
    key: 'single_bed',
    name: '單人加大床組（3.5 尺）',
    icon: BedDouble,
    category: 'core_furniture',
    recLabel: '小宅精選',
    desc: '寬 108 × 深 198 cm 台灣常見 3.5 尺單人加大床，2.5～3.5 坪次臥／書房放了不壓迫。',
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
    key: 'vanity_desk',
    name: '北歐實木梳妝台組',
    icon: Circle,
    category: 'core_furniture',
    recLabel: '臥室核心',
    desc: '含格柵雙抽、背光黃銅圓鏡與布藝圓凳（寬 106 cm）。',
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
    name: '書桌椅',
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
    key: 'shoe_cabinet',
    name: '玄關懸浮鞋櫃穿鞋椅',
    icon: PanelsTopLeft,
    category: 'storage',
    recLabel: '玄關收納',
    desc: '台灣住宅經典玄關櫃：懸浮掃地機空間、中段置物檯面與整合穿鞋椅。',
  },
  {
    key: 'entry_bench',
    name: '北歐實木玄關穿鞋椅',
    icon: Armchair,
    category: 'storage',
    recLabel: '小宅玄關',
    desc: '寬 88 × 深 36 cm 精巧穿鞋椅附下層木條鞋架，小坪數走道玄關也放得下。',
  },
  {
    key: 'sideboard',
    name: '北歐格柵餐邊櫃',
    icon: PanelsTopLeft,
    category: 'storage',
    recLabel: '餐廚收納',
    desc: '寬 158 cm 格柵門片＋三抽餐邊備餐櫃，附陶瓷擺飾。',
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
    name: '北歐編織流蘇地毯',
    icon: RectangleHorizontal,
    category: 'textiles',
    recLabel: '地面織品',
    desc: '立體編織包邊與流蘇收尾地毯，柔化客廳與臥室空間邊界。',
  },
  {
    key: 'curtains',
    name: '柔性窗簾布幔',
    icon: PanelsTopLeft,
    category: 'textiles',
    recLabel: '窗邊織品',
    desc: '自然垂墜窗簾布幔，快速拉升採光面質感。',
  },
  {
    key: 'floor_lamp',
    name: '角落落地燈',
    icon: LampFloor,
    category: 'lighting',
    recLabel: '燈飾',
    desc: '在角落加入弧形立燈，補足閱讀區氛圍與高度層次。',
  },
  {
    key: 'table_lamp',
    name: '桌面檯燈',
    icon: LampDesk,
    category: 'lighting',
    recLabel: '燈飾',
    desc: '搭配桌面或床頭櫃，營造溫潤晚間光感。',
  },
  {
    key: 'plant',
    name: '大型落地琴葉榕',
    icon: Leaf,
    category: 'accents',
    recLabel: '植物綠植',
    desc: '條紋陶瓷盆栽琴葉榕，柔化牆角與視覺高度。',
  },
  {
    key: 'plant_monstera',
    name: '北歐龜背芋陶盆綠植',
    icon: Leaf,
    category: 'accents',
    recLabel: '植物綠植',
    desc: '實木交叉花架＋寬葉龜背芋，快速提升客廳與玄關自然氛圍。',
  },
  {
    key: 'wall_art',
    name: '北歐雙幅實木框掛畫',
    icon: ImageIcon,
    category: 'accents',
    recLabel: '牆面裝飾',
    desc: '實木畫框搭配幾何浮雕留白畫布，打造沙發背牆與床頭視覺焦點。',
  },
  {
    key: 'mirror',
    name: '北歐實木圓角全身立鏡',
    icon: Circle,
    category: 'accents',
    recLabel: '牆面裝飾',
    desc: '168 cm 圓頂實木全身立鏡，適合玄關或小臥室放大空間感。',
  },
  {
    key: 'vase',
    name: '手作陶釉花瓶枝葉',
    icon: Flower2,
    category: 'accents',
    recLabel: '桌面擺飾',
    desc: '手工拉胚霧面陶瓶搭配尤加利葉枝，適合餐桌、茶几或玄關櫃。',
  },
  {
    key: 'diffuser',
    name: '琥珀玻璃擴香組',
    icon: Wind,
    category: 'accents',
    recLabel: '桌面擺飾',
    desc: '琥珀玻璃擴香瓶、藤枝與香氛蠟燭托盤組，點亮小尺度生活儀式感。',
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
  {
    key: 'shower_screen',
    name: '乾濕分離黑框玻璃拉門',
    icon: PanelsTopLeft,
    category: 'core_furniture',
    recLabel: '台灣衛浴',
    desc: '寬 120 × 高 205 cm 黑框清玻璃滑門＋石材止水墩，小衛浴免浴缸也能乾濕分離。',
  },
  {
    key: 'washer_dryer',
    name: '滾筒洗烘衣機',
    icon: Circle,
    category: 'core_furniture',
    recLabel: '生活家電',
    desc: '60 × 60 × 85 cm 標準滾筒洗烘衣機，適合工作陽台、廚房側邊或衛浴角落規劃。',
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
  onClose,
}) => {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const suppressAutoFocusRef = React.useRef(false);
  const prevExternalSelectedRef = React.useRef<EmptyRoomFurnishingKey | null>(selectedFurnitureKey);
  const kitchenRoom = rooms.find(r => r.id === selectedRoomId)?.type === 'Kitchen';
  const [selectedTab, setSelectedTab] = useState<FurnishingCategory>(kitchenRoom ? 'kitchen' : 'core_furniture');
  const [shape, setShape] = useState<KitchenShape>('corner');
  const [island, setIsland] = useState(false);
  const onlyKitchenSelected = selected.length === 0 || selected.every((key) => isKitchen(kindOf(key)));
  const plan = useMemo(() => selectedTab === 'kitchen' && selectedRoomId && onlyKitchenSelected && !sharedObjects
    ? planKitchen(layout, selectedRoomId, heightCm, shape, island) : null,
    [selectedTab, layout, selectedRoomId, heightCm, shape, island, onlyKitchenSelected, sharedObjects]);
  const [editingKey, setEditingKey] = useState<EmptyRoomFurnishingKey | null>(selected[0] ?? null);
  const [isTransformOpen, setIsTransformOpen] = useState(false);
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);
  const [showWarnings, setShowWarnings] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const selectedSet = useMemo(() => new Set(selected.map(kindOf)), [selected]);
  const filteredItems = FLOOR_PLAN_FURNISHING_ITEMS.filter(item =>
    (selectedTab === 'all' || item.category === selectedTab)
    && (!showSelectedOnly || selectedSet.has(kindOf(item.key))),
  );
  const editingItem = FLOOR_PLAN_FURNISHING_ITEMS.find(item => editingKey && item.key === kindOf(editingKey));
  const EditingIcon = editingItem?.icon;
  const editingDisplayName = editingItem
    ? `${editingItem.name}${editingKey?.includes('#') ? ` ${editingKey.split('#')[1]}` : ''}`
    : '選擇已加入的家具';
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
    if (!confirmClear) return;
    const timer = window.setTimeout(() => setConfirmClear(false), 3200);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  useEffect(() => {
    setConfirmClear(false);
  }, [selectedRoomId, selected.length]);

  useEffect(() => {
    if (editingKey && selected.includes(editingKey)) return;
    setEditingKey(selected[0] ?? null);
  }, [editingKey, selected]);

  // Only auto-open & scroll to top when selection genuinely changes from outside the catalog list
  // (e.g. clicking a furniture piece directly in the 3D canvas). Adding items from the list
  // preserves the user's exact scroll position so they can batch-add multiple items smoothly.
  useEffect(() => {
    if (selectedFurnitureKey === prevExternalSelectedRef.current) return;
    prevExternalSelectedRef.current = selectedFurnitureKey;
    if (!selectedFurnitureKey || !selected.includes(selectedFurnitureKey)) return;
    setEditingKey(selectedFurnitureKey);
    if (suppressAutoFocusRef.current) {
      suppressAutoFocusRef.current = false;
      return;
    }
    setIsTransformOpen(true);
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [selected, selectedFurnitureKey]);

  const updateTransform = (updates: Partial<FloorPlanFurnitureTransform>) => {
    if (!editingKey) return;
    onTransformChange(editingKey, { ...editingTransform, ...updates });
  };

  return (
    <aside className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl bg-panel shadow-floating">
      <header className="flex flex-shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Armchair size={15} strokeWidth={1.8} className="text-body" />
            軟裝與家具
          </p>
          <p className="mt-0.5 truncate text-[11px] text-subtle">
            {DESIGN_STYLE_LABELS[style]} · {wallCount} 段牆 · {openingCount} 個開口
          </p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              if (!confirmClear) {
                setConfirmClear(true);
                return;
              }
              setConfirmClear(false);
              onClear();
            }}
            disabled={selected.length === 0}
            className={`flex h-8 flex-shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
              confirmClear
                ? 'bg-red-500/20 font-semibold text-red-200 light:text-red-900 hover:bg-red-500/30'
                : 'text-muted hover:bg-tint/[0.07] hover:text-ink'
            }`}
            title={confirmClear ? '再點一次確認清空目前房間家具（可用復原恢復）' : '清除目前範圍的家具'}
          >
            <RotateCcw size={12} />
            {confirmClear ? '確認清空？' : '清除本室'}
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="關閉家具面板"
              title="關閉家具面板"
              className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-tint/[0.08] hover:text-ink"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </header>

      <nav className="flex flex-shrink-0 flex-wrap gap-1 border-b border-line px-3 py-2" aria-label="軟裝分類">
        {CATEGORY_TABS.map(tab => (
          <button
            type="button"
            key={tab.id}
            onClick={() => { setSelectedTab(tab.id); setShowSelectedOnly(false); }}
            className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium transition-all ${
              selectedTab === tab.id && !showSelectedOnly
                ? 'bg-primary text-on-primary font-semibold'
                : 'text-muted hover:bg-tint/[0.06] hover:text-ink'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
        <div className="space-y-2.5">
          {rooms.length > 0 ? (
            <>
              <label className="flex items-center gap-2 rounded-xl bg-tint/[0.04] px-3 py-2 text-xs font-medium text-muted">
                <span className="flex-shrink-0">配置範圍</span>
                <span className="relative min-w-0 flex-1">
                  <select
                    value={selectedRoomId ?? ''}
                    onChange={event => onRoomChange(event.target.value || null)}
                    className="w-full appearance-none truncate rounded-lg bg-canvas/80 py-1.5 pl-2.5 pr-7 text-xs font-medium text-ink outline-none focus:ring-1 focus:ring-sage"
                  >
                    <option value="">跨房自由擺放（獨立圖層）</option>
                    {rooms.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}
                  </select>
                  <ChevronDown size={13} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted" />
                </span>
              </label>
              {(() => {
                const room = rooms.find((r) => r.id === selectedRoomId);
                if (!room || room.polygon.length < 3) return null;
                let area2 = 0;
                for (let i = 0; i < room.polygon.length; i++) {
                  const a = room.polygon[i];
                  const b = room.polygon[(i + 1) % room.polygon.length];
                  area2 += a.x * b.y - b.x * a.y;
                }
                const areaSqM = room.areaSqM ?? Math.abs(area2) / 20000;
                const ping = areaSqM / 3.305785;
                if (!(ping > 0.3 && ping <= 3.6)) return null;
                const isBath = room.type === 'Bathroom' || /浴|衛/.test(room.name);
                const hasSingleBed = selected.some((k) => kindOf(k) === 'single_bed');
                const hasShower = selected.some((k) => kindOf(k) === 'shower_screen');
                return (
                  <div className="rounded-xl border border-sage/25 bg-sage/[0.08] px-3 py-2 text-[11px] leading-relaxed text-body">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink">
                        小空間尺度 · 本室約 {ping.toFixed(1)} 坪
                      </span>
                      {!isBath && !hasSingleBed && (
                        <button
                          type="button"
                          onClick={() => onToggle('single_bed')}
                          className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-on-primary transition-colors hover:bg-primary-hover"
                        >
                          + 單人加大床
                        </button>
                      )}
                      {isBath && !hasShower && (
                        <button
                          type="button"
                          onClick={() => onToggle('shower_screen')}
                          className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-on-primary transition-colors hover:bg-primary-hover"
                        >
                          + 乾濕分離
                        </button>
                      )}
                    </div>
                    <p className="mt-0.5 text-muted">
                      {isBath
                        ? '小衛浴建議用黑框玻璃拉門取代浴缸，保留 60 cm 以上轉身動線。'
                        : '不到 3.6 坪建議優先挑 3.5 尺單人加大床或靠牆精巧尺寸，並預留 60 cm 走道較不壓迫。'}
                    </p>
                  </div>
                );
              })()}
            </>
          ) : (
            <div className="rounded-xl bg-[#d9b166]/10 px-3 py-2 text-xs leading-relaxed text-warning">
              尚未確認房間邊界，目前僅供整屋比例預覽。
            </div>
          )}

          {selectedTab==='kitchen' && (plan ? <>
            <KitchenOptions shape={shape} setShape={setShape} island={island} setIsland={setIsland} plan={plan}/>
            {plan.shape&&<button type="button" onClick={()=>onKitchen(plan.furniture)} className="w-full rounded-full bg-primary py-2 text-xs font-semibold text-on-primary hover:bg-primary-hover transition-colors">{selected.length > 0 ? '重新套用廚具配置（取代現有廚具）' : '套用廚具配置'}</button>}
          </> : <p className="px-1 text-xs text-muted">{sharedObjects ? '整屋已有家具或匯入模型，請逐件加入廚具。' : !selectedRoomId ? '選擇房間即可自動試排廚具。' : '此區含非廚具家具，請先清除或逐件加入廚具。'}</p>)}

          <div className="flex items-center justify-between gap-2 px-1 py-0.5">
            <span className="flex items-center gap-1.5 text-xs font-medium text-body">
              <PackagePlus size={13} className="text-accent" />本室已放 {selected.length} 件
            </span>
            <button
              type="button"
              onClick={() => { setShowSelectedOnly(prev => !prev); if (!showSelectedOnly) setSelectedTab('all'); }}
              disabled={selected.length === 0}
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${showSelectedOnly ? 'bg-sage/20 text-accent' : 'text-muted hover:bg-tint/[0.06] hover:text-ink'} disabled:opacity-35`}
            >
              {showSelectedOnly ? '顯示全部' : '只看已加入'}
            </button>
          </div>

          {selected.length > 0 && (
            <div className="overflow-hidden rounded-xl bg-tint/[0.04]">
              <button
                type="button"
                onClick={() => setIsTransformOpen(prev => !prev)}
                aria-expanded={isTransformOpen}
                className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors hover:bg-tint/[0.04]"
              >
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-ink"><Move size={13} className="text-accent" />尺寸與角度</span>
                  <span className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-muted">
                    {EditingIcon && <EditingIcon size={12} className="flex-shrink-0" />}
                    {editingDisplayName}
                  </span>
                </span>
                <ChevronDown size={14} className={`flex-shrink-0 text-muted transition-transform ${isTransformOpen ? 'rotate-180' : ''}`} />
              </button>

              {isTransformOpen && editingItem && (
                <div className="border-t border-line px-3 py-3">
                  <div className="relative mb-3">
                    <select
                      aria-label="選擇家具" value={editingKey ?? ''}
                      onChange={event => {
                        const key = event.target.value as EmptyRoomFurnishingKey;
                        setEditingKey(key);
                        onFurnitureSelect?.(key);
                      }}
                      className="w-full appearance-none truncate rounded-lg bg-canvas/80 py-2 pl-2.5 pr-7 text-xs text-ink outline-none focus:ring-1 focus:ring-sage"
                    >
                      {selected.map(key => {
                        const item = FLOOR_PLAN_FURNISHING_ITEMS.find(candidate => candidate.key === kindOf(key));
                        return <option key={key} value={key}>{item?.name ?? key}{key.includes('#')?' '+key.split('#')[1]:''}</option>;
                      })}
                    </select>
                    <ChevronDown size={13} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted" />
                  </div>
                  {editingKey && measurements[editingKey] && <FurnitureSizeEditor key={(selectedRoomId??'whole')+editingKey}
                    id={editingKey} base={measurements[editingKey]!} transform={editingTransform}
                    update={updateTransform} preview={onPreview} duplicate={()=>onDuplicate(editingKey)}
                    remove={()=>onToggle(editingKey)}/>}
                  {editingKey && (() => {
                    const finishOptions = getFurnitureFinishOptionsForKind(editingKey);
                    if (!finishOptions.length) return null;
                    const activeFinish = editingTransform.finishPreset
                      ? FURNITURE_FINISH_PRESETS[editingTransform.finishPreset]
                      : null;
                    return (
                      <div className="mt-3 space-y-2 border-t border-line pt-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted">材質與色調</span>
                          <span className="truncate font-medium text-ink">
                            {activeFinish ? `${activeFinish.label} · ${activeFinish.materialTag}` : '跟隨空間風格'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="單件家具材質切換">
                          <button
                            type="button"
                            role="radio"
                            aria-checked={!editingTransform.finishPreset}
                            title="跟隨空間風格"
                            onClick={() => updateTransform({ finishPreset: undefined })}
                            className={`flex h-7 items-center justify-center rounded-full px-2 text-[11px] font-medium transition-all ${
                              !editingTransform.finishPreset
                                ? 'bg-primary text-on-primary font-semibold'
                                : 'bg-tint/[0.06] text-body hover:bg-tint/[0.12]'
                            }`}
                          >
                            跟隨風格
                          </button>
                          {finishOptions.map((opt) => {
                            const active = editingTransform.finishPreset === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                aria-label={`${opt.label}（${opt.materialTag}）`}
                                title={`${opt.label} · ${opt.materialTag}`}
                                onClick={() => updateTransform({ finishPreset: opt.id })}
                                className={`h-7 w-7 rounded-full border transition-transform hover:scale-105 ${
                                  active
                                    ? 'border-ink ring-2 ring-sage ring-offset-2 ring-offset-panel scale-105'
                                    : 'border-tint/25'
                                }`}
                                style={{ backgroundColor: opt.swatchHex }}
                              />
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                  <div className="mt-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-muted">自由旋轉（亦可拖曳 3D 地板圓環）</span>
                      <span className="font-semibold tabular-nums text-ink">{normalizeAngleDeg(editingTransform.rotationDeg)}°</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min="0"
                        max="359"
                        step="1"
                        aria-label="面板家具旋轉角度"
                        value={normalizeAngleDeg(editingTransform.rotationDeg)}
                        onChange={(e) => updateTransform({ rotationDeg: normalizeAngleDeg(Number(e.target.value)) })}
                        className="studio-slider flex-1"
                      />
                      <button
                        type="button"
                        onClick={() => updateTransform({ rotationDeg: 0 })}
                        className="rounded-full bg-tint/[0.06] px-2.5 py-1 text-[11px] text-body hover:bg-tint/[0.12] hover:text-ink"
                      >
                        歸零
                      </button>
                    </div>
                  </div>
                  <details
                    className="mt-3 text-xs"
                    onToggle={(e) => {
                      if (e.currentTarget.open) {
                        e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                      }
                    }}
                  >
                    <summary className="cursor-pointer text-muted hover:text-ink">座標微調</summary>
                    <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                    <label className="text-muted">左右位移（cm）
                      <input type="number" step="5" value={editingTransform.offsetXcm} onChange={event => updateTransform({ offsetXcm: Number(event.target.value) || 0 })} className="mt-1 w-full rounded-lg bg-canvas/80 px-2.5 py-1.5 text-ink outline-none focus:ring-1 focus:ring-sage" />
                    </label>
                    <label className="text-muted">前後位移（cm）
                      <input type="number" step="5" value={editingTransform.offsetZcm} onChange={event => updateTransform({ offsetZcm: Number(event.target.value) || 0 })} className="mt-1 w-full rounded-lg bg-canvas/80 px-2.5 py-1.5 text-ink outline-none focus:ring-1 focus:ring-sage" />
                    </label>
                    </div>
                    <button
                      type="button"
                      className="mt-2 text-xs text-accent hover:text-accent"
                      onClick={() => updateTransform({ offsetXcm: 0, offsetZcm: 0, rotationDeg: 0 })}
                    >
                      還原此件位置與方向
                    </button>
                  </details>
                </div>
              )}
            </div>
          )}

          {placementWarnings.length > 0 && (
            <div className="overflow-hidden rounded-xl bg-[#d9b166]/10">
              <button
                type="button"
                onClick={() => setShowWarnings((v) => !v)}
                aria-expanded={showWarnings}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-warning hover:bg-[#d9b166]/10 transition-colors"
              >
                <span className="flex items-center gap-1.5">
                  <AlertTriangle size={13} className="flex-shrink-0 text-warning" />
                  {showWarnings ? `配置位置待確認 · ${placementWarnings.length} 項` : (
                    <span>{placementWarnings[0]}{placementWarnings.length > 1 && `（另有 ${placementWarnings.length - 1} 項）`}</span>
                  )}
                </span>
                <ChevronDown size={13} className={`flex-shrink-0 transition-transform ${showWarnings ? 'rotate-180' : ''}`} />
              </button>
              {showWarnings && (
                <ul className="space-y-1 border-t border-[#d9b166]/15 px-3 py-2 text-[11px] leading-relaxed text-warning/85">
                  {placementWarnings.map((warning, index) => <li key={index + warning}>• {warning}</li>)}
                </ul>
              )}
            </div>
          )}
        </div>

        <section className="mt-4">
          <div className="mb-2 flex items-center justify-between gap-2 px-1">
            <h3 className="text-[11px] font-semibold tracking-wider text-muted">{showSelectedOnly ? '已加入的配置' : '家具與軟裝清單'}</h3>
            <span className="text-[11px] tabular-nums text-subtle">
              {showSelectedOnly && selected.length !== filteredItems.length
                ? `${filteredItems.length} 類（共 ${selected.length} 件）`
                : `${filteredItems.length} 項`}
            </span>
          </div>
          <div className="space-y-1 pb-3">
            {filteredItems.length === 0 && (
              <p className="rounded-xl bg-tint/[0.025] px-3 py-6 text-center text-xs text-subtle">目前沒有已加入的項目。</p>
            )}
            {filteredItems.map(item => {
              const matchedKeys = selected.filter(k => kindOf(k) === item.key);
              const active = matchedKeys.length > 0;
              const ItemIcon = item.icon;
              return (
                <div
                  key={item.key}
                  className={`group flex w-full items-start gap-2 rounded-xl px-2.5 py-2 transition-colors ${
                    active
                      ? 'bg-sage/[0.14] hover:bg-sage/[0.2]'
                      : 'bg-transparent hover:bg-tint/[0.05]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (active) {
                        const key = matchedKeys[0];
                        setEditingKey(key);
                        setIsTransformOpen(true);
                        onFurnitureSelect?.(key);
                        scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                      } else {
                        // Keep exact scroll position when batch-adding items from the catalog
                        suppressAutoFocusRef.current = true;
                        onToggle(item.key);
                        onFurnitureSelect?.(item.key);
                      }
                    }}
                    aria-pressed={active}
                    className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                  >
                    <span className={`mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg transition-colors ${
                      active
                        ? 'bg-sage/20 text-accent'
                        : 'bg-tint/[0.05] text-muted group-hover:text-ink'
                    }`}>
                      <ItemIcon size={15} strokeWidth={1.8} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-medium text-ink">
                          {item.name}
                          {matchedKeys.length > 1 && (
                            <span className="ml-1.5 text-[11px] font-normal text-accent">×{matchedKeys.length}</span>
                          )}
                        </span>
                        {!active && (
                          <span className="flex-shrink-0 inline-flex items-center gap-0.5 text-[11px] font-medium text-subtle group-hover:text-ink">
                            <Plus size={12} />加入
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block line-clamp-2 text-[11px] leading-relaxed text-subtle">
                        {item.desc}
                      </span>
                    </span>
                  </button>
                  {active && (
                    <div className="mt-0.5 flex flex-shrink-0 items-center gap-1">
                      <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-accent" title="點擊左側編輯尺寸與角度">
                        <CheckCircle2 size={12} />
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          suppressAutoFocusRef.current = true;
                          onToggle(matchedKeys[matchedKeys.length - 1]);
                        }}
                        title={`從本室移除${item.name}`}
                        aria-label={`從本室移除${item.name}`}
                        className="flex h-6 w-6 items-center justify-center rounded-full text-subtle transition-colors hover:bg-red-500/20 hover:text-red-300 light:hover:text-red-900"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </aside>
  );
};
