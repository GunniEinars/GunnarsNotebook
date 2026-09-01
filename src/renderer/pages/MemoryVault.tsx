/**
 * Memory Vault — Atlas's persistent knowledge base.
 *
 * Displays memories that Atlas has extracted from its own autonomous decisions,
 * plus manually added entries. Stored in the `atlas_memory` table (schema v20)
 * via the atlasMemory.ts service layer.
 *
 * Users can: view, edit, delete, and manually add memory entries.
 */

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Brain, Plus, Trash2, Edit2, Search, X, Bot, User } from 'lucide-react';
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
import {
  listAllMemories,
  saveManualMemory,
  updateMemory,
  deleteMemory,
  type AtlasMemoryEntry,
  type MemoryCategory,
} from '../lib/atlasMemory';
import { formatDate } from '../lib/dateFormat';

// ============================================================================
// Helpers
// ============================================================================

const CATEGORY_META: Record<MemoryCategory, { labelKey: string; color: string; bg: string }> = {
  decision: { labelKey: 'misc:memoryVaultCategoryDecision', color: 'text-violet-400',  bg: 'bg-violet-500/15 border-violet-500/30' },
  pattern:  { labelKey: 'misc:memoryVaultCategoryPattern',  color: 'text-sky-400',     bg: 'bg-sky-500/15 border-sky-500/30' },
  insight:  { labelKey: 'misc:memoryVaultCategoryInsight',  color: 'text-emerald-400', bg: 'bg-emerald-500/15 border-emerald-500/30' },
  fact:     { labelKey: 'misc:memoryVaultCategoryFact',     color: 'text-amber-400',   bg: 'bg-amber-500/15 border-amber-500/30' },
};

// Dates come from lib/dateFormat — see the import above.

