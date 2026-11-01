/**
 * AI Actions Panel — THE header dropdown for AI operations.
 *
 * ONE canonical Actions entry point (Phase 3.77 UI deduplication). The header
 * `Actions` control is the single launcher for:
 *
 *  1. Recent AI operations — `ai_operations_log` via IPC, one-click undo
 *     (the tool executor's operation log).
 *  2. Rows Atlas created OUTSIDE chat (autonomous cycles, Catch-Up, scaffold,
 *     Telegram) — the renderer audit store — with per-item undo, an unseen
 *     indicator and a clear action.
 *
 * The second half used to live in a separate floating bottom-right `AI Actions`
 * launcher (`AiAuditPanel`). It was removed at the owning component/render
 * level — not hidden — and its functionality moved HERE, so the user never has
 * to decide between "Actions" and "AI Actions" for the same job. No second
 * store, no parallel menu definition: both sections read the same sources the
 * two surfaces always read.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { useToast } from '../ui/toast';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { toolExecutor } from '../../lib/toolExecutor';
import { DATA_CHANGED_EVENT } from '../../lib/toolExecutor';
import { wasApplied } from '../../lib/toolOutcome';
import { undoUnsupportedReason } from '../../lib/aiOperationUndoPolicy';
import { undoEntry } from '../../lib/aiAuditUndo';
import { useAiAuditStore, type AiAuditEntry, type AiAuditEntityType } from '../../store/useAiAuditStore';
import { useAiConversationStore } from '../../store/useAiConversationStore';
import { appError } from '../../store/useLogStore';
import { cn } from '@/shared/utils/cn';
import {
  Bot,
  ChevronDown,
  Undo2,
  Clock,
  Plus,
  Pencil,
  Trash2,
  Eye,
  CheckCircle2,
  CalendarDays,
  FileText,
  FolderOpen,
} from 'lucide-react';

// ── Types ──────────────────────────────────────────────────────────────────

interface AiOperation {
  id: number;
  sessionId: string;
  ts: number;
  toolName: string;
  entityType?: string;
  entityId?: string;
  action: string;
  argsJson?: string;
  resultJson?: string;
  undoData?: string;
  undone: number;
  undoneAt?: number;
}

// ── Constants ───────────────────────────────────────────────────────────────

const ACTION_ICONS: Record<string, typeof Plus> = {
  create: Plus,
  update: Pencil,
  delete: Trash2,
  read: Eye,
};

const ACTION_COLORS: Record<string, string> = {
  create: 'text-emerald-500 dark:text-emerald-400',
  update: 'text-blue-500 dark:text-blue-400',
  delete: 'text-red-500 dark:text-red-400',
  read: 'text-slate-500 dark:text-slate-400',
};

const ACTION_BG: Record<string, string> = {
  create: 'bg-emerald-500/15',
  update: 'bg-blue-500/15',
  delete: 'bg-red-500/15',
  read: 'bg-slate-500/15',
};

const MAX_AUDIT_ROWS = 20;

function getActionLabels(t: (key: string) => string): Record<string, string> {
  return {
    create: t('ai:actionCreated'),
    update: t('ai:actionUpdated'),
    delete: t('ai:actionDeleted'),
  };
}

function formatTimeAgo(ts: number, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const diff = Date.now() - ts;
  if (diff < 60000) return t('ai:timeJustNow');
  if (diff < 3600000) return t('ai:timeMinutesAgo', { n: Math.floor(diff / 60000) });
  if (diff < 86400000) return t('ai:timeHoursAgo', { n: Math.floor(diff / 3600000) });
  return t('ai:timeDaysAgo', { n: Math.floor(diff / 86400000) });
}

function getEntityName(argsJson?: string): string {
  if (!argsJson) return '';
  try {
    const args = JSON.parse(argsJson);
    return args.name || args.title || args.subject || '';
  } catch {
    return '';
  }
}

function getEntityRoute(entityType?: string, entityId?: string): string | null {
  switch (entityType?.toLowerCase()) {
    case 'task':        return '/tasks';
    case 'project':     return entityId ? `/projects/${entityId}` : '/projects';
    case 'rfi':         return '/rfis';
    case 'note':        return '/notes';
    case 'co':
    case 'change_order':
    case 'changeorder': return '/change-orders';
    case 'transmittal': return '/transmittals';
    case 'event':       return '/calendar';
    default:            return null;
  }
}

function AuditEntityIcon({ type, className }: { type: AiAuditEntityType; className?: string }) {
  const cls = cn('h-3.5 w-3.5 shrink-0', className);
  switch (type) {
    case 'task':        return <CheckCircle2 className={cls} />;
    case 'event':       return <CalendarDays className={cls} />;
    case 'note':        return <FileText className={cls} />;
    case 'project':     return <FolderOpen className={cls} />;
    default:            return <FileText className={cls} />;
  }
}

/**
 * One row Atlas created outside chat, with its undo. The undo contract lives in
 * `lib/aiAuditUndo.ts`; this component owns only the presentation and the
 * honest failure message.
 */
