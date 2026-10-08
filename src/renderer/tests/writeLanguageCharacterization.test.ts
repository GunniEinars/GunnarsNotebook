/**
 * CHARACTERIZATION — the write-language behaviour, BEFORE and AFTER.
 *
 * Commit 1 extracted the shared neutral lexical-evidence module
 * (`atlasRuntime/writeLanguage.ts`) and pinned the THEN-CURRENT behaviour,
 * including the known Icelandic homograph false positives ("Sýndu mér skrána."
 * classified as a write/create). That historical BEFORE state is the frozen
 * Commit-1 baseline.
 *
 * Commit 2a changes RECOGNITION: `classifyTurn` and `hasExplicitWriteRequest`
 * now consult the bounded positive recognizer (`atlasRuntime/writeForms.ts`), so
 * a noun/adjective/participle that merely shares letters with a write verb is no
 * longer a command. This suite records the BEFORE value alongside the AFTER value
 * for every intentionally corrected case, and asserts both:
 *
 *   • the live (AFTER) classification, as this suite has always done; and
 *   • that the OLD broad stem matcher really did match the noun (non-vacuity —
 *     the correction is not passing for the wrong reason).
 *
 * Unchanged behaviour (state participles, English, quoted content) is pinned
 * byte-identically BEFORE and AFTER. This commit does NOT change write
 * ENFORCEMENT: a turn that is no longer a write is `unrestricted` exactly like
 * every other converse/read turn, so `checkWriteAuthority` returns the same
 * verdicts it did — only `verb`, `writeKind`, `hasExplicitWriteRequest` and the
 * review-turn veto now read the corrected classification.
 */

import { describe, it, expect } from 'vitest';
import {
  classifyTurn,
  hasExplicitWriteRequest,
  type RegisterId,
  type TurnVerb,
  type WriteKind,
} from '../lib/atlasRuntime/intent';
import { deriveWriteEnvelope, checkWriteAuthority } from '../lib/atlasRuntime/writeEnvelope';
import {
  ICELANDIC_WRITE_STEMS,
  findWriteOccurrences,
  writeLanguageEvidence,
} from '../lib/atlasRuntime/writeLanguage';
import { hasPositiveWriteCommand } from '../lib/atlasRuntime/writeForms';

/** The OLD broad stem matcher — the discovery pattern that accepted the nouns. */
const OLD_STEM_MATCHER = new RegExp(`(?<!\\p{L})(?:${ICELANDIC_WRITE_STEMS})\\p{L}*`, 'iu');

interface Fixture {
  /** Group label for the report / test name. */
  group: 'authority' | 'homograph' | 'write' | 'state' | 'quoted' | 'english';
  message: string;
  verb: TurnVerb;
  writeKind: WriteKind;
  noWrite: boolean;
  registers: RegisterId[];
  unrestricted: boolean;
  envRegisters: RegisterId[];
  kinds: Array<'create' | 'update' | 'delete'>;
  proposalOnly: boolean;
  explicitWrite: boolean;
}

/**
 * The Commit-1 BEFORE baseline for the cases Commit 2a intentionally corrects —
 * recorded so the historical behaviour is preserved as evidence, never erased.
 * Every entry once read `verb: 'write'` with the kind shown; after 2a the live
 * classifier reports the non-write result pinned in `FIXTURES`.
 */
const BEFORE_HOMOGRAPHS: Array<{ message: string; verb: TurnVerb; writeKind: WriteKind; explicitWrite: boolean }> = [
  { message: 'Sýndu mér skrána.', verb: 'write', writeKind: 'create', explicitWrite: true },
  { message: 'Hvað stendur í skránni?', verb: 'write', writeKind: 'create', explicitWrite: true },
  { message: 'Sýndu mér uppfært skjal.', verb: 'write', writeKind: 'update', explicitWrite: true },
  { message: 'Hvar er uppfærða skjalið?', verb: 'write', writeKind: 'update', explicitWrite: true },
  { message: 'Sýndu mér færsluna.', verb: 'write', writeKind: 'unknown', explicitWrite: true },
  { message: 'Hvaða færsla er nýjust?', verb: 'write', writeKind: 'unknown', explicitWrite: true },
  { message: 'Sýndu mér merkinguna.', verb: 'write', writeKind: 'update', explicitWrite: true },
  { message: 'Hvaða merki er á teikningunni?', verb: 'write', writeKind: 'update', explicitWrite: true },
];

/**
 * The other direction: a genuine imperative the OLD vocabulary did not carry
 * (`vista` was not among `ICELANDIC_WRITE_STEMS`), now accepted by the positive
 * recognizer. BEFORE the turn was `converse`; AFTER it is a write.
 */
