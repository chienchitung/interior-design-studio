import * as THREE from 'three';
import { computeGlbNormalizationScale, createConfiguredGltfLoader } from './customGlbLoader.ts';
import { furnitureNormalMap, furnitureSurface, type RenderQualityPreset } from './pbrMaterials.ts';

/**
 * Semantic Blender material slot convention:
 * Any Blender `.glb` asset whose material name starts with (or matches) one of these keys
 * automatically inherits the active room DesignStyle palette (and cabinet finish where relevant),
 * while materials with custom names keep their authored PBR textures untouched.
 */
export type BlenderMaterialSlot =
  | 'mat_fabric'
  | 'mat_accent'
  | 'mat_wood'
  | 'mat_cabinet'
  | 'mat_metal'
  | 'mat_ceramic'
  | 'mat_foliage';

export interface StyleSlotPalette {
  fabricHex: number;
  accentHex: number;
  woodHex: number;
  cabinetHex?: number;
  metalHex: number;
  ceramicHex?: number;
  foliageHex?: number;
  fabricSurface?: 'fabric' | 'leather';
  fabricRoughness?: number;
  woodSurface?: 'wood' | 'matte';
  woodRoughness?: number;
}

export interface FurnitureCatalogAssetEntry {
  kind: string;
  label: string;
  /** High-detail desktop Draco `.glb` path relative to `/models/furniture/` or absolute URL */
  lodHighUrl?: string;
  /** Lightweight mobile Draco `.glb` path relative to `/models/furniture/` or absolute URL */
  lodMobileUrl?: string;
  /** Authored real-world envelope in centimetres */
  dimensionsCm?: { width: number; depth: number; height: number };
  /** Optional yaw offset in degrees if source asset does not face +Z */
  frontYawDeg?: number;
  /** Triangle counts reported by scripts/blender_export_furniture.py */
  triangles?: { high?: number; mobile?: number };
  license?: string;
  source?: string;
}

export interface FurnitureCatalogManifest {
  version: number;
  updatedAt?: string;
  assets: Record<string, FurnitureCatalogAssetEntry>;
}

export const HERO_GLB_CANDIDATE_KINDS = [
  'living_sofa',
  'living_sofa_l',
  'lounge_chair',
  'living_coffee_table',
  'bedroom_bed',
  'single_bed',
  'vanity_desk',
  'dining_set',
  'sideboard',
  'shoe_cabinet',
  'entry_bench',
  'kitchen_island',
  'office_desk',
  'bath_tub',
  'bath_toilet',
  'shower_screen',
  'washer_dryer',
  'floor_lamp',
  'plant',
  'plant_monstera',
  'area_rug',
  'wall_art',
  'mirror',
  'vase',
  'diffuser',
] as const;

const SLOT_MATCHERS: Array<{ slot: BlenderMaterialSlot; pattern: RegExp }> = [
  { slot: 'mat_fabric', pattern: /^(mat_fabric|fabric_main|upholstery)($|[._\-\s])/i },
  { slot: 'mat_accent', pattern: /^(mat_accent|mat_pillow|mat_cushion)($|[._\-\s])/i },
  { slot: 'mat_cabinet', pattern: /^(mat_cabinet|cabinet_front)($|[._\-\s])/i },
  { slot: 'mat_wood', pattern: /^(mat_wood|wood_frame|wood_main)($|[._\-\s])/i },
  { slot: 'mat_metal', pattern: /^(mat_metal|metal_accent|brass_accent)($|[._\-\s])/i },
  { slot: 'mat_ceramic', pattern: /^(mat_ceramic|mat_stone|ceramic_main)($|[._\-\s])/i },
  { slot: 'mat_foliage', pattern: /^(mat_foliage|mat_leaf|foliage_main)($|[._\-\s])/i },
];

