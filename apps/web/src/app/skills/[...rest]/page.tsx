import { redirect } from 'next/navigation';

/** Legacy skills deep links: the library is now in-page; go to /skills. */
export default function LegacySkillsRoutePage(): never {
  redirect('/skills');
}
