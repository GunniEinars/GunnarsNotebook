/**
 * Stage 2 — natural deixis acceptance (English + Icelandic), through the real
 * deterministic runtime.
 *
 * The model is never asked to resolve "this / that / these / þetta / þessar"
 * and never invents an id: `atlasRuntime/turnContext.ts` resolves the referent
 * from application state, `classifyTurn` gives the kind, and the write/no-write
 * rules of Stage 1 remain intact.
 */

import { describe, it, expect } from 'vitest';
import {
  classifyTurn,
  routeCapability,
  deriveWriteEnvelope,
  deriveTurnMutationPolicy,
  selectTools,
  kindForRegisters,
} from '../lib/atlasRuntime';
import {
  scopeTurnContext,
  resolveTurnObject,
  resolveSelectedEvidence,
  buildTurnContext,
  EMPTY_RAW_TURN_CONTEXT,
  type TurnObject,
} from '../lib/atlasRuntime/turnContext';
import { getLocalChatTools } from '../lib/toolSchemas';
import { isWriteOperationName } from '../lib/toolExecutor';

const PROJECT = 'p-1';
const OTHER = 'p-2';

const openRisk = (id = 'risk-a'): TurnObject => ({ kind: 'risk', id, projectId: PROJECT, source: 'open' });
const openRfi = (id = 'rfi-b'): TurnObject => ({ kind: 'rfi', id, projectId: PROJECT, source: 'open' });
const openDecision = (id = 'dec-c'): TurnObject => ({ kind: 'decision', id, projectId: PROJECT, source: 'open' });

const contextWith = (objects: TurnObject[]) =>
  scopeTurnContext({ currentObjects: objects, selectedObjects: [], selectedEvidence: [] }, PROJECT);

describe('English acceptance — "this / that / these"', () => {
  it('"Update this Risk." grounds the open Risk', () => {
    const intent = classifyTurn('Update this Risk with the new inspection result.');
    expect(intent.verb).toBe('write');
    expect(kindForRegisters(intent.registers)).toBe('risk');

    const resolved = resolveTurnObject(contextWith([openRisk()]), { kind: 'risk' });
    expect(resolved.status).toBe('resolved');
    if (resolved.status === 'resolved') expect(resolved.object.id).toBe('risk-a');
  });

  it('"Update this RFI." grounds the open RFI', () => {
    const intent = classifyTurn('Add this information to this RFI.');
    expect(kindForRegisters(intent.registers)).toBe('rfi');
    const resolved = resolveTurnObject(contextWith([openRfi()]), { kind: 'rfi' });
    expect(resolved.status).toBe('resolved');
  });

  it('"Update this." with one open Decision grounds it', () => {
    const resolved = resolveTurnObject(contextWith([openDecision()]));
    expect(resolved.status).toBe('resolved');
    if (resolved.status === 'resolved') expect(resolved.object.kind).toBe('decision');
  });

  it('"Add a new section with these observations." grounds the open Work Product', () => {
    const ctx = buildTurnContext({
      activeProjectId: PROJECT,
      raw: EMPTY_RAW_TURN_CONTEXT,
      artifact: { id: 'art-1', projectId: PROJECT, title: 'Framkvæmdaáætlun' },
    });
    const resolved = resolveTurnObject(ctx, { kind: 'artifact' });
    expect(resolved.status).toBe('resolved');
    if (resolved.status === 'resolved') expect(resolved.object.id).toBe('art-1');
  });

  it('"Analyze these." grounds the selected evidence', () => {
    const ctx = buildTurnContext({
      activeProjectId: PROJECT,
      raw: EMPTY_RAW_TURN_CONTEXT,
      sourceDocuments: [{ id: 'img-1', name: 'mynd1.jpg', type: 'image' }],
    });
    expect(resolveSelectedEvidence(ctx)).toHaveLength(1);
    expect(resolveSelectedEvidence(ctx)[0].id).toBe('img-1');
  });

  it('photos + open Work Product ground BOTH the evidence and the artifact', () => {
    const ctx = buildTurnContext({
      activeProjectId: PROJECT,
      raw: EMPTY_RAW_TURN_CONTEXT,
      artifact: { id: 'art-1', projectId: PROJECT },
      sourceDocuments: [
        { id: 'img-1', name: 'a.jpg', type: 'image' },
        { id: 'img-2', name: 'b.jpg', type: 'image' },
      ],
    });
    expect(resolveSelectedEvidence(ctx, { kind: 'image' }).map((e) => e.id)).toEqual(['img-1', 'img-2']);
    expect(resolveTurnObject(ctx, { kind: 'artifact' }).status).toBe('resolved');
  });

  it('"Update this RFI." with NO open RFI is not-found, never a guess', () => {
    const resolved = resolveTurnObject(contextWith([]), { kind: 'rfi' });
    expect(resolved.status).toBe('not_found');
    if (resolved.status === 'not_found') expect(resolved.message).toMatch(/do not invent an id/i);
  });
});

