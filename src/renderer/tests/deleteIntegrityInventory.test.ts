/**
 * E2 — the complete destructive-delete inventory.
 *
 * P1-1C/1D. The A commit fixed the 13 chat/tool register deletes; this is the
 * audit of EVERY remaining delete path, including the UI-only commands that never
 * pass through the chat executor. A delete on a canonical user row must report
 * ROWS AFFECTED — 0 rows is "already gone", not a success — and the UI must read
 * that count before it toasts a completed removal.
 *
 * The tables below are the machine-readable inventory. A new Rust `*delete*`
 * command that is neither checked nor explicitly listed as a weaker category
 * fails this test, so the classification cannot drift.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const RUST_DIR = join(ROOT, 'src-tauri', 'src');
const RENDERER_DIR = join(ROOT, 'src', 'renderer');

function readRenderer(rel: string): string {
  return readFileSync(join(RENDERER_DIR, rel), 'utf8');
}

function walkRust(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkRust(full));
    else if (full.endsWith('.rs')) out.push(full);
  }
  return out;
}

/** Every `pub fn *delete*` in the Rust command layer, as `name -> full signature`. */
function rustDeleteFns(): Map<string, string> {
  const fns = new Map<string, string>();
  for (const file of walkRust(RUST_DIR)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/pub (?:async )?fn ([a-z0-9_]*delete[a-z0-9_]*)\s*\(([^)]*)\)\s*->\s*([^{\n]+)/g)) {
      fns.set(m[1], `${m[1]}(${m[2]}) -> ${m[3].trim()}`);
    }
  }
  return fns;
}

/**
 * The canonical user-data deletes. Each MUST return `Result<usize, String>` so a
 * zero-row delete can never be reported as success. The `where` column names the
 * caller surface so a reader can find the UI that reads the count.
 */
const CANONICAL: Record<string, string> = {
  project_delete: 'chat + Projects UI',
  task_delete: 'chat + Tasks UI',
  note_delete: 'chat + Notes UI',
  event_delete: 'chat + Calendar UI',
  rfi_delete: 'chat + RfiLog UI',
  risk_delete: 'chat + RiskRegister UI',
  submittal_delete: 'chat + Submittals UI',
  co_delete: 'chat + ChangeOrderRegister UI',
  transmittal_delete: 'chat + TransmittalRegister UI',
  contact_delete: 'chat + ContactsRegister UI',
  email_intel_delete: 'EmailRegister bulk delete',
  atlas_memory_delete: 'Memory surface',
  meeting_minutes_delete: 'MeetingMinutesDialog + Calendar',
  procurement_package_delete: 'ProcurementRegister UI',
  procurement_bidder_delete: 'ProcurementRegister UI',
  coordination_milestone_delete: 'CoordinationRegister UI',
  coordination_interface_delete: 'CoordinationRegister UI',
  finance_row_delete: 'chat + FinanceTracker UI',
  deliverable_delete: 'chat + Deliverables UI',
  cost_estimate_delete: 'chat + CostEstimate panel',
  time_entry_delete: 'chat + time tracking UI',
  artifact_delete: 'artifact workspace',
  scheduled_intent_delete: 'Commitments UI',
  entity_link_delete: 'API surface (link_entities)',
  rule_delete: 'Playbooks UI',
  discipline_delete: 'FinanceTracker UI',
  discipline_monthly_actuals_delete: 'FinanceTracker UI',
};

/**
 * A document/Notebook delete is still `rows affected !== success`, but it also
 * has to report DERIVED cleanup (index rows, files). It therefore returns a
 * report whose `removed` count is the same contract, plus a non-empty
 * `file_cleanup_errors` list when an app-owned file could not be unlinked. The
 * report is the STRONGER shape: it cannot claim a success that a zero row count
 * would contradict, and it cannot hide a partial file cleanup.
 */
const CANONICAL_REPORT: Record<string, string> = {
  knowledgebase_delete: 'Notebook UI (deleteKnowledgeBase helper)',
  knowledgebase_delete_document: 'Notebook + DigestModal (deleteKnowledgeBaseDocument helper)',
};

const REPORT_CONTRACTS: Record<string, string> = {
  knowledgebase_delete: 'KnowledgeBasePurgeReport',
  knowledgebase_delete_document: 'DocumentPurgeReport',
};


/**
 * Deliberately weaker contracts, with the reason they are safe. These are NOT
 * canonical user rows: a derived index, a dead table with no reader, or internal
 * bookkeeping. They are still allowed to report unconditional success, and that
 * is a documented decision — not an oversight.
 */
const WEAKER_CONTRACT: Record<string, string> = {
  embedding_delete_by_source: 'DERIVED — rebuildable vector index keyed by source',
  asset_delete: 'DERIVED — extracted text asset, rebuilt by the ingest worker',
  doc_notes_delete: 'INTERNAL — doc-notes table has no renderer consumer (dead)',
  conversation_delete: 'INTERNAL — AI conversation history, not a project record',
  agent_approval_delete: 'INTERNAL — transient approval bookkeeping',
  ref_tree_delete: 'INTERNAL — reference-tree cache for a document',
  task_delete_attachment: 'FILESYSTEM — confined attachment file, existence-checked',
  fs_delete: 'FILESYSTEM — scoped folder write, path-validated',
  system_fs_delete: 'FILESYSTEM — scoped folder write, path-validated',
};

