/**
 * Pure policy resolution for the sandbox layer. Reads only the passed env
 * snapshot and turn context so tests can drive every branch without touching
 * process.env. Host-side module (the sandbox child never imports this).
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { PermissionMode } from '@oteam/shared';
import type { SandboxMode, SandboxPolicy } from './sandbox';
import { DEFAULT_SANDBOX_LIMITS } from './sandbox';

export interface SandboxPolicyContext {
  /** Already clamped by permission-policy before reaching the sandbox. */
  permission: PermissionMode;
  userHome: string;
  workspacePath?: string;
}

const MODES: readonly SandboxMode[] = ['required', 'auto', 'off'];

export function parseSandboxMode(raw: string | undefined): SandboxMode {
  // Invalid values fail closed to required.
  return MODES.includes(raw as SandboxMode) ? (raw as SandboxMode) : 'required';
}

export function resolveSandboxPolicy(
  env: NodeJS.ProcessEnv,
  context: SandboxPolicyContext,
): SandboxPolicy {
  const oteamHome = env.OTEAM_HOME ?? join(homedir(), '.oteam');
  const runtimeDir = env.OTEAM_RUNTIME_DIR ?? join(oteamHome, '.runtime');
  return {
    backend: env.OTEAM_SANDBOX_BACKEND ?? 'bwrap',
    mode: parseSandboxMode(env.OTEAM_SANDBOX),
    permission: context.permission,
    // Network is open by default for every permission; OTEAM_AGENT_NETWORK=off
    // is the explicit opt-out.
    network: env.OTEAM_AGENT_NETWORK !== 'off',
    userHome: context.userHome,
    workspacePath: context.workspacePath ?? context.userHome,
    oteamHome,
    runtimeDir,
    bwrapPath: env.OTEAM_SANDBOX_BIN,
    nodePath: env.OTEAM_SANDBOX_NODE,
    dockerPath: env.OTEAM_SANDBOX_DOCKER_BIN,
    dockerImage: env.OTEAM_SANDBOX_DOCKER_IMAGE,
    limits: { ...DEFAULT_SANDBOX_LIMITS },
  };
}