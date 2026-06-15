/**
 * Dashboard Filter Types
 * 
 * Used for filtering AI insights and data across the dashboard
 */

export interface DashboardFilters {
    projectId: string | 'all';
    dateRange: DateRange;
    workerId: string | 'all';
    taskStatus: TaskStatusFilter;
}

export type DateRange =
    | 'today'
    | 'this-week'
    | 'this-month'
    | 'this-quarter'
    | 'all-time'
    | { start: string; end: string }; // Custom range

export type TaskStatusFilter =
    | 'all'
    | 'pending'
    | 'in-progress'
    | 'completed'
    | 'overdue';

export interface DateRangeOption {
    value: DateRange;
    label: string;
    labelIS: string; // Icelandic label
}

export const DATE_RANGE_OPTIONS: DateRangeOption[] = [
    { value: 'today', label: 'Today', labelIS: 'Í dag' },
    { value: 'this-week', label: 'This Week', labelIS: 'Í þessari viku' },
    { value: 'this-month', label: 'This Month', labelIS: 'Í þessum mánuði' },
    { value: 'this-quarter', label: 'This Quarter', labelIS: 'Í þessum ársfjórðungi' },
    { value: 'all-time', label: 'All Time', labelIS: 'Allan tímann' },
];

export const TASK_STATUS_OPTIONS = [
    { value: 'all', label: 'All Status', labelIS: 'Allir stöður' },
    { value: 'pending', label: 'Pending', labelIS: 'Í bið' },
    { value: 'in-progress', label: 'In Progress', labelIS: 'Í vinnslu' },
    { value: 'completed', label: 'Completed', labelIS: 'Lokið' },
    { value: 'overdue', label: 'Overdue', labelIS: 'Fram yfir tíma' },
];

/**
 * Helper to get date range bounds
 */
export function getDateRangeBounds(range: DateRange): { start: Date; end: Date } {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    switch (range) {
        case 'today':
            return { start: today, end: now };

        case 'this-week': {
            const dayOfWeek = today.getDay();
            const weekStart = new Date(today);
            weekStart.setDate(today.getDate() - dayOfWeek);
            return { start: weekStart, end: now };
        }

        case 'this-month': {
            const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
            return { start: monthStart, end: now };
        }

        case 'this-quarter': {
            const quarter = Math.floor(today.getMonth() / 3);
            const quarterStart = new Date(today.getFullYear(), quarter * 3, 1);
            return { start: quarterStart, end: now };
        }

        case 'all-time':
            return { start: new Date(0), end: now };

        default:
            if (typeof range === 'object' && 'start' in range && 'end' in range) {
                return {
                    start: new Date(range.start),
                    end: new Date(range.end),
                };
            }
            return { start: new Date(0), end: now };
    }
}

/**
 * Format date range for display
 */
export function formatDateRange(range: DateRange): string {
    if (typeof range === 'object' && 'start' in range && 'end' in range) {
        const start = new Date(range.start).toLocaleDateString('is-IS');
        const end = new Date(range.end).toLocaleDateString('is-IS');
        return `${start} - ${end}`;
    }

    const option = DATE_RANGE_OPTIONS.find(opt => opt.value === range);
    return option?.labelIS || option?.label || 'All Time';
}

/**
 * Default filters
 */
export const DEFAULT_FILTERS: DashboardFilters = {
    projectId: 'all',
    dateRange: 'this-month',
    workerId: 'all',
    taskStatus: 'all',
};
