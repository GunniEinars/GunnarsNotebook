/**
 * Shared semantic color tokens for dark-mode-safe status/priority indicators.
 * All entries include both light and dark Tailwind variants.
 *
 * Usage: import { priorityColors, statusBadgeColors } from '@/renderer/lib/statusColors';
 */

// ── Priority colors (tasks, deliverables) ──────────────────────────────────
export const priorityColors: Record<string, { label: string; color: string }> = {
  low:      { label: '🟢 Low',      color: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300' },
  medium:   { label: '🟡 Medium',   color: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300' },
  high:     { label: '🟠 High',     color: 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-300' },
  critical: { label: '🔴 Critical', color: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300' },
  urgent:   { label: '🔴 Urgent',   color: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300' },
};

// ── Event type colors ──────────────────────────────────────────────────────
export const eventTypeColors: Record<string, { label: string; color: string }> = {
  meeting:   { label: '🤝 Meeting',   color: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300' },
  deadline:  { label: '⏰ Deadline',  color: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300' },
  milestone: { label: '🎯 Milestone', color: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300' },
  reminder:  { label: '🔔 Reminder',  color: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300' },
  other:     { label: '📌 Other',     color: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300' },
};

// ── Asset/pipeline status badge colors ─────────────────────────────────────
export const assetStatusColors: Record<string, string> = {
  pending:     'text-amber-600 border-amber-300 dark:text-amber-400 dark:border-amber-700',
  processing:  'text-blue-600 border-blue-300 dark:text-blue-400 dark:border-blue-700',
  searchable:  'text-green-600 border-green-300 bg-green-50 dark:text-green-400 dark:border-green-700 dark:bg-green-950',
  failed:      'text-red-600 border-red-300 bg-red-50 dark:text-red-400 dark:border-red-700 dark:bg-red-950',
};

// ── KB load indicator colors ───────────────────────────────────────────────
export const loadLevelColors: Record<string, string> = {
  low:    'text-green-600 border-green-300 bg-green-50 dark:text-green-400 dark:border-green-700 dark:bg-green-950',
  medium: 'text-amber-600 border-amber-300 bg-amber-50 dark:text-amber-400 dark:border-amber-700 dark:bg-amber-950',
  high:   'text-red-600 border-red-300 bg-red-50 dark:text-red-400 dark:border-red-700 dark:bg-red-950',
};

// ── Semantic badge helper (for inline usage) ───────────────────────────────
export const semanticColors = {
  success:  'text-green-600 dark:text-green-400',
  warning:  'text-amber-600 dark:text-amber-400',
  error:    'text-red-600 dark:text-red-400',
  info:     'text-blue-600 dark:text-blue-400',

  successBg: 'bg-green-50 border-green-200 text-green-700 dark:bg-green-950 dark:border-green-800 dark:text-green-300',
  warningBg: 'bg-yellow-50 border-yellow-200 text-yellow-700 dark:bg-yellow-950 dark:border-yellow-800 dark:text-yellow-300',
  errorBg:   'bg-red-50 border-red-200 text-red-700 dark:bg-red-950 dark:border-red-800 dark:text-red-300',
  infoBg:    'bg-blue-50 border-blue-200 text-blue-700 dark:bg-blue-950 dark:border-blue-800 dark:text-blue-300',
} as const;

// ── Category colors (for notebooks/studio) ─────────────────────────────────
export function getCategoryColor(category: string): string {
  switch (category) {
    case 'visual': return 'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-900 dark:text-purple-300 dark:border-purple-700';
    case 'audio':  return 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900 dark:text-blue-300 dark:border-blue-700';
    case 'text':   return 'bg-green-100 text-green-800 border-green-200 dark:bg-green-900 dark:text-green-300 dark:border-green-700';
    case 'data':   return 'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-900 dark:text-orange-300 dark:border-orange-700';
    default:       return 'bg-gray-100 text-gray-800 border-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700';
  }
}



