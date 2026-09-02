/**
 * NotesBoardView — masonry card layout for the Notes page.
 *
 * Two modes:
 *   "suggested" — top 12 notes ranked by Atlas relevance score (recency + project urgency + memory type)
 *   "all"       — all filtered notes in the same ranked order
 *
 * Clicking a card calls onNoteSelect which switches back to list+editor view.
 * Hovering a card shows a Dismiss button (✓) — one click marks the note dismissed.
 * In showDismissed mode the button becomes Restore (↺).
 */

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'framer-motion';
import { Brain, Clock, FolderOpen, Sparkles, List, CheckCheck, RotateCcw } from 'lucide-react';
import { Button } from '../ui/button';
import type { Note, Project } from '@/shared/types';
import { formatDate } from '../../lib/dateFormat';

// ── Card colours — stable per note (hash of id) ───────────────────────────────

const CARD_PALETTES = [
  { bg: 'bg-amber-50 dark:bg-amber-950/30',     border: 'border-amber-200 dark:border-amber-800',     accent: '#f59e0b' },
  { bg: 'bg-sky-50 dark:bg-sky-950/30',         border: 'border-sky-200 dark:border-sky-800',         accent: '#0ea5e9' },
  { bg: 'bg-emerald-50 dark:bg-emerald-950/30', border: 'border-emerald-200 dark:border-emerald-800', accent: '#10b981' },
  { bg: 'bg-rose-50 dark:bg-rose-950/30',       border: 'border-rose-200 dark:border-rose-800',       accent: '#f43f5e' },
  { bg: 'bg-violet-50 dark:bg-violet-950/30',   border: 'border-violet-200 dark:border-violet-800',   accent: '#8b5cf6' },
  { bg: 'bg-orange-50 dark:bg-orange-950/30',   border: 'border-orange-200 dark:border-orange-800',   accent: '#f97316' },
] as const;

function cardPalette(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return CARD_PALETTES[hash % CARD_PALETTES.length];
}

// ── Relevance scoring ─────────────────────────────────────────────────────────

interface ScoredNote {
  note: Note;
  score: number;
  badges: Badge[];
}

type BadgeKind = 'atlas' | 'today' | 'recent' | 'project' | 'dismissed';
interface Badge { kind: BadgeKind; label: string }

type TFn = (key: string, options?: Record<string, unknown>) => string;

function scoreNotes(notes: Note[], projects: Project[], t: TFn): ScoredNote[] {
  const now = Date.now();
  return notes.map((note) => {
    const updatedMs = note.updatedAt ? new Date(note.updatedAt).getTime() : 0;
    const createdMs = note.createdAt ? new Date(note.createdAt).getTime() : 0;
    const refMs = Math.max(updatedMs, createdMs);
    const daysSince = (now - refMs) / 86_400_000;

    let score = Math.max(0, 30 - daysSince);
    const badges: Badge[] = [];

    let meta: Record<string, any> = {};
    try {
      meta = typeof note.metadata === 'string'
        ? JSON.parse(note.metadata as string)
        : ((note.metadata as Record<string, any>) ?? {});
    } catch { /* ok */ }

    if (meta.type === 'atlas_memory') {
      score += 25;
      badges.push({ kind: 'atlas', label: t('misc:notesAtlasMemoryBadge') });
    }

    if (meta.dismissed) {
      badges.push({ kind: 'dismissed', label: t('misc:notesDismissedBadgeLabel') });
    }

    if (note.projectId) {
      score += 5;
      const proj = projects.find((p) => p.id === note.projectId);
      if (proj) badges.push({ kind: 'project', label: proj.name });
    }

    if (daysSince < 1) badges.push({ kind: 'today', label: t('misc:notesTodayBadge') });
    else if (daysSince < 3) badges.push({ kind: 'recent', label: t('misc:notesRecentBadge') });

    return { note, score, badges };
  }).sort((a, b) => b.score - a.score);
}

// ── Badge component ───────────────────────────────────────────────────────────

function BadgeChip({ badge }: { badge: Badge }) {
  if (badge.kind === 'atlas') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300">
        <Brain className="h-2.5 w-2.5" /> {badge.label}
      </span>
    );
  }
  if (badge.kind === 'today') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300">
        <Sparkles className="h-2.5 w-2.5" /> {badge.label}
      </span>
    );
  }
  if (badge.kind === 'recent') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-100 text-blue-600 dark:bg-blue-900/50 dark:text-blue-300">
        <Clock className="h-2.5 w-2.5" /> {badge.label}
      </span>
    );
  }
  if (badge.kind === 'project') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 max-w-[120px] truncate">
        <FolderOpen className="h-2.5 w-2.5 shrink-0" />
        <span className="truncate">{badge.label}</span>
      </span>
    );
  }
  if (badge.kind === 'dismissed') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-muted text-muted-foreground">
        <CheckCheck className="h-2.5 w-2.5" /> {badge.label}
      </span>
    );
  }
  return null;
}

// ── Card component ────────────────────────────────────────────────────────────

