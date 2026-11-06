/**
 * WeeklyStatusDialog — Generates and displays a client-facing weekly status report.
 *
 * Features:
 * - IS/EN language toggle
 * - Structured sections: Summary → Progress → In Progress → Decisions → Coming Next
 * - Copy full report to clipboard
 * - Print (via printHtmlReport)
 * - Refresh / re-generate
 */

import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Globe, Loader2, Copy, Printer, RefreshCw, CheckCircle2, Save } from 'lucide-react';
import { generateWeeklyStatus, type WeeklyStatusReport, type StatusReportLanguage } from '../../lib/weeklyStatusService';
import {
  WEEKLY_SECTION_LABELS,
  weeklyReportCopyText,
  weeklyReportIncompleteText,
  weeklyReportPrintHtml,
} from '../../lib/weeklyReportPresentation';
import { printHtmlReport } from '../../lib/exportUtils';
import { saveWeeklyReportArtifact } from '../../lib/weeklyReportArtifact';
import { useToast } from '../ui/toast';
import { useSettingsStore } from '../../store/useSettingsStore';
import { formatDateLong } from '../../lib/dateFormat';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  projectName: string;
  /**
   * Open the project-owned Work Products surface. The dialog is mounted by the
   * project page, so this is how a saved report becomes reachable without a
   * Notebook (the artifact's project ownership is the authority).
   */
  onOpenWorkProducts?: () => void;
}

function Section({ title, content }: { title: string; content: string }) {
  if (!content?.trim()) return null;

  const lines = content.split('\n').filter(Boolean);

  return (
    <div className="space-y-1.5">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <div className="text-sm text-foreground/80 space-y-0.5">
        {lines.map((line, i) => {
          const isBullet = line.startsWith('-') || line.startsWith('•') || line.startsWith('*');
          const text = isBullet ? line.replace(/^[-•*]\s*/, '') : line;
          return isBullet
            ? <div key={i} className="flex gap-2 items-start"><span className="text-muted-foreground mt-0.5 shrink-0">·</span><span>{text}</span></div>
            : <p key={i}>{text}</p>;
        })}
      </div>
    </div>
  );
}

