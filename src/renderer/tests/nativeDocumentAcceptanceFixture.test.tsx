/**
 * Checkpoint 2b-3B0-N3A — the native document acceptance fixture.
 *
 * Proves the fixture is a MODEL-FREE, acceptance-only wrapper around the REAL
 * `ResultPanel` user-click path:
 *
 *   • eligible ONLY in the trusted ACCEPTANCE state (never NORMAL/UNRESOLVED/FAILED);
 *   • renders the REFUSAL branch and seeds nothing outside ACCEPTANCE;
 *   • seeds only deterministic synthetic content — never an automatic generation;
 *   • a real operator click reaches the REAL executor, the one-shot bounded
 *     authority and the REAL `knowledgebase:generateDocument` transport with the
 *     nested `data` contract;
 *   • a cancelled Save dialog is NOT APPLIED (structured metadata, no success);
 *   • a successful save carries genuine applied evidence;
 *   • no provider/model channel is ever contacted.
 *
 * The native Save dialog is the external effect, so the low-level transport is a
 * spy. The byte producer is stubbed (its PDF/DOCX/XLSX rendering is not the
 * behaviour under test and the existing 2b-3B0 `fileWriteContainment` suite
 * already covers it); everything between the click and the transport is the real
 * production code.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const RENDERER = join(__dirname, '..');

// ── Controllable native acceptance status ─────────────────────────────────────
const mode = vi.hoisted(() => ({ state: 'UNRESOLVED' as string }));

vi.mock('../lib/acceptanceMode', async (importOriginal) => {
  const actual: any = await importOriginal();
  return { ...actual, getAcceptanceModeState: () => mode.state };
});

// ── Recording transport ───────────────────────────────────────────────────────
const calls: Array<{ command: string; args: any }> = [];
let generateResult: any = { success: true, path: 'C:/acceptance-out/Atlas.md' };
let generateError: Error | null = null;

const invoke = vi.fn(async (command: string, args: any) => {
  calls.push({ command, args });
  switch (command) {
    case 'knowledgebase:generateDocument':
      if (generateError) throw generateError;
      return generateResult;
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (c: string, a: any) => invoke(c, a),
    listen: async () => () => {},
  },
}));

// Byte producer stub (a dependency, not the behaviour under test).
vi.mock('../lib/browserDocGenerator', () => ({
  renderDocumentBytes: async (title: string, _content: string, format: string) => ({
    bytes: new Uint8Array([1, 2, 3]),
    format,
    fileName: `${title}.${format}`,
  }),
  bytesToBase64: () => 'AAAA',
}));

// Toast capture.
const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock('../components/ui/toast', async (importOriginal) => {
  const actual: any = await importOriginal();
  return { ...actual, useToast: () => ({ success: toastSuccess, error: toastError }) };
});

import '../i18n';
import { ToastProvider } from '../components/ui/toast';
import { useNotebookResultStore } from '../store/useNotebookResultStore';
import { __authorityStateOf } from '../lib/atlasRuntime/mutationAuthority';
import { wasApplied } from '../lib/toolOutcome';
import { outcomeFromToolResult } from '../lib/atlasRuntime/executionOutcome';
import {
  NativeDocumentAcceptanceFixture,
  acceptanceFixtureEligible,
  ACCEPTANCE_FIXTURE_TITLE,
  ACCEPTANCE_FIXTURE_CONTENT,
  ACCEPTANCE_FIXTURE_KB_ID,
} from '../components/acceptance/NativeDocumentAcceptanceFixture';

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let executeSpy: any;

async function flush(times = 6) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function mountFixture() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(ToastProvider, null, createElement(NativeDocumentAcceptanceFixture)));
  });
  await flush();
}

async function clickSaveAsFile(label: 'PDF' | 'Word' | 'Excel' | 'Markdown') {
  const trigger = [...document.querySelectorAll('button')].find((b) =>
    (b.textContent ?? '').trim().startsWith('Export')
  ) as HTMLButtonElement;
  expect(trigger, 'Export trigger button').toBeTruthy();
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await flush();

  const menuLabel = [...document.querySelectorAll('p')].find((p) =>
    (p.textContent ?? '').includes('Save as file')
  );
  expect(menuLabel, 'Save-as-file section label').toBeTruthy();
  const menu = menuLabel!.parentElement!;
  const buttons = [...menu.querySelectorAll('button')];
  const target = buttons.find(
    (b, i) => i >= 4 && (b.textContent ?? '').trim().startsWith(label)
  ) as HTMLButtonElement;
  expect(target, `save-as-file ${label} button`).toBeTruthy();
  await act(async () => {
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await vi.waitFor(
    () => expect(calls.some((c) => c.command === 'knowledgebase:generateDocument')).toBe(true),
    // The assertion is unchanged; the window covers a full-suite parallel run,
    // where this jsdom fixture can take longer than 5 s to reach the handler.
    { timeout: 15000 }
  );
}

const generateCalls = () =>
  calls.filter((c) => c.command === 'knowledgebase:generateDocument');

beforeEach(async () => {
  calls.length = 0;
  generateResult = { success: true, path: 'C:/acceptance-out/Atlas.md' };
  generateError = null;
  toastSuccess.mockClear();
  toastError.mockClear();
  mode.state = 'ACCEPTANCE';
  useNotebookResultStore.getState().clearResult();
  const { toolExecutor } = await import('../lib/toolExecutor');
  executeSpy = vi.spyOn(toolExecutor, 'execute');
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
  document.body.replaceChildren();
  useNotebookResultStore.getState().clearResult();
  executeSpy?.mockRestore();
});

// ── 1. Eligibility gate ───────────────────────────────────────────────────────

describe('2b-3B0-N3A — the acceptance fixture eligibility gate', () => {
  it('is eligible ONLY in the fully validated ACCEPTANCE state', () => {
    expect(acceptanceFixtureEligible('ACCEPTANCE')).toBe(true);
    expect(acceptanceFixtureEligible('NORMAL')).toBe(false);
    expect(acceptanceFixtureEligible('UNRESOLVED')).toBe(false);
    expect(acceptanceFixtureEligible('FAILED')).toBe(false);
  });

  it('App mounts the fixture ONLY behind the native ACCEPTANCE state', () => {
    const app = readFileSync(join(RENDERER, 'App.tsx'), 'utf8');
    expect(app).toContain("if (acceptanceMode === 'ACCEPTANCE')");
    expect(app).toContain('NativeDocumentAcceptanceFixture');
    // It is reached through the resolved native state, never a route/param/store.
    expect(app).not.toMatch(/<Route[^>]*NativeDocumentAcceptanceFixture/);
    expect(app).not.toMatch(/localStorage[^\n]*Acceptance/i);
  });

  it('the fixture uses the REAL ResultPanel and nothing parallel', () => {
    const src = readFileSync(
      join(RENDERER, 'components/acceptance/NativeDocumentAcceptanceFixture.tsx'),
      'utf8'
    );
    expect(src).toContain("from '../notebook/ResultPanel'");
    // It must not mint its own authority, import/call the executor directly, or
    // reach a provider / watcher / autonomous system. (The fixture's doc comment
    // legitimately NAMES the pipeline, so these check imports and calls, not the
    // mere appearance of a word.)
    expect(src).not.toMatch(/from ['"][^'"]*toolExecutor/);
    expect(src).not.toMatch(/\btoolExecutor\s*\./);
    expect(src).not.toContain('createSystemAuthority');
    expect(src).not.toMatch(/\bgenerate_document\b/);
    expect(src).not.toMatch(
      /cloudProviderFactory|openRouterService|geminiService|deepSeek|ollamaService|initializeAutonomousAgent|autonomousAgent|inboxWatcher|calendarWatcher/
    );
  });
});

// ── 2. Refusal outside ACCEPTANCE ─────────────────────────────────────────────

describe('2b-3B0-N3A — the fixture refuses outside ACCEPTANCE', () => {
  for (const state of ['NORMAL', 'UNRESOLVED', 'FAILED']) {
    it(`renders the refusal branch and seeds nothing in ${state}`, async () => {
      mode.state = state;
      await mountFixture();
      const el = document.querySelector('[data-acceptance-fixture]') as HTMLElement;
      expect(el?.getAttribute('data-acceptance-fixture')).toBe('refused');
      // No ResultPanel: no Export button, no save menu.
      expect(
        [...document.querySelectorAll('button')].some((b) =>
          (b.textContent ?? '').trim().startsWith('Export')
        )
      ).toBe(false);
      // The synthetic result was NOT seeded and nothing was generated.
      expect(useNotebookResultStore.getState().result).toBeNull();
      expect(generateCalls()).toHaveLength(0);
      expect(executeSpy).not.toHaveBeenCalled();
    });
  }
});

// ── 3. ACCEPTANCE: synthetic seed, no automatic generation ────────────────────

describe('2b-3B0-N3A — the fixture in ACCEPTANCE', () => {
  it('seeds deterministic synthetic data and renders the REAL ResultPanel', async () => {
    await mountFixture();
    const el = document.querySelector('[data-acceptance-fixture]') as HTMLElement;
    expect(el?.getAttribute('data-acceptance-fixture')).toBe('active');
    expect(document.querySelector('[data-acceptance-indicator="native-document-save"]')).toBeTruthy();

    const result = useNotebookResultStore.getState().result;
    expect(result?.title).toBe(ACCEPTANCE_FIXTURE_TITLE);
    expect(result?.content).toBe(ACCEPTANCE_FIXTURE_CONTENT);

    // The real ResultPanel's "Save as file" affordance is present (knowledgeBaseId
    // is required for the export dropdown to render).
    expect(
      [...document.querySelectorAll('button')].some((b) =>
        (b.textContent ?? '').trim().startsWith('Export')
      )
    ).toBe(true);
    expect(ACCEPTANCE_FIXTURE_KB_ID).toBe('acceptance-fixture-kb');
  });

  it('performs NO automatic document generation on mount', async () => {
    await mountFixture();
    expect(executeSpy).not.toHaveBeenCalled();
    expect(generateCalls()).toHaveLength(0);
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it('contacts no provider/model channel', async () => {
    await mountFixture();
    const providerish = calls.filter((c) =>
      /(^|[:_])(ai|chat|stream|openrouter|gemini|deepseek|ollama|llama|vision)/i.test(c.command)
    );
    expect(providerish).toHaveLength(0);
  });
});

// ── 4. The real click path, cancel, success, one-shot ─────────────────────────

describe('2b-3B0-N3A — the fixture click reaches the real bounded save path', () => {
  it('an operator click reaches the native transport with the nested `data` contract', async () => {
    await mountFixture();
    await clickSaveAsFile('Markdown');

    const [call, ctx] = executeSpy.mock.calls.at(-1)! as any[];
    expect(call.name).toBe('generate_document');
    expect(call.args).toMatchObject({
      title: ACCEPTANCE_FIXTURE_TITLE,
      content: ACCEPTANCE_FIXTURE_CONTENT,
      format: 'md',
    });

    // The genuine one-shot, tool-scoped click authority is preserved.
    const auth = __authorityStateOf((ctx as any).mutationAuthority)!;
    expect(auth.origin).toBe('scaffold');
    expect(auth.tools).toEqual(['generate_document']);
    expect(auth.oneShot).toBe(true);

    // The nested Rust `data` wrapper is the production contract.
    const gen = generateCalls();
    expect(gen).toHaveLength(1);
    expect(gen[0].args?.data).toMatchObject({
      title: ACCEPTANCE_FIXTURE_TITLE,
      extension: 'md',
      base64Content: 'AAAA',
    });
    expect(gen[0].args?.data?.base64Content).toBeTruthy();

    // Genuine applied evidence.
    const outcome = await (executeSpy.mock.results.at(-1)!.value as Promise<any>);
    expect(outcome.metadata?.notApplied).toBeUndefined();
    expect(outcome.content).toContain('Saved');
    expect(toastSuccess).toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it('a cancelled Save dialog is NOT APPLIED (structured, and never a success)', async () => {
    generateResult = { success: false, cancelled: true };
    await mountFixture();
    await clickSaveAsFile('Markdown');

    const outcome = await (executeSpy.mock.results.at(-1)!.value as Promise<any>);
    expect(outcome.metadata?.cancelled).toBe(true);
    expect(outcome.metadata?.notApplied).toBe(true);
    expect(outcome.metadata?.outcomeStatus).toBe('cancelled');
    expect(toastSuccess).not.toHaveBeenCalled();
    // Cancel is not an error either — nothing is claimed at all.
    expect(toastError).not.toHaveBeenCalled();
  });

  it('the click authority cannot be replayed for a second write', async () => {
    await mountFixture();
    await clickSaveAsFile('Markdown');
    const [call, ctx] = executeSpy.mock.calls.at(-1)! as any[];
    const before = generateCalls().length;

    const { toolExecutor } = await import('../lib/toolExecutor');
    const second = await toolExecutor.execute(
      { name: 'generate_document', args: call.args } as any,
      ctx as any
    );
    expect(second.metadata?.notApplied).toBe(true);
    expect(second.metadata?.mutationAuthority).toBe('REPLAY');
    expect(generateCalls().length).toBe(before);
  });

  it('an acceptance destination refusal is an error outcome, never a cancellation or a success', async () => {
    // N3B-1 — a Rust acceptance-confinement refusal travels as a rejected invoke
    // (the existing error shape). It must read as an error: not cancelled, not
    // applied, and never a success. This is the destination-refusal contract for
    // the new acceptance-only save path (section 7): a denied write must not be
    // silently converted to a user cancellation.
    generateError = new Error(
      'Failed to save file: acceptance save destination must be a file DIRECTLY inside the validated acceptance root'
    );
    await mountFixture();
    await clickSaveAsFile('Markdown');

    const outcome = await (executeSpy.mock.results.at(-1)!.value as Promise<any>);
    expect(outcome.content).toMatch(/^Error generating the document/);
    expect(outcome.content).toMatch(/acceptance root/);
    expect(outcome.metadata?.cancelled).not.toBe(true);
    expect(wasApplied(outcome.content, outcome.metadata)).toBe(false);
    const normalized = outcomeFromToolResult('generate_document', outcome);
    expect(normalized.status).not.toBe('success');
    expect(normalized.status).not.toBe('cancelled');
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});

// ── 5. N3B-2B2C readability — theme tokens, never forced dark colors ──────────
//
// Root cause: the ACCEPTANCE branch renders BEFORE `ThemeProvider` mounts, so
// the document is at its `:root` (light) palette while the REAL ResultPanel
// styles itself with theme tokens. The fixture previously forced a dark
// `#0f172a` frame with a light `#e2e8f0` inherited color, so the panel's
// `text-foreground` (dark, in the light palette) sat on a dark frame —
// dark-on-dark text. The fixture now uses the SAME tokens as the panel.
//
// This asserts the SOURCE/style contract. It is NOT a real GUI visual check:
// computed contrast can only be confirmed in the built WebView2 app.

describe('N3B-2B2C — the fixture is theme-token based (readable in light and dark)', () => {
  const fixtureSrc = () =>
    readFileSync(
      join(RENDERER, 'components/acceptance/NativeDocumentAcceptanceFixture.tsx'),
      'utf8'
    );

  it('uses application theme tokens, not forced contrasting wrapper colors', () => {
    const s = fixtureSrc();
    expect(s).toContain('hsl(var(--background))');
    expect(s).toContain('hsl(var(--foreground))');
    // The forced dark literals that produced dark-on-dark text must be gone.
    for (const hex of ['#0f172a', '#e2e8f0', '#1e293b', '#f59e0b', '#fbbf24']) {
      expect(s.toLowerCase()).not.toContain(hex);
    }
  });

  it('the active frame carries a theme-token background/color, not a hex', async () => {
    await mountFixture();
    const el = document.querySelector('[data-acceptance-fixture="active"]') as HTMLElement;
    expect(el, 'active fixture frame').toBeTruthy();
    const styleAttr = el.getAttribute('style') ?? '';
    expect(styleAttr).toContain('--background');
    expect(styleAttr).toContain('--foreground');
    // Content and safety gating are unchanged by the readability fix.
    const result = useNotebookResultStore.getState().result;
    expect(result?.title).toBe(ACCEPTANCE_FIXTURE_TITLE);
    expect(result?.content).toBe(ACCEPTANCE_FIXTURE_CONTENT);
    expect(document.querySelector('[data-acceptance-indicator="native-document-save"]')).toBeTruthy();
  });
});
