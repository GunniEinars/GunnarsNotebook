/**
 * ONE ATLAS Increment 1C — the review-mode gather.
 *
 * This is an EXTENSION of the existing `get_project_overview` read, never a
 * parallel collector:
 *
 *   • the project roll-up and the 1B briefing are gathered exactly as before;
 *   • the recorded meeting actions are reconciled against THIS project's tasks
 *     by the pure `review.ts` module;
 *   • the bounded evidence bundle comes from the ONE `buildEvidenceBundle`
 *     (`EVIDENCE_PROFILES.project_brief`), which is already project-scoped,
 *     failure-tolerant, budget-bounded and provenance-carrying.
 *
 * Everything here is read-only. A failed source is an explicit `failed` status
 * with its reason; nothing degrades into an empty register. No model is called.
 */

import { cloudAvailable } from '../aiRouting';
import { buildEvidenceBundle } from '../evidence';
import { dt } from '../deterministicText';
import { ipc } from '../ipc';
import { tauriAdapter } from '../tauriAdapter';
import { reconcileMeetingActions, type ReconciliationResult } from './review';
import { claimsPhysicalExecutionStarted, mentionsPhysicalWork } from './physicalWork';
import { isOpenTask, isOverdueTask } from '../taskStatus';
import type {
  OverviewMeetingMinutes,
  OverviewTask,
  ProjectReview,
  ReviewEvidenceSelection,
  ReviewReconciliationScope,
  SourceFreshnessAssessment,
} from './types';
import type { AtlasActionProposal } from '../bindings';
import type { OutputLanguage } from '../outputLanguage';

/**
 * Evidence budget for a review.
 *
 * MEASURED, not guessed: the review interpretation prompt is the Atlas identity
 * + a bounded rules block (~3.1k chars), this bundle, and a facts digest. At
 * 5,000 characters the whole packet is ≈11k characters ≈2.8k tokens — well
 * inside every configured cloud model's input window, and still small enough
 * that one bundle cannot smuggle a register dump into the prompt. The artifact
 * budget (9,000) is deliberately NOT used: a review of meetings and tasks is
 * narrower than authoring a document from every register.
 *
 * Local turns never send this bundle anywhere (the interpretation is
 * cloud-only), so the local figure exists only to keep the collector work
 * proportionate when the operator is offline.
 */
export const REVIEW_EVIDENCE_BUDGET_CHARS = 5000;
export const REVIEW_EVIDENCE_BUDGET_LOCAL_CHARS = 1800;
/** Bounded deterministic fact digest handed to an authorised interpretation. */
export const REVIEW_FACTS_DIGEST_CHARS = 2400;

export interface GatherProjectReviewInput {
  projectId: string;
  projectName: string;
  tasks: OverviewTask[];
  meetingMinutes: OverviewMeetingMinutes[];
  minutesFailed: boolean;
  minutesError?: string;
  /** The operator's own instruction (used only to rank evidence). */
  requestText: string;
  now: number;
  /** The runtime this evidence may be sent to; `local` never leaves the app. */
  runtime: 'cloud' | 'local';
  /** Reply language for application-authored labels and uncertainty wording. */
  language?: OutputLanguage;
  /**
   * A broad project ANALYSIS: read every linked Notebook (bounded), use the
   * document-led profile and a larger evidence budget. A review keeps its
   * existing profile and 5,000-character budget exactly.
   */
  analysis?: boolean;
}

function shortError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return Array.from(message).slice(0, 240).join('');
}

async function readMeetingProposals(projectId: string): Promise<{
  proposals: AtlasActionProposal[];
  failed: boolean;
  error?: string;
}> {
  try {
    const rows = await ipc.atlasProposal.list(projectId, undefined, 200, 'meeting');
    if (!Array.isArray(rows)) {
      return { proposals: [], failed: true, error: 'the command did not return a list' };
    }
    return { proposals: rows as AtlasActionProposal[], failed: false };
  } catch (error) {
    return { proposals: [], failed: true, error: shortError(error) };
  }
}

function evidenceSelectionOf(bundle: {
  manifest: Array<{ sourceId: string }>;
  sections: Array<{ key: string; title: string; lines: string[] }>;
  diagnostics: {
    budgetChars: number;
    usedChars: number;
    selectedTotal: number;
    omittedTypes: string[];
    truncatedSections: string[];
    unavailable: string[];
  };
}, profile: 'project_brief' | 'project_analysis', notebooks: Array<{ id: string; name: string; documentCount: number }>): ReviewEvidenceSelection {
  const sourceIds: string[] = [];
  for (const entry of bundle.manifest) {
    if (entry.sourceId && !sourceIds.includes(entry.sourceId)) sourceIds.push(entry.sourceId);
  }
  return {
    profile,
    budgetChars: bundle.diagnostics.budgetChars,
    usedChars: bundle.diagnostics.usedChars,
    selectedTotal: bundle.diagnostics.selectedTotal,
    sourceIds,
    sections: bundle.sections.map((section) => ({
      key: String(section.key),
      title: section.title,
      rows: section.lines.length,
    })),
    omittedTypes: [...bundle.diagnostics.omittedTypes],
    truncatedSections: [...bundle.diagnostics.truncatedSections],
    unavailable: [...bundle.diagnostics.unavailable],
    notebooks,
  };
}

/**
 * Every Notebook linked to THIS project, with its document count. This is a
 * coverage fact, not evidence: it lets the answer say which folders were
 * discovered and ensures a folder with no readable excerpt is distinguishable
 * from a folder that does not exist.
 */
async function readLinkedNotebookCoverage(
  projectId: string
): Promise<Array<{ id: string; name: string; documentCount: number }>> {
  try {
    const linked = await tauriAdapter.invoke<any[]>('project_get_linked_knowledge_bases', {
      id: projectId,
    });
    if (!Array.isArray(linked)) return [];
    const out: Array<{ id: string; name: string; documentCount: number }> = [];
    for (const kb of linked) {
      const id = String(kb?.id ?? kb?.knowledgeBaseId ?? kb?.knowledge_base_id ?? '').trim();
      if (!id) continue;
      const name = String(kb?.name ?? kb?.title ?? id).trim();
      let documentCount = 0;
      try {
        const docs = await tauriAdapter.invoke<any[]>('knowledgebase_list_documents', { id });
        documentCount = Array.isArray(docs) ? docs.length : 0;
      } catch {
        documentCount = -1; // a failed read is UNKNOWN, never zero
      }
      out.push({ id, name, documentCount });
    }
    return out;
  } catch {
    return [];
  }
}

