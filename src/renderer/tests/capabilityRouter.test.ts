/**
 * Phase 2 — the intent-to-capability router.
 *
 * The product invariant under test: the user describes an OUTCOME, and the app
 * decides which capability that is. They never choose between Notebook,
 * Yfirferð, a register page or the document engine when the intent is clear.
 *
 * Two halves are pinned:
 *   • the mapping — each example from the specification routes to the right
 *     capability, in both languages;
 *   • the restraint — a canonical write stays a canonical write, a question
 *     stays a question, and an unclassifiable message asks instead of guessing.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { classifyTurn } from '../lib/atlasRuntime';
import { routeCapability, renderCapabilityForPrompt, sectionRefIn } from '../lib/atlasRuntime/capability';

const route = (message: string, surface: Parameters<typeof routeCapability>[2] = {}) =>
  routeCapability(message, classifyTurn(message), surface);

describe('the specification examples', () => {
  it('"What are the biggest risks?" answers in chat', () => {
    expect(route('What are the biggest risks?').target).toBe('answer_in_chat');
    expect(route('Hverjar eru stærstu áhætturnar?').target).toBe('answer_in_chat');
  });

  it('"Go through these notes and identify decisions." is a review', () => {
    const r = route('Farðu yfir þessar nótur og finndu ákvarðanir. Hér eru nóturnar: fundur í gær, ákveðið að fresta steypu.', {
      sourceMaterialPresent: true,
    });
    expect(r.target).toBe('review_source_material');
  });

  it('"Build me an execution plan." creates an artifact — no destination question', () => {
    const r = route('Build me a detailed execution plan for the production-floor changes.');
    expect(r.target).toBe('create_artifact');
    expect(r.artifact?.type).toBe('execution_plan');
    expect(r.durableWorkProduct).toBe(true);
    // The prompt line must forbid the destination question outright.
    const line = renderCapabilityForPrompt(r);
    expect(line).toMatch(/durable project work product/i);
    expect(line).toMatch(/do NOT ask which page/i);
  });

  it('Icelandic: "Búðu til framkvæmdaáætlun fyrir verkefnið."', () => {
    const r = route('Búðu til framkvæmdaáætlun fyrir verkefnið.');
    expect(r.target).toBe('create_artifact');
    expect(r.artifact?.type).toBe('execution_plan');
  });

  it('"Turn this into a formal report." publishes', () => {
    const r = route('Turn this into a formal Verkís document.', { artifactId: 'a1', artifactType: 'execution_plan' });
    expect(r.target).toBe('publish_artifact');
    expect(r.needsArtifactResolution).toBe(false); // the open artifact is the destination
  });

  it('"Gerðu þetta að formlegu Verkís skjali." publishes', () => {
    const r = route('Gerðu þetta að formlegu Verkís skjali.', { artifactId: 'a1' });
    expect(r.target).toBe('publish_artifact');
  });

  it('"Move section 4 above section 3." edits the open artifact', () => {
    const r = route('Move section 4 above section 3.', { artifactId: 'a1', artifactType: 'execution_plan' });
    expect(r.target).toBe('edit_artifact');
    expect(r.artifact?.sectionRef).toBe('4');
    expect(r.needsArtifactResolution).toBe(false);
  });

  it('"Add a responsibility column." edits the open artifact', () => {
    const r = route('Add a responsibility column.', { artifactId: 'a1' });
    expect(r.target).toBe('edit_artifact');
  });

  it('"Create tasks from the action list." stays a canonical write', () => {
    const r = route('Create tasks from the action list.');
    expect(r.target).toBe('create_canonical_records');
    expect(r.durableWorkProduct).toBe(false);
  });

  it('"Find the email about the structural opening." is retrieval', () => {
    expect(route('Find the email about the structural opening.').target).toBe('search_project_knowledge');
  });

  it('"Lokaðu RFI-004" stays a canonical write (the envelope case)', () => {
    const r = route('Lokaðu RFI-004');
    expect(r.target).toBe('update_canonical_records');
  });
});

describe('creation versus editing', () => {
  it('a named artifact that is not open needs resolution', () => {
    const r = route('Update the execution plan with the new demolition sequence.');
    expect(r.target).toBe('edit_artifact');
    expect(r.needsArtifactResolution).toBe(true);
  });

  it('publishing with nothing open needs resolution (so the app can ask which one)', () => {
    const r = route('Publish the risk review as a formal document.');
    expect(r.target).toBe('publish_artifact');
    expect(r.needsArtifactResolution).toBe(true);
  });

  it('the artifact type is extracted from the noun, not the verb', () => {
    expect(route('Búðu til fundargerð úr þessu.').artifact?.type).toBe('meeting_minutes');
    expect(route('Build a risk review for tomorrow.').artifact?.type).toBe('risk_review');
    expect(route('Semdu vikuskýrslu.').artifact?.type).toBe('weekly_report');
  });
});

describe('restraint — what must NOT route to an artifact', () => {
  it('a question about a report is not a request for one', () => {
    const r = route('Hvað segir skýrslan um steypuna?');
    expect(r.target).not.toBe('create_artifact');
  });

  it('"add a task" is a canonical create, not an artifact edit', () => {
    const r = route('Bættu við verkþætti um jarðvinnu.');
    expect(r.target).toBe('create_canonical_records');
  });

  it('a bare question stays a chat answer', () => {
    expect(route('Hvað er í gangi í þessu verkefni?').target).toBe('answer_in_chat');
  });

  it('an FYI conversation stays a chat answer', () => {
    expect(route('Ég er að fara á fund núna.').target).toBe('answer_in_chat');
  });
});

describe('the prompt line', () => {
  it('is empty for a plain answer — the tail is budget', () => {
    expect(renderCapabilityForPrompt(route('Hvað er klukkan?'))).toBe('');
  });

  it('tells the model that material-derived register changes are SUGGESTIONS', () => {
    const line = renderCapabilityForPrompt(
      route('Farðu yfir þessar nótur og hvað skiptir máli. Hér: fundur, ákvarðanir, verkefni.', {
        sourceMaterialPresent: true,
      })
    );
    expect(line).toMatch(/SUGGESTIONS/i);
    expect(line).toMatch(/never as silent writes/i);
  });
});

describe('section references', () => {
  it('reads the section the user named, in both languages', () => {
    expect(sectionRefIn('Move section 4 above section 3.')).toBe('4');
    expect(sectionRefIn('Færðu kafla 3 fram fyrir kafla 2.')).toBe('3');
    expect(sectionRefIn('no structure named here')).toBeUndefined();
  });
});

describe('the deterministic fast path cannot hijack a work product', () => {
  // Found by the native Part 28: "Bættu öryggisatriði við gátlistann í
  // skjalinu" was answered by the regex CRUD path with a CREATED TASK, without
  // the chat ever reaching the model — the fast path cannot tell "add a task"
  // from "add an item to the checklist". `agentController` now skips the CRUD
  // path whenever the capability needs the model, and these are the phrasings
  // that must set that flag.
  it.each([
    'Bættu öryggisatriði við gátlistann í skjalinu',
    'Merktu fyrsta atriðið í gátlistanum sem búið',
    'Færðu kafla 3 fram fyrir kafla 2 í skjalinu',
    'Add a responsibility column',
    'Setjið inn nýjan kafla í skýrsluna',
  ])('"%s" needs the model (edit/create artifact)', (message) => {
    const r = route(message, { artifactId: 'a1', artifactType: 'execution_plan' });
    expect(['edit_artifact', 'create_artifact', 'publish_artifact']).toContain(r.target);
  });

  it('the controller gates the CRUD path on the capability', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'agentController.ts'), 'utf8');
    expect(src).toContain('const capabilityNeedsModel');
    expect(src).toContain('const directCRUD = capabilityNeedsModel ? null : checkDirectCRUD(message);');
    // And the router must be consulted with the surface, so an OPEN artifact is
    // what makes "add a column" an edit rather than a create.
    expect(src).toContain('surfaceArtifactId');
  });
});
