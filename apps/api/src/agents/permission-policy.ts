/**
 * Permission ceiling for agent turns. The composer may request a mode, but the
 * deployment-wide cap (OTEAM_MAX_PERMISSION, default workspace-write) always
 * wins; invalid or missing requests fall back to workspace-write.
 *
 * Dependency-free and type-strip compatible so .mjs tests can import it
 * directly; PermissionMode is imported as a type only.
 */
import type { PermissionMode } from '@oteam/shared';

export const PERMISSION_MODES: readonly PermissionMode[] = [
  'read-only',
  'workspace-write',
  'danger-full-access',
];

export const DEFAULT_PERMISSION: PermissionMode = 'workspace-write';

const RANK: Record<PermissionMode, number> = {
  'read-only': 0,
  'workspace-write': 1,
  'danger-full-access': 2,
};

export function isPermissionMode(value: unknown): value is PermissionMode {
  return (
    typeof value === 'string' &&
    (PERMISSION_MODES as readonly string[]).includes(value)
  );
}

/** Deployment cap from OTEAM_MAX_PERMISSION; invalid values use the default. */
export function maxPermissionFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): PermissionMode {
  const raw = env.OTEAM_MAX_PERMISSION;
  return isPermissionMode(raw) ? raw : DEFAULT_PERMISSION;
}

export interface ClampPermissionOptions {
  isAdmin?: boolean;
  /** Hard cap; when omitted, admins may reach danger-full-access. */
  max?: PermissionMode;
}

export interface ClampPermissionResult {
  permission: PermissionMode;
  /** True when the request was lowered to the cap (caller should audit-log). */
  clamped: boolean;
}

export function clampPermission(
  requested: PermissionMode | undefined,
  options: ClampPermissionOptions = {},
): ClampPermissionResult {
  const max =
    options.max ??
    (options.isAdmin === true ? 'danger-full-access' : DEFAULT_PERMISSION);
  const base = isPermissionMode(requested) ? requested : DEFAULT_PERMISSION;
  if (RANK[base] <= RANK[max]) {
    return { permission: base, clamped: false };
  }
  return { permission: max, clamped: true };
}