function ConfidenceBar({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  const color = pct >= 90 ? 'bg-emerald-500' : pct >= 70 ? 'bg-sky-500' : 'bg-amber-500';
  return (
    <div className="flex items-center gap-1.5">
      <div className="h-1.5 flex-1 rounded-full bg-white/10">
        <div className={`h-1.5 rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-[10px] text-muted-foreground">{pct}%</span>
    </div>
  );
}

// ============================================================================
// Form (add / edit)
// ============================================================================

interface MemoryFormProps {
  initial?: Partial<AtlasMemoryEntry>;
  projects: { id: string; name: string }[];
  onSave: (data: { title: string; content: string; category: MemoryCategory; projectId?: string; projectName?: string }) => void;
  onCancel: () => void;
}

function MemoryForm({ initial, projects, onSave, onCancel }: MemoryFormProps) {
  const { t } = useTranslation(['misc', 'common']);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [content, setContent] = useState(initial?.content ?? '');
  const [category, setCategory] = useState<MemoryCategory>(initial?.metadata?.category ?? 'insight');
  const [projectId, setProjectId] = useState(initial?.metadata?.projectId ?? '');

  const selectedProject = projects.find((p) => p.id === projectId);

  return (
    <div className="space-y-4">
      <Input
        placeholder={t('misc:memoryVaultTitlePlaceholder')}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        className="bg-white/5 border-white/10"
      />
      <Textarea
        placeholder={t('misc:memoryVaultContentPlaceholder')}
        value={content}
        onChange={(e) => setContent(e.target.value)}
        rows={5}
        className="bg-white/5 border-white/10 resize-none text-sm"
      />
      <div className="grid grid-cols-2 gap-3">
        <Select value={category} onValueChange={(v) => setCategory(v as MemoryCategory)}>
          <SelectTrigger className="bg-white/5 border-white/10">
            <SelectValue placeholder={t('misc:memoryVaultCategoryPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(CATEGORY_META) as MemoryCategory[]).map((c) => (
              <SelectItem key={c} value={c}>{t(CATEGORY_META[c].labelKey)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={projectId || '__global'} onValueChange={(v) => setProjectId(v === '__global' ? '' : v)}>
          <SelectTrigger className="bg-white/5 border-white/10">
            <SelectValue placeholder={t('misc:memoryVaultProjectPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__global">{t('misc:memoryVaultGlobalOption')}</SelectItem>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="outline" size="sm" onClick={onCancel}>{t('common:cancel')}</Button>
        <Button
          size="sm"
          onClick={() => onSave({ title, content, category, projectId: projectId || undefined, projectName: selectedProject?.name })}
          disabled={!title.trim() || !content.trim()}
        >
          {t('misc:memoryVaultSaveMemory')}
        </Button>
      </div>
    </div>
  );
}

// ============================================================================
// Memory Card
// ============================================================================

interface MemoryCardProps {
  memory: AtlasMemoryEntry;
  projects: { id: string; name: string }[];
  onEdit: (m: AtlasMemoryEntry) => void;
  onDelete: (id: string) => void;
}

function MemoryCard({ memory, projects, onEdit, onDelete }: MemoryCardProps) {
  const { t } = useTranslation(['misc']);
  const [expanded, setExpanded] = useState(false);
  const cat = CATEGORY_META[memory.metadata.category] ?? CATEGORY_META.insight;
  const projectName = memory.metadata.projectId
    ? (projects.find((p) => p.id === memory.metadata.projectId)?.name ?? memory.metadata.tags?.[0] ?? t('misc:playbooksCategoryProject'))
    : null;

  const preview = memory.content.length > 200 && !expanded
    ? memory.content.slice(0, 200).trimEnd() + '…'
    : memory.content;

  return (
    <div className={`rounded-xl border p-4 space-y-3 bg-card/60 hover:bg-card/80 transition-colors ${cat.bg}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          {memory.metadata.source === 'atlas' ? (
            <Bot className="h-3.5 w-3.5 text-sky-400 mt-0.5 shrink-0" />
          ) : (
            <User className="h-3.5 w-3.5 text-slate-400 mt-0.5 shrink-0" />
          )}
          <h3 className="text-sm font-semibold leading-snug">{memory.title}</h3>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => onEdit(memory)}>
            <Edit2 className="h-3 w-3" />
          </Button>
          <Button size="icon" variant="ghost" className="h-6 w-6 text-destructive/70 hover:text-destructive" onClick={() => onDelete(memory.id)}>
            <Trash2 className="h-3 w-3" />
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <Badge variant="outline" className={`text-[10px] h-4 px-1.5 ${cat.color} border-current/30`}>
          {t(cat.labelKey)}
        </Badge>
        {projectName && (
          <Badge variant="outline" className="text-[10px] h-4 px-1.5 text-slate-400">
            {projectName}
          </Badge>
        )}
        <span className="text-[10px] text-muted-foreground">{formatDate(memory.createdAt)}</span>
        <span className="text-[10px] text-muted-foreground">{t('misc:memoryVaultAccessedSuffix', { n: memory.metadata.accessCount ?? 0 })}</span>
      </div>

      <ConfidenceBar value={memory.metadata.confidence ?? 0.7} />

      <p className="text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap">{preview}</p>
      {memory.content.length > 200 && (
        <button
          className="text-[11px] text-sky-400 hover:underline"
          onClick={() => setExpanded(!expanded)}
        >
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
  const [memories, setMemories] = useState<AtlasMemoryEntry[]>([]);
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<MemoryCategory | 'all'>('all');
  const [projectFilter, setProjectFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'newest' | 'accessed' | 'confidence'>('newest');

  const [showAddDialog, setShowAddDialog] = useState(false);
  const [editing, setEditing] = useState<AtlasMemoryEntry | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [mems, projs] = await Promise.all([
        listAllMemories(),
        tauriAdapter.invoke<any[]>('project:list', undefined).catch(() => [] as any[]),
      ]);
      setMemories(mems);
      setProjects((projs ?? []).map((p: any) => ({ id: p.id, name: p.name })));
    } catch (err) {
      showError(t('misc:memoryVaultLoadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  const handleSaveNew = async (data: { title: string; content: string; category: MemoryCategory; projectId?: string; projectName?: string }) => {
    try {
      await saveManualMemory(data.title, data.content, data.category, data.projectId, data.projectName);
      success(t('misc:memoryVaultSaved'));
      setShowAddDialog(false);
      await load();
    } catch {
      showError(t('misc:memoryVaultSaveFailed'));
    }
  };

  const handleSaveEdit = async (data: { title: string; content: string; category: MemoryCategory }) => {
    if (!editing) return;
    try {
      await updateMemory(editing.id, { title: data.title, content: data.content, category: data.category });
      success(t('misc:memoryVaultUpdated'));
      setEditing(null);
      await load();
    } catch {
      showError(t('misc:memoryVaultUpdateFailed'));
    }
  };

  const handleDelete = async () => {
    if (!deletingId) return;
    try {
      await deleteMemory(deletingId);
      success(t('misc:memoryVaultDeleted'));
      setDeletingId(null);
      setMemories((prev) => prev.filter((m) => m.id !== deletingId));
    } catch {
      showError(t('misc:memoryVaultDeleteFailed'));
    }
  };

  const filtered = memories
    .filter((m) => {
      if (categoryFilter !== 'all' && m.metadata.category !== categoryFilter) return false;
      if (projectFilter === 'global' && m.metadata.projectId) return false;
      if (projectFilter !== 'all' && projectFilter !== 'global' && m.metadata.projectId !== projectFilter) return false;
      if (search) {
        const q = search.toLowerCase();
        return m.title.toLowerCase().includes(q) || m.content.toLowerCase().includes(q);
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'accessed') return (b.metadata.accessCount ?? 0) - (a.metadata.accessCount ?? 0);
      if (sortBy === 'confidence') return (b.metadata.confidence ?? 0) - (a.metadata.confidence ?? 0);
      return b.createdAt - a.createdAt;
    });

  const stats = {
    total: memories.length,
    global: memories.filter((m) => !m.metadata.projectId).length,
    project: memories.filter((m) => !!m.metadata.projectId).length,
    atlas: memories.filter((m) => m.metadata.source === 'atlas').length,
    lastExtracted: memories.filter((m) => m.metadata.source === 'atlas').sort((a, b) => b.createdAt - a.createdAt)[0]?.createdAt,
  };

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
        <Button size="sm" onClick={() => setShowAddDialog(true)}>
          <Plus className="h-4 w-4 mr-1.5" />
          {t('misc:memoryVaultAddMemory')}
        </Button>
      </div>

      {/* Stats bar */}
      <div className="grid grid-cols-4 gap-px border-b border-white/5 bg-white/5">
        {[
          { label: t('common:total'), value: stats.total },
          { label: t('misc:memoryVaultStatByAtlas'), value: stats.atlas },
          { label: t('misc:memoryVaultStatGlobal'), value: stats.global },
          { label: t('misc:memoryVaultStatProjectSpecific'), value: stats.project },
        ].map((s) => (
          <div key={s.label} className="bg-background/80 px-5 py-3">
            <div className="text-lg font-bold">{s.value}</div>
            <div className="text-[11px] text-muted-foreground">{s.label}</div>
          </div>
        ))}
      </div>

      {/* Last extraction */}
      {stats.lastExtracted && (
        <div className="px-6 py-2 border-b border-white/5 text-[11px] text-muted-foreground flex items-center gap-1.5">
          <Bot className="h-3 w-3 text-sky-400" />
          {t('misc:memoryVaultLastExtracted', { date: formatDate(stats.lastExtracted) })}
        </div>
      )}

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

        <Select value={categoryFilter} onValueChange={(v) => setCategoryFilter(v as MemoryCategory | 'all')}>
          <SelectTrigger className="h-8 text-xs bg-white/5 border-white/10 w-32">
            <SelectValue placeholder={t('misc:memoryVaultCategoryPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('misc:memoryVaultAllCategories')}</SelectItem>
            {(Object.keys(CATEGORY_META) as MemoryCategory[]).map((c) => (
              <SelectItem key={c} value={c}>{t(CATEGORY_META[c].labelKey)}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={projectFilter} onValueChange={setProjectFilter}>
          <SelectTrigger className="h-8 text-xs bg-white/5 border-white/10 w-36">
            <SelectValue placeholder={t('misc:playbooksCategoryProject')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('misc:memoryVaultAllProjects')}</SelectItem>
            <SelectItem value="global">{t('misc:memoryVaultGlobalOnly')}</SelectItem>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={sortBy} onValueChange={(v) => setSortBy(v as typeof sortBy)}>
          <SelectTrigger className="h-8 text-xs bg-white/5 border-white/10 w-36">
            <SelectValue placeholder={t('misc:memoryVaultSortByPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="newest">{t('misc:memoryVaultSortNewest')}</SelectItem>
            <SelectItem value="accessed">{t('misc:memoryVaultSortAccessed')}</SelectItem>
            <SelectItem value="confidence">{t('misc:memoryVaultSortConfidence')}</SelectItem>
          </SelectContent>
        </Select>

        <span className="text-xs text-muted-foreground ml-auto">
          {filtered.length === 1
            ? t('misc:memoryVaultCountOne', { n: filtered.length })
            : t('misc:memoryVaultCountOther', { n: filtered.length })}
        </span>
      </div>

      {/* Memory grid */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {loading ? (
          <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">
            {t('misc:memoryVaultLoading')}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-60 text-center gap-3">
            <Brain className="h-10 w-10 text-muted-foreground/30" />
            <div>
              <p className="text-sm font-medium text-muted-foreground">
                {memories.length === 0 ? t('misc:memoryVaultEmptyNone') : t('misc:memoryVaultEmptyFiltered')}
              </p>
              <p className="text-xs text-muted-foreground/60 mt-1">
                {memories.length === 0
                  ? t('misc:memoryVaultEmptyNoneDesc')
                  : t('misc:memoryVaultEmptyFilteredDesc')}
              </p>
            </div>
            {memories.length === 0 && (
              <Button size="sm" variant="outline" onClick={() => setShowAddDialog(true)}>
                <Plus className="h-4 w-4 mr-1.5" /> {t('misc:memoryVaultAddFirst')}
              </Button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            {filtered.map((m) => (
              <MemoryCard
                key={m.id}
                memory={m}
                projects={projects}
                onEdit={setEditing}
                onDelete={setDeletingId}
              />
            ))}
          </div>
        )}
      </div>

      {/* Add dialog */}
      <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Brain className="h-4 w-4 text-primary" />
              {t('misc:memoryVaultAddDialogTitle')}
            </DialogTitle>
          </DialogHeader>
          <MemoryForm projects={projects} onSave={handleSaveNew} onCancel={() => setShowAddDialog(false)} />
        </DialogContent>
      </Dialog>

      {/* Edit dialog */}
      <Dialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Edit2 className="h-4 w-4 text-primary" />
              {t('misc:memoryVaultEditDialogTitle')}
            </DialogTitle>
          </DialogHeader>
          {editing && (
            <MemoryForm
              initial={editing}
              projects={projects}
              onSave={(data) => void handleSaveEdit(data)}
              onCancel={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Delete confirm */}
      <ConfirmDialog
        open={!!deletingId}
        onOpenChange={(o) => { if (!o) setDeletingId(null); }}
        title={t('misc:memoryVaultDeleteTitle')}
        description={t('misc:memoryVaultDeleteDescription')}
        onConfirm={handleDelete}
      />
    </div>
  );
}
