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

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Globe, Loader2, Copy, Printer, RefreshCw, CheckCircle2 } from 'lucide-react';
import { generateWeeklyStatus, type WeeklyStatusReport, type StatusReportLanguage } from '../../lib/weeklyStatusService';
import { printHtmlReport, esc } from '../../lib/exportUtils';
import { useToast } from '../ui/toast';
import { useSettingsStore } from '../../store/useSettingsStore';
import { formatDateLong } from '../../lib/dateFormat';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  projectName: string;
}

const SECTION_LABELS: Record<StatusReportLanguage, {
  summary: string; progress: string; inProgress: string;
  decisions: string; coming: string; period: string; generated: string;
}> = {
  en: {
    summary: 'Summary', progress: 'Progress This Week', inProgress: 'In Progress',
    decisions: 'Decisions Needed', coming: 'Coming Next',
    period: 'Report period', generated: 'Generated',
  },
  is: {
    summary: 'Samantekt', progress: 'Framfarir þessa viku', inProgress: 'Í vinnslu',
    decisions: 'Ákvarðanir sem þarf að taka', coming: 'Næstu skref',
    period: 'Tímabil', generated: 'Búið til',
  },
};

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

export function WeeklyStatusDialog({ open, onOpenChange, projectId, projectName }: Props) {
  const toast    = useToast();
  const { t }    = useTranslation(['project', 'common']);
  const appLang  = useSettingsStore((s) => s.language);
  const [lang, setLang] = useState<StatusReportLanguage>(() => appLang === 'is' ? 'is' : 'en');
  const [loading, setLoading]   = useState(false);
  const [report, setReport]     = useState<WeeklyStatusReport | null>(null);
  const [copied, setCopied]     = useState(false);

  const generate = async (language: StatusReportLanguage = lang) => {
    setLoading(true);
    setReport(null);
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

  const handleCopy = async () => {
    if (!report) return;
    const text = [
      `${projectName} — Weekly Status Report`,
      `${report.periodStart} – ${report.periodEnd}`,
      '',
      report.rawMarkdown,
    ].join('\n');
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
    const lbl = SECTION_LABELS[report.language];
    const now = formatDateLong(Date.now(), report.language);

    const section = (title: string, content: string) => {
      if (!content?.trim()) return '';
      // `esc` on every line: this section is MODEL-GENERATED prose about the
      // project, and it lands in a print document. Escaping keeps a `<` or an
      // `&` from being interpreted as markup (and the sink refuses executable
      // markup outright — see exportUtils).
      const lines = content.split('\n').filter(Boolean).map((line) => {
        const isBullet = /^[-•*]\s/.test(line);
        const text = esc(isBullet ? line.replace(/^[-•*]\s*/, '') : line);
        return isBullet ? `<li>${text}</li>` : `<p style="margin:0 0 4px">${text}</p>`;
      });
      const listItems = lines.filter((l) => l.startsWith('<li>'));
      const paras     = lines.filter((l) => l.startsWith('<p>'));
      return `<div style="margin-bottom:16px">
        <h3 style="font-size:10pt;font-weight:700;color:#0f172a;margin:0 0 6px;border-bottom:1px solid #e2e8f0;padding-bottom:4px">${esc(title)}</h3>
        ${paras.join('')}
        ${listItems.length ? `<ul style="margin:0;padding-left:16px;color:#334155">${listItems.join('')}</ul>` : ''}
      </div>`;
    };

    const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>*{box-sizing:border-box;margin:0;padding:0}
@page{size:A4;margin:0}
body{margin:16mm;font-family:'Segoe UI',Arial,sans-serif;font-size:9.5pt;color:#1e293b}
.header{border-bottom:2px solid #0f172a;padding-bottom:10px;margin-bottom:18px}
.title{font-size:18pt;font-weight:800;color:#0f172a}
.sub{color:#64748b;margin-top:3px}
.meta{color:#94a3b8;font-size:8pt;text-align:right}
.footer{margin-top:20px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;font-size:7.5pt;color:#94a3b8}
@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body>
<div class="header">
  <div style="display:flex;justify-content:space-between;align-items:flex-start">
    <div><div class="title">${projectName}</div>
    <div class="sub">${lbl.period}: ${formatDateLong(report.periodStart, report.language)} – ${formatDateLong(report.periodEnd, report.language)}</div></div>
    <div class="meta">${lbl.generated} ${now}</div>
  </div>
</div>
${section(lbl.summary,    report.sections.summary)}
${section(lbl.progress,   report.sections.progressThisWeek)}
${section(lbl.inProgress, report.sections.inProgress)}
${section(lbl.decisions,  report.sections.decisionsNeeded)}
${section(lbl.coming,     report.sections.comingNext)}
<div class="footer"><span>GunnarsNotebook · Weekly Status Report</span><span>${projectName}</span></div>
</body></html>`;

    const ok = printHtmlReport(html);
    if (ok) toast.success(t('project:reportSentToPrinter'));
    else toast.error(t('project:printDialogFailed'));
  };

  const lbl = SECTION_LABELS[lang];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px] max-h-[85vh] flex flex-col p-0">
        <DialogHeader className="px-6 pt-5 pb-3 border-b">
          <div className="flex items-center justify-between">
            <div>
              <DialogTitle>{t('project:weeklyStatusReportTitle')}</DialogTitle>
              <DialogDescription className="text-xs mt-0.5">
                {projectName} · {t('project:weeklyStatusReportSubtitle')}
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
              <Section title={lbl.summary}    content={report.sections.summary} />
              <Section title={lbl.progress}   content={report.sections.progressThisWeek} />
              <Section title={lbl.inProgress} content={report.sections.inProgress} />
              <Section title={lbl.decisions}  content={report.sections.decisionsNeeded} />
              <Section title={lbl.coming}     content={report.sections.comingNext} />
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
              </>
            )}
          </div>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>{t('common:close')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
