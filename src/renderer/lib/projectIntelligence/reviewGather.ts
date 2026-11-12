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
import type {
  OverviewMeetingMinutes,
  OverviewTask,
  ProjectReview,
  ReviewEvidenceSelection,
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
  latestMeetingDocument?: ProjectReviewBundle['latestMeetingDocument'];
  meetingDocuments: ProjectReviewBundle['meetingDocuments'];
}> {
  const out: ProjectReviewBundle['coverageSources'] = [];
  const meetingDocuments: ProjectReviewBundle['meetingDocuments'] = [];
  const projectTokens = projectNameTokens(projectName);
  let latestMeeting: ProjectReviewBundle['latestMeetingDocument'] | undefined;
  let latestMeetingMs = -Infinity;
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
    for (const entry of ordered) {
      const doc = entry.doc;
      const id = String(doc?.id ?? '').trim();
      const label = String(doc?.name ?? '').trim();
      if (!id || !label) continue;
      let text = String(doc?.content ?? '').trim();
      if (!text) {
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
      out.push({
        id,
        type: 'document',
        label,
        notebookId: notebook.id,
        notebookName: notebook.name,
        excerpt: text.slice(0, 300),
        projectSpecific,
      });
      // The newest MEETING document, whatever folder it lives in. A meeting
      // document without a date in its name falls back to its row update time
      // only when it is the only candidate; a named date always wins.
      if (MEETING_DOCUMENT_NAME.test(label)) {
        const when = entry.dateIso
          ? new Date(`${entry.dateIso}T12:00:00Z`).getTime()
          : entry.updated;
        if (Number.isFinite(when) && when > latestMeetingMs) {
          latestMeetingMs = when;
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
      break;
    }
  }
  return { coverageSources: out, latestMeetingDocument: latestMeeting, meetingDocuments };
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
  projectName: string
): string {
  const lines: string[] = [
    `Project: ${projectName}`,
    `Recorded action items examined: ${review.totals.recorded} (${review.meetingsConsidered} meeting record(s)).`,
    `Represented by a task: ${review.totals.represented}.`,
    `Potentially unrepresented (candidates, not proof): ${review.totals.unrepresented}.`,
    `Uncertain: ${review.totals.uncertain}. Not an action: ${review.totals.notAction}.`,
  ];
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
    : { coverageSources: [] as ProjectReviewBundle['coverageSources'], meetingDocuments: [] as ProjectReviewBundle['meetingDocuments'] };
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

  return {
    review,
    evidenceText,
    factsDigest: `${buildReviewFactsDigest(review, projectName)}${notebookCoverageDigest(
      notebooks
    )}${meetingCoverageDigest(
      newestRegisterMeetingDateIso,
      latestMeetingDocument,
      meetingDocumentsNotInRegister,
      registerMeetingDates
    )}`,
    sources: evidenceSources,
    notebooks,
    coverageSources,
    meetingDocuments: coverage.meetingDocuments ?? [],
    meetingDocumentsNotInRegister,
    ...(latestMeetingDocument ? { latestMeetingDocument } : {}),
    ...(newestRegisterMeetingDateIso ? { newestRegisterMeetingDateIso } : {}),
  };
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
