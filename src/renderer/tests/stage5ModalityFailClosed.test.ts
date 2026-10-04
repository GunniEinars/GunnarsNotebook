/**
 * ATLAS RUNTIME STAGE 5 — MODALITY MUST FAIL CLOSED.
 *
 * The Stage-5 adversarial review found three raw passthrough paths that
 * defaulted a MISSING modality to `native_text`:
 *
 *   collect.ts:958           `chunk?.modality ?? 'native_text'`
 *   selection.ts:314         `String(raw.modality ?? 'native_text')`
 *   attachments/read.ts:222  `c.modality ?? 'native_text'`
 *
 * The invariant is one-directional and absolute:
 *
 *   explicit native_text | vision_transcription | visual_observation | mixed
 *     →  preserved, verbatim
 *   missing / undefined / unrecognised
 *     →  unknown
 *
 * A caller that omits a modality must NEVER buy `native_text` by omission.
 *
 * Non-vacuity: every `unknown` assertion below produced `native_text` against
 * the pre-hardening fallbacks, so these tests fail against that code.
 */

import { describe, expect, it } from 'vitest';
import { EVIDENCE_MODALITIES, modalityOrUnknown } from '../lib/evidence/vocabulary';
import { mergeVisualChunks, modalitySummary } from '../lib/attachments/read';
import type { AttachmentChunkWire } from '../lib/attachments/types';
import type { VisualReadResult } from '../lib/vision/types';

describe('Stage 5 — the modality vocabulary is closed and fails closed', () => {
  it('every explicit modality is preserved verbatim', () => {
    for (const m of EVIDENCE_MODALITIES) {
      expect(modalityOrUnknown(m)).toBe(m);
    }
  });

  it('missing / null / junk becomes unknown — never native_text', () => {
    for (const junk of [undefined, null, '', 'telepathy', 42, {}, []]) {
      expect(modalityOrUnknown(junk)).toBe('unknown');
    }
    // The failure this guards: `unknown` must not be the first list entry.
    expect(EVIDENCE_MODALITIES[0]).not.toBe('unknown');
  });
});

describe('Stage 5 — the attachment read merge never upgrades a missing modality', () => {
  it('an unstamped native chunk becomes unknown; every explicit value is preserved', () => {
    const { chunks } = mergeVisualChunks(
      [
        { index: 0, text: 'no stamp', pageNumber: 1 },
        { index: 1, text: 'native', pageNumber: 2, modality: 'native_text' },
        { index: 2, text: 'ocr', pageNumber: 3, modality: 'vision_transcription' },
        { index: 3, text: 'seen', pageNumber: 4, modality: 'visual_observation' },
        { index: 4, text: 'junk', pageNumber: 5, modality: 'telepathy' },
      ],
      null
    );
    expect(chunks.map((c) => c.modality)).toEqual([
      'unknown',
      'native_text',
      'vision_transcription',
      'visual_observation',
      'unknown',
    ]);
  });

  it('modalitySummary fails closed on an unstamped source and reports mixed only for distinct stamps', () => {
    expect(modalitySummary([{ index: 0, text: 'x' }])).toBe('unknown');
    expect(modalitySummary([{ index: 0, text: 'x', modality: 'native_text' }])).toBe('native_text');
    expect(
      modalitySummary([
        { index: 0, text: 'x', modality: 'vision_transcription' },
        { index: 1, text: 'y', modality: 'visual_observation' },
      ])
    ).toBe('mixed');
  });

  it('an unstamped (unknown) chunk still orders before a derived visual reading of the same page', () => {
    const visual: VisualReadResult = {
      attempted: true,
      status: 'complete',
      pages: [
        {
          pageNumber: 1,
          quality: 'visual_recovered',
          nativeQuality: 'native_suspicious',
          modality: 'vision_transcription',
        },
      ],
      chunks: [{ index: 0, text: 'derived', pageNumber: 1, modality: 'vision_transcription' }],
      warnings: [],
      metrics: {
        pagesRendered: 1,
        pagesRead: 1,
        pagesFailed: 0,
        pagesSkipped: 0,
        calls: 1,
        renderMs: 1,
        visionMs: 1,
        chars: 1,
        observations: 0,
      },
      backend: 'local',
    };
    const native: AttachmentChunkWire[] = [{ index: 0, text: 'exact', pageNumber: 1 }];
    const { chunks } = mergeVisualChunks(native, visual);
    expect(chunks.map((c) => [c.text, c.modality])).toEqual([
      ['exact', 'unknown'],
      ['derived', 'vision_transcription'],
    ]);
  });
});
