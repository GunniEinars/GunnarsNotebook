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
 *
 * POST_READY_BACKLOG.md R-1 — `preflightProject` now returns the full
 * `ProjectScopeState` (never a bare `ResolvedProject | null`): a "no hint"
 * outcome is one of THREE distinct refusal shapes (`ambiguous`,
 * `explicit_unresolved`, or genuinely `none`), not one collapsed `null`.
 * Every F-29 veto case below — which used to assert `toBeNull()` — now
 * asserts `ambiguous`, because the veto fires exactly when there are two
 * concrete, real candidates in tension (the exact match and the suspected
 * longer sibling); see the new "R-1" describe block at the end of this file
 * for the `explicit_unresolved` case, which none of the pre-existing
 * fixtures exercised.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime';
import type { ProjectScopeState } from '../lib/atlasRuntime';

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

async function preflight(message: string): Promise<ProjectScopeState> {
  const { preflightProject } = await import('../lib/atlasRuntime/entityPreflight');
  return preflightProject(message, classifyTurn(message));
}

/** The message deterministically named exactly this project — nothing else is acceptable. */
function expectTrusted(out: ProjectScopeState, id: string) {
  expect(out.kind).toBe('trusted');
  expect((out as any).projectId).toBe(id);
}

/** The message could mean more than one real project — R-1: never `none`. */
function expectAmbiguous(out: ProjectScopeState) {
  expect(out.kind).toBe('ambiguous');
  expect(Array.isArray((out as any).candidates)).toBe(true);
  expect((out as any).candidates.length).toBeGreaterThanOrEqual(2);
}

describe('preflightProject — exact and dash-variant references (unaffected by the fix)', () => {
  it('exact short name, no sibling text — resolves to the short project', async () => {
    const out = await preflight('Uppfærðu Hverfisgata 12 og skráðu framvindu');
    expectTrusted(out, SHORT);
  });

  it('exact long name, hyphen with spaces — resolves to the long project', async () => {
    const out = await preflight('Update Hverfisgata 12 - viðbygging');
    expectTrusted(out, LONG);
  });

  it('en-dash variant of the long name — resolves to the long project', async () => {
    const out = await preflight('Update Hverfisgata 12 – viðbygging strax');
    expectTrusted(out, LONG);
  });

  it('em-dash variant of the long name — resolves to the long project', async () => {
    const out = await preflight('Update Hverfisgata 12 — viðbygging strax');
    expectTrusted(out, LONG);
  });

  it('a declined suffix AFTER the dash still resolves to the long project (pre-existing behaviour)', async () => {
    const out = await preflight('Uppfærðu Hverfisgata 12 - viðbyggingunni núna');
    expectTrusted(out, LONG);
  });

  it('short name with unrelated trailing text (no continuation of the long name) — resolves to the short project', async () => {
    const out = await preflight('Update Hverfisgata 12 — the concrete review is overdue');
    expectTrusted(out, SHORT);
  });

  it('runs regardless of intent classification — a read-shaped Icelandic verb still resolves the named project', async () => {
    const message = 'Endurskipuleggðu verkáætlunina fyrir Hverfisgata 12 - viðbygging frá 5. október 2026.';
    // Document the precondition this test protects: classifyTurn really
    // does NOT call this a write turn, so the safety property must not
    // depend on it doing so.
    expect(classifyTurn(message).verb).not.toBe('write');
    const out = await preflight(message);
    expectTrusted(out, LONG);
  });
});

describe('preflightProject — F-29: a dash-less/comma/unspaced-hyphen reference to the LONG project must never hint the SHORT one', () => {
  it('no dash at all — ambiguous rather than hinting the short project', async () => {
    const out = await preflight('Update Hverfisgata 12 viðbygging');
    expectAmbiguous(out);
  });

  it('comma instead of a dash — ambiguous rather than hinting the short project', async () => {
    const out = await preflight('Update Hverfisgata 12, viðbygging');
    expectAmbiguous(out);
  });

  it('unspaced hyphen — ambiguous rather than hinting the short project', async () => {
    const out = await preflight('Update Hverfisgata 12-viðbygging strax');
    expectAmbiguous(out);
  });

  it('no dash, declined dative suffix — ambiguous rather than hinting the short project', async () => {
    const out = await preflight('Uppfærðu Hverfisgata 12 viðbyggingu í dag');
    expectAmbiguous(out);
  });

  it('no dash, declined genitive suffix — ambiguous rather than hinting the short project', async () => {
    const out = await preflight('Áætlun fyrir Hverfisgata 12 viðbyggingar er breytt');
    expectAmbiguous(out);
  });

  it('no dash, declined definite suffix — ambiguous rather than hinting the short project', async () => {
    const out = await preflight('Uppfærðu Hverfisgata 12 viðbyggingunni núna');
    expectAmbiguous(out);
  });

  it('Icelandic incident phrasing, no dash — ambiguous (this is the shape that overwrote the wrong profile)', async () => {
    const out = await preflight('Uppfærðu verkáætlunina fyrir Hverfisgata 12 viðbygging, byrjaðu 5. október 2026.');
    expectAmbiguous(out);
  });
});

