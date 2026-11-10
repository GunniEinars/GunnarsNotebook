/**
 * The Paste → draft → review → save flow through the REAL dialog.
 *
 * The unit suite proves the pure rules. This drives the actual component the way
 * a user does — choose "Analyze", paste, analyze, then Save — and asserts the two
 * things the 6 October failure turned on:
 *
 *   1. The selected Calendar meeting's identity (date, title, project, and the
 *      stable occurrence key) survives the model's reply and reaches the SAVED
 *      record — even when the reply names a different date/project/title.
 *   2. A malformed model reply shows a visible retry and creates NOTHING, rather
 *      than silently opening an empty form.
 *
 * No provider is called: the cloud service is a mock that returns a scripted
 * reply, so this is deterministic (guard 15.1 in AGENTS.md).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// ── controllable cloud seam ───────────────────────────────────────────────────
const cloud = {
  reply: '' as string | ((prompt: string) => string | Promise<string>),
  finishReason: undefined as undefined | string | ((prompt: string) => string | undefined),
  prompts: [] as string[],
  calls: 0,
};
const ipcMock = {
  create: vi.fn(async () => ({ id: 'mm-1' })),
  update: vi.fn(async () => ({ id: 'mm-1' })),
  delete: vi.fn(async () => 1),
  list: vi.fn(async () => []),
};

vi.mock('../lib/cloudProviderFactory', () => {
  const service = {
    isConfigured: () => true,
    getProviderName: () => 'fake',
    getModel: () => 'fake',
    chat: async (prompt: string) => {
      cloud.calls += 1;
      cloud.prompts.push(prompt);
      const raw = typeof cloud.reply === 'function' ? await cloud.reply(prompt) : cloud.reply;
      const fr = typeof cloud.finishReason === 'function' ? cloud.finishReason(prompt) : cloud.finishReason;
      return {
        response: raw,
        model: 'fake',
        ...(fr ? { finishReason: fr } : {}),
      };
    },
    streamChat: async function* () { /* unused */ },
  };
  return {
    getCloudService: () => service,
    getCloudServiceWithFallback: () => service,
    isAnyCloudConfigured: () => true,
    setCachedCloudProvider: () => {},
    initCloudServicesFromDB: async () => {},
  };
});

vi.mock('../lib/aiRouting', () => ({ cloudEnabled: () => true }));

// P1-02: this suite drives the DIALOG contract, not the consent store (which
// has its own suite). Allow the cloud leg so the identity/grounding assertions
// still exercise the real component.
vi.mock('../lib/featureCloudConsent', () => ({
  authorizeFeatureCloudDispatch: async () => ({
    allowed: true,
    basis: 'operation-authorization',
    authorization: {
      grantId: 'test',
      scope: 'request',
      provider: 'openrouter',
      cloudProvider: 'openrouter',
      cloudModel: 'fake',
      projectId: null,
      recipients: [{ provider: 'openrouter', model: 'fake', endpoint: 'openrouter' }],
    },
    recipients: [{ provider: 'openrouter', model: 'fake', endpoint: 'openrouter' }],
  }),
  featureCloudService: () => ({
    chat: async (prompt: string) => {
      cloud.calls += 1;
      cloud.prompts.push(prompt);
      const raw = typeof cloud.reply === 'function' ? await cloud.reply(prompt) : cloud.reply;
      const fr =
        typeof cloud.finishReason === 'function'
          ? cloud.finishReason(prompt)
          : cloud.finishReason;
      return {
        response: raw,
        model: 'fake',
        ...(fr ? { finishReason: fr } : {}),
      };
    },
  }),
}));
vi.mock('../lib/models', () => ({ MODELS: { foreground: 'fake', vision: 'fake', ocr: 'fake', embedding: 'fake' } }));
vi.mock('../lib/ollamaService', () => ({ ollamaService: { executeChatRequest: async () => ({ content: '' }) } }));
vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: async () => null, listen: async () => () => {} },
}));
vi.mock('../lib/toolExecutor', () => ({ emitDataChanged: vi.fn() }));
vi.mock('../lib/ipc', () => ({
  ipc: {
    meetingMinutes: {
      create: (...a: any[]) => ipcMock.create(...a),
      update: (...a: any[]) => ipcMock.update(...a),
      delete: (...a: any[]) => ipcMock.delete(...a),
      list: (...a: any[]) => ipcMock.list(...a),
    },
  },
}));
vi.mock('../lib/exportUtils', () => ({ printHtmlReport: () => true }));

import '../i18n';
import { ToastProvider } from '../components/ui/toast';
import { MeetingMinutesDialog } from '../components/meetings/MeetingMinutesDialog';
import { newEmptyMeeting } from '../components/meetings/meetingMinutesTypes';

// ── helpers ───────────────────────────────────────────────────────────────────
async function flush(times = 4) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

const findButtonByText = (needle: string) =>
  [...document.body.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(needle)) as
    | HTMLButtonElement
    | undefined;

