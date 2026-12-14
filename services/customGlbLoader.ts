import * as THREE from 'three';
import { createContactShadowMesh } from './pbrMaterials.ts';

export interface PersistedCustomGlb {
  id: string;
  name: string;
  file: File;
  xCm: number;
  zCm: number;
  rotationDeg: number;
  scale: number;
}

export interface CustomGlbAsset extends PersistedCustomGlb {
  group: THREE.Group;
  baseWidthCm: number;
  baseDepthCm: number;
  baseHeightCm: number;
}

let sharedDracoLoaderPromise: Promise<unknown> | null = null;

function resolvePublicBasePath(): string {
  try {
    const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL;
    if (typeof base === 'string' && base.length > 0) {
      return base.endsWith('/') ? base : `${base}/`;
    }
  } catch {
    // Node test environment fallback
  }
  return '/';
}

/**
 * Returns a GLTFLoader preconfigured with the locally bundled Draco WASM decoder (`/draco/`)
 * so Blender-exported Draco-compressed `.glb` assets decode offline with zero CDN dependency.
 */
export async function createConfiguredGltfLoader() {
  const [{ GLTFLoader }, { DRACOLoader }] = await Promise.all([
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('three/examples/jsm/loaders/DRACOLoader.js'),
  ]);
  if (!sharedDracoLoaderPromise) {
    sharedDracoLoaderPromise = Promise.resolve().then(() => {
      const draco = new DRACOLoader();
      draco.setDecoderPath(`${resolvePublicBasePath()}draco/`);
      draco.setDecoderConfig({ type: 'wasm' });
      return draco;
    });
  }
  const loader = new GLTFLoader();
  const draco = (await sharedDracoLoaderPromise) as InstanceType<typeof DRACOLoader>;
  loader.setDRACOLoader(draco);
  return loader;
}

/**
 * Normalizes models exported in different authoring units (mm, cm, normalized unit-cube, or metres)
 * into realistic interior room scale in metres.
 */
export function computeGlbNormalizationScale(sizeMeters: { x: number; y: number; z: number }): number {
  const maxDim = Math.max(sizeMeters.x, sizeMeters.y, sizeMeters.z);
  if (!Number.isFinite(maxDim) || maxDim <= 1e-5) return 1;
  // Millimetre exports (e.g. 1800mm sofa)
  if (maxDim > 400) return 0.001;
  // Centimetre exports (e.g. 180cm sofa or 220cm wardrobe)
  if (maxDim > 8) return 0.01;
  // Tiny normalised exports (< 15cm across)
  if (maxDim < 0.15) return 1.0 / maxDim;
  // Already in metres (typical furniture 0.15m..8m)
  return 1;
}

/**
 * Parses a local .glb or .gltf File via Three.js GLTFLoader (with local Draco support),
 * grounds its bottom pivot to y = 0, centers X/Z, enables shadow casting/receiving,
 * attaches a soft ground contact shadow, and hooks materials into scene.environment IBL.
 */
export async function loadCustomGlbFile(
  file: File,
  spawnCm: { x: number; z: number },
  existing?: { id: string; name?: string; rotationDeg?: number; scale?: number },
): Promise<CustomGlbAsset> {
  const loader = await createConfiguredGltfLoader();
  const buffer = await file.arrayBuffer();

  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(buffer, '', resolve, reject);
  });

  const modelRoot = gltf.scene;
  modelRoot.updateMatrixWorld(true);

  const rawBox = new THREE.Box3().setFromObject(modelRoot);
  if (rawBox.isEmpty()) {
    throw new Error('這個 3D 檔案中沒有可顯示的網格幾何。');
  }

  const rawSize = rawBox.getSize(new THREE.Vector3());
  const normScale = computeGlbNormalizationScale(rawSize);
  modelRoot.scale.multiplyScalar(normScale);
  modelRoot.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(modelRoot);
  const center = scaledBox.getCenter(new THREE.Vector3());
  // Center X/Z and strictly ground bottom on y = 0
  modelRoot.position.x -= center.x;
  modelRoot.position.y -= scaledBox.min.y;
  modelRoot.position.z -= center.z;

  modelRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (mat && 'envMapIntensity' in mat && typeof mat.envMapIntensity === 'number') {
        mat.envMapIntensity = Math.max(0.85, mat.envMapIntensity);
      }
    }
  });

  const finalSize = scaledBox.getSize(new THREE.Vector3());
  const wrapper = new THREE.Group();
  const cleanName = existing?.name || file.name.replace(/\.(glb|gltf)$/i, '') || '匯入寫實家具';
  const id = existing?.id || `glb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const rotationDeg = existing?.rotationDeg ?? 0;
  const scale = existing?.scale ?? 1;
  wrapper.name = `custom-glb-${cleanName}`;
  wrapper.userData = {
    customGlbId: id,
    customGlbName: cleanName,
  };
  wrapper.add(modelRoot);
  wrapper.add(createContactShadowMesh(finalSize.x, finalSize.z, 0.34));
  wrapper.position.set(spawnCm.x / 100, 0, spawnCm.z / 100);
  wrapper.rotation.y = THREE.MathUtils.degToRad(rotationDeg);
  wrapper.scale.setScalar(scale);

  return {
    id,
    name: cleanName,
    file,
    group: wrapper,
    baseWidthCm: Math.max(10, finalSize.x * 100),
    baseDepthCm: Math.max(10, finalSize.z * 100),
    baseHeightCm: Math.max(10, finalSize.y * 100),
    xCm: spawnCm.x,
    zCm: spawnCm.z,
    rotationDeg,
    scale,
  };
}

export function disposeCustomGlbGroup(group: THREE.Group): void {
  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.geometry?.dispose();
    const isSharedDecal = Boolean(obj.userData?.isContactShadow);
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      if (!isSharedDecal) {
        for (const value of Object.values(mat)) {
          if (value instanceof THREE.Texture && !value.userData?.isSharedTexture) {
            value.dispose();
          }
        }
      }
      mat.dispose();
    }
  });
}
