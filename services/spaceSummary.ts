import {modules,isKitchen} from './kitchen.ts';
import type {
  EmptyRoomFurnishingKey,
  EmptySpaceLayout,
  FurnitureSize,
  Point2D,
  RoomFurniture,
} from '../types';
import { furnitureSize, kindOf, wardrobeBase } from './furnitureSize.ts';
import { traceRooms } from './planRooms.ts';

export const SQM_PER_PING = 3.305785;

export function polygonAreaSqM(polygon: Point2D[]): number {
  if (polygon.length < 3) return 0;
  let twiceAreaCm2 = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    twiceAreaCm2 += a.x * b.y - b.x * a.y;
  }
  return Math.abs(twiceAreaCm2) / 20000;
}

export function sqMToPing(sqM: number): number {
  return sqM / SQM_PER_PING;
}

export interface RoomAreaStat {
  id: string;
  name: string;
  areaSqM: number;
  areaPing: number;
  furnitureCount: number;
}

export interface FurnitureBomRow {
  roomName: string;
  key: string;
  label: string;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  elevationCm?: number;
  source: 'parametric' | 'custom_glb';
}

export interface KitchenErgonomicsReport {
  roomName: string;
  totalCabinetRunCm: number;
  prepCounterCm: number;
  hasTriangle: boolean;
  fridgeToSinkCm?: number;
  sinkToHobCm?: number;
  hobToFridgeCm?: number;
  perimeterCm?: number;
  verdict: 'optimal' | 'compact' | 'stretched' | 'partial';
  summary: string;
}

export interface RenovationBudgetTier {
  id: 'light' | 'standard' | 'premium';
  label: string;
  desc: string;
  minWan: number;
  maxWan: number;
}

export interface RenovationBudgetEstimate {
  cabinetLinearMeters: number;
  tiers: RenovationBudgetTier[];
}

export interface SpaceSummaryReport {
  totalAreaSqM: number;
  totalAreaPing: number;
  calibrated: boolean;
  heightCm: number;
  wallCount: number;
  openingCount: number;
  rooms: RoomAreaStat[];
  furnitureRows: FurnitureBomRow[];
  kitchenErgonomics: KitchenErgonomicsReport | null;
  budgetEstimate: RenovationBudgetEstimate;
}

export interface CustomGlbSpec {
  id: string;
  name: string;
  widthCm: number;
  depthCm: number;
  heightCm: number;
}

const DEFAULT_LABELS: Record<string, string> = {
  living_sofa: '客廳核心沙發組',
  living_sofa_l: '北歐 L 型轉角沙發組',
  lounge_chair: '北歐單人休閒椅組',
  living_coffee_table: '客廳茶几',
  living_tv_console: '客廳電視櫃',
  bedroom_bed: '臥室主床鋪',
  single_bed: '單人加大床組（3.5 尺）',
  bedroom_stands: '床頭櫃一組',
  vanity_desk: '北歐實木梳妝台組',
  dining_set: '餐桌椅組',
  sideboard: '北歐格柵餐邊櫃',
  office_desk: '書桌椅',
  wardrobe: '臥室高衣櫃',
  shoe_cabinet: '玄關懸浮鞋櫃穿鞋椅',
  entry_bench: '北歐實木玄關穿鞋椅',
  bookcase: '滿牆書櫃',
  area_rug: '北歐編織流蘇地毯',
  curtains: '柔性窗簾布幔',
  floor_lamp: '角落落地燈',
  table_lamp: '桌面檯燈',
  plant: '大型落地盆栽',
  plant_monstera: '北歐龜背芋陶盆綠植',
  wall_art: '北歐雙幅實木框掛畫',
  mirror: '北歐實木圓角全身立鏡',
  vase: '手作陶釉花瓶枝葉',
  diffuser: '琥珀玻璃擴香組',
  bath_vanity: '北歐木紋洗手台浴櫃',
  bath_toilet: '一體式陶瓷馬桶',
  bath_tub: '獨立式橢圓浴缸',
  shower_screen: '乾濕分離黑框玻璃拉門',
  washer_dryer: '滾筒洗烘衣機',
};

