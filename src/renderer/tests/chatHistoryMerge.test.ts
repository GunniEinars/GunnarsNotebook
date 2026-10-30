/**
 * The delayed-first-history-load race (Phase A reported, Phase B fixed).
 *
 * A user can send before the initial durable read resolves. The Notebook bucket
 * then holds the optimistic turn, and Phase A returned early because the bucket
 * was non-empty — so every OLDER durable message stayed hidden until a remount.
 *
 * The merge keeps durable history first and the newer local turn after it, never
 * the reverse, and recognises an already-loaded transcript so returning to a
 * conversation cannot duplicate it.
 */
import { describe, expect, it } from 'vitest';
import { mergeHistoryWithLocal } from '../lib/chatHistoryMerge';

const msg = (role: 'user' | 'assistant', content: string) => ({ role, content });

const longAnswer = (length: number, tail: string) => {
  const unit = 'Ordskýring um steypu og burðarvirki. ';
  const body = unit.repeat(Math.ceil(length / unit.length)).slice(0, length - tail.length);
  return `${body}${tail}`;
};

const truncated = (content: string, limit: number) => `${content.slice(0, limit)}…`;

describe('mergeHistoryWithLocal', () => {
  it('returns durable history when nothing newer is on screen', () => {
    const history = [msg('user', 'old question'), msg('assistant', 'old answer')];
    expect(mergeHistoryWithLocal(history, [])).toEqual(history);
  });

  it('keeps an optimistic turn that arrived while the read was in flight', () => {
    const history = [msg('user', 'old question'), msg('assistant', 'old answer')];
    const local = [msg('user', 'NEW QUESTION'), msg('assistant', '')];
    expect(mergeHistoryWithLocal(history, local)).toEqual([...history, ...local]);
  });

  it('never replaces newer messages with older durable history', () => {
    const history = [msg('user', 'old question')];
    const local = [msg('user', 'NEWER')];
    const merged = mergeHistoryWithLocal(history, local);
    expect(merged[merged.length - 1].content).toBe('NEWER');
  });

  it('keeps a legacy id-less repeated tail rather than guessing it is a duplicate', () => {
    const history = [msg('user', 'a'), msg('assistant', 'b'), msg('user', 'c')];
    const local = [
      msg('user', 'a'),
      msg('assistant', 'b'),
      msg('user', 'c'),
      msg('assistant', 'b'),
      msg('user', 'c'),
    ];
    // Without stable ids the repeated tail is AMBIGUOUS: retaining a legitimate
    // turn is safe, removing one hides real conversation content.
    const merged = mergeHistoryWithLocal(history, local);
    expect(merged).toEqual(local);
    expect(mergeHistoryWithLocal(history, merged)).toEqual(merged);
  });

  it('an active turn whose last message is local-only is still preserved', () => {
    const history = [msg('user', 'a'), msg('assistant', 'b')];
    const local = [...history, msg('user', 'NEW'), msg('assistant', '')];
    const merged = mergeHistoryWithLocal(history, local);
    expect(merged[merged.length - 2].content).toBe('NEW');
  });

  it('does not duplicate a transcript that is already the durable read', () => {
    const history = [msg('user', 'a'), msg('assistant', 'b')];
    expect(mergeHistoryWithLocal(history, history)).toEqual(history);
  });

  it('adopts durable messages written while the surface was away', () => {
    const local = [msg('user', 'a')];
    const history = [msg('user', 'a'), msg('assistant', 'b')];
    expect(mergeHistoryWithLocal(history, local)).toEqual(history);
  });

  it('merges the common prefix once and keeps a newer tail', () => {
    const history = [msg('user', 'a'), msg('assistant', 'b'), msg('user', 'c')];
    const local = [msg('user', 'a'), msg('assistant', 'b'), msg('user', 'NEW')];
    expect(mergeHistoryWithLocal(history, local)).toEqual([
      msg('user', 'a'),
      msg('assistant', 'b'),
      msg('user', 'c'),
      msg('user', 'NEW'),
    ]);
  });

  it('treats different roles with identical text as different messages', () => {
    const history = [msg('assistant', 'same')];
    const local = [msg('user', 'same')];
    expect(mergeHistoryWithLocal(history, local)).toEqual([...history, ...local]);
  });

  // ── Phase B — the rejected implementation rendered a truncated durable row
  // and the complete local answer as two assistant turns.
  it('reconciles a 1,201-character durable answer with its 1,500-character local answer', () => {
    const full = longAnswer(1500, 'LOKAL-ENDI');
    const history = [
      { role: 'user', content: 'Hvað segir skjalið?', messageId: 'u1' },
      { role: 'assistant', content: truncated(full, 1200), messageId: 'a1' },
    ];
    const local = [
      { role: 'user', content: 'Hvað segir skjalið?', messageId: 'u1' },
      { role: 'assistant', content: full, messageId: 'a1' },
    ];

    const merged = mergeHistoryWithLocal(history, local);
    expect(merged).toHaveLength(2);
    expect(merged.filter((m) => m.role === 'assistant')).toHaveLength(1);
    expect(merged[1].content).toBe(full);
    expect(merged[1].content).toContain('LOKAL-ENDI');
  });

  it('reconciles a cloud answer truncated at the 2,000-character boundary', () => {
    const full = longAnswer(2600, 'CLOUD-ENDI');
    const history = [
      { role: 'user', content: 'Summarise.', messageId: 'u2' },
      { role: 'assistant', content: truncated(full, 2000), messageId: 'a2' },
    ];
    const local = [
      { role: 'user', content: 'Summarise.', messageId: 'u2' },
      { role: 'assistant', content: full, messageId: 'a2' },
    ];

    const merged = mergeHistoryWithLocal(history, local);
    expect(merged.filter((m) => m.role === 'assistant')).toHaveLength(1);
    expect(merged[1].content).toBe(full);
  });

  it('does not render a durable claim correction the live answer already contains', () => {
    const answer = 'Verkefninu var ekki breytt.';
    const correction = '\n\n⚠️ Leiðrétting: Ekkert var gert. Nothing was changed.';
    const history = [
      { role: 'user', content: 'Lokaðu verkefninu', messageId: 'u3' },
      { role: 'assistant', content: answer, messageId: 'a3' },
      {
        role: 'assistant',
        kind: 'claim_correction',
        content: correction,
        messageId: 'c3',
      },
    ];
    const local = [
      {
        role: 'user',
        content: 'Lokaðu verkefninu',
        messageId: 'u3',
      },
      {
        role: 'assistant',
        content: `${answer}${correction}`,
        messageId: 'a3',
        metadata: {
          claimCorrection: correction,
          answerWithoutCorrection: answer,
          turnMessageIds: { assistantMessageId: 'a3', correctionMessageId: 'c3' },
        },
      },
    ];

    const merged = mergeHistoryWithLocal(history, local);
    expect(merged).toHaveLength(2);
    expect(merged.filter((m) => m.role === 'assistant')).toHaveLength(1);
    expect(merged[1].content).toContain('Leiðrétting');
    // The correction appears once, inside the one answer.
    expect(merged[1].content.split('Leiðrétting').length - 1).toBe(1);
  });

  it('keeps two legitimate assistant turns with identical text distinct', () => {
    const history = [
      { role: 'user', content: 'Spurning eitt', messageId: 'u4' },
      { role: 'assistant', content: 'SAMA SVAR', messageId: 'a4' },
      { role: 'user', content: 'Spurning tvö', messageId: 'u5' },
      { role: 'assistant', content: 'SAMA SVAR', messageId: 'a5' },
    ];
    const local = [...history];

    const merged = mergeHistoryWithLocal(history, local);
    expect(merged).toHaveLength(4);
    expect(merged.filter((m) => m.role === 'assistant')).toHaveLength(2);
  });

  it('never collapses two different answers that share a long prefix', () => {
    const prefix = 'Langur sameiginlegur texti um steypu, burð og öryggi. '.repeat(20);
    const history = [
      { role: 'user', content: 'Fyrri spurning', messageId: 'u6' },
      { role: 'assistant', content: `${prefix}FYRRA SVAR`, messageId: 'a6' },
    ];
    const local = [
      { role: 'user', content: 'Fyrri spurning', messageId: 'u6' },
      { role: 'assistant', content: `${prefix}SEINNA SVAR`, messageId: 'a6' },
    ];

    const merged = mergeHistoryWithLocal(history, local);
    // The shared id makes this the SAME turn, so the local (complete) answer
    // wins; a different answer with a DIFFERENT id must never be folded in.
    expect(merged).toHaveLength(2);
    expect(merged[1].content).toContain('SEINNA SVAR');

    const distinct = mergeHistoryWithLocal(
      history,
      [
        { role: 'user', content: 'Fyrri spurning', messageId: 'u6' },
        { role: 'assistant', content: `${prefix}SEINNA SVAR`, messageId: 'a7' },
      ]
    );
    expect(distinct.filter((m) => m.role === 'assistant')).toHaveLength(2);
  });

  it('uses the turn-scoped truncation fallback only when ids are absent', () => {
    const full = longAnswer(1300, 'LEGACY-ENDI');
    const history = [
      { role: 'user', content: 'Legacy spurning' },
      { role: 'assistant', content: truncated(full, 1200) },
    ];
    const local = [
      { role: 'user', content: 'Legacy spurning' },
      { role: 'assistant', content: full },
    ];

    const merged = mergeHistoryWithLocal(history, local);
    expect(merged).toHaveLength(2);
    expect(merged[1].content).toBe(full);

    // A different user turn is not the same turn, so the prefix is not a match.
    const otherTurn = mergeHistoryWithLocal(history, [
      { role: 'user', content: 'Önnur spurning' },
      { role: 'assistant', content: full },
    ]);
    expect(otherTurn.filter((m) => m.role === 'assistant')).toHaveLength(2);
  });

  it('is idempotent after reconciling a full local answer', () => {
    const full = longAnswer(1500, 'ENDI');
    const history = [
      { role: 'user', content: 'Q', messageId: 'u8' },
      { role: 'assistant', content: truncated(full, 1200), messageId: 'a8' },
    ];
    const local = [
      { role: 'user', content: 'Q', messageId: 'u8' },
      { role: 'assistant', content: full, messageId: 'a8' },
    ];
    const once = mergeHistoryWithLocal(history, local);
    expect(mergeHistoryWithLocal(history, once)).toEqual(once);
  });
});