export function matchBlenderMaterialSlot(materialName: string | undefined | null): BlenderMaterialSlot | null {
  if (!materialName) return null;
  const clean = materialName.trim();
  for (const { slot, pattern } of SLOT_MATCHERS) {
    if (pattern.test(clean)) return slot;
  }
  return null;
}

/**
 * Safely validates a JSON manifest loaded from `/models/furniture/manifest.json`.
 */
export function parseFurnitureManifest(raw: unknown): FurnitureCatalogManifest {
  if (!raw || typeof raw !== 'object') return { version: 1, assets: {} };
  const record = raw as Record<string, unknown>;
  const rawAssets = record.assets && typeof record.assets === 'object' ? (record.assets as Record<string, unknown>) : {};
  const assets: Record<string, FurnitureCatalogAssetEntry> = {};
  for (const [kind, entry] of Object.entries(rawAssets)) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const lodHighUrl = typeof e.lodHighUrl === 'string' && e.lodHighUrl.trim() ? e.lodHighUrl.trim() : undefined;
    const lodMobileUrl = typeof e.lodMobileUrl === 'string' && e.lodMobileUrl.trim() ? e.lodMobileUrl.trim() : undefined;
    if (!lodHighUrl && !lodMobileUrl) continue;
    assets[kind] = {
      kind,
      label: typeof e.label === 'string' && e.label.trim() ? e.label.trim() : kind,
      lodHighUrl,
      lodMobileUrl,
      frontYawDeg: typeof e.frontYawDeg === 'number' && Number.isFinite(e.frontYawDeg) ? e.frontYawDeg : 0,
      dimensionsCm:
        e.dimensionsCm && typeof e.dimensionsCm === 'object'
          ? {
              width: Number((e.dimensionsCm as Record<string, unknown>).width) || 0,
              depth: Number((e.dimensionsCm as Record<string, unknown>).depth) || 0,
              height: Number((e.dimensionsCm as Record<string, unknown>).height) || 0,
            }
          : undefined,
      license: typeof e.license === 'string' ? e.license : undefined,
      source: typeof e.source === 'string' ? e.source : undefined,
    };
  }
  return {
    version: typeof record.version === 'number' ? record.version : 1,
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : undefined,
    assets,
  };
}

/**
 * Resolves the appropriate LOD `.glb` URL for the current render quality preset.
 */
export function selectAssetUrlForQuality(
  entry: FurnitureCatalogAssetEntry | undefined,
  quality: RenderQualityPreset,
  basePath = '/models/furniture/',
): string | null {
  if (!entry) return null;
  const chosen = quality === 'standard'
    ? (entry.lodMobileUrl ?? entry.lodHighUrl)
    : (entry.lodHighUrl ?? entry.lodMobileUrl);
  if (!chosen) return null;
  if (/^(https?:\/\/|\/|data:|blob:)/.test(chosen)) return chosen;
  const prefix = basePath.endsWith('/') ? basePath : `${basePath}/`;
  return `${prefix}${chosen.replace(/^\.\//, '')}`;
}

/**
 * Computes non-uniform or uniform fit scale so a normalized Blender `.glb` fits the
 * target parametric bounding envelope cleanly (preserving natural proportions when target
 * matches authored aspect ratio, or fitting exact edited user dimensions).
 */
export function computeAssetFitScale(
  rawSizeMeters: { x: number; y: number; z: number },
  targetCm?: { width?: number; depth?: number; height?: number },
): { sx: number; sy: number; sz: number } {
  const safeX = Math.max(0.05, rawSizeMeters.x);
  const safeY = Math.max(0.05, rawSizeMeters.y);
  const safeZ = Math.max(0.05, rawSizeMeters.z);
  const sx = targetCm?.width && targetCm.width > 5 ? (targetCm.width / 100) / safeX : 1;
  const sy = targetCm?.height && targetCm.height > 5 ? (targetCm.height / 100) / safeY : sx;
  const sz = targetCm?.depth && targetCm.depth > 5 ? (targetCm.depth / 100) / safeZ : sx;
  return { sx, sy, sz };
}

