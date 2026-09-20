import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DesignStyle, EmptyRoomFurnishingKey, EmptySpaceLayout, EmptySpaceOpening, EmptySpaceWall, FloorPlanFurnitureTransform, FloorPlanFurnitureTransforms } from '../types';

interface FloorPlanEmptyViewerProps {
  layout: EmptySpaceLayout;
  furnishings?: EmptyRoomFurnishingKey[];
  style?: DesignStyle;
  targetRoomId?: string | null;
  furnitureTransforms?: FloorPlanFurnitureTransforms;
  selectedFurnishing?: EmptyRoomFurnishingKey | null;
  onSelectFurnishing?: (key: EmptyRoomFurnishingKey) => void;
  onFurnitureTransformChange?: (key: EmptyRoomFurnishingKey, transform: FloorPlanFurnitureTransform) => void;
}

const WALL_HEIGHT_M = 2.6;

type OpeningPlacement = {
  startX: number;
  startZ: number;
  endX: number;
  endZ: number;
  centerX: number;
  centerZ: number;
  angle: number;
  length: number;
  thicknessM: number;
};

const projectOntoLine = (
  px: number, pz: number,
  x1: number, z1: number, x2: number, z2: number,
): number | null => {
  const dx = x2 - x1, dz = z2 - z1;
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-9) return null;
  return ((px - x1) * dx + (pz - z1) * dz) / len2;
};

const getOpeningsOnWall = (
  wall: EmptySpaceWall,
  openings: EmptySpaceOpening[],
  thicknessM: number,
) => {
  const x1 = wall.x1 / 100, z1 = wall.y1 / 100;
  const x2 = wall.x2 / 100, z2 = wall.y2 / 100;
  const wallLen = Math.hypot(x2 - x1, z2 - z1);
  if (wallLen < 0.01) return [];

  return openings
    .filter(op => op.type === 'door')
    .filter(op => {
      if (op.hostWallId && op.hostWallId !== wall.id) return false;
      const t = projectOntoLine(op.x / 100, op.y / 100, x1, z1, x2, z2);
      if (t === null || t <= 0.02 || t >= 0.98) return false;
      const projX = x1 + t * (x2 - x1), projZ = z1 + t * (z2 - z1);
      const tolerance = op.hostWallId ? thicknessM + 0.48 : thicknessM + 0.3;
      return Math.hypot(op.x / 100 - projX, op.y / 100 - projZ) < tolerance;
    })
    .map(op => {
      const t = projectOntoLine(op.x / 100, op.y / 100, x1, z1, x2, z2)!;
      const halfW = (op.widthCm / 100 / 2) / wallLen;
      return { tStart: Math.max(0.01, t - halfW), tEnd: Math.min(0.99, t + halfW), op };
    })
    .sort((a, b) => a.tStart - b.tStart);
};

const getFurnishingPalette = (style: DesignStyle) => {
  switch (style) {
    case DesignStyle.SCANDINAVIAN:
    case DesignStyle.JAPANDI:
      return { fabric: 0xd6c7ae, wood: 0xb88b5f, accent: 0x66735b, metal: 0xd8c39f };
    case DesignStyle.INDUSTRIAL:
      return { fabric: 0x4b4f55, wood: 0x6b503b, accent: 0xb56a3c, metal: 0x32363a };
    case DesignStyle.LUXURY:
      return { fabric: 0xddd2c4, wood: 0x5d4638, accent: 0x28415f, metal: 0xc6a45f };
    case DesignStyle.BOHEMIAN:
      return { fabric: 0xc27c5a, wood: 0x8f6846, accent: 0x3f7b6f, metal: 0xb79261 };
    case DesignStyle.COASTAL:
      return { fabric: 0xdce6ea, wood: 0xb89f7c, accent: 0x4f8fa7, metal: 0xd2d6d8 };
    default:
      return { fabric: 0xaeb3b8, wood: 0x8a6a4b, accent: 0x4f6f8f, metal: 0xa99b88 };
  }
};