const FALLBACK_BASE_SIZES: Record<string, { width: number; depth: number; height: number }> = {
  living_sofa: { width: 234, depth: 85, height: 86 },
  living_sofa_l: { width: 264, depth: 166, height: 85 },
  lounge_chair: { width: 82, depth: 116, height: 84 },
  living_coffee_table: { width: 84, depth: 84, height: 38 },
  living_tv_console: { width: 170, depth: 34, height: 132 },
  bedroom_bed: { width: 162, depth: 210, height: 102 },
  single_bed: { width: 108, depth: 198, height: 98 },
  bedroom_stands: { width: 238, depth: 36, height: 44 },
  vanity_desk: { width: 106, depth: 56, height: 132 },
  dining_set: { width: 198, depth: 162, height: 85 },
  sideboard: { width: 156, depth: 42, height: 84 },
  office_desk: { width: 120, depth: 118, height: 120 },
  wardrobe: wardrobeBase,
  shoe_cabinet: { width: 160, depth: 38, height: 210 },
  entry_bench: { width: 88, depth: 36, height: 46 },
  bookcase: { width: 145, depth: 30, height: 185 },
  area_rug: { width: 216, depth: 148, height: 2 },
  curtains: { width: 260, depth: 12, height: 212 },
  floor_lamp: { width: 48, depth: 48, height: 169 },
  table_lamp: { width: 30, depth: 30, height: 34 },
  plant: { width: 42, depth: 42, height: 84 },
  plant_monstera: { width: 72, depth: 72, height: 118 },
  wall_art: { width: 108, depth: 5, height: 72 },
  mirror: { width: 54, depth: 45, height: 168 },
  vase: { width: 20, depth: 20, height: 48 },
  diffuser: { width: 20, depth: 14, height: 28 },
  bath_vanity: { width: 92, depth: 50, height: 182 },
  bath_toilet: { width: 42, depth: 66, height: 78 },
  bath_tub: { width: 152, depth: 76, height: 60 },
  shower_screen: { width: 120, depth: 8, height: 205 },
  washer_dryer: { width: 60, depth: 60, height: 85 },
};

// A key such as "curtains" can occur in multiple rooms with different geometry.
// Store local dimensions after scaling, before rotation, as shown in the editor.
export type ModelSizesByRoom = Map<string, Partial<Record<EmptyRoomFurnishingKey, FurnitureSize>>>;

const cm = (value: number) => Math.round(value * 10) / 10;

function computeKitchenErgonomics(
  layout: EmptySpaceLayout,
  roomFurniture: RoomFurniture,
  furnitureRows: FurnitureBomRow[],
): KitchenErgonomicsReport | null {
  for (const [scope, bundle] of Object.entries(roomFurniture)) {
    const kitchenKeys = bundle.items.filter((k) => isKitchen(kindOf(k)));
    if (kitchenKeys.length === 0) continue;
    const roomName = scope === 'whole' ? '全屋配置' : layout.rooms.find((r) => r.id === scope)?.name;
    if (roomName === undefined) continue;

    const roomRows = furnitureRows.filter(
      (r) => r.source === 'parametric' && r.roomName === roomName && isKitchen(kindOf(r.key as EmptyRoomFurnishingKey)),
    );
    const totalCabinetRunCm = Math.round(
      roomRows
        .filter((r) => !['kitchen_upper', 'kitchen_hood'].includes(kindOf(r.key as EmptyRoomFurnishingKey)))
        .reduce((sum, r) => sum + r.widthCm, 0),
    );
    const prepCounterCm = Math.round(
      roomRows
        .filter((r) =>
          ['kitchen_base', 'kitchen_dishwasher', 'kitchen_island'].includes(kindOf(r.key as EmptyRoomFurnishingKey)),
        )
        .reduce((sum, r) => sum + r.widthCm, 0),
    );

    const posOf = (target: 'kitchen_fridge' | 'kitchen_sink' | 'kitchen_hob') => {
      const k = kitchenKeys.find((item) => kindOf(item) === target);
      if (!k) return null;
      const t = bundle.transforms[k];
      if (!t?.originCm) return null;
      return { x: t.originCm.x + (t.offsetXcm ?? 0), y: t.originCm.y + (t.offsetZcm ?? 0) };
    };

    const fridge = posOf('kitchen_fridge');
    const sink = posOf('kitchen_sink');
    const hob = posOf('kitchen_hob');

    if (fridge && sink && hob) {
      const dist = (a: Point2D, b: Point2D) => Math.round(Math.hypot(a.x - b.x, a.y - b.y));
      const fridgeToSinkCm = dist(fridge, sink);
      const sinkToHobCm = dist(sink, hob);
      const hobToFridgeCm = dist(hob, fridge);
      const perimeterCm = fridgeToSinkCm + sinkToHobCm + hobToFridgeCm;
      const verdict: KitchenErgonomicsReport['verdict'] =
        perimeterCm < 360 ? 'compact' : perimeterCm > 790 ? 'stretched' : 'optimal';
      const summary =
        verdict === 'optimal'
          ? `冰箱 → 水槽 → 爐灶總動線 ${(perimeterCm / 100).toFixed(1)} m，落在黃金三角舒適範圍（3.6–7.9 m）${prepCounterCm >= 60 ? '，備餐檯面充裕' : '，建議備餐檯面達 60 cm 以上'}。`
          : verdict === 'compact'
            ? `工作動線較緊湊（總長 ${(perimeterCm / 100).toFixed(1)} m），拿取省步數；請確認冰箱開門與料理轉身空間。`
            : `工作動線偏長（總長 ${(perimeterCm / 100).toFixed(1)} m），建議拉近冰箱、水槽與爐灶距離以減少來回走動。`;
      return {
        roomName,
        totalCabinetRunCm,
        prepCounterCm,
        hasTriangle: true,
        fridgeToSinkCm,
        sinkToHobCm,
        hobToFridgeCm,
        perimeterCm,
        verdict,
        summary,
      };
    }

    return {
      roomName,
      totalCabinetRunCm,
      prepCounterCm,
      hasTriangle: false,
      verdict: 'partial',
      summary: `已配置廚具總長 ${(totalCabinetRunCm / 100).toFixed(1)} m（備餐檯面 ${prepCounterCm} cm）；齊備冰箱、水槽與爐灶後即可自動評估工作三角。`,
    };
  }
  return null;
}

function estimateRenovationBudget(
  totalAreaPing: number,
  furnitureRows: FurnitureBomRow[],
): RenovationBudgetEstimate {
  const cabinetKinds = new Set([
    'wardrobe',
    'bookcase',
    'bath_vanity',
    'kitchen_base',
    'kitchen_sink',
    'kitchen_hob',
    'kitchen_dishwasher',
    'kitchen_tall',
    'kitchen_island',
  ]);
  const cabinetCm = furnitureRows
    .filter((row) => row.source === 'parametric' && cabinetKinds.has(kindOf(row.key as EmptyRoomFurnishingKey)))
    .reduce((sum, row) => sum + row.widthCm, 0);
  const cabinetLinearMeters = Number((cabinetCm / 100).toFixed(1));
  const ping = Math.max(1, totalAreaPing);
  const round5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);

  return {
    cabinetLinearMeters,
    tiers: [
      {
        id: 'light',
        label: '輕裝修（油漆＋地板＋軟裝）',
        desc: '保留原格局、基礎地板牆面與現成家具為主',
        minWan: round5(ping * 4.2 + cabinetLinearMeters * 1.5),
        maxWan: round5(ping * 6.2 + cabinetLinearMeters * 2.2),
      },
      {
        id: 'standard',
        label: '北歐標準（系統櫃＋木作＋廚衛）',
        desc: '台灣最常見實住配置，含系統收納與照明工程',
        minWan: round5(ping * 6.8 + cabinetLinearMeters * 2.4),
        maxWan: round5(ping * 9.5 + cabinetLinearMeters * 3.2),
      },
      {
        id: 'premium',
        label: '訂製精裝（實木石材＋全室客製）',
        desc: '天然石材、訂製木作、智慧燈控與高階廚衛設備',
        minWan: round5(ping * 10.5 + cabinetLinearMeters * 3.5),
        maxWan: round5(ping * 14.5 + cabinetLinearMeters * 4.8),
      },
    ],
  };
}

export function buildSpaceSummaryReport(
  layout: EmptySpaceLayout,
  heightCm: number,
  roomFurniture: RoomFurniture,
  sizesByRoom: ModelSizesByRoom = new Map(),
  customGlbs: CustomGlbSpec[] = [],
): SpaceSummaryReport {
  const { outline } = traceRooms(layout.walls);
  const roomStats: RoomAreaStat[] = layout.rooms.map((room) => {
    const areaSqM = room.areaSqM && room.areaSqM > 0 ? room.areaSqM : polygonAreaSqM(room.polygon);
    const items = roomFurniture[room.id]?.items ?? [];
    return {
      id: room.id,
      name: room.name,
      areaSqM,
      areaPing: sqMToPing(areaSqM),
      furnitureCount: items.length,
    };
  });

  const outlineSqM = outline.length >= 3 ? polygonAreaSqM(outline) : 0;
  const roomsSumSqM = roomStats.reduce((sum, r) => sum + r.areaSqM, 0);
  const boundsSqM =
    Math.max(0, layout.bounds.maxX - layout.bounds.minX) *
    Math.max(0, layout.bounds.maxY - layout.bounds.minY) /
    10000;
  const totalAreaSqM = outlineSqM > 0 ? outlineSqM : roomsSumSqM > 0 ? roomsSumSqM : boundsSqM;
  const totalAreaPing = sqMToPing(totalAreaSqM);

  const furnitureRows: FurnitureBomRow[] = [];
  for (const [scope, bundle] of Object.entries(roomFurniture)) {
    const roomName = scope === 'whole' ? '全屋配置' : layout.rooms.find((r) => r.id === scope)?.name;
    // Match the viewer when loading an older project with removed rooms.
    if (roomName === undefined) continue;
    for (const key of bundle.items) {
      const kind = kindOf(key);
      const dim = sizesByRoom.get(scope)?.[key] ?? furnitureSize(
        isKitchen(kind) ? modules[kind].base : FALLBACK_BASE_SIZES[kind] ?? { width: 100, depth: 60, height: 80 },
        bundle.transforms[key],
      );
      const suffix = key.includes('#') ? ` #${key.split('#')[1]}` : '';
      furnitureRows.push({
        roomName,
        key,
        label: (isKitchen(kind) ? modules[kind].name : DEFAULT_LABELS[kind] ?? kind) + suffix,
        widthCm: cm(dim.width),
        depthCm: cm(dim.depth),
        heightCm: cm(dim.height),
        elevationCm: isKitchen(kind) ? cm(bundle.transforms[key]?.elevationCm ?? modules[kind].lift) : undefined,
        source: 'parametric',
      });
    }
  }

  for (const glb of customGlbs) {
    furnitureRows.push({
      roomName: '匯入寫實模型',
      key: glb.id,
      label: glb.name,
      widthCm: cm(glb.widthCm),
      depthCm: cm(glb.depthCm),
      heightCm: cm(glb.heightCm),
      source: 'custom_glb',
    });
  }

  return {
    totalAreaSqM,
    totalAreaPing,
    calibrated: layout.scale.confidence === 'calibrated',
    heightCm,
    wallCount: layout.walls.length,
    openingCount: layout.openings.length,
    rooms: roomStats,
    furnitureRows,
    kitchenErgonomics: computeKitchenErgonomics(layout, roomFurniture, furnitureRows),
    budgetEstimate: estimateRenovationBudget(totalAreaPing, furnitureRows),
  };
}