export interface ProjectReviewBundle {
  review: ProjectReview;
  /** The rendered evidence text, bounded by the budget above. Empty when unread. */
  evidenceText: string;
  /** The deterministic facts digest for an authorised interpretation. */
  factsDigest: string;
  /** The citation vocabulary: exactly the sources the evidence text contains. */
  sources: Array<{ id: string; type: string; label: string }>;
  notebooks: Array<{ id: string; name: string; documentCount: number }>;
  /**
   * ONE real, readable document per linked Notebook. Application-selected
   * coverage: it lets the answer prove every folder was opened without asking
   * the model to choose one document from each folder.
   */
  coverageSources: Array<{
    id: string;
    type: 'document';
    label: string;
    notebookId: string;
    notebookName: string;
    excerpt: string;
    /** True when the document's own text/name names this project. */
    projectSpecific?: boolean;
  }>;
  /**
   * The newest meeting DOCUMENT in the linked Notebooks. The meeting REGISTER
   * can lag behind the document library; the analysis must state both dates and
   * never call the register's newest row the project's newest meeting when a
   * newer document exists.
   */
  latestMeetingDocument?: {
    id: string;
    label: string;
    notebookName: string;
    dateIso: string;
    excerpt: string;
  };
  /** All dated meeting documents found in the linked Notebooks. */
  meetingDocuments: Array<{
    id: string;
    label: string;
    notebookName: string;
    dateIso: string;
  }>;
  /** Meeting documents whose date has no matching meeting-register row. */
  meetingDocumentsNotInRegister: Array<{
    id: string;
    label: string;
    notebookName: string;
    dateIso: string;
  }>;
  /** The register's own newest meeting date, for the same comparison. */
  newestRegisterMeetingDateIso?: string;
  /** The exact reconciliation scope (meetings + totals). */
  reconciliationScope: ReviewReconciliationScope;
  /** Application-computed drawing/revision freshness (analysis only). */
  sourceFreshness?: SourceFreshnessAssessment;
  /** A complete app-authored summary used when the model overstates. */
  deterministicSummary: string;
  /** App-authored next-step fallback suggestions. */
  deterministicPriorities: string[];
}

/**
 * ONE real, readable document per linked Notebook, chosen by the APPLICATION.
 *
 * The model may legitimately cite only the documents that answer its findings;
 * this block exists so the answer can still prove that every linked folder was
 * opened. It reads a bounded shortlist and never invents a document.
 *
 * The shortlist is ordered by the DOCUMENT'S OWN DATE when its name carries one
 * (`...-20261103...`), not only by when its row was last touched. The live G9
 * folder held meeting minutes 005/006/007 (through 2026-11-03) while the meeting
 * REGISTER stopped at 004 (2026-10-13); ordering by row update time picked an
 * older special meeting and the answer repeated the register's stale date.
 */
export function isoDateFromDocumentName(name: string): string | null {
  const compact = name.match(/(?:^|\D)(20\d{2})(\d{2})(\d{2})(?:\D|$)/);
  if (compact) {
    const iso = `${compact[1]}-${compact[2]}-${compact[3]}`;
    const parsed = new Date(`${iso}T12:00:00Z`);
    if (Number.isFinite(parsed.getTime())) return iso;
  }
  const dashed = name.match(/(?:^|\D)(20\d{2})[-_. ](\d{1,2})[-_. ](\d{1,2})(?:\D|$)/);
  if (dashed) {
    const iso = `${dashed[1]}-${dashed[2].padStart(2, '0')}-${dashed[3].padStart(2, '0')}`;
    const parsed = new Date(`${iso}T12:00:00Z`);
    if (Number.isFinite(parsed.getTime())) return iso;
  }
  return null;
}

const MEETING_DOCUMENT_NAME = /fundarger|h[öo]nnunarfund|fundur|minute|meeting/i;
/**
 * The DESIGN-meeting series. A special meeting ("Sérfundur ...") is a real
 * meeting but not a row in the design-meeting register series; counting every
 * special meeting as a missing register row would inflate the gap. The
 * not-in-register list is about the numbered design meetings.
 */
const DESIGN_MEETING_DOCUMENT_NAME = /fundarger|h[öo]nnunarfund/i;
/**
 * A drawing-like source. These are read as part of the freshness assessment so
 * the answer can state which wall/revision naming the readable drawings carry.
 * A drawing that only exists as an unreadable image is not fabricated into one.
 */
const DRAWING_DOCUMENT_NAME =
  /(?:teikning|grunnmynd|floorplan|wall\s+removal|vegg|opn|rif|niðurrif|nidurrif|drawing|snið|kort|\bplan\b)/iu;

function projectNameTokens(projectName: string): string[] {
  return projectName
    .split(/[^\p{L}\p{N}]+/u)
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token.length >= 2);
}

function mentionsProject(text: string, tokens: string[]): boolean {
  if (!text || tokens.length === 0) return false;
  const lower = text.toLowerCase();
  return tokens.some((token) => {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu').test(lower);
  });
}