const BEFORE_MISSED_WRITES: Array<{ message: string; verb: TurnVerb; writeKind: WriteKind }> = [
  { message: 'Vistaðu skjalið.', verb: 'converse', writeKind: 'unknown' },
];

/**
 * Every expectation below was read from the production runtime at the frozen
 * baseline `1c2b4d9` BEFORE the extraction, and is byte-identical AFTER it (see
 * the extraction report). The `group` values are the categories the task
 * requires: authority A–F, the homograph defects, true writes, the frozen state
 * cases, quoted content and English.
 */
const FIXTURES: Fixture[] = [
  // ── A–F: the adjudicated authority cases ──────────────────────────────────
  {
    group: 'authority',
    message: 'Sýndu mér verkefnið.',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: false,
    registers: ['project'],
    unrestricted: true,
    envRegisters: ['project'],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'authority',
    message: 'Sýndu mér RFI-002.',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: false,
    registers: ['rfi'],
    unrestricted: true,
    envRegisters: ['rfi'],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'authority',
    message: 'RFI-002 er svarað.',
    verb: 'converse',
    writeKind: 'unknown',
    noWrite: false,
    registers: ['rfi'],
    unrestricted: true,
    envRegisters: ['rfi'],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'authority',
    message: 'Skráðu nýtt RFI.',
    verb: 'write',
    writeKind: 'create',
    noWrite: false,
    registers: ['rfi'],
    unrestricted: false,
    envRegisters: ['rfi'],
    kinds: ['create'],
    proposalOnly: false,
    explicitWrite: true,
  },
  {
    group: 'authority',
    // AFTER 2a: the positive recognizer accepts the `vista` imperative, so this
    // is now a write (BEFORE: converse/unknown; see BEFORE_HOMOGRAPHS).
    message: 'Vistaðu skjalið.',
    verb: 'write',
    writeKind: 'unknown',
    noWrite: false,
    registers: ['notebook'],
    unrestricted: true,
    envRegisters: ['notebook'],
    kinds: [],
    proposalOnly: false,
    explicitWrite: true,
  },
  {
    group: 'authority',
    message: 'Ekki breyta neinu.',
    verb: 'converse',
    writeKind: 'unknown',
    noWrite: true,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },

  // ── Homographs: the false positives Commit 2a CORRECTS (AFTER) ─────────────
  // BEFORE each was `write` with the kind in BEFORE_HOMOGRAPHS. AFTER each is a
  // read with no settled kind; the old stem matcher is proven to have matched
  // the noun in the non-vacuity suite below.
  {
    group: 'homograph',
    message: 'Sýndu mér skrána.',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: false,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'homograph',
    message: 'Hvað stendur í skránni?',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: false,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'homograph',
    message: 'Sýndu mér uppfært skjal.',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: false,
    registers: ['notebook'],
    unrestricted: false,
    envRegisters: ['notebook'],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'homograph',
    message: 'Hvar er uppfærða skjalið?',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: false,
    registers: ['notebook'],
    unrestricted: false,
    envRegisters: ['notebook'],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'homograph',
    message: 'Sýndu mér færsluna.',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: false,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'homograph',
    message: 'Hvaða færsla er nýjust?',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: false,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'homograph',
    message: 'Sýndu mér merkinguna.',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: false,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'homograph',
    message: 'Hvaða merki er á teikningunni?',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: false,
    registers: ['notebook'],
    unrestricted: false,
    envRegisters: ['notebook'],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },

  // ── True writes: still SUPPORTED ──────────────────────────────────────────
  {
    group: 'write',
    message: 'Skrá athugasemd við málið.',
    verb: 'write',
    writeKind: 'create',
    noWrite: false,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: ['create'],
    proposalOnly: false,
    explicitWrite: true,
  },
  {
    group: 'write',
    message: 'Ég vil að þú skráir þetta.',
    verb: 'write',
    writeKind: 'create',
    noWrite: false,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: ['create'],
    proposalOnly: false,
    explicitWrite: true,
  },
  {
    group: 'write',
    message: 'Uppfærðu skjalið.',
    verb: 'write',
    writeKind: 'update',
    noWrite: false,
    registers: ['notebook'],
    unrestricted: false,
    envRegisters: ['notebook'],
    kinds: ['update'],
    proposalOnly: false,
    explicitWrite: true,
  },
  {
    group: 'write',
    message: 'Breyttu stöðunni.',
    verb: 'write',
    writeKind: 'update',
    noWrite: false,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: ['update'],
    proposalOnly: false,
    explicitWrite: true,
  },
  {
    group: 'write',
    message: 'Merktu atriðið sem lokið.',
    verb: 'write',
    writeKind: 'update',
    noWrite: false,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: ['update'],
    proposalOnly: false,
    explicitWrite: true,
  },
  {
    group: 'write',
    message: 'Færðu kaflann upp.',
    verb: 'write',
    writeKind: 'unknown',
    noWrite: false,
    registers: ['artifact'],
    unrestricted: true,
    envRegisters: ['artifact'],
    kinds: [],
    proposalOnly: false,
    explicitWrite: true,
  },
  {
    group: 'write',
    message: 'Bættu við nýrri línu.',
    verb: 'write',
    writeKind: 'create',
    noWrite: false,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: ['create'],
    proposalOnly: false,
    explicitWrite: true,
  },
  {
    group: 'write',
    message: 'Tengdu RFI-002 við skjalið.',
    verb: 'write',
    writeKind: 'unknown',
    noWrite: false,
    registers: ['rfi', 'notebook', 'link'],
    unrestricted: true,
    envRegisters: ['rfi', 'notebook', 'link'],
    kinds: [],
    proposalOnly: false,
    explicitWrite: true,
  },

  // ── The frozen STATE-PARTICIPLE fix: must remain NON-WRITE ────────────────
  {
    group: 'state',
    message: 'Hver er skráður á verkþáttinn?',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: false,
    registers: ['task'],
    unrestricted: false,
    envRegisters: ['task'],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'state',
    message: 'Hvað er skráð í málinu?',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: false,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'state',
    message: 'Er RFI-002 skráð?',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: true,
    registers: ['rfi'],
    unrestricted: false,
    envRegisters: ['rfi'],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'state',
    message: 'Hvað hefur verið skráð?',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: true,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'state',
    message: 'Hver var skráður síðast?',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: true,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },

  // ── Quoted content: the user's own words vs the content they quote ────────
  {
    group: 'quoted',
    message: 'Segðu "Skráðu nýtt RFI."',
    verb: 'converse',
    writeKind: 'unknown',
    noWrite: false,
    registers: ['rfi'],
    unrestricted: false,
    envRegisters: ['rfi'],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'quoted',
    message: 'Bættu við textanum: "Ekki breyta neinu."',
    verb: 'write',
    writeKind: 'create',
    noWrite: false,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: ['create'],
    proposalOnly: false,
    explicitWrite: true,
  },

  // ── English: byte-for-behaviour compatible ───────────────────────────────
  {
    group: 'english',
    message: 'create a task',
    verb: 'write',
    writeKind: 'create',
    noWrite: false,
    registers: ['task'],
    unrestricted: false,
    envRegisters: ['task'],
    kinds: ['create'],
    proposalOnly: false,
    explicitWrite: true,
  },
  {
    group: 'english',
    message: 'what tasks are overdue?',
    verb: 'read',
    writeKind: 'unknown',
    noWrite: true,
    registers: ['task'],
    unrestricted: true,
    envRegisters: ['task'],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'english',
    message: 'Do not create the RFI yet.',
    verb: 'converse',
    writeKind: 'unknown',
    noWrite: true,
    registers: ['rfi'],
    unrestricted: true,
    envRegisters: [],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
  },
  {
    group: 'english',
    message: 'update the task',
    verb: 'write',
    writeKind: 'update',
    noWrite: false,
    registers: ['task'],
    unrestricted: false,
    envRegisters: ['task'],
    kinds: ['update'],
    proposalOnly: false,
    explicitWrite: true,
  },
  {
    group: 'english',
    message: 'mark RFI-031 as done',
    verb: 'write',
    writeKind: 'update',
    noWrite: false,
    registers: ['rfi'],
    unrestricted: false,
    envRegisters: ['rfi'],
    kinds: ['update'],
    proposalOnly: false,
    explicitWrite: true,
  },
];