function isStudioLinenMaterial(name: string | undefined | null): boolean {
  return Boolean(name && /^studio_linen/i.test(name.trim()));
}

export function prepareCatalogUVs(mesh: THREE.Mesh) {
  const geometry = mesh.geometry;
  if (geometry.hasAttribute('uv') || Array.isArray(mesh.material)) return;
  const slot = matchBlenderMaterialSlot(mesh.material.name);
  const isLinen = isStudioLinenMaterial(mesh.material.name);
  if (
    slot !== 'mat_fabric' &&
    slot !== 'mat_accent' &&
    slot !== 'mat_wood' &&
    slot !== 'mat_cabinet' &&
    !isLinen
  ) {
    return;
  }
  // Procedural Blender cushions, cloth drapes, and casework often lack authored UVs.
  // Project cleanly once on the cached template so woven linen & wood normal maps tile naturally.
  const position = geometry.getAttribute('position');
  if (!position) return;
  geometry.computeBoundingBox();
  const size = geometry.boundingBox.getSize(new THREE.Vector3()).toArray();
  const [a, b, c] = [0, 1, 2].sort((i, j) => size[j] - size[i]);
  const uv = new Float32Array(position.count * 2);
  const repeat = slot === 'mat_wood' || slot === 'mat_cabinet' ? 1.2 : 3.4;
  for (let i = 0; i < position.count; i++) {
    // Tilt the projection to avoid collapsing side faces to a line.
    const side = position.getComponent(i, c);
    uv[2 * i] = (position.getComponent(i, a) + 0.45 * side) * repeat;
    uv[2 * i + 1] = (position.getComponent(i, b) + 0.78 * side) * repeat;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function upgradeToPhysicalFabric(
  orig: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
  colorHex: number,
  roughness: number,
  isLeather: boolean,
  hasVertexColors: boolean,
): THREE.MeshPhysicalMaterial {
  const baseColor = new THREE.Color(colorHex);
  const sheenColor = baseColor.clone().lerp(new THREE.Color(0xffffff), 0.36);
  const mat = new THREE.MeshPhysicalMaterial({
    name: orig.name,
    color: baseColor,
    roughness,
    metalness: isLeather ? 0.04 : 0.0,
    envMapIntensity: isLeather ? 0.88 : 0.46,
    sheen: isLeather ? 0.0 : 0.58,
    sheenRoughness: isLeather ? 1.0 : 0.74,
    sheenColor,
    clearcoat: isLeather ? 0.22 : 0.0,
    clearcoatRoughness: 0.42,
    vertexColors: hasVertexColors || orig.vertexColors,
    side: orig.side,
    map: orig.map,
    normalMap: orig.normalMap,
    roughnessMap: orig.roughnessMap,
    aoMap: orig.aoMap,
  });
  return mat;
}

/**
 * Applies active room DesignStyle colors & PBR tuning to any Blender `.glb` meshes
 * whose materials follow the semantic `mat_fabric / mat_accent / mat_wood / mat_cabinet / mat_metal / ...`
 * naming convention, while also upgrading studio bedding (`studio_linen_*`) with woven linen
 * normal maps + physical sheen and preserving baked Vertex AO (`COLOR_0`) across all slots.
 */
export function applyStyleToGlbSlots(root: THREE.Object3D, palette: StyleSlotPalette): number {
  let updatedCount = 0;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const hasVertexColors = Boolean(obj.geometry.getAttribute('color'));
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const cloned = mats.map((orig) => {
      if (!(orig instanceof THREE.MeshStandardMaterial || orig instanceof THREE.MeshPhysicalMaterial)) {
        return orig;
      }
      const slot = matchBlenderMaterialSlot(orig.name);
      if (!slot) {
        if (isStudioLinenMaterial(orig.name)) {
          const linenMat = upgradeToPhysicalFabric(
            orig,
            orig.color.getHex(),
            Math.max(0.86, orig.roughness),
            false,
            hasVertexColors,
          );
          if (!linenMat.map && obj.geometry.hasAttribute('uv')) {
            linenMat.map = furnitureSurface('fabric');
            linenMat.normalMap = furnitureNormalMap('fabric');
            linenMat.normalScale = new THREE.Vector2(0.48, 0.48);
          }
          linenMat.needsUpdate = true;
          return linenMat;
        }
        orig.envMapIntensity = Math.max(0.85, orig.envMapIntensity ?? 1);
        if (hasVertexColors) orig.vertexColors = true;
        return orig;
      }

      let mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
      if (slot === 'mat_fabric') {
        const isLeather = palette.fabricSurface === 'leather';
        mat = upgradeToPhysicalFabric(
          orig,
          palette.fabricHex,
          palette.fabricRoughness ?? (isLeather ? 0.38 : Math.max(0.84, orig.roughness)),
          isLeather,
          hasVertexColors,
        );
      } else if (slot === 'mat_accent') {
        mat = upgradeToPhysicalFabric(
          orig,
          palette.accentHex,
          Math.max(0.80, orig.roughness),
          false,
          hasVertexColors,
        );
      } else {
        mat = orig.clone();
        if (hasVertexColors) mat.vertexColors = true;
      }

      if (mat.userData && 'sharedCatalogAsset' in mat.userData) {
        delete mat.userData.sharedCatalogAsset;
      }
      updatedCount += 1;

      if (slot === 'mat_cabinet') {
        mat.color.setHex(palette.cabinetHex ?? palette.woodHex);
        mat.roughness = palette.woodRoughness ?? Math.min(0.65, Math.max(0.38, mat.roughness));
        mat.envMapIntensity = 0.65;
      } else if (slot === 'mat_wood') {
        mat.color.setHex(palette.woodHex);
        mat.roughness = palette.woodRoughness ?? Math.min(0.75, Math.max(0.45, mat.roughness));
        mat.metalness = 0.02;
        mat.envMapIntensity = 0.68;
      } else if (slot === 'mat_metal') {
        mat.color.setHex(palette.metalHex);
        mat.metalness = Math.max(0.72, mat.metalness);
        mat.roughness = Math.min(0.38, mat.roughness);
        mat.envMapIntensity = 1.1;
      } else if (slot === 'mat_ceramic') {
        mat.color.setHex(palette.ceramicHex ?? 0xf4f3ef);
        mat.roughness = Math.min(0.32, mat.roughness);
        mat.metalness = 0.04;
        mat.envMapIntensity = 0.9;
      } else if (slot === 'mat_foliage') {
        mat.color.setHex(palette.foliageHex ?? 0x4c7146);
        mat.roughness = Math.max(0.68, mat.roughness);
        mat.metalness = 0.0;
      }

      if (!mat.map && obj.geometry.hasAttribute('uv') &&
          (slot === 'mat_wood' || slot === 'mat_cabinet' || slot === 'mat_fabric' || slot === 'mat_accent')) {
        const isWoodSlot = slot === 'mat_wood' || slot === 'mat_cabinet';
        if (isWoodSlot && palette.woodSurface === 'matte') {
          // Matte lacquer finish intentionally stays smooth without wood grain
        } else {
          const surfaceKind = isWoodSlot
            ? 'wood'
            : slot === 'mat_fabric' && palette.fabricSurface === 'leather'
              ? 'leather'
              : 'fabric';
          mat.map = furnitureSurface(surfaceKind);
          if (!mat.normalMap && !mat.bumpMap) {
            mat.normalMap = furnitureNormalMap(surfaceKind);
            const scale = surfaceKind === 'wood' ? 0.32 : surfaceKind === 'leather' ? 0.42 : 0.55;
            mat.normalScale = new THREE.Vector2(scale, scale);
          }
        }
      }
      mat.needsUpdate = true;
      return mat;
    });
    obj.material = Array.isArray(obj.material) ? cloned : cloned[0];
  });
  return updatedCount;
}

