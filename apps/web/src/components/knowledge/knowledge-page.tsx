'use client';

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type {
  Agent,
  KnowledgeBaseSummary,
  KnowledgeCitation,
  KnowledgeDocumentSummary,
  KnowledgeSearchResult,
} from '@oteam/shared';
import { BookOpen, FileText, Loader2, Lock, Plus, RefreshCw, Search, Trash2, Upload, Users } from 'lucide-react';
import { KNOWLEDGE_DOCUMENT_ACCEPT } from '@oteam/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { SkillsPageHeader } from '@/components/skills/skills-page-header';
import { KNOWLEDGE_UPDATED_EVENT, notifyKnowledgeUpdated } from '@/lib/knowledge-events';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const KNOWLEDGE_FIELD_CLASS =
  'border-[0.5px] border-[#D9DCE1] shadow-none focus-visible:border-[#B9BEC4] focus-visible:ring-0 dark:border-[#43454A] dark:focus-visible:border-[#5A5D63]';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface KnowledgePageProps {
  agents: Agent[];
  currentUserId: string;
  initialBaseId?: string;
  onBaseOpen?: (id: string | null) => void;
}

export function KnowledgePage({ agents, currentUserId, initialBaseId, onBaseOpen }: KnowledgePageProps): ReactElement {
  const { t } = useI18n();
  const [bases, setBases] = useState<KnowledgeBaseSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(initialBaseId ?? null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingBase, setEditingBase] = useState<KnowledgeBaseSummary | undefined>();
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async (): Promise<boolean> => {
    try {
      const next = await api.knowledgeBases();
      setBases(next);
      setError('');
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  async function refresh(): Promise<void> {
    const ok = await load();
    setToast(ok ? t('knowledge.refreshSuccess') : t('knowledge.refreshFailed'));
  }

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    void load();
    window.addEventListener(KNOWLEDGE_UPDATED_EVENT, load);
    return () => window.removeEventListener(KNOWLEDGE_UPDATED_EVENT, load);
  }, [load]);

  useEffect(() => {
    setSelectedId(initialBaseId ?? null);
  }, [initialBaseId]);

  function selectBase(id: string | null): void {
    setSelectedId(id);
    onBaseOpen?.(id);
  }

  const selected = bases.find((base) => base.id === selectedId);

  // The embedded knowledge view owns the browser tab title while it is open.
  useEffect(() => {
    document.title = selected ? `${selected.name} - oteam` : `${t('knowledge.title')} - oteam`;
  }, [selected, t]);

  const visible = bases.filter((base) =>
    `${base.name} ${base.description}`.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <>
      {selected !== undefined ? (
        <>
          <SkillsPageHeader right={null} backLabel={t('knowledge.back')} onBack={() => selectBase(null)} />
          <div className="mx-auto w-full max-w-6xl px-4 pb-16 pt-5 sm:px-6 sm:pt-6">
            <KnowledgeDetail
              base={selected}
              isOwner={selected.ownerId === currentUserId}
              agents={agents}
              onEdit={() => { setEditingBase(selected); setEditorOpen(true); }}
              onDeleted={() => {
                selectBase(null);
                notifyKnowledgeUpdated();
                void load();
              }}
              onChanged={() => {
                notifyKnowledgeUpdated();
                void load();
              }}
            />
          </div>
        </>
      ) : (
        <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
          <div className="mb-7 flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
                <BookOpen className="size-6 text-primary" />
                {t('knowledge.title')}
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">{t('knowledge.manage')}</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="icon" onClick={() => void refresh()} aria-label={t('knowledge.refresh')} className="cursor-pointer">
                <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
              </Button>
              <Button className="cursor-pointer" onClick={() => { setEditingBase(undefined); setEditorOpen(true); }}>
                <Plus className="mr-1.5 size-4" />
                {t('knowledge.create')}
              </Button>
            </div>
          </div>
          <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('knowledge.searchPlaceholder')}
                className="h-10 rounded-xl border-[0.5px] border-[#D9DCE1] pl-9 text-sm font-normal shadow-none placeholder:font-normal focus-visible:border-[#B9BEC4] focus-visible:ring-0 dark:border-[#43454A] dark:focus-visible:border-[#5A5D63]"
              />
            </div>
          </div>
          {error !== '' ? (
            <Card className="border-destructive/40">
              <CardContent className="flex items-center justify-between gap-3 py-5">
                <span className="text-sm text-destructive">{error}</span>
                <Button variant="outline" size="sm" onClick={() => void load()}>{t('knowledge.retry')}</Button>
              </CardContent>
            </Card>
          ) : loading ? (
            <div className="flex justify-center py-20"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>
          ) : visible.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="py-16 text-center text-sm text-muted-foreground">{t('knowledge.empty')}</CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {visible.map((base) => (
                <button
                  key={base.id}
                  type="button"
                  onClick={() => selectBase(base.id)}
                  className="cursor-pointer rounded-2xl border bg-card p-5 text-left transition-colors hover:border-primary/40 hover:bg-accent/40"
                >
                  <div className="flex items-start justify-between gap-3">
                    <CardTitle className="text-base">{base.name}</CardTitle>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                      {t(`knowledge.visibility.${base.visibility}`)}
                    </span>
                  </div>
                  <p className="mt-2 line-clamp-2 min-h-10 text-sm text-muted-foreground">{base.description || t('knowledge.noDescription')}</p>
                  <p className="mt-4 text-xs text-muted-foreground">
                    {t('knowledge.documentCount', { ready: base.readyDocumentCount, total: base.documentCount })}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <KnowledgeBaseEditor base={editingBase} open={editorOpen} onClose={() => setEditorOpen(false)} onSaved={() => {
        setEditorOpen(false);
        notifyKnowledgeUpdated();
        void load();
      }} />

      {toast ? (
        <div className="fixed bottom-6 left-1/2 z-[70] -translate-x-1/2 rounded-full bg-[#0F1115] px-4 py-2 text-xs text-white shadow-lg dark:bg-[#F9FAFB] dark:text-[#0F1115]">
          {toast}
        </div>
      ) : null}
    </>
  );
}

function KnowledgeBaseEditor({ base, open, onClose, onSaved }: { base?: KnowledgeBaseSummary; open: boolean; onClose: () => void; onSaved: () => void }): ReactElement {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'private' | 'team'>('private');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(base?.name ?? '');
    setDescription(base?.description ?? '');
    setVisibility(base?.visibility ?? 'private');
    setError('');
  }, [base, open]);

  async function save(): Promise<void> {
    if (!name.trim()) return;
    setSaving(true);
    setError('');
    try {
      if (base) {
        await api.updateKnowledgeBase(base.id, { name: name.trim(), description, visibility });
      } else {
        await api.createKnowledgeBase({ name: name.trim(), description, visibility });
      }
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{base ? t('knowledge.editTitle') : t('knowledge.createTitle')}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2"><Label htmlFor="kb-name">{t('knowledge.name')}</Label><Input id="kb-name" value={name} onChange={(event) => setName(event.target.value)} className={KNOWLEDGE_FIELD_CLASS} /></div>
          <div className="space-y-2"><Label htmlFor="kb-description">{t('knowledge.description')}</Label><Textarea id="kb-description" value={description} onChange={(event) => setDescription(event.target.value)} className={KNOWLEDGE_FIELD_CLASS} /></div>
          <div className="space-y-2">
            <Label>{t('knowledge.visibility')}</Label>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('knowledge.visibility')}>
              {(['private', 'team'] as const).map((option) => {
                const active = visibility === option;
                const Icon = option === 'private' ? Lock : Users;
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setVisibility(option)}
                    className={cn(
                      'flex cursor-pointer items-start gap-2.5 rounded-xl border-[0.5px] px-3 py-2.5 text-left text-sm transition-colors',
                      active
                        ? 'border-transparent bg-[var(--oteam-nav-hover)] text-foreground'
                        : 'border-[#D9DCE1] bg-background text-muted-foreground hover:bg-[var(--oteam-nav-hover)] hover:text-foreground dark:border-[#43454A]',
                    )}
                  >
                    <Icon className="mt-0.5 size-4 shrink-0" />
                    <span className="min-w-0">
                      <span className="block font-medium">{t(`knowledge.visibility.${option}`)}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{t(`knowledge.visibility.${option}Hint`)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          {error !== '' ? <p className="text-sm text-destructive">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>{t('knowledge.cancel')}</Button>
            <Button disabled={saving || !name.trim()} onClick={() => void save()}>{saving ? t('knowledge.saving') : t('knowledge.save')}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function KnowledgeDetail({ base, isOwner, agents, onEdit, onDeleted, onChanged }: {
  base: KnowledgeBaseSummary;
  isOwner: boolean;
  agents: Agent[];
  onEdit: () => void;
  onDeleted: () => void;
  onChanged: () => void;
}): ReactElement {
  const { t } = useI18n();
  const [documents, setDocuments] = useState<KnowledgeDocumentSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [question, setQuestion] = useState('');
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<KnowledgeSearchResult | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteName, setDeleteName] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deleteDoc, setDeleteDoc] = useState<KnowledgeDocumentSummary | null>(null);
  const [deletingDoc, setDeletingDoc] = useState(false);
  const [deleteDocError, setDeleteDocError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      setDocuments(await api.knowledgeDocuments(base.id));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [base.id]);

  useEffect(() => { void load(); }, [load]);
  const hasActiveJobs = documents.some((doc) => ['queued', 'indexing', 'processing', 'deleting'].includes(doc.status));
  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, [hasActiveJobs, load]);

  async function upload(files: File[]): Promise<void> {
    if (files.length === 0) return;
    setUploading(true);
    setError('');
    const failures: string[] = [];
    for (const file of files) {
      try {
        await api.uploadKnowledgeDocument(base.id, file);
      } catch (err) {
        failures.push(`${file.name}: ${errorMessage(err)}`);
      }
    }
    onChanged();
    await load();
    if (failures.length > 0) setError(failures.join('；'));
    setUploading(false);
    if (fileRef.current) fileRef.current.value = '';
  }

  async function search(): Promise<void> {
    if (!question.trim()) return;
    setSearching(true);
    setError('');
    try {
      setResult(await api.searchKnowledge([base.id], question.trim()));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSearching(false);
    }
  }

  async function removeBase(): Promise<void> {
    if (deleteName !== base.name) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api.deleteKnowledgeBase(base.id);
      setDeleteOpen(false);
      onDeleted();
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  async function removeDocument(): Promise<void> {
    if (deleteDoc === null) return;
    setDeletingDoc(true);
    setDeleteDocError('');
    try {
      await api.deleteKnowledgeDocument(deleteDoc.id);
      setDeleteDoc(null);
      onChanged();
      await load();
    } catch (err) {
      setDeleteDocError(errorMessage(err));
    } finally {
      setDeletingDoc(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold">{base.name}</h2>
          <p className="text-sm text-muted-foreground">{base.description}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isOwner ? <Button variant="outline" className="cursor-pointer" onClick={onEdit}>{t('knowledge.edit')}</Button> : null}
          {isOwner ? <Button variant="outline" className="cursor-pointer" onClick={() => setShareOpen(true)}>{t('knowledge.share')}</Button> : null}
          {isOwner ? <Button className="cursor-pointer" disabled={uploading} onClick={() => fileRef.current?.click()}>
            {uploading ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : <Upload className="mr-1.5 size-4" />}
            {t('knowledge.upload')}
          </Button> : null}
          {isOwner ? <Button variant="ghost" size="icon" className="cursor-pointer" aria-label={t('knowledge.deleteBase')} disabled={deleting} onClick={() => { setDeleteName(''); setDeleteError(''); setDeleteOpen(true); }}>
            {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4 text-destructive" />}
          </Button> : null}
          <input
            ref={fileRef}
            type="file"
            accept={KNOWLEDGE_DOCUMENT_ACCEPT}
            multiple
            className="hidden"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = '';
              void upload(files);
            }}
          />
        </div>
      </div>

      {error !== '' ? <p className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</p> : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(280px,1fr)]">
        <Card>
          <CardHeader><CardTitle className="text-base">{t('knowledge.documents')}</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {loading ? <Loader2 className="size-5 animate-spin text-muted-foreground" /> : documents.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{t('knowledge.noDocuments')}</p>
            ) : documents.map((doc) => (
              <div key={doc.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
                <div className="flex min-w-0 items-center gap-3">
                  <FileText className="size-5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{doc.originalName}</p>
                    <p className="text-xs text-muted-foreground">{formatBytes(doc.size)} · {t(`knowledge.status.${doc.status}`)}</p>
                  </div>
                </div>
                <div className="flex gap-1">
                  {doc.pageCount > 0 ? <Button variant="ghost" size="sm" className="cursor-pointer" onClick={() => void api.openKnowledgePdf(doc.id).catch((err) => setError(errorMessage(err)))}>{t('knowledge.openPdf')}</Button> : null}
                  {doc.status === 'failed' ? <Button variant="outline" size="sm" className="cursor-pointer" onClick={() => void api.reindexKnowledgeDocument(doc.id).then(() => { onChanged(); void load(); }).catch((err) => setError(errorMessage(err)))}>{t('knowledge.retry')}</Button> : null}
                  {isOwner ? <Button variant="ghost" size="icon" className="cursor-pointer" aria-label={t('knowledge.delete')} onClick={() => { setDeleteDocError(''); setDeleteDoc(doc); }}><Trash2 className="size-4 text-destructive" /></Button> : null}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">{t('knowledge.test')}</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Textarea value={question} onChange={(event) => setQuestion(event.target.value)} placeholder={t('knowledge.questionPlaceholder')} rows={4} className={KNOWLEDGE_FIELD_CLASS} />
            <Button className="w-full cursor-pointer" disabled={searching || !question.trim()} onClick={() => void search()}>
              {searching ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : <Search className="mr-1.5 size-4" />}
              {t('knowledge.search')}
            </Button>
            {result !== null ? (
              <div className="space-y-2 text-sm">
                <p className="text-xs text-muted-foreground">{t('knowledge.searchSummary', { count: result.citations.length, duration: result.durationMs })}</p>
                {result.citations.map((citation) => <CitationCard key={citation.id} citation={citation} />)}
                {result.citations.length === 0 ? <p className="text-muted-foreground">{t('knowledge.noEvidence')}</p> : null}
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <KnowledgeShareDialog base={base} agents={agents} open={shareOpen} onClose={() => setShareOpen(false)} onSaved={() => { setShareOpen(false); onChanged(); }} />

      <Dialog open={deleteOpen} onOpenChange={(next) => { if (!next && !deleting) setDeleteOpen(false); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('knowledge.deleteBaseTitle')}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">{t('knowledge.deleteBaseWarning', { name: base.name })}</p>
            <div className="space-y-2">
              <Label htmlFor="kb-delete-name">{t('knowledge.deleteBaseInputLabel')}</Label>
              <Input
                id="kb-delete-name"
                value={deleteName}
                onChange={(event) => setDeleteName(event.target.value)}
                placeholder={base.name}
                autoComplete="off"
                className={KNOWLEDGE_FIELD_CLASS}
              />
            </div>
            {deleteError !== '' ? <p className="text-sm text-destructive">{deleteError}</p> : null}
            <div className="flex justify-end gap-2">
              <Button variant="outline" className="cursor-pointer" disabled={deleting} onClick={() => setDeleteOpen(false)}>{t('knowledge.cancel')}</Button>
              <Button variant="destructive" className="cursor-pointer" disabled={deleting || deleteName !== base.name} onClick={() => void removeBase()}>
                {deleting ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : null}
                {t('knowledge.deleteBaseAction')}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteDoc !== null} onOpenChange={(next) => { if (!next && !deletingDoc) setDeleteDoc(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('knowledge.deleteDocTitle')}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">{t('knowledge.deleteDocWarning', { name: deleteDoc?.originalName ?? '' })}</p>
            {deleteDocError !== '' ? <p className="text-sm text-destructive">{deleteDocError}</p> : null}
            <div className="flex justify-end gap-2">
              <Button variant="outline" className="cursor-pointer" disabled={deletingDoc} onClick={() => setDeleteDoc(null)}>{t('knowledge.cancel')}</Button>
              <Button variant="destructive" className="cursor-pointer" disabled={deletingDoc} onClick={() => void removeDocument()}>
                {deletingDoc ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : null}
                {t('knowledge.deleteBaseAction')}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function CitationCard({ citation, index }: { citation: KnowledgeCitation; index?: number }): ReactElement {
  const { t } = useI18n();
  return (
    <button type="button" onClick={() => void api.openKnowledgePdf(citation.documentId, citation.pageIndex).catch(() => undefined)} className="w-full cursor-pointer rounded-xl border p-3 text-left transition-colors hover:bg-accent/50">
      <p className="text-xs font-medium">{index === undefined ? null : `[${index}] `}{citation.documentName} · {t('knowledge.page', { page: citation.pageIndex })}</p>
      <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-xs text-muted-foreground">{citation.snippet}</p>
    </button>
  );
}

function KnowledgeShareDialog({ base, agents, open, onClose, onSaved }: {
  base: KnowledgeBaseSummary;
  agents: Agent[];
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}): ReactElement {
  const { t } = useI18n();
  const [colleagues, setColleagues] = useState<{ id: string; name: string; email: string }[]>([]);
  const [selectedUsers, setSelectedUsers] = useState<string[]>(base.sharedWith?.map((user) => user.id) ?? []);
  const [selectedAgents, setSelectedAgents] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setSelectedUsers(base.sharedWith?.map((user) => user.id) ?? []);
    void Promise.all([api.knowledgeColleagues(), api.knowledgeAgents(base.id)])
      .then(([users, agentIds]) => {
        setColleagues(users);
        setSelectedAgents(agentIds);
      })
      .catch((err) => setError(errorMessage(err)));
  }, [base.id, base.sharedWith, open]);

  async function save(): Promise<void> {
    setSaving(true);
    setError('');
    try {
      await api.setKnowledgeShares(base.id, selectedUsers);
      await api.setKnowledgeAgents(base.id, selectedAgents);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>{t('knowledge.shareTitle')}</DialogTitle></DialogHeader>
        <div className="space-y-5">
          <div>
            <p className="mb-2 text-sm font-medium">{t('knowledge.shareUsers')}</p>
            <div className="space-y-2">
              {colleagues.map((user) => (
                <label key={user.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={selectedUsers.includes(user.id)} onChange={(event) => setSelectedUsers((ids) => event.target.checked ? [...ids, user.id] : ids.filter((id) => id !== user.id))} />
                  <span>{user.name}</span><span className="text-xs text-muted-foreground">{user.email}</span>
                </label>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm font-medium">{t('knowledge.myAgents')}</p>
            <div className="space-y-2">
              {agents.map((agent) => (
                <label key={agent.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={selectedAgents.includes(agent.id)} onChange={(event) => setSelectedAgents((ids) => event.target.checked ? [...ids, agent.id] : ids.filter((id) => id !== agent.id))} />
                  {agent.name}
                </label>
              ))}
            </div>
          </div>
          {error !== '' ? <p className="text-sm text-destructive">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>{t('knowledge.cancel')}</Button>
            <Button disabled={saving} onClick={() => void save()}>{saving ? t('knowledge.saving') : t('knowledge.save')}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