async function readNotebookCoverageSources(
  notebooks: Array<{ id: string; name: string; documentCount: number }>,
  projectName: string
): Promise<{
  coverageSources: ProjectReviewBundle['coverageSources'];
  drawingSources: Array<{
    id: string;
    label: string;
    notebookName: string;
    dateIso: string | null;
    updated: number;
    text: string;
  }>;
  latestMeetingDocument?: ProjectReviewBundle['latestMeetingDocument'];
  meetingDocuments: ProjectReviewBundle['meetingDocuments'];
}> {
  const out: ProjectReviewBundle['coverageSources'] = [];
  const drawingSources: Array<{
    id: string;
    label: string;
    notebookName: string;
    dateIso: string | null;
    updated: number;
    text: string;
  }> = [];
  const meetingDocuments: ProjectReviewBundle['meetingDocuments'] = [];
  const projectTokens = projectNameTokens(projectName);
  let latestMeeting: ProjectReviewBundle['latestMeetingDocument'] | undefined;
  let latestMeetingMs = -Infinity;
  let latestMeetingFromName = false;
  const seenDrawing = new Set<string>();
  let drawingReads = 0;
  for (const notebook of notebooks) {
    let docs: any[] = [];
    try {
      const rows = await tauriAdapter.invoke<any[]>('knowledgebase_list_documents', {
        id: notebook.id,
      });
      if (Array.isArray(rows)) docs = rows;
    } catch {
      continue;
    }
    const withDate = docs.map((doc) => ({
      doc,
      dateIso: isoDateFromDocumentName(String(doc?.name ?? '')),
      updated: Number(doc?.updatedAt ?? doc?.updated_at ?? doc?.createdAt ?? doc?.created_at ?? 0),
    }));
    // EVERY dated meeting document, before the one-document-per-folder
    // shortlist. The answer must be able to say exactly which minutes are not
    // in the register instead of guessing "four ... (005, 006, 007)".
    for (const entry of withDate) {
      const label = String(entry.doc?.name ?? '').trim();
      const id = String(entry.doc?.id ?? '').trim();
      if (!id || !label || !DESIGN_MEETING_DOCUMENT_NAME.test(label)) continue;
      const dateIso = entry.dateIso;
      if (!dateIso) continue;
      if (meetingDocuments.some((doc) => doc.id === id)) continue;
      meetingDocuments.push({ id, label, notebookName: notebook.name, dateIso });
    }
    const ordered = [...withDate].sort((a, b) => {
      if (a.dateIso && b.dateIso) return b.dateIso.localeCompare(a.dateIso);
      if (a.dateIso !== b.dateIso) return a.dateIso ? -1 : 1;
      return b.updated - a.updated;
    });
    let coverageAdded = false;
    for (const entry of ordered) {
      const doc = entry.doc;
      const id = String(doc?.id ?? '').trim();
      const label = String(doc?.name ?? '').trim();
      if (!id || !label) continue;
      const isDrawing = DRAWING_DOCUMENT_NAME.test(label);
      const isMeeting = MEETING_DOCUMENT_NAME.test(label);
      // Read text for the folder's coverage document, a drawing (freshness
      // assessment), or a meeting document (newest-meeting comparison). A
      // wholly unreadable file stays name-only, never fabricated.
      const needText = !coverageAdded || (isDrawing && drawingReads < 10) || isMeeting;
      let text = String(doc?.content ?? '').trim();
      if (!text && needText) {
        try {
          const full = await tauriAdapter.invoke<any>('knowledgebase_get_document_content', {
            docId: id,
          });
          text = String(full?.content ?? '').trim();
        } catch {
          try {
            const full = await tauriAdapter.invoke<any>('knowledgebase_get_document_content', {
              doc_id: id,
            });
            text = String(full?.content ?? '').trim();
          } catch {
            // A genuinely unreadable document is skipped, never fabricated.
          }
        }
      }
      if (!text) continue;
      const projectSpecific = mentionsProject(`${label} ${text}`, projectTokens);
      // A drawing/naming source must be THIS project's material. A generic
      // reference pack ("Reglur og upplýsingar") also contains words like
      // "veggur" and "niðurrif"; treating those as the project's drawings made
      // the freshness comparison read the guidance pack as current naming.
      if (isDrawing && projectSpecific && !seenDrawing.has(id) && drawingReads < 10) {
        seenDrawing.add(id);
        drawingReads += 1;
        drawingSources.push({
          id,
          label,
          notebookName: notebook.name,
          dateIso: entry.dateIso,
          updated: entry.updated,
          text: text.slice(0, 4000),
        });
      }
      if (!coverageAdded) {
        out.push({
          id,
          type: 'document',
          label,
          notebookId: notebook.id,
          notebookName: notebook.name,
          excerpt: text.slice(0, 300),
          projectSpecific,
        });
        coverageAdded = true;
      }
      // The newest MEETING document, whatever folder it lives in. A meeting
      // document without a date in its name falls back to its row update time
      // only when it is the only candidate; a named date always wins.
      if (isMeeting) {
        const named = Boolean(entry.dateIso);
        const when = named
          ? new Date(`${entry.dateIso}T12:00:00Z`).getTime()
          : entry.updated;
        // A meeting document whose NAME carries a date always beats an undated
        // document's row-update time. The live G9 copy had an undated Securitas
        // minutes row ingested on 2026-11-09, which is later than the real
        // meeting 007 (2026-11-03); using the ingest time made the answer call
        // the undated row the newest meeting.
        const shouldReplace = named
          ? when > latestMeetingMs || !latestMeetingFromName
          : !latestMeetingFromName && when > latestMeetingMs;
        if (Number.isFinite(when) && shouldReplace) {
          latestMeetingMs = when;
          latestMeetingFromName = named;
          latestMeeting = {
            id,
            label,
            notebookName: notebook.name,
            dateIso:
              entry.dateIso ?? new Date(entry.updated || Date.now()).toISOString().slice(0, 10),
            excerpt: text.slice(0, 1200),
          };
        }
      }
    }
  }
  return { coverageSources: out, drawingSources, latestMeetingDocument: latestMeeting, meetingDocuments };
}

function joinBounded(lines: string[], maxChars: number): string {
  const out: string[] = [];
  let used = 0;
  for (const line of lines) {
    const cost = line.length + 1;
    if (used + cost > maxChars) {
      out.push('… (bounded)');
      break;
    }
    out.push(line);
    used += cost;
  }
  return out.join('\n');
}

function actionLine(item: ProjectReview['items'][number]): string {
  const ref = item.itemNo ? `item ${item.itemNo}` : item.itemRef || 'item';
  const owner = item.owner ? ` — owner ${item.owner}` : '';
  const due = item.requiredDate ? ` — required ${item.requiredDate}` : ' — no required date';
  return `- [${item.classification}] ${item.meetingLabel} ${ref}: ${item.text}${owner}${due} (ID: ${item.meetingId})`;
}

/**
 * The deterministic facts the interpretation is allowed to build on. It carries
 * ids so the model can cite, and it is bounded so a large project cannot turn
 * the prompt into a register dump.
 */
export function buildReviewFactsDigest(
  review: ProjectReview,
  projectName: string,
  scope?: ReviewReconciliationScope
): string {
  const lines: string[] = [
    `Project: ${projectName}`,
    `Recorded action items examined: ${review.totals.recorded} (${review.meetingsConsidered} meeting record(s)).`,
    `Represented by a task: ${review.totals.represented}.`,
    `Potentially unrepresented (candidates, not proof): ${review.totals.unrepresented}.`,
    `Uncertain: ${review.totals.uncertain}. Not an action: ${review.totals.notAction}.`,
    scope
      ? `Reconciliation scope: ALL ${scope.meetingsConsidered} register meeting(s)${
          scope.meetingDates.length ? ` (${scope.meetingDates.join(', ')})` : ''
        }. These totals are NOT one meeting's totals.`
      : '',
  ].filter(Boolean);
  const candidates = review.items.filter((item) => item.classification === 'unrepresented_candidate');
  if (candidates.length > 0) {
    lines.push('Potentially unrepresented actions (application-computed candidates):');
    for (const item of candidates) lines.push(actionLine(item));
  }
  const represented = review.items.filter((item) => item.classification === 'represented');
  if (represented.length > 0) {
    lines.push('Actions already represented by a task:');
    for (const item of represented) {
      const match = item.representedBy;
      lines.push(
        `- ${item.meetingLabel} ${item.itemNo ? `item ${item.itemNo}` : 'item'}: ${item.text} — task "${match?.taskTitle ?? ''}" [${match?.taskStatus ?? ''}] (task ID: ${match?.taskId ?? ''}; basis ${match?.basis ?? ''})`
      );
    }
  }
  if (review.attention.length > 0) {
    lines.push('Attention items computed by the application:');
    for (const item of review.attention) lines.push(`- ${item.label}`);
  }
  if (review.unknowns.length > 0) {
    lines.push('Source limitations (UNKNOWN, never empty):');
    for (const unknown of review.unknowns) lines.push(`- ${unknown}`);
  }
  return joinBounded(lines, REVIEW_FACTS_DIGEST_CHARS);
}