describe('Icelandic acceptance — "þetta / þessa / þessar"', () => {
  it('"Uppfærðu þessa áhættu." grounds the open Risk', () => {
    const intent = classifyTurn('Uppfærðu þessa áhættu.');
    expect(intent.verb).toBe('write');
    expect(kindForRegisters(intent.registers)).toBe('risk');
    expect(resolveTurnObject(contextWith([openRisk()]), { kind: 'risk' }).status).toBe('resolved');
  });

  it('"Bættu þessu við þetta RFI." grounds the open RFI', () => {
    const intent = classifyTurn('Bættu þessu við þetta RFI.');
    expect(kindForRegisters(intent.registers)).toBe('rfi');
    expect(resolveTurnObject(contextWith([openRfi()]), { kind: 'rfi' }).status).toBe('resolved');
  });

  it('"Bættu þessum athugasemdum við verkvöruna sem er opin." grounds the artifact', () => {
    const ctx = buildTurnContext({
      activeProjectId: PROJECT,
      raw: EMPTY_RAW_TURN_CONTEXT,
      artifact: { id: 'art-1', projectId: PROJECT, title: 'Verkvara' },
    });
    expect(resolveTurnObject(ctx, { kind: 'artifact' }).status).toBe('resolved');
  });

  it('"Greindu þessar myndir." grounds the selected images', () => {
    const ctx = buildTurnContext({
      activeProjectId: PROJECT,
      raw: EMPTY_RAW_TURN_CONTEXT,
      sourceDocuments: [{ id: 'img-1', name: 'mynd.jpg', type: 'image' }],
    });
    expect(resolveSelectedEvidence(ctx, { kind: 'image' })[0].id).toBe('img-1');
  });

  it('"Hvað vantar enn í þessa áhættu?" resolves the risk without becoming a write', () => {
    const intent = classifyTurn('Hvað vantar enn í þessa áhættu?');
    expect(kindForRegisters(intent.registers)).toBe('risk');
    expect(intent.verb).not.toBe('write');
    expect(resolveTurnObject(contextWith([openRisk()]), { kind: 'risk' }).status).toBe('resolved');
  });
});

describe('project-switch safety through the runtime', () => {
  it('a Risk opened in Project A is not grounded after switching to Project B', () => {
    const ctx = buildTurnContext({
      activeProjectId: OTHER,
      raw: { currentObjects: [openRisk()], selectedObjects: [], selectedEvidence: [] },
    });
    expect(resolveTurnObject(ctx)).toMatchObject({ status: 'not_found' });
  });
});

describe('Stage-1 write / no-write remains intact on a grounded object', () => {
  const noWriteTools = (message: string) => {
    const intent = classifyTurn(message);
    const selection = selectTools({
      target: 'local',
      intent,
      available: getLocalChatTools(),
      mutationPolicy: deriveTurnMutationPolicy(message, intent),
    });
    return { intent, selection };
  };

  it('"Analyze this Risk but don\'t change anything." authorises zero writes', () => {
    const { intent, selection } = noWriteTools("Analyze this Risk but don't change anything.");
    expect(intent.noWrite).toBe(true);
    expect(selection.tools.some((t) => isWriteOperationName(t.function.name))).toBe(false);
  });

  it('"Should I update this?" is advisory — zero writes', () => {
    const { intent } = noWriteTools('Should I update this?');
    expect(intent.noWrite).toBe(true);
  });

  it('"Update this." stays a write and passes an envelope for its register', () => {
    const message = 'Update this risk.';
    const intent = classifyTurn(message);
    const envelope = deriveWriteEnvelope(message, intent);
    expect(intent.verb).toBe('write');
    expect(envelope.noWrite).not.toBe(true);
  });

  it('the grounded object does not by itself authorise a different register', () => {
    // "Update this." with a Risk open is a risk update, not a task update: the
    // kind the resolver yields is what the fallback matches on.
    const resolved = resolveTurnObject(contextWith([openRisk()]));
    expect(resolved.status).toBe('resolved');
    if (resolved.status === 'resolved') expect(resolved.object.kind).toBe('risk');
  });
});

describe('provider independence', () => {
  it('resolution is pure — the same context yields the same target with no model', () => {
    const ctx = contextWith([openRisk()]);
    const a = resolveTurnObject(ctx, { kind: 'risk' });
    const b = resolveTurnObject(ctx, { kind: 'risk' });
    expect(a).toEqual(b);
    // routeCapability never needs the provider to ground the object.
    const decision = routeCapability('Uppfærðu þessa áhættu.', classifyTurn('Uppfærðu þessa áhættu.'), {
      projectId: PROJECT,
    });
    expect(['update_canonical_records', 'answer_in_chat', 'ask_clarification']).toContain(decision.target);
  });
});
