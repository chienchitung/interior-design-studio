import type {
  EmptyRoomFurnishingKey,
  EmptySpaceLayout,
  FloorPlanFurnitureTransforms,
  RoomFurniture,
  RoomType,
} from '../types';

export interface SingleRoomSpec {
  roomType: RoomType;
  widthCm: number;
  lengthCm: number;
  heightCm?: number;
}

const SINGLE_ROOM_NAMES: Record<string, string> = {
  'Living Room': '客廳',
  Bedroom: '臥室',
  Kitchen: '廚房',
  'Dining Room': '餐廳',
  Bathroom: '浴室',
  'Home Office': '書房',
  'Studio Apartment': '單身套房',
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * Generates a calibrated single-room EmptySpaceLayout + starter RoomFurniture
 * so users without a floor plan can build a single room by typing W × L × H
 * and immediately use the exact same unified 3D engine (Walkthrough, AI render,
 * Depth Map, GLB import, wall-snapping clearances, and BOM spec sheet).
 */
export function createSingleRoomLayout(spec: SingleRoomSpec): {
  layout: EmptySpaceLayout;
  roomFurniture: RoomFurniture;
  heightCm: number;
} {
  const widthCm = Math.round(clamp(Number.isFinite(spec.widthCm) ? spec.widthCm : 420, 200, 1200));
  const lengthCm = Math.round(clamp(Number.isFinite(spec.lengthCm) ? spec.lengthCm : 380, 200, 1200));
  const heightCm = Math.round(clamp(Number.isFinite(spec.heightCm ?? 280) ? (spec.heightCm ?? 280) : 280, 200, 450));

  const halfW = widthCm / 2;
  const halfL = lengthCm / 2;
  const wallT = 16;
  const cmPerPixel = 1;
  const marginPx = 70;
  const widthPx = widthCm + marginPx * 2;
  const heightPx = lengthCm + marginPx * 2;
  const cx = widthPx / 2;
  const cy = heightPx / 2;
  const toPx = (x: number, y: number) => ({ x: cx + x / cmPerPixel, y: cy + y / cmPerPixel });

  const makeWall = (id: string, x1: number, y1: number, x2: number, y2: number) => {
    const p1 = toPx(x1, y1);
    const p2 = toPx(x2, y2);
    return {
      id,
      x1,
      y1,
      x2,
      y2,
      thicknessCm: wallT,
      confidence: 1,
      reviewStatus: 'confirmed' as const,
      pixel: { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, thicknessPx: wallT / cmPerPixel },
    };
  };

  const makeOpening = (
    id: string,
    type: 'door' | 'window',
    x: number,
    y: number,
    openWidthCm: number,
    rotation: number,
    hostWallId: string,
    sillHeightCm?: number,
  ) => {
    const pt = toPx(x, y);
    return {
      id,
      type,
      x,
      y,
      widthCm: openWidthCm,
      rotation,
      hostWallId,
      confidence: 1,
      reviewStatus: 'confirmed' as const,
      sillHeightCm,
      pixel: { centerX: pt.x, centerY: pt.y, spanPx: openWidthCm / cmPerPixel },
    };
  };

  const walls = [
    makeWall('sr-top', -halfW, -halfL, halfW, -halfL),
    makeWall('sr-bottom', -halfW, halfL, halfW, halfL),
    makeWall('sr-left', -halfW, -halfL, -halfW, halfL),
    makeWall('sr-right', halfW, -halfL, halfW, halfL),
  ];

  // Window centered on the north wall; entry door offset neatly on the south wall
  const windowWidthCm = Math.round(clamp(widthCm * 0.45, 90, 220));
  const doorWidthCm = Math.min(90, Math.round(widthCm * 0.32));
  const doorCenterX = Math.round(-halfW + wallT + doorWidthCm / 2 + 24);

  const openings = [
    makeOpening('sr-window', 'window', 0, -halfL, windowWidthCm, 0, 'sr-top', spec.roomType === 'Living Room' ? 50 : 85),
    makeOpening('sr-door', 'door', doorCenterX, halfL, doorWidthCm, 0, 'sr-bottom'),
  ];

  const roomName = SINGLE_ROOM_NAMES[spec.roomType] ?? '單房空間';
  const roomId = 'single-room-main';
  const areaSqM = Number(((widthCm / 100) * (lengthCm / 100)).toFixed(2));

  const layout: EmptySpaceLayout = {
    source: 'floor_plan',
    imageName: `單房空間-${roomName}-${widthCm}x${lengthCm}cm.png`,
    generatedAt: Date.now(),
    scale: {
      cmPerPixel,
      confidence: 'calibrated',
    },
    bounds: { minX: -halfW, minY: -halfL, maxX: halfW, maxY: halfL },
    sourceImage: {
      widthPx,
      heightPx,
      drawingBoundsPx: {
        minX: cx - halfW,
        minY: cy - halfL,
        maxX: cx + halfW,
        maxY: cy + halfL,
      },
    },
    walls,
    openings,
    rooms: [
      {
        id: roomId,
        name: roomName,
        type: spec.roomType,
        areaSqM,
        reviewStatus: 'confirmed',
        polygon: [
          { x: -halfW, y: -halfL },
          { x: halfW, y: -halfL },
          { x: halfW, y: halfL },
          { x: -halfW, y: halfL },
        ],
      },
    ],
    issues: [],
    diagnostics: {
      imageWidth: widthPx,
      imageHeight: heightPx,
      darkPixelRatio: 0.05,
      detectedHorizontalBands: 2,
      detectedVerticalBands: 2,
      averageWallConfidence: 1,
    },
  };

  const innerHalfW = halfW - wallT / 2;
  const innerHalfL = halfL - wallT / 2;
  const t = (x: number, y: number, rotationDeg = 0, scale = 1) => ({
    originCm: { x: Math.round(x), y: Math.round(y) },
    offsetXcm: 0,
    offsetZcm: 0,
    rotationDeg,
    scale,
  });

  let items: EmptyRoomFurnishingKey[] = [];
  let transforms: FloorPlanFurnitureTransforms = {};

  switch (spec.roomType) {
    case 'Living Room':
      items = ['area_rug', 'living_sofa', 'living_coffee_table', 'living_tv_console', 'floor_lamp', 'plant'];
      transforms = {
        area_rug: t(0, -10, 0, 1),
        living_sofa: t(Math.min(innerHalfW - 60, innerHalfW * 0.52), -10, 270, 1),
        living_coffee_table: t(10, -10, 90, 1),
        living_tv_console: t(-innerHalfW + 32, -10, 90, 1),
        floor_lamp: t(innerHalfW - 42, -innerHalfL + 42, 0, 1),
        plant: t(-innerHalfW + 42, -innerHalfL + 42, 0, 1),
      };
      break;
    case 'Bedroom':
      items = ['area_rug', 'bedroom_bed', 'bedroom_stands', 'wardrobe', 'plant'];
      transforms = {
        area_rug: t(10, -15, 0, 1),
        bedroom_bed: t(Math.min(innerHalfW - 110, 20), -innerHalfL + 112, 0, 1),
        bedroom_stands: t(Math.min(innerHalfW - 110, 20), -innerHalfL + 112, 0, 1),
        wardrobe: t(-innerHalfW + 36, -10, 90, 1),
        plant: t(innerHalfW - 42, innerHalfL - 48, 0, 1),
      };
      break;
    case 'Dining Room':
      items = ['dining_set', 'bookcase', 'plant', 'floor_lamp'];
      transforms = {
        dining_set: t(10, -10, 0, 1),
        bookcase: t(innerHalfW - 30, -10, 270, 1),
        plant: t(-innerHalfW + 42, -innerHalfL + 42, 0, 1),
        floor_lamp: t(innerHalfW - 42, -innerHalfL + 42, 0, 1),
      };
      break;
    case 'Home Office':
      items = ['office_desk', 'bookcase', 'floor_lamp', 'plant'];
      transforms = {
        office_desk: t(10, -innerHalfL + 85, 0, 1),
        bookcase: t(innerHalfW - 30, 10, 270, 1),
        floor_lamp: t(-innerHalfW + 42, -innerHalfL + 42, 0, 1),
        plant: t(innerHalfW - 42, innerHalfL - 48, 0, 1),
      };
      break;
    case 'Studio Apartment':
      items = ['area_rug', 'bedroom_bed', 'living_sofa', 'office_desk', 'wardrobe', 'plant'];
      transforms = {
        area_rug: t(-innerHalfW * 0.25, 35, 0, 0.9),
        bedroom_bed: t(innerHalfW - 95, -innerHalfL + 112, 0, 0.9),
        living_sofa: t(-innerHalfW * 0.25, 35, 0, 0.85),
        office_desk: t(-innerHalfW + 78, -innerHalfL + 70, 0, 0.9),
        wardrobe: t(innerHalfW - 34, innerHalfL - 95, 270, 0.9),
        plant: t(-innerHalfW + 40, -innerHalfL + 40, 0, 1),
      };
      break;
    case 'Kitchen':
      items = ['dining_set', 'plant'];
      transforms = {
        dining_set: t(15, -10, 0, 0.9),
        plant: t(innerHalfW - 42, -innerHalfL + 42, 0, 1),
      };
      break;
    default:
      items = ['mirror', 'plant'];
      transforms = {
        mirror: t(0, -innerHalfL + 14, 0, 1),
        plant: t(innerHalfW - 40, -innerHalfL + 40, 0, 1),
      };
      break;
  }

  const roomFurniture: RoomFurniture = {
    [roomId]: { items, transforms },
  };

  return { layout, roomFurniture, heightCm };
}
