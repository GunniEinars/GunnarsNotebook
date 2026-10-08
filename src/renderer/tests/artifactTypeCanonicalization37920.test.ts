/**
 * 3.79.20 — LIVE GEMINI WORK PRODUCT: the localized artifact type must
 * canonicalize to the machine value (live evidence, 2026-10-06).
 *
 * The mandatory live-provider Work Product gate (arm 24b of
 * `.e2e-tauri/atlas-operator-acceptance.mjs`, Gemini Direct
 * `gemini-3.1-flash-lite`) failed BEFORE the formal quality boundary. The
 * credential was valid, the fake provider was excluded, and the model created
 * the document with the type it saw in the tool description:
 *
 *   "artifactType": "framkvæmdaáætlun"
 *
 * and the executor refused it:
 *
 *   "framkvæmdaáætlun" is not an artifact type. Valid values: … Nothing was changed.
 *
 * WHY the turn had no app-decided type to fall back on: the request also says
 * "… og gefðu það út." (publish it), so `routeCapability` sends the turn to
 * `publish_artifact`; `agentController` threads `turnArtifactType` only for a
 * `create_artifact` target, so the executor resolved the model's word alone —
 * and the label table had no entry for the application's OWN Icelandic labels.
 *
 * The fix is the provider-independent canonicalization boundary
 * (`resolveArtifactType`): the application's own display labels (from
 * `TYPE_LABELS_IS` in `renderModel.ts`) map to the canonical machine values.
 * Canonical state is unchanged; an unknown value is still refused.
 *
 * These cases are RED against 3.79.20 before the fix.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PROJECT = 'p1';

let created: any[] = [];
const captured: any[] = [];

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, { mutationAuthority: testAuthority(['create_artifact', 'edit_artifact']), ...(ctx ?? {}) });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string, args: any) => {
      switch (command) {
        case 'project:list':
        case 'project_list':
          return [{ id: PROJECT, name: 'Verkefni', lifecycle: 'active', status: 'active' }];
        case 'project:get':
        case 'project_get':
          return { id: PROJECT, name: 'Verkefni', lifecycle: 'active', status: 'active', metadata: {} };
        case 'artifact_list':
          return created;
        case 'artifact_create': {
          captured.push(args.data);
          const id = `art_${created.length + 1}`;
          const summary = {
            id,
            projectId: args.data.projectId,
            title: args.data.title,
            artifactType: args.data.artifactType,
            status: 'draft',
            currentRevisionId: `rev_${id}`,
            currentRevisionNumber: 1,
          };
          created.push(summary);
          return {
            summary,
            revision: {
              id: `rev_${id}`,
              artifactId: id,
              revisionNumber: 1,
              title: summary.title,
              blocks: args.data.blocks,
              sourceManifest: args.data.sourceManifest ?? [],
              changeSummary: 'Initial version',
            },
            publications: [],
          };
        }
        case 'artifact_get':
          return created.find((a) => a.id === args.id)
            ? {
                summary: created.find((a) => a.id === args.id),
                revision: { id: `rev_${args.id}`, blocks: captured[captured.length - 1]?.blocks ?? [] },
                publications: [],
              }
            : null;
        case 'task_list':
        case 'rfi_list':
        case 'risk_list':
        case 'entity_link_list':
          return [];
        default:
          return null;
      }
    },
    listen: async () => () => {},
  },
}));

import { resolveArtifactType, ARTIFACT_TYPES, type ArtifactTypeId } from '../lib/artifacts/blocks';
import { artifactTypeLabel } from '../lib/artifacts/renderModel';
import { getChatTools, toGeminiFunctionDeclarations } from '../lib/toolSchemas';

const BLOCKS = [
  { id: 'h', type: 'heading', level: 1, text: 'Undirbúningur' },
  { id: 'p', type: 'paragraph', text: 'Kanna aðstæður fyrir niðurrif.' },
];

describe('resolveArtifactType — canonical values are unchanged', () => {
  it('every canonical type resolves to itself', () => {
    for (const type of ARTIFACT_TYPES) expect(resolveArtifactType(type), type).toBe(type);
    expect(resolveArtifactType('Freeform-Professional')).toBe('freeform_professional');
  });
});

describe('resolveArtifactType — the application’s own Icelandic labels canonicalize', () => {
  it('the exact live case: framkvæmdaáætlun → execution_plan', () => {
    expect(resolveArtifactType('framkvæmdaáætlun')).toBe('execution_plan');
  });

  it('case and spacing variants of the live case resolve too', () => {
    expect(resolveArtifactType('Framkvæmdaáætlun')).toBe('execution_plan');
    expect(resolveArtifactType('  FRAMKVÆMDAÁÆTLUN  ')).toBe('execution_plan');
  });

  it('every application-owned display label (TYPE_LABELS_IS) resolves to its own type', () => {
    // The guard that keeps this table from drifting from `renderModel.ts`: the
    // label the workspace, type picker and published DOCX render must resolve.
    for (const type of ARTIFACT_TYPES) {
      const label = artifactTypeLabel(type, 'is');
      expect(resolveArtifactType(label), `${type} label "${label}"`).toBe(type as ArtifactTypeId);
    }
  });

  it('the genitive spelling used by the live request resolves to the same type', () => {
    expect(resolveArtifactType('framkvæmdaráætlun')).toBe('execution_plan');
  });
});

describe('resolveArtifactType — the boundary stays fail-closed', () => {
  it('an unknown value is still refused (no fuzzy guessing)', () => {
    for (const value of ['unicorn', 'random_document', 'plan', 'risk workshop', 'framkvæmd']) {
      expect(resolveArtifactType(value), value).toBeNull();
    }
  });

  it('empty / null / undefined keep the existing contract', () => {
    expect(resolveArtifactType('')).toBeNull();
    expect(resolveArtifactType(null)).toBeNull();
    expect(resolveArtifactType(undefined)).toBeNull();
  });

  it('the pre-existing freeform aliases are untouched', () => {
    expect(resolveArtifactType('survey')).toBe('freeform_professional');
    expect(resolveArtifactType('úttekt')).toBe('freeform_professional');
    expect(resolveArtifactType('document')).toBe('freeform_professional');
  });
});

describe('Gemini adapter — the canonical enum is present in the function declaration', () => {
  it('create_artifact declares the canonical artifactType enum to Gemini', () => {
    const declarations = toGeminiFunctionDeclarations(getChatTools());
    const all = declarations.flatMap((d) => d.functionDeclarations as any[]);
    const create = all.find((f) => f.name === 'create_artifact');
    expect(create, 'create_artifact is advertised to the provider').toBeTruthy();
    const artifactType = create.parameters?.properties?.artifactType;
    expect(artifactType?.type).toBe('string');
    expect(artifactType?.enum).toEqual([...ARTIFACT_TYPES]);
  });
});

describe('the live failure end-to-end through the REAL executor', () => {
  const runCreate = async (args: Record<string, unknown>, context: Record<string, unknown>) => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    return withAuth(toolExecutor, { name: 'create_artifact', args } as any, context as any);
  };

  beforeEach(() => {
    created = [];
    captured.length = 0;
  });

  it('a localized model type creates the document as execution_plan (the live case)', async () => {
    // Exactly the live turn: no `turnArtifactType` is threaded (route was
    // publish), and the model wrote the application's Icelandic label.
    const res = await runCreate(
      {
        title: 'Framkvæmdaáætlun',
        artifactType: 'framkvæmdaáætlun',
        blocks: BLOCKS,
      },
      { projectId: PROJECT }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(captured).toHaveLength(1);
    expect(captured[0].artifactType).toBe('execution_plan');
    expect(created[0].artifactType).toBe('execution_plan');
  });

  it('a localized model type does not override an app-decided type', async () => {
    const res = await runCreate(
      { title: 'Gátlisti', artifactType: 'framkvæmdaáætlun', blocks: BLOCKS },
      { projectId: PROJECT, turnArtifactType: 'checklist' }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(captured[0].artifactType).toBe('checklist');
  });

  it('an unknown type is still refused with the valid vocabulary', async () => {
    const res = await runCreate(
      { title: 'X', artifactType: 'random_document', blocks: BLOCKS },
      { projectId: PROJECT }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/not an artifact type/i);
    expect(created).toHaveLength(0);
  });
});
