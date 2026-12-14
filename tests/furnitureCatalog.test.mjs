import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  applyStyleToGlbSlots,
  computeAssetFitScale,
  matchBlenderMaterialSlot,
  parseFurnitureManifest,
  selectAssetUrlForQuality,
} from '../services/furnitureCatalog.ts';

test('matchBlenderMaterialSlot recognizes semantic slot prefixes and preserves custom materials', () => {
  assert.equal(matchBlenderMaterialSlot('mat_fabric'), 'mat_fabric');
  assert.equal(matchBlenderMaterialSlot('mat_fabric.001'), 'mat_fabric');
  assert.equal(matchBlenderMaterialSlot('mat_accent_pillow'), 'mat_accent');
  assert.equal(matchBlenderMaterialSlot('mat_wood'), 'mat_wood');
  assert.equal(matchBlenderMaterialSlot('mat_cabinet'), 'mat_cabinet');
  assert.equal(matchBlenderMaterialSlot('mat_metal_brass'), 'mat_metal');
  assert.equal(matchBlenderMaterialSlot('mat_ceramic'), 'mat_ceramic');
  assert.equal(matchBlenderMaterialSlot('mat_foliage'), 'mat_foliage');
  assert.equal(matchBlenderMaterialSlot('custom_baked_leather'), null);
  assert.equal(matchBlenderMaterialSlot(''), null);
});

test('applyStyleToGlbSlots recolors semantic Blender slots without mutating custom materials', () => {
  const root = new THREE.Group();
  const fabricMat = new THREE.MeshStandardMaterial({ name: 'mat_fabric', color: 0xffffff, roughness: 0.4 });
  const woodMat = new THREE.MeshStandardMaterial({ name: 'mat_wood', color: 0xffffff, roughness: 0.3 });
  const metalMat = new THREE.MeshStandardMaterial({ name: 'mat_metal', color: 0xffffff, metalness: 0.2 });
  const customMat = new THREE.MeshStandardMaterial({ name: 'custom_baked_marble', color: 0x123456, roughness: 0.25 });

  const meshFabric = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), fabricMat);
  const meshWood = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), woodMat);
  const meshMetal = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), metalMat);
  const meshCustom = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), customMat);
  root.add(meshFabric, meshWood, meshMetal, meshCustom);

  const count = applyStyleToGlbSlots(root, {
    fabricHex: 0xe6dfd3,
    accentHex: 0x6f8274,
    woodHex: 0xc9a378,
    metalHex: 0xcfb27c,
  });

  assert.equal(count, 3);
  assert.equal((meshFabric.material).color.getHex(), 0xe6dfd3);
  assert.ok((meshFabric.material).roughness >= 0.82);
  assert.equal((meshWood.material).color.getHex(), 0xc9a378);
  assert.equal((meshMetal.material).color.getHex(), 0xcfb27c);
  assert.ok((meshMetal.material).metalness >= 0.72);
  // Custom material stays untouched
  assert.equal((meshCustom.material).color.getHex(), 0x123456);
});

test('parseFurnitureManifest and selectAssetUrlForQuality pick high vs mobile LODs cleanly', () => {
  const manifest = parseFurnitureManifest({
    version: 1,
    updatedAt: '2026-12-14',
    assets: {
      living_sofa: {
        kind: 'living_sofa',
        label: '北歐布藝三人沙發',
        lodHighUrl: 'living_sofa.high.glb',
        lodMobileUrl: 'living_sofa.mobile.glb',
        dimensionsCm: { width: 234, depth: 88, height: 84 },
      },
      invalid_entry: { kind: 'invalid_entry' },
    },
  });

  assert.equal(Object.keys(manifest.assets).length, 1);
  assert.equal(
    selectAssetUrlForQuality(manifest.assets.living_sofa, 'high', '/models/furniture/'),
    '/models/furniture/living_sofa.high.glb',
  );
  assert.equal(
    selectAssetUrlForQuality(manifest.assets.living_sofa, 'standard', '/models/furniture/'),
    '/models/furniture/living_sofa.mobile.glb',
  );
  assert.equal(selectAssetUrlForQuality(manifest.assets.missing, 'high'), null);
});

test('computeAssetFitScale fits Blender asset envelope to target parametric dimensions', () => {
  const fit = computeAssetFitScale({ x: 2.0, y: 0.8, z: 0.9 }, { width: 240, depth: 90, height: 80 });
  assert.ok(Math.abs(fit.sx - 1.2) < 1e-6);
  assert.ok(Math.abs(fit.sy - 1.0) < 1e-6);
  assert.ok(Math.abs(fit.sz - 1.0) < 1e-6);
});
