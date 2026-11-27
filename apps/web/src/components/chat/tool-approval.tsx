'use client';

import type { PermissionMode } from '@oteam/shared';
import { useI18n } from '@/i18n';

export interface ApprovalRequest {
  approvalId: string;
  toolName: string;
  args: unknown;
  /** Effective permission of the turn, when the server reported it. */
  permission?: PermissionMode;
}

/** Compact one-line preview shown under the headline (DSH command line style). */
function commandPreview(toolName: string, args: unknown): string {
  if (args !== null && typeof args === 'object') {
    const record = args as Record<string, unknown>;
    if (toolName === 'bash' || toolName === 'powershell') {
      if (typeof record.command === 'string' && record.command !== '') return record.command;
    }
    if (toolName === 'write' || toolName === 'edit' || toolName === 'read') {
      if (typeof record.path === 'string' && record.path !== '') return record.path;
    }
    for (const key of ['command', 'cmd', 'path', 'url', 'query', 'pattern']) {
      const value = record[key];
      if (typeof value === 'string' && value !== '') return value;
    }
    try {
      return JSON.stringify(record);
    } catch {
      return String(args);
    }
  }
  if (typeof args === 'string') return args;
  return args === undefined ? '' : String(args);
}

/**
 * Permission confirmation that takes over the composer area while a restricted
 * turn waits for one-time access to a write/shell tool.
 */
export function ToolApprovalCard({
  approval,
  permission,
  busy,
  onDecision,
}: {
  approval: ApprovalRequest;
  permission?: PermissionMode;
  busy: boolean;
  onDecision: (approved: boolean) => void;
}) {
  const { t } = useI18n();
  const command = commandPreview(approval.toolName, approval.args);
  const effective = approval.permission ?? permission;
  const scope =
    effective === 'workspace-write'
      ? t('chat.approval.scope.workspaceWrite')
      : effective === 'danger-full-access'
        ? t('chat.approval.scope.fullAccess')
        : t('chat.approval.scope.readOnly');

  return (
    <div
      role="group"
      aria-label={t('chat.approval.title')}
      aria-busy={busy}
      className="overflow-hidden rounded-[20px] border border-[#F7AD31] bg-white shadow-[0_4px_12px_rgba(0,0,0,0.02),0_2px_8px_rgba(0,0,0,0.04)] dark:border-[#F7AD31] dark:bg-[#2C2C2E]"
    >
      <div className="flex items-center gap-2 bg-[#FEF5E7] px-4 py-2.5 text-[13px] leading-[18px] text-[#F59E0B] dark:bg-[#27241F] dark:text-[#F7AD31]">
        <span className="inline-flex size-2.5 shrink-0 items-center justify-center">
          <span className="size-1.5 rounded-full bg-current" />
        </span>
        {t('chat.approval.waiting')}
      </div>

      <div className="flex flex-col gap-1.5 px-4 pt-3">
        <div className="text-[15px] font-medium leading-6 text-[#0F1115] dark:text-[#F9FAFB]">
          {t('chat.approval.headline', { tool: approval.toolName, scope })}
        </div>
        {command !== '' ? (
          <div className="whitespace-pre-wrap break-all font-mono text-[13px] leading-5 text-[#81858C] dark:text-[#ADB2B8]">
            {command}
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-end gap-2 px-4 py-3.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecision(false)}
          className="inline-flex h-9 cursor-pointer items-center justify-center rounded-[12px] px-3.5 text-sm text-[#0F1115] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.12)] transition-colors hover:bg-[rgba(38,49,72,0.06)] disabled:pointer-events-none disabled:opacity-40 dark:text-[#F9FAFB] dark:shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.16)] dark:hover:bg-white/[0.08]"
        >
          {t('chat.approval.reject')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecision(true)}
          className="inline-flex h-9 cursor-pointer items-center justify-center rounded-[12px] bg-[#0F1115] px-3.5 text-sm text-white transition-colors hover:bg-[#353638] disabled:pointer-events-none disabled:opacity-40 dark:bg-[#F9FAFB] dark:text-[#0F1115] dark:hover:bg-[#CFD3D6]"
        >
          {t('chat.approval.allow')}
        </button>
      </div>
    </div>
  );
}
