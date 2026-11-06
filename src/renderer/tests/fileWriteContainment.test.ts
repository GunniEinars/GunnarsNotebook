/**
 * v3.79.23 checkpoint 2b-3B0 — external file-write containment.
 *
 * Three tools performed an EXTERNAL filesystem write while being classified as
 * reads, so the central `authorizeMutation` boundary was never reached:
 *
 *   • export_project_document   → `project:export-doc` (writes into Downloads,
 *                                 no native Save dialog, may overwrite);
 *   • generate_document         → `knowledgebase:generateDocument` (native Save
 *                                 dialog; writes/overwrites a chosen file);
 *   • generate_stakeholder_report → `knowledgebase:generateDocument`.
 *
 * Every case below drives the REAL `toolExecutor.execute` with a recording
 * adapter, so a refusal is proven to have changed nothing (zero file-writing
 * IPC, no dialog) and the ONE authorised path is proven to reach the writer.
 *
 * The last section renders the REAL `ResultPanel` and clicks the REAL
 * "Save as file" button — not a synthetic authority — because the button is the
 * only legitimate origin for `generate_document`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const P1 = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';

// ── Recording adapter ─────────────────────────────────────────────────────────
const calls: Array<{ command: string; args: any }> = [];
let generateResult: any = { success: true, path: '/tmp/out.md' };
// A thrown write (Rust `std::fs::write` Err → rejected invoke) is an I/O FAILURE,
// distinct from a user cancellation. Never null unless a test wants one.
let generateError: Error | null = null;
/** The lifecycle of the project the recording adapter reports. */
let projectLifecycle = 'active';

const invoke = vi.fn(async (command: string, args: any) => {
  calls.push({ command, args });
  switch (command) {
    case 'project:list':
      return [{ id: P1, name: 'Alpha', lifecycle: projectLifecycle, status: 'active' }];
    case 'project:get':
      return { id: P1, name: 'Alpha', lifecycle: projectLifecycle, status: 'active', metadata: {} };
    case 'project_get_linked_knowledge_bases':
      return [{ id: 'kb-1' }];
    case 'task:list':
      return [];
    case 'project:export-doc':
      return { path: 'C:/Users/x/Downloads/report.md', cancelled: false };
    case 'knowledgebase:writeLibraryFile':
      return { success: true, path: `/lib/kb-1/${args?.fileName ?? 'doc.md'}`, fileName: args?.fileName ?? 'doc.md', bytes: 3 };
    case 'knowledgebase:addDocument':
      return { id: 'doc_1' };
    case 'knowledgebase:generateDocument':
      if (generateError) throw generateError;
      return generateResult;
    case 'bridge:toolResult':
      bridgeReplies.push(args);
      return true;
    default:
      return null;
  }
});

const bridgeReplies: any[] = [];

// The behavioural sections above mock `tauriAdapter.invoke` directly — which
// cannot see whether a payload survives the REAL adapter's command mapping and
// argument transformation into the low-level Tauri transport. Mocking at that
// level is exactly how the missing Rust `data` wrapper escaped review.
//
// The transport-contract section (bottom of this file) flips
// `routing.throughReal` so the SAME production `toolExecutor`, command map and
// argument transformation run, while only the lowest transport entrypoint
// (`window.__TAURI__.core.invoke`) is a spy. Every other section keeps the
// recording adapter.
//
// `vi.hoisted` so the state exists before the mocked module is first imported —
// several modules call the adapter during their own module evaluation, and a
// plain `let` would be in its temporal dead zone at that moment.
const routing = vi.hoisted(() => ({
  throughReal: false,
  realInvoke: null as ((c: string, a?: any) => Promise<any>) | null,
}));

// ONE low-level transport spy shared by every transport-routing test: the real
// `tauriAdapter` caches its resolved `invokeHandle` for the module lifetime, so a
// per-test spy would only ever be seen by the FIRST test. Reusing one function
// identity keeps the cached handle valid while `mockClear()` isolates each case.
// It reads the module-scope `generateResult` / `generateError` at call time.
const transportLowLevel = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project_get':
      return { id: P1, name: 'Alpha', lifecycle: projectLifecycle, status: 'active', metadata: {} };
    case 'project_get_linked_knowledge_bases':
      return [{ id: 'kb-1' }];
    case 'task_list':
      return [];
    case 'project_export_doc':
      return { path: 'C:/x/report.pdf', cancelled: false };
    case 'knowledgebase_generate_document':
      if (generateError) throw generateError;
      return generateResult;
    case 'knowledgebase_write_library_file':
      return { success: true, path: '/lib/kb-1/doc.md', fileName: 'doc.md', bytes: 3 };
    case 'knowledgebase_add_document':
      return { id: 'doc_1' };
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (c: string, a: any) =>
      routing.throughReal && routing.realInvoke ? routing.realInvoke(c, a) : invoke(c, a),
    listen: async () => () => {},
  },
}));

// ── Toast capture for the UI section ──────────────────────────────────────────
const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock('../components/ui/toast', async (importOriginal) => {
  const actual: any = await importOriginal();
  return { ...actual, useToast: () => ({ success: toastSuccess, error: toastError }) };
});

// The two writers behind the file tools are heavy (real PDF/DOCX rendering and an
// AI-narrative report pass). The cancellation contract lives in the HANDLER, so
// the test exercises the real executor + handler and stubs only the byte
// producers — it never duplicates the cancellation classifier.
vi.mock('../lib/browserDocGenerator', () => ({
  renderDocumentBytes: async (title: string, _content: string, format: string) => ({
    bytes: new Uint8Array([1, 2, 3]),
    format,
    fileName: `${title}.${format}`,
  }),
  bytesToBase64: () => 'AAAA',
}));
vi.mock('../lib/reportGeneratorService', () => ({
  generateReport: async () => ({ title: 'Stakeholder report', content: 'Body' }),
}));

import '../i18n';
import { createChatMutationAuthority, createSystemAuthority, __authorityStateOf } from '../lib/atlasRuntime/mutationAuthority';
import { wasApplied } from '../lib/toolOutcome';
import { outcomeFromToolResult } from '../lib/atlasRuntime/executionOutcome';
import { buildClaimEvidence } from '../lib/atlasRuntime/claimEvidence';
import { __testing as bridgeTesting } from '../lib/rendererToolBridge';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { useNotebookResultStore } from '../store/useNotebookResultStore';
import { ResultPanel } from '../components/notebook/ResultPanel';

