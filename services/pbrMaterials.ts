import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { DesignStyle, EmptySpaceLayout } from '../types';

export type SceneLightingPreset = 'daylight' | 'warm' | 'evening';
export type FloorFinishPreset = 'oak' | 'parquet_square' | 'ash' | 'herringbone' | 'walnut' | 'terrazzo' | 'marble';
export type WallFinishPreset = 'warm_white' | 'wabi_beige' | 'sage_green' | 'slate_gray';
export type CabinetFinishPreset = 'style' | 'cream_white' | 'nordic_oak' | 'sage_green' | 'charcoal';
export type RenderQualityPreset = 'high' | 'standard';

export interface SceneMaterialPrefs {
  furnitureStyle?: DesignStyle;
  lightingPreset: SceneLightingPreset;
  floorFinish: FloorFinishPreset;
  roomFloorFinishes: Record<string, FloorFinishPreset>;
  wallFinish: WallFinishPreset;
  roomWallFinishes?: Record<string, WallFinishPreset>;
  cabinetFinish: CabinetFinishPreset;
  renderQuality?: RenderQualityPreset;
}

export const detectDefaultRenderQuality = (): RenderQualityPreset => {
  if (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 768) {
    return 'standard';
  }
  return 'high';
};

export const DEFAULT_SCENE_PREFS: SceneMaterialPrefs = {
  lightingPreset: 'daylight',
  floorFinish: 'oak',
  roomFloorFinishes: {},
  wallFinish: 'warm_white',
  roomWallFinishes: {},
  cabinetFinish: 'style',
  renderQuality: detectDefaultRenderQuality(),
};

export interface CabinetFinishConfig {
  id: CabinetFinishPreset;
  label: string;
  colorHex: number;
  swatchHex: string;
  isWood: boolean;
  roughness: number;
}

export const CABINET_FINISH_PRESETS: Record<CabinetFinishPreset, CabinetFinishConfig> = {
  style: {
    id: 'style',
    label: '跟隨風格',
    colorHex: 0xc9a378,
    swatchHex: 'linear-gradient(135deg, #d2b38c 50%, #ede9e1 50%)',
    isWood: true,
    roughness: 0.54,
  },
  cream_white: {
    id: 'cream_white',
    label: '奶油霧白',
    colorHex: 0xf1ede5,
    swatchHex: '#f1ede5',
    isWood: false,
    roughness: 0.42,
  },
  nordic_oak: {
    id: 'nordic_oak',
    label: '北歐淺橡',
    colorHex: 0xd2b38c,
    swatchHex: '#d2b38c',
    isWood: true,
    roughness: 0.56,
  },
  sage_green: {
    id: 'sage_green',
    label: '鼠尾草綠',
    colorHex: 0x7d8f7e,
    swatchHex: '#7d8f7e',
    isWood: false,
    roughness: 0.48,
  },
  charcoal: {
    id: 'charcoal',
    label: '深岩灰霧',
    colorHex: 0x3c4148,
    swatchHex: '#3c4148',
    isWood: false,
    roughness: 0.46,
  },
};

/**
 * Resolves a room's effective floor finish:
 * 1) explicit per-room user override, 2) wet-zone waterproof tile default for Bathrooms,
 * 3) whole-home default floor finish.
 */
export function resolveRoomFloorFinish(
  roomId: string,
  roomType: string | undefined,
  wholeFloor: FloorFinishPreset,
  roomOverrides: Record<string, FloorFinishPreset> = {},
): FloorFinishPreset {
  const override = roomOverrides[roomId];
  if (override && Object.hasOwn(FLOOR_FINISH_PRESETS, override)) return override;
  if (roomType === 'Bathroom' || roomType === 'laundry') return 'terrazzo';
  return wholeFloor;
}

/**
 * Resolves a room's effective wall paint finish (explicit per-room override or whole-home default).
 */
export function resolveRoomWallFinish(
  roomId: string,
  wholeWall: WallFinishPreset,
  roomOverrides: Record<string, WallFinishPreset> = {},
): WallFinishPreset {
  const override = roomOverrides[roomId];
  if (override && Object.hasOwn(WALL_FINISH_PRESETS, override)) return override;
  return wholeWall;
}

export interface WallFinishConfig {
  id: WallFinishPreset;
  label: string;
  colorHex: number;
  swatchHex: string;
}

export const WALL_FINISH_PRESETS: Record<WallFinishPreset, WallFinishConfig> = {
  warm_white: {
    id: 'warm_white',
    label: '極簡暖白',
    colorHex: 0xede9e1,
    swatchHex: '#ede9e1',
  },
  wabi_beige: {
    id: 'wabi_beige',
    label: '侘寂米褐',
    colorHex: 0xd8c8b0,
    swatchHex: '#d8c8b0',
  },
  sage_green: {
    id: 'sage_green',
    label: '鼠尾草綠',
    colorHex: 0x9aa48c,
    swatchHex: '#9aa48c',
  },
  slate_gray: {
    id: 'slate_gray',
    label: '岩石灰調',
    colorHex: 0x5c6470,
    swatchHex: '#5c6470',
  },
};

export interface LightingPresetConfig {
  id: SceneLightingPreset;
  label: string;
  backgroundOrbit: number;
  backgroundWalk: number;
  exposure: number;
  ambientColor: number;
  ambientOrbit: number;
  ambientWalk: number;
  hemiSky: number;
  hemiGround: number;
  hemiOrbit: number;
  hemiWalk: number;
  keyColor: number;
  keyIntensity: number;
  keyAngle: [number, number, number];
  rimColor: number;
  rimIntensity: number;
  interiorLampColor: number;
  interiorLampIntensity: number;
}