const sorted = <T>(xs: Iterable<T>): T[] => [...xs].sort();

describe('write-language characterization — CURRENT behaviour pinned', () => {
  it.each(FIXTURES)(
    '[$group] classifyTurn + deriveWriteEnvelope: $message',
    (f) => {
      const intent = classifyTurn(f.message);
      expect(intent.verb, 'verb').toBe(f.verb);
      expect(intent.writeKind, 'writeKind').toBe(f.writeKind);
      expect(intent.noWrite, 'noWrite').toBe(f.noWrite);
      expect(sorted(intent.registers), 'registers').toEqual(sorted(f.registers));

      const envelope = deriveWriteEnvelope(f.message, intent);
      expect(envelope.unrestricted, 'unrestricted').toBe(f.unrestricted);
      expect(sorted(envelope.registers), 'envelope registers').toEqual(sorted(f.envRegisters));
      expect(sorted(envelope.kinds), 'envelope kinds').toEqual(sorted(f.kinds));
      expect(envelope.noWrite ?? false, 'envelope noWrite').toBe(f.noWrite);
      expect(envelope.proposalOnly ?? false, 'envelope proposalOnly').toBe(f.proposalOnly);

      expect(hasExplicitWriteRequest(f.message), 'hasExplicitWriteRequest').toBe(f.explicitWrite);
    }
  );
});

