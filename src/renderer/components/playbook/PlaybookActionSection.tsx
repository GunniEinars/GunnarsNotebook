import { useTranslation } from 'react-i18next';
import { PlaybookActionCard } from './PlaybookActionCard';
import { PlaybookAction, PlaybookActionSectionProps } from './types';
import { Card, CardContent } from '@/renderer/components/ui/card';
import { Badge } from '@/renderer/components/ui/badge';
import { Skeleton } from '@/renderer/components/ui/skeleton';
import { cn } from '@/shared/utils/cn';
import { Zap, CheckCircle2 } from 'lucide-react';

function ActionCardSkeleton() {
  return (
    <Card className="border-border/50">
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 space-y-2">
            <div className="flex items-center gap-2">
              <Skeleton className="h-5 w-16" />
              <Skeleton className="h-4 w-24" />
            </div>
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
          <Skeleton className="h-6 w-12" />
        </div>
        <div className="flex items-center gap-2 mt-4 pt-3 border-t border-border/50">
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-7 w-20" />
          <Skeleton className="h-7 w-16" />
        </div>
      </CardContent>
    </Card>
  );
}

export function PlaybookActionSection({
  actions,
  onApprove,
  onViewDetails,
  onDismiss,
  isLoading = false,
}: PlaybookActionSectionProps) {
  const { t } = useTranslation(['misc']);
  const groupedActions = actions.reduce(
    (acc, action) => {
      const priority = action.priority;
      if (!acc[priority]) {
        acc[priority] = [];
      }
      acc[priority].push(action);
      return acc;
    },
    {} as Record<string, PlaybookAction[]>
  );

  const priorityOrder: Array<'high' | 'medium' | 'low'> = ['high', 'medium', 'low'];

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-amber-500" />
          <h3 className="text-sm font-semibold">{t('misc:playbookActionRecommendedHeader')}</h3>
          <Skeleton className="h-5 w-6" />
        </div>
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <ActionCardSkeleton key={i} />
          ))}
        </div>
      </div>
    );
  }

  if (actions.length === 0) {
    return (
      <Card className="border-dashed border-2 border-border/50 bg-muted/20">
        <CardContent className="py-8 px-6">
          <div className="flex flex-col items-center justify-center text-center space-y-3">
            <div className="h-10 w-10 rounded-full bg-muted flex items-center justify-center">
              <CheckCircle2 className="h-5 w-5 text-muted-foreground" />
            </div>
            <div>
              <p className="text-sm font-medium text-foreground">
                {t('misc:playbookActionNoneTitle')}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                {t('misc:playbookActionNoneDesc')}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Zap className="h-4 w-4 text-amber-500" />
        <h3 className="text-sm font-semibold">{t('misc:playbookActionRecommendedHeader')}</h3>
        <Badge variant="secondary" className="h-5 w-5 p-0 flex items-center justify-center text-xs">
          {actions.length}
        </Badge>
      </div>

      <div className="space-y-6">
        {priorityOrder.map((priority) => {
          const priorityActions = groupedActions[priority];
          if (!priorityActions || priorityActions.length === 0) return null;

          return (
            <div key={priority} className="space-y-3">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    'h-2 w-2 rounded-full',
                    priority === 'high' ? 'bg-red-500' : '',
                    priority === 'medium' ? 'bg-amber-500' : '',
                    priority === 'low' ? 'bg-emerald-500' : ''
                  )}
                />
                <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  {priority === 'high'
                    ? t('misc:playbookActionPriorityHeaderHigh')
                    : priority === 'medium'
                      ? t('misc:playbookActionPriorityHeaderMedium')
                      : t('misc:playbookActionPriorityHeaderLow')}
                </span>
                <Badge variant="outline" className="h-5 text-[10px]">
                  {priorityActions.length}
                </Badge>
              </div>
              <div className="space-y-3 pl-4 border-l-2 border-border/30">
                {priorityActions.map((action) => (
                  <PlaybookActionCard
                    key={action.id}
                    action={action}
                    onApprove={onApprove}
                    onViewDetails={onViewDetails}
                    onDismiss={onDismiss}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
