export const TEXT_MODELS = ['gemini-3.5-flash', 'gemini-3.8-flash'];
export const IMAGE_MODEL = 'gemini-3.1-flash-image-preview';
export const MODEL_SETTING = 'interior-design-studio.textModel';
export function selectedModel() {
  const value = localStorage.getItem(MODEL_SETTING);
  return value && TEXT_MODELS.includes(value) ? value : TEXT_MODELS[0];
}
