/**
 * ScaffoldItemRow — Individual item row with checkbox for review.
 *
 * Displays a single scaffold item with:
 * - Checkbox for approve/reject
 * - Confidence indicator
 * - Source attribution
 * - Dependency lines
 * - Priority badge
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Checkbox } from '../ui/checkbox';
import { Badge } from '../ui/badge';
import type { ScaffoldItemExtended } from '../../lib/multiDocSynthesisService';

interface ScaffoldItemRowProps {
  item: ScaffoldItemExtended;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

const CONFIDENCE_THRESHOLD = 0.7;

function getConfidenceColor(confidence: number): string {
  if (confidence >= 0.9) return 'text-green-600';
  if (confidence >= CONFIDENCE_THRESHOLD) return 'text-yellow-600';
  return 'text-red-500';
}

function getConfidenceLabel(confidence: number, t: (key: string) => string): string {
  if (confidence >= 0.9) return t('project:confidenceHigh');
  if (confidence >= CONFIDENCE_THRESHOLD) return t('project:confidenceMedium');
  return t('project:confidenceLow');
}

function getPriorityColor(priority?: string): string {
  switch (priority) {
    case 'critical': return 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300';
    case 'high': return 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300';
    case 'medium': return 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300';
    case 'low': return 'bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-300';
    default: return 'bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-300';
  }
}

function getTypeIcon(type: 'task' | 'event' | 'note' | 'risk' | 'rfi' | 'submittal'): string {
  switch (type) {
    case 'task': return '☑';
    case 'event': return '💎';
    case 'note': return '📝';
    case 'risk': return '⚠️';
    case 'rfi': return '❓';
    case 'submittal': return '📋';
  }
}

export function ScaffoldItemRow({ item, checked, onCheckedChange }: ScaffoldItemRowProps) {
  const { t } = useTranslation(['project', 'common']);
  const [expanded, setExpanded] = useState(false);
  const isLowConfidence = item.confidence < CONFIDENCE_THRESHOLD;

  return (
    <div
      className={`
        flex items-start gap-2 px-3 py-2 rounded-md text-sm
        ${isLowConfidence ? 'bg-yellow-50/50 dark:bg-yellow-900/10' : ''}
        hover:bg-accent/50 transition-colors
      `}
    >
      <Checkbox
        checked={checked}
        onCheckedChange={(v) => onCheckedChange(!!v)}
        className="mt-0.5"
      />

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-base">{getTypeIcon(item.type)}</span>
          <span className="font-medium truncate">{item.title}</span>

          {item.priority && (
            <span className={`text-xs px-1.5 py-0.5 rounded ${getPriorityColor(item.priority)}`}>
              {item.priority}
            </span>
          )}

          {isLowConfidence && !item.tags?.includes('already-exists') && (
            <span className="text-yellow-500" title={t('project:lowConfidenceTooltip')}>
              ⚠️
            </span>
          )}

          {item.tags?.includes('already-exists') && (
            <span className="text-blue-500 text-xs font-medium" title={t('project:alreadyExistsTooltip')}>
              ↻ {t('project:existsLabel')}
            </span>
          )}

          {item.date && (
            <span className="text-muted-foreground text-xs ml-auto shrink-0">
              {item.date}
            </span>
          )}
        </div>

        {/* Description */}
        {item.description && (
          <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed line-clamp-2">
            {item.description}
          </p>
        )}

        {/* Metadata row */}
        <div className="flex items-center gap-3 mt-0.5 text-xs text-muted-foreground">
          <span className={getConfidenceColor(item.confidence)}>
            {Math.round(item.confidence * 100)}% ({getConfidenceLabel(item.confidence, t)})
          </span>

          {item.sourceDocName && (
            <span title={t('project:sourceDocumentTooltip')}>
              📄 {item.sourceDocName}
            </span>
          )}

          {item.estimatedHours && (
            <span>⏱ {item.estimatedHours}{t('project:hoursUnit')}</span>
          )}

          {(item.dependencies && item.dependencies.length > 0) && (
            <button
              className="text-blue-500 hover:underline"
              onClick={() => setExpanded(!expanded)}
            >
              ↳ {item.dependencies.length === 1
                ? t('project:depCountOne', { n: item.dependencies.length })
                : t('project:depCountOther', { n: item.dependencies.length })}
            </button>
          )}
        </div>

        {/* Expanded dependency info */}
        {expanded && item.dependencies && (
          <div className="mt-1.5 pl-4 text-xs text-muted-foreground border-l-2 border-blue-200 dark:border-blue-800">
            {item.dependencies.map((dep, i) => (
              <div key={i} className="py-0.5">
                → {dep}
                {item.dependencyConfidence && (
                  <span className="ml-1 text-muted-foreground/70">
                    ({Math.round(item.dependencyConfidence * 100)}%)
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Tags */}
        {item.tags && item.tags.length > 0 && (
          <div className="flex gap-1 mt-1">
            {item.tags
              .filter((t) => !t.startsWith('phase:'))
              .map((tag, i) => (
                <Badge key={i} variant="outline" className="text-xs px-1 py-0 h-4">
                  {tag}
                </Badge>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
