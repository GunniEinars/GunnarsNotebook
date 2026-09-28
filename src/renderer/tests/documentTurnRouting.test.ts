/**
 * 3.78.1 — the pilot turn routes to CREATE, and a prohibition never authorises.
 *
 * Replayed from the two real persisted prompts of the first construction pilot
 * (`doc_analysis_1790603254764` / `doc_analysis_1790603654625`, 2026-09-28):
 *
 *   • both asked, explicitly, for a durable Artifact from two wall photographs;
 *   • both routed to `publish_artifact` — because the word "release" appears in
 *     the SECTION TITLE "Demolition Release — Current Blockers" and among the
 *     weak publication verbs it counted, next to the durable noun "Artifact";
 *   • both widened the write envelope with the user's own PROHIBITION
 *     ("Do NOT create or modify Tasks…") read as an ask for `task` / `project`.
 *
 * The phrases below are the exact triggers, and the assertions fail on 3.78.0.
 */
import { describe, expect, it } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime';
import { envelopeHintFor, routeCapability } from '../lib/atlasRuntime/capability';
import { deriveWriteEnvelope } from '../lib/atlasRuntime/writeEnvelope';

const route = (message: string, surface: Parameters<typeof routeCapability>[2] = { sourceMaterialPresent: true, documentsSelected: true }) =>
  routeCapability(message, classifyTurn(message), surface);

const PILOT_REQUEST =
  'Create a NEW WORK PRODUCT / ARTIFACT. Artifact type: freeform_professional. Artifact title: ' +
  'Wall Demolition — Existing Conditions Survey. This is explicitly an ARTIFACT CREATION request. ' +
  'Actually CREATE the Work Product Artifact. Do not merely show the result in the Results panel. ' +
  'Do not create or modify Tasks, RFIs, Risks, Decisions, Deliverables, Contacts, or any other project register. ' +
  'It is NOT a request to create or modify any canonical project register. ' +
  'Then create a section: DEMOLITION RELEASE — CURRENT BLOCKERS and identify everything that currently ' +
  'prevents release of the wall for demolition.';

describe('the pilot turn reaches CREATE, not publish', () => {
  it('the explicit artifact request routes to create_artifact with its type', () => {
    const r = route(PILOT_REQUEST);
    expect(r.target).toBe('create_artifact');
    expect(r.artifact?.type).toBe('freeform_professional');
  });

  it('"release of the wall" is construction language, not publication', () => {
    expect(route('Identify everything that currently prevents release of the wall for demolition.').target).not.toBe(
      'publish_artifact'
    );
    expect(route('Create a section: DEMOLITION RELEASE — CURRENT BLOCKERS.').target).not.toBe('publish_artifact');
  });

  it('a publication request still publishes', () => {
    // The weak verb counts where it names a document (STRONG), and "publish"
    // itself stays unambiguous.
    const formal = route('Release the final report as a formal document.', {});
    expect(formal.target).toBe('publish_artifact');
    expect(route('Publish the minutes of the meeting.', { artifactId: 'a1' }).target).toBe('publish_artifact');
    expect(route('Birtu skjalið.', { artifactId: 'a1' }).target).toBe('publish_artifact');
  });

  it('the 3.69.0 regressions stay fixed', () => {
    expect(route('What is the issue with RFI-031?', {}).target).not.toBe('publish_artifact');
    expect(route('Birtu mér lista yfir opnar áhættur.', {}).target).not.toBe('publish_artifact');
    expect(route('Export the RFI list to CSV.', {}).target).not.toBe('publish_artifact');
    expect(route('Opnar athugasemdir í skýrslunni.', {}).target).not.toBe('publish_artifact');
  });

  it('the generic B2 phrase — "Review this evidence and create a Work Product" — creates', () => {
    const r = route('Review this evidence and create a Work Product.', { sourceMaterialPresent: true });
    expect(r.target).toBe('create_artifact');
  });
});

describe('a prohibition narrows the envelope, never widens it', () => {
  it('the pilot sentence authorises no canonical register', () => {
    const r = route(PILOT_REQUEST);
    expect(r.canonicalAsks).toEqual([]);
    const envelope = deriveWriteEnvelope(PILOT_REQUEST, classifyTurn(PILOT_REQUEST), envelopeHintFor(r));
    expect(envelope.unrestricted).toBe(false);
    expect([...envelope.registers]).toEqual(['artifact']);
    expect([...envelope.registers]).not.toContain('task');
    expect([...envelope.registers]).not.toContain('project');
  });

  it('"ekki búa til verkþætti" is not an ask either', () => {
    const msg = 'Búðu til framkvæmdaáætlun. Ekki búa til verkþætti, RFI eða áhættur.';
    const r = route(msg, { sourceMaterialPresent: true });
    expect(r.target).toBe('create_artifact');
    expect(r.canonicalAsks).toEqual([]);
  });

  it('a genuine ask in the same breath is still authorised', () => {
    const msg =
      'Create the execution plan and update the task deadlines for the demolition phase.';
    const r = route(msg, { sourceMaterialPresent: true });
    expect(r.target).toBe('create_artifact');
    expect(r.canonicalAsks).toContain('task');
    const envelope = deriveWriteEnvelope(msg, classifyTurn(msg), envelopeHintFor(r));
    expect([...envelope.registers]).toContain('task');
  });

  it('register writes untouched by the pilot change still resolve as asks', () => {
    const r = route('Búðu til verkþátt sem heitir Steypa.', {});
    expect(classifyTurn('Búðu til verkþátt sem heitir Steypa.').registers.has('task')).toBe(true);
    expect(r.target).not.toBe('create_artifact');
  });
});
