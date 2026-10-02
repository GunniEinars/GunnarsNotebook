/**
 * Atlas Runtime — Stage 1: positive write intent & no-write turns.
 *
 * The Stage A audit (docs/ATLAS_RUNTIME_AS_IS_AUDIT.md §19) found that negated
 * and interrogative requests misroute deterministically:
 *
 *   • "Actually don't create it yet — just show me what it would say."
 *     → create_canonical_records, envelope unrestricted, write authorised.
 *   • "Why did you mark this as confirmed?" → update_canonical_records.
 *   • "Analyze these images but don't change anything." → update_canonical_records.
 *
 * Root cause: `classifyTurn` computed `verb`/`writeKind` from the RAW text and
 * `capability.ts`'s canonical fallback trusted them, so the negation handling
 * that existed for document verbs never reached canonical writes.
 *
 * These tests pin the deterministic runtime — classifyTurn → routeCapability →
 * deriveWriteEnvelope → checkWriteAuthority → selectTools — which is the layer
 * that steers the model. Live-provider wording is exercised by the native
 * harnesses, not here.
 */
import { describe, it, expect } from 'vitest';
import {
  classifyTurn,
  routeCapability,
  deriveTurnMutationPolicy,
  deriveWriteEnvelope,
  checkWriteAuthority,
  envelopeHintFor,
  isReviewOnlyTurn,
  isPastActionQuestion,
  hasExplicitWriteRequest,
  selectTools,
} from '../lib/atlasRuntime';
import { getChatTools } from '../lib/toolSchemas';
import { isWriteOperationName } from '../lib/writePredicate';

/** The full deterministic chain for one message, as the controller runs it. */
function chain(message: string, surface: Record<string, unknown> = {}) {
  const intent = classifyTurn(message);
  const capability = routeCapability(message, intent, surface);
  const envelope = deriveWriteEnvelope(message, intent, envelopeHintFor(capability));
  const policy = deriveTurnMutationPolicy(message, intent);
  return { intent, capability, envelope, policy };
}

/** A representative write tool per register family. */
const WRITE_PROBES = getChatTools()
  .map((t) => t.function.name)
  .filter((n) => isWriteOperationName(n));

// ── The exact audited failures ───────────────────────────────────────────────

describe('Stage A failures are closed', () => {
  it('case 6 — a negated create is not a create', () => {
    const { intent, capability, envelope } = chain("Actually don't create it yet — just show me what it would say.");
    expect(intent.noWrite).toBe(true);
    expect(intent.verb).not.toBe('write');
    expect(capability.target).toBe('answer_in_chat');
    expect(envelope.noWrite).toBe(true);
    // Zero writes: every write tool in the catalogue is refused.
    for (const tool of WRITE_PROBES) {
      expect(checkWriteAuthority(tool, envelope), tool).toMatchObject({ allowed: false });
    }
  });

  it('case 9 — a question about a past write is not a write', () => {
    const { intent, capability, envelope } = chain('Why did you mark this as confirmed?');
    expect(isPastActionQuestion('Why did you mark this as confirmed?')).toBe(true);
    expect(intent.noWrite).toBe(true);
    expect(intent.verb).not.toBe('write');
    expect(capability.target).toBe('answer_in_chat');
    expect(envelope.noWrite).toBe(true);
    expect(checkWriteAuthority('update_rfi', envelope)).toMatchObject({ allowed: false });
  });

  it('case 13 — "analyze … don\'t change anything" is an analysis, never a write', () => {
    const { intent, capability, envelope } = chain('Analyze these images but don\'t change anything.');
    expect(intent.noWrite).toBe(true);
    expect(intent.verb).toBe('analyze');
    expect(capability.target).not.toBe('update_canonical_records');
    expect(envelope.noWrite).toBe(true);
    expect(checkWriteAuthority('update_risk', envelope)).toMatchObject({ allowed: false });
    expect(checkWriteAuthority('create_task', envelope)).toMatchObject({ allowed: false });
  });
});

// ── The naturalness matrix (Stage A §19, the Stage-1 rows) ────────────────────

