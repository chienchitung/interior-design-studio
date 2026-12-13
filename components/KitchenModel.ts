import * as THREE from 'three';
import type { KitchenKind } from '../services/kitchen';
import type { FurnitureSize } from '../types';
import { doorCount } from '../services/furnitureSize.ts';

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
    hardware?: THREE.Material;
    dark: THREE.Material;
    glass: THREE.Material;
  },
) {
  const w = size.width / 100,
    d = size.depth / 100,
    h = size.height / 100;
  const { wood, stone, steel, dark, glass } = mat;
  const hardware = mat.hardware ?? steel;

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
    return mesh;
  }

  function cyl(
    m: THREE.Material,
    x: number,
    y: number,
    z: number,
    rTop: number,
    rBot: number,
    height: number,
    segs = 18,
  ) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, height, segs), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  const gap = Math.min(0.005, w * 0.02, h * 0.01);
  const face = Math.min(0.022, d * 0.12);
  const front = d / 2 - face / 2;

  if (kind === 'kitchen_hood') {
    // Sleek T-shape stainless canopy + lower baffle filter + front glass visor + lower chimney flue
    box(steel, 0, h * 0.11, 0, w, h * 0.2, d);
    box(steel, 0, h * 0.6, -d * 0.22, w * 0.42, h * 0.8, d * 0.52);
    box(glass, 0, h * 0.1, d * 0.495, w * 0.96, h * 0.11, Math.min(0.01, d * 0.025));
    box(dark, 0, h * 0.005, 0, w * 0.84, h * 0.01, d * 0.72);
    return;
  }

  const fridge = kind === 'kitchen_fridge',
    washer = kind === 'kitchen_dishwasher',
    upper = kind === 'kitchen_upper',
    island = kind === 'kitchen_island',
    tall = kind === 'kitchen_tall';
  const top = kind === 'kitchen_sink' ? h * 0.8 : h;
  const counter = !upper && !fridge && !tall;
  const slab = counter ? Math.min(0.036, top * 0.06) : 0;
  const toe = upper ? 0 : Math.min(0.09, top * 0.1);
  const body = top - slab - toe;

  // Kitchen island reserves a 22 cm rear (-Z) breakfast-bar knee overhang beneath the stone slab
  const islandOverhang = island ? Math.min(0.22, d * 0.28) : 0;
  const cabD = d - islandOverhang;
  const cabCenterZ = islandOverhang / 2;

  if (toe) box(dark, 0, toe / 2, cabCenterZ - cabD * 0.04, w * 0.96, toe, cabD * 0.86);
  box(
    fridge || washer ? steel : wood,
    0,
    toe + body / 2,
    cabCenterZ - face / 2,
    w,
    body,
    cabD - face,
  );

  if (fridge) {
    // Nordic French-door refrigerator: bottom freezer drawer + twin upper doors with ergonomic vertical handles
    const freezerH = body * 0.32;
    const upperH = body - freezerH;
    // Bottom freezer drawer + horizontal top-edge steel bar handle
    box(steel, 0, toe + freezerH / 2, front, w - gap, freezerH - gap, face);
    box(
      dark,
      0,
      toe + freezerH - Math.min(0.036, freezerH * 0.14),
      d / 2 + 0.004,
      w * 0.54,
      0.016,
      0.014,
    );
    // Twin upper French doors + ergonomic vertical bar handles flanking center seam
    const doorW = w / 2;
    const upperBottom = toe + freezerH;
    const handleH = Math.min(0.42, upperH * 0.42);
    const handleY = upperBottom + Math.min(upperH * 0.38, 0.48);
    for (const side of [-1, 1]) {
      const dx = side * (doorW / 2);
      box(steel, dx, upperBottom + upperH / 2, front, doorW - gap, upperH - gap, face);
      box(
        dark,
        side * Math.min(0.038, doorW * 0.14),
        handleY,
        d / 2 + 0.006,
        0.014,
        handleH,
        0.018,
      );
    }
    return;
  }

  if (tall) {
    // Appliance tall cabinet (電器高櫃): lower cabinet + middle built-in oven & microwave dark glass bay + upper cabinet
    const count = doorCount(size.width);
    const panelWidth = w / count;
    const lowerH = body * 0.36;
    const ovenH = body * 0.34;
    const upperH = body - lowerH - ovenH;

    // Lower storage doors
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * panelWidth;
      box(wood, x, toe + lowerH / 2, front, panelWidth - gap, lowerH - gap, face);
      box(hardware, x, toe + lowerH * 0.88, d / 2, panelWidth * 0.48, 0.015, face * 0.25);
    }

    // Middle built-in oven + compact microwave bay
    const midBottom = toe + lowerH;
    box(dark, 0, midBottom + ovenH / 2, front, w - gap * 2, ovenH - gap * 2, face);
    // Oven glass door (lower 62% of appliance bay)
    const mainOvenH = ovenH * 0.6;
    box(glass, 0, midBottom + mainOvenH / 2 + 0.01, d / 2 + 0.001, w * 0.86, mainOvenH - 0.02, 0.008);
    box(steel, 0, midBottom + mainOvenH - 0.025, d / 2 + 0.012, w * 0.68, 0.014, 0.016);
    // Compact microwave / control panel glass (upper 34% of appliance bay)
    const microH = ovenH * 0.32;
    const microY = midBottom + mainOvenH + microH / 2 + 0.02;
    box(glass, 0, microY, d / 2 + 0.001, w * 0.86, microH - 0.02, 0.008);
    box(steel, 0, microY + microH * 0.34, d / 2 + 0.005, w * 0.84, 0.008, 0.006);

    // Upper storage doors
    const upperBottom = midBottom + ovenH;
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * panelWidth;
      box(wood, x, upperBottom + upperH / 2, front, panelWidth - gap, upperH - gap, face);
      box(hardware, x, upperBottom + upperH * 0.12, d / 2, panelWidth * 0.48, 0.015, face * 0.25);
    }
    return;
  }

  const count = washer ? 1 : doorCount(size.width);
  const panelWidth = w / count;
  const rows = kind === 'kitchen_base' || island ? [0.39, 0.36, 0.25] : [1];
  let bottom = toe;
  for (const fraction of rows) {
    const ph = body * fraction;
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * panelWidth;
      box(washer ? steel : wood, x, bottom + ph / 2, front, panelWidth - gap, ph - gap, face);
      box(
        washer ? dark : hardware,
        x,
        bottom + ph * (upper ? 0.12 : 0.86),
        d / 2,
        panelWidth * (washer ? 0.8 : 0.46),
        Math.min(0.016, ph * 0.1),
        face * 0.28,
      );
    }
    bottom += ph;
  }

  if (!counter) return;
  const sy = top - slab / 2;
  if (kind === 'kitchen_sink') {
    // Four quartz slab strips frame a recessed brushed stainless steel basin
    for (const sign of [-1, 1]) {
      box(stone, sign * w * 0.41, sy, 0, w * 0.18, slab, d);
      box(stone, 0, sy, d * (sign === 1 ? 0.42 : -0.37), w * 0.64, slab, d * (sign === 1 ? 0.16 : 0.26));
    }
    box(steel, 0, top - slab * 0.76, d * 0.05, w * 0.64, slab * 0.48, d * 0.58);
    box(dark, 0, top - slab * 0.5, d * 0.05, w * 0.56, slab * 0.06, d * 0.5);
    // Stainless drain ring accent
    cyl(steel, 0, top - slab * 0.46, d * 0.05, 0.028, 0.028, 0.008, 16);

    // Sculpted cylindrical gooseneck kitchen faucet (fits strictly inside [top, h])
    const faucetH = Math.max(0.06, h - top);
    const archR = Math.min(faucetH * 0.36, d * 0.16, 0.085);
    const stemH = Math.max(0.02, faucetH - archR - 0.014);
    const tubeR = Math.min(0.013, w * 0.02, faucetH * 0.08);
    const baseZ = -d * 0.36;
    // Base escutcheon + vertical riser
    cyl(hardware, 0, top + 0.008, baseZ, tubeR * 1.7, tubeR * 1.9, 0.016, 16);
    cyl(hardware, 0, top + stemH / 2, baseZ, tubeR, tubeR * 1.15, stemH, 16);
    // Smooth 180° curved gooseneck arch pointing toward basin (+Z)
    const arch = new THREE.Mesh(new THREE.TorusGeometry(archR, tubeR * 0.92, 12, 24, Math.PI), hardware);
    arch.rotation.y = Math.PI / 2;
    arch.position.set(0, top + stemH, baseZ + archR);
    arch.castShadow = true;
    group.add(arch);
    // Aerator nozzle tip + side mixer handle
    cyl(hardware, 0, top + stemH - 0.018, baseZ + archR * 2, tubeR * 0.95, tubeR * 1.05, 0.036, 14);
    box(hardware, tubeR * 2.6, top + Math.min(0.055, stemH * 0.45), baseZ, tubeR * 3.4, tubeR * 0.85, tubeR * 0.85);
  } else if (kind === 'kitchen_hob') {
    box(stone, 0, sy - slab * 0.12, 0, w, slab * 0.76, d);
    box(glass, 0, top - slab * 0.16, 0, w * 0.92, slab * 0.16, d * 0.81);
    for (const sign of [-1, 1]) {
      const r = Math.min(w * 0.17, d * 0.28);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, r * 0.032, 8, 36), steel);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(sign * w * 0.215, top - slab * 0.04, -d * 0.045);
      group.add(ring);
    }
    // Minimalist front-edge touch control strip
    box(steel, 0, top - slab * 0.05, d * 0.31, w * 0.34, 0.004, 0.018);
  } else {
    box(stone, 0, sy, 0, w, slab, d);
  }
}
