import React, { useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '../ui/dialog';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Checkbox } from '../ui/checkbox';
import { toast } from '../ui/toast';
import { Edit2, Check, X, AlertTriangle, FileText, ListTodo } from 'lucide-react';

export interface ActionItem {
  title: string;
  owner: string;
  deadline: string;
  priority: 'high' | 'medium' | 'low';
}

export interface ExtractedData {
  actions?: ActionItem[];
  decisions?: Array<{ title: string; description: string }>;
  risks?: Array<{ description: string; severity: 'high' | 'medium' | 'low' }>;
  rawContent?: string;
}

export interface ApprovalModalProps {
  isOpen: boolean;
  onClose: () => void;
  stepName: string;
  extractedData: ExtractedData;
  onApprove: (modifiedData?: ExtractedData) => void;
  onReject: () => void;
  isLoading?: boolean;
}

const priorityColors = {
  high: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200',
  medium: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200',
  low: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
};

const PRIORITY_LABEL_KEY = {
  high: 'tasks:priorityHigh',
  medium: 'tasks:priorityMedium',
  low: 'tasks:priorityLow',
};

interface ActionItemCardProps {
  action: ActionItem;
  isSelected: boolean;
  isEditing: boolean;
  onToggleSelect: () => void;
  onStartEdit: () => void;
  onSaveEdit: (updated: ActionItem) => void;
  onCancelEdit: () => void;
  t: (key: string, options?: Record<string, unknown>) => string;
}

