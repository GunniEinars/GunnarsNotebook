/**
 * Canonical action extraction: the "create the missing tasks" feature.
 *
 * The two invariants that decide whether this feature is a productivity win or a
 * duplicate-row generator:
 *   1. the document's TEXT authorises nothing — only the user's request does;
 *   2. a repeat run converges to zero, because the first run's tasks match.
 */

import { describe, it, expect } from 'vitest';
import {
  extractActionCandidates,
  findRepresentation,
  renderExtractionPreview,
  type ExistingRowRef,
} from '../lib/artifacts/actionExtraction';
import type { ArtifactBlock } from '../lib/artifacts/blocks';

const blocks: ArtifactBlock[] = [
  { id: 'h1', type: 'heading', level: 1, text: 'Actions' },
  {
    id: 'c1',
    type: 'checklist',
    items: [
      { id: 'i1', text: 'Panta steypu fyrir þakkant', checked: false },
      { id: 'i2', text: 'Staðfesta steypumót við brunahólfun', checked: false },
      { id: 'i3', text: 'Tryggja öryggi á vinnusvæði', checked: false },
    ],
  },
  { id: 'p1', type: 'paragraph', text: 'Ákveðið var að fresta málun. Verkís þarf að sannreyna burðarþol gólfs.' },
  {
    id: 't1',
    type: 'table',
    columns: ['Aðgerð', 'Ábyrgð'],
    rows: [
      { id: 'r1', cells: ['Senda útboðsgögn', 'Verkís'] },
      { id: 'r2', cells: ['Svara fyrirspurn RFI-004', 'Arkís'] },
    ],
  },
];

describe('a past participle is a description, not an action (live, DeepSeek Direct)', () => {
  it('"skráðum verkþáttum" / "er skráð" are not candidates; "Skráðu …" and "Panta …" are', () => {
    const para = (id: string, text: string): ArtifactBlock => ({ id, type: 'paragraph', text });
    const result = extractActionCandidates({
      blocks: [
        para('p1', 'Hún byggir á skráðum verkþáttum, áhættu, fyrirspurn og afurðum verkefnisins.'),
        para('p2', 'Allt sem ekki er skráð í verkefninu er merkt Óstaðfest.'),
        para('p3', 'Skráðu RFI um burðarþol gólfplötu.'),
        para('p4', 'Panta krana fyrir niðurrif.'),
      ],
      existing: [],
    });
    expect(result.candidates.map((c) => c.sourceBlockId)).toEqual(['p3', 'p4']);
  });
});

describe('what becomes a candidate', () => {
  it('checklist items always count — that is what a checklist IS', () => {
    const result = extractActionCandidates({ blocks, existing: [] });
    expect(result.candidates.map((c) => c.text)).toContain('Panta steypu fyrir þakkant');
    expect(result.candidates.map((c) => c.text)).toContain('Staðfesta steypumót við brunahólfun');
  });

  it('a narrative paragraph contributes only when it carries an action verb', () => {
    const result = extractActionCandidates({ blocks, existing: [] });
    const texts = result.candidates.map((c) => c.text);
    expect(texts.some((t) => /sannreyna burðarþol/.test(t))).toBe(true);
    expect(texts.some((t) => /fresta málun/i.test(t) && !/sannreyna/.test(t))).toBe(false);
  });

  it('a table with an action column contributes row by row, with the owner', () => {
    const result = extractActionCandidates({ blocks, existing: [] });
    const send = result.candidates.find((c) => /Senda útboðsgögn/.test(c.text));
    expect(send?.text).toContain('Verkís');
  });

  it('a risk-shaped item is suggested as a risk, a question as an RFI', () => {
    const result = extractActionCandidates({
      blocks: [
        {
          id: 'c1',
          type: 'checklist',
          items: [
            { id: 'i1', text: 'Hætta á seinkun vegna veðurs', checked: false },
            { id: 'i2', text: 'Hvað er staðan á steypunni?', checked: false },
          ],
        },
      ],
      existing: [],
    });
    expect(result.candidates.find((c) => /seinkun/.test(c.text))?.suggestion).toBe('risk');
    expect(result.candidates.find((c) => /\?/.test(c.text))?.suggestion).toBe('rfi');
  });
});

describe('representation — the repeat run converges to zero', () => {
  const tasks: ExistingRowRef[] = [
    { type: 'task', id: 't1', label: 'Panta steypu fyrir þakkant' },
    { type: 'task', id: 't2', label: 'Staðfesta steypumót' },
  ];

  it('a task with the same wording represents the action', () => {
    const result = extractActionCandidates({ blocks, existing: tasks });
    expect(result.missing.some((c) => /Panta steypu/.test(c.text))).toBe(false);
    expect(result.represented.some((c) => /Panta steypu/.test(c.text))).toBe(true);
  });

  it('Icelandic inflection still matches — steypumót vs steypumótum', () => {
    const result = extractActionCandidates({
      blocks: [
        { id: 'c1', type: 'checklist', items: [{ id: 'i1', text: 'Staðfesta steypumótum við brunahólfun', checked: false }] },
      ],
      existing: tasks,
    });
    expect(result.missing).toHaveLength(0);
  });

  it('one shared word is NOT a match — "required" appears in half of all email', () => {
    expect(
      findRepresentation('Staðfesta kröfur um steypu', [{ type: 'task', id: 'x', label: 'Staðfesta teikningar' }])
    ).toBeUndefined();
  });

  it('a reference number matches regardless of wording', () => {
    const found = findRepresentation('Svara fyrirspurn RFI-004', [
      { type: 'rfi', id: 'r1', label: 'Frágangur á þakkanti', reference: 'RFI-4' },
    ]);
    expect(found?.id).toBe('r1');
  });

  it('after creation the SAME extraction finds nothing missing', () => {
    const first = extractActionCandidates({ blocks, existing: [] });
    const created: ExistingRowRef[] = first.missing
      .filter((c) => c.suggestion === 'task')
      .map((c, index) => ({ type: 'task', id: `new-${index}`, label: c.text }));
    const second = extractActionCandidates({ blocks, existing: [...tasks, ...created] });
    const stillMissing = second.missing.filter((c) => c.suggestion === 'task');
    expect(stillMissing).toHaveLength(0);
  });
});

describe('the preview is deterministic, never model prose', () => {
  it('counts candidates, already-represented rows and what would be created', () => {
    const result = extractActionCandidates({ blocks, existing: [{ type: 'task', id: 't1', label: 'Panta steypu fyrir þakkant' }] });
    const preview = renderExtractionPreview(result, 'task');
    expect(preview).toMatch(/candidate actions?/i);
    expect(preview).toMatch(/already represented/i);
    expect(preview).toMatch(/appear missing/i);
  });

  it('a document with nothing to do produces an empty candidate list, not a generic one', () => {
    const result = extractActionCandidates({
      blocks: [{ id: 'p1', type: 'paragraph', text: 'Verkefnið gengur vel og allt er á áætlun.' }],
      existing: [],
    });
    expect(result.candidates).toHaveLength(0);
  });
});
