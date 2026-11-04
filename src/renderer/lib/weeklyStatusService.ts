/**
 * Weekly Client Status Report Service
 *
 * Reads the last 7 days of project activity — tasks completed, RFIs raised/answered,
 * change orders, transmittals, risks — and generates a structured client-facing
 * status report. Bilingual (IS/EN).
 *
 * Output structure:
 *   Summary → Progress this week → In Progress → Decisions Needed → Coming Next
 */

import { isAnyCloudConfigured } from './cloudProviderFactory';
import { providerUsesCloud } from './aiRouting';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
  type FeatureCloudDispatchInput,
} from './featureCloudConsent';
import { ollamaService } from './ollamaService';
import { MODELS } from './models';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { tauriAdapter } from './tauriAdapter';
import { buildAtlasAgentPrompt } from './atlasPrompt';
import { formatDate, formatDateLong } from './dateFormat';
import { isOpenTask } from './taskStatus';
import { isCriticalOpenRisk } from './riskStatus';
import { formatCurrency } from './currencyFormat';

export type StatusReportLanguage = 'en' | 'is';

export interface WeeklyStatusReport {
  language: StatusReportLanguage;
  projectName: string;
  periodStart: string;
  periodEnd: string;
  sections: {
    summary: string;
    progressThisWeek: string;
    inProgress: string;
    decisionsNeeded: string;
    comingNext: string;
  };
  generatedAt: number;
  rawMarkdown: string;
}

// ── System prompts ─────────────────────────────────────────────────────────────

const SYSTEM_EN = `${buildAtlasAgentPrompt('You are writing a weekly status report for the client. Keep it concise and professional.')}

FORMAT (use exactly these markdown headers):
## Summary
One paragraph overview.

## Progress This Week
Bullet list of completed and progressed items.

## In Progress
Bullet list of work currently underway.

## Decisions Needed
Bullet list of open questions or decisions the client must make. If none, write "No decisions pending."

## Coming Next
Bullet list of work planned for the next week or two.

RULES:
- Professional, client-facing tone — avoid internal jargon
- Be specific (name tasks and RFIs by title)
- If budget/cost impacts are present, mention them
- No more than 5 bullets per section
- Do NOT invent information not in the data`;

const SYSTEM_IS = `${buildAtlasAgentPrompt('You are writing a weekly status report for the client. Keep it concise and professional.', { language: 'is' })}

Skrifaðu stutta, fagmannlega vikulega stöðuskýrslu fyrir viðskiptavininn.

FORMAT (notaðu nákvæmlega þessa markdown fyrirsagnir):
## Samantekt
Eitt málsgrein yfirlit.

## Framfarir þessa viku
Listar yfir fullunnin og framkvæmd verkefni.

## Í vinnslu
Listar yfir verk sem eru í gangi.

## Ákvarðanir sem þarf að taka
Listar yfir opnar spurningar eða ákvarðanir sem viðskiptavinurinn þarf að taka. Ef ekkert er, skrifaðu "Engar ákvarðanir í bið."

## Næstu skref
Listar yfir verk sem eru áætluð fyrir næstu viku eða tvær.

REGLUR:
- Faglegur tónn fyrir viðskiptavin — forðastu innri hugtök
- Vertu nákvæmur (nefndu verkefni og RFI með titlum)
- Að hámarki 5 stikur í hverjum hluta
- Búðu EKKI til upplýsingar sem eru ekki í gögnunum`;

// ── Data fetching ──────────────────────────────────────────────────────────────

