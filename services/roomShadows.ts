import * as THREE from 'three';
import type { buildFloorPlanModel } from './floorPlanModel.ts';
import { insidePolygon } from './planRooms.ts';
import type { Point2D } from '../types';

type WallPiece = ReturnType<typeof buildFloorPlanModel>['pieces'][number];

// One transparent mesh for the short falloff at floor/wall joints. Only the
// solid parts of walls receive a strip. Doorways remain open at floor level.
export function wallContactShadow(pieces: WallPiece[], outline: Point2D[]) {
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  for (const piece of pieces) {
    if (piece.opening && piece.sill < 9) continue;
    const c = Math.cos(piece.angle),
      s = Math.sin(piece.angle);
    for (const side of [-1, 1]) {
      const inset = piece.thickness / 2;
      if (
        outline.length &&
        !insidePolygon(outline, piece.x + s * side * (inset + 2), piece.z + c * side * (inset + 2))
      )
        continue;
      const start = positions.length / 3;
      for (const [distance, alpha] of [
        [0, 0.32],
        [3, 0.16],
        [9, 0.055],
        [22, 0],
      ]) {
        const v = (inset + distance) * side;
        for (const u of [-piece.length / 2, piece.length / 2]) {
          positions.push((piece.x + c * u + s * v) / 100, 0.003, (piece.z - s * u + c * v) / 100);
          colors.push(1, 1, 1, alpha);
        }
      }
      for (let i = start; i < start + 6; i += 2) indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    }
  }
  if (!positions.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  const material = new THREE.MeshBasicMaterial({
    color: 0x36291f,
    transparent: true,
    depthWrite: false,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  material.forceSinglePass = true;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'WallContactShadow';
  mesh.userData.isContactShadow = true;
  mesh.raycast = () => {};
  return mesh;
}
