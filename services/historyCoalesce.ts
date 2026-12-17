import type { EmptySpaceLayout, RoomFurniture } from '../types';
import type { SceneMaterialPrefs } from './pbrMaterials';

export interface PlanSnapshot {
  layout: EmptySpaceLayout;
  furniture: RoomFurniture;
  scenePrefs: SceneMaterialPrefs;
  heightCm: string;
}

export type SnapshotChangeKind = 'none' | 'transform' | 'height' | 'scene' | 'structural';

export function areScenePrefsEqual(a: SceneMaterialPrefs, b: SceneMaterialPrefs): boolean {
  if (a === b) return true;
  if (
    a.furnitureStyle !== b.furnitureStyle ||
    a.lightingPreset !== b.lightingPreset ||
    a.floorFinish !== b.floorFinish ||
    a.wallFinish !== b.wallFinish ||
    a.cabinetFinish !== b.cabinetFinish ||
    (a.renderQuality ?? 'high') !== (b.renderQuality ?? 'high')
  ) {
    return false;
  }
  const aRooms = a.roomFloorFinishes ?? {};
  const bRooms = b.roomFloorFinishes ?? {};
  const keys = new Set([...Object.keys(aRooms), ...Object.keys(bRooms)]);
  for (const key of keys) {
    if (aRooms[key] !== bRooms[key]) return false;
  }
  return true;
}

/**
 * Returns true when only furniture transforms changed (e.g. dragging position/rotation slider
 * or rotating on the 3D floor gizmo) while the item lists in every room scope remain identical.
 */
export function isTransformOnlyFurnitureChange(prev: RoomFurniture, next: RoomFurniture): boolean {
  if (prev === next) return false;
  const scopes = new Set([...Object.keys(prev), ...Object.keys(next)]);
  let transformChanged = false;
  for (const scope of scopes) {
    const prevScope = prev[scope];
    const nextScope = next[scope];
    const prevItems = prevScope?.items ?? [];
    const nextItems = nextScope?.items ?? [];
    if (prevItems.length !== nextItems.length) return false;
    for (let i = 0; i < prevItems.length; i += 1) {
      if (prevItems[i] !== nextItems[i]) return false;
    }
    const prevTransforms = prevScope?.transforms ?? {};
    const nextTransforms = nextScope?.transforms ?? {};
    if (prevTransforms !== nextTransforms) {
      transformChanged = true;
    }
  }
  return transformChanged;
}

export function classifySnapshotChange(prev: PlanSnapshot, next: PlanSnapshot): SnapshotChangeKind {
  const layoutChanged = prev.layout !== next.layout;
  const furnitureChanged = prev.furniture !== next.furniture;
  const sceneChanged = !areScenePrefsEqual(prev.scenePrefs, next.scenePrefs);
  const heightChanged = prev.heightCm !== next.heightCm;

  if (!layoutChanged && !furnitureChanged && !sceneChanged && !heightChanged) {
    return 'none';
  }
  if (layoutChanged) return 'structural';
  if (furnitureChanged) {
    if (!sceneChanged && !heightChanged && isTransformOnlyFurnitureChange(prev.furniture, next.furniture)) {
      return 'transform';
    }
    return 'structural';
  }
  if (heightChanged && !sceneChanged) return 'height';
  if (sceneChanged && !heightChanged) return 'scene';
  return 'structural';
}

export function shouldCoalesceHistoryPush(params: {
  prevKind: SnapshotChangeKind;
  prevTimestamp: number;
  now: number;
  nextKind: SnapshotChangeKind;
  windowMs?: number;
}): boolean {
  const { prevKind, prevTimestamp, now, nextKind, windowMs = 650 } = params;
  if (nextKind !== 'transform' && nextKind !== 'height') return false;
  if (prevKind !== nextKind) return false;
  return now - prevTimestamp <= windowMs;
}
