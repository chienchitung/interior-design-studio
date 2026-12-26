import type {
  EmptySpaceLayout,
  EmptySpaceRoom,
  RoomFurniture,
  RoomType,
} from '../types';

const ROOM_TYPE_MATCHERS: Record<string, string[]> = {
  'Living Room': ['living', 'combined', '客廳', '客餐'],
  Bedroom: ['bedroom', '臥', '主臥', '次臥'],
  Kitchen: ['kitchen', 'combined', '廚'],
  'Dining Room': ['dining', 'combined', '餐'],
  Bathroom: ['bathroom', '衛', '浴', '廁'],
  'Home Office': ['office', 'study', '書房', '辦公'],
  'Studio Apartment': ['combined', 'living', 'studio', '套房'],
};

const FURNISHING_LABELS: Record<string, string> = {
  living_sofa: '沙發',
  living_sofa_l: 'L 型轉角沙發',
  lounge_chair: '單人休閒椅組',
  living_coffee_table: '茶几',
  living_tv_console: '電視櫃',
  dining_set: '餐桌椅組',
  sideboard: '格柵餐邊櫃',
  bedroom_bed: '雙人床',
  bedroom_stands: '床頭櫃',
  vanity_desk: '實木梳妝台',
  wardrobe: '衣櫃',
  shoe_cabinet: '玄關鞋櫃穿鞋椅',
  office_desk: '書桌椅',
  bookcase: '書櫃',
  kitchen_fridge: '冰箱',
  kitchen_sink: '水槽櫃',
  kitchen_hob: '爐具櫃',
  kitchen_base: '下櫃',
  kitchen_upper: '吊櫃',
  kitchen_hood: '抽油煙機',
  kitchen_island: '中島吧台',
  kitchen_tall: '電器櫃',
  kitchen_dishwasher: '洗碗機',
  bath_vanity: '洗手台浴櫃',
  bath_toilet: '馬桶',
  bath_tub: '浴缸',
  bath_shower: '淋浴間',
  area_rug: '地毯',
  floor_lamp: '落地燈',
  pendant_light: '吊燈',
  plant: '琴葉榕植栽',
  plant_monstera: '龜背芋盆栽',
  curtains: '窗簾',
  wall_art: '牆面掛畫',
};

function polygonBounds(room: EmptySpaceRoom) {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const p of room.polygon) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    widthCm: Math.round(maxX - minX),
    depthCm: Math.round(maxY - minY),
  };
}

function classifyWallSide(
  x: number,
  y: number,
  b: ReturnType<typeof polygonBounds>,
): '北牆(圖上方)' | '南牆(圖下方)' | '西牆(圖左側)' | '東牆(圖右側)' {
  const distances: Array<['北牆(圖上方)' | '南牆(圖下方)' | '西牆(圖左側)' | '東牆(圖右側)', number]> = [
    ['北牆(圖上方)', Math.abs(y - b.minY)],
    ['南牆(圖下方)', Math.abs(y - b.maxY)],
    ['西牆(圖左側)', Math.abs(x - b.minX)],
    ['東牆(圖右側)', Math.abs(x - b.maxX)],
  ];
  distances.sort((a, c) => a[1] - c[1]);
  return distances[0][0];
}

function classifyRelativePosition(x: number, y: number, b: ReturnType<typeof polygonBounds>): string {
  const dx = (x - b.cx) / Math.max(1, b.widthCm / 2);
  const dy = (y - b.cy) / Math.max(1, b.depthCm / 2);
  if (Math.hypot(dx, dy) < 0.35) return '空間中央';
  const horiz = dx < -0.35 ? '偏西側(圖左)' : dx > 0.35 ? '偏東側(圖右)' : '';
  const vert = dy < -0.35 ? '偏北側(圖上)' : dy > 0.35 ? '偏南側(圖下)' : '';
  return [vert, horiz].filter(Boolean).join('、') || '空間中央';
}

function findMatchingRoom(
  layout: EmptySpaceLayout,
  roomType: RoomType | string,
  selectedRoomId?: string | null,
): EmptySpaceRoom | undefined {
  if (selectedRoomId) {
    const exact = layout.rooms.find((r) => r.id === selectedRoomId);
    if (exact) return exact;
  }
  const hints = ROOM_TYPE_MATCHERS[roomType] ?? [];
  for (const hint of hints) {
    const byType = layout.rooms.find((r) => r.type?.toLowerCase() === hint);
    if (byType) return byType;
  }
  for (const hint of hints) {
    const byName = layout.rooms.find((r) => r.name.includes(hint));
    if (byName) return byName;
  }
  return layout.rooms[0];
}

/**
 * Builds a deterministic, compass-anchored spatial grounding brief from the actual
 * 3D floor plan layout & furniture transforms so image generation preserves exact
 * left/right wall, window, door, and furniture orientation.
 */
export function buildSpatialOrientationBrief(
  layout: EmptySpaceLayout | null,
  roomFurniture: RoomFurniture,
  roomType: RoomType | string,
  heightCm: number,
  selectedRoomId?: string | null,
): string {
  if (!layout || !layout.rooms.length) return '';
  const room = findMatchingRoom(layout, roomType, selectedRoomId);
  if (!room || !room.polygon.length) return '';

  const b = polygonBounds(room);
  const tol = 28;
  const roomOpenings = layout.openings.filter(
    (o) =>
      o.x >= b.minX - tol &&
      o.x <= b.maxX + tol &&
      o.y >= b.minY - tol &&
      o.y <= b.maxY + tol,
  );

  const windows = roomOpenings
    .filter((o) => o.type === 'window')
    .map((o) => `${classifyWallSide(o.x, o.y, b)}寬約 ${Math.round(o.widthCm)} cm 採光窗`);
  const doors = roomOpenings
    .filter((o) => o.type === 'door')
    .map((o) => `${classifyWallSide(o.x, o.y, b)}寬約 ${Math.round(o.widthCm)} cm 門洞`);

  const bundle = roomFurniture[room.id];
  const furnitureLines: string[] = [];
  if (bundle?.items?.length) {
    for (const key of bundle.items.slice(0, 10)) {
      const kind = key.split('#')[0];
      const label = FURNISHING_LABELS[kind];
      if (!label) continue;
      const t = bundle.transforms?.[key];
      if (!t?.originCm) {
        furnitureLines.push(label);
        continue;
      }
      const x = t.originCm.x + (t.offsetXcm ?? 0);
      const y = t.originCm.y + (t.offsetZcm ?? 0);
      furnitureLines.push(`${label}（${classifyRelativePosition(x, y, b)}）`);
    }
  }

  const scaleLabel = layout.scale.confidence === 'calibrated' ? '已實測校正' : '推估比例';
  const lines = [
    `目標空間：${room.name}（寬約 ${b.widthCm} cm × 深約 ${b.depthCm} cm × 樓高 ${Math.round(heightCm)} cm，${scaleLabel}）`,
    windows.length ? `採光窗戶方位：${windows.join('；')}` : '採光窗戶方位：依平面圖實繪窗位',
    doors.length ? `出入口方位：${doors.join('；')}` : '',
    furnitureLines.length ? `3D 已配置家具方位：${furnitureLines.join('、')}` : '',
  ].filter(Boolean);

  return lines.join('\n');
}
