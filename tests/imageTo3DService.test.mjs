import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IMAGE_TO_3D_PROVIDERS,
  clearImageTo3DKey,
  generateCustom3DFurnitureFromImage,
  getImageTo3DSettings,
  hasImageTo3DKey,
  isValidGlbBinary,
  saveImageTo3DSettings,
} from '../services/imageTo3DService.ts';

function makeValidGlbBytes() {
  const bytes = new Uint8Array(24);
  bytes[0] = 0x67; // g
  bytes[1] = 0x6c; // l
  bytes[2] = 0x54; // T
  bytes[3] = 0x46; // F
  bytes[4] = 2; // version 2
  bytes[8] = 24; // total length
  return bytes;
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

test('isValidGlbBinary accepts valid glTF 2.0 magic header and rejects invalid buffers', () => {
  assert.equal(isValidGlbBinary(makeValidGlbBytes()), true);
  assert.equal(isValidGlbBinary(new Uint8Array([0x67, 0x6c, 0x54, 0x46])), false); // too short
  assert.equal(isValidGlbBinary(new Uint8Array(32)), false); // wrong magic
});

test('imageTo3D settings persist, switch providers, and clear cleanly in localStorage', () => {
  const origStorage = globalThis.localStorage;
  globalThis.localStorage = createMemoryStorage();
  try {
    assert.equal(IMAGE_TO_3D_PROVIDERS.length, 2);
    assert.equal(hasImageTo3DKey(), false);
    assert.deepEqual(getImageTo3DSettings(), { provider: 'tripo3d', apiKey: '' });

    saveImageTo3DSettings({ provider: 'meshy', apiKey: '  msy_test_123  ' });
    assert.equal(hasImageTo3DKey(), true);
    assert.deepEqual(getImageTo3DSettings(), { provider: 'meshy', apiKey: 'msy_test_123' });

    clearImageTo3DKey();
    assert.equal(hasImageTo3DKey(), false);
    assert.deepEqual(getImageTo3DSettings(), { provider: 'meshy', apiKey: '' });
  } finally {
    globalThis.localStorage = origStorage;
  }
});

test('generateCustom3DFurnitureFromImage completes Tripo3D v2 upload → task → poll → glb download', async () => {
  const glbBytes = makeValidGlbBytes();
  const calls = [];
  let pollCount = 0;

  const mockFetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET' });
    if (String(url).endsWith('/upload')) {
      return new Response(JSON.stringify({ data: { image_token: 'tok_abc' } }), { status: 200 });
    }
    if (String(url).endsWith('/task')) {
      return new Response(JSON.stringify({ data: { task_id: 'task_999' } }), { status: 200 });
    }
    if (String(url).includes('/task/task_999')) {
      pollCount++;
      if (pollCount === 1) {
        return new Response(JSON.stringify({ data: { status: 'running', progress: 45 } }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          data: { status: 'success', progress: 100, output: { pbr_model: 'https://cdn.example/chair.glb' } },
        }),
        { status: 200 },
      );
    }
    if (String(url) === 'https://cdn.example/chair.glb') {
      return new Response(glbBytes, { status: 200 });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const progressStages = [];
  const imgFile = new File([new Uint8Array([137, 80, 78, 71])], 'nordic-chair.png', { type: 'image/png' });
  const glbFile = await generateCustom3DFurnitureFromImage(imgFile, {
    provider: 'tripo3d',
    apiKey: 'tsk_demo',
    modelName: '北歐藤編單椅',
    fetchImpl: mockFetch,
    pollIntervalMs: 1,
    maxPollAttempts: 5,
    onProgress: (p) => progressStages.push(p.stage),
  });

  assert.equal(glbFile.name, '北歐藤編單椅.glb');
  assert.equal(glbFile.size, glbBytes.length);
  assert.ok(progressStages.includes('uploading'));
  assert.ok(progressStages.includes('generating'));
  assert.ok(progressStages.includes('done'));
  assert.equal(calls.length, 5);
});

test('generateCustom3DFurnitureFromImage completes Meshy v1 flow and rejects non-GLB binary payloads', async () => {
  const glbBytes = makeValidGlbBytes();
  const makeMeshyFetch = (payloadBytes) => async (url) => {
    if (String(url).endsWith('/v1/image-to-3d')) {
      return new Response(JSON.stringify({ result: 'meshy_task_1' }), { status: 200 });
    }
    if (String(url).endsWith('/v1/image-to-3d/meshy_task_1')) {
      return new Response(
        JSON.stringify({
          status: 'SUCCEEDED',
          progress: 100,
          model_urls: { glb: 'https://cdn.meshy.example/lamp.glb' },
        }),
        { status: 200 },
      );
    }
    if (String(url) === 'https://cdn.meshy.example/lamp.glb') {
      return new Response(payloadBytes, { status: 200 });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const imgFile = new File([new Uint8Array([1, 2, 3, 4])], 'lamp.png', { type: 'image/png' });
  const glbFile = await generateCustom3DFurnitureFromImage(imgFile, {
    provider: 'meshy',
    apiKey: 'msy_demo',
    fetchImpl: makeMeshyFetch(glbBytes),
    pollIntervalMs: 1,
    maxPollAttempts: 3,
  });
  assert.equal(glbFile.name, 'lamp.glb');

  await assert.rejects(
    () =>
      generateCustom3DFurnitureFromImage(imgFile, {
        provider: 'meshy',
        apiKey: 'msy_demo',
        fetchImpl: makeMeshyFetch(new TextEncoder().encode('<html>not a glb</html>')),
        pollIntervalMs: 1,
        maxPollAttempts: 3,
      }),
    /合法的二進位 glTF 2\.0/,
  );

  await assert.rejects(
    () => generateCustom3DFurnitureFromImage(imgFile, { provider: 'tripo3d', apiKey: '' }),
    /尚未設定/,
  );
});