async function fetchWeekSnapshot(projectId: string) {
  const now     = Date.now();
  const weekAgo = now - 7 * 24 * 60 * 60 * 1000;

  const [tasks, rfis, cos, transmittals, risks, events] = await Promise.all([
    tauriAdapter.invoke<any[]>('task:list',        { projectId }).catch(() => []),
    tauriAdapter.invoke<any[]>('rfi:list',         { projectId }).catch(() => []),
    tauriAdapter.invoke<any[]>('co:list',          { projectId }).catch(() => []),
    tauriAdapter.invoke<any[]>('transmittal:list', { projectId }).catch(() => []),
    tauriAdapter.invoke<any[]>('risk:list',        { projectId }).catch(() => []),
    tauriAdapter.invoke<any[]>('event:list',       {
      projectId,
      startDate: now,
      endDate: now + 14 * 24 * 60 * 60 * 1000,
    }).catch(() => []),
  ]);

  // completedAt is the authoritative timestamp for when a task was marked done.
  // Fall back to updatedAt only when completedAt is absent (older tasks).
  const completedThisWeek = (tasks || []).filter((t: any) => {
    if (isOpenTask(t)) return false;
    const doneTs = t.completedAt ?? t.updatedAt;
    return doneTs && doneTs >= weekAgo;
  });
  const inProgress = (tasks || []).filter((t: any) => t.status === 'in-progress' || t.status === 'review');
  const overdue    = (tasks || []).filter(
    (t: any) => isOpenTask(t) && t.dueDate && t.dueDate < now
  );

  const newRfis      = (rfis || []).filter((r: any) => r.createdAt && r.createdAt >= weekAgo);
  const answeredRfis = (rfis || []).filter(
    (r: any) => r.status === 'answered' && r.updatedAt && r.updatedAt >= weekAgo
  );
  const openRfis     = (rfis || []).filter((r: any) => ['draft', 'submitted', 'under_review'].includes(r.status));

  const newCos       = (cos || []).filter((c: any) => c.createdAt && c.createdAt >= weekAgo);
  const pendingCos   = (cos || []).filter((c: any) => ['draft', 'submitted', 'under_review', 'pending_approval'].includes(c.status));

  const sentTransmittals = (transmittals || []).filter(
    (t: any) => t.sentDate && t.sentDate >= weekAgo
  );

  const criticalRisks = (risks || []).filter(isCriticalOpenRisk);

  const upcomingEvents = (events || []).slice(0, 5);

  return {
    completedThisWeek: completedThisWeek.map((t: any) => t.title).slice(0, 8),
    inProgress:        inProgress.map((t: any) => ({ title: t.title, priority: t.priority })).slice(0, 6),
    overdue:           overdue.map((t: any) => ({ title: t.title, daysOverdue: Math.floor((now - t.dueDate) / 86400000) })).slice(0, 4),
    newRfis:           newRfis.map((r: any) => r.subject || r.rfiNo).slice(0, 4),
    answeredRfis:      answeredRfis.map((r: any) => r.subject || r.rfiNo).slice(0, 4),
    openRfis:          openRfis.length,
    newCos:            newCos.map((c: any) => ({ title: c.title || c.coNumber, cost: c.costImpact })).slice(0, 3),
    pendingCos:        pendingCos.length,
    sentTransmittals:  sentTransmittals.map((t: any) => t.title || t.refNo).slice(0, 3),
    criticalRisks:     criticalRisks.map((r: any) => r.title || r.description).slice(0, 2),
    upcomingEvents:    upcomingEvents.map((e: any) => ({ title: e.title, date: e.startDate ? formatDate(e.startDate) : '?' })),
  };
}

function buildPrompt(projectName: string, snap: Awaited<ReturnType<typeof fetchWeekSnapshot>>, lang: StatusReportLanguage): string {
  const now     = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const fmt = (d: Date) => formatDateLong(d, lang);

  const lines = [
    `Project: "${projectName}"`,
    `Report period: ${fmt(weekAgo)} – ${fmt(now)}`,
    '',
  ];

  if (snap.completedThisWeek.length > 0) {
    lines.push(`COMPLETED THIS WEEK: ${snap.completedThisWeek.map(t => `"${t}"`).join(', ')}`);
  }
  if (snap.inProgress.length > 0) {
    lines.push(`IN PROGRESS: ${snap.inProgress.map(t => `"${t.title}" (${t.priority})`).join(', ')}`);
  }
  if (snap.overdue.length > 0) {
    lines.push(`OVERDUE: ${snap.overdue.map(t => `"${t.title}" (${t.daysOverdue}d late)`).join(', ')}`);
  }
  if (snap.newRfis.length > 0) {
    lines.push(`NEW RFIs RAISED: ${snap.newRfis.map(r => `"${r}"`).join(', ')}`);
  }
  if (snap.answeredRfis.length > 0) {
    lines.push(`RFIs ANSWERED: ${snap.answeredRfis.map(r => `"${r}"`).join(', ')}`);
  }
  if (snap.openRfis > 0) {
    lines.push(`Total open RFIs awaiting response: ${snap.openRfis}`);
  }
  if (snap.newCos.length > 0) {
    lines.push(`NEW CHANGE ORDERS: ${snap.newCos.map(c => `"${c.title}"${c.cost ? ` (cost impact: ${formatCurrency(c.cost)})` : ''}`).join(', ')}`);
  }
  if (snap.pendingCos > 0) {
    lines.push(`Change orders pending approval: ${snap.pendingCos}`);
  }
  if (snap.sentTransmittals.length > 0) {
    lines.push(`TRANSMITTALS SENT: ${snap.sentTransmittals.map(t => `"${t}"`).join(', ')}`);
  }
  if (snap.criticalRisks.length > 0) {
    lines.push(`CRITICAL RISKS: ${snap.criticalRisks.map(r => `"${r}"`).join(', ')}`);
  }
  if (snap.upcomingEvents.length > 0) {
    lines.push(`UPCOMING EVENTS/MILESTONES: ${snap.upcomingEvents.map(e => `"${e.title}" on ${e.date}`).join(', ')}`);
  }

  if (snap.completedThisWeek.length === 0 && snap.inProgress.length === 0) {
    lines.push('NOTE: No significant activity recorded in the last 7 days.');
  }

  return lines.join('\n');
}

