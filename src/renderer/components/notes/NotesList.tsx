import { useTranslation } from 'react-i18next';
import { Card, CardContent } from '../ui/card';
import { Badge } from '../ui/badge';
import type { Note, Project } from '@/shared/types';
import { Calendar, FolderOpen, FileText, StickyNote, CheckCheck, RotateCcw } from 'lucide-react';
import { formatDate } from '../../lib/dateFormat';

interface NotesListProps {
  notes: Note[];
  projects: Project[];
  selectedNote?: Note;
  onNoteSelect: (note: Note) => void;
  multiSelectMode?: boolean;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string) => void;
  onDismiss?: (note: Note) => void;
  showDismissed?: boolean;
}

interface GroupedNotes {
  projectNotes: Map<string, Note[]>;
  standaloneNotes: Note[];
}

function groupNotesByProject(notes: Note[]): GroupedNotes {
  const projectNotes = new Map<string, Note[]>();
  const standalone: Note[] = [];

  // Sort notes by updatedAt first
  const sorted = [...notes].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );

  for (const note of sorted) {
    if (note.projectId) {
      const existing = projectNotes.get(note.projectId) || [];
      existing.push(note);
      projectNotes.set(note.projectId, existing);
    } else {
      standalone.push(note);
    }
  }

  return { projectNotes, standaloneNotes: standalone };
}

function getProjectName(projectId: string, projects: Project[], t: (key: string) => string): string {
  const project = projects.find((p) => p.id === projectId);
  return project?.name || t('misc:notesListUnknownProject');
}

export function NotesList({ notes, projects, selectedNote, onNoteSelect, multiSelectMode, selectedIds, onToggleSelect, onDismiss, showDismissed }: NotesListProps) {
  const { t } = useTranslation(['misc']);
  if (notes.length === 0) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="text-center py-12 rounded-lg border border-dashed border-muted-foreground/25"
      >
        <StickyNote className="mx-auto h-12 w-12 text-gray-400" />
        <h3 className="mt-2 text-sm font-semibold text-gray-900">{t('misc:notesListEmptyTitle')}</h3>
        <p className="mt-1 text-sm text-gray-500">{t('misc:notesListEmptyDesc')}</p>
      </div>
    );
  }

  const { projectNotes, standaloneNotes } = groupNotesByProject(notes);

  const renderNoteCard = (note: Note, showProject: boolean = false, projectName?: string) => {
    const isSelected = selectedNote?.id === note.id;
    const preview = note.content.slice(0, 100).replace(/[#*`]/g, '');
    const isChecked = selectedIds?.has(note.id) ?? false;

    return (
      <Card
        key={note.id}
        className={`relative group cursor-pointer transition-all hover:shadow-md ${
          isSelected && !multiSelectMode ? 'ring-2 ring-primary bg-primary/5' : ''
        } ${multiSelectMode && isChecked ? 'ring-2 ring-primary bg-primary/5' : ''}`}
        onClick={() => {
          if (multiSelectMode) onToggleSelect?.(note.id);
          else onNoteSelect(note);
        }}
      >
        {multiSelectMode && (
          <div className="absolute top-2 left-2 z-10" onClick={(e) => { e.stopPropagation(); onToggleSelect?.(note.id); }}>
            <input type="checkbox" className="rounded border-border w-4 h-4 cursor-pointer" checked={isChecked} readOnly />
          </div>
        )}

        {/* Dismiss / Restore button */}
        {!multiSelectMode && onDismiss && (
          <button
            type="button"
            title={showDismissed ? t('misc:notesBoardRestoreTooltip') : t('misc:notesBoardDismissTooltip')}
            onClick={(e) => { e.stopPropagation(); onDismiss(note); }}
            className={`
              absolute top-2 right-2 z-10
              flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-semibold
              opacity-0 group-hover:opacity-100 transition-opacity
              ${showDismissed
                ? 'bg-primary/10 text-primary hover:bg-primary/20'
                : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300 hover:bg-emerald-200'}
            `}
          >
            {showDismissed
              ? <><RotateCcw className="h-3 w-3" />{t('misc:notesBoardRestoreLabel')}</>
              : <><CheckCheck className="h-3 w-3" />{t('misc:notesBoardDoneLabel')}</>
            }
          </button>
        )}

        <CardContent className={`p-4 ${multiSelectMode ? 'pl-8' : ''}`}>
          <h3 className="font-semibold mb-2 line-clamp-1 pr-16">{note.title}</h3>
          <p className="text-sm text-muted-foreground line-clamp-2 mb-3">{preview}</p>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            {showProject && note.projectId && (
              <div className="flex items-center gap-1">
                <FolderOpen className="h-3 w-3" />
                <span>{projectName}</span>
              </div>
            )}
            {!showProject && !note.projectId && (
              <div className="flex items-center gap-1">
                <FileText className="h-3 w-3" />
                <span>{t('misc:notesListStandaloneBadge')}</span>
              </div>
            )}
            <div className="flex items-center gap-1">
              <Calendar className="h-3 w-3" />
              <span>{formatDate(note.updatedAt)}</span>
            </div>
            {note.tags && note.tags.length > 0 && (
              <div className="flex gap-1">
                {note.tags.slice(0, 2).map((tag) => (
                  <Badge key={tag} variant="secondary" className="text-xs">{tag}</Badge>
                ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="space-y-6">
      {/* Standalone Notes Section */}
      {standaloneNotes.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
            <FileText className="h-4 w-4" />
            {t('misc:notesListStandaloneSection', { n: standaloneNotes.length })}
          </h3>
          <div className="space-y-2">{standaloneNotes.map((note) => renderNoteCard(note))}</div>
        </div>
      )}

      {/* Project-Grouped Notes Sections */}
      {Array.from(projectNotes.entries()).map(([projectId, projectNotesArr]) => (
        <div key={projectId}>
          <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
            <FolderOpen className="h-4 w-4" />
            {getProjectName(projectId, projects, t)} ({projectNotesArr.length})
          </h3>
          <div className="space-y-2">
            {projectNotesArr.map((note) =>
              renderNoteCard(note, true, getProjectName(projectId, projects, t))
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
