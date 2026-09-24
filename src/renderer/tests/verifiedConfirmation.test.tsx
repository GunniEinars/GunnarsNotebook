/**
 * Phase 0D — verified confirmations are app-generated, and unforgeable.
 *
 * A genuine application-confirmed action and a model writing "done" must LOOK
 * different, and a model must not be able to produce the verified styling.
 * The mechanism is structural: the line is CONSTRUCTED from a tool result that
 * passed `wasApplied()` and travels on `AgentResponse.metadata`, which a model
 * cannot write to. `data-verified` exists only on the component that renders
 * that channel.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildVerifiedConfirmation } from '../lib/atlasRuntime/verifiedConfirmation';
import { VerifiedConfirmations, ClaimCorrection } from '../components/ai/VerifiedConfirmations';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function mount(element: any) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(element);
  });
  return host;
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe('what earns a verified line', () => {
  it('an applied create', () => {
    const c = buildVerifiedConfirmation('create_task', { title: 'Steypuvinna' }, 'Task "Steypuvinna" created due 30.11.2026.');
    expect(c).not.toBeNull();
    expect(c!.text).toBe('✓ Task created — Steypuvinna');
  });

  it('an applied register update, with the detail read back from the result', () => {
    const c = buildVerifiedConfirmation('update_rfi', { status: 'answered' }, 'Updated RFI-004 "Frágangur á þakkanti" — status answered.');
    expect(c!.text).toBe('✓ RFI updated — Frágangur á þakkanti');
  });

  it('a refusal earns NOTHING — its own message already says nothing changed', () => {
    const c = buildVerifiedConfirmation(
      'update_rfi',
      { status: 'answered' },
      '"Ítrekun" matches 2 RFIs. Nothing was changed.',
      { notApplied: true }
    );
    expect(c).toBeNull();
  });

  it('a read earns nothing', () => {
    expect(buildVerifiedConfirmation('list_rfis', {}, 'Found 33 RFI(s)')).toBeNull();
    expect(buildVerifiedConfirmation('search_knowledge_base', {}, 'Results: …')).toBeNull();
  });

  it('show_result is output, not a change', () => {
    expect(buildVerifiedConfirmation('show_result', {}, '<RESULT>…</RESULT>')).toBeNull();
  });

  it('the label comes from the TOOL, never from the answer text', () => {
    // The result text here claims something else entirely; the label is still
    // derived from the tool that actually ran.
    const c = buildVerifiedConfirmation('create_note', {}, 'Note "Fundargerð" saved.');
    expect(c!.text.startsWith('✓ Note created')).toBe(true);
  });
});

describe('the styling is unforgeable', () => {
  it('renders nothing without the metadata channel', () => {
    const el = mount(createElement(VerifiedConfirmations, { confirmations: undefined }));
    expect(el.querySelector('[data-verified]')).toBeNull();
  });

  it('renders nothing for an empty channel', () => {
    const el = mount(createElement(VerifiedConfirmations, { confirmations: [] }));
    expect(el.querySelector('[data-verified]')).toBeNull();
  });

  it('renders the app-generated line with data-verified', () => {
    const el = mount(
      createElement(VerifiedConfirmations, {
        confirmations: [{ tool: 'create_task', text: '✓ Task created — X', at: 1 }],
      })
    );
    expect(el.querySelector('[data-testid="atlas-verified-confirmations"]')).toBeTruthy();
    const row = el.querySelector('[data-verified="true"]');
    expect(row?.getAttribute('data-tool')).toBe('create_task');
    expect(row?.textContent).toContain('✓ Task created — X');
  });

  it('a correction renders as its own card', () => {
    const el = mount(createElement(ClaimCorrection, { content: '⚠️ Correction: nothing changed.' }));
    expect(el.querySelector('[data-testid="atlas-claim-correction"]')).toBeTruthy();
  });

  it('`data-verified` exists in exactly ONE component, and it reads the response metadata', () => {
    const src = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'components', 'ai', 'VerifiedConfirmations.tsx'),
      'utf8'
    );
    expect(src).toContain('data-verified');

    // Every other chat surface reaches styling only through this component.
    for (const file of ['ChatInterface.tsx', 'EnhancedChatPanel.tsx']) {
      const chat = readFileSync(
        join(
          process.cwd(),
          'src',
          'renderer',
          'components',
          file.includes('ChatInterface') ? 'ai' : 'notebook',
          file
        ),
        'utf8'
      );
      expect(chat).toContain('<VerifiedConfirmations confirmations={message.metadata?.verifiedConfirmations} />');
      // The attribute itself must not be written anywhere else — a comment may
      // name it; a JSX attribute may not.
      expect(chat).not.toContain('data-verified=');
    }
  });
});