function parseMarkdownSections(md: string): WeeklyStatusReport['sections'] {
  /**
   * Bug fix: wrapping alternatives in a non-capturing group ensures ##\s+ and [^#]*
   * both apply to every alternative, not just the first one.
   *
   * WRONG: ##\s+Summary|Samantekt[^#]*
   *   → two alternatives: (##\s+Summary) OR (Samantekt[^#]*)
   *   → English match captures only "## Summary" with no content
   *
   * CORRECT: ##\s+(?:Summary|Samantekt)[^#]*
   *   → matches "## Summary" OR "## Samantekt" then captures all content until next #
   */
  const get = (alternatives: string): string => {
    const pattern = new RegExp(`##\\s+(?:${alternatives})[^#]*`, 'i');
    const match   = md.match(pattern);
    if (!match) return '';
    // Strip the heading line (## Heading\n) from the captured block
    return match[0].replace(/^##\s+[^\n]+\n?/, '').trim();
  };

  return {
    summary:          get('Summary|Samantekt'),
    progressThisWeek: get('Progress This Week|Framfarir þessa viku|Framfarir'),
    inProgress:       get('In Progress|Í vinnslu'),
    decisionsNeeded:  get('Decisions Needed|Ákvarðanir sem þarf að taka|Ákvarðanir'),
    comingNext:       get('Coming Next|Næstu skref'),
  };
}

export async function generateWeeklyStatus(
  projectId: string,
  projectName: string,
  language: StatusReportLanguage = 'en',
  options: Partial<
    Pick<FeatureCloudDispatchInput, 'surface' | 'signal' | 'authorization'>
  > = {}
): Promise<WeeklyStatusReport> {
  const snap   = await fetchWeekSnapshot(projectId);
  const prompt = buildPrompt(projectName, snap, language);
  const system = language === 'is' ? SYSTEM_IS : SYSTEM_EN;

  const { aiProvider } = useAiSettingsStore.getState() as { aiProvider: string };
  const useCloud = providerUsesCloud(aiProvider) && isAnyCloudConfigured();

  let raw: string;

  if (useCloud) {
    try {
      const gate = await authorizeFeatureCloudDispatch({
        feature: 'weekly_status',
        subjectId: projectId,
        projectId,
        projectName,
        surface: options.surface ?? 'headless',
        content: prompt,
        payload: [{ role: 'user', content: prompt }],
        signal: options.signal,
        authorization: options.authorization,
      });
      if (!gate.allowed) throw new Error(gate.notice);
      const cloud = featureCloudService(gate);
      const res   = await cloud.chat(prompt, system, { temperature: 0.2, maxTokens: 800 });
      raw         = res.response;
    } catch {
      const res = await ollamaService.executeChatRequest(prompt, system, undefined, MODELS.foreground);
      raw       = res.content || '';
    }
  } else {
    const res = await ollamaService.executeChatRequest(prompt, system, undefined, MODELS.foreground);
    raw       = res.content || '';
  }

  const now     = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  return {
    language,
    projectName,
    periodStart:  weekAgo.toISOString().slice(0, 10),
    periodEnd:    now.toISOString().slice(0, 10),
    sections:     parseMarkdownSections(raw),
    generatedAt:  Date.now(),
    rawMarkdown:  raw,
  };
}