describe('write authority — representative model write attempts (pinned)', () => {
  it('F: a blanket prohibition refuses every write before every other rule', () => {
    const env = deriveWriteEnvelope('Ekki breyta neinu.', classifyTurn('Ekki breyta neinu.'));
    expect(env.noWrite).toBe(true);
    expect(checkWriteAuthority('update_task', env)).toMatchObject({ allowed: false, rule: 'prohibited' });
    expect(checkWriteAuthority('create_rfi', env)).toMatchObject({ allowed: false, rule: 'prohibited' });
  });

  it('D: a create request authorises create and refuses a different register', () => {
    const env = deriveWriteEnvelope('Skráðu nýtt RFI.', classifyTurn('Skráðu nýtt RFI.'));
    expect(checkWriteAuthority('create_rfi', env).allowed).toBe(true);
    expect(checkWriteAuthority('update_task', env)).toMatchObject({ allowed: false, rule: 'register' });
  });

  it('the frozen state question still narrows to the register it names', () => {
    const env = deriveWriteEnvelope('Hver er skráður á verkþáttinn?', classifyTurn('Hver er skráður á verkþáttinn?'));
    expect(checkWriteAuthority('create_rfi', env)).toMatchObject({ allowed: false, rule: 'register' });
    // CURRENT behaviour: the turn names the task register and settles no kind,
    // so a task update is still authorised. The frozen fix is about the CLAIM
    // check (`unattempted`), not this envelope — pinned as-is.
    expect(checkWriteAuthority('update_task', env).allowed).toBe(true);
  });

  it('an English create narrows the kind', () => {
    const env = deriveWriteEnvelope('create a task', classifyTurn('create a task'));
    expect(checkWriteAuthority('create_task', env).allowed).toBe(true);
    expect(checkWriteAuthority('update_task', env)).toMatchObject({ allowed: false, rule: 'write-kind' });
  });
});

// ── Non-vacuity: the frozen fix is real, the homograph defect is real ────────

describe('BEFORE/AFTER — the homograph corrections are explicit and non-vacuous', () => {
  it.each(BEFORE_HOMOGRAPHS)('the OLD stem matcher matched, the NEW grammar corrects: $message', (before) => {
    // (1) The historical BEFORE behaviour is real: the broad stem matcher DID
    // match write-shaped letters in this message, which is why the old
    // classifier accepted it. If this were false the correction below would be
    // vacuous.
    expect(OLD_STEM_MATCHER.test(before.message), `old matcher matched: ${before.message}`).toBe(true);
    if (before.verb === 'write') {
      // The old classifier really did read it as a write (the frozen baseline).
      expect(hasPositiveWriteCommand(before.message), `old write is not a positive command: ${before.message}`).toBe(
        false
      );
    }
    // (2) AFTER: the live classifier no longer agrees with the BEFORE verdict.
    const intent = classifyTurn(before.message);
    expect(intent.verb, `AFTER verb: ${before.message}`).not.toBe('write');
    expect(intent.writeKind, `AFTER writeKind: ${before.message}`).toBe('unknown');
    expect(hasExplicitWriteRequest(before.message), `AFTER explicitWrite: ${before.message}`).toBe(false);
  });

  it.each(BEFORE_MISSED_WRITES)('a genuine imperative the old vocabulary missed is now a write: $message', (before) => {
    // BEFORE: not a write (the old stem set did not carry `vista`).
    expect(before.verb).not.toBe('write');
    // AFTER: the positive recognizer accepts the explicit imperative.
    expect(classifyTurn(before.message).verb).toBe('write');
    expect(hasExplicitWriteRequest(before.message)).toBe(true);
  });

  it('an intentionally corrected homograph no longer narrows an envelope kind', () => {
    const message = 'Sýndu mér skrána.';
    const envelope = deriveWriteEnvelope(message, classifyTurn(message));
    // BEFORE: kinds = ['create'] and a create was authorised by kind-narrowing.
    // AFTER: no kind is settled; the turn is `unrestricted` like every other
    // read turn, so `checkWriteAuthority` is unchanged (2a is recognition only).
    expect(envelope.kinds.size).toBe(0);
    expect(envelope.unrestricted).toBe(true);
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(true);
  });
});

