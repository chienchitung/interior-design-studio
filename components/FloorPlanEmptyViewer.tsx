import { wallContactShadow } from '../services/roomShadows';
import { buildCoffeeTable, fitDiningTop, fitDesk } from '../services/tableModels';
import { StudioNavigation, type StudioControls, type StudioMenu } from './StudioNavigation';
import { Route } from 'lucide-react';
import { CirculationPlanner } from './CirculationPlanner';
import { circulationHint, initialClearance, operationChecks, planRoutes, type CirculationHint, type Furnishing } from '../services/circulation';
import { doorProfile, openingElevation } from '../services/floorPlanModel';
import { isKitchen, modules } from '../services/kitchen';
import { buildKitchenModel } from './KitchenModel';
import { doorCount, furnitureSize, kindOf, wardrobeBase, type SizePreview } from '../services/furnitureSize';
import type { FurnitureSizes, FurnitureSize } from '../types';
import { modelPoint } from '../services/planRecognition';
import { traceRooms, insidePolygon, isolatedRooms } from '../services/planRooms';
import { Walkthrough, type WalkRig } from './Walkthrough';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FLOOR_PLAN_FURNISHING_ITEMS } from './FloorPlanFurnishingPanel';
import { buildFloorPlanModel, checkPlacements, fitInitialPosition } from '../services/floorPlanModel';
import {
  applyPhotorealisticRenderer,
  CABINET_FINISH_PRESETS,
  computeShadowCameraConfig,
  createCabinetFrontMaterial,
  createContactShadowMesh,
  createFabricFurnitureMaterial,
  createFloorMaterial,
  createPlasterWallMaterial,
  createRugMaterial,
  createWindowGlassMaterial,
  createWoodFurnitureMaterial,
  DEFAULT_SCENE_PREFS,
  detectDefaultRenderQuality,
  disposeMaterialSafely,
  FLOOR_FINISH_PRESETS,
  FURNITURE_FINISH_PRESETS,
  getFurnitureFinishOptionsForKind,
  LIGHTING_PRESETS,
  resolveRoomFloorFinish,
  resolveRoomWallFinish,
  WALL_FINISH_PRESETS,
  type CabinetFinishPreset,
  type FloorFinishPreset,
  type RenderQualityPreset,
  type SceneLightingPreset,
  type SceneMaterialPrefs,
  type WallFinishPreset,
} from '../services/pbrMaterials';
import type { SavedProjectMeta } from '../services/projectStorage';
import { createDimensionCalloutGroup, disposeDimensionCalloutGroup } from '../services/dimensionGuides';
import {
  disposeCustomGlbGroup,
  loadCustomGlbFile,
  type CustomGlbAsset,
  type PersistedCustomGlb,
} from '../services/customGlbLoader';
import {
  IMAGE_TO_3D_PROVIDERS,
  generateCustom3DFurnitureFromImage,
  getImageTo3DSettings,
  type ImageTo3DProgress,
} from '../services/imageTo3DService';
import { loadCatalogFurnitureClone, type StyleSlotPalette } from '../services/furnitureCatalog';
import {
  computeWallSnapAndClearances,
  type ClearanceSegment,
  type FootprintRect,
} from '../services/snapGuides';
import {
  computeDragRotationDeg,
  computeRotatedHalfExtents,
  normalizeAngleDeg,
} from '../services/rotationGizmo';
import { buildSpaceSummaryReport, type ModelSizesByRoom } from '../services/spaceSummary';
import { SpaceSpecModal } from './SpaceSpecModal';
import { getRoomBoundsCm, isPointInFocusedRoom, wallPieceBordersRoom, type WallPieceGeometry } from '../services/roomFocus';
import { AlertTriangle, CheckCircle2, ChevronDown, Copy, Download, Eye, FileSpreadsheet, FolderOpen, Home, Layers, Magnet, RotateCw, Ruler, SlidersHorizontal, Sparkles, Trash2, Upload, Wallet, X } from 'lucide-react';
import { useStudioTheme } from './StudioTheme';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { measureFurniture, separateInstallationParts } from '../services/furnitureGeometry';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DesignStyle, EmptyRoomFurnishingKey, EmptySpaceLayout, RoomFurniture, FloorPlanFurnitureTransform, FloorPlanFurnitureTransforms } from '../types';

const primaryAction = 'flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-40';
const secondaryAction = 'flex items-center gap-2 rounded-xl bg-tint/[0.06] px-3 py-2 text-xs font-medium text-ink transition-colors hover:bg-tint/[0.11] hover:text-ink';

export interface StudioProjectManager {
  activeId: string;
  activeName: string;
  items: SavedProjectMeta[];
  onSwitch: (id: string) => void;
  onDuplicate: () => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onExportJson: () => void;
  onImportJson: (file: File) => void;
}

interface FloorPlanEmptyViewerProps {
  controls: StudioControls;
  onMeasurements?: (sizes:FurnitureSizes)=>void;
  onOpenAISettings?: () => void;
  sizePreview?: SizePreview|null;
  layout: EmptySpaceLayout;
  heightCm: number;
  onPlacementWarnings: (warnings: string[]) => void;
  onCalibrate: (wallId: string, lengthCm: number) => void;
  roomFurniture: RoomFurniture;
  style?: DesignStyle;
  targetRoomId?: string | null;
  onSelectRoom?: (roomId: string) => void;
  onFocusRoomChange?: (roomId: string | null) => void;
  onRenderFocusedRoom?: (roomId: string, roomName: string) => void;
  projectManager?: StudioProjectManager;
  furnitureTransforms?: FloorPlanFurnitureTransforms;
  selectedFurnishing?: EmptyRoomFurnishingKey | null;
  onSelectFurnishing?: (key: EmptyRoomFurnishingKey | null, roomId: string | null) => void;
  onFurnitureTransformChange?: (key: EmptyRoomFurnishingKey, transform: FloorPlanFurnitureTransform, roomId?: string | null) => void;
  onDeleteFurnishing?: (key: EmptyRoomFurnishingKey) => void;
  realScenes?: File[];
  onSaveWalkCapture?: (imageDataUrl: string, styleLabel: string, originalView: string) => void;
  persistedCustomGlbs?: PersistedCustomGlb[];
  onCustomGlbsChange?: (glbs: PersistedCustomGlb[]) => void;
  scenePrefs?: SceneMaterialPrefs;
  onScenePrefsChange?: (prefs: SceneMaterialPrefs) => void;
  onRegisterSnapshotCapture?: (fn: (() => Promise<File | null>) | null) => void;
}

const getFurnishingPalette = (style: DesignStyle) => {
  switch (style) {
    case DesignStyle.SCANDINAVIAN:
      return { fabric: 0xe6dfd3, wood: 0xc9a378, accent: 0x6f8274, metal: 0xcfb27c };
    case DesignStyle.JAPANDI:
      return { fabric: 0xd9cbb5, wood: 0xb98d62, accent: 0x67755e, metal: 0xcfb68e };
    case DesignStyle.INDUSTRIAL:
      return { fabric: 0x4f545c, wood: 0x6b4e38, accent: 0xb56a3c, metal: 0x2d3136 };
    case DesignStyle.LUXURY:
      return { fabric: 0xe0d6c8, wood: 0x574133, accent: 0x26415e, metal: 0xd4b26a };
    case DesignStyle.BOHEMIAN:
      return { fabric: 0xc77d5b, wood: 0x916a48, accent: 0x3b7a6e, metal: 0xbe955c };
    case DesignStyle.COASTAL:
      return { fabric: 0xdfe9ed, wood: 0xbda481, accent: 0x4b8da6, metal: 0xcfd5d8 };
    default:
      return { fabric: 0xb9bec4, wood: 0x8b6b4c, accent: 0x4b6b8a, metal: 0xb6a892 };
  }
};

const addBox = (
  group: THREE.Group,
  size: [number, number, number],
  position: [number, number, number],
  material: THREE.Material,
  rotationY = 0,
  radius = 0,
) => {
  const safeRadius = radius ? Math.min(radius, size[0] * 0.45, size[1] * 0.45, size[2] * 0.45) : 0;
  const geometry = safeRadius > 0.001 ? new RoundedBoxGeometry(...size, 3, safeRadius) : new THREE.BoxGeometry(...size);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(position[0], position[1], position[2]);
  mesh.rotation.y = rotationY;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
};

