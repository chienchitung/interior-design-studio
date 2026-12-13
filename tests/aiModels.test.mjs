import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IMAGE_MODEL,
  IMAGE_MODEL_OPTIONS,
  IMAGE_MODEL_SETTING,
  IMAGE_MODELS,
  MODEL_SETTING,
  TEXT_MODEL_OPTIONS,
  TEXT_MODELS,
  selectedImageModel,
  selectedModel,
} from '../services/aiModels.ts';

function withMockLocalStorage(initial, fn) {
  const store = new Map(Object.entries(initial));
  const previous = globalThis.localStorage;
  globalThis.localStorage = {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
  };
  try {
    fn(store);
  } finally {
    if (previous === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = previous;
    }
  }
}

test('aiModels exposes latest Gemini 4 text models and Nano Banana 3 image models as defaults', () => {
  assert.equal(TEXT_MODELS[0], 'gemini-4-hydrogen');
  assert.ok(TEXT_MODELS.includes('gemini-4-neon'));
  assert.ok(TEXT_MODELS.includes('gemini-4-carbon'));
  assert.ok(TEXT_MODELS.includes('gemini-3.8-flash'));

  assert.equal(IMAGE_MODEL, 'gemini-nano-banana-3');
  assert.equal(IMAGE_MODELS[0], 'gemini-nano-banana-3');
  assert.ok(IMAGE_MODELS.includes('gemini-nano-banana-2.1'));
  assert.ok(IMAGE_MODELS.includes('gemini-3-pro-image'));
  assert.ok(IMAGE_MODELS.includes('gemini-3.1-flash-image'));
  assert.ok(IMAGE_MODELS.includes('gemini-3.1-flash-lite-image'));

  assert.equal(TEXT_MODEL_OPTIONS.length, TEXT_MODELS.length);
  assert.equal(IMAGE_MODEL_OPTIONS.length, IMAGE_MODELS.length);
});

test('selectedModel and selectedImageModel work safely when localStorage is unavailable', () => {
  const previous = globalThis.localStorage;
  delete globalThis.localStorage;
  try {
    assert.equal(selectedModel(), 'gemini-4-hydrogen');
    assert.equal(selectedImageModel(), 'gemini-nano-banana-3');
  } finally {
    if (previous !== undefined) globalThis.localStorage = previous;
  }
});

test('selectedModel and selectedImageModel honor valid stored values and fall back on legacy IDs', () => {
  withMockLocalStorage(
    {
      [MODEL_SETTING]: 'gemini-4-carbon',
      [IMAGE_MODEL_SETTING]: 'gemini-nano-banana-2.1',
    },
    () => {
      assert.equal(selectedModel(), 'gemini-4-carbon');
      assert.equal(selectedImageModel(), 'gemini-nano-banana-2.1');
    },
  );

  // Legacy model IDs previously stored in a user's browser auto-upgrade to latest defaults
  withMockLocalStorage(
    {
      [MODEL_SETTING]: 'gemini-3.5-flash',
      [IMAGE_MODEL_SETTING]: 'gemini-3.1-flash-image-preview',
    },
    () => {
      assert.equal(selectedModel(), 'gemini-4-hydrogen');
      assert.equal(selectedImageModel(), 'gemini-nano-banana-3');
    },
  );
});