/**
 * Identity authority. A stable `messageId` is the durable message's identity,
 * so exact role+content must never collapse two turns that HOLD different ids.
 * The rejected implementation matched step 2 by text alone: a newer turn sent
 * during a delayed first read replaced the older durable turn whenever the text
 * happened to be identical.
 */
describe('mergeHistoryWithLocal — stable identity outranks content', () => {
  it('keeps an older durable turn and a newer identical live turn as four messages', () => {
    const history = [
      { role: 'user', content: 'Sama spurning', messageId: 'u1' },
      { role: 'assistant', content: 'Sama svar', messageId: 'a1' },
    ];
    const local = [
      { role: 'user', content: 'Sama spurning', messageId: 'u2' },
      { role: 'assistant', content: 'Sama svar', messageId: 'a2' },
    ];

    const merged = mergeHistoryWithLocal(history, local);
    expect(merged).toHaveLength(4);
    expect(merged.map((message) => message.messageId)).toEqual(['u1', 'a1', 'u2', 'a2']);
    expect(merged.map((message) => message.content)).toEqual([
      'Sama spurning',
      'Sama svar',
      'Sama spurning',
      'Sama svar',
    ]);
  });

  it('keeps both assistant turns when different user turns share the same answer text', () => {
    const history = [
      { role: 'user', content: 'Spurning eitt', messageId: 'u3' },
      { role: 'assistant', content: 'SAMA SVAR', messageId: 'a3' },
    ];
    const local = [
      { role: 'user', content: 'Spurning tvö', messageId: 'u4' },
      { role: 'assistant', content: 'SAMA SVAR', messageId: 'a4' },
    ];

    const merged = mergeHistoryWithLocal(history, local);
    expect(merged.filter((message) => message.role === 'assistant')).toHaveLength(2);
    expect(merged.map((message) => message.messageId)).toEqual(['u3', 'a3', 'u4', 'a4']);
  });

  it('does not let shared assistant text merge across different legacy user turns', () => {
    // No ids on either side: the fallback must stay position-scoped, so a
    // greedy text search cannot attach the older answer to the newer turn.
    const history = [
      { role: 'user', content: 'Spurning eitt' },
      { role: 'assistant', content: 'SAMA SVAR' },
    ];
    const local = [
      { role: 'user', content: 'Spurning tvö' },
      { role: 'assistant', content: 'SAMA SVAR' },
    ];

    const merged = mergeHistoryWithLocal(history, local);
    expect(merged).toHaveLength(4);
    expect(merged.map((message) => message.content)).toEqual([
      'Spurning eitt',
      'SAMA SVAR',
      'Spurning tvö',
      'SAMA SVAR',
    ]);
  });

  it('uses the stable id even when full and durable answers are not truncation-shaped', () => {
    // Same id IS the same message: content is not allowed to veto identity.
    const history = [
      { role: 'user', content: 'Q', messageId: 'u5' },
      { role: 'assistant', content: 'SHORT DURABLE COPY', messageId: 'a5' },
    ];
    const local = [
      { role: 'user', content: 'Q', messageId: 'u5' },
      { role: 'assistant', content: 'A COMPLETELY DIFFERENT, LONGER LIVE ANSWER', messageId: 'a5' },
    ];

    const merged = mergeHistoryWithLocal(history, local);
    expect(merged).toHaveLength(2);
    expect(merged[1].content).toBe('A COMPLETELY DIFFERENT, LONGER LIVE ANSWER');
  });

  it('never merges two distinct stable ids that share a long text prefix', () => {
    const prefix = 'Langur sameiginlegur texti um steypu, burð og öryggi. '.repeat(20);
    const history = [
      { role: 'user', content: 'Fyrri spurning', messageId: 'u6' },
      { role: 'assistant', content: `${prefix}…`, messageId: 'a6' },
    ];
    const local = [
      { role: 'user', content: 'Seinni spurning', messageId: 'u7' },
      { role: 'assistant', content: `${prefix}SEINNA SVAR`, messageId: 'a7' },
    ];

    const merged = mergeHistoryWithLocal(history, local);
    expect(merged).toHaveLength(4);
    expect(merged.filter((message) => message.role === 'assistant')).toHaveLength(2);
  });

  it('reconciles a claim correction only with the turn that carries its id', () => {
    const correction = '\n\n⚠️ Leiðrétting: Ekkert var gert. Nothing was changed.';
    // The durable correction has a stable id …
    const history = [
      { role: 'user', content: 'Lokaðu verkefninu', messageId: 'u9' },
      { role: 'assistant', content: 'FYRRA SVAR', messageId: 'a9' },
      { role: 'assistant', kind: 'claim_correction', content: correction, messageId: 'c9' },
    ];
    // … and the live answer that carries it is the SECOND turn, which declares
    // that same correction id. The first turn's inline copy is a different one.
    const local = [
      { role: 'user', content: 'Lokaðu verkefninu', messageId: 'u9' },
      {
        role: 'assistant',
        content: `FYRRA SVAR${correction}`,
        messageId: 'a9',
        metadata: {
          claimCorrection: correction,
          turnMessageIds: { userMessageId: 'u9', assistantMessageId: 'a9', correctionMessageId: 'c-other' },
        },
      },
      { role: 'user', content: 'Önnur beiðni', messageId: 'u10' },
      {
        role: 'assistant',
        content: `SEINNA SVAR${correction}`,
        messageId: 'a10',
        metadata: {
          claimCorrection: correction,
          turnMessageIds: { userMessageId: 'u10', assistantMessageId: 'a10', correctionMessageId: 'c9' },
        },
      },
    ];

    const merged = mergeHistoryWithLocal(history, local);
    // The durable correction row is not rendered again: its id was found on the
    // live turn that owns it. The correction text still appears once per turn.
    expect(merged.filter((message) => message.kind === 'claim_correction')).toHaveLength(0);
    expect(merged).toHaveLength(4);
  });

  it('does not suppress a durable correction when the live copy carries no id', () => {
    // Stable identity may not be overridden by text: without the correction id
    // on the live side, the two copies are AMBIGUOUS, and the correction is
    // retained rather than silently deleted.
    const correction = '\n\n⚠️ Leiðrétting: Ekkert var gert. Nothing was changed.';
    const history = [
      { role: 'user', content: 'Lokaðu verkefninu', messageId: 'u11' },
      { role: 'assistant', content: 'FYRRA SVAR', messageId: 'a11' },
      { role: 'assistant', kind: 'claim_correction', content: correction, messageId: 'c11' },
    ];
    const local = [
      { role: 'user', content: 'Lokaðu verkefninu', messageId: 'u11' },
      {
        role: 'assistant',
        content: `FYRRA SVAR${correction}`,
        messageId: 'a11',
        metadata: { claimCorrection: correction },
      },
    ];

    const merged = mergeHistoryWithLocal(history, local);
    expect(merged.filter((message) => message.kind === 'claim_correction')).toHaveLength(1);
  });

  it('keeps legacy id-less rows in conservative order', () => {
    const history = [
      { role: 'user', content: 'Gömul spurning' },
      { role: 'assistant', content: 'GAMALT SVAR' },
    ];
    const local = [
      { role: 'user', content: 'Ný spurning' },
      { role: 'assistant', content: 'NÝTT SVAR' },
    ];

    const merged = mergeHistoryWithLocal(history, local);
    expect(merged.map((message) => message.content)).toEqual([
      'Gömul spurning',
      'GAMALT SVAR',
      'Ný spurning',
      'NÝTT SVAR',
    ]);
  });

  it('is idempotent for the identical-text identity case', () => {
    const history = [
      { role: 'user', content: 'Sama spurning', messageId: 'u12' },
      { role: 'assistant', content: 'Sama svar', messageId: 'a12' },
    ];
    const local = [
      { role: 'user', content: 'Sama spurning', messageId: 'u13' },
      { role: 'assistant', content: 'Sama svar', messageId: 'a13' },
    ];

    const once = mergeHistoryWithLocal(history, local);
    expect(mergeHistoryWithLocal(history, once)).toEqual(once);
    expect(mergeHistoryWithLocal(history, mergeHistoryWithLocal(history, once))).toEqual(once);
  });

  it('keeps two conversation identities independent', () => {
    // The merge is per conversation: identical text in two different scopes must
    // not consume the other scope's message.
    const historyA = [
      { role: 'user', content: 'SAMA SPURNING', messageId: 'u-a1' },
      { role: 'assistant', content: 'SAMA SVAR', messageId: 'a-a1' },
    ];
    const localA = [
      { role: 'user', content: 'SAMA SPURNING', messageId: 'u-a2' },
      { role: 'assistant', content: 'SAMA SVAR', messageId: 'a-a2' },
    ];
    const historyB = [
      { role: 'user', content: 'SAMA SPURNING', messageId: 'u-b1' },
      { role: 'assistant', content: 'SAMA SVAR', messageId: 'a-b1' },
    ];
    const localB = [
      { role: 'user', content: 'NÝ B', messageId: 'u-b2' },
      { role: 'assistant', content: 'NÝTT SVAR B', messageId: 'a-b2' },
    ];

    const mergedA = mergeHistoryWithLocal(historyA, localA);
    const mergedB = mergeHistoryWithLocal(historyB, localB);

    expect(mergedA.map((message) => message.messageId)).toEqual(['u-a1', 'a-a1', 'u-a2', 'a-a2']);
    expect(mergedB.map((message) => message.messageId)).toEqual(['u-b1', 'a-b1', 'u-b2', 'a-b2']);
    expect(mergedA.some((message) => message.messageId?.startsWith('u-b'))).toBe(false);
    expect(mergedB.some((message) => message.messageId?.startsWith('u-a'))).toBe(false);
  });
});

