/**
 * Memory Vault — Atlas's memory, in TWO distinct kinds (Stage 6, Phase 4).
 *
 *   1. DURABLE USER MEMORY — `project_memory_assertions` (schema v41). The user's
 *      own explicit claims, created through the ONE canonical repository
 *      (`createManualAssertion`). Manual entries carry the frozen fail-closed
 *      axes and origin `user_manual`. Editable state: active / retracted.
 *
 *   2. LEGACY MEMORY — the retired `atlas_memory` (v20) table. It is READ-ONLY
 *      here: no create, edit or delete. Legacy rows are kept for historical audit
 *      and were deliberately NOT auto-migrated into assertions (they lack trusted
 *      project scope, sourceClass, evidenceBasis, currentness and provenance).
 *
 * The two are NEVER presented as identical records.
 */

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Brain, Plus, Search, X, Bot, User, Lock, Archive } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { useToast } from '../components/ui/toast';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import { tauriAdapter } from '../lib/tauriAdapter';
import { listAllMemories, type AtlasMemoryEntry } from '../lib/atlasMemory';
import { listAssertions, retractAssertion } from '../lib/assertions/repository';
import { createMemoryVaultEntry, type MemoryVaultDraft } from '../lib/assertions/memoryVault';
import type { AssertionScope, ProjectMemoryAssertion } from '../lib/assertions/types';
import { formatDate } from '../lib/dateFormat';

interface ProjectOption {
  id: string;
  name: string;
}

// ============================================================================
// Durable assertion form
// ============================================================================

interface AssertionFormProps {
  projects: ProjectOption[];
  defaultScope: AssertionScope;
  defaultProjectId: string;
  onSave: (draft: MemoryVaultDraft) => void;
  onCancel: () => void;
}