// Runtime session caches for manifest and parsed GLB templates
let manifestCachePromise: Promise<FurnitureCatalogManifest> | null = null;
const templateCache = new Map<string, Promise<THREE.Group | null>>();

function resolveModelsBasePath(): string {
  try {
    const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL;
    if (typeof base === 'string' && base.length > 0) {
      return `${base.endsWith('/') ? base : `${base}/`}models/furniture/`;
    }
  } catch {
    // Node fallback
  }
  return '/models/furniture/';
}

export function fetchFurnitureManifest(): Promise<FurnitureCatalogManifest> {
  if (!manifestCachePromise) {
    manifestCachePromise = (async () => {
      if (typeof fetch !== 'function') return { version: 1, assets: {} };
      try {
        const res = await fetch(`${resolveModelsBasePath()}manifest.json`, { cache: 'no-cache' });
        if (!res.ok) return { version: 1, assets: {} };
        const json = await res.json();
        return parseFurnitureManifest(json);
      } catch {
        return { version: 1, assets: {} };
      }
    })();
  }
  return manifestCachePromise;
}

/**
 * Loads a Blender-authored `.glb` for a furniture kind from the built-in catalog,
 * scales it to match the target parametric envelope, grounds it to y = 0, and applies
 * semantic DesignStyle material slot colors. Returns `null` cleanly if no Blender asset
 * is published for that kind yet (so caller keeps the parametric Three.js model).
 */
