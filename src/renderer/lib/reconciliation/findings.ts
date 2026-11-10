/**
 * Validate and merge document-derived findings before they can become proposals.
 *
 * The model only names a finding kind, a target TITLE, candidate fields, a
 * verbatim excerpt and a confidence. The APPLICATION resolves the target id,
 * checks the excerpt really occurs in the source section, refuses a completion
 * statement as authority to mark work done, and never lets two conflicting
 * sources silently pick a value. Everything here is pure.
 */

import { contentTokens } from '../communications/candidateRanking';
import { TASK_PRIORITIES } from '../registerStatus';
import {
  TERMINAL_STATUSES,
  isOpenTask,
} from '../taskStatus';
import { resolveWriteTarget, looksLikeUuid } from '../targetResolution';
import { resolveTaskStatus } from '../atlasRuntime/reconciliationUpdates';
import type {
  FindingConfidence,
  FindingKind,
  FindingSourceClass,
  ReconciliationConflict,
  ReconciliationFinding,
} from './types';

export interface ExistingTaskRef {
  id: string;
  title: string;
  status?: string;
  priority?: string;
  assignee?: string;
  dueDate?: number | string | null;
  description?: string;
  updatedAt?: number;
  projectId?: string;
  [key: string]: unknown;
}

export interface ExistingRiskRef {
  id: string;
  title: string;
  status?: string;
}

export interface FindingContext {
  documentId: string;
  documentName: string;
  sourceHash: string;
  sectionIndex: number;
  sectionText: string;
  existingTasks: ExistingTaskRef[];
  existingRisks: ExistingRiskRef[];
}

const FINDING_KINDS: ReadonlySet<FindingKind> = new Set([
  'task_create',
  'task_update',
  'conflict',
  'recommendation',
  'information',
  'belongs_to_other_project',
]);

const CONFIDENCES: ReadonlySet<FindingConfidence> = new Set(['confirmed', 'likely', 'uncertain']);

const RECOMMENDATION_CUES =
  /(?<!\p{L})(?:mælt\s+er\s+með|tillaga|tillögur|möguleg\p{L}*|valkostur|valkostir|ætti\s+að\s+íhuga|mætti|gæti|gætu|recommend\p{L}*|suggest\p{L}*|proposal|option\p{L}*|could|may\s+consider|should\s+consider)(?!\p{L})/iu;

const COMMITMENT_CUES =
  /(?<!\p{L})(?:skal|skulu|ber\s+að|verður\s+að|framkvæma|hefja|ljúka|klára|skila|tryggja|útbúa|setja\s+upp|must|shall|required|will|deliver|complete|start|install|erect|pour|test)(?!\p{L})/iu;

const CREATE_FIELDS = new Set([
  'title',
  'description',
  'priority',
  'assignee',
  'dueDate',
  'startDate',
  'estimatedHours',
  'tags',
]);

const UPDATE_FIELDS = new Set([
  'title',
  'status',
  'priority',
  'assignee',
  'dueDate',
  'startDate',
  'description',
  'dependencies',
  'tags',
  'estimatedHours',
]);