export const LIGHTING_PRESETS: Record<SceneLightingPreset, LightingPresetConfig> = {
  daylight: {
    id: 'daylight',
    label: '自然日光',
    backgroundOrbit: 0x0e1015,
    backgroundWalk: 0xd9e8f5,
    exposure: 1.06,
    ambientColor: 0xf4f6fb,
    ambientOrbit: 0.24,
    ambientWalk: 0.36,
    hemiSky: 0xe6f0ff,
    hemiGround: 0x4b3f33,
    hemiOrbit: 0.68,
    hemiWalk: 0.85,
    keyColor: 0xfff8ec,
    keyIntensity: 2.15,
    keyAngle: [0.55, 1.15, 0.72],
    rimColor: 0xcfe2ff,
    rimIntensity: 0.45,
    interiorLampColor: 0xffe4bc,
    interiorLampIntensity: 0.42,
  },
  warm: {
    id: 'warm',
    label: '暖陽午後',
    backgroundOrbit: 0x120f0d,
    backgroundWalk: 0xf2dfd0,
    exposure: 1.04,
    ambientColor: 0xfff0dc,
    ambientOrbit: 0.22,
    ambientWalk: 0.34,
    hemiSky: 0xffe6c7,
    hemiGround: 0x523e2d,
    hemiOrbit: 0.62,
    hemiWalk: 0.78,
    keyColor: 0xffd5a1,
    keyIntensity: 2.25,
    keyAngle: [0.85, 0.78, 0.62],
    rimColor: 0xdce4f5,
    rimIntensity: 0.38,
    interiorLampColor: 0xffcf91,
    interiorLampIntensity: 0.75,
  },
  evening: {
    id: 'evening',
    label: '夜間氛圍',
    backgroundOrbit: 0x080a10,
    backgroundWalk: 0x1a2233,
    exposure: 1.02,
    ambientColor: 0x9fb2d8,
    ambientOrbit: 0.16,
    ambientWalk: 0.24,
    hemiSky: 0x6277a3,
    hemiGround: 0x3b2c20,
    hemiOrbit: 0.36,
    hemiWalk: 0.46,
    keyColor: 0x9bb8eb,
    keyIntensity: 0.65,
    keyAngle: [-0.5, 1.1, -0.45],
    rimColor: 0xffc88a,
    rimIntensity: 0.55,
    interiorLampColor: 0xffc478,
    interiorLampIntensity: 1.85,
  },
};

export interface FloorFinishConfig {
  id: FloorFinishPreset;
  label: string;
  baseHex: string;
  plankShades: string[];
  groutHex: string;
  roughness: number;
  metalness: number;
  tileMeters: number;
  kind: 'wood' | 'parquet_square' | 'herringbone' | 'terrazzo' | 'marble';
}

export const FLOOR_FINISH_PRESETS: Record<FloorFinishPreset, FloorFinishConfig> = {
  oak: {
    id: 'oak',
    label: '寬版淺橡木',
    baseHex: '#d2bc9e',
    plankShades: ['#dac7ac', '#d0ba9c', '#dfd0b8', '#c8b08f', '#d5c1a4'],
    groutHex: '#a38d72',
    roughness: 0.66,
    metalness: 0.02,
    tileMeters: 1.56,
    kind: 'wood',
  },
  parquet_square: {
    id: 'parquet_square',
    label: '田字拼橡木',
    baseHex: '#c8a982',
    plankShades: ['#d2b58f', '#c6a780', '#d8bd99', '#bc9c74', '#ceaf89', '#c1a27a'],
    groutHex: '#7e6244',
    roughness: 0.56,
    metalness: 0.03,
    tileMeters: 1.28,
    kind: 'parquet_square',
  },
  ash: {
    id: 'ash',
    label: '淺白栓木',
    baseHex: '#dfd5c6',
    plankShades: ['#e5dccf', '#dcd2c2', '#d3c8b7', '#e8e0d4', '#d8cebe'],
    groutHex: '#aea08d',
    roughness: 0.68,
    metalness: 0.02,
    tileMeters: 1.6,
    kind: 'wood',
  },
  herringbone: {
    id: 'herringbone',
    label: '橡木人字拼',
    baseHex: '#c7a47d',
    plankShades: ['#d4b48c', '#c7a47b', '#dbbda0', '#bc976d', '#cfb088', '#c19c73'],
    groutHex: '#7d5f41',
    roughness: 0.54,
    metalness: 0.03,
    tileMeters: 1.45,
    kind: 'herringbone',
  },
  walnut: {
    id: 'walnut',
    label: '深胡桃木',
    baseHex: '#644630',
    plankShades: ['#6f4f37', '#61432d', '#543925', '#76553d', '#5b3e29'],
    groutHex: '#2e1e12',
    roughness: 0.46,
    metalness: 0.06,
    tileMeters: 1.65,
    kind: 'wood',
  },
  terrazzo: {
    id: 'terrazzo',
    label: '微水泥磚',
    baseHex: '#cbc6bd',
    plankShades: ['#d2cdc4', '#c7c2b9', '#beb9b0'],
    groutHex: '#948f87',
    roughness: 0.52,
    metalness: 0.05,
    tileMeters: 1.2,
    kind: 'terrazzo',
  },
  marble: {
    id: 'marble',
    label: '爵士白石',
    baseHex: '#eae8e4',
    plankShades: ['#efedea', '#e6e4e0', '#eceae6'],
    groutHex: '#bdbab4',
    roughness: 0.22,
    metalness: 0.08,
    tileMeters: 1.4,
    kind: 'marble',
  },
};

