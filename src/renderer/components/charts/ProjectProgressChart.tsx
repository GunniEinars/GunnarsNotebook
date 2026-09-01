/**
 * ProjectProgressChart — horizontal stacked bars showing task completion
 * per project. Replaces the old LineChart which visualised cross-project
 * data as a time-series, which was semantically wrong.
 *
 * Each row: project name | ██████░░░░ 60% (12 / 20 tasks)
 * Color-coded: green (done), muted (remaining).
 * Clickable rows navigate to the project detail page.
 */

import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';

interface ProjectProgressChartProps {
  data: Array<{
    name: string;
    completed: number;
    total: number;
    projectId?: string;
  }>;
}

function healthColor(pct: number): string {
  if (pct >= 80) return 'bg-emerald-500';
  if (pct >= 50) return 'bg-sky-500';
  if (pct >= 25) return 'bg-amber-500';
  return 'bg-rose-500';
}

export function ProjectProgressChart({ data }: ProjectProgressChartProps) {
  const navigate = useNavigate();
  const { t } = useTranslation(['dashboard']);

  const rows = data.filter((d) => d.total > 0);

  if (rows.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('dashboard:projectCompletionHeading')}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground py-4 text-center">{t('dashboard:chartNoTasksFound')}</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('dashboard:projectCompletionHeading')}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-4">
          {rows.map((row) => {
            const pct = Math.round((row.completed / row.total) * 100);
            const barColor = healthColor(pct);
            return (
              <div
                key={row.name}
                className={`space-y-1.5 ${row.projectId ? 'cursor-pointer group' : ''}`}
                onClick={() => row.projectId && navigate(`/projects/${row.projectId}`)}
                role={row.projectId ? 'button' : undefined}
                tabIndex={row.projectId ? 0 : undefined}
                onKeyDown={(e) => e.key === 'Enter' && row.projectId && navigate(`/projects/${row.projectId}`)}
              >
                {/* Label row */}
                <div className="flex items-center justify-between">
                  <span className={`text-sm font-medium truncate max-w-[55%] ${row.projectId ? 'group-hover:text-primary transition-colors' : ''}`}>
                    {row.name}
                  </span>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground shrink-0">
                    <span className="font-semibold tabular-nums">{pct}%</span>
                    <span className="text-muted-foreground/50">·</span>
                    <span>{t('dashboard:chartTasksFractionLabel', { completed: row.completed, total: row.total })}</span>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${barColor}`}
                    style={{ width: `${pct}%` }}
                    aria-valuenow={pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    role="progressbar"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
