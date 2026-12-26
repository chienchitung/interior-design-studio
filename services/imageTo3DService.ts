/**
 * Optional BYOK Image-to-3D Single-Furniture Generation Service.
 *
 * Converts a user-supplied furniture photo (or cropped reference) into a real binary `.glb`
 * asset using Tripo3D API v2 or Meshy API v1, returning a standard `File` that plugs directly
 * into `loadCustomGlbFile` / `FloorPlanEmptyViewer` (with automatic floor grounding, scale
 * normalization, 360° rotation, and IndexedDB persistence).
 */

export type ImageTo3DProvider = 'tripo3d' | 'meshy';

export interface ImageTo3DProviderMeta {
  id: ImageTo3DProvider;
  label: string;
  badge: string;
  keyPlaceholder: string;
  docsUrl: string;
  costHint: string;
  description: string;
}

export const IMAGE_TO_3D_PROVIDERS: ImageTo3DProviderMeta[] = [
  {
    id: 'tripo3d',
    label: 'Tripo3D v2.5（推薦）',
    badge: '高擬真 PBR',
    keyPlaceholder: 'tsk_...',
    docsUrl: 'https://platform.tripo3d.ai/api-keys',
    costHint: '約 NT$5–10 / 件（依官方點數）',
    description: '單張家具照片約 25–45 秒生成帶完整 PBR 貼圖的寫實 .glb 模型。',
  },
  {
    id: 'meshy',
    label: 'Meshy Image-to-3D v1',
    badge: '快速預覽',
    keyPlaceholder: 'msy_...',
    docsUrl: 'https://app.meshy.ai/api-keys',
    costHint: '約 NT$6–14 / 件（依官方點數）',
    description: '支援單件家具去背建模與 PBR 材質，適合特殊造型單椅或燈具。',
  },
];

export const IMAGE_TO_3D_PROVIDER_KEY = 'roomwise.imageTo3D.provider';
export const IMAGE_TO_3D_API_KEY_STORAGE = 'roomwise.imageTo3D.apiKey';

export interface ImageTo3DSettings {
  provider: ImageTo3DProvider;
  apiKey: string;
}

export interface ImageTo3DProgress {
  stage: 'uploading' | 'queued' | 'generating' | 'downloading' | 'done';
  percent: number;
  message: string;
}

export interface Generate3DOptions {
  provider?: ImageTo3DProvider;
  apiKey?: string;
  modelName?: string;
  onProgress?: (progress: ImageTo3DProgress) => void;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}

export function getImageTo3DSettings(): ImageTo3DSettings {
  try {
    const rawProvider = typeof localStorage !== 'undefined' ? localStorage.getItem(IMAGE_TO_3D_PROVIDER_KEY) : null;
    const provider: ImageTo3DProvider = rawProvider === 'meshy' ? 'meshy' : 'tripo3d';
    const apiKey = typeof localStorage !== 'undefined' ? (localStorage.getItem(IMAGE_TO_3D_API_KEY_STORAGE) ?? '').trim() : '';
    return { provider, apiKey };
  } catch {
    return { provider: 'tripo3d', apiKey: '' };
  }
}

export function saveImageTo3DSettings(settings: ImageTo3DSettings): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(IMAGE_TO_3D_PROVIDER_KEY, settings.provider);
    const trimmed = settings.apiKey.trim();
    if (trimmed) {
      localStorage.setItem(IMAGE_TO_3D_API_KEY_STORAGE, trimmed);
    } else {
      localStorage.removeItem(IMAGE_TO_3D_API_KEY_STORAGE);
    }
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}

export function clearImageTo3DKey(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(IMAGE_TO_3D_API_KEY_STORAGE);
  } catch {
    // Ignore storage errors
  }
}

export function hasImageTo3DKey(): boolean {
  return getImageTo3DSettings().apiKey.length > 0;
}

export function isValidGlbBinary(bytes: Uint8Array): boolean {
  // Binary glTF 2.0 magic header: ASCII "glTF" (0x67, 0x6C, 0x54, 0x46) and minimum 20-byte header
  return (
    bytes.length >= 20 &&
    bytes[0] === 0x67 &&
    bytes[1] === 0x6c &&
    bytes[2] === 0x54 &&
    bytes[3] === 0x46
  );
}

