/**
 * P3 — pre-fix eviction reproduction (evidence, not a test).
 *
 * The removed durable path called `trimConversationMessages` on every save. This
 * runs the SAME rule on disposable arrays and records exact before/after counts,
 * ids and hashes, so the P3 change is provably non-vacuous. The function is still
 * exported because the localStorage MIRROR legitimately uses it (P3); the
 * durable store no longer does.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONVERSATION_RETENTION,
  trimConversationMessages,
} from '../src/renderer/lib/conversationRetention';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(HERE, '..', 'docs', 'acceptance-evidence', '2026-11-02-one-atlas-durable-retention');
const sha = (text: string) => createHash('sha256').update(String(text), 'utf8').digest('hex');

type Msg = { role: string; content: string; messageId: string };
const ids = (list: Msg[]) => list.map((m) => m.messageId);

// Case 1 — 201 messages: the message-count axis.
const count201: Msg[] = Array.from({ length: 201 }, (_, i) => ({
  role: 'user',
  content: `m${i}`,
  messageId: `msg_${i}`,
}));
const countResult = trimConversationMessages(count201);

// Case 2 — >200,000 characters with an early completed answer: the char axis.
const early: Msg = {
  role: 'assistant',
  content: `EARLY-${'A'.repeat(6_300)}`,
  messageId: 'msg_early',
};
const longChars: Msg[] = [
  early,
  ...Array.from({ length: 110 }, (_, i) => ({
    role: 'user',
    content: `F${i}-${'x'.repeat(1_995)}`,
    messageId: `msg_f${i}`,
  })),
];
const charResult = trimConversationMessages(longChars);

const report = {
  measuredAt: new Date().toISOString(),
  policy: CONVERSATION_RETENTION,
  note:
    'This is the rule the REMOVED durable path applied on every save. P3 keeps it for the renderer mirror only; ai_conversations no longer calls it.',
  countAxis: {
    beforeCount: count201.length,
    beforeFirstId: count201[0].messageId,
    beforeLastId: count201[201 - 1].messageId,
    afterCount: countResult.messages.length,
    afterFirstId: countResult.messages[0]?.messageId ?? null,
    afterLastId: countResult.messages.at(-1)?.messageId ?? null,
    dropped: countResult.dropped,
    oldestMessageEvicted: countResult.messages[0]?.messageId !== count201[0].messageId,
    oldestContentBefore: sha(count201[0].content),
    oldestContentAfter: sha(countResult.messages[0]?.content ?? ''),
  },
  charAxis: {
    beforeCount: longChars.length,
    beforeChars: longChars.reduce((n, m) => n + m.content.length, 0),
    afterCount: charResult.messages.length,
    afterChars: charResult.messages.reduce((n, m) => n + m.content.length, 0),
    dropped: charResult.dropped,
    earlyAnswerPresentAfter: charResult.messages.some((m) => m.messageId === 'msg_early'),
    earlyHashBefore: sha(early.content),
    earlyHashAfter:
      sha(charResult.messages.find((m) => m.messageId === 'msg_early')?.content ?? 'ABSENT'),
  },
};

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, 'retention-reproduction.json'), JSON.stringify(report, null, 2), 'utf8');
console.log(JSON.stringify(report, null, 2));
