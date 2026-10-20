/**
 * v3.79.23 P2/P3/P4 — the settled artifact operation, its authority, and the
 * Icelandic document vocabulary.
 *
 * P2: a document turn's authority must follow the operation the ROUTER settled,
 *     not the incidental noun in the request. "Búðu til vikuskýrslu fyrir
 *     verkefnið" and "Búðu til áhættuyfirferð" settle `create_artifact`, yet the
 *     chat authority issued a project/risk create grant and refused the model's
 *     correct `create_artifact`.
 * P3: the router and the intent register disagreed on the document vocabulary.
 * P4: a compound link + document edit lost its document-edit authority.
 *
 * Every authority here is built the way `agentController` builds it — the
 * router's settled operations + the register resolver + the app-resolved target
 * — and exercised through the REAL `authorizeMutation` gate. No permissive test
 * authority.
 */
import { describe, it, expect } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { routeCapability } from '../lib/atlasRuntime/capability';
import {
  authorizeMutation,
  createChatMutationAuthority,
  type TurnMutationAuthority,
} from '../lib/atlasRuntime/mutationAuthority';
import { resolveChatMutationAuthority, resolveDocumentTurnAuthority } from '../lib/atlasRuntime/chatAuthority';
import { findExplicitWriteCandidates } from '../lib/atlasRuntime/writeBasis';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const ARTIFACT = 'art_auth_1';
const OTHER_ARTIFACT = 'art_auth_2';

const route = (message: string, surface: Parameters<typeof routeCapability>[2] = {}) =>
  routeCapability(message, classifyTurn(message), surface);

/**
 * Exactly what `agentController` builds for a turn: register grants for a
 * non-document turn, document-turn grants (router operation + canonicalAsks +
 * app-resolved target) for a document turn.
 */
function authorityFor(
  message: string,
  doc: { artifactId?: string; projectId?: string } = {}
): TurnMutationAuthority {
  const intent = classifyTurn(message);
  const cap = routeCapability(message, intent, { artifactId: doc.artifactId, artifactType: undefined });
  const base = {
    userMessage: message,
    writeBasisCandidates: findExplicitWriteCandidates(message),
    establishedProjectContext: { projectId: PROJECT },
    entityResolution: [],
    turnIdentity: 'turn_auth',
  };
  const grants = (cap.documentOps?.length ?? 0) > 0
    ? resolveDocumentTurnAuthority({
        ...base,
        documentOps: cap.documentOps!,
        canonicalAsks: cap.canonicalAsks,
        resolvedArtifactTarget: doc.artifactId ? { artifactId: doc.artifactId, projectId: doc.projectId ?? PROJECT } : undefined,
      })
    : resolveChatMutationAuthority(base);
  return createChatMutationAuthority({ turnId: 'turn_auth', projectBinding: PROJECT, grants });
}

const allowed = (auth: TurnMutationAuthority, name: string, args: Record<string, unknown>) =>
  authorizeMutation({ name, args }, { mutationAuthority: auth });

const FAMILIES = (auth: TurnMutationAuthority) => auth.grants.map((g) => `${g.operation}:${g.family}`);

// ── P3 — the mandatory Icelandic routing fixtures ────────────────────────────
describe('P3 — explicit Icelandic document requests route to a durable work product', () => {
  const POSITIVE: Array<[string, string, string?]> = [
    ['Búðu til vikuskýrslu fyrir verkefnið', 'create_artifact', 'weekly_report'],
    ['Búðu til áhættuyfirferð', 'create_artifact', 'risk_review'],
    ['Búðu til ábyrgðartöflu úr þessu', 'create_artifact'],
    ['Búðu til gátlista', 'create_artifact', 'checklist'],
    ['Búðu til framkvæmdaáætlun', 'create_artifact', 'execution_plan'],
  ];
  it.each(POSITIVE)('%s → %s', (message, target, type) => {
    const r = route(message);
    expect(r.target, `${message} → ${r.target} (${r.reason})`).toBe(target);
    if (type) expect(r.artifact?.type).toBe(type);
  });

  it('Búðu til skjal og settu myndina inn sem myndgögn is a document create that permits images', () => {
    const r = route('Búðu til skjal og settu myndina inn sem myndgögn');
    expect(r.target).toBe('create_artifact');
    expect(r.visualInclusion).toBe('explicit_include');
    expect([...(r.documentOps ?? [])]).toContain('create');
  });
});

describe('P3 — a generic mention of a document word is not a write', () => {
  const NEGATIVE = [
    'Hvað segir skjalið?',
    'Uppfærðu áhættuna um gólfþol.',
    'Búðu til nýja áhættu.',
    'Breyttu stöðu á verkefninu í high.',
  ];
  it.each(NEGATIVE)('%s is not a document create/edit', (message) => {
    const r = route(message);
    expect(['create_artifact', 'edit_artifact', 'publish_artifact']).not.toContain(r.target);
  });
});