/** Collapse whitespace for excerpt containment and title comparison. */
function collapse(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizedTitle(value: unknown): string {
  return collapse(value).toLowerCase();
}

function normaliseValue(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

function isIsoDay(value: unknown): boolean {
  const text = String(value ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function excerptPresent(section: string, excerpt: string): boolean {
  const needle = collapse(excerpt);
  if (needle.length < 8) return false;
  const haystack = collapse(section);
  if (needle.length > haystack.length) return false;
  return haystack.includes(needle);
}

function ambiguousOwnerValue(value: unknown): boolean {
  const text = collapse(value);
  if (!text) return false;
  const parts = text
    .split(/\s*(?:,|;|\s+og\s+|\s+eða\s+|\s+or\s+|&|\/)\s*/iu)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 1;
}

function validPriority(value: unknown): string | undefined {
  const text = String(value ?? '').trim().toLowerCase();
  return (TASK_PRIORITIES as readonly string[]).includes(text) ? text : undefined;
}

function readCreatePayload(raw: Record<string, unknown>): {
  payload: Record<string, unknown>;
  problem?: string;
} {
  const source =
    raw.create && typeof raw.create === 'object' && !Array.isArray(raw.create)
      ? { ...raw, ...(raw.create as Record<string, unknown>) }
      : raw;
  const payload: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const [key, value] of Object.entries(source)) {
    if (!CREATE_FIELDS.has(key) || value === undefined || value === null || value === '') continue;
    if (key === 'dueDate' || key === 'startDate') {
      if (isIsoDay(value)) payload[key] = String(value).trim();
      else problems.push(`The source stated a ${key} that is not an ISO day (${String(value)}).`);
      continue;
    }
    if (key === 'priority') {
      const priority = validPriority(value);
      if (priority) payload.priority = priority;
      else problems.push(`The source stated an unknown priority (${String(value)}).`);
      continue;
    }
    if (key === 'tags') {
      if (Array.isArray(value)) {
        const tags = value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
        if (tags.length > 0) payload.tags = tags.slice(0, 20);
      }
      continue;
    }
    if (key === 'estimatedHours') {
      const hours = typeof value === 'number' ? value : Number(value);
      if (Number.isFinite(hours) && hours >= 0) payload.estimatedHours = hours;
      else problems.push(`The source stated an invalid hour estimate (${String(value)}).`);
      continue;
    }
    const text = collapse(value);
    if (text) payload[key] = text.length > 2_000 ? text.slice(0, 2_000) : text;
  }
  return { payload, problem: problems.length > 0 ? problems.join(' ') : undefined };
}

function readUpdatePayload(raw: Record<string, unknown>): {
  changes: Record<string, unknown>;
  problem?: string;
} {
  const source =
    raw.changes && typeof raw.changes === 'object' && !Array.isArray(raw.changes)
      ? (raw.changes as Record<string, unknown>)
      : {};
  const changes: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const [key, value] of Object.entries(source)) {
    if (!UPDATE_FIELDS.has(key) || value === undefined || value === null || value === '') continue;
    if (key === 'status') {
      const status = resolveTaskStatus(value);
      if (!status) {
        problems.push(`The document proposed an unknown task status ("${String(value)}").`);
        continue;
      }
      if (TERMINAL_STATUSES.has(status)) {
        problems.push(
          `A document cannot mark a task "${status}". Completion needs a separate, explicit instruction naming the task.`
        );
        continue;
      }
      changes.status = status;
      continue;
    }
    if (key === 'priority') {
      const priority = validPriority(value);
      if (!priority) {
        problems.push(`The document proposed an unknown priority ("${String(value)}").`);
        continue;
      }
      changes.priority = priority;
      continue;
    }
    if (key === 'dueDate' || key === 'startDate') {
      if (!isIsoDay(value)) {
        problems.push(`The document proposed a ${key} that is not an ISO day (${String(value)}).`);
        continue;
      }
      changes[key] = String(value).trim();
      continue;
    }
    if (key === 'dependencies' || key === 'tags') {
      if (!Array.isArray(value)) {
        problems.push(`The document proposed ${key} as something other than a list.`);
        continue;
      }
      const list = value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
      if (list.length === 0) continue;
      changes[key] = list.slice(0, 30);
      continue;
    }
    if (key === 'estimatedHours') {
      const hours = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(hours) || hours < 0) {
        problems.push(`The document proposed an invalid hour estimate (${String(value)}).`);
        continue;
      }
      changes.estimatedHours = hours;
      continue;
    }
    const text = collapse(value);
    if (text) changes[key] = text.length > 2_000 ? text.slice(0, 2_000) : text;
  }
  return { changes, problem: problems.length > 0 ? problems.join(' ') : undefined };
}

function sourceClassFor(
  raw: unknown,
  kind: FindingKind,
  confidence: FindingConfidence
): FindingSourceClass {
  if (raw === 'conflicting') return 'conflicting';
  if (kind === 'conflict' || kind === 'recommendation' || kind === 'information') return 'unverified';
  if (confidence !== 'confirmed') return 'unverified';
  return 'authoritative';
}

function fingerprintOf(finding: Omit<ReconciliationFinding, 'fingerprint'>): string {
  if (finding.kind === 'task_update') {
    const target = normalizedTitle(finding.targetTitle);
    const fields = Object.entries(finding.changes ?? {})
      .map(([key, value]) => `${key}=${normaliseValue(value)}`)
      .sort()
      .join('&');
    return `u|${finding.documentId}|${finding.sourceHash}|${target}|${fields}`;
  }
  if (finding.kind === 'task_create') {
    const create = finding.create ?? {};
    return `c|${finding.documentId}|${finding.sourceHash}|${normalizedTitle(create.title)}|${normaliseValue(
      create.assignee
    )}|${normaliseValue(create.dueDate)}`;
  }
  return `${finding.kind[0]}|${finding.documentId}|${finding.sourceHash}|${normalizedTitle(
    finding.title
  )}|${normaliseValue(finding.excerpt).slice(0, 160)}`;
}

function findingBase(
  ctx: FindingContext,
  kind: FindingKind,
  excerpt: string,
  confidence: FindingConfidence,
  sourceClass: FindingSourceClass,
  reason?: string
): Omit<ReconciliationFinding, 'fingerprint'> {
  return {
    kind,
    excerpt,
    confidence,
    sourceClass,
    reason,
    documentId: ctx.documentId,
    documentName: ctx.documentName,
    sourceHash: ctx.sourceHash,
    sectionIndex: ctx.sectionIndex,
  };
}

function resolveExistingTask(
  title: string,
  tasks: readonly ExistingTaskRef[]
): ExistingTaskRef | null {
  const value = collapse(title);
  if (!value) return null;
  if (looksLikeUuid(value)) return tasks.find((t) => t.id === value) ?? null;
  const resolution = resolveWriteTarget([...tasks], value, (t) => String(t.title ?? ''), 'task');
  return resolution.kind === 'resolved' ? resolution.entity : null;
}

/** Parse the model's JSON object into validated findings. */
export function normalizeFindings(raw: unknown, ctx: FindingContext): ReconciliationFinding[] {
  const root =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  if (root.belongsToOtherProject === true) {
    const base = findingBase(
      ctx,
      'belongs_to_other_project',
      collapse(ctx.sectionText).slice(0, 160),
      'confirmed',
      'unverified',
      'The section is about another project.'
    );
    return [{ ...base, fingerprint: fingerprintOf(base) }];
  }
  const rows = Array.isArray(root.findings)
    ? root.findings
    : Array.isArray(raw)
      ? raw
      : [];
  const out: ReconciliationFinding[] = [];
  for (const candidate of rows.slice(0, 40)) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    const item = candidate as Record<string, unknown>;
    const kind = String(item.kind ?? '').trim() as FindingKind;
    if (!FINDING_KINDS.has(kind)) continue;
    const excerpt = collapse(item.excerpt ?? item.evidence ?? item.quote);
    if (!excerptPresent(ctx.sectionText, excerpt)) continue;
    const confidence = CONFIDENCES.has(item.confidence as FindingConfidence)
      ? (item.confidence as FindingConfidence)
      : 'uncertain';
    const sourceClass = sourceClassFor(item.sourceClass, kind, confidence);

    if (kind === 'belongs_to_other_project') {
      const base = findingBase(ctx, kind, excerpt, confidence, sourceClass, collapse(item.reason));
      out.push({ ...base, fingerprint: fingerprintOf(base) });
      continue;
    }

    if (kind === 'conflict' || kind === 'recommendation' || kind === 'information') {
      const title =
        collapse(item.title ?? item.targetTitle ?? item.reason).slice(0, 200) ||
        (kind === 'conflict' ? 'Conflicting information' : 'Recommendation');
      const base = findingBase(
        ctx,
        kind,
        excerpt,
        confidence,
        sourceClass,
        collapse(item.reason ?? item.detail ?? item.title)
      );
      out.push({ ...base, title, fingerprint: fingerprintOf(base) });
      continue;
    }

    if (kind === 'task_update') {
      const targetTitle = collapse(item.targetTitle ?? item.title);
      if (!targetTitle) continue;
      const target = resolveExistingTask(targetTitle, ctx.existingTasks);
      if (!target) {
        const base = findingBase(
          ctx,
          'conflict',
          excerpt,
          confidence,
          'unverified',
          `The document names an existing task "${targetTitle}", but the app could not resolve exactly one such task.`
        );
        out.push({
          ...base,
          title: targetTitle,
          fingerprint: fingerprintOf(base),
        });
        continue;
      }
      const { changes, problem } = readUpdatePayload(item);
      if (problem) {
        const base = findingBase(ctx, 'conflict', excerpt, confidence, 'unverified', problem);
        out.push({
          ...base,
          title: String(target.title ?? targetTitle),
          fingerprint: fingerprintOf(base),
        });
      }
      if (Object.keys(changes).length === 0) continue;
      const base = findingBase(ctx, 'task_update', excerpt, confidence, sourceClass, collapse(item.reason));
      out.push({
        ...base,
        targetTitle: String(target.title ?? targetTitle),
        changes,
        targetUpdatedAt: Number(target.updatedAt) || undefined,
        fingerprint: fingerprintOf({
          ...base,
          targetTitle: String(target.title ?? targetTitle),
          changes,
        }),
      });
      continue;
    }

    // task_create
    const { payload, problem } = readCreatePayload(item);
    const title = collapse(payload.title ?? item.title);
    if (!title || title.length < 3) continue;
    payload.title = title;
    const recommendation = RECOMMENDATION_CUES.test(excerpt) && !COMMITMENT_CUES.test(excerpt);
    if (recommendation) {
      const base = findingBase(
        ctx,
        'recommendation',
        excerpt,
        confidence,
        'unverified',
        collapse(item.reason) ||
          'The source states a recommendation or option, not an approved requirement.'
      );
      out.push({ ...base, title, fingerprint: fingerprintOf(base) });
      continue;
    }
    if (problem) {
      const base = findingBase(
        ctx,
        'conflict',
        excerpt,
        confidence,
        'unverified',
        problem
      );
      out.push({ ...base, title, fingerprint: fingerprintOf(base) });
      continue;
    }
    const ownerAmbiguous =
      item.ownerConfidence === 'ambiguous' || ambiguousOwnerValue(payload.assignee);
    if (ownerAmbiguous) {
      delete payload.assignee;
    }
    const existingTask = ctx.existingTasks.find(
      (t) => isOpenTask(t as any) && normalizedTitle(t.title) === normalizedTitle(title)
    );
    if (existingTask) {
      const base = findingBase(
        ctx,
        'information',
        excerpt,
        confidence,
        'unverified',
        `An open task with this title already exists ("${existingTask.title}").`
      );
      out.push({ ...base, title, fingerprint: fingerprintOf(base) });
      continue;
    }
    const existingRisk = ctx.existingRisks.find(
      (r) => normalizedTitle(r.title) === normalizedTitle(title)
    );
    if (existingRisk) {
      const base = findingBase(
        ctx,
        'information',
        excerpt,
        confidence,
        'unverified',
        `A risk with this title already represents this item ("${existingRisk.title}").`
      );
      out.push({ ...base, title, fingerprint: fingerprintOf(base) });
      continue;
    }
    const base = findingBase(ctx, kind, excerpt, confidence, sourceClass, collapse(item.reason));
    const createFinding: ReconciliationFinding = {
      ...base,
      title,
      create: payload,
      ...(ownerAmbiguous ? { ownerAmbiguous: true } : {}),
      fingerprint: fingerprintOf({ ...base, title, create: payload }),
    };
    out.push(createFinding);
    if (ownerAmbiguous) {
      const ownerConflict = findingBase(
        ctx,
        'conflict',
        excerpt,
        'confirmed',
        'unverified',
        `The document names more than one owner for "${title}", so no owner was assigned.`
      );
      out.push({
        ...ownerConflict,
        title,
        fingerprint: fingerprintOf(ownerConflict),
      });
    }
  }
  return out;
}

