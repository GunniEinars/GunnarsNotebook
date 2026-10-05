/**
 * Stage 6 Phase 8 — R-1 write-authority blocker.
 *
 * The confirmed live failure: with a document open, the user asked
 *
 *   "Bættu við opnu RFI sem tengist burðarveggi."
 *
 * which is a request to LINK an EXISTING RFI into the document. The router
 * recognised that (`existingRowRequest` → `edit_artifact`) but the write
 * envelope's `explicitCanonicalAsks` independently re-read the same clause as a
 * bare "RFI" ask and authorised `create_rfi` — so a model could invent a new
 * row instead of linking the one that exists.
 *
 * The fix is a single shared deterministic classification used by BOTH
 * `routeCapability` and `explicitCanonicalAsks`: `isExistingEntityAttachRequest`.
 * These tests pin the contract in both directions — link-existing must never
 * authorise a canonical CREATE, while explicit and indefinite creates must stay
 * authorised exactly as before.
 *
 * Pure routing/authority tests; the resolver tests use one adapter mock so the
 * app can be seen to resolve, or refuse to resolve, a row the user named.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { classifyTurn } from '../lib/atlasRuntime/intent';
import {
  envelopeHintFor,
  explicitCanonicalAsks,
  isExistingEntityAttachRequest,
  routeCapability,
} from '../lib/atlasRuntime/capability';
import { checkWriteAuthority, deriveWriteEnvelope, writeAuthorityRefusal } from '../lib/atlasRuntime/writeEnvelope';

const SURFACE = { artifactId: 'art-1', artifactType: 'freeform_professional' } as const;

const LINK_REQUEST = 'Bættu við opnu RFI sem tengist burðarveggi.';
const LINK_REQUEST_REF = 'Bættu við RFI-031 sem tengist burðarveggi.';
const EXPLICIT_CREATE = 'Stofnaðu nýtt RFI um burðarvegg';
const INDEFINITE_CREATE = 'Bættu við verkþætti um jarðvinnu';

// ── One adapter mock: the resolver half of the contract ──────────────────────
let rfis: any[] = [];
const invoke = vi.fn(async (command: string) => {
  if (command === 'rfi:list') return [...rfis];
  return null;
});
vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  rfis = [];
  invoke.mockClear();
});

const route = (message: string, surface: Record<string, unknown> = {}) =>
  routeCapability(message, classifyTurn(message), surface as any);

// ── The shared helper ────────────────────────────────────────────────────────

describe('R-1: ONE shared existing-entity/attach classification', () => {
  it('recognises the attach-an-existing-row request', () => {
    expect(isExistingEntityAttachRequest(LINK_REQUEST)).toBe(true);
    expect(isExistingEntityAttachRequest(LINK_REQUEST_REF)).toBe(true);
  });

  it('is NOT the plain attach verb alone — a create stays a create', () => {
    expect(isExistingEntityAttachRequest(EXPLICIT_CREATE)).toBe(false);
    // "Bættu við verkþætti" attaches nothing that already exists: an indefinite
    // object is a new row, so the rule must not fire on the verb alone.
    expect(isExistingEntityAttachRequest(INDEFINITE_CREATE)).toBe(false);
  });
});

// ── 1. The live link request ────────────────────────────────────────────────

describe('R-1: linking an existing RFI must not authorise an RFI create', () => {
  it('routes to edit_artifact with an empty canonical-ask set', () => {
    const intent = classifyTurn(LINK_REQUEST);
    const capability = routeCapability(LINK_REQUEST, intent, SURFACE as any);
    expect(capability.target).toBe('edit_artifact');
    expect(capability.documentOps).toEqual(['edit']);
    expect(capability.canonicalAsks).toEqual([]);
  });

  it('refuses create_rfi and allows edit_artifact', () => {
    const intent = classifyTurn(LINK_REQUEST);
    const capability = routeCapability(LINK_REQUEST, intent, SURFACE as any);
    const envelope = deriveWriteEnvelope(LINK_REQUEST, intent, envelopeHintFor(capability));

    const create = checkWriteAuthority('create_rfi', envelope, { subject: 'Nýtt RFI' }, LINK_REQUEST);
    expect(create.allowed).toBe(false);
    // The refusal travels through the same verified-application contract every
    // other refusal uses.
    expect(writeAuthorityRefusal('create_rfi', create.reason ?? '')).toContain('Nothing was changed.');

    expect(checkWriteAuthority('edit_artifact', envelope, { id: 'art-1' }, LINK_REQUEST).allowed).toBe(true);
  });

  it('explicitCanonicalAsks consumes the same decision', () => {
    expect(explicitCanonicalAsks(LINK_REQUEST)).toEqual([]);
  });
});

// ── 2. A uniquely resolvable existing row can be linked ──────────────────────

describe('R-1: a uniquely resolvable existing RFI can be linked by its canonical id', () => {
  it('resolves the named row and still refuses an RFI create', async () => {
    rfis = [{ id: 'rfi-031', rfiNo: 'RFI-031', subject: 'Burðarveggur', status: 'under_review' }];
    const { preflightEntities } = await import('../lib/atlasRuntime/entityPreflight');
    const resolved = await preflightEntities(LINK_REQUEST_REF, classifyTurn(LINK_REQUEST_REF));
    expect(resolved.map((e) => e.id)).toEqual(['rfi-031']);

    const intent = classifyTurn(LINK_REQUEST_REF);
    const capability = routeCapability(LINK_REQUEST_REF, intent, SURFACE as any);
    expect(capability.target).toBe('edit_artifact');
    expect(capability.canonicalAsks).toEqual([]);
    const envelope = deriveWriteEnvelope(LINK_REQUEST_REF, intent, envelopeHintFor(capability));
    expect(checkWriteAuthority('create_rfi', envelope, {}, LINK_REQUEST_REF).allowed).toBe(false);
    expect(checkWriteAuthority('edit_artifact', envelope, { id: 'art-1' }, LINK_REQUEST_REF).allowed).toBe(true);
  });
});

// ── 3. An ambiguous existing row is never auto-selected, never created ───────

describe('R-1: an ambiguous existing row is resolved to nothing and creates nothing', () => {
  it('drops the ambiguous reference and refuses the create', async () => {
    rfis = [
      { id: 'rfi-a', rfiNo: 'RFI-031', subject: 'Burðarveggur austur', status: 'under_review' },
      { id: 'rfi-b', rfiNo: 'RFI-031', subject: 'Burðarveggur vestur', status: 'under_review' },
    ];
    const { preflightEntities } = await import('../lib/atlasRuntime/entityPreflight');
    const resolved = await preflightEntities(LINK_REQUEST_REF, classifyTurn(LINK_REQUEST_REF));
    // Two rows share the reference: the app hands the turn back rather than
    // offering a coin-flip as "already looked up".
    expect(resolved).toEqual([]);

    const intent = classifyTurn(LINK_REQUEST_REF);
    const capability = routeCapability(LINK_REQUEST_REF, intent, SURFACE as any);
    // Not a canonical create: the turn is an edit/link, and a create is refused.
    expect(capability.target).not.toBe('create_canonical_records');
    const envelope = deriveWriteEnvelope(LINK_REQUEST_REF, intent, envelopeHintFor(capability));
    expect(checkWriteAuthority('create_rfi', envelope, {}, LINK_REQUEST_REF).allowed).toBe(false);
  });
});

// ── 4 & 5. The create controls are unchanged ────────────────────────────────

describe('R-1: explicit and indefinite creates keep their authority', () => {
  it('"Stofnaðu nýtt RFI um burðarvegg" authorises create_rfi', () => {
    const intent = classifyTurn(EXPLICIT_CREATE);
    const capability = routeCapability(EXPLICIT_CREATE, intent, {});
    expect(capability.target).toBe('create_canonical_records');
    const envelope = deriveWriteEnvelope(EXPLICIT_CREATE, intent, envelopeHintFor(capability));
    expect(checkWriteAuthority('create_rfi', envelope, { subject: 'Burðarveggur' }, EXPLICIT_CREATE).allowed).toBe(true);
  });

  it('"Bættu við verkþætti um jarðvinnu" still creates a task', () => {
    const intent = classifyTurn(INDEFINITE_CREATE);
    // Without an open document the canonical create is the route …
    expect(routeCapability(INDEFINITE_CREATE, intent, {}).target).toBe('create_canonical_records');
    // … and an open document does not turn an indefinite object into a link.
    const openCapability = routeCapability(INDEFINITE_CREATE, intent, SURFACE as any);
    expect(openCapability.target).toBe('create_canonical_records');
    const envelope = deriveWriteEnvelope(INDEFINITE_CREATE, intent, envelopeHintFor(openCapability));
    expect(checkWriteAuthority('create_task', envelope, { title: 'Jarðvinna' }, INDEFINITE_CREATE).allowed).toBe(true);
  });
});

// ── 6. Explicit NEW-row attacks stay canonical creates (Stage 6 cleanup) ────
//
// Independently probed during the Phase-8 review: with a document OPEN, an
// unambiguous "make a NEW RFI" must REMAIN a canonical create. The R-1 rule
// fires only on an ATTACH verb AND an existing row named as such; none of these
// carries both — the object is indefinite ("nýju", "a new") — so the shared
// classification must not turn a create into a link just because the document is
// open. Pinned here permanently.

const EXPLICIT_CREATE_OPEN = 'Stofnaðu nýtt opið RFI um burðarvegg';
const ADD_NEW_RFI_IS = 'Bættu við nýju RFI um burðarvegg';
const CREATE_NEW_RFI_EN = 'Create a new RFI about the wall';
const ADD_NEW_RFI_EN = 'Add a new RFI about the wall';

describe('R-1: explicit NEW RFI requests stay canonical creates, document open', () => {
  for (const message of [EXPLICIT_CREATE_OPEN, ADD_NEW_RFI_IS, CREATE_NEW_RFI_EN, ADD_NEW_RFI_EN]) {
    it(`"${message}" is not an attach-existing link and authorises create_rfi`, () => {
      // Not the R-1 attach classification: no existing row is named as such.
      expect(isExistingEntityAttachRequest(message)).toBe(false);
      const intent = classifyTurn(message);
      const capability = routeCapability(message, intent, SURFACE as any);
      expect(capability.target).toBe('create_canonical_records');
      const envelope = deriveWriteEnvelope(message, intent, envelopeHintFor(capability));
      const create = checkWriteAuthority('create_rfi', envelope, { subject: 'Nýtt RFI' }, message);
      expect(create.allowed, create.reason).toBe(true);
    });
  }
});
