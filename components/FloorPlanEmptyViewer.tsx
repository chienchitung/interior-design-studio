import { doorCount, furnitureSize, kindOf, wardrobeBase, type SizePreview } from '../services/furnitureSize';
import type { FurnitureSizes, FurnitureSize } from '../types';
import { modelPoint } from '../services/planRecognition';
import { traceRooms, insidePolygon, isolatedRooms } from '../services/planRooms';
import { Walkthrough, type WalkRig } from './Walkthrough';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { FLOOR_PLAN_FURNISHING_ITEMS } from './FloorPlanFurnishingPanel';
import { buildFloorPlanModel, checkPlacements, fitInitialPosition } from '../services/floorPlanModel';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DesignStyle, EmptyRoomFurnishingKey, EmptySpaceLayout, RoomFurniture, FloorPlanFurnitureTransform, FloorPlanFurnitureTransforms } from '../types';

interface FloorPlanEmptyViewerProps {
  onMeasurements?: (sizes:FurnitureSizes)=>void;
  sizePreview?: SizePreview|null;
  layout: EmptySpaceLayout;
  heightCm: number;
  onPlacementWarnings: (warnings: string[]) => void;
  onCalibrate: (wallId: string, lengthCm: number) => void;
  roomFurniture: RoomFurniture;
  style?: DesignStyle;
  targetRoomId?: string | null;
  furnitureTransforms?: FloorPlanFurnitureTransforms;
  selectedFurnishing?: EmptyRoomFurnishingKey | null;
  onSelectFurnishing?: (key: EmptyRoomFurnishingKey, roomId:string|null) => void;
  onFurnitureTransformChange?: (key: EmptyRoomFurnishingKey, transform: FloorPlanFurnitureTransform) => void;
}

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
  radius = 0,
) => {
  const geometry = radius ? new RoundedBoxGeometry(...size, 2, radius) : new THREE.BoxGeometry(...size);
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
  const widthM = Math.max(0.1, maxX - minX);
  const depthM = Math.max(0.1, maxZ - minZ);

  const xAt = (ratio: number) => minX + widthM * ratio;
  const zAt = (ratio: number) => minZ + depthM * ratio;

  const has = (key: EmptyRoomFurnishingKey) => furnishings.includes(key);

  if (has('area_rug')) {
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 1.5),
      rugMat,
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(xAt(0.62), 0.018, zAt(0.62));
    rug.receiveShadow = true;
    group.add(rug);
  }

  if (has('living_sofa')) {
    const x = xAt(0.66), z = zAt(0.72);
    addBox(group, [2.3, 0.2, 0.78], [x, 0.2, z], fabricMat, 0, 0.035);
    for (const side of [-1, 1]) {
      addBox(group, [0.18, 0.52, 0.85], [x + side*1.08, 0.36, z+0.035], fabricMat, 0, 0.04);
      addBox(group, [0.975, 0.15, 0.68], [x + side*0.495, 0.375, z-0.05], fabricMat, 0, 0.05);
      addBox(group, [0.98, 0.58, 0.17], [x + side*0.495, 0.57, z+0.375], fabricMat, 0, 0.06);
      for (const dz of [-0.3, 0.3]) addCylinder(group, 0.045, 0.035, 0.1, [x + side, 0.05, z+dz], woodMat);
    }
  }

  if (has('living_coffee_table')) {
    const x = xAt(0.66), z = zAt(0.72) - 1.28;
    addCylinder(group, 0.42, 0.42, 0.08, [x, 0.34, z], woodMat, 36);
    for (const xOff of [-0.2, 0.2]) for (const zOff of [-0.18, 0.18]) {
      addCylinder(group, 0.035, 0.035, 0.3, [x + xOff, 0.15, z + zOff], metalMat, 12);
    }
  }

  if (has('living_tv_console')) {
    addBox(group, [1.7, 0.34, 0.32], [xAt(0.78), 0.22, zAt(0.45)], woodMat);
    addBox(group, [1.45, 0.7, 0.04], [xAt(0.78), 0.95, zAt(0.45) - 0.1], darkMat);
  }

  if (has('bedroom_bed')) {
    const x = xAt(0.27), z = zAt(0.25);
    addBox(group, [1.55, 0.22, 2.0], [x, 0.2, z], woodMat);
    addBox(group, [1.42, 0.2, 1.82], [x, 0.42, z], fabricMat, 0, 0.06);
    addBox(group, [1.62, 0.75, 0.16], [x, 0.58, z - 1.02], fabricMat, 0, 0.035);
    addBox(group, [1.49, 0.105, 1.40], [x, 0.535, z + 0.215], wallDecorMat, 0, 0.05);
    addBox(group, [1.5, 0.065, 0.42], [x, 0.602, z + 0.65], accentMat, 0, 0.03);
    for (const side of [-1, 1]) {
      addBox(group, [0.32, 0.32, 0.11], [x + side*0.33,0.74,z-0.51], accentMat, 0, 0.05).rotation.x = -0.24;
    }
    addBox(group, [0.55, 0.12, 0.34], [x - 0.36, 0.57, z - 0.72], wallDecorMat, 0, 0.055);
    addBox(group, [0.55, 0.12, 0.34], [x + 0.36, 0.57, z - 0.72], wallDecorMat, 0, 0.055);
  }

  if (has('bedroom_stands')) {
    const x = xAt(0.27), z = zAt(0.25);
    addBox(group, [0.34, 0.42, 0.34], [x - 1.0, 0.24, z - 0.76], woodMat);
    addBox(group, [0.34, 0.42, 0.34], [x + 1.0, 0.24, z - 0.76], woodMat);
  }

  if (has('dining_set')) {
    const x = xAt(0.38), z = zAt(0.64);
    addBox(group, [1.25, 0.1, 0.82], [x, 0.76, z], woodMat);
    addCylinder(group, 0.06, 0.06, 0.72, [x, 0.38, z], woodMat, 16);
    const chairOffsets: Array<[number, number]> = transform?.planCenterPx
      ? [[-0.32, -0.56], [0.32, -0.56], [-0.32, 0.56], [0.32, 0.56]]
      : [[-0.82, 0], [0.82, 0], [0, -0.62], [0, 0.62]];
    chairOffsets.forEach(([ox, oz]) => {
      addBox(group, [0.34, 0.38, 0.34], [x + ox, 0.24, z + oz], fabricMat);
      addBox(group, [0.34, 0.5, 0.06], [x + ox + (oz ? 0 : Math.sign(ox)*0.14), 0.58, z + oz + Math.sign(oz)*0.14], fabricMat, oz ? 0 : Math.PI/2);
    });
  }

  if (has('office_desk')) {
    const x = xAt(0.32), z = zAt(0.44);
    addBox(group, [1.15, 0.08, 0.58], [x, 0.74, z], woodMat);
    for (const xOff of [-0.49, 0.49]) for (const zOff of [-0.21, 0.21]) {
      addBox(group, [0.06, 0.7, 0.06], [x + xOff, 0.35, z + zOff], metalMat);
    }
    addBox(group, [0.42, 0.44, 0.42], [x, 0.26, z + 0.68], darkMat);
  }

  if (has('wardrobe')) {
    const size=furnitureSize(wardrobeBase,transform);
    const w=size.width/100,d=size.depth/100,h=size.height/100;
    const x=xAt(0.17), z=zAt(0.37), count=doorCount(size.width);
    const panel=Math.min(.018,d/4), gap=Math.min(.003,w/10,h/10);
    addBox(group,[w,h,d-panel],[x,h/2,z-panel/2],darkMat);
    for(let i=0;i<count;i++){
      const cx=x-w/2+(i+.5)*w/count;
      addBox(group,[w/count-gap,h-gap,panel],[cx,h/2,z+d/2-panel/2],woodMat);
      const handleX=cx+(i%2?-1:1)*w/count*.38;
      addBox(group,[Math.min(.012,w/10),Math.min(.26,h*.4),panel/3],[handleX,h/2,z+d/2-panel/6],metalMat);
    }
  }

  if (has('bookcase')) {
    const x = xAt(0.82), z = zAt(0.28);
    addBox(group, [1.45, 1.85, 0.025], [x, 0.925, z - 0.13], woodMat);
    for (const side of [-1, 1]) {
      addBox(group, [0.045, 1.85, 0.3], [x + side*0.7, 0.925, z], woodMat);
      addBox(group, [1.36, 0.045, 0.3], [x, 0.925 + side*0.9, z], woodMat);
    }
    for (let i = 0; i < 4; i++) {
      addBox(group, [1.34, 0.035, 0.3], [x, 0.35 + i * 0.38, z - 0.01], wallDecorMat);
    }
  }

  if (has('curtains')) {
    [0.22, 0.5, 0.78].forEach(ratio => {
      addBox(group, [0.18, 1.65, 0.035], [xAt(ratio), 0.95, minZ + 0.08], fabricMat);
      addBox(group, [0.18, 1.65, 0.035], [xAt(ratio) + 0.2, 0.95, minZ + 0.08], fabricMat);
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
    addCylinder(group, 0.18, 0.16, 0.32, [x, 0.16, z], woodMat, 24);
    [[0, 0.62, 0], [-0.16, 0.54, 0.08], [0.16, 0.5, -0.1], [0.08, 0.75, 0.12]].forEach(([ox, oy, oz]) => {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.18, 16, 12), plantMat);
      leaf.position.set(x + ox, oy, z + oz);
      leaf.scale.set(1.05, 0.65, 0.8);
      leaf.castShadow = true;
      group.add(leaf);
    });
  }

  if (has('wall_art')) {
    addBox(group, [0.85, 0.62, 0.035], [xAt(0.64), 1.35, minZ + 0.12], wallDecorMat);
    addBox(group, [0.72, 0.44, 0.04], [xAt(0.64), 1.35, minZ + 0.145], accentMat);
  }

  if (has('mirror')) {
    const mirror = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.36, 0.035, 36),
      new THREE.MeshStandardMaterial({ color: 0xdde5eb, roughness: 0.22, metalness: 0.55 }),
    );
    mirror.rotation.x = Math.PI / 2;
    mirror.position.set(xAt(0.42), 1.35, maxZ - 0.12);
    mirror.castShadow = true;
    group.add(mirror);
  }

  if (has('vase')) {
    const x = xAt(0.66), z = zAt(0.72) - 1.28;
    addCylinder(group, 0.09, 0.12, 0.24, [x + 0.18, 0.5, z], accentMat, 18);
  }

  if (has('diffuser')) {
    const x = xAt(0.38), z = zAt(0.64);
    addCylinder(group, 0.06, 0.08, 0.18, [x - 0.18, 0.9, z], wallDecorMat, 16);
    [-0.05, 0, 0.05].forEach(offset => {
      const reed = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.42, 8), woodMat);
      reed.position.set(x - 0.18 + offset, 1.16, z);
      reed.rotation.z = offset * 2.2;
      group.add(reed);
    });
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
    const base=has('wardrobe') ? wardrobeBase : {width:span.x,depth:span.z,height:span.y};
    const size=furnitureSize(base,transform);
    group.userData={base,size};
    const swap = (transform?.rotationDeg ?? 0) % 180 !== 0;
    const halfX = (swap ? size.depth : size.width)/2;
    const halfY = (swap ? size.width : size.depth)/2;
    const anchor = transform?.originCm ?? (grounded
      ? fitInitialPosition(layout,targetRoom?.id??null,at.x,at.y,halfX,halfY)
      : at);
    group.position.set(
      (anchor.x + (transform?.offsetXcm ?? 0))/100,
      grounded ? 0 : center.y,
      (anchor.y + (transform?.offsetZcm ?? 0))/100,
    );
    group.rotation.y = THREE.MathUtils.degToRad(transform?.rotationDeg ?? 0);
    group.scale.set(size.width/span.x,size.height ? size.height/span.y : 1,size.depth/span.z);
    group.userData.savedScale=group.scale.toArray();
  }
  return group;
};