function signatureOf(fns: Map<string, string>, name: string): string | undefined {
  return fns.get(name);
}

describe('E2 — every delete command is classified', () => {
  it('no Rust `*delete*` command is unclassified', () => {
    const fns = rustDeleteFns();
    const known = new Set([
      ...Object.keys(CANONICAL),
      ...Object.keys(CANONICAL_REPORT),
      ...Object.keys(WEAKER_CONTRACT),
    ]);
    const missing = [...fns.keys()].filter((n) => !known.has(n));
    expect(missing, `unclassified delete commands: ${missing.join(', ')}`).toEqual([]);
  });

  it('every canonical delete returns Result<usize, String>', () => {
    const fns = rustDeleteFns();
    const offenders: string[] = [];
    for (const name of Object.keys(CANONICAL)) {
      const sig = signatureOf(fns, name);
      if (!sig) { offenders.push(`${name}: NOT FOUND`); continue; }
      if (!/->\s*Result<\s*usize\s*,\s*String\s*>/.test(sig)) {
        offenders.push(`${name}: ${sig}`);
      }
    }
    expect(offenders, `canonical deletes missing a rows-affected contract:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('document/Notebook deletes carry the STRONGER purge-report contract', () => {
    const rust = readFileSync(join(RUST_DIR, 'commands', 'knowledge.rs'), 'utf8');
    const fns = rustDeleteFns();
    const offenders: string[] = [];
    for (const [name, report] of Object.entries(REPORT_CONTRACTS)) {
      const sig = signatureOf(fns, name);
      if (!sig) { offenders.push(`${name}: NOT FOUND`); continue; }
      if (!new RegExp(`->\\s*Result<\\s*${report}\\s*,\\s*String\\s*>`).test(sig)) {
        offenders.push(`${name}: ${sig} (expected ${report})`);
      }
      const structAt = rust.indexOf(`pub struct ${report}`);
      if (structAt === -1) { offenders.push(`${report}: struct missing`); continue; }
      const structBody = rust.slice(structAt, structAt + 900);
      for (const field of ['removed', 'embeddings_removed', 'file_cleanup_errors']) {
        if (!structBody.includes(field)) offenders.push(`${report}: missing ${field}`);
      }
    }
    expect(offenders, `purge reports are not the rows-affected + cleanup contract:\n${offenders.join('\n')}`).toEqual([]);
  });
});

describe('E2 — the UI-only delete paths read the count', () => {
  it('the typed ipc delete helper returns rows affected, not void', () => {
    const ipc = readRenderer('lib/ipc.ts');
    expect(ipc).toContain('tauriAdapter.invoke<number>(channel, { id })');
    expect(ipc).not.toContain('tauriAdapter.invoke<void>(channel, { id })');
  });

  it('every UI caller of a canonical delete checks the count before toasting success', () => {
    const checks: Array<[string, string[]]> = [
      ['pages/ProcurementRegister.tsx', ['const removed = await ipc.procurement.package.delete(', 'const removed = await ipc.procurement.bidder.delete(', 'deleteNothingChangedToast']],
      ['pages/CoordinationRegister.tsx', ['const removed = await ipc.coordination.interface.delete(', 'const removed = await ipc.coordination.milestone.delete(', 'Engu var breytt']],
      ['pages/EmailRegister.tsx', ['await Promise.all([...selectedIds].map((id) => ipc.emailIntel.delete(id)))', 'results.filter((n) => n > 0).length']],
      ['components/meetings/MeetingMinutesDialog.tsx', ['const removed = await ipc.meetingMinutes.delete(editingNoteId)']],
      ['pages/Playbooks.tsx', ['const removed = await ipc.rule.delete(id)']],
      ['components/project/FinanceTracker.tsx', ["tauriAdapter.invoke<number>('discipline:delete'"]],
      ['pages/Notebook.tsx', ['deleteKnowledgeBaseDocument(docId)', 'deleteKnowledgeBase(kbId)', 'report.removed']],
      ['components/notebook/DigestModal.tsx', ['deleteKnowledgeBaseDocument(doc.id)', 'report.removed']],
      // The work-product workspace: the command existed since 3.69.0 with no UI
      // caller at all, so the library could only grow. The surface must offer
      // the control AND read the rows affected before it toasts a removal.
      ['components/artifacts/ArtifactWorkspace.tsx', ['const removed = await artifactService.remove(', 'artifactDeleteMissing', 'data-testid="artifact-delete"']],
    ];
    for (const [file, needles] of checks) {
      const src = readRenderer(file);
      for (const needle of needles) {
        expect(src, `${file} must contain: ${needle}`).toContain(needle);
      }
    }
  });
});
