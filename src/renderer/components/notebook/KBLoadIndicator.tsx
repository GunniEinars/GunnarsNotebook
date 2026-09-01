import { useTranslation } from 'react-i18next';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Layers, Zap, Brain, ArchiveRestore } from 'lucide-react';
import type { KBLoadInfo } from '../../lib/digestService';
import { loadLevelColors } from '../../lib/statusColors';

interface KBLoadIndicatorProps {
  info: KBLoadInfo;
  onCreateDigest: () => void;
}

export function KBLoadIndicator({ info, onCreateDigest }: KBLoadIndicatorProps) {
  const { t } = useTranslation(['notebook']);

  if (info.activeDocs === 0) return null;

  const loadColors = loadLevelColors;

  const loadLabelKey = {
    low: 'notebook:kbLoadLight',
    medium: 'notebook:kbLoadModerate',
    high: 'notebook:kbLoadHeavy',
  };

  return (
    <div className="px-1 mb-2">
      <div className="flex items-center justify-between gap-1.5 py-1.5 px-2 rounded-lg bg-muted/40 border border-border/50">
        {/* Stats */}
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="h-3 w-3 text-muted-foreground shrink-0" />
          <span className="text-[10px] text-muted-foreground truncate">
            {info.activeDocs === 1
              ? t('notebook:kbLoadSourceOne', { n: info.activeDocs })
              : t('notebook:kbLoadSourceOther', { n: info.activeDocs })}
            {info.digestDocs > 0 && (
              <span className="text-primary/70"> · {info.digestDocs === 1
                ? t('notebook:kbLoadDigestOne', { n: info.digestDocs })
                : t('notebook:kbLoadDigestOther', { n: info.digestDocs })}</span>
            )}
            {info.staleness > 0 && (
              <span className="text-amber-600 dark:text-amber-400"> · {info.staleness === 1
                ? t('notebook:kbLoadNewOne', { n: info.staleness })
                : t('notebook:kbLoadNewOther', { n: info.staleness })}</span>
            )}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Load level badge */}
          <Badge
            variant="outline"
            className={`text-[9px] h-4 px-1.5 font-medium ${loadColors[info.loadLevel]}`}
          >
            {info.loadLevel === 'high' ? (
              <Brain className="h-2.5 w-2.5 mr-0.5" />
            ) : (
              <Zap className="h-2.5 w-2.5 mr-0.5" />
            )}
            {t(loadLabelKey[info.loadLevel])}
          </Badge>

          {/* Compact / Create Digest button */}
          {info.shouldSuggestDigest && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onCreateDigest}
              className="h-5 px-1.5 text-[9px] font-medium text-primary hover:bg-primary/10 gap-0.5"
              title={
                info.staleness > 0
                  ? (info.staleness === 1
                      ? t('notebook:kbLoadUpdateTooltipOne', { n: info.staleness })
                      : t('notebook:kbLoadUpdateTooltipOther', { n: info.staleness }))
                  : t('notebook:kbLoadCompressTooltip')
              }
            >
              <ArchiveRestore className="h-2.5 w-2.5" />
              {info.staleness > 0 ? t('notebook:kbLoadUpdateDigest') : t('notebook:kbLoadDigest')}
            </Button>
          )}
        </div>
      </div>

      {/* Heavy load warning */}
      {info.loadLevel === 'high' && (
        <p className="text-[9px] text-amber-600 dark:text-amber-400 px-1 mt-0.5 leading-tight">
          {t('notebook:kbLoadHighWarning')}
        </p>
      )}
    </div>
  );
}


