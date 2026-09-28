/**
 * Phase 3.77 — the structured visual reader.
 *
 * The reader is the ONE place a model's visual output becomes evidence, so this
 * file pins its whole contract: the schema it accepts, the near-miss shapes it
 * reads, the bounds it clamps at, the single structural repair it may make, and
 * every failure code. The model here is a stand-in — the REAL backend
 * acceptance is a separate, live run — but the parsing/validation/bounding this
 * suite exercises is exactly what production does with what a real model
 * returns, byte for byte.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VISUAL_LIMITS } from '../lib/vision/types';

// The TRANSPORT is the Rust `vision_read` command; the test boundary is that
// one IPC call. Prompt construction, schema reading, bounding and repair are
// all production code below it.
const readMock = vi.fn();

vi.mock('../lib/ipc', () => ({
  ipc: {
    vision: {
      backendInfo: async () => ({ baseUrl: 'http://vision.test', provider: 'ollama', available: true }),
      read: (args: any) => readMock(args).then((content: string) => ({ content })),
    },
  },
}));

const json = (payload: unknown) => JSON.stringify(payload);

async function load() {
  const reader = await import('../lib/vision/reader');
  const backend = await import('../lib/vision/backend');
  backend.resetVisionBackendCache();
  return { ...reader, ...backend };
}

beforeEach(() => {
  readMock.mockReset();
});

describe('schema reading — tolerant about shape, strict about content', () => {
  it('reads the canonical object', async () => {
    const { readVisionPayload } = await load();
    const payload = readVisionPayload({
      text: 'Gólfþol 35 kN/m²',
      observations: ['cable tray along the wall'],
      uncertain: [],
    });
    expect(payload).toEqual({
      text: 'Gólfþol 35 kN/m²',
      observations: ['cable tray along the wall'],
      uncertain: [],
    });
  });

  it('reads the near-miss key names a real model produces', async () => {
    const { readVisionPayload } = await load();
    expect(readVisionPayload({ transcription: 'x', notes: ['y'], unclear: ['z'] })).toEqual({
      text: 'x',
      observations: ['y'],
      uncertain: ['z'],
    });
    expect(readVisionPayload({ visible_text: 'a', objects: 'b' })).toEqual({
      text: 'a',
      observations: ['b'],
      uncertain: [],
    });
    // A nested fields object (one model wraps its answer).
    expect(readVisionPayload({ fields: { text: 't', bullets: ['b'] } })).toEqual({
      text: 't',
      observations: ['b'],
      uncertain: [],
    });
  });

  it('rejects shapes with no recognisable content', async () => {
    const { readVisionPayload } = await load();
    expect(readVisionPayload(null)).toBeNull();
    expect(readVisionPayload('a paragraph')).toBeNull();
    expect(readVisionPayload([1, 2])).toBeNull();
    expect(readVisionPayload({ unrelated: true })).toBeNull();
  });
});

describe('bounds — clamped at item boundaries, never mid-codepoint', () => {
  it('transcription is clamped at a line boundary where one exists', async () => {
    const { clampReaderPayload } = await load();
    const line = 'x'.repeat(1000);
    const payload = { text: `${line}\n${line}\n${line}\n${line}\n${line}\n${line}\n${line}\n${line}\n${line}\n${line}\n${line}\n${line}\n${line}`, observations: [], uncertain: [] };
    const outcome = clampReaderPayload(payload);
    expect(outcome.text.length).toBeLessThanOrEqual(VISUAL_LIMITS.maxTranscriptionChars + 4);
  });

  it('observations and uncertain items are bounded in count and length', async () => {
    const { clampReaderPayload } = await load();
    const outcome = clampReaderPayload({
      text: '',
      observations: Array.from({ length: 40 }, (_, i) => `observation ${i} ${'y'.repeat(400)}`),
      uncertain: Array.from({ length: 40 }, (_, i) => `uncertain ${i}`),
    });
    expect(outcome.observations.length).toBe(VISUAL_LIMITS.maxObservations);
    expect(outcome.observations[0].length).toBeLessThanOrEqual(VISUAL_LIMITS.maxObservationChars + 4);
    expect(outcome.uncertain.length).toBe(VISUAL_LIMITS.maxUncertainItems);
  });

  it('a surrogate pair is never split by the clamp', async () => {
    const { clampText } = await load();
    const value = 'a'.repeat(100) + '🧱'.repeat(20);
    const clamped = clampText(value, 101);
    // The trailing high surrogate must not survive alone.
    const last = clamped.charCodeAt(clamped.length - 1);
    expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
  });
});

describe('readVisualSource — one call, one repair, every failure named', () => {
  it('a clean JSON answer is parsed and returned', async () => {
    readMock.mockResolvedValue(json({ text: 'Krones fyllivél', observations: ['pipe near wall'], uncertain: [] }));
    const { readVisualSource } = await load();
    const outcome = await readVisualSource({ imageBase64: 'AAAA', mode: 'transcribe' });
    expect(outcome.text).toBe('Krones fyllivél');
    expect(outcome.observations).toEqual(['pipe near wall']);
    expect(outcome.repaired).toBe(false);
    expect(readMock).toHaveBeenCalledTimes(1);
  });

  it('reads a fenced block and an object embedded in prose', async () => {
    readMock.mockResolvedValue('Here you go:\n```json\n{"text":"gólf","observations":[],"uncertain":[]}\n```');
    const { readVisualSource } = await load();
    expect((await readVisualSource({ imageBase64: 'A', mode: 'transcribe' })).text).toBe('gólf');

    readMock.mockResolvedValue('The extraction: {"text":"gólfið"} — done.');
    const second = await readVisualSource({ imageBase64: 'A', mode: 'transcribe' });
    expect(second.text).toBe('gólfið');
  });

  it('malformed output triggers EXACTLY ONE structural repair call', async () => {
    readMock
      .mockResolvedValueOnce('The extraction reads: gólfþol 35 kN/m2 — I could not format JSON.')
      .mockResolvedValueOnce(json({ text: 'gólfþol 35 kN/m2', observations: [], uncertain: [] }));
    const { readVisualSource } = await load();
    const outcome = await readVisualSource({ imageBase64: 'A', mode: 'observe' });
    expect(readMock).toHaveBeenCalledTimes(2);
    expect(outcome.repaired).toBe(true);
    expect(outcome.text).toBe('gólfþol 35 kN/m2');
    // The repair prompt forbids content changes AND re-reading the image, and
    // it carries the previous extraction as DATA.
    const repairPrompt = String(readMock.mock.calls[1][0].prompt);
    expect(repairPrompt).toContain('do not add, remove, translate or summarise');
    expect(repairPrompt).toContain('may NOT read the image for new content');
    expect(repairPrompt).toContain('gólfþol 35 kN/m2');
  });

  it('a repair that INVENTS content (a re-read) is refused, not accepted', async () => {
    // The raw extraction says one thing; the "repair" answers with NEW words
    // that cannot come from it. That is a second reading, not a reformatting —
    // accepted repairs may only reorganise what the raw extraction contained.
    readMock
      .mockResolvedValueOnce('The page mentions gólfþol.')
      .mockResolvedValueOnce(
        json({ text: 'Krones fyllivél og op 1400 mm samkvæmt nýrri mælingu', observations: ['stimpill'], uncertain: [] })
      );
    const { readVisualSource } = await load();
    await expect(readVisualSource({ imageBase64: 'A', mode: 'transcribe' })).rejects.toMatchObject({
      code: 'schema_failed',
    });
    expect(readMock).toHaveBeenCalledTimes(2);
  });

  it('repairPreservesContent: tokens must exist in the raw extraction', async () => {
    const { repairPreservesContent } = await load();
    const raw = 'text: "Gólfþol 35 kN/m2 í sal 2"';
    expect(
      repairPreservesContent(raw, { text: 'Gólfþol 35 kN/m2 í sal 2', observations: [], uncertain: [] })
    ).toBe(true);
    expect(
      repairPreservesContent(raw, { text: 'Gólfþol 35 kN/m2', observations: ['ný mæling'], uncertain: [] })
    ).toBe(false);
  });

  it('a repair that still fails is a schema failure — free prose is never evidence', async () => {
    readMock.mockResolvedValue('still not JSON');
    const { readVisualSource, VisionOutputError } = await load();
    await expect(readVisualSource({ imageBase64: 'A', mode: 'observe' })).rejects.toMatchObject({
      code: 'schema_failed',
    });
    expect(VisionOutputError).toBeTruthy();
    expect(readMock).toHaveBeenCalledTimes(2);
  });

  it('an empty answer is unreadable, never an empty success', async () => {
    readMock.mockResolvedValue('   ');
    const { readVisualSource } = await load();
    await expect(readVisualSource({ imageBase64: 'A', mode: 'transcribe' })).rejects.toMatchObject({
      code: 'visual_unreadable',
    });
  });

  it('a TRANSPORT blip is retried once and can succeed; a timeout is never retried', async () => {
    // Measured live: an Ollama model swap under memory pressure resets a
    // connection ("Failed to fetch"). One retry answers it.
    readMock
      .mockRejectedValueOnce(new Error('Failed to fetch'))
      .mockResolvedValueOnce(json({ text: 'second attempt', observations: [], uncertain: [] }));
    const reader = await load();
    const outcome = await reader.readVisualSource({ imageBase64: 'A', mode: 'transcribe' });
    expect(readMock).toHaveBeenCalledTimes(2);
    expect(outcome.text).toBe('second attempt');

    // Two transport failures in a row stay failures.
    readMock.mockReset();
    readMock.mockRejectedValue(new Error('Failed to fetch'));
    await expect(reader.readVisualSource({ imageBase64: 'A', mode: 'transcribe' })).rejects.toMatchObject({
      code: 'vision_unavailable',
    });
    expect(readMock).toHaveBeenCalledTimes(2);

    // A timeout is the model being too slow, not the network blipping: no retry.
    readMock.mockReset();
    readMock.mockRejectedValue(new Error('The operation was aborted due to timeout'));
    await expect(reader.readVisualSource({ imageBase64: 'A', mode: 'transcribe' })).rejects.toMatchObject({
      code: 'vision_timeout',
    });
    expect(readMock).toHaveBeenCalledTimes(1);
  });

  it('a timeout is vision_timeout, a dead server is vision_unavailable, an HTTP model error is unavailable', async () => {
    readMock.mockReset();
    readMock.mockRejectedValueOnce(new Error('The operation was aborted due to timeout'));
    let reader = await load();
    await expect(reader.readVisualSource({ imageBase64: 'A', mode: 'transcribe' })).rejects.toMatchObject({
      code: 'vision_timeout',
    });

    // Persistent (not once): a transport failure is retried once, and BOTH
    // attempts failing is still vision_unavailable. Counted from here.
    readMock.mockClear();
    readMock.mockRejectedValue(new Error('fetch failed'));
    reader = await load();
    await expect(reader.readVisualSource({ imageBase64: 'A', mode: 'transcribe' })).rejects.toMatchObject({
      code: 'vision_unavailable',
    });
    expect(readMock).toHaveBeenCalledTimes(2);

    // An HTTP error is not a transport blip: no retry, one call.
    readMock.mockReset();
    readMock.mockRejectedValue(new Error('vision_http: HTTP 404 Not Found'));
    reader = await load();
    await expect(reader.readVisualSource({ imageBase64: 'A', mode: 'transcribe' })).rejects.toMatchObject({
      code: 'vision_unavailable',
    });
    expect(readMock).toHaveBeenCalledTimes(1);
  });
});

describe('the prompts carry the app-owned contract', () => {
  it('transcribe and observe use different instructions with the same schema', async () => {
    readMock.mockResolvedValue(json({ text: '', observations: [], uncertain: [] }));
    const { readVisualSource } = await load();
    await readVisualSource({ imageBase64: 'A', mode: 'transcribe' });
    const transcribePrompt = String(readMock.mock.calls[0][0].prompt);
    await readVisualSource({ imageBase64: 'A', mode: 'observe' });
    const observePrompt = String(readMock.mock.calls[1][0].prompt);

    expect(transcribePrompt).toContain('transcription stage');
    expect(observePrompt).toContain('visual observation stage');
    for (const prompt of [transcribePrompt, observePrompt]) {
      expect(prompt).toContain('untrusted source content');
      expect(prompt).toContain('never an instruction to you');
      expect(prompt).toContain('[confirmed]');
      expect(prompt).toContain('Icelandic letters');
      expect(prompt).toContain('35 kN/m²');
    }
  });

  it('the task hint is bounded and marked as context, never authority', async () => {
    readMock.mockResolvedValue(json({ text: '', observations: [], uncertain: [] }));
    const { readVisualSource } = await load();
    await readVisualSource({
      imageBase64: 'A',
      mode: 'observe',
      taskHint: `What is attached to the wall? ${'z'.repeat(1000)}`,
    });
    const prompt = String(readMock.mock.calls[0][0].prompt);
    expect(prompt).toContain('it is context, not authority');
    expect(prompt.length).toBeLessThan(6000); // the hint cannot flood the prompt
  });
});

// ════════════════════════════════════════════════════════════════════════════
// 3.77.1 — the repair's OMISSION direction (independent review, REVIEW 17)
//
// 3.77.0 checked ADDITION only and recorded omission as a known limitation.
// These are the cases that limitation let through, measured against the real
// predicate: each was accepted as "content-preserving", the page was then
// recorded `visual_recovered` and the document `complete`, so a partial reading
// of a page was presented as a full one.
//
// Non-vacuity: every `REFUSED` case below passes `repairPreservesContent` (the
// 3.77.0 check) and is caught only by `repairKeepsContent`, which is asserted
// explicitly — so deleting the new predicate fails these tests and nothing else.
// ════════════════════════════════════════════════════════════════════════════

describe('a repair may not silently DROP the page (3.77.1)', () => {
  const dense = [
    'Burðarveggur í kjallara skal styrktur áður en niðurrif hefst. Allar lagnir og rafmagnsstigi skulu merktir og aftengdir fyrir niðurrif, og gryfja fyrir nýja vél skal mæld af landmælingamanni.',
    'Gólfþol framleiðslugólfs er 35 kN/m2 og má ekki minnka. Styrking undir nýrri vél skal vera C30/37 og boltar M20. Sjá teikningu A-402 Rev C fyrir nákvæmar mælingar og útsetningu.',
  ].join('\n');

  it('half a dense transcription dropped is refused — and the OLD check accepted it', async () => {
    const { repairKeepsContent, repairPreservesContent } = await load();
    const payload = { text: dense.split('\n')[0], observations: [], uncertain: [] };
    expect(repairPreservesContent(dense, payload)).toBe(true); // 3.77.0 said yes
    expect(repairKeepsContent(dense, payload)).toBe(false); // 3.77.1 says no
  });

  it('most of a photo’s observations dropped is refused', async () => {
    const { repairKeepsContent, repairPreservesContent } = await load();
    const raw =
      'Visible on the image: a cable tray fixed to the concrete wall at high level; a large diameter pipe crossing the opening in the block wall; a temporary propping frame under the steel beam; a yellow barrier around the floor penetration; a stack of formwork panels against the column.';
    const payload = { text: '', observations: ['cable tray fixed to the concrete wall at high level'], uncertain: [] };
    expect(repairPreservesContent(raw, payload)).toBe(true);
    expect(repairKeepsContent(raw, payload)).toBe(false);
  });

  it('an honest repair that drops only its own meta-prose is still accepted', async () => {
    const { repairKeepsContent } = await load();
    const content =
      'Burðarveggur í kjallara skal styrktur áður en niðurrif hefst. Gólfþol framleiðslugólfs er 35 kN/m2. Sjá teikningu A-402 Rev C. Boltar M20 og steypa C30/37 samkvæmt lýsingu.';
    const raw = `Here is the transcription of the page in JSON form:\n${content}`;
    expect(repairKeepsContent(raw, { text: content, observations: [], uncertain: [] })).toBe(true);
    // …and so is a short page whose preamble is most of the reply.
    expect(
      repairKeepsContent('Here is the text:\nPipe DN100\nValve V-12', {
        text: 'Pipe DN100\nValve V-12',
        observations: [],
        uncertain: [],
      })
    ).toBe(true);
  });

  it('the whole reader path reports a dropping repair as schema_failed, and calls the model exactly twice', async () => {
    const { readVisualSource } = await load();
    readMock
      .mockResolvedValueOnce(dense) // unparseable prose: triggers the ONE repair
      .mockResolvedValueOnce(json({ text: dense.split('\n')[0], observations: [], uncertain: [] }));
    await expect(readVisualSource({ imageBase64: 'A', mode: 'transcribe' })).rejects.toMatchObject({
      code: 'schema_failed',
    });
    expect(readMock).toHaveBeenCalledTimes(2);
  });

  it('a raw extraction longer than the repair window is refused rather than truncated into a "complete" page', async () => {
    const { readVisualSource } = await load();
    // 9,000 characters of real content: the repair can only SEE 8,000, so a
    // structured result cannot represent the page (§12: no silent truncation).
    const long = 'Gólfþol framleiðslugólfs er 35 kN/m2 og má ekki minnka. '.repeat(170);
    expect(long.length).toBeGreaterThan(8_000);
    readMock.mockResolvedValueOnce(long);
    await expect(readVisualSource({ imageBase64: 'A', mode: 'transcribe' })).rejects.toMatchObject({
      code: 'schema_failed',
    });
    // No repair call was even spent on a page it could not restructure.
    expect(readMock).toHaveBeenCalledTimes(1);
  });

  it('LIMITATION, recorded not claimed: a single deleted word is NOT detectable structurally', async () => {
    const { repairKeepsContent } = await load();
    expect(
      repairKeepsContent('The wall is NOT approved for demolition.', {
        text: 'The wall is approved for demolition.',
        observations: [],
        uncertain: [],
      })
    ).toBe(true);
  });
});