const addBox = (
  group: THREE.Group,
  size: [number, number, number],
  position: [number, number, number],
  material: THREE.Material,
  rotationY = 0,
) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), material);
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
) => {
  if (furnishings.length === 0) return null;

  const group = new THREE.Group();
  group.name = 'floor-plan-furnishings';
  scene.add(group);

  const palette = getFurnishingPalette(style);
  const fabricMat = new THREE.MeshStandardMaterial({ color: palette.fabric, roughness: 0.8 });
  const woodMat = new THREE.MeshStandardMaterial({ color: palette.wood, roughness: 0.68 });
  const accentMat = new THREE.MeshStandardMaterial({ color: palette.accent, roughness: 0.74 });
  const metalMat = new THREE.MeshStandardMaterial({ color: palette.metal, roughness: 0.45, metalness: 0.18 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2f3034, roughness: 0.65 });
  const plantMat = new THREE.MeshStandardMaterial({ color: 0x3d7d48, roughness: 0.9 });
  const rugMat = new THREE.MeshStandardMaterial({ color: palette.accent, roughness: 0.95, transparent: true, opacity: 0.72 });
  const wallDecorMat = new THREE.MeshStandardMaterial({ color: 0xf4efe7, roughness: 0.76 });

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
  const widthM = Math.max(2, maxX - minX);
  const depthM = Math.max(2, maxZ - minZ);
  const scale = Math.max(0.72, Math.min(1.15, Math.min(widthM, depthM) / 5.2));
  const xAt = (ratio: number) => minX + widthM * ratio;
  const zAt = (ratio: number) => minZ + depthM * ratio;

  const has = (key: EmptyRoomFurnishingKey) => furnishings.includes(key);

  if (has('area_rug')) {
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(widthM * 0.36, depthM * 0.24),
      rugMat,
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(xAt(0.62), 0.018, zAt(0.62));
    rug.receiveShadow = true;
    group.add(rug);
  }

  if (has('living_sofa')) {
    const x = xAt(0.66), z = zAt(0.72);
    addBox(group, [2.0 * scale, 0.38, 0.78 * scale], [x, 0.22, z], fabricMat);
    addBox(group, [2.08 * scale, 0.68, 0.16 * scale], [x, 0.45, z + 0.38 * scale], fabricMat);
    addBox(group, [0.18 * scale, 0.48, 0.78 * scale], [x - 1.08 * scale, 0.32, z], fabricMat);
    addBox(group, [0.18 * scale, 0.48, 0.78 * scale], [x + 1.08 * scale, 0.32, z], fabricMat);
  }

  if (has('living_coffee_table')) {
    const x = xAt(0.62), z = zAt(0.55);
    addCylinder(group, 0.42 * scale, 0.42 * scale, 0.08, [x, 0.34, z], woodMat, 36);
    addCylinder(group, 0.04, 0.04, 0.3, [x - 0.2 * scale, 0.17, z - 0.18 * scale], metalMat, 12);
    addCylinder(group, 0.04, 0.04, 0.3, [x + 0.2 * scale, 0.17, z + 0.18 * scale], metalMat, 12);
  }

  if (has('living_tv_console')) {
    addBox(group, [1.7 * scale, 0.34, 0.32 * scale], [xAt(0.78), 0.22, zAt(0.45)], woodMat);
    addBox(group, [1.45 * scale, 0.7, 0.04], [xAt(0.78), 0.95, zAt(0.43)], darkMat);
  }

  if (has('bedroom_bed')) {
    const x = xAt(0.27), z = zAt(0.25);
    addBox(group, [1.55 * scale, 0.22, 2.0 * scale], [x, 0.2, z], woodMat);
    addBox(group, [1.42 * scale, 0.2, 1.82 * scale], [x, 0.42, z], fabricMat);
    addBox(group, [1.62 * scale, 0.75, 0.16 * scale], [x, 0.58, z - 1.02 * scale], fabricMat);
    addBox(group, [0.55 * scale, 0.12, 0.34 * scale], [x - 0.36 * scale, 0.57, z - 0.72 * scale], wallDecorMat);
    addBox(group, [0.55 * scale, 0.12, 0.34 * scale], [x + 0.36 * scale, 0.57, z - 0.72 * scale], wallDecorMat);
  }

  if (has('bedroom_stands')) {
    const x = xAt(0.27), z = zAt(0.25);
    addBox(group, [0.34 * scale, 0.42, 0.34 * scale], [x - 1.0 * scale, 0.24, z - 0.76 * scale], woodMat);
    addBox(group, [0.34 * scale, 0.42, 0.34 * scale], [x + 1.0 * scale, 0.24, z - 0.76 * scale], woodMat);
  }

  if (has('dining_set')) {
    const x = xAt(0.38), z = zAt(0.64);
    addBox(group, [1.25 * scale, 0.1, 0.82 * scale], [x, 0.76, z], woodMat);
    addCylinder(group, 0.06, 0.06, 0.72, [x, 0.38, z], woodMat, 16);
    const chairOffsets: Array<[number, number]> = [[-0.82, 0], [0.82, 0], [0, -0.62], [0, 0.62]];
    chairOffsets.forEach(([ox, oz]) => {
      addBox(group, [0.34 * scale, 0.38, 0.34 * scale], [x + ox * scale, 0.24, z + oz * scale], fabricMat);
      addBox(group, [0.34 * scale, 0.5, 0.06], [x + ox * scale, 0.58, z + oz * scale], fabricMat);
    });
  }

  if (has('office_desk')) {
    const x = xAt(0.32), z = zAt(0.44);
    addBox(group, [1.15 * scale, 0.08, 0.58 * scale], [x, 0.74, z], woodMat);
    addBox(group, [0.1, 0.7, 0.1], [x - 0.45 * scale, 0.36, z - 0.21 * scale], metalMat);
    addBox(group, [0.1, 0.7, 0.1], [x + 0.45 * scale, 0.36, z + 0.21 * scale], metalMat);
    addBox(group, [0.42 * scale, 0.44, 0.42 * scale], [x, 0.26, z + 0.68 * scale], darkMat);
  }

  if (has('wardrobe')) {
    addBox(group, [1.28 * scale, 2.05, 0.42 * scale], [xAt(0.17), 1.03, zAt(0.37)], woodMat);
    addBox(group, [0.02, 1.6, 0.03], [xAt(0.17), 1.05, zAt(0.15) + depthM * 0.22], metalMat);
  }

  if (has('bookcase')) {
    const x = xAt(0.82), z = zAt(0.28);
    addBox(group, [1.45 * scale, 1.85, 0.28 * scale], [x, 0.95, z], woodMat);
    for (let i = 0; i < 4; i++) {
      addBox(group, [1.34 * scale, 0.035, 0.3 * scale], [x, 0.35 + i * 0.38, z - 0.01], wallDecorMat);
    }
  }

  if (has('curtains')) {
    [0.22, 0.5, 0.78].forEach(ratio => {
      addBox(group, [0.18 * scale, 1.65, 0.035], [xAt(ratio), 0.95, minZ + 0.08], fabricMat);
      addBox(group, [0.18 * scale, 1.65, 0.035], [xAt(ratio) + 0.2 * scale, 0.95, minZ + 0.08], fabricMat);
    });
  }

  if (has('floor_lamp')) {
    const x = xAt(0.86), z = zAt(0.76);
    addCylinder(group, 0.05, 0.16, 0.08, [x, 0.04, z], metalMat, 24);
    addCylinder(group, 0.025, 0.025, 1.35, [x, 0.74, z], metalMat, 16);
    addCylinder(group, 0.2, 0.28, 0.28, [x, 1.52, z], wallDecorMat, 24);
    const bulb = new THREE.PointLight(0xffd39a, 0.45, 4);
    bulb.position.set(x, 1.42, z);
    group.add(bulb);
  }

  if (has('table_lamp')) {
    const x = xAt(0.35), z = zAt(0.42);
    addCylinder(group, 0.06, 0.06, 0.12, [x, 0.82, z], metalMat, 18);
    addCylinder(group, 0.12, 0.18, 0.2, [x, 0.98, z], wallDecorMat, 18);
  }

  if (has('plant')) {
    const x = xAt(0.84), z = zAt(0.82);
    addCylinder(group, 0.18 * scale, 0.16 * scale, 0.32, [x, 0.16, z], woodMat, 24);
    [[0, 0.62, 0], [-0.16, 0.54, 0.08], [0.16, 0.5, -0.1], [0.08, 0.75, 0.12]].forEach(([ox, oy, oz]) => {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.18 * scale, 16, 12), plantMat);
      leaf.position.set(x + ox * scale, oy, z + oz * scale);
      leaf.scale.set(1.05, 0.65, 0.8);
      leaf.castShadow = true;
      group.add(leaf);
    });
  }

  if (has('wall_art')) {
    addBox(group, [0.85 * scale, 0.62, 0.035], [xAt(0.64), 1.35, minZ + 0.12], wallDecorMat);
    addBox(group, [0.72 * scale, 0.44, 0.04], [xAt(0.64), 1.35, minZ + 0.145], accentMat);
  }

  if (has('mirror')) {
    const mirror = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36 * scale, 0.36 * scale, 0.035, 36),
      new THREE.MeshStandardMaterial({ color: 0xdde5eb, roughness: 0.22, metalness: 0.55 }),
    );
    mirror.rotation.x = Math.PI / 2;
    mirror.position.set(xAt(0.42), 1.35, maxZ - 0.12);
    mirror.castShadow = true;
    group.add(mirror);
  }

  if (has('vase')) {
    const x = xAt(0.62), z = zAt(0.55);
    addCylinder(group, 0.09 * scale, 0.12 * scale, 0.24, [x + 0.18 * scale, 0.5, z], accentMat, 18);
  }

  if (has('diffuser')) {
    const x = xAt(0.38), z = zAt(0.64);
    addCylinder(group, 0.06 * scale, 0.08 * scale, 0.18, [x - 0.18 * scale, 0.9, z], wallDecorMat, 16);
    [-0.05, 0, 0.05].forEach(offset => {
      const reed = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.42, 8), woodMat);
      reed.position.set(x - 0.18 * scale + offset, 1.16, z);
      reed.rotation.z = offset * 2.2;
      group.add(reed);
    });
  }

  const bounds = new THREE.Box3().setFromObject(group);
  if (!bounds.isEmpty()) {
    const center = bounds.getCenter(new THREE.Vector3());
    group.children.forEach(child => child.position.sub(center));
    group.position.set(
      center.x + (transform?.offsetXcm ?? 0) / 100,
      center.y,
      center.z + (transform?.offsetZcm ?? 0) / 100,
    );
    group.rotation.y = THREE.MathUtils.degToRad(transform?.rotationDeg ?? 0);
    const itemScale = Math.max(0.6, Math.min(1.4, transform?.scale ?? 1));
    group.scale.setScalar(itemScale);
  }
  return group;
};