function NoteCard({
  scored,
  projects,
  isSelected,
  onClick,
  onDismiss,
  showDismissed,
  index,
  t,
}: {
  scored: ScoredNote;
  projects: Project[];
  isSelected: boolean;
  onClick: () => void;
  onDismiss: () => void;
  showDismissed: boolean;
  index: number;
  t: TFn;
}) {
  const { note, badges } = scored;
  const palette = cardPalette(note.id);
  const proj = projects.find((p) => p.id === note.projectId);

  const plainPreview = note.content
    ? note.content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180)
    : '';

  const updatedDate = note.updatedAt
    ? formatDate(note.updatedAt)
    : '';

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95 }}
      transition={{ duration: 0.2, delay: Math.min(index * 0.04, 0.4) }}
      className={`
        group break-inside-avoid mb-4 cursor-pointer rounded-xl border-2 p-4 relative
        transition-all duration-150
        hover:shadow-lg hover:-translate-y-0.5 hover:scale-[1.01]
        ${palette.bg} ${palette.border}
        ${isSelected ? 'ring-2 ring-primary ring-offset-2 ring-offset-background' : ''}
        ${showDismissed ? 'opacity-60' : ''}
      `}
      onClick={onClick}
      style={{ borderLeftWidth: 4, borderLeftColor: proj?.color || palette.accent }}
    >
      {/* Dismiss / Restore button — visible on hover */}
      <button
        type="button"
        title={showDismissed ? t('misc:notesBoardRestoreTooltip') : t('misc:notesBoardDismissTooltip')}
        onClick={(e) => { e.stopPropagation(); onDismiss(); }}
        className={`
          absolute top-2 right-2 z-10
          flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-semibold
          opacity-0 group-hover:opacity-100 transition-opacity duration-150
          ${showDismissed
            ? 'bg-primary/10 text-primary hover:bg-primary/20'
            : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300 hover:bg-emerald-200 dark:hover:bg-emerald-900/80'}
        `}
      >
        {showDismissed
          ? <><RotateCcw className="h-3 w-3" />{t('misc:notesBoardRestoreLabel')}</>
          : <><CheckCheck className="h-3 w-3" />{t('misc:notesBoardDoneLabel')}</>
        }
      </button>

      {/* Title */}
      <div className="font-semibold text-sm text-foreground leading-snug mb-1.5 line-clamp-2 pr-16">
        {note.title || t('misc:notesUntitled')}
      </div>

      {/* Content preview */}
      {plainPreview && (
        <p className="text-xs text-muted-foreground leading-relaxed mb-3 line-clamp-4">
          {plainPreview}{plainPreview.length >= 180 ? '…' : ''}
        </p>
      )}

      {/* Footer */}
      <div className="flex items-end justify-between gap-2 mt-auto">
        <div className="flex flex-wrap gap-1">
          {badges.map((b, i) => <BadgeChip key={i} badge={b} />)}
        </div>
        <span className="text-[10px] text-muted-foreground/60 whitespace-nowrap shrink-0">{updatedDate}</span>
      </div>
    </motion.div>
  );
}

// ── Main board view ───────────────────────────────────────────────────────────

interface Props {
  notes: Note[];
  projects: Project[];
  selectedNote: Note | null;
  onNoteSelect: (note: Note) => void;
  onSwitchToList: () => void;
  onDismiss: (note: Note) => void;
  showDismissed: boolean;
}

const SUGGESTED_LIMIT = 12;

export function NotesBoardView({
  notes,
  projects,
  selectedNote,
  onNoteSelect,
  onSwitchToList,
  onDismiss,
  showDismissed,
}: Props) {
  const { t } = useTranslation(['misc']);
  const [mode, setMode] = useState<'suggested' | 'all'>('suggested');

  const scored = useMemo(() => scoreNotes(notes, projects, t), [notes, projects, t]);
  const displayed = mode === 'suggested' ? scored.slice(0, SUGGESTED_LIMIT) : scored;

  const handleSelect = (note: Note) => {
    onNoteSelect(note);
    onSwitchToList();
  };

  if (notes.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-muted-foreground">
        <p className="text-sm">
          {showDismissed ? t('misc:notesBoardNoDismissed') : t('misc:notesBoardNoMatch')}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Board header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          {!showDismissed && (
            <>
              <button
                onClick={() => setMode('suggested')}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                  mode === 'suggested' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Sparkles className="h-3 w-3" />
                  {t('misc:notesBoardSuggested')}
                </span>
              </button>
              <button
                onClick={() => setMode('all')}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                  mode === 'all' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {t('misc:notesBoardAllNotes', { n: notes.length })}
              </button>
            </>
          )}
          {showDismissed && (
            <span className="px-3 py-1.5 rounded-full text-xs font-semibold bg-muted text-muted-foreground flex items-center gap-1.5">
              <CheckCheck className="h-3 w-3" />
              {t('misc:notesBoardDismissedNotes', { n: notes.length })}
            </span>
          )}
        </div>
        <Button variant="outline" size="sm" className="gap-1.5 text-xs h-8" onClick={onSwitchToList}>
          <List className="h-3.5 w-3.5" />
          {t('misc:notesBoardListView')}
        </Button>
      </div>

      {!showDismissed && mode === 'suggested' && scored.length > SUGGESTED_LIMIT && (
        <p className="text-xs text-muted-foreground">
          {t('misc:notesBoardShowingRelevant', { n: SUGGESTED_LIMIT })}
        </p>
      )}

      {showDismissed && (
        <p className="text-xs text-muted-foreground">
          {t('misc:notesBoardDismissedHintPre')} <strong>{t('misc:notesBoardRestoreLabel')}</strong> {t('misc:notesBoardDismissedHintPost')}
        </p>
      )}

      {/* Masonry grid */}
      <AnimatePresence>
        <div className="columns-2 gap-4 lg:columns-3 xl:columns-4">
          {displayed.map((s, i) => (
            <NoteCard
              key={s.note.id}
              scored={s}
              projects={projects}
              isSelected={selectedNote?.id === s.note.id}
              onClick={() => handleSelect(s.note)}
              onDismiss={() => onDismiss(s.note)}
              showDismissed={showDismissed}
              index={i}
              t={t}
            />
          ))}
        </div>
      </AnimatePresence>
    </div>
  );
}
