import { useEffect, useState, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { RichTextEditor } from '../components/notes/RichTextEditor';
import { NotesList } from '../components/notes/NotesList';
import { useToast } from '../components/ui/toast';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import type { Note, NoteImage, Project } from '@/shared/types';
import { Save, Trash2, Search, Check, FolderPlus, X, CheckSquare2, SlidersHorizontal, LayoutGrid, List, Eye, EyeOff } from 'lucide-react';
import { DATA_CHANGED_EVENT, DataChangedDetail } from '../lib/toolExecutor';
import { tauriAdapter } from '../lib/tauriAdapter';
import { NotesBoardView } from '../components/notes/NotesBoardView';
import { formatDateTime } from '../lib/dateFormat';

// ── Helpers ────────────────────────────────────────────────────────────────────

function isDismissed(note: Note): boolean {
  try {
    const meta = typeof note.metadata === 'string'
      ? JSON.parse(note.metadata as string)
      : ((note.metadata as Record<string, any>) ?? {});
    return meta.dismissed === true;
  } catch { return false; }
}

function parseMeta(note: Note): Record<string, any> {
  try {
    return typeof note.metadata === 'string'
      ? JSON.parse(note.metadata as string)
      : ((note.metadata as Record<string, any>) ?? {});
  } catch { return {}; }
}

export function Notes() {
  const { t } = useTranslation(['misc', 'common', 'dashboard']);
  const toast = useToast();
  const [notes, setNotes] = useState<Note[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedNote, setSelectedNote] = useState<Note | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [noteImages, setNoteImages] = useState<NoteImage[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterProject, setFilterProject] = useState<string>('all');
  const [filterDate, setFilterDate] = useState<string>('all');
  const [showDismissed, setShowDismissed] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'board'>(() =>
    (localStorage.getItem('notes-view-mode') as 'list' | 'board') || 'list'
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showSavedFeedback, setShowSavedFeedback] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedRef = useRef<{ title: string; content: string; projectId: string | null }>({
    title: '',
    content: '',
    projectId: null,
  });

  const loadNotes = async () => {
    try {
      setLoading(true);
      const notesList = await tauriAdapter.invoke<any>('note:list', {});
      setNotes(notesList || []);
    } catch (error) {
      console.error('Failed to load notes:', error);
      toast.error(t('misc:notesLoadFailed'));
    } finally {
      setLoading(false);
    }
  };

  const loadProjects = async () => {
    try {
      const projectsList = await tauriAdapter.invoke<any>('project:list', {});
      setProjects(projectsList || []);
    } catch (error) {
      console.error('Failed to load projects:', error);
    }
  };

  const handleDataChange = useCallback((event: CustomEvent<DataChangedDetail>) => {
    if (event.detail.type === 'note' || event.detail.type === 'all') {
      loadNotes();
    }
  }, []);

  useEffect(() => {
    loadNotes();
    loadProjects();
    window.addEventListener(DATA_CHANGED_EVENT, handleDataChange as EventListener);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handleDataChange as EventListener);
  }, [handleDataChange]);

  const handleNewNote = () => {
    setSelectedNote(null);
    setTitle('');
    setContent('');
    setNoteImages([]);
    setTimeout(() => titleInputRef.current?.focus(), 50);
  };

  const handleNoteSelect = (note: Note) => {
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    setSelectedNote(note);
    setTitle(note.title);
    setContent(note.content);
    setSelectedProjectId(note.projectId);
    setNoteImages((note.metadata?.images as NoteImage[]) || []);
    lastSavedRef.current = { title: note.title, content: note.content, projectId: note.projectId };
  };

  // ── Dismiss / restore ────────────────────────────────────────────────────────

  const handleDismissNote = async (note: Note, restore = false) => {
    try {
      const meta = parseMeta(note);
      const updatedMeta = { ...meta, dismissed: restore ? false : true };
      await tauriAdapter.invoke('note:update', {
        id: note.id,
        data: {
          title: note.title,
          content: note.content,
          projectId: note.projectId,
          metadata: updatedMeta,
        },
      });
      await loadNotes();
      toast.success(
        restore ? t('misc:notesRestoredTitle') : t('misc:notesDismissedTitle'),
        restore ? t('misc:notesRestoredDesc') : t('misc:notesDismissedDesc')
      );
    } catch {
      toast.error(t('misc:notesUpdateFailed'));
    }
  };

  // ── Save ─────────────────────────────────────────────────────────────────────

  const handleSave = async () => {
    if (!title.trim()) {
      toast.warning(t('misc:notesTitleRequiredTitle'), t('misc:notesTitleRequiredDesc'));
      return;
    }
    setSaving(true);
    try {
      const metadataPayload = noteImages.length > 0 ? { images: noteImages } : {};
      if (selectedNote) {
        await tauriAdapter.invoke<any>('note:update', {
          id: selectedNote.id,
          data: { title, content, projectId: selectedProjectId, metadata: metadataPayload },
        });
      } else {
        const newNote = await tauriAdapter.invoke<any>('note:create', {
          title, content, projectId: selectedProjectId, metadata: metadataPayload, tags: [],
        });
        setSelectedNote(newNote || null);
        lastSavedRef.current = { title, content, projectId: selectedProjectId };
      }
      lastSavedRef.current = { title, content, projectId: selectedProjectId };
      await loadNotes();
      setShowSavedFeedback(true);
      setTimeout(() => setShowSavedFeedback(false), 3000);
    } catch (error) {
      console.error('Failed to save note:', error);
      toast.error(t('common:saveFailed'), t('misc:notesSaveFailedDesc'));
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!selectedNote || !title.trim()) return;
    if (title === lastSavedRef.current.title && content === lastSavedRef.current.content) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(async () => {
      try {
        const metadataPayload = noteImages.length > 0 ? { images: noteImages } : {};
        await tauriAdapter.invoke<any>('note:update', {
          id: selectedNote.id,
          data: { title, content, projectId: selectedProjectId, metadata: metadataPayload },
        });
        lastSavedRef.current = { title, content, projectId: selectedProjectId };
        setShowSavedFeedback(true);
        setTimeout(() => setShowSavedFeedback(false), 2000);
      } catch { /* silent */ }
    }, 2000);
    return () => { if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current); };
  }, [title, content, noteImages, selectedNote]);

  const handleDelete = async () => {
    if (!selectedNote) return;
    setDeleting(true);
    try {
      await tauriAdapter.invoke<any>('note:delete', selectedNote.id);
      setDeleteOpen(false);
      handleNewNote();
      await loadNotes();
      toast.success(t('misc:notesDeletedTitle'), t('misc:notesDeletedDesc'));
    } catch (error) {
      console.error('Failed to delete note:', error);
      toast.error(t('common:deleteFailed'), t('misc:notesDeleteFailedDesc'));
    } finally {
      setDeleting(false);
    }
  };

  const handleBulkDeleteNotes = async () => {
    if (selectedNoteIds.size === 0) return;
    setBulkDeleting(true);
    try {
      for (const id of selectedNoteIds) {
        await tauriAdapter.invoke<any>('note:delete', id);
      }
      toast.success(
        t('misc:notesBulkDeletedTitle'),
        selectedNoteIds.size === 1
          ? t('misc:notesBulkDeletedDescOne', { n: selectedNoteIds.size })
          : t('misc:notesBulkDeletedDescOther', { n: selectedNoteIds.size })
      );
      setSelectedNoteIds(new Set());
      setMultiSelectMode(false);
      if (selectedNote && selectedNoteIds.has(selectedNote.id)) handleNewNote();
      await loadNotes();
    } catch (error) {
      console.error('Failed to bulk delete notes:', error);
      toast.error(t('common:deleteFailed'), t('misc:notesBulkDeleteFailedDesc'));
    } finally {
      setBulkDeleting(false);
    }
  };

  // ── Filtering ─────────────────────────────────────────────────────────────────

  const filteredNotes = notes.filter((note) => {
    // Dismissed filter — hide dismissed unless user toggled "show dismissed"
    if (!showDismissed && isDismissed(note)) return false;
    if (showDismissed && !isDismissed(note)) return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      if (!note.title.toLowerCase().includes(q) && !note.content.toLowerCase().includes(q)) return false;
    }
    if (filterProject === 'standalone') {
      if (note.projectId) return false;
    } else if (filterProject !== 'all') {
      if (note.projectId !== filterProject) return false;
    }
    if (filterDate !== 'all') {
      const now = Date.now();
      const created = note.createdAt ? new Date(note.createdAt).getTime() : 0;
      const dayMs = 86_400_000;
      if (filterDate === 'today' && now - created > dayMs) return false;
      if (filterDate === 'week' && now - created > 7 * dayMs) return false;
      if (filterDate === 'month' && now - created > 30 * dayMs) return false;
      if (filterDate === 'older' && now - created <= 30 * dayMs) return false;
    }
    return true;
  });

  const dismissedCount = notes.filter(isDismissed).length;
  const activeCount = notes.filter(n => !isDismissed(n)).length;
  const hasActiveFilters = searchQuery.trim().length > 0 || filterProject !== 'all' || filterDate !== 'all';
  const clearFilters = () => { setSearchQuery(''); setFilterProject('all'); setFilterDate('all'); };

  const toggleView = (mode: 'list' | 'board') => {
    setViewMode(mode);
    localStorage.setItem('notes-view-mode', mode);
  };

  // ── Dismissed toggle bar (shared between both views) ──────────────────────────

  const DismissedToggle = () => (
    <div className="flex items-center gap-1.5">
      {showDismissed ? (
        <button
          onClick={() => setShowDismissed(false)}
          className="flex items-center gap-1 text-xs text-primary hover:text-primary/80 font-medium"
        >
          <EyeOff className="h-3 w-3" />
          {t('misc:notesHideDismissed', { n: dismissedCount })}
        </button>
      ) : dismissedCount > 0 ? (
        <button
          onClick={() => setShowDismissed(true)}
          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <Eye className="h-3 w-3" />
          {t('misc:notesDismissedCount', { n: dismissedCount })}
        </button>
      ) : null}
    </div>
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12">
        <p className="text-muted-foreground">{t('misc:notesLoading')}</p>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold mb-2">{t('misc:notesTitle')}</h1>
          <p className="text-muted-foreground">
            {showDismissed
              ? (dismissedCount === 1
                  ? t('misc:notesShowingDismissedOne', { n: dismissedCount })
                  : t('misc:notesShowingDismissedOther', { n: dismissedCount }))
              : t('misc:notesSubtitle')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-md border overflow-hidden">
            <button
              onClick={() => toggleView('list')}
              title={t('misc:notesListViewTooltip')}
              className={`px-2.5 py-1.5 transition-colors ${viewMode === 'list' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
            >
              <List className="h-4 w-4" />
            </button>
            <button
              onClick={() => toggleView('board')}
              title={t('misc:notesBoardViewTooltip')}
              className={`px-2.5 py-1.5 transition-colors ${viewMode === 'board' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
          </div>
          <Button
            variant={multiSelectMode ? 'secondary' : 'outline'}
            size="sm"
            className="gap-1.5"
            onClick={() => { setMultiSelectMode((m) => !m); setSelectedNoteIds(new Set()); }}
          >
            <CheckSquare2 className="h-4 w-4" />
            {multiSelectMode ? t('common:cancel') : t('misc:notesSelectButton')}
          </Button>
          {!showDismissed && <Button onClick={handleNewNote}>{t('misc:notesNewNote')}</Button>}
        </div>
      </div>

      {/* Board view */}
      {viewMode === 'board' && (
        <div>
          <div className="mb-4 space-y-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('misc:notesSearchPlaceholder')}
                className="pl-10 h-9 max-w-sm"
              />
              {searchQuery && (
                <button onClick={() => setSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="flex gap-2 items-center flex-wrap">
              <Select value={filterProject} onValueChange={setFilterProject}>
                <SelectTrigger className="h-8 text-xs w-[180px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all"><span className="text-xs">{t('misc:notesAllProjects')}</span></SelectItem>
                  <SelectItem value="standalone"><span className="text-xs">{t('misc:notesStandaloneOption')}</span></SelectItem>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      <div className="flex items-center gap-1.5">
                        <div className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: p.color || '#6366f1' }} />
                        <span className="text-xs">{p.name}</span>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={filterDate} onValueChange={setFilterDate}>
                <SelectTrigger className="h-8 text-xs w-[120px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all"><span className="text-xs">{t('misc:notesAnyDate')}</span></SelectItem>
                  <SelectItem value="today"><span className="text-xs">{t('dashboard:filterDateRangeToday')}</span></SelectItem>
                  <SelectItem value="week"><span className="text-xs">{t('misc:notesThisWeek')}</span></SelectItem>
                  <SelectItem value="month"><span className="text-xs">{t('misc:notesThisMonth')}</span></SelectItem>
                  <SelectItem value="older"><span className="text-xs">{t('misc:notesOlder')}</span></SelectItem>
                </SelectContent>
              </Select>
              {hasActiveFilters && (
                <button onClick={clearFilters} className="text-xs text-primary hover:underline flex items-center gap-1">
                  <SlidersHorizontal className="h-3 w-3" />{t('misc:notesFilteredOfClear', { shown: filteredNotes.length, total: showDismissed ? dismissedCount : activeCount })}
                </button>
              )}
              <div className="ml-auto">
                <DismissedToggle />
              </div>
            </div>
          </div>
          <NotesBoardView
            notes={filteredNotes}
            projects={projects}
            selectedNote={selectedNote}
            onNoteSelect={handleNoteSelect}
            onSwitchToList={() => toggleView('list')}
            onDismiss={(note) => handleDismissNote(note, showDismissed)}
            showDismissed={showDismissed}
          />
        </div>
      )}

      {/* List view */}
      {viewMode === 'list' && (
        <div className="grid gap-6 lg:grid-cols-[350px_1fr]">
          <div>
            <div className="mb-3 space-y-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('misc:notesSearchPlaceholder')}
                  className="pl-10 h-9"
                />
                {searchQuery && (
                  <button onClick={() => setSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <Select value={filterProject} onValueChange={setFilterProject}>
                  <SelectTrigger className="h-8 text-xs flex-1 min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all"><span className="text-xs">{t('misc:notesAllProjects')}</span></SelectItem>
                    <SelectItem value="standalone"><span className="text-xs">{t('misc:notesStandaloneOption')}</span></SelectItem>
                    {projects.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        <div className="flex items-center gap-1.5">
                          <div className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: p.color || '#6366f1' }} />
                          <span className="text-xs truncate max-w-[120px]">{p.name}</span>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={filterDate} onValueChange={setFilterDate}>
                  <SelectTrigger className="h-8 text-xs w-[110px] shrink-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all"><span className="text-xs">{t('misc:notesAnyDate')}</span></SelectItem>
                    <SelectItem value="today"><span className="text-xs">{t('dashboard:filterDateRangeToday')}</span></SelectItem>
                    <SelectItem value="week"><span className="text-xs">{t('misc:notesThisWeek')}</span></SelectItem>
                    <SelectItem value="month"><span className="text-xs">{t('misc:notesThisMonth')}</span></SelectItem>
                    <SelectItem value="older"><span className="text-xs">{t('misc:notesOlder')}</span></SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between px-1">
                {hasActiveFilters ? (
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <SlidersHorizontal className="h-3 w-3" />
                    {t('misc:notesFilteredOf', { shown: filteredNotes.length, total: showDismissed ? dismissedCount : activeCount })}
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {(showDismissed ? dismissedCount : activeCount) === 1
                      ? t('misc:notesCountOne', { n: showDismissed ? dismissedCount : activeCount })
                      : t('misc:notesCountOther', { n: showDismissed ? dismissedCount : activeCount })}
                  </span>
                )}
                <div className="flex items-center gap-2">
                  {hasActiveFilters && (
                    <button onClick={clearFilters} className="text-xs text-primary hover:underline">{t('misc:notesClearFilters')}</button>
                  )}
                  <DismissedToggle />
                </div>
              </div>
            </div>
            <div className="max-h-[calc(100vh-300px)] overflow-y-auto">
              {multiSelectMode && selectedNoteIds.size > 0 && (
                <div className="mx-2 mb-2 flex items-center gap-2 px-3 py-2 rounded-lg bg-primary/5 border border-primary/20">
                  <span className="text-xs font-medium text-primary">{t('misc:notesSelectedCount', { n: selectedNoteIds.size })}</span>
                  <Button size="sm" variant="destructive" onClick={handleBulkDeleteNotes} disabled={bulkDeleting} className="h-6 gap-1 text-xs ml-auto">
                    <Trash2 className="h-3 w-3" />
                    {bulkDeleting ? t('common:deleting') : t('misc:notesDeleteCount', { n: selectedNoteIds.size })}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setSelectedNoteIds(new Set())} className="h-6 w-6 p-0">
                    <X className="h-3 w-3" />
                  </Button>
                </div>
              )}
              {hasActiveFilters && filteredNotes.length === 0 && (showDismissed ? dismissedCount : activeCount) > 0 && (
                <div role="status" aria-live="polite" className="text-center py-12 rounded-lg border border-dashed border-muted-foreground/25">
                  <SlidersHorizontal className="mx-auto h-10 w-10 text-muted-foreground/40" />
                  <h3 className="mt-2 text-sm font-semibold">{t('misc:notesNoMatching')}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">{t('misc:notesAdjustFilters')}</p>
                  <div className="mt-4">
                    <Button variant="outline" size="sm" onClick={clearFilters}>
                      <X className="h-3.5 w-3.5 mr-1.5" />{t('misc:notesClearFilters')}
                    </Button>
                  </div>
                </div>
              )}
              <NotesList
                notes={filteredNotes}
                projects={projects}
                selectedNote={selectedNote || undefined}
                onNoteSelect={handleNoteSelect}
                multiSelectMode={multiSelectMode}
                selectedIds={selectedNoteIds}
                onToggleSelect={(id) => {
                  setSelectedNoteIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(id)) next.delete(id); else next.add(id);
                    return next;
                  });
                }}
                onDismiss={(note) => handleDismissNote(note, showDismissed)}
                showDismissed={showDismissed}
              />
            </div>
          </div>

          {/* Note Editor — hidden when browsing dismissed (read-only intent) */}
          {!showDismissed && (
            <div
              className="flex flex-col"
              style={{ height: 'calc(100vh - 220px)', minHeight: '500px' }}
            >
              <div className="mb-4 flex-shrink-0 flex items-center gap-2">
                <Input
                  ref={titleInputRef}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t('misc:notesTitlePlaceholder')}
                  className="text-2xl font-bold border-0 px-0 focus-visible:ring-0"
                />
              </div>
              <div className="mb-4 flex-shrink-0 flex items-center gap-2">
                <Select
                  value={selectedProjectId || 'none'}
                  onValueChange={(value) => setSelectedProjectId(value === 'none' ? null : value)}
                >
                  <SelectTrigger className="w-[200px]">
                    <SelectValue placeholder={t('misc:notesSelectProjectPlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">
                      <div className="flex items-center gap-2">
                        <FolderPlus className="h-4 w-4" />
                        <span>{t('misc:notesStandaloneOption')}</span>
                      </div>
                    </SelectItem>
                    {projects.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        <div className="flex items-center gap-2">
                          <div className="h-3 w-3 rounded-full" style={{ backgroundColor: project.color || '#6366f1' }} />
                          <span>{project.name}</span>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="flex gap-2 items-center">
                  {showSavedFeedback && (
                    <span className="text-xs text-green-600 flex items-center gap-1 animate-in fade-in slide-in-from-right-2 duration-300">
                      <Check className="h-3 w-3" />{t('misc:notesSavedIndicator')}
                    </span>
                  )}
                  <Button onClick={handleSave} disabled={saving || !title.trim()}>
                    <Save className="mr-2 h-4 w-4" />
                    {saving ? t('common:saving') : t('common:save')}
                  </Button>
                  {selectedNote && (
                    <Button variant="destructive" onClick={() => setDeleteOpen(true)}>
                      <Trash2 className="mr-2 h-4 w-4" />{t('common:delete')}
                    </Button>
                  )}
                </div>
              </div>
              {/* Editor grows to fill all remaining column height */}
              <div className="flex-1 min-h-0">
                <RichTextEditor
                  content={content}
                  onChange={setContent}
                  placeholder={t('misc:notesEditorPlaceholder')}
                  images={noteImages}
                  onImagesChange={setNoteImages}
                />
              </div>
              <div className="mt-2 flex-shrink-0 text-xs text-muted-foreground">
                {selectedNote ? (
                  <p>{t('misc:notesLastUpdated', { date: formatDateTime(selectedNote.updatedAt) })}</p>
                ) : (
                  <p>{t('misc:notesNotSavedYet')}</p>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t('misc:notesDeleteTitle')}
        description={t('misc:notesDeleteDescription', { title: selectedNote?.title })}
        confirmText={t('common:delete')}
        variant="destructive"
        loading={deleting}
        onConfirm={handleDelete}
      />
    </div>
  );
}
