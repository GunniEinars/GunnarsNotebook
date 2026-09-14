/**
 * AiAuditPanel — floating bottom-right panel that surfaces every item
 * created autonomously by the AI, with per-item undo and bulk clear.
 *
 * Collapses to a badge when minimised. Expands on click.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Bot,
  ChevronDown,
  ChevronUp,
  Undo2,
  Trash2,
  CheckCircle2,
  CalendarDays,
  FileText,
  FolderOpen,
  X,
} from 'lucide-react';
import { Badge } from '../ui/badge';
import { useAiAuditStore, type AiAuditEntry, type AiAuditEntityType } from '../../store/useAiAuditStore';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { emitDataChanged } from '../../lib/toolExecutor';
import { appError } from '../../store/useLogStore';
import { cn } from '@/shared/utils/cn';

// ── Icon per entity type ────────────────────────────────────────────────────

function EntityIcon({ type, className }: { type: AiAuditEntityType; className?: string }) {
  const cls = cn('h-3.5 w-3.5 shrink-0', className);
  switch (type) {
    case 'task':        return <CheckCircle2 className={cls} />;
    case 'event':       return <CalendarDays className={cls} />;
    case 'note':        return <FileText className={cls} />;
    case 'project':     return <FolderOpen className={cls} />;
    case 'transmittal': return <FileText className={cls} />;
    case 'contact':     return <FileText className={cls} />;
    default:            return <FileText className={cls} />;
  }
}

// ── Undo helpers ────────────────────────────────────────────────────────────

const DELETE_COMMANDS: Record<AiAuditEntityType, string> = {
  task:        'task:delete',
  event:       'event:delete',
  note:        'note:delete',
  project:     'project:delete',
  transmittal: 'transmittal:delete',
  contact:     'contact:delete',
};

/**
 * Undo only succeeds when a row actually disappeared.
 *
 * The five delete commands used to return `()`, discarding the rows-affected
 * count `database::execute` already produces — so a DELETE that matched no
 * row (the audit entry's id already gone, a stale entry, or the row created
 * under a MISLABELLED entity type — see the type note below) was
 * indistinguishable from a real deletion: no error thrown either way. This
 * panel then marked the entry undone and told the user their AI-created row
 * was removed, when nothing had happened.
 *
 * Returns the real row count now that the five commands report it (matching
 * event_delete's pre-existing, correct shape).
 */
export async function undoEntry(entry: AiAuditEntry): Promise<number> {
  const cmd = DELETE_COMMANDS[entry.entityType];
  const rowsDeleted = await tauriAdapter.invoke<number>(cmd, entry.entityId);
  if ((rowsDeleted ?? 0) > 0) {
    emitDataChanged({ type: (entry.entityType as any), action: 'delete', id: entry.entityId });
  }
  return rowsDeleted ?? 0;
}

// ── Row ─────────────────────────────────────────────────────────────────────

