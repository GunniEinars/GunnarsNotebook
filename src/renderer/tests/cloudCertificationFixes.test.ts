/**
 * Cloud/Hybrid certification fixes.
 *
 * Three live defects, each with a non-vacuous replay:
 *
 *  1. `list_events` advertised `startDate`/`endDate` as `YYYY-MM-DD` strings
 *     while Rust `event_list` takes `i64` epoch milliseconds, and the handler
 *     forwarded the tool args unchanged. A natural "review the deadlines"
 *     turn ended with `Failed to list events: invalid args \`startDate\`` —
 *     Tauri rejected the call and the model narrated the failure to the user.
 *     The same argument-name drift existed in three other `event:list` call
 *     sites (`start_date`/`end_date`, `{from,to}`), which Tauri silently
 *     ignores rather than rejecting.
 *
 *  2. `geminiService` collapsed four different provider outcomes into the one
 *     sentence "Gemini returned no content" — a safety block, a MAX_TOKENS
 *     truncation, an empty candidate list, and a candidate with no parts all
 *     read identically, and the response that carried the real reason was
 *     parsed and then discarded. `chat()` additionally dereferenced
 *     `candidate.content.parts` unconditionally, throwing a TypeError instead
 *     of reporting a block.
 *
 *  3. The cloud live-context builder (`getContextSnapshot`) took no
 *     active-project id at all, so the project the user was looking at was
 *     known, fetched, and then dropped before it reached the prompt — leaving
 *     Atlas to pick a sibling project's name out of the project list.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// ── 1. list_events boundary ──────────────────────────────────────────────────

const eventCalls: any[] = [];

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string, args: any) => {
      if (command === 'event:list') {
        eventCalls.push(args);
        return [
          { id: 'e1', title: 'Steypufundur', startDate: Date.UTC(2026, 8, 10) },
        ];
      }
      return null;
    },
    listen: async () => () => {},
  },
}));

describe('list_events — a string date is converted, never forwarded to i64', () => {
  beforeEach(() => {
    eventCalls.length = 0;
  });

  it('converts YYYY-MM-DD bounds to epoch milliseconds', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');

    const res = await toolExecutor.execute({
      name: 'list_events',
      args: { startDate: '2026-09-01', endDate: '2026-09-30' },
    } as any);

    // The bug: these were forwarded as strings and Tauri rejected the call.
    expect(eventCalls).toHaveLength(1);
    expect(typeof eventCalls[0].startDate).toBe('number');
    expect(typeof eventCalls[0].endDate).toBe('number');
    expect(Number.isFinite(eventCalls[0].startDate)).toBe(true);
    expect(res.content).toContain('Steypufundur');
  });

  it('passes a numeric bound through unchanged', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const start = Date.UTC(2026, 0, 1);

    await toolExecutor.execute({
      name: 'list_events',
      args: { startDate: start },
    } as any);

    expect(eventCalls[0].startDate).toBe(start);
  });

  it('refuses an unparseable bound instead of dropping the window', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');

    const res = await toolExecutor.execute({
      name: 'list_events',
      args: { startDate: 'ekki dagsetning' },
    } as any);

    expect(res.content).toMatch(/not a valid date/i);
    expect(res.content).toContain('Nothing was changed');
    // A silently-ignored bound is a wrong answer; the call must not happen.
    expect(eventCalls).toHaveLength(0);
  });

  it('scopes to a named project when one is supplied', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');

    await toolExecutor.execute({
      name: 'list_events',
      args: { projectId: 'proj-1' },
    } as any);

    expect(eventCalls[0].projectId).toBe('proj-1');
  });

  it('advertises projectId — the autonomous prompt already told the model it takes one', async () => {
    const { getChatTools } = await import('../lib/toolSchemas');
    const tool = getChatTools().find((t: any) => t.function.name === 'list_events');
    expect(tool).toBeTruthy();
    expect(Object.keys(tool.function.parameters.properties)).toContain('projectId');
  });
});

// ── 2. Gemini diagnostics ────────────────────────────────────────────────────

function sseResponse(frames: string[]): Response {
  const enc = new TextEncoder();
  const chunks = frames.map((f) => enc.encode(`data: ${f}\n\n`));
  let i = 0;
  const body = {
    getReader: () => ({
      read: async () =>
        i < chunks.length ? { done: false, value: chunks[i++] } : { done: true, value: undefined },
      releaseLock: () => {},
    }),
  };
  return { ok: true, status: 200, body } as unknown as Response;
}

function jsonResponse(payload: unknown): Response {
  return { ok: true, status: 200, json: async () => payload } as unknown as Response;
}

describe('geminiService — an empty 200 names its cause', () => {
  let log: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    const { geminiService } = await import('../lib/geminiService');
    geminiService.setApiKey('AIza-test');
    geminiService.setModel('gemini-3.1-flash-lite');
    log = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function drain(frames: string[]): Promise<{ text: string; error: string | null }> {
    const { geminiService } = await import('../lib/geminiService');
    vi.stubGlobal('fetch', vi.fn(async () => sseResponse(frames)));
    let text = '';
    let error: string | null = null;
    try {
      for await (const chunk of geminiService.streamChat([{ role: 'user', content: 'Halló' }])) {
        text += chunk;
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    return { text, error };
  }

  it('reports finishReason=MAX_TOKENS rather than a bare "no content"', async () => {
    const { error } = await drain([
      JSON.stringify({ candidates: [{ finishReason: 'MAX_TOKENS', content: {} }] }),
    ]);
    expect(error).toMatch(/no content/i);
    expect(error).toMatch(/finishReason=MAX_TOKENS/);
  });

  it('reports a safety block from promptFeedback', async () => {
    const { error } = await drain([
      JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' }, candidates: [] }),
    ]);
    expect(error).toMatch(/no content/i);
    expect(error).toMatch(/SAFETY/);
  });

  it('says when Gemini returned no candidates at all', async () => {
    const { error } = await drain([JSON.stringify({ candidates: [] })]);
    expect(error).toMatch(/no candidates/i);
  });

  it('a normal stream is unaffected', async () => {
    const { text, error } = await drain([
      JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Halló' }] } }] }),
    ]);
    expect(error).toBeNull();
    expect(text).toBe('Halló');
    // The spy keeps the ambient console quiet without changing behaviour.
    expect(log).toHaveBeenCalled();
  });

  it('chat() reports the reason on an empty 200 instead of throwing a TypeError', async () => {
    const { geminiService } = await import('../lib/geminiService');
    // A blocked candidate legitimately has no `content` — the old dereference
    // threw "Cannot read properties of undefined (reading 'parts')".
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ candidates: [{ finishReason: 'SAFETY' }], promptFeedback: { blockReason: 'SAFETY' } })
      )
    );

    const res = await geminiService.chat('Halló');
    expect(res.response).toBe('');
    expect(res.diagnostic).toMatch(/SAFETY/);
  });

  it('chat() leaves diagnostic undefined when there is a real answer', async () => {
    const { geminiService } = await import('../lib/geminiService');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] })
      )
    );

    const res = await geminiService.chat('Halló');
    expect(res.response).toBe('OK');
    expect(res.diagnostic).toBeUndefined();
  });
});

// ── 3. active-project grounding ──────────────────────────────────────────────

describe('active-project grounding in the assembled live context', () => {
  it('activeProjectLine names the active project, by name and id', async () => {
    const { activeProjectLine } = await import('../lib/agentController');
    const projects = [
      { id: 'A', name: 'Cloud Cert Main' },
      { id: 'B', name: 'Cloud Cert Alfa' },
      { id: 'C', name: 'Cloud Cert Alfa Two' },
    ];

    const line = activeProjectLine(projects, 'A');
    expect(line).toContain('ACTIVE PROJECT');
    expect(line).toContain('Cloud Cert Main');
    expect(line).toContain('id:A');
    // The sibling projects must not be what the line points at.
    expect(line).not.toContain('Cloud Cert Alfa');
  });

  it('says there is no active project when none is open', async () => {
    const { activeProjectLine } = await import('../lib/agentController');
    expect(activeProjectLine([{ id: 'A', name: 'X' }], undefined)).toMatch(/none/i);
  });

  it('degrades honestly when the id is not in the list', async () => {
    const { activeProjectLine } = await import('../lib/agentController');
    expect(activeProjectLine([{ id: 'A', name: 'X' }], 'ZZ')).toContain('ZZ');
  });

  it('forbids native function calling on the DEFAULT cloud dispatch channel, and local', () => {
    // The live `MALFORMED_FUNCTION_CALL` failures: the chat path passes no native
    // schemas on a non-capable route, but the tool catalogue in the prompt primed
    // the model to attempt a function call — which then failed the whole turn.
    // The textual-only prohibition now lives in `atlasPrompt.ts` as the DEFAULT
    // cloud dispatch channel (3.79.23 moved it out of the surface file so a
    // native-capable route gets the permissive wording WITHOUT a contradiction).
    const dir = (f: string) =>
      readFileSync(join(__dirname, '..', 'directives', f), 'utf8');
    expect(dir('surface_local.md')).toMatch(/Do not emit a function call/i);
    // The surface file no longer hard-forbids native calling — that is the whole
    // reason the conditional exists.
    expect(dir('surface_cloud.md')).not.toMatch(/no native tools/i);
  });

  it('the assembled DEFAULT cloud prompt carries the textual-only prohibition', async () => {
    const { buildAtlasChatPrompt } = await import('../lib/atlasPrompt');
    const prompt = buildAtlasChatPrompt({
      mode: 'cloud',
      context: {
        today: '2026-09-21',
        dayOfWeek: 'Monday',
        tomorrow: '2026-09-22',
        time: '09:00',
        nextDays: '',
      },
    } as any);
    expect(prompt).toMatch(/no native tools/i);
  });

  it('a NATIVE-capable cloud prompt allows native tools and keeps textual as fallback', async () => {
    const { buildAtlasChatPrompt } = await import('../lib/atlasPrompt');
    const prompt = buildAtlasChatPrompt({
      mode: 'cloud',
      nativeTools: true,
      context: {
        today: '2026-09-21',
        dayOfWeek: 'Monday',
        tomorrow: '2026-09-22',
        time: '09:00',
        nextDays: '',
      },
    } as any);
    expect(prompt).toMatch(/Native function calling is ENABLED/i);
    expect(prompt).not.toMatch(/no native tools/i);
    // The textual block is never forbidden on a native route — it is the fallback.
    expect(prompt).toMatch(/action block remains a valid fallback/i);
  });

  it('the cloud builder is given the active project and both builders mark it', () => {
    const src = readFileSync(
      join(__dirname, '..', 'lib', 'agentController.ts'),
      'utf8'
    );
    // The cloud path used to call getContextSnapshot() with no argument.
    expect(src).toMatch(/this\.getContextSnapshot\(activeProjectId(?:, [^)]*)?\)/);
    expect(src).not.toMatch(/:\s*await this\.getContextSnapshot\(\);/);
    // Both builders must emit the line and tag the row. A project-scoped cloud
    // snapshot renders the SCOPED list (`renderProjectList`) so another
    // project's records cannot enter a Project-A authorization.
    const calls =
      src.match(/activeProjectLine\((?:projectList|renderProjectList), (?:projectId|activeProjectId)\)/g) ?? [];
    expect(calls.length).toBe(2);
    const tags = src.match(/\[ACTIVE\]/g) ?? [];
    expect(tags.length).toBe(2);
  });
});
