import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';

interface TasksByPriorityChartProps {
  data: Array<{ name: string; count: number }>;
}

// Semantic colors — priority level encodes meaning, not just category
const PRIORITY_COLORS: Record<string, string> = {
  Low:      '#94a3b8', // slate-400 — muted, not urgent
  Medium:   '#fbbf24', // amber-400 — attention warranted
  High:     '#f97316', // orange-500 — significant
  Critical: '#ef4444', // red-500 — immediate action required
};

export function TasksByPriorityChart({ data }: TasksByPriorityChartProps) {
  const { t } = useTranslation(['dashboard']);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('dashboard:chartTasksByPriorityTitle')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={data} barCategoryGap="35%">
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" strokeOpacity={0.08} />
            <XAxis dataKey="name" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
            <YAxis allowDecimals={false} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
            <Tooltip
              cursor={{ fill: 'currentColor', opacity: 0.04 }}
              contentStyle={{ fontSize: 12, borderRadius: 8 }}
              formatter={(value: number) => [value, t('dashboard:chartTasksTooltipLabel')]}
            />
            <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={64}>
              {data.map((entry) => (
                <Cell
                  key={entry.name}
                  fill={PRIORITY_COLORS[entry.name] ?? '#a78bfa'}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}
