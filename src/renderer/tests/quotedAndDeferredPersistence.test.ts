/**
 * 3.79.12 — two remaining Stage-1 semantic edge cases, closed deterministically.
 *
 * The v3.79.11 adversarial review found:
 *
 *   1. `writeEnvelope.ts`'s partial-prohibition scanners (`prohibitedRegisters`,
 *      `prohibitedDocumentOps`, `prohibitedWorkProductOps`) still read the RAW
 *      user text, so a prohibition inside quoted CONTENT the user was asking to
 *      WRITE could forbid the operation the request actually asked for.
 *
 *   2. `"Create an RFI, but don't save it."` still created and persisted the
 *      canonical RFI. Gunnars Notebook has no non-persisted RFI object, so the
 *      explicit persistence prohibition must win: ZERO durable writes, while
 *      Atlas may still draft/show the proposed content in chat.
 *
 * Both are exercised through the production chain
 * (classifyTurn → routeCapability → deriveWriteEnvelope → checkWriteAuthority →
 * selectTools) and, for the faulty-model case, the REAL `toolExecutor`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  classifyTurn,
  routeCapability,
  deriveWriteEnvelope,
  checkWriteAuthority,
  envelopeHintFor,
  selectTools,
} from '../lib/atlasRuntime';
import { prohibitedRegisters } from '../lib/atlasRuntime/writeEnvelope';
import { getChatTools } from '../lib/toolSchemas';
import { isWriteOperationName } from '../lib/writePredicate';

function chain(message: string, surface: Record<string, unknown> = {}) {
  const intent = classifyTurn(message);
  const capability = routeCapability(message, intent, surface);
  const envelope = deriveWriteEnvelope(message, intent, envelopeHintFor(capability));
  return { intent, capability, envelope };
}

const WRITE_PROBES = getChatTools()
  .map((t) => t.function.name)
  .filter((n) => isWriteOperationName(n));

function expectZeroWrites(message: string) {
  const { intent, envelope } = chain(message);
  expect(intent.noWrite, `intent.noWrite for "${message}"`).toBe(true);
  expect(envelope.noWrite ?? false, `envelope.noWrite for "${message}"`).toBe(true);
  for (const tool of WRITE_PROBES) {
    expect(checkWriteAuthority(tool, envelope).allowed, `${message} → ${tool}`).toBe(false);
  }
}

// ── Phase 1: quoted content must never create a partial prohibition ──────────

describe('3.79.12 — quoted CONTENT is not an application prohibition', () => {
  it('A. a work-product prohibition the user asked to WRITE does not block the artifact edit', () => {
    const msg = 'Add the sentence:\n"Do not create a Work Product."\nto this Work Product.';
    const { intent, envelope, capability } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(capability.target).toBe('edit_artifact');
    expect([...prohibitedRegisters(msg)]).not.toContain('artifact');
    expect(checkWriteAuthority('edit_artifact', envelope).allowed).toBe(true);
  });

  it('B. a quoted Task prohibition does not block the requested Task create', () => {
    const msg = 'Create a Task with description:\n"Do not update the Risk until review."';
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect([...prohibitedRegisters(msg)]).not.toContain('risk');
    expect(checkWriteAuthority('create_task', envelope).allowed).toBe(true);
  });

  it('C. a REAL outside partial prohibition still blocks the intended register', () => {
    const msg = "Update the Risk but don't create a Task.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(checkWriteAuthority('update_risk', envelope).allowed).toBe(true);
    expect(checkWriteAuthority('create_task', envelope).allowed).toBe(false);
  });

  it('D. a real outside work-product prohibition still blocks the artifact', () => {
    const msg = "Don't update the Artifact; create the RFI.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(checkWriteAuthority('edit_artifact', envelope).allowed).toBe(false);
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(true);
  });

  it('E. quoted Task prohibition ignored, but the OUTSIDE work-product prohibition wins', () => {
    const msg = 'Add the note:\n"Don\'t create a Task."\nbut don\'t update this Work Product.';
    const { envelope } = chain(msg);
    const forbidden = [...prohibitedRegisters(msg)];
    expect(forbidden).not.toContain('task');
    expect(forbidden).toContain('artifact');
    expect(checkWriteAuthority('edit_artifact', envelope).allowed).toBe(false);
  });

  it('F. an Icelandic quoted work-product prohibition does not block the artifact edit', () => {
    const msg = 'Bættu textanum:\n"Ekki stofna Work Product."\nvið þessa verkvöru.';
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(checkWriteAuthority('edit_artifact', envelope).allowed).toBe(true);
  });

  it('G. an Icelandic outside partial prohibition still blocks the intended register', () => {
    const msg = 'Uppfærðu áhættuna en ekki stofna Task.';
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(checkWriteAuthority('update_risk', envelope).allowed).toBe(true);
    expect(checkWriteAuthority('create_task', envelope).allowed).toBe(false);
  });
});

// ── Phase 5: the quote forms the codebase actually produces ──────────────────

describe('3.79.12 — quote-form coverage for writeEnvelope prohibitions', () => {
  const CASES: Array<[string, string, string]> = [
    ['straight double', 'Add to the document: "Do not create an RFI."', 'rfi'],
    ['straight single', "Create a Task with description: 'Don't update the Risk.'", 'risk'],
    ['smart double', 'Bættu við skjalinu: \u201cEkki stofna Task.\u201d', 'task'],
    ['Icelandic low-9', 'Bættu við skjalinu: \u201eEkki stofna Task.\u201c', 'task'],
    ['guillemets', 'Add to the document: \u00abDo not create an RFI\u00bb', 'rfi'],
  ];

  it.each(CASES)('%s content is not a prohibition', (_name, msg, register) => {
    expect([...prohibitedRegisters(msg)]).not.toContain(register);
  });
});

// ── Phase 2/3: same-object persistence prohibition means NO durable write ────

describe('3.79.12 — "create it, but don\'t save it" authorises no durable write', () => {
  const ZERO_WRITE = [
    "Create an RFI, but don't save it.",
    "Create an RFI, but don't save it yet.",
    'Create an RFI but do not persist it.',
    "Create an RFI but don't commit it.",
    'Stofnaðu RFI en ekki vista það.',
    'Stofnaðu RFI en ekki vista það ennþá.',
    'Gerðu drög að RFI en ekki stofna færslu.',
  ];

  it.each(ZERO_WRITE)('zero durable writes: %s', (msg) => expectZeroWrites(msg));

  it('removes every write tool from the offered catalogue', () => {
    for (const msg of ZERO_WRITE) {
      const intent = classifyTurn(msg);
      const sel = selectTools({ target: 'cloud', intent, available: getChatTools() });
      const offered = sel.tools.map((t) => t.function.name).filter((n) => isWriteOperationName(n));
      expect(offered, msg).toEqual([]);
    }
  });

  it('routes the turn to an answer, so Atlas may draft the content in chat', () => {
    const { capability } = chain("Create an RFI, but don't save it.");
    expect(capability.target).toBe('answer_in_chat');
  });

  it('a quoted persistence phrase is CONTENT, not a prohibition on the create', () => {
    const msg = 'Create an RFI titled:\n"Do not save this machine configuration."';
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(true);
  });

  it('normal positive creates still work', () => {
    for (const msg of ['Create the RFI now.', 'Save/create the RFI we just drafted.']) {
      const { intent, envelope } = chain(msg);
      expect(intent.noWrite, msg).toBe(false);
      expect(checkWriteAuthority('create_rfi', envelope).allowed, msg).toBe(true);
    }
  });
});

describe('3.79.12 — cross-object prohibitions stay register-specific', () => {
  it('"Create the RFI but don\'t create a Task." keeps the RFI and blocks the Task', () => {
    const msg = "Create the RFI but don't create a Task.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(true);
    expect(checkWriteAuthority('create_task', envelope).allowed).toBe(false);
  });

  it('"Update the Risk but don\'t save the Task." follows the named objects, not a global guess', () => {
    const msg = "Update the Risk but don't save the Task.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(checkWriteAuthority('update_risk', envelope).allowed).toBe(true);
    expect(checkWriteAuthority('create_task', envelope).allowed).toBe(false);
  });
});

// ── Phase 8/9: a faulty model cannot persist past the envelope ───────────────

const PROJECT_A = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
let invoked: string[] = [];

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async (command: string) => {
      invoked.push(command);
      switch (command) {
        case 'project:list':
          return [{ id: PROJECT_A, name: 'Ölgerðin', lifecycle: 'active', status: 'active' }];
        case 'project:get':
          return { id: PROJECT_A, name: 'Ölgerðin', lifecycle: 'active', status: 'active' };
        case 'rfi:list':
          return [];
        case 'rfi:create':
          return { id: 'created', rfiNo: 'RFI-999', subject: 'Test', projectId: PROJECT_A };
        default:
          return null;
      }
    }),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  invoked = [];
});

describe('3.79.12 — a faulty model attempting the forbidden write is refused', () => {
  it('create_rfi on "create an RFI, but don\'t save it" changes nothing', async () => {
    const msg = "Create an RFI, but don't save it.";
    const { envelope } = chain(msg);
    expect(envelope.noWrite).toBe(true);
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(false);

    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { name: 'create_rfi', args: { projectId: PROJECT_A, subject: 'Test', rfiNo: 'RFI-999' } } as any,
      { writeEnvelope: envelope, rawUserMessage: msg, projectId: PROJECT_A } as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\./);
    expect(invoked).not.toContain('rfi:create');
  });

  it('the same refusal covers a same-object update ("update it, don\'t save it")', async () => {
    const msg = "Update the RFI but don't save it.";
    const { envelope } = chain(msg);
    expect(envelope.noWrite).toBe(true);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { name: 'update_rfi', args: { projectId: PROJECT_A, subject: 'Test', status: 'answered' } } as any,
      { writeEnvelope: envelope, rawUserMessage: msg, projectId: PROJECT_A } as any
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\./);
    expect(invoked).not.toContain('rfi:update');
  });
});
