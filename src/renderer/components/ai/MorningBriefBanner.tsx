/**
 * Morning Brief Banner — Phase 8C: Auto-generated brief on app startup
 *
 * On app startup (if enabled in settings), automatically generates a morning
 * brief and shows it as a dismissible banner at the top of the Dashboard.
 *
 * The brief is generated using the AI Monitor's SQL-based data aggregation
 * (no AI model needed). It's fast, lightweight, and always available.
 *
 * Uses the shared useAiConversationStore to persist the brief across navigation.
 */

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { X, Coffee, AlertTriangle, Clock, FolderOpen } from 'lucide-react';
import { aiMonitor, MonitorAlert } from '../../lib/aiMonitor';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';

interface MorningBriefData {
  briefText: string | null;
  alerts: MonitorAlert[];
  generatedAt: number | null;
}

export function MorningBriefBanner() {
  const { t } = useTranslation(['ai', 'common']);
  const { morningBriefEnabled } = useAiSettingsStore();
  const [data, setData] = useState<MorningBriefData>({
    briefText: null,
    alerts: [],
    generatedAt: null,
  });
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    // Skip if disabled in settings
    if (!morningBriefEnabled) return;

    // Generate brief on mount
    const loadBrief = async () => {
      try {
        const briefText = await aiMonitor.generateMorningBrief();
        const alerts = aiMonitor.getAlerts();
        setData({
          briefText,
          alerts,
          generatedAt: Date.now(),
        });
      } catch (e) {
        console.warn('[MorningBriefBanner] Failed to generate brief:', e);
      }
    };

    loadBrief();
  }, []);

  if (!morningBriefEnabled || dismissed || !data.generatedAt) return null;

  const hasAlerts = data.alerts.length > 0;
  const alertTypes = data.alerts.map((a) => a.type);

  return (
    <div
      className={`relative rounded-lg border p-3 mb-4 ${
        hasAlerts
          ? 'bg-amber-50 border-amber-200 dark:bg-amber-950/20 dark:border-amber-800'
          : 'bg-blue-50 border-blue-200 dark:bg-blue-950/20 dark:border-blue-800'
      }`}
    >
      <button
        onClick={() => setDismissed(true)}
        className="absolute top-2 right-2 text-muted-foreground hover:text-foreground"
      >
        <X className="h-4 w-4" />
      </button>

      {/* Brief text */}
      {data.briefText && <div className="pr-6 text-sm whitespace-pre-line">{data.briefText}</div>}

      {/* Alert indicators */}
      {hasAlerts && (
        <div className="flex flex-wrap gap-2 mt-2">
          {alertTypes.includes('overdue') && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700 bg-red-100 px-2 py-0.5 rounded">
              <AlertTriangle className="h-3 w-3" />
              {t('ai:overdueTasks')}
            </span>
          )}
          {alertTypes.includes('upcoming_deadline') && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 bg-amber-100 px-2 py-0.5 rounded">
              <Clock className="h-3 w-3" />
              {t('ai:upcomingDeadlines')}
            </span>
          )}
          {alertTypes.includes('stale_project') && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
              <FolderOpen className="h-3 w-3" />
              {t('ai:staleProjects')}
            </span>
          )}
        </div>
      )}

      {/* Coffee icon if no alerts */}
      {!hasAlerts && (
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground mt-1">
          <Coffee className="h-3 w-3" />
          {t('ai:allClearProductiveDay')}
        </span>
      )}
    </div>
  );
}
