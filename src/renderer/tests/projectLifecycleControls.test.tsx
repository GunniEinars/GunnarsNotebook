/**
 * The lifecycle controls must survive their own menu closing.
 *
 * The reported bug: Lífsferill → "Frysta verkefni" (or "Loka verkefni") showed
 * the state change for a moment and then it was gone. Measured in the built
 * app, the confirmation dialog mounted at +60 ms and unmounted at +235 ms, and
 * `project_lifecycle_set` was never called: the dialog was rendered INSIDE
 * `DropdownMenuContent`, and selecting a Radix menu item closes the menu, which
 * unmounts its content. Every gate stayed green because the native smoke drove
 * the transition through `invoke()` and never touched the menu.
 *
 * These tests drive the real components the way a user does — open the menu,
 * pick the item, confirm — and assert the canonical outcome:
 *   1. the dialog is still there after the menu has closed,
 *   2. confirming calls the ONE writer with the right state and audit note,
 *   3. a click inside the dialog does not reach the card's own onClick
 *      (React events bubble through the component tree, not the DOM),
 *   4. a write whose returned row does not hold the target is reported as a
 *      failure and never as a success,
 * plus a SHAPE guard: no dialog is ever mounted inside menu/popover content
 * anywhere in the renderer — the class, not just this instance.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const setLifecycle = vi.fn();
vi.mock('../lib/ipc', () => ({
  ipc: { project: { setLifecycle: (...args: unknown[]) => setLifecycle(...args) } },
}));
vi.mock('../lib/toolExecutor', () => ({ emitDataChanged: vi.fn() }));

import '../i18n';
import { ToastProvider } from '../components/ui/toast';
import { ProjectCard } from '../components/project/ProjectCard';
import type { Project } from '@/shared/types';

const PROJECT = {
  id: 'p-1',
  name: 'Menningarhús í Skagafirði',
  description: '',
  type: 'construction',
  status: 'active',
  color: '#6366f1',
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  lifecycle: 'active',
  lifecycleChangedAt: null,
  lifecycleChangedBy: '',
  lifecycleNote: '',
} as unknown as Project;

async function flush(times = 3) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

function key(el: Element, k: string) {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
}

/** Open the card's overflow menu and pick an item by its visible label — keyboard, as a user can. */
async function pickFromCardMenu(label: RegExp) {
  const trigger = document.querySelector('button[aria-label]') as HTMLButtonElement;
  expect(trigger).toBeTruthy();
  await act(async () => {
    trigger.focus();
    key(trigger, 'Enter');
  });
  await flush();
  const item = [...document.querySelectorAll('[role="menuitem"]')].find((el) => label.test(el.textContent ?? ''));
  expect(item, `menu item ${label}`).toBeTruthy();
  await act(async () => {
    (item as HTMLElement).focus();
    key(item as HTMLElement, 'Enter');
  });
  // Long enough for the menu to close and unmount its content.
  await flush(5);
}

describe('project lifecycle controls — the dialog outlives its menu', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onCardClick = vi.fn();
  const onLifecycleChanged = vi.fn();

  beforeEach(() => {
    setLifecycle.mockReset();
    onCardClick.mockReset();
    onLifecycleChanged.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    // Radix portals render into <body>, outside the container.
    document.body.replaceChildren();
  });

  async function renderCard(project: Project = PROJECT) {
    await act(async () => {
      root.render(
        createElement(
          ToastProvider,
          null,
          createElement(ProjectCard, { project, onClick: onCardClick, onLifecycleChanged }),
        ),
      );
    });
    await flush();
  }

  it('Frysta verkefni: the dialog stays open, and confirming writes the canonical state once', async () => {
    setLifecycle.mockResolvedValue({ ...PROJECT, lifecycle: 'frozen', lifecycleChangedBy: 'ui', lifecycleNote: 'Bið', lifecycleChangedAt: 1 });
    await renderCard();
    await pickFromCardMenu(/Frysta verkefni|Freeze project/);

    // 1. The defect: the menu has closed, the dialog must still be here.
    expect(document.querySelector('[role="menuitem"]')).toBeNull();
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog, 'the confirmation dialog unmounted with the menu').toBeTruthy();

    // 2. Fill the audit note through the real input and confirm.
    const input = dialog!.querySelector('#lifecycle-note') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'Bið');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const confirm = [...dialog!.querySelectorAll('button')].find((b) => /Frysta verkefni|Freeze project/.test(b.textContent ?? ''));
    await act(async () => {
      confirm!.click();
    });
    await flush(5);

    expect(setLifecycle).toHaveBeenCalledTimes(1);
    expect(setLifecycle).toHaveBeenCalledWith('p-1', 'frozen', { changedBy: 'ui', note: 'Bið' });
    expect(onLifecycleChanged).toHaveBeenCalledTimes(1);
    expect(onLifecycleChanged.mock.calls[0][0].lifecycle).toBe('frozen');
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();

    // 3. Nothing inside the dialog reached the card's own navigation.
    expect(onCardClick).not.toHaveBeenCalled();
  });

  it('Loka verkefni from a frozen project closes it', async () => {
    const frozen = { ...PROJECT, lifecycle: 'frozen' } as Project;
    setLifecycle.mockResolvedValue({ ...frozen, lifecycle: 'closed' });
    await renderCard(frozen);
    await pickFromCardMenu(/Loka verkefni|Close project/);
    const dialog = document.querySelector('[role="alertdialog"]');
    expect(dialog).toBeTruthy();
    const confirm = [...dialog!.querySelectorAll('button')].find((b) => /Loka verkefni|Close project/.test(b.textContent ?? ''));
    await act(async () => confirm!.click());
    await flush(5);
    expect(setLifecycle).toHaveBeenCalledWith('p-1', 'closed', { changedBy: 'ui', note: '' });
    expect(onLifecycleChanged.mock.calls[0][0].lifecycle).toBe('closed');
  });

  it('a returned row that does not hold the target is a FAILURE, never a success', async () => {
    // The command answered, but with the state unchanged — read-back must catch it.
    setLifecycle.mockResolvedValue({ ...PROJECT, lifecycle: 'active' });
    await renderCard();
    await pickFromCardMenu(/Frysta verkefni|Freeze project/);
    const dialog = document.querySelector('[role="alertdialog"]');
    const confirm = [...dialog!.querySelectorAll('button')].find((b) => /Frysta verkefni|Freeze project/.test(b.textContent ?? ''));
    await act(async () => confirm!.click());
    await flush(5);
    expect(onLifecycleChanged).not.toHaveBeenCalled();
    // The dialog stays so the user can retry or cancel, and the failure is said.
    expect(document.querySelector('[role="alertdialog"]')).toBeTruthy();
    expect(document.body.textContent).toMatch(/Ekki tókst að breyta lífsferli|Could not change the project lifecycle/);
  });

  it('a rejected command is reported and changes nothing', async () => {
    setLifecycle.mockRejectedValue(new Error('Project not found'));
    await renderCard();
    await pickFromCardMenu(/Frysta verkefni|Freeze project/);
    const dialog = document.querySelector('[role="alertdialog"]');
    const confirm = [...dialog!.querySelectorAll('button')].find((b) => /Frysta verkefni|Freeze project/.test(b.textContent ?? ''));
    await act(async () => confirm!.click());
    await flush(5);
    expect(onLifecycleChanged).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Project not found');
  });
});

