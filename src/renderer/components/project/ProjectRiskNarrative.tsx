/**
 * ProjectRiskNarrative — Collapsible AI risk assessment card for the project header.
 *
 * Shows a "Risk Assessment" button that generates a chain-reasoning narrative
 * from Atlas. Cached in component state so it persists while the project page
 * is open; a Refresh button re-generates on demand.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles, RefreshCw, ChevronDown, ChevronUp, Loader2, Shield } from 'lucide-react';
import { Button } from '../ui/button';
import { generateRiskNarrative, type RiskNarrativeResult } from '../../lib/atlasRiskNarrativeService';
import { cn } from '@/shared/utils/cn';
import { useToast } from '../ui/toast';
import { useSettingsStore } from '../../store/useSettingsStore';
import { formatTime } from '../../lib/dateFormat';

interface Props {
  projectId: string;
  projectName: string;
}

export function ProjectRiskNarrative({ projectId, projectName }: Props) {
  const toast    = useToast();
  const { t }    = useTranslation(['project', 'common']);
  const language = useSettingsStore((s) => s.language) === 'is' ? 'is' as const : 'en' as const;
  const [loading, setLoading]       = useState(false);
  const [expanded, setExpanded]     = useState(false);
  const [result, setResult]         = useState<RiskNarrativeResult | null>(null);

  const RISK_STYLES: Record<RiskNarrativeResult['riskLevel'], { border: string; badge: string; label: string }> = {
    low:      { border: 'border-emerald-500/30', badge: 'bg-emerald-500/15 text-emerald-400', label: t('project:riskLevelLow') },
    medium:   { border: 'border-amber-500/30',   badge: 'bg-amber-500/15  text-amber-400',   label: t('project:riskLevelMedium') },
    high:     { border: 'border-orange-500/30',  badge: 'bg-orange-500/15 text-orange-400',  label: t('project:riskLevelHigh') },
    critical: { border: 'border-red-500/40',     badge: 'bg-red-500/15    text-red-400',     label: t('project:riskLevelCritical') },
  };

  const generate = async () => {
    setLoading(true);
    try {
      const r = await generateRiskNarrative(
        { projectId, projectName, language },
        { projectId, projectName, surface: 'interactive' }
      );
      setResult(r);
      setExpanded(true);
    } catch (err) {
      toast.error(t('project:riskAssessmentFailed'), String(err));
    } finally {
      setLoading(false);
    }
  };

  const style = result ? RISK_STYLES[result.riskLevel] : null;

  return (
    <div className={cn('rounded-lg border bg-card transition-colors', style?.border ?? 'border-border')}>
      {/* Header row */}
      <div className="flex items-center justify-between px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-primary shrink-0" />
          <span className="text-sm font-medium">{t('project:riskAssessmentLabel')}</span>
          {result && (
            <span className={cn('text-xs px-2 py-0.5 rounded-full font-medium', style?.badge)}>
              {style?.label}
            </span>
          )}
          {result && (
            <span className="text-xs text-muted-foreground/50">
              {formatTime(new Date(result.generatedAt))}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {result && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs gap-1 text-muted-foreground"
              onClick={generate}
              disabled={loading}
              title={t('project:refreshRiskAssessmentTooltip')}
            >
              {loading
                ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                : <RefreshCw className="h-3.5 w-3.5" />}
            </Button>
          )}

          {!result ? (
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs gap-1.5 border-primary/30 text-primary hover:bg-primary/10"
              onClick={generate}
              disabled={loading}
            >
              {loading
                ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />{t('project:analysing')}</>
                : <><Sparkles className="h-3.5 w-3.5" />{t('project:generate')}</>}
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-muted-foreground"
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </Button>
          )}
        </div>
      </div>

      {/* Narrative */}
      {expanded && result && (
        <div className="px-4 pb-3 pt-0 border-t border-border/40">
          <p className="text-sm text-foreground/85 leading-relaxed mt-2.5">
            {result.narrative}
          </p>
        </div>
      )}
    </div>
  );
}
