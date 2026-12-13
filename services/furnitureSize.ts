import { fitInitialPosition } from './floorPlanModel.ts';
import type {
  FurnitureSizes,
  EmptySpaceLayout,
  EmptyRoomFurnishingKey,
  FurnitureKind,
  FurnitureSize,
  FloorPlanFurnitureTransform,
  RoomFurniture,
} from '../types';

export type SizePreview = { key: EmptyRoomFurnishingKey; size: FurnitureSize; elevationCm?: number };
export function kindOf(key: EmptyRoomFurnishingKey) {
  return key.split('#')[0] as FurnitureKind;
}

export function furnitureSize(base: FurnitureSize, transform?: FloorPlanFurnitureTransform): FurnitureSize {
  const scale = Math.min(1.4, Math.max(0.6, transform?.scale ?? 1));
  const size = (axis: keyof FurnitureSize) => {
    const override = transform?.dimensions?.[axis];
    if (base[axis] < 0.01) return 0;
    return override && Number.isFinite(override) && override > 0 ? override : base[axis] * scale;
  };
  return { width: size('width'), depth: size('depth'), height: size('height') };
}

export const wardrobeBase = { width: 128, depth: 44, height: 205 };
export const doorCount = (width: number) => Math.max(1, Math.ceil(width / 60));

export function duplicateFurniture(
  current: RoomFurniture[string],
  key: EmptyRoomFurnishingKey,
  measured: FurnitureSizes,
  layout: EmptySpaceLayout,
  roomId: string | null,
) {
  const kind = kindOf(key);
  let n = 2;
  while (current.items.includes(`${kind}#${n}`)) n++;
  const id: EmptyRoomFurnishingKey = `${kind}#${n}`;
  const source = current.transforms[key] ?? { offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 };
  const box = measured[key]!.footprint;
  const dx = (box.maxX - box.minX) / 2,
    dy = (box.maxY - box.minY) / 2;
  const occupied = Object.values(measured).map((m) => m.footprint);
  const originCm = fitInitialPosition(layout, roomId, box.maxX + dx + 5, box.minY + dy, dx, dy, occupied);
  const transform = { ...source, originCm, offsetXcm: 0, offsetZcm: 0 };
  return {
    id,
    room: { items: [...current.items, id], transforms: { ...current.transforms, [id]: transform } },
  };
}