describe('SHAPE: no dialog is mounted inside menu or popover content', () => {
  const RENDERER = join(__dirname, '..');
  const files: string[] = [];
  (function walk(dir: string) {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (!/node_modules|[\\/]tests$/.test(p)) walk(p);
      } else if (p.endsWith('.tsx')) {
        files.push(p);
      }
    }
  })(RENDERER);
  const source = new Map(files.map((f) => [f, readFileSync(f, 'utf8')]));
  const CONTENT = /<(DropdownMenuContent|DropdownMenuSubContent|ContextMenuContent|PopoverContent|MenubarContent)\b/g;
  const DIALOG_TAG = /<[A-Z][A-Za-z0-9]*(Dialog|Sheet|Drawer)\b/;

  /** Every component rendered inside a closable content, with where. */
  const inside: Array<{ file: string; tag: string; block: string }> = [];
  for (const [file, s] of source) {
    let m: RegExpExecArray | null;
    CONTENT.lastIndex = 0;
    while ((m = CONTENT.exec(s))) {
      const end = s.indexOf(`</${m[1]}>`, m.index);
      if (end > 0) inside.push({ file, tag: m[1], block: s.slice(m.index, end) });
    }
  }

  it('finds the menu content blocks it is guarding (not vacuous)', () => {
    expect(inside.length).toBeGreaterThan(5);
    expect(inside.some((b) => b.block.includes('ProjectLifecycleMenuItems'))).toBe(true);
  });

  it('no <…Dialog>/<…Sheet> is written directly inside menu content', () => {
    const offenders = inside
      .filter((b) => DIALOG_TAG.test(b.block))
      .map((b) => `${b.file.replace(RENDERER, '')}: ${b.tag} contains ${b.block.match(DIALOG_TAG)![0]}`);
    expect(offenders).toEqual([]);
  });

  /** Where `name` is defined, as seen from `file`: the same file, or what it imports it from. */
  function definitionOf(name: string, file: string): string | null {
    const s = source.get(file) ?? '';
    if (new RegExp(`(?:function|const)\\s+${name}\\b`).test(s)) return file;
    const imp = [...s.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"]([^'"]+)['"]/g)].find(([, names]) =>
      names.split(',').some((n) => n.trim().split(/\s+as\s+/).pop() === name),
    );
    if (!imp) return null;
    const spec = imp[2];
    const base = spec.startsWith('@/') ? join(RENDERER, '..', spec.slice(2)) : spec.startsWith('.') ? join(file, '..', spec) : null;
    if (!base) return null;
    for (const cand of [`${base}.tsx`, `${base}.ts`, join(base, 'index.tsx'), join(base, 'index.ts')]) {
      if (source.has(cand)) return cand;
    }
    return null;
  }

  it('no component rendered inside menu content renders a dialog itself', () => {
    const offenders: string[] = [];
    for (const { file, block } of inside) {
      for (const [, name] of block.matchAll(/<([A-Z][A-Za-z0-9]*)\b/g)) {
        const defFile = definitionOf(name, file);
        if (!defFile) continue;
        const s = source.get(defFile)!;
        const at = s.search(new RegExp(`(?:function|const)\\s+${name}\\b`));
        // The component's own body up to the next top-level export.
        const next = s.indexOf('\nexport ', at + 1);
        const body = s.slice(at, next > 0 ? next : undefined);
        if (DIALOG_TAG.test(body)) {
          offenders.push(`${name} (${defFile.replace(RENDERER, '')}) is rendered inside menu content in ${file.replace(RENDERER, '')} and mounts a dialog`);
        }
      }
    }
    expect([...new Set(offenders)]).toEqual([]);
  });
});
