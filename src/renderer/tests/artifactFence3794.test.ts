/**
 * 3.79.4 — the provider-variance defect, replayed through the REAL pipeline.
 *
 * Production evidence, 2026-09-29 (build 3.79.3, Gemini Direct, Gemini 3.1
 * Flash-Lite, the two real Notebook wall photographs selected, the Icelandic
 * visual-survey request): the release verification failed because the model
 * wrapped a complete Artifact intent in a fence named
 *
 *     ```artifact
 *
 * while every reader knew only json|tool|action. No tool ran, and the raw JSON
 * became the answer. Replayed here against the shipped 3.79.3 code, the
 * provider produced TWO shapes for the same request (see `fixtures/realSurvey3794.ts`):
 *
 *   1. a whole artifact document inside ```` ```artifact ```` with NO
 *      `{"tool","args"}` wrapper (2 of 3 runs), and
 *   2. a proper `create_artifact` action — once inside ```` ```action ````,
 *      which is the shape the verification captured under ```` ```artifact ````.
 *
 * What this file pins, through the real modules — the fence recogniser, the
 * controller's parser, the capability router, the write envelope and the
 * executor:
 *
 *   • the `artifact` fence is recognised by every consumer, and its body reaches
 *     the SAME parse and the SAME downstream call as an `action` fence;
 *   • a bare document under that fence is read as the create the fence names;
 *   • ordinary and unknown code fences are NOT action fences;
 *   • authority is untouched: a prohibition, or an edit-only turn, still refuses
 *     the create — the fence grants no authority;
 *   • invalid inner content behaves exactly as it does under ```` ```action ````;
 *   • the raw JSON is no longer the assistant's prose.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PROJECT = '64517cf7-c161-4300-b131-af1733ba92c4';
const OTHER_PROJECT = '222b0aa7-a5fb-4c0f-aa8c-f60461478fd1';
const EAST = 'f9faf848-d278-454f-87e7-8c29af6daa8e';
const WEST = 'e916fbfc-95bd-4248-a276-c836c6739fe7';
const SHA = 'b'.repeat(64);

let capturedCreate: any = null;
/** Set to make the resolver refuse the source as another project's. */
let foreignSource = false;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project_list':
    case 'project:list':
      return [{ id: PROJECT, name: 'Ölgerðin', status: 'active', lifecycle: 'active' }];
    case 'project_get':
    case 'project:get':
      return { id: PROJECT, name: 'Ölgerðin', status: 'active', lifecycle: 'active', metadata: {} };
    case 'artifact_create': {
      capturedCreate = args.data;
      return {
        summary: {
          id: 'art_3794',
          projectId: args.data.projectId,
          title: args.data.title,
          artifactType: args.data.artifactType,
          status: 'draft',
          currentRevisionNumber: 1,
          currentRevisionId: 'rev_3794',
          lastPublicationLabel: '',
        },
        revision: {
          id: 'rev_3794',
          artifactId: 'art_3794',
          revisionNumber: 1,
          title: args.data.title,
          blocks: args.data.blocks,
          changeSummary: 'Initial version',
          sourceManifest: args.data.sourceManifest ?? [],
        },
        publications: [],
      };
    }
    case 'artifact_get':
      return capturedCreate
        ? {
            summary: {
              id: 'art_3794',
              projectId: capturedCreate.projectId,
              title: capturedCreate.title,
              artifactType: capturedCreate.artifactType,
              status: 'draft',
              currentRevisionNumber: 1,
              currentRevisionId: 'rev_3794',
              lastPublicationLabel: '',
            },
            revision: {
              id: 'rev_3794',
              artifactId: 'art_3794',
              revisionNumber: 1,
              title: capturedCreate.title,
              blocks: capturedCreate.blocks,
              changeSummary: 'Initial version',
              sourceManifest: capturedCreate.sourceManifest ?? [],
            },
            publications: [],
          }
        : null;
    case 'artifact_list':
      return [];
    case 'knowledgebase_document_scope':
      return { found: true, name: 'veggur.png', projectIds: foreignSource ? [OTHER_PROJECT] : [PROJECT] };
    case 'knowledgebase_resolve_visual_source': {
      const known = args.sourceId === EAST || args.sourceId === WEST;
      if (foreignSource) {
        return {
          status: 'unavailable',
          code: 'not_authorized',
          reason: 'The image source belongs to a different project.',
        };
      }
      if (!known) {
        return { status: 'unavailable', code: 'not_found', reason: 'No such document.' };
      }
      return {
        status: 'ok',
        sourceId: args.sourceId,
        projectId: PROJECT,
        knowledgeBaseId: 'kb-1',
        name: 'veggur.png',
        format: 'png',
        width: 1200,
        height: 900,
        bytes: 12345,
        sha256: SHA,
        ingestedVision: true,
        visionModel: 'qwen3-vl:4b-instruct',
      };
    }
    default:
      return null;
  }
});

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, {
    mutationAuthority: testAuthority(['create_artifact', 'edit_artifact', 'publish_artifact', 'create_task', 'delete_task']),
    ...(ctx ?? {}),
  });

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
import { normalizeArtifactDraft } from '../lib/artifacts/normalize';
import { toolExecutor } from '../lib/toolExecutor';
import { classifyTurn } from '../lib/atlasRuntime';
import { routeCapability, envelopeHintFor } from '../lib/atlasRuntime/capability';
import { checkWriteAuthority, deriveWriteEnvelope, type WriteAuthorityEnvelope } from '../lib/atlasRuntime/writeEnvelope';
import {
  ACTION_FENCE_MARKERS,
  ACTION_FENCE_NAMES,
  hasActionFence,
  maskForeignNamedFences,
  parseActionFences,
  splitAtActionFence,
} from '../lib/atlasRuntime/actionFence';
import { parseActionBlocks } from '../lib/atlasCapability/probes';
import { carriesToolCall } from '../lib/routedChat';
import { VISUAL_EVIDENCE_DISCIPLINE } from '../lib/vision/evidenceDiscipline';
import {
  ACTION_FENCED_CREATE_OUTPUT,
  ARTIFACT_FENCED_BARE_DOCUMENT_OUTPUT,
  ARTIFACT_FENCED_CREATE_OUTPUT,
  LIVE_BLOCKS_RUN_1,
  LIVE_BLOCKS_RUN_2,
  LIVE_BLOCKS_RUN_3,
  SURVEY_REQUEST_IS,
} from './fixtures/realSurvey3794';

