/**
 * Jev qualification — Baseline A: the deterministic production engine, measured
 * on the same corpus.
 *
 * This runs the REAL `associateCommunication` (imported, not re-implemented), so
 * the baseline is the shipped behaviour rather than a description of it. The
 * fixture registers stand in for the database: `resolveReferencesInFixture`
 * mirrors production's `(prefix, digits)` reference semantics over the corpus's
 * own candidate rows, so a case whose reference genuinely resolves is resolved
 * here too.
 *
 * The deterministic engine is deliberately NOT weakened for the benchmark. Cases
 * where it wins (a project number, a full name, a confirmed thread, an exact
 * register reference) are marked `canonical` and are the control group: Jev
 * must never be asked on them.
 */

import { associateCommunication, type AssociationResult } from '../../src/renderer/lib/communications/association';
import { PROJECTS, ENTITY_CANDIDATES, knownContactsMap, projectRefs } from './context';
import type { BenchCase } from './corpus';

export interface ReferenceMatch {
  reference: string;
  projectId: string;
  projectName: string;
}

/** `RFI-031` / `rfi 31` / `RFI031` → one comparison, exactly as production does. */
function squashRef(value: string): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s\-_./]+/g, '')
    .replace(/\d+/g, (digits) => String(Number(digits)));
}

const REFERENCE_RE = /\b(RFI|CO|AF|RISK|FSP|TIL|ÁH)-?\s?(\d{1,4})\b/gi;

/**
 * Resolve the references a message names against the fixture's register rows.
 * Mirrors `resolveReferencesToProjects` (which reads the real rows over IPC)
 * with the same comparison, so the baseline sees the same signals production
 * would see on this corpus.
 */
export function resolveReferencesInFixture(text: string): ReferenceMatch[] {
  const out: ReferenceMatch[] = [];
  const seen = new Set<string>();
  const rows: Array<{ label: string; projectId: string }> = [];
  for (const [projectId, candidates] of Object.entries(ENTITY_CANDIDATES)) {
    for (const c of candidates) rows.push({ label: c.label, projectId });
  }
  for (const match of String(text ?? '').matchAll(REFERENCE_RE)) {
    const wanted = squashRef(`${match[1]}-${match[2]}`);
    for (const row of rows) {
      const labelRef = String(row.label).split(/[\s—]/)[0];
      if (squashRef(labelRef) !== wanted) continue;
      const key = `${match[1]}-${match[2]}|${row.projectId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        reference: `${match[1].toUpperCase()}-${String(match[2]).padStart(3, '0')}`,
        projectId: row.projectId,
        projectName: PROJECTS.find((p) => p.id === row.projectId)?.name ?? '',
      });
    }
  }
  return out;
}

export interface BaselineRow {
  caseId: string;
  /** What the deterministic engine decoded from the message. */
  state: AssociationResult['state'];
  projectId: string | null;
  source: AssociationResult['source'];
  evidence: string;
  entityProjects: ReferenceMatch[];
  /** True when deterministic settled it: a project number, name, thread, reference or abbreviation. */
  canonical: boolean;
  /** Correctness against the corpus ground truth. */
  verdict: 'correct' | 'miss' | 'wrong_project';
}

export function runBaseline(cases: BenchCase[]): BaselineRow[] {
  return cases.map((c) => {
    const threadId = c.threadProjectId ? `thread:${c.id}` : '';
    const entityProjects = [
      ...resolveReferencesInFixture(`${c.subject}\n${c.body}`),
      ...(c.entityProjects ?? []),
    ];
    const result = associateCommunication({
      subject: c.subject,
      body: c.body,
      senderEmail: c.senderEmail,
      senderName: c.senderName,
      threadId,
      projects: projectRefs(),
      knownContacts: knownContactsMap(),
      threadProjects: c.threadProjectId ? new Map([[threadId, c.threadProjectId]]) : new Map(),
      entityProjects,
    });

    const expectedProject = c.expect.projectId ?? null;
    let verdict: BaselineRow['verdict'];
    if (result.state === 'trusted' && result.projectId && expectedProject && result.projectId === expectedProject) {
      verdict = 'correct';
    } else if (result.state === 'trusted' && result.projectId) {
      verdict = 'wrong_project';
    } else if (c.expect.association === 'trusted' && expectedProject) {
      verdict = 'miss';
    } else if (result.state === 'ambiguous' && c.expect.association === 'ambiguous') {
      verdict = 'correct';
    } else if (result.state === 'unresolved' && c.expect.association !== 'trusted') {
      verdict = 'correct';
    } else {
      verdict = 'miss';
    }

    return {
      caseId: c.id,
      state: result.state,
      projectId: result.projectId,
      source: result.source,
      evidence: result.evidence,
      entityProjects,
      // "Canonical" = the engine identified the project from a signal the product
      // trusts outright. Those cases must never reach a model.
      canonical: result.state === 'trusted',
      verdict,
    };
  });
}
