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
import { ipc } from './ipc';
import { isDecisionNote, noteExcerpt, noteProjectId, noteTitle, noteUpdatedAt } from './projectNotes';
import { type WeeklyReadSource, weeklySourceLabel } from './weeklyReportSources';

export type StatusReportLanguage = 'en' | 'is';

/**
 * A project read that failed while the snapshot was being built. A failed read
 * is its own state — it must never be rendered as an empty register.
 */
export interface WeeklyReadFailure {
  source: WeeklyReadSource;
  message: string;
}

/**
 * A canonical row the snapshot actually put in front of the model. The artifact
 * save turns this into the revision's source manifest — never a fresh read, so
 * a saved report's provenance is the evidence the user reviewed.
 */
export interface WeeklyReportSource {
  sourceType:
    | 'project'
    | 'task'
    | 'rfi'
    | 'risk'
    | 'change_order'
    | 'transmittal'
    | 'event'
    | 'note';
  sourceId: string;
  label: string;
}

/**
 * A RECORDED project decision, carried deterministically from the live note
 * table — never parsed out of model prose.
 *
 * A decision in this application is a saved project NOTE whose title carries
 * the documented marker (see `projectNotes.ts`). It is not a formal approval,
 * and this report never infers an approver or a date the note does not state.
 * `id` is retained so a caller can trace the line back to the durable row.
 */
export interface WeeklyDecisionNote {
  id: string;
  title: string;
  excerpt: string;
  updatedAt: number | null;
}

