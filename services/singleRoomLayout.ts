import {planKitchen, type KitchenShape,type KitchenPlan} from './kitchen.ts';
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
  kitchenShape?: KitchenShape;
  island?: boolean;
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
  kitchenPlan?: KitchenPlan;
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

  const windowSillCm = spec.roomType === 'Living Room' ? 50 : spec.roomType === 'Bathroom' ? 135 : spec.roomType === 'Kitchen' ? 115 : 85;
  const openings = [
    makeOpening('sr-window', 'window', 0, -halfL, windowWidthCm, 0, 'sr-top', windowSillCm),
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
    case 'Living Room': {
      // TV console on West wall (rot 90 => faces +X East); Sofa on East side (rot 90 => front -Z faces -X West directly at TV!)
      const tvX = -innerHalfW + 24;
      const sofaX = Math.min(innerHalfW - 54, Math.max(45, innerHalfW * 0.56));
      const midX = (tvX + sofaX) / 2;
      items = ['area_rug', 'living_sofa', 'living_coffee_table', 'living_tv_console', 'floor_lamp', 'plant', 'wall_art'];
      transforms = {
        area_rug: t(midX + 12, -10, 90, 1),
        living_sofa: t(sofaX, -10, 90, 1),
        living_coffee_table: t(midX, -10, 0, 1),
        living_tv_console: t(tvX, -10, 90, 1),
        floor_lamp: t(Math.min(innerHalfW - 32, sofaX + 22), Math.max(-innerHalfL + 36, -134), 135, 1),
        plant: t(-innerHalfW + 40, -innerHalfL + 42, 0, 1),
        wall_art: t(innerHalfW - 8, -10, 270, 1),
      };
      break;
    }
    case 'Bedroom': {
      items = ['area_rug', 'bedroom_bed', 'bedroom_stands', 'wardrobe', 'plant'];
      if (widthCm >= 310) {
        // Headboard against East wall (rot 270 => faces West) so the North window stays completely unobstructed
        const bedX = innerHalfW - 110;
        const bedY = -12;
        transforms = {
          area_rug: t(bedX - 42, bedY, 90, 1),
          bedroom_bed: t(bedX, bedY, 270, 1),
          bedroom_stands: t(bedX + 82, bedY, 270, 1),
          wardrobe: t(-innerHalfW + 34, -20, 90, 1),
          plant: t(-innerHalfW + 40, -innerHalfL + 42, 0, 1),
        };
      } else {
        // Compact narrow bedroom: headboard on North wall (rot 0 => faces South), nightstands offset to headboard
        const bedX = Math.min(innerHalfW - 95, 16);
        const bedY = -innerHalfL + 112;
        transforms = {
          area_rug: t(bedX, bedY + 35, 0, 0.9),
          bedroom_bed: t(bedX, bedY, 0, 1),
          bedroom_stands: t(bedX, bedY - 82, 0, 1),
          wardrobe: t(-innerHalfW + 34, innerHalfL - 90, 90, 0.85),
          plant: t(innerHalfW - 38, innerHalfL - 42, 0, 1),
        };
      }
      break;
    }
    case 'Dining Room':
      items = ['dining_set', 'bookcase', 'plant', 'floor_lamp'];
      transforms = {
        dining_set: t(0, -10, 0, 1),
        bookcase: t(innerHalfW - 22, -10, 270, 1),
        plant: t(-innerHalfW + 40, -innerHalfL + 42, 0, 1),
        floor_lamp: t(innerHalfW - 40, -innerHalfL + 42, 135, 1),
      };
      break;
    case 'Home Office':
      items = ['office_desk', 'bookcase', 'floor_lamp', 'plant'];
      transforms = {
        office_desk: t(0, -innerHalfL + 72, 0, 1),
        bookcase: t(innerHalfW - 22, 15, 270, 1),
        floor_lamp: t(-innerHalfW + 40, -innerHalfL + 42, 225, 1),
        plant: t(innerHalfW - 42, innerHalfL - 44, 0, 1),
      };
      break;
    case 'Studio Apartment':
      items = ['area_rug', 'bedroom_bed', 'living_sofa', 'office_desk', 'wardrobe', 'plant'];
      transforms = {
        area_rug: t(innerHalfW - 112, innerHalfL - 75, 0, 0.85),
        bedroom_bed: t(innerHalfW - 102, -innerHalfL + 90, 270, 0.88),
        living_sofa: t(innerHalfW - 112, innerHalfL - 48, 0, 0.84),
        office_desk: t(-innerHalfW + 76, -innerHalfL + 66, 0, 0.88),
        wardrobe: t(-innerHalfW + 32, 20, 90, 0.88),
        plant: t(-innerHalfW + 38, -innerHalfL + 132, 0, 0.9),
      };
      break;
    case 'Bathroom':
      items = ['bath_tub', 'bath_vanity', 'bath_toilet', 'plant'];
      transforms = {
        bath_tub: t(15, -innerHalfL + 46, 0, Math.min(1, (widthCm - 60) / 170)),
        bath_vanity: t(innerHalfW - 28, 28, 270, 1),
        bath_toilet: t(-innerHalfW + 38, 10, 90, 1),
        plant: t(innerHalfW - 38, innerHalfL - 38, 0, 0.8),
      };
      break;
    case 'Kitchen': {
      const plan=planKitchen(layout,roomId,heightCm,spec.kitchenShape,spec.island);
      return { layout, roomFurniture:{[roomId]:plan.furniture}, heightCm, kitchenPlan:plan };
    }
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
