/**
 * 3.79.2 — the REAL visual-survey failure, replayed through the REAL pipeline.
 *
 * Production evidence, 2026-09-29 (build 3.79.1, Gemini Direct, Gemini 3.1
 * Flash-Lite, two selected Notebook wall photographs): the same request failed
 * three times in a row with three different masks —
 *
 *   "I couldn't safely apply that document change: converting the structure
 *    would have altered the text … No artifact matches "[id of the created
 *    artifact]"."
 *   '"survey" is not an artifact type. … No artifact matches
 *    "[THE_ID_OF_THE_NEW_ARTIFACT]".'
 *   "…its structure did not match the document format. … No artifact matches
 *    "[INSERT_ID_FROM_PREVIOUS_STEP]".'
 *
 * and the 3.79.2 forensic run against the real provider captured what the model
 * ACTUALLY wrote (`fixtures/realSurvey3792.ts`), which every layer had mishandled:
 *
 *   1. the request ends "Do not publish the Work Product yet." — and the router
 *      answered `publish_artifact — the user asked for a published, formal
 *      document`, because the weak verb `publish` matched inside its own
 *      prohibition;
 *   2. the action block was written in the FLAT form (`{"tool":…, "title":…}`,
 *      no `args` wrapper) and the parser read `parsed.args` only, so the call
 *      executed with `{}` — "The artifact needs a title. Nothing was changed.";
 *   3. `artifactType` was `"document"` (another run: `"survey"`) — freehand,
 *      because no layer states the type and the text channel carries no enum;
 *   4. the inventory table used `headers` for its columns, which the reader did
 *      not know, so the strict validator refused the whole document;
 *   5. a dependent `publish_artifact` followed the create and executed with the
 *      model's placeholder reference.
 *
 * This file drives the captured bytes through the REAL modules — the parser,
 * the capability router, the write envelope, the executor and the normalization
 * pipeline — and asserts the fixed behaviour. It does not hand-construct valid
 * blocks: the input is the provider's own output.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const SHA = 'a'.repeat(64);

let capturedCreate: any = null;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project_list':
    case 'project:list':
      return [{ id: PROJECT, name: 'PRÓFUN', status: 'active', lifecycle: 'active' }];
    case 'project_get':
    case 'project:get':
      return { id: PROJECT, name: 'PRÓFUN', status: 'active', lifecycle: 'active', metadata: {} };
    case 'artifact_create': {
      const data = args.data;
      capturedCreate = data;
      const detail = {
        summary: {
          id: 'art_1',
          projectId: data.projectId,
          title: data.title,
          artifactType: data.artifactType,
          status: 'draft',
          currentRevisionNumber: 1,
          currentRevisionId: 'rev_1',
          lastPublicationLabel: '',
        },
        revision: {
          id: 'rev_1',
          artifactId: 'art_1',
          revisionNumber: 1,
          title: data.title,
          blocks: data.blocks,
          changeSummary: 'Initial version',
          sourceManifest: data.sourceManifest ?? [],
        },
        publications: [],
      };
      return detail;
    }
    case 'artifact_get':
      return capturedCreate
        ? {
            summary: {
              id: 'art_1',
              projectId: capturedCreate.projectId,
              title: capturedCreate.title,
              artifactType: capturedCreate.artifactType,
              status: 'draft',
              currentRevisionNumber: 1,
              currentRevisionId: 'rev_1',
              lastPublicationLabel: '',
            },
            revision: {
              id: 'rev_1',
              artifactId: 'art_1',
              revisionNumber: 1,
              title: capturedCreate.title,
              blocks: capturedCreate.blocks,
              changeSummary: 'Initial version',
              sourceManifest: capturedCreate.sourceManifest ?? [],
            },
            publications: [],
          }
        : null;
    case 'knowledgebase_document_scope':
      return { found: true, name: 'wall.png', projectIds: [PROJECT] };
    case 'knowledgebase_resolve_visual_source':
      return {
        status: 'ok',
        sourceId: args.sourceId,
        projectId: PROJECT,
        knowledgeBaseId: 'kb-1',
        name: 'wall.png',
        format: 'png',
        width: 1200,
        height: 900,
        bytes: 12345,
        sha256: SHA,
        ingestedVision: true,
        visionModel: 'qwen3-vl:4b-instruct',
      };
    default:
      return null;
  }
});

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, { mutationAuthority: testAuthority(['create_artifact', 'edit_artifact', 'publish_artifact']), ...(ctx ?? {}) });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (c: string, a: any) => {
      try {
        return invoke(c, a);
      } catch {
        return Promise.resolve(null);
      }
    },
    listen: async () => () => {},
  },
}));

import { agentController } from '../lib/agentController';
import { toolExecutor } from '../lib/toolExecutor';
import { resolveArtifactType, ARTIFACT_TYPES } from '../lib/artifacts/blocks';
import { classifyTurn, deriveWriteEnvelope } from '../lib/atlasRuntime';
import { routeCapability, envelopeHintFor, renderCapabilityForPrompt } from '../lib/atlasRuntime/capability';
import { checkWriteAuthority } from '../lib/atlasRuntime/writeEnvelope';
import { REAL_SURVEY_REQUEST, REAL_SURVEY_MODEL_OUTPUT } from './fixtures/realSurvey3792';

const context = {
  rawUserMessage: REAL_SURVEY_REQUEST,
  projectId: PROJECT,
  projectScope: { kind: 'trusted', projectId: PROJECT, projectName: 'PRÓFUN' },
  // What agentController builds from the two selected Notebook documents.
  artifactContext: {
    projectId: PROJECT,
    manifest: [
      {
        sourceType: 'source',
        sourceId: 'doc-east',
        label: 'Léttur veggur (austur) sem á að rífa.png',
        at: 1,
        note: 'notebook source supplied to this turn',
      },
      {
        sourceType: 'source',
        sourceId: 'doc-west',
        label: 'Léttur veggur (Vestur) sem á að rífa.png',
        at: 1,
        note: 'notebook source supplied to this turn',
      },
    ],
  },
} as any;

function parsedCalls() {
  return (agentController as any).parseToolCalls(REAL_SURVEY_MODEL_OUTPUT) as Array<{
    name: string;
    args: Record<string, any>;
  }>;
}

beforeEach(() => {
  capturedCreate = null;
  invoke.mockClear();
});

describe('3.79.2 — the real request routes to a CREATE, never a publish', () => {
  it('"Do not publish the Work Product yet." does not make it a publication request', () => {
    const intent = classifyTurn(REAL_SURVEY_REQUEST);
    const capability = routeCapability(REAL_SURVEY_REQUEST, intent, { sourceMaterialPresent: false });
    expect(capability.target).toBe('create_artifact');
    // The type the app decided: a survey IS a freeform professional document.
    expect(capability.artifact?.type).toBe('freeform_professional');
    expect(capability.visualInclusion).toBe('explicit_include');
    const ops = [...(capability.documentOps ?? [])];
    expect(ops).toContain('create');
    expect(ops).not.toContain('publish');
  });

  it('the write envelope refuses the publish the model attempted anyway', () => {
    const intent = classifyTurn(REAL_SURVEY_REQUEST);
    const capability = routeCapability(REAL_SURVEY_REQUEST, intent, {});
    const envelope = deriveWriteEnvelope(REAL_SURVEY_REQUEST, intent, envelopeHintFor(capability));
    const publish = checkWriteAuthority('publish_artifact', envelope, { id: 'art_1' }, REAL_SURVEY_REQUEST);
    expect(publish.allowed).toBe(false);
    // 3.79.5: the request's own sentence ("…og ekki gefa verkvöruna út") is now
    // enforced as an explicit per-op PROHIBITION, which is checked before the
    // document-op rule — a more precise reason for the same refusal. Before
    // 3.79.5 this arrived via 'document-op' (and, off a document turn, not at
    // all: "Create a draft but do not publish it." permitted the publish).
    expect(publish.rule).toBe('prohibited');
    const create = checkWriteAuthority('create_artifact', envelope, { title: 'x' }, REAL_SURVEY_REQUEST);
    expect(create.allowed).toBe(true);
  });

  it('the capability line tells the model the type the app decided', () => {
    const capability = routeCapability(REAL_SURVEY_REQUEST, classifyTurn(REAL_SURVEY_REQUEST), {});
    const line = renderCapabilityForPrompt(capability, 'cloud');
    expect(line).toContain('freeform_professional');
    expect(line).toMatch(/never invent a type name/i);
  });

  it('a POSITIVE publish request still publishes', () => {
    expect(routeCapability('Publish the report.', classifyTurn('Publish the report.'), {}).target).toBe(
      'publish_artifact'
    );
    expect(
      routeCapability('Release the final report.', classifyTurn('Release the final report.'), {}).target
    ).toBe('publish_artifact');
  });

  it('"Don\'t publish it yet — create the report instead." still creates', () => {
    const text = "Don't publish it yet — create the report instead.";
    expect(routeCapability(text, classifyTurn(text), {}).target).toBe('create_artifact');
  });
});

describe('3.79.2 — the captured model output parses with its arguments intact', () => {
  it('the FLAT action block keeps every argument the model wrote', () => {
    const calls = parsedCalls();
    expect(calls.length).toBeGreaterThanOrEqual(1);
    expect(calls[0].name).toBe('create_artifact');
    // Against 3.79.1 this was `{}` — title undefined, blocks undefined.
    expect(calls[0].args.title).toContain('Existing Conditions & Prework Survey');
    expect(calls[0].args.artifactType).toBe('document');
    expect(Array.isArray(calls[0].args.blocks)).toBe(true);
    expect(calls[0].args.blocks.length).toBeGreaterThan(10);
  });

  it('the nested `args` form is unchanged', () => {
    const reply = '```action\n{"tool":"create_task","args":{"title":"Do the thing"}}\n```';
    const calls = (agentController as any).parseToolCalls(reply) as Array<{ name: string; args: any }>;
    expect(calls).toHaveLength(1);
    expect(calls[0].args.title).toBe('Do the thing');
  });
});

describe('3.79.2 — the captured output creates a real document through the real pipeline', () => {
  it('normalization accepts the provider\'s own shape (headers table, name sourceIds, "document" type)', async () => {
    const calls = parsedCalls();
    const res = await withAuth(toolExecutor, 
      { id: 'call-1', name: 'create_artifact', args: calls[0].args } as any,
      context
    );
    expect(res.content).not.toMatch(/needs a title/i);
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.metadata?.artifactId).toBe('art_1');
    expect(capturedCreate).not.toBeNull();

    // The freehand type resolved to the canonical one the router decided.
    expect(capturedCreate.artifactType).toBe('freeform_professional');

    const blocks: any[] = capturedCreate.blocks;
    // The `headers` table arrived as a real table, columns and all.
    const table = blocks.find((b) => b.type === 'table');
    expect(table).toBeTruthy();
    expect(table.columns).toEqual([
      'ID',
      'Location',
      'Observation',
      'Discipline',
      'Disposition',
      'Verification Required',
      'Source',
    ]);
    expect(table.rows.length).toBeGreaterThanOrEqual(4);
    expect(table.rows[0].cells).toHaveLength(7);

    // Both photographs are embedded as visual evidence, resolved from the NAME
    // the model wrote to the canonical source id, and stamped by the app.
    const visuals = blocks.filter((b) => b.type === 'visual_evidence');
    expect(visuals).toHaveLength(2);
    expect(visuals.map((b) => b.sourceId).sort()).toEqual(['doc-east', 'doc-west']);
    expect(visuals.every((b) => b.contentSha256 === SHA && b.imageFormat === 'png')).toBe(true);
    expect(visuals.every((b) => b.sourceType === 'source')).toBe(true);

    // The document itself survives: headings, paragraphs, the sections the user
    // asked for.
    expect(blocks.some((b) => b.type === 'heading' && /Purpose and Scope/.test(b.text))).toBe(true);
    expect(blocks.some((b) => b.type === 'heading' && /Existing Conditions Inventory/.test(b.text))).toBe(true);
  });
});

describe('3.79.2 — the artifact type contract', () => {
  it('canonical names resolve to themselves — nothing is remapped', () => {
    for (const type of ARTIFACT_TYPES) expect(resolveArtifactType(type)).toBe(type);
    expect(resolveArtifactType('Freeform-Professional')).toBe('freeform_professional');
  });

  it('the natural words a model writes resolve to freeform_professional', () => {
    for (const word of [
      'survey',
      'site survey',
      'existing conditions survey',
      'Existing Conditions Report',
      'inspection report',
      'defect_report',
      'site_report',
      'conditions report',
      'document',
      'memo',
      'úttekt',
      'ástandsskoðun',
    ]) {
      expect(resolveArtifactType(word), word).toBe('freeform_professional');
    }
  });

  it('a structured type is never guessed from a synonym', () => {
    // Canonical names with different spacing are still the canonical name…
    expect(resolveArtifactType('weekly report')).toBe('weekly_report');
    expect(resolveArtifactType('execution_plan')).toBe('execution_plan');
    expect(resolveArtifactType('risk_review')).toBe('risk_review');
    // …but a phrase that merely SOUNDS structural is not mapped anywhere.
    expect(resolveArtifactType('risk workshop')).toBeNull();
    expect(resolveArtifactType('plan')).toBeNull();
    expect(resolveArtifactType('unicorn')).toBeNull();
  });

  it('a structured type spelled as a VARIANT is refused, never coerced to freeform (adversarial review)', () => {
    // The router maps "risk report" → `risk_review` and "status report" →
    // `weekly_report`; the token scan used to coerce both to
    // `freeform_professional`, storing a mislabeled type that contradicted the
    // app's own decision. A refusal names the vocabulary; a silent coercion
    // lies about the record.
    for (const word of ['risk report', 'weekly status report', 'meeting report', 'status report', 'decision report']) {
      expect(resolveArtifactType(word), word).toBeNull();
    }
    // The freeform family is untouched — a survey with a structured-sounding
    // modifier is still a survey.
    for (const word of ['site survey', 'construction survey', 'existing conditions report', 'inspection report', 'assessment']) {
      expect(resolveArtifactType(word), word).toBe('freeform_professional');
    }
  });

  it('an unknown type is still refused with the vocabulary and changes nothing', async () => {
    capturedCreate = null;
    const res = await withAuth(toolExecutor, 
      {
        id: 'call-bad-type',
        name: 'create_artifact',
        args: {
          projectId: PROJECT,
          title: 'Wall Survey',
          artifactType: 'unicorn',
          blocks: [{ id: 'b1', type: 'paragraph', text: 'x' }],
        },
      } as any,
      context
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toContain('"unicorn" is not an artifact type');
    expect(res.content).toContain('freeform_professional');
    expect(res.content).toContain('Nothing was changed.');
    expect(capturedCreate).toBeNull();
  });
});