export interface WeeklyStatusReport {
  language: StatusReportLanguage;
  /** The project this snapshot was generated for. The save path refuses a mismatch. */
  projectId: string;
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
  /**
   * Recorded decisions read from the project's notes. Rendered by the app, not
   * the model, so a model cannot promote an ordinary note or invent one.
   */
  recordedDecisions: WeeklyDecisionNote[];
  /** A failed read is its own state — never rendered as "no decisions". */
  decisionsState: 'read' | 'failed';
  decisionsError?: string;
  /**
   * Project registers that could not be read while this snapshot was built.
   * The report says so instead of presenting a failed read as an empty register.
   */
  sourceReadFailures: WeeklyReadFailure[];
  /** Canonical rows this snapshot actually used, for the artifact source manifest. */
  sources: WeeklyReportSource[];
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
- Do NOT invent information not in the data
- Distinguish RECORDED DECISIONS (already made, from saved project notes) from DECISIONS NEEDED (still open). Do not present a recorded decision as a formal approval, and never invent an approver or a date`;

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
- Búðu EKKI til upplýsingar sem eru ekki í gögnunum
- Greindu SKRÁÐAR ÁKVARÐANIR (þegar teknar, úr vistuðum verkefnisnótum) frá ÁKVARÐANIR SEM ÞARF AÐ TAKA (enn opnar). Ekki kynna skráða ákvörðun sem formlega samþykkt og búðu aldrei til samþykkjanda eða dagsetningu`;

// ── Data fetching ──────────────────────────────────────────────────────────────

/** How many recorded decisions the report prompt and its app-owned section carry. */
export const WEEKLY_DECISION_LIMIT = 8;

/**
 * Recorded decisions, read through the EXISTING note command.
 *
 * A decision is a saved project NOTE in this application; there is no decision
 * register and this does not create one. The row-level project check is a second
 * lock behind the command's own filter. A failed read is FAILED — never "no
 * decision is recorded" — and ordinary notes are never promoted.
 */
async function readWeeklyDecisionNotes(projectId: string): Promise<{
  rows: WeeklyDecisionNote[];
  state: 'read' | 'failed';
  error?: string;
}> {
  try {
    const raw = await ipc.note.list<any>(projectId);
    if (!Array.isArray(raw)) {
      return { rows: [], state: 'failed', error: 'the command did not return a list' };
    }
    const rows = raw
      .filter((note) => noteProjectId(note) === projectId && isDecisionNote(note))
      .sort((a, b) => {
        const byUpdated = (noteUpdatedAt(b) ?? 0) - (noteUpdatedAt(a) ?? 0);
        return byUpdated !== 0 ? byUpdated : String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
      })
      .slice(0, WEEKLY_DECISION_LIMIT)
      .map((note) => ({
        id: String(note?.id ?? '').trim(),
        title: noteTitle(note) || '(untitled note)',
        excerpt: noteExcerpt(note, 300),
        updatedAt: noteUpdatedAt(note),
      }))
      .filter((note) => Boolean(note.id));
    return { rows, state: 'read' };
  } catch (error) {
    return {
      rows: [],
      state: 'failed',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Read one project register for the snapshot. A failed read returns an EMPTY
 * list plus a named failure: the report then discloses that it could not read
 * the register instead of saying the register is empty. §3.64.0's rule, applied
 * to the one report that is sent to a client.
 */
async function readRows(
  source: WeeklyReadSource,
  command: string,
  args: Record<string, unknown>
): Promise<{ rows: any[]; failure: WeeklyReadFailure | null }> {
  try {
    const rows = await tauriAdapter.invoke<any[]>(command, args);
    if (!Array.isArray(rows)) {
      return { rows: [], failure: { source, message: 'the command did not return a list' } };
    }
    return { rows, failure: null };
  } catch (error) {
    return {
      rows: [],
      failure: { source, message: error instanceof Error ? error.message : String(error) },
    };
  }
}

async function fetchWeekSnapshot(projectId: string) {
  const now     = Date.now();
  const weekAgo = now - 7 * 24 * 60 * 60 * 1000;

  const [tasksRead, rfisRead, cosRead, transmittalsRead, risksRead, eventsRead, decisions] =
    await Promise.all([
      readRows('tasks', 'task:list', { projectId }),
      readRows('rfis', 'rfi:list', { projectId }),
      readRows('changeOrders', 'co:list', { projectId }),
      readRows('transmittals', 'transmittal:list', { projectId }),
      readRows('risks', 'risk:list', { projectId }),
      readRows('events', 'event:list', {
        projectId,
        startDate: now,
        endDate: now + 14 * 24 * 60 * 60 * 1000,
      }),
      readWeeklyDecisionNotes(projectId),
    ]);

  const tasks        = tasksRead.rows;
  const rfis         = rfisRead.rows;
  const cos          = cosRead.rows;
  const transmittals = transmittalsRead.rows;
  const risks        = risksRead.rows;
  const events       = eventsRead.rows;
  const sourceReadFailures = [
    tasksRead.failure,
    rfisRead.failure,
    cosRead.failure,
    transmittalsRead.failure,
    risksRead.failure,
    eventsRead.failure,
  ].filter((failure): failure is WeeklyReadFailure => Boolean(failure));

  // completedAt is the authoritative timestamp for when a task was marked done.
  // Fall back to updatedAt only when completedAt is absent (older tasks).
  const completedThisWeek = (tasks || []).filter((t: any) => {
    if (isOpenTask(t)) return false;
    const doneTs = t.completedAt ?? t.updatedAt;
    return doneTs && doneTs >= weekAgo;
  }).slice(0, 8);
  const inProgress = (tasks || []).filter(
    (t: any) => t.status === 'in-progress' || t.status === 'review'
  ).slice(0, 6);
  const overdue    = (tasks || []).filter(
    (t: any) => isOpenTask(t) && t.dueDate && t.dueDate < now
  ).slice(0, 4);

  const newRfis      = (rfis || []).filter((r: any) => r.createdAt && r.createdAt >= weekAgo).slice(0, 4);
  const answeredRfis = (rfis || []).filter(
    (r: any) => r.status === 'answered' && r.updatedAt && r.updatedAt >= weekAgo
  ).slice(0, 4);
  const openRfis     = (rfis || []).filter((r: any) => ['draft', 'submitted', 'under_review'].includes(r.status));

  const newCos       = (cos || []).filter((c: any) => c.createdAt && c.createdAt >= weekAgo).slice(0, 3);
  const pendingCos   = (cos || []).filter((c: any) => ['draft', 'submitted', 'under_review', 'pending_approval'].includes(c.status));

  const sentTransmittals = (transmittals || []).filter(
    (t: any) => t.sentDate && t.sentDate >= weekAgo
  ).slice(0, 3);

  const criticalRisks = (risks || []).filter(isCriticalOpenRisk).slice(0, 2);

  const upcomingEvents = (events || []).slice(0, 5);

  // Provenance is the rows THIS snapshot actually put in front of the model —
  // exactly the slices above, not the whole register. Deduped by canonical
  // identity so a task that is both in progress and overdue is one source.
  const sources: WeeklyReportSource[] = [];
  const seenSources = new Set<string>();
  const addSource = (sourceType: WeeklyReportSource['sourceType'], id: unknown, label: unknown) => {
    const sourceId = String(id ?? '').trim();
    if (!sourceId) return;
    const key = `${sourceType}:${sourceId}`;
    if (seenSources.has(key)) return;
    seenSources.add(key);
    sources.push({
      sourceType,
      sourceId,
      label: String(label ?? '').replace(/\s+/gu, ' ').trim().slice(0, 200),
    });
  };
  for (const t of completedThisWeek) addSource('task', t.id, t.title);
  for (const t of inProgress) addSource('task', t.id, t.title);
  for (const t of overdue) addSource('task', t.id, t.title);
  for (const r of newRfis) addSource('rfi', r.id, r.subject || r.rfiNo);
  for (const r of answeredRfis) addSource('rfi', r.id, r.subject || r.rfiNo);
  for (const c of newCos) addSource('change_order', c.id, c.title || c.coNumber);
  for (const t of sentTransmittals) addSource('transmittal', t.id, t.title || t.refNo);
  for (const r of criticalRisks) addSource('risk', r.id, r.title || r.description);
  for (const e of upcomingEvents) addSource('event', e.id, e.title);
  for (const decision of decisions.rows) addSource('note', decision.id, decision.title);

  return {
    completedThisWeek: completedThisWeek.map((t: any) => t.title),
    inProgress:        inProgress.map((t: any) => ({ title: t.title, priority: t.priority })),
    overdue:           overdue.map((t: any) => ({ title: t.title, daysOverdue: Math.floor((now - t.dueDate) / 86400000) })),
    newRfis:           newRfis.map((r: any) => r.subject || r.rfiNo),
    answeredRfis:      answeredRfis.map((r: any) => r.subject || r.rfiNo),
    openRfis:          openRfis.length,
    newCos:            newCos.map((c: any) => ({ title: c.title || c.coNumber, cost: c.costImpact })),
    pendingCos:        pendingCos.length,
    sentTransmittals:  sentTransmittals.map((t: any) => t.title || t.refNo),
    criticalRisks:     criticalRisks.map((r: any) => r.title || r.description),
    upcomingEvents:    upcomingEvents.map((e: any) => ({ title: e.title, date: e.startDate ? formatDate(e.startDate) : '?' })),
    recordedDecisions: decisions.rows,
    decisionsState:    decisions.state,
    decisionsError:    decisions.error ?? '',
    sourceReadFailures,
    sources,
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

  // A failed register read is disclosed and must never be narrated as "empty".
  if (snap.sourceReadFailures.length > 0) {
    const sources = snap.sourceReadFailures
      .map((failure) => weeklySourceLabel(failure.source, lang))
      .join(', ');
    lines.push(
      `SOURCE READ FAILURES: ${sources} could not be read (${snap.sourceReadFailures
        .map((failure) => failure.message)
        .join('; ')}). Do NOT state or imply those registers are empty; say the report could not verify them.`
    );
    lines.push('');
  }

  // RECORDED DECISIONS are facts the project already holds, read from the live
  // note table. A failed read says so and forbids an absence claim; an empty
  // read says the record is empty rather than "nothing was decided".
  if (snap.decisionsState === 'failed') {
    lines.push(
      `RECORDED DECISIONS: could not be read (${snap.decisionsError || 'unknown error'}). Do NOT state or imply that no decision exists.`
    );
  } else if (snap.recordedDecisions.length === 0) {
    lines.push(
      'RECORDED DECISIONS: no project note carries the decision marker. This is not proof that no decision was made.'
    );
  } else {
    lines.push(
      'RECORDED DECISIONS (saved project notes — decisions already recorded, NOT formal approvals; quote them accurately; do not invent an approver or a date):'
    );
    for (const decision of snap.recordedDecisions) {
      lines.push(`- "${decision.title}"${decision.excerpt ? ` — ${decision.excerpt}` : ''}`);
    }
  }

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
  const generatedAt = Date.now();

  return {
    language,
    projectId,
    projectName,
    periodStart:  weekAgo.toISOString().slice(0, 10),
    periodEnd:    now.toISOString().slice(0, 10),
    sections:     parseMarkdownSections(raw),
    // Carried from the live read, NOT parsed out of the model's prose: the
    // report names the decision it actually holds, with its durable row id.
    recordedDecisions: snap.recordedDecisions,
    decisionsState:    snap.decisionsState,
    ...(snap.decisionsError ? { decisionsError: snap.decisionsError } : {}),
    sourceReadFailures: snap.sourceReadFailures,
    sources: [
      { sourceType: 'project', sourceId: projectId, label: projectName },
      ...snap.sources,
    ],
    generatedAt,
    rawMarkdown:  raw,
  };
}