export interface ShadowCameraConfig {
  centerX: number;
  centerZ: number;
  halfExtent: number;
  position: [number, number, number];
  near: number;
  far: number;
}

/**
 * Computes tight directional shadow camera bounds tailored to an arbitrary floor plan
 * so shadows stay crisp and are never clipped by Three.js's default ±5m frustum.
 */
export function computeShadowCameraConfig(
  bounds: EmptySpaceLayout['bounds'],
  heightCm: number,
  angle: [number, number, number] = [0.55, 1.15, 0.72],
): ShadowCameraConfig {
  const centerX = (bounds.minX + bounds.maxX) / 200;
  const centerZ = (bounds.minY + bounds.maxY) / 200;
  const widthM = Math.max(2, (bounds.maxX - bounds.minX) / 100);
  const depthM = Math.max(2, (bounds.maxY - bounds.minY) / 100);
  const heightM = Math.max(2, heightCm / 100);
  const radius = Math.max(3, Math.hypot(widthM, depthM, heightM) * 0.62);
  const halfExtent = radius * 1.15;
  const distance = radius * 2.4;
  const dirLen = Math.max(1e-4, Math.hypot(angle[0], angle[1], angle[2]));

  return {
    centerX,
    centerZ,
    halfExtent,
    position: [
      centerX + (angle[0] / dirLen) * distance,
      (angle[1] / dirLen) * distance,
      centerZ + (angle[2] / dirLen) * distance,
    ],
    near: Math.max(0.2, distance - radius * 2.1),
    far: distance + radius * 2.4,
  };
}

/**
 * Export-friendly NeRF / 3DGS camera pose (Nerfstudio / OpenGL right-handed convention)
 * derived from the current Walkthrough observer pose in centimetres.
 */
export function buildNeuralCameraPose(pose: {
  xCm: number;
  yCm: number;
  zCm: number;
  yawRad: number;
  pitchRad: number;
  fovDeg: number;
  widthPx: number;
  heightPx: number;
}) {
  const euler = new THREE.Euler(pose.pitchRad, pose.yawRad, 0, 'YXZ');
  const mat = new THREE.Matrix4().makeRotationFromEuler(euler);
  mat.setPosition(pose.xCm / 100, pose.yCm / 100, pose.zCm / 100);
  const e = mat.elements;
  const transformMatrix = [
    [Number(e[0].toFixed(6)), Number(e[4].toFixed(6)), Number(e[8].toFixed(6)), Number(e[12].toFixed(6))],
    [Number(e[1].toFixed(6)), Number(e[5].toFixed(6)), Number(e[9].toFixed(6)), Number(e[13].toFixed(6))],
    [Number(e[2].toFixed(6)), Number(e[6].toFixed(6)), Number(e[10].toFixed(6)), Number(e[14].toFixed(6))],
    [0, 0, 0, 1],
  ];
  const flY = pose.heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(pose.fovDeg / 2)));
  return {
    fl_x: Number(flY.toFixed(2)),
    fl_y: Number(flY.toFixed(2)),
    cx: Number((pose.widthPx / 2).toFixed(2)),
    cy: Number((pose.heightPx / 2).toFixed(2)),
    w: pose.widthPx,
    h: pose.heightPx,
    transform_matrix: transformMatrix,
  };
}

/**
 * Enables Khronos PBR Neutral tone mapping, soft PCF shadows, and an architectural Scandinavian
 * studio-interior PMREM IBL (skylight + window softboxes + warm oak bounce) so metals,
 * glass, wood, and fabrics render with true-to-life material colors instead of gray washout.
 */
export function applyPhotorealisticRenderer(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  exposure = 1.06,
): () => void {
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = exposure;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const roomEnv = new RoomEnvironment();

  // Augment RoomEnvironment with warm Scandinavian studio softboxes & wood floor bounce
  const softboxMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.34, 2.22) });
  const skyPanel = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 7.5), softboxMat);
  skyPanel.position.set(0, 4.8, 0);
  skyPanel.rotation.x = Math.PI / 2;
  roomEnv.add(skyPanel);

  const windowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.65, 2.6, 2.5) });
  const northWindow = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 3.2), windowMat);
  northWindow.position.set(0, 2.2, -5.8);
  roomEnv.add(northWindow);

  const bounceMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.58, 0.48, 0.36) });
  const warmFloor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), bounceMat);
  warmFloor.position.set(0, -0.2, 0);
  warmFloor.rotation.x = -Math.PI / 2;
  roomEnv.add(warmFloor);

  const envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
  scene.environment = envRenderTarget.texture;
  if ('environmentIntensity' in scene) {
    (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 0.84;
  }

  skyPanel.geometry.dispose();
  northWindow.geometry.dispose();
  warmFloor.geometry.dispose();
  softboxMat.dispose();
  windowMat.dispose();
  bounceMat.dispose();
  roomEnv.dispose();
  pmrem.dispose();

  return () => {
    if (scene.environment === envRenderTarget.texture) {
      scene.environment = null;
    }
    envRenderTarget.dispose();
  };
}

const seeded01 = (seed: number): number => {
  const v = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};

const toHex = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

const sharedTextureCache = new Map<string, THREE.CanvasTexture>();

