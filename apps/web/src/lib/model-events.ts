/** Window event fired whenever the configured model providers change. */
export const MODELS_UPDATED_EVENT = 'oteam:models-updated';

export function notifyModelsUpdated(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(MODELS_UPDATED_EVENT));
}
