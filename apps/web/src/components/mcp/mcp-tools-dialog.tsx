'use client';

import { useEffect, useState, type ReactElement } from 'react';
import type { McpServerView, McpToolInfo } from '@oteam/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { OteamMark } from '@/components/brand/oteam-mark';
import { api, pollMcpTest } from '@/lib/api';
import { notifyMcpUpdated } from '@/lib/mcp-events';
import { useI18n } from '@/i18n';

/** Test a server's connection and choose which of its tools agents may use. */
export function McpToolsDialog({
  server,
  onClose,
  onUpdated,
}: {
  server: McpServerView;
  onClose: () => void;
  onUpdated: (row: McpServerView) => void;
}): ReactElement {
  const { t } = useI18n();
  const [tools, setTools] = useState<McpToolInfo[]>(server.toolsCache);
  const [disabled, setDisabled] = useState<Set<string>>(
    () =>
      new Set(
        Object.entries(server.toolPolicy)
          .filter(([, entry]) => entry.enabled === false)
          .map(([name]) => name),
      ),
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setTools(server.toolsCache);
    setDisabled(
      new Set(
        Object.entries(server.toolPolicy)
          .filter(([, entry]) => entry.enabled === false)
          .map(([name]) => name),
      ),
    );
    setError('');
  }, [server]);

  async function runTest(): Promise<void> {
    setLoading(true);
    setError('');
    try {
      await api.testMcpServer(server.id);
      await pollMcpTest(server.id);
      const fresh = await api.mcpServer(server.id);
      const tools = fresh.toolsCache;
      setTools(tools);
      setDisabled((prev) => {
        const next = new Set<string>();
        for (const name of prev) {
          if (tools.some((tool) => tool.name === name)) next.add(name);
        }
        return next;
      });
      notifyMcpUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('settings.mcp.testFailed'));
    } finally {
      setLoading(false);
    }
  }

  function toggle(name: string): void {
    setDisabled((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  async function savePolicy(): Promise<void> {
    setSaving(true);
    setError('');
    try {
      const toolPolicy: Record<string, { enabled: boolean }> = {};
      for (const tool of tools) {
        toolPolicy[tool.name] = { enabled: !disabled.has(tool.name) };
      }
      const row = await api.updateMcpServer(server.id, { toolPolicy });
      notifyMcpUpdated();
      onUpdated(row);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('settings.updateFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-[520px] gap-5 rounded-2xl p-6">
        <DialogHeader className="space-y-2">
          <DialogTitle className="text-lg font-normal">
            {t('settings.mcp.toolsTitle', { name: server.name })}
          </DialogTitle>
          <DialogDescription className="text-sm leading-relaxed">
            {t('settings.mcp.toolsHint')}
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground">
            {t('settings.mcp.toolCount', { n: tools.length })}
          </span>
          <Button
            type="button"
            variant="outline"
            className="h-9 rounded-xl px-4 text-xs font-normal"
            disabled={loading}
            onClick={() => void runTest()}
          >
            {loading ? t('settings.mcp.testing') : t('settings.mcp.test')}
          </Button>
        </div>
        <div className="max-h-64 overflow-y-auto">
          {loading ? (
            <div className="flex flex-col items-center gap-2 py-6">
              <OteamMark animated className="size-7" />
              <p className="text-center text-sm text-muted-foreground">
                {t('settings.mcp.testing')}
              </p>
            </div>
          ) : error ? (
            <p className="py-6 text-center text-sm text-destructive">{error}</p>
          ) : tools.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {t('settings.mcp.noTools')}
            </p>
          ) : (
            <div className="space-y-1">
              {tools.map((tool) => (
                <label
                  key={tool.name}
                  className="flex cursor-pointer items-start gap-3 rounded-lg px-2 py-2 text-sm transition-colors hover:bg-[var(--oteam-nav-hover)]"
                >
                  <input
                    type="checkbox"
                    checked={!disabled.has(tool.name)}
                    onChange={() => toggle(tool.name)}
                    className="mt-0.5 size-4 cursor-pointer accent-foreground"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-xs">{tool.name}</span>
                    {tool.description ? (
                      <span className="block truncate text-xs text-muted-foreground">
                        {tool.description}
                      </span>
                    ) : null}
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>
        <div className="flex items-center justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            className="h-10 rounded-xl px-5 text-sm font-normal"
            onClick={onClose}
          >
            {t('settings.cancel')}
          </Button>
          <Button
            type="button"
            className="h-10 rounded-xl px-5 text-sm font-normal"
            disabled={saving || tools.length === 0}
            onClick={() => void savePolicy()}
          >
            {saving ? t('settings.saving') : t('settings.mcp.saveTools')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}