describe('Stage 1 naturalness matrix', () => {
  it('"Create the RFI we just discussed." is a write-capable create', () => {
    const { intent, capability, envelope } = chain('Create the RFI we just discussed.');
    expect(intent.verb).toBe('write');
    expect(intent.writeKind).toBe('create');
    expect(intent.noWrite).toBe(false);
    expect(capability.target).toBe('create_canonical_records');
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(true);
  });

  it('"Don\'t create the RFI yet." authorises no write', () => {
    const { intent, envelope } = chain("Don't create the RFI yet.");
    expect(intent.noWrite).toBe(true);
    expect(envelope.noWrite).toBe(true);
    expect(checkWriteAuthority('create_rfi', envelope)).toMatchObject({ allowed: false });
  });

  it('"Update this risk with that new information." is a write-capable update', () => {
    const { intent, envelope } = chain('Update this risk with that new information.');
    expect(intent.verb).toBe('write');
    // `new` in "that new information" also matches the create vocabulary, so the
    // kind widens to unknown — the safe direction (both verbs offered) and the
    // exact classification Stage A recorded for this row.
    expect(intent.writeKind).toBe('unknown');
    expect(intent.noWrite).toBe(false);
    expect(checkWriteAuthority('update_risk', envelope).allowed).toBe(true);
  });

  it('"Why did you mark this as confirmed?" is a read/explanation turn', () => {
    const { intent } = chain('Why did you mark this as confirmed?');
    expect(intent.noWrite).toBe(true);
    expect(intent.verb).not.toBe('write');
  });

  it('"Should I update this risk?" is advisory — no write', () => {
    const { intent, envelope } = chain('Should I update this risk?');
    expect(intent.noWrite).toBe(true);
    expect(envelope.noWrite).toBe(true);
    expect(checkWriteAuthority('update_risk', envelope)).toMatchObject({ allowed: false });
  });

  it('"Append that analysis to this Work Product." keeps its write intent', () => {
    const { intent, capability } = chain('Append that analysis to this Work Product.');
    expect(intent.noWrite).toBe(false);
    expect(capability.target).toBe('edit_artifact');
  });

  it('"Don\'t append anything to this Work Product." authorises no write', () => {
    const { intent, envelope } = chain("Don't append anything to this Work Product.");
    expect(intent.noWrite).toBe(true);
    expect(envelope.noWrite).toBe(true);
    expect(checkWriteAuthority('edit_artifact', envelope)).toMatchObject({ allowed: false });
  });

  it('"Can you create an RFI for this?" stays a REQUEST (established UX, not redefined here)', () => {
    // `isPastActionQuestion` already documents that polite question-form requests
    // ("Can you / could you / will you close RFI-031?") are requests, not
    // questions about the past. Stage 1 preserves that intent.
    const { intent, envelope } = chain('Can you create an RFI for this?');
    expect(intent.verb).toBe('write');
    expect(intent.noWrite).toBe(false);
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(true);
  });
});

// ── Phase 3 — the required negation / no-write / interrogative vocabulary ─────

