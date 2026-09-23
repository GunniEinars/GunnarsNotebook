/**
 * "Skoða heimild" — from an Atlas answer to the message it rests on.
 *
 * The provenance experience ends in the conversation: a reply that cites a
 * recorded communication must be checkable in one click, opening the SAME
 * `CommunicationDetailDialog` the proposal cards and the communications panel
 * open. Anything less ("the source exists elsewhere in the app") leaves the user
 * hunting, which is the gap this pins.
 *
 * The component is driven for real in jsdom: a chat bubble's text is scanned for
 * the `[id:…]` contract every answer carries, the ONE ledger is asked whether
 * each id is a communication, and the click is followed into the dialog.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';

import '../i18n';

const ledger = vi.hoisted(() => ({
  rows: new Map<string, any>(),
  gets: [] as string[],
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (command: string, args: any) => {
      if (command === 'communication_get') {
        ledger.gets.push(String(args?.id));
        return ledger.rows.get(String(args?.id)) ?? null;
      }
      if (command === 'project:list') return [];
      return null;
    },
    listen: async () => () => {},
  },
}));

import { AtlasSourceLinks, extractReferencedIds, __resetSourceLinkCache } from '../components/ai/AtlasSourceLinks';

const COMM_ID = '11111111-2222-4333-8444-555555555555';
const OTHER_ID = '99999999-8888-4777-8666-555555555555';

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('chat sources', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    __resetSourceLinkCache();
    ledger.rows.clear();
    ledger.gets.length = 0;
    ledger.rows.set(COMM_ID, {
      id: COMM_ID,
      provider: 'outlook',
      externalId: 'ENTRY-1',
      threadId: '',
      kind: 'email',
      subject: 'RE: RFI-031 — Frárennsli',
      bodyText: 'Við skoðuðum frárennslið.',
      timestamp: Date.UTC(2026, 8, 21, 10, 14),
      endTimestamp: null,
      senderName: 'Arkís ehf',
      senderEmail: 'arkis@arkis.is',
      participants: '[]',
      projectId: null,
      associationState: 'unresolved',
      associationEvidence: '',
      associationSource: '',
      associationCandidates: '[]',
      analysisState: 'pending',
      analysisVersion: '',
      analysisJson: '',
      analysisError: '',
      dismissed: false,
      rawMetadata: '{}',
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it('extracts only the id contract, deduped and bounded', () => {
    expect(extractReferencedIds(`see [id:${COMM_ID}] and [id:${COMM_ID}]`)).toEqual([COMM_ID]);
    expect(extractReferencedIds('no ids here at all')).toEqual([]);
    // A non-UUID handle is not looked up: the ledger is asked about real ids.
    expect(extractReferencedIds('[id:task_olgerdin_008]')).toEqual([]);
    const many = Array.from({ length: 9 }, (_, i) => `[id:${String(i).repeat(8)}-1111-4111-8111-111111111111]`).join(' ');
    expect(extractReferencedIds(many)).toHaveLength(5);
  });

  it('renders a source chip for a cited communication and opens the EXISTING dialog on click', async () => {
    await act(async () => {
      root.render(createElement(AtlasSourceLinks, { content: `Atlas read it as answered. [id:${COMM_ID}]` }));
    });
    await flush();

    const links = document.querySelectorAll('[data-testid="atlas-source-link"]');
    expect(links).toHaveLength(1);
    // The label is the subject, never the raw id.
    expect(links[0].textContent).toContain('RE: RFI-031 — Frárennsli');
    expect(links[0].textContent).not.toContain(COMM_ID);

    // Clicking opens the shared evidence dialog for exactly that message.
    await act(async () => {
      (links[0] as HTMLButtonElement).click();
    });
    await flush();
    await flush();
    const dialog = document.querySelector('[data-testid="communication-detail"]');
    expect(dialog).toBeTruthy();
    expect(dialog!.textContent).toContain('RE: RFI-031 — Frárennsli');
    expect(dialog!.textContent).toContain('Við skoðuðum frárennslið.');
  });

  it('renders nothing when the ids do not belong to communications', async () => {
    await act(async () => {
      root.render(createElement(AtlasSourceLinks, { content: `Created a task. [id:${OTHER_ID}]` }));
    });
    await flush();
    expect(document.querySelector('[data-testid="atlas-source-links"]')).toBeNull();
    // It did ask — the id is not rejected by shape, it is resolved.
    expect(ledger.gets).toContain(OTHER_ID);
  });

  it('asks the ledger once per id for the session, however often the bubble re-renders', async () => {
    const content = `Done. [id:${COMM_ID}]`;
    await act(async () => {
      root.render(createElement(AtlasSourceLinks, { content }));
    });
    await flush();
    await act(async () => {
      root.render(createElement(AtlasSourceLinks, { content }));
    });
    await flush();
    expect(ledger.gets.filter((id) => id === COMM_ID)).toHaveLength(1);
  });
});
