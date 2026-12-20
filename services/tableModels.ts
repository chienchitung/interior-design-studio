import * as THREE from 'three';

// Work on a detached clone only. The catalog tabletop, apron, legs and bowl
// share a pivot. Keep chair backs at the outer edges of the measured set.
export function fitDiningTop(clone: THREE.Group, ratio: number) {
  const top = clone.getObjectByName('DiningTop');
  if (!top?.parent || !Number.isFinite(ratio) || ratio <= 0 || ratio >= 1) return false;
  const parts = top.parent.children;
  if (!parts.some((p) => p.name.startsWith('Chair_'))) return false;
  const table = parts.filter((p) => /^(DiningTop|DiningApron|TableLeg_|TableBowl)/.test(p.name));
  clone.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(clone);
  const surface = new THREE.Box3().setFromObject(top);
  const scale = ((bounds.max.z - bounds.min.z) * ratio) / (surface.max.z - surface.min.z);
  if (!Number.isFinite(scale) || scale < 0.55 || scale > 1.45) return false;
  // The shipped assets have axis-aligned roots and baked part positions.
  const center = top.parent.worldToLocal(surface.getCenter(new THREE.Vector3())).z;
  for (const part of table) {
    part.position.z = center + (part.position.z - center) * scale;
    part.scale.z *= scale;
  }
  clone.updateMatrixWorld(true);
  return true;
}

// Make a bevel independently of the plan corner radius. Scaling the round
// catalog table into an ellipse would lose the straight portions of the top.
export function buildCoffeeTable(
  group: THREE.Group,
  width: number,
  depth: number,
  corner: number,
  wood: THREE.Material,
  metal: THREE.Material,
) {
  function add(
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
  ) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  function slab(name: string, w: number, d: number, bottom: number, height: number) {
    const bevel = 0.004;
    const x = w / 2 - bevel,
      z = d / 2 - bevel;
    const r = Math.min(x, z, Math.max(0.005, corner * Math.min(w, d) - bevel));
    const outline = new THREE.Shape();
    outline.moveTo(-x + r, -z);
    outline.lineTo(x - r, -z);
    outline.absarc(x - r, -z + r, r, -Math.PI / 2, 0, false);
    outline.lineTo(x, z - r);
    outline.absarc(x - r, z - r, r, 0, Math.PI / 2, false);
    outline.lineTo(-x + r, z);
    outline.absarc(-x + r, z - r, r, Math.PI / 2, Math.PI, false);
    outline.lineTo(-x, -z + r);
    outline.absarc(-x + r, -z + r, r, Math.PI, Math.PI * 1.5, false);
    outline.closePath();
    const geometry = new THREE.ExtrudeGeometry(outline, {
      depth: height - 2 * bevel,
      curveSegments: 10,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 3,
    });
    geometry.rotateX(-Math.PI / 2);
    // Keep the full top inside one grain tile, away from the wrap seam.
    const uv = geometry.getAttribute('uv'),
      position = geometry.getAttribute('position');
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, 0.5 + (0.98 * position.getX(i)) / w, 0.5 + (0.98 * position.getZ(i)) / d);
    add(name, geometry, wood, 0, bottom + bevel, 0);
  }
  slab('CoffeeTop', width, depth, 0.345, 0.035);
  slab('CoffeeShelf', width * 0.83, depth * 0.8, 0.115, 0.018);
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const x = sx * width * 0.29,
        z = sz * depth * 0.22;
      add('CoffeeLeg', new THREE.CylinderGeometry(0.025, 0.016, 0.321, 16), wood, x, 0.1845, z);
      add('CoffeeFoot', new THREE.CylinderGeometry(0.016, 0.016, 0.024, 16), metal, x, 0.012, z);
    }
}

// Desk and chair have separate footprints. Fit the desktop from the rear
// edge and the seat from the front edge without changing the combined bounds.
export function fitDesk(
  clone: THREE.Group,
  profile: Extract<import('../types').PlanFurnitureProfile, { kind: 'desk' }>,
) {
  const top = clone.getObjectByName('DeskTop');
  const { topDepthRatio, seatDepthRatio, seatWidthRatio, seatOffset } = profile;
  if (
    !top?.parent ||
    ![topDepthRatio, seatDepthRatio, seatWidthRatio, seatOffset].every(Number.isFinite) ||
    Math.min(topDepthRatio, seatWidthRatio, seatDepthRatio) <= 0 ||
    topDepthRatio + seatDepthRatio > 1 ||
    Math.abs(seatOffset) + seatWidthRatio / 2 > 0.5
  )
    return false;
  clone.updateMatrixWorld(true);
  const parent = top.parent;
  const chair = parent.children.filter((p) => /^(DeskChair|Chair)/.test(p.name));
  if (!chair.length) return false;
  // Both catalog variants have baked vertices under one axis-aligned parent.
  const bounds = (parts: THREE.Object3D[]) => {
    const b = new THREE.Box3();
    for (const p of parts) b.expandByObject(p);
    return b.applyMatrix4(parent.matrixWorld.clone().invert());
  };
  const surface = bounds([top]),
    seat = bounds(chair);
  const w = surface.max.x - surface.min.x,
    d = seat.max.z - surface.min.z;
  const topScale = (d * topDepthRatio) / (surface.max.z - surface.min.z);
  const sx = (w * seatWidthRatio) / (seat.max.x - seat.min.x);
  const sz = (d * seatDepthRatio) / (seat.max.z - seat.min.z);
  if (![sx, sz, topScale].every((n) => Number.isFinite(n) && n > 0)) return false;
  const cx = (surface.min.x + surface.max.x) / 2 + w * seatOffset;
  for (const part of parent.children) {
    const seated = chair.includes(part);
    const fixed = seated ? seat.max.z : surface.min.z,
      scale = seated ? sz : topScale;
    part.position.z = fixed + (part.position.z - fixed) * scale;
    part.scale.z *= scale;
    if (seated) {
      part.position.x = cx + (part.position.x - (seat.max.x + seat.min.x) / 2) * sx;
      part.scale.x *= sx;
    }
  }
  clone.updateMatrixWorld(true);
  return true;
}