function setTextarea(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

const inputValues = () =>
  [...document.body.querySelectorAll('input')].map((i) => (i as HTMLInputElement).value);
const dateValue = () =>
  (document.body.querySelector('input[type="date"]') as HTMLInputElement | null)?.value ?? '';

const SOURCE = `Fundargerð 6. október 2026 — Hönnunarfundur
1. Burðarveggur: samþykkt að steypa.`;
const MODEL_REPLY_WRONG_IDENTITY = JSON.stringify({
  projectNo: '99999',
  projectName: 'Annað verkefni',
  meetingTitle: 'Fyrri fundur',
  date: '2026-09-29',
  items: [{ itemNo: '1', topic: 'Burðarveggur', content: 'Samþykkt að steypa.', actionBy: 'Jón', dateRequired: '2026-11-01' }],
  attendees: [{ name: 'Jón Jónsson', present: true }],
});

async function openAndAnalyze(root: Root, reply: typeof cloud.reply, finishReason?: typeof cloud.finishReason, source: string = SOURCE) {
  cloud.reply = reply;
  cloud.finishReason = finishReason;
  cloud.prompts = [];
  cloud.calls = 0;
  await act(async () => {
    root.render(
      createElement(
        ToastProvider,
        null,
        createElement(MeetingMinutesDialog as any, {
          open: true,
          onOpenChange: () => {},
          projectId: 'p1',
          projectName: 'Menningarhúsið í Skagafirði',
          projectNr: '24123',
          prefillEvent: { title: 'Hönnunarfundur', date: '2026-10-06' },
          sourceEventId: 'series-1#2026-10-06',
          onSaved: () => {},
        }),
      ),
    );
  });
  await flush();

  // choose → paste
  const pasteCard = findButtonByText('Analyze');
  expect(pasteCard, 'the paste option must be offered').toBeTruthy();
  await act(async () => pasteCard!.click());
  await flush();

  const textarea = document.body.querySelector('textarea') as HTMLTextAreaElement;
  expect(textarea, 'the paste textarea must be present').toBeTruthy();
  await act(async () => setTextarea(textarea, source));

  const analyze = findButtonByText('Analyze');
  expect(analyze).toBeTruthy();
  await act(async () => analyze!.click());
  await flush(6);
}

describe('MeetingMinutesDialog — Paste analysis keeps the selected meeting identity', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    ipcMock.create.mockClear();
    ipcMock.create.mockResolvedValue({ id: 'mm-1' });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.replaceChildren();
  });

  it('shows a Notebook source linked to the minutes without copying it', async () => {
    const data = newEmptyMeeting('en');
    data.meetingTitle = 'Hönnunarfundur 007';
    data.files = [
      {
        id: 'file-1',
        name: 'G9 - Hönnunarfundur 007.docx',
        sourceDocumentId: 'doc-1',
        assetId: 'asset-1',
        source: 'notebook',
      } as any,
    ];

    await act(async () => {
      root.render(
        createElement(
          ToastProvider,
          null,
          createElement(MeetingMinutesDialog as any, {
            open: true,
            onOpenChange: () => {},
            projectId: 'p1',
            projectName: 'G9 - Ölgerðin',
            projectNr: '24123',
            editingNoteId: 'mm-1',
            initialData: data,
            onSaved: () => {},
          })
        )
      );
    });
    await flush();

    const block = document.body.querySelector('[data-testid="meeting-linked-sources"]');
    expect(block, 'the linked Notebook source must be visible in the minutes view').toBeTruthy();
    expect(block?.textContent).toContain('G9 - Hönnunarfundur 007.docx');
    expect(block?.textContent).toContain('Notebook');
    expect(block?.textContent).toContain('not copied');
    // Reading a linked source is not a write.
    expect(ipcMock.create).not.toHaveBeenCalled();
    expect(ipcMock.update).not.toHaveBeenCalled();
  });

  it('the extracted date/title/project cannot override the Calendar meeting', async () => {
    await openAndAnalyze(root, MODEL_REPLY_WRONG_IDENTITY);

    expect(dateValue()).toBe('2026-10-06');
    const values = inputValues();
    expect(values).toContain('Hönnunarfundur');   // the selected title, not "Fyrri fundur"
    expect(values).toContain('Menningarhúsið í Skagafirði'); // the selected project
    expect(values).toContain('24123');            // the selected project number
    expect(values).not.toContain('Fyrri fundur');
    expect(values).not.toContain('Annað verkefni');

    // Extracted content is preserved for review.
    const topics = [...document.body.querySelectorAll('textarea')].map((t) => (t as HTMLTextAreaElement).value);
    expect(topics).toContain('Burðarveggur');
  });

  it('the SAVED record carries the exact occurrence key and the selected date', async () => {
    await openAndAnalyze(root, MODEL_REPLY_WRONG_IDENTITY);

    const save = findButtonByText('Vista') ?? findButtonByText('Save');
    expect(save, 'the save control must be reachable').toBeTruthy();
    await act(async () => save!.click());
    await flush(6);

    expect(ipcMock.create).toHaveBeenCalledTimes(1);
    const payload = ipcMock.create.mock.calls[0][0] as any;
    expect(payload.data.sourceEventId).toBe('series-1#2026-10-06');
    expect(payload.data.date).toBe('2026-10-06');
    expect(payload.data.projectName).toBe('Menningarhúsið í Skagafirði');
  });

  it('the extraction prompt sent to the provider carries the date and grounding rules', async () => {
    await openAndAnalyze(root, MODEL_REPLY_WRONG_IDENTITY);
    expect(cloud.calls).toBe(1);
    expect(cloud.prompts[0]).toContain('DATE RULE');
    expect(cloud.prompts[0]).toContain('Never invent');
  });

  it('a malformed reply shows a visible retry and creates NOTHING', async () => {
    await openAndAnalyze(root, '{"items":[{"topic":"A"');

    // Still on the paste step — no form was opened.
    expect(dateValue()).toBe('');
    expect(document.body.textContent).toContain('Greining tókst ekki');
    // Nothing was written.
    expect(ipcMock.create).not.toHaveBeenCalled();
  });

  it('a TRUNCATED reply (finishReason=length) creates NOTHING and keeps the pasted text for retry', async () => {
    // The reply is parseable on purpose: the provider's truncation signal alone
    // must refuse it, so a partial extraction can never become a completed draft.
    await openAndAnalyze(root, MODEL_REPLY_WRONG_IDENTITY, 'length');

    // No form, nothing written.
    expect(dateValue()).toBe('');
    expect(document.body.textContent).toContain('Greining tókst ekki');
    expect(ipcMock.create).not.toHaveBeenCalled();
    // The original text is still there to retry with.
    const textarea = document.body.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea?.value).toBe(SOURCE);
  });

  it('an extracted meeting number with no authoritative event number is flagged for review', async () => {
    const reply = JSON.stringify({
      meetingNo: '002',
      items: [{ topic: 'Burðarveggur', content: 'Samþykkt.' }],
      attendees: [{ name: 'Jón Jónsson' }],
    });
    await openAndAnalyze(root, reply);

    // The number is present but marked unverified for the user to confirm.
    expect(inputValues()).toContain('002');
    expect(document.body.textContent).toMatch(/Óstaðfest|Unverified/);
  });

  // ── Long meeting: bounded multi-part analysis through the real dialog ────────

  const LONG_SOURCE = (() => {
    const header = 'HÖNNUNARFUNDUR - NR 004\nVerkefni: Menningarhúsið í Skagafirði (24123)\nDAGS.: 13.10.2026';
    const sections = Array.from(
      { length: 7 },
      (_, i) =>
        `${i + 1}. Fundarefni ${i + 1}\n` +
        'Umræður, ákvarðanir og aðgerðir með ábyrgðaraðilum og skilafresti. '.repeat(60),
    );
    return [header, ...sections].join('\n\n');
  })();

  const multipartReply = (prompt: string) => {
    const m = /PART (\d+) OF/.exec(prompt);
    const i = m ? Number(m[1]) : 1;
    return JSON.stringify({
      items: [{ itemNo: String(i), topic: `SEG-${i}`, content: `efni ${i}`, actionBy: 'Jón', dateRequired: '' }],
      attendees: [{ name: 'Jón Jónsson' }],
    });
  };

  it('a long meeting is analysed in bounded parts and EVERY part reaches the form', async () => {
    await openAndAnalyze(root, multipartReply, undefined, LONG_SOURCE);

    expect(dateValue()).toBe('2026-10-06');
    const topics = [...document.body.querySelectorAll('textarea')].map((t) => (t as HTMLTextAreaElement).value);
    // First AND last segments are present — a late agenda item is not lost.
    expect(topics).toContain('SEG-1');
    expect(topics).toContain('SEG-8');
    // The multi-part path was actually used, and told the model which part it saw.
    expect(cloud.calls).toBeGreaterThan(1);
    expect(cloud.prompts.some((p) => p.includes('SEGMENT RULE'))).toBe(true);
    // The selected meeting identity survived every part.
    expect(inputValues()).toContain('24123');
    // Nothing is written until the user saves.
    expect(ipcMock.create).not.toHaveBeenCalled();
  });

  it('cancelling mid-analysis produces NO draft, writes nothing and keeps the text', async () => {
    let resolveReply: ((s: string) => void) | null = null;
    const pending = () => new Promise<string>((res) => { resolveReply = res; });

    await openAndAnalyze(root, pending, undefined, SOURCE);
    // The model has not replied yet — the cancel control is offered.
    const cancel = findButtonByText('Cancel analysis');
    expect(cancel, 'an in-flight analysis must be cancellable').toBeTruthy();
    await act(async () => cancel!.click());
    await flush();

    // The late reply arrives AFTER cancellation — it must be discarded.
    await act(async () => {
      resolveReply?.('{"items":[{"topic":"LATE","content":"x"}],"attendees":[{"name":"Jón"}]}');
    });
    await flush(6);

    // No form was opened, nothing was written, and the pasted text is intact.
    expect(dateValue()).toBe('');
    expect(ipcMock.create).not.toHaveBeenCalled();
    const textarea = document.body.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea?.value).toBe(SOURCE);
  });
});
