import { createContext, useContext } from 'react';

/**
 * The current user's oteam home (`$OTEAM_HOME/<userId>`), derived from a
 * workspace path. Tool paths under it render as `~/...`; every other path stays
 * absolute. Null when no workspace is known yet.
 */
export const UserHomeContext = createContext<string | null>(null);

export function useUserHome(): string | null {
  return useContext(UserHomeContext);
}

const ENV_REFERENCE = /\$\{OTEAM_USER_HOME\}|\$OTEAM_USER_HOME/g;
const PATH_BOUNDARY = '(?=/|\\s|$|["\'`)\\]])';

/** Collapse the user home prefix (literal env reference or resolved path) to `~`. */
export function shortenDisplayPaths(text: string, userHome: string | null): string {
  let out = text.replace(ENV_REFERENCE, '~');
  if (userHome !== null && userHome !== '') {
    const escaped = userHome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escaped + PATH_BOUNDARY, 'g'), '~');
  }
  return out;
}

/** `$OTEAM_HOME/<userId>/<name>` → `$OTEAM_HOME/<userId>` (separator-agnostic). */
export function userHomeFromWorkspacePath(path: string | undefined): string | null {
  if (typeof path !== 'string' || path === '') return null;
  const home = path.replace(/[/\\][^/\\]+$/, '');
  return home === '' || home === path ? null : home;
}