const NOTEBOOK_SURFACE = { sourceMaterialPresent: true, documentsSelected: true };

function parseCalls(reply: string): Array<{ name: string; args: Record<string, any> }> {
  return (agentController as any).parseToolCalls(reply) as Array<{ name: string; args: Record<string, any> }>;
}

/** The envelope the real turn derives from the user's own message. */
function envelopeFor(message: string): WriteAuthorityEnvelope {
  const intent = classifyTurn(message);
  return deriveWriteEnvelope(message, intent, envelopeHintFor(routeCapability(message, intent, NOTEBOOK_SURFACE)));
}

function contextFor(message: string) {
  return {
    rawUserMessage: message,
    projectId: PROJECT,
    projectScope: { kind: 'trusted', projectId: PROJECT, projectName: 'Ölgerðin' },
    writeEnvelope: envelopeFor(message),
    artifactContext: {
      projectId: PROJECT,
      manifest: [
        { sourceType: 'source', sourceId: EAST, label: 'Léttur veggur (austur) sem á að rífa.png', at: 1, note: 'notebook source supplied to this turn' },
        { sourceType: 'source', sourceId: WEST, label: 'Léttur veggur (Vestur) sem á að rífa.png', at: 1, note: 'notebook source supplied to this turn' },
      ],
    },
  } as any;
}

beforeEach(() => {
  capturedCreate = null;
  foreignSource = false;
  invoke.mockClear();
});

// ── the fence contract ───────────────────────────────────────────────────────

