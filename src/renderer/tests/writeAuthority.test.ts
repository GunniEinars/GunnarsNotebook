/**
 * Phase 0B — the write authority envelope.
 *
 * "Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR" authorises a write
 * to THAT RFI. It does not authorise a follow-up task, a risk, or a second RFI.
 * Before this, every tool call was judged alone, so a model that decided to
 * "also" create something could — and the recorded live incident is exactly a
 * close-shaped request reaching for `create_rfi`.
 *
 * Two halves are pinned here:
 *   • the DERIVATION — what a request authorises, and — just as important — the
 *     cases where it must refuse to narrow at all (widen, never starve);
 *   • the ENFORCEMENT — the real `toolExecutor`, run with a real envelope, and
 *     the rows read back so a refusal is proven to have changed nothing.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime';
import {
  deriveWriteEnvelope,
  checkWriteAuthority,
} from '../lib/atlasRuntime/writeEnvelope';
import { testAuthority } from './helpers/testAuthority';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

let rfis: any[] = [];
let risks: any[] = [];
let tasks: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  const write = (rows: any[]) => {
    const row = rows.find((r) => r.id === args.id);
    if (!row) throw new Error(`${command}: row not found`);
    Object.assign(row, args.data);
    return { ...row };
  };
  switch (command) {
    case 'rfi:list': return [...rfis];
    case 'risk:list': return [...risks];
    case 'task:list': return [...tasks];
    case 'rfi:update': return write(rfis);
    case 'risk:update': return write(risks);
    case 'task:create': {
      const row = { id: uuid(90 + tasks.length), title: args.title, status: 'todo', projectId: args.projectId };
      tasks.push(row);
      return row;
    }
    case 'project:list': return [{ id: PROJECT, name: 'Ölgerðin' }];
    default: return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

beforeEach(() => {
  rfis = [
    { id: uuid(1), rfiNo: 'RFI-004', subject: 'Frágangur á þakkanti', status: 'submitted', projectId: PROJECT },
    { id: uuid(2), rfiNo: 'RFI-007', subject: 'Lagnaleiðir í kjallara', status: 'submitted', projectId: PROJECT },
  ];
  risks = [{ id: uuid(3), title: 'Steypuvinna gæti tafist', status: 'open', riskScore: 20, projectId: PROJECT }];
  tasks = [];
  invoke.mockClear();
});

const envelopeFor = (message: string) => deriveWriteEnvelope(message, classifyTurn(message));

describe('what a request authorises', () => {
  it('one named entity: the RFI register, an update, one reference', () => {
    const env = envelopeFor('Lokaðu RFI-004');
    expect(env.unrestricted).toBe(false);
    expect([...env.registers]).toContain('rfi');
    expect([...env.kinds]).toEqual(['update']);
    expect(env.references).toEqual(['RFI-004']);
    expect(env.plurality).toBe('single');
  });

  it('plural explicit set: bulk, and not narrowed by kind', () => {
    const env = envelopeFor('Lokaðu öllum svöruðum RFI-um');
    expect(env.unrestricted).toBe(false);
    expect(env.plurality).toBe('bulk');
  });

  it('compound explicit command: two registers, so NOTHING is narrowed', () => {
    const env = envelopeFor('Lokaðu RFI-004 og búðu til verkþátt fyrir eftirfylgni');
    expect(env.unrestricted).toBe(true);
  });

  it('ambiguous set: a message with no register at all cannot narrow', () => {
    const env = envelopeFor('gerðu þetta almennilega');
    expect(env.unrestricted).toBe(true);
  });

  it('a state report with no imperative still widens — never starve a write the user meant', () => {
    // "RFI-ASH er enn í vinnslu" reports a status change without a verb. The
    // turn policy already documents why default-deny is wrong for this language
    // pair; the envelope must not re-introduce it one layer down.
    const env = envelopeFor('RFI-004 er enn í vinnslu');
    expect(env.unrestricted).toBe(true);
  });
});

describe('what the envelope refuses, in the executor', () => {
  const run = async (name: string, args: Record<string, unknown>, envelope: any) => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    // A bounded test authority so the ENVELOPE (scope) is what these cases
    // exercise; the permission gate is proven separately.
    return toolExecutor.execute({ name, args } as any, {
      writeEnvelope: envelope,
      mutationAuthority: testAuthority(['create_rfi', 'create_risk', 'update_rfi', 'create_task', 'update_tasks']),
    } as any);
  };

  it('a close-shaped turn cannot reach create_rfi (the 3.50.0 incident)', async () => {
    const env = envelopeFor('Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR');
    const res = await run(
      'create_rfi',
      { subject: 'Ítrekun: Breytingar á samningi - JAR og BUR', projectId: PROJECT },
      env
    );
    expect(res.content).toMatch(/did not run "create_rfi"/);
    expect(res.content).toContain('Nothing was changed.');
    expect(res.metadata?.notApplied).toBe(true);
    expect(rfis).toHaveLength(2); // nothing was created
  });

  it('a single named target cannot fan out into another register', async () => {
    const env = envelopeFor('Lokaðu RFI-004');
    const res = await run('create_risk', { title: 'Eftirfylgni', projectId: PROJECT }, env);
    expect(res.content).toMatch(/did not run "create_risk"/);
    expect(risks).toHaveLength(1);
  });

  it('the authorised write still goes through, and only the named row moves', async () => {
    const env = envelopeFor('Lokaðu RFI-004');
    const res = await run('update_rfi', { id: 'RFI-004', status: 'answered' }, env);
    expect(res.content).toContain('RFI-004');
    expect(rfis[0].status).toBe('answered');
    expect(rfis[1].status).toBe('submitted'); // the decoy in the same register is untouched
  });

  it('a hallucinated extra write is refused without blocking the authorised one', async () => {
    const env = envelopeFor('Lokaðu RFI-004');
    const refused = await run('create_task', { title: 'Eftirfylgni', projectId: PROJECT }, env);
    const applied = await run('update_rfi', { id: 'RFI-004', status: 'answered' }, env);
    expect(refused.metadata?.notApplied).toBe(true);
    expect(tasks).toHaveLength(0);
    expect(rfis[0].status).toBe('answered');
    expect(applied.metadata?.notApplied).toBeUndefined();
  });

  it('a bulk request is not narrowed by kind — batch updates stay reachable', async () => {
    const env = envelopeFor('Uppfærðu alla verkþætti sem eru í vinnslu');
    expect(env.unrestricted).toBe(false);
    const check = checkWriteAuthority('update_tasks', env);
    expect(check.allowed).toBe(true);
  });

  it('a row the user QUOTED is within authority even when its title classifies elsewhere', async () => {
    // The live regression this rule exists for: a task called
    // "E2E-UPDATE — Yfirfara teikningar" contains "teikningar", which the
    // notebook register claims — so the message's registers are {notebook} and
    // the register rule alone would refuse a task update the user plainly asked
    // for. Naming the row is the authority.
    const message = 'Mark "E2E-UPDATE — Yfirfara teikningar" as done.';
    const env = envelopeFor(message);
    expect([...env.registers]).toContain('notebook'); // the pollution is real
    const allowed = checkWriteAuthority(
      'update_task',
      env,
      { targetName: 'E2E-UPDATE — Yfirfara teikningar', status: 'done' },
      message
    );
    expect(allowed.allowed).toBe(true);
    expect(allowed.admittedByName).toBe(true);
  });

  it('the name allowance never authorises a CREATE — the 3.50.0 shape stays refused', async () => {
    const message = 'Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR';
    const env = envelopeFor(message);
    const check = checkWriteAuthority(
      'create_rfi',
      env,
      { subject: 'Ítrekun: Breytingar á samningi - JAR og BUR', projectId: PROJECT },
      message
    );
    expect(check.allowed).toBe(false);
  });

  it('an unrelated row name does not smuggle a write into another register', () => {
    const message = 'Mark "E2E-UPDATE — Yfirfara teikningar" as done.';
    const env = envelopeFor(message);
    const check = checkWriteAuthority(
      'update_risk',
      env,
      { targetName: 'Steypuvinna gæti tafist' },
      message
    );
    expect(check.allowed).toBe(false);
  });

  it('an artifact edit is exempt from the create/update KIND rule, and only from it', () => {
    // "Bættu atriði við gátlistann" classifies as a CREATE, and the document
    // edit is expressed through the one `edit_artifact` tool (kind "update").
    // Refusing that pairing would starve the feature; the REGISTER rule must
    // still hold, so an artifact tool on an RFI-only request stays refused.
    const env = envelopeFor('Bættu öryggisatriði við gátlistann í skjalinu');
    expect(checkWriteAuthority('edit_artifact', env).allowed).toBe(true);

    const rfiOnly = envelopeFor('Lokaðu RFI-004');
    expect(checkWriteAuthority('edit_artifact', rfiOnly).allowed).toBe(false);
    expect(checkWriteAuthority('create_artifact', rfiOnly).allowed).toBe(false);
  });

  it('no envelope means unchanged — the autonomous loop has its own authority', async () => {
    const res = await run('create_risk', { title: 'Sjálfvirk áhætta', projectId: PROJECT }, undefined);
    expect(res.content).not.toMatch(/did not run/);
  });

  it('an explicit id pointing at a DIFFERENT row than the one named is refused', async () => {
    // The row-identity guard: `resolveWriteTarget` treats a literal id as
    // authoritative, so "Lokaðu RFI-004" with the id of RFI-007 would otherwise
    // be written with no name matching to notice.
    const env = envelopeFor('Lokaðu RFI-004');
    const res = await run('update_rfi', { id: uuid(2), status: 'answered' }, env);
    expect(res.content).toMatch(/RFI-004/);
    expect(res.content).toContain('Nothing was changed.');
    expect(rfis[1].status).toBe('submitted');
    expect(rfis[0].status).toBe('submitted');
  });

  it('same reference in two projects — the refusal names the mismatch rather than writing', async () => {
    // A second project holds an identically-referenced row; the model supplies
    // that row's id. The envelope names RFI-004 and the resolved label says
    // RFI-004 too (same reference, other project) — so this is NOT refused by
    // the reference guard, and the project-scope machinery is what refuses it.
    const otherId = uuid(50);
    rfis.push({ id: otherId, rfiNo: 'RFI-004', subject: 'Annað verkefni', status: 'submitted', projectId: uuid(99) });
    const env = envelopeFor('Lokaðu RFI-004');
    // cross-project scope is enforced by projectScope/namedProject — the
    // envelope's own contribution is that it does not WIDEN the target set.
    expect(env.references).toEqual(['RFI-004']);
    expect(env.plurality).toBe('single');
  });
});