function AssertionForm({ projects, defaultScope, defaultProjectId, onSave, onCancel }: AssertionFormProps) {
  const { t } = useTranslation(['misc', 'common']);
  const [content, setContent] = useState('');
  const [scope, setScope] = useState<AssertionScope>(defaultScope);
  const [projectId, setProjectId] = useState(defaultProjectId);

  return (
    <div className="space-y-4">
      <Textarea
        placeholder={t('misc:memoryVaultContentPlaceholder')}
        value={content}
        onChange={(e) => setContent(e.target.value)}
        rows={5}
        className="bg-white/5 border-white/10 resize-none text-sm"
      />
      <div className="grid grid-cols-2 gap-3">
        <Select value={scope} onValueChange={(v) => setScope(v as AssertionScope)}>
          <SelectTrigger className="bg-white/5 border-white/10">
            <SelectValue placeholder={t('misc:memoryVaultScopeLabel')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="global">{t('misc:memoryVaultScopeGlobal')}</SelectItem>
            <SelectItem value="project">{t('misc:memoryVaultScopeProject')}</SelectItem>
          </SelectContent>
        </Select>
        {scope === 'project' && (
          <Select value={projectId || '__none'} onValueChange={(v) => setProjectId(v === '__none' ? '' : v)}>
            <SelectTrigger className="bg-white/5 border-white/10">
              <SelectValue placeholder={t('misc:memoryVaultProjectPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none">{t('misc:memoryVaultProjectPlaceholder')}</SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">{t('misc:memoryVaultManualHonestyNote')}</p>
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="outline" size="sm" onClick={onCancel}>{t('common:cancel')}</Button>
        <Button
          size="sm"
          onClick={() => onSave({ content, scope, projectId: projectId || null })}
          disabled={!content.trim() || (scope === 'project' && !projectId)}
        >
          {t('misc:memoryVaultSaveMemory')}
        </Button>
      </div>
    </div>
  );
}

// ============================================================================
// Durable assertion card
// ============================================================================

function AssertionCard({
  assertion,
  projects,
  onRetract,
}: {
  assertion: ProjectMemoryAssertion;
  projects: ProjectOption[];
  onRetract: (a: ProjectMemoryAssertion) => void;
}) {
  const { t } = useTranslation(['misc']);
  const projectName = assertion.scope === 'project'
    ? (projects.find((p) => p.id === assertion.projectId)?.name ?? t('misc:memoryVaultStatProjectSpecific'))
    : t('misc:memoryVaultScopeGlobal');

  return (
    <div className="rounded-xl border p-4 space-y-3 bg-card/60 hover:bg-card/80 transition-colors border-sky-500/30">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          {assertion.origin === 'user_promoted' ? (
            <Bot className="h-3.5 w-3.5 text-sky-400 mt-0.5 shrink-0" />
          ) : (
            <User className="h-3.5 w-3.5 text-slate-400 mt-0.5 shrink-0" />
          )}
          <p className="text-sm leading-snug whitespace-pre-wrap">{assertion.content}</p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 text-[11px] text-muted-foreground hover:text-destructive shrink-0"
          onClick={() => onRetract(assertion)}
        >
          {t('misc:memoryVaultRetract')}
        </Button>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <Badge variant="outline" className="text-[10px] h-4 px-1.5">
          {assertion.origin === 'user_promoted'
            ? t('misc:memoryVaultOriginPromoted')
            : t('misc:memoryVaultOriginManual')}
        </Badge>
        <Badge variant="outline" className="text-[10px] h-4 px-1.5 text-slate-400">{projectName}</Badge>
        <span className="text-[10px] text-muted-foreground">{formatDate(assertion.promotedAt)}</span>
      </div>
    </div>
  );
}

// ============================================================================
// Legacy (read-only) card
// ============================================================================

function LegacyCard({ memory }: { memory: AtlasMemoryEntry }) {
  const { t } = useTranslation(['misc']);
  const [expanded, setExpanded] = useState(false);
  const preview = memory.content.length > 200 && !expanded
    ? memory.content.slice(0, 200).trimEnd() + '…'
    : memory.content;

  return (
    <div className="rounded-xl border border-amber-500/20 bg-card/50 p-4 space-y-2 opacity-90">
      <div className="flex items-start gap-2 min-w-0">
        <Lock className="h-3.5 w-3.5 text-amber-400/80 mt-0.5 shrink-0" />
        <h3 className="text-sm font-medium leading-snug text-muted-foreground">{memory.title}</h3>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <Badge variant="outline" className="text-[10px] h-4 px-1.5 text-amber-400 border-amber-400/30">
          {t('misc:memoryVaultLegacyReadOnly')}
        </Badge>
        <span className="text-[10px] text-muted-foreground">{formatDate(memory.createdAt)}</span>
      </div>
      <p className="text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap">{preview}</p>
      {memory.content.length > 200 && (
        <button className="text-[11px] text-sky-400 hover:underline" onClick={() => setExpanded(!expanded)}>
          {expanded ? t('misc:memoryVaultShowLess') : t('misc:memoryVaultShowMore')}
        </button>
      )}
    </div>
  );
}

// ============================================================================
// Main Page
// ============================================================================

export default function MemoryVault() {
  const { t } = useTranslation(['misc', 'common']);
  const { success, error: showError } = useToast();

  const [durable, setDurable] = useState<ProjectMemoryAssertion[]>([]);
  const [legacy, setLegacy] = useState<AtlasMemoryEntry[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  const [scope, setScope] = useState<AssertionScope>('global');
  const [scopeProjectId, setScopeProjectId] = useState('');

  const [showAdd, setShowAdd] = useState(false);
  const [retracting, setRetracting] = useState<ProjectMemoryAssertion | null>(null);

  const loadLegacy = useCallback(async () => {
    setLegacy(await listAllMemories());
  }, []);

  const loadDurable = useCallback(async () => {
    if (scope === 'global') {
      setDurable(await listAssertions({ scope: 'global' }));
    } else if (scopeProjectId) {
      setDurable(await listAssertions({ scope: 'project', projectId: scopeProjectId }));
    } else {
      setDurable([]);
    }
  }, [scope, scopeProjectId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [, projs] = await Promise.all([
          loadLegacy(),
          tauriAdapter.invoke<unknown[]>('project:list', undefined).catch(() => []),
        ]);
        const list = (projs ?? []).map((p) => {
          const row = p as Record<string, unknown>;
          return { id: String(row.id ?? ''), name: String(row.name ?? '') };
        });
        if (cancelled) return;
        setProjects(list);
        if (!scopeProjectId && list.length > 0) setScopeProjectId(list[0].id);
      } catch {
        if (!cancelled) showError(t('misc:memoryVaultLoadFailed'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // Run once: projects and the legacy listing do not depend on the durable scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { void loadDurable(); }, [loadDurable]);

  const handleCreate = async (draft: MemoryVaultDraft) => {
    const result = await createMemoryVaultEntry(draft);
    if (result.ok) {
      success(t('misc:memoryVaultSaved'));
      setShowAdd(false);
      await loadDurable();
    } else {
      showError(result.message);
    }
  };

  const handleRetract = async () => {
    if (!retracting) return;
    const result = await retractAssertion(retracting.id);
    if (result.ok) {
      success(t('misc:memoryVaultRetracted'));
      setRetracting(null);
      await loadDurable();
    } else {
      showError(result.message);
    }
  };

  const q = search.trim().toLowerCase();
  const filteredDurable = q ? durable.filter((a) => a.content.toLowerCase().includes(q)) : durable;
  const filteredLegacy = q
    ? legacy.filter((m) => m.title.toLowerCase().includes(q) || m.content.toLowerCase().includes(q))
    : legacy;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-white/5">
        <div className="flex items-center gap-3">
          <Brain className="h-5 w-5 text-primary/80" />
          <div>
            <h1 className="text-base font-semibold">{t('misc:memoryVaultTitle')}</h1>
            <p className="text-xs text-muted-foreground">{t('misc:memoryVaultSubtitle')}</p>
          </div>
        </div>
        <Button size="sm" onClick={() => setShowAdd(true)}>
          <Plus className="h-4 w-4 mr-1.5" />
          {t('misc:memoryVaultAddMemory')}
        </Button>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-2 px-6 py-3 border-b border-white/5 flex-wrap">
        <div className="relative flex-1 min-w-48 max-w-72">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder={t('misc:memoryVaultSearchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-8 text-xs bg-white/5 border-white/10"
          />
          {search && (
            <button className="absolute right-2.5 top-2" onClick={() => setSearch('')}>
              <X className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
          )}
        </div>

        <Select value={scope} onValueChange={(v) => setScope(v as AssertionScope)}>
          <SelectTrigger className="h-8 text-xs bg-white/5 border-white/10 w-36">
            <SelectValue placeholder={t('misc:memoryVaultScopeLabel')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="global">{t('misc:memoryVaultScopeGlobal')}</SelectItem>
            <SelectItem value="project">{t('misc:memoryVaultScopeProject')}</SelectItem>
          </SelectContent>
        </Select>

        {scope === 'project' && (
          <Select value={scopeProjectId || '__none'} onValueChange={(v) => setScopeProjectId(v === '__none' ? '' : v)}>
            <SelectTrigger className="h-8 text-xs bg-white/5 border-white/10 w-40">
              <SelectValue placeholder={t('misc:memoryVaultProjectPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none">{t('misc:memoryVaultProjectPlaceholder')}</SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-4 space-y-8">
        {/* Durable user memory */}
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <User className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold">{t('misc:memoryVaultDurableSectionTitle')}</h2>
            <span className="text-xs text-muted-foreground ml-auto">
              {filteredDurable.length === 1
                ? t('misc:memoryVaultCountOne', { n: filteredDurable.length })
                : t('misc:memoryVaultCountOther', { n: filteredDurable.length })}
            </span>
          </div>
          {loading ? (
            <div className="flex items-center justify-center h-24 text-muted-foreground text-sm">
              {t('misc:memoryVaultLoading')}
            </div>
          ) : filteredDurable.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('misc:memoryVaultDurableEmpty')}</p>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              {filteredDurable.map((a) => (
                <AssertionCard key={a.id} assertion={a} projects={projects} onRetract={setRetracting} />
              ))}
            </div>
          )}
        </section>

        {/* Legacy memory (read-only) */}
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Archive className="h-4 w-4 text-amber-400/80" />
            <h2 className="text-sm font-semibold">{t('misc:memoryVaultLegacySectionTitle')}</h2>
            <span className="text-xs text-muted-foreground">
              {t('misc:memoryVaultLegacyReadOnly')}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">{t('misc:memoryVaultLegacySubtitle')}</p>
          {loading ? (
            <div className="flex items-center justify-center h-24 text-muted-foreground text-sm">
              {t('misc:memoryVaultLoading')}
            </div>
          ) : filteredLegacy.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('misc:memoryVaultEmptyNone')}</p>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              {filteredLegacy.map((m) => <LegacyCard key={m.id} memory={m} />)}
            </div>
          )}
        </section>
      </div>

      {/* Add dialog */}
      <Dialog open={showAdd} onOpenChange={setShowAdd}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Brain className="h-4 w-4 text-primary" />
              {t('misc:memoryVaultAddDialogTitle')}
            </DialogTitle>
          </DialogHeader>
          <AssertionForm
            projects={projects}
            defaultScope={scope}
            defaultProjectId={scopeProjectId}
            onSave={handleCreate}
            onCancel={() => setShowAdd(false)}
          />
        </DialogContent>
      </Dialog>

      {/* Retract confirm */}
      <ConfirmDialog
        open={!!retracting}
        onOpenChange={(o) => { if (!o) setRetracting(null); }}
        title={t('misc:memoryVaultRetractTitle')}
        description={t('misc:memoryVaultRetractDescription')}
        onConfirm={handleRetract}
      />
    </div>
  );
}
