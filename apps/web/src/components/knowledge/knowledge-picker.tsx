'use client';

import { useState, type ReactElement } from 'react';
import type { KnowledgeBaseSummary } from '@oteam/shared';
import { BookOpen, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useI18n } from '@/i18n';

export function KnowledgePicker({ bases, value, onChange, onManage, loadFailed }: {
  bases: KnowledgeBaseSummary[];
  value: string[];
  onChange: (ids: string[]) => void;
  onManage: () => void;
  loadFailed: boolean;
}): ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button type="button" variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-xs text-muted-foreground" onClick={() => setOpen(true)}>
        <BookOpen className="size-3.5" />
        {t('chat.knowledge')}
        {value.length > 0 ? <span className="rounded-full bg-muted px-1.5 text-[10px]">{value.length}</span> : null}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('chat.knowledge')}</DialogTitle></DialogHeader>
          <div className="max-h-[50dvh] space-y-2 overflow-y-auto">
            {loadFailed ? <p className="text-sm text-destructive">{t('knowledge.loadFailed')}</p> : bases.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{t('knowledge.empty')}</p>
            ) : bases.map((base) => (
              <label key={base.id} className="flex cursor-pointer items-center gap-3 rounded-xl border p-3">
                <input type="checkbox" checked={value.includes(base.id)} onChange={(event) => onChange(event.target.checked ? [...value, base.id] : value.filter((id) => id !== base.id))} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{base.name}</span>
                  <span className="text-xs text-muted-foreground">{t('knowledge.documentCount', { ready: base.readyDocumentCount, total: base.documentCount })}</span>
                </span>
              </label>
            ))}
          </div>
          <Button type="button" variant="outline" onClick={() => { setOpen(false); onManage(); }}>
            <Settings2 className="mr-1.5 size-4" />{t('chat.knowledgeManage')}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
