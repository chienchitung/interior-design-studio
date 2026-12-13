export interface AiModelOption {
  id: string;
  label: string;
  badge?: string;
  description: string;
}

export const TEXT_MODEL_OPTIONS: readonly AiModelOption[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    badge: '最新預設',
    description: '高速多模態主力，適合日常設計對話、平面圖空間語境與好住檢查',
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    badge: '進階平衡',
    description: '前沿推理與快速回應兼具，適合複雜格局分析與多輪空間規劃',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    badge: '最強推理',
    description: '最高深度推理能力，適合複雜多圖結構檢核與細節規劃',
  },
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    badge: '輕量備援',
    description: '上一代輕量高速模型，適合低成本快速測試',
  },
];

export const IMAGE_MODEL_OPTIONS: readonly AiModelOption[] = [
  {
    id: 'gemini-nano-banana-3',
    label: 'Gemini Nano Banana 3',
    badge: '最新預設',
    description: '2026/12 最新 GA 預設生圖與修圖模型，支援精準分割與高解析渲染',
  },
  {
    id: 'gemini-nano-banana-2.1',
    label: 'Gemini Nano Banana 2.1',
    badge: '銳利穩定',
    description: 'Flash 級速度與成本，多輪修圖一致性與 4K 銳利度表現穩定',
  },
  {
    id: 'gemini-3-pro-image',
    label: 'Gemini 3 Pro Image',
    badge: '專業 4K',
    description: '推理驅動攝影棚級 4K 引擎，適合複雜室內構圖與精準建築透視',
  },
  {
    id: 'gemini-3.1-flash-image',
    label: 'Gemini 3.1 Flash Image',
    badge: 'NB2 正式版',
    description: 'Nano Banana 2 穩定版（取代舊 preview），輕量快速生圖',
  },
  {
    id: 'gemini-3.1-flash-lite-image',
    label: 'Gemini 3.1 Flash-Lite Image',
    badge: '極速草圖',
    description: '超低延遲（<2 秒）1K 輸出，適合快速測試多種風格方向',
  },
];

export const TEXT_MODELS: readonly string[] = TEXT_MODEL_OPTIONS.map((m) => m.id);
export const IMAGE_MODELS: readonly string[] = IMAGE_MODEL_OPTIONS.map((m) => m.id);
export const IMAGE_MODEL = IMAGE_MODELS[0];

export const MODEL_SETTING = 'interior-design-studio.textModel';
export const IMAGE_MODEL_SETTING = 'interior-design-studio.imageModel';

function readStorage(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function selectedModel(): string {
  const value = readStorage(MODEL_SETTING);
  return value && TEXT_MODELS.includes(value) ? value : TEXT_MODELS[0];
}

export function selectedImageModel(): string {
  const value = readStorage(IMAGE_MODEL_SETTING);
  return value && IMAGE_MODELS.includes(value) ? value : IMAGE_MODELS[0];
}