function fileToDataUri(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof FileReader !== 'undefined') {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(new Error('無法讀取上傳的家具圖片。'));
      reader.readAsDataURL(file);
      return;
    }
    file
      .arrayBuffer()
      .then((buf) => {
        const mime = file.type || 'image/png';
        const b64 = Buffer.from(buf).toString('base64');
        resolve(`data:${mime};base64,${b64}`);
      })
      .catch(reject);
  });
}

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('已取消 3D 模型生成。', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('已取消 3D 模型生成。', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function generateViaTripo3D(
  imageFile: File,
  apiKey: string,
  opts: Required<Pick<Generate3DOptions, 'fetchImpl' | 'pollIntervalMs' | 'maxPollAttempts'>> &
    Pick<Generate3DOptions, 'onProgress' | 'signal'>,
): Promise<string> {
  const { fetchImpl, pollIntervalMs, maxPollAttempts, onProgress, signal } = opts;
  const authHeaders = { Authorization: `Bearer ${apiKey}` };

  onProgress?.({ stage: 'uploading', percent: 10, message: '正在上傳家具圖片至 Tripo3D…' });
  const form = new FormData();
  form.append('file', imageFile, imageFile.name || 'furniture.png');
  const uploadRes = await fetchImpl('https://api.tripo3d.ai/v2/openapi/upload', {
    method: 'POST',
    headers: authHeaders,
    body: form,
    signal,
  });
  if (!uploadRes.ok) {
    throw new Error(`Tripo3D 上傳失敗（HTTP ${uploadRes.status}），請確認 API Key 是否有效。`);
  }
  const uploadJson = (await uploadRes.json()) as { data?: { image_token?: string } };
  const imageToken = uploadJson.data?.image_token;
  if (!imageToken) throw new Error('Tripo3D 未回傳 image_token。');

  onProgress?.({ stage: 'queued', percent: 20, message: '已送出 3D 建模任務，排隊中…' });
  const ext = (imageFile.name.split('.').pop() || 'png').toLowerCase().replace('jpeg', 'jpg');
  const taskRes = await fetchImpl('https://api.tripo3d.ai/v2/openapi/task', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'image_to_model',
      file: { type: ext === 'jpg' || ext === 'webp' ? ext : 'png', file_token: imageToken },
      pbr: true,
    }),
    signal,
  });
  if (!taskRes.ok) {
    throw new Error(`Tripo3D 建立任務失敗（HTTP ${taskRes.status}）。`);
  }
  const taskJson = (await taskRes.json()) as { data?: { task_id?: string } };
  const taskId = taskJson.data?.task_id;
  if (!taskId) throw new Error('Tripo3D 未回傳 task_id。');

  for (let attempt = 0; attempt < maxPollAttempts; attempt++) {
    await waitMs(pollIntervalMs, signal);
    const pollRes = await fetchImpl(`https://api.tripo3d.ai/v2/openapi/task/${encodeURIComponent(taskId)}`, {
      method: 'GET',
      headers: authHeaders,
      signal,
    });
    if (!pollRes.ok) {
      throw new Error(`Tripo3D 查詢任務狀態失敗（HTTP ${pollRes.status}）。`);
    }
    const pollJson = (await pollRes.json()) as {
      data?: {
        status?: string;
        progress?: number;
        output?: { model?: string; pbr_model?: string };
      };
    };
    const status = pollJson.data?.status ?? '';
    const pct = Math.max(22, Math.min(90, 20 + Math.round((pollJson.data?.progress ?? 0) * 0.7)));
    if (status === 'success') {
      const modelUrl = pollJson.data?.output?.pbr_model || pollJson.data?.output?.model;
      if (!modelUrl) throw new Error('Tripo3D 任務已完成但未附帶 GLB 模型連結。');
      return modelUrl;
    }
    if (status === 'failed' || status === 'cancelled' || status === 'unknown') {
      throw new Error(`Tripo3D 3D 建模失敗（狀態：${status}）。`);
    }
    onProgress?.({ stage: 'generating', percent: pct, message: `正在建立 3D 網格與 PBR 貼圖（${pct}%）…` });
  }
  throw new Error('Tripo3D 3D 模型生成逾時，請稍後再試。');
}

async function generateViaMeshy(
  imageFile: File,
  apiKey: string,
  opts: Required<Pick<Generate3DOptions, 'fetchImpl' | 'pollIntervalMs' | 'maxPollAttempts'>> &
    Pick<Generate3DOptions, 'onProgress' | 'signal'>,
): Promise<string> {
  const { fetchImpl, pollIntervalMs, maxPollAttempts, onProgress, signal } = opts;
  const authHeaders = { Authorization: `Bearer ${apiKey}` };

  onProgress?.({ stage: 'uploading', percent: 12, message: '正在編碼家具圖片並送往 Meshy…' });
  const imageUrl = await fileToDataUri(imageFile);
  const taskRes = await fetchImpl('https://api.meshy.ai/openapi/v1/image-to-3d', {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      image_url: imageUrl,
      enable_pbr: true,
      should_remesh: true,
      should_texture: true,
    }),
    signal,
  });
  if (!taskRes.ok) {
    throw new Error(`Meshy 建立任務失敗（HTTP ${taskRes.status}），請確認 API Key 是否有效。`);
  }
  const taskJson = (await taskRes.json()) as { result?: string };
  const taskId = taskJson.result;
  if (!taskId) throw new Error('Meshy 未回傳任務 ID。');

  onProgress?.({ stage: 'queued', percent: 22, message: 'Meshy 任務已建立，生成中…' });
  for (let attempt = 0; attempt < maxPollAttempts; attempt++) {
    await waitMs(pollIntervalMs, signal);
    const pollRes = await fetchImpl(`https://api.meshy.ai/openapi/v1/image-to-3d/${encodeURIComponent(taskId)}`, {
      method: 'GET',
      headers: authHeaders,
      signal,
    });
    if (!pollRes.ok) {
      throw new Error(`Meshy 查詢任務失敗（HTTP ${pollRes.status}）。`);
    }
    const pollJson = (await pollRes.json()) as {
      status?: string;
      progress?: number;
      model_urls?: { glb?: string };
      task_error?: { message?: string };
    };
    const status = pollJson.status ?? '';
    const pct = Math.max(24, Math.min(90, 20 + Math.round((pollJson.progress ?? 0) * 0.7)));
    if (status === 'SUCCEEDED') {
      const modelUrl = pollJson.model_urls?.glb;
      if (!modelUrl) throw new Error('Meshy 任務已完成但未附帶 GLB 連結。');
      return modelUrl;
    }
    if (status === 'FAILED' || status === 'EXPIRED' || status === 'CANCELED') {
      throw new Error(pollJson.task_error?.message || `Meshy 3D 建模失敗（狀態：${status}）。`);
    }
    onProgress?.({ stage: 'generating', percent: pct, message: `正在建立 3D 網格與 PBR 貼圖（${pct}%）…` });
  }
  throw new Error('Meshy 3D 模型生成逾時，請稍後再試。');
}

/**
 * End-to-end single-furniture Image-to-3D pipeline returning a verified `.glb` File.
 */
export async function generateCustom3DFurnitureFromImage(
  imageFile: File,
  options: Generate3DOptions = {},
): Promise<File> {
  const stored = getImageTo3DSettings();
  const provider = options.provider ?? stored.provider;
  const apiKey = (options.apiKey ?? stored.apiKey).trim();
  if (!apiKey) {
    throw new Error('尚未設定 Image-to-3D API Key，請先至右上角「AI 設定」填入 Tripo3D 或 Meshy 金鑰。');
  }
  if (!imageFile || imageFile.size === 0) {
    throw new Error('請先選擇一張家具照片。');
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const pollIntervalMs = options.pollIntervalMs ?? 2500;
  const maxPollAttempts = options.maxPollAttempts ?? 60;

  const glbUrl =
    provider === 'meshy'
      ? await generateViaMeshy(imageFile, apiKey, {
          fetchImpl,
          pollIntervalMs,
          maxPollAttempts,
          onProgress: options.onProgress,
          signal: options.signal,
        })
      : await generateViaTripo3D(imageFile, apiKey, {
          fetchImpl,
          pollIntervalMs,
          maxPollAttempts,
          onProgress: options.onProgress,
          signal: options.signal,
        });

  options.onProgress?.({ stage: 'downloading', percent: 94, message: '正在下載並驗證 .glb 3D 模型…' });
  const glbRes = await fetchImpl(glbUrl, { method: 'GET', signal: options.signal });
  if (!glbRes.ok) {
    throw new Error(`下載生成的 .glb 模型失敗（HTTP ${glbRes.status}）。`);
  }
  const bytes = new Uint8Array(await glbRes.arrayBuffer());
  if (!isValidGlbBinary(bytes)) {
    throw new Error('下載的檔案不是合法的二進位 glTF 2.0 (.glb) 模型。');
  }

  const baseName = (options.modelName || imageFile.name.replace(/\.[^.]+$/, '') || 'ai-furniture')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_');
  const file = new File([bytes], `${baseName}.glb`, { type: 'model/gltf-binary' });
  options.onProgress?.({ stage: 'done', percent: 100, message: '專屬 3D 家具生成完成，已自動匯入房間！' });
  return file;
}
