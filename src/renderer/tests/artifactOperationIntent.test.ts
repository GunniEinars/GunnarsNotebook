/**
 * The router names the artifact OPERATION explicitly, so planning can pick the
 * smallest safe mutation instead of a whole-document rewrite.
 *
 * These are deterministic facts about the request text — not model keywords — and
 * the prompt line the model receives must state the append / structural plan.
 */

import { describe, it, expect } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime';
import { routeCapability, renderCapabilityForPrompt } from '../lib/atlasRuntime/capability';

const route = (message: string, surface: Parameters<typeof routeCapability>[2] = {}) =>
  routeCapability(message, classifyTurn(message), surface);

const OPEN = { artifactId: 'a1', artifactType: 'execution_plan' as const };

describe('explicit artifact operation intent', () => {
  it('a create request is artifact_create', () => {
    expect(route('Búðu til framkvæmdaáætlun.').artifactOperation).toBe('artifact_create');
    expect(route('Build me an execution plan.').artifactOperation).toBe('artifact_create');
  });

  it('a plain edit is artifact_edit', () => {
    const r = route('Uppfærðu kafla 2 í áætluninni.', OPEN);
    expect(r.target).toBe('edit_artifact');
    expect(r.artifactOperation).toBe('artifact_edit');
  });

  it('an append is artifact_append', () => {
    expect(route('Bættu nýjum kafla aftast við áætlunina.', OPEN).artifactOperation).toBe(
      'artifact_append'
    );
    expect(route('Append a short section at the end of the plan.', OPEN).artifactOperation).toBe(
      'artifact_append'
    );
  });

  it('a reorder/move is artifact_structural_edit, not an append', () => {
    expect(route('Endurraðaðu köflunum.', OPEN).artifactOperation).toBe('artifact_structural_edit');
    expect(route('Move section 4 above section 3.', OPEN).artifactOperation).toBe(
      'artifact_structural_edit'
    );
  });

  it('the append prompt states the insert-only plan', () => {
    const line = renderCapabilityForPrompt(route('Bættu nýjum kafla aftast við áætlunina.', OPEN));
    expect(line).toMatch(/APPEND/i);
    expect(line).toMatch(/insert_blocks/i);
  });

  it('the structural prompt states the real-id move plan', () => {
    const line = renderCapabilityForPrompt(route('Move section 4 above section 3.', OPEN));
    expect(line).toMatch(/STRUCTURAL/i);
    expect(line).toMatch(/move_block|block id/i);
  });

  it('a non-artifact turn gets no operation class', () => {
    expect(route('What are the biggest risks?').artifactOperation).toBe('none');
  });
});

describe('realistically long prompts keep their durable intent', () => {
  it('a long CREATE request is still one artifact create, not chat', () => {
    const long = [
      'Þú ert að undirbúa framkvæmd á verkstað. Búðu til framkvæmdaáætlun fyrir niðurrif og uppsetningu.',
      'Áætlunin þarf að innihalda: 1) tímalínu, 2) öryggisatriði, 3) ábyrgðaraðila, 4) kröfur um framkvæmd.',
      'Notaðu upplýsingar úr verkefninu. Ekki búa til verkþætti og ekki breyta skrám.',
    ].join('\n');
    const r = route(long);
    expect(r.target).toBe('create_artifact');
    expect(r.artifactOperation).toBe('artifact_create');
  });

  it('a long EDIT request on the open work product stays an edit append', () => {
    const long = [
      'Uppfærðu framkvæmdaáætlunina sem er opin. Bættu við kafla um brunahólfun eftir kafla 3.',
      'Haltu öllu öðru efni óbreyttu og ekki búa til nýja áætlun.',
    ].join('\n');
    const r = route(long, OPEN);
    expect(r.target).toBe('edit_artifact');
    expect(r.artifactOperation).toBe('artifact_append');
  });

  it('a long ANALYSE-ONLY prompt authorises no artifact write', () => {
    const long = [
      'Greindu myndirnar sem eru valdar og segðu mér hvað þær sýna, hvaða áhættur sjást og hvað vantar.',
      'Ekki vista neitt, ekki breyta skjölum og ekki stofna verkþætti.',
    ].join('\n');
    const r = route(long, { documentsSelected: true });
    expect(['create_artifact', 'edit_artifact', 'publish_artifact']).not.toContain(r.target);
    expect(r.artifactOperation).toBe('none');
  });

  it('"save the result above into the work product" is an edit of the open artifact', () => {
    const r = route('Notaðu niðurstöðuna hér að ofan og vistaðu hana í verkvöruna sem er opin.', OPEN);
    expect(r.target).toBe('edit_artifact');
  });

  it('a negated create cannot become a create', () => {
    const r = route('Ekki búa til annað skjal.', OPEN);
    expect(r.target).not.toBe('create_artifact');
    expect(r.artifactOperation).not.toBe('artifact_create');
  });
});