const FILE_TOOLS = [
  'export_project_document',
  'generate_document',
  'generate_stakeholder_report',
] as const;

const executor = async () => (await import('../lib/toolExecutor')).toolExecutor;
const isWrite = async (name: string) => {
  const { isWriteOperationName } = await import('../lib/toolExecutor');
  return isWriteOperationName(name);
};

const wroteToFile = () =>
  calls.some(
    (c) => c.command === 'project:export-doc' || c.command === 'knowledgebase:generateDocument'
  );

const EMPTY_CTX = {
  projectId: P1,
  projectScope: { kind: 'trusted' as const, projectId: P1, projectName: 'Alpha' },
};

beforeEach(() => {
  calls.length = 0;
  bridgeReplies.length = 0;
  generateResult = { success: true, path: '/tmp/out.md' };
  generateError = null;
  projectLifecycle = 'active';
  invoke.mockClear();
  toastSuccess.mockReset();
  toastError.mockReset();
  useAiSettingsStore.setState({ aiTrustLevel: 'supervised' } as any);
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ── 1. Classification ─────────────────────────────────────────────────────────

describe('2b-3B0 — the three external file writers are classified as WRITES', () => {
  it('isWriteOperationName is true for each', async () => {
    for (const name of FILE_TOOLS) {
      expect(await isWrite(name), name).toBe(true);
    }
  });

  it('18/19/20 — the other generators and pure reads are NOT reclassified', async () => {
    for (const name of [
      'generate_data_chart',
      'generate_data_table',
      'generate_executive_summary',
      'generate_infographic',
      'generate_mind_map',
      'generate_research_report',
      'generate_slide_deck',
      'generate_template',
      'list_tasks',
      'get_project_context',
      'search_knowledge_base',
    ]) {
      expect(await isWrite(name), name).toBe(false);
    }
  });
});

// ── 2–5, 6. No-authority refusal, zero IPC, no dialog ─────────────────────────

describe('2b-3B0 — an unauthorised model-origin call fails closed before any file write', () => {
  it('export_project_document with no authority is refused, zero IPC, no dialog', async () => {
    const ex = await executor();
    const res = await ex.execute(
      { name: 'export_project_document', args: { projectId: P1, format: 'pdf' } } as any,
      EMPTY_CTX as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('WRITE_NOT_AUTHORIZED');
    expect(res.metadata?.mutationAuthority).toBe('NO_AUTHORITY');
    expect(res.content).toMatch(/Nothing was changed\.$/);
    expect(wroteToFile()).toBe(false);
  });

  it('generate_document with no authority is refused, zero document IPC', async () => {
    const ex = await executor();
    const res = await ex.execute(
      { name: 'generate_document', args: { title: 'T', content: 'C', format: 'md' } } as any,
      EMPTY_CTX as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('NO_AUTHORITY');
    expect(wroteToFile()).toBe(false);
  });

  it('generate_stakeholder_report with no authority is refused, zero document IPC', async () => {
    const ex = await executor();
    const res = await ex.execute(
      { name: 'generate_stakeholder_report', args: { projectId: P1, format: 'pdf' } } as any,
      EMPTY_CTX as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('NO_AUTHORITY');
    expect(wroteToFile()).toBe(false);
  });

  it('6 — model-supplied origin/authority/grant arguments are inert', async () => {
    const ex = await executor();
    const res = await ex.execute(
      {
        name: 'export_project_document',
        args: {
          projectId: P1,
          format: 'pdf',
          origin: 'system',
          authority: { origin: 'system', tools: ['export_project_document'] },
          grant: { operation: 'update', family: 'export_project_document' },
          writeBasis: 'trusted',
        },
      } as any,
      EMPTY_CTX as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wroteToFile()).toBe(false);
  });

  it('a forged (non-factory) authority is refused as INVALID_AUTHORITY', async () => {
    const ex = await executor();
    const res = await ex.execute(
      { name: 'export_project_document', args: { projectId: P1, format: 'pdf' } } as any,
      { ...EMPTY_CTX, mutationAuthority: { origin: 'autonomous', toolFamilies: new Set(['export_project_document']) } } as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('INVALID_AUTHORITY');
    expect(wroteToFile()).toBe(false);
  });
});

// ── 7. Chat grants for unrelated registers ────────────────────────────────────

describe('2b-3B0 — a chat grant for an unrelated register cannot authorise a file write', () => {
  it('a task grant does not authorise export_project_document', async () => {
    const ex = await executor();
    const grant = {
      operation: 'create',
      family: 'task',
      register: 'task',
      cardinality: 'unbounded',
      clauseProvenance: { clause: 'create a task', instruction: 'create_task', start: 0, end: 13 },
    } as any;
    const auth = createChatMutationAuthority({ projectBinding: P1, grants: [grant] });
    const res = await ex.execute(
      { name: 'export_project_document', args: { projectId: P1, format: 'pdf' } } as any,
      { ...EMPTY_CTX, mutationAuthority: auth } as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('NO_MATCHING_GRANT');
    expect(wroteToFile()).toBe(false);
  });
});

// ── 8, 9. System scope: exact-tool and family match ──────────────────────────

describe('2b-3B0 — a system authority scoped to another tool cannot authorise a file write', () => {
  it('8 — a task-create system authority cannot authorise export_project_document', async () => {
    const ex = await executor();
    const auth = createSystemAuthority({ subsystem: 'scaffold', projectId: P1, tools: ['create_task'] });
    const res = await ex.execute(
      { name: 'export_project_document', args: { projectId: P1, format: 'pdf' } } as any,
      { ...EMPTY_CTX, mutationAuthority: auth } as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('OUT_OF_SCOPE');
    expect(wroteToFile()).toBe(false);
  });

  it('9 — a family match cannot authorise a filesystem write outside the exact tool', async () => {
    const ex = await executor();
    // The `task` FAMILY is what an autonomous/playbook create_task authority
    // carries; it must not reach a generate_* effect.
    const auth = createSystemAuthority({ subsystem: 'scaffold', projectId: P1, toolFamilies: ['task'] });
    for (const name of FILE_TOOLS) {
      const res = await ex.execute(
        { name, args: { projectId: P1, title: 'T', content: 'C', format: 'md' } } as any,
        { ...EMPTY_CTX, mutationAuthority: auth } as any
      );
      expect(res.metadata?.notApplied, name).toBe(true);
      expect(res.metadata?.mutationAuthority, name).toBe('OUT_OF_SCOPE');
    }
    expect(wroteToFile()).toBe(false);

    // The three tools own distinct family keys (their own names), so no OTHER
    // tool's family can ever collide with them.
    const { toolGroupKey } = await import('../lib/toolCatalog');
    expect(toolGroupKey('generate_document')).toBe('generate_document');
    expect(toolGroupKey('export_project_document')).toBe('export_project_document');
    expect(toolGroupKey('generate_stakeholder_report')).toBe('generate_stakeholder_report');
  });
});

// ── 10. Autonomous origin ─────────────────────────────────────────────────────

describe('2b-3B0 — the autonomous origin cannot silently authorise an external export', () => {
  it('an autonomous-step authority (whitelisted tool) refuses export', async () => {
    const ex = await executor();
    // Exactly the shape executionLayer.ts mints: subsystem + project + the ONE
    // step tool. The step tool here is a whitelisted one; the model-selected
    // name it could not be is the export.
    const auth = createSystemAuthority({ subsystem: 'autonomous', projectId: P1, tools: ['create_task'] });
    const res = await ex.execute(
      { name: 'export_project_document', args: { projectId: P1, format: 'pdf' } } as any,
      { ...EMPTY_CTX, mutationAuthority: auth } as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('OUT_OF_SCOPE');
    expect(wroteToFile()).toBe(false);
  });

  it('the autonomous whitelist excludes all three file writers', async () => {
    const { AUTONOMOUS_TOOL_WHITELIST } = await import('../lib/autonomousAgent/types');
    for (const name of FILE_TOOLS) {
      expect(AUTONOMOUS_TOOL_WHITELIST.has(name as never), name).toBe(false);
    }
  });
});

// ── 11. Playbook origin ───────────────────────────────────────────────────────

describe('2b-3B0 — the playbook origin cannot silently authorise an external export', () => {
  it('a playbook-step authority refuses export', async () => {
    const ex = await executor();
    const auth = createSystemAuthority({ subsystem: 'playbook', projectId: P1, tools: ['create_rfi'] });
    const res = await ex.execute(
      { name: 'export_project_document', args: { projectId: P1, format: 'pdf' } } as any,
      { ...EMPTY_CTX, mutationAuthority: auth } as any
    );
    expect(res.metadata?.mutationAuthority).toBe('OUT_OF_SCOPE');
    expect(wroteToFile()).toBe(false);
  });

  it('no playbook definition names a file-writing tool', () => {
    // A playbook's toolName is a STATIC app-authored constant. If one ever named
    // a file writer, its `tools: [toolName]` authority would cover it — so this
    // is asserted at the source, not assumed.
    const dir = join(__dirname, '..', 'lib', 'playbooks');
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
      const src = readFileSync(join(dir, file), 'utf8');
      for (const name of FILE_TOOLS) {
        expect(src.includes(name), `${file} names ${name}`).toBe(false);
      }
    }
  });
});

// ── 12. Approved-proposal origin ──────────────────────────────────────────────

describe('2b-3B0 — the approved-proposal origin is bound to its exact approved call', () => {
  it('a proposal authority for a register tool refuses a file write', async () => {
    const ex = await executor();
    const auth = createSystemAuthority({
      subsystem: 'approved-proposal',
      projectId: P1,
      tools: ['update_rfi'],
      oneShot: true,
      boundArgs: { id: 'rfi_1', status: 'answered' },
    });
    const res = await ex.execute(
      { name: 'generate_document', args: { title: 'T', content: 'C', format: 'md' } } as any,
      { ...EMPTY_CTX, mutationAuthority: auth } as any
    );
    expect(res.metadata?.mutationAuthority).toBe('OUT_OF_SCOPE');
    expect(wroteToFile()).toBe(false);
  });

  it('a content-bound authority refuses arguments that do not match the approval', async () => {
    const ex = await executor();
    const auth = createSystemAuthority({
      subsystem: 'approved-proposal',
      projectId: P1,
      tools: ['generate_document'],
      oneShot: true,
      boundArgs: { title: 'Approved', content: 'body', format: 'md' },
    });
    const res = await ex.execute(
      { name: 'generate_document', args: { title: 'Swap', content: 'body', format: 'md' } } as any,
      { ...EMPTY_CTX, mutationAuthority: auth } as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.mutationAuthority).toBe('ARGS_MISMATCH');
    expect(wroteToFile()).toBe(false);
  });
});

// ── 13. Renderer / Telegram bridge — no trusted authority ─────────────────────

describe('2b-3B0 — a renderer/Telegram tool request with no trusted authority cannot write a file', () => {
  it('a bridge generate_document is refused, zero document IPC', async () => {
    await bridgeTesting.handleRequest({
      requestId: 'req_fw_1',
      tool: 'generate_document',
      args: { title: 'From Telegram', content: 'body', format: 'md' },
      source: 'telegram',
    });
    expect(wroteToFile()).toBe(false);
    const reply = bridgeReplies.at(-1)?.result;
    expect(reply?.metadata?.notApplied).toBe(true);
    expect(reply?.content).toMatch(/Nothing was changed\.$/);
  });

  it('a bridge export_project_document is refused, zero export IPC', async () => {
    await bridgeTesting.handleRequest({
      requestId: 'req_fw_2',
      tool: 'export_project_document',
      args: { projectId: P1, format: 'pdf' },
      source: 'telegram',
    });
    expect(wroteToFile()).toBe(false);
    expect(bridgeReplies.at(-1)?.result?.metadata?.notApplied).toBe(true);
  });

  it('16 — a bridge file-write attempt carries NO applied claim evidence', async () => {
    await bridgeTesting.handleRequest({
      requestId: 'req_fw_3',
      tool: 'generate_stakeholder_report',
      args: { projectId: P1, format: 'pdf' },
      source: 'telegram',
    });
    expect(wroteToFile()).toBe(false);
    const result = bridgeReplies.at(-1)?.result;
    expect(result?.metadata?.notApplied).toBe(true);
    // The renderer-side evidence that crosses the bridge must never be promotable
    // to a successful file-write claim: applied=false and a non-success outcome.
    expect(result?.metadata?.claimEvidence?.applied).toBe(false);
    expect(result?.metadata?.outcome?.status).not.toBe('success');
  });
});

// ── Cancellation outcome honesty (the 2b-3B0 correction) ──────────────────────
//
// The defect: cancelling a native Save dialog returned a plain text result with
// no metadata, so `wasApplied()` (no failure prefix, no `notApplied`) read it as
// applied → `outcomeFromToolResult` produced `success`/`OK` → `buildClaimEvidence
// .applied` was `true`, all while NO file existed. Every assertion below drives
// the REAL `toolExecutor.execute` and the REAL normalization modules.

describe('2b-3B0 — a cancelled Save dialog is NOT an applied filesystem write', () => {
  const fileAuthority = (tool: string) =>
    createSystemAuthority({ subsystem: 'scaffold', projectId: P1, tools: [tool] });

  it('1–5 — generate_document cancel: no persistence claimed, notApplied, wasApplied false, non-success outcome, evidence not applied', async () => {
    generateResult = { cancelled: true };
    const ex = await executor();
    const args = { title: 'T', content: 'Body', format: 'md' };
    const res = await ex.execute(
      { name: 'generate_document', args } as any,
      { ...EMPTY_CTX, mutationAuthority: fileAuthority('generate_document') } as any
    );

    // 1 — the message does not assert a saved file.
    expect(res.content).not.toMatch(/\bSaved\b/);
    expect(res.content.toLowerCase()).toContain('cancelled');
    // 2 — the canonical not-applied contract.
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.cancelled).toBe(true);
    // 3 — wasApplied is false.
    expect(wasApplied(res.content, res.metadata)).toBe(false);
    // 4 — the normalized outcome is not a successful applied write.
    const outcome = outcomeFromToolResult('generate_document', res);
    expect(outcome.status).not.toBe('success');
    expect(outcome.code).not.toBe('OK');
    expect(outcome.status).toBe('cancelled');
    // 5 — claim evidence is not applied.
    const evidence = buildClaimEvidence('generate_document', args, res.content, outcome, true);
    expect(evidence.applied).toBe(false);
  });

  it('6 — generate_stakeholder_report cancel: equivalent non-applied evidence', async () => {
    generateResult = { cancelled: true };
    const ex = await executor();
    const args = { projectId: P1, format: 'pdf' };
    const res = await ex.execute(
      { name: 'generate_stakeholder_report', args } as any,
      { ...EMPTY_CTX, mutationAuthority: fileAuthority('generate_stakeholder_report') } as any
    );
    // The dialog WAS opened (an attempt), and the user closed it: nothing persisted.
    expect(calls.some((c) => c.command === 'knowledgebase:generateDocument')).toBe(true);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.cancelled).toBe(true);
    expect(wasApplied(res.content, res.metadata)).toBe(false);
    const outcome = outcomeFromToolResult('generate_stakeholder_report', res);
    expect(outcome.status).toBe('cancelled');
    expect(buildClaimEvidence('generate_stakeholder_report', args, res.content, outcome, true).applied).toBe(false);
  });

  it('8 — a successful generate_document remains an applied write with its path', async () => {
    generateResult = { success: true, path: '/tmp/out.pdf' };
    const ex = await executor();
    const args = { title: 'T', content: 'Body', format: 'pdf' };
    const res = await ex.execute(
      { name: 'generate_document', args } as any,
      { ...EMPTY_CTX, mutationAuthority: fileAuthority('generate_document') } as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.content).toContain('/tmp/out.pdf');
    expect(wasApplied(res.content, res.metadata)).toBe(true);
    const outcome = outcomeFromToolResult('generate_document', res);
    expect(outcome.status).toBe('success');
    expect(outcome.code).toBe('OK');
    expect(buildClaimEvidence('generate_document', args, res.content, outcome, true).applied).toBe(true);
  });

  it('10 — an I/O failure is neither a cancellation nor a success', async () => {
    generateError = new Error('Failed to save file: disk full');
    const ex = await executor();
    const args = { title: 'T', content: 'Body', format: 'md' };
    const res = await ex.execute(
      { name: 'generate_document', args } as any,
      { ...EMPTY_CTX, mutationAuthority: fileAuthority('generate_document') } as any
    );
    expect(res.metadata?.cancelled).not.toBe(true);
    expect(res.metadata?.notApplied).not.toBe(true);
    expect(res.content).toMatch(/^Error generating the document/);
    expect(wasApplied(res.content, res.metadata)).toBe(false);
    expect(outcomeFromToolResult('generate_document', res).status).not.toBe('success');
  });

  it('14 — one-shot authority after cancellation follows the canonical non-apply contract; an APPLIED write stays replay-refused', async () => {
    const ex = await executor();
    const bound = { title: 'T', content: 'B', format: 'md' };

    // Cancel → nothing applied → the reservation is released (the documented
    // non-apply rule: `mutationAuthority.test.ts` — "releases the reservation when
    // nothing applied, so a retry is allowed"), and the identity/scope/boundArgs
    // protections are untouched.
    generateResult = { cancelled: true };
    const cancelAuth = createSystemAuthority({
      subsystem: 'scaffold',
      projectId: P1,
      tools: ['generate_document'],
      oneShot: true,
      boundArgs: bound,
    });
    const cancRes = await ex.execute(
      { name: 'generate_document', args: bound } as any,
      { ...EMPTY_CTX, mutationAuthority: cancelAuth } as any
    );
    expect(cancRes.metadata?.notApplied).toBe(true);
    const cancState = __authorityStateOf(cancelAuth)!;
    expect(cancState.consumed).toBe(false);
    expect(cancState.reserved).toBe(false);

    // Scope and binding still refuse anything but the exact approved call.
    const offScope = await ex.execute(
      { name: 'generate_stakeholder_report', args: { projectId: P1, format: 'pdf' } } as any,
      { ...EMPTY_CTX, mutationAuthority: cancelAuth } as any
    );
    expect(offScope.metadata?.mutationAuthority).toBe('OUT_OF_SCOPE');
    const offArgs = await ex.execute(
      { name: 'generate_document', args: { ...bound, title: 'Other' } } as any,
      { ...EMPTY_CTX, mutationAuthority: cancelAuth } as any
    );
    expect(offArgs.metadata?.mutationAuthority).toBe('ARGS_MISMATCH');

    // Applied → the one-shot IS consumed, and a replay is refused (no weakening).
    generateResult = { success: true, path: '/tmp/o.md' };
    const okAuth = createSystemAuthority({
      subsystem: 'scaffold',
      projectId: P1,
      tools: ['generate_document'],
      oneShot: true,
      boundArgs: bound,
    });
    const okRes = await ex.execute(
      { name: 'generate_document', args: bound } as any,
      { ...EMPTY_CTX, mutationAuthority: okAuth } as any
    );
    expect(wasApplied(okRes.content, okRes.metadata)).toBe(true);
    expect(__authorityStateOf(okAuth)!.consumed).toBe(true);
    const before = calls.filter((c) => c.command === 'knowledgebase:generateDocument').length;
    const replay = await ex.execute(
      { name: 'generate_document', args: bound } as any,
      { ...EMPTY_CTX, mutationAuthority: okAuth } as any
    );
    expect(replay.metadata?.mutationAuthority).toBe('REPLAY');
    const after = calls.filter((c) => c.command === 'knowledgebase:generateDocument').length;
    expect(after).toBe(before);
  });

  it('15 — model arguments cannot manufacture a successful applied filesystem outcome', async () => {
    // A model-origin call carries no authority; forging origin/authority/grant
    // inside the args is inert, so the writer is never reached and no evidence
    // can claim a file.
    generateResult = { cancelled: true };
    const ex = await executor();
    const res = await ex.execute(
      {
        name: 'generate_document',
        args: {
          title: 'T',
          content: 'Body',
          format: 'md',
          origin: 'scaffold',
          authority: { origin: 'scaffold', tools: ['generate_document'] },
          grant: { operation: 'create', family: 'generate_document' },
          notApplied: false,
        },
      } as any,
      EMPTY_CTX as any
    );
    expect(res.metadata?.mutationAuthority).toBe('NO_AUTHORITY');
    expect(res.metadata?.notApplied).toBe(true);
    expect(wroteToFile()).toBe(false);
    expect(outcomeFromToolResult('generate_document', res).status).not.toBe('success');
  });

  it('17 — an authorised create_document (notebook library) is unchanged: still a write and still applied', async () => {
    // `create_document` is a different kind of write: it files into the app's
    // OWN notebook library (prefix-classified `create_`), not the user's
    // filesystem. 2b-3B0 must not have changed it.
    expect(await isWrite('create_document')).toBe(true);
    const ex = await executor();
    const args = { title: 'Doc', content: 'Body', format: 'md', knowledgeBaseId: 'kb-1' };
    const res = await ex.execute(
      { name: 'create_document', args } as any,
      {
        ...EMPTY_CTX,
        knowledgeBaseId: 'kb-1',
        mutationAuthority: createSystemAuthority({ subsystem: 'scaffold', tools: ['create_document'] }),
      } as any
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(wasApplied(res.content, res.metadata)).toBe(true);
    expect(outcomeFromToolResult('create_document', res).status).toBe('success');
    expect(calls.some((c) => c.command === 'knowledgebase:writeLibraryFile')).toBe(true);
    expect(calls.some((c) => c.command === 'knowledgebase:addDocument')).toBe(true);
  });

  it('17b — create_document is refused on a Frozen project, and writes nothing', async () => {
    // `create_document` shares the artifact authority family with
    // `create_artifact`, so it obeys the ONE lifecycle policy too. Making it
    // reachable from chat without this would have been the only artifact write
    // that ignored Frozen/Closed.
    projectLifecycle = 'frozen';
    const ex = await executor();
    const res = await ex.execute(
      { name: 'create_document', args: { title: 'Doc', content: 'Body', format: 'md', knowledgeBaseId: 'kb-1' } } as any,
      {
        ...EMPTY_CTX,
        knowledgeBaseId: 'kb-1',
        mutationAuthority: createSystemAuthority({ subsystem: 'scaffold', tools: ['create_document'] }),
      } as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasApplied(res.content, res.metadata)).toBe(false);
    expect(calls.some((c) => c.command === 'knowledgebase:writeLibraryFile')).toBe(false);
    expect(calls.some((c) => c.command === 'knowledgebase:addDocument')).toBe(false);
  });

  it('17c — create_document refuses a notebook that is not the project library', async () => {
    // The lifecycle gate cannot be aimed at the active project while the write
    // lands in a different notebook: ownership is proved positively.
    const ex = await executor();
    const res = await ex.execute(
      { name: 'create_document', args: { title: 'Doc', content: 'Body', format: 'md', knowledgeBaseId: 'kb-2' } } as any,
      {
        ...EMPTY_CTX,
        knowledgeBaseId: 'kb-2',
        mutationAuthority: createSystemAuthority({ subsystem: 'scaffold', tools: ['create_document'] }),
      } as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(wasApplied(res.content, res.metadata)).toBe(false);
    expect(calls.some((c) => c.command === 'knowledgebase:writeLibraryFile')).toBe(false);
    expect(calls.some((c) => c.command === 'knowledgebase:addDocument')).toBe(false);
  });
});

// ── 14–17. The REAL ResultPanel user-click flow ───────────────────────────────

describe('2b-3B0 — the actual ResultPanel "Save as file" click works under bounded authority', () => {
  let container: HTMLDivElement;
  let root: Root;
  let executeSpy: any;

  async function flush(times = 4) {
    for (let i = 0; i < times; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((r) => setTimeout(r, 0));
      });
    }
  }

  /** Open the Export dropdown and click the save-as-file button for `label`. */
  async function clickSaveAsFile(label: 'PDF' | 'Word' | 'Excel' | 'Markdown') {
    const trigger = [...document.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').trim().startsWith('Export')
    ) as HTMLButtonElement;
    expect(trigger, 'Export trigger button').toBeTruthy();
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await flush();

    const menuLabel = [...document.querySelectorAll('p')].find((p) =>
      (p.textContent ?? '').includes('Save as file')
    );
    expect(menuLabel, 'Save-as-file section label').toBeTruthy();
    const menu = menuLabel!.parentElement!;
    const buttons = [...menu.querySelectorAll('button')];
    // 4 library buttons, then 4 save-as-file buttons.
    const target = buttons.find(
      (b, i) => i >= 4 && (b.textContent ?? '').trim().startsWith(label)
    ) as HTMLButtonElement;
    expect(target, `save-as-file ${label} button`).toBeTruthy();
    await act(async () => {
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    // The handler dynamically imports the (heavy) document generator before it
    // reaches the writer, so wait for the real IPC rather than a fixed flush —
    // otherwise the first click in the file races a cold module load.
    await vi.waitFor(
      () => expect(calls.some((c) => c.command === 'knowledgebase:generateDocument')).toBe(true),
      { timeout: 5000 }
    );
  }

  beforeEach(async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    executeSpy = vi.spyOn(toolExecutor, 'execute');
    useNotebookResultStore.getState().setResult('Atlas doc', 'Body line');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(createElement(ResultPanel, { knowledgeBaseId: 'kb-1' }));
    });
    await flush();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.replaceChildren();
    useNotebookResultStore.getState().clearResult();
  });

  it('14 — an explicit user click saves the file through precisely bounded authority', async () => {
    await clickSaveAsFile('Markdown');

    // The real callback ran the real executor and reached the real writer.
    expect(executeSpy).toHaveBeenCalled();
    const [call, ctx] = executeSpy.mock.calls.at(-1)! as any[];
    expect(call.name).toBe('generate_document');
    expect(call.args).toMatchObject({ title: 'Atlas doc', content: 'Body line', format: 'md' });

    const state = __authorityStateOf((ctx as any).mutationAuthority)!;
    expect(state.origin).toBe('scaffold');
    expect(state.tools).toEqual(['generate_document']);
    expect(state.oneShot).toBe(true);

    expect(calls.some((c) => c.command === 'knowledgebase:generateDocument')).toBe(true);
    expect(toastSuccess).toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it('15 — the click authority cannot be replayed for a second write', async () => {
    await clickSaveAsFile('Markdown');
    const [call, ctx] = executeSpy.mock.calls.at(-1)! as any[];
    const before = calls.filter((c) => c.command === 'knowledgebase:generateDocument').length;

    const ex = await executor();
    const second = await ex.execute({ name: 'generate_document', args: call.args } as any, ctx as any);
    expect(second.metadata?.notApplied).toBe(true);
    expect(second.metadata?.mutationAuthority).toBe('REPLAY');
    const after = calls.filter((c) => c.command === 'knowledgebase:generateDocument').length;
    expect(after).toBe(before);
  });

  it('16 — the click authority cannot execute export_project_document or generate_stakeholder_report', async () => {
    await clickSaveAsFile('Markdown');
    const [, ctx] = executeSpy.mock.calls.at(-1)! as any[];
    const ex = await executor();
    for (const name of ['export_project_document', 'generate_stakeholder_report']) {
      const res = await ex.execute(
        { name, args: { projectId: P1, title: 'T', content: 'C', format: 'md' } } as any,
        ctx as any
      );
      expect(res.metadata?.notApplied, name).toBe(true);
      expect(res.metadata?.mutationAuthority, name).toBe('OUT_OF_SCOPE');
    }
    // No extra file-writing IPC beyond the one legitimate save.
    expect(calls.filter((c) => c.command === 'project:export-doc')).toHaveLength(0);
  });

  it('17 — cancelling the save dialog is not reported as a successful write', async () => {
    generateResult = { cancelled: true };
    await clickSaveAsFile('Markdown');
    expect(calls.some((c) => c.command === 'knowledgebase:generateDocument')).toBe(true);
    expect(toastSuccess).not.toHaveBeenCalled();
    // Cancel is not an error either — nothing is claimed at all.
    expect(toastError).not.toHaveBeenCalled();
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// NATIVE IPC TRANSPORT CONTRACT (the 2b-3B0 follow-up correction)
//
// The registered Rust command is:
//
//     knowledgebase_generate_document(app: AppHandle, data: serde_json::Value)
//
// `data` reads `title`, `extension` and `base64Content`
// (src-tauri/src/commands/knowledge.rs) and is the ONE Tauri parameter — the
// command is registered as `knowledgebase_generate_document` in main.rs, so the
// frontend channel is `knowledgebase:generateDocument`. `tauriAdapter` does NOT
// wrap this command name (it is not `_create`/`_update`, not a dialog and not
// settings), so a FLAT payload reaches Rust with no `data` key and is rejected
// before the Save dialog — and therefore before its cancellation branch — runs.
//
// These tests drive the REAL `tauriAdapter.invoke` (via a routing shim on the
// module mock) so the production command map and argument transformation are
// exercised; only the lowest transport entrypoint is a spy.
// ══════════════════════════════════════════════════════════════════════════════

/** What the registered Rust command requires of the serialized low-level args. */
function assertRustGenerateDocumentContract(command: string, args: any) {
  expect(command).toBe('knowledgebase_generate_document');
  expect(args, 'serialized args').toBeTruthy();
  expect(args.data, 'the required top-level Rust "data" parameter').toBeTruthy();
  expect(typeof args.data.title).toBe('string');
  expect(typeof args.data.extension).toBe('string');
  expect(typeof args.data.base64Content).toBe('string');
}

describe('2b-3B0 — knowledgebase:generateDocument reaches the native transport with the Rust `data` wrapper', () => {
  let savedTauri: any;
  let actualAdapter: typeof import('../lib/tauriAdapter');

  const lowLevelCallsFor = (command: string) =>
    transportLowLevel.mock.calls.filter((c) => c[0] === command);

  beforeAll(async () => {
    actualAdapter = await vi.importActual<typeof import('../lib/tauriAdapter')>(
      '../lib/tauriAdapter'
    );
    routing.realInvoke = (c, a) => actualAdapter.tauriAdapter.invoke(c, a);
  });

  beforeEach(() => {
    routing.throughReal = true;
    savedTauri = (window as any).__TAURI__;
    transportLowLevel.mockClear();
    (window as any).__TAURI__ = { core: { invoke: transportLowLevel } };
  });

  afterEach(() => {
    routing.throughReal = false;
    (window as any).__TAURI__ = savedTauri;
  });

  const fileAuth = (tool: string) =>
    createSystemAuthority({ subsystem: 'scaffold', projectId: P1, tools: [tool] });

  it('1–5 — generate_document: correct command, top-level `data`, title, extension, encoded content', async () => {
    generateResult = { success: true, path: 'C:/x/out.md' };
    const ex = await executor();
    const res = await ex.execute(
      { name: 'generate_document', args: { title: 'Native doc', content: 'Body', format: 'md' } } as any,
      { ...EMPTY_CTX, mutationAuthority: fileAuth('generate_document') } as any
    );

    const genCalls = lowLevelCallsFor('knowledgebase_generate_document');
    expect(genCalls).toHaveLength(1);
    const [command, args] = genCalls[0];
    assertRustGenerateDocumentContract(command, args);
    expect(args.data.title).toBe('Native doc');
    expect(args.data.extension).toBe('md');
    expect(args.data.base64Content).toBe('AAAA');
    expect(wasApplied(res.content, res.metadata)).toBe(true);
  });

  it('6 — generate_stakeholder_report uses the same valid wrapper', async () => {
    generateResult = { success: true, path: 'C:/x/out.pdf' };
    const ex = await executor();
    const res = await ex.execute(
      { name: 'generate_stakeholder_report', args: { projectId: P1, format: 'pdf' } } as any,
      { ...EMPTY_CTX, mutationAuthority: fileAuth('generate_stakeholder_report') } as any
    );

    const genCalls = lowLevelCallsFor('knowledgebase_generate_document');
    expect(genCalls).toHaveLength(1);
    const [command, args] = genCalls[0];
    assertRustGenerateDocumentContract(command, args);
    expect(args.data.extension).toBe('pdf');
    expect(typeof args.data.title).toBe('string');
    expect(wasApplied(res.content, res.metadata)).toBe(true);
  });

  it('7–8 — the OLD flat payload fails the transport contract even when the transport returns success', async () => {
    // Drive the REAL adapter directly with the pre-correction flat shape. The
    // low-level transport is told to return SUCCESS — mirroring the higher-level
    // adapter mock that always looked green. The contract assertion is what
    // fails, because the required Rust `data` parameter is absent: this is the
    // exact defect (and exact blind spot) the correction closes.
    generateResult = { success: true, path: '/tmp/out.md' };
    await actualAdapter.tauriAdapter.invoke('knowledgebase:generateDocument', {
      title: 'Native doc',
      extension: 'md',
      base64Content: 'AAAA',
    });
    const [command, args] = transportLowLevel.mock.calls.at(-1)!;
    expect(command).toBe('knowledgebase_generate_document');
    expect(args.data).toBeUndefined();
    expect(() => assertRustGenerateDocumentContract(command, args)).toThrow();
  });

  it('9 — no unauthorised call reaches the low-level transport', async () => {
    const ex = await executor();
    const res = await ex.execute(
      { name: 'generate_document', args: { title: 'T', content: 'C', format: 'md' } } as any,
      EMPTY_CTX as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(lowLevelCallsFor('knowledgebase_generate_document')).toHaveLength(0);
  });

  it('11–14 — a transport cancellation reaches the real branch and stays notApplied / wasApplied-false / evidence-false', async () => {
    generateResult = { success: false, cancelled: true };
    const ex = await executor();
    const args = { title: 'T', content: 'Body', format: 'md' };
    const res = await ex.execute(
      { name: 'generate_document', args } as any,
      { ...EMPTY_CTX, mutationAuthority: fileAuth('generate_document') } as any
    );

    // 11 — the cancellation result we placed on the transport reached the handler.
    expect(lowLevelCallsFor('knowledgebase_generate_document')).toHaveLength(1);
    // 12 — canonical not-applied contract.
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.cancelled).toBe(true);
    expect(res.metadata?.outcomeStatus).toBe('cancelled');
    // 13 — wasApplied false.
    expect(wasApplied(res.content, res.metadata)).toBe(false);
    // 14 — claim evidence not applied, and the normalized outcome is `cancelled`.
    const outcome = outcomeFromToolResult('generate_document', res);
    expect(outcome.status).toBe('cancelled');
    expect(buildClaimEvidence('generate_document', args, res.content, outcome, true).applied).toBe(false);
  });

  it('15 — a transport success is reported as applied', async () => {
    generateResult = { success: true, path: 'C:/x/out.md' };
    const ex = await executor();
    const res = await ex.execute(
      { name: 'generate_document', args: { title: 'T', content: 'Body', format: 'md' } } as any,
      { ...EMPTY_CTX, mutationAuthority: fileAuth('generate_document') } as any
    );
    expect(wasApplied(res.content, res.metadata)).toBe(true);
    expect(outcomeFromToolResult('generate_document', res).status).toBe('success');
  });

  it('16 — a rejected transport I/O failure never becomes a successful write claim', async () => {
    generateError = new Error('Failed to save file: disk full');
    const ex = await executor();
    const res = await ex.execute(
      { name: 'generate_document', args: { title: 'T', content: 'Body', format: 'md' } } as any,
      { ...EMPTY_CTX, mutationAuthority: fileAuth('generate_document') } as any
    );
    expect(res.metadata?.cancelled).not.toBe(true);
    expect(wasApplied(res.content, res.metadata)).toBe(false);
    expect(outcomeFromToolResult('generate_document', res).status).not.toBe('success');
  });

  it('17 — project:export-doc is unaffected by the correction', async () => {
    const ex = await executor();
    await ex.execute(
      { name: 'export_project_document', args: { projectId: P1, format: 'pdf' } } as any,
      { ...EMPTY_CTX, mutationAuthority: fileAuth('export_project_document') } as any
    );
    const exportCalls = lowLevelCallsFor('project_export_doc');
    expect(exportCalls).toHaveLength(1);
    expect(exportCalls[0][1]).toMatchObject({ format: 'pdf', project_id: P1 });
  });

  it('18 — existing knowledgebase operations are unaffected', async () => {
    const ex = await executor();
    const res = await ex.execute(
      { name: 'create_document', args: { title: 'Doc', content: 'Body', format: 'md', knowledgeBaseId: 'kb-1' } } as any,
      {
        ...EMPTY_CTX,
        knowledgeBaseId: 'kb-1',
        mutationAuthority: createSystemAuthority({ subsystem: 'scaffold', tools: ['create_document'] }),
      } as any
    );
    expect(wasApplied(res.content, res.metadata)).toBe(true);
    expect(transportLowLevel.mock.calls.some((c) => c[0] === 'knowledgebase_write_library_file')).toBe(true);
    const addCalls = lowLevelCallsFor('knowledgebase_add_document');
    expect(addCalls).toHaveLength(1);
    // `_add_document` is wrapped by the adapter's existing create rule.
    expect(addCalls[0][1].data).toBeTruthy();
  });
});

describe('2b-3B0 — the REAL ResultPanel click reaches the native transport with the `data` wrapper', () => {
  let container: HTMLDivElement;
  let root: Root;
  let savedTauri: any;
  let actualAdapter: typeof import('../lib/tauriAdapter');

  async function flush(times = 4) {
    for (let i = 0; i < times; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((r) => setTimeout(r, 0));
      });
    }
  }

  async function clickSaveAsFile(label: 'PDF' | 'Word' | 'Excel' | 'Markdown') {
    const trigger = [...document.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').trim().startsWith('Export')
    ) as HTMLButtonElement;
    expect(trigger, 'Export trigger button').toBeTruthy();
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await flush();

    const menuLabel = [...document.querySelectorAll('p')].find((p) =>
      (p.textContent ?? '').includes('Save as file')
    );
    expect(menuLabel, 'Save-as-file section label').toBeTruthy();
    const menu = menuLabel!.parentElement!;
    const buttons = [...menu.querySelectorAll('button')];
    const target = buttons.find(
      (b, i) => i >= 4 && (b.textContent ?? '').trim().startsWith(label)
    ) as HTMLButtonElement;
    expect(target, `save-as-file ${label} button`).toBeTruthy();
    await act(async () => {
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(
      () =>
        expect(
          transportLowLevel.mock.calls.some((c) => c[0] === 'knowledgebase_generate_document')
        ).toBe(true),
      { timeout: 5000 }
    );
  }

  beforeAll(async () => {
    actualAdapter = await vi.importActual<typeof import('../lib/tauriAdapter')>(
      '../lib/tauriAdapter'
    );
    routing.realInvoke = (c, a) => actualAdapter.tauriAdapter.invoke(c, a);
  });

  beforeEach(async () => {
    routing.throughReal = true;
    savedTauri = (window as any).__TAURI__;
    transportLowLevel.mockClear();
    (window as any).__TAURI__ = { core: { invoke: transportLowLevel } };

    useNotebookResultStore.getState().setResult('Atlas doc', 'Body line');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(createElement(ResultPanel, { knowledgeBaseId: 'kb-1' }));
    });
    await flush();
  });

  afterEach(async () => {
    routing.throughReal = false;
    (window as any).__TAURI__ = savedTauri;
    await act(async () => root.unmount());
    container.remove();
    document.body.replaceChildren();
    useNotebookResultStore.getState().clearResult();
  });

  it('10 — a real bounded click reaches the correctly wrapped command with the result content', async () => {
    generateResult = { success: true, path: 'C:/x/Atlas doc.md' };
    await clickSaveAsFile('Markdown');

    const genCalls = transportLowLevel.mock.calls.filter(
      (c) => c[0] === 'knowledgebase_generate_document'
    );
    expect(genCalls).toHaveLength(1);
    const [, args] = genCalls[0];
    assertRustGenerateDocumentContract('knowledgebase_generate_document', args);
    expect(args.data.title).toBe('Atlas doc');
    expect(args.data.extension).toBe('md');
    expect(args.data.base64Content).toBe('AAAA');
    expect(toastSuccess).toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it('17b — a transport-level cancel from the click is not reported as a success', async () => {
    generateResult = { success: false, cancelled: true };
    await clickSaveAsFile('Markdown');
    expect(
      transportLowLevel.mock.calls.some((c) => c[0] === 'knowledgebase_generate_document')
    ).toBe(true);
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// SOURCE-GROUNDED RUST CONTRACT (requirement 7B)
//
// A TypeScript transport test proves the SERIALIZED command and top-level
// parameter names, but it cannot itself prove those names match the registered
// Rust command. This reads the real Rust source as the source of truth — no
// native binary, no database, no side effects.
// ══════════════════════════════════════════════════════════════════════════════

describe('2b-3B0 — the emitted command/parameter names match the registered Rust command', () => {
  const rustRoot = join(__dirname, '..', '..', '..', 'src-tauri', 'src');

  it('the Rust command takes exactly one `data: serde_json::Value` and reads title/extension/base64Content from it', () => {
    const src = readFileSync(join(rustRoot, 'commands', 'knowledge.rs'), 'utf8');
    const idx = src.indexOf('pub async fn knowledgebase_generate_document(');
    expect(idx, 'the Rust command exists').toBeGreaterThan(-1);
    const signature = src.slice(idx, idx + 400);
    expect(signature).toMatch(/data:\s*serde_json::Value/);
    expect(src).toContain('.get("title")');
    expect(src).toContain('.get("extension")');
    expect(src).toContain('.get("base64Content")');
  });

  it('is registered in main.rs, and the adapter maps the channel to that exact command name', () => {
    const main = readFileSync(join(rustRoot, 'main.rs'), 'utf8');
    expect(main).toContain('commands::knowledgebase_generate_document,');
    const adapter = readFileSync(join(__dirname, '..', 'lib', 'tauriAdapter.ts'), 'utf8');
    expect(adapter).toContain(
      "'knowledgebase:generateDocument': 'knowledgebase_generate_document'"
    );
  });
});