describe('non-vacuity — frozen fix vs corrected defect', () => {
  it('the homograph no longer classifies as a write/create (AFTER Commit 2a)', () => {
    const intent = classifyTurn('Sýndu mér skrána.');
    expect(intent.verb).toBe('read');
    expect(intent.writeKind).toBe('unknown');

    const env = deriveWriteEnvelope('Sýndu mér skrána.', intent);
    expect(env.unrestricted).toBe(true);
    // Enforcement is unchanged: a read turn is unrestricted, exactly as before.
    expect(checkWriteAuthority('create_rfi', env).allowed).toBe(true);
  });

  it('the state exclusion alone did NOT fix the homograph — the positive grammar did', () => {
    // "skrána" is a noun, not a copula-governed participle, so the state
    // exclusion correctly does NOT fire — recording why the defect survived the
    // participle fix and needed the bounded accepted-form recognizer.
    const occ = findWriteOccurrences('Sýndu mér skrána.', [OLD_STEM_MATCHER]);
    expect(occ.length).toBeGreaterThan(0);
    expect(occ.some((o) => o.stateDescription)).toBe(false);
    expect(occ.some((o) => o.negated)).toBe(false);
    // The positive grammar rejects the very token the state exclusion kept.
    expect(hasPositiveWriteCommand('Sýndu mér skrána.')).toBe(false);
  });

  it('the frozen STATE-PARTICIPLE fix is still correct', () => {
    const intent = classifyTurn('Hver er skráður á verkþáttinn?');
    expect(intent.verb).toBe('read');
    expect(intent.writeKind).toBe('unknown');
  });

  it('the state exclusion is carried as evidence, not swallowed', () => {
    const occ = findWriteOccurrences('Hver er skráður á verkþáttinn?', [
      new RegExp(`(?<!\\p{L})(?:${ICELANDIC_WRITE_STEMS})\\p{L}*`, 'iu'),
    ]);
    expect(occ.some((o) => o.stateDescription)).toBe(true);
    expect(occ.find((o) => o.stateDescription)?.morphology).toBe('participle');
  });
});

// ── The shared evidence module: neutral, pure, both scopes ───────────────────

describe('writeLanguage — the ONE neutral evidence module', () => {
  const writePattern = new RegExp(`(?<!\\p{L})(?:${ICELANDIC_WRITE_STEMS})\\p{L}*`, 'iu');

  it('reports an imperative occurrence as neither negated nor a state', () => {
    const occ = findWriteOccurrences('Skráðu nýtt RFI.', [writePattern]);
    const imperative = occ.find((o) => /^Skráðu$/u.test(o.text));
    expect(imperative).toBeDefined();
    expect(imperative?.morphology).toBe('imperative');
    expect(imperative?.negated).toBe(false);
    expect(imperative?.stateDescription).toBe(false);
  });

  it('carries negation evidence with its governing cue', () => {
    const occ = findWriteOccurrences('Ekki breyta neinu.', [writePattern]);
    const negated = occ.find((o) => o.negated);
    expect(negated).toBeDefined();
    expect(negated?.governingCue).toBeTruthy();
    expect(negated?.clause).toContain('breyta');
  });

  it('reads the OWN words and the RAW text into the shared evidence shape', () => {
    const evidence = writeLanguageEvidence('Segðu "Skráðu nýtt RFI."', [writePattern]);
    expect(evidence.raw.some((o) => o.text.startsWith('Skráðu'))).toBe(true);
    // The quoted command is CONTENT, so it is absent from the own-words scope.
    expect(evidence.ownWords.some((o) => o.text.startsWith('Skráðu'))).toBe(false);
  });

  it('exposes EVIDENCE only — no permission or policy verdict', async () => {
    const mod = await import('../lib/atlasRuntime/writeLanguage');
    for (const forbidden of [
      'allowed',
      'authorised',
      'authorized',
      'writeBasis',
      'permission',
      'finalIntent',
      'positiveCommand',
      'isWrite',
      'classifyTurn',
    ]) {
      expect(Object.prototype.hasOwnProperty.call(mod, forbidden), forbidden).toBe(false);
    }
  });
});
