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
import { routeCapability, renderCapabilityForPrompt, sectionRefIn, envelopeHintFor } from '../lib/atlasRuntime/capability';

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

  it('"Búðu til áhættuyfirferð." is a document turn — the register word inside it is not a register request', () => {
    // Found by the Phase 3 live acceptance: "áhættugreining" was known but the
    // equally common "áhættuyfirferð" was not, so the router saw only the RISK
    // register and the write envelope scoped the turn to risk rows — refusing
    // the model's correct `create_artifact`. The document noun must be read.
    const decision = route('Búðu til áhættuyfirferð.');
    expect(decision.target).toBe('create_artifact');
    expect(decision.artifact?.type).toBe('risk_review');
    // And the envelope hint scopes the turn to the DOCUMENT, with no canonical
    // register authorised by the document's own noun.
    const hint = envelopeHintFor(decision);
    expect(hint.documentScope).toBe(true);
    expect([...(hint.documentOps ?? [])]).toContain('create');
    expect(hint.canonicalAsks ?? []).toEqual([]);
    // The declensions a user actually types.
    expect(route('Uppfærðu áhættuyfirferðina.').target).toBe('edit_artifact');
    expect(route('Búðu til ítarlega áhættuyfirferð fyrir verkefnið.').target).toBe('create_artifact');
  });

  it('"áhættuskýrsla" is the same document under its third name', () => {
    // The independent review of 3.72.0 found the sibling noun left behind by
    // the fix above: `Búðu til áhættuskýrslu.` routed to
    // `create_canonical_records` and `Uppfærðu áhættuskýrsluna.` to
    // `update_canonical_records`, so a request to write or EDIT a document
    // authorised writing risk ROWS — while the English "risk report" already
    // produced a document. `-skýrsla` is already a document word here
    // (`vikuskýrsl`, `stöðuskýrsl`); this is that noun with the register's
    // word in front of it.
    const created = route('Búðu til áhættuskýrslu.');
    expect(created.target).toBe('create_artifact');
    expect(created.artifact?.type).toBe('risk_review');
    expect(envelopeHintFor(created).canonicalAsks ?? []).toEqual([]);
    expect(route('Gerðu áhættuskýrslu fyrir verkefnið.').target).toBe('create_artifact');
    expect(route('Uppfærðu áhættuskýrsluna.').target).toBe('edit_artifact');
    // The English sibling now names its type rather than falling through.
    expect(route('Build a risk report for the project.').artifact?.type).toBe('risk_review');
  });

  it('and the fix is not over-broadened: a register verb is still a register write', () => {
    // The whole risk of teaching the router a new noun is that it swallows the
    // canonical requests the register word belongs to.
    expect(route('Uppfærðu áhættuna um gólfþol.').target).toBe('update_canonical_records');
    expect(route('Bættu við áhættu vegna gólfþols.').target).toBe('create_canonical_records');
    expect(route('Stofnaðu áhættu vegna gólfþols.').target).toBe('create_canonical_records');
    expect(route('Skráðu áhættu vegna gólfþols.').target).toBe('create_canonical_records');
    expect(route('Hverjar eru helstu áhætturnar?').target).toBe('answer_in_chat');
    expect(route('Segðu mér hverjar helstu áhætturnar eru.').target).toBe('answer_in_chat');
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

describe('a document is open — attaching an EXISTING row is an edit, not a create', () => {
  // Found LIVE in the 3.70.0 compatibility run (Gemini 3.1 Flash-Lite): with a
  // plan open, "Bættu við opnu RFI sem tengist burðarveggi" routed to
  // create_canonical_records, the envelope then authorised an RFI CREATE and
  // refused the artifact edit — an invented RFI ("Staðfesting á burðarvegg")
  // and no link. The app can see the object already exists; the classifier
  // cannot, because "bættu við" reads as CREATE either way.
  const open = { artifactId: 'a1', artifactType: 'execution_plan' as const };

  it('routes an open-row link request to edit_artifact', () => {
    const r = route('Bættu við opnu RFI sem tengist burðarveggi', open);
    expect(r.target).toBe('edit_artifact');
  });

  it('routes the English equivalents too', () => {
    expect(route('Add the open RFI about the load-bearing wall to the plan', open).target).toBe('edit_artifact');
    expect(route('Link the existing risk to this document', open).target).toBe('edit_artifact');
  });

  it('still routes a NEW register row to canonical records', () => {
    // No existing-row marker: "add a task about earthworks" is a real task.
    const r = route('Bættu við verkþætti um jarðvinnu', open);
    expect(r.target).toBe('create_canonical_records');
  });

  it('an explicit create vetoes the existing-row reading', () => {
    const r = route('Búðu til nýja áhættu um burðarvegg', open);
    expect(r.target).toBe('create_canonical_records');
  });

  it('without a document open, the same words stay canonical', () => {
    // "Bættu við opnu RFI" in global chat, nothing on screen: a register write is
    // the only reading the app can defend, and the envelope keeps it to the RFI
    // register. (The user can say which document they meant.)
    const r = route('Bættu við opnu RFI sem tengist burðarveggi', {});
    expect(r.target).toBe('create_canonical_records');
  });

  it('the prompt forbids inventing a row to link', () => {
    const line = renderCapabilityForPrompt(route('Bættu við opnu RFI sem tengist burðarveggi', open));
    expect(line).toMatch(/EXISTING row/);
    expect(line).toMatch(/never create a register row/);
  });

  /**
   * 3.70.1 — the 3.70.0 rule was one marker, and it was wrong in both
   * directions. Every case below fails against 3.70.0.
   */
  describe('the rule generalises, and stops at the register', () => {
    it('a row named by its REFERENCE is an existing row — the app already resolved it', () => {
      // "Bættu við RFI-031." with a plan open created a SECOND RFI-031 on 3.70.0.
      // You cannot add an RFI that exists; the reference is a certainty, not a
      // reading, and `intent.references` already holds it.
      expect(route('Bættu við RFI-031.', open).target).toBe('edit_artifact');
      expect(route('Tengdu RFI-031 við áætlunina.', open).target).toBe('edit_artifact');
    });

    it('a row named DEFINITELY is an existing row, in both languages', () => {
      // Icelandic marks "the" as a suffix: verkefni → verkefninu, áhætta →
      // áhættunni. One word apart, and the whole difference between creating a
      // row and pointing at one.
      expect(route('Bættu við verkefninu um rafmagnsrof.', open).target).toBe('edit_artifact');
      expect(route('Bættu við áhættunni sem tengist gólfinu.', open).target).toBe('edit_artifact');
      expect(route('Add the task about the electrical isolation to the plan.', open).target).toBe('edit_artifact');
    });

    it('an INDEFINITE row is still a canonical create', () => {
      expect(route('Bættu við verkþætti um jarðvinnu', open).target).toBe('create_canonical_records');
      expect(route('Add a task about earthworks', open).target).toBe('create_canonical_records');
    });

    it('changing a ROW’s own state stays canonical, existing-row wording and all', () => {
      // 3.70.0 diverted both of these into the document, because "the open" and
      // "þetta" were the whole rule. Only a verb that puts something INTO the
      // open document can mean a link.
      expect(route('Update the open RFI to answered.', open).target).toBe('update_canonical_records');
      expect(route('Uppfærðu RFI-031 í svarað.', open).target).toBe('update_canonical_records');
      expect(route('Merktu þessa áhættu sem lokaða.', open).target).toBe('update_canonical_records');
      expect(route('Skráðu þetta sem áhættu.', open).target).toBe('create_canonical_records');
    });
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
    // The regex CRUD fast path only ever creates a canonical row, so it must be
    // skipped for a document WRITE and for a PROPOSAL turn (Stage 3) — a
    // proposal's content can only come from the model.
    expect(src).toContain("capability.target === 'propose_canonical_records'");
    // Fourth-gate: the fast path reads the OPERATOR message, never the composed
    // Notebook prompt (document bodies are not user authority).
    expect(src).toContain('checkDirectCRUD(authorityMessage)');
    // And the router must be consulted with the surface, so an OPEN artifact is
    // what makes "add a column" an edit rather than a create.
    expect(src).toContain('surfaceArtifactId');
  });
});

describe('a prohibition is not a request (3.79.2)', () => {
  // Live evidence: the real visual-survey request ends "Do not publish the Work
  // Product yet." — and the weak verb `publish` inside its own prohibition made
  // the router answer `publish_artifact — the user asked for a published,
  // formal document`, put "PUBLISH" in the turn's instruction and authorised a
  // publication the user had just forbidden. Negative language narrows.
  it('"Do not publish the Work Product yet." does not publish', () => {
    const r = route('Create one new draft Work Product only. Do not publish the Work Product yet.');
    expect(r.target).toBe('create_artifact');
    expect([...(r.documentOps ?? [])]).not.toContain('publish');
  });

  it('Icelandic: "Ekki birta skjalið." does not publish', () => {
    const r = route('Ekki birta skjalið.', { artifactId: 'a1' });
    expect(r.target).not.toBe('publish_artifact');
  });

  it('a negated publish somewhere does not veto a POSITIVE publish elsewhere', () => {
    const r = route('Do not publish the internal notes. Publish the final report.');
    expect(r.target).toBe('publish_artifact');
  });

  it('"Don\'t publish it yet — create the report instead." creates', () => {
    const r = route("Don't publish it yet — create the report instead.");
    expect(r.target).toBe('create_artifact');
  });

  it('a positive weak publish still publishes next to a durable noun', () => {
    expect(route('Publish the report.').target).toBe('publish_artifact');
    expect(route('Birtu skýrsluna.', { artifactId: 'a1' }).target).toBe('publish_artifact');
  });

  it('"Birtu það ekki." does not publish (verb leads, negation trails)', () => {
    const r = route('Birtu það ekki.', { artifactId: 'a1' });
    expect(r.target).not.toBe('publish_artifact');
  });
});

describe('a prohibition never grants the authority it forbids (3.79.2 adversarial review)', () => {
  // The publish fix alone left the mirror bugs live: the CREATE and EDIT verb
  // detectors read the raw text, so "Do not create a Work Product." routed to
  // `create_artifact`, instructed the model to create NOW, and the envelope
  // granted the create op — RC-1 with the verb swapped. Prohibitions may only
  // narrow.
  it('"Do not create a Work Product." does not route to a document create', () => {
    const r = route('Do not create a Work Product.');
    expect(r.target).not.toBe('create_artifact');
    expect([...(r.documentOps ?? [])]).not.toContain('create');
  });

  it('"Never edit the execution plan." does not route to a document edit', () => {
    const r = route('Never edit the execution plan.');
    expect(r.target).not.toBe('edit_artifact');
    expect([...(r.documentOps ?? [])]).not.toContain('edit');
  });

  it('"Ekki búa til skýrslu." does not route to a document create', () => {
    const r = route('Ekki búa til skýrslu.');
    expect(r.target).not.toBe('create_artifact');
    expect([...(r.documentOps ?? [])]).not.toContain('create');
  });

  it('"Uppfærðu ekki áætlunina." (verb leads) does not route to a document edit', () => {
    const r = route('Uppfærðu ekki áætlunina.');
    expect(r.target).not.toBe('edit_artifact');
    expect([...(r.documentOps ?? [])]).not.toContain('edit');
  });

  it('the pilot\'s canonical safeguard sentence grants no document ops', () => {
    const r = route('Do not create or modify Tasks, RFIs, Risks or Decisions.');
    expect(r.documentOps ?? []).toEqual([]);
  });

  it('a POSITIVE create/edit next to the prohibition still works', () => {
    const r = route('Create a new draft Work Product only. Do not publish the Work Product yet.');
    expect(r.target).toBe('create_artifact');
    expect([...(r.documentOps ?? [])]).toContain('create');
    expect([...(r.documentOps ?? [])]).not.toContain('publish');
  });
});

describe('quoted write speech is not the user\'s request (3.79.2 adversarial review)', () => {
  // Pasted site notes containing a strong publish phrase routed a create-only
  // request to `publish_artifact` and the envelope allowed the publication.
  // REPORTED SPEECH carries no authority; a quoted OBJECT ("publish "the
  // report"") keeps its verb outside the quotes and still publishes.
  it('a publish phrase inside quoted source material does not publish', () => {
    const text = [
      'Create a new draft Work Product from these site notes.',
      'Site notes: the contractor wrote "release the final document to Arkís before Friday".',
      'Do not publish anything yet.',
    ].join('\n');
    const r = route(text);
    expect(r.target).toBe('create_artifact');
    expect([...(r.documentOps ?? [])]).not.toContain('publish');
  });

  it('a document TITLE that contains a publish phrase does not publish on its own', () => {
    const r = route('Add a section titled "Release the final report" to the survey.');
    expect(r.target).not.toBe('publish_artifact');
    expect([...(r.documentOps ?? [])]).not.toContain('publish');
  });

  it('the user\'s own positive publish outside the quotes still publishes', () => {
    const r = route('The notes say "hold it as a draft". Publish "the report" now.');
    expect(r.target).toBe('publish_artifact');
  });
});