function AuditEntryRow({
  entry,
  onUndo,
}: {
  entry: AiAuditEntry;
  onUndo: (auditId: string) => void;
}) {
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
        const msg = `No ${entry.entityType} row matched id ${entry.entityId} — nothing was deleted.`;
        appError('[AiActionsPanel]', 'Undo matched no row', { entityType: entry.entityType, entityId: entry.entityId });
        setUndoError(msg);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      appError('[AiActionsPanel]', 'Undo failed', { entityType: entry.entityType, entityId: entry.entityId, error: msg });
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
        'flex items-start gap-2 py-1.5 px-2 rounded-md text-xs transition-opacity',
        entry.undone && 'opacity-40 line-through'
      )}
    >
      <AuditEntityIcon type={entry.entityType} className="mt-0.5 text-muted-foreground" />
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
        <Button
          variant="ghost"
          size="sm"
          onClick={handleUndo}
          disabled={loading}
          className="h-5 w-5 p-0 text-muted-foreground hover:text-orange-600 shrink-0 mt-0.5"
          title={t('ai:undoThisAiAction')}
          aria-label={t('ai:undoThisAiAction')}
        >
          <Undo2 className="h-3 w-3" />
        </Button>
      )}
    </div>
  );
}

// ── Component ───────────────────────────────────────────────────────────────

interface AiActionsPanelProps {
  className?: string;
}