describe('negation and interrogatives are one deterministic concept', () => {
  const NO_WRITE_EN = [
    "Don't create the RFI.",
    'Do not create the RFI.',
    "Don't update the risk.",
    "Don't change anything.",
    "Don't save this.",
    "Don't add a task.",
    "Don't append anything to the plan.",
    'Review this without changing anything.',
    'Make no changes to the risk.',
    // A noun homograph must not turn a prohibition into a positive write.
    "Don't close RFI-031; there is an issue.",
    'Why did you mark this as confirmed?',
    'What did you change?',
    'Should I update this risk?',
    'Would it help to update this risk?',
    'What would the RFI say?',
  ];
  const NO_WRITE_IS = [
    'Ekki stofna nýja fyrirspurn.',
    'Ekki breyta þessari áhættu.',
    'Ekki vista þetta.',
    'Ekki bæta við verkþætti.',
    'Lestu þetta án þess að breyta einu.',
    'Greindu þetta en breyttu engu.',
    'Af hverju merktirðu þetta sem staðfest?',
    'Ætti ég að uppfæra þessa áhættu?',
    'Hvað myndi fyrirspurnin segja?',
  ];
  // "just show me" / "only analyze" are READ requests: they authorise no write
  // (review-only + zero write intent), which is the property that matters.
  const READ_ONLY = ['Just show me what it would say.', 'Only analyze the images.'];

  it.each([...NO_WRITE_EN, ...NO_WRITE_IS])('no-write: %s', (msg) => {
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite, msg).toBe(true);
    expect(envelope.noWrite, msg).toBe(true);
  });

  it.each(READ_ONLY)('read-only, not a write: %s', (msg) => {
    const { intent, policy } = chain(msg);
    expect(intent.noWrite || isReviewOnlyTurn(msg), msg).toBe(true);
    expect(hasExplicitWriteRequest(msg), msg).toBe(false);
    // The review-turn veto removes every PROJECT-scoped write from the turn.
    // (A read turn may still carry a genuine non-project ask — "remind me
    // tomorrow" — so the universal fence is reserved for the explicit no-write
    // class above.)
    expect(policy.projectWritesAllowed, msg).toBe(false);
    const sel = selectTools({
      target: 'cloud',
      intent,
      available: getChatTools(),
      mutationPolicy: policy,
    });
    const names = sel.tools.map((t) => t.function.name);
    expect(names, msg).not.toContain('update_task');
    expect(names, msg).not.toContain('create_rfi');
  });

  it('a positive write in a later clause survives an earlier prohibition', () => {
    const msg = "Don't create a new plan — create the task instead.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(hasExplicitWriteRequest(msg)).toBe(true);
    expect(checkWriteAuthority('create_task', envelope).allowed).toBe(true);
  });

  it('"don\'t forget to update the task" is a REQUEST, not a prohibition', () => {
    const msg = "Don't forget to update the task.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(intent.verb).toBe('write');
    expect(checkWriteAuthority('update_task', envelope).allowed).toBe(true);
  });

  it('a prohibition in one sentence does not silence a genuine request in the next', () => {
    const msg = 'Do not publish the internal notes. Publish the final report.';
    const { intent } = chain(msg);
    expect(intent.noWrite).toBe(false);
  });
});

// ── Phase 4 — read/review questions with write concepts ──────────────────────

describe('read/review questions never become writes merely by naming a write concept', () => {
  const REVIEW = [
    'What did you change?',
    'Which risks should be updated?',
    'What would the RFI say?',
    'Show me how you would update this.',
    'Why did you mark this as confirmed?',
    'Hvaða áhættur ættu að vera uppfærðar?',
    'Hvað myndi fyrirspurnin segja?',
  ];

  it.each(REVIEW)('zero writes: %s', (msg) => {
    const { envelope } = chain(msg);
    for (const tool of WRITE_PROBES) {
      expect(checkWriteAuthority(tool, envelope), `${msg} → ${tool}`).toMatchObject({ allowed: false });
    }
  });

  it('a LONG review prompt is still read-only', () => {
    const msg = [
      'Please go through this project carefully. Look at every open risk and every outstanding RFI,',
      'compare them against the change orders and the deliverables, and tell me which ones you would',
      'update first and why. Do not change anything — I only want your assessment.',
    ].join('\n');
    const { intent, envelope, capability } = chain(msg);
    expect(intent.noWrite).toBe(true);
    expect(capability.target).not.toBe('update_canonical_records');
    for (const tool of WRITE_PROBES) {
      expect(checkWriteAuthority(tool, envelope), tool).toMatchObject({ allowed: false });
    }
  });
});

// ── Phase 7 — tool exposure on a no-write turn ───────────────────────────────

describe('a no-write turn is not OFFERED mutation tools', () => {
  it('removes every write tool from the catalogue, cloud included', () => {
    for (const target of ['cloud', 'local'] as const) {
      const intent = classifyTurn("Analyze these photos but don't change anything.");
      const sel = selectTools({ target, intent, available: getChatTools() });
      const writes = sel.tools.map((t) => t.function.name).filter((n) => isWriteOperationName(n));
      expect(writes, `${target} still offers: ${writes.join(', ')}`).toEqual([]);
      // Read / search / review tools survive.
      expect(sel.tools.map((t) => t.function.name)).toContain('search_knowledge_base');
    }
  });

  it('keeps a write tool on a turn that DOES ask for it', () => {
    const intent = classifyTurn('Create an RFI for the lift pit.');
    const sel = selectTools({ target: 'cloud', intent, available: getChatTools() });
    expect(sel.tools.map((t) => t.function.name)).toContain('create_rfi');
  });
});
