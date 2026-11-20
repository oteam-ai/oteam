/** Window event fired whenever the user's skill library changes (e.g. install). */
export const SKILLS_UPDATED_EVENT = 'oteam:skills-updated';

export function notifySkillsUpdated(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(SKILLS_UPDATED_EVENT));
}