export function normalizeFindingList(raw: unknown, ctx: FindingContext): ReconciliationFinding[] {
  const seen = new Set<string>();
  const out: ReconciliationFinding[] = [];
  for (const finding of normalizeFindings(raw, ctx)) {
    if (seen.has(finding.fingerprint)) continue;
    seen.add(finding.fingerprint);
    out.push(finding);
  }
  return out;
}

export interface ProposalInputs {
  items: Array<Record<string, unknown>>;
  updates: Array<Record<string, unknown>>;
  conflicts: ReconciliationConflict[];
  recommendations: ReconciliationConflict[];
  noOps: number;
}

function titleTokens(value: string): Set<string> {
  // `contentTokens` drops tokens shorter than three characters, which would
  // make "Stór hluti 1" and "Stór hluti 2" identical. A distinguishing NUMBER
  // in a task title is content, so it is carried as its own token.
  const tokens = new Set(contentTokens(value));
  for (const number of String(value ?? '').match(/\d+/g) ?? []) tokens.add(`#${number}`);
  return tokens;
}

const GENERIC_TITLE_TOKENS = new Set([
  'the',
  'and',
  'for',
  'with',
  'task',
  'work',
  'complete',
  'finish',
  'og',
  'við',
  'fyrir',
  'með',
  'sem',
  'vera',
  'gera',
  'klára',
  'vinna',
  'verk',
  'verkþáttur',
]);

/**
 * A shorter title whose tokens are all contained in a longer one is the same
 * work described less specifically ("Brunahólfun" vs "Klára brunahólfun í
 * kjallara"). Jaccard alone does not catch this; the live 35-document run
 * produced three variants of one task from the meeting, the spreadsheet and the
 * revised specification.
 */
function isContainmentDuplicate(a: string, b: string): boolean {
  const left = titleTokens(a);
  const right = titleTokens(b);
  if (left.size === 0 || right.size === 0 || left.size === right.size) return false;
  const [small, large] = left.size < right.size ? [left, right] : [right, left];
  if (![...small].some((token) => !GENERIC_TITLE_TOKENS.has(token) && token.length >= 3)) {
    return false;
  }
  for (const token of small) if (!large.has(token)) return false;
  return true;
}

function jaccard(a: string, b: string): number {
  const left = titleTokens(a);
  const right = titleTokens(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / (left.size + right.size - shared);
}

function currentValue(task: ExistingTaskRef, field: string): unknown {
  return (task as unknown as Record<string, unknown>)[field];
}

function sameValue(field: string, left: unknown, right: unknown): boolean {
  if (field === 'dueDate' || field === 'startDate') {
    const dayKey = (value: unknown): string | null => {
      let date: Date;
      if (typeof value === 'number' && Number.isFinite(value)) {
        date = new Date(value);
      } else {
        const text = String(value ?? '').trim();
        if (!text) return null;
        if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
          const [year, month, day] = text.split('-').map(Number);
          date = new Date(year, month - 1, day);
        } else {
          date = new Date(text);
        }
      }
      if (Number.isNaN(date.getTime())) return null;
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
        date.getDate()
      ).padStart(2, '0')}`;
    };
    const a = dayKey(left);
    const b = dayKey(right);
    return a !== null && b !== null && a === b;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    const a = Array.isArray(left) ? left.map(String).sort() : [];
    const b = Array.isArray(right) ? right.map(String).sort() : [];
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
  return normaliseValue(left) === normaliseValue(right);
}

function conflictFromFinding(
  finding: ReconciliationFinding,
  detail: string,
  values?: string[]
): ReconciliationConflict {
  return {
    kind: finding.kind === 'recommendation' ? 'recommendation' : 'conflict',
    title: String(finding.title ?? finding.targetTitle ?? 'Reconciliation finding').slice(0, 200),
    detail,
    documentId: finding.documentId,
    documentName: finding.documentName,
    excerpt: finding.excerpt,
    ...(values && values.length > 0 ? { values: values.slice(0, 10) } : {}),
  };
}

/**
 * Merge all findings for the job into the exact `propose_canonical_records`
 * inputs. The app resolves current rows and refuses stale, conflicting or
 * already-reflected changes here, before the reviewed plan exists.
 */
export function buildProposalInputs(
  findings: readonly ReconciliationFinding[],
  existingTasks: readonly ExistingTaskRef[],
  existingRisks: readonly ExistingRiskRef[]
): ProposalInputs {
  const conflicts: ReconciliationConflict[] = [];
  const recommendations: ReconciliationConflict[] = [];
  let noOps = 0;

  for (const finding of findings) {
    if (finding.kind === 'recommendation') {
      recommendations.push(conflictFromFinding(finding, finding.reason || finding.excerpt));
    } else if (finding.kind === 'conflict' || finding.kind === 'belongs_to_other_project') {
      conflicts.push(conflictFromFinding(finding, finding.reason || finding.excerpt));
    }
  }

  // ── Updates: resolve, stale-check, no-op-check, then aggregate conflicts ──
  interface UpdateCandidate {
    finding: ReconciliationFinding;
    target: ExistingTaskRef;
    changes: Record<string, unknown>;
  }
  const updateCandidates: UpdateCandidate[] = [];
  for (const finding of findings) {
    if (finding.kind !== 'task_update') continue;
    const target = resolveExistingTask(String(finding.targetTitle ?? ''), existingTasks);
    if (!target) {
      conflicts.push(
        conflictFromFinding(
          finding,
          `The task "${finding.targetTitle ?? ''}" no longer exists in this project.`
        )
      );
      continue;
    }
    // Apply the no-op check FIRST: after a reviewed plan is applied, the row's
    // `updatedAt` moves while its values now match the document. That is the
    // change having landed, not a concurrent edit. Only a row that differs from
    // the proposed values AND moved is a stale-target conflict.
    const changes: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(finding.changes ?? {})) {
      if (sameValue(field, currentValue(target, field), value)) continue;
      changes[field] = value;
    }
    if (Object.keys(changes).length === 0) {
      noOps += 1;
      continue;
    }
    if (finding.targetUpdatedAt && Number(target.updatedAt) !== finding.targetUpdatedAt) {
      conflicts.push(
        conflictFromFinding(
          finding,
          `"${target.title}" changed after this document was read. Review it again rather than overwriting the newer change.`
        )
      );
      continue;
    }
    updateCandidates.push({ finding, target, changes });
  }

  const fieldValues = new Map<string, Set<string>>();
  for (const candidate of updateCandidates) {
    for (const [field, value] of Object.entries(candidate.changes)) {
      const key = `${candidate.target.id}|${field}`;
      const values = fieldValues.get(key) ?? new Set<string>();
      values.add(normaliseValue(value));
      fieldValues.set(key, values);
    }
  }
  const conflictedKeys = new Set<string>();
  for (const [key, values] of fieldValues) {
    if (values.size <= 1) continue;
    conflictedKeys.add(key);
    const [targetId, field] = key.split('|');
    const candidate = updateCandidates.find((c) => c.target.id === targetId)!;
    conflicts.push({
      kind: 'conflict',
      title: String(candidate.target.title ?? candidate.finding.targetTitle ?? targetId),
      detail: `Sources disagree about "${field}". No value was chosen.`,
      documentId: candidate.finding.documentId,
      documentName: candidate.finding.documentName,
      excerpt: candidate.finding.excerpt,
      field,
      values: [...values].slice(0, 10),
    });
  }

  const updatesByTarget = new Map<
    string,
    { target: ExistingTaskRef; changes: Record<string, unknown>; evidence: ReconciliationFinding[] }
  >();
  for (const candidate of updateCandidates) {
    const changes: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(candidate.changes)) {
      if (conflictedKeys.has(`${candidate.target.id}|${field}`)) continue;
      changes[field] = value;
    }
    if (Object.keys(changes).length === 0) continue;
    const existing = updatesByTarget.get(candidate.target.id);
    if (existing) {
      for (const [field, value] of Object.entries(changes)) {
        if (existing.changes[field] !== undefined) continue;
        existing.changes[field] = value;
      }
      existing.evidence.push(candidate.finding);
    } else {
      updatesByTarget.set(candidate.target.id, {
        target: candidate.target,
        changes,
        evidence: [candidate.finding],
      });
    }
  }
  const updates: Array<Record<string, unknown>> = [];
  for (const [targetId, entry] of updatesByTarget) {
    const evidenceByIdentity = new Map<string, ReconciliationFinding>();
    for (const finding of entry.evidence) {
      evidenceByIdentity.set(
        `${finding.documentId}|${finding.excerpt}`,
        finding
      );
    }
    updates.push({
      targetId,
      targetName: String(entry.target.title ?? ''),
      changes: entry.changes,
      evidence: [...evidenceByIdentity.values()].slice(0, 4).map((finding) => ({
        documentId: finding.documentId,
        documentName: finding.documentName,
        excerpt: finding.excerpt,
        sourceClass: finding.sourceClass,
      })),
    });
  }

  // ── Creates: dedupe against existing rows and each other ──────────────────
  const createByTitle = new Map<string, ReconciliationFinding[]>();
  for (const finding of findings) {
    if (finding.kind !== 'task_create') continue;
    const title = collapse(finding.create?.title ?? finding.title);
    if (!title) continue;
    const key = normalizedTitle(title);
    const list = createByTitle.get(key) ?? [];
    list.push(finding);
    createByTitle.set(key, list);
  }
  const items: Array<Record<string, unknown>> = [];
  // The longest/most descriptive title is processed first, so the shorter
  // variants ("Brunahólfun") merge into it instead of replacing it.
  const createEntries = [...createByTitle.entries()].sort(
    (a, b) => titleTokens(b[0]).size - titleTokens(a[0]).size || a[0].localeCompare(b[0])
  );
  for (const [key, list] of createEntries) {
    const title = collapse(list[0].create?.title ?? list[0].title);
    const openExisting = existingTasks.find(
      (t) => isOpenTask(t as any) && normalizedTitle(t.title) === key
    );
    if (openExisting) {
      noOps += 1;
      continue;
    }
    const similarExisting = existingTasks.find(
      (t) =>
        isOpenTask(t as any) &&
        (jaccard(String(t.title ?? ''), title) >= 0.9 ||
          isContainmentDuplicate(String(t.title ?? ''), title))
    );
    if (similarExisting) {
      conflicts.push({
        kind: 'information',
        title,
        detail: `An open task with very similar wording already exists ("${similarExisting.title}"). It was not created again.`,
        documentId: list[0].documentId,
        documentName: list[0].documentName,
        excerpt: list[0].excerpt,
      });
      continue;
    }
    const risk = existingRisks.find(
      (r) =>
        jaccard(String(r.title ?? ''), title) >= 0.9 ||
        isContainmentDuplicate(String(r.title ?? ''), title)
    );
    if (risk) {
      conflicts.push({
        kind: 'information',
        title,
        detail: `A risk with very similar wording already represents this item ("${risk.title}"). It was not created as a task.`,
        documentId: list[0].documentId,
        documentName: list[0].documentName,
        excerpt: list[0].excerpt,
      });
      continue;
    }
    const payloads = list.map((f) =>
      JSON.stringify({ ...(f.create ?? {}), title })
    );
    if (new Set(payloads).size > 1) {
      conflicts.push({
        kind: 'conflict',
        title,
        detail: 'Two source documents propose the same task with different details. No version was chosen.',
        documentId: list[0].documentId,
        documentName: list[0].documentName,
        excerpt: list[0].excerpt,
      });
      continue;
    }
    // A shorter title contained in an already-proposed one is the same work.
    // Merge any field the longer title lacks (an owner or date stated only in
    // the shorter document) instead of losing it, then keep one proposal.
    const sibling = items.find(
      (item) =>
        jaccard(String(item.title ?? ''), title) >= 0.9 ||
        isContainmentDuplicate(String(item.title ?? ''), title)
    );
    if (sibling) {
      for (const [field, value] of Object.entries(list[0].create ?? {})) {
        if (field === 'title') continue;
        if (sibling[field] === undefined) sibling[field] = value;
      }
      if (
        titleTokens(title).size > titleTokens(String(sibling.title ?? '')).size
      ) {
        sibling.title = title;
      }
      noOps += 1;
      continue;
    }
    items.push({ ...(list[0].create ?? {}), title });
  }

  return { items, updates, conflicts, recommendations, noOps };
}