/**
 * Legacy tail idempotence. A repeated trailing block may only be removed when
 * every message in it is identified by a stable `messageId` that also appears in
 * the retained block and in the durable suffix. Equal `(role, content)` is NOT
 * identity: two ID-less messages saying the same thing are two messages.
 *
 * The rejected implementation compared `role + content` when no id existed, so
 * the first merge deleted one legitimate legacy message and the second merge
 * restored it — the merge was not idempotent and could hide real content.
 */
describe('mergeHistoryWithLocal — legacy repeated tail is retained', () => {
  it('retains two identical ID-less assistant messages and is idempotent', () => {
    const history = [msg('assistant', 'SAMA SVAR'), msg('assistant', 'SAMA SVAR')];
    const local = [msg('assistant', 'SAMA SVAR'), msg('assistant', 'SAMA SVAR')];

    const once = mergeHistoryWithLocal(history, local);
    expect(once).toHaveLength(2);
    expect(once.map((message) => message.content)).toEqual(['SAMA SVAR', 'SAMA SVAR']);
    expect(mergeHistoryWithLocal(history, once)).toEqual(once);
  });

  it('retains two identical ID-less user messages and is idempotent', () => {
    const history = [msg('user', 'ENDURTEKIÐ'), msg('user', 'ENDURTEKIÐ')];
    const local = [msg('user', 'ENDURTEKIÐ'), msg('user', 'ENDURTEKIÐ')];

    const once = mergeHistoryWithLocal(history, local);
    expect(once).toHaveLength(2);
    expect(once.map((message) => message.content)).toEqual(['ENDURTEKIÐ', 'ENDURTEKIÐ']);
    expect(mergeHistoryWithLocal(history, once)).toEqual(once);
  });

  it('keeps a repeated ID-less user/assistant block stable across merges', () => {
    const block = [msg('user', 'ENDURTEKIÐ SPURNING'), msg('assistant', 'SAMA SVAR')];
    const history = [...block, ...block];
    const local = [...block, ...block];

    const once = mergeHistoryWithLocal(history, local);
    expect(once).toHaveLength(4);
    expect(once.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    expect(mergeHistoryWithLocal(history, once)).toEqual(once);
  });

  it('never removes a mixed stable-ID and ID-less repeated tail', () => {
    const block = [
      { role: 'user', content: 'Q', messageId: 'u-mixed' },
      { role: 'assistant', content: 'A' },
    ];
    const history = [...block];
    const local = [...block, ...block];

    const merged = mergeHistoryWithLocal(history, local);
    expect(merged).toHaveLength(4);
    expect(merged.map((message) => message.content)).toEqual(['Q', 'A', 'Q', 'A']);
    expect(mergeHistoryWithLocal(history, merged)).toEqual(merged);
  });

  it('deduplicates a repeated tail whose stable ids match on both sides', () => {
    const history = [
      { role: 'user', content: 'Q', messageId: 'u-dup' },
      { role: 'assistant', content: 'A', messageId: 'a-dup' },
    ];
    const local = [...history, ...history];

    const merged = mergeHistoryWithLocal(history, local);
    expect(merged).toHaveLength(2);
    expect(merged.map((message) => message.messageId)).toEqual(['u-dup', 'a-dup']);
    expect(mergeHistoryWithLocal(history, merged)).toEqual(merged);
  });

  it('retains two distinct stable ids that carry identical content', () => {
    const transcript = [
      { role: 'user', content: 'SAMA SPURNING', messageId: 'u-one' },
      { role: 'assistant', content: 'SAMA SVAR', messageId: 'a-one' },
      { role: 'user', content: 'SAMA SPURNING', messageId: 'u-two' },
      { role: 'assistant', content: 'SAMA SVAR', messageId: 'a-two' },
    ];

    const merged = mergeHistoryWithLocal(transcript, transcript);
    expect(merged).toHaveLength(4);
    expect(merged.map((message) => message.messageId)).toEqual(['u-one', 'a-one', 'u-two', 'a-two']);
    expect(mergeHistoryWithLocal(transcript, merged)).toEqual(merged);
  });
});