const addCylinder = (
  group: THREE.Group,
  radiusTop: number,
  radiusBottom: number,
  height: number,
  position: [number, number, number],
  material: THREE.Material,
  radialSegments = 24,
) => {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, radialSegments), material);
  mesh.position.set(position[0], position[1], position[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
};

const addFurnitureToScene = (
  scene: THREE.Scene,
  layout: EmptySpaceLayout,
  furnishings: EmptyRoomFurnishingKey[],
  style: DesignStyle,
  targetRoomId?: string | null,
  transform?: FloorPlanFurnitureTransform,
  roomHeightCm = 280,
  cabinetFinish: CabinetFinishPreset = 'style',
) => {
  if (furnishings.length === 0) return null;

  const group = new THREE.Group();
  group.name = 'floor-plan-furnishings';
  scene.add(group);

  const palette = getFurnishingPalette(style);
  const finishOverride = transform?.finishPreset ? FURNITURE_FINISH_PRESETS[transform.finishPreset] : undefined;
  const customHexRaw = typeof transform?.customColorHex === 'string' ? transform.customColorHex.trim() : '';
  const customHexNum = /^#[0-9a-f]{6}$/i.test(customHexRaw) ? parseInt(customHexRaw.slice(1), 16) : null;
  const customSurface = transform?.customSurface;
  const isCustomUpholstery = customHexNum !== null && (customSurface === 'fabric' || customSurface === 'leather');
  const isCustomCasework = customHexNum !== null && (customSurface === 'wood' || customSurface === 'matte');
  const fabricHex = isCustomUpholstery
    ? customHexNum
    : finishOverride?.category === 'upholstery'
      ? finishOverride.colorHex
      : palette.fabric;
  const fabricSurfaceKind: 'fabric' | 'leather' = isCustomUpholstery
    ? (customSurface === 'leather' ? 'leather' : 'fabric')
    : finishOverride?.surface === 'leather'
      ? 'leather'
      : 'fabric';
  const fabricRoughness = isCustomUpholstery
    ? (customSurface === 'leather' ? 0.38 : 0.88)
    : finishOverride?.category === 'upholstery'
      ? finishOverride.roughness
      : 0.88;
  const fabricMat = createFabricFurnitureMaterial(fabricHex, fabricRoughness, fabricSurfaceKind);
  const woodMat = isCustomCasework
    ? customSurface === 'matte'
      ? new THREE.MeshStandardMaterial({
          color: customHexNum,
          roughness: 0.42,
          metalness: 0.04,
          envMapIntensity: 0.62,
        })
      : createWoodFurnitureMaterial(customHexNum, 0.54)
    : finishOverride?.category === 'casework'
      ? finishOverride.surface === 'matte'
        ? new THREE.MeshStandardMaterial({
            color: finishOverride.colorHex,
            roughness: finishOverride.roughness,
            metalness: 0.04,
            envMapIntensity: 0.62,
          })
        : createWoodFurnitureMaterial(finishOverride.colorHex, finishOverride.roughness)
      : createWoodFurnitureMaterial(palette.wood, 0.54);
  const cabinetMat =
    isCustomCasework || finishOverride?.category === 'casework'
      ? woodMat
      : createCabinetFrontMaterial(cabinetFinish, woodMat);
  const accentMat = createFabricFurnitureMaterial(palette.accent, 0.84);
  const metalMat = new THREE.MeshStandardMaterial({ color: palette.metal, roughness: 0.24, metalness: 0.86, envMapIntensity: 1.2 });
  const applianceSteelMat = new THREE.MeshStandardMaterial({ color: 0xd5dce2, roughness: 0.28, metalness: 0.78, envMapIntensity: 1.15 });
  const counterStoneMat = new THREE.MeshPhysicalMaterial({ color: 0xf4f2ed, roughness: 0.24, metalness: 0.02, clearcoat: 0.42, clearcoatRoughness: 0.2 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.58, metalness: 0.12 });
  const screenMat = new THREE.MeshPhysicalMaterial({ color: 0x0d1016, roughness: 0.08, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.06 });
  const plantMat = new THREE.MeshStandardMaterial({ color: 0x3b7644, roughness: 0.62, metalness: 0.02 });
  const plantLightMat = new THREE.MeshStandardMaterial({ color: 0x4f8c52, roughness: 0.58, metalness: 0.02 });
  const ceramicMat = new THREE.MeshStandardMaterial({ color: 0xd9cfc2, roughness: 0.36, metalness: 0.05 });
  const soilMat = new THREE.MeshStandardMaterial({ color: 0x3c2c20, roughness: 0.96 });
  const rugMat = createRugMaterial(fabricHex, palette.accent);
  const linenMat = createFabricFurnitureMaterial(0xf5f1e9, 0.86);
  const lampShadeMat = new THREE.MeshStandardMaterial({
    color: 0xf8f3e8,
    roughness: 0.78,
    emissive: 0xffd296,
    emissiveIntensity: 0.28,
  });

  const targetRoom = layout.rooms.find(room => room.id === targetRoomId);
  const targetPoints = targetRoom?.polygon ?? [];
  const placementBounds = targetPoints.length >= 3
    ? {
        minX: Math.min(...targetPoints.map(point => point.x)),
        maxX: Math.max(...targetPoints.map(point => point.x)),
        minY: Math.min(...targetPoints.map(point => point.y)),
        maxY: Math.max(...targetPoints.map(point => point.y)),
      }
    : layout.bounds;
  const minX = placementBounds.minX / 100;
  const maxX = placementBounds.maxX / 100;
  const minZ = placementBounds.minY / 100;
  const maxZ = placementBounds.maxY / 100;
  const widthM = Math.max(0.1, maxX - minX);
  const depthM = Math.max(0.1, maxZ - minZ);

  const xAt = (ratio: number) => minX + widthM * ratio;
  const zAt = (ratio: number) => minZ + depthM * ratio;

  const has = (key: EmptyRoomFurnishingKey) => furnishings.includes(key);

  const kitchen = furnishings.find(isKitchen);
  const lift = kitchen ? (transform?.elevationCm ?? modules[kitchen].lift) : 0;
  if (kitchen) {
    buildKitchenModel(group, kitchen, furnitureSize(modules[kitchen].base, transform), {
      wood: cabinetMat,
      stone: counterStoneMat,
      steel: applianceSteelMat,
      hardware: metalMat,
      dark: darkMat,
      glass: screenMat,
    });
    group.children.forEach(child => { child.position.x += xAt(0.5); child.position.z += zAt(0.5); });
  }

  if (has('area_rug')) {
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 1.5),
      rugMat,
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(xAt(0.62), 0.012, zAt(0.62));
    rug.receiveShadow = true;
    group.add(rug);
  }

  if (has('living_sofa')) {
    const x = xAt(0.66), z = zAt(0.72);
    // Wooden plinth & upholstered base
    addBox(group, [2.24, 0.06, 0.76], [x, 0.12, z], woodMat, 0, 0.015);
    addBox(group, [2.28, 0.16, 0.78], [x, 0.22, z], fabricMat, 0, 0.04);
    for (const side of [-1, 1]) {
      // Sculpted padded armrests
      addBox(group, [0.18, 0.5, 0.85], [x + side * 1.07, 0.37, z + 0.03], fabricMat, 0, 0.055);
      // Plump seat cushions
      addBox(group, [0.97, 0.15, 0.7], [x + side * 0.495, 0.375, z - 0.04], fabricMat, 0, 0.055);
      // Gently reclined back cushions
      const back = addBox(group, [0.97, 0.5, 0.18], [x + side * 0.495, 0.61, z + 0.34], fabricMat, 0, 0.065);
      back.rotation.x = 0.11;
      // Decorative accent throw pillows
      const pillow = addBox(group, [0.36, 0.34, 0.12], [x + side * 0.76, 0.56, z + 0.17], side < 0 ? accentMat : linenMat, side * -0.22, 0.055);
      pillow.rotation.x = 0.22;
      // Tapered wooden legs
      for (const dz of [-0.31, 0.31]) addCylinder(group, 0.032, 0.02, 0.1, [x + side * 1.01, 0.05, z + dz], woodMat, 14);
    }
  }

  if (has('living_sofa_l')) {
    // L-shaped right-chaise sofa (261 x 169 x 86 cm). Backrest at +Z, chaise extends toward -Z.
    const x = xAt(0.66), z = zAt(0.70);
    addBox(group, [2.56, 0.28, 0.84], [x, 0.24, z + 0.40], fabricMat, 0, 0.04);
    addBox(group, [0.84, 0.28, 1.66], [x + 0.84, 0.24, z], fabricMat, 0, 0.04);
    addBox(group, [2.58, 0.56, 0.18], [x, 0.58, z + 0.74], fabricMat, 0, 0.05);
    addBox(group, [0.18, 0.44, 0.86], [x - 1.21, 0.44, z + 0.38], fabricMat, 0, 0.04);
    addBox(group, [0.18, 0.44, 0.94], [x + 1.21, 0.44, z + 0.34], fabricMat, 0, 0.04);
    for (const [dx, dz] of [[-1.12, 0.72], [1.12, 0.72], [-1.12, 0.04], [0.50, -0.74], [1.12, -0.74]]) {
      addCylinder(group, 0.026, 0.018, 0.12, [x + dx, 0.06, z + dz], woodMat, 12);
    }
  }

  if (has('lounge_chair')) {
    // Bentwood lounge chair + angled ottoman (74 x 116 x 86 cm). Backrest at +Z, ottoman at -Z.
    const x = xAt(0.28), z = zAt(0.74);
    addBox(group, [0.68, 0.22, 0.62], [x, 0.36, z + 0.24], fabricMat, 0, 0.05);
    addBox(group, [0.66, 0.48, 0.16], [x, 0.62, z + 0.48], fabricMat, 0, 0.05);
    addBox(group, [0.56, 0.18, 0.44], [x, 0.32, z - 0.36], fabricMat, 0, 0.04);
    for (const dx of [-0.33, 0.33]) {
      addBox(group, [0.04, 0.54, 0.60], [x + dx, 0.28, z + 0.22], woodMat, 0, 0.01);
    }
    for (const [dx, dz] of [[-0.22, -0.50], [0.22, -0.50], [-0.22, -0.22], [0.22, -0.22]]) {
      addCylinder(group, 0.018, 0.013, 0.24, [x + dx, 0.12, z + dz], woodMat, 12);
    }
  }

  if (has('shoe_cabinet')) {
    // Floating entryway shoe cabinet + bench (160 x 39 x 210 cm). Back at -Z, front faces +Z.
    const x = xAt(0.18), z = zAt(0.14);
    addBox(group, [1.52, 0.18, 0.12], [x, 0.09, z - 0.12], darkMat, 0, 0.005);
    addBox(group, [1.08, 0.74, 0.38], [x - 0.26, 0.55, z], cabinetMat, 0, 0.01);
    addBox(group, [1.08, 0.42, 0.36], [x - 0.26, 1.13, z - 0.01], woodMat, 0, 0.008);
    addBox(group, [1.08, 0.76, 0.38], [x - 0.26, 1.72, z], cabinetMat, 0, 0.01);
    addBox(group, [0.52, 0.28, 0.38], [x + 0.54, 0.32, z], cabinetMat, 0, 0.01);
    addBox(group, [0.50, 0.07, 0.36], [x + 0.54, 0.48, z], fabricMat, 0, 0.02);
    addBox(group, [0.52, 1.92, 0.04], [x + 0.54, 1.14, z - 0.17], woodMat, 0, 0.006);
  }

  if (has('sideboard')) {
    // Scandinavian fluted sideboard / credenza (158 x 44 x 84 cm). Back at -Z, doors face +Z.
    const x = xAt(0.82), z = zAt(0.18);
    addBox(group, [1.56, 0.64, 0.42], [x, 0.51, z], cabinetMat, 0, 0.014);
    addBox(group, [1.58, 0.03, 0.44], [x, 0.835, z], woodMat, 0, 0.008);
    for (const [dx, dz] of [[-0.68, -0.14], [0.68, -0.14], [-0.68, 0.14], [0.68, 0.14]]) {
      addCylinder(group, 0.022, 0.014, 0.19, [x + dx, 0.095, z + dz], woodMat, 12);
    }
  }

  if (has('vanity_desk')) {
    // Bedroom dressing vanity + circular mirror + pouf stool (106 x 60 x 133 cm). Back at -Z, front faces +Z.
    const x = xAt(0.24), z = zAt(0.18);
    addBox(group, [1.06, 0.14, 0.46], [x, 0.69, z - 0.04], woodMat, 0, 0.012);
    for (const [dx, dz] of [[-0.46, -0.20], [0.46, -0.20], [-0.46, 0.14], [0.46, 0.14]]) {
      addCylinder(group, 0.02, 0.014, 0.72, [x + dx, 0.36, z + dz], woodMat, 12);
    }
    const vMirror = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.018, 32), metalMat);
    vMirror.rotation.x = Math.PI / 2;
    vMirror.position.set(x, 1.07, z - 0.19);
    group.add(vMirror);
    addCylinder(group, 0.19, 0.18, 0.43, [x + 0.05, 0.215, z + 0.14], fabricMat, 24);
  }

  if (has('plant_monstera')) {
    // Lush Monstera deliciosa on crossed oak stand (82 x 82 x 115 cm)
    const x = xAt(0.84), z = zAt(0.82);
    addCylinder(group, 0.165, 0.15, 0.34, [x, 0.30, z], ceramicMat, 24);
    for (const [dx, dz] of [[-0.14, -0.14], [0.14, -0.14], [-0.14, 0.14], [0.14, 0.14]]) {
      addCylinder(group, 0.016, 0.014, 0.34, [x + dx, 0.17, z + dz], woodMat, 10);
    }
    const foliageMat = new THREE.MeshStandardMaterial({ color: 0x3f6438, roughness: 0.68 });
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.36, 18, 14), foliageMat);
    canopy.scale.set(1.12, 0.95, 1.12);
    canopy.position.set(x, 0.82, z);
    canopy.castShadow = true;
    group.add(canopy);
  }

  const profile = transform?.planProfile;
  if (has('living_coffee_table') && profile?.kind === 'coffee') {
    const width = THREE.MathUtils.clamp(transform.dimensions?.width ?? 100, 60, 165);
    const depth = THREE.MathUtils.clamp(transform.dimensions?.depth ?? 55, 34, 90);
    buildCoffeeTable(group, width / 100, depth / 100, profile.radiusFraction, woodMat, metalMat);
    group.children.forEach(child => { child.position.x += xAt(0.66); child.position.z += zAt(0.72) - 1.28; });
  } else if (has('living_coffee_table')) {
    const x = xAt(0.66), z = zAt(0.72) - 1.28;
    // Chamfered round tabletop & slim lower tray
    addCylinder(group, 0.42, 0.41, 0.045, [x, 0.355, z], woodMat, 40);
    addCylinder(group, 0.3, 0.3, 0.02, [x, 0.14, z], woodMat, 32);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      addCylinder(group, 0.018, 0.014, 0.34, [x + Math.cos(a) * 0.27, 0.17, z + Math.sin(a) * 0.27], metalMat, 12);
    }
  }

  if (has('living_tv_console')) {
    const x = xAt(0.78), z = zAt(0.45);
    // Low media cabinet with legs, 3 recessed door fronts, and slim metal handles
    addBox(group, [1.7, 0.34, 0.34], [x, 0.27, z], woodMat, 0, 0.015);
    for (const dx of [-0.72, 0.72]) for (const dz of [-0.11, 0.11]) {
      addCylinder(group, 0.016, 0.012, 0.1, [x + dx, 0.05, z + dz], metalMat, 10);
    }
    for (const dx of [-0.54, 0, 0.54]) {
      addBox(group, [0.51, 0.27, 0.014], [x + dx, 0.27, z + 0.174], woodMat, 0, 0.005);
      addBox(group, [0.1, 0.012, 0.014], [x + dx, 0.36, z + 0.184], metalMat);
    }
    // Thin-bezel TV with glossy screen & central stand
    addBox(group, [0.36, 0.018, 0.18], [x, 0.45, z - 0.04], metalMat, 0, 0.005);
    addBox(group, [0.08, 0.15, 0.03], [x, 0.53, z - 0.06], darkMat);
    const tvWidth = profile?.kind === 'media' ? 1.7 * profile.screenWidthRatio : 1.46;
    // Only the screen width is visible on plan. Keep the stand and infer a 16:9 panel.
    const tvHeight = profile?.kind === 'media'
      ? profile.screenWidthCm / 100 * 9 / 16 : 0.76;
    const tvY = 0.56 + tvHeight / 2;
    addBox(group, [tvWidth, tvHeight, 0.032], [x, tvY, z - 0.07], darkMat, 0, 0.01);
    addBox(group, [tvWidth - 0.05, tvHeight - 0.05, 0.008], [x, tvY, z - 0.051], screenMat);
  }

  if (has('bedroom_bed')) {
    const x = xAt(0.27), z = zAt(0.25);
    // Wooden platform base + tapered legs
    addBox(group, [1.56, 0.18, 2.0], [x, 0.19, z], woodMat, 0, 0.02);
    for (const sx of [-0.7, 0.7]) for (const sz of [-0.9, 0.9]) {
      addCylinder(group, 0.028, 0.02, 0.1, [x + sx, 0.05, z + sz], woodMat, 12);
    }
    // Plush mattress
    addBox(group, [1.46, 0.21, 1.86], [x, 0.39, z], linenMat, 0, 0.06);
    // Upholstered headboard with vertical stitch channels
    addBox(group, [1.62, 0.92, 0.13], [x, 0.56, z - 0.99], fabricMat, 0, 0.045);
    for (const dx of [-0.46, 0, 0.46]) {
      addBox(group, [0.42, 0.76, 0.035], [x + dx, 0.6, z - 0.915], fabricMat, 0, 0.016);
    }
    // Layered duvet + bed runner
    addBox(group, [1.52, 0.12, 1.38], [x, 0.51, z + 0.24], linenMat, 0, 0.055);
    addBox(group, [1.54, 0.06, 0.44], [x, 0.575, z + 0.66], accentMat, 0, 0.028);
    // Plump sleeping pillows + angled accent pillows
    for (const side of [-1, 1]) {
      addBox(group, [0.56, 0.13, 0.36], [x + side * 0.37, 0.56, z - 0.72], linenMat, 0, 0.06);
      const cushion = addBox(group, [0.34, 0.3, 0.11], [x + side * 0.32, 0.7, z - 0.56], accentMat, side * 0.12, 0.05);
      cushion.rotation.x = -0.26;
    }
  }

  if (has('bedroom_stands')) {
    const x = xAt(0.27), z = zAt(0.25);
    for (const side of [-1, 1]) {
      const sx = x + side * 1.0, sz = z - 0.76;
      addBox(group, [0.38, 0.36, 0.36], [sx, 0.26, sz], woodMat, 0, 0.018);
      addBox(group, [0.32, 0.13, 0.014], [sx, 0.33, sz + 0.184], woodMat, 0, 0.005);
      addBox(group, [0.32, 0.13, 0.014], [sx, 0.17, sz + 0.184], woodMat, 0, 0.005);
      addBox(group, [0.08, 0.012, 0.016], [sx, 0.33, sz + 0.195], metalMat);
      addBox(group, [0.08, 0.012, 0.016], [sx, 0.17, sz + 0.195], metalMat);
      for (const lx of [-0.14, 0.14]) for (const lz of [-0.13, 0.13]) {
        addCylinder(group, 0.014, 0.01, 0.08, [sx + lx, 0.04, sz + lz], metalMat, 10);
      }
    }
  }

  if (has('dining_set')) {
    const x = xAt(0.38), z = zAt(0.64);
    // The fallback and Blender set have different chair depths. Use each
    // set's own envelope to preserve the tabletop-to-chair ratio.
    const topDepth = profile?.kind === 'dining' ? 1.525 * profile.topDepthRatio : 0.84;
    addBox(group, [1.28, 0.055, topDepth], [x, 0.745, z], woodMat, 0, 0.02);
    for (const lx of [-0.54, 0.54]) for (const lz of [-topDepth * 0.39, topDepth * 0.39]) {
      addCylinder(group, 0.026, 0.018, 0.72, [x + lx, 0.36, z + lz], woodMat, 14);
    }
    const chairOffsets: Array<[number, number]> = transform?.planCenterPx
      ? [[-0.32, -0.56], [0.32, -0.56], [-0.32, 0.56], [0.32, 0.56]]
      : [[-0.82, 0], [0.82, 0], [0, -0.62], [0, 0.62]];
    chairOffsets.forEach(([ox, oz]) => {
      const cx = x + ox, cz = z + oz;
      // Upholstered seat pad + 4 slim legs + angled backrest
      addBox(group, [0.38, 0.055, 0.38], [cx, 0.44, cz], fabricMat, 0, 0.022);
      for (const lx of [-0.15, 0.15]) for (const lz of [-0.15, 0.15]) {
        addCylinder(group, 0.014, 0.011, 0.42, [cx + lx, 0.21, cz + lz], woodMat, 10);
      }
      const back = addBox(
        group,
        [0.37, 0.38, 0.045],
        [cx + (oz ? 0 : Math.sign(ox) * 0.165), 0.66, cz + Math.sign(oz) * 0.165],
        fabricMat,
        oz ? 0 : Math.PI / 2,
        0.02,
      );
      if (oz) back.rotation.x = Math.sign(oz) * 0.08;
      else back.rotation.z = -Math.sign(ox) * 0.08;
    });
  }

  if (has('office_desk')) {
    const x = xAt(0.32), z = zAt(0.44);
    const deskStart = group.children.length;
    addBox(group, [1.2, 0.045, 0.6], [x, 0.74, z], woodMat, 0, 0.015);
    for (const xOff of [-0.52, 0.52]) for (const zOff of [-0.23, 0.23]) {
      addBox(group, [0.036, 0.72, 0.036], [x + xOff, 0.36, z + zOff], metalMat, 0, 0.008);
    }
    // Monitor on desk
    addBox(group, [0.16, 0.014, 0.13], [x, 0.77, z - 0.14], metalMat, 0, 0.004);
    addBox(group, [0.035, 0.14, 0.024], [x, 0.84, z - 0.16], metalMat);
    addBox(group, [0.56, 0.33, 0.024], [x, 1.04, z - 0.15], darkMat, 0, 0.008);
    addBox(group, [0.53, 0.3, 0.006], [x, 1.04, z - 0.136], screenMat);
    // Ergonomic chair
    const chairStart = group.children.length;
    const cz = z + 0.62;
    addCylinder(group, 0.24, 0.24, 0.03, [x, 0.03, cz], metalMat, 16);
    addCylinder(group, 0.025, 0.025, 0.4, [x, 0.23, cz], metalMat, 12);
    addBox(group, [0.44, 0.065, 0.44], [x, 0.45, cz], darkMat, 0, 0.025);
    const chairBack = addBox(group, [0.42, 0.46, 0.055], [x, 0.72, cz + 0.19], darkMat, 0, 0.022);
    chairBack.rotation.x = 0.08;
    if (profile?.kind === 'desk') {
      group.children[deskStart].name = 'DeskTop';
      group.children.slice(chairStart).forEach((child, i) => { child.name = 'DeskChair' + i; });
      fitDesk(group, profile);
    }
  }

  if (has('wardrobe')) {
    const size=furnitureSize(wardrobeBase,transform);
    const w=size.width/100,d=size.depth/100,h=size.height/100;
    const x=xAt(0.17), z=zAt(0.37), count=doorCount(size.width);
    const panel=Math.min(.02,d/4), gap=Math.min(.004,w/10,h/10);
    const plinth = Math.min(0.08, h * 0.08);
    // Recessed plinth kickplate + main cabinet carcass
    addBox(group, [w - 0.02, plinth, d - 0.04], [x, plinth / 2, z - 0.01], darkMat);
    addBox(group, [w, h - plinth, d - panel], [x, plinth + (h - plinth) / 2, z - panel / 2], cabinetMat, 0, 0.006);
    for(let i=0;i<count;i++){
      const cx=x-w/2+(i+.5)*w/count;
      addBox(group,[w/count-gap,h-plinth-gap,panel],[cx,plinth+(h-plinth)/2,z+d/2-panel/2],cabinetMat,0,0.004);
      const handleX=cx+(i%2?-1:1)*w/count*.38;
      addBox(group,[Math.min(.014,w/10),Math.min(.32,h*.35),Math.min(.016,panel)],[handleX,Math.min(1.08,h*0.52),z+d/2+0.004],metalMat,0,0.004);
    }
  }

  if (has('bookcase')) {
    const x = xAt(0.82), z = zAt(0.28);
    addBox(group, [1.45, 1.85, 0.024], [x, 0.925, z - 0.13], woodMat);
    for (const side of [-1, 1]) {
      addBox(group, [0.04, 1.85, 0.3], [x + side * 0.705, 0.925, z], woodMat, 0, 0.006);
      addBox(group, [1.38, 0.04, 0.3], [x, 0.925 + side * 0.905, z], woodMat, 0, 0.006);
    }
    const bookColors = [accentMat, linenMat, darkMat, ceramicMat];
    for (let i = 0; i < 4; i++) {
      const sy = 0.36 + i * 0.38;
      addBox(group, [1.36, 0.032, 0.29], [x, sy, z], woodMat, 0, 0.005);
      // Stylized books & ceramic decor blocks on each shelf
      const baseBookX = x - 0.52 + (i % 2) * 0.28;
      for (let b = 0; b < 5; b++) {
        const bh = 0.21 + ((i + b) % 3) * 0.03;
        addBox(group, [0.038, bh, 0.19], [baseBookX + b * 0.044, sy + 0.016 + bh / 2, z + 0.01], bookColors[(i + b) % bookColors.length], 0, 0.004);
      }
    }
  }

  if (has('curtains')) {
    // Curtain rod + pleated soft vertical drape folds
    addCylinder(group, 0.012, 0.012, widthM * 0.72, [xAt(0.5), 2.12, minZ + 0.08], metalMat, 12).rotation.z = Math.PI / 2;
    [0.22, 0.5, 0.78].forEach(ratio => {
      for (let pleat = 0; pleat < 4; pleat++) {
        addCylinder(group, 0.042, 0.048, 1.98, [xAt(ratio) + pleat * 0.075, 1.12, minZ + 0.085 + (pleat % 2) * 0.018], linenMat, 12);
      }
    });
  }

  if (has('floor_lamp')) {
    const x = xAt(0.86), z = zAt(0.76);
    addCylinder(group, 0.14, 0.16, 0.03, [x, 0.015, z], metalMat, 28);
    addCylinder(group, 0.014, 0.016, 1.44, [x, 0.74, z], metalMat, 16);
    addCylinder(group, 0.17, 0.24, 0.3, [x, 1.54, z], lampShadeMat, 28);
    const bulb = new THREE.PointLight(0xffcf91, 0.85, 5.5, 2);
    bulb.position.set(x, 1.48, z);
    group.add(bulb);
  }

  if (has('table_lamp')) {
    const x = xAt(0.35), z = zAt(0.42);
    addCylinder(group, 0.055, 0.075, 0.16, [x, 0.84, z], ceramicMat, 22);
    addCylinder(group, 0.1, 0.15, 0.18, [x, 1.0, z], lampShadeMat, 22);
  }

  if (has('plant')) {
    const x = xAt(0.84), z = zAt(0.82);
    // Ceramic pot + soil + branched stems + layered organic foliage
    addCylinder(group, 0.17, 0.135, 0.34, [x, 0.17, z], ceramicMat, 28);
    addCylinder(group, 0.155, 0.155, 0.02, [x, 0.33, z], soilMat, 20);
    const stems: Array<[number, number, number, number]> = [
      [0, 0.58, 0, 0.05],
      [-0.07, 0.5, 0.05, -0.22],
      [0.08, 0.52, -0.04, 0.25],
      [0.02, 0.66, 0.06, 0.12],
    ];
    stems.forEach(([ox, oy, oz, tilt], idx) => {
      const stemH = oy - 0.32;
      const stem = addCylinder(group, 0.008, 0.013, stemH, [x + ox * 0.5, 0.33 + stemH / 2, z + oz * 0.5], woodMat, 8);
      stem.rotation.z = tilt;
      for (let k = 0; k < 3; k++) {
        const angle = idx * 1.4 + k * 2.1;
        const leaf = new THREE.Mesh(
          new THREE.SphereGeometry(0.11, 14, 10),
          (idx + k) % 2 === 0 ? plantMat : plantLightMat,
        );
        leaf.scale.set(1.35, 0.16, 0.72);
        leaf.position.set(x + ox + Math.cos(angle) * 0.09, oy + k * 0.07, z + oz + Math.sin(angle) * 0.09);
        leaf.rotation.set(0.28, angle, 0.18);
        leaf.castShadow = true;
        leaf.receiveShadow = true;
        group.add(leaf);
      }
    });
  }

  if (has('wall_art')) {
    addBox(group, [0.88, 0.65, 0.028], [xAt(0.64), 1.38, minZ + 0.11], woodMat, 0, 0.006);
    addBox(group, [0.81, 0.58, 0.012], [xAt(0.64), 1.38, minZ + 0.124], linenMat);
    addBox(group, [0.58, 0.38, 0.012], [xAt(0.64), 1.38, minZ + 0.132], accentMat);
  }

  if (has('mirror')) {
    const x = xAt(0.42), z = maxZ - 0.25;
    addBox(group, [0.54, 1.68, 0.04], [x, 0.84, z], woodMat, 0, 0.015);
    addBox(group, [0.48, 1.60, 0.016], [x, 0.84, z + 0.02], new THREE.MeshStandardMaterial({ color: 0xe6edf2, roughness: 0.04, metalness: 0.96, envMapIntensity: 1.4 }));
  }

  if (has('vase')) {
    const x = xAt(0.66), z = zAt(0.72) - 1.28;
    addCylinder(group, 0.065, 0.095, 0.18, [x + 0.18, 0.47, z], ceramicMat, 22);
    addCylinder(group, 0.032, 0.065, 0.08, [x + 0.18, 0.59, z], ceramicMat, 22);
  }

  if (has('diffuser')) {
    const x = xAt(0.38), z = zAt(0.64);
    addCylinder(group, 0.055, 0.075, 0.16, [x - 0.18, 0.86, z], ceramicMat, 18);
    [-0.04, 0, 0.04].forEach(offset => {
      const reed = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.36, 8), woodMat);
      reed.position.set(x - 0.18 + offset, 1.08, z);
      reed.rotation.z = offset * 2.2;
      group.add(reed);
    });
  }

  if (has('bath_vanity')) {
    // Scandinavian oak vanity cabinet + ceramic countertop/vessel basin + brushed brass faucet + circular backlit mirror.
    // Back against -Z wall, front faces +Z.
    const x = xAt(0.5), z = zAt(0.5);
    const vanityMat = new THREE.MeshPhysicalMaterial({ color: 0xf7f5f0, roughness: 0.16, metalness: 0.02, clearcoat: 0.7, clearcoatRoughness: 0.12 });
    const mirrorGlassMat = new THREE.MeshStandardMaterial({ color: 0xe6edf2, roughness: 0.04, metalness: 0.96, envMapIntensity: 1.4 });
    const mirrorGlowMat = new THREE.MeshStandardMaterial({ color: 0xfff3dc, emissive: 0xffe4b8, emissiveIntensity: 0.9, roughness: 0.4 });
    // Tapered oak legs down to floor (keeps grounded=true)
    [[-0.38, -0.17], [0.38, -0.17], [-0.38, 0.17], [0.38, 0.17]].forEach(([dx, dz]) => {
      addCylinder(group, 0.022, 0.016, 0.24, [x + dx, 0.12, z + dz], woodMat, 14);
    });
    // Oak cabinet body + two drawers with brushed brass handles on +Z
    addBox(group, [0.90, 0.52, 0.46], [x, 0.50, z], cabinetMat, 0, 0.014);
    addBox(group, [0.84, 0.22, 0.018], [x, 0.61, z + 0.232], cabinetMat, 0, 0.006);
    addBox(group, [0.84, 0.22, 0.018], [x, 0.37, z + 0.232], cabinetMat, 0, 0.006);
    addBox(group, [0.16, 0.016, 0.02], [x, 0.61, z + 0.246], metalMat, 0, 0.005);
    addBox(group, [0.16, 0.016, 0.02], [x, 0.37, z + 0.246], metalMat, 0, 0.005);
    // White stone countertop + oval ceramic vessel sink
    addBox(group, [0.94, 0.04, 0.50], [x, 0.78, z + 0.005], vanityMat, 0, 0.01);
    const basinOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.13, 32), vanityMat);
    basinOuter.scale.set(1.2, 1, 0.86);
    basinOuter.position.set(x, 0.865, z + 0.02);
    basinOuter.castShadow = true;
    basinOuter.receiveShadow = true;
    group.add(basinOuter);
    const basinInner = new THREE.Mesh(
      new THREE.CylinderGeometry(0.19, 0.14, 0.02, 28),
      new THREE.MeshStandardMaterial({ color: 0xd9e0e5, roughness: 0.22, metalness: 0.05 }),
    );
    basinInner.scale.set(1.16, 1, 0.82);
    basinInner.position.set(x, 0.922, z + 0.02);
    group.add(basinInner);
    // Brushed brass gooseneck faucet
    addCylinder(group, 0.016, 0.02, 0.22, [x, 0.91, z - 0.17], metalMat, 16);
    addBox(group, [0.022, 0.022, 0.14], [x, 1.01, z - 0.11], metalMat, 0, 0.008);
    addCylinder(group, 0.011, 0.011, 0.05, [x, 0.985, z - 0.05], metalMat, 12);
    // Circular backlit Scandinavian mirror above vanity
    const glowRing = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.014, 10, 44), mirrorGlowMat);
    glowRing.position.set(x, 1.48, z - 0.232);
    group.add(glowRing);
    const vanityMirror = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.016, 40), mirrorGlassMat);
    vanityMirror.rotation.x = Math.PI / 2;
    vanityMirror.position.set(x, 1.48, z - 0.22);
    vanityMirror.castShadow = true;
    group.add(vanityMirror);
    const mirrorRim = new THREE.Mesh(new THREE.TorusGeometry(0.345, 0.014, 12, 44), metalMat);
    mirrorRim.position.set(x, 1.48, z - 0.218);
    group.add(mirrorRim);
  }

  if (has('bath_toilet')) {
    // Modern one-piece white ceramic toilet. Back cistern against -Z wall, bowl faces +Z.
    const x = xAt(0.5), z = zAt(0.5);
    const porcelainMat = new THREE.MeshPhysicalMaterial({ color: 0xf8f8f6, roughness: 0.12, metalness: 0.02, clearcoat: 0.9, clearcoatRoughness: 0.08 });
    // Cistern tank at -Z
    addBox(group, [0.38, 0.76, 0.18], [x, 0.38, z - 0.22], porcelainMat, 0, 0.032);
    // Flush button on top of cistern
    addCylinder(group, 0.024, 0.024, 0.014, [x, 0.766, z - 0.22], metalMat, 18);
    // Lower pedestal base
    addBox(group, [0.28, 0.34, 0.42], [x, 0.17, z + 0.02], porcelainMat, 0, 0.06);
    // Sculpted rounded bowl extending toward +Z
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.14, 0.22, 28), porcelainMat);
    bowl.scale.set(1, 1, 1.32);
    bowl.position.set(x, 0.32, z + 0.08);
    bowl.castShadow = true;
    bowl.receiveShadow = true;
    group.add(bowl);
    // Slim soft-close seat & lid
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.195, 0.036, 28), porcelainMat);
    lid.scale.set(1, 1, 1.32);
    lid.position.set(x, 0.445, z + 0.08);
    lid.castShadow = true;
    group.add(lid);
  }

  if (has('bath_tub')) {
    // Freestanding Scandinavian soaking tub (long axis along X) + brushed brass floor-mount filler faucet on -Z side.
    const x = xAt(0.5), z = zAt(0.5);
    const tubMat = new THREE.MeshPhysicalMaterial({ color: 0xf9f8f5, roughness: 0.14, metalness: 0.02, clearcoat: 0.85, clearcoatRoughness: 0.1 });
    const tubInteriorMat = new THREE.MeshStandardMaterial({ color: 0xdfe6ea, roughness: 0.28, metalness: 0.04 });
    // Pedestal base grounded at y=0
    addBox(group, [1.26, 0.10, 0.58], [x, 0.05, z], tubMat, 0, 0.04);
    // Main sculpted freestanding oval tub shell
    addBox(group, [1.50, 0.50, 0.74], [x, 0.33, z], tubMat, 0, 0.22);
    // Recessed interior cavity visual cue so tub reads hollow from orbit & walkthrough
    addBox(group, [1.30, 0.04, 0.54], [x, 0.568, z], tubInteriorMat, 0, 0.14);
    // Brushed brass drain accent
    addCylinder(group, 0.028, 0.028, 0.008, [x, 0.59, z], metalMat, 18);
    // Freestanding floor-mount brushed brass tub filler on -Z side
    addCylinder(group, 0.024, 0.032, 0.84, [x, 0.42, z - 0.41], metalMat, 16);
    addBox(group, [0.026, 0.024, 0.18], [x, 0.83, z - 0.33], metalMat, 0, 0.008);
    addCylinder(group, 0.012, 0.012, 0.05, [x, 0.805, z - 0.25], metalMat, 12);
  }

  if (has('single_bed')) {
    const x = xAt(0.5), z = zAt(0.5);
    addBox(group, [1.04, 0.16, 1.92], [x, 0.20, z + 0.02], woodMat, 0, 0.016);
    addBox(group, [1.08, 0.90, 0.095], [x, 0.53, z - 0.93], woodMat, 0, 0.02);
    addBox(group, [0.98, 0.21, 1.84], [x, 0.375, z + 0.02], linenMat, 0, 0.04);
    addBox(group, [1.02, 0.06, 0.48], [x, 0.49, z + 0.58], accentMat, 0, 0.02);
    addBox(group, [0.64, 0.16, 0.36], [x, 0.56, z - 0.68], linenMat, 0, 0.05);
  }

  if (has('entry_bench')) {
    const x = xAt(0.5), z = zAt(0.5);
    addBox(group, [0.88, 0.04, 0.36], [x, 0.39, z], woodMat, 0, 0.01);
    addBox(group, [0.84, 0.065, 0.33], [x, 0.435, z], fabricMat, 0, 0.02);
    addBox(group, [0.78, 0.02, 0.26], [x, 0.14, z], woodMat, 0, 0.004);
    for (const lx of [-0.38, 0.38]) for (const lz of [-0.14, 0.14]) {
      addCylinder(group, 0.018, 0.014, 0.38, [x + lx, 0.19, z + lz], woodMat, 12);
    }
  }

  if (has('washer_dryer')) {
    const x = xAt(0.5), z = zAt(0.5);
    addBox(group, [0.60, 0.85, 0.60], [x, 0.425, z], ceramicMat, 0, 0.014);
    const door = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.05, 28), darkMat);
    door.rotation.x = Math.PI / 2;
    door.position.set(x, 0.425, z + 0.29);
    group.add(door);
  }

  if (has('shower_screen')) {
    const x = xAt(0.5), z = zAt(0.5);
    const glassMat = createWindowGlassMaterial();
    addBox(group, [1.20, 0.05, 0.08], [x, 0.025, z], ceramicMat, 0, 0.006);
    addBox(group, [1.20, 0.045, 0.05], [x, 2.025, z], darkMat, 0, 0.004);
    addBox(group, [0.03, 1.98, 0.045], [x - 0.585, 1.04, z], darkMat, 0, 0.003);
    addBox(group, [0.03, 1.98, 0.045], [x + 0.585, 1.04, z], darkMat, 0, 0.003);
    addBox(group, [1.14, 1.94, 0.01], [x, 1.04, z], glassMat, 0, 0.001);
  }

  const bounds = new THREE.Box3().setFromObject(group);
  if (!bounds.isEmpty()) {
    const center = bounds.getCenter(new THREE.Vector3());
    // Keep floor-standing furniture grounded through scaling and rotation.
    const grounded = bounds.min.y < 0.12 && !has('area_rug');
    if (grounded) {
      center.y = bounds.min.y;
    }
    group.children.forEach(child => child.position.sub(center));
    const at = transform?.planCenterPx
      ? modelPoint(layout, transform.planCenterPx)
      : { x: center.x*100, y: center.z*100 };
    const span=bounds.getSize(new THREE.Vector3()).multiplyScalar(100);
    const base=kitchen ? modules[kitchen].base : has('wardrobe') ? wardrobeBase : {width:span.x,depth:span.z,height:span.y};
    const size=furnitureSize(base,transform);
    group.userData={base,size,grounded,planProfile:profile};
    const { halfX, halfZ: halfY } = computeRotatedHalfExtents(size.width, size.depth, transform?.rotationDeg ?? 0);
    const anchor = transform?.originCm ?? (transform?.planAnchorPx
      ? modelPoint(layout, transform.planAnchorPx)
      : grounded ? fitInitialPosition(layout, targetRoom?.id ?? null, at.x, at.y, halfX, halfY) : at);
    group.position.set(
      (anchor.x + (transform?.offsetXcm ?? 0))/100,
      grounded ? lift/100 : center.y,
      (anchor.y + (transform?.offsetZcm ?? 0))/100,
    );
    group.rotation.y = THREE.MathUtils.degToRad(transform?.rotationDeg ?? 0);
    group.scale.set(size.width/span.x,size.height ? size.height/span.y : 1,size.depth/span.z);
    group.userData.savedScale=group.scale.toArray();
    // Extend range hood chimney duct cleanly to ceiling so it never floats disconnected in Walkthrough
    if (kitchen === 'kitchen_hood') {
      const gapCm = roomHeightCm - (lift + size.height) - 0.5;
      if (gapCm > 1.5) {
        const sx = Math.max(0.01, group.scale.x);
        const sy = Math.max(0.01, group.scale.y);
        const sz = Math.max(0.01, group.scale.z);
        const ductW = ((size.width / 100) * 0.42) / sx;
        const ductH = (gapCm / 100) / sy;
        const ductD = ((size.depth / 100) * 0.52) / sz;
        const duct = new THREE.Mesh(new THREE.BoxGeometry(ductW, ductH, ductD), applianceSteelMat);
        duct.position.set(0, (size.height / 100) / sy + ductH / 2, (-(size.depth / 100) * 0.22) / sz);
        duct.castShadow = true;
        duct.receiveShadow = true;
        duct.name = 'InstallationDuct';
        duct.userData.isInstallationDuct = true;
        group.add(duct);
      }
    }
  }
  return group;
};

