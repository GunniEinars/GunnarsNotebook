/**
 * Deliverables Tracker Component
 *
 * UI for managing project deliverables / afurðir.
 */

import { useEffect, useState, useCallback, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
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
import { formatDate } from '../../lib/dateFormat';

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

    // Load data
    const loadData = useCallback(async () => {
        try {
            setLoading(true);
            const [data, summaryData] = await Promise.all([
                tauriAdapter.invoke<any[]>('deliverable_list', { projectId }),
                tauriAdapter.invoke<any>('deliverable_get_summary', { projectId }),
            ]);
            console.log('[Deliverables] Loaded rows:', data?.length);
            if (data?.length > 0) {
                console.log('[Deliverables] First row plannedDue:', data[0].plannedDue);
            }
            setDeliverables(data || []);
            setSummary(summaryData);
        } catch (error) {
            console.error('Failed to load deliverables:', error);
            toast.error(t('project:loadDeliverablesFailed'));
        } finally {
            setLoading(false);
        }
    }, [projectId, toast, t]);

    useEffect(() => {
        loadData();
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
            console.log('[Deliverables] Saving with editForm:', editForm);
            if (isCreating) {
                await tauriAdapter.invoke<any>('deliverable_create', {
                    projectId,
                    ...editForm,
                });
                toast.success(t('project:deliverableCreated'));
            } else if (selectedDeliverable) {
                await tauriAdapter.invoke<any>('deliverable_update', {
                    id: selectedDeliverable.id,
                    data: editForm
                });
                toast.success(t('project:deliverableUpdated'));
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
            loadData();
        } catch (error) {
            console.error('Failed to delete deliverable:', error);
            toast.error(t('project:deleteDeliverableFailed'));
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
                                    <TableHead>{t('common:owner')}</TableHead>
                                    <TableHead></TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {deliverables.map((item) => (
                                    <TableRow key={item.id}>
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
                                        <TableCell>{item.ownerUserId || '-'}</TableCell>
                                        <TableCell>
                                            <div className="flex gap-1">
                                                <Button variant="ghost" size="sm" onClick={() => handleEdit(item)}>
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
                        <Button onClick={handleSave}>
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


