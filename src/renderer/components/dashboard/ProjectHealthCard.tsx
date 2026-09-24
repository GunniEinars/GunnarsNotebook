/**
 * ProjectHealthCard — Portfolio health overview on the Dashboard.
 * Reads from useProjectHealthStore (updated By Atlas each observation cycle).
 * Shows a color-coded health score per project with click-to-navigate.
 */

import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Activity, AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { Card, CardContent } from '../ui/card';
import { useProjectHealthStore } from '../../store/useProjectHealthStore';
import { useProjectVisibility } from '../../store/useProjectVisibilityStore';
import { partitionByProjectVisibility } from '../../lib/projectVisibility';
import { cn } from '@/shared/utils/cn';
import { HealthTrendSparkline } from '../project/HealthTrendSparkline';
import { formatTime } from '../../lib/dateFormat';

function healthColor(score: number, t: (key: string) => string): { ring: string; bar: string; text: string; label: string; icon: React.ReactNode } {
  if (score >= 80) return {
    ring: 'border-emerald-500/40',
    bar: 'bg-emerald-500',
    text: 'text-emerald-400',
    label: t('dashboard:healthHealthy'),
    icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />,
  };
  if (score >= 60) return {
    ring: 'border-amber-500/40',
    bar: 'bg-amber-500',
    text: 'text-amber-400',
    label: t('dashboard:healthWatch'),
    icon: <Clock className="h-3.5 w-3.5 text-amber-400" />,
  };
  if (score >= 40) return {
    ring: 'border-orange-500/40',
    bar: 'bg-orange-500',
    text: 'text-orange-400',
    label: t('dashboard:healthAtRisk'),
    icon: <AlertTriangle className="h-3.5 w-3.5 text-orange-400" />,
  };
  return {
    ring: 'border-red-500/40',
    bar: 'bg-red-500',
    text: 'text-red-400',
    label: t('dashboard:healthCritical'),
    icon: <AlertTriangle className="h-3.5 w-3.5 text-red-400" />,
  };
}

export function ProjectHealthCard() {
  const { t } = useTranslation(['dashboard']);
  const navigate = useNavigate();
  const { scores } = useProjectHealthStore();
  // A frozen/closed project keeps its LAST score in the store (Atlas stops
  // observing it), so without this its "critical" dot would sit on the
  // dashboard for ever. Set aside with the app-wide switch like every view.
  const { parked, showParked } = useProjectVisibility();
  const entries = partitionByProjectVisibility(Object.values(scores), (e) => e.projectId, parked, { showParked })
    .visible.sort((a, b) => a.healthScore - b.healthScore);

  if (entries.length === 0) {
    return (
      <Card className="border-border">
        <CardContent className="py-3 px-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Activity className="h-4 w-4" />
            <span className="font-medium">{t('dashboard:portfolioHealthLabel')}</span>
            <span className="ml-2 text-xs">— {t('dashboard:atlasWillComputeScores')}</span>
          </div>
        </CardContent>
      </Card>
    );
  }

  const avg = Math.round(entries.reduce((s, e) => s + e.healthScore, 0) / entries.length);
  const avgStyle = healthColor(avg, t);

  return (
    <Card className={cn('border transition-colors', avgStyle.ring)}>
      <CardContent className="py-3 px-4 space-y-2.5">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-primary" />
            <span className="text-sm font-semibold">{t('dashboard:portfolioHealthLabel')}</span>
          </div>
          <div className="flex items-center gap-1.5">
            {avgStyle.icon}
            <span className={cn('text-sm font-bold', avgStyle.text)}>{avg}</span>
            <span className="text-xs text-muted-foreground">{t('dashboard:outOf100AvgLabel')}</span>
          </div>
        </div>

        {/* Project rows */}
        <div className="space-y-1.5">
          {entries.map((entry) => {
            const style = healthColor(entry.healthScore, t);
            return (
              <button
                key={entry.projectId}
                onClick={() => navigate(`/projects/${entry.projectId}`)}
                className="w-full flex items-center gap-3 group"
              >
                {/* Score */}
                <span className={cn('text-xs font-bold w-7 text-right shrink-0', style.text)}>
                  {entry.healthScore}
                </span>

                {/* Bar */}
                <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                  <div
                    className={cn('h-full rounded-full transition-all', style.bar)}
                    style={{ width: `${entry.healthScore}%` }}
                  />
                </div>

                {/* Name */}
                <span className="text-xs text-muted-foreground group-hover:text-foreground transition-colors truncate max-w-[160px] text-left">
                  {entry.projectName}
                </span>

                {/* Trend sparkline */}
                <HealthTrendSparkline
                  projectId={entry.projectId}
                  currentScore={entry.healthScore}
                />

                {/* Label */}
                <span className={cn('text-xs shrink-0', style.text)}>
                  {style.label}
                </span>
              </button>
            );
          })}
        </div>

        {/* Last updated */}
        {entries[0] && (
          <p className="text-xs text-muted-foreground text-right">
            {t('dashboard:updatedTimeLabel', { time: formatTime(new Date(entries[0].updatedAt)) })}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
