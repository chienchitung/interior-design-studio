import * as THREE from 'three';

// A catalog model may have several nested transforms and disconnected parts.
export function measureFurniture(group: THREE.Group) {
  group.updateWorldMatrix(true, true);
  const box = new THREE.Box3();
  const parts: { minX: number; maxX: number; minY: number; maxY: number }[] = [];
  group.traverseVisible(child => {
    if (!(child instanceof THREE.Mesh) || child.userData.isContactShadow || child.userData.isInstallationDuct) return;
    const geometry = child.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const bounds = geometry.boundingBox.clone().applyMatrix4(child.matrixWorld);
    if (bounds.isEmpty()) return;
    box.union(bounds);
    const { min, max } = bounds;
    parts.push({ minX: min.x * 100, maxX: max.x * 100, minY: min.z * 100, maxY: max.z * 100 });
  });
  return { box, parts };
}

// Only operate on the export copy. Keep ductwork in the scene but outside the appliance bounds.
export function separateInstallationParts(root: THREE.Group) {
  const ducts: THREE.Object3D[] = [];
  root.traverse(object => {
    if (object.userData.isContactShadow) object.visible = false;
    if (object.userData.isInstallationDuct) ducts.push(object);
  });
  for (const duct of ducts) root.attach(duct);
}
