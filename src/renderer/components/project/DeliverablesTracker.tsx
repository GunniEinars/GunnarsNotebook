/**
 * Deliverables Tracker Component
 *
 * UI for managing project deliverables / afurðir.
 */

import { useEffect, useState, useCallback, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import {
    Table, TableBody, TableCell, TableHead, TableHeader, TableRow
} from '../ui/table';
import {
    Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription
} from '../ui/dialog';
import { useToast } from '../ui/toast';
import type {
    ProjectDeliverable, DeliverableSummary, ProjectDeliverableCreate, DeliverableStatus, DeliverableType, DeliverablePriority
} from '@/shared/types';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { ipc } from '../../lib/ipc';
import { emitDataChanged, DATA_CHANGED_EVENT } from '../../lib/toolExecutor';
import { formatDate } from '../../lib/dateFormat';
import {
    startDeliverableIssuanceMonitoring,
    pickDeliverableMission,
    deliverableMonitoringState,
    type DeliverableMonitoringState,
} from '../../lib/autonomousAgent/deliverableIssuance';
import { isOpenDeliverable } from '../../lib/registerStatus';
import type { ScheduledIntent } from '../../lib/bindings';

// Status badge variants
function getStatusBadgeVariant(status: DeliverableStatus): 'default' | 'secondary' | 'destructive' | 'outline' {
    switch (status) {
        case 'approved':
        case 'delivered': return 'default';
        case 'in_progress':
        case 'internal_review':
        case 'external_review': return 'secondary';
        case 'cancelled': return 'outline';
        case 'planned':
        case 'revision_required': return 'outline';
        default: return 'outline';
    }
}

// Type badge colors
function getTypeColor(type: DeliverableType): string {
    switch (type) {
        case 'drawing':
        case 'drawing_package': return 'bg-purple-100 text-purple-800';
        case 'report':
        case 'memo': return 'bg-blue-100 text-blue-800';
        case 'model_bim': return 'bg-green-100 text-green-800';
        case 'specification': return 'bg-orange-100 text-orange-800';
        case 'estimate': return 'bg-yellow-100 text-yellow-800';
        case 'schedule_package': return 'bg-cyan-100 text-cyan-800';
        case 'permit_package': return 'bg-red-100 text-red-800';
        case 'review_response': return 'bg-pink-100 text-pink-800';
        case 'meeting_output': return 'bg-indigo-100 text-indigo-800';
        default: return 'bg-gray-100 text-gray-800';
    }
}

const TYPE_LABEL_KEY: Record<DeliverableType, string> = {
    drawing: 'project:deliverableTypeDrawing',
    drawing_package: 'project:deliverableTypeDrawingPackage',
    report: 'project:deliverableTypeReport',
    memo: 'project:deliverableTypeMemo',
    model_bim: 'project:deliverableTypeModelBim',
    specification: 'project:deliverableTypeSpecification',
    estimate: 'project:deliverableTypeEstimate',
    schedule_package: 'project:deliverableTypeSchedulePackage',
    permit_package: 'project:deliverableTypePermitPackage',
    review_response: 'project:deliverableTypeReviewResponse',
    meeting_output: 'project:deliverableTypeMeetingOutput',
    other: 'project:deliverableTypeOther',
};

const PRIORITY_LABEL_KEY: Record<DeliverablePriority, string> = {
    low: 'project:priorityLow',
    medium: 'project:priorityMedium',
    high: 'project:priorityHigh',
    critical: 'project:priorityCritical',
};

const STATUS_LABEL_KEY: Record<DeliverableStatus, string> = {
    planned: 'project:deliverableStatusPlanned',
    in_progress: 'project:deliverableStatusInProgress',
    internal_review: 'project:deliverableStatusInternalReview',
    external_review: 'project:deliverableStatusExternalReview',
    revision_required: 'project:deliverableStatusRevisionRequired',
    approved: 'project:deliverableStatusApproved',
    delivered: 'project:deliverableStatusDelivered',
    cancelled: 'project:deliverableStatusCancelled',
};

/**
 * Atlas monitoring state → label + tone. This is DELIBERATELY separate from the
 * Status column above: the deliverable's own status is authoritative and stays
 * exactly where it is. "Needs attention" here describes Atlas's responsibility,
 * never the deliverable's register status — presenting one as the other is the
 * confusion `riskStatus.ts`/`taskStatus.ts` exist to prevent.
 */
const ATLAS_STATE_LABEL_KEY: Record<DeliverableMonitoringState, string> = {
    monitoring: 'project:atlasStateMonitoring',
    needs_attention: 'project:atlasStateNeedsAttention',
    completed: 'project:atlasStateCompleted',
    blocked: 'project:atlasStateBlocked',
};

const ATLAS_STATE_CLASS: Record<DeliverableMonitoringState, string> = {
    monitoring: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
    needs_attention: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    completed: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    blocked: 'border-slate-400/40 bg-slate-400/10 text-slate-600 dark:text-slate-300',
};

// Dates come from lib/dateFormat — this file used to carry its own copy.

// Convert timestamp to YYYY-MM-DD for date input (local time)
function timestampToDateInput(timestamp: number | null | undefined): string {
    if (!timestamp) return '';
    // Use local time to avoid UTC shifts
    const date = new Date(timestamp);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

// Convert date input YYYY-MM-DD to timestamp
function dateInputToTimestamp(value: string): number | undefined {
    if (!value) return undefined;
    // Parse as UTC midnight to avoid timezone issues
    const [year, month, day] = value.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day)).getTime();
}

interface DeliverablesTrackerProps {
    projectId: string;
    projectName: string;
}

export function DeliverablesTracker({ projectId }: DeliverablesTrackerProps) {
    const { t } = useTranslation(['project', 'common']);
    const toast = useToast();
    const [deliverables, setDeliverables] = useState<ProjectDeliverable[]>([]);
    const [summary, setSummary] = useState<DeliverableSummary | null>(null);
    const [loading, setLoading] = useState(true);
    const [editDialogOpen, setEditDialogOpen] = useState(false);
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [selectedDeliverable, setSelectedDeliverable] = useState<ProjectDeliverable | null>(null);
    const [editForm, setEditForm] = useState<Partial<ProjectDeliverableCreate>>({});
    const [isCreating, setIsCreating] = useState(false);
    const [missions, setMissions] = useState<ScheduledIntent[]>([]);
    const [monitoringBusyId, setMonitoringBusyId] = useState<string | null>(null);

    // Load data
    const loadData = useCallback(async () => {
        try {
            setLoading(true);
            const [data, summaryData, missionRows] = await Promise.all([
                tauriAdapter.invoke<any[]>('deliverable_list', { projectId }),
                tauriAdapter.invoke<any>('deliverable_get_summary', { projectId }),
                // A Mission read failure must NOT blank the register — the Atlas
                // column degrades to "not monitored", which is honest, where a
                // failed Promise.all would hide every deliverable.
                ipc.scheduledIntent.list(projectId).catch(() => [] as ScheduledIntent[]),
            ]);
            setDeliverables(data || []);
            setSummary(summaryData);
            setMissions(missionRows || []);
        } catch (error) {
            console.error('Failed to load deliverables:', error);
            toast.error(t('project:loadDeliverablesFailed'));
        } finally {
            setLoading(false);
        }
    }, [projectId, toast, t]);

    useEffect(() => {
        loadData();
        // A Mission evaluation (needs_attention / completed) records Activity and
        // emits DATA_CHANGED, so the Atlas badge updates without a manual reload.
        const handler = () => void loadData();
        window.addEventListener(DATA_CHANGED_EVENT, handler);
        return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
    }, [loadData]);

    // Open create dialog
    const handleCreate = () => {
        setIsCreating(true);
        setEditForm({
            title: '',
            type: 'other',
            status: 'planned',
            priority: 'medium',
            notes: '',
            plannedStart: undefined,
            plannedDue: undefined,
        });
        setSelectedDeliverable(null);
        setEditDialogOpen(true);
    };

    // Open edit dialog
    const handleEdit = (item: ProjectDeliverable) => {
        setIsCreating(false);
        setSelectedDeliverable(item);
        setEditForm({
            title: item.title,
            code: item.code || '',
            description: item.description || '',
            type: item.type,
            division: item.division || '',
            phase: item.phase || '',
            status: item.status,
            priority: item.priority,
            plannedStart: item.plannedStart || undefined,
            plannedDue: item.plannedDue || undefined,
            ownerUserId: item.ownerUserId || '',
            notes: item.notes || '',
        });
        setEditDialogOpen(true);
    };

    // Save (create or update)
    const handleSave = async () => {
        try {
            if (isCreating) {
                const created = await tauriAdapter.invoke<any>('deliverable_create', {
                    projectId,
                    ...editForm,
                });
                toast.success(t('project:deliverableCreated'));
                if (created?.id) {
                    emitDataChanged({ type: 'deliverable', action: 'create', id: created.id, projectId });
                }
            } else if (selectedDeliverable) {
                const written = await tauriAdapter.invoke<any>('deliverable_update', {
                    id: selectedDeliverable.id,
                    data: editForm
                });
                toast.success(t('project:deliverableUpdated'));
                // This register writes straight through IPC, so it must also be the
                // place the semantic event is derived. Without it, a status change
                // made here is invisible to a Mission watching this deliverable:
                // setting it to `delivered` would NOT complete the monitoring until
                // the next fallback sweep. The tool path has always done this; the
                // register never did.
                emitDataChanged(
                    { type: 'deliverable', action: 'update', id: selectedDeliverable.id, projectId },
                    {
                        origin: 'user',
                        previous: { status: selectedDeliverable.status },
                        current: { status: written?.status ?? editForm.status },
                    },
                );
            }
            setEditDialogOpen(false);
            loadData();
        } catch (error) {
            console.error('Failed to save deliverable:', error);
            toast.error(t('project:saveDeliverableFailed'));
        }
    };

    // Delete
    const handleDelete = async () => {
        if (!selectedDeliverable) return;
        try {
            await tauriAdapter.invoke<any>('deliverable_delete', { id: selectedDeliverable.id });
            toast.success(t('project:deliverableDeleted'));
            setDeleteDialogOpen(false);
            emitDataChanged({ type: 'deliverable', action: 'delete', id: selectedDeliverable.id, projectId });
            loadData();
        } catch (error) {
            console.error('Failed to delete deliverable:', error);
            toast.error(t('project:deleteDeliverableFailed'));
        }
    };

    /**
     * "Monitor issuance" — the deterministic setup door. Everything persisted is
     * read off the clicked row (canonical id + label + plannedDue); no model, no
     * name resolution, no active-page guessing. An existing Mission is reported
     * rather than duplicated.
     */
    const handleMonitor = async (item: ProjectDeliverable) => {
        if (pickDeliverableMission(missions, item.id)) {
            toast.info(t('project:atlasAlreadyMonitoring', { label: item.code || item.title }));
            return;
        }
        setMonitoringBusyId(item.id);
        try {
            const result = await startDeliverableIssuanceMonitoring({ projectId, deliverable: item });
            if (!result.ok) {
                if (result.reason === 'terminal-deliverable') {
                    toast.error(
                        t('project:atlasMonitorNotPossible', { status: t(STATUS_LABEL_KEY[item.status]) }),
                    );
                } else {
                    toast.error(t('project:atlasMonitorFailed'));
                }
                return;
            }
            if (result.alreadyMonitoring) {
                toast.info(t('project:atlasAlreadyMonitoring', { label: result.label }));
            } else {
                // The Mutation owner emits the change boundary (the helper module
                // stays IPC-only and free of the tool executor, so no import cycle).
                emitDataChanged({ type: 'event', action: 'create', id: result.mission.id, projectId });
                const due = item.plannedDue && item.plannedDue > 0 ? item.plannedDue : null;
                toast.success(
                    t('project:atlasMonitoringStarted', { label: result.label }),
                    due ? t('project:atlasMonitoringStartedDue', { date: formatDate(due) }) : undefined,
                );
            }
            await loadData();
        } catch (error) {
            console.error('Failed to start Atlas monitoring:', error);
            toast.error(t('project:atlasMonitorFailed'), String(error));
        } finally {
            setMonitoringBusyId(null);
        }
    };

    if (loading) {
        return (
            <Card>
                <CardContent className="p-8 text-center text-muted-foreground">
                    {t('project:loadingDeliverables')}
                </CardContent>
            </Card>
        );
    }

    return (
        <div className="space-y-6">
            {/* Summary Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4">
                <Card>
                    <CardContent className="p-4">
                        <div className="text-sm text-muted-foreground">{t('project:summaryTotalLabel')}</div>
                        <div className="text-2xl font-bold">{summary?.total || 0}</div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="p-4">
                        <div className="text-sm text-muted-foreground">{t('project:summaryPlannedLabel')}</div>
                        <div className="text-2xl font-bold">{summary?.planned || 0}</div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="p-4">
                        <div className="text-sm text-muted-foreground">{t('project:summaryInProgressLabel')}</div>
                        <div className="text-2xl font-bold">{summary?.inProgress || 0}</div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="p-4">
                        <div className="text-sm text-muted-foreground">{t('project:summaryUnderReviewLabel')}</div>
                        <div className="text-2xl font-bold">{(summary?.internalReview || 0) + (summary?.externalReview || 0)}</div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="p-4">
                        <div className="text-sm text-muted-foreground">{t('project:summaryApprovedDeliveredLabel')}</div>
                        <div className="text-2xl font-bold">{(summary?.approved || 0) + (summary?.delivered || 0)}</div>
                    </CardContent>
                </Card>
                <Card>
                    <CardContent className="p-4">
                        <div className="text-sm text-muted-foreground">{t('project:summaryOverdueLabel')}</div>
                        <div className="text-2xl font-bold text-red-600">{summary?.overdue || 0}</div>
                    </CardContent>
                </Card>
            </div>

            {/* Main Table */}
            <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                    <CardTitle>{t('project:deliverablesCardTitle')}</CardTitle>
                    <Button onClick={handleCreate}>
                        <span className="mr-2">+</span>
                        {t('project:addDeliverableButton')}
                    </Button>
                </CardHeader>
                <CardContent>
                    {deliverables.length === 0 ? (
                        <div className="text-center py-8 text-muted-foreground">
                            {t('project:noDeliverablesYet')}
                        </div>
                    ) : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>{t('project:codeColumn')}</TableHead>
                                    <TableHead>{t('common:title')}</TableHead>
                                    <TableHead>{t('common:type')}</TableHead>
                                    <TableHead>{t('common:status')}</TableHead>
                                    <TableHead>{t('common:priority')}</TableHead>
                                    <TableHead>{t('project:dueDateColumn')}</TableHead>
                                    <TableHead>{t('project:atlasColumn')}</TableHead>
                                    <TableHead>{t('common:owner')}</TableHead>
                                    <TableHead></TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {deliverables.map((item) => (
                                    <TableRow key={item.id} data-testid="deliverable-row" data-deliverable-id={item.id}>
                                        <TableCell className="font-mono text-sm">{item.code || '-'}</TableCell>
                                        <TableCell className="font-medium">{item.title}</TableCell>
                                        <TableCell>
                                            <span className={`px-2 py-1 rounded text-xs font-medium ${getTypeColor(item.type)}`}>
                                                {t(TYPE_LABEL_KEY[item.type])}
                                            </span>
                                        </TableCell>
                                        <TableCell>
                                            <Badge variant={getStatusBadgeVariant(item.status)}>
                                                {t(STATUS_LABEL_KEY[item.status])}
                                            </Badge>
                                        </TableCell>
                                        <TableCell>
                                            <Badge variant={item.priority === 'critical' ? 'destructive' : item.priority === 'high' ? 'secondary' : 'outline'}>
                                                {t(PRIORITY_LABEL_KEY[item.priority])}
                                            </Badge>
                                        </TableCell>
                                        <TableCell>
                                            {formatDate(item.plannedDue)}
                                        </TableCell>
                                        <TableCell>
                                            <AtlasMonitorCell
                                                state={deliverableMonitoringState(pickDeliverableMission(missions, item.id))}
                                                stateLabel={(state) => t(ATLAS_STATE_LABEL_KEY[state])}
                                                monitorLabel={t('project:monitorIssuanceButton')}
                                                monitorTitle={t('project:monitorIssuanceHint')}
                                                busy={monitoringBusyId === item.id}
                                                canMonitor={isOpenDeliverable(item)}
                                                onMonitor={() => void handleMonitor(item)}
                                            />
                                        </TableCell>
                                        <TableCell>{item.ownerUserId || '-'}</TableCell>
                                        <TableCell>
                                            <div className="flex gap-1">
                                                <Button variant="ghost" size="sm" data-testid="deliverable-edit" onClick={() => handleEdit(item)}>
                                                    {t('common:edit')}
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    className="text-red-600"
                                                    onClick={() => {
                                                        setSelectedDeliverable(item);
                                                        setDeleteDialogOpen(true);
                                                    }}
                                                >
                                                    {t('common:delete')}
                                                </Button>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    )}
                </CardContent>
            </Card>

            {/* Edit/Create Dialog */}
            <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
                <DialogContent className="max-w-lg">
                    <DialogHeader>
                        <DialogTitle>{isCreating ? t('project:addDeliverableDialogTitle') : t('project:editDeliverableDialogTitle')}</DialogTitle>
                        <DialogDescription>
                            {t('project:deliverableDialogDescription')}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                        <div>
                            <label className="text-sm font-medium">{t('project:deliverableTitleRequiredLabel')}</label>
                            <Input
                                value={editForm.title || ''}
                                onChange={(e: ChangeEvent<HTMLInputElement>) => setEditForm({ ...editForm, title: e.target.value })}
                                placeholder={t('project:deliverableTitlePlaceholder')}
                            />
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                            <div>
                                <label className="text-sm font-medium">{t('project:codeLabel')}</label>
                                <Input
                                    value={editForm.code || ''}
                                    onChange={(e: ChangeEvent<HTMLInputElement>) => setEditForm({ ...editForm, code: e.target.value })}
                                    placeholder={t('project:codePlaceholder')}
                                />
                            </div>
                            <div>
                                <label className="text-sm font-medium">{t('common:type')}</label>
                                <select
                                    className="w-full border rounded px-3 py-2"
                                    value={editForm.type || 'other'}
                                    onChange={(e: ChangeEvent<HTMLSelectElement>) => setEditForm({ ...editForm, type: e.target.value as DeliverableType })}
                                >
                                    {(Object.keys(TYPE_LABEL_KEY) as DeliverableType[]).map((k) => (
                                        <option key={k} value={k}>{t(TYPE_LABEL_KEY[k])}</option>
                                    ))}
                                </select>
                            </div>
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                            <div>
                                <label className="text-sm font-medium">{t('common:status')}</label>
                                <select
                                    data-testid="deliverable-status-select"
                                    className="w-full border rounded px-3 py-2"
                                    value={editForm.status || 'planned'}
                                    onChange={(e: ChangeEvent<HTMLSelectElement>) => setEditForm({ ...editForm, status: e.target.value as DeliverableStatus })}
                                >
                                    {(Object.keys(STATUS_LABEL_KEY) as DeliverableStatus[]).map((k) => (
                                        <option key={k} value={k}>{t(STATUS_LABEL_KEY[k])}</option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label className="text-sm font-medium">{t('common:priority')}</label>
                                <select
                                    className="w-full border rounded px-3 py-2"
                                    value={editForm.priority || 'medium'}
                                    onChange={(e: ChangeEvent<HTMLSelectElement>) => setEditForm({ ...editForm, priority: e.target.value as DeliverablePriority })}
                                >
                                    {(Object.keys(PRIORITY_LABEL_KEY) as DeliverablePriority[]).map((k) => (
                                        <option key={k} value={k}>{t(PRIORITY_LABEL_KEY[k])}</option>
                                    ))}
                                </select>
                            </div>
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                            <div>
                                <label className="text-sm font-medium">{t('project:plannedStartLabel')}</label>
                                <Input
                                    type="date"
                                    value={timestampToDateInput(editForm.plannedStart)}
                                    onChange={(e: ChangeEvent<HTMLInputElement>) => setEditForm({
                                        ...editForm,
                                        plannedStart: dateInputToTimestamp(e.target.value)
                                    })}
                                />
                            </div>
                            <div>
                                <label className="text-sm font-medium">{t('project:plannedDueLabel')}</label>
                                <Input
                                    type="date"
                                    value={timestampToDateInput(editForm.plannedDue)}
                                    onChange={(e: ChangeEvent<HTMLInputElement>) => setEditForm({
                                        ...editForm,
                                        plannedDue: dateInputToTimestamp(e.target.value)
                                    })}
                                />
                            </div>
                        </div>
                        <div>
                            <label className="text-sm font-medium">{t('common:owner')}</label>
                            <Input
                                value={editForm.ownerUserId || ''}
                                onChange={(e: ChangeEvent<HTMLInputElement>) => setEditForm({ ...editForm, ownerUserId: e.target.value })}
                                placeholder={t('project:ownerPlaceholder')}
                            />
                        </div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                        <div>
                            <label className="text-sm font-medium">{t('project:divisionLabel')}</label>
                            <Input
                                value={editForm.division || ''}
                                onChange={(e: ChangeEvent<HTMLInputElement>) => setEditForm({ ...editForm, division: e.target.value })}
                                placeholder={t('project:divisionPlaceholder')}
                            />
                        </div>
                        <div>
                            <label className="text-sm font-medium">{t('project:phaseLabel')}</label>
                            <Input
                                value={editForm.phase || ''}
                                onChange={(e: ChangeEvent<HTMLInputElement>) => setEditForm({ ...editForm, phase: e.target.value })}
                                placeholder={t('project:phasePlaceholder')}
                            />
                        </div>
                    </div>
                    <div>
                        <label className="text-sm font-medium">{t('common:description')}</label>
                        <Input
                            value={editForm.description || ''}
                            onChange={(e: ChangeEvent<HTMLInputElement>) => setEditForm({ ...editForm, description: e.target.value })}
                            placeholder={t('project:optionalDescriptionPlaceholder')}
                        />
                    </div>
                    <div>
                        <label className="text-sm font-medium">{t('common:notes')}</label>
                        <Input
                            value={editForm.notes || ''}
                            onChange={(e: ChangeEvent<HTMLInputElement>) => setEditForm({ ...editForm, notes: e.target.value })}
                            placeholder={t('project:optionalNotesPlaceholder')}
                        />
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setEditDialogOpen(false)}>{t('common:cancel')}</Button>
                        <Button data-testid="deliverable-save" onClick={handleSave}>
                            {isCreating ? t('common:create') : t('common:save')}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Delete Confirmation Dialog */}
            <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t('project:deleteDeliverableDialogTitle')}</DialogTitle>
                        <DialogDescription>
                            {t('project:deleteDeliverableConfirmDescription')}
                        </DialogDescription>
                    </DialogHeader>
                    <p>{t('project:deleteDeliverableConfirmQuestion', { title: selectedDeliverable?.title })}</p>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setDeleteDialogOpen(false)}>{t('common:cancel')}</Button>
                        <Button variant="destructive" onClick={handleDelete}>{t('common:delete')}</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div >
    );
}

/**
 * The Atlas cell in the deliverables register: either Atlas's monitoring state,
 * or the one-click door that starts it. Deliberately its OWN column, never folded
 * into the Status badge — Mission state is secondary and presenting "Needs
 * attention" as the deliverable's register status is the confusion this whole
 * workflow is written to avoid.
 *
 * A terminal deliverable (delivered / approved / cancelled) offers no door: there
 * is no issuance left to watch, and a Mission for it would complete or block on
 * the very next evaluation.
 */
function AtlasMonitorCell({
    state,
    stateLabel,
    monitorLabel,
    monitorTitle,
    busy,
    canMonitor,
    onMonitor,
}: {
    state: DeliverableMonitoringState | null;
    stateLabel: (state: DeliverableMonitoringState) => string;
    monitorLabel: string;
    monitorTitle: string;
    busy: boolean;
    canMonitor: boolean;
    onMonitor: () => void;
}) {
    if (state) {
        return (
            <span
                data-testid="deliverable-atlas"
                data-atlas-state={state}
                title={stateLabel(state)}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${ATLAS_STATE_CLASS[state]}`}
            >
                <Bot className="h-3 w-3" />
                {stateLabel(state)}
            </span>
        );
    }
    if (!canMonitor) return <span className="text-muted-foreground">—</span>;
    return (
        <Button
            variant="ghost"
            size="sm"
            data-testid="deliverable-monitor"
            disabled={busy}
            title={monitorTitle}
            onClick={onMonitor}
        >
            <Bot className="mr-1 h-3.5 w-3.5" />
            {monitorLabel}
        </Button>
    );
}


