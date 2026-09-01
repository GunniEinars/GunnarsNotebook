/**
 * AI Actions Panel — Header dropdown for recent AI operations
 *
 * Compact header widget that shows a badge with the count of recent
 * AI mutation operations and a dropdown list with one-click undo.
 * Mirrors the InsightsPanel pattern (button + portal dropdown).
 *
 * Data source: ai_operations_log via IPC.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { toolExecutor } from '../../lib/toolExecutor';
import { DATA_CHANGED_EVENT } from '../../lib/toolExecutor';
import {
  Bot,
  ChevronDown,
  Undo2,
  Clock,
  Plus,
  Pencil,
  Trash2,
  Eye,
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

// ── Component ───────────────────────────────────────────────────────────────

interface AiActionsPanelProps {
  className?: string;
}

export function AiActionsPanel(_props: AiActionsPanelProps) {
  const navigate = useNavigate();
  const { t } = useTranslation(['ai', 'common']);
  const ACTION_LABELS = getActionLabels(t);
  const [operations, setOperations] = useState<AiOperation[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [undoing, setUndoing] = useState<number | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0 });

  // ── Fetch operations ────────────────────────────────────────────────────

  const fetchOperations = useCallback(async () => {
    try {
      const result = await tauriAdapter.invoke<AiOperation[]>('ai:opLogList', {
        session_id: 'default',
        limit: 20,
      });
      if (result) {
        setOperations(result);
      }
    } catch {
      // Operations log may not be available yet
    }
  }, []);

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

  // ── Undo handler ────────────────────────────────────────────────────────

  const handleUndo = async (opId: number) => {
    setUndoing(opId);
    try {
      const result = await toolExecutor.undoOperation(opId, 'default');
      if (result.content && !result.content.includes('already undone')) {
        window.dispatchEvent(
          new CustomEvent(DATA_CHANGED_EVENT, {
            detail: { type: 'all', action: 'update' },
          })
        );
      }
      await fetchOperations();
    } catch (e) {
      console.warn('[AiActionsPanel] Undo failed:', e);
    } finally {
      setUndoing(null);
    }
  };

  // ── Derived state ───────────────────────────────────────────────────────

  const mutationOps = operations.filter(
    (op) => op.action === 'create' || op.action === 'update' || op.action === 'delete'
  );

  const recentOps = mutationOps.slice(0, 10);

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <div className="relative">
      {/* Header button */}
      <button
        ref={buttonRef}
        className="flex items-center gap-2 px-3 py-2 rounded-lg bg-background border border-border hover:bg-muted/50 transition-colors"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="relative">
          <Bot className="w-4 h-4 text-muted-foreground" />
          {mutationOps.length > 0 && (
            <span className="absolute -top-1 -right-1 w-4 h-4 bg-primary text-primary-foreground text-[10px] rounded-full flex items-center justify-center font-bold">
              {mutationOps.length > 9 ? '9+' : mutationOps.length}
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
              {recentOps.length === 0 ? (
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
                    const canUndo =
                      !isUndone &&
                      (op.action === 'create' || op.action === 'update' || op.action === 'delete') &&
                      op.undoData;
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
