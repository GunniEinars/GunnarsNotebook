import { PieChart, Pie, Cell, ResponsiveContainer, Legend, Tooltip } from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';

interface TasksByStatusChartProps {
  data: Array<{ name: string; value: number }>;
}

// Chart fill colors — chosen for visibility on both light and dark backgrounds
const COLORS: Record<string, string> = {
  todo: '#818cf8',         // indigo-400 — visible on both themes
  'in-progress': '#fbbf24', // amber-400
  review: '#a78bfa',       // violet-400
  done: '#34d399',         // emerald-400
};

export function TasksByStatusChart({ data }: TasksByStatusChartProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Tasks by Status</CardTitle>
      </CardHeader>
      <CardContent>
        <ResponsiveContainer width="100%" height={300}>
          <PieChart>
            <Pie
              data={data}
              cx="50%"
              cy="50%"
              labelLine={false}
              label={({ name, percent }) =>
                percent > 0 ? `${name} (${(percent * 100).toFixed(0)}%)` : ''
              }
              outerRadius={80}
              fill="#818cf8"
              dataKey="value"
            >
              {data.map((entry, index) => (
                <Cell
                  key={`cell-${index}`}
                  fill={COLORS[entry.name.toLowerCase()] || '#6366f1'}
                />
              ))}
            </Pie>
            <Tooltip />
            <Legend />
          </PieChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}