export async function loadCatalogFurnitureClone(
  kind: string,
  quality: RenderQualityPreset,
  palette: StyleSlotPalette,
  targetCm?: { width?: number; depth?: number; height?: number },
): Promise<THREE.Group | null> {
  const manifest = await fetchFurnitureManifest();
  const entry = manifest.assets[kind];
  const url = selectAssetUrlForQuality(entry, quality, resolveModelsBasePath());
  if (!url) return null;

  let templatePromise = templateCache.get(url);
  if (!templatePromise) {
    templatePromise = (async () => {
      try {
        const loader = await createConfiguredGltfLoader();
        const gltf = await loader.loadAsync(url);
        const root = gltf.scene;
        root.updateMatrixWorld(true);
        const rawBox = new THREE.Box3().setFromObject(root);
        if (rawBox.isEmpty()) return null;
        const normScale = computeGlbNormalizationScale(rawBox.getSize(new THREE.Vector3()));
        root.scale.multiplyScalar(normScale);
        if (entry?.frontYawDeg) {
          root.rotation.y += THREE.MathUtils.degToRad(entry.frontYawDeg);
        }
        root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(root);
        const center = box.getCenter(new THREE.Vector3());
        root.position.x -= center.x;
        root.position.y -= box.min.y;
        root.position.z -= center.z;
        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            prepareCatalogUVs(obj);
            obj.castShadow = true;
            obj.receiveShadow = true;
            if (obj.geometry) {
              obj.geometry.userData = { ...obj.geometry.userData, sharedCatalogAsset: true };
            }
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach((m) => {
              if (m) m.userData = { ...m.userData, sharedCatalogAsset: true };
            });
          }
        });
        const holder = new THREE.Group();
        holder.name = `CatalogTemplate:${kind}`;
        holder.add(root);
        return holder;
      } catch {
        return null;
      }
    })();
    templateCache.set(url, templatePromise);
  }

  const template = await templatePromise;
  if (!template) return null;

  const clone = template.clone(true);
  clone.updateMatrixWorld(true);
  const currentSize = new THREE.Box3().setFromObject(clone).getSize(new THREE.Vector3());
  const { sx, sy, sz } = computeAssetFitScale(currentSize, targetCm ?? entry?.dimensionsCm);
  clone.scale.set(sx, sy, sz);
  applyStyleToGlbSlots(clone, palette);
  clone.userData = { isCatalogGlb: true, catalogKind: kind, catalogQuality: quality };
  return clone;
}