const MONTH_INDEX: Record<string, number> = {
  jan: 1,
  janúar: 1,
  januar: 1,
  feb: 2,
  febrúar: 2,
  februar: 2,
  mar: 3,
  mars: 3,
  apr: 4,
  apríl: 4,
  april: 4,
  may: 5,
  maí: 5,
  mai: 5,
  jun: 6,
  júní: 6,
  juni: 6,
  jul: 7,
  júlí: 7,
  juli: 7,
  aug: 8,
  ágúst: 8,
  agust: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  okt: 10,
  október: 10,
  oktober: 10,
  nov: 11,
  nóvember: 11,
  november: 11,
  dec: 12,
  des: 12,
  desember: 12,
};

function isoDateOfMs(ms: number): string | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

/** An explicit approval date stated inside a drawing, e.g. "Samþykkt … 25 JAN. 2022". */
export function explicitApprovalDateIn(text: string): string | null {
  const match = String(text ?? '').match(
    /(?:samþykkt|sambykkt|approved)\D{0,60}(\d{1,2})[.\s]+([\p{L}]{2,12})[.\s]+(20\d{2})/iu
  );
  if (!match) return null;
  const day = Number(match[1]);
  const monthToken = match[2].toLowerCase().replace(/[.\s]/g, '');
  const month = MONTH_INDEX[monthToken] ?? MONTH_INDEX[monthToken.slice(0, 3)];
  const year = Number(match[3]);
  if (!month || day < 1 || day > 31) return null;
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const parsed = new Date(`${iso}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) ? iso : null;
}

function daysBetween(fromIso: string, toIso: string): number {
  const from = new Date(`${fromIso}T12:00:00Z`).getTime();
  const to = new Date(`${toIso}T12:00:00Z`).getTime();
  return Number.isFinite(from) && Number.isFinite(to)
    ? Math.round((to - from) / 86_400_000)
    : Number.POSITIVE_INFINITY;
}

function revisionTokensIn(text: string): string[] {
  const out = new Set<string>();
  for (const match of String(text ?? '').matchAll(/(?<![\p{L}\p{N}])(V0?\d{1,2})(?![\p{L}\p{N}])/giu)) {
    out.add(match[1].toUpperCase());
  }
  return [...out];
}

function gridTokensIn(text: string): string[] {
  const out = new Set<string>();
  for (const match of String(text ?? '').matchAll(
    /(?<![\p{L}\p{N}])(G\d{1,2}[a-z]?|Y\d{1,2})(?![\p{L}\p{N}])/giu
  )) {
    out.add(match[1].toUpperCase());
  }
  return [...out];
}

function phaseTokensIn(text: string): string[] {
  const out = new Set<string>();
  for (const match of String(text ?? '').matchAll(/(?:fasi|phase)\s*(\d)/giu)) {
    out.add(`${match[0].toLowerCase().startsWith('fasi') ? 'Fasi' : 'Phase'} ${match[1]}`);
  }
  return [...out];
}

/**
 * A REVISION token is the zero-padded form (`V01`, `V02`, `V03`). A bare
 * `V5` in this project's drawing is a WALL name, not revision 5 — conflating
 * them made a wall label look like a newer revision.
 */
function isRevisionToken(token: string): boolean {
  return /^V0\d{1,2}$/i.test(token);
}

function revisionNumber(token: string): number {
  const match = token.match(/^V0(\d{1,2})$/i);
  return match ? Number(match[1]) : 0;
}

function clipChars(value: string, max: number): string {
  const chars = Array.from(String(value ?? '').replace(/\s+/gu, ' ').trim());
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max).join('')}…`;
}

/**
 * Compare the drawing/revision naming the readable sources carry with the newest
 * source date. This is a COVERAGE finding, not a model claim: it lets the
 * analysis say "the records use older names and current design status cannot be
 * fully verified" instead of presenting an old drawing as current truth.
 */
export function assessSourceFreshness(input: {
  language: OutputLanguage;
  drawingSources: Array<{
    id: string;
    label: string;
    notebookName: string;
    dateIso: string | null;
    updated: number;
    text: string;
  }>;
  coverageSources: ProjectReviewBundle['coverageSources'];
  latestMeetingDocument?: ProjectReviewBundle['latestMeetingDocument'];
  newestRegisterMeetingDateIso?: string;
  tasks: OverviewTask[];
}): SourceFreshnessAssessment | undefined {
  const drawings = input.drawingSources ?? [];
  const coverage = input.coverageSources ?? [];
  if (drawings.length === 0 && coverage.length === 0 && !input.latestMeetingDocument) return undefined;

  const newestCandidates: Array<{ date: string; label: string }> = [];
  for (const drawing of drawings) {
    const date = drawing.dateIso ?? isoDateOfMs(drawing.updated);
    if (date) newestCandidates.push({ date, label: `${drawing.label} — ${drawing.notebookName}` });
  }
  for (const source of coverage) {
    const date = isoDateFromDocumentName(source.label);
    if (date) newestCandidates.push({ date, label: `${source.label} — ${source.notebookName}` });
  }
  if (input.latestMeetingDocument?.dateIso) {
    newestCandidates.push({
      date: input.latestMeetingDocument.dateIso,
      label: `${input.latestMeetingDocument.label} — ${input.latestMeetingDocument.notebookName}`,
    });
  }
  if (input.newestRegisterMeetingDateIso) {
    newestCandidates.push({
      date: input.newestRegisterMeetingDateIso,
      label: 'meeting register',
    });
  }
  for (const task of input.tasks ?? []) {
    const date = isoDateOfMs(Number(task.updatedAt ?? 0));
    if (date) newestCandidates.push({ date, label: 'task register' });
  }
  newestCandidates.sort((a, b) => b.date.localeCompare(a.date));
  const newestSourceDate = newestCandidates[0]?.date ?? null;
  const newestSourceLabel = newestCandidates[0]?.label ?? null;

  type WallSource = {
    id: string;
    label: string;
    notebookName: string;
    date: string;
    tokens: string[];
  };
  const wallSources: WallSource[] = [];
  for (const drawing of drawings) {
    const tokens = revisionTokensIn(drawing.text);
    // A source names a wall/revision only when it carries an actual revision
    // token. The word "veggur" alone (e.g. "Veggur rifin") is not a naming
    // source; treating it as one made a 2026 phase drawing look like it carried
    // the current wall naming.
    if (tokens.length === 0) continue;
    const approval = explicitApprovalDateIn(drawing.text);
    const date = approval ?? drawing.dateIso ?? isoDateOfMs(drawing.updated);
    if (!date) continue;
    wallSources.push({
      id: drawing.id,
      label: drawing.label,
      notebookName: drawing.notebookName,
      date,
      tokens,
    });
  }
  wallSources.sort((a, b) => b.date.localeCompare(a.date));
  const newestWall = wallSources[0];

  const namingTokens = new Set<string>();
  const gridTokens = new Set<string>();
  const phaseTokens = new Set<string>();
  for (const drawing of drawings) {
    for (const token of revisionTokensIn(drawing.text)) namingTokens.add(token);
    for (const token of gridTokensIn(drawing.text)) gridTokens.add(token);
    for (const token of phaseTokensIn(drawing.text)) phaseTokens.add(token);
  }
  // Compare against the OLDEST source that actually carries REVISION tokens,
  // not merely the oldest source: the G9 "holes" floorplan carries only the
  // wall name V5, and using it as the baseline made the ordinary V01/V02/V03
  // look like newer revisions.
  const revisionWallSources = wallSources.filter((source) =>
    source.tokens.some((token) => isRevisionToken(token))
  );
  const oldestRevisionWall = revisionWallSources[revisionWallSources.length - 1];
  const baselineRevisionTokens = new Set(
    (oldestRevisionWall?.tokens ?? []).filter((token) => isRevisionToken(token))
  );
  const baselineMax = Math.max(0, ...[...baselineRevisionTokens].map(revisionNumber));
  const allRevisionTokens = new Set(
    [...namingTokens].filter((token) => isRevisionToken(token))
  );
  const newerRevisionTokens = [...allRevisionTokens].filter(
    (token) => !baselineRevisionTokens.has(token) && revisionNumber(token) > baselineMax
  );
  const sixOpenings = drawings.some((drawing) =>
    /(?:sex|six)\s+(?:op|openings?)/iu.test(drawing.text)
  );
  if (sixOpenings && !newerRevisionTokens.includes('sex op')) newerRevisionTokens.push('sex op');
  for (const drawing of drawings) {
    for (const token of gridTokensIn(drawing.text)) {
      if (/^Y\d{1,2}$/i.test(token) && !newerRevisionTokens.includes(token)) {
        newerRevisionTokens.push(token);
      }
    }
  }
  const newerRevisionPresent = newerRevisionTokens.length > 0;
  const tokenList = [
    ...[...namingTokens].sort((a, b) => revisionNumber(a) - revisionNumber(b)),
    ...[...gridTokens].sort(),
    ...[...phaseTokens].sort(),
  ];

  const allTexts = [
    ...drawings.map((drawing) => drawing.text),
    ...coverage.map((source) => source.excerpt),
    input.latestMeetingDocument?.excerpt ?? '',
  ].filter(Boolean);
  const taskText = (input.tasks ?? [])
    .map((task) => `${task.title ?? ''} ${task.tags?.join(' ') ?? ''}`)
    .join(' ');
  const physicalWorkMentioned = mentionsPhysicalWork(`${taskText} ${allTexts.join(' ')}`);
  const physicalExecutionConfirmed = allTexts.some((text) => claimsPhysicalExecutionStarted(text));

  const gapDays =
    newestSourceDate && newestWall?.date ? daysBetween(newestWall.date, newestSourceDate) : null;
  // A newer revision marker is NOT current truth on its own: the app has not
  // established that it is approved. It is reported, and the baseline stays
  // unverified until a person confirms it.
  const currentDesignBaselineVerified =
    Boolean(newestWall) && gapDays !== null && gapDays <= 180 && !newerRevisionPresent;
  const is = input.language === 'is';
  const tokensText = tokenList.length ? tokenList.join(', ') : is ? 'engar' : 'none';
  const reasonIs = !newestWall
    ? 'Engin lesanleg heimild í völdum gögnum ber veggja- eða opnanafngiftir, svo ekki er hægt að staðfesta núverandi hönnunargrunn.'
    : gapDays !== null && gapDays > 180
      ? `Nýjasta lesna heimild er ${newestSourceDate ?? 'óþekkt'} en nýjasta heimild með veggja-/opnanafngiftum er ${newestWall.date} (${tokensText}). Nýrri samþykkt teikning fannst ekki í lesnum heimildum, svo hönnunarstaðan er ekki staðfest.`
      : newerRevisionPresent
        ? `Nýrri nafngift/útgáfa fannst (${newerRevisionTokens.join(', ')}); staðfesta þarf að hún sé samþykkt og gildi.`
        : `Nýjasta heimild með veggja-/opnanafngiftum er ${newestWall.date} (${tokensText}); engin vísbending er um að heitið sé úrelt.`;
  const reasonEn = !newestWall
    ? 'No readable source in the selected evidence carries wall/opening naming, so the current design baseline cannot be verified.'
    : gapDays !== null && gapDays > 180
      ? `The newest read source is ${newestSourceDate ?? 'unknown'} while the newest source with wall/opening naming is ${newestWall.date} (${tokensText}). No newer approved drawing was found in the read sources, so the design status is unconfirmed.`
      : newerRevisionPresent
        ? `A newer naming/revision marker was found (${newerRevisionTokens.join(', ')}); its approval and applicability still need confirmation.`
        : `The newest source with wall/opening naming is ${newestWall.date} (${tokensText}); nothing indicates the naming is outdated.`;

  const sources = wallSources.slice(0, 6).map((source) => ({
    id: source.id,
    type: 'document',
    label: `${source.label} — ${source.notebookName}`,
  }));
  if (newestWall && !sources.some((source) => source.id === newestWall.id)) {
    sources.unshift({
      id: newestWall.id,
      type: 'document',
      label: `${newestWall.label} — ${newestWall.notebookName}`,
    });
  }

  return {
    newestSourceDate,
    newestSourceLabel,
    newestWallNamingDate: newestWall?.date ?? null,
    newestWallNamingSourceLabel: newestWall
      ? `${newestWall.label} — ${newestWall.notebookName}`
      : null,
    wallNamingApprovalDate: newestWall ? explicitApprovalDateIn(drawings.find((d) => d.id === newestWall.id)?.text ?? '') : null,
    namingTokens: tokenList,
    newerRevisionPresent,
    newerRevisionTokens,
    currentDesignBaselineVerified,
    physicalWorkMentioned,
    physicalExecutionConfirmed,
    reasonIs,
    reasonEn,
    sources,
  };
}

/** App-authored summary used when a model summary overstates or is withheld. */
export function buildDeterministicAnalysisSummary(input: {
  projectName: string;
  tasks: OverviewTask[];
  reconciliationScope: ReviewReconciliationScope;
  sourceFreshness?: SourceFreshnessAssessment;
  latestMeetingDocument?: ProjectReviewBundle['latestMeetingDocument'];
  newestRegisterMeetingDateIso?: string;
  meetingDocumentsNotInRegister: ProjectReviewBundle['meetingDocumentsNotInRegister'];
  language: OutputLanguage;
  now: number;
}): string {
  const is = input.language === 'is';
  const openTasks = (input.tasks ?? []).filter((task) => isOpenTask(task));
  const overdueTasks = (input.tasks ?? []).filter((task) => isOverdueTask(task, input.now));
  const scope = input.reconciliationScope;
  const fresh = input.sourceFreshness;
  const parts: string[] = [];
  if (is) {
    parts.push(`Samantekt: ${input.projectName}.`);
    parts.push(
      `Verkefnaskráin hefur ${openTasks.length} opna verkþætti${
        overdueTasks.length ? ` og ${overdueTasks.length} á liðnum tíma` : ''
      }.`
    );
    if (fresh?.physicalWorkMentioned && !fresh.physicalExecutionConfirmed) {
      parts.push(
        'Verkþættir um niðurrif/framkvæmd eru í vinnslu í skránni, en engin lesin heimild staðfestir að líkamleg framkvæmd á staðnum sé hafin.'
      );
    }
    parts.push(
      `Fundaskráin hefur ${scope.meetingsConsidered} fundargerð(ir)${
        scope.meetingDates.length ? ` (${scope.meetingDates.join(', ')})` : ''
      }; nýjasta fundargerðarskjal er ${
        input.latestMeetingDocument?.dateIso ?? 'óþekkt'
      }, svo skráin er ekki tæmandi.`
    );
    parts.push(
      `Samræming ${scope.recorded} fundaraðgerða við verkþætti (${scope.represented} tengdar, ${scope.unrepresented} mögulega ótengdar, ${scope.uncertain} óvissar) er tillaga forritsins, ekki sönnun þess að verkþátt vanti.`
    );
    if (fresh && !fresh.currentDesignBaselineVerified) {
      parts.push(
        'Nýjustu lesanlegu veggja-/opnanafngiftir eru eldri en nýjustu heimildir; nýrri samþykkt teikning fannst ekki, svo núverandi hönnunarstaða er ekki að fullu staðfest.'
      );
    }
  } else {
    parts.push(`Summary: ${input.projectName}.`);
    parts.push(
      `The task register has ${openTasks.length} open task(s)${
        overdueTasks.length ? `, ${overdueTasks.length} overdue` : ''
      }.`
    );
    if (fresh?.physicalWorkMentioned && !fresh.physicalExecutionConfirmed) {
      parts.push(
        'Demolition/work tasks are in progress in the register, but no read source confirms that physical work on site has started.'
      );
    }
    parts.push(
      `The meeting register has ${scope.meetingsConsidered} meeting record(s)${
        scope.meetingDates.length ? ` (${scope.meetingDates.join(', ')})` : ''
      }; the newest meeting document is ${
        input.latestMeetingDocument?.dateIso ?? 'unknown'
      }, so the register is incomplete.`
    );
    parts.push(
      `Reconciling ${scope.recorded} meeting actions against tasks (${scope.represented} linked, ${scope.unrepresented} possibly unlinked, ${scope.uncertain} uncertain) is an application hypothesis, not proof that a task is missing.`
    );
    if (fresh && !fresh.currentDesignBaselineVerified) {
      parts.push(
        'The newest readable wall/opening naming is older than the newest records; no newer approved drawing was found, so current design status cannot be fully verified.'
      );
    }
  }
  return clipChars(parts.join(' '), 700);
}

/** App-authored fallback priorities (suggestions only). */
export function buildDeterministicAnalysisPriorities(input: {
  tasks: OverviewTask[];
  reconciliationScope: ReviewReconciliationScope;
  sourceFreshness?: SourceFreshnessAssessment;
  meetingDocumentsNotInRegister: ProjectReviewBundle['meetingDocumentsNotInRegister'];
  language: OutputLanguage;
  now: number;
}): string[] {
  const is = input.language === 'is';
  const out: string[] = [];
  const overdue = (input.tasks ?? []).filter((task) => isOverdueTask(task, input.now)).length;
  if (input.reconciliationScope.unrepresented > 0) {
    out.push(
      is
        ? `Fara yfir ${input.reconciliationScope.unrepresented} mögulega ótengdar fundaraðgerðir og staðfesta hvort þær eigi sér verkþátt; ekki gera ráð fyrir að verkþátt vanti.`
        : `Review ${input.reconciliationScope.unrepresented} possibly unlinked meeting actions and confirm whether each has a task; do not assume a task is missing.`
    );
  }
  if (overdue > 0) {
    out.push(
      is
        ? `Fara yfir ${overdue} opna verkþætti á liðnum tíma og uppfæra skiladaga eða stöðu.`
        : `Review ${overdue} overdue open task(s) and update their dates or status.`
    );
  }
  if (input.meetingDocumentsNotInRegister.length > 0) {
    out.push(
      is
        ? `Færa ${input.meetingDocumentsNotInRegister.length} fundargerðarskjal sem vantar í fundaskrá inn í skrána.`
        : `Add the ${input.meetingDocumentsNotInRegister.length} meeting document(s) missing from the register.`
    );
  }
  if (input.sourceFreshness && !input.sourceFreshness.currentDesignBaselineVerified) {
    out.push(
      is
        ? 'Staðfesta nýjustu samþykktu teikningar og veggja-/opnanafngiftir; ekki treysta eldri heitum sem núverandi stöðu.'
        : 'Confirm the newest approved drawings and wall/opening naming; do not treat older names as current status.'
    );
  }
  return out.slice(0, 4);
}

export async function gatherProjectReview(input: GatherProjectReviewInput): Promise<ProjectReviewBundle> {
  const projectId = String(input.projectId ?? '').trim();
  const projectName = String(input.projectName ?? '').trim() || projectId;

  const proposals = await readMeetingProposals(projectId);
  const reconciliation: ReconciliationResult = reconcileMeetingActions({
    projectId,
    tasks: input.tasks,
    meetingMinutes: input.meetingMinutes,
    proposals: proposals.proposals,
    proposalsFailed: proposals.failed,
    ...(proposals.error ? { proposalsError: proposals.error } : {}),
    minutesFailed: input.minutesFailed,
    ...(input.minutesError ? { minutesError: input.minutesError } : {}),
    now: input.now,
    language: input.language ?? 'en',
  });

  const analysis = input.analysis === true;
  const profileId = analysis ? ('project_analysis' as const) : ('project_brief' as const);
  const notebooks = analysis ? await readLinkedNotebookCoverage(projectId) : [];
  const coverage = analysis
    ? await readNotebookCoverageSources(notebooks, projectName)
    : {
        coverageSources: [] as ProjectReviewBundle['coverageSources'],
        drawingSources: [] as Array<{
          id: string;
          label: string;
          notebookName: string;
          dateIso: string | null;
          updated: number;
          text: string;
        }>,
        meetingDocuments: [] as ProjectReviewBundle['meetingDocuments'],
      };
  const coverageSources = coverage.coverageSources;
  const latestMeetingDocument = coverage.latestMeetingDocument;
  const registerMeetingDates = Array.from(
    new Set(
      input.meetingMinutes
        .map((minute) => {
          const raw = String(minute.meetingDate ?? minute.data?.date ?? '').trim();
          if (!raw) return null;
          return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : isoDateFromDocumentName(raw);
        })
        .filter((value): value is string => Boolean(value))
    )
  ).sort();
  const newestRegisterMeetingDateIso = registerMeetingDates.length
    ? registerMeetingDates[registerMeetingDates.length - 1]
    : undefined;
  const meetingDocumentsNotInRegister = (coverage.meetingDocuments ?? [])
    .filter((doc) => !registerMeetingDates.includes(doc.dateIso))
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  // The exact scope of the reconciliation. The 79/24 totals are over every
  // register meeting, never meeting 004 alone; it is carried into the packet,
  // the rendered caveat and the validator.
  const reconciliationScope: ReviewReconciliationScope = {
    meetingsConsidered: reconciliation.meetingsConsidered,
    meetingDates: registerMeetingDates,
    meetingLabels: input.meetingMinutes.map((minute) =>
      String(minute.title ?? minute.meetingTitle ?? minute.meetingNo ?? minute.id ?? '')
    ),
    recorded: reconciliation.totals.recorded,
    represented: reconciliation.totals.represented,
    unrepresented: reconciliation.totals.unrepresented,
    uncertain: reconciliation.totals.uncertain,
    notAction: reconciliation.totals.notAction,
  };
  const budget = analysis
    ? input.runtime === 'local'
      ? PROJECT_ANALYSIS_EVIDENCE_BUDGET_LOCAL_CHARS
      : PROJECT_ANALYSIS_EVIDENCE_BUDGET_CHARS
    : input.runtime === 'local'
      ? REVIEW_EVIDENCE_BUDGET_LOCAL_CHARS
      : REVIEW_EVIDENCE_BUDGET_CHARS;
  let evidence: ReviewEvidenceSelection = {
    profile: profileId,
    budgetChars: budget,
    usedChars: 0,
    selectedTotal: 0,
    sourceIds: [],
    sections: [],
    omittedTypes: [],
    truncatedSections: [],
    unavailable: [],
    notebooks,
  };
  let evidenceText = '';
  let evidenceSources: Array<{ id: string; type: string; label: string }> = [];
  const unknowns = [...reconciliation.unknowns];

  try {
    const bundle = await buildEvidenceBundle({
      projectId,
      projectName,
      profile: profileId,
      requestText: input.requestText,
      maxChars: budget,
      mode: input.runtime,
      now: input.now,
    });
    evidence = evidenceSelectionOf(bundle, profileId, notebooks);
    evidenceText = bundle.text;
    evidenceSources = bundle.manifest
      .filter((entry) => Boolean(entry.sourceId))
      .map((entry) => ({
        id: entry.sourceId,
        type: entry.sourceType,
        label: entry.label ?? '',
      }));
    // The application-selected coverage documents are citable only when they
    // name THIS project. The newest meeting document is always citable even if
    // the evidence ranker did not pick it: it is the newer source that proves
    // the register is incomplete. Linked-only folder coverage stays a pointer.
    const addSource = (id: string, type: string, label: string) => {
      if (!id || evidenceSources.some((source) => source.id === id)) return;
      evidenceSources.push({ id, type, label });
    };
    for (const source of coverageSources) {
      if (source.projectSpecific !== false) {
        addSource(source.id, 'document', `${source.label} — ${source.notebookName}`);
      }
    }
    if (latestMeetingDocument) {
      addSource(
        latestMeetingDocument.id,
        'document',
        `${latestMeetingDocument.label} — ${latestMeetingDocument.notebookName}`
      );
    }
  } catch (error) {
    // The evidence bundle is a SECONDARY source for this review: the
    // deterministic facts and reconciliation above do not depend on it. A
    // failure is stated, never hidden behind an empty evidence section.
    const errorText = shortError(error);
    evidence = { ...evidence, unavailable: [...evidence.unavailable, `evidence_bundle (${errorText})`] };
    unknowns.push(
      dt(input.language ?? 'en', 'reviewUnknownEvidenceBundle', { error: errorText })
    );
  }

  const sourceFreshness = analysis
    ? assessSourceFreshness({
        language: input.language ?? 'en',
        drawingSources: coverage.drawingSources ?? [],
        coverageSources,
        ...(latestMeetingDocument ? { latestMeetingDocument } : {}),
        ...(newestRegisterMeetingDateIso ? { newestRegisterMeetingDateIso } : {}),
        tasks: input.tasks,
      })
    : undefined;
  if (sourceFreshness) {
    for (const source of sourceFreshness.sources) {
      if (!evidenceSources.some((entry) => entry.id === source.id)) evidenceSources.push(source);
    }
  }

  const review: ProjectReview = {
    mode: 'review',
    sources: reconciliation.sources,
    meetingsConsidered: reconciliation.meetingsConsidered,
    meetingsUnreadable: reconciliation.meetingsUnreadable,
    legacyMeetings: reconciliation.legacyMeetings,
    malformedItems: reconciliation.malformedItems,
    items: reconciliation.items,
    itemsOmitted: reconciliation.itemsOmitted,
    totals: reconciliation.totals,
    attention: reconciliation.attention,
    evidence,
    unknowns,
  };

  const deterministicSummary = buildDeterministicAnalysisSummary({
    projectName,
    tasks: input.tasks,
    reconciliationScope,
    ...(sourceFreshness ? { sourceFreshness } : {}),
    ...(latestMeetingDocument ? { latestMeetingDocument } : {}),
    ...(newestRegisterMeetingDateIso ? { newestRegisterMeetingDateIso } : {}),
    meetingDocumentsNotInRegister,
    language: input.language ?? 'en',
    now: input.now,
  });
  const deterministicPriorities = buildDeterministicAnalysisPriorities({
    tasks: input.tasks,
    reconciliationScope,
    ...(sourceFreshness ? { sourceFreshness } : {}),
    meetingDocumentsNotInRegister,
    language: input.language ?? 'en',
    now: input.now,
  });

  return {
    review,
    evidenceText,
    factsDigest: `${buildReviewFactsDigest(review, projectName, reconciliationScope)}${notebookCoverageDigest(
      notebooks
    )}${meetingCoverageDigest(
      newestRegisterMeetingDateIso,
      latestMeetingDocument,
      meetingDocumentsNotInRegister,
      registerMeetingDates
    )}${sourceFreshnessDigest(sourceFreshness, input.language ?? 'en')}`,
    sources: evidenceSources,
    notebooks,
    coverageSources,
    meetingDocuments: coverage.meetingDocuments ?? [],
    meetingDocumentsNotInRegister,
    reconciliationScope,
    ...(sourceFreshness ? { sourceFreshness } : {}),
    deterministicSummary,
    deterministicPriorities,
    ...(latestMeetingDocument ? { latestMeetingDocument } : {}),
    ...(newestRegisterMeetingDateIso ? { newestRegisterMeetingDateIso } : {}),
  };
}

/**
 * App-authored freshness lines for the facts digest. The model sees the same
 * facts the app renders, so it cannot claim it was not told.
 */
export function sourceFreshnessDigest(
  freshness: SourceFreshnessAssessment | undefined,
  language: OutputLanguage
): string {
  if (!freshness) return '';
  const is = language === 'is';
  const lines = [
    '',
    is ? 'Heimildaferskleiki (reiknað af forritinu):' : 'Source freshness (application-computed):',
    is
      ? `- Nýjasta lesna heimild: ${freshness.newestSourceDate ?? 'óþekkt'}${
          freshness.newestSourceLabel ? ` — ${freshness.newestSourceLabel}` : ''
        }.`
      : `- Newest read source: ${freshness.newestSourceDate ?? 'unknown'}${
          freshness.newestSourceLabel ? ` — ${freshness.newestSourceLabel}` : ''
        }.`,
    is
      ? `- Nýjasta heimild með veggja-/opnanafngiftum: ${
          freshness.newestWallNamingDate ?? 'engin'
        }${freshness.namingTokens.length ? ` (${freshness.namingTokens.join(', ')})` : ''}.`
      : `- Newest source with wall/opening naming: ${
          freshness.newestWallNamingDate ?? 'none'
        }${freshness.namingTokens.length ? ` (${freshness.namingTokens.join(', ')})` : ''}.`,
    is
      ? `- Nýrri teikning/nafngift fannst: ${freshness.newerRevisionPresent ? 'já' : 'nei'}. Núverandi hönnunargrunnur staðfestur: ${freshness.currentDesignBaselineVerified ? 'já' : 'nei'}.`
      : `- Newer drawing/naming found: ${freshness.newerRevisionPresent ? 'yes' : 'no'}. Current design baseline verified: ${freshness.currentDesignBaselineVerified ? 'yes' : 'no'}.`,
    is
      ? `- Líkamleg framkvæmd staðfest í lesnum heimildum: ${freshness.physicalExecutionConfirmed ? 'já' : 'nei'}.`
      : `- Physical execution confirmed in read sources: ${freshness.physicalExecutionConfirmed ? 'yes' : 'no'}.`,
    `- ${is ? freshness.reasonIs : freshness.reasonEn}`,
  ];
  return lines.join('\n');
}

/**
 * The meeting REGISTER vs the meeting DOCUMENTS in the linked Notebooks.
 *
 * A newer document is a material fact, not a footnote: it means the register is
 * incomplete, so the analysis must not call the register's newest row the
 * project's newest meeting. The digest is application-authored and bounded.
 */
export function meetingCoverageDigest(
  newestRegisterMeetingDateIso: string | undefined,
  latestMeetingDocument: ProjectReviewBundle['latestMeetingDocument'],
  meetingDocumentsNotInRegister: ProjectReviewBundle['meetingDocumentsNotInRegister'] = [],
  registerMeetingDates: string[] = []
): string {
  if (!latestMeetingDocument && !newestRegisterMeetingDateIso) return '';
  const lines: string[] = ['\nMeeting coverage (application-computed):'];
  lines.push(
    `- Register meeting dates: ${registerMeetingDates.length ? registerMeetingDates.join(', ') : 'UNKNOWN'}.`
  );
  lines.push(
    `- Newest meeting row in the register: ${newestRegisterMeetingDateIso ?? 'UNKNOWN'}.`
  );
  if (latestMeetingDocument) {
    lines.push(
      `- Newest meeting DOCUMENT in a linked Notebook: ${latestMeetingDocument.dateIso} — "${latestMeetingDocument.label}" (${latestMeetingDocument.notebookName}, id ${latestMeetingDocument.id}).`
    );
  }
  if (meetingDocumentsNotInRegister.length > 0) {
    lines.push(
      `- Meeting DOCUMENTS with no matching register row: ${meetingDocumentsNotInRegister.length} — ${meetingDocumentsNotInRegister
        .map((doc) => `${doc.dateIso} "${doc.label}"`)
        .join('; ')}.`
    );
    lines.push(
      '- Use THIS exact list and count. Do not write a different number or a different set of meeting numbers.'
    );
  }
  const newestDocDate = latestMeetingDocument?.dateIso;
  if (
    newestRegisterMeetingDateIso &&
    newestDocDate &&
    newestDocDate > newestRegisterMeetingDateIso
  ) {
    lines.push(
      '- The newest meeting document is NEWER than every register row: the meeting register is INCOMPLETE and the document is the newer source. State this gap explicitly; never present the register date as the newest meeting.'
    );
  }
  return lines.join('\n');
}


/** Linked Notebook coverage — a fact, never evidence and never a citation. */
function notebookCoverageDigest(
  notebooks: Array<{ id: string; name: string; documentCount: number }>
): string {
  if (notebooks.length === 0) return '\nLinked Notebook folders: none discovered.';
  const lines = notebooks.map(
    (notebook) =>
      `- ${notebook.name}: ${
        notebook.documentCount < 0
          ? 'document count UNKNOWN (the folder could not be read)'
          : `${notebook.documentCount} document(s)`
      }`
  );
  return `\nLinked Notebook folders (${notebooks.length}):\n${lines.join('\n')}`;
}

/** The evidence profile the review selects with; pinned so it cannot drift. */
export const REVIEW_EVIDENCE_PROFILE = 'project_brief' as const;
/** The document-led profile a broad project analysis selects with. */
export const PROJECT_ANALYSIS_EVIDENCE_PROFILE = 'project_analysis' as const;

/** A broad analysis may use more evidence than a review, still bounded. */
export const PROJECT_ANALYSIS_EVIDENCE_BUDGET_CHARS = 7000;
export const PROJECT_ANALYSIS_EVIDENCE_BUDGET_LOCAL_CHARS = 2200;

/** Whether the current configuration could send an interpretation to a model. */
export function reviewAnalysisRuntime(): 'cloud' | 'local' {
  return cloudAvailable() ? 'cloud' : 'local';
}