export function formatSpaceSummaryMarkdown(report: SpaceSummaryReport, projectName: string): string {
  const lines = [
    `# 空間與家具規格提案書 — ${projectName}`,
    '',
    `- **比例狀態**：${report.calibrated ? '已實測校正' : '估算草稿（建議現場覆核）'}`,
    `- **室內面積**：約 ${report.totalAreaSqM.toFixed(1)} m²（約 ${report.totalAreaPing.toFixed(1)} 坪）`,
    `- **預設天花高度**：${report.heightCm} cm`,
    `- **結構幾何**：牆體 ${report.wallCount} 段 · 門窗開口 ${report.openingCount} 處`,
    '',
  ];

  if (report.kitchenErgonomics) {
    const k = report.kitchenErgonomics;
    lines.push(
      '## 廚房動線與檯面檢核',
      '',
      `- **空間**：${k.roomName} · 廚具總長 ${(k.totalCabinetRunCm / 100).toFixed(1)} m · 備餐檯面 ${k.prepCounterCm} cm`,
      ...(k.hasTriangle
        ? [`- **工作三角**：冰箱→水槽 ${k.fridgeToSinkCm} cm / 水槽→爐灶 ${k.sinkToHobCm} cm / 爐灶→冰箱 ${k.hobToFridgeCm} cm（總長 ${((k.perimeterCm ?? 0) / 100).toFixed(1)} m）`]
        : []),
      `- **檢核建議**：${k.summary}`,
      '',
    );
  }

  lines.push(
    '## 台灣常見裝修預算參考區間（依坪數與櫃體長度粗估，實際以現場丈量報價為準）',
    '',
    ...report.budgetEstimate.tiers.map(
      (t) => `- **${t.label}**：約 NT$ ${t.minWan}–${t.maxWan} 萬（${t.desc}）`,
    ),
    '',
  );

  if (report.rooms.length > 0) {
    lines.push('## 分區面積一覽', '', '| 空間名稱 | 面積 (m²) | 面積 (坪) | 已配置家具數 |', '| --- | ---: | ---: | ---: |');
    for (const r of report.rooms) {
      lines.push(`| ${r.name} | ${r.areaSqM.toFixed(1)} | ${r.areaPing.toFixed(1)} | ${r.furnitureCount} |`);
    }
    lines.push('');
  }

  lines.push('## 家具與軟裝尺寸清單（單位：cm）', '');
  if (report.furnitureRows.length === 0) {
    lines.push('（尚未配置家具）');
  } else {
    lines.push('| 所屬空間 | 項目名稱 | 寬 (cm) | 深 (cm) | 高 (cm) | 離地 (cm) | 類型 |', '| --- | --- | ---: | ---: | ---: | ---: | --- |');
    for (const row of report.furnitureRows) {
      lines.push(
        `| ${row.roomName} | ${row.label} | ${row.widthCm} | ${row.depthCm} | ${row.heightCm} | ${row.elevationCm ?? '—'} | ${row.source === 'custom_glb' ? '匯入 GLB' : '系統參數化'} |`,
      );
    }
  }

  return lines.join('\n');
}

export function formatSpaceSummaryCsv(report: SpaceSummaryReport): string {
  const escape = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const header = ['所屬空間', '項目名稱', '寬(cm)', '深(cm)', '高(cm)', '模型類型', '離地(cm)'].map(escape).join(',');
  const body = report.furnitureRows.map((row) =>
    [
      row.roomName,
      row.label,
      row.widthCm,
      row.depthCm,
      row.heightCm,
      row.source === 'custom_glb' ? '匯入 GLB' : '系統參數化',
      row.elevationCm ?? '',
    ]
      .map(escape)
      .join(','),
  );
  return '\uFEFF' + [header, ...body].join('\n');
}
