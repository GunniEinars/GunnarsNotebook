import { useTranslation } from 'react-i18next';
import { cn } from '@/shared/utils/cn';
import { Card, CardContent } from '@/renderer/components/ui/card';
import { Badge } from '@/renderer/components/ui/badge';
import { Button } from '@/renderer/components/ui/button';
import { PlaybookAction } from './types';

interface PlaybookActionCardProps {
  action: PlaybookAction;
  onApprove: (actionId: string) => void;
  onViewDetails: (actionId: string) => void;
  onDismiss: (actionId: string) => void;
  className?: string;
}

const priorityConfig = {
  high: {
    badge: 'bg-red-100 text-red-700 border-red-200',
    dot: 'bg-red-500',
    labelKey: 'tasks:priorityHigh',
  },
  medium: {
    badge: 'bg-amber-100 text-amber-700 border-amber-200',
    dot: 'bg-amber-500',
    labelKey: 'tasks:priorityMedium',
  },
  low: {
    badge: 'bg-emerald-100 text-emerald-700 border-emerald-200',
    dot: 'bg-emerald-500',
    labelKey: 'tasks:priorityLow',
  },
};

const categoryColors: Record<string, string> = {
  RFI: 'bg-violet-100 text-violet-700 border-violet-200',
  Submittal: 'bg-blue-100 text-blue-700 border-blue-200',
  Meeting: 'bg-purple-100 text-purple-700 border-purple-200',
  Inspection: 'bg-orange-100 text-orange-700 border-orange-200',
  Payment: 'bg-green-100 text-green-700 border-green-200',
  Safety: 'bg-red-100 text-red-700 border-red-200',
  Default: 'bg-gray-100 text-gray-700 border-gray-200',
};

export function PlaybookActionCard({
  action,
  onApprove,
  onViewDetails,
  onDismiss,
  className,
}: PlaybookActionCardProps) {
  const { t } = useTranslation(['misc', 'tasks']);
  const priority = priorityConfig[action.priority] || priorityConfig.medium;
  const categoryColor = categoryColors[action.category] || categoryColors.Default;

  const getDaysOverdue = () => {
    if (action.data?.daysOverdue) {
      return action.data.daysOverdue;
    }
    return null;
  };

  const daysOverdue = getDaysOverdue();

  return (
    <Card
      className={cn(
        'border-l-4 transition-all duration-200 hover:shadow-md',
        action.priority === 'high' ? 'border-l-red-500' : '',
        action.priority === 'medium' ? 'border-l-amber-500' : '',
        action.priority === 'low' ? 'border-l-emerald-500' : '',
        className
      )}
    >
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <Badge variant="outline" className={cn('text-[10px] font-medium', categoryColor)}>
                {action.category}
              </Badge>
              <span className="text-[10px] text-muted-foreground/70">{action.playbookName}</span>
            </div>

            <div className="space-y-1">
              <h4 className="font-medium text-sm leading-tight line-clamp-2">{action.title}</h4>
              {daysOverdue !== null && (
                <p className="text-xs text-red-600 font-medium">
                  {daysOverdue === 1
                    ? t('misc:playbookActionDaysOverdueOne', { n: daysOverdue })
                    : t('misc:playbookActionDaysOverdueOther', { n: daysOverdue })}
                </p>
              )}
            </div>

            {action.description && (
              <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                {action.description}
              </p>
            )}

            {action.suggestedAction && (
              <div className="rounded-md bg-muted/50 p-2.5 border border-border/50">
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{t('misc:playbookActionSuggested')}</span>{' '}
                  {action.suggestedAction}
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-col items-end gap-1.5 shrink-0">
            <div className="flex items-center gap-1.5">
              <span className={cn('h-2 w-2 rounded-full', priority.dot)} />
              <span className="text-xs font-medium text-muted-foreground">{t(priority.labelKey)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 mt-4 pt-3 border-t border-border/50 flex-wrap">
          <Button size="sm" className="h-7 text-xs" onClick={() => onApprove(action.id)}>
            {t('misc:playbookActionExecute')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => onViewDetails(action.id)}
          >
            {t('misc:playbookActionViewDetails')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => onDismiss(action.id)}
          >
            {t('misc:playbookActionDismiss')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
