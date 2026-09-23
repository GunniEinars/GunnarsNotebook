/**
 * The assistant senses — wired into the runtime that decides what the model sees.
 *
 * A capability that exists in `toolSchemas` but is never SELECTED for the turn
 * that needs it is the "advertised to nobody" failure this repo keeps deleting:
 * the user asks "hvaða fundi á ég í dag?", the app classifies the turn perfectly,
 * and the tool the answer requires was filtered out before inference.
 *
 * These pin the whole path: intent → register → selection (local AND cloud) →
 * turn policy → claim guard.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CLAIMED_GROUP_KEYS, classifyTurn, groupKeysFor } from '../lib/atlasRuntime/intent';
import { selectTools, FLOOR_TOOLS } from '../lib/atlasRuntime/toolSelection';
import { deriveTurnMutationPolicy, isProjectScopedTool, reviewTurnRefusal } from '../lib/atlasRuntime/turnPolicy';
import { checkTurnClaim, isWriteTool } from '../lib/atlasRuntime/claimCheck';
import { getChatTools, getLocalChatTools } from '../lib/toolSchemas';

const LIB = join(process.cwd(), 'src', 'renderer', 'lib');

const names = (tools: Array<{ function: { name: string } }>) => new Set(tools.map((t) => t.function.name));

function selectedFor(message: string, target: 'local' | 'cloud'): Set<string> {
  const intent = classifyTurn(message);
  const selection = selectTools({
    target,
    intent,
    available: target === 'local' ? getLocalChatTools() : getChatTools(),
    mutationPolicy: deriveTurnMutationPolicy(message, intent),
  });
  return new Set(selection.tools.map((t) => t.function.name));
}

describe('every new sense is claimed by a register', () => {
  it('claims the group keys the coverage guard looks for', () => {
    // `toolGroupKey` singularises, so `review_communications` is keyed
    // `review_communication` — the plural was silently unclaimed until this.
    for (const key of ['check_calendar', 'sync_calendar', 'review_communication', 'atlas_activity']) {
      expect(CLAIMED_GROUP_KEYS.has(key), `unclaimed group key: ${key}`).toBe(true);
    }
  });

  it('maps the calendar register to both calendar senses', () => {
    const keys = groupKeysFor(['calendar']);
    expect(keys.has('check_calendar')).toBe(true);
    expect(keys.has('sync_calendar')).toBe(true);
  });
});

describe('a question pulls the tool that can answer it — on both surfaces', () => {
  const cases: Array<{ message: string; tool: string }> = [
    { message: 'Hvaða fundi á ég í dag?', tool: 'check_calendar' },
    { message: 'Hvaða fundi var ég með í gær?', tool: 'check_calendar' },
    { message: 'What meetings do I have today?', tool: 'check_calendar' },
    { message: 'Skoðaðu fundi dagsins og bættu þeim sem vantar í Dagatal.', tool: 'sync_calendar' },
    { message: 'Skoðaðu nýjustu tölvupóstana fyrir nýjar upplýsingar.', tool: 'review_communications' },
    { message: 'Skoðaðu tölvupóstinn minn og segðu mér hvort eitthvað nýtt hafi komið inn fyrir verkefnin.', tool: 'review_communications' },
    { message: 'Skoðaðu nýjustu tölvupóstana og athugaðu hvort eitthvað breyti RFIs, verkefnum, afhendingum eða áhættu.', tool: 'review_communications' },
    { message: 'Check my email for new information about the project.', tool: 'review_communications' },
    { message: 'Hvað hefur þú gert í dag?', tool: 'list_atlas_activity' },
    { message: 'What have you done today?', tool: 'list_atlas_activity' },
    // "Hvað er nýtt?" names no register, so the subset falls back to the full
    // catalogue — which must still contain the tool that answers it.
    { message: 'Hvað er nýtt í morgun?', tool: 'list_communications' },
  ];

  for (const surface of ['local', 'cloud'] as const) {
    for (const { message, tool } of cases) {
      it(`${surface}: "${message}" keeps ${tool}`, () => {
        expect(selectedFor(message, surface).has(tool)).toBe(true);
      });
    }
  }
});

describe('"what is new?" is a question, not a create request', () => {
  it('does not classify as a write, and keeps the ledger tool on local', () => {
    const intent = classifyTurn('Hvað er nýtt í morgun?');
    expect(intent.verb).not.toBe('write');
    expect(intent.writeKind).toBe('unknown');
    expect(selectedFor('Hvað er nýtt í morgun?', 'local').has('list_communications')).toBe(true);
  });

  it('does not disarm a real verb in a compound message', () => {
    const intent = classifyTurn('Hvað er nýtt? Búðu til verkþátt fyrir Jón.');
    expect(intent.verb).toBe('write');
    expect(intent.writeKind).toBe('create');
  });

  it('leaves "nýtt verkefni" as the create it is', () => {
    expect(classifyTurn('Búðu til nýtt verkefni').writeKind).toBe('create');
    expect(classifyTurn('Nýtt verkefni: steypa á plötu 3').verb).toBe('write');
  });
});

describe('the write constraint still holds for the new write', () => {
  it('counts sync_calendar as a write', () => {
    expect(isWriteTool('sync_calendar')).toBe(true);
    expect(isWriteTool('check_calendar')).toBe(false);
  });

  it('is project-scoped, so a review-only turn is refused it', () => {
    expect(isProjectScopedTool('sync_calendar')).toBe(true);

    const message = 'Sýndu mér fundina sem eru á morgun';
    const intent = classifyTurn(message);
    const policy = deriveTurnMutationPolicy(message, intent);
    expect(policy.projectWritesAllowed).toBe(false);
    expect(reviewTurnRefusal(policy)).toContain('Nothing was changed');
    expect(selectedFor(message, 'local').has('sync_calendar')).toBe(false);
  });

  it('is NOT withheld from a turn that asks to add them', () => {
    const message = 'Skoðaðu fundi dagsins og bættu þeim sem vantar í Dagatal.';
    const intent = classifyTurn(message);
    expect(intent.verb).toBe('write');
    expect(selectedFor(message, 'local').has('sync_calendar')).toBe(true);
  });
});

describe('claim guard — a sync that created nothing cannot be reported as created', () => {
  const writeTurn = 'Bættu fundunum í Dagatal.';
  const intent = classifyTurn(writeTurn);

  it('flags a claim when only the preview ran (nothing applied)', () => {
    const verdict = checkTurnClaim({
      intent,
      responseText: 'Búið — bætti 1 fundi í Dagatal.',
      appliedTools: [],
      executedTools: ['sync_calendar'],
    });
    expect(verdict.fabricated).toBe(true);
  });

  it('accepts the claim when the sync actually applied', () => {
    const verdict = checkTurnClaim({
      intent,
      responseText: 'Búið — bætti 1 fundi í Dagatal.',
      appliedTools: ['sync_calendar'],
      executedTools: ['sync_calendar'],
    });
    expect(verdict.fabricated).toBe(false);
  });
});

describe('the assistant playbook is in the directive Atlas actually receives', () => {
  it('atlas_behaviour.md carries the incoming-information playbook and honesty states', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'directives', 'atlas_behaviour.md'), 'utf8');
    expect(src).toContain('Incoming information');
    expect(src).toContain('Memory first');
    expect(src).toContain('State freshness');
    expect(src).toContain('READ is not ANALYSED is not PROPOSED is not CREATED');
    expect(src).toContain('sync_calendar');
  });

  it('the FLOOR does not keep an unusable create tool on a close-shaped turn', () => {
    // Sanity: the floor is a safety net, not a way around the write-kind rule.
    expect(FLOOR_TOOLS.length).toBeGreaterThan(0);
    const update = 'Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR';
    const intent = classifyTurn(update);
    expect(intent.writeKind).toBe('update');
    const selection = selectTools({
      target: 'cloud',
      intent,
      available: getChatTools(),
      mutationPolicy: deriveTurnMutationPolicy(update, intent),
    });
    const selected = names(selection.tools);
    expect(selected.has('update_rfi')).toBe(true);
    expect(selected.has('create_rfi')).toBe(false);
  });
});