export const FloorPlanEmptyViewer: React.FC<FloorPlanEmptyViewerProps> = ({
  layout,
  heightCm,
  onPlacementWarnings, onMeasurements, sizePreview,
  onCalibrate,
  roomFurniture,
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
  const cameraRigRef = useRef<{ camera: THREE.PerspectiveCamera; controls: OrbitControls; bounds: THREE.Box3 } | null>(null);
  const [cameraView, setCameraView] = useState<'perspective' | 'top' | 'front'>('perspective');
  const activeRoomRef = useRef(targetRoomId);
  activeRoomRef.current = targetRoomId;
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
    const { camera, controls, bounds } = rig;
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
  const walkRig = useRef<WalkRig | null>(null);
  const walkingRef = useRef(false);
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

  React.useLayoutEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    scene.background = new THREE.Color(0x050505);

    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    const eyes = new THREE.PerspectiveCamera(68,1,0.025,200);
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
      if (walkingRef.current) return;
      pointerStart = { x: event.clientX, y: event.clientY };
      const group = findFurnitureGroup(event);
      if (!group?.userData.furnishingKey) return;
      const key = group.userData.furnishingKey as EmptyRoomFurnishingKey;
      onSelectFurnishingRef.current?.(key, group.userData.roomId);
      if (group.userData.roomId !== activeRoomRef.current) { pointerStart = null; return; }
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
      invalidate.current();
    };
    const onPointerUp = (event: PointerEvent) => {
      if (walkingRef.current) return;
      if (dragState) {
        const deltaXcm = (dragState.group.position.x - dragState.startPosition.x) * 100;
        const deltaZcm = (dragState.group.position.z - dragState.startPosition.z) * 100;
        const previous = furnitureTransformsRef.current[dragState.key] ?? { offsetXcm: 0, offsetZcm: 0, rotationDeg: 0, scale: 1 };
        if (event.type !== 'pointercancel' && Math.hypot(deltaXcm, deltaZcm) > 1) onFurnitureTransformChangeRef.current?.(dragState.key, {
          ...previous,
          offsetXcm: Math.round((previous.offsetXcm + deltaXcm) / 5) * 5,
          offsetZcm: Math.round((previous.offsetZcm + deltaZcm) / 5) * 5,
        });
        dragState.group.position.copy(dragState.startPosition);
        selectionHelperRef.current?.setFromObject(dragState.group);
        invalidate.current();
        dragState = null;
        controls.enabled = true;
        renderer.domElement.style.cursor = '';
        if (renderer.domElement.hasPointerCapture(event.pointerId)) renderer.domElement.releasePointerCapture(event.pointerId);
        return;
      }
      if (!pointerStart || Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 5) return;
      const group = findFurnitureGroup(event);
      if (group?.userData.furnishingKey) {
        onSelectFurnishingRef.current?.(group.userData.furnishingKey as EmptyRoomFurnishingKey, group.userData.roomId);
        return;
      }
      const hit = raycaster.intersectObject(structure, true).find(item => item.object.visible);
      const wall = layout.walls.find(w => w.id === hit?.object.parent?.userData.wallId);
      setWallId(wall?.id ?? null);
      setMeasurement('');
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);

    const ambient = new THREE.AmbientLight(0xffffff, 0.55);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.65);
    keyLight.position.set(3, 6, 5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.normalBias = 0.015;
    keyLight.shadow.radius = 3;
    scene.add(keyLight);

    const fillLight = new THREE.HemisphereLight(0xdce8ff, 0x151515, 0.55);
    scene.add(fillLight);

    const {minX, maxX, minY, maxY} = layout.bounds;
    const widthM = (maxX - minX) / 100;
    const depthM = (maxY - minY) / 100;
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xa89d8f,
      roughness: 0.75,
      metalness: 0.02,
    });
    const {outline}=traceRooms(layout.walls);
    const slab = outline.length ? new THREE.ShapeGeometry(new THREE.Shape(outline.map(p=>
      new THREE.Vector2((p.x-(minX+maxX)/2)/100,((minY+maxY)/2-p.y)/100)
    ))) : new THREE.PlaneGeometry(widthM,depthM);
    const floor = new THREE.Mesh(slab,floorMat);
    floor.position.set((minX + maxX)/200, 0, (minY + maxY)/200);
    floor.name = "Floor";
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const ceiling = new THREE.Mesh(slab.clone(),
      new THREE.MeshStandardMaterial({color:0xf4f2ed,roughness:1,side:THREE.BackSide}));
    ceiling.name = 'WalkCeiling';
    ceiling.rotation.x = -Math.PI/2;
    ceiling.position.copy(floor.position);
    ceiling.position.y = heightCm/100;
    ceiling.visible = false;
    scene.add(ceiling);

    // Offset floor joints add a visible sense of scale at eye level.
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
    const seams = new THREE.LineSegments(lines,new THREE.LineBasicMaterial({color:0x584538,transparent:true,opacity:0.22}));
    seams.name = 'FloorJoints';
    seams.visible = false;
    scene.add(seams);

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

    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x89cce5, transparent: true, opacity: 0.42, roughness: 0.15, depthWrite: false,
    });
    const trimMat = new THREE.MeshStandardMaterial({color:0xd5c8b8,roughness:0.7});
    const structure = new THREE.Group();
    structure.name = 'Walls';
    scene.add(structure);
    for (const p of model.pieces) {
      const section = new THREE.Group();
      section.name = p.opening?.id ?? p.id;
      section.userData.wallId = p.id;
      section.position.set(p.x / 100, 0, p.z / 100);
      section.rotation.y = p.angle;
      structure.add(section);
      const box = (bottom: number, top: number, material: THREE.Material,
        depth = p.thickness, length = p.length, x = 0) => {
        if (top <= bottom) return;
        const mesh = addBox(section, [length/100, (top-bottom)/100, depth/100],
          [x/100, (bottom+top)/200, 0], material);
        mesh.userData.bottom = bottom;
        mesh.userData.top = top;
        mesh.castShadow = material !== glassMat;
      };
      if (!p.opening || p.sill >= 9) box(0,8,trimMat,p.thickness+2);
      if (!p.opening) {
        box(0, heightCm, wallMat);
        continue;
      }
      box(0, p.sill, wallMat);
      box(p.head, heightCm, wallMat);
      if (p.opening.type === 'door') {
        box(0, 1, capMat);
      } else {
        box(p.sill, p.head, glassMat, 1);
        box(p.sill, p.sill + 4, doorFrameMat, p.thickness + 2);
        box(p.head - 4, p.head, doorFrameMat, p.thickness + 2);
        const post = Math.min(4, p.length/2);
        for (const side of [-1, 1]) {
          if (side < 0 ? p.left : p.right) {
            box(p.sill + 4, p.head - 4, doorFrameMat, p.thickness + 2, post, side*(p.length-post)/2);
          }
        }
      }
    }

    const bounds = new THREE.Box3().setFromObject(structure).expandByObject(floor);
    cameraRigRef.current = { camera, controls, bounds };
    const resize = () => {
      const rect = mount.getBoundingClientRect();
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);
      renderer.setSize(width, height);
      camera.aspect = width / height;
      eyes.aspect = camera.aspect;
      eyes.updateProjectionMatrix();
      applyCameraView(cameraViewRef.current);
      invalidate.current();
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(mount);
    resize();

    let animationFrame = 0;
    const requestRender = () => {
      if (animationFrame) return;
      animationFrame = requestAnimationFrame(() => {
        animationFrame = 0;
        if (!walkingRef.current) controls.update();
        renderer.render(scene, walkingRef.current ? eyes : camera);
      });
    };
    controls.addEventListener('change', requestRender);
    invalidate.current = requestRender;
    walkRig.current = {camera:eyes, renderer, scene, render:requestRender};
    requestRender();

    return () => {
      walkRig.current = null;
      seams.geometry.dispose();
      seams.material.dispose();
      invalidate.current = () => {};
      controls.removeEventListener('change', requestRender);
      cancelAnimationFrame(animationFrame);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      if (cameraRigRef.current?.camera === camera) cameraRigRef.current = null;
      if (sceneRef.current === scene) sceneRef.current = null;
      keyLight.shadow.dispose();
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
  }, [applyCameraView, layout, heightCm, model]);

  React.useLayoutEffect(() => {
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
    furnitureGroupsRef.current = Object.entries(roomFurniture).flatMap(([scope, furniture]) => {
      const roomId = scope === 'whole' ? null : scope;
      if (roomId && !layout.rooms.some(room=>room.id===roomId)) return [];
      return furniture.items.flatMap(key=>{
        const group = addFurnitureToScene(scene,layout,[kindOf(key)],style,roomId,furniture.transforms[key]);
        if (!group) return [];
        Object.assign(group.userData,{furnishingKey:key,kind:kindOf(key),roomId});
        group.name = roomId ? roomId+'-'+key : key;
        return [group];
      });
    });

    const measured:FurnitureSizes={};
    const tooTall:string[]=[];
    const placements = furnitureGroupsRef.current.flatMap(group => {
      if (group.userData.roomId!==targetRoomId) return [];
      const key = group.userData.kind;
      const id=group.userData.furnishingKey as EmptyRoomFurnishingKey;
      const label=(FLOOR_PLAN_FURNISHING_ITEMS.find(item=>item.key===key)?.name??key)
        +(id.includes('#')?' '+id.split('#')[1]:'');
      const box=new THREE.Box3().setFromObject(group);
      measured[id]={...group.userData.base,footprint:{
        minX:box.min.x*100,maxX:box.max.x*100,minY:box.min.z*100,maxY:box.max.z*100
      }};
      if(box.max.y*100>heightCm+.01) tooTall.push(label+'超過牆高');
      if (['area_rug','curtains','table_lamp','wall_art','mirror','vase','diffuser'].includes(key)) return [];
      group.updateMatrixWorld(true);
      // Keep separate parts so the empty space between two bedside stands stays usable.
      const parts = group.children.flatMap(child => {
        if (!(child instanceof THREE.Mesh)) return [];
        const { min, max } = new THREE.Box3().setFromObject(child);
        return [{ minX: min.x*100, maxX: max.x*100, minY: min.z*100, maxY: max.z*100 }];
      });
      return [{ label, parts }];
    });
    onMeasurements?.(measured);
    onPlacementWarnings([...tooTall,...checkPlacements(layout, targetRoomId, placements)]);

    return () => {
      furnitureGroupsRef.current.forEach(disposeGroup);
      furnitureGroupsRef.current = [];
    };
  }, [roomFurniture, furnitureTransforms, layout, style, targetRoomId, heightCm, onPlacementWarnings]);

  // A drag changes only the visible mesh. Release commits one undoable edit.
  React.useLayoutEffect(()=>{
    if(!sizePreview)return;
    const group=furnitureGroupsRef.current.find(g=>g.userData.roomId===targetRoomId && g.userData.furnishingKey===sizePreview.key);
    if(!group)return;
    const size: FurnitureSize=group.userData.size;
    const next=sizePreview.size;
    group.scale.fromArray(group.userData.savedScale).multiply(new THREE.Vector3(
      next.width/size.width, size.height ? next.height/size.height : 1, next.depth/size.depth));
    selectionHelperRef.current?.update();
    invalidate.current();
    return ()=>{
      group.scale.fromArray(group.userData.savedScale);
      selectionHelperRef.current?.update();
      invalidate.current();
    };
  },[sizePreview,targetRoomId,roomFurniture]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (selectionHelperRef.current) {
      scene.remove(selectionHelperRef.current);
      selectionHelperRef.current.geometry.dispose();
      (selectionHelperRef.current.material as THREE.Material).dispose();
      selectionHelperRef.current = null;
    }
    if (walking || !selectedFurnishing) return;
    const group = furnitureGroupsRef.current.find(item => item.userData.roomId===targetRoomId && item.userData.furnishingKey === selectedFurnishing);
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
  }, [walking, furnitureTransforms, roomFurniture, selectedFurnishing, layout, style, targetRoomId, heightCm]);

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
    if (scene) {
      scene.background = new THREE.Color(walking ? 0xc8dbea : 0x050505);
      for (const child of scene.children) {
        if (child.name === 'WalkCeiling' || child.name === 'FloorJoints') child.visible = walking;
        if (child instanceof THREE.AmbientLight) child.intensity = walking ? 1.3 : 0.55;
      }
    }
    if (structure) showWalls(structure, !walking && (lowWalls || cameraView === 'top') ? 55 : heightCm);
    invalidate.current();
  }, [walking, lowWalls, cameraView, layout, heightCm]);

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
      for (const item of scene.children) {
        if (item.visible && (item instanceof THREE.Group || item instanceof THREE.Mesh)) root.add(item.clone());
      }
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

  return (
    <div className={walking ? 'fixed inset-0 z-[250] overflow-hidden bg-black' : 'relative h-full w-full overflow-hidden rounded-xl border border-neutral-800 bg-black'}>
      <div ref={mountRef} className="h-full w-full" />
      {walking ? <Walkthrough rig={walkRig} model={model} layout={layout} heightCm={heightCm} style={style} exit={exitWalk}/> : <>
      {selectedWall && (
        <form className="absolute bottom-16 left-3 max-w-[95%] rounded-xl border border-indigo-400/40 bg-neutral-950/95 p-3 text-xs text-white"
          onSubmit={event => {
            event.preventDefault();
            if (!layout.locked && !selectedWall.controlPoints?.length && Number(measurement) > 0) {
              onCalibrate(selectedWall.id, Number(measurement));
              setWallId(null);
            }
          }}>
          <div className="flex items-center justify-between gap-4">
            <span>牆中心線全長 {Math.round(model.pieces.filter(p => p.id === wallId).reduce((sum,p) => sum+p.length, 0))} cm</span>
            <button type="button" aria-label="關閉牆面尺寸" onClick={() => setWallId(null)}>✕</button>
          </div>
          {!layout.locked && !selectedWall.controlPoints?.length && <div className="mt-2 flex gap-2">
            <input type="number" min="1" step="any" required placeholder="實測長度 cm" value={measurement}
              onChange={event => setMeasurement(event.target.value)} className="w-28 rounded bg-neutral-800 p-2" />
            <button className="rounded bg-indigo-600 px-3" type="submit">校正全圖比例</button>
          </div>}
        </form>
      )}
      <div className="absolute right-3 top-3 flex flex-col gap-2 text-xs font-bold text-white">
        <button className="rounded-lg bg-indigo-600 px-3 py-2 text-white shadow-lg hover:bg-indigo-500 disabled:opacity-50"
          disabled={!layout.walls.length || heightCm < 180} title="牆高至少 180 cm 才能漫遊"
          onClick={() => {setWallId(null); setWalking(true);}}>走進室內</button>
        {cameraView !== 'top' && <button className="rounded-lg border border-neutral-700 bg-neutral-900/95 px-3 py-2"
          aria-pressed={lowWalls} onClick={() => setLowWalls(value => !value)}>
          {lowWalls ? '恢復全高' : '降低牆面'}
        </button>}
        <button className="rounded-lg bg-white px-3 py-2 text-black" disabled={exporting} onClick={exportModel}>
          {exporting ? '匯出中…' : '匯出 GLB'}
        </button>
      </div>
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
        <p className="font-bold text-white">{layout.scale.confidence === 'calibrated' ? '已校正' : '估算草稿'} · 牆高 {heightCm} cm</p>
        <p className="mt-1">{cameraView === 'top' ? '低牆俯視 · 拖曳家具移動' : '門高 210 · 窗高 120 cm（預設）'}</p>
        <p className="mt-1 text-indigo-200">{layout.locked ? '點牆查看長度' : '點選直牆，輸入實測長度校正全圖'}</p>
        {targetRoomId && <p className="text-indigo-200">配置範圍 · {layout.rooms.find(room=>room.id===targetRoomId)?.name}</p>}
        {layout.rooms.length > 0 && layout.issues.some(issue => issue.id === 'rooms-review') &&
          <p className="text-amber-300">牆線已變更，請核對房間邊界</p>}
        {isolated.length>0 && <p className="max-w-56 text-amber-300">{isolated.length===1 ? isolated[0].name : isolated.length+' 個區域'}未連通入口，請核對門窗</p>}
        {model.warnings.length > 0 && <p className="text-amber-300">{model.warnings.length} 處開口未建完整，請核對位置</p>}
        {exportError && <p role="alert" className="text-amber-300">匯出失敗，請重試</p>}
      </div>
      </>}
    </div>
  );
};
