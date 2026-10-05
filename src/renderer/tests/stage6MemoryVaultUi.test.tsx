/**
 * STAGE 6 — PHASE 4: MEMORYVAULT UI BEHAVIOUR.
 *
 * The Phase-4 acceptance so far proved the SEAM (`createMemoryVaultEntry`) and
 * the source guards. This file drives the actual `MemoryVault.tsx` component so
 * the UI guarantees are proved by execution rather than by reading the source:
 *
 *   A. the legacy section is visibly marked "Legacy — read only";
 *   B. a legacy card exposes no edit/delete controls;
 *   C. a project-scope draft with no project cannot be saved;
 *   D. an explicit project selection is visible and is the scope sent on save;
 *   E. an explicit global selection never inherits the current project;
 *   F. changing the outer project selection does not silently retarget the
 *      project represented inside the already-open form.
 *
 * The mock is deliberately the repository boundary: the REAL `memoryVault`
 * seam runs, so scope resolution is exercised, and `createManualAssertion`
 * records the resolved input that would reach Rust.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => {
  const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
  const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';
  const PROJECTS = [
    { id: PROJECT_A, name: 'Menningarhús' },
    { id: PROJECT_B, name: 'Ölgerðin' },
  ];
  const LEGACY = [
    {
      id: 'legacy-1',
      title: 'Fyrri ákvörðun',
      content: 'Model-generated legacy prose.',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      metadata: {
        type: 'atlas_memory',
        source: 'atlas',
        category: 'decision',
        tags: ['p1'],
        confidence: 0.7,
        accessCount: 0,
        lastAccessed: 1,
      },
    },
  ];
  const DURABLE = [
    {
      id: 'asm-1',
      scope: 'global',
      projectId: null,
      content: 'Alltaf skal senda í tvíriti.',
      origin: 'user_manual',
      sourceClass: 'unknown',
      evidenceBasis: 'reported_information',
      epistemic: 'unknown',
      currentness: 'unknown',
      status: 'active',
      replacesId: null,
      dedupeKey: 'manual|global',
      originSourceType: null,
      originSourceId: null,
      originSourceRevision: null,
      originExcerpt: null,
      promotedAt: 1_700_000_000_000,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    },
  ];

  const createManualAssertion = vi.fn(async (input: any) => ({
    ok: true,
    assertion: {
      id: 'asm-new',
      scope: input.scope,
      projectId: input.projectId ?? null,
      content: input.content,
      origin: 'user_manual',
      sourceClass: 'unknown',
      evidenceBasis: 'reported_information',
      epistemic: 'unknown',
      currentness: 'unknown',
      status: 'active',
      replacesId: null,
      dedupeKey: 'manual|new',
      originSourceType: null,
      originSourceId: null,
      originSourceRevision: null,
      originExcerpt: null,
      promotedAt: 2,
      createdAt: 2,
      updatedAt: 2,
    },
  }));

  return { PROJECT_A, PROJECT_B, PROJECTS, LEGACY, DURABLE, createManualAssertion };
});

vi.mock('../lib/atlasMemory', () => ({
  listAllMemories: async () => h.LEGACY,
}));

vi.mock('../lib/assertions/repository', () => ({
  listAssertions: vi.fn(async () => h.DURABLE),
  retractAssertion: vi.fn(async () => ({ ok: true })),
  createManualAssertion: (input: unknown) => h.createManualAssertion(input),
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string) => (command === 'project:list' ? h.PROJECTS : null),
    listen: async () => () => {},
  },
}));

import '../i18n';
import { ToastProvider } from '../components/ui/toast';
import MemoryVault from '../pages/MemoryVault';

async function flush(times = 6) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

function dialogEl(): HTMLElement {
  const el = document.querySelector('[role="dialog"]');
  expect(el, 'add dialog is open').toBeTruthy();
  return el as HTMLElement;
}

function comboBoxes(root: ParentNode): HTMLButtonElement[] {
  return [...root.querySelectorAll('button[role="combobox"]')] as HTMLButtonElement[];
}

function pageComboBoxes(): HTMLButtonElement[] {
  return comboBoxes(document).filter((b) => !b.closest('[role="dialog"]'));
}

function buttonByText(root: ParentNode, re: RegExp): HTMLButtonElement | undefined {
  return [...root.querySelectorAll('button')].find((b) => re.test(b.textContent ?? '')) as
    | HTMLButtonElement
    | undefined;
}

/** Drive a Radix Select without pointer events: open the trigger, Enter an option. */
async function choose(trigger: HTMLButtonElement, optionRe: RegExp, moveFocus = true) {
  await act(async () => {
    if (moveFocus) trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  await flush();
  const option = [...document.querySelectorAll('[role="option"]')].find((o) =>
    optionRe.test((o.textContent ?? '').trim()),
  );
  expect(option, `option matching ${optionRe}`).toBeTruthy();
  await act(async () => {
    if (moveFocus) (option as HTMLElement).focus();
    option!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  await flush();
}

function typeInto(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

async function openAddDialog(): Promise<HTMLElement> {
  const add = [...document.querySelectorAll('button')].find((b) =>
    /Add Memory|Bæta við minni/.test(b.textContent ?? ''),
  );
  expect(add, 'Add Memory button').toBeTruthy();
  await act(async () => {
    add!.click();
  });
  await flush();
  return dialogEl();
}

async function save(dialog: HTMLElement) {
  const btn = buttonByText(dialog, /Save Memory|Vista minni/);
  expect(btn, 'Save Memory button').toBeTruthy();
  await act(async () => {
    btn!.click();
  });
  await flush();
}

describe('MemoryVault UI — Phase 4 durable assertions and read-only legacy', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    h.createManualAssertion.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    // Radix portals (dialogs, selects) render into <body>, outside the container.
    document.body.replaceChildren();
  });

  async function renderPage() {
    await act(async () => {
      root.render(createElement(ToastProvider, null, createElement(MemoryVault)));
    });
    await flush();
  }

  it('A. the legacy section is visibly marked read-only', async () => {
    await renderPage();
    expect(document.body.textContent).toMatch(/Legacy — read only|Eldra — aðeins lesið/);
    expect(document.body.textContent).toContain('Fyrri ákvörðun');
  });

  it('B. a legacy card exposes no edit/delete controls (durable cards still do)', async () => {
    await renderPage();

    const title = [...document.querySelectorAll('h3')].find((el) => /Fyrri ákvörðun/.test(el.textContent ?? ''));
    expect(title, 'legacy card title').toBeTruthy();
    const legacyCard = title!.closest('.rounded-xl') as HTMLElement;
    expect(legacyCard).toBeTruthy();

    // The defect this guards: the old MemoryVault mounted edit/delete on every
    // card. Phase 4 removed those actions for legacy rows entirely.
    const legacyButtons = [...legacyCard.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());
    expect(legacyButtons).toEqual([]);
    expect(legacyCard.textContent).not.toMatch(/Retract|Edit|Delete|Draga til baka|Breyta|Eyða/i);

    // Positive control: the durable (assertion) card DOES expose Retract, so the
    // absence above is a real property of the legacy card, not a dead query.
    expect(document.body.textContent).toMatch(/Alltaf skal senda í tvíriti\./);
    expect(buttonByText(document, /Retract|Draga til baka/)).toBeTruthy();
  });

  it('C. a project-scope draft with no project cannot be saved', async () => {
    await renderPage();
    const dialog = await openAddDialog();

    // Switch the dialog to project scope, then clear the project to the sentinel.
    const scopeSelect = comboBoxes(dialog)[0];
    await choose(scopeSelect, /^Project$|^Verkefni$/);
    const projectSelect = comboBoxes(dialog)[1];
    expect(projectSelect, 'project select appears for project scope').toBeTruthy();
    await choose(projectSelect, /Project \(optional\)|Verkefni \(valfrjálst\)/);

    const textarea = dialog.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      typeInto(textarea, 'Óljóst minni.');
    });
    await flush();

    const saveBtn = buttonByText(dialog, /Save Memory|Vista minni/)!;
    expect(saveBtn.disabled).toBe(true);
  });

  it('D. an explicit project selection is visible and is the scope sent on save', async () => {
    await renderPage();
    const dialog = await openAddDialog();

    const scopeSelect = comboBoxes(dialog)[0];
    await choose(scopeSelect, /^Project$|^Verkefni$/);

    const projectSelect = comboBoxes(dialog)[1];
    // The page defaults the project to the first project; it is visible.
    expect(projectSelect.textContent).toMatch(/Menningarhús/);
    // Select a DIFFERENT project explicitly.
    await choose(projectSelect, /Ölgerðin/);
    expect(comboBoxes(dialog)[1].textContent).toMatch(/Ölgerðin/);

    const textarea = dialog.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      typeInto(textarea, 'Verkefnissértækt minni.');
    });
    await flush();
    await save(dialog);

    expect(h.createManualAssertion).toHaveBeenCalledTimes(1);
    expect(h.createManualAssertion.mock.calls[0][0]).toMatchObject({
      content: 'Verkefnissértækt minni.',
      scope: 'project',
      projectId: h.PROJECT_B,
    });
  });

  it('E. an explicit global selection never inherits the current project', async () => {
    await renderPage();
    const dialog = await openAddDialog();

    // The page already has a current project (the first one); the dialog's
    // default scope is global, so the resolved assertion must carry no project.
    const textarea = dialog.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      typeInto(textarea, 'Almennt minni.');
    });
    await flush();
    await save(dialog);

    expect(h.createManualAssertion).toHaveBeenCalledTimes(1);
    const input = h.createManualAssertion.mock.calls[0][0] as { scope: string; projectId: string | null };
    expect(input.scope).toBe('global');
    expect(input.projectId).toBeNull();
  });

  it('F. an outer project change cannot silently retarget the open form', async () => {
    await renderPage();

    // Put the page in project scope so the outer project filter is explicit.
    const outerScope = pageComboBoxes()[0];
    expect(outerScope, 'page scope filter').toBeTruthy();
    await choose(outerScope, /^Project$|^Verkefni$/);

    const dialog = await openAddDialog();
    // The open form snapshotted project A.
    expect(comboBoxes(dialog)[1].textContent).toMatch(/Menningarhús/);

    // Change the OUTER project selection while the form is open. No focus is
    // moved, so this cannot rely on the dialog's focus trap and models a
    // programmatic/backing change rather than a user click-through.
    const outerProject = pageComboBoxes().find((b) => !b.closest('[role="dialog"]') && b.textContent?.match(/Menningarhús|Ölgerðin/));
    expect(outerProject, 'page project filter').toBeTruthy();
    await choose(outerProject as HTMLButtonElement, /Ölgerðin/, false);

    // The form still represents project A.
    expect(dialogEl().isConnected).toBe(true);
    expect(comboBoxes(dialog)[1].textContent).toMatch(/Menningarhús/);

    const textarea = dialog.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      typeInto(textarea, 'Byggt á fyrra vali.');
    });
    await flush();
    await save(dialog);

    expect(h.createManualAssertion).toHaveBeenCalledTimes(1);
    expect(h.createManualAssertion.mock.calls[0][0]).toMatchObject({
      scope: 'project',
      projectId: h.PROJECT_A,
    });
  });
});
