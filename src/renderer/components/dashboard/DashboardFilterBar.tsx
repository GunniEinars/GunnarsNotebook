/**
 * Dashboard Filter Bar
 *
 * Filter component above AI insights for filtering by project, date range, worker, and status.
 * Following MINIMAX.md "Intentional Minimalism" - clean, functional, purposeful.
 */

import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { X, Calendar, Folder, CheckCircle } from 'lucide-react';
import { Button } from '../ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Badge } from '../ui/badge';
import type { Project } from '@/shared/types';
import type { DashboardFilters, DateRange, TaskStatusFilter } from '@/shared/types/dashboard';

interface DashboardFilterBarProps {
  filters: DashboardFilters;
  onFiltersChange: (filters: DashboardFilters) => void;
  projects: Project[];
  workers?: string[]; // Optional worker list
  onExport?: () => void;
  exportLoading?: boolean;
}

export function DashboardFilterBar({
  filters,
  onFiltersChange,
  projects,
  workers: _workers = [],
  onExport,
  exportLoading = false,
}: DashboardFilterBarProps) {
  const { t } = useTranslation(['dashboard']);

  const dateRangeOptions = [
    { value: 'today', label: t('dashboard:filterDateRangeToday') },
    { value: 'this-week', label: t('dashboard:filterDateRangeThisWeek') },
    { value: 'this-month', label: t('dashboard:filterDateRangeThisMonth') },
    { value: 'this-quarter', label: t('dashboard:filterDateRangeThisQuarter') },
    { value: 'all-time', label: t('dashboard:filterDateRangeAllTime') },
  ];

  const statusOptions = [
    { value: 'all', label: t('dashboard:filterStatusAll') },
    { value: 'pending', label: t('dashboard:filterStatusPending') },
    { value: 'in-progress', label: t('dashboard:filterStatusInProgress') },
    { value: 'completed', label: t('dashboard:filterStatusCompleted') },
    { value: 'overdue', label: t('dashboard:filterStatusOverdue') },
  ];

  // Count active filters
  const activeFilterCount = [
    filters.projectId !== 'all',
    filters.dateRange !== 'this-month',
    filters.workerId !== 'all',
    filters.taskStatus !== 'all',
  ].filter(Boolean).length;

  // Update a single filter
  const updateFilter = useCallback(
    <K extends keyof DashboardFilters>(key: K, value: DashboardFilters[K]) => {
      onFiltersChange({ ...filters, [key]: value });
    },
    [filters, onFiltersChange]
  );

  // Clear all filters
  const clearFilters = useCallback(() => {
    onFiltersChange({
      projectId: 'all',
      dateRange: 'this-month',
      workerId: 'all',
      taskStatus: 'all',
    });
  }, [onFiltersChange]);

  return (
    <div className="bg-card/50 backdrop-blur-sm border border-border/50 rounded-lg p-4 mb-6">
      {/* Main Filter Row */}
      <div className="flex items-center gap-3 flex-wrap">
        {/* Project Filter */}
        <div className="flex items-center gap-2">
          <Folder className="h-4 w-4 text-muted-foreground" />
          <Select
            value={filters.projectId}
            onValueChange={(value) => updateFilter('projectId', value)}
          >
            <SelectTrigger className="w-[180px] h-9 bg-background/50">
              <SelectValue placeholder={t('dashboard:filterAllProjectsPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('dashboard:filterAllProjectsPlaceholder')}</SelectItem>
              {projects.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Date Range Filter */}
        <div className="flex items-center gap-2">
          <Calendar className="h-4 w-4 text-muted-foreground" />
          <Select
            value={typeof filters.dateRange === 'string' ? filters.dateRange : 'custom'}
            onValueChange={(value) => {
              if (value !== 'custom') {
                updateFilter('dateRange', value as DateRange);
              }
            }}
          >
            <SelectTrigger className="w-[160px] h-9 bg-background/50">
              <SelectValue placeholder={t('dashboard:filterDateRangePlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {dateRangeOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Task Status Filter */}
        <div className="flex items-center gap-2">
          <CheckCircle className="h-4 w-4 text-muted-foreground" />
          <Select
            value={filters.taskStatus}
            onValueChange={(value) => updateFilter('taskStatus', value as TaskStatusFilter)}
          >
            <SelectTrigger className="w-[140px] h-9 bg-background/50">
              <SelectValue placeholder={t('dashboard:filterStatusPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {statusOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Active Filters Badge & Clear */}
        {activeFilterCount > 0 && (
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="h-6 px-2">
              {t('dashboard:filterActiveCountLabel', { n: activeFilterCount })}
            </Badge>
            <Button
              variant="ghost"
              size="sm"
              onClick={clearFilters}
              className="h-8 px-2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3 mr-1" />
              {t('dashboard:filterClearButton')}
            </Button>
          </div>
        )}

        {/* Export Button */}
        {onExport && (
          <div className="ml-auto">
            <Button
              variant="outline"
              size="sm"
              onClick={onExport}
              disabled={exportLoading}
              className="h-9"
            >
              {exportLoading ? (
                <div className="h-4 w-4 border-2 border-current border-t-transparent rounded-full animate-spin mr-2" />
              ) : null}
              {t('dashboard:filterExportButton')}
            </Button>
          </div>
        )}
      </div>

      {/* Filter Summary (when filters are active) */}
      {activeFilterCount > 0 && (
        <div className="mt-3 pt-3 border-t border-border/50 text-xs text-muted-foreground">
          <span className="font-medium">{t('dashboard:filterFilteredViewLabel')}</span>
          {filters.projectId !== 'all' && (
            <span>
              {t('dashboard:filterProjectColonLabel')}{projects.find((p) => p.id === filters.projectId)?.name || t('dashboard:filterUnknownLabel')}
              {' • '}
            </span>
          )}
          {filters.dateRange !== 'this-month' && (
            <span>
              {t('dashboard:filterDateColonLabel')}
              {typeof filters.dateRange === 'string'
                ? dateRangeOptions.find((o) => o.value === filters.dateRange)?.label
                : t('dashboard:filterCustomRangeLabel')}
              {' • '}
            </span>
          )}
          {filters.taskStatus !== 'all' && (
            <span>
              {t('dashboard:filterDateColonLabel')}
              {typeof filters.dateRange === 'string'
                ? dateRangeOptions.find((o) => o.value === filters.dateRange)?.label ||
                  filters.dateRange
                : t('dashboard:filterCustomRangeLabel')}
              {' • '}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
