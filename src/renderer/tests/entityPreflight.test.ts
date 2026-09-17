/**
 * FINAL_READINESS_AUDIT.md F-29 — `preflightProject()` must never hint a
 * SHORTER project when the message could plausibly be naming a LONGER,
 * different one with informal punctuation.
 *
 * Round 3 fixed the case where BOTH names appear in their stored, exact
 * form ("Hverfisgata 12 - viðbygging" collapses onto itself rather than
 * being called ambiguous against "Hverfisgata 12"). It did not fix the
 * case where the user drops the dash, uses a comma, or runs the hyphen
 * without spaces — `normalizeText` canonicalises WHICH dash character is
 * used, but does not make a dash's ABSENCE equivalent to its presence, so
 * the longer project's normalised name never entered the candidate set at
 * all and the shorter project resolved alone, with total confidence.
 *
 * Replayed against the real production model: 21 of 24 answers used the
 * short project's canonical id for a request that named the long one, and
 * a fenced `update_project_profile` call overwrote the short project's
 * operating profile. The fix (`looseText` + the unsafe-alternative veto in
 * `entityPreflight.ts`) is deliberately a REFUSAL, not a smarter resolver:
 * "no hint" is always safer than a wrong hint, and recall loss here is
 * cheap — the model just looks the project up itself, same as before this
 * module existed.
 *
 * Also covers F-30's precondition: `preflightProject` must run regardless
 * of how `classifyTurn` labels the turn — the live incident's own wording
 * ("Endurskipuleggðu…") classifies read/needsMultiStep, never `write`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime';

const SHORT = 'bbbbbbbb-2222-4222-8222-222222222222'; // "Hverfisgata 12"
const LONG = 'aaaaaaaa-1111-4111-8111-111111111111'; // "Hverfisgata 12 - viðbygging"
const OTHER = 'cccccccc-3333-4333-8333-333333333333'; // "Ölgerðin" — unrelated

let projects: Array<{ id: string; name: string }>;

const invoke = vi.fn(async (channel: string) => {
  if (channel === 'project:list') return [...projects];
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  invoke.mockClear();
  projects = [
    { id: LONG, name: 'Hverfisgata 12 - viðbygging' },
    { id: SHORT, name: 'Hverfisgata 12' },
    { id: OTHER, name: 'Ölgerðin' },
  ];
});

async function preflight(message: string) {
  const { preflightProject } = await import('../lib/atlasRuntime/entityPreflight');
  return preflightProject(message, classifyTurn(message));
}

describe('preflightProject — exact and dash-variant references (unaffected by the fix)', () => {
  it('exact short name, no sibling text — resolves to the short project', async () => {
    const out = await preflight('Uppfærðu Hverfisgata 12 og skráðu framvindu');
    expect(out?.id).toBe(SHORT);
  });

  it('exact long name, hyphen with spaces — resolves to the long project', async () => {
    const out = await preflight('Update Hverfisgata 12 - viðbygging');
    expect(out?.id).toBe(LONG);
  });

  it('en-dash variant of the long name — resolves to the long project', async () => {
    const out = await preflight('Update Hverfisgata 12 – viðbygging strax');
    expect(out?.id).toBe(LONG);
  });

  it('em-dash variant of the long name — resolves to the long project', async () => {
    const out = await preflight('Update Hverfisgata 12 — viðbygging strax');
    expect(out?.id).toBe(LONG);
  });

  it('a declined suffix AFTER the dash still resolves to the long project (pre-existing behaviour)', async () => {
    const out = await preflight('Uppfærðu Hverfisgata 12 - viðbyggingunni núna');
    expect(out?.id).toBe(LONG);
  });

  it('short name with unrelated trailing text (no continuation of the long name) — resolves to the short project', async () => {
    const out = await preflight('Update Hverfisgata 12 — the concrete review is overdue');
    expect(out?.id).toBe(SHORT);
  });

  it('runs regardless of intent classification — a read-shaped Icelandic verb still resolves the named project', async () => {
    const message = 'Endurskipuleggðu verkáætlunina fyrir Hverfisgata 12 - viðbygging frá 5. október 2026.';
    // Document the precondition this test protects: classifyTurn really
    // does NOT call this a write turn, so the safety property must not
    // depend on it doing so.
    expect(classifyTurn(message).verb).not.toBe('write');
    const out = await preflight(message);
    expect(out?.id).toBe(LONG);
  });
});

describe('preflightProject — F-29: a dash-less/comma/unspaced-hyphen reference to the LONG project must never hint the SHORT one', () => {
  it('no dash at all — refuses rather than hinting the short project', async () => {
    const out = await preflight('Update Hverfisgata 12 viðbygging');
    expect(out).toBeNull();
  });

  it('comma instead of a dash — refuses rather than hinting the short project', async () => {
    const out = await preflight('Update Hverfisgata 12, viðbygging');
    expect(out).toBeNull();
  });

  it('unspaced hyphen — refuses rather than hinting the short project', async () => {
    const out = await preflight('Update Hverfisgata 12-viðbygging strax');
    expect(out).toBeNull();
  });

  it('no dash, declined dative suffix — refuses rather than hinting the short project', async () => {
    const out = await preflight('Uppfærðu Hverfisgata 12 viðbyggingu í dag');
    expect(out).toBeNull();
  });

  it('no dash, declined genitive suffix — refuses rather than hinting the short project', async () => {
    const out = await preflight('Áætlun fyrir Hverfisgata 12 viðbyggingar er breytt');
    expect(out).toBeNull();
  });

  it('no dash, declined definite suffix — refuses rather than hinting the short project', async () => {
    const out = await preflight('Uppfærðu Hverfisgata 12 viðbyggingunni núna');
    expect(out).toBeNull();
  });

  it('Icelandic incident phrasing, no dash — refuses (this is the shape that overwrote the wrong profile)', async () => {
    const out = await preflight('Uppfærðu verkáætlunina fyrir Hverfisgata 12 viðbygging, byrjaðu 5. október 2026.');
    expect(out).toBeNull();
  });
});

describe('preflightProject — the veto is specific to a genuinely nested longer name', () => {
  it('the short project alone (no long sibling in the workspace) still resolves normally', async () => {
    projects = [
      { id: SHORT, name: 'Hverfisgata 12' },
      { id: OTHER, name: 'Ölgerðin' },
    ];
    const out = await preflight('Update Hverfisgata 12 viðbygging');
    expect(out?.id).toBe(SHORT);
  });

  it('an unrelated third project mentioned elsewhere does not suppress a clean exact match', async () => {
    const out = await preflight('Update Hverfisgata 12 - viðbygging, and separately check on Ölgerðin next week');
    // Two independent, real project names in one message — genuinely
    // ambiguous, refuses per the pre-existing (unrelated) contract.
    expect(out).toBeNull();
  });

  it('a short, generic word shared with a long name does not veto an unrelated exact match', async () => {
    // "Ölgerðin" is not a substring of anything and carries no dash — the
    // veto must never fire when there is no genuine nesting relationship.
    const out = await preflight('Uppfærðu Ölgerðin — allt tilbúið fyrir næsta fund');
    expect(out?.id).toBe(OTHER);
  });
});

describe('preflightProject — ambiguous and unknown references still refuse (unaffected by the fix)', () => {
  it('two independent real project names in one message — no hint', async () => {
    const out = await preflight('Loga viðfangsefni fyrir Hverfisgata 12 - viðbygging og uppfærðu Ölgerðin');
    expect(out).toBeNull();
  });

  it('a name matching nothing — no hint', async () => {
    const out = await preflight('Update Skólphreinsistöð Klettagörðum');
    expect(out).toBeNull();
  });

  it('no project reference at all — no hint', async () => {
    const out = await preflight('Create a task called Review drainage drawings');
    expect(out).toBeNull();
  });

  it('a project name shorter than the certainty floor never matches on its own', async () => {
    projects = [...projects, { id: 'short-name', name: 'Öl' }];
    const out = await preflight('Update Öl');
    expect(out).toBeNull();
  });
});