export function AiActionsPanel(_props: AiActionsPanelProps) {
  const navigate = useNavigate();
  const { t } = useTranslation(['ai', 'common']);
  const { success, error } = useToast();
  const ACTION_LABELS = getActionLabels(t);
  const [operations, setOperations] = useState<AiOperation[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [undoing, setUndoing] = useState<number | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0 });

  // The audit half of the menu — the same store the removed floating panel read.
  const { entries: auditEntries, unseenCount, markUndone, acknowledge, clear } = useAiAuditStore();
  const displayAuditEntries = auditEntries.slice(0, MAX_AUDIT_ROWS);
  const activeAuditEntries = auditEntries.filter((e) => !e.undone);

  // AI operations are recorded per CHAT SESSION. Without a real conversation id
  // there is nothing to list, and calling the command anyway is what produced
  // `ai_op_log_list … missing required key sessionId` on every page mount: the
  // call sent `session_id` (snake_case) with a fabricated "default" session,
  // while Tauri expects `sessionId`. Both halves are fixed here.
  const activeConversationId = useAiConversationStore((state) => state.activeConversationId);

  // ── Fetch operations ────────────────────────────────────────────────────

  const fetchOperations = useCallback(async () => {
    if (!activeConversationId) {
      setOperations([]);
      return;
    }
    try {
      const result = await tauriAdapter.invoke<AiOperation[]>('ai:opLogList', {
        sessionId: activeConversationId,
        limit: 20,
      });
      if (result) {
        setOperations(result);
      }
    } catch {
      // Operations log may not be available yet
    }
  }, [activeConversationId]);

  useEffect(() => {
    fetchOperations();
  }, [fetchOperations]);

  useEffect(() => {
    const handler = () => fetchOperations();
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [fetchOperations]);

  useEffect(() => {
    const interval = setInterval(fetchOperations, 30000);
    return () => clearInterval(interval);
  }, [fetchOperations]);

  // ── Close on outside click ──────────────────────────────────────────────

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        expanded &&
        !buttonRef.current?.contains(target) &&
        !dropdownRef.current?.contains(target)
      ) {
        setExpanded(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [expanded]);

  // ── Calculate dropdown position ─────────────────────────────────────────

  useEffect(() => {
    if (expanded && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      setDropdownPosition({
        top: rect.bottom + 8,
        left: Math.min(rect.left, window.innerWidth - 340),
      });
    }
  }, [expanded]);

  // ── Undo handler (operations half) ──────────────────────────────────────

  const handleUndo = async (opId: number) => {
    if (!activeConversationId) return;
    setUndoing(opId);
    try {
      // The operation was recorded under the ACTIVE conversation, so Undo must
      // ask for that same session. The old hardcoded `'default'` never found
      // the row, and every click answered "Operation #N not found."
      const result = await toolExecutor.undoOperation(opId, activeConversationId);
      if (wasApplied(result.content, result.metadata)) {
        success(t('ai:undoSucceeded'), result.content);
        window.dispatchEvent(
          new CustomEvent(DATA_CHANGED_EVENT, {
            detail: { type: 'all', action: 'update' },
          })
        );
      } else {
        error(t('ai:undoFailed'), result.content);
      }
      await fetchOperations();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      appError('[AiActionsPanel]', 'Undo failed', { operationId: opId, error: msg });
      error(t('ai:undoFailed'), msg);
    } finally {
      setUndoing(null);
    }
  };

  // ── Derived state ───────────────────────────────────────────────────────

  const mutationOps = operations.filter(
    (op) => op.action === 'create' || op.action === 'update' || op.action === 'delete'
  );

  const recentOps = mutationOps.slice(0, 10);
  const badgeCount = mutationOps.length + unseenCount;

  const handleToggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next) acknowledge();
  };

  const hasAnyRows = recentOps.length > 0 || displayAuditEntries.length > 0;

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <div className="relative">
      {/* Header button — THE one Actions launcher */}
      <button
        ref={buttonRef}
        aria-label={t('ai:actionsLabel')}
        aria-expanded={expanded}
        className="flex items-center gap-2 px-3 py-2 rounded-lg bg-background border border-border hover:bg-muted/50 transition-colors"
        onClick={handleToggle}
      >
        <div className="relative">
          <Bot className="w-4 h-4 text-muted-foreground" />
          {badgeCount > 0 && (
            <span className="absolute -top-1 -right-1 w-4 h-4 bg-primary text-primary-foreground text-[10px] rounded-full flex items-center justify-center font-bold">
              {badgeCount > 9 ? '9+' : badgeCount}
            </span>
          )}
        </div>
        <span className="text-xs font-medium hidden sm:inline">{t('ai:actionsLabel')}</span>
        <ChevronDown
          className={`w-3 h-3 text-muted-foreground transition-transform ${expanded ? 'rotate-180' : ''}`}
        />
      </button>

      {/* Dropdown panel */}
      {expanded &&
        createPortal(
          <div
            ref={dropdownRef}
            className="fixed w-80 bg-card border border-border rounded-lg shadow-2xl"
            style={{
              zIndex: 999999,
              pointerEvents: 'auto',
              top: dropdownPosition.top,
              left: dropdownPosition.left,
            }}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-3 py-2.5 border-b bg-muted/30 rounded-t-lg">
              <span className="text-xs font-semibold">{t('ai:recentAiActions')}</span>
              {mutationOps.length > 0 && (
                <Badge variant="outline" className="h-5 text-[10px] px-1.5">
                  {mutationOps.length}
                </Badge>
              )}
            </div>

            {/* Operations list */}
            <div className="max-h-72 overflow-y-auto">
              {!hasAnyRows ? (
                <div className="text-center py-6 text-muted-foreground">
                  <Bot className="w-6 h-6 mx-auto mb-2 opacity-30" />
                  <p className="text-sm">{t('ai:noActionsYet')}</p>
                  <p className="text-xs mt-1">{t('ai:actionsWillAppear')}</p>
                </div>
              ) : (
                <div className="p-2 space-y-0.5">
                  {recentOps.map((op) => {
                    const ActionIcon = ACTION_ICONS[op.action] || Eye;
                    const colorClass = ACTION_COLORS[op.action] || ACTION_COLORS.read;
                    const bgClass = ACTION_BG[op.action] || ACTION_BG.read;
                    const actionLabel = ACTION_LABELS[op.action] || op.action;
                    const entityName = getEntityName(op.argsJson);
                    const isUndone = op.undone === 1;
                    // Undo is offered only where the stored state can restore
                    // the SAME row. An RFI (mapped to note:* commands) and a
                    // delete (re-created under a new id) cannot be reversed,
                    // so the history stays visible and the action is withheld.
                    const undoBlockedReason = undoUnsupportedReason(op);
                    const canUndo =
                      !isUndone &&
                      !undoBlockedReason &&
                      (op.action === 'create' || op.action === 'update' || op.action === 'delete') &&
                      op.undoData;
                    const undoUnavailableHint =
                      !isUndone && undoBlockedReason
                        ? t(
                            undoBlockedReason === 'rfi_not_a_note'
                              ? 'ai:undoUnavailableRfi'
                              : 'ai:undoUnavailableDeleted'
                          )
                        : null;
                    const viewRoute = getEntityRoute(op.entityType, op.entityId);

                    return (
                      <div
                        key={op.id}
                        className={`flex items-center gap-2 py-1.5 px-2 rounded-md text-xs hover:bg-muted/40 transition-colors ${
                          isUndone ? 'opacity-40 line-through' : ''
                        }`}
                      >
                        {/* Action icon */}
                        <span
                          className={`shrink-0 inline-flex items-center justify-center h-5 w-5 rounded ${bgClass} ${colorClass}`}
                        >
                          <ActionIcon className="h-3 w-3" />
                        </span>

                        {/* Description */}
                        <span className="truncate flex-1 min-w-0">
                          <span className="font-medium">{actionLabel}</span>{' '}
                          <span className="text-muted-foreground">
                            {op.entityType || t('ai:genericItem')}
                            {entityName ? ` "${entityName}"` : ''}
                          </span>
                        </span>

                        {/* Timestamp */}
                        <span className="shrink-0 text-muted-foreground/60 flex items-center gap-0.5">
                          <Clock className="h-2.5 w-2.5" />
                          {formatTimeAgo(op.ts, t)}
                        </span>

                        {/* View entity button */}
                        {viewRoute && !isUndone && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-5 w-5 p-0 text-muted-foreground hover:text-primary shrink-0"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpanded(false);
                              navigate(viewRoute);
                            }}
                            title={t('ai:viewEntity', { type: op.entityType || t('ai:genericItem') })}
                          >
                            <Eye className="h-3 w-3" />
                          </Button>
                        )}

                        {/* Undo unavailable — the history is kept, the reversal is withheld */}
                        {undoUnavailableHint && (
                          <Badge
                            variant="outline"
                            className="h-4 text-[9px] px-1 opacity-60 shrink-0"
                            title={undoUnavailableHint}
                          >
                            {t('ai:undoUnavailable')}
                          </Badge>
                        )}

                        {/* Undo button */}
                        {canUndo && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-5 w-5 p-0 text-muted-foreground hover:text-orange-600 shrink-0"
                            disabled={undoing === op.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleUndo(op.id);
                            }}
                            title={t('ai:undoThisAction')}
                          >
                            {undoing === op.id ? (
                              <span className="animate-pulse text-[9px]">…</span>
                            ) : (
                              <Undo2 className="h-3 w-3" />
                            )}
                          </Button>
                        )}

                        {/* Undone badge */}
                        {isUndone && (
                          <Badge
                            variant="outline"
                            className="h-4 text-[9px] px-1 opacity-60 shrink-0"
                          >
                            {t('ai:undoneBadge')}
                          </Badge>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Rows created outside chat — the section the removed floating
                launcher carried. Same store, same undo, same honest failure. */}
            {displayAuditEntries.length > 0 && (
              <div className="border-t">
                <div className="flex items-center justify-between px-3 py-2 bg-muted/20">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-primary" />
                    <span className="text-xs font-semibold">{t('ai:aiActionsTitle')}</span>
                    <Badge variant="secondary" className="h-4 text-[10px] px-1.5">
                      {activeAuditEntries.length}
                    </Badge>
                  </div>
                  <button
                    onClick={clear}
                    className="text-muted-foreground hover:text-destructive transition-colors"
                    title={t('ai:clearAllActions')}
                    aria-label={t('ai:clearAllActions')}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="max-h-64 overflow-y-auto divide-y divide-border/50">
                  {displayAuditEntries.map((entry) => (
                    <AuditEntryRow key={entry.auditId} entry={entry} onUndo={markUndone} />
                  ))}
                  {auditEntries.length > MAX_AUDIT_ROWS && (
                    <p className="text-[10px] text-muted-foreground text-center py-2">
                      {t('ai:moreInHistory', { n: auditEntries.length - MAX_AUDIT_ROWS })}
                    </p>
                  )}
                </div>
                <div className="px-3 py-2 border-t border-border bg-muted/30">
                  <p className="text-[10px] text-muted-foreground">
                    {t('ai:auditHintBefore')} <Undo2 className="inline h-2.5 w-2.5" /> {t('ai:auditHintAfter')}
                  </p>
                </div>
              </div>
            )}

            {/* Footer */}
            {mutationOps.length > 10 && (
              <div className="px-3 py-2 border-t bg-muted/30 rounded-b-lg text-center text-[10px] text-muted-foreground">
                {t('ai:showingOfActions', { shown: 10, total: mutationOps.length })}
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
