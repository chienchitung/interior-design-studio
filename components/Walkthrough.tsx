import { insidePolygon, traceRooms } from '../services/planRooms';
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  ChevronDown,
  Columns2,
  Download,
  Footprints,
  Layers,
  LogOut,
  Map as MapIcon,
  Minus,
  Plus,
  Save,
  Settings2,
  User,
} from 'lucide-react';
import { createWalkSpace, type Pose } from '../services/walkSpace';
import type { buildFloorPlanModel } from '../services/floorPlanModel';
import { hasAI, renderWalkView } from '../services/geminiService';
import { buildNeuralCameraPose, LIGHTING_PRESETS, type SceneLightingPreset } from '../services/pbrMaterials';
import { DESIGN_STYLE_LABELS, type DesignStyle, type EmptySpaceLayout } from '../types';

export interface WalkRig {
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  render: () => void;
}

type Props = {
  rig: React.RefObject<WalkRig | null>;
  model: ReturnType<typeof buildFloorPlanModel>;
  layout: EmptySpaceLayout;
  heightCm: number;
  style: DesignStyle;
  lightingPreset?: SceneLightingPreset;
  initialRoomId?: string | null;
  realScenes?: File[];
  onSaveCapture?: (imageDataUrl: string, styleLabel: string, originalView: string) => void;
  exit: () => void;
};

type WalkSpeedLevel = 'slow' | 'normal' | 'fast';
const WALK_SPEED_CM_S: Record<WalkSpeedLevel, { label: string; cmPerSec: number }> = {
  slow: { label: '慢步', cmPerSec: 95 },
  normal: { label: '標準', cmPerSec: 165 },
  fast: { label: '快走', cmPerSec: 255 },
};

const MIN_FOV = 30;
const MAX_FOV = 82;
const DEFAULT_FOV = 58;

// Floor-level walking should ignore flat rugs, wall art, curtains, tabletop trinkets, and hanging upper cabinets.
const WALK_NON_BLOCKING_KINDS = new Set([
  'area_rug',
  'curtains',
  'wall_art',
  'mirror',
  'table_lamp',
  'vase',
  'diffuser',
  'kitchen_upper',
  'kitchen_hood',
]);

// Convert vertical FOV (deg) to approximate 35mm full-frame equivalent focal length (mm)
function fovToFocalMm(fovDeg: number): number {
  const rad = THREE.MathUtils.degToRad(fovDeg);
  return Math.round(12 / Math.tan(rad / 2));
}