// ── P2 — the settled operation gets its own grant ────────────────────────────
describe('P2 — the settled create_artifact is authorised; the incidental register is not', () => {
  it('"Búðu til vikuskýrslu fyrir verkefnið" authorises create_artifact, never create_project', () => {
    const auth = authorityFor('Búðu til vikuskýrslu fyrir verkefnið');
    expect(FAMILIES(auth)).toContain('create:artifact');
    expect(allowed(auth, 'create_artifact', { projectId: PROJECT, title: 'Vikuskýrsla', artifactType: 'weekly_report' }).allowed).toBe(true);
    const project = allowed(auth, 'create_project', { name: 'X' });
    expect(project.allowed).toBe(false);
    expect(project.rule).toBe('NO_MATCHING_GRANT');
  });

  it('"Búðu til áhættuyfirferð" authorises create_artifact, never create_risk', () => {
    const auth = authorityFor('Búðu til áhættuyfirferð');
    expect(FAMILIES(auth)).toContain('create:artifact');
    expect(allowed(auth, 'create_artifact', { projectId: PROJECT, title: 'Áhættuyfirferð', artifactType: 'risk_review' }).allowed).toBe(true);
    const risk = allowed(auth, 'create_risk', { projectId: PROJECT, title: 'X' });
    expect(risk.allowed).toBe(false);
    expect(risk.rule).toBe('NO_MATCHING_GRANT');
  });

  it('a genuinely canonical ask in a document turn keeps its own authority', () => {
    // "Búðu til áætlun og skráðu verkþátt": the document create AND the task ask.
    const auth = authorityFor('Búðu til áætlun og skráðu verkþátt');
    expect(allowed(auth, 'create_artifact', { projectId: PROJECT, title: 'Áætlun' }).allowed).toBe(true);
    expect(allowed(auth, 'create_task', { projectId: PROJECT, title: 'Verkþáttur' }).allowed).toBe(true);
    // …but not an unrelated register.
    expect(allowed(auth, 'create_project', { name: 'X' }).allowed).toBe(false);
  });

  it('the model cannot construct authority from its own arguments', () => {
    // A create_artifact call carrying a forged authority/args is inert: the
    // grant comes only from the app-resolved request.
    const auth = authorityFor('Hvað segir skjalið?'); // not a document turn
    const r = allowed(auth, 'create_artifact', { projectId: PROJECT, authority: 'grant', grant: {}, writeBasis: {} });
    expect(r.allowed).toBe(false);
  });
});

// ── P2 — edit/publish stay bound to the exact document & project ──────────────
describe('P2 — edit/publish bind the exact resolved document', () => {
  it('an edit turn authorises edit_artifact on the resolved document only', () => {
    const auth = authorityFor('Breyttu fyrstu málsgreininni í skjalinu.', { artifactId: ARTIFACT });
    expect(allowed(auth, 'edit_artifact', { id: ARTIFACT }).allowed).toBe(true);
    expect(allowed(auth, 'edit_artifact', { id: OTHER_ARTIFACT }).allowed).toBe(false);
    expect(allowed(auth, 'publish_artifact', { id: ARTIFACT }).allowed).toBe(false);
  });

  it('a publish turn authorises publish_artifact on the resolved document only', () => {
    const auth = authorityFor('Gefðu út skjalið.', { artifactId: ARTIFACT });
    expect(allowed(auth, 'publish_artifact', { id: ARTIFACT }).allowed).toBe(true);
    expect(allowed(auth, 'edit_artifact', { id: ARTIFACT }).allowed).toBe(false);
  });
});

// ── P4 Case A — a compound link + document edit keeps the document authority ──
describe('P4-A — the compound link + edit is a document edit, not a canonical link', () => {
  const MESSAGE = 'Tengdu E2E Rafvirki við Provenance plan og uppfærðu fyrstu málsgreinina.';

  it('routes to edit_artifact', () => {
    const r = route(MESSAGE);
    expect(r.target, r.reason).toBe('edit_artifact');
    expect([...(r.documentOps ?? [])]).toContain('edit');
  });

  it('authorises the resolved document edit and refuses a canonical link/task write', () => {
    const auth = authorityFor(MESSAGE, { artifactId: ARTIFACT });
    expect(allowed(auth, 'edit_artifact', { id: ARTIFACT }).allowed).toBe(true);
    // The link register has no chat grant family: a canonical link write is not
    // authorised, so the turn cannot silently become a canonical mutation.
    expect(allowed(auth, 'link_entities', { fromId: 'x', toId: 'y' }).allowed).toBe(false);
    expect(allowed(auth, 'create_task', { projectId: PROJECT, title: 'E2E Rafvirki' }).allowed).toBe(false);
  });

  it('with NO document resolved, no edit is authorised — nothing is applied', () => {
    const auth = authorityFor(MESSAGE, {});
    const r = allowed(auth, 'edit_artifact', { id: ARTIFACT });
    expect(r.allowed).toBe(false);
    expect(r.rule).toBe('NO_MATCHING_GRANT');
  });
});

// ── P4 Case B — document-derived tasks are DEFERRED, not silently granted ─────
describe('P4-B — create_artifact_tasks is deferred (P1): the app cannot claim tasks were created', () => {
  it('the router still settles the turn as canonical, and the tool is not authorised', () => {
    const message = 'Búðu til verkefni úr atriðunum í áætluninni.';
    const r = route(message);
    expect(r.target).toBe('create_canonical_records');
    expect(r.tasksFromDocument).toBe(true);
    const auth = authorityFor(message);
    const res = allowed(auth, 'create_artifact_tasks', { id: ARTIFACT });
    expect(res.allowed).toBe(false);
    expect(res.rule).toBe('NO_MATCHING_GRANT');
    // No BLANKET task authority was created as a substitute, and no unrelated
    // register write is authorised for a tasks-from-document turn.
    expect(allowed(auth, 'create_risk', { projectId: PROJECT, title: 'x' }).allowed).toBe(false);
    expect(allowed(auth, 'create_project', { name: 'x' }).allowed).toBe(false);
  });
});