function AuditRow({ entry, onUndo }: { entry: AiAuditEntry; onUndo: (id: string) => void }) {
  const [loading, setLoading] = useState(false);
  const [undoError, setUndoError] = useState<string | null>(null);
  const { t } = useTranslation(['ai', 'common']);

  const handleUndo = async () => {
    setLoading(true);
    setUndoError(null);
    try {
      const rowsDeleted = await undoEntry(entry);
      if (rowsDeleted > 0) {
        onUndo(entry.auditId);
      } else {
        // A DELETE that matched no row threw no exception — the entry stays
        // active (onUndo is not called) rather than being marked undone for
        // a row that was never actually removed.
        const msg = `No ${entry.entityType} row matched id ${entry.entityId} — nothing was deleted.`;
        appError('[AiAuditPanel]', 'Undo matched no row', { entityType: entry.entityType, entityId: entry.entityId });
        setUndoError(msg);
      }
    } catch (e) {
      // Reaching only console.error is a silent outcome the user never
      // sees — this is the panel that exists specifically to show them what
      // the AI did, so a failure here of all places must not be invisible.
      const msg = e instanceof Error ? e.message : String(e);
      appError('[AiAuditPanel]', 'Undo failed', { entityType: entry.entityType, entityId: entry.entityId, error: msg });
      setUndoError(msg);
    } finally {
      setLoading(false);
    }
  };

  const timeAgo = (() => {
    const s = Math.floor((Date.now() - entry.createdAt) / 1000);
    if (s < 60) return t('ai:timeJustNow');
    if (s < 3600) return t('ai:timeMinutesAgo', { n: Math.floor(s / 60) });
    return t('ai:timeHoursAgo', { n: Math.floor(s / 3600) });
  })();

  return (
    <div
      className={cn(
        'flex items-start gap-2 py-2 px-3 rounded-md transition-opacity',
        entry.undone && 'opacity-40 line-through'
      )}
    >
      <EntityIcon type={entry.entityType} className="mt-0.5 text-muted-foreground" />
      <div className="flex-1 min-w-0">
        <p className="text-xs font-medium leading-tight truncate">{entry.entityTitle}</p>
        <p className="text-[10px] text-muted-foreground mt-0.5">
          {entry.source} · {timeAgo}
          {entry.confidence != null && (
            <span className={cn('ml-1', entry.confidence < 0.75 ? 'text-amber-500' : 'text-emerald-500')}>
              {Math.round(entry.confidence * 100)}%
            </span>
          )}
        </p>
        {undoError && (
          <p className="text-[10px] text-destructive mt-0.5 truncate" title={undoError}>
            {undoError}
          </p>
        )}
      </div>
      {!entry.undone && (
        <button
          onClick={handleUndo}
          disabled={loading}
          className="text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50 mt-0.5"
          title={t('ai:undoThisAiAction')}
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

// ── Main panel ──────────────────────────────────────────────────────────────

export function AiAuditPanel() {
  const { entries, unseenCount, markUndone, acknowledge, clear } = useAiAuditStore();
  const [expanded, setExpanded] = useState(false);
  const { t } = useTranslation(['ai', 'common']);

  // Only show if there are entries
  if (entries.length === 0) return null;

  const activeEntries = entries.filter((e) => !e.undone);
  const displayEntries = entries.slice(0, 20);

  const handleToggle = () => {
    setExpanded((v) => !v);
    if (!expanded) acknowledge();
  };

  const handleClear = () => {
    clear();
    setExpanded(false);
  };

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col items-end gap-2 pointer-events-none">
      <AnimatePresence>
        {expanded && (
          <motion.div
            key="panel"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: 0.15 }}
            className="pointer-events-auto w-72 bg-popover border border-border rounded-xl shadow-xl overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-3 py-2.5 border-b border-border">
              <div className="flex items-center gap-2">
                <Bot className="h-3.5 w-3.5 text-primary" />
                <span className="text-xs font-semibold">{t('ai:aiActionsTitle')}</span>
                <Badge variant="secondary" className="h-4 text-[10px] px-1.5">
                  {activeEntries.length}
                </Badge>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={handleClear}
                  className="text-muted-foreground hover:text-destructive transition-colors"
                  title={t('ai:clearAllActions')}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={handleToggle}
                  className="text-muted-foreground hover:text-foreground transition-colors"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Entry list */}
            <div className="max-h-72 overflow-y-auto divide-y divide-border/50">
              {displayEntries.map((entry) => (
                <AuditRow
                  key={entry.auditId}
                  entry={entry}
                  onUndo={markUndone}
                />
              ))}
              {entries.length > 20 && (
                <p className="text-[10px] text-muted-foreground text-center py-2">
                  {t('ai:moreInHistory', { n: entries.length - 20 })}
                </p>
              )}
            </div>

            {/* Footer hint */}
            <div className="px-3 py-2 border-t border-border bg-muted/30">
              <p className="text-[10px] text-muted-foreground">
                {t('ai:auditHintBefore')} <Undo2 className="inline h-2.5 w-2.5" /> {t('ai:auditHintAfter')}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating toggle button */}
      <button
        onClick={handleToggle}
        className="pointer-events-auto relative flex items-center gap-2 bg-primary text-primary-foreground rounded-full px-3 py-2 shadow-lg hover:bg-primary/90 transition-colors text-xs font-medium"
      >
        <Bot className="h-3.5 w-3.5" />
        <span>{t('ai:aiActionsTitle')}</span>
        {unseenCount > 0 && !expanded && (
          <span className="absolute -top-1.5 -right-1.5 h-4.5 w-4.5 rounded-full bg-emerald-500 text-white text-[9px] font-bold flex items-center justify-center min-w-[18px] px-0.5">
            +{unseenCount}
          </span>
        )}
        {expanded ? (
          <ChevronDown className="h-3 w-3 opacity-70" />
        ) : (
          <ChevronUp className="h-3 w-3 opacity-70" />
        )}
      </button>
    </div>
  );
}