describe('3.79.4 — one recognised fence family, shared by every consumer', () => {
  it('names the four evidenced aliases plus the legacy shorthand', () => {
    for (const name of ['json', 'tool', 'action', 'artifact', 'ac']) {
      expect(ACTION_FENCE_NAMES).toContain(name);
      expect(ACTION_FENCE_MARKERS).toContain('```' + name);
    }
    // Longest-first, so `ac` can never shadow `action`/`artifact`.
    const lens = ACTION_FENCE_MARKERS.map((m) => m.length);
    expect([...lens].sort((a, b) => b - a)).toEqual(lens);
  });

  it('reads the four evidenced fences, and requires the name to END there', () => {
    for (const name of ['json', 'tool', 'action', 'artifact']) {
      const text = '```' + name + '\n{"tool":"list_tasks"}\n```';
      const blocks = parseActionFences(text);
      expect(blocks, name).toHaveLength(1);
      expect(blocks[0].name, name).toBe(name);
      expect(blocks[0].body.trim(), name).toBe('{"tool":"list_tasks"}');
    }
    // "```actionable" / "```toolkit" are code fences with those languages.
    expect(hasActionFence('```actionable\n{"tool":"x"}\n```')).toBe(false);
    expect(hasActionFence('```toolkit\n{"tool":"x"}\n```')).toBe(false);
    expect(hasActionFence('```artifactx\n{}\n```')).toBe(false);
  });

  it('ordinary and unknown fences are not action fences — and are shown whole', () => {
    // Drive the stream exactly as the controller does: chunks in, everything
    // not withheld flushed at the end.
    const stream = (chunks: string[]): { shown: string; fenced: boolean } => {
      let held = '';
      let shown = '';
      let fenced = false;
      for (const chunk of chunks) {
        if (fenced) continue;
        const split = splitAtActionFence(held + chunk);
        held = split.held;
        if (split.fenced) {
          fenced = true;
          shown += split.show;
          held = '';
          continue;
        }
        shown += split.show;
      }
      if (!fenced) shown += held;
      return { shown, fenced };
    };
    for (const name of ['typescript', 'javascript', 'sql', 'markdown', 'text', 'yaml', 'banana']) {
      const body = JSON.stringify({ tool: 'create_task', args: { title: 'Steypa', nested: { deep: true } } });
      const reply = `Here is the example:\n\`\`\`${name}\n${body}\n\`\`\``;
      expect(hasActionFence(reply), name).toBe(false);
      // No part of it is withheld, char by char or in two halves.
      expect(stream([...reply]).shown, name).toBe(reply);
      for (let i = 1; i < reply.length; i++) {
        expect(stream([reply.slice(0, i), reply.slice(i)]).shown, `${name} split ${i}`).toBe(reply);
      }
    }
  });

  it('a JSON tool object dispatches bare or in a bare fence — never inside a NAMED foreign fence', () => {
    // The bare-JSON fallback is what lets a 4B model dispatch without the fence.
    // The fence NAME must not change that either way (3.79.4, Area 11): an
    // unfenced object and a bare ``` fence still dispatch, while a JSON example
    // inside ```sql/```typescript/```banana is that fence's content.
    const flat = '{"tool":"create_task","title":"Steypa"}';
    expect(parseCalls(flat).map((c) => c.name)).toEqual(['create_task']);
    expect(parseCalls('```\n' + flat + '\n```').map((c) => c.name)).toEqual(['create_task']);
    for (const name of ['typescript', 'javascript', 'sql', 'markdown', 'text', 'yaml', 'banana']) {
      expect(parseCalls('```' + name + '\n' + flat + '\n```'), name).toEqual([]);
      // …and the array form too.
      expect(parseCalls('```' + name + '\n[{"tool":"create_task","args":{"title":"x"}}]\n```'), name).toEqual([]);
    }
    // A recognised fence is read by the fence parser, exactly as before.
    expect(parseCalls('```json\n' + flat + '\n```').map((c) => c.name)).toEqual(['create_task']);
  });

  it('the stream hides the artifact fence at EVERY chunk boundary', () => {
    const reply = 'Geri það.\n' + ARTIFACT_FENCED_CREATE_OUTPUT;
    for (let i = 1; i < reply.length; i++) {
      let held = '';
      let shown = '';
      let fenced = false;
      for (const chunk of [reply.slice(0, i), reply.slice(i)]) {
        if (fenced) continue;
        const split = splitAtActionFence(held + chunk);
        held = split.held;
        if (split.fenced) {
          fenced = true;
          shown += split.show;
          held = '';
          continue;
        }
        shown += split.show;
      }
      if (!fenced) shown += held;
      expect(shown, `split at ${i}`).toBe('Geri það.\n');
      expect(shown, `split at ${i}`).not.toContain('`');
    }
  });
});

// ── the parser: same downstream call, both fences, both shapes ───────────────

