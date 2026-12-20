import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
  FURNITURE_FINISH_PRESETS,
  getFurnitureFinishOptionsForKind,
  createFabricFurnitureMaterial,
} from '../services/pbrMaterials.ts';
import { applyStyleToGlbSlots } from '../services/furnitureCatalog.ts';
import {
  computeDimensionCalloutGeometry,
  createDimensionCalloutGroup,
  disposeDimensionCalloutGroup,
} from '../services/dimensionGuides.ts';

test('getFurnitureFinishOptionsForKind separates upholstery, casework, and decor items', () => {
  const sofaOpts = getFurnitureFinishOptionsForKind('living_sofa');
  assert.ok(sofaOpts.length >= 6);
  assert.ok(sofaOpts.every((o) => o.category === 'upholstery'));
  assert.ok(sofaOpts.some((o) => o.id === 'cognac_leather' && o.surface === 'leather'));

  const indexedBedOpts = getFurnitureFinishOptionsForKind('bedroom_bed#2');
  assert.equal(indexedBedOpts.length, sofaOpts.length);

  const tableOpts = getFurnitureFinishOptionsForKind('dining_set');
  assert.ok(tableOpts.length >= 5);
  assert.ok(tableOpts.every((o) => o.category === 'casework'));
  assert.ok(tableOpts.some((o) => o.id === 'matte_sage' && o.surface === 'matte'));

  const plantOpts = getFurnitureFinishOptionsForKind('plant');
  assert.deepEqual(plantOpts, []);
});

test('createFabricFurnitureMaterial applies leather specular/clearcoat vs physical fabric sheen', () => {
  const fabric = createFabricFurnitureMaterial(0xe6dfd3, 0.88, 'fabric');
  const leather = createFabricFurnitureMaterial(0x965a38, 0.38, 'leather');
  assert.ok(fabric instanceof THREE.MeshPhysicalMaterial);
  assert.equal(fabric.metalness, 0);
  assert.ok(fabric.roughness >= 0.8);
  assert.ok(fabric.sheen > 0.4);
  assert.ok(leather.roughness <= 0.42);
  assert.ok(leather.metalness > 0);
  assert.ok(leather.clearcoat > 0.1);
  assert.equal(leather.sheen, 0);
  assert.ok(leather.envMapIntensity > fabric.envMapIntensity);
  fabric.dispose();
  leather.dispose();
});

test('applyStyleToGlbSlots applies physical fabric sheen, leather clearcoat, studio_linen upgrade, and preserves vertexColors AO', () => {
  const sofaRoot = new THREE.Group();
  const origFabricMat = new THREE.MeshStandardMaterial({
    name: 'mat_fabric',
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0,
  });
  const origWoodMat = new THREE.MeshStandardMaterial({
    name: 'mat_wood',
    color: 0xffffff,
    roughness: 0.6,
    metalness: 0.02,
  });
  const origLinenMat = new THREE.MeshStandardMaterial({
    name: 'studio_linen_warm',
    color: 0xe6ddd0,
    roughness: 0.88,
    metalness: 0,
  });
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const posCount = boxGeo.getAttribute('position').count;
  boxGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(posCount * 3).fill(0.8), 3));
  const sofaMesh = new THREE.Mesh(boxGeo, origFabricMat);
  const legMesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.1), origWoodMat);
  const duvetMesh = new THREE.Mesh(boxGeo.clone(), origLinenMat);
  sofaRoot.add(sofaMesh, legMesh, duvetMesh);

  const cognac = FURNITURE_FINISH_PRESETS.cognac_leather;
  const matteSage = FURNITURE_FINISH_PRESETS.matte_sage;
  applyStyleToGlbSlots(sofaRoot, {
    fabricHex: cognac.colorHex,
    accentHex: 0x6f8274,
    woodHex: matteSage.colorHex,
    cabinetHex: matteSage.colorHex,
    metalHex: 0xcfb27c,
    fabricSurface: 'leather',
    fabricRoughness: cognac.roughness,
    woodSurface: 'matte',
    woodRoughness: matteSage.roughness,
  });

  // Must clone/upgrade materials so cached GLB templates are never mutated
  assert.notEqual(sofaMesh.material, origFabricMat);
  assert.notEqual(legMesh.material, origWoodMat);
  assert.notEqual(duvetMesh.material, origLinenMat);

  const clonedFabric = sofaMesh.material;
  const clonedWood = legMesh.material;
  const upgradedLinen = duvetMesh.material;
  assert.ok(clonedFabric instanceof THREE.MeshPhysicalMaterial);
  assert.equal(clonedFabric.color.getHex(), cognac.colorHex);
  assert.ok(Math.abs(clonedFabric.roughness - cognac.roughness) < 1e-6);
  assert.ok(clonedFabric.clearcoat > 0.1);
  assert.equal(clonedFabric.vertexColors, true);
  assert.equal(clonedWood.color.getHex(), matteSage.colorHex);
  assert.ok(Math.abs(clonedWood.roughness - matteSage.roughness) < 1e-6);
  assert.ok(upgradedLinen instanceof THREE.MeshPhysicalMaterial);
  assert.ok(upgradedLinen.sheen > 0.4);
  assert.equal(upgradedLinen.vertexColors, true);

  origFabricMat.dispose();
  origWoodMat.dispose();
  origLinenMat.dispose();
  clonedFabric.dispose();
  clonedWood.dispose();
  upgradedLinen.dispose();
});

test('computeDimensionCalloutGeometry positions width, depth, and height rails accurately', () => {
  const geom = computeDimensionCalloutGeometry(220, 95, 82);
  // Width span: -1.1m to +1.1m (2.2m) offset 0.28m in front (+Z) of halfD (0.475m)
  assert.ok(Math.abs(geom.widthLine[0][0] - -1.1) < 1e-6);
  assert.ok(Math.abs(geom.widthLine[1][0] - 1.1) < 1e-6);
  assert.ok(Math.abs(geom.widthLine[0][2] - (0.475 + 0.28)) < 1e-6);

  // Depth span: -0.475m to +0.475m offset 0.28m to the right (+X) of halfW (1.1m)
  assert.ok(Math.abs(geom.depthLine[0][0] - (1.1 + 0.28)) < 1e-6);
  assert.ok(Math.abs(geom.depthLine[0][2] - -0.475) < 1e-6);
  assert.ok(Math.abs(geom.depthLine[1][2] - 0.475) < 1e-6);

  // Height span: 0m to 0.82m
  assert.equal(geom.heightLine[0][1], 0);
  assert.ok(Math.abs(geom.heightLine[1][1] - 0.82) < 1e-6);

  // Group builds cleanly in headless Node (without document) and marks itself as helper overlay
  const group = createDimensionCalloutGroup({
    widthCm: 220,
    depthCm: 95,
    heightCm: 82,
    centerX: 1.5,
    centerZ: -0.5,
    baseY: 0,
    rotationY: Math.PI / 4,
  });
  assert.equal(group.userData.isHelperOverlay, true);
  assert.equal(group.name, 'FurnitureDimensionCallouts');
  assert.ok(group.children.some((c) => c instanceof THREE.LineSegments));
  disposeDimensionCalloutGroup(group);
});