export const FloorPlanEmptyViewer: React.FC<FloorPlanEmptyViewerProps> = ({
  layout,
  furnishings = [],
  style = DesignStyle.MODERN,
  targetRoomId = null,
  furnitureTransforms = {},
  selectedFurnishing = null,
  onSelectFurnishing,
  onFurnitureTransformChange,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const furnitureGroupsRef = useRef<THREE.Group[]>([]);
  const cameraRigRef = useRef<{ camera: THREE.PerspectiveCamera; controls: OrbitControls; maxDim: number } | null>(null);
  const [cameraView, setCameraView] = useState<'perspective' | 'top' | 'front'>('perspective');
  const cameraViewRef = useRef(cameraView);
  const onSelectFurnishingRef = useRef(onSelectFurnishing);
  const onFurnitureTransformChangeRef = useRef(onFurnitureTransformChange);
  const furnitureTransformsRef = useRef(furnitureTransforms);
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
    const { camera, controls, maxDim } = rig;
    camera.up.set(0, 1, 0);
    if (view === 'top') {
      camera.up.set(0, 0, -1);
      camera.position.set(0, Math.max(6, maxDim * 1.35), 0.01);
      controls.target.set(0, 0, 0);
    } else if (view === 'front') {
      camera.position.set(0, Math.max(2.4, maxDim * 0.38), Math.max(5, maxDim * 1.15));
      controls.target.set(0, WALL_HEIGHT_M * 0.42, 0);
    } else {
      camera.position.set(maxDim * 0.48, Math.max(5.2, maxDim * 0.9), maxDim * 0.68);
      controls.target.set(0, WALL_HEIGHT_M * 0.18, 0);
    }
    camera.lookAt(controls.target);
    controls.update();
  }, []);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    scene.background = new THREE.Color(0x050505);

    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    mount.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2.15;

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerStart: { x: number; y: number } | null = null;
    let dragState: { key: EmptyRoomFurnishingKey; group: THREE.Group; startPoint: THREE.Vector3; startPosition: THREE.Vector3 } | null = null;
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const setPointer = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
    };
    const findFurnitureGroup = (event: PointerEvent) => {
      setPointer(event);
      const hit = raycaster.intersectObjects(furnitureGroupsRef.current, true)[0];
      let object: THREE.Object3D | null = hit?.object ?? null;
      while (object && !object.userData.furnishingKey) object = object.parent;
      return object instanceof THREE.Group ? object : null;
    };
    const onPointerDown = (event: PointerEvent) => {
      pointerStart = { x: event.clientX, y: event.clientY };
      const group = findFurnitureGroup(event);
      if (!group?.userData.furnishingKey) return;
      const key = group.userData.furnishingKey as EmptyRoomFurnishingKey;
      onSelectFurnishingRef.current?.(key);
      if (cameraViewRef.current !== 'top' || !onFurnitureTransformChangeRef.current) return;
      const startPoint = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(floorPlane, startPoint)) return;
      dragState = { key, group, startPoint, startPosition: group.position.clone() };
      controls.enabled = false;
      renderer.domElement.style.cursor = 'grabbing';
      renderer.domElement.setPointerCapture(event.pointerId);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!dragState) return;
      setPointer(event);
      const currentPoint = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(floorPlane, currentPoint)) return;
      dragState.group.position.set(
        dragState.startPosition.x + currentPoint.x - dragState.startPoint.x,
        dragState.startPosition.y,
        dragState.startPosition.z + currentPoint.z - dragState.startPoint.z,
      );
      selectionHelperRef.current?.setFromObject(dragState.group);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (dragState) {
        const deltaXcm = (dragState.group.position.x - dragState.startPosition.x) * 100;
        const deltaZcm = (dragState.group.position.z - dragState.startPosition.z) * 100;
        const previous = furnitureTransformsRef.current[dragState.key] ?? { offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 };
        if (Math.hypot(deltaXcm, deltaZcm) > 1) onFurnitureTransformChangeRef.current?.(dragState.key, {
          ...previous,
          offsetXcm: Math.round((previous.offsetXcm + deltaXcm) / 5) * 5,
          offsetZcm: Math.round((previous.offsetZcm + deltaZcm) / 5) * 5,
        });
        dragState = null;
        controls.enabled = true;
        renderer.domElement.style.cursor = '';
        if (renderer.domElement.hasPointerCapture(event.pointerId)) renderer.domElement.releasePointerCapture(event.pointerId);
        return;
      }
      if (!pointerStart || Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 5) return;
      const group = findFurnitureGroup(event);
      if (group?.userData.furnishingKey) onSelectFurnishingRef.current?.(group.userData.furnishingKey as EmptyRoomFurnishingKey);
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const ambient = new THREE.AmbientLight(0xffffff, 0.55);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.65);
    keyLight.position.set(3, 6, 5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    scene.add(keyLight);

    const fillLight = new THREE.HemisphereLight(0xdce8ff, 0x151515, 0.55);
    scene.add(fillLight);

    const widthM = Math.max(2, (layout.bounds.maxX - layout.bounds.minX) / 100);
    const depthM = Math.max(2, (layout.bounds.maxY - layout.bounds.minY) / 100);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x202020,
      roughness: 0.75,
      metalness: 0.02,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(widthM, depthM), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(Math.max(widthM, depthM) * 1.4, 32, 0x2f2f2f, 0x191919);
    grid.position.y = 0.006;
    scene.add(grid);

    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xe6e3dd,
      roughness: 0.82,
      metalness: 0.0,
    });

    const capMat = new THREE.MeshStandardMaterial({
      color: 0xbdb8ad,
      roughness: 0.7,
    });

    const doorFrameMat = new THREE.MeshStandardMaterial({
      color: 0x8a5f33,
      roughness: 0.42,
      metalness: 0.04,
      emissive: 0x1f1207,
      emissiveIntensity: 0.12,
    });

    // Build a list of points along a wall's path (straight, bezier, or polyline)
    const getWallPoints = (wall: EmptySpaceWall): Array<{ x: number; z: number }> => {
      const x1 = wall.x1 / 100, z1 = wall.y1 / 100;
      const x2 = wall.x2 / 100, z2 = wall.y2 / 100;
      const cps = wall.controlPoints;
      if (!cps || cps.length === 0) return [{ x: x1, z: z1 }, { x: x2, z: z2 }];
      if (cps.length === 1) {
        const cpx = cps[0].x / 100, cpz = cps[0].y / 100;
        const n = 10;
        return Array.from({ length: n + 1 }, (_, i) => {
          const t = i / n;
          return {
            x: (1 - t) * (1 - t) * x1 + 2 * (1 - t) * t * cpx + t * t * x2,
            z: (1 - t) * (1 - t) * z1 + 2 * (1 - t) * t * cpz + t * t * z2,
          };
        });
      }
      return [{ x: x1, z: z1 }, ...cps.map(cp => ({ x: cp.x / 100, z: cp.y / 100 })), { x: x2, z: z2 }];
    };

    const renderedOpeningIds = new Set<string>();

    const getOpeningPlacementOnSegment = (
      op: EmptySpaceOpening,
      x1: number,
      z1: number,
      x2: number,
      z2: number,
      thicknessM: number,
      tOverride?: { tStart: number; tEnd: number },
    ): OpeningPlacement | null => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const wallLen = Math.hypot(dx, dz);
      if (wallLen < 0.05) return null;

      let tStart: number;
      let tEnd: number;
      if (tOverride) {
        tStart = tOverride.tStart;
        tEnd = tOverride.tEnd;
      } else {
        const projected = projectOntoLine(op.x / 100, op.y / 100, x1, z1, x2, z2);
        if (projected === null) return null;
        const halfW = Math.max(0.64, Math.min(1.25, op.widthCm / 100)) / 2 / wallLen;
        tStart = Math.max(0.01, projected - halfW);
        tEnd = Math.min(0.99, projected + halfW);
      }

      if (tEnd - tStart <= 0.03) return null;

      const startX = x1 + tStart * dx;
      const startZ = z1 + tStart * dz;
      const endX = x1 + tEnd * dx;
      const endZ = z1 + tEnd * dz;
      const length = Math.hypot(endX - startX, endZ - startZ);
      return {
        startX,
        startZ,
        endX,
        endZ,
        centerX: (startX + endX) / 2,
        centerZ: (startZ + endZ) / 2,
        angle: -Math.atan2(dz, dx),
        length,
        thicknessM,
      };
    };

    const findOpeningPlacement = (op: EmptySpaceOpening): OpeningPlacement | null => {
      const preferredHorizontal = Math.abs(Math.sin(op.rotation)) < 0.55;
      let best: (OpeningPlacement & { distance: number; score: number; hostMatched: boolean }) | null = null;

      for (const wall of layout.walls) {
        const hostMatched = Boolean(op.hostWallId && op.hostWallId === wall.id);
        const pts = getWallPoints(wall);
        const thicknessM = Math.max(0.08, Math.min(0.22, wall.thicknessCm / 100));

        for (let pi = 0; pi < pts.length - 1; pi++) {
          const x1 = pts[pi].x, z1 = pts[pi].z;
          const x2 = pts[pi + 1].x, z2 = pts[pi + 1].z;
          const dx = x2 - x1;
          const dz = z2 - z1;
          const len2 = dx * dx + dz * dz;
          if (len2 < 0.0025) continue;

          const rawT = projectOntoLine(op.x / 100, op.y / 100, x1, z1, x2, z2);
          if (rawT === null || rawT < -0.18 || rawT > 1.18) continue;

          const t = Math.max(0.01, Math.min(0.99, rawT));
          const projX = x1 + t * dx;
          const projZ = z1 + t * dz;
          const distance = Math.hypot(op.x / 100 - projX, op.y / 100 - projZ);
          const segmentHorizontal = Math.abs(dz) < Math.abs(dx);
          const orientationPenalty = segmentHorizontal === preferredHorizontal ? 0 : 0.42;
          const hostPenalty = op.hostWallId ? (hostMatched ? -0.55 : 0.75) : 0;
          const endpointPenalty = rawT < 0.02 || rawT > 0.98 ? 0.28 : 0;
          const score = distance + orientationPenalty + hostPenalty + endpointPenalty;
          const placement = getOpeningPlacementOnSegment(op, x1, z1, x2, z2, thicknessM);

          if (placement && (!best || score < best.score)) {
            best = { ...placement, distance, score, hostMatched };
          }
        }
      }

      if (!best) return null;
      const maxDistance = best.hostMatched ? best.thicknessM + 0.72 : best.thicknessM + 0.32;
      return best.distance <= maxDistance ? best : null;
    };

    // Doors are left as a plain gap in the wall — no frame/jambs — since the actual door leaf
    // gets placed later during furnishing configuration. Only a thin, neutral floor threshold
    // marks where the opening is, so it's never entirely invisible (e.g. a manually placed door
    // that didn't land on any wall) without looking like a decorated doorway.
    const addOpeningThreshold = (placement: OpeningPlacement) => {
      const threshold = new THREE.Mesh(
        new THREE.BoxGeometry(placement.length + 0.03, 0.02, placement.thicknessM + 0.05),
        capMat,
      );
      threshold.position.set(placement.centerX, 0.01, placement.centerZ);
      threshold.rotation.y = placement.angle;
      threshold.receiveShadow = true;
      scene.add(threshold);
    };

    const addWindowMarker = (placement: OpeningPlacement, opening: EmptySpaceOpening) => {
      const frameDepth = placement.thicknessM + 0.045;
      const frameW = 0.045;
      const frameH = 1.0;
      const centerY = Math.max(0.5, Math.min(2.05, (opening.sillHeightCm ?? 75) / 100 + frameH / 2));
      const glassMat = new THREE.MeshStandardMaterial({
        color: 0x9dd7e8,
        roughness: 0.18,
        metalness: 0.05,
        transparent: true,
        opacity: 0.46,
        emissive: 0x103845,
        emissiveIntensity: 0.2,
      });

      const glass = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(0.35, placement.length), frameH, frameDepth),
        glassMat,
      );
      glass.position.set(placement.centerX, centerY, placement.centerZ);
      glass.rotation.y = placement.angle;
      glass.castShadow = true;
      glass.receiveShadow = true;
      scene.add(glass);

      for (const point of [{ x: placement.startX, z: placement.startZ }, { x: placement.endX, z: placement.endZ }]) {
        const mullion = new THREE.Mesh(new THREE.BoxGeometry(frameW, frameH + 0.08, frameDepth + 0.02), doorFrameMat);
        mullion.position.set(point.x, centerY, point.z);
        mullion.rotation.y = placement.angle;
        mullion.castShadow = true;
        scene.add(mullion);
      }

      for (const y of [centerY - frameH / 2, centerY + frameH / 2]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.42, placement.length + frameW), frameW, frameDepth + 0.02), doorFrameMat);
        rail.position.set(placement.centerX, y, placement.centerZ);
        rail.rotation.y = placement.angle;
        rail.castShadow = true;
        scene.add(rail);
      }
    };

    const addOpeningFallbackMarker = (op: EmptySpaceOpening) => {
      const wallPlacement = findOpeningPlacement(op);
      if (wallPlacement) {
        if (op.type === 'window') addWindowMarker(wallPlacement, op);
        else addOpeningThreshold(wallPlacement);
        return;
      }

      const openingLen = Math.max(0.64, Math.min(1.25, op.widthCm / 100));
      const horizontal = Math.abs(Math.sin(op.rotation)) < 0.55;
      const half = openingLen / 2;
      const x = op.x / 100;
      const z = op.y / 100;
      const placement = {
        startX: x + (horizontal ? -half : 0),
        startZ: z + (horizontal ? 0 : -half),
        endX: x + (horizontal ? half : 0),
        endZ: z + (horizontal ? 0 : half),
        centerX: x,
        centerZ: z,
        angle: horizontal ? 0 : Math.PI / 2,
        length: openingLen,
        thicknessM: 0.1,
      };
      if (op.type === 'window') addWindowMarker(placement, op);
      else addOpeningThreshold(placement);
    };

    for (const wall of layout.walls) {
      const pts = getWallPoints(wall);
      const thickness = Math.max(0.08, Math.min(0.22, wall.thicknessCm / 100));

      // For opening detection, use straight-line endpoints only
      const wallOpenings = getOpeningsOnWall(wall, layout.openings, thickness);

      // Render each sub-segment of the wall path
      for (let pi = 0; pi < pts.length - 1; pi++) {
        const x1 = pts[pi].x, z1 = pts[pi].z;
        const x2 = pts[pi + 1].x, z2 = pts[pi + 1].z;
        const dx = x2 - x1, dz = z2 - z1;
        const segLen = Math.hypot(dx, dz);
        if (segLen < 0.05) continue;
        const angle = -Math.atan2(dz, dx);

        // Only apply opening cuts on the first (and only) segment of straight walls
        const isCurved = (wall.controlPoints?.length ?? 0) > 0;
        const openingsForSeg = (!isCurved && pi === 0) ? wallOpenings : [];

        const subSegments: Array<{ t0: number; t1: number }> = [];
        let cur = 0;
        for (const { tStart, tEnd } of openingsForSeg) {
          if (tStart > cur + 0.01) subSegments.push({ t0: cur, t1: tStart });
          cur = tEnd;
        }
        if (cur < 0.99) subSegments.push({ t0: cur, t1: 1 });
        if (subSegments.length === 0) subSegments.push({ t0: 0, t1: 1 });

        for (const { t0, t1 } of subSegments) {
          const sx1 = x1 + t0 * dx, sz1 = z1 + t0 * dz;
          const sx2 = x1 + t1 * dx, sz2 = z1 + t1 * dz;
          const len = Math.hypot(sx2 - sx1, sz2 - sz1);
          if (len < 0.05) continue;

          const mesh = new THREE.Mesh(new THREE.BoxGeometry(len, WALL_HEIGHT_M, thickness), wallMat);
          mesh.position.set((sx1 + sx2) / 2, WALL_HEIGHT_M / 2, (sz1 + sz2) / 2);
          mesh.rotation.y = angle;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          scene.add(mesh);

          const cap = new THREE.Mesh(new THREE.BoxGeometry(len, 0.035, thickness + 0.012), capMat);
          cap.position.set(mesh.position.x, WALL_HEIGHT_M + 0.017, mesh.position.z);
          cap.rotation.y = angle;
          cap.castShadow = true;
          scene.add(cap);
        }

        // Door openings: the wall gap itself (already cut above via subSegments) is the
        // opening — just mark the threshold, no frame.
        for (const { tStart, tEnd, op } of openingsForSeg) {
          renderedOpeningIds.add(op.id);
          const placement = getOpeningPlacementOnSegment(op, x1, z1, x2, z2, thickness, { tStart, tEnd });
          if (placement) addOpeningThreshold(placement);
        }
      }
    }

    layout.openings
      .filter(op => !renderedOpeningIds.has(op.id))
      .forEach(addOpeningFallbackMarker);

    const maxDim = Math.max(widthM, depthM);
    cameraRigRef.current = { camera, controls, maxDim };
    applyCameraView(cameraViewRef.current);

    const resize = () => {
      const rect = mount.getBoundingClientRect();
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);
      renderer.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(mount);
    resize();

    let animationFrame = 0;
    const animate = () => {
      animationFrame = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(animationFrame);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      if (cameraRigRef.current?.camera === camera) cameraRigRef.current = null;
      if (sceneRef.current === scene) sceneRef.current = null;
      renderer.dispose();
      scene.traverse(object => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach(material => material.dispose());
        }
      });
      mount.removeChild(renderer.domElement);
    };
  }, [applyCameraView, layout]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    const disposeGroup = (group: THREE.Group) => {
      scene.remove(group);
      group.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach(material => material.dispose());
      });
    };

    furnitureGroupsRef.current.forEach(disposeGroup);
    furnitureGroupsRef.current = furnishings.flatMap(key => {
      const group = addFurnitureToScene(scene, layout, [key], style, targetRoomId, furnitureTransforms[key]);
      if (group) group.userData.furnishingKey = key;
      return group ? [group] : [];
    });

    return () => {
      furnitureGroupsRef.current.forEach(disposeGroup);
      furnitureGroupsRef.current = [];
    };
  }, [furnishings, furnitureTransforms, layout, style, targetRoomId]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (selectionHelperRef.current) {
      scene.remove(selectionHelperRef.current);
      selectionHelperRef.current.geometry.dispose();
      (selectionHelperRef.current.material as THREE.Material).dispose();
      selectionHelperRef.current = null;
    }
    if (!selectedFurnishing) return;
    const group = furnitureGroupsRef.current.find(item => item.userData.furnishingKey === selectedFurnishing);
    if (!group) return;
    const helper = new THREE.BoxHelper(group, 0x818cf8);
    scene.add(helper);
    selectionHelperRef.current = helper;
    return () => {
      scene.remove(helper);
      helper.geometry.dispose();
      (helper.material as THREE.Material).dispose();
      if (selectionHelperRef.current === helper) selectionHelperRef.current = null;
    };
  }, [furnitureTransforms, furnishings, selectedFurnishing]);

  return (
    <div className="relative h-full w-full overflow-hidden rounded-xl border border-neutral-800 bg-black">
      <div ref={mountRef} className="h-full w-full" />
      {cameraView === 'top' && furnishings.length > 0 && (
        <div className="pointer-events-none absolute left-1/2 top-4 z-10 -translate-x-1/2 rounded-full border border-indigo-500/30 bg-neutral-950/85 px-3 py-1.5 text-xs font-bold text-indigo-100 shadow-lg backdrop-blur-md">
          點選家具後可直接拖曳位置
        </div>
      )}
      <div className="absolute bottom-4 left-4 z-10 flex gap-1 rounded-xl border border-neutral-800 bg-neutral-950/85 p-1 shadow-xl backdrop-blur-md">
        {([
          { key: 'perspective' as const, label: '3D 透視' },
          { key: 'top' as const, label: '俯視配置' },
          { key: 'front' as const, label: '正面高度' },
        ]).map(view => (
          <button
            type="button"
            key={view.key}
            onClick={() => applyCameraView(view.key)}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors ${cameraView === view.key ? 'bg-white text-black' : 'text-neutral-400 hover:bg-neutral-800 hover:text-white'}`}
          >{view.label}</button>
        ))}
      </div>
      <div className="pointer-events-none absolute left-4 top-4 rounded-lg border border-neutral-800 bg-neutral-950/80 px-3 py-2 text-xs text-neutral-300 shadow-xl shadow-black/30 backdrop-blur-md">
        <p className="font-bold text-white">空屋格局預覽</p>
        <p className="mt-1 text-[11px] text-neutral-500">
          牆體 {layout.walls.length} 段 · 開口 {layout.openings.length} 處
        </p>
        {furnishings.length > 0 && (
          <p className="mt-0.5 text-[11px] text-indigo-300">
            軟裝 {furnishings.length} 件
          </p>
        )}
        <p className="mt-0.5 text-[11px] text-neutral-500">
          {targetRoomId ? '家具依選定房間範圍配置' : '整屋比例草稿，未檢查房間與動線'}
        </p>
        <p className="mt-0.5 text-[11px] text-neutral-600">
          {layout.scale.confidence === 'calibrated' ? '比例已校正' : '比例待校正'} · {layout.rooms.length > 0 ? '房間範圍已確認' : '牆線仍待人工確認'}
        </p>
      </div>
    </div>
  );
};