const ActionItemCard: React.FC<ActionItemCardProps> = ({
  action,
  isSelected,
  isEditing,
  onToggleSelect,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  t,
}) => {
  const [editedAction, setEditedAction] = useState<ActionItem>(action);

  const handleSave = () => {
    onSaveEdit(editedAction);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleSave();
    } else if (e.key === 'Escape') {
      setEditedAction(action);
      onCancelEdit();
    }
  };

  if (isEditing) {
    return (
      <Card className="mb-3 border-blue-500 bg-blue-50 dark:bg-blue-950">
        <CardContent className="pt-4 space-y-3">
          <div>
            <label className="text-xs font-medium text-muted-foreground">{t('common:title')}</label>
            <Input
              value={editedAction.title}
              onChange={(e) => setEditedAction({ ...editedAction, title: e.target.value })}
              onKeyDown={handleKeyDown}
              className="mt-1"
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="text-xs font-medium text-muted-foreground">{t('common:owner')}</label>
              <Input
                value={editedAction.owner}
                onChange={(e) => setEditedAction({ ...editedAction, owner: e.target.value })}
                onKeyDown={handleKeyDown}
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">{t('misc:approvalModalDeadlineLabel')}</label>
              <Input
                type="date"
                value={editedAction.deadline}
                onChange={(e) => setEditedAction({ ...editedAction, deadline: e.target.value })}
                onKeyDown={handleKeyDown}
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">{t('misc:approvalModalPriorityLabel')}</label>
              <select
                value={editedAction.priority}
                onChange={(e) =>
                  setEditedAction({
                    ...editedAction,
                    priority: e.target.value as ActionItem['priority'],
                  })
                }
                className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                <option value="high">{t('tasks:priorityHigh')}</option>
                <option value="medium">{t('tasks:priorityMedium')}</option>
                <option value="low">{t('tasks:priorityLow')}</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button size="sm" variant="ghost" onClick={onCancelEdit}>
              <X className="h-4 w-4 mr-1" />
              {t('common:cancel')}
            </Button>
            <Button size="sm" onClick={handleSave}>
              <Check className="h-4 w-4 mr-1" />
              {t('common:save')}
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card
      className={`mb-3 transition-all ${
        isSelected ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/50' : ''
      }`}
    >
      <CardContent className="pt-4">
        <div className="flex items-start gap-3">
          <Checkbox checked={isSelected} onCheckedChange={onToggleSelect} className="mt-1" />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <span className="font-medium">{action.title}</span>
              <span
                className={`text-xs px-2 py-0.5 rounded-full ${priorityColors[action.priority]}`}
              >
                {t(PRIORITY_LABEL_KEY[action.priority])}
              </span>
            </div>
            <div className="text-sm text-muted-foreground">
              {action.owner && <span className="mr-3">{t('misc:approvalModalOwnerPrefix', { owner: action.owner })}</span>}
              {action.deadline && <span>{t('misc:approvalModalDeadlinePrefix', { deadline: action.deadline })}</span>}
            </div>
          </div>
          <Button size="sm" variant="ghost" onClick={onStartEdit}>
            <Edit2 className="h-4 w-4" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

export const ApprovalModal = React.memo<ApprovalModalProps>(function ApprovalModal({
  isOpen,
  onClose,
  stepName,
  extractedData,
  onApprove,
  onReject,
  isLoading = false,
}) {
  const { t } = useTranslation(['misc', 'common', 'tasks']);
  const [actions, setActions] = useState<ActionItem[]>(extractedData.actions || []);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [editingId, setEditingId] = useState<number | null>(null);

  React.useEffect(() => {
    if (isOpen) {
      setActions(extractedData.actions || []);
      setSelectedIds(new Set((extractedData.actions || []).map((_, i) => i)));
      setEditingId(null);
    }
  }, [isOpen, extractedData.actions]);

  const toggleSelect = useCallback((index: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  }, []);

  const selectAll = useCallback(() => {
    setSelectedIds(new Set(actions.map((_, i) => i)));
  }, [actions]);

  const deselectAll = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const handleEdit = useCallback((index: number) => {
    setEditingId(index);
  }, []);

  const handleSaveEdit = useCallback((index: number, updated: ActionItem) => {
    setActions((prev) => {
      const next = [...prev];
      next[index] = updated;
      return next;
    });
    setEditingId(null);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingId(null);
  }, []);

  const handleApproveAll = useCallback(() => {
    onApprove({
      ...extractedData,
      actions,
    });
    toast.success(
      t('misc:approvalModalToastApprovedTitle'),
      actions.length === 1
        ? t('misc:approvalModalToastApprovedAllDescOne', { n: actions.length })
        : t('misc:approvalModalToastApprovedAllDescOther', { n: actions.length })
    );
  }, [actions, extractedData, onApprove, t]);

  const handleApproveSelected = useCallback(() => {
    const selectedActions = actions.filter((_, i) => selectedIds.has(i));
    onApprove({
      ...extractedData,
      actions: selectedActions,
    });
    toast.success(
      t('misc:approvalModalToastApprovedTitle'),
      selectedActions.length === 1
        ? t('misc:approvalModalToastApprovedSelectedDescOne', { n: selectedActions.length })
        : t('misc:approvalModalToastApprovedSelectedDescOther', { n: selectedActions.length })
    );
  }, [actions, selectedIds, extractedData, onApprove, t]);

  const handleReject = useCallback(() => {
    onReject();
    toast.warning(t('misc:approvalModalToastRejectedTitle'), t('misc:approvalModalToastRejectedDesc'));
  }, [onReject, t]);

  const handleClose = useCallback(() => {
    if (!isLoading) {
      onClose();
    }
  }, [isLoading, onClose]);

  const hasActions = actions.length > 0;
  const hasDecisions = extractedData.decisions && extractedData.decisions.length > 0;
  const hasRisks = extractedData.risks && extractedData.risks.length > 0;
  const selectedCount = selectedIds.size;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && handleClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ListTodo className="h-5 w-5" />
            {stepName}
          </DialogTitle>
          <DialogDescription>
            {actions.length === 1
              ? t('misc:approvalModalDescriptionOne', { n: actions.length })
              : t('misc:approvalModalDescriptionOther', { n: actions.length })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          {hasActions && (
            <>
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">
                  {t('misc:approvalModalSelectedOfTotal', { selected: selectedCount, total: actions.length })}
                </span>
                <div className="flex gap-2">
                  <Button size="sm" variant="ghost" onClick={selectAll}>
                    {t('misc:approvalModalSelectAll')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={deselectAll}>
                    {t('misc:approvalModalDeselectAll')}
                  </Button>
                </div>
              </div>

              <div className="max-h-64 overflow-y-auto space-y-0">
                {actions.map((action, index) => (
                  <ActionItemCard
                    key={index}
                    action={action}
                    isSelected={selectedIds.has(index)}
                    isEditing={editingId === index}
                    onToggleSelect={() => toggleSelect(index)}
                    onStartEdit={() => handleEdit(index)}
                    onSaveEdit={(updated) => handleSaveEdit(index, updated)}
                    onCancelEdit={handleCancelEdit}
                    t={t}
                  />
                ))}
              </div>
            </>
          )}

          {hasDecisions && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <FileText className="h-4 w-4" />
                  {t('misc:approvalModalDecisions')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2">
                  {extractedData.decisions?.map((decision, index) => (
                    <li key={index} className="text-sm">
                      <span className="font-medium">{decision.title}:</span>{' '}
                      <span className="text-muted-foreground">{decision.description}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {hasRisks && (
            <Card className="border-yellow-500/50">
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2 text-yellow-700 dark:text-yellow-400">
                  <AlertTriangle className="h-4 w-4" />
                  {t('misc:approvalModalRisksIdentified')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2">
                  {extractedData.risks?.map((risk, index) => (
                    <li key={index} className="text-sm flex items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 text-xs rounded ${
                          risk.severity === 'high'
                            ? 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200'
                            : risk.severity === 'medium'
                              ? 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200'
                              : 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'
                        }`}
                      >
                        {t(PRIORITY_LABEL_KEY[risk.severity])}
                      </span>
                      <span className="text-muted-foreground">{risk.description}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {!hasActions && !hasDecisions && !hasRisks && (
            <div className="text-center py-8 text-muted-foreground">
              {t('misc:approvalModalNoData')}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={handleClose} disabled={isLoading}>
            {t('common:cancel')}
          </Button>
          <Button variant="destructive" onClick={handleReject} disabled={isLoading}>
            {t('misc:approvalModalReject')}
          </Button>
          {hasActions && (
            <Button
              variant="secondary"
              onClick={handleApproveSelected}
              disabled={isLoading || selectedCount === 0}
            >
              {t('misc:approvalModalApproveSelected', { n: selectedCount })}
            </Button>
          )}
          <Button onClick={handleApproveAll} disabled={isLoading || !hasActions}>
            {t('misc:approvalModalApproveAll')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
});

export default ApprovalModal;