function getOrCreateCanvasTexture(
  key: string,
  size: number,
  colorSpace: THREE.ColorSpace,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const cached = sharedTextureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  draw(ctx, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  texture.userData = { isSharedTexture: true };
  texture.needsUpdate = true;
  sharedTextureCache.set(key, texture);
  return texture;
}

/**
 * Safely disposes a Three.js material and its unique textures while preserving
 * shared procedural textures stored in `sharedTextureCache` (preventing WebGL
 * use-after-dispose crashes and black surfaces on finish switches or rebuilds).
 */
export function disposeMaterialSafely(material: THREE.Material | null | undefined): void {
  if (!material) return;
  for (const value of Object.values(material)) {
    if (value instanceof THREE.Texture && !value.userData?.isSharedTexture) {
      value.dispose();
    }
  }
  material.dispose();
}

export function createFloorMaterial(
  presetId: FloorFinishPreset,
  isShapeGeometry: boolean,
  widthM: number,
  depthM: number,
): THREE.MeshStandardMaterial {
  const preset = FLOOR_FINISH_PRESETS[presetId];
  const colorMap = getOrCreateCanvasTexture(`floor:color:${preset.id}`, 512, THREE.SRGBColorSpace, (ctx, size) => {
    ctx.fillStyle = preset.groutHex;
    ctx.fillRect(0, 0, size, size);

    if (preset.kind === 'wood') {
      // Wide-plank Scandinavian timber (6 broad boards per tile, subtle matte micro-bevels)
      const rows = 6;
      const rowH = size / rows;
      for (let row = 0; row < rows; row++) {
        const y = row * rowH;
        const offset = ((row * 193) % size) - size;
        for (let x = offset; x < size; x += 256) {
          const plankW = 256;
          const idx = Math.floor(seeded01(row * 17 + x * 0.13) * preset.plankShades.length);
          ctx.fillStyle = preset.plankShades[idx % preset.plankShades.length];
          ctx.fillRect(x + 1.1, y + 1.1, plankW - 2.2, rowH - 2.2);

          const grad = ctx.createLinearGradient(x, y, x, y + rowH);
          grad.addColorStop(0, 'rgba(255,252,246,0.06)');
          grad.addColorStop(0.5, 'rgba(0,0,0,0)');
          grad.addColorStop(1, 'rgba(42,28,14,0.06)');
          ctx.fillStyle = grad;
          ctx.fillRect(x + 1.1, y + 1.1, plankW - 2.2, rowH - 2.2);

          ctx.lineWidth = 1;
          for (let g = 0; g < 7; g++) {
            const gy = y + 6 + (g / 7) * (rowH - 12);
            ctx.strokeStyle = g % 2 === 0 ? 'rgba(78,52,26,0.075)' : 'rgba(255,250,240,0.06)';
            ctx.beginPath();
            for (let gx = x + 2; gx <= x + plankW - 2; gx += 16) {
              const wave = Math.sin(gx * 0.038 + row * 1.9 + g) * 2.4;
              if (gx === x + 2) ctx.moveTo(gx, gy + wave);
              else ctx.lineTo(gx, gy + wave);
            }
            ctx.stroke();
          }
        }
      }
    } else if (preset.kind === 'parquet_square') {
      // Classic Scandinavian square mosaic oak parquet (田字拼):
      // 4x4 square tiles per 512px texture, each tile holds 5 parallel oak slats alternating 90 deg.
      const tiles = 4;
      const tileSize = size / tiles; // 128 px
      const slats = 5;
      const slatW = tileSize / slats;
      for (let ty = 0; ty < tiles; ty++) {
        for (let tx = 0; tx < tiles; tx++) {
          const x0 = tx * tileSize;
          const y0 = ty * tileSize;
          const horizontal = ((tx + ty) & 1) === 0;

          for (let s = 0; s < slats; s++) {
            const seed = ty * 41 + tx * 17 + s * 7;
            const shadeIdx = Math.floor(seeded01(seed * 11.3 + 2.7) * preset.plankShades.length);
            ctx.fillStyle = preset.plankShades[shadeIdx % preset.plankShades.length];

            if (horizontal) {
              const sy = y0 + s * slatW;
              ctx.fillRect(x0 + 1.4, sy + 1.0, tileSize - 2.8, slatW - 2.0);
              const grad = ctx.createLinearGradient(x0, sy, x0, sy + slatW);
              grad.addColorStop(0, 'rgba(255,250,242,0.10)');
              grad.addColorStop(0.5, 'rgba(0,0,0,0)');
              grad.addColorStop(1, 'rgba(56,36,18,0.11)');
              ctx.fillStyle = grad;
              ctx.fillRect(x0 + 1.4, sy + 1.0, tileSize - 2.8, slatW - 2.0);

              ctx.lineWidth = 0.85;
              for (let g = 0; g < 3; g++) {
                const gy = sy + 4 + (g / 2.6) * (slatW - 8);
                ctx.strokeStyle = g % 2 === 0 ? 'rgba(72,46,22,0.11)' : 'rgba(255,248,236,0.08)';
                ctx.beginPath();
                for (let gx = x0 + 2; gx <= x0 + tileSize - 2; gx += 12) {
                  const wave = Math.sin(gx * 0.06 + seed + g) * 1.2;
                  if (gx === x0 + 2) ctx.moveTo(gx, gy + wave);
                  else ctx.lineTo(gx, gy + wave);
                }
                ctx.stroke();
              }
            } else {
              const sx = x0 + s * slatW;
              ctx.fillRect(sx + 1.0, y0 + 1.4, slatW - 2.0, tileSize - 2.8);
              const grad = ctx.createLinearGradient(sx, y0, sx + slatW, y0);
              grad.addColorStop(0, 'rgba(255,250,242,0.10)');
              grad.addColorStop(0.5, 'rgba(0,0,0,0)');
              grad.addColorStop(1, 'rgba(56,36,18,0.11)');
              ctx.fillStyle = grad;
              ctx.fillRect(sx + 1.0, y0 + 1.4, slatW - 2.0, tileSize - 2.8);

              ctx.lineWidth = 0.85;
              for (let g = 0; g < 3; g++) {
                const gx = sx + 4 + (g / 2.6) * (slatW - 8);
                ctx.strokeStyle = g % 2 === 0 ? 'rgba(72,46,22,0.11)' : 'rgba(255,248,236,0.08)';
                ctx.beginPath();
                for (let gy = y0 + 2; gy <= y0 + tileSize - 2; gy += 12) {
                  const wave = Math.sin(gy * 0.06 + seed + g) * 1.2;
                  if (gy === y0 + 2) ctx.moveTo(gx + wave, gy);
                  else ctx.lineTo(gx + wave, gy);
                }
                ctx.stroke();
              }
            }
          }

          // Subtle architectural border framing each square parquet tile
          ctx.strokeStyle = 'rgba(66,44,22,0.32)';
          ctx.lineWidth = 1.4;
          ctx.strokeRect(x0 + 0.9, y0 + 0.9, tileSize - 1.8, tileSize - 1.8);
        }
      }
    } else if (preset.kind === 'herringbone') {
      // Seamless 45-degree Scandinavian oak herringbone parquet (1:4 plank proportion).
      // In rotated (u, v) canvas space: period along u is `unit` (64 px, 8x in 512),
      // period along v is `ratio * unit` (256 px, 2x in 512).
      const ratio = 4;
      const unit = size / 8; // 64 px
      const plankW = (unit / 2) * Math.SQRT2;
      const plankL = plankW * ratio;
      const gap = 1.3;

      const drawOakPlank = (
        u0: number,
        v0: number,
        angle: number,
        yOffset: number,
        seed: number,
      ) => {
        ctx.save();
        ctx.translate(u0, v0);
        ctx.rotate(angle);

        const shadeIdx = Math.floor(seeded01(seed * 13.7 + 3.1) * preset.plankShades.length);
        ctx.fillStyle = preset.plankShades[shadeIdx % preset.plankShades.length];
        ctx.fillRect(gap, yOffset + gap, plankL - gap * 2, plankW - gap * 2);

        // Soft bevel shading across plank width
        const grad = ctx.createLinearGradient(0, yOffset, 0, yOffset + plankW);
        grad.addColorStop(0, 'rgba(255,250,242,0.12)');
        grad.addColorStop(0.5, 'rgba(0,0,0,0)');
        grad.addColorStop(1, 'rgba(56,36,18,0.14)');
        ctx.fillStyle = grad;
        ctx.fillRect(gap, yOffset + gap, plankL - gap * 2, plankW - gap * 2);

        // Natural oak wood grain streaks running lengthwise along each plank
        ctx.lineWidth = 0.9;
        for (let g = 0; g < 5; g++) {
          const gy = yOffset + 5 + (g / 4.5) * (plankW - 10);
          ctx.strokeStyle = g % 2 === 0 ? 'rgba(72,46,22,0.13)' : 'rgba(255,248,236,0.09)';
          ctx.beginPath();
          for (let gx = gap + 1; gx <= plankL - gap - 1; gx += 14) {
            const wave = Math.sin(gx * 0.055 + seed * 2.3 + g * 1.4) * 1.6;
            if (gx === gap + 1) ctx.moveTo(gx, gy + wave);
            else ctx.lineTo(gx, gy + wave);
          }
          ctx.stroke();
        }

        // Crisp parquet micro-bevel seam
        ctx.strokeStyle = 'rgba(66,44,22,0.28)';
        ctx.lineWidth = 1.1;
        ctx.strokeRect(gap, yOffset + gap, plankL - gap * 2, plankW - gap * 2);
        ctx.restore();
      };

      const halfU = unit / 2;
      for (let m = -2; m <= 3; m++) {
        for (let k = -4; k <= 12; k++) {
          const modM = ((m % 2) + 2) % 2;
          const modK = ((k % 8) + 8) % 8;

          // +45 deg oak plank H(m, k)
          const hx = k + ratio * m;
          const hy = k - ratio * m;
          const hu = (hx + hy) * halfU;
          const hv = (hx - hy) * halfU;
          drawOakPlank(hu, hv, Math.PI / 4, -plankW, modM * 31 + modK * 7 + 1);

          // -45 deg oak plank V(m, k)
          const vx = k + ratio * m;
          const vy = k + 1 - ratio * m;
          const vu = (vx + vy) * halfU;
          const vv = (vx - vy) * halfU;
          drawOakPlank(vu, vv, -Math.PI / 4, 0, modM * 31 + modK * 7 + 19);
        }
      }
    } else if (preset.kind === 'marble') {
      const tiles = 2;
      const tileSize = size / tiles;
      for (let ty = 0; ty < tiles; ty++) {
        for (let tx = 0; tx < tiles; tx++) {
          const x = tx * tileSize;
          const y = ty * tileSize;
          ctx.fillStyle = preset.plankShades[(tx + ty) % preset.plankShades.length];
          ctx.fillRect(x + 1.5, y + 1.5, tileSize - 3, tileSize - 3);
        }
      }
      // Subtle diagonal marble veining
      for (let v = 0; v < 14; v++) {
        ctx.strokeStyle = v % 3 === 0 ? 'rgba(130,136,146,0.18)' : 'rgba(165,160,152,0.12)';
        ctx.lineWidth = 0.8 + seeded01(v * 7.3) * 2.4;
        ctx.beginPath();
        const startY = seeded01(v * 11.7) * size;
        for (let x = 0; x <= size; x += 24) {
          const y = (startY + x * 0.55 + Math.sin(x * 0.025 + v * 2.1) * 18) % size;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    } else {
      const tiles = 2;
      const tileSize = size / tiles;
      for (let ty = 0; ty < tiles; ty++) {
        for (let tx = 0; tx < tiles; tx++) {
          const x = tx * tileSize;
          const y = ty * tileSize;
          ctx.fillStyle = preset.plankShades[(tx + ty) % preset.plankShades.length];
          ctx.fillRect(x + 2, y + 2, tileSize - 4, tileSize - 4);
          const wash = ctx.createRadialGradient(
            x + tileSize * 0.45,
            y + tileSize * 0.45,
            8,
            x + tileSize * 0.5,
            y + tileSize * 0.5,
            tileSize * 0.72,
          );
          wash.addColorStop(0, 'rgba(255,255,255,0.08)');
          wash.addColorStop(1, 'rgba(0,0,0,0.06)');
          ctx.fillStyle = wash;
          ctx.fillRect(x + 2, y + 2, tileSize - 4, tileSize - 4);
        }
      }
      for (let i = 0; i < 420; i++) {
        const cx = seeded01(i * 3.17) * size;
        const cy = seeded01(i * 7.31 + 11) * size;
        const r = 0.7 + seeded01(i * 13.7 + 5) * 2.1;
        ctx.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(70,66,60,0.14)';
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });

  // Clone lightweight texture handle only for per-floor UV repeat while sharing underlying canvas image.
  const clonedMap = colorMap ? colorMap.clone() : null;
  if (clonedMap) {
    clonedMap.needsUpdate = true;
    const rx = isShapeGeometry ? 1 / preset.tileMeters : Math.max(1, widthM / preset.tileMeters);
    const ry = isShapeGeometry ? 1 / preset.tileMeters : Math.max(1, depthM / preset.tileMeters);
    clonedMap.repeat.set(rx, ry);
  }

  return new THREE.MeshStandardMaterial({
    color: clonedMap ? 0xffffff : new THREE.Color(preset.baseHex),
    map: clonedMap,
    bumpMap: clonedMap,
    bumpScale: preset.kind === 'wood' || preset.kind === 'parquet_square' || preset.kind === 'herringbone' ? 0.012 : 0.007,
    roughness: preset.roughness,
    metalness: preset.metalness,
    envMapIntensity: preset.kind === 'marble' ? 0.95 : 0.75,
  });
}

export function createPlasterWallMaterial(colorHex = 0xede9e1): THREE.MeshStandardMaterial {
  // Neutral white plaster grain map so material.color can be live-tinted to any wall color at zero cost.
  const map = getOrCreateCanvasTexture('wall:plaster:neutral', 256, THREE.SRGBColorSpace, (ctx, size) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 900; i++) {
      const x = seeded01(i * 5.71) * size;
      const y = seeded01(i * 9.13 + 3) * size;
      const w = 0.5 + seeded01(i * 2.3) * 0.8;
      const h = 1 + seeded01(i * 4.1) * 3;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(30,26,22,0.022)';
      ctx.fillRect(x, y, w, h);
    }
  });
  return new THREE.MeshStandardMaterial({
    color: colorHex,
    map,
    bumpMap: map,
    bumpScale: 0.005,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.45,
  });
}

function sampleSurfaceHeight(kind: 'wood' | 'fabric' | 'leather', x: number, y: number, size: number): number {
  const u = (x * 2 * Math.PI) / size;
  const v = (y * 2 * Math.PI) / size;
  const noise = seeded01(y * size + x) - 0.5;
  if (kind === 'wood') {
    const warp = v + 0.045 * Math.sin(u + 3 * v) + 0.013 * Math.sin(3 * u - 4 * v);
    const latewood = Math.pow(0.5 + 0.5 * Math.sin(32 * warp + 2 * Math.sin(5 * warp)), 4);
    return 0.72 + 0.08 * Math.sin(warp * 6) - 0.34 * latewood + 0.08 * noise;
  }
  if (kind === 'leather') {
    const pebble = Math.sin(24 * u + Math.sin(18 * v)) * Math.cos(24 * v + Math.cos(16 * u));
    const fine = Math.sin(48 * u + 32 * v) * 0.45;
    return 0.62 + 0.19 * pebble + 0.09 * fine + 0.10 * noise;
  }
  // Crisp woven linen / bouclé warp & weft threads with subtle organic slub
  const warpThread = Math.sin(56 * u) * (0.65 + 0.35 * Math.sin(28 * v));
  const weftThread = Math.sin(56 * v) * (0.65 + 0.35 * Math.cos(28 * u));
  const slub = Math.sin(8 * u + Math.sin(6 * v)) * 0.08;
  return 0.64 + 0.14 * (warpThread + weftThread) * 0.5 + slub + 0.14 * noise;
}

// Shared neutral albedo maps keep the same grain, weave, and leather pebble when the palette changes.
// All patterns repeat seamlessly at the edges and are deterministic across sessions.
export function furnitureSurface(kind: 'wood' | 'fabric' | 'leather') {
  return getOrCreateCanvasTexture(`surface:${kind}:v2`, 256, THREE.SRGBColorSpace, (ctx, size) => {
    const image = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const h = sampleSurfaceHeight(kind, x, y, size);
        const shade = Math.max(168, Math.min(255, Math.round(188 + h * 72)));
        const i = (y * size + x) * 4;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = shade;
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  });
}

// Tileable 256px RGB tangent-space normal maps aligned with `furnitureSurface(kind)` so linen threads,
// pebbled leather, and oak grain catch directional & IBL specular light cleanly in WebGL.
export function furnitureNormalMap(kind: 'wood' | 'fabric' | 'leather') {
  return getOrCreateCanvasTexture(`normal:${kind}:v2`, 256, THREE.NoColorSpace, (ctx, size) => {
    const heights = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        heights[y * size + x] = sampleSurfaceHeight(kind, x, y, size);
      }
    }
    const strength = kind === 'fabric' ? 2.4 : kind === 'leather' ? 2.1 : 1.5;
    const image = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;
        const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
        const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
        const nz = 1.0;
        const invLen = 1.0 / Math.hypot(dx, dy, nz);
        const i = (y * size + x) * 4;
        image.data[i] = Math.max(0, Math.min(255, Math.round((-dx * invLen * 0.5 + 0.5) * 255)));
        image.data[i + 1] = Math.max(0, Math.min(255, Math.round((-dy * invLen * 0.5 + 0.5) * 255)));
        image.data[i + 2] = Math.max(0, Math.min(255, Math.round((nz * invLen * 0.5 + 0.5) * 255)));
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  });
}

export interface FurnitureFinishOption {
  id: import('../types').FurnitureFinishPreset;
  category: 'upholstery' | 'casework';
  label: string;
  materialTag: string;
  colorHex: number;
  swatchHex: string;
  surface: 'fabric' | 'leather' | 'wood' | 'matte';
  roughness: number;
}

export const FURNITURE_FINISH_PRESETS: Record<import('../types').FurnitureFinishPreset, FurnitureFinishOption> = {
  oat_linen: {
    id: 'oat_linen',
    category: 'upholstery',
    label: '燕麥亞麻',
    materialTag: '織布',
    colorHex: 0xdfd8cc,
    swatchHex: '#dfd8cc',
    surface: 'fabric',
    roughness: 0.9,
  },
  sage_boucle: {
    id: 'sage_boucle',
    category: 'upholstery',
    label: '鼠尾草圈絨',
    materialTag: '圈絨',
    colorHex: 0x8e9c82,
    swatchHex: '#8e9c82',
    surface: 'fabric',
    roughness: 0.92,
  },
  warm_taupe: {
    id: 'warm_taupe',
    category: 'upholstery',
    label: '暖灰亞麻',
    materialTag: '織布',
    colorHex: 0xa89f93,
    swatchHex: '#a89f93',
    surface: 'fabric',
    roughness: 0.88,
  },
  terracotta_weave: {
    id: 'terracotta_weave',
    category: 'upholstery',
    label: '赤陶粗織',
    materialTag: '織布',
    colorHex: 0xb8765c,
    swatchHex: '#b8765c',
    surface: 'fabric',
    roughness: 0.88,
  },
  charcoal_weave: {
    id: 'charcoal_weave',
    category: 'upholstery',
    label: '深岩織布',
    materialTag: '織布',
    colorHex: 0x4a4e54,
    swatchHex: '#4a4e54',
    surface: 'fabric',
    roughness: 0.86,
  },
  cognac_leather: {
    id: 'cognac_leather',
    category: 'upholstery',
    label: '焦糖真皮',
    materialTag: '皮革',
    colorHex: 0x965a38,
    swatchHex: '#965a38',
    surface: 'leather',
    roughness: 0.38,
  },
  espresso_leather: {
    id: 'espresso_leather',
    category: 'upholstery',
    label: '深咖皮革',
    materialTag: '皮革',
    colorHex: 0x3c2d25,
    swatchHex: '#3c2d25',
    surface: 'leather',
    roughness: 0.36,
  },
  nordic_oak: {
    id: 'nordic_oak',
    category: 'casework',
    label: '北歐淺橡',
    materialTag: '實木',
    colorHex: 0xcfa97e,
    swatchHex: '#cfa97e',
    surface: 'wood',
    roughness: 0.56,
  },
  warm_ash: {
    id: 'warm_ash',
    category: 'casework',
    label: '溫潤白蠟',
    materialTag: '實木',
    colorHex: 0xdfd0b8,
    swatchHex: '#dfd0b8',
    surface: 'wood',
    roughness: 0.52,
  },
  smoked_walnut: {
    id: 'smoked_walnut',
    category: 'casework',
    label: '胡桃深木',
    materialTag: '實木',
    colorHex: 0x5c4332,
    swatchHex: '#5c4332',
    surface: 'wood',
    roughness: 0.48,
  },
  matte_cream: {
    id: 'matte_cream',
    category: 'casework',
    label: '霧面奶油白',
    materialTag: '烤漆',
    colorHex: 0xefeae0,
    swatchHex: '#efeae0',
    surface: 'matte',
    roughness: 0.4,
  },
  matte_sage: {
    id: 'matte_sage',
    category: 'casework',
    label: '霧面鼠尾草',
    materialTag: '烤漆',
    colorHex: 0x85947a,
    swatchHex: '#85947a',
    surface: 'matte',
    roughness: 0.44,
  },
  matte_graphite: {
    id: 'matte_graphite',
    category: 'casework',
    label: '霧面炭岩灰',
    materialTag: '烤漆',
    colorHex: 0x3d4147,
    swatchHex: '#3d4147',
    surface: 'matte',
    roughness: 0.42,
  },
};

const UPHOLSTERY_KINDS = new Set([
  'living_sofa',
  'living_sofa_l',
  'lounge_chair',
  'bedroom_bed',
  'single_bed',
  'area_rug',
  'curtains',
]);
const CASEWORK_KINDS = new Set([
  'living_coffee_table',
  'living_tv_console',
  'dining_set',
  'sideboard',
  'office_desk',
  'vanity_desk',
  'wardrobe',
  'shoe_cabinet',
  'entry_bench',
  'bookcase',
  'bedroom_stands',
  'bath_vanity',
  'kitchen_base',
  'kitchen_upper',
  'kitchen_sink',
  'kitchen_hob',
  'kitchen_island',
  'kitchen_tall',
  'kitchen_dishwasher',
  'kitchen_fridge',
]);

export function getFurnitureFinishOptionsForKind(kind: string): FurnitureFinishOption[] {
  const baseKind = kind.split('#')[0];
  if (UPHOLSTERY_KINDS.has(baseKind)) {
    return Object.values(FURNITURE_FINISH_PRESETS).filter((p) => p.category === 'upholstery');
  }
  if (CASEWORK_KINDS.has(baseKind)) {
    return Object.values(FURNITURE_FINISH_PRESETS).filter((p) => p.category === 'casework');
  }
  return [];
}

export function createWoodFurnitureMaterial(colorHex: number, roughness = 0.56): THREE.MeshStandardMaterial {
  const map = furnitureSurface('wood');
  const normalMap = furnitureNormalMap('wood');
  return new THREE.MeshStandardMaterial({
    color: colorHex,
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughness,
    metalness: 0.04,
    envMapIntensity: 0.7,
  });
}

export function createFabricFurnitureMaterial(
  colorHex: number,
  roughness = 0.88,
  surface: 'fabric' | 'leather' = 'fabric',
): THREE.MeshPhysicalMaterial {
  const map = furnitureSurface(surface);
  const normalMap = furnitureNormalMap(surface);
  const isLeather = surface === 'leather';
  const baseColor = new THREE.Color(colorHex);
  const sheenColor = baseColor.clone().lerp(new THREE.Color(0xffffff), 0.36);
  return new THREE.MeshPhysicalMaterial({
    color: colorHex,
    map,
    normalMap,
    normalScale: new THREE.Vector2(isLeather ? 0.42 : 0.55, isLeather ? 0.42 : 0.55),
    roughness,
    metalness: isLeather ? 0.04 : 0,
    envMapIntensity: isLeather ? 0.88 : 0.46,
    sheen: isLeather ? 0.0 : 0.58,
    sheenRoughness: isLeather ? 1.0 : 0.74,
    sheenColor,
    clearcoat: isLeather ? 0.22 : 0.0,
    clearcoatRoughness: 0.42,
  });
}

export function createRugMaterial(baseHex: number, accentHex: number): THREE.MeshStandardMaterial {
  const map = getOrCreateCanvasTexture(`furn:rug:${baseHex}:${accentHex}`, 256, THREE.SRGBColorSpace, (ctx, size) => {
    ctx.fillStyle = toHex(baseHex);
    ctx.fillRect(0, 0, size, size);

    // Subtle woven texture
    for (let y = 0; y < size; y += 3) {
      ctx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.07)';
      ctx.fillRect(0, y, size, 1);
    }
    // Architectural inset border frame
    ctx.strokeStyle = toHex(accentHex);
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 8;
    ctx.strokeRect(16, 16, size - 32, size - 32);
    ctx.lineWidth = 2;
    ctx.strokeRect(28, 28, size - 56, size - 56);
    ctx.globalAlpha = 1;
  });
  return new THREE.MeshStandardMaterial({
    color: map ? 0xffffff : baseHex,
    map,
    bumpMap: map,
    bumpScale: 0.016,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.3,
  });
}

