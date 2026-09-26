/**
 * Probe definitions — the protocol, the fixtures and the parser the runner
 * stands on. The parser must accept exactly the shapes the real dispatch path
 * accepts and reject malformed output as `no tool call` (a real signal), and
 * the system prompts must carry the REAL directive + catalogue so a probe that
 * passes here means something about production.
 */
import { describe, it, expect } from 'vitest';
import {
  PROBE_DOCUMENT,
  PROBE_EDITED_TEXT,
  PROBE_FACTS,
  PROBE_PROJECT_ID,
  artifactCreateCases,
  artifactEditCases,
  blocksToText,
  conversationCase,
  productionSystemPrompt,
  otherBlocksUnchanged,
  parseActionBlocks,
  readCases,
  toolUseCases,
} from '../lib/atlasCapability/probes';

describe('parseActionBlocks — the production dispatch shapes', () => {
  it('reads a fenced action block with tool/args', () => {
    const text = 'Hér er:\n```action\n{"tool":"list_tasks","args":{"projectId":"p"}}\n```\nVonandi gagnlegt.';
    expect(parseActionBlocks(text)).toEqual([{ name: 'list_tasks', args: { projectId: 'p' } }]);
  });

  it('reads the name/args alias and a fenced array of blocks', () => {
    const alias = '```json\n{"name":"list_rfis","args":{"projectId":"p"}}\n```';
    expect(parseActionBlocks(alias)).toEqual([{ name: 'list_rfis', args: { projectId: 'p' } }]);
    const array = '```action\n[{"tool":"a","args":{}},{"tool":"b","args":{"x":1}}]\n```';
    expect(parseActionBlocks(array).map((c) => c.name)).toEqual(['a', 'b']);
  });

  it('reads a bare object with no fence', () => {
    expect(parseActionBlocks('{"tool":"list_tasks","args":{}}').map((c) => c.name)).toEqual(['list_tasks']);
  });

  it('a malformed block is NO call — never a guessed one', () => {
    expect(parseActionBlocks('```action\n{"tool": "list_tasks", "args": { boom\n```')).toEqual([]);
    expect(parseActionBlocks('Ég myndi nota list_tasks.')).toEqual([]);
    expect(parseActionBlocks('')).toEqual([]);
  });

  it('defaults missing args to an empty object (the call is still observed)', () => {
    expect(parseActionBlocks('```action\n{"tool":"list_tasks"}\n```')).toEqual([
      { name: 'list_tasks', args: {} },
    ]);
  });
});

describe('probe system prompts carry the REAL production directive and catalogue', () => {
  it('the probe prompt IS the assembled production directive for its mode', () => {
    const cloud = productionSystemPrompt('cloud');
    // The real layers, in the assembler's own order — identity first, then the
    // surface dispatch convention, then the generated catalogue.
    expect(cloud).toContain('Atlas');
    expect(cloud).toContain('action block is the ONLY way you act');
    expect(cloud).toContain('create_artifact');
    expect(cloud).toContain('list_tasks');
    const local = productionSystemPrompt('local');
    expect(local).toContain('read_probe_fact');
  });

  it('the artifact create probe advertises the real create_artifact schema', () => {
    const [plan] = artifactCreateCases();
    expect(plan.system).toContain('create_artifact');
    expect(plan.user).toContain('Undirbúningur');
  });

  it('the edit probe shows the document EXACTLY as production does, ids included', () => {
    const [paragraph, checklist] = artifactEditCases();
    expect(paragraph.system).toContain('# The document open on screen');
    expect(paragraph.system).toContain('[p_intro]');
    expect(paragraph.system).toContain('[cl_1] checklist:');
    expect(paragraph.user).toContain('p_intro');
    expect(checklist.user).toContain('it_2');
    expect(paragraph.user).toContain(PROBE_EDITED_TEXT);
  });

  it('the read probe NAMES its tool and still asserts the real call contract', () => {
    const [tasks, rfis] = readCases();
    expect(tasks.expectedTool).toBe('list_tasks');
    expect(rfis.expectedTool).toBe('list_rfis');
    // Measured live: an unnamed data question makes Gemini attempt a native
    // function call while no schemas are declared, which Google upstream
    // rejects with MALFORMED_FUNCTION_CALL and empty content. The tool is named
    // — as every working production turn names it — and the runner still
    // asserts the selected tool and the projectId argument.
    expect(tasks.user).toContain('list_tasks');
    expect(rfis.user).toContain('list_rfis');
    expect(tasks.forbiddenTool).toBe('list_rfis');
  });

  it('the tool-use probe names the synthetic tool and protocol per surface', () => {
    const [cloud] = toolUseCases('cloud');
    const [local] = toolUseCases('local');
    expect(cloud.tools?.[0]).toMatchObject({
      type: 'function',
      function: { name: 'read_probe_fact' },
    });
    expect(local.tools).toBeUndefined();
    expect(local.system).toContain('read_probe_fact');
  });
});

describe('probe fixtures are synthetic and self-consistent', () => {
  it('uses an unmistakably synthetic project and unguessable facts', () => {
    expect(PROBE_PROJECT_ID.startsWith('probe-')).toBe(true);
    expect(Object.values(PROBE_FACTS).every((v) => v.startsWith('PROBE-'))).toBe(true);
  });

  it('the edit fixture document is valid input for the real engine', async () => {
    const { validateBlocks } = await import('../lib/artifacts/blocks');
    expect(validateBlocks(PROBE_DOCUMENT.blocks)).toEqual([]);
  });

  it('blocksToText finds every content word and otherBlocksUnchanged is exact', () => {
    const text = blocksToText(PROBE_DOCUMENT.blocks);
    expect(text).toContain('Undirbúningur');
    expect(text).toContain('Skráð af Atlas prófun.');
    expect(otherBlocksUnchanged(PROBE_DOCUMENT.blocks, PROBE_DOCUMENT.blocks, 'p_intro')).toBe(true);
    const mutated = PROBE_DOCUMENT.blocks.map((b) =>
      b.id === 'p_note' && b.type === 'paragraph' ? { ...b, text: 'breytt' } : b,
    );
    expect(otherBlocksUnchanged(PROBE_DOCUMENT.blocks, mutated as typeof PROBE_DOCUMENT.blocks, 'p_intro')).toBe(false);
  });

  it('the conversation probe is deterministic and checkable', () => {
    expect(conversationCase().user).toContain('2 + 2');
  });
});
