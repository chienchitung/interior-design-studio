import * as THREE from 'three';

export interface DimensionCalloutSpec {
  widthCm: number;
  depthCm: number;
  heightCm: number;
  centerX: number;
  centerZ: number;
  baseY: number;
  rotationY: number;
}

export interface DimensionLineSegments {
  widthLine: [[number, number, number], [number, number, number]];
  depthLine: [[number, number, number], [number, number, number]];
  heightLine: [[number, number, number], [number, number, number]];
  widthLabelPos: [number, number, number];
  depthLabelPos: [number, number, number];
  heightLabelPos: [number, number, number];
}

/**
 * Pure geometric layout of architectural width / depth / height callout rails in
 * furniture-local metres (centered at x=0, z=0, resting at y=0).
 */
export function computeDimensionCalloutGeometry(
  widthCm: number,
  depthCm: number,
  heightCm: number,
): DimensionLineSegments {
  const halfW = Math.max(0.1, widthCm / 200);
  const halfD = Math.max(0.1, depthCm / 200);
  const h = Math.max(0.1, heightCm / 100);
  const offset = 0.28; // 28 cm clear of furniture footprint
  const railY = 0.022;

  return {
    widthLine: [
      [-halfW, railY, halfD + offset],
      [halfW, railY, halfD + offset],
    ],
    depthLine: [
      [halfW + offset, railY, -halfD],
      [halfW + offset, railY, halfD],
    ],
    heightLine: [
      [halfW + offset, 0, -halfD - 0.08],
      [halfW + offset, h, -halfD - 0.08],
    ],
    widthLabelPos: [0, railY + 0.14, halfD + offset + 0.06],
    depthLabelPos: [halfW + offset + 0.06, railY + 0.14, 0],
    heightLabelPos: [halfW + offset + 0.06, h + 0.14, -halfD - 0.08],
  };
}

function createDimensionBadgeSprite(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 288;
  canvas.height = 80;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const padX = 12;
    const padY = 10;
    const w = canvas.width - padX * 2;
    const h = canvas.height - padY * 2;
    const r = 18;
    ctx.fillStyle = 'rgba(18, 18, 20, 0.94)';
    ctx.strokeStyle = 'rgba(213, 224, 200, 0.52)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(padX + r, padY);
    ctx.lineTo(padX + w - r, padY);
    ctx.quadraticCurveTo(padX + w, padY, padX + w, padY + r);
    ctx.lineTo(padX + w, padY + h - r);
    ctx.quadraticCurveTo(padX + w, padY + h, padX + w - r, padY + h);
    ctx.lineTo(padX + r, padY + h);
    ctx.quadraticCurveTo(padX, padY + h, padX, padY + h - r);
    ctx.lineTo(padX, padY + r);
    ctx.quadraticCurveTo(padX, padY, padX + r, padY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.font = '700 32px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#f4f1ea';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.86, 0.24, 1);
  sprite.renderOrder = 35;
  sprite.raycast = () => {};
  return sprite;
}

/**
 * Builds an IKEA-inspired 3D architectural dimension overlay (width, depth, height rails
 * with crisp perpendicular ticks and Warm Obsidian callout pills) around the selected furniture.
 */
export function createDimensionCalloutGroup(spec: DimensionCalloutSpec): THREE.Group {
  const group = new THREE.Group();
  group.name = 'FurnitureDimensionCallouts';
  group.userData = { isHelperOverlay: true };
  group.position.set(spec.centerX, spec.baseY, spec.centerZ);
  group.rotation.y = spec.rotationY;

  const geom = computeDimensionCalloutGeometry(spec.widthCm, spec.depthCm, spec.heightCm);
  const tick = 0.05;
  const vertices: number[] = [];

  const pushSeg = (a: [number, number, number], b: [number, number, number]) => {
    vertices.push(a[0], a[1], a[2], b[0], b[1], b[2]);
  };

  // Width line + end ticks
  pushSeg(geom.widthLine[0], geom.widthLine[1]);
  pushSeg(
    [geom.widthLine[0][0], geom.widthLine[0][1], geom.widthLine[0][2] - tick],
    [geom.widthLine[0][0], geom.widthLine[0][1], geom.widthLine[0][2] + tick],
  );
  pushSeg(
    [geom.widthLine[1][0], geom.widthLine[1][1], geom.widthLine[1][2] - tick],
    [geom.widthLine[1][0], geom.widthLine[1][1], geom.widthLine[1][2] + tick],
  );

  // Depth line + end ticks
  pushSeg(geom.depthLine[0], geom.depthLine[1]);
  pushSeg(
    [geom.depthLine[0][0] - tick, geom.depthLine[0][1], geom.depthLine[0][2]],
    [geom.depthLine[0][0] + tick, geom.depthLine[0][1], geom.depthLine[0][2]],
  );
  pushSeg(
    [geom.depthLine[1][0] - tick, geom.depthLine[1][1], geom.depthLine[1][2]],
    [geom.depthLine[1][0] + tick, geom.depthLine[1][1], geom.depthLine[1][2]],
  );

  // Height line + top/bottom ticks
  pushSeg(geom.heightLine[0], geom.heightLine[1]);
  pushSeg(
    [geom.heightLine[0][0] - tick, geom.heightLine[0][1], geom.heightLine[0][2]],
    [geom.heightLine[0][0] + tick, geom.heightLine[0][1], geom.heightLine[0][2]],
  );
  pushSeg(
    [geom.heightLine[1][0] - tick, geom.heightLine[1][1], geom.heightLine[1][2]],
    [geom.heightLine[1][0] + tick, geom.heightLine[1][1], geom.heightLine[1][2]],
  );

  const lineGeom = new THREE.BufferGeometry();
  lineGeom.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  const lineMat = new THREE.LineBasicMaterial({
    color: 0xd5e0c8,
    transparent: true,
    opacity: 0.9,
    depthTest: false,
  });
  const lines = new THREE.LineSegments(lineGeom, lineMat);
  lines.renderOrder = 30;
  lines.raycast = () => {};
  group.add(lines);

  if (typeof document !== 'undefined') {
    const wSprite = createDimensionBadgeSprite(`寬 ${Math.round(spec.widthCm)} cm`);
    wSprite.position.set(...geom.widthLabelPos);
    group.add(wSprite);

    const dSprite = createDimensionBadgeSprite(`深 ${Math.round(spec.depthCm)} cm`);
    dSprite.position.set(...geom.depthLabelPos);
    group.add(dSprite);

    if (spec.heightCm >= 12) {
      const hSprite = createDimensionBadgeSprite(`高 ${Math.round(spec.heightCm)} cm`);
      hSprite.position.set(...geom.heightLabelPos);
      group.add(hSprite);
    }
  }

  return group;
}

export function disposeDimensionCalloutGroup(group: THREE.Group | null) {
  if (!group) return;
  group.traverse((obj) => {
    if (obj instanceof THREE.LineSegments) {
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    } else if (obj instanceof THREE.Sprite) {
      const mat = obj.material as THREE.SpriteMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
  });
}