export function Walkthrough({
  rig,
  model,
  layout,
  heightCm,
  style,
  lightingPreset = 'daylight',
  initialRoomId = null,
  realScenes = [],
  onSaveCapture,
  exit,
}: Props) {
  const marker = useRef<SVGGElement>(null);
  const keys = useRef(new Set<string>());
  const glideTo = useRef<(x: number, z: number, opts?: { allowTeleport?: boolean; label?: string }) => void>(() => {});
  const jumpToRoomRef = useRef<(roomId: string) => void>(() => {});
  const poseRef = useRef<Pose | null>(null);
  const reticleRef = useRef<THREE.Mesh | null>(null);

  const [hint, setHint] = useState('');
  const [currentRoomId, setCurrentRoomId] = useState<string | null>(null);
  const currentRoomIdRef = useRef<string | null>(null);
  const [showMinimap, setShowMinimap] = useState(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 640,
  );
  const [speedLevel, setSpeedLevel] = useState<WalkSpeedLevel>('normal');
  const speedRef = useRef<WalkSpeedLevel>('normal');
  speedRef.current = speedLevel;

  const [settings, setSettings] = useState(false);
  const [seated, setSeated] = useState(false);
  const eyeHeightRef = useRef<number>(Math.min(155, heightCm - 10));
  const targetEyeCm = seated ? Math.min(112, heightCm - 15) : Math.min(155, heightCm - 10);
  eyeHeightRef.current = targetEyeCm;

  const [fovDeg, setFovDeg] = useState(DEFAULT_FOV);
  const targetFovRef = useRef(DEFAULT_FOV);
  targetFovRef.current = fovDeg;

  const [capture, setCapture] = useState('');
  const [depthCapture, setDepthCapture] = useState('');
  const [capturePoseJson, setCapturePoseJson] = useState('');
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [result, setResult] = useState('');
  const [showOriginal, setShowOriginal] = useState(false);
  const [useRealScenes, setUseRealScenes] = useState(false);
  const [savedToGallery, setSavedToGallery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [boxes, setBoxes] = useState<EmptySpaceLayout['bounds'][]>([]);
  const paused = useRef(false);

  const b = layout.bounds;
  const width = b.maxX - b.minX;
  const depth = b.maxY - b.minY;
  const { pieces } = model;
  const outline = React.useMemo(() => traceRooms(layout.walls).outline, [layout.walls]);

  const adjustFov = (delta: number) => {
    setFovDeg((prev) => THREE.MathUtils.clamp(Math.round(prev + delta), MIN_FOV, MAX_FOV));
  };

  useEffect(() => {
    const active = rig.current;
    if (!active) return;
    const { camera, renderer, scene, render } = active;
    const canvas = renderer.domElement;
    const prevCameraFov = camera.fov;

    const obstacles = scene.children.flatMap(group => {
      const kind = typeof group.userData.kind === 'string' ? group.userData.kind : '';
      const isParametric = Boolean(group.userData.furnishingKey && !WALK_NON_BLOCKING_KINDS.has(kind));
      const isCustomGlb = Boolean(group.userData.customGlbId);
      if (!isParametric && !isCustomGlb) return [];
      group.updateMatrixWorld(true);
      if (isCustomGlb) {
        const { min, max } = new THREE.Box3().setFromObject(group);
        if (min.y > 1.35 || max.y < 0.04) return [];
        return [{ minX: min.x * 100, minY: min.z * 100, maxX: max.x * 100, maxY: max.z * 100 }];
      }
      const found: EmptySpaceLayout['bounds'][] = [];
      group.traverse((child) => {
        if (!(child instanceof THREE.Mesh) || !child.visible) return;
        const { min, max } = new THREE.Box3().setFromObject(child);
        if (min.y > 1.35 || max.y < 0.04) return;
        found.push({ minX: min.x * 100, minY: min.z * 100, maxX: max.x * 100, maxY: max.z * 100 });
      });
      return found;
    });
    setBoxes(obstacles);

    const space = createWalkSpace(b, pieces, obstacles, outline);
    const preferredRoom =
      (initialRoomId ? layout.rooms.find((r) => r.id === initialRoomId) : undefined) ??
      layout.rooms.find((r) => r.type === 'Living Room' || /客|廳/.test(r.name)) ??
      layout.rooms.slice().sort((a,b)=>(b.areaSqM??0)-(a.areaSqM??0))[0];
    const subjects = ['living_sofa', 'dining_set', 'bedroom_bed'].flatMap(kind =>
      scene.children.filter(group => group.visible && group.userData.kind === kind)
        .map(group => ({ x: group.position.x * 100, y: group.position.z * 100 })),
    );
    let pose: Pose | null = space.spawn(preferredRoom?.polygon, subjects, {
      preferRoomOverEntry: Boolean(initialRoomId),
    });

    poseRef.current = pose;
    if (!pose) setHint('找不到可站立的位置，請點小地圖空白處或校正比例。');
    else {
      const blocked = space.unreachableRooms(layout.rooms);
      setHint(blocked?.length
        ? '部分空間尚未連通門洞（' + blocked.map(room => room.name).join('、') + '），可直接點小地圖或房間名稱進入。'
        : '');
    }

    // Matterport-style floor navigation target ring
    const ringGeo = new THREE.RingGeometry(0.14, 0.21, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const reticle = new THREE.Mesh(ringGeo, ringMat);
    reticle.rotation.x = -Math.PI / 2;
    reticle.position.y = 0.015;
    reticle.visible = false;
    scene.add(reticle);
    reticleRef.current = reticle;

    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    // Smoothed camera & locomotion state
    let targetYaw = pose?.yaw ?? 0;
    let targetPitch = pose?.pitch ?? -0.12;
    let currentEyeCm = eyeHeightRef.current;
    let currentFov = targetFovRef.current;
    let vx = 0;
    let vz = 0;
    let glidePath: Array<{ x: number; z: number }> = [];
    let needsRender = true;

    camera.fov = currentFov;
    camera.updateProjectionMatrix();

    const syncCurrentRoom = (x: number, z: number) => {
      const matched = layout.rooms.find((r) => r.polygon.length >= 3 && insidePolygon(r.polygon, x, z));
      const nextId = matched?.id ?? null;
      if (nextId !== currentRoomIdRef.current) {
        currentRoomIdRef.current = nextId;
        setCurrentRoomId(nextId);
      }
    };

    const applyPoseToCamera = () => {
      if (!pose) return;
      poseRef.current = pose;
      camera.position.set(pose.x / 100, currentEyeCm / 100, pose.z / 100);
      camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
      marker.current?.setAttribute(
        'transform',
        'translate(' + pose.x + ' ' + pose.z + ') rotate(' + (-pose.yaw * 180 / Math.PI) + ')',
      );
      syncCurrentRoom(pose.x, pose.z);
      render();
    };

    glideTo.current = (x, z, opts) => {
      const dest = space.clear(x, z) ? { x, y: z } : space.nearestClear(x, z, 90);
      if (!dest) {
        setHint('這裡太靠近牆或家具，請點選附近空地。');
        return;
      }
      if (!pose) {
        pose = { x: dest.x, z: dest.y, yaw: 0, pitch: -0.14 };
        targetYaw = pose.yaw;
        targetPitch = pose.pitch;
        glidePath = [];
        setHint('');
        needsRender = true;
        return;
      }
      const path = space.findPath(pose.x, pose.z, dest.x, dest.y);
      if (path && path.length > 0) {
        glidePath = path;
        // Gently face toward the first waypoint so walking through a doorway feels natural
        const first = path[0];
        if (Math.hypot(first.x - pose.x, first.z - pose.z) > 25 && opts?.allowTeleport) {
          targetYaw = Math.atan2(-(first.x - pose.x), -(first.z - pose.z));
        }
        setHint('');
        needsRender = true;
      } else if (opts?.allowTeleport) {
        // Fallback for rooms without a cut doorway yet (e.g. unverified floor plans)
        pose.x = dest.x;
        pose.z = dest.y;
        glidePath = [];
        vx = 0;
        vz = 0;
        setHint(opts.label ? `已進入「${opts.label}」（此處尚未連通門洞，已直接移入）` : '已直接移至目標位置');
        needsRender = true;
      } else {
        setHint('此處被牆壁或家具隔開，可改點左側小地圖或房間標籤進入。');
      }
    };

    jumpToRoomRef.current = (roomId: string) => {
      const room = layout.rooms.find((r) => r.id === roomId);
      if (!room || room.polygon.length < 3) return;
      const cx = room.polygon.reduce((sum, p) => sum + p.x, 0) / room.polygon.length;
      const cz = room.polygon.reduce((sum, p) => sum + p.y, 0) / room.polygon.length;
      const spot = space.nearestClear(cx, cz, 200, room.polygon);
      if (!spot) {
        setHint(`「${room.name}」內家具較滿，請點選小地圖上的空白處。`);
        return;
      }
      glideTo.current(spot.x, spot.y, { allowTeleport: true, label: room.name });
    };

    applyPoseToCamera();

    const raycastFloor = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(pointerNdc, camera);
      const hit = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(floorPlane, hit)) return null;
      // Only accept points in front of camera within reasonable indoor distance (18 m)
      const camToHit = hit.clone().sub(camera.position);
      if (camToHit.length() > 18) return null;
      return { xCm: hit.x * 100, zCm: hit.z * 100 };
    };

    let drag: { id: number; startX: number; startY: number; x: number; y: number; moved: boolean } | null = null;

    const down = (e: PointerEvent) => {
      if (paused.current || drag || e.button !== 0) return;
      canvas.focus({ preventScroll: true });
      canvas.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, moved: false };
      canvas.style.cursor = 'grabbing';
    };

    const movePointer = (e: PointerEvent) => {
      if (paused.current) return;
      if (drag && e.pointerId === drag.id && pose) {
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 5) {
          drag.moved = true;
        }
        if (drag.moved) {
          // Natural drag-to-look sensitivity scaled slightly by FOV (finer when zoomed in)
          const sensitivity = 0.0042 * (currentFov / DEFAULT_FOV);
          targetYaw -= dx * sensitivity;
          targetPitch = THREE.MathUtils.clamp(targetPitch - dy * sensitivity, -1.25, 1.25);
          reticle.visible = false;
          needsRender = true;
        }
        drag.x = e.clientX;
        drag.y = e.clientY;
        return;
      }

      // Hover floor reticle preview (Matterport style)
      const hit = raycastFloor(e.clientX, e.clientY);
      if (hit) {
        const walkable = space.clear(hit.xCm, hit.zCm);
        reticle.position.set(hit.xCm / 100, 0.015, hit.zCm / 100);
        ringMat.color.setHex(walkable ? 0xffffff : 0xf59e0b);
        ringMat.opacity = walkable ? 0.68 : 0.35;
        reticle.visible = true;
        canvas.style.cursor = walkable ? 'pointer' : 'grab';
      } else {
        reticle.visible = false;
        canvas.style.cursor = 'grab';
      }
      needsRender = true;
    };

    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const wasClick = !drag.moved;
      drag = null;
      canvas.style.cursor = 'grab';
      if (wasClick && !paused.current) {
        const hit = raycastFloor(e.clientX, e.clientY);
        if (hit) glideTo.current(hit.xCm, hit.zCm);
      }
    };

    const leaveCanvas = () => {
      if (!drag && reticle.visible) {
        reticle.visible = false;
        needsRender = true;
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (paused.current) return;
      e.preventDefault();
      // Smooth focal-length zoom (scroll up = zoom in / narrower FOV, scroll down = wider view)
      const delta = Math.sign(e.deltaY) * Math.min(6, Math.max(2, Math.abs(e.deltaY) * 0.04));
      setFovDeg((prev) => THREE.MathUtils.clamp(prev + delta, MIN_FOV, MAX_FOV));
      needsRender = true;
    };

    const held = keys.current;
    const keyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && paused.current) return;
      if (
        paused.current ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        (e.target instanceof HTMLElement &&
          e.target.closest('input,textarea,select,[contenteditable=true],[role=dialog]'))
      ) return;
      if (e.key === 'Escape') { exit(); return; }
      if (e.key === '=' || e.key === '+') { e.preventDefault(); adjustFov(-6); return; }
      if (e.key === '-' || e.key === '_') { e.preventDefault(); adjustFov(6); return; }
      if (/^(Key[WASD]|Arrow(Up|Down|Left|Right)|ShiftLeft|ShiftRight)$/.test(e.code)) {
        if (!e.code.startsWith('Shift')) {
          e.preventDefault();
          glidePath = []; // Manual movement immediately overrides click-glide
        }
        held.add(e.code);
      }
    };
    const keyUp = (e: KeyboardEvent) => { held.delete(e.code); };
    const reset = () => { held.clear(); drag = null; vx = 0; vz = 0; glidePath = []; };

    let last = performance.now();
    let frame = 0;
    const pressed = (...names: string[]) => Number(names.some(n => held.has(n)));

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      if (!pose || paused.current) return;

      let changed = needsRender;
      needsRender = false;

      // 1. Smoothly damp look angles (shortest-arc yaw & pitch)
      const lookAlpha = 1 - Math.exp(-18 * dt);
      const yawDiff = Math.atan2(Math.sin(targetYaw - pose.yaw), Math.cos(targetYaw - pose.yaw));
      if (Math.abs(yawDiff) > 0.0002 || Math.abs(targetPitch - pose.pitch) > 0.0002) {
        pose.yaw += yawDiff * lookAlpha;
        pose.pitch += (targetPitch - pose.pitch) * lookAlpha;
        changed = true;
      }

      // 2. Smoothly damp eye height (standing <-> seated)
      const desiredEye = eyeHeightRef.current;
      if (Math.abs(desiredEye - currentEyeCm) > 0.08) {
        currentEyeCm += (desiredEye - currentEyeCm) * (1 - Math.exp(-10 * dt));
        changed = true;
      }

      // 3. Smoothly damp camera lens zoom (FOV)
      const desiredFov = targetFovRef.current;
      if (Math.abs(desiredFov - currentFov) > 0.04) {
        currentFov += (desiredFov - currentFov) * (1 - Math.exp(-12 * dt));
        camera.fov = currentFov;
        camera.updateProjectionMatrix();
        changed = true;
      }

      // 4. Smooth locomotion: keyboard inertia OR doorway-aware pathfinding glide
      const forward = pressed('KeyW', 'ArrowUp') - pressed('KeyS', 'ArrowDown');
      const side = pressed('KeyD', 'ArrowRight') - pressed('KeyA', 'ArrowLeft');
      const sprintBoost = pressed('ShiftLeft', 'ShiftRight') ? 1.5 : 1;
      const baseSpeed = WALK_SPEED_CM_S[speedRef.current].cmPerSec * sprintBoost;

      if (forward !== 0 || side !== 0) {
        const norm = Math.hypot(forward, side);
        const sin = Math.sin(pose.yaw);
        const cos = Math.cos(pose.yaw);
        const targetVx = ((side * cos - forward * sin) / norm) * baseSpeed;
        const targetVz = ((-forward * cos - side * sin) / norm) * baseSpeed;
        const accel = 1 - Math.exp(-11 * dt);
        vx += (targetVx - vx) * accel;
        vz += (targetVz - vz) * accel;
      } else if (glidePath.length > 0) {
        while (glidePath.length > 0 && Math.hypot(glidePath[0].x - pose.x, glidePath[0].z - pose.z) < 8) {
          glidePath.shift();
        }
        if (glidePath.length === 0) {
          vx = 0;
          vz = 0;
        } else {
          const wp = glidePath[0];
          const dx = wp.x - pose.x;
          const dz = wp.z - pose.z;
          const dist = Math.hypot(dx, dz);
          const isFinal = glidePath.length === 1;
          const glideSpeed = isFinal
            ? Math.min(Math.max(dist * 4.2, 75), 320)
            : Math.min(Math.max(dist * 3.5, 190), 340);
          vx = (dx / dist) * glideSpeed;
          vz = (dz / dist) * glideSpeed;
          // Gently steer gaze along multi-room paths so walking through doorways feels natural
          if (!drag && glidePath.length > 1 && dist > 20) {
            targetYaw = Math.atan2(-dx, -dz);
          }
        }
      } else {
        // Gentle inertial deceleration when keys released
        const damp = Math.exp(-11 * dt);
        vx *= damp;
        vz *= damp;
        if (Math.hypot(vx, vz) < 1.5) {
          vx = 0;
          vz = 0;
        }
      }

      if (Math.hypot(vx, vz) > 0.5) {
        const prevX = pose.x;
        const prevZ = pose.z;
        space.move(pose, vx * dt, vz * dt);
        if (glidePath.length > 0 && Math.hypot(pose.x - prevX, pose.z - prevZ) < 0.15) {
          glidePath = [];
          vx = 0;
          vz = 0;
        }
        changed = true;
      }

      if (changed) applyPoseToCamera();
    };

    canvas.tabIndex = 0;
    canvas.style.cursor = 'grab';
    canvas.focus({ preventScroll: true });
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', movePointer);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', leaveCanvas);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('blur', reset);
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      reset();
      scene.remove(reticle);
      ringGeo.dispose();
      ringMat.dispose();
      reticleRef.current = null;
      camera.fov = prevCameraFov;
      camera.updateProjectionMatrix();
      canvas.style.cursor = '';
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', movePointer);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('pointerleave', leaveCanvas);
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', reset);
    };
  }, [rig, pieces, b, heightCm, exit, outline, layout.rooms]);

  useEffect(() => {
    if (!capture || busy) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { paused.current = false; setCapture(''); }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [capture, busy]);

  const snapshot = () => {
    const active = rig.current;
    if (!active) return;
    paused.current = true;
    keys.current.clear();

    // Hide floor hover reticle so screenshots and depth maps stay 100% clean
    const reticle = reticleRef.current;
    const prevReticleVisible = reticle?.visible ?? false;
    if (reticle) reticle.visible = false;

    active.renderer.render(active.scene, active.camera);
    setCapture(active.renderer.domElement.toDataURL('image/jpeg', 0.93));

    // Render an offscreen grayscale Depth Map (ControlNet Depth / ComfyUI compatible: near=bright, far=dark)
    const prevOverride = active.scene.overrideMaterial;
    const prevBackground = active.scene.background;
    const prevToneMapping = active.renderer.toneMapping;
    const prevNear = active.camera.near;
    const prevFar = active.camera.far;
    const depthMat = new THREE.MeshDepthMaterial();
    try {
      const roomSpanM = Math.max(7, (Math.hypot(width, depth) / 100) * 1.1);
      active.camera.near = 0.15;
      active.camera.far = roomSpanM;
      active.camera.updateProjectionMatrix();
      active.scene.overrideMaterial = depthMat;
      active.scene.background = new THREE.Color(0x000000);
      active.renderer.toneMapping = THREE.NoToneMapping;
      active.renderer.render(active.scene, active.camera);
      setDepthCapture(active.renderer.domElement.toDataURL('image/png'));
    } catch {
      setDepthCapture('');
    } finally {
      active.scene.overrideMaterial = prevOverride;
      active.scene.background = prevBackground;
      active.renderer.toneMapping = prevToneMapping;
      active.camera.near = prevNear;
      active.camera.far = prevFar;
      active.camera.updateProjectionMatrix();
      depthMat.dispose();
      if (reticle) reticle.visible = prevReticleVisible;
      active.renderer.render(active.scene, active.camera);
    }

    if (poseRef.current) {
      const poseData = buildNeuralCameraPose({
        xCm: poseRef.current.x,
        yCm: targetEyeCm,
        zCm: poseRef.current.z,
        yawRad: poseRef.current.yaw,
        pitchRad: poseRef.current.pitch,
        fovDeg: active.camera.fov,
        widthPx: active.renderer.domElement.width,
        heightPx: active.renderer.domElement.height,
      });
      setCapturePoseJson(JSON.stringify({
        camera_model: 'OPENCV',
        lighting: lightingPreset,
        style: DESIGN_STYLE_LABELS[style],
        frames: [{ file_path: 'roomwise-view.jpg', depth_file_path: 'roomwise-depth.png', ...poseData }],
      }, null, 2));
    } else {
      setCapturePoseJson('');
    }
    setExportMenuOpen(false);
    setResult(''); setShowOriginal(false); setSavedToGallery(false); setError('');
  };

  const downloadPoseJson = () => {
    if (!capturePoseJson) return;
    const blob = new Blob([capturePoseJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'roomwise-nerf-camera-pose.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const generate = async () => {
    if (busy) return;
    setBusy(true); setError(''); setSavedToGallery(false); setExportMenuOpen(false);
    try {
      const rendered = await renderWalkView(capture, DESIGN_STYLE_LABELS[style], {
        lightingLabel: LIGHTING_PRESETS[lightingPreset].label,
        realScenes,
        useRealScenes,
      });
      setResult(rendered);
      setShowOriginal(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : '圖片生成失敗');
    } finally {
      setBusy(false);
    }
  };

  const button = 'rounded-xl border border-tint/15 bg-canvas/85 px-3 py-2 text-xs font-bold text-ink shadow-lg backdrop-blur-md transition-colors hover:bg-control';
  const cycleSpeed = () => {
    setSpeedLevel((prev) => (prev === 'slow' ? 'normal' : prev === 'normal' ? 'fast' : 'slow'));
  };

  return <div className="pointer-events-none absolute inset-0 text-ink">
    {/* Top-Left: Collapsible Minimap */}
    <div className="pointer-events-auto absolute left-3 top-3 flex flex-col items-start gap-1.5">
      {showMinimap ? (
        <div className="max-w-[220px] rounded-2xl border border-edge bg-canvas/95 p-2 shadow-2xl backdrop-blur-md">
          <svg
            className="block w-32 cursor-crosshair rounded-lg bg-stone-200 sm:w-40"
            style={{ height: Math.max(68, Math.min(144, 160 * depth / width)) }}
            aria-label="點選小地圖滑動移動"
            viewBox={[b.minX, b.minY, width, depth].join(' ')}
            onClick={e => {
              const matrix = e.currentTarget.getScreenCTM();
              if (!matrix) return;
              const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
              const targetRoom = layout.rooms.find(r => r.polygon.length >= 3 && insidePolygon(r.polygon, point.x, point.y));
              glideTo.current(point.x, point.y, { allowTeleport: true, label: targetRoom?.name });
            }}
          >
            {outline.length > 0 && <>
              <rect x={b.minX} y={b.minY} width={width} height={depth} fill="#57534e" />
              <polygon points={outline.map(p => p.x + ',' + p.y).join(' ')} fill="#e7e5e4" />
            </>}
            {boxes.map((r, i) => <rect key={i} x={r.minX} y={r.minY} width={r.maxX - r.minX} height={r.maxY - r.minY} fill="#a39b91" />)}
            {pieces.map((p, i) => p.opening?.type === 'door' ? null :
              <rect
                key={i}
                x={-p.length / 2}
                y={-p.thickness / 2}
                width={p.length}
                height={p.thickness}
                transform={`translate(${p.x} ${p.z}) rotate(${-p.angle * 180 / Math.PI})`}
                fill={p.opening ? '#0284c7' : '#292524'}
              />)}
            <g ref={marker}>
              <g transform={'scale(' + Math.max(width, depth) / 155 + ')'}>
                <path d="M0 -12 L7 5 L0 2 L-7 5 Z" fill="#4f46e5" stroke="white" strokeWidth="1.5" />
              </g>
            </g>
          </svg>
          <div className="mt-1.5 flex items-center justify-between px-0.5 text-xs text-ink">
            <span>點地圖或房間前往</span>
            <button
              type="button"
              onClick={() => setShowMinimap(false)}
              className="rounded px-1.5 py-0.5 text-body hover:bg-tint/15 hover:text-ink"
              title="收合小地圖"
            >
              收合
            </button>
          </div>
          {layout.rooms.length > 1 && (
            <div className="mt-1.5 flex flex-wrap gap-1 border-t border-line pt-1.5">
              {layout.rooms.map((room) => (
                <button
                  key={room.id}
                  type="button"
                  onClick={() => jumpToRoomRef.current(room.id)}
                  className={`rounded-lg px-2 py-1 text-xs font-semibold transition-colors ${
                    currentRoomId === room.id
                      ? 'bg-primary text-on-primary'
                      : 'bg-control text-ink hover:bg-control-hover hover:text-ink'
                  }`}
                >
                  {room.name}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <button type="button" className={button} onClick={() => setShowMinimap(true)}>
          <MapIcon className="mr-1.5 inline" size={14} />小地圖
        </button>
      )}
    </div>

    {/* Top-Right: Calm 2-button pair */}
    <div className="pointer-events-auto absolute right-3 top-3 flex items-center gap-2">
      <button
        type="button"
        className="rounded-xl bg-primary px-3.5 py-2 text-xs font-bold text-on-primary shadow-lg transition-colors hover:bg-primary-hover disabled:opacity-50"
        disabled={Boolean(capture)}
        onClick={snapshot}
      >
        <Camera className="mr-1.5 inline" size={14} />拍下視角
      </button>
      <button type="button" className={button} disabled={Boolean(capture)} onClick={exit}>
        <LogOut className="mr-1 inline" size={14} />退出
      </button>
    </div>

    <div className="absolute inset-x-0 bottom-4 flex flex-col items-center gap-3">
      {/* Touch / Mobile D-Pad only on small screens */}
      <div className="pointer-events-auto ml-3 grid self-start touch-none select-none grid-cols-3 gap-1 sm:hidden">
        {([['KeyW', '向前', ArrowUp], ['KeyA', '向左', ArrowLeft], ['KeyS', '向後', ArrowDown], ['KeyD', '向右', ArrowRight]] as const)
          .map(([code, label, Icon], i) => (
            <button
              key={code}
              aria-label={label}
              className={button + (i === 0 ? ' col-start-2' : i === 1 ? ' col-start-1' : '')}
              onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); keys.current.add(code); }}
              onLostPointerCapture={() => keys.current.delete(code)}
              onContextMenu={e => e.preventDefault()}
            >
              <Icon size={16} />
            </button>
          ))}
      </div>

      {/* Subtle warning toast if blocked */}
      {hint && (
        <div className="pointer-events-none max-w-[96%] rounded-full border border-amber-400/30 bg-canvas/90 px-3.5 py-1.5 text-xs text-amber-200 light:text-amber-900 shadow-xl backdrop-blur-md">
          {hint}
        </div>
      )}

      {/* Keep the dock opaque so light floors cannot wash out the controls. */}
      <div role="group" aria-label="漫遊控制" className="pointer-events-auto flex w-max max-w-[96%] flex-wrap items-center justify-center gap-2 rounded-2xl border border-subtle/50 bg-panel px-3 py-2 text-xs text-ink shadow-floating">
        {([false, true] as const).map(sitting => (
          <button type="button" key={String(sitting)} aria-pressed={seated === sitting}
            onClick={() => setSeated(sitting)}
            className={'flex items-center gap-1.5 rounded-xl px-4 py-2.5 font-semibold ' +
              (seated === sitting ? 'bg-primary text-on-primary' : 'bg-control hover:bg-control-hover')}>
            <User size={14} /> {sitting ? '坐姿' : '站立'}
          </button>
        ))}
        <button type="button" aria-expanded={settings} aria-label="漫遊設定" title="漫遊設定"
          onClick={() => setSettings(value => !value)}
          className="rounded-xl border border-subtle/50 p-2.5 hover:bg-control-hover">
          <Settings2 size={15} />
        </button>
        {settings && (
          <div className="order-last flex basis-full flex-wrap items-center justify-center gap-2 border-t border-subtle/50 pt-2">
            <span className="tabular-nums">視高 {targetEyeCm} cm</span>
            {/* Lens Zoom (Focal Length) */}
            <div className="flex items-center gap-1 rounded-xl border border-neutral-500 bg-control p-0.5" role="group" aria-label="鏡頭縮放">
              <button
                type="button"
                onClick={() => adjustFov(8)}
                disabled={fovDeg >= MAX_FOV}
                className="rounded-lg px-2 py-1 text-ink transition-colors enabled:hover:bg-control-hover disabled:text-muted"
                title="拉遠廣角（滾輪向下 / -）"
                aria-label="拉遠廣角"
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                onClick={() => setFovDeg(DEFAULT_FOV)}
                className="min-w-[78px] rounded-lg px-2 py-1 text-center font-semibold tabular-nums text-ink transition-colors hover:bg-control-hover"
                title="點擊重設為自然人眼鏡頭（亦可用滑鼠滾輪縮放）"
              >
                <span className="mr-1 text-ink font-medium">鏡頭</span>
                {fovToFocalMm(fovDeg)}mm
              </button>
              <button
                type="button"
                onClick={() => adjustFov(-8)}
                disabled={fovDeg <= MIN_FOV}
                className="rounded-lg px-2 py-1 text-ink transition-colors enabled:hover:bg-control-hover disabled:text-muted"
                title="拉近特寫（滾輪向上 / +）"
                aria-label="拉近特寫"
              >
                <Plus size={13} />
              </button>
            </div>

            {/* Walk Speed */}
            <button
              type="button"
              onClick={cycleSpeed}
              className="flex items-center gap-1.5 rounded-xl border border-neutral-500 bg-control px-3 py-1.5 font-semibold text-ink transition-colors hover:bg-control-hover"
              title="切換移動步速（按住 Shift 可加速）"
            >
              <Footprints size={13} className="text-emerald-300 light:text-emerald-900" />
              <span className="text-ink font-medium">步速</span>
              <span>{WALK_SPEED_CM_S[speedLevel].label}</span>
            </button>
          </div>
        )}
        <span className="hidden border-l border-subtle/50 pl-2.5 text-xs text-ink lg:inline">
          點地板滑移 · 拖曳環顧 · 滾輪縮放 · WASD
        </span>
      </div>
    </div>

    {/* Snapshot & AI Render Dialog */}
    {capture && <div role="dialog" aria-label="室內視角" className="pointer-events-auto absolute inset-0 overflow-auto bg-canvas/95 p-4" onClick={() => setExportMenuOpen(false)}>
      <div className="mx-auto flex min-h-full max-w-4xl flex-col items-center justify-center gap-3 text-xs" onClick={e => e.stopPropagation()}>
        <div className="relative">
          <img
            className="max-h-[50vh] max-w-full rounded-xl border border-line object-contain shadow-2xl"
            src={result && !showOriginal ? result : capture}
            alt={result && !showOriginal ? 'AI 寫實化示意圖' : '本機 3D 視角'}
          />
          {result && (
            <span className="absolute left-3 top-3 rounded-md bg-black/75 px-2 py-1 text-[11px] font-bold text-white backdrop-blur">
              {showOriginal ? '原始 3D 幾何視角' : 'AI 寫實化渲染'}
            </span>
          )}
        </div>
        <p className="text-center text-body">
          {result
            ? 'AI 示意圖可能微調細節，結構尺寸請以 3D 配置為準。'
            : `本機 3D 截圖（${LIGHTING_PRESETS[lightingPreset].label} · ${fovToFocalMm(fovDeg)}mm）。點擊「AI 寫實化」會傳送此視角給 Google 生成真實質感圖。`}
        </p>
        {!result && realScenes.length > 0 && (
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-panel/80 px-3 py-2 text-ink">
            <input
              type="checkbox"
              checked={useRealScenes}
              onChange={(e) => setUseRealScenes(e.target.checked)}
              className="accent-indigo-500"
            />
            一併參考已上傳的實景照（最多 2 張）材質與採光
          </label>
        )}
        {!hasAI() && <p className="text-muted">需要 AI 時，請先到「AI 設定」填寫金鑰。</p>}
        {error && <p role="alert" className="text-amber-200 light:text-amber-900">{error}</p>}
        <div className="flex flex-wrap items-center justify-center gap-2">
          {result ? (
            <>
              {onSaveCapture && (
                <button
                  type="button"
                  disabled={savedToGallery}
                  onClick={() => {
                    onSaveCapture(result, DESIGN_STYLE_LABELS[style], capture);
                    setSavedToGallery(true);
                  }}
                  className="rounded-xl bg-primary px-3.5 py-2 font-bold text-on-primary shadow-lg hover:bg-primary-hover disabled:opacity-60"
                >
                  <Save className="mr-1 inline" size={14} />{savedToGallery ? '已存至設計版本' : '存為設計版本'}
                </button>
              )}
              <button type="button" className={button} onClick={() => setShowOriginal(prev => !prev)}>
                <Columns2 className="mr-1 inline" size={14} />{showOriginal ? '看 AI 寫實圖' : '對照 3D 原圖'}
              </button>
              <a className={button} href={result} download="roomwise-ai.png"><Download className="mr-1 inline" size={14} />下載 AI 圖</a>
            </>
          ) : (
            <button className="rounded-xl bg-primary px-4 py-2 font-bold text-on-primary shadow-lg hover:bg-primary-hover disabled:opacity-50" disabled={busy || !hasAI()} onClick={generate}>
              {busy ? '生成中…' : 'AI 寫實化'}
            </button>
          )}
          <div className="relative">
            <button
              type="button"
              className={button}
              onClick={() => setExportMenuOpen((open) => !open)}
              aria-expanded={exportMenuOpen}
            >
              <Download className="mr-1 inline" size={14} />
              匯出素材
              <ChevronDown className="ml-1 inline" size={13} />
            </button>
            {exportMenuOpen && (
              <div className="absolute bottom-full right-0 z-30 mb-2 w-64 rounded-xl border border-edge bg-panel/95 p-1.5 text-left shadow-2xl backdrop-blur-md">
                <a
                  href={capture}
                  download="roomwise-view.jpg"
                  onClick={() => setExportMenuOpen(false)}
                  className="flex items-start gap-2 rounded-lg px-2.5 py-2 hover:bg-control"
                >
                  <Download size={14} className="mt-0.5 flex-shrink-0 text-body" />
                  <div>
                    <div className="font-bold text-ink">3D 視角原圖 (.jpg)</div>
                    <div className="text-xs text-muted">保留精準空間比例的幾何視角</div>
                  </div>
                </a>
                {depthCapture && (
                  <a
                    href={depthCapture}
                    download="roomwise-depth.png"
                    onClick={() => setExportMenuOpen(false)}
                    className="flex items-start gap-2 rounded-lg px-2.5 py-2 hover:bg-control"
                  >
                    <Layers size={14} className="mt-0.5 flex-shrink-0 text-sky-300 light:text-sky-900" />
                    <div>
                      <div className="font-bold text-ink">深度圖 Depth Map (.png)</div>
                      <div className="text-xs text-muted">可用於 ControlNet Depth / ComfyUI 鎖定結構</div>
                    </div>
                  </a>
                )}
                {capturePoseJson && (
                  <button
                    type="button"
                    onClick={() => {
                      downloadPoseJson();
                      setExportMenuOpen(false);
                    }}
                    className="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-control"
                  >
                    <Camera size={14} className="mt-0.5 flex-shrink-0 text-indigo-300 light:text-indigo-900" />
                    <div>
                      <div className="font-bold text-ink">相機位姿 JSON</div>
                      <div className="text-xs text-muted">Nerfstudio / 3DGS 相容內外參</div>
                    </div>
                  </button>
                )}
              </div>
            )}
          </div>
          <button className={button} disabled={busy} onClick={() => { paused.current = false; setCapture(''); setExportMenuOpen(false); }}>返回漫遊</button>
        </div>
      </div>
    </div>}
  </div>;
}