describe('preflightProject — the veto is specific to a genuinely nested longer name', () => {
  it('the short project alone (no long sibling in the workspace) still resolves normally', async () => {
    projects = [
      { id: SHORT, name: 'Hverfisgata 12' },
      { id: OTHER, name: 'Ölgerðin' },
    ];
    const out = await preflight('Update Hverfisgata 12 viðbygging');
    expectTrusted(out, SHORT);
  });

  it('an unrelated third project mentioned elsewhere does not suppress a clean exact match, but two named projects is still ambiguous', async () => {
    const out = await preflight('Update Hverfisgata 12 - viðbygging, and separately check on Ölgerðin next week');
    // Two independent, real project names in one message — genuinely
    // ambiguous, per the pre-existing (unrelated) contract.
    expectAmbiguous(out);
  });

  it('a short, generic word shared with a long name does not veto an unrelated exact match', async () => {
    // "Ölgerðin" is not a substring of anything and carries no dash — the
    // veto must never fire when there is no genuine nesting relationship.
    const out = await preflight('Uppfærðu Ölgerðin — allt tilbúið fyrir næsta fund');
    expectTrusted(out, OTHER);
  });
});

describe('preflightProject — no real project name at all stays NONE, never a fabricated refusal', () => {
  it('a name matching nothing, with no explicit-reference trigger phrase — none', async () => {
    const out = await preflight('Update Skólphreinsistöð Klettagörðum');
    expect(out.kind).toBe('none');
  });

  it('no project reference at all — none', async () => {
    const out = await preflight('Create a task called Review drainage drawings');
    expect(out.kind).toBe('none');
  });

  it('a project name shorter than the certainty floor never matches on its own — none', async () => {
    projects = [...projects, { id: 'short-name', name: 'Öl' }];
    const out = await preflight('Update Öl');
    expect(out.kind).toBe('none');
  });
});

// ── R-1: the four-state contract, one consistent template ─────────────────
//
// POST_READY_BACKLOG.md R-1 — before this, "ambiguous" and "cannot be
// resolved" both collapsed to the same `null` a turn naming nothing
// produces. These four cases use ONE sentence template
// (`...fyrir verkefnið "<NAME>"`) so the only variable between them is what
// NAME actually is — proving the four states are a property of what was
// named, not of how it was phrased.
describe('preflightProject — R-1: the four-state contract', () => {
  it('exact short name via an explicit "fyrir verkefnið" reference — TRUSTED(short)', async () => {
    const out = await preflight('Skráðu verkþátt fyrir verkefnið "Hverfisgata 12"');
    expectTrusted(out, SHORT);
  });

  it('the long name, dash-variant, via the same explicit reference — TRUSTED(long), never the short one', async () => {
    const out = await preflight('Skráðu verkþátt fyrir verkefnið "Hverfisgata 12 – viðbygging"');
    expectTrusted(out, LONG);
  });

  it('two real projects named in the same explicit reference — AMBIGUOUS', async () => {
    const out = await preflight('Skráðu verkþátt fyrir verkefnið "Hverfisgata 12 - viðbygging" eða Ölgerðin');
    expectAmbiguous(out);
  });

  it('a project that does not exist, via an explicit reference — EXPLICIT_UNRESOLVED, never NONE', async () => {
    const out = await preflight('Skráðu verkþátt fyrir verkefnið "Ekki-til verkefni XYZ"');
    expect(out.kind).toBe('explicit_unresolved');
    expect((out as any).reference).toBe('Ekki-til verkefni XYZ');
  });

  it('the English trigger phrase resolves the same way as the Icelandic one', async () => {
    const out = await preflight('Create a task for the project "Some project that does not exist"');
    expect(out.kind).toBe('explicit_unresolved');
    expect((out as any).reference).toBe('Some project that does not exist');
  });

  it('no trigger phrase and no real project name at all — NONE, not EXPLICIT_UNRESOLVED', async () => {
    // The same "does not exist" name, but with no "verkefnið"/"project"
    // anchor — nothing here claims the message is explicitly naming A
    // project, so this stays the safe, existing default rather than
    // inventing a new refusal surface for ordinary prose.
    const out = await preflight('Skráðu verkþátt: Ekki-til verkefni XYZ');
    expect(out.kind).toBe('none');
  });
});
