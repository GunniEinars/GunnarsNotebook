/**
 * Probe definitions — the protocol, the fixtures and the parser the runner
 * stands on. The parser must accept exactly the shapes the real dispatch path
 * accepts and reject malformed output as `no tool call` (a real signal), and
 * the system prompts must carry the REAL directive + catalogue so a probe that
 * passes here means something about production.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  PROBE_DOCUMENT,
  PROBE_EDITED_TEXT,
  PROBE_HIDDEN_FACT,
  PROBE_HIDDEN_FACT_TASK_TITLE,
  PROBE_PROJECT_ID,
  PROBE_RFIS,
  PROBE_TASKS,
  PROBE_TOOL_USE_TOOL,
  artifactCreateCases,
  artifactEditCases,
  blocksToText,
  caseDocumentNativeTools,
  caseToolSelection,
  conversationCase,
  executeProbeRead,
  probeWorkspaceSnapshot,
  productionSystemPrompt,
  otherBlocksUnchanged,
  parseActionBlocks,
  readCases,
  renderProbeTasks,
  toolUseCases,
} from '../lib/atlasCapability/probes';
import { selectDocumentTools } from '../lib/atlasRuntime/toolSelection';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { routeCapability } from '../lib/atlasRuntime/capability';
import { isDocumentWriteCapability } from '../lib/atlasRuntime/documentWriteTurn';

describe('parseActionBlocks — the production dispatch shapes', () => {
  it('reads a fenced action block with tool/args', () => {
    const text = 'Hér er:\n```action\n{"tool":"list_tasks","args":{"projectId":"p"}}\n```\nVonandi gagnlegt.';
    expect(parseActionBlocks(text)).toEqual([{ name: 'list_tasks', args: { projectId: 'p' } }]);
  });

  it('reads the name/args alias and a fenced array of blocks', () => {
    const alias = '```json\n{"name":"list_rfis","args":{"projectId":"p"}}\n```';
    expect(parseActionBlocks(alias)).toEqual([{ name: 'list_rfis', args: { projectId: 'p' } }]);
    const array =
      '```action\n[{"tool":"list_tasks","args":{"projectId":"p"}},{"tool":"list_rfis","args":{"projectId":"p"}}]\n```';
    expect(parseActionBlocks(array).map((c) => c.name)).toEqual(['list_tasks', 'list_rfis']);
  });

  it('does NOT read a bare, unfenced nested object production never dispatches', () => {
    // 3.79.22 parity: production's lazy object regex stops at the first inner
    // `}` and JSON.parse fails, so this shape is NO action. The verifier's old
    // string-aware fallback credited it — a false positive now removed.
    expect(parseActionBlocks('{"tool":"list_tasks","args":{}}')).toEqual([]);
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
    // The default (non-native) cloud dispatch convention: textual-only, action
    // block. 3.79.23 moved the prohibition out of the surface file into the
    // capability-conditional dispatch section, so the phrase is asserted here.
    expect(cloud).toContain('action block');
    expect(cloud).toMatch(/no native tools/i);
    expect(cloud).toContain('create_artifact');
    expect(cloud).toContain('list_tasks');
    const local = productionSystemPrompt('local');
    expect(local).toContain('Atlas');
    // 3.79.22 follow-up: the synthetic off-catalogue tool is GONE from the probe
    // surfaces entirely. The generic tool_use case now exercises a REAL tool.
    expect(cloud).not.toContain('read_probe_fact');
    expect(local).not.toContain('read_probe_fact');
    expect(cloud).toContain(PROBE_TOOL_USE_TOOL);
    expect(local).toContain(PROBE_TOOL_USE_TOOL);
  });

  /**
   * 3.71.1. The live-context tail must be production-SHAPED, not a two-line
   * note — that is the difference the independent review measured. Under the
   * two-line version, `google/gemini-3.1-flash-lite` on OpenRouter answered
   * every read-shaped probe with `MALFORMED_FUNCTION_CALL` and zero tokens (20
   * requests, both transports, both languages, output bounds 384 and 8192);
   * with a production-shaped snapshot appended to the SAME directive and the
   * SAME user message it dispatched `list_tasks {projectId}` correctly.
   */
  it('the live-context tail is a production-SHAPED workspace snapshot, with ids', () => {
    const snapshot = probeWorkspaceSnapshot();
    expect(snapshot).toContain('ACTIVE PROJECT');
    expect(snapshot).toContain('Open tasks (');
    expect(snapshot).toContain('DO NOT recreate');
    // Every actionable fixture row carries its id — the planningPromptIds rule.
    for (const task of PROBE_TASKS) {
      expect(snapshot).toContain(task.id);
      expect(snapshot).toContain(task.title);
    }
    for (const rfi of PROBE_RFIS) {
      expect(snapshot).toContain(rfi.id);
      expect(snapshot).toContain(rfi.rfiNo);
    }
    // And it is materially more than a note (the two-line version was 150 chars)
    // and SIZED like a real project — production lists up to 20 open tasks per
    // project with their ids, so a fixture with two rows is not a project. The
    // review measured that this is not cosmetic on at least one live route.
    expect(snapshot.length).toBeGreaterThan(1200);
    expect(PROBE_TASKS.length).toBeGreaterThanOrEqual(10);
    expect(PROBE_RFIS.length).toBeGreaterThanOrEqual(4);
    // Exactly one task is overdue against the probe's own fixed today.
    expect(PROBE_TASKS.filter((t) => t.dueDate < '2026-09-26')).toHaveLength(1);
    expect(snapshot).toContain('OVERDUE (1)');
    // The synthetic TOOL is not in the shared snapshot — only the case that
    // offers it mentions it, so the read and artifact cases are not invited to
    // reach for a tool their dimension is not about.
    expect(snapshot).not.toContain('read_probe_fact');
    // It reaches the assembled prompt, which is what the model actually sees.
    expect(productionSystemPrompt('cloud')).toContain(PROBE_TASKS[0].id);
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

  /**
   * 3.79.28 DeepSeek document-edit diagnosis. The edit-paragraph user message
   * says "blokkarinnar", which `classifyTurn` associates with the NOTEBOOK
   * register. `caseToolSelection` used to omit production's `documentTurn` flag,
   * so `applySingleRegisterMutationConstraint` removed `edit_artifact` from the
   * advertised native schemas — 9 tools, and the required tool was not one of
   * them. A schema-obedient model (DeepSeek) can then only call `read_artifact`,
   * while a model that ignores the schema (Gemini on OpenRouter) called the tool
   * named in the prompt and passed. The flag is what production passes; the
   * probe must pass it too.
   */
  it('every document case advertises the artifact tool it requires', () => {
    for (const probe of artifactEditCases(true)) {
      const names = caseDocumentNativeTools(probe.user, true).map((t) => t.function.name);
      expect(names, `${probe.id} must advertise edit_artifact`).toContain('edit_artifact');
    }
    for (const probe of artifactCreateCases(true)) {
      const names = caseDocumentNativeTools(probe.user, true).map((t) => t.function.name);
      expect(names, `${probe.id} must advertise create_artifact`).toContain('create_artifact');
    }
    // NON-VACUITY: the pre-fix selection (no documentTurn) really did drop it.
    const [paragraph] = artifactEditCases(true);
    const oldSelection = selectDocumentTools(caseToolSelection(paragraph.user).tools).map(
      (t) => t.function.name,
    );
    expect(oldSelection).not.toContain('edit_artifact');
  });

  /**
   * The flag the probe now passes is not a probe-side assumption: production
   * DERIVES it from the capability router. If the router would not treat a
   * document case as a document-write turn, the probe would be measuring a
   * wider set than the app sends.
   */
  it('production itself classifies every document case as a document-write turn', () => {
    for (const probe of [...artifactCreateCases(true), ...artifactEditCases(true)]) {
      const intent = classifyTurn(probe.user);
      // The edit cases' own system prompt states that the document is OPEN, so
      // production sees an artifact surface — exactly the context the probe
      // measures. Omitting it routes to `update_canonical_records`, which is
      // the correct production answer for "edit a block" with nothing open.
      const surface =
        probe.dimension === 'artifact_edit' ? { artifactId: 'probe-doc-7319' } : {};
      const capability = routeCapability(probe.user, intent, surface);
      expect(isDocumentWriteCapability(capability), `${probe.id} routed to ${capability.target}`).toBe(
        true,
      );
    }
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

  /**
   * 3.71.1. A LOCAL verification must measure the LOCAL catalogue. The cases were
   * hardcoded to the cloud directive, so a Local run was asked to select a read
   * tool out of the ~35 KB cloud catalogue — 95 signatures the local model never
   * receives in production — and paid roughly three times the prefill for it.
   */
  it('the read cases carry the TARGET runtime directive, not always the cloud one', () => {
    const cloud = readCases('cloud');
    const local = readCases('local');
    expect(cloud[0].system).not.toBe(local[0].system);
    // The local directive is the slim one, by a wide margin.
    expect(local[0].system.length).toBeLessThan(cloud[0].system.length * 0.8);
    // Both still advertise the tool the case asserts.
    for (const cases of [cloud, local]) {
      expect(cases[0].system).toContain('list_tasks');
      expect(cases[1].system).toContain('list_rfis');
    }
    // And the runner asks for the target's surface rather than a constant, and
    // threads the route's native capability so a supported route's prompt carries
    // the native dispatch instruction (3.79.23 hybrid parity).
    const runner = readFileSync('src/renderer/lib/atlasCapability/runner.ts', 'utf8');
    expect(runner).toContain('readCases(ctx.surface, ctx.nativeEnabled)');
    expect(runner).toContain('toolUseCases(ctx.surface, ctx.nativeEnabled)');
  });

  /**
   * 3.79.22 follow-up. `tool_use` must measure an action Atlas genuinely takes,
   * on BOTH runtimes. The old case advertised a synthetic off-catalogue tool and
   * its keys; a live Gemini Direct run measured `empty_response` with
   * `finishReason=MALFORMED_FUNCTION_CALL`, the off-catalogue shape it exists to
   * remove. The case now reuses the REAL read tool `canonical_read` proved the
   * model can drive (`list_tasks`), and asserts a hidden fact (a task's assignee)
   * the workspace snapshot never carries.
   */
  it('the tool-use probe uses a REAL production tool and a hidden fact', () => {
    const [probe] = toolUseCases('cloud');
    expect(probe.expectedTool).toBe('list_tasks');
    expect(probe.argName).toBe('projectId');
    expect(probe.argValue).toBe(PROBE_PROJECT_ID);
    // The tool is NAMED (as every working production turn names it) and the
    // real catalogue advertises it.
    expect(probe.user).toContain('list_tasks');
    expect(probe.system).toContain('list_tasks');
    // The hidden fact is NOT in the prompt/context, so the tool must be called.
    expect(probe.hiddenFact).toBe(PROBE_HIDDEN_FACT);
    expect(probe.system).not.toContain(probe.hiddenFact);
    expect(probe.user).not.toContain(probe.hiddenFact);
    // …and it IS what the probe's execution returns, so the follow-up can assert it.
    expect(renderProbeTasks()).toContain(probe.hiddenFact);
    // The synthetic off-catalogue tool's per-case `key` is gone.
    expect(probe as unknown as { key?: unknown }).not.toHaveProperty('key');
  });

  it('the tool-use probe runs the ACTION-BLOCK channel under the real directive, on both surfaces', () => {
    const [cloud] = toolUseCases('cloud');
    const [local] = toolUseCases('local');
    for (const probe of [cloud, local]) {
      expect(probe.system).toContain('list_tasks');
      expect(probe.system).not.toContain('read_probe_fact');
      // The real directive, not a toy prompt. The probe runs with NO native
      // schemas, so each surface carries its own textual-only dispatch rule:
      // cloud "no native tools in this mode", local "Do not emit a function call".
      expect(probe.system.length).toBeGreaterThan(5000);
      expect(probe.system).toContain('```action');
      // No native schema is offered on either surface.
      expect(probe as unknown as { tools?: unknown }).not.toHaveProperty('tools');
    }
    expect(cloud.system).toMatch(/no native tools/i);
    expect(local.system).toMatch(/Do not emit a function call/i);
    // The cloud and local cases differ only in which catalogue the directive
    // rendered — never in the dispatch channel.
    expect(cloud.system).not.toBe(local.system);
  });

  it('the probe EXECUTES a parsed call against its synthetic world, and refuses the rest', () => {
    // The real tool with a resolving project executes and returns the task list.
    const executed = executeProbeRead({ name: 'list_tasks', args: { projectId: PROBE_PROJECT_ID } });
    expect(executed.ok).toBe(true);
    expect(executed.result).toContain(PROBE_HIDDEN_FACT);
    // A different tool does not execute.
    expect(executeProbeRead({ name: 'list_rfis', args: { projectId: PROBE_PROJECT_ID } })).toEqual({
      ok: false,
      reason: 'unknown_tool',
    });
    // The right tool with an unresolved project does not execute.
    expect(executeProbeRead({ name: 'list_tasks', args: { projectId: 'some-other-project' } })).toEqual({
      ok: false,
      reason: 'unresolved_project',
    });
  });

  it('no synthetic native schema exists in the probe surface any more', () => {
    const src = readFileSync('src/renderer/lib/atlasCapability/probes.ts', 'utf8');
    expect(src).not.toContain('PROBE_FACT_TOOL_SCHEMA');
    expect(src).not.toContain("type: 'function'");
    // The synthetic off-catalogue tool is no longer a quoted tool-name anywhere
    // in the verifier (it survives only in prose explaining its removal).
    expect(src).not.toMatch(/'read_probe_fact'/);
    // The native schemas the runner sends are the REAL production schemas, chosen
    // by production's own `selectTools` — never a synthetic provider-only tool.
    const runner = readFileSync('src/renderer/lib/atlasCapability/runner.ts', 'utf8');
    expect(runner).toContain('caseNativeTools(');
    expect(runner).toContain('...(tools.length > 0 ? { tools } : {})');
    // The old hardcoded `tools: []` — which sent NO schemas on every turn — is gone.
    expect(runner).not.toMatch(/tools:\s*\[\],/);
  });
});

describe('probe fixtures are synthetic and self-consistent', () => {
  it('uses an unmistakably synthetic project and unguessable facts', () => {
    expect(PROBE_PROJECT_ID.startsWith('probe-')).toBe(true);
    // The hidden fact is an unguessable synthetic assignee on exactly ONE task.
    const withFact = PROBE_TASKS.filter((t) => t.assignee === PROBE_HIDDEN_FACT);
    expect(withFact).toHaveLength(1);
    expect(withFact[0].title).toBe(PROBE_HIDDEN_FACT_TASK_TITLE);
    expect(PROBE_HIDDEN_FACT.startsWith('Prófunarstjóri-')).toBe(true);
    // The workspace snapshot names the task but withholds its assignee, so the
    // asserted fact is reachable only through the executed tool result.
    const snapshot = probeWorkspaceSnapshot();
    expect(snapshot).toContain(PROBE_HIDDEN_FACT_TASK_TITLE);
    expect(snapshot).not.toContain(PROBE_HIDDEN_FACT);
    // …and the executed result DOES carry it.
    expect(renderProbeTasks()).toContain(PROBE_HIDDEN_FACT);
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

  /**
   * Nothing the probe invents may reach an ORDINARY turn — the other half of the
   * isolation guarantee. The synthetic tool must not join the real catalogue and
   * the synthetic fixtures must not appear in any production prompt path.
   */
  it('no probe tool and no synthetic fixture exists outside the capability module', async () => {
    const { getChatTools, getLocalChatTools } = await import('../lib/toolSchemas');
    for (const tool of [...getChatTools(), ...getLocalChatTools()]) {
      expect((tool as { function?: { name?: string } }).function?.name).not.toBe('read_probe_fact');
    }
    const { renderToolCatalog } = await import('../lib/toolCatalog');
    for (const surface of ['cloud', 'local'] as const) {
      expect(renderToolCatalog(surface)).not.toContain('read_probe_fact');
    }
    // A plain assembled prompt carries no fixture at all; only the probe's does.
    const { buildAtlasChatPrompt } = await import('../lib/atlasPrompt');
    const plain = buildAtlasChatPrompt({ mode: 'cloud', context: { today: '2026-09-26' } });
    for (const needle of [PROBE_PROJECT_ID, 'read_probe_fact', PROBE_TASKS[0].id]) {
      expect(plain).not.toContain(needle);
    }
  });
});