export const FloorPlanEmptyViewer: React.FC<FloorPlanEmptyViewerProps> = ({
  controls,
  layout,
  heightCm,
  onPlacementWarnings, onMeasurements, onOpenAISettings, sizePreview,
  onCalibrate,
  roomFurniture,
  style = DesignStyle.SCANDINAVIAN,
  targetRoomId = null,
  onSelectRoom,
  onFocusRoomChange,
  onRenderFocusedRoom,
  projectManager,
  furnitureTransforms = {},
  selectedFurnishing = null,
  onSelectFurnishing,
  onFurnitureTransformChange,
  onDeleteFurnishing,
  realScenes = [],
  onSaveWalkCapture,
  persistedCustomGlbs = [],
  onCustomGlbsChange,
  scenePrefs,
  onScenePrefsChange,
  onRegisterSnapshotCapture,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const projectJsonInputRef = useRef<HTMLInputElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const furnitureGroupsRef = useRef<THREE.Group[]>([]);
  const cameraRigRef = useRef<{ camera: THREE.PerspectiveCamera; controls: OrbitControls; bounds: THREE.Box3 } | null>(null);
  const [cameraView, setCameraView] = useState<'perspective' | 'top' | 'front'>('perspective');
  const [focusedRoomId, setFocusedRoomId] = useState<string | null>(null);
  const focusedRoomIdRef = useRef<string | null>(null);
  focusedRoomIdRef.current = focusedRoomId;
  const focusedRoomBoundsRef = useRef<THREE.Box3 | null>(null);
  const focusedFloorRef = useRef<THREE.Mesh | null>(null);
  const prevFocusedRoomIdRef = useRef<string | null>(null);
  const activeRoomRef = useRef(targetRoomId);
  activeRoomRef.current = targetRoomId;
  const onSelectRoomRef = useRef(onSelectRoom);
  onSelectRoomRef.current = onSelectRoom;
  const onFocusRoomChangeRef = useRef(onFocusRoomChange);
  onFocusRoomChangeRef.current = onFocusRoomChange;
  const cameraViewRef = useRef(cameraView);
  const onSelectFurnishingRef = useRef(onSelectFurnishing);
  const onFurnitureTransformChangeRef = useRef(onFurnitureTransformChange);
  const onDeleteFurnishingRef = useRef(onDeleteFurnishing);
  onDeleteFurnishingRef.current = onDeleteFurnishing;
  const onCustomGlbsChangeRef = useRef(onCustomGlbsChange);
  onCustomGlbsChangeRef.current = onCustomGlbsChange;
  const onScenePrefsChangeRef = useRef(onScenePrefsChange);
  const onRegisterSnapshotCaptureRef = useRef(onRegisterSnapshotCapture);
  onRegisterSnapshotCaptureRef.current = onRegisterSnapshotCapture;
  onScenePrefsChangeRef.current = onScenePrefsChange;
  const furnitureTransformsRef = useRef(furnitureTransforms);
  const roomFurnitureRef = useRef(roomFurniture);
  roomFurnitureRef.current = roomFurniture;
  const selectedFurnishingRef = useRef(selectedFurnishing);
  selectedFurnishingRef.current = selectedFurnishing;
  const selectionHelperRef = useRef<THREE.BoxHelper | null>(null);

  useEffect(() => {
    onSelectFurnishingRef.current = onSelectFurnishing;
  }, [onSelectFurnishing]);

  useEffect(() => {
    onFurnitureTransformChangeRef.current = onFurnitureTransformChange;
    furnitureTransformsRef.current = furnitureTransforms;
  }, [furnitureTransforms, onFurnitureTransformChange]);

  const applyCameraView = useCallback((view: 'perspective' | 'top' | 'front') => {
    cameraViewRef.current = view;
    setCameraView(view);
    const rig = cameraRigRef.current;
    if (!rig) return;
    const { camera, controls } = rig;
    const bounds = focusedRoomBoundsRef.current ?? rig.bounds;
    const size = bounds.getSize(new THREE.Vector3());
    bounds.getCenter(controls.target);
    controls.enableRotate = view === 'perspective';
    camera.fov = view === 'perspective' ? 45 : 3;
    const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
    const distance = view === 'perspective'
      ? size.length() / (2 * Math.sin(Math.atan(Math.tan(halfFov) * Math.min(1, camera.aspect))))
      : Math.max(size.x / camera.aspect, view === 'top' ? size.z : size.y) * 0.6 / Math.tan(halfFov) + size.length()/2;
    camera.far = Math.max(100, distance * 8);
    camera.near = Math.max(0.01, distance / 1000);
    camera.updateProjectionMatrix();
    if (view === 'top') camera.position.set(0,1,0.00001);
    else if (view === 'front') camera.position.set(0,0,1);
    else camera.position.set(0.48,1,0.68);
    camera.position.setLength(distance).add(controls.target);
    camera.lookAt(controls.target);
    controls.update();
  }, []);

  const [walking, setWalking] = useState(false);
  const [localScenePrefs, setLocalScenePrefs] = useState<SceneMaterialPrefs>(() => ({
    ...DEFAULT_SCENE_PREFS,
    ...(scenePrefs ?? {}),
    roomFloorFinishes: { ...(scenePrefs?.roomFloorFinishes ?? {}) },
    roomWallFinishes: { ...(scenePrefs?.roomWallFinishes ?? {}) },
  }));
  const activePrefs = scenePrefs ?? localScenePrefs;
  const { theme } = useStudioTheme();
  const { lightingPreset, floorFinish, roomFloorFinishes, wallFinish, cabinetFinish } = activePrefs;
  const roomWallFinishes = activePrefs.roomWallFinishes ?? {};
  const renderQuality: RenderQualityPreset = activePrefs.renderQuality ?? detectDefaultRenderQuality();
  const renderQualityRef = useRef<RenderQualityPreset>(renderQuality);
  renderQualityRef.current = renderQuality;
  const [contextLost, setContextLost] = useState(false);
  const [recoveryNonce, setRecoveryNonce] = useState(0);
  const [floorEditScope, setFloorEditScope] = useState<'whole' | 'room'>('whole');
  const [wallEditScope, setWallEditScope] = useState<'whole' | 'room'>('whole');
  useEffect(() => {
    setFocusedRoomId((prev) => {
      const next = prev && layout.rooms.some((r) => r.id === prev) ? prev : null;
      if (next !== prev) onFocusRoomChangeRef.current?.(next);
      return next;
    });
  }, [layout]);
  const handleSelectFocusRoom = useCallback((roomId: string | null) => {
    setFocusedRoomId(roomId);
    onFocusRoomChangeRef.current?.(roomId);
    if (roomId) {
      setFloorEditScope('room');
      setWallEditScope('room');
      onSelectRoomRef.current?.(roomId);
      if (selectedFurnishingRef.current && activeRoomRef.current !== roomId) {
        onSelectFurnishingRef.current?.(null, null);
      }
      setSelectedCustomGlbId(null);
    } else {
      setFloorEditScope('whole');
      setWallEditScope('whole');
    }
  }, []);
  const updateScenePrefs = useCallback((updater: (prev: SceneMaterialPrefs) => SceneMaterialPrefs) => {
    const base = scenePrefs ?? localScenePrefs;
    const next = updater(base);
    setLocalScenePrefs(next);
    onScenePrefsChangeRef.current?.(next);
  }, [scenePrefs, localScenePrefs]);
  const setLightingPreset = (v: SceneLightingPreset) => updateScenePrefs((p) => ({ ...p, lightingPreset: v }));
  const setFloorFinish = (v: FloorFinishPreset) => updateScenePrefs((p) => ({ ...p, floorFinish: v }));
  const setRoomFloorFinish = (roomId: string, v: FloorFinishPreset | null) =>
    updateScenePrefs((p) => {
      const nextMap = { ...p.roomFloorFinishes };
      if (v === null) delete nextMap[roomId];
      else nextMap[roomId] = v;
      return { ...p, roomFloorFinishes: nextMap };
    });
  const setWallFinish = (v: WallFinishPreset) => updateScenePrefs((p) => ({ ...p, wallFinish: v }));
  const setRoomWallFinish = (roomId: string, v: WallFinishPreset | null) =>
    updateScenePrefs((p) => {
      const nextMap = { ...(p.roomWallFinishes ?? {}) };
      if (v === null) delete nextMap[roomId];
      else nextMap[roomId] = v;
      return { ...p, roomWallFinishes: nextMap };
    });
  const setCabinetFinish = (v: CabinetFinishPreset) => updateScenePrefs((p) => ({ ...p, cabinetFinish: v }));
  const setRenderQuality = (v: RenderQualityPreset) => updateScenePrefs((p) => ({ ...p, renderQuality: v }));
  const [wallSnapEnabled, setWallSnapEnabled] = useState(true);
  const wallSnapRef = useRef(wallSnapEnabled);
  wallSnapRef.current = wallSnapEnabled;
  const [liveClearances, setLiveClearances] = useState<{
    snappedX: boolean;
    snappedZ: boolean;
    clearances: ClearanceSegment[];
  } | null>(null);
  const [liveRotation, setLiveRotation] = useState<{
    deg: number;
    snapped: boolean;
  } | null>(null);
  const rotationGizmoRef = useRef<{
    root: THREE.Group;
    hitMesh: THREE.Mesh;
    knobMesh: THREE.Mesh;
    targetGroup: THREE.Group;
    key?: EmptyRoomFurnishingKey;
    roomId?: string | null;
    customGlbId?: string;
  } | null>(null);
  const [showDimensions, setShowDimensions] = useState(true);
  const dimensionCalloutRef = useRef<THREE.Group | null>(null);
  const [showPlanDetails, setShowPlanDetails] = useState(false);
  const [showSpecModal, setShowSpecModal] = useState(false);
  type Inspection = { items: Furnishing[]; hint?: CirculationHint };
  const [circulation, setCirculation] = useState<Inspection | null>(null);
  const [suggestion, setSuggestion] = useState<Inspection | null>(null);
  function circulationSnapshot() {
    const items = furnitureGroupsRef.current.flatMap<Furnishing>(group => {
      const { kind, roomId, grounded } = group.userData;
      if (['area_rug', 'curtains', 'table_lamp', 'wall_art', 'mirror', 'vase', 'diffuser'].includes(kind)) return [];
      const key = group.userData.furnishingKey as EmptyRoomFurnishingKey;
      const size = group.userData.size as FurnitureSize;
      const label = (FLOOR_PLAN_FURNISHING_ITEMS.find(item => item.key === kind)?.name ?? kind)
        + (key.includes('#') ? ' ' + key.split('#')[1] : '');
      const bottom = group.position.y * 100 - (grounded ? 0 : size.height / 2);
      const item = { key, roomId, label, bottom, top: bottom + size.height,
        x: group.position.x * 100, y: group.position.z * 100, angle: -group.rotation.y,
        width: size.width, depth: size.depth };
      if (kind !== 'bedroom_stands') return [item];
      // Two separate 38 cm units with centres 200 cm apart before scaling.
      return [-1, 1].map(side => {
        const offset = side * item.width * 100 / 238;
        return { ...item, width: item.width * 38 / 238,
          x: item.x + offset * Math.cos(item.angle), y: item.y + offset * Math.sin(item.angle) };
      });
    });
    for (const asset of customGlbsRef.current) {
      items.push({ custom: asset.id, label: asset.name, roomId: null,
        x: asset.xCm, y: asset.zCm, angle: -THREE.MathUtils.degToRad(asset.rotationDeg),
        width: asset.baseWidthCm * asset.scale, depth: asset.baseDepthCm * asset.scale,
        bottom: 0, top: asset.baseHeightCm * asset.scale });
    }
    return items;
  }
  function openCirculation() {
    setOpenMenu(null);
    setCirculation({ items: circulationSnapshot() });
  }
  const [openMenu, setOpenMenu] = useState<StudioMenu | null>(null);
  const [customGlbs, setCustomGlbs] = useState<CustomGlbAsset[]>([]);
  const [selectedCustomGlbId, setSelectedCustomGlbId] = useState<string | null>(null);
  const [glbError, setGlbError] = useState<string | null>(null);
  const [glbLoading, setGlbLoading] = useState(false);
  const [isDraggingGlb, setIsDraggingGlb] = useState(false);
  const glbInputRef = useRef<HTMLInputElement | null>(null);
  const imageTo3DInputRef = useRef<HTMLInputElement | null>(null);
  const imageTo3DAbortRef = useRef<AbortController | null>(null);
  const [showImageTo3DModal, setShowImageTo3DModal] = useState(false);
  const [imageTo3DFile, setImageTo3DFile] = useState<File | null>(null);
  const [imageTo3DPreviewUrl, setImageTo3DPreviewUrl] = useState<string | null>(null);
  const [imageTo3DName, setImageTo3DName] = useState('');
  const [imageTo3DProgress, setImageTo3DProgress] = useState<ImageTo3DProgress | null>(null);
  const [imageTo3DError, setImageTo3DError] = useState<string | null>(null);
  const customGlbsRef = useRef<CustomGlbAsset[]>([]);
  customGlbsRef.current = customGlbs;
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [modelSizes, setModelSizes] = useState<ModelSizesByRoom>(() => new Map());

  const emitPersistedGlbs = useCallback((assets: CustomGlbAsset[]) => {
    onCustomGlbsChangeRef.current?.(
      assets.map(({ id, name, file, xCm, zCm, rotationDeg, scale }) => ({
        id,
        name,
        file,
        xCm,
        zCm,
        rotationDeg,
        scale,
      })),
    );
  }, []);

  // Hydrate persisted .glb assets restored from IndexedDB without losing local scene meshes
  useEffect(() => {
    let active = true;
    const syncHydrated = async () => {
      const existingIds = new Set(customGlbsRef.current.map((a) => a.id));
      const wantedIds = new Set(persistedCustomGlbs.map((p) => p.id));

      // Remove any local assets that were cleared externally (e.g., new floor plan uploaded)
      const toRemove = customGlbsRef.current.filter((a) => !wantedIds.has(a.id));
      if (toRemove.length > 0) {
        for (const asset of toRemove) {
          sceneRef.current?.remove(asset.group);
          disposeCustomGlbGroup(asset.group);
        }
        setCustomGlbs((prev) => prev.filter((a) => wantedIds.has(a.id)));
        setSelectedCustomGlbId((prev) => (prev && wantedIds.has(prev) ? prev : null));
        invalidate.current();
      }

      // Load any newly restored persisted GLBs not yet in memory
      const missing = persistedCustomGlbs.filter((p) => !existingIds.has(p.id));
      if (missing.length === 0) return;

      const loaded: CustomGlbAsset[] = [];
      for (const item of missing) {
        try {
          const asset = await loadCustomGlbFile(item.file, { x: item.xCm, z: item.zCm }, {
            id: item.id,
            name: item.name,
            rotationDeg: item.rotationDeg,
            scale: item.scale,
          });
          if (!active) {
            disposeCustomGlbGroup(asset.group);
            return;
          }
          sceneRef.current?.add(asset.group);
          loaded.push(asset);
        } catch {
          // Ignore corrupted cached asset instead of blocking viewer
        }
      }
      if (active && loaded.length > 0) {
        setCustomGlbs((prev) => {
          const seen = new Set(prev.map((a) => a.id));
          return [...prev, ...loaded.filter((a) => !seen.has(a.id))];
        });
        invalidate.current();
      }
    };
    void syncHydrated();
    return () => { active = false; };
  }, [persistedCustomGlbs]);

  useEffect(() => {
    return () => {
      customGlbsRef.current.forEach((asset) => disposeCustomGlbGroup(asset.group));
    };
  }, []);

  const walkRig = useRef<WalkRig | null>(null);
  const walkingRef = useRef(false);
  const lightingPresetRef = useRef<SceneLightingPreset>(lightingPreset);
  lightingPresetRef.current = lightingPreset;
  const floorFinishRef = useRef<FloorFinishPreset>(floorFinish);
  floorFinishRef.current = floorFinish;
  const wallFinishRef = useRef<WallFinishPreset>(wallFinish);
  wallFinishRef.current = wallFinish;
  const sceneRigRef = useRef<{
    renderer: THREE.WebGLRenderer;
    ambient: THREE.AmbientLight;
    hemi: THREE.HemisphereLight;
    keyLight: THREE.DirectionalLight;
    rimLight: THREE.DirectionalLight;
    interiorLights: THREE.PointLight[];
    pendantBulbMat: THREE.MeshStandardMaterial;
    floor: THREE.Mesh;
    wallMat: THREE.MeshStandardMaterial;
    clippableMaterials: THREE.Material[];
    isShapeFloor: boolean;
    widthM: number;
    depthM: number;
  } | null>(null);
  const exitWalk = useCallback(() => setWalking(false), []);
  const [wallId, setWallId] = useState<string | null>(null);
  const [measurement, setMeasurement] = useState('');
  const selectedWall = layout.walls.find(wall => wall.id === wallId);
  const [lowWalls, setLowWalls] = useState(() =>
    Object.values(roomFurniture).some(room => room.items.length > 0)
  );
  const model = React.useMemo(() => buildFloorPlanModel(layout, heightCm), [layout, heightCm]);
  const isolated = React.useMemo(()=>isolatedRooms(layout.rooms,model.pieces),[layout.rooms,model]);
  const invalidate = useRef<() => void>(() => {});

  const handleImportGlbFiles = useCallback(async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    const file = Array.from(files).find((f) => /\.(glb|gltf)$/i.test(f.name));
    if (!file) {
      setGlbError('請選擇 .glb 或 .gltf 格式的 3D 模型檔案。');
      return;
    }
    const scene = sceneRef.current;
    if (!scene) return;
    setGlbLoading(true);
    setGlbError(null);
    try {
      const targetRoom = layout.rooms.find((r) => r.id === activeRoomRef.current);
      const spawnCm = targetRoom && targetRoom.polygon.length >= 3
        ? {
            x: targetRoom.polygon.reduce((s, p) => s + p.x, 0) / targetRoom.polygon.length,
            z: targetRoom.polygon.reduce((s, p) => s + p.y, 0) / targetRoom.polygon.length,
          }
        : {
            x: (layout.bounds.minX + layout.bounds.maxX) / 2,
            z: (layout.bounds.minY + layout.bounds.maxY) / 2,
          };
      const asset = await loadCustomGlbFile(file, spawnCm);
      scene.add(asset.group);
      const nextAssets = [...customGlbsRef.current, asset];
      setCustomGlbs(nextAssets);
      emitPersistedGlbs(nextAssets);
      setSelectedCustomGlbId(asset.id);
      invalidate.current();
    } catch (err) {
      setGlbError(err instanceof Error ? err.message : '匯入 3D 模型失敗，請確認檔案未損壞。');
    } finally {
      setGlbLoading(false);
    }
  }, [layout, emitPersistedGlbs]);

  const handleSelectImageTo3DFile = useCallback((file: File | null) => {
    setImageTo3DError(null);
    setImageTo3DFile(file);
    setImageTo3DPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return file ? URL.createObjectURL(file) : null;
    });
    if (file && !imageTo3DName.trim()) {
      setImageTo3DName(file.name.replace(/\.[^.]+$/, ''));
    }
  }, [imageTo3DName]);

  const handleCloseImageTo3DModal = useCallback(() => {
    imageTo3DAbortRef.current?.abort();
    imageTo3DAbortRef.current = null;
    setImageTo3DProgress(null);
    setImageTo3DError(null);
    setShowImageTo3DModal(false);
  }, []);

  const handleGenerateImageTo3D = useCallback(async () => {
    if (!imageTo3DFile) {
      setImageTo3DError('請先選擇一張家具照片（建議純色背景、正面或 45° 視角）。');
      return;
    }
    const settings = getImageTo3DSettings();
    if (!settings.apiKey) {
      setImageTo3DError('尚未設定 Tripo3D 或 Meshy API Key，請先點下方「前往 AI 設定」填入。');
      return;
    }
    const controller = new AbortController();
    imageTo3DAbortRef.current = controller;
    setImageTo3DError(null);
    setImageTo3DProgress({ stage: 'uploading', percent: 8, message: '準備上傳家具圖片…' });
    try {
      const glbFile = await generateCustom3DFurnitureFromImage(imageTo3DFile, {
        provider: settings.provider,
        apiKey: settings.apiKey,
        modelName: imageTo3DName.trim() || imageTo3DFile.name,
        signal: controller.signal,
        onProgress: setImageTo3DProgress,
      });
      await handleImportGlbFiles([glbFile]);
      imageTo3DAbortRef.current = null;
      setImageTo3DProgress(null);
      setShowImageTo3DModal(false);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setImageTo3DProgress(null);
        return;
      }
      setImageTo3DProgress(null);
      setImageTo3DError(err instanceof Error ? err.message : '圖片轉 3D 模型失敗，請稍後再試。');
    }
  }, [imageTo3DFile, imageTo3DName, handleImportGlbFiles]);

  const updateCustomGlb = useCallback((id: string, updater: (asset: CustomGlbAsset) => CustomGlbAsset) => {
    const nextAssets = customGlbsRef.current.map((asset) => {
      if (asset.id !== id) return asset;
      const next = updater(asset);
      next.group.position.set(next.xCm / 100, 0, next.zCm / 100);
      next.group.rotation.y = THREE.MathUtils.degToRad(next.rotationDeg);
      next.group.scale.setScalar(next.scale);
      return next;
    });
    setCustomGlbs(nextAssets);
    emitPersistedGlbs(nextAssets);
    invalidate.current();
  }, [emitPersistedGlbs]);

  const removeCustomGlb = useCallback((id: string) => {
    const target = customGlbsRef.current.find((a) => a.id === id);
    if (target) {
      sceneRef.current?.remove(target.group);
      disposeCustomGlbGroup(target.group);
    }
    const nextAssets = customGlbsRef.current.filter((a) => a.id !== id);
    setCustomGlbs(nextAssets);
    emitPersistedGlbs(nextAssets);
    setSelectedCustomGlbId((prev) => (prev === id ? null : prev));
    invalidate.current();
  }, [emitPersistedGlbs]);

  React.useLayoutEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const initialPreset = LIGHTING_PRESETS[lightingPresetRef.current];
    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const isInitialHigh = renderQualityRef.current === 'high';
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    const eyes = new THREE.PerspectiveCamera(68,1,0.025,200);
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    renderer.localClippingEnabled = true;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isInitialHigh ? 2 : 1.25));
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    const disposeEnvironment = applyPhotorealisticRenderer(renderer, scene, initialPreset.exposure);
    mount.appendChild(renderer.domElement);

    let isContextLost = false;
    setContextLost(false);
    const handleContextLost = (e: Event) => {
      e.preventDefault();
      isContextLost = true;
      setContextLost(true);
    };
    const handleContextRestored = () => {
      isContextLost = false;
      setContextLost(false);
      invalidate.current();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored, false);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2.15;

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerStart: { x: number; y: number } | null = null;
    let lastHoverCheckAt = 0;
    let snapGuideGroup: THREE.Group | null = null;
    const clearSnapGuides = () => {
      if (!snapGuideGroup) return;
      scene.remove(snapGuideGroup);
      snapGuideGroup.traverse((obj) => {
        if (obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
          (obj.material as THREE.Material).dispose();
        }
      });
      snapGuideGroup = null;
    };
    const renderSnapGuides = (clearances: ClearanceSegment[]) => {
      clearSnapGuides();
      if (clearances.length === 0) return;
      const g = new THREE.Group();
      g.name = 'SnapGuides';
      const y = 0.62;
      for (const seg of clearances) {
        const color = seg.status === 'snapped' ? 0x38bdf8 : seg.status === 'tight' ? 0xf59e0b : 0x34d399;
        const pStart = new THREE.Vector3(seg.from.x / 100, y, seg.from.y / 100);
        const pEnd = new THREE.Vector3(seg.to.x / 100, y, seg.to.y / 100);
        const pts = [pStart, pEnd];
        // Add tiny end-ticks perpendicular to the dimension line
        const isHoriz = seg.direction === 'left' || seg.direction === 'right';
        const tick = 0.07;
        for (const p of [pStart, pEnd]) {
          if (isHoriz) {
            pts.push(new THREE.Vector3(p.x, y, p.z - tick), new THREE.Vector3(p.x, y, p.z + tick));
          } else {
            pts.push(new THREE.Vector3(p.x - tick, y, p.z), new THREE.Vector3(p.x + tick, y, p.z));
          }
        }
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.92 });
        g.add(new THREE.LineSegments(geo, mat));
      }
      scene.add(g);
      snapGuideGroup = g;
    };

    const computeFurnitureBox = (group: THREE.Group): THREE.Box3 => {
      const box = new THREE.Box3();
      group.updateMatrixWorld(true);
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.visible && !obj.userData?.isContactShadow) {
          box.expandByObject(obj);
        }
      });
      return box;
    };

    const collectObstacleFootprints = (excludeGroup: THREE.Group): FootprintRect[] => {
      const nonFloorKinds = new Set(['area_rug', 'curtains', 'table_lamp', 'wall_art', 'mirror', 'vase', 'diffuser']);
      const dragBox = computeFurnitureBox(excludeGroup);
      const hasDragHeight = !dragBox.isEmpty();
      const all = [...furnitureGroupsRef.current, ...customGlbsRef.current.map((a) => a.group)];
      return all.flatMap((g) => {
        if (g === excludeGroup || !g.visible) return [];
        if (g.userData.kind && nonFloorKinds.has(g.userData.kind)) return [];
        const b = computeFurnitureBox(g);
        if (b.isEmpty()) return [];
        // Vertically separated items (e.g. lower base cabinets vs. upper wall cabinets / hood) never block each other
        if (hasDragHeight && (dragBox.max.y <= b.min.y + 0.02 || dragBox.min.y >= b.max.y - 0.02)) return [];
        return [{ minX: b.min.x * 100, maxX: b.max.x * 100, minY: b.min.z * 100, maxY: b.max.z * 100 }];
      });
    };

    let dragState: {
      key?: EmptyRoomFurnishingKey;
      roomId?: string | null;
      customGlbId?: string;
      group: THREE.Group;
      startPoint: THREE.Vector3;
      startPosition: THREE.Vector3;
      halfX: number;
      halfZ: number;
      otherBoxes: FootprintRect[];
      snappedDeltaXcm: number;
      snappedDeltaZcm: number;
    } | null = null;
    let rotateState: {
      gizmo: NonNullable<typeof rotationGizmoRef.current>;
      centerX: number;
      centerZ: number;
      startPoint: THREE.Vector3;
      startRotationDeg: number;
      currentRotationDeg: number;
      snapped: boolean;
    } | null = null;
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const setPointer = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return false;
      pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      return true;
    };
    const hitsRotationGizmo = (event: PointerEvent) => {
      if (cameraViewRef.current === 'front') return null;
      const gizmo = rotationGizmoRef.current;
      if (!gizmo || !gizmo.root.parent || !gizmo.targetGroup.parent) return null;
      if (!setPointer(event)) return null;
      const hits = raycaster.intersectObject(gizmo.root, true);
      return hits.length > 0 ? gizmo : null;
    };
    const findFurnitureGroup = (event: PointerEvent) => {
      if (!setPointer(event)) return null;
      const candidates = [
        ...furnitureGroupsRef.current,
        ...customGlbsRef.current.map((a) => a.group),
      ].filter((g) => g.visible);
      const hit = raycaster.intersectObjects(candidates, true)[0];
      let object: THREE.Object3D | null = hit?.object ?? null;
      while (object && !object.userData.furnishingKey && !object.userData.customGlbId) object = object.parent;
      return object instanceof THREE.Group ? object : null;
    };
    const isDraggableInCurrentView = (group: THREE.Group | null) => {
      if (!group || cameraViewRef.current === 'front') return false;
      if (group.userData.customGlbId) return true;
      if (!group.userData.furnishingKey || !onFurnitureTransformChangeRef.current) return false;
      // In 3D perspective view, require clicking a flat rug once to select it before dragging so
      // normal empty-floor camera orbit never accidentally slides the living-room rug.
      if (
        group.userData.kind === 'area_rug' &&
        cameraViewRef.current === 'perspective' &&
        selectedFurnishingRef.current !== group.userData.furnishingKey
      ) {
        return false;
      }
      return true;
    };
    const startDrag = (
      event: PointerEvent,
      group: THREE.Group,
      ids: { key?: EmptyRoomFurnishingKey; roomId?: string | null; customGlbId?: string },
    ) => {
      const startPoint = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(floorPlane, startPoint)) return false;
      const box = computeFurnitureBox(group);
      const size = box.getSize(new THREE.Vector3());
      dragState = {
        ...ids,
        group,
        startPoint,
        startPosition: group.position.clone(),
        halfX: Math.max(5, (size.x * 100) / 2),
        halfZ: Math.max(5, (size.z * 100) / 2),
        otherBoxes: collectObstacleFootprints(group),
        snappedDeltaXcm: 0,
        snappedDeltaZcm: 0,
      };
      // Stop OrbitControls from receiving this pointerdown so camera rotation never fights furniture drag
      event.stopImmediatePropagation();
      event.preventDefault();
      controls.enabled = false;
      renderer.domElement.style.cursor = 'grabbing';
      try {
        renderer.domElement.setPointerCapture(event.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported on synthetic/touch events
      }
      return true;
    };
    const onPointerDown = (event: PointerEvent) => {
      if (walkingRef.current || event.button !== 0 || isContextLost) return;
      pointerStart = { x: event.clientX, y: event.clientY };

      // Check 360° rotation gizmo ring/handle FIRST so rotating never conflicts with moving or orbiting
      const hitGizmo = hitsRotationGizmo(event);
      if (hitGizmo) {
        const startPoint = new THREE.Vector3();
        if (raycaster.ray.intersectPlane(floorPlane, startPoint)) {
          const startRotationDeg = normalizeAngleDeg(THREE.MathUtils.radToDeg(hitGizmo.targetGroup.rotation.y));
          rotateState = {
            gizmo: hitGizmo,
            centerX: hitGizmo.targetGroup.position.x,
            centerZ: hitGizmo.targetGroup.position.z,
            startPoint,
            startRotationDeg,
            currentRotationDeg: startRotationDeg,
            snapped: false,
          };
          event.stopImmediatePropagation();
          event.preventDefault();
          controls.enabled = false;
          renderer.domElement.style.cursor = 'grabbing';
          setLiveRotation({ deg: startRotationDeg, snapped: false });
          try {
            renderer.domElement.setPointerCapture(event.pointerId);
          } catch {
            // Ignore if pointer capture is unsupported on synthetic/touch events
          }
          return;
        }
      }

      const group = findFurnitureGroup(event);
      if (group?.userData.customGlbId) {
        const customGlbId = group.userData.customGlbId as string;
        if (cameraViewRef.current !== 'front') {
          startDrag(event, group, { customGlbId });
        }
        return;
      }
      if (!group?.userData.furnishingKey) return;
      const key = group.userData.furnishingKey as EmptyRoomFurnishingKey;
      const roomId = (group.userData.roomId as string | null) ?? null;
      if (!isDraggableInCurrentView(group)) return;
      // Do NOT open/resize the right sidebar mid-drag; selection commits cleanly on pointerup
      startDrag(event, group, { key, roomId });
    };
    const onPointerMove = (event: PointerEvent) => {
      if (walkingRef.current || isContextLost) return;
      if (rotateState) {
        if (!rotateState.gizmo.targetGroup.parent) {
          rotateState = null;
          controls.enabled = true;
          renderer.domElement.style.cursor = '';
          setLiveRotation(null);
          return;
        }
        if (!setPointer(event)) return;
        const currentPoint = new THREE.Vector3();
        if (!raycaster.ray.intersectPlane(floorPlane, currentPoint)) return;
        const res = computeDragRotationDeg({
          centerX: rotateState.centerX,
          centerZ: rotateState.centerZ,
          startPointerX: rotateState.startPoint.x,
          startPointerZ: rotateState.startPoint.z,
          currentPointerX: currentPoint.x,
          currentPointerZ: currentPoint.z,
          startRotationDeg: rotateState.startRotationDeg,
          snapEnabled: !event.shiftKey,
        });
        rotateState.currentRotationDeg = res.rotationDeg;
        rotateState.snapped = res.snapped;
        const rad = THREE.MathUtils.degToRad(res.rotationDeg);
        rotateState.gizmo.targetGroup.rotation.y = rad;
        rotateState.gizmo.root.rotation.y = rad;
        if (dimensionCalloutRef.current) {
          dimensionCalloutRef.current.rotation.y = rad;
        }
        if (selectionHelperRef.current && rotateState.gizmo.targetGroup.parent) {
          selectionHelperRef.current.setFromObject(rotateState.gizmo.targetGroup);
        }
        setLiveRotation({ deg: res.rotationDeg, snapped: res.snapped });
        invalidate.current();
        return;
      }
      if (!dragState) {
        if (event.buttons === 0 && cameraViewRef.current !== 'front') {
          const now = performance.now();
          if (now - lastHoverCheckAt >= 75) {
            lastHoverCheckAt = now;
            const gizmoHover = hitsRotationGizmo(event);
            if (rotationGizmoRef.current) {
              const targetScale = gizmoHover ? 1.18 : 1;
              if (Math.abs(rotationGizmoRef.current.knobMesh.scale.x - targetScale) > 0.01) {
                rotationGizmoRef.current.knobMesh.scale.setScalar(targetScale);
                invalidate.current();
              }
            }
            if (gizmoHover) {
              renderer.domElement.style.cursor = 'grab';
            } else {
              const hovered = findFurnitureGroup(event);
              renderer.domElement.style.cursor = isDraggableInCurrentView(hovered) ? 'grab' : '';
            }
          }
        }
        return;
      }
      if (!dragState.group.parent) {
        dragState = null;
        controls.enabled = true;
        renderer.domElement.style.cursor = '';
        clearSnapGuides();
        setLiveClearances(null);
        return;
      }
      if (!setPointer(event)) return;
      const currentPoint = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(floorPlane, currentPoint)) return;
      const rawXcm = (dragState.startPosition.x + currentPoint.x - dragState.startPoint.x) * 100;
      const rawZcm = (dragState.startPosition.z + currentPoint.z - dragState.startPoint.z) * 100;
      const snapRes = computeWallSnapAndClearances(
        { x: rawXcm, z: rawZcm },
        { halfX: dragState.halfX, halfZ: dragState.halfZ },
        layout.walls,
        dragState.otherBoxes,
        { snapEnabled: wallSnapRef.current && !event.shiftKey, snapThresholdCm: 18, gridStepCm: 5 },
      );
      dragState.snappedDeltaXcm = snapRes.xCm - dragState.startPosition.x * 100;
      dragState.snappedDeltaZcm = snapRes.zCm - dragState.startPosition.z * 100;
      dragState.group.position.set(snapRes.xCm / 100, dragState.startPosition.y, snapRes.zCm / 100);
      if (rotationGizmoRef.current && rotationGizmoRef.current.targetGroup === dragState.group) {
        rotationGizmoRef.current.root.position.set(snapRes.xCm / 100, 0.025, snapRes.zCm / 100);
        if (dimensionCalloutRef.current) {
          dimensionCalloutRef.current.position.x = snapRes.xCm / 100;
          dimensionCalloutRef.current.position.z = snapRes.zCm / 100;
        }
      }
      if (selectionHelperRef.current && dragState.group.parent) {
        selectionHelperRef.current.setFromObject(dragState.group);
      }
      renderSnapGuides(snapRes.clearances);
      setLiveClearances({
        snappedX: snapRes.snappedX,
        snappedZ: snapRes.snappedZ,
        clearances: snapRes.clearances,
      });
      invalidate.current();
    };
    const onPointerUp = (event: PointerEvent) => {
      if (walkingRef.current) return;
      if (rotateState) {
        const activeRotate = rotateState;
        rotateState = null;
        setLiveRotation(null);
        controls.enabled = true;
        renderer.domElement.style.cursor = '';
        try {
          if (renderer.domElement.hasPointerCapture(event.pointerId)) {
            renderer.domElement.releasePointerCapture(event.pointerId);
          }
        } catch {
          // Ignore release errors
        }
        if (event.type !== 'pointercancel') {
          const finalDeg = activeRotate.currentRotationDeg;
          if (activeRotate.gizmo.customGlbId) {
            updateCustomGlb(activeRotate.gizmo.customGlbId, (asset) => ({
              ...asset,
              rotationDeg: finalDeg,
            }));
          } else if (activeRotate.gizmo.key) {
            const rotScope = activeRotate.gizmo.roomId ?? 'whole';
            const previous =
              roomFurnitureRef.current[rotScope]?.transforms[activeRotate.gizmo.key] ??
              furnitureTransformsRef.current[activeRotate.gizmo.key] ??
              { offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 };
            onFurnitureTransformChangeRef.current?.(
              activeRotate.gizmo.key,
              { ...previous, rotationDeg: finalDeg },
              activeRotate.gizmo.roomId ?? null,
            );
          }
        } else {
          const restoreRad = THREE.MathUtils.degToRad(activeRotate.startRotationDeg);
          activeRotate.gizmo.targetGroup.rotation.y = restoreRad;
          activeRotate.gizmo.root.rotation.y = restoreRad;
          if (dimensionCalloutRef.current) {
            dimensionCalloutRef.current.rotation.y = restoreRad;
          }
        }
        if (selectionHelperRef.current && activeRotate.gizmo.targetGroup.parent) {
          selectionHelperRef.current.setFromObject(activeRotate.gizmo.targetGroup);
        }
        invalidate.current();
        return;
      }
      if (dragState) {
        const activeDrag = dragState;
        dragState = null;
        clearSnapGuides();
        setLiveClearances(null);
        controls.enabled = true;
        renderer.domElement.style.cursor = '';
        try {
          if (renderer.domElement.hasPointerCapture(event.pointerId)) {
            renderer.domElement.releasePointerCapture(event.pointerId);
          }
        } catch {
          // Ignore release errors
        }
        const deltaXcm = activeDrag.snappedDeltaXcm;
        const deltaZcm = activeDrag.snappedDeltaZcm;
        const moved = event.type !== 'pointercancel' && Math.hypot(deltaXcm, deltaZcm) > 1;
        if (activeDrag.customGlbId) {
          const glbId = activeDrag.customGlbId;
          setSelectedCustomGlbId(glbId);
          if (moved) {
            const nextX = Math.round(activeDrag.group.position.x * 100);
            const nextZ = Math.round(activeDrag.group.position.z * 100);
            updateCustomGlb(glbId, (asset) => ({ ...asset, xCm: nextX, zCm: nextZ }));
          } else {
            activeDrag.group.position.copy(activeDrag.startPosition);
          }
        } else if (activeDrag.key) {
          setSelectedCustomGlbId(null);
          const dragScope = activeDrag.roomId ?? 'whole';
          const previous =
            roomFurnitureRef.current[dragScope]?.transforms[activeDrag.key] ??
            furnitureTransformsRef.current[activeDrag.key] ??
            { offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 };
          if (moved) {
            onFurnitureTransformChangeRef.current?.(
              activeDrag.key,
              {
                ...previous,
                offsetXcm: Math.round(previous.offsetXcm + deltaXcm),
                offsetZcm: Math.round(previous.offsetZcm + deltaZcm),
              },
              activeDrag.roomId ?? null,
            );
          } else {
            activeDrag.group.position.copy(activeDrag.startPosition);
          }
          onSelectFurnishingRef.current?.(activeDrag.key, activeDrag.roomId ?? null);
        }
        if (selectionHelperRef.current && activeDrag.group.parent) {
          selectionHelperRef.current.setFromObject(activeDrag.group);
        }
        invalidate.current();
        return;
      }
      if (!pointerStart || Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 5) return;
      const group = findFurnitureGroup(event);
      if (group?.userData.customGlbId) {
        onSelectFurnishingRef.current?.(null, null);
        setSelectedCustomGlbId(group.userData.customGlbId as string);
        return;
      }
      if (group?.userData.furnishingKey) {
        setSelectedCustomGlbId(null);
        onSelectFurnishingRef.current?.(group.userData.furnishingKey as EmptyRoomFurnishingKey, group.userData.roomId);
        return;
      }
      setSelectedCustomGlbId(null);
      onSelectFurnishingRef.current?.(null, null);
      const hit = raycaster.intersectObject(structure, true).find(item => item.object.visible && (item.object.parent?.visible ?? true));
      const wall = layout.walls.find(w => w.id === hit?.object.parent?.userData.wallId);
      setWallId(wall?.id ?? null);
      setMeasurement('');
    };
    // Register pointerdown in CAPTURE phase so furniture drag preempts OrbitControls cleanly
    renderer.domElement.addEventListener('pointerdown', onPointerDown, true);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);

    const ambient = new THREE.AmbientLight(initialPreset.ambientColor, initialPreset.ambientOrbit);
    scene.add(ambient);

    const shadowCfg = computeShadowCameraConfig(layout.bounds, heightCm, initialPreset.keyAngle);
    const keyLight = new THREE.DirectionalLight(initialPreset.keyColor, initialPreset.keyIntensity);
    keyLight.position.set(...shadowCfg.position);
    keyLight.target.position.set(shadowCfg.centerX, 0, shadowCfg.centerZ);
    keyLight.castShadow = true;
    const initialShadowSize = isInitialHigh ? 2048 : 1024;
    keyLight.shadow.mapSize.set(initialShadowSize, initialShadowSize);
    keyLight.shadow.camera.left = -shadowCfg.halfExtent;
    keyLight.shadow.camera.right = shadowCfg.halfExtent;
    keyLight.shadow.camera.top = shadowCfg.halfExtent;
    keyLight.shadow.camera.bottom = -shadowCfg.halfExtent;
    keyLight.shadow.camera.near = shadowCfg.near;
    keyLight.shadow.camera.far = shadowCfg.far;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.025;
    keyLight.shadow.radius = 2.5;
    scene.add(keyLight);
    scene.add(keyLight.target);

    const rimLight = new THREE.DirectionalLight(initialPreset.rimColor, initialPreset.rimIntensity);
    rimLight.position.set(
      shadowCfg.centerX - (shadowCfg.position[0] - shadowCfg.centerX) * 0.85,
      Math.max(4, shadowCfg.position[1] * 0.65),
      shadowCfg.centerZ - (shadowCfg.position[2] - shadowCfg.centerZ) * 0.85,
    );
    scene.add(rimLight);

    const fillLight = new THREE.HemisphereLight(initialPreset.hemiSky, initialPreset.hemiGround, initialPreset.hemiOrbit);
    scene.add(fillLight);

    // Interior ceiling lights + visible Scandinavian layered pendant chandeliers per room (shown in Walkthrough)
    const interiorCenters = layout.rooms.length > 0
      ? layout.rooms.slice(0, 8).map(room => {
          const pts = room.polygon;
          const cx = pts.reduce((s, p) => s + p.x, 0) / Math.max(1, pts.length);
          const cy = pts.reduce((s, p) => s + p.y, 0) / Math.max(1, pts.length);
          return { x: cx / 100, z: cy / 100 };
        })
      : [{ x: shadowCfg.centerX, z: shadowCfg.centerZ }];
    const ceilingY = heightCm / 100;
    const pendantDrop = Math.min(0.42, Math.max(0.24, ceilingY - 2.25));
    const pendantGroup = new THREE.Group();
    pendantGroup.name = 'WalkPendants';
    pendantGroup.visible = false;
    const pendantBrassMat = new THREE.MeshStandardMaterial({
      color: 0xcfb27c,
      roughness: 0.28,
      metalness: 0.82,
      envMapIntensity: 1.15,
    });
    const pendantShadeMat = new THREE.MeshStandardMaterial({
      color: 0xf4efe6,
      roughness: 0.52,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const pendantBulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff8ea,
      emissive: new THREE.Color(initialPreset.interiorLampColor),
      emissiveIntensity: 1.45,
      roughness: 0.25,
    });

    const interiorLights = interiorCenters.map(({ x, z }) => {
      const bulbY = Math.max(1.88, ceilingY - pendantDrop - 0.14);
      const fixture = new THREE.Group();
      fixture.position.set(x, 0, z);

      // Ceiling canopy mount
      const canopy = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.068, 0.032, 20), pendantBrassMat);
      canopy.position.set(0, ceilingY - 0.016, 0);
      fixture.add(canopy);

      // Slim vertical suspension rod
      const rodH = Math.max(0.14, ceilingY - 0.03 - (bulbY + 0.13));
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, rodH, 12), pendantBrassMat);
      rod.position.set(0, ceilingY - 0.03 - rodH / 2, 0);
      fixture.add(rod);

      // Upper Nordic tiered cream dome shade
      const upperShade = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.24, 0.105, 32, 1, false), pendantShadeMat);
      upperShade.position.set(0, bulbY + 0.095, 0);
      upperShade.castShadow = true;
      fixture.add(upperShade);

      // Brushed brass halo accent ring
      const brassRing = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.007, 10, 36), pendantBrassMat);
      brassRing.rotation.x = Math.PI / 2;
      brassRing.position.set(0, bulbY + 0.05, 0);
      fixture.add(brassRing);

      // Lower glare-shielding reflector tier
      const lowerShade = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.165, 0.055, 32, 1, false), pendantShadeMat);
      lowerShade.position.set(0, bulbY + 0.03, 0);
      fixture.add(lowerShade);

      // Warm glowing opal glass diffuser bulb
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.062, 20, 16), pendantBulbMat);
      bulb.position.set(0, bulbY - 0.005, 0);
      fixture.add(bulb);

      pendantGroup.add(fixture);

      const light = new THREE.PointLight(initialPreset.interiorLampColor, 0, 9.5, 1.8);
      light.position.set(x, bulbY - 0.08, z);
      scene.add(light);
      return light;
    });
    scene.add(pendantGroup);

    let sceneDisposed = false;
    const pendantTotalHeightCm = Math.round(Math.max(46, (pendantDrop + 0.16) * 100));
    const pendantPalette = {
      fabricHex: 0xf4efe6,
      accentHex: 0x6f8274,
      woodHex: 0xc9a378,
      metalHex: 0xcfb27c,
      ceramicHex: 0xf4efe6,
    };
    void loadCatalogFurnitureClone(
      'pendant_light',
      isInitialHigh ? 'high' : 'standard',
      pendantPalette,
      { width: 48, depth: 48, height: pendantTotalHeightCm },
    ).then((pendantTemplate) => {
      if (sceneDisposed || !pendantTemplate || !pendantGroup.parent) return;
      for (const fixture of pendantGroup.children) {
        for (const child of [...fixture.children]) {
          fixture.remove(child);
          if (child instanceof THREE.Mesh) {
            if (!child.geometry?.userData?.sharedCatalogAsset) child.geometry.dispose();
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            mats.forEach((m) => {
              if (m && !m.userData?.sharedCatalogAsset) disposeMaterialSafely(m);
            });
          }
        }
        const clone = pendantTemplate.clone(true);
        clone.position.set(0, ceilingY - pendantTotalHeightCm / 100, 0);
        fixture.add(clone);
      }
      invalidate.current();
    });

    const {minX, maxX, minY, maxY} = layout.bounds;
    const widthM = (maxX - minX) / 100;
    const depthM = (maxY - minY) / 100;
    const {outline}=traceRooms(layout.walls);
    const isShapeFloor = outline.length > 0;
    const floorMat = createFloorMaterial(floorFinishRef.current, isShapeFloor, widthM, depthM);
    const slab = isShapeFloor ? new THREE.ShapeGeometry(new THREE.Shape(outline.map(p=>
      new THREE.Vector2((p.x-(minX+maxX)/2)/100,((minY+maxY)/2-p.y)/100)
    ))) : new THREE.PlaneGeometry(widthM,depthM);
    const floor = new THREE.Mesh(slab,floorMat);
    floor.position.set((minX + maxX)/200, 0, (minY + maxY)/200);
    floor.name = "Floor";
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);
    const wallShadow = wallContactShadow(model.pieces, outline);
    if (wallShadow) scene.add(wallShadow);

    const ceiling = new THREE.Mesh(slab.clone(),
      new THREE.MeshStandardMaterial({color:0xf5f2ec,roughness:0.95,side:THREE.BackSide}));
    ceiling.name = 'WalkCeiling';
    ceiling.rotation.x = -Math.PI/2;
    ceiling.position.copy(floor.position);
    ceiling.position.y = heightCm/100;
    ceiling.visible = false;
    scene.add(ceiling);

    // Subtle floor seam overlay for architectural scale reference at eye level.
    const joints: number[] = [];
    const rows = Math.min(300, Math.ceil(depthM/0.19));
    for (let row=0; row<rows; row++) {
      const z = minY/100 + row*0.19;
      const cuts=outline.length ? outline.flatMap((a,i)=>{
        const b=outline[(i+1)%outline.length];
        return (a.y>z*100)!==(b.y>z*100)?[a.x/100]:[];
      }).sort((a,b)=>a-b) : [minX/100,maxX/100];
      for(let i=0;i+1<cuts.length;i+=2) joints.push(cuts[i],0.001,z,cuts[i+1],0.001,z);
      for (let x = minX/100+(row%3)*0.4; x < Math.min(maxX/100,minX/100+100); x+=1.2) {
        if(outline.length && (!insidePolygon(outline,x*100,z*100) || !insidePolygon(outline,x*100,z*100+19))) continue;
        joints.push(x,0.001,z,x,0.001,Math.min(z+0.19,maxY/100));
      }
    }
    const lines = new THREE.BufferGeometry();
    lines.setAttribute('position', new THREE.Float32BufferAttribute(joints,3));
    const seams = new THREE.LineSegments(lines,new THREE.LineBasicMaterial({color:0x4b3a2e,transparent:true,opacity:0.08}));
    seams.name = 'FloorJoints';
    seams.visible = false;
    scene.add(seams);

    const wallMat = createPlasterWallMaterial(WALL_FINISH_PRESETS[wallFinishRef.current].colorHex);
    const doorFrameMat = createWoodFurnitureMaterial(0xb28c66, 0.55);
    const windowFrameMat = new THREE.MeshStandardMaterial({
      color: 0x3b3d42,
      roughness: 0.38,
      metalness: 0.42,
    });
    const glassMat = createWindowGlassMaterial();
    const trimMat = createWoodFurnitureMaterial(0xd7ccb8, 0.62);

    const structure = new THREE.Group();
    structure.name = 'Walls';
    scene.add(structure);
    for (const p of model.pieces) {
      const section = new THREE.Group();
      section.name = p.opening?.id ?? p.id;
      section.userData.wallId = p.id;
      section.userData.piece = {
        x: p.x,
        z: p.z,
        length: p.length,
        angle: p.angle,
        thickness: p.thickness,
      } satisfies WallPieceGeometry;
      section.position.set(p.x / 100, 0, p.z / 100);
      section.rotation.y = p.angle;
      structure.add(section);
      const box = (bottom: number, top: number, material: THREE.Material,
        depth = p.thickness, length = p.length, x = 0, z = 0) => {
        if (top <= bottom || length <= 0 || depth <= 0) return;
        const mesh = addBox(section, [length/100, (top-bottom)/100, depth/100],
          [x/100, (bottom+top)/200, z/100], material);
        mesh.userData.bottom = bottom;
        mesh.userData.top = top;
        mesh.castShadow = material !== glassMat;
      };
      if (!p.opening || p.sill >= 9) box(0,Math.min(8,heightCm),trimMat,p.thickness+2);
      if (!p.opening) {
        box(0, heightCm, wallMat);
        continue;
      }
      box(0, p.sill, wallMat);
      box(p.head, heightCm, wallMat);
      if (p.opening.type === 'door') {
        const { jamb, sides, clearHeight } = doorProfile(p);
        if (!jamb) continue;
        // Keep all trim outside the clear opening. Do not add a threshold at floor level.
        box(clearHeight, p.head, doorFrameMat, p.thickness + 0.8);
        for (const side of sides) {
          box(0, clearHeight, doorFrameMat, p.thickness + 0.8, jamb, side * (p.length - jamb) / 2);
        }
        if (p.left && p.right) {
          for (const face of [-1, 1]) {
            const z = face * (p.thickness / 2 + 0.95);
            if (p.opening.openingStyle === 'sliding') {
              box(p.head, Math.min(heightCm, p.head + 3), windowFrameMat, 2.4, p.length, 0, z);
              continue;
            }
            const casing = 4.5;
            for (const side of sides) {
              box(0, p.head, doorFrameMat, 1.5, casing, side * (p.length + casing) / 2, z);
            }
            box(p.head, Math.min(heightCm, p.head + casing), doorFrameMat, 1.5, p.length + casing * 2, 0, z);
          }
        }
      } else {
        // Recess the metal sash into the reveal, with a separate sill and evenly spaced panes.
        const frameDepth = Math.min(7, p.thickness);
        box(p.sill + 4, p.head - 4, glassMat, 0.8);
        box(p.sill, p.sill + 2, trimMat, p.thickness + 3);
        box(p.sill + 2, p.sill + 4, windowFrameMat, frameDepth);
        box(p.head - 4, p.head, windowFrameMat, frameDepth);
        const post = Math.min(4, p.length/2);
        for (const side of [-1, 1]) {
          if (side < 0 ? p.left : p.right) {
            box(p.sill + 4, p.head - 4, windowFrameMat, frameDepth, post, side*(p.length-post)/2);
          }
        }
        if (p.left && p.right && p.length >= 110) {
          const panes = Math.min(8, Math.ceil(p.length / 105));
          for (let i = 1; i < panes; i++) {
            const postX = p.length * (i / panes - 0.5);
            box(p.sill + 4, p.head - 4, windowFrameMat, frameDepth, 3.2, postX);
          }
        }
      }
    }

    const clippableSet = new Set<THREE.Material>([
      wallMat,
      doorFrameMat,
      windowFrameMat,
      glassMat,
      trimMat,
    ]);
    if (wallShadow) {
      wallShadow.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => { if (m) clippableSet.add(m); });
        }
      });
    }

    sceneRigRef.current = {
      renderer,
      ambient,
      hemi: fillLight,
      keyLight,
      rimLight,
      interiorLights,
      pendantBulbMat,
      floor,
      wallMat,
      clippableMaterials: Array.from(clippableSet),
      isShapeFloor,
      widthM,
      depthM,
    };

    // Re-attach any user-imported realistic .glb furniture across layout/height rebuilds
    for (const asset of customGlbsRef.current) {
      scene.add(asset.group);
    }

    const bounds = new THREE.Box3().setFromObject(structure).expandByObject(floor);
    cameraRigRef.current = { camera, controls, bounds };
    let cameraInitialized = false;
    let lastResizeW = 0;
    let lastResizeH = 0;
    const renderNow = () => {
      if (isContextLost || renderer.getContext().isContextLost()) return;
      try {
        if (!walkingRef.current) controls.update();
        renderer.render(scene, walkingRef.current ? eyes : camera);
      } catch (err) {
        console.error('[FloorPlanEmptyViewer] render error:', err);
      }
    };
    const resize = () => {
      if (isContextLost) return;
      const rect = mount.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));
      if (width === lastResizeW && height === lastResizeH) return;
      lastResizeW = width;
      lastResizeH = height;
      // Pass updateStyle=false so Three.js never fights CSS 100% sizing or triggers a ResizeObserver loop.
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      eyes.aspect = camera.aspect;
      eyes.updateProjectionMatrix();
      if (!cameraInitialized) {
        cameraInitialized = true;
        applyCameraView(cameraViewRef.current);
      }
      // Render immediately in the same frame after resizing the drawing buffer so the canvas never flashes blank.
      renderNow();
    };

    let animationFrame = 0;
    const requestRender = () => {
      if (animationFrame || isContextLost) return;
      animationFrame = requestAnimationFrame(() => {
        animationFrame = 0;
        renderNow();
      });
    };
    controls.addEventListener('change', requestRender);
    invalidate.current = requestRender;
    walkRig.current = {camera:eyes, renderer, scene, render:requestRender};
    onRegisterSnapshotCaptureRef.current?.(async () => {
      if (sceneDisposed || isContextLost || renderer.getContext().isContextLost()) return null;
      try {
        renderNow();
        const blob = await new Promise<Blob | null>((resolve) =>
          renderer.domElement.toBlob((b) => resolve(b), 'image/png'),
        );
        if (!blob) return null;
        return new File([blob], 'viewport-3d-reference.png', { type: 'image/png' });
      } catch {
        return null;
      }
    });

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(mount);
    resize();
    requestRender();

    return () => {
      sceneDisposed = true;
      onRegisterSnapshotCaptureRef.current?.(null);
      clearSnapGuides();
      walkRig.current = null;
      sceneRigRef.current = null;
      // Detach custom GLBs before traversing/disposing structural meshes so they persist across rebuilds.
      for (const asset of customGlbsRef.current) {
        scene.remove(asset.group);
      }
      seams.geometry.dispose();
      seams.material.dispose();
      invalidate.current = () => {};
      controls.removeEventListener('change', requestRender);
      cancelAnimationFrame(animationFrame);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost, false);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored, false);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown, true);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      if (cameraRigRef.current?.camera === camera) cameraRigRef.current = null;
      if (sceneRef.current === scene) sceneRef.current = null;
      keyLight.shadow.dispose();
      disposeEnvironment();
      scene.traverse(object => {
        if (object instanceof THREE.Mesh) {
          if (!object.geometry?.userData?.sharedCatalogAsset) {
            object.geometry.dispose();
          }
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach(material => {
            if (!material?.userData?.sharedCatalogAsset) {
              disposeMaterialSafely(material);
            }
          });
        }
      });
      renderer.dispose();
      try {
        renderer.forceContextLoss();
      } catch {
        // Ignore if context was already lost
      }
      if (renderer.domElement.parentNode === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, [applyCameraView, layout, heightCm, model, recoveryNonce]);

  // Effect 1: Build 3D furniture geometry (isolated from targetRoomId/selection so selecting or
  // dragging across rooms NEVER destroys & rebuilds furniture groups mid-drag).
  React.useLayoutEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    let cancelled = false;

    const disposeObject3D = (root: THREE.Object3D) => {
      root.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        if (!object.geometry?.userData?.sharedCatalogAsset) {
          object.geometry.dispose();
        }
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach(material => {
          if (!material?.userData?.sharedCatalogAsset) {
            disposeMaterialSafely(material);
          }
        });
      });
    };

    const disposeGroup = (group: THREE.Group) => {
      scene.remove(group);
      disposeObject3D(group);
    };

    furnitureGroupsRef.current.forEach(disposeGroup);
    const nextSizes: ModelSizesByRoom = new Map();
    const noShadowKinds = new Set([
      'area_rug',
      'curtains',
      'table_lamp',
      'wall_art',
      'mirror',
      'vase',
      'diffuser',
      'kitchen_upper',
      'kitchen_hood',
    ]);

    furnitureGroupsRef.current = Object.entries(roomFurniture).flatMap(([scope, furniture]) => {
      const roomId = scope === 'whole' ? null : scope;
      if (roomId && !layout.rooms.some(room=>room.id===roomId)) return [];
      const sizes: Partial<Record<EmptyRoomFurnishingKey, FurnitureSize>> = {};
      nextSizes.set(scope, sizes);
      return furniture.items.flatMap(key=>{
        const group = addFurnitureToScene(scene,layout,[kindOf(key)],style,roomId,furniture.transforms[key],heightCm,cabinetFinish);
        if (!group) return [];
        sizes[key] = group.userData.size;
        Object.assign(group.userData, {
          furnishingKey: key,
          kind: kindOf(key),
          roomId,
          finishPreset: furniture.transforms[key]?.finishPreset,
          customColorHex: furniture.transforms[key]?.customColorHex,
          customSurface: furniture.transforms[key]?.customSurface,
        });
        group.name = roomId ? roomId+'-'+key : key;
        return [group];
      });
    });

    // Attach baked ground contact shadows (excluded from Box3 measurements & placement checks)
    for (const group of furnitureGroupsRef.current) {
      const kind = group.userData.kind as string;
      if (noShadowKinds.has(kind)) continue;
      const baseSize = group.userData.base as FurnitureSize | undefined;
      if (!baseSize) continue;
      const shadow = createContactShadowMesh(
        baseSize.width / 100,
        baseSize.depth / 100,
        renderQuality === 'high' ? 0.34 : 0.24,
      );
      shadow.visible = group.userData.grounded && group.position.y < 0.01 && kind !== 'bedroom_stands';
      group.add(shadow);
    }

    // Progressively hydrate built-in Blender GLB models when published in /models/furniture/manifest.json
    const styleColors = getFurnishingPalette(style);
    const cabinetHex =
      cabinetFinish === 'style' ? styleColors.wood : CABINET_FINISH_PRESETS[cabinetFinish].colorHex;
    const slotPalette: StyleSlotPalette = {
      fabricHex: styleColors.fabric,
      accentHex: styleColors.accent,
      woodHex: styleColors.wood,
      cabinetHex,
      metalHex: styleColors.metal,
    };
    const groupsSnapshot = [...furnitureGroupsRef.current];
    void Promise.all(
      groupsSnapshot.map(async (group) => {
        const kind = group.userData.kind as string;
        const baseSize = group.userData.base as FurnitureSize | undefined;
        const profile = group.userData.planProfile as FloorPlanFurnitureTransform['planProfile'];
        if ((kind === 'living_coffee_table' && profile?.kind === 'coffee') ||
            (kind === 'living_tv_console' && profile?.kind === 'media')) return;
        const presetId = group.userData.finishPreset as keyof typeof FURNITURE_FINISH_PRESETS | undefined;
        const finishOpt = presetId ? FURNITURE_FINISH_PRESETS[presetId] : undefined;
        const customHexStr = typeof group.userData.customColorHex === 'string' ? group.userData.customColorHex.trim() : '';
        const parsedCustomHex = /^#[0-9a-f]{6}$/i.test(customHexStr) ? parseInt(customHexStr.slice(1), 16) : null;
        const customSurface = group.userData.customSurface as FloorPlanFurnitureTransform['customSurface'];
        let itemPalette: StyleSlotPalette = slotPalette;
        if (parsedCustomHex !== null) {
          const isUpholsteryKind = ['living_sofa', 'living_sofa_l', 'lounge_chair', 'bedroom_bed', 'single_bed', 'area_rug', 'curtains'].includes(kind);
          const effectiveSurface = customSurface ?? (isUpholsteryKind ? 'fabric' : 'wood');
          if (effectiveSurface === 'fabric' || effectiveSurface === 'leather') {
            itemPalette = {
              ...slotPalette,
              fabricHex: parsedCustomHex,
              fabricSurface: effectiveSurface,
              fabricRoughness: effectiveSurface === 'leather' ? 0.38 : 0.88,
            };
          } else {
            itemPalette = {
              ...slotPalette,
              woodHex: parsedCustomHex,
              cabinetHex: parsedCustomHex,
              woodSurface: effectiveSurface === 'matte' ? 'matte' : 'wood',
              woodRoughness: effectiveSurface === 'matte' ? 0.42 : 0.54,
            };
          }
        } else if (finishOpt) {
          itemPalette =
            finishOpt.category === 'upholstery'
              ? {
                  ...slotPalette,
                  fabricHex: finishOpt.colorHex,
                  fabricSurface: finishOpt.surface === 'leather' ? 'leather' : 'fabric',
                  fabricRoughness: finishOpt.roughness,
                }
              : {
                  ...slotPalette,
                  woodHex: finishOpt.colorHex,
                  cabinetHex: finishOpt.colorHex,
                  woodSurface: finishOpt.surface === 'matte' ? 'matte' : 'wood',
                  woodRoughness: finishOpt.roughness,
                };
        }
        const glbClone = await loadCatalogFurnitureClone(kind, renderQuality, itemPalette, baseSize);
        if (cancelled || !glbClone || !group.parent) return;
        if (kind === 'dining_set' && profile?.kind === 'dining') fitDiningTop(glbClone, profile.topDepthRatio);
        if (kind === 'office_desk' && profile?.kind === 'desk') fitDesk(glbClone, profile);
        const contactShadow = group.children.find((c) => c.userData?.isContactShadow) ?? null;
        for (const child of [...group.children]) {
          if (child === contactShadow || child instanceof THREE.Light) continue;
          group.remove(child);
          disposeObject3D(child);
        }
        // Center-pivoted non-grounded items (e.g. table_lamp, curtains) sit in [-h/2, +h/2] local space
        const isGrounded = group.userData.grounded !== false;
        if (!isGrounded && baseSize?.height) {
          glbClone.position.y = -(baseSize.height / 200);
        }
        group.add(glbClone);
        invalidate.current();
        return true;
      }),
    ).then(loaded => {
      if (!cancelled && loaded.some(Boolean)) setCatalogRevision(n => n + 1);
    });

    setModelSizes(nextSizes);
    invalidate.current();

    return () => {
      cancelled = true;
      furnitureGroupsRef.current.forEach(disposeGroup);
      furnitureGroupsRef.current = [];
    };
  }, [roomFurniture, layout, style, heightCm, cabinetFinish, renderQuality, recoveryNonce]);

  // Effect 2: Measure active-room furniture footprints & placement warnings without rebuilding meshes.
  React.useLayoutEffect(() => {
    const measured: FurnitureSizes = {};
    const tooTall: string[] = [];
    const placements = furnitureGroupsRef.current.flatMap(group => {
      if (group.userData.roomId !== targetRoomId) return [];
      const key = group.userData.kind;
      const id = group.userData.furnishingKey as EmptyRoomFurnishingKey;
      const label = (FLOOR_PLAN_FURNISHING_ITEMS.find(item => item.key === key)?.name ?? key)
        + (id.includes('#') ? ' ' + id.split('#')[1] : '');
      const { box, parts } = measureFurniture(group);
      if (box.isEmpty()) return [];
      measured[id] = {
        ...group.userData.base,
        footprint: {
          minX: box.min.x * 100,
          maxX: box.max.x * 100,
          minY: box.min.z * 100,
          maxY: box.max.z * 100,
        },
      };
      if (box.max.y * 100 > heightCm + 0.01) tooTall.push(label + '超過牆高');
      if (['area_rug', 'curtains', 'table_lamp', 'wall_art', 'mirror', 'vase', 'diffuser'].includes(key)) return [];
      return [{ label, parts, minH: box.min.y * 100, maxH: box.max.y * 100, fitted: isKitchen(key) }];
    });
    onMeasurements?.(measured);
    const warnings = [...tooTall, ...checkPlacements(layout, targetRoomId, placements)];
    onPlacementWarnings(warnings);
    setSuggestion(null);
    // Wait for the edit to settle. Keep the exact snapshot for preview so
    // the dialog can focus the same object, even with duplicate pieces.
    const timer = window.setTimeout(() => {
      const items = circulationSnapshot();
      const active = (item: Furnishing) => !selectedFurnishing ||
        (item.key === selectedFurnishing && item.roomId === targetRoomId);
      if (!items.some(active)) return;
      const { checks } = operationChecks(layout, items, heightCm, initialClearance.front);
      const report = planRoutes(layout, items, heightCm);
      if (report.error || !('step' in report)) return;
      const hint = circulationHint(checks, report.routes, report.step, active);
      if (hint) setSuggestion({ items, hint });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [roomFurniture, layout, style, targetRoomId, heightCm, cabinetFinish, renderQuality, recoveryNonce, catalogRevision, onMeasurements, onPlacementWarnings, selectedFurnishing, customGlbs]);

  // A drag changes only the visible mesh. Release commits one undoable edit.
  React.useLayoutEffect(()=>{
    if(!sizePreview)return;
    const group=furnitureGroupsRef.current.find(g=>g.userData.roomId===targetRoomId && g.userData.furnishingKey===sizePreview.key);
    if(!group)return;
    const size: FurnitureSize=group.userData.size;
    const next=sizePreview.size;
    const previousY=group.position.y;
    if(sizePreview.elevationCm!==undefined)group.position.y=sizePreview.elevationCm/100;
    group.scale.fromArray(group.userData.savedScale).multiply(new THREE.Vector3(
      next.width/size.width, size.height ? next.height/size.height : 1, next.depth/size.depth));
    selectionHelperRef.current?.update();
    invalidate.current();
    return ()=>{
      group.position.y=previousY;
      group.scale.fromArray(group.userData.savedScale);
      selectionHelperRef.current?.update();
      invalidate.current();
    };
  },[sizePreview,targetRoomId,roomFurniture]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const disposeGizmo = (gizmo: NonNullable<typeof rotationGizmoRef.current> | null) => {
      if (!gizmo) return;
      scene.remove(gizmo.root);
      gizmo.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => m.dispose());
        }
      });
    };
    if (selectionHelperRef.current) {
      scene.remove(selectionHelperRef.current);
      selectionHelperRef.current.geometry.dispose();
      (selectionHelperRef.current.material as THREE.Material).dispose();
      selectionHelperRef.current = null;
    }
    if (rotationGizmoRef.current) {
      disposeGizmo(rotationGizmoRef.current);
      rotationGizmoRef.current = null;
    }
    if (dimensionCalloutRef.current) {
      scene.remove(dimensionCalloutRef.current);
      disposeDimensionCalloutGroup(dimensionCalloutRef.current);
      dimensionCalloutRef.current = null;
    }
    if (walking) return;
    const customTarget = selectedCustomGlbId
      ? customGlbsRef.current.find((a) => a.id === selectedCustomGlbId)?.group
      : undefined;
    const group = customTarget ?? (selectedFurnishing
      ? furnitureGroupsRef.current.find(item => item.userData.roomId===targetRoomId && item.userData.furnishingKey === selectedFurnishing)
      : undefined);
    if (!group || !group.visible) return;

    // Subtle warm-alabaster bounding outline instead of harsh neon debug wireframe
    const helper = new THREE.BoxHelper(group, 0xe8e2d5);
    const helperMat = helper.material as THREE.LineBasicMaterial;
    helperMat.transparent = true;
    helperMat.opacity = 0.38;
    scene.add(helper);
    selectionHelperRef.current = helper;

    // Interactive 360° floor rotation ring + draggable front handle
    const box = new THREE.Box3();
    group.updateMatrixWorld(true);
    group.traverse((child) => {
      if (child instanceof THREE.Mesh && child.visible && !child.userData?.isContactShadow) {
        box.expandByObject(child);
      }
    });
    const size = box.isEmpty() ? new THREE.Vector3(0.8, 0.8, 0.8) : box.getSize(new THREE.Vector3());
    const radius = Math.max(0.42, Math.hypot(size.x, size.z) / 2 + 0.16);

    let dimCallout: THREE.Group | null = null;
    if (showDimensions && cameraView !== 'front') {
      const storedSize = !customTarget ? (group.userData.size as FurnitureSize | undefined) : undefined;
      const widthCm = storedSize?.width ?? Math.round(size.x * 100);
      const depthCm = storedSize?.depth ?? Math.round(size.z * 100);
      const itemHeightCm = storedSize?.height ?? Math.round(size.y * 100);
      dimCallout = createDimensionCalloutGroup({
        widthCm,
        depthCm,
        heightCm: itemHeightCm,
        centerX: group.position.x,
        centerZ: group.position.z,
        baseY: box.isEmpty() ? 0 : Math.max(0, box.min.y),
        rotationY: group.rotation.y,
      });
      scene.add(dimCallout);
      dimensionCalloutRef.current = dimCallout;
    }

    const gizmoRoot = new THREE.Group();
    gizmoRoot.name = 'RotationGizmo';
    gizmoRoot.visible = cameraView !== 'front';
    gizmoRoot.position.set(group.position.x, 0.025, group.position.z);
    gizmoRoot.rotation.y = group.rotation.y;

    // Thin circular architectural protractor ring on floor (crisp charcoal-sage over light oak)
    const ringGeo = new THREE.RingGeometry(radius - 0.016, radius + 0.016, 72);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x5c6e50,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.rotation.x = -Math.PI / 2;
    gizmoRoot.add(ringMesh);

    // Generous invisible ring hit band so users can grab anywhere along the orbit ring
    const ringHitGeo = new THREE.RingGeometry(Math.max(0.15, radius - 0.08), radius + 0.09, 48);
    const invisibleMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ringHitMesh = new THREE.Mesh(ringHitGeo, invisibleMat);
    ringHitMesh.rotation.x = -Math.PI / 2;
    gizmoRoot.add(ringHitMesh);

    // 8 subtle compass ticks every 45° for effortless architectural alignment
    const tickMat = new THREE.MeshBasicMaterial({
      color: 0x4d5d43,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    for (let deg = 0; deg < 360; deg += 45) {
      const tickLen = deg % 90 === 0 ? 0.075 : 0.048;
      const tickGeo = new THREE.PlaneGeometry(0.014, tickLen);
      const tick = new THREE.Mesh(tickGeo, tickMat);
      const rad = THREE.MathUtils.degToRad(deg);
      tick.rotation.x = -Math.PI / 2;
      tick.rotation.z = -rad;
      tick.position.set(
        Math.sin(rad) * (radius + tickLen / 2 + 0.014),
        0.002,
        Math.cos(rad) * (radius + tickLen / 2 + 0.014),
      );
      gizmoRoot.add(tick);
    }

    // Stem connecting orbit ring to draggable front rotation knob (+Z)
    const stemGeo = new THREE.PlaneGeometry(0.02, 0.14);
    const stemMat = new THREE.MeshBasicMaterial({
      color: 0x4d5d43,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const stem = new THREE.Mesh(stemGeo, stemMat);
    stem.rotation.x = -Math.PI / 2;
    stem.position.set(0, 0.004, radius + 0.07);
    gizmoRoot.add(stem);

    // Tactile dark-sage + warm-alabaster rotation handle knob
    const knobGeo = new THREE.CylinderGeometry(0.076, 0.076, 0.028, 28);
    const knobMat = new THREE.MeshBasicMaterial({ color: 0x4d5d43 });
    const knobMesh = new THREE.Mesh(knobGeo, knobMat);
    knobMesh.position.set(0, 0.015, radius + 0.16);
    const coreDotGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.032, 22);
    const coreDotMat = new THREE.MeshBasicMaterial({ color: 0xf4f1ea });
    const coreDot = new THREE.Mesh(coreDotGeo, coreDotMat);
    knobMesh.add(coreDot);
    gizmoRoot.add(knobMesh);

    // Generous invisible sphere collider on the knob for easy grabbing from any zoom level
    const hitGeo = new THREE.SphereGeometry(0.18, 12, 10);
    const hitMesh = new THREE.Mesh(hitGeo, invisibleMat.clone());
    hitMesh.position.set(0, 0.04, radius + 0.16);
    gizmoRoot.add(hitMesh);

    scene.add(gizmoRoot);
    const gizmoRecord = {
      root: gizmoRoot,
      hitMesh,
      knobMesh,
      targetGroup: group,
      key: customTarget ? undefined : (group.userData.furnishingKey as EmptyRoomFurnishingKey | undefined),
      roomId: customTarget ? undefined : ((group.userData.roomId as string | null) ?? null),
      customGlbId: customTarget ? selectedCustomGlbId ?? undefined : undefined,
    };
    rotationGizmoRef.current = gizmoRecord;

    invalidate.current();
    return () => {
      scene.remove(helper);
      helper.geometry.dispose();
      (helper.material as THREE.Material).dispose();
      if (selectionHelperRef.current === helper) selectionHelperRef.current = null;
      disposeGizmo(gizmoRecord);
      if (rotationGizmoRef.current === gizmoRecord) rotationGizmoRef.current = null;
      if (dimCallout) {
        scene.remove(dimCallout);
        disposeDimensionCalloutGroup(dimCallout);
        if (dimensionCalloutRef.current === dimCallout) dimensionCalloutRef.current = null;
      }
      invalidate.current();
    };
  }, [walking, focusedRoomId, furnitureTransforms, roomFurniture, selectedFurnishing, selectedCustomGlbId, customGlbs, layout, style, targetRoomId, heightCm, cameraView, showDimensions]);

  // Repaint only the orbit backdrop. Keep the camera, materials and walk lighting intact.
  React.useLayoutEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const preset = LIGHTING_PRESETS[lightingPreset];
    const orbit = theme === 'light' ? 0xe8e5dd : preset.backgroundOrbit;
    scene.background = new THREE.Color(walking ? preset.backgroundWalk : orbit);
    invalidate.current();
  }, [theme, walking, lightingPreset, roomFurniture, layout, style, heightCm, cabinetFinish, renderQuality, recoveryNonce]);

  // Trim solid wall boxes for the working view. Export always restores full geometry.
  const showWalls = (structure: THREE.Object3D, limit: number) => {
    structure.traverse(mesh => {
      if (!(mesh instanceof THREE.Mesh)) return;
      const { bottom, top } = mesh.userData;
      const visibleTop = Math.min(top, limit);
      mesh.visible = visibleTop > bottom;
      mesh.scale.y = Math.max(0, visibleTop - bottom) / (top - bottom);
      mesh.position.y = (bottom + visibleTop) / 200;
    });
  };

  useEffect(() => {
    const structure = sceneRef.current?.getObjectByName('Walls');
    walkingRef.current = walking;
    const orbit = cameraRigRef.current;
    if (orbit) orbit.controls.enabled = !walking;
    const scene = sceneRef.current;
    const rig = sceneRigRef.current;
    const preset = LIGHTING_PRESETS[lightingPreset];
    if (scene && rig) {
      // The environment also illuminates matte surfaces. Reduce it at dusk and
      // when viewing the open roof, so the key light can still model depth.
      scene.environmentIntensity = lightingPreset === 'evening' ? 0.16 : walking ? 0.38 : 0.32;
      rig.renderer.toneMappingExposure = preset.exposure * (walking ? 0.84 : 0.81);
      rig.ambient.color.setHex(preset.ambientColor);
      rig.ambient.intensity = walking ? preset.ambientWalk : preset.ambientOrbit;
      rig.hemi.color.setHex(preset.hemiSky);
      rig.hemi.groundColor.setHex(preset.hemiGround);
      rig.hemi.intensity = walking ? preset.hemiWalk : preset.hemiOrbit;

      const shadowCfg = computeShadowCameraConfig(layout.bounds, heightCm, preset.keyAngle);
      rig.keyLight.color.setHex(preset.keyColor);
      rig.keyLight.intensity = preset.keyIntensity;
      rig.keyLight.position.set(...shadowCfg.position);
      rig.rimLight.color.setHex(preset.rimColor);
      rig.rimLight.intensity = preset.rimIntensity;

      const interiorIntensity = walking
        ? Math.max(0.75, preset.interiorLampIntensity)
        : lightingPreset === 'evening'
          ? preset.interiorLampIntensity
          : 0.15;
      for (const lamp of rig.interiorLights) {
        lamp.color.setHex(preset.interiorLampColor);
        lamp.intensity = interiorIntensity;
      }
      rig.pendantBulbMat.emissive.setHex(preset.interiorLampColor);
      rig.pendantBulbMat.emissiveIntensity =
        lightingPreset === 'evening' ? 2.6 : lightingPreset === 'warm' ? 1.8 : 1.35;

      const showStraightSeams =
        walking &&
        FLOOR_FINISH_PRESETS[floorFinish].kind === 'wood' &&
        !layout.rooms.some((r) => resolveRoomFloorFinish(r.id, r.type, floorFinish, roomFloorFinishes) !== floorFinish);
      for (const child of scene.children) {
        if (child.name === 'WalkCeiling' || child.name === 'WalkPendants') child.visible = walking;
        else if (child.name === 'FloorJoints') child.visible = showStraightSeams;
      }
    }
    if (structure) showWalls(structure, !walking && (lowWalls || cameraView === 'top') ? 55 : heightCm);
    invalidate.current();
  }, [walking, lowWalls, cameraView, layout, heightCm, lightingPreset, floorFinish, roomFloorFinishes]);

  const prevFloorFinishRef = useRef<FloorFinishPreset>(floorFinish);
  useEffect(() => {
    if (prevFloorFinishRef.current === floorFinish) return;
    prevFloorFinishRef.current = floorFinish;
    const rig = sceneRigRef.current;
    if (!rig) return;
    const oldMat = rig.floor.material as THREE.MeshStandardMaterial;
    const nextMat = createFloorMaterial(floorFinish, rig.isShapeFloor, rig.widthM, rig.depthM);
    rig.floor.material = nextMat;
    disposeMaterialSafely(oldMat);
    invalidate.current();
  }, [floorFinish]);

  // Per-room floor overlays (e.g. waterproof terrazzo tile in bathrooms, independent room overrides)
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const existing = scene.getObjectByName('RoomFloors');
    if (existing) {
      scene.remove(existing);
      existing.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          disposeMaterialSafely(obj.material as THREE.Material);
        }
      });
    }
    const group = new THREE.Group();
    group.name = 'RoomFloors';
    for (const room of layout.rooms) {
      if (room.polygon.length < 3) continue;
      const resolved = resolveRoomFloorFinish(room.id, room.type, floorFinish, roomFloorFinishes);
      if (resolved === floorFinish) continue;
      const xs = room.polygon.map((p) => p.x);
      const ys = room.polygon.map((p) => p.y);
      const rw = Math.max(0.5, (Math.max(...xs) - Math.min(...xs)) / 100);
      const rd = Math.max(0.5, (Math.max(...ys) - Math.min(...ys)) / 100);
      const shape = new THREE.Shape(room.polygon.map((p) => new THREE.Vector2(p.x / 100, -p.y / 100)));
      const mat = createFloorMaterial(resolved, true, rw, rd);
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -2;
      mat.polygonOffsetUnits = -2;
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat);
      mesh.rotation.x = -Math.PI / 2;
      // Above the slab/joints but under the contact shadows (4 mm).
      mesh.position.y = 0.002;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    if (group.children.length > 0) {
      if (focusedRoomIdRef.current && !walkingRef.current) group.visible = false;
      scene.add(group);
    }
    invalidate.current();
    return () => {
      scene.remove(group);
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          disposeMaterialSafely(obj.material as THREE.Material);
        }
      });
    };
  }, [layout, floorFinish, roomFloorFinishes, recoveryNonce]);

  // Single-Room Focus Mode: isolate one room's walls, floor, and furniture while keeping
  // full-home state unified; automatically suspends when entering Walkthrough.
  React.useLayoutEffect(() => {
    const scene = sceneRef.current;
    const rig = sceneRigRef.current;
    if (!scene || !rig) return;

    const removeFocusedFloor = () => {
      const existing = focusedFloorRef.current;
      if (!existing) return;
      scene.remove(existing);
      existing.geometry.dispose();
      disposeMaterialSafely(existing.material as THREE.Material);
      focusedFloorRef.current = null;
    };

    removeFocusedFloor();

    const activeFocusRoom = !walking && focusedRoomId
      ? layout.rooms.find((r) => r.id === focusedRoomId) ?? null
      : null;

    const structure = scene.getObjectByName('Walls');
    const roomFloors = scene.getObjectByName('RoomFloors');

    if (activeFocusRoom) {
      const rb = getRoomBoundsCm(activeFocusRoom);
      const pad = 0.24;
      const planes = rb
        ? [
            new THREE.Plane(new THREE.Vector3(1, 0, 0), -(rb.minX / 100 - pad)),
            new THREE.Plane(new THREE.Vector3(-1, 0, 0), rb.maxX / 100 + pad),
            new THREE.Plane(new THREE.Vector3(0, 0, 1), -(rb.minY / 100 - pad)),
            new THREE.Plane(new THREE.Vector3(0, 0, -1), rb.maxY / 100 + pad),
          ]
        : [];

      if (structure) {
        for (const section of structure.children) {
          const piece = section.userData.piece as WallPieceGeometry | undefined;
          section.visible = piece ? wallPieceBordersRoom(piece, activeFocusRoom) : true;
        }
      }
      for (const mat of rig.clippableMaterials) {
        mat.clippingPlanes = planes;
        mat.clipShadows = planes.length > 0;
        mat.needsUpdate = true;
      }

      if (activeFocusRoom.polygon.length >= 3) {
        rig.floor.visible = false;
        if (roomFloors) roomFloors.visible = false;
        const xs = activeFocusRoom.polygon.map((p) => p.x);
        const ys = activeFocusRoom.polygon.map((p) => p.y);
        const rw = Math.max(0.5, (Math.max(...xs) - Math.min(...xs)) / 100);
        const rd = Math.max(0.5, (Math.max(...ys) - Math.min(...ys)) / 100);
        const shape = new THREE.Shape(
          activeFocusRoom.polygon.map((p) => new THREE.Vector2(p.x / 100, -p.y / 100)),
        );
        const resolved = resolveRoomFloorFinish(
          activeFocusRoom.id,
          activeFocusRoom.type,
          floorFinish,
          roomFloorFinishes,
        );
        const mat = createFloorMaterial(resolved, true, rw, rd);
        const focusedMesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat);
        focusedMesh.name = 'FocusedRoomFloor';
        focusedMesh.userData.isHelperOverlay = true;
        focusedMesh.rotation.x = -Math.PI / 2;
        focusedMesh.position.y = 0;
        focusedMesh.receiveShadow = true;
        scene.add(focusedMesh);
        focusedFloorRef.current = focusedMesh;
      } else {
        rig.floor.visible = true;
        if (roomFloors) roomFloors.visible = true;
      }

      for (const group of furnitureGroupsRef.current) {
        group.visible = group.userData.roomId === activeFocusRoom.id;
      }
      for (const asset of customGlbsRef.current) {
        asset.group.visible = isPointInFocusedRoom(asset.xCm, asset.zCm, activeFocusRoom);
      }
    } else {
      if (structure) {
        for (const section of structure.children) {
          section.visible = true;
        }
      }
      for (const mat of rig.clippableMaterials) {
        if (mat.clippingPlanes && mat.clippingPlanes.length > 0) {
          mat.clippingPlanes = [];
          mat.clipShadows = false;
          mat.needsUpdate = true;
        }
      }
      rig.floor.visible = true;
      if (roomFloors) roomFloors.visible = true;
      for (const group of furnitureGroupsRef.current) {
        group.visible = true;
      }
      for (const asset of customGlbsRef.current) {
        asset.group.visible = true;
      }
    }

    invalidate.current();
    return () => {
      removeFocusedFloor();
    };
  }, [focusedRoomId, walking, layout, heightCm, floorFinish, roomFloorFinishes, roomFurniture, customGlbs, recoveryNonce, catalogRevision]);

  // Reframe camera cleanly only when the focused room changes (never during furniture drags/edits).
  useEffect(() => {
    const focusRoom = focusedRoomId
      ? layout.rooms.find((r) => r.id === focusedRoomId) ?? null
      : null;
    const rb = focusRoom ? getRoomBoundsCm(focusRoom) : null;
    focusedRoomBoundsRef.current = rb
      ? new THREE.Box3(
          new THREE.Vector3(rb.minX / 100 - 0.18, 0, rb.minY / 100 - 0.18),
          new THREE.Vector3(rb.maxX / 100 + 0.18, heightCm / 100, rb.maxY / 100 + 0.18),
        )
      : null;
    if (prevFocusedRoomIdRef.current !== focusedRoomId) {
      prevFocusedRoomIdRef.current = focusedRoomId;
      applyCameraView(cameraViewRef.current);
      invalidate.current();
    }
  }, [focusedRoomId, layout, heightCm, recoveryNonce, applyCameraView]);

  // Whole-home + per-room independent wall paint colors (works across Single-Room Focus, Whole-Home View, and Walkthrough)
  useEffect(() => {
    const scene = sceneRef.current;
    const rig = sceneRigRef.current;
    if (!scene || !rig) return;

    const existing = scene.getObjectByName('RoomWalls');
    if (existing) {
      scene.remove(existing);
      existing.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          disposeMaterialSafely(obj.material as THREE.Material);
        }
      });
    }

    const activeFocusRoom = !walking && focusedRoomId
      ? layout.rooms.find((r) => r.id === focusedRoomId) ?? null
      : null;

    if (activeFocusRoom) {
      const resolved = resolveRoomWallFinish(activeFocusRoom.id, wallFinish, roomWallFinishes);
      rig.wallMat.color.setHex(WALL_FINISH_PRESETS[resolved].colorHex);
      invalidate.current();
      return;
    }

    rig.wallMat.color.setHex(WALL_FINISH_PRESETS[wallFinish].colorHex);

    const overriddenRooms = layout.rooms.filter((r) => {
      if (r.polygon.length < 3) return false;
      const resolved = resolveRoomWallFinish(r.id, wallFinish, roomWallFinishes);
      return resolved !== wallFinish;
    });
    if (overriddenRooms.length === 0) {
      invalidate.current();
      return;
    }

    const wallLimit = !walking && (lowWalls || cameraView === 'top') ? 55 : heightCm;
    const group = new THREE.Group();
    group.name = 'RoomWalls';
    group.userData.isHelperOverlay = true;

    const matCache = new Map<WallFinishPreset, THREE.MeshStandardMaterial>();
    const getPaintMat = (preset: WallFinishPreset) => {
      let m = matCache.get(preset);
      if (!m) {
        m = createPlasterWallMaterial(WALL_FINISH_PRESETS[preset].colorHex);
        m.polygonOffset = true;
        m.polygonOffsetFactor = -2;
        m.polygonOffsetUnits = -2;
        matCache.set(preset, m);
      }
      return m;
    };

    for (const p of model.pieces) {
      const ux = Math.cos(p.angle);
      const uz = -Math.sin(p.angle);
      const nx = Math.sin(p.angle);
      const nz = Math.cos(p.angle);
      const bands: Array<[number, number]> = !p.opening
        ? [[0, wallLimit]]
        : [
            [0, Math.min(p.sill, wallLimit)],
            [p.head, wallLimit],
          ];
      const activeBands = bands.filter(([b, t]) => t - b > 1);
      if (activeBands.length === 0) continue;

      const sampleCount = Math.max(4, Math.min(48, Math.ceil(p.length / 18)));
      const stepLen = p.length / sampleCount;

      for (const room of overriddenRooms) {
        const preset = resolveRoomWallFinish(room.id, wallFinish, roomWallFinishes);
        const paintMat = getPaintMat(preset);
        for (const face of [-1, 1] as const) {
          const probeOffset = p.thickness / 2 + 8;
          let runStart = -1;
          const flushRun = (startIdx: number, endIdx: number) => {
            const spanStartCm = -p.length / 2 + startIdx * stepLen;
            const spanEndCm = -p.length / 2 + endIdx * stepLen;
            const spanLenCm = spanEndCm - spanStartCm;
            if (spanLenCm < 4) return;
            const localCenterX = (spanStartCm + spanEndCm) / 200;
            const localZ = face * (p.thickness / 200 + 0.0025);
            for (const [bottom, top] of activeBands) {
              const geo = new THREE.PlaneGeometry(spanLenCm / 100, (top - bottom) / 100);
              const mesh = new THREE.Mesh(geo, paintMat);
              const section = new THREE.Group();
              section.position.set(p.x / 100, 0, p.z / 100);
              section.rotation.y = p.angle;
              mesh.position.set(localCenterX, (bottom + top) / 200, localZ);
              if (face < 0) mesh.rotation.y = Math.PI;
              mesh.receiveShadow = true;
              section.add(mesh);
              group.add(section);
            }
          };

          for (let i = 0; i < sampleCount; i++) {
            const along = -p.length / 2 + (i + 0.5) * stepLen;
            const sx = p.x + ux * along + face * nx * probeOffset;
            const sz = p.z + uz * along + face * nz * probeOffset;
            const inside = insidePolygon(room.polygon, sx, sz);
            if (inside && runStart === -1) runStart = i;
            else if (!inside && runStart !== -1) {
              flushRun(runStart, i);
              runStart = -1;
            }
          }
          if (runStart !== -1) flushRun(runStart, sampleCount);
        }
      }
    }

    if (group.children.length > 0) scene.add(group);
    invalidate.current();
    return () => {
      scene.remove(group);
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
      matCache.forEach((m) => disposeMaterialSafely(m));
    };
  }, [wallFinish, roomWallFinishes, focusedRoomId, walking, lowWalls, cameraView, layout, model, heightCm, recoveryNonce]);

  useEffect(() => {
    const rig = sceneRigRef.current;
    if (!rig) return;
    const isHigh = renderQuality === 'high';
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    rig.renderer.setPixelRatio(Math.min(dpr, isHigh ? 2 : 1.25));
    const shadowSize = isHigh ? 2048 : 1024;
    if (rig.keyLight.shadow.mapSize.x !== shadowSize) {
      rig.keyLight.shadow.dispose();
      rig.keyLight.shadow.mapSize.set(shadowSize, shadowSize);
      rig.keyLight.shadow.needsUpdate = true;
    }
    for (const asset of customGlbsRef.current) {
      asset.group.traverse((obj) => {
        if (obj.userData?.isContactShadow) obj.visible = isHigh;
      });
    }
    invalidate.current();
  }, [renderQuality, recoveryNonce]);

  // 3D keyboard editing shortcuts for selected furniture or custom GLB (Arrows 5cm / Shift 1cm, R +90°, Delete remove)
  useEffect(() => {
    if (walking || showSpecModal) return;
    if (!selectedFurnishing && !selectedCustomGlbId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('dialog[open], nav')) return;
      // Never hijack browser/OS shortcuts (e.g. Ctrl+R / Cmd+R refresh, Ctrl+S, Alt+Arrow navigation)
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSelectedCustomGlbId(null);
        onSelectFurnishingRef.current?.(null, null);
        return;
      }
      const step = e.shiftKey ? 1 : 5;
      let dx = 0;
      let dz = 0;
      let rotate = false;
      let remove = false;
      if (e.key === 'ArrowLeft') dx = -step;
      else if (e.key === 'ArrowRight') dx = step;
      else if (e.key === 'ArrowUp') dz = -step;
      else if (e.key === 'ArrowDown') dz = step;
      else if (e.key === 'r' || e.key === 'R') rotate = true;
      else if (e.key === 'Delete' || e.key === 'Backspace') remove = true;
      else return;

      e.preventDefault();
      if (selectedCustomGlbId) {
        if (remove) {
          removeCustomGlb(selectedCustomGlbId);
        } else {
          updateCustomGlb(selectedCustomGlbId, (asset) => ({
            ...asset,
            xCm: asset.xCm + dx,
            zCm: asset.zCm + dz,
            rotationDeg: rotate ? (asset.rotationDeg + 90) % 360 : asset.rotationDeg,
          }));
        }
        return;
      }
      if (selectedFurnishing) {
        if (remove) {
          onDeleteFurnishingRef.current?.(selectedFurnishing);
          return;
        }
        const prev = furnitureTransformsRef.current[selectedFurnishing] ?? { offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 };
        onFurnitureTransformChangeRef.current?.(selectedFurnishing, {
          ...prev,
          offsetXcm: prev.offsetXcm + dx,
          offsetZcm: prev.offsetZcm + dz,
          rotationDeg: rotate ? (prev.rotationDeg + 90) % 360 : prev.rotationDeg,
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [walking, showSpecModal, selectedFurnishing, selectedCustomGlbId, updateCustomGlb, removeCustomGlb]);

  useEffect(() => {
    invalidate.current();
  }, [furnitureTransforms, roomFurniture, selectedFurnishing, style, targetRoomId]);

  useEffect(() => {
    const structure = sceneRef.current?.getObjectByName('Walls');
    if (!structure || !selectedWall) return;
    const selected = structure.children.filter(child => child.userData.wallId === selectedWall.id);
    const box = new THREE.Box3();
    for (const section of selected) {
      section.updateWorldMatrix(true, true);
      for (const mesh of section.children) if (mesh.visible) box.expandByObject(mesh);
    }
    if (box.isEmpty()) return;
    const outline = new THREE.Box3Helper(box, 0xa5b4fc);
    structure.parent?.add(outline);
    invalidate.current();
    return () => {
      outline.removeFromParent();
      outline.dispose();
      invalidate.current();
    };
  }, [selectedWall, model, lowWalls, cameraView]);

  useEffect(()=>{
    const scene=sceneRef.current;
    const room=layout.rooms.find(r=>r.id===targetRoomId);
    if(!scene || !room || walking || cameraView!=='top') return;
    const geometry=new THREE.BufferGeometry().setFromPoints(room.polygon.map(p=>new THREE.Vector3(p.x/100,0.59,p.y/100)));
    const line=new THREE.LineLoop(geometry,new THREE.LineBasicMaterial({color:0x818cf8}));
    scene.add(line);
    invalidate.current();
    return ()=>{scene.remove(line);line.geometry.dispose();line.material.dispose();invalidate.current();};
  },[layout,targetRoomId,walking,cameraView,heightCm]);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const exportModel = async () => {
    const scene = sceneRef.current;
    if (!scene) return;
    setExporting(true);
    setExportError(false);
    try {
      const root = new THREE.Group();
      root.name = layout.scale.confidence === 'calibrated' ? 'Calibrated' : 'Estimated';

      // Temporarily restore whole-home visibility while cloning so exporting from
      // Single-Room Focus Mode still produces the complete, unclipped house.
      const prevVis = new Map<THREE.Object3D, boolean>();
      const restoreTempVisibility = () => {
        prevVis.forEach((wasVisible, obj) => {
          obj.visible = wasVisible;
        });
      };
      const showTemporarily = (obj: THREE.Object3D | undefined | null) => {
        if (!obj || obj.visible) return;
        prevVis.set(obj, false);
        obj.visible = true;
      };
      if (focusedRoomIdRef.current) {
        const wallsObj = scene.getObjectByName('Walls');
        if (wallsObj) {
          for (const section of wallsObj.children) showTemporarily(section);
        }
        showTemporarily(scene.getObjectByName('Floor'));
        showTemporarily(scene.getObjectByName('RoomFloors'));
        for (const g of furnitureGroupsRef.current) showTemporarily(g);
        for (const a of customGlbsRef.current) showTemporarily(a.group);
      }

      try {
        for (const item of scene.children) {
          if (
            item.name === 'RotationGizmo' ||
            item.name === 'SnapGuides' ||
            item.name === 'FurnitureDimensionCallouts' ||
            item.userData?.isHelperOverlay
          ) continue;
          if (item.visible && (item instanceof THREE.Group || item instanceof THREE.Mesh)) root.add(item.clone());
        }
      } finally {
        restoreTempVisibility();
      }

      separateInstallationParts(root);
      const structure = root.getObjectByName('Walls');
      if (structure) showWalls(structure, heightCm);
      const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
      const data = await new GLTFExporter().parseAsync(root, { binary: true });
      if (!(data instanceof ArrayBuffer)) throw new Error('Invalid GLB');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([data], { type: 'model/gltf-binary' }));
      link.download = layout.imageName.replace(/\.[^.]+$/, '') + '-' + root.name + '.glb';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch {
      setExportError(true);
    } finally {
      setExporting(false);
    }
  };

  const selectedCustomGlb = customGlbs.find((asset) => asset.id === selectedCustomGlbId) ?? null;
  const spaceReport = React.useMemo(
    () =>
      buildSpaceSummaryReport(
        layout,
        heightCm,
        roomFurniture,
        modelSizes,
        customGlbs.map((asset) => ({
          id: asset.id,
          name: asset.name,
          widthCm: asset.baseWidthCm * asset.scale,
          depthCm: asset.baseDepthCm * asset.scale,
          heightCm: asset.baseHeightCm * asset.scale,
        })),
      ),
    [layout, heightCm, roomFurniture, modelSizes, customGlbs],
  );

  const hudWarnings = React.useMemo(() => {
    const items: string[] = [];
    if (layout.rooms.length > 0 && layout.issues.some(issue => issue.id === 'rooms-review')) {
      items.push('牆線已變更，請核對房間邊界');
    }
    if (isolated.length > 0) {
      items.push(`${isolated.length === 1 ? isolated[0].name : `${isolated.length} 個區域`} 未連通入口，請核對門窗`);
    }
    if (model.warnings.length > 0) {
      items.push(`${model.warnings.length} 處開口未建完整，請核對位置`);
    }
    if (layout.openings.some(o => openingElevation(o, heightCm, layout.openings).clipped)) items.push('門窗超過牆高，請核對實際高度');
    if (glbError) items.push(glbError);
    if (exportError) items.push('匯出失敗，請重試');
    return items;
  }, [layout, heightCm, isolated, model.warnings.length, glbError, exportError]);


  const activeRoomName = targetRoomId ? layout.rooms.find(room => room.id === targetRoomId)?.name : null;
  const activeRoomReport = targetRoomId ? spaceReport.rooms.find(r => r.id === targetRoomId) ?? null : null;
  const hasCustomScenePrefs =
    lightingPreset !== DEFAULT_SCENE_PREFS.lightingPreset ||
    floorFinish !== DEFAULT_SCENE_PREFS.floorFinish ||
    wallFinish !== DEFAULT_SCENE_PREFS.wallFinish ||
    cabinetFinish !== DEFAULT_SCENE_PREFS.cabinetFinish ||
    Object.keys(roomFloorFinishes).length > 0 ||
    Object.keys(roomWallFinishes).length > 0;
  const selectedFurnishingTransform = selectedFurnishing
    ? (furnitureTransforms[selectedFurnishing] ?? { offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 })
    : null;
  const selectedFurnishingAngle = liveRotation
    ? liveRotation.deg
    : normalizeAngleDeg(selectedFurnishingTransform?.rotationDeg ?? 0);
  const selectedFurnishingLabel = selectedFurnishing
    ? (FLOOR_PLAN_FURNISHING_ITEMS.find((item) => item.key === kindOf(selectedFurnishing))?.name ?? selectedFurnishing) +
      (selectedFurnishing.includes('#') ? ` ${selectedFurnishing.split('#')[1]}` : '')
    : '';
  const selectedFurnishingFinishOptions = selectedFurnishing
    ? getFurnitureFinishOptionsForKind(kindOf(selectedFurnishing))
    : [];

  return (
    <div
      className={walking ? 'fixed inset-0 z-[250] overflow-hidden bg-black' : 'relative h-full w-full overflow-hidden rounded-2xl bg-canvas'}
      onDragOver={(e) => {
        if (walking) return;
        e.preventDefault();
        setIsDraggingGlb(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setIsDraggingGlb(false);
      }}
      onDrop={(e) => {
        if (walking) return;
        e.preventDefault();
        setIsDraggingGlb(false);
        void handleImportGlbFiles(e.dataTransfer.files);
      }}
    >
      <div ref={mountRef} className="h-full w-full" />
      {contextLost && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-canvas/90 p-4 text-center backdrop-blur-md">
          <p className="text-sm font-semibold text-ink">3D 繪圖環境暫時中斷（WebGL Context Lost）</p>
          <p className="max-w-xs text-xs text-muted">
            可能是瀏覽器分頁休眠或顯示卡記憶體重整，點擊下方按鈕即可無損恢復目前配置。
          </p>
          <button
            type="button"
            onClick={() => {
              setContextLost(false);
              setRecoveryNonce((n) => n + 1);
            }}
            className="rounded-full bg-primary px-5 py-2 text-xs font-semibold text-on-primary hover:bg-primary-hover transition-colors"
          >
            立即恢復 3D 畫面
          </button>
        </div>
      )}
      <input
        ref={glbInputRef}
        type="file"
        accept=".glb,.gltf"
        className="hidden"
        onChange={(e) => {
          void handleImportGlbFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={projectJsonInputRef}
        type="file"
        accept=".json,.roomwise.json,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) projectManager?.onImportJson(file);
          e.target.value = '';
        }}
      />
      {isDraggingGlb && !walking && (
        <div className="pointer-events-none absolute inset-4 z-30 flex flex-col items-center justify-center rounded-2xl border border-dashed border-sage/70 bg-canvas/90 text-center backdrop-blur-md">
          <Upload size={26} className="mb-2 text-accent" />
          <p className="text-sm font-semibold text-ink">放開即可把 3D 家具放進房間</p>
          <p className="mt-1 text-xs text-muted">支援常見 .glb / .gltf 3D 家具模型檔</p>
        </div>
      )}
      {walking ? (
        <Walkthrough
          rig={walkRig}
          model={model}
          layout={layout}
          heightCm={heightCm}
          style={style}
          lightingPreset={lightingPreset}
          initialRoomId={focusedRoomId}
          realScenes={realScenes}
          onSaveCapture={onSaveWalkCapture}
          exit={exitWalk}
        />
      ) : <>
      {/* Top-left floating stack: Single-Room Focus Switcher + lightweight calibration/warning notices */}
      <div className="pointer-events-none absolute left-3 top-3 z-20 flex max-w-[calc(100%-24px)] flex-col items-start gap-1.5">
        {layout.rooms.length > 1 && (
          <div
            data-room-focus-switcher="true"
            role="tablist"
            aria-label="切換全屋或單一空間佈置"
            onPointerDown={(e) => e.stopPropagation()}
            className="pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar rounded-full border border-line bg-panel/92 p-1 shadow-lg backdrop-blur-xl"
          >
            <button
              type="button"
              role="tab"
              aria-selected={focusedRoomId === null}
              onClick={() => handleSelectFocusRoom(null)}
              className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                focusedRoomId === null
                  ? 'bg-primary text-on-primary shadow-sm'
                  : 'text-body hover:bg-tint/[0.08] hover:text-ink'
              }`}
            >
              <Home size={13} />
              <span>全屋</span>
            </button>
            <span className="h-3.5 w-px shrink-0 bg-line" aria-hidden="true" />
            {layout.rooms.map((room) => {
              const isFocused = focusedRoomId === room.id;
              return (
                <button
                  key={room.id}
                  type="button"
                  role="tab"
                  aria-selected={isFocused}
                  onClick={() => handleSelectFocusRoom(room.id)}
                  className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                    isFocused
                      ? 'bg-primary text-on-primary shadow-sm'
                      : 'text-body hover:bg-tint/[0.08] hover:text-ink'
                  }`}
                >
                  {room.name}
                </button>
              );
            })}
          </div>
        )}
        {focusedRoomId && !openMenu && (() => {
          const focusedRoomObj = layout.rooms.find((r) => r.id === focusedRoomId);
          return (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="pointer-events-auto flex flex-wrap items-center gap-1.5"
            >
              <div className="rounded-full border border-line/70 bg-panel/85 px-2.5 py-0.5 text-[11px] text-muted shadow-sm backdrop-blur-md">
                單房佈置中 · 修改會同步保留，隨時點「全屋」合併總覽
              </div>
              {onRenderFocusedRoom && focusedRoomObj && (
                <button
                  type="button"
                  onClick={() => onRenderFocusedRoom(focusedRoomObj.id, focusedRoomObj.name)}
                  className="flex items-center gap-1 rounded-full border border-sage/35 bg-panel/92 px-2.5 py-0.5 text-[11px] font-semibold text-accent shadow-sm backdrop-blur-md transition-colors hover:bg-primary hover:text-on-primary"
                  title="以目前單房 3D 角度直接生成寫實裝潢效果圖"
                >
                  <Sparkles size={11} />
                  <span>生成此房寫實圖</span>
                </button>
              )}
            </div>
          );
        })()}
        {!layout.locked && !spaceReport.calibrated && (
          <div className="rounded-full bg-panel/85 px-3 py-1 text-xs text-body ring-1 ring-tint/[0.08] backdrop-blur-xl">
            點擊任一直牆可輸入實測長度校正全圖比例
          </div>
        )}
        {hudWarnings.length > 0 && (
          <div role="alert" className="flex items-center gap-1.5 rounded-full bg-panel/90 px-3.5 py-1.5 text-xs text-warning shadow-lg ring-1 ring-[#e5ad60]/25 backdrop-blur-xl">
            <AlertTriangle size={13} className="flex-shrink-0 text-warning" />
            <span>{hudWarnings.join(' · ')}</span>
            {(isolated.length > 0 || model.warnings.length > 0) && (
              <button className="pointer-events-auto shrink-0 font-semibold underline underline-offset-2" onClick={controls.edit}>查看格局</button>
            )}
          </div>
        )}
      </div>

      {/* Docked Left Material & Lighting Drawer inside 3D canvas (fully scrollable, never clipped offscreen) */}
      {openMenu === 'materials' && (
        <div
          data-studio-materials-panel="true"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-3 left-3 top-3 z-30 flex w-72 max-w-[calc(100%-24px)] flex-col overflow-hidden rounded-2xl border border-line bg-panel/95 text-xs text-ink shadow-2xl backdrop-blur-2xl"
        >
          <header className="flex flex-shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3">
            <span className="font-semibold text-ink">材質與光線</span>
            <div className="flex items-center gap-1.5">
              {hasCustomScenePrefs && (
                <button
                  type="button"
                  onClick={() => updateScenePrefs(() => ({
                    ...DEFAULT_SCENE_PREFS,
                    roomFloorFinishes: {},
                    roomWallFinishes: {},
                    renderQuality,
                  }))}
                  className="rounded-full bg-tint/[0.06] px-2.5 py-1 text-[11px] font-medium text-accent transition-colors hover:bg-tint/[0.12] hover:text-accent"
                >
                  還原外觀
                </button>
              )}
              <button
                type="button"
                aria-label="關閉材質面板"
                onClick={() => setOpenMenu(null)}
                className="rounded-full p-1 text-muted transition-colors hover:bg-tint/[0.08] hover:text-ink"
              >
                <X size={14} />
              </button>
            </div>
          </header>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-3.5">
            <div>
              <p className="mb-2 text-[11px] font-semibold tracking-wider text-muted">光線氛圍</p>
              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="光線氛圍">
                {(Object.keys(LIGHTING_PRESETS) as SceneLightingPreset[]).map(key => (
                  <button
                    type="button"
                    key={key}
                    onClick={() => setLightingPreset(key)}
                    className={`rounded-xl px-2 py-1.5 text-xs font-semibold transition-colors ${
                      lightingPreset === key
                        ? 'bg-primary text-on-primary'
                        : 'bg-tint/[0.05] text-body hover:bg-tint/[0.1] hover:text-ink'
                    }`}
                  >
                    {LIGHTING_PRESETS[key].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-line pt-3.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold tracking-wider text-muted">地板材質</p>
                {targetRoomId && activeRoomName && (
                  <div className="flex rounded-full bg-tint/[0.06] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setFloorEditScope('whole')}
                      className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${floorEditScope === 'whole' ? 'bg-primary text-on-primary' : 'text-muted hover:text-ink'}`}
                    >
                      全屋
                    </button>
                    <button
                      type="button"
                      onClick={() => setFloorEditScope('room')}
                      className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${floorEditScope === 'room' ? 'bg-primary text-on-primary' : 'text-muted hover:text-ink'}`}
                    >
                      僅{activeRoomName}
                    </button>
                  </div>
                )}
              </div>
              {(() => {
                const editingRoom = floorEditScope === 'room' && targetRoomId
                  ? layout.rooms.find((r) => r.id === targetRoomId) ?? null
                  : null;
                const activeFloor = editingRoom
                  ? resolveRoomFloorFinish(editingRoom.id, editingRoom.type, floorFinish, roomFloorFinishes)
                  : floorFinish;
                return (
                  <>
                    <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="地板材質">
                      {(Object.keys(FLOOR_FINISH_PRESETS) as FloorFinishPreset[]).map(key => (
                        <button
                          type="button"
                          key={key}
                          onClick={() =>
                            editingRoom
                              ? setRoomFloorFinish(editingRoom.id, key)
                              : setFloorFinish(key)
                          }
                          className={`rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            activeFloor === key
                              ? 'bg-primary font-semibold text-on-primary'
                              : 'bg-tint/[0.05] text-body hover:bg-tint/[0.1] hover:text-ink'
                          }`}
                        >
                          {FLOOR_FINISH_PRESETS[key].label}
                        </button>
                      ))}
                    </div>
                    {editingRoom && roomFloorFinishes[editingRoom.id] && (
                      <button
                        type="button"
                        onClick={() => setRoomFloorFinish(editingRoom.id, null)}
                        className="mt-2 w-full rounded-xl bg-tint/[0.04] py-1.5 text-xs text-muted hover:bg-tint/[0.08] hover:text-ink"
                      >
                        恢復{editingRoom.name}預設地板
                      </button>
                    )}
                  </>
                );
              })()}
            </div>

            <div className="border-t border-line pt-3.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold tracking-wider text-muted">牆面色調</p>
                {targetRoomId && activeRoomName && (
                  <div className="flex rounded-full bg-tint/[0.06] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setWallEditScope('whole')}
                      className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${wallEditScope === 'whole' ? 'bg-primary text-on-primary' : 'text-muted hover:text-ink'}`}
                    >
                      全屋
                    </button>
                    <button
                      type="button"
                      onClick={() => setWallEditScope('room')}
                      className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${wallEditScope === 'room' ? 'bg-primary text-on-primary' : 'text-muted hover:text-ink'}`}
                    >
                      僅{activeRoomName}
                    </button>
                  </div>
                )}
              </div>
              {(() => {
                const editingRoom = wallEditScope === 'room' && targetRoomId
                  ? layout.rooms.find((r) => r.id === targetRoomId) ?? null
                  : null;
                const activeWall = editingRoom
                  ? resolveRoomWallFinish(editingRoom.id, wallFinish, roomWallFinishes)
                  : wallFinish;
                return (
                  <>
                    <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="牆面色調">
                      {(Object.keys(WALL_FINISH_PRESETS) as WallFinishPreset[]).map(key => (
                        <button
                          type="button"
                          key={key}
                          onClick={() =>
                            editingRoom
                              ? setRoomWallFinish(editingRoom.id, key)
                              : setWallFinish(key)
                          }
                          className={`flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            activeWall === key
                              ? 'bg-primary font-semibold text-on-primary'
                              : 'bg-tint/[0.05] text-body hover:bg-tint/[0.1] hover:text-ink'
                          }`}
                        >
                          <span
                            className="h-3 w-3 flex-shrink-0 rounded-full ring-1 ring-black/20"
                            style={{ backgroundColor: WALL_FINISH_PRESETS[key].swatchHex }}
                          />
                          <span>{WALL_FINISH_PRESETS[key].label}</span>
                        </button>
                      ))}
                    </div>
                    {editingRoom && roomWallFinishes[editingRoom.id] && (
                      <button
                        type="button"
                        onClick={() => setRoomWallFinish(editingRoom.id, null)}
                        className="mt-2 w-full rounded-xl bg-tint/[0.04] py-1.5 text-xs text-muted hover:bg-tint/[0.08] hover:text-ink"
                      >
                        恢復{editingRoom.name}預設牆色
                      </button>
                    )}
                  </>
                );
              })()}
            </div>

            <div className="border-t border-line pt-3.5">
              <p className="mb-2 text-[11px] font-semibold tracking-wider text-muted">系統櫃門片</p>
              <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="系統櫃門片">
                {(Object.keys(CABINET_FINISH_PRESETS) as CabinetFinishPreset[]).map(key => (
                  <button
                    type="button"
                    key={key}
                    onClick={() => setCabinetFinish(key)}
                    className={`flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      cabinetFinish === key
                        ? 'bg-primary font-semibold text-on-primary'
                        : 'bg-tint/[0.05] text-body hover:bg-tint/[0.1] hover:text-ink'
                    }`}
                  >
                    <span
                      className="h-3 w-3 flex-shrink-0 rounded-full ring-1 ring-black/25"
                      style={{ background: CABINET_FINISH_PRESETS[key].swatchHex }}
                    />
                    <span>{CABINET_FINISH_PRESETS[key].label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {circulation && <CirculationPlanner layout={layout} height={heightCm} calibrated={spaceReport.calibrated}
        items={circulation.items} initial={circulation.hint} onClose={() => setCirculation(null)}
        onMove={onFurnitureTransformChange && (({item, dx, dy}) => {
          if (!item.key) return;
          const current = roomFurniture[item.roomId ?? 'whole']?.transforms[item.key];
          onFurnitureTransformChange(item.key, {
            scale: 1, rotationDeg: 0, ...current,
            offsetXcm: (current?.offsetXcm ?? 0) + dx,
            offsetZcm: (current?.offsetZcm ?? 0) + dy,
          }, item.roomId);
          setCirculation(null);
          setSelectedCustomGlbId(null);
          onSelectFurnishing?.(item.key, item.roomId);
        })}
        onLocate={item => {
          setCirculation(null);
          setSelectedCustomGlbId(item.custom ?? null);
          onSelectFurnishing?.(item.key ?? null, item.roomId);
        }}
      />}

      <StudioNavigation
        controls={controls}
        projectName={projectManager?.activeName || layout.imageName}
        menu={openMenu}
        setMenu={setOpenMenu}
        cameraView={cameraView}
        onCameraViewChange={(view) => applyCameraView(view)}
        lowWalls={lowWalls}
        onToggleLowWalls={() => setLowWalls((v) => !v)}
        canWalk={layout.walls.length > 0 && heightCm >= 180}
        onWalk={() => {
          setWallId(null);
          setOpenMenu(null);
          setWalking(true);
        }}
        budget={() => setShowSpecModal(true)}
        homeMenuContent={
          <div className="space-y-3">
            {projectManager && (
              <div className="space-y-2 border-b border-line pb-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold tracking-wider text-muted">
                    我的設計方案（{Math.max(1, projectManager.items.length)}）
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      projectManager.onDuplicate();
                    }}
                    className="flex items-center gap-1 rounded-full bg-sage/15 px-2 py-0.5 text-[11px] font-semibold text-accent transition-colors hover:bg-sage/25"
                    title="複製目前配置成新方案，方便比較不同擺法或風格"
                  >
                    <Copy size={11} />
                    <span>複製成新方案</span>
                  </button>
                </div>
                {projectManager.items.length > 0 && (
                  <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
                    {projectManager.items.map((item) => {
                      const isCurrent = item.id === projectManager.activeId;
                      return (
                        <div
                          key={item.id}
                          className={`flex items-center gap-1.5 rounded-xl px-2 py-1.5 transition-colors ${
                            isCurrent ? 'bg-primary/15 ring-1 ring-sage/35' : 'bg-tint/[0.04] hover:bg-tint/[0.08]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (!isCurrent) {
                                setOpenMenu(null);
                                projectManager.onSwitch(item.id);
                              }
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className={`truncate text-xs ${isCurrent ? 'font-semibold text-ink' : 'font-medium text-body'}`}>
                              {item.name}
                            </div>
                            <div className="text-[10px] text-muted">
                              {item.roomCount} 間房 · {item.furnitureCount} 件家具
                            </div>
                          </button>
                          {projectManager.items.length > 1 && (
                            <button
                              type="button"
                              aria-label={`刪除 ${item.name}`}
                              onClick={() => projectManager.onDelete(item.id)}
                              className="shrink-0 rounded-lg p-1 text-subtle transition-colors hover:bg-red-500/15 hover:text-red-400"
                              title="刪除此方案"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      projectManager.onExportJson();
                    }}
                    className={secondaryAction + ' justify-center py-1.5 text-[11px]'}
                    title="下載 .roomwise.json 備份檔，可傳給家人或設計師開啟"
                  >
                    <Download size={12} />
                    <span>匯出備份檔</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      projectJsonInputRef.current?.click();
                    }}
                    className={secondaryAction + ' justify-center py-1.5 text-[11px]'}
                    title="開啟先前儲存的 .roomwise.json 專案備份檔"
                  >
                    <FolderOpen size={12} />
                    <span>匯入備份檔</span>
                  </button>
                </div>
              </div>
            )}
            <p className="truncate text-[11px] text-muted" title={layout.imageName}>平面圖：{layout.imageName}</p>
            <button
              type="button"
              className={primaryAction}
              onClick={() => {
                setOpenMenu(null);
                controls.edit();
              }}
            >
              調整格局與尺寸
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className={secondaryAction + ' justify-center'}
                onClick={() => {
                  setOpenMenu(null);
                  controls.uploadFloorPlan();
                }}
              >
                <Upload size={13} />
                上傳新平面圖
              </button>
              <button
                type="button"
                className={secondaryAction + ' justify-center'}
                onClick={() => {
                  setOpenMenu(null);
                  controls.changeSource();
                }}
              >
                更換來源
              </button>
            </div>
            {controls.reselect && (
              <button
                type="button"
                className={secondaryAction + ' w-full justify-center'}
                onClick={() => {
                  setOpenMenu(null);
                  controls.reselect?.();
                }}
              >
                選擇設計方式（還原／重新設計／空屋）
              </button>
            )}
            <div className="border-t border-line pt-2.5 space-y-1">
              <button
                type="button"
                disabled={glbLoading}
                onClick={() => {
                  setOpenMenu(null);
                  glbInputRef.current?.click();
                }}
                className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-tint/[0.06] disabled:opacity-50"
              >
                <Upload size={14} className="mt-0.5 flex-shrink-0 text-accent" />
                <div>
                  <div className="text-xs font-semibold text-ink">{glbLoading ? '載入 3D 家具中…' : '匯入自己的 3D 家具檔'}</div>
                  <div className="mt-0.5 text-[11px] text-muted">支援常見 .glb 檔案，也可直接拖進畫面</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  setImageTo3DError(null);
                  setShowImageTo3DModal(true);
                }}
                className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-tint/[0.06]"
              >
                <Sparkles size={14} className="mt-0.5 flex-shrink-0 text-accent" />
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <span>用家具照片做 3D</span>
                    <span className="rounded-full bg-sage/15 px-1.5 py-0.5 text-[9px] font-semibold text-accent">選配</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted">內建 33 款不夠？上傳單件家具照就能放進房間試擺</div>
                </div>
              </button>
            </div>
            <div className="border-t border-line pt-2.5">
              <p className="mb-2 text-[11px] font-semibold tracking-wider text-muted">預覽畫質</p>
              <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="畫質與模型細節">
                {([
                  { id: 'high' as const, label: '高精細（桌機）' },
                  { id: 'standard' as const, label: '省電流暢（行動）' },
                ]).map((opt) => (
                  <button
                    type="button"
                    key={opt.id}
                    onClick={() => setRenderQuality(opt.id)}
                    className={`rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      renderQuality === opt.id
                        ? 'bg-primary font-semibold text-on-primary'
                        : 'bg-tint/[0.05] text-body hover:bg-tint/[0.1] hover:text-ink'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        }
        exportMenuContent={
          <div className="space-y-1">
            <button
              type="button"
              disabled={exporting}
              onClick={() => {
                setOpenMenu(null);
                void exportModel();
              }}
              className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-tint/[0.06] disabled:opacity-50"
            >
              <Download size={14} className="mt-0.5 flex-shrink-0 text-accent" />
              <div>
                <div className="text-xs font-semibold text-ink">{exporting ? '匯出中…' : '匯出 3D 模型 (.glb)'}</div>
                <div className="mt-0.5 text-[11px] text-muted">下載可匯入 Blender / SketchUp 的檔案</div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                setShowSpecModal(true);
              }}
              className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-tint/[0.06]"
            >
              <FileSpreadsheet size={14} className="mt-0.5 flex-shrink-0 text-accent" />
              <div>
                <div className="text-xs font-semibold text-ink">裝修預算與家具提案書</div>
                <div className="mt-0.5 text-[11px] text-muted">檢視明細、下載 CSV 或列印 PDF</div>
              </div>
            </button>
          </div>
        }
        bottomBarContent={
          <>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="flex items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${spaceReport.calibrated ? 'bg-sage' : 'bg-[#e5ad60]'}`}
                  title={spaceReport.calibrated ? '已依實測尺寸校正全屋比例' : '目前為 AI 推估比例'}
                />
                <span className="font-semibold tabular-nums text-ink">
                  {spaceReport.totalAreaPing.toFixed(1)} 坪
                </span>
                {activeRoomReport && (
                  <span className="hidden text-accent md:inline">
                    · {activeRoomReport.name} {activeRoomReport.areaPing.toFixed(1)} 坪
                  </span>
                )}
                {spaceReport.calibrated ? (
                  <span
                    className="hidden rounded-full bg-sage/15 px-2 py-0.5 text-[10px] font-medium text-accent sm:inline"
                    title="已依實測尺寸校正全屋與家具比例"
                  >
                    實測比例
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => controls.edit()}
                    title="目前面積與家具尺寸為 AI 推估；點此選一段已知牆長完成全屋校正"
                    className="rounded-full bg-[#e5ad60]/15 px-2 py-0.5 text-[10px] font-semibold text-warning ring-1 ring-[#e5ad60]/30 transition-colors hover:bg-[#e5ad60]/25"
                  >
                    AI 推估 · 去校正
                  </button>
                )}
              </span>
              <span className="h-3.5 w-px bg-tint/[0.08]" aria-hidden />
              <div className="flex items-center gap-1.5">{controls.dimensions}</div>
              {customGlbs.length > 0 && (
                <>
                  <span className="hidden h-3.5 w-px bg-tint/[0.08] md:inline" aria-hidden />
                  <span className="hidden text-muted md:inline">{customGlbs.length} 件 GLB</span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {cameraView !== 'front' && (
                <button
                  type="button"
                  aria-pressed={wallSnapEnabled}
                  onClick={() => setWallSnapEnabled((v) => !v)}
                  title={
                    wallSnapEnabled
                      ? '目前：靠牆磁吸 — 拖曳家具靠近牆面 18 cm 內會自動留 2 cm 貼齊牆面；點此切換為「自由移動」（或拖曳時按住 Shift 暫時關閉）'
                      : '目前：自由移動 — 拖曳家具不會被牆面吸住，可依 5 cm 格點任意停放；點此切回「靠牆磁吸」'
                  }
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    wallSnapEnabled
                      ? 'bg-sage/20 text-accent'
                      : 'bg-tint/[0.05] text-muted hover:bg-tint/[0.1] hover:text-ink'
                  }`}
                >
                  <Magnet size={12} />
                  <span>{wallSnapEnabled ? '靠牆磁吸' : '自由移動'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => (suggestion?.hint ? setCirculation(suggestion) : openCirculation())}
                className={`flex max-w-[240px] items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  suggestion?.hint
                    ? 'bg-[#e5ad60]/15 text-warning ring-1 ring-[#e5ad60]/30 hover:bg-[#e5ad60]/25'
                    : 'bg-tint/[0.05] text-body hover:bg-tint/[0.1] hover:text-ink'
                }`}
                title={suggestion?.hint ? suggestion.hint.title : '檢查房間走道、門片開向與櫃前淨距'}
              >
                {suggestion?.hint ? (
                  <AlertTriangle size={12} className="flex-shrink-0 text-warning" />
                ) : (
                  <CheckCircle2 size={12} className="flex-shrink-0 text-accent" />
                )}
                <span className="truncate">
                  {suggestion?.hint ? suggestion.hint.title : '空間檢查 · 良好'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowSpecModal(true)}
                className="flex items-center gap-1.5 whitespace-nowrap rounded-full bg-tint/[0.05] px-2.5 py-1 text-[11px] font-semibold tabular-nums text-ink transition-colors hover:bg-tint/[0.1]"
                title="開啟裝修預算與家具尺寸明細表"
              >
                <Wallet size={12} className="text-accent" />
                <span>
                  {spaceReport.budgetEstimate.tiers[1]
                    ? `預估 ${spaceReport.budgetEstimate.tiers[1].minWan}–${spaceReport.budgetEstimate.tiers[1].maxWan} 萬`
                    : `${spaceReport.furnitureRows.length} 件家具`}
                </span>
              </button>
            </div>
          </>
        }
      />
      {/* Live 360° Rotation Angle HUD */}
      {liveRotation && (
        <div className="pointer-events-none absolute left-1/2 top-14 z-30 flex -translate-x-1/2 items-center gap-2.5 rounded-full bg-panel/95 px-4 py-1.5 text-xs text-ink shadow-2xl ring-1 ring-tint/[0.1] backdrop-blur-xl">
          <RotateCw size={12} className="text-accent" />
          <span className="font-semibold tabular-nums">{liveRotation.deg}°</span>
          {liveRotation.snapped && (
            <span className="text-accent">· 已對齊 45°</span>
          )}
          <span className="hidden text-muted sm:inline">按住 Shift 1° 自由微調</span>
        </div>
      )}

      {/* Live drag clearance HUD */}
      {!liveRotation && liveClearances && liveClearances.clearances.length > 0 && (
        <div className="pointer-events-none absolute left-1/2 top-14 z-30 flex -translate-x-1/2 flex-wrap items-center justify-center gap-2.5 rounded-full bg-panel/95 px-4 py-1.5 text-xs font-medium text-ink shadow-2xl ring-1 ring-tint/[0.1] backdrop-blur-xl">
          {(liveClearances.snappedX || liveClearances.snappedZ) && (
            <span className="inline-flex items-center gap-1 font-semibold text-accent">
              <Magnet size={11} />已貼牆
            </span>
          )}
          {liveClearances.clearances.map((seg) => {
            const dirLabel = { left: '左', right: '右', top: '上', bottom: '下' }[seg.direction];
            const tone =
              seg.status === 'snapped'
                ? 'text-accent'
                : seg.status === 'tight'
                  ? 'text-warning'
                  : 'text-ink';
            return (
              <span key={seg.direction} className={`tabular-nums ${tone}`}>
                {dirLabel} {seg.status === 'snapped' ? '貼牆' : `${seg.distanceCm} cm`}
              </span>
            );
          })}
          <span className="hidden font-normal text-muted sm:inline">按住 Shift 暫停磁吸</span>
        </div>
      )}

      {/* Contextual Wall Calibration Popup */}
      {selectedWall && (
        <form
          className="absolute bottom-3 left-1/2 z-20 max-w-[95%] -translate-x-1/2 rounded-2xl bg-panel/95 px-4 py-3 text-xs text-ink shadow-floating ring-1 ring-tint/[0.1] backdrop-blur-2xl"
          onPointerDown={(e) => e.stopPropagation()}
          onSubmit={event => {
            event.preventDefault();
            if (!layout.locked && !selectedWall.controlPoints?.length && Number(measurement) > 0) {
              onCalibrate(selectedWall.id, Number(measurement));
              setWallId(null);
            }
          }}
        >
          <div className="flex items-center justify-between gap-4">
            <span className="font-semibold">牆中心線全長 {Math.round(model.pieces.filter(p => p.id === wallId).reduce((sum,p) => sum+p.length, 0))} cm</span>
            <button type="button" aria-label="關閉牆面尺寸" onClick={() => setWallId(null)} className="text-muted hover:text-ink">✕</button>
          </div>
          {!layout.locked && !selectedWall.controlPoints?.length && <div className="mt-2.5 flex gap-2">
            <input type="number" min="1" step="any" required placeholder="實測長度 cm" value={measurement}
              onChange={event => setMeasurement(event.target.value)} className="w-28 rounded-full bg-tint/[0.08] px-3 py-1.5 text-ink outline-none focus:ring-1 focus:ring-sage" />
            <button className="rounded-full bg-primary px-3.5 py-1.5 font-semibold text-on-primary hover:bg-primary-hover transition-colors" type="submit">校正比例</button>
          </div>}
        </form>
      )}

      {/* Contextual Imported GLB Inspector with Free 360° Rotation */}
      {selectedCustomGlb && (
        <div
          className="absolute bottom-3 left-1/2 z-20 flex w-max max-w-[calc(100%-16px)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 sm:gap-3 rounded-2xl sm:rounded-full bg-panel/95 px-3 sm:px-4 py-2 text-xs text-ink shadow-floating ring-1 ring-tint/[0.12] backdrop-blur-2xl"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="min-w-0">
            <span className="max-w-36 truncate font-semibold text-ink inline-block align-middle">{selectedCustomGlb.name}</span>
            <span className="ml-2 hidden text-[11px] tabular-nums text-muted md:inline">
              {Math.round(selectedCustomGlb.baseWidthCm * selectedCustomGlb.scale)}×{Math.round(selectedCustomGlb.baseDepthCm * selectedCustomGlb.scale)} cm
            </span>
          </div>
          <div className="h-3.5 w-px bg-tint/[0.1]" />
          <label className="flex items-center gap-2 text-xs text-body">
            <span>比例</span>
            <input
              type="range"
              min="0.4"
              max="2.2"
              step="0.05"
              value={selectedCustomGlb.scale}
              onChange={(e) => {
                const nextScale = Number(e.target.value);
                updateCustomGlb(selectedCustomGlb.id, (asset) => ({ ...asset, scale: nextScale }));
              }}
              className="studio-slider w-16"
            />
          </label>
          <div className="h-3.5 w-px bg-tint/[0.1]" />
          <label className="flex items-center gap-2 text-xs text-body" title="拖曳滑桿或 3D 地板圓環自由旋轉 360°">
            <RotateCw size={12} className="text-accent" />
            <input
              type="range"
              min="0"
              max="359"
              step="1"
              aria-label="自由旋轉角度"
              value={normalizeAngleDeg(selectedCustomGlb.rotationDeg)}
              onChange={(e) => {
                const nextDeg = normalizeAngleDeg(Number(e.target.value));
                updateCustomGlb(selectedCustomGlb.id, (asset) => ({ ...asset, rotationDeg: nextDeg }));
              }}
              className="studio-slider w-24"
            />
            <span className="w-9 text-right font-semibold tabular-nums text-ink">
              {normalizeAngleDeg(selectedCustomGlb.rotationDeg)}°
            </span>
          </label>
          <button
            type="button"
            onClick={() => removeCustomGlb(selectedCustomGlb.id)}
            className="flex items-center gap-1 rounded-full px-2.5 py-1 font-medium text-muted transition-colors hover:bg-red-500/15 hover:text-red-300 light:hover:text-red-900"
          >
            <Trash2 size={12} />移除
          </button>
          <button
            type="button"
            aria-label="關閉模型操作列"
            onClick={() => setSelectedCustomGlbId(null)}
            className="px-1 text-muted hover:text-ink"
          >✕</button>
        </div>
      )}

      {/* Contextual Selected Furniture Quick Control Pill — Swatches, 360° Rotation & Dimension Toggle */}
      {!selectedCustomGlb && !selectedWall && selectedFurnishing && (
        <div
          className="absolute bottom-3 left-1/2 z-20 flex w-max max-w-[calc(100%-16px)] -translate-x-1/2 flex-wrap sm:flex-nowrap items-center justify-center gap-x-2 gap-y-1.5 rounded-2xl sm:rounded-full bg-panel/95 px-3 sm:px-3.5 py-2 text-xs text-ink shadow-floating ring-1 ring-tint/[0.12] backdrop-blur-2xl"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span className="max-w-36 shrink-0 truncate font-semibold text-ink">
            {selectedFurnishingLabel}
          </span>
          {onFurnitureTransformChange && selectedFurnishingFinishOptions.length > 0 && (
            <>
              <div className="h-3.5 w-px shrink-0 bg-tint/[0.12]" />
              <div
                className="flex shrink-0 items-center gap-1.5"
                role="radiogroup"
                aria-label="家具材質與色調快速切換"
              >
                {(selectedFurnishingTransform?.finishPreset || selectedFurnishingTransform?.customColorHex) && (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={false}
                    onClick={() => {
                      const prev = furnitureTransformsRef.current[selectedFurnishing] ?? { offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 };
                      onFurnitureTransformChange(selectedFurnishing, {
                        ...prev,
                        finishPreset: undefined,
                        customColorHex: undefined,
                        customSurface: undefined,
                      });
                    }}
                    title="恢復跟隨整體風格"
                    aria-label="跟隨風格"
                    className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-tint/[0.08] text-[9px] font-semibold text-body ring-1 ring-tint/25 transition-transform hover:scale-110 hover:text-ink"
                  >
                    ↺
                  </button>
                )}
                {selectedFurnishingTransform?.customColorHex && !selectedFurnishingTransform?.finishPreset && (
                  <span
                    className="h-[18px] w-[18px] shrink-0 scale-110 rounded-full ring-2 ring-ink ring-offset-2 ring-offset-panel"
                    style={{ backgroundColor: selectedFurnishingTransform.customColorHex }}
                    title={`AI 同步色調 ${selectedFurnishingTransform.customColorHex}`}
                  />
                )}
                {selectedFurnishingFinishOptions.map((opt) => {
                  const active = selectedFurnishingTransform?.finishPreset === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      aria-label={`${opt.label}（${opt.materialTag}）`}
                      title={`${opt.label} · ${opt.materialTag}`}
                      onClick={() => {
                        const prev = furnitureTransformsRef.current[selectedFurnishing] ?? { offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 };
                        onFurnitureTransformChange(selectedFurnishing, {
                          ...prev,
                          finishPreset: active ? undefined : opt.id,
                          customColorHex: undefined,
                          customSurface: undefined,
                        });
                      }}
                      className={`h-[18px] w-[18px] shrink-0 rounded-full transition-transform hover:scale-110 ${
                        active
                          ? 'scale-110 ring-2 ring-ink ring-offset-2 ring-offset-panel'
                          : 'ring-1 ring-tint/25 hover:ring-tint/60'
                      }`}
                      style={{ backgroundColor: opt.swatchHex }}
                    />
                  );
                })}
              </div>
            </>
          )}
          {onFurnitureTransformChange && (
            <>
              <div className="h-3.5 w-px shrink-0 bg-tint/[0.12]" />
              <label className="flex shrink-0 items-center gap-1.5 text-body" title="拖曳 3D 地板圓環或滑桿自由旋轉 0°–360°">
                <RotateCw size={12} className="shrink-0 text-accent" />
                <input
                  type="range"
                  min="0"
                  max="359"
                  step="1"
                  aria-label="家具旋轉角度"
                  value={selectedFurnishingAngle}
                  onChange={(e) => {
                    const nextDeg = normalizeAngleDeg(Number(e.target.value));
                    const prev = furnitureTransformsRef.current[selectedFurnishing] ?? { offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 };
                    onFurnitureTransformChange(selectedFurnishing, { ...prev, rotationDeg: nextDeg });
                  }}
                  className="studio-slider w-20"
                />
                <span className="w-8 shrink-0 text-right font-semibold tabular-nums text-ink">
                  {selectedFurnishingAngle}°
                </span>
              </label>
              {selectedFurnishingAngle !== 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const prev = furnitureTransformsRef.current[selectedFurnishing] ?? { offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 };
                    onFurnitureTransformChange(selectedFurnishing, { ...prev, rotationDeg: 0 });
                  }}
                  className="shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[11px] font-medium text-muted transition-colors hover:bg-tint/[0.08] hover:text-ink"
                  title="角度歸零"
                >
                  歸零
                </button>
              )}
            </>
          )}
          <div className="h-3.5 w-px shrink-0 bg-tint/[0.12]" />
          <button
            type="button"
            aria-pressed={showDimensions}
            onClick={() => setShowDimensions((prev) => !prev)}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
              showDimensions
                ? 'bg-sage/20 text-accent ring-1 ring-sage/45'
                : 'bg-tint/[0.05] text-muted hover:bg-tint/[0.1] hover:text-ink'
            }`}
            title="切換 3D 浮動尺寸標示線（寬、深、高）"
          >
            <Ruler size={11} className="shrink-0" />
            尺寸線
          </button>
          {!controls.furnitureOpen && (
            <>
              <div className="h-3.5 w-px shrink-0 bg-tint/[0.12]" />
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  controls.openFurniture();
                }}
                className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-tint/[0.07] px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-tint/[0.14]"
                title="開啟右側面板調整寬、深、高、離地高度與複製"
              >
                <SlidersHorizontal size={11} className="shrink-0 text-accent" />
                詳細尺寸
              </button>
            </>
          )}
          {onDeleteFurnishing && (
            <>
              <div className="h-3.5 w-px shrink-0 bg-tint/[0.12]" />
              <button
                type="button"
                onClick={() => onDeleteFurnishing(selectedFurnishing)}
                className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 font-medium text-muted transition-colors hover:bg-red-500/15 hover:text-red-300 light:hover:text-red-900"
                title="移除此項目 (快捷鍵 Delete)"
              >
                <Trash2 size={12} className="shrink-0" />移除
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => onSelectFurnishing?.(null, null)}
            aria-label="取消選取家具"
            title="取消選取（亦可點擊空白處或按 Esc）"
            className="shrink-0 rounded-full p-1 text-subtle transition-colors hover:bg-tint/[0.08] hover:text-ink"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {showSpecModal && (
        <SpaceSpecModal
          projectName={layout.imageName}
          report={spaceReport}
          onClose={() => setShowSpecModal(false)}
        />
      )}

      {showImageTo3DModal && (() => {
        const img3dSettings = getImageTo3DSettings();
        const activeProvider = IMAGE_TO_3D_PROVIDERS.find((p) => p.id === img3dSettings.provider) ?? IMAGE_TO_3D_PROVIDERS[0];
        const hasKey = img3dSettings.apiKey.length > 0;
        const isGenerating = imageTo3DProgress !== null;
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
            onClick={handleCloseImageTo3DModal}
          >
            <div
              role="dialog"
              aria-label="用家具照片做 3D"
              className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-line bg-panel p-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sage/15 text-accent">
                    <Sparkles size={17} />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-ink">用家具照片做 3D 模型</h3>
                    <p className="text-[11px] text-muted">上傳單件家具照片，自動做成 3D 擺進你家，支援拖曳與旋轉</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCloseImageTo3DModal}
                  aria-label="關閉用家具照片做 3D 視窗"
                  className="rounded-lg p-1.5 text-subtle hover:bg-tint/[0.08] hover:text-ink transition-colors"
                >
                  <X size={15} />
                </button>
              </div>

              {/* Provider & Key Status Bar */}
              <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-3 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-ink truncate">{activeProvider.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                        hasKey
                          ? 'bg-sage/20 text-accent'
                          : 'bg-amber-500/15 text-amber-400 light:text-amber-800'
                      }`}
                    >
                      {hasKey ? '已就緒' : '需先填金鑰'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[10px] text-muted">{activeProvider.costHint}</p>
                </div>
                {onOpenAISettings && (
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={() => {
                      setShowImageTo3DModal(false);
                      onOpenAISettings();
                    }}
                    className="flex-shrink-0 rounded-lg border border-edge bg-panel px-2.5 py-1.5 text-[11px] font-medium text-ink hover:bg-control-hover transition-colors disabled:opacity-40"
                  >
                    {hasKey ? '更換設定' : '前往設定'}
                  </button>
                )}
              </div>

              {/* Photo Picker */}
              <input
                ref={imageTo3DInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  handleSelectImageTo3DFile(e.target.files?.[0] ?? null);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => imageTo3DInputRef.current?.click()}
                className="mt-3.5 flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-edge bg-canvas/70 px-4 py-5 text-center transition-colors hover:border-sage/70 hover:bg-canvas disabled:opacity-50"
              >
                {imageTo3DPreviewUrl ? (
                  <img
                    src={imageTo3DPreviewUrl}
                    alt="已選取的家具照片預覽"
                    className="max-h-36 rounded-lg object-contain"
                  />
                ) : (
                  <Upload size={20} className="text-accent" />
                )}
                <div className="text-xs font-medium text-ink">
                  {imageTo3DFile ? imageTo3DFile.name : '點擊選擇單件家具照片（PNG / JPG）'}
                </div>
                <div className="text-[11px] text-muted">
                  建議選背景乾淨、只有一件家具正面或微斜角的照片效果最好
                </div>
              </button>

              {/* Optional Name */}
              <div className="mt-3">
                <label htmlFor="roomwise-img3d-name" className="text-[11px] font-medium text-muted">
                  幫這件家具取個名字（選填）
                </label>
                <input
                  id="roomwise-img3d-name"
                  type="text"
                  disabled={isGenerating}
                  value={imageTo3DName}
                  onChange={(e) => setImageTo3DName(e.target.value)}
                  placeholder="例如：北歐藤編單椅、大理石邊几"
                  className="mt-1 w-full rounded-lg border border-edge bg-control px-3 py-2 text-xs text-ink placeholder:text-subtle outline-none focus:border-sage"
                />
              </div>

              {/* Live Progress */}
              {imageTo3DProgress && (
                <div className="mt-3.5 space-y-1.5 rounded-xl border border-line bg-canvas p-3">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-ink">{imageTo3DProgress.message}</span>
                    <span className="tabular-nums font-semibold text-accent">{imageTo3DProgress.percent}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-tint/[0.08]">
                    <div
                      className="h-full rounded-full bg-sage transition-all duration-300"
                      style={{ width: `${imageTo3DProgress.percent}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Error */}
              {imageTo3DError && (
                <div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400 light:text-red-800">
                  {imageTo3DError}
                </div>
              )}

              {/* Footer Actions */}
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  disabled={isGenerating || !imageTo3DFile || !hasKey}
                  onClick={() => void handleGenerateImageTo3D()}
                  className="flex-1 rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-40"
                >
                  {isGenerating ? '正在做成 3D 模型…' : '做成 3D 並放進房間'}
                </button>
                <button
                  type="button"
                  onClick={handleCloseImageTo3DModal}
                  className="rounded-xl bg-control px-3.5 py-2.5 text-xs font-medium text-ink hover:bg-control-hover transition-colors"
                >
                  {isGenerating ? '取消' : '關閉'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      </>}
    </div>
  );
};