export function WeeklyStatusDialog({
  open,
  onOpenChange,
  projectId,
  projectName,
  onOpenWorkProducts,
}: Props) {
  const toast    = useToast();
  const { t }    = useTranslation(['project', 'common']);
  const appLang  = useSettingsStore((s) => s.language);
  const [lang, setLang] = useState<StatusReportLanguage>(() => appLang === 'is' ? 'is' : 'en');
  const [loading, setLoading]   = useState(false);
  const [report, setReport]     = useState<WeeklyStatusReport | null>(null);
  const [copied, setCopied]     = useState(false);
  const [saving, setSaving]     = useState(false);
  const [saved, setSaved]       = useState<{
    artifactId: string;
    revisionNumber: number;
    status: 'created' | 'revision' | 'unchanged';
  } | null>(null);
  // `setSaving` is a render behind; two activations in one burst would both
  // issue a write. The ref is set synchronously before the first await.
  const saveInFlightRef = useRef(false);

  const generate = async (language: StatusReportLanguage = lang) => {
    setLoading(true);
    setReport(null);
    setSaved(null);
    try {
      const r = await generateWeeklyStatus(projectId, projectName, language, {
        surface: 'interactive',
      });
      setReport(r);
    } catch (err) {
      toast.error(t('project:reportGenerationFailed'), String(err));
    } finally {
      setLoading(false);
    }
  };

  const toggleLang = () => {
    const next: StatusReportLanguage = lang === 'en' ? 'is' : 'en';
    setLang(next);
    if (report) generate(next);
  };

  /**
   * Copy is the DISPLAYED report: the five parsed sections plus the app-owned
   * Recorded Decisions section. `rawMarkdown` is deliberately not used — a model
   * that writes its own "Recorded Decisions" heading must not be able to put
   * words into the section the application owns.
   */
  const handleCopy = async () => {
    if (!report) return;
    // The report's OWN project name — the snapshot the user reviewed — not the
    // page's current prop. Copy and the saved artifact must name the same
    // snapshot even if the project is renamed while the dialog is open.
    const text = weeklyReportCopyText(report, report.projectName);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast.success(t('common:copiedToClipboard'));
    } catch {
      toast.error(t('project:copyFailed'), t('project:copyFailedDetail'));
    }
  };

  const handlePrint = () => {
    if (!report) return;
    const ok = printHtmlReport(weeklyReportPrintHtml(report, report.projectName));
    if (ok) toast.success(t('project:reportSentToPrinter'));
    else toast.error(t('project:printDialogFailed'));
  };

  /**
   * Save the report the user is LOOKING AT as a draft work product. This is a
   * connection to the existing artifact domain, not a new report (see
   * `weeklyReportArtifact.ts`): no model call, no second generation, and it
   * never publishes.
   */
  const handleSave = async () => {
    if (!report || saveInFlightRef.current) return;
    saveInFlightRef.current = true;
    setSaving(true);
    try {
      const outcome = await saveWeeklyReportArtifact({ projectId, report });
      if (!outcome.ok) {
        toast.error(t('project:weeklySaveFailed'), outcome.reason);
        return;
      }
      setSaved({
        artifactId: outcome.artifactId,
        revisionNumber: outcome.revisionNumber,
        status: outcome.status,
      });
      if (outcome.status === 'unchanged') {
        toast.success(
          t('project:weeklySaveUnchangedTitle'),
          t('project:weeklySaveUnchangedDetail', {
            title: outcome.title,
            revision: outcome.revisionNumber,
          })
        );
      } else {
        toast.success(
          t('project:weeklySavedTitle'),
          t('project:weeklySavedDetail', {
            title: outcome.title,
            revision: outcome.revisionNumber,
          })
        );
      }
    } finally {
      saveInFlightRef.current = false;
      setSaving(false);
    }
  };

  const lbl = WEEKLY_SECTION_LABELS[report?.language ?? lang];
  const displayProjectName = report?.projectName ?? projectName;
  const incomplete = report ? weeklyReportIncompleteText(report, report.language) : '';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px] max-h-[85vh] flex flex-col p-0">
        <DialogHeader className="px-6 pt-5 pb-3 border-b">
          <div className="flex items-center justify-between">
            <div>
              <DialogTitle>{t('project:weeklyStatusReportTitle')}</DialogTitle>
              <DialogDescription className="text-xs mt-0.5">
                {displayProjectName} · {t('project:weeklyStatusReportSubtitle')}
              </DialogDescription>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 px-2.5 gap-1.5 text-xs"
              onClick={toggleLang}
              title={t('project:switchLanguageTooltip')}
            >
              <Globe className="h-3.5 w-3.5" />
              {lang === 'en' ? 'English' : 'Íslenska'}
            </Button>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
          {!report && !loading && (
            <div className="text-center py-8 space-y-3">
              <p className="text-sm text-muted-foreground">
                {t('project:weeklyStatusGenerateHint')}
              </p>
              <Button onClick={() => generate()} className="gap-2">
                <Loader2 className="h-4 w-4" style={{ display: 'none' }} />
                {t('project:generateStatusReport')}
              </Button>
            </div>
          )}

          {loading && (
            <div className="flex items-center justify-center py-12 gap-3 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span className="text-sm">{t('project:weeklyStatusLoadingHint')}</span>
            </div>
          )}

          {report && (
            <>
              <div className="text-xs text-muted-foreground pb-1 border-b">
                {lbl.period}: {formatDateLong(report.periodStart, report.language)} – {formatDateLong(report.periodEnd, report.language)}
              </div>
              {saved && (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs text-emerald-700" data-testid="weekly-report-saved">
                    {t('project:weeklySavedHint', { revision: saved.revisionNumber })}
                  </p>
                  {onOpenWorkProducts && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs"
                      data-testid="weekly-report-open-work-products"
                      onClick={onOpenWorkProducts}
                    >
                      {t('project:weeklyOpenWorkProducts')}
                    </Button>
                  )}
                </div>
              )}
              {incomplete && (
                <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {incomplete}
                </div>
              )}
              <Section title={lbl.summary}    content={report.sections.summary} />
              <Section title={lbl.progress}   content={report.sections.progressThisWeek} />
              <Section title={lbl.inProgress} content={report.sections.inProgress} />
              <Section title={lbl.decisions}  content={report.sections.decisionsNeeded} />
              <Section title={lbl.coming}     content={report.sections.comingNext} />

              {/* App-read, not model prose: the decision notes the project actually
                  holds. A failed read is its own state, never "no decisions". */}
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-foreground">{lbl.recorded}</h3>
                {report.decisionsState === 'failed' ? (
                  <p className="text-xs text-amber-600">{lbl.recordedFailed}</p>
                ) : report.recordedDecisions.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{lbl.recordedNone}</p>
                ) : (
                  <div className="space-y-1.5">
                    {report.recordedDecisions.map((decision) => (
                      <div key={decision.id} className="text-sm">
                        <div className="font-medium text-foreground">{decision.title}</div>
                        {decision.excerpt && (
                          <div className="text-foreground/70">{decision.excerpt}</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <p className="text-[11px] text-muted-foreground">{lbl.recordedNote}</p>
              </div>
            </>
          )}
        </div>

        {/* Footer actions */}
        <div className="px-6 py-3 border-t flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {report && (
              <>
                <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={() => generate()}>
                  <RefreshCw className="h-3.5 w-3.5" />{t('common:refresh')}
                </Button>
                <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={handleCopy}>
                  {copied ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? t('project:copiedLabel') : t('common:copy')}
                </Button>
                <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={handlePrint}>
                  <Printer className="h-3.5 w-3.5" />{t('common:print')}
                </Button>
                <Button
                  size="sm"
                  className="h-8 text-xs gap-1.5"
                  onClick={handleSave}
                  disabled={saving}
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  {saving ? t('project:weeklySaving') : t('project:weeklySaveToWorkProducts')}
                </Button>
              </>
            )}
          </div>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>{t('common:close')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
