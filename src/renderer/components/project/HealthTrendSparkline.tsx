/**
 * HealthTrendSparkline — 30-day health score trend for a project.
 *
 * Renders as a compact SVG inline in the project header.
 * Green = healthy (≥70), amber = warning (40–69), red = critical (<40).
 * Shows trend direction (↑↓→) and a tooltip with current vs 7-day-ago score.
 */

import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';

interface HealthPoint {
  date: string;
  healthScore: number;
  urgencyScore: number;
  overdueTasks: number;
  overdueRfis: number;
}

interface Props {
  projectId: string;
  currentScore: number;
}

function scoreColor(score: number): string {
  if (score >= 70) return '#22c55e';  // green-500
  if (score >= 40) return '#f59e0b';  // amber-500
  return '#ef4444';                   // red-500
}

function buildPath(points: HealthPoint[], w: number, h: number): string {
  if (points.length < 2) return '';
  const xs = points.map((_, i) => (i / (points.length - 1)) * w);
  const ys = points.map(p => h - (p.healthScore / 100) * h);
  return xs.map((x, i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${ys[i].toFixed(1)}`).join(' ');
}

export function HealthTrendSparkline({ projectId, currentScore }: Props) {
  const { t } = useTranslation(['project', 'common']);
  const [history, setHistory] = useState<HealthPoint[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    tauriAdapter.invoke<any>('project_health_history_get', { projectId, daysBack: 30 })
      .then((data: any) => {
        const rows: HealthPoint[] = Array.isArray(data) ? data.reverse() : [];
        setHistory(rows);
      })
      .catch(() => setHistory([]))
      .finally(() => setLoading(false));
  }, [projectId]);

  const trend = useMemo(() => {
    if (history.length < 7) return 'stable';
    const recent = history.slice(-1)[0]?.healthScore ?? currentScore;
    const week = history.slice(-7)[0]?.healthScore ?? currentScore;
    const diff = recent - week;
    if (diff >= 5) return 'up';
    if (diff <= -5) return 'down';
    return 'stable';
  }, [history, currentScore]);

  const weekAgo = history.length >= 7 ? history[history.length - 7]?.healthScore : null;

  if (loading) return null;
  // Not enough history yet — show a minimal indicator instead of hiding entirely
  if (history.length < 2) {
    return (
      <div className="flex items-center gap-1" title={t('project:healthTrendBuildingHistory')}>
        <Minus className="h-3 w-3 text-muted-foreground/40" />
        <span className="text-xs tabular-nums" style={{ color: scoreColor(currentScore) }}>{currentScore}</span>
      </div>
    );
  }

  const W = 64, H = 20;
  const path = buildPath(history, W, H);
  const color = scoreColor(currentScore);

  const TrendIcon = trend === 'up' ? TrendingUp : trend === 'down' ? TrendingDown : Minus;
  const trendColor = trend === 'up' ? 'text-green-500' : trend === 'down' ? 'text-red-500' : 'text-muted-foreground';

  return (
    <div
      className="flex items-center gap-1.5 group cursor-default"
      title={`${t('project:healthTrendTooltipBase', { score: currentScore })}${weekAgo !== null ? t('project:healthTrendWeekAgo', { score: weekAgo }) : ''}\n${t('project:healthTrend30Day')}`}
    >
      {/* Sparkline SVG */}
      <svg width={W} height={H} className="overflow-visible">
        {/* Guide lines */}
        <line x1="0" y1={H * 0.3} x2={W} y2={H * 0.3} stroke="currentColor" strokeWidth="0.5" className="text-muted-foreground/20" strokeDasharray="2,2" />
        <line x1="0" y1={H * 0.6} x2={W} y2={H * 0.6} stroke="currentColor" strokeWidth="0.5" className="text-muted-foreground/20" strokeDasharray="2,2" />
        {/* Trend line */}
        <path d={path} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        {/* Current point */}
        <circle
          cx={(((history.length - 1) / (history.length - 1)) * W).toFixed(1)}
          cy={(H - (currentScore / 100) * H).toFixed(1)}
          r="2.5"
          fill={color}
        />
      </svg>

      {/* Trend icon */}
      <TrendIcon className={`h-3 w-3 shrink-0 ${trendColor}`} />

      {/* Score label */}
      <span className="text-xs font-semibold tabular-nums" style={{ color }}>
        {currentScore}
      </span>
    </div>
  );
}
