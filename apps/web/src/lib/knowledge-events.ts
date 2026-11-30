export const KNOWLEDGE_UPDATED_EVENT = 'oteam:knowledge-updated';

export function notifyKnowledgeUpdated(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(KNOWLEDGE_UPDATED_EVENT));
}
