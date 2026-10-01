/**
 * 3.79.6 release blocker — a durable noun inside a QUOTED ROW NAME must not
 * claim the turn for the artifact register.
 *
 * The live Part 11 failure: `Mark "E2E-NAME — Úttekt" as done in E2E Atlas —
 * Hverfisgata 12.` updates a TASK. "Úttekt" (survey) is part of the task's
 * quoted title, and the capability router read it as a durable-noun document
 * request, routed the turn to `edit_artifact`, and the write envelope then
 * REFUSED the `update_task` the model chose. Nothing was written; the exact-name
 * project's row stayed `todo`.
 *
 * The fix: a quoted span with no create/edit/publish verb is a NAME, not a
 * request (`withoutQuotedNames`), so a durable noun that survives only inside
 * such a name does not force the document route, and a register-less write falls
 * through to the canonical default. A genuine document edit names the document
 * as the object of the verb, and a genuine create carries a create verb — both
 * still route to the artifact.
 */
import { describe, it, expect } from 'vitest';
import {
  classifyTurn,
  routeCapability,
  deriveWriteEnvelope,
  envelopeHintFor,
  checkWriteAuthority,
} from '../lib/atlasRuntime';

const route = (message: string, surface: Record<string, unknown> = {}) =>
  routeCapability(message, classifyTurn(message), surface as never);

const envelopeFor = (message: string, surface: Record<string, unknown> = {}) => {
  const intent = classifyTurn(message);
  const capability = routeCapability(message, intent, surface as never);
  return { intent, capability, envelope: deriveWriteEnvelope(message, intent, envelopeHintFor(capability)) };
};

const ARTIFACT_TARGETS = new Set(['create_artifact', 'edit_artifact', 'publish_artifact']);

describe('a durable noun inside a quoted row name is a NAME, not a document request', () => {
  const PART11 = 'Mark "E2E-NAME — Úttekt" as done in E2E Atlas — Hverfisgata 12.';
  const PART11_ARGS = { targetName: 'E2E-NAME — Úttekt', _projectName: 'E2E Atlas — Hverfisgata 12', status: 'done' };

  it('the live Part 11 turn routes to a canonical update, not an artifact', () => {
    const { capability } = envelopeFor(PART11, { projectId: 'exact-project-id' });
    expect(ARTIFACT_TARGETS.has(capability.target)).toBe(false);
    expect(capability.target).toBe('update_canonical_records');
  });

  it('the write envelope authorises the task update the model chose', () => {
    const { envelope } = envelopeFor(PART11, { projectId: 'exact-project-id' });
    expect(checkWriteAuthority('update_task', envelope, PART11_ARGS, PART11).allowed).toBe(true);
    // The regression was the envelope named the ARTIFACT register and refused
    // every canonical tool; it must no longer be scoped to the document.
    expect(envelope.registers).not.toContain('artifact');
  });

  it('the English equivalent behaves the same', () => {
    const msg = 'Mark "Site survey" as done in Hverfisgata 12.';
    const { capability, envelope } = envelopeFor(msg, { projectId: 'p' });
    expect(capability.target).toBe('update_canonical_records');
    expect(checkWriteAuthority('update_task', envelope, { targetName: 'Site survey' }, msg).allowed).toBe(true);
  });

  it('the classifier scoping is unchanged: it is the CAPABILITY that must not read the name as a noun', () => {
    // `classifyTurn` has always left registers empty for this phrasing; the bug
    // was the router reading the quoted noun, so this pins that starting point.
    const intent = classifyTurn(PART11);
    expect(intent.verb).toBe('write');
    expect([...intent.registers]).toEqual([]);
  });
});

describe('genuine document turns are untouched', () => {
  it('an unquoted durable noun with an edit verb still edits the document', () => {
    const r = route('Uppfærðu framkvæmdaáætlunina fyrir verkefnið.');
    expect(r.target).toBe('edit_artifact');
  });

  it('an English "the execution plan" edit still edits the document', () => {
    const r = route('Update the execution plan with the new demolition sequence.');
    expect(r.target).toBe('edit_artifact');
  });

  it('a create verb naming a quoted type still creates the artifact', () => {
    const r = route('Búðu til "gátlista" fyrir öryggisúttekt.');
    expect(r.target).toBe('create_artifact');
  });

  it('with a document OPEN, an edit verb still targets the open document', () => {
    const r = route('Færðu rafmagnsrof fremst í undirbúninginn.', {
      projectId: 'p',
      artifactId: 'art-1',
      artifactType: 'freeform_professional',
    });
    expect(r.target).toBe('edit_artifact');
  });
});