export function createWindowGlassMaterial(): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: 0xd9eef8,
    transparent: true,
    opacity: 0.34,
    roughness: 0.06,
    metalness: 0.08,
    reflectivity: 0.9,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    depthWrite: false,
  });
}

export function createCabinetFrontMaterial(
  presetId: CabinetFinishPreset,
  fallbackWoodMat: THREE.MeshStandardMaterial,
): THREE.MeshStandardMaterial {
  if (presetId === 'style') return fallbackWoodMat;
  const preset = CABINET_FINISH_PRESETS[presetId];
  if (preset.isWood) return createWoodFurnitureMaterial(preset.colorHex, preset.roughness);
  return new THREE.MeshStandardMaterial({
    color: preset.colorHex,
    roughness: preset.roughness,
    metalness: 0.04,
    envMapIntensity: 0.62,
  });
}

/**
 * Generates a soft baked ground-contact ambient-occlusion decal placed at y = 0.004
 * beneath floor-standing furniture so legs, plinths, and bases look physically anchored
 * to the wood/tile floor rather than floating under soft PCF shadow maps.
 */
export function createContactShadowMesh(
  widthM: number,
  depthM: number,
  opacity = 0.34,
): THREE.Mesh {
  const safeW = Math.max(0.24, widthM * 1.18);
  const safeD = Math.max(0.24, depthM * 1.18);
  const map = getOrCreateCanvasTexture('contact-shadow:rounded', 128, THREE.SRGBColorSpace, (ctx, size) => {
    // A rounded rectangle reaches the feet and outer edges of long pieces.
    const image = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = Math.max(0, Math.abs((2*x+1)/size-1)-0.55);
      const dy = Math.max(0, Math.abs((2*y+1)/size-1)-0.55);
      const t = Math.min(1, Math.hypot(dx,dy)/0.45);
      image.data[(y*size+x)*4+3] = 220 * (1-t*t*(3-2*t));
    }
    ctx.putImageData(image, 0, 0);
  });

  const mat = new THREE.MeshBasicMaterial({
    color: 0x16120e,
    map,
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(safeW, safeD), mat);
  mesh.name = 'ContactShadow';
  mesh.userData = { isContactShadow: true };
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.004;
  mesh.renderOrder = 1;
  mesh.raycast = () => {}; // Never intercept pointer clicks/drags on furniture or floor
  return mesh;
}
