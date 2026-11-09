/**
 * Stage A — routing for a Notebook source linked to a meeting (live defect).
 *
 * The owner's natural request routed to `edit_artifact`, so the model talked
 * about artifacts and the meeting-minutes association was never offered. These
 * cases pin the corrected route and the reconciliation phrasing, while keeping a
 * genuine document attach/structural edit out of the meeting path.
 */
import { describe, it, expect } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { routeCapability } from '../lib/atlasRuntime/capability';
import { resolveChatMutationAuthority } from '../lib/atlasRuntime/chatAuthority';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';

const LIVE_REQUEST =
  'Atlas, ég setti fundargerð inn í Notebook fyrir þetta verkefni. Tengdu hana við réttan fund í fundargerðaskránni. Ekki hlaða skjalinu aftur upp.';

function target(message: string) {
  return routeCapability(message, classifyTurn(message), { projectId: 'p1' });
}

describe('meeting-source routing', () => {
  it('an existing Notebook minutes document linked to a meeting is a meeting update', () => {
    const cap = target(
      'Atlas, ég setti fundargerð inn í Notebook fyrir þetta verkefni. Tengdu hana við réttan fund í fundargerðaskránni. Ekki hlaða skjalinu aftur upp.',
    );
    expect(cap.target).toBe('update_canonical_records');
    expect(cap.canonicalAsks).toContain('meeting');
  });

  it('a document linked to a named meeting is a meeting update, not a document edit', () => {
    const cap = target('Tengdu skjalið "G9 - Hönnunarfundur - nr 006.docx" við fundinn "Fundur annars verkefnis".');
    expect(cap.target).toBe('update_canonical_records');
  });

  it('a reconciliation over the minutes stays a reviewed proposal', () => {
    const cap = target('Farðu yfir fundargerðirnar og uppfærðu verkefnið.');
    expect(cap.target).toBe('propose_canonical_records');
    expect(cap.reconciliation).toBe(true);
  });

  it('a structural document attach with no meeting stays a document edit', () => {
    const cap = target('Tengdu kaflann við innganginn í skýrslunni.');
    expect(cap.target).not.toBe('update_canonical_records');
  });

  it('the owner\'s request earns a bounded meeting-minutes grant', () => {
    const grants = resolveChatMutationAuthority({
      userMessage: LIVE_REQUEST,
      writeBasisCandidates: findExplicitWriteCandidates(LIVE_REQUEST),
      establishedProjectContext: { projectId: 'p1' },
      entityResolution: [],
    });
    expect(grants.some((g) => g.family === 'meeting_minute')).toBe(true);
  });

  it('a document linked to a named meeting earns the same grant', () => {
    const message = 'Tengdu skjalið "G9 - Hönnunarfundur - nr 006.docx" við fundinn "Fundur annars verkefnis".';
    const grants = resolveChatMutationAuthority({
      userMessage: message,
      writeBasisCandidates: findExplicitWriteCandidates(message),
      establishedProjectContext: { projectId: 'p1' },
      entityResolution: [],
    });
    expect(grants.some((g) => g.family === 'meeting_minute')).toBe(true);
  });
});