describe('3.79.4 — the captured provider shapes reach the SAME parse', () => {
  it('an ```artifact-fenced action parses exactly like its ```action twin', () => {
    const viaArtifact = parseCalls(ARTIFACT_FENCED_CREATE_OUTPUT);
    const viaAction = parseCalls(ACTION_FENCED_CREATE_OUTPUT);
    expect(viaAction).toHaveLength(1);
    expect(viaArtifact).toHaveLength(1);
    expect(viaAction[0].name).toBe('create_artifact');
    expect(viaArtifact[0].name).toBe('create_artifact');
    // The same downstream call, argument for argument.
    expect(viaArtifact[0].args).toEqual(viaAction[0].args);
    expect(viaArtifact[0].args.title).toContain('Úttekt');
    expect(viaArtifact[0].args.blocks.length).toBeGreaterThan(5);
  });

  it('a whole document under ```artifact (no tool wrapper) is read as the create it names', () => {
    const calls = parseCalls(ARTIFACT_FENCED_BARE_DOCUMENT_OUTPUT);
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe('create_artifact');
    expect(calls[0].args.title).toContain('Úttekt');
    expect(Array.isArray(calls[0].args.blocks)).toBe(true);
    const visuals = (calls[0].args.blocks as any[]).filter((b) => b.type === 'visual_evidence');
    expect(visuals.map((b) => b.sourceId).sort()).toEqual([EAST, WEST].sort());
  });

  it('a bare document is NOT read from a fence that did not name an artifact', () => {
    const bareDoc = ARTIFACT_FENCED_BARE_DOCUMENT_OUTPUT.slice('```artifact'.length);
    for (const name of ['action', 'json', 'banana']) {
      const calls = parseCalls('```' + name + bareDoc);
      expect(calls, name).toHaveLength(0);
    }
    // …and the same body without any fence is not a dispatch either.
    expect(parseCalls(bareDoc.replace(/\n```$/, ''))).toHaveLength(0);
  });

  it('the raw JSON is never the assistant prose', () => {
    for (const reply of [ARTIFACT_FENCED_CREATE_OUTPUT, ARTIFACT_FENCED_BARE_DOCUMENT_OUTPUT]) {
      const prefix = (agentController as any).extractPrefixBeforeFirstAction(
        'Geri það.\n' + reply
      ) as string;
      expect(prefix).toBe('Geri það.');
      const stripped = (agentController as any).stripToolCallBlock(reply) as string;
      expect(stripped).toBe('');
    }
    // The nested-args action under ```artifact is hidden too (the shape the
    // pre-3.79.2 readers saw as a raw block).
    const nested = '```artifact\n{"tool":"create_task","args":{"title":"x"}}\n```';
    expect((agentController as any).stripToolCallBlock('Fyrir:\n' + nested)).toBe('Fyrir:');
  });

  it('every live acceptance document reads cleanly — no bounded repair call needed', () => {
    // The three documents the REAL acceptance produced (fixture: byte-exact
    // captures). Before these readers existed: run 1 needed the one repair call,
    // run 2 was refused ("unknown type undefined" on both images") and run 3 was
    // refused ("a row with 0 cells against 4 columns") — one lost turn each.
    const cases: Array<[string, unknown[], string[]]> = [
      [
        'run 1 — the type written as the KEY',
        LIVE_BLOCKS_RUN_1,
        ['heading', 'paragraph', 'heading', 'visual_evidence', 'visual_evidence', 'heading', 'table', 'heading', 'paragraph', 'bullet_list'],
      ],
      [
        'run 2 — images with no type',
        LIVE_BLOCKS_RUN_2,
        ['heading', 'paragraph', 'heading', 'visual_evidence', 'visual_evidence', 'heading', 'table', 'heading', 'bullet_list', 'paragraph'],
      ],
      [
        'run 3 — nested table + list, and a missing cells closer',
        LIVE_BLOCKS_RUN_3,
        ['heading', 'paragraph', 'heading', 'visual_evidence', 'visual_evidence', 'heading', 'table', 'heading', 'bullet_list', 'paragraph'],
      ],
    ];
    for (const [label, blocks, expectedTypes] of cases) {
      const read = (normalizeArtifactDraft as any)(blocks, { knownRows: new Map() }) as {
        ok: boolean;
        classification?: string;
        issues?: unknown[];
        candidates?: Array<{ type?: string; sourceId?: string }>;
      };
      expect(read.ok, label).toBe(true);
      expect(read.issues ?? [], label).toEqual([]);
      expect(read.classification, label).toBe('known_variant_normalized');
      expect((read.candidates ?? []).map((b) => b.type), label).toEqual(expectedTypes);
      // Both photographs survive, with their canonical ids, in every shape.
      const visualIds = (read.candidates ?? [])
        .filter((b) => b.type === 'visual_evidence')
        .map((b) => b.sourceId)
        .sort();
      expect(visualIds, label).toEqual([EAST, WEST].sort());
    }
  });
});

// ── authority is untouched ───────────────────────────────────────────────────

describe('3.79.4 — a recognised fence is not authorization', () => {
  it('an ```artifact-fenced create is REFUSED when the request forbids creating', async () => {
    const forbidden = 'Do not create a Work Product. Just tell me what you see in the photographs.';
    const calls = parseCalls(ARTIFACT_FENCED_CREATE_OUTPUT);
    const res = await withAuth(toolExecutor, 
      { id: 'call-1', name: calls[0].name, args: calls[0].args } as any,
      contextFor(forbidden)
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\./);
    expect(capturedCreate).toBeNull();
  });

  it('a bare artifact document cannot create on an edit-only turn', () => {
    const editTurn = 'Bættu nýrri málsgrein við kaflann í skjalinu.';
    const envelope = envelopeFor(editTurn);
    const check = checkWriteAuthority('create_artifact', envelope, { title: 'x' }, editTurn);
    expect(check.allowed).toBe(false);
    expect(check.rule).toBe('document-op');
  });

  it('the real request authorises the create and still forbids the publish', () => {
    const envelope = envelopeFor(SURVEY_REQUEST_IS);
    expect(checkWriteAuthority('create_artifact', envelope, { title: 'x' }, SURVEY_REQUEST_IS).allowed).toBe(true);
    const publish = checkWriteAuthority('publish_artifact', envelope, { id: 'art_3794' }, SURVEY_REQUEST_IS);
    expect(publish.allowed).toBe(false);
  });

  it('an ```artifact-fenced action on an RFI-only request cannot create a task', () => {
    const rfiTurn = 'Lokaðu RFI-031.';
    const envelope = envelopeFor(rfiTurn);
    const nested = '```artifact\n{"tool":"create_task","args":{"title":"Óskyld vinna"}}\n```';
    const calls = parseCalls(nested);
    expect(calls.map((c) => c.name)).toEqual(['create_task']);
    const check = checkWriteAuthority('create_task', envelope, calls[0].args, rfiTurn);
    expect(check.allowed).toBe(false);
  });

  it('a FOREIGN project\'s image source is refused, whatever the fence said', async () => {
    foreignSource = true;
    const calls = parseCalls(ARTIFACT_FENCED_CREATE_OUTPUT);
    const res = await withAuth(toolExecutor, 
      { id: 'call-foreign', name: calls[0].name, args: calls[0].args } as any,
      contextFor(SURVEY_REQUEST_IS)
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/not in this project's documents|Nothing was changed\./);
    expect(capturedCreate).toBeNull();
  });
});

// ── the inner schema is still authoritative ──────────────────────────────────

describe('3.79.4 — invalid content stays invalid under the new fence', () => {
  const base = JSON.parse(
    ARTIFACT_FENCED_CREATE_OUTPUT.slice('```artifact\n'.length, -'\n```'.length)
  );
  const withBody = (mutate: (body: any) => void, fence = 'artifact') => {
    const body = JSON.parse(JSON.stringify(base));
    mutate(body);
    return '```' + fence + '\n' + JSON.stringify(body) + '\n```';
  };

  it('an unknown artifact type is refused with the vocabulary', async () => {
    const reply = withBody((b) => {
      b.args.artifactType = 'unicorn';
    });
    const calls = parseCalls(reply);
    expect(calls).toHaveLength(1);
    const res = await withAuth(toolExecutor, 
      { id: 'call-type', name: calls[0].name, args: calls[0].args } as any,
      contextFor(SURVEY_REQUEST_IS)
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toContain('"unicorn" is not an artifact type');
    expect(res.content).toContain('Nothing was changed.');
    expect(capturedCreate).toBeNull();
  });

  it('a missing title is refused exactly as under ```action', async () => {
    const reply = withBody((b) => {
      delete b.args.title;
    });
    const calls = parseCalls(reply);
    expect(calls).toHaveLength(1);
    const res = await withAuth(toolExecutor, 
      { id: 'call-title', name: calls[0].name, args: calls[0].args } as any,
      contextFor(SURVEY_REQUEST_IS)
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/needs a title/i);
    expect(capturedCreate).toBeNull();
  });

  it('a malformed block is refused by the structure validator', async () => {
    const reply = withBody((b) => {
      b.args.blocks = [{ type: 'not_a_block' }];
    });
    const calls = parseCalls(reply);
    const res = await withAuth(toolExecutor, 
      { id: 'call-block', name: calls[0].name, args: calls[0].args } as any,
      contextFor(SURVEY_REQUEST_IS)
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/Nothing was changed\./);
    expect(capturedCreate).toBeNull();
  });

  it('an invalid visual source is refused, never silently dropped', async () => {
    const reply = withBody((b) => {
      b.args.blocks = [
        { type: 'paragraph', text: 'x' },
        { type: 'visual_evidence', sourceType: 'source', sourceId: 'no-such-source', caption: 'x' },
      ];
    });
    const calls = parseCalls(reply);
    const res = await withAuth(toolExecutor, 
      { id: 'call-visual', name: calls[0].name, args: calls[0].args } as any,
      contextFor(SURVEY_REQUEST_IS)
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/does not exist|Nothing was changed\./);
    expect(capturedCreate).toBeNull();
  });
});

// ── the whole path: one draft artifact, no registers, no publication ─────────

describe('3.79.4 — the captured shapes create exactly one draft document', () => {
  it('the ```artifact-fenced action creates one draft with both photographs stamped', async () => {
    const calls = parseCalls(ARTIFACT_FENCED_CREATE_OUTPUT);
    const res = await withAuth(toolExecutor, 
      { id: 'call-e2e', name: calls[0].name, args: calls[0].args } as any,
      contextFor(SURVEY_REQUEST_IS)
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.metadata?.artifactId).toBe('art_3794');
    expect(capturedCreate).not.toBeNull();
    expect(capturedCreate.title).toContain('Úttekt');
    expect(capturedCreate.artifactType).toBe('checklist');

    const visuals = (capturedCreate.blocks as any[]).filter((b) => b.type === 'visual_evidence');
    expect(visuals).toHaveLength(2);
    expect(visuals.map((b) => b.sourceId).sort()).toEqual([EAST, WEST].sort());
    expect(visuals.every((b) => b.sourceType === 'source' && b.contentSha256 === SHA && b.imageFormat === 'png')).toBe(true);

    // NO canonical register write, NO publication, anywhere in the turn.
    const commands = invoke.mock.calls.map((c) => c[0]);
    expect(commands.some((c) => /^(task|rfi|risk|submittal|co|transmittal|deliverable|note|contact|event)_(create|update)/.test(c))).toBe(false);
    expect(commands).not.toContain('artifact_publish_commit');
  });

  it('the bare-document shape creates the same document', async () => {
    const calls = parseCalls(ARTIFACT_FENCED_BARE_DOCUMENT_OUTPUT);
    const res = await withAuth(toolExecutor, 
      { id: 'call-e2e-bare', name: calls[0].name, args: calls[0].args } as any,
      contextFor(SURVEY_REQUEST_IS)
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(capturedCreate).not.toBeNull();
    const visuals = (capturedCreate.blocks as any[]).filter((b) => b.type === 'visual_evidence');
    expect(visuals).toHaveLength(2);
    expect(visuals.every((b) => b.contentSha256 === SHA)).toBe(true);
  });
});

// ── the three consumers cannot drift apart again ─────────────────────────────

describe('3.79.4 — the consumers share ONE fence contract', () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), 'src', 'renderer', rel), 'utf8');

  it('the capability probe measures an ```artifact-fenced dispatch as a dispatch', () => {
    const body = JSON.stringify({ tool: 'list_tasks', args: { projectId: 'p' } });
    const expected = [{ name: 'list_tasks', args: { projectId: 'p' } }];
    // The defect: the probe knew json|tool|action, so a provider dispatching in
    // ```artifact measured as an answer-in-prose (3.79.3: []).
    expect(parseActionBlocks('```artifact\n' + body + '\n```')).toEqual(expected);
    expect(parseActionBlocks('```action\n' + body + '\n```')).toEqual(expected);
    // A fence whose body carries no tool name is not a dispatch, UNLESS the
    // fence is `artifact` and the body is a bare artifact document — which
    // production reads as create_artifact (3.79.22 parity).
    const bareDoc = '```artifact\n{"title":"x","blocks":[{"type":"paragraph","text":"y"}]}\n```';
    expect(parseActionBlocks(bareDoc)).toEqual(parseCalls(bareDoc).map((c) => ({ name: c.name, args: c.args })));
    expect(parseActionBlocks(bareDoc)[0]?.name).toBe('create_artifact');
    expect(parseActionBlocks('```action\n{"title":"x","blocks":[{"type":"paragraph","text":"y"}]}\n```')).toEqual([]);
    expect(parseActionBlocks('```sql\n{"columns":[1],"rows":[]}\n```')).toEqual([]);
  });

  it('routedChat recognises exactly what the parsers will dispatch', () => {
    // The family is the renderer's: a `tool`- or `artifact`-fenced action is a
    // block both the renderer's parser and the Rust reader know.
    expect(carriesToolCall('```artifact\n{"tool":"create_task","args":{}}\n```')).toBe(true);
    expect(carriesToolCall('```tool\n{"tool":"create_task"}\n```')).toBe(true);
    expect(carriesToolCall('```action\n{"tool":"create_task","args":{"title":"x","deep":{"y":1}}}\n```')).toBe(true);
    // A tool-named JSON object dispatches bare — the tolerance the renderer's
    // parser and the Rust reader have always had.
    expect(carriesToolCall('{"tool":"create_task","title":"x"}')).toBe(true);
    // …but not from inside a code fence: that is the fence's content.
    expect(carriesToolCall('```banana\n{"tool":"create_task"}\n```')).toBe(false);
    // Prose that claims nothing dispatchable is prose.
    expect(carriesToolCall('Skjalið var stofnað.')).toBe(false);
    expect(carriesToolCall('```artifact\n{"title":"x","blocks":[]}\n```')).toBe(false);
  });

  it('no consumer retypes the family as its own regex', () => {
    const agent = read('lib/agentController.ts');
    const routed = read('lib/routedChat.ts');
    const probes = read('lib/atlasCapability/probes.ts');
    const parser = read('lib/atlasRuntime/actionBlockParser.ts');
    // The recogniser owns the names; a second copy is the drift this release fixed.
    expect(agent).toContain("from './atlasRuntime/actionFence'");
    expect(agent).toContain('parseActionFences(');
    expect(agent).toContain('hasActionFence(');
    expect(routed).toContain('hasActionFence(');
    // 3.79.22: production and the verifier share ONE parser; the family still
    // lives in actionFence.ts, which the shared parser is the only strategy
    // owner of.
    expect(probes).toContain('parseActionBlockToolCalls(');
    expect(agent).toContain('parseActionBlockToolCalls(');
    expect(parser).toContain('parseActionFences(');
    expect(parser).toContain('maskForeignNamedFences(');
    for (const [name, src] of [
      ['agentController', agent],
      ['routedChat', routed],
      ['probes', probes],
      ['actionBlockParser', parser],
    ] as const) {
      expect(src, name).not.toMatch(/```\(\?:json\|tool\|action/);
      expect(src, name).not.toMatch(/```\(\?:action\|ac\)/);
    }
  });
});

// ――― 3.79.5 (adversarial review): the publish prohibition is per-OP ―――――――――

describe('3.79.5 — "do not publish" is enforceable, per-op, in both languages', () => {
  const bare = { title: 'Úttekt', artifactType: 'freeform_professional', blocks: [{ type: 'paragraph', text: 'x' }] };

  it('a publish prohibition refuses publish_artifact on an otherwise unrestricted turn', () => {
    for (const message of [
      'Do not publish the Work Product yet.',
      'Create a draft but do not publish it.',
      'Create a draft of the survey but do not publish it.',
      'without publishing the report',
      'Búðu til drög en ekki birtu hana.',
      'Birtu þetta ekki.',
      'Gefðu það ekki út.',
    ]) {
      const envelope = envelopeFor(message);
      const publish = checkWriteAuthority('publish_artifact', envelope, { artifactId: 'a' }, message);
      expect(publish.allowed, message).toBe(false);
      expect(publish.rule, message).toBe('prohibited');
    }
  });

  it('the SAME sentence keeps the create it asked for (never a group prohibition)', () => {
    for (const message of [
      'Create a draft but do not publish it.',
      'Create a draft of the survey but do not publish it.',
      'Búðu til drög en ekki birtu hana.',
    ]) {
      const envelope = envelopeFor(message);
      const create = checkWriteAuthority('create_artifact', envelope, bare as any, message);
      expect(create.allowed, message).toBe(true);
    }
  });

  it('a plain publish request is NOT prohibited', () => {
    for (const message of ['Publish the Work Product.', 'Gefðu verkvöruna út.', 'Birtu verkvöruna.']) {
      const envelope = envelopeFor(message);
      expect(checkWriteAuthority('publish_artifact', envelope, { artifactId: 'a' }, message).allowed, message).toBe(true);
    }
  });

  it('the Icelandic real request still refuses publish and still allows create', () => {
    const envelope = envelopeFor(SURVEY_REQUEST_IS);
    expect(checkWriteAuthority('publish_artifact', envelope, { artifactId: 'a' }, SURVEY_REQUEST_IS).allowed).toBe(false);
    expect(checkWriteAuthority('create_artifact', envelope, bare as any, SURVEY_REQUEST_IS).allowed).toBe(true);
    expect(envelope.forbiddenGroupKeys?.has('artifact')).toBe(false);
  });

  it('an artifact-fenced create is still REFUSED on a Work Product prohibition', () => {
    const message = 'Do not create a Work Product.';
    const envelope = envelopeFor(message);
    expect(checkWriteAuthority('create_artifact', envelope, bare as any, message).allowed).toBe(false);
    expect(checkWriteAuthority('publish_artifact', envelope, { artifactId: 'a' }, message).allowed).toBe(false);
  });
});

// ――― 3.79.5 (adversarial review): ONE named-fence predicate in both readers ――

describe('3.79.5 — a fence that is not exactly an action name is content', () => {
  const flat = '{"tool":"delete_task","id":"x"}';

  it('spaced, numeric, underscored, punctuated and Unicode-continued names are content', () => {
    // Reproduced before the fix, in BOTH directions: the renderer executed a
    // body inside ```123 / ```_x / ```sql; drop (its mask predicate required a
    // letter-initial token), while the routed Rust reader executed a body inside
    // ``` json / ``` ac (it treated the trimmed info line as "recognised" for
    // masking but never parsed it as a fence). Both now share one predicate.
    for (const info of [' json', ' ac', '\tjson', ' action', '123', '_x', 'sql; drop table x', 'toolé']) {
      const text = '```' + info + '\n' + flat + '\n```';
      expect(hasActionFence(text), `hasActionFence(${JSON.stringify(info)})`).toBe(false);
      expect(parseActionFences(text), `parseActionFences(${JSON.stringify(info)})`).toHaveLength(0);
      expect(
        maskForeignNamedFences(text).includes('delete_task'),
        `masked body leaked for ${JSON.stringify(info)}`
      ).toBe(false);
      expect(
        parseCalls(text).map((c) => c.name),
        `controller dispatched for ${JSON.stringify(info)}`
      ).toEqual([]);
    }
  });

  it('the tolerance itself is untouched: unfenced and bare-fence objects still dispatch', () => {
    expect(parseCalls(flat).map((c) => c.name)).toEqual(['delete_task']);
    expect(parseCalls('```\n' + flat + '\n```').map((c) => c.name)).toEqual(['delete_task']);
  });
});

// ――― 3.79.5 (adversarial review): app text never reaches the router, user
//      text that merely mentions the app heading survives ―――――――――――――――――――――

describe('3.79.5 — extractCleanMessage strips the app block, never the user', () => {
  it('the composed Notebook message routes on the user request alone', () => {
    const user = 'Gerðu nýja verkvöru fyrir úttekt á núverandi aðstæðum.';
    const composed = `[DOCUMENT: veggur.png]\nbytes\n[END DOCUMENT]\n\n---\n\nUser request: ${user}\n\n${VISUAL_EVIDENCE_DISCIPLINE}`;
    const clean = (agentController as any).extractCleanMessage(composed) as string;
    expect(clean).toBe(user);
    // The capability the 3.79.4 defect refused is restored on the composed text.
    const capability = routeCapability(clean, classifyTurn(clean), NOTEBOOK_SURFACE);
    expect(capability.target).toBe('create_artifact');
  });

  it('a user turn that mentions the heading keeps its words', () => {
    const message = 'Hvað þýðir # VISUAL EVIDENCE DISCIPLINE? Útskýrðu hana.';
    expect((agentController as any).extractCleanMessage(message)).toBe(message);
  });
});
