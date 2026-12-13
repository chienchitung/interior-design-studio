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

export interface SpaceSummaryReport {
  totalAreaSqM: number;
  totalAreaPing: number;
  calibrated: boolean;
  heightCm: number;
  wallCount: number;
  openingCount: number;
  rooms: RoomAreaStat[];
  furnitureRows: FurnitureBomRow[];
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
  living_coffee_table: '客廳圓形茶几',
  living_tv_console: '客廳懸空電視櫃',
  bedroom_bed: '臥室主床鋪',
  bedroom_stands: '床頭櫃一組',
  dining_set: '餐桌椅組',
  office_desk: '書房辦公桌椅',
  wardrobe: '臥室高衣櫃',
  bookcase: '滿牆書櫃',
  area_rug: '風格區域地毯',
  curtains: '柔性窗簾布幔',
  floor_lamp: '角落落地燈',
  table_lamp: '桌面檯燈',
  plant: '大型落地盆栽',
  wall_art: '牆面藝術畫',
  mirror: '圓形金屬框牆鏡',
  vase: '桌面花瓶',
  diffuser: '香氛擴香',
  bath_vanity: '北歐木紋洗手台浴櫃',
  bath_toilet: '一體式陶瓷馬桶',
  bath_tub: '獨立式橢圓浴缸',
};

const FALLBACK_BASE_SIZES: Record<string, { width: number; depth: number; height: number }> = {
  living_sofa: { width: 234, depth: 85, height: 86 },
  living_coffee_table: { width: 84, depth: 84, height: 38 },
  living_tv_console: { width: 170, depth: 34, height: 132 },
  bedroom_bed: { width: 162, depth: 210, height: 102 },
  bedroom_stands: { width: 238, depth: 36, height: 44 },
  dining_set: { width: 198, depth: 162, height: 85 },
  office_desk: { width: 120, depth: 118, height: 120 },
  wardrobe: wardrobeBase,
  bookcase: { width: 145, depth: 30, height: 185 },
  area_rug: { width: 200, depth: 150, height: 0 },
  curtains: { width: 260, depth: 12, height: 212 },
  floor_lamp: { width: 48, depth: 48, height: 169 },
  table_lamp: { width: 30, depth: 30, height: 34 },
  plant: { width: 42, depth: 42, height: 84 },
  wall_art: { width: 88, depth: 4, height: 65 },
  mirror: { width: 73, depth: 3, height: 73 },
  vase: { width: 19, depth: 19, height: 26 },
  diffuser: { width: 16, depth: 16, height: 48 },
  bath_vanity: { width: 92, depth: 50, height: 182 },
  bath_toilet: { width: 42, depth: 66, height: 78 },
  bath_tub: { width: 152, depth: 76, height: 60 },
};

// A key such as "curtains" can occur in multiple rooms with different geometry.
// Store local dimensions after scaling, before rotation, as shown in the editor.
export type ModelSizesByRoom = Map<string, Partial<Record<EmptyRoomFurnishingKey, FurnitureSize>>>;

const cm = (value: number) => Math.round(value * 10) / 10;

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
    totalAreaPing: sqMToPing(totalAreaSqM),
    calibrated: layout.scale.confidence === 'calibrated',
    heightCm,
    wallCount: layout.walls.length,
    openingCount: layout.openings.length,
    rooms: roomStats,
    furnitureRows,
  };
}

export function formatSpaceSummaryMarkdown(report: SpaceSummaryReport, projectName: string): string {
  const lines = [
    `# 空間與家具規格清單 — ${projectName}`,
    '',
    `- **比例狀態**：${report.calibrated ? '已實測校正' : '估算草稿（建議現場覆核）'}`,
    `- **室內面積**：約 ${report.totalAreaSqM.toFixed(1)} m²（約 ${report.totalAreaPing.toFixed(1)} 坪）`,
    `- **預設天花高度**：${report.heightCm} cm`,
    `- **結構幾何**：牆體 ${report.wallCount} 段 · 門窗開口 ${report.openingCount} 處`,
    '',
  ];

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
