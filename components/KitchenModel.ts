import * as THREE from 'three';
import type { KitchenKind } from '../services/kitchen';
import type { FurnitureSize } from '../types';
import { doorCount } from '../services/furnitureSize';

// Local +Z faces the cook. All panels fit within the requested envelope;
// the faucet is included in the sink's overall height.
export function buildKitchenModel(
  group: THREE.Group,
  kind: KitchenKind,
  size: FurnitureSize,
  mat: {
    wood: THREE.Material;
    stone: THREE.Material;
    steel: THREE.Material;
    dark: THREE.Material;
    glass: THREE.Material;
  },
) {
  const w = size.width / 100,
    d = size.depth / 100,
    h = size.height / 100;
  const { wood, stone, steel, dark, glass } = mat;
  function box(
    m: THREE.Material,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number,
  ) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  const gap = Math.min(0.004, w * 0.02, h * 0.01);
  const face = Math.min(0.022, d * 0.12);
  const front = d / 2 - face / 2;
  if (kind === 'kitchen_hood') {
    box(steel, 0, h * 0.09, 0, w, h * 0.18, d);
    box(steel, 0, h * 0.59, -d * 0.22, w * 0.46, h * 0.82, d * 0.56);
    box(glass, 0, h * 0.08, d * 0.496, w * 0.94, h * 0.1, d * 0.008);
    box(dark, 0, h * 0.005, 0, w * 0.82, h * 0.01, d * 0.68);
    return;
  }
  const fridge = kind === 'kitchen_fridge',
    washer = kind === 'kitchen_dishwasher',
    upper = kind === 'kitchen_upper';
  const top = kind === 'kitchen_sink' ? h * 0.8 : h;
  const counter = !upper && !fridge && kind !== 'kitchen_tall';
  const slab = counter ? Math.min(0.035, top * 0.06) : 0;
  const toe = upper ? 0 : Math.min(0.09, top * 0.1);
  const body = top - slab - toe;
  if (toe) box(dark, 0, toe / 2, -d * 0.04, w * 0.96, toe, d * 0.86);
  box(fridge || washer ? steel : wood, 0, toe + body / 2, -face / 2, w, body, d - face);
  const count = fridge || washer ? 1 : doorCount(size.width);
  const panelWidth = w / count;
  const rows = fridge
    ? [0.32, 0.68]
    : kind === 'kitchen_base' || kind === 'kitchen_island'
      ? [0.39, 0.36, 0.25]
      : kind === 'kitchen_tall'
        ? [0.42, 0.27, 0.31]
        : [1];
  let bottom = toe;
  for (const fraction of rows) {
    const ph = body * fraction;
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * panelWidth;
      box(fridge || washer ? steel : wood, x, bottom + ph / 2, front, panelWidth - gap, ph - gap, face);
      box(
        dark,
        x,
        bottom + ph * (upper ? 0.12 : 0.88),
        d / 2,
        panelWidth * (washer ? 0.85 : 0.52),
        Math.min(0.018, ph * 0.1),
        face * 0.18,
      );
    }
    bottom += ph;
  }
  if (!counter) return;
  const sy = top - slab / 2;
  if (kind === 'kitchen_sink') {
    // Four slab strips leave a recess for the steel basin.
    for (const sign of [-1, 1]) {
      box(stone, sign * w * 0.41, sy, 0, w * 0.18, slab, d);
      box(stone, 0, sy, d * (sign === 1 ? 0.42 : -0.37), w * 0.64, slab, d * (sign === 1 ? 0.16 : 0.26));
    }
    box(steel, 0, top - slab * 0.76, d * 0.05, w * 0.64, slab * 0.48, d * 0.58);
    box(dark, 0, top - slab * 0.5, d * 0.05, w * 0.54, slab * 0.06, d * 0.48);
    box(steel, 0, (top + h) / 2, -d * 0.37, w * 0.04, h - top, d * 0.05);
    box(steel, 0, h - (h - top) * 0.05, -d * 0.23, w * 0.04, (h - top) * 0.1, d * 0.3);
    box(steel, 0, h - (h - top) * 0.12, -d * 0.08, w * 0.04, (h - top) * 0.24, d * 0.05);
  } else if (kind === 'kitchen_hob') {
    box(stone, 0, sy - slab * 0.12, 0, w, slab * 0.76, d);
    box(glass, 0, top - slab * 0.16, 0, w * 0.92, slab * 0.16, d * 0.81);
    for (const sign of [-1, 1]) {
      const r = Math.min(w * 0.17, d * 0.29);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, r * 0.035, 6, 36), steel);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(sign * w * 0.215, top - slab * 0.04, -d * 0.045);
      group.add(ring);
    }
  } else box(stone, 0, sy, 0, w, slab, d);
}
