/**
 * CHARACTERIZATION — the CURRENT write-language behaviour, pinned.
 *
 * This suite exists for the Commit-1 extraction
 * (`atlasRuntime/writeLanguage.ts`): the Icelandic write-language discovery and
 * context logic was moved into ONE pure neutral-evidence module while the policy
 * layers (`classifyTurn`, `deriveWriteEnvelope`, `checkWriteAuthority`,
 * `hasExplicitWriteRequest`) kept their current semantics. Nothing here makes
 * Atlas semantically better yet — the known homograph false positives are
 * DELIBERATELY still present, and this suite pins them so the future
 * policy-change commit can prove the improvement against a frozen baseline.
 *
 * For every case it records:
 *   • classifyTurn   — verb, writeKind, noWrite, registers;
 *   • deriveWriteEnvelope — unrestricted, registers, kinds, noWrite, proposalOnly;
 *   • hasExplicitWriteRequest — the review-turn permission;
 * and, where applicable, `checkWriteAuthority` for a representative model write.
 *
 * It also proves NON-VACUITY both ways:
 *   • the frozen STATE-PARTICIPLE fix is still correct
 *     ("Hver er skráður á verkþáttinn?" is a READ), and
 *   • the known UNFIXED homograph defect is still present
 *     ("Sýndu mér skrána." is still classified as a write/create).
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
    message: 'Vistaðu skjalið.',
    verb: 'converse',
    writeKind: 'unknown',
    noWrite: false,
    registers: ['notebook'],
    unrestricted: true,
    envRegisters: ['notebook'],
    kinds: [],
    proposalOnly: false,
    explicitWrite: false,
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

  // ── Homographs: the KNOWN UNFIXED false positives ─────────────────────────
  {
    group: 'homograph',
    message: 'Sýndu mér skrána.',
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
    group: 'homograph',
    message: 'Hvað stendur í skránni?',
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
    group: 'homograph',
    message: 'Sýndu mér uppfært skjal.',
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
    group: 'homograph',
    message: 'Hvar er uppfærða skjalið?',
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
    group: 'homograph',
    message: 'Sýndu mér færsluna.',
    verb: 'write',
    writeKind: 'unknown',
    noWrite: false,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: [],
    proposalOnly: false,
    explicitWrite: true,
  },
  {
    group: 'homograph',
    message: 'Hvaða færsla er nýjust?',
    verb: 'write',
    writeKind: 'unknown',
    noWrite: false,
    registers: [],
    unrestricted: true,
    envRegisters: [],
    kinds: [],
    proposalOnly: false,
    explicitWrite: true,
  },
  {
    group: 'homograph',
    message: 'Sýndu mér merkinguna.',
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
    group: 'homograph',
    message: 'Hvaða merki er á teikningunni?',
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

describe('non-vacuity — frozen fix vs unfixed defect', () => {
  it('the KNOWN UNFIXED homograph still classifies as a write/create (Commit 1 preserves it)', () => {
    // This is the CURRENT, INCORRECT result — a read request read as a create.
    // Commit 1 deliberately does not fix it; the future policy change will.
    const intent = classifyTurn('Sýndu mér skrána.');
    expect(intent.verb).toBe('write');
    expect(intent.writeKind).toBe('create');

    const env = deriveWriteEnvelope('Sýndu mér skrána.', intent);
    // No register named → the envelope WIDENS, so a create is authorised.
    expect(env.unrestricted).toBe(true);
    expect(checkWriteAuthority('create_rfi', env).allowed).toBe(true);
  });

  it('the homograph would fail if the state fix had been generalised to it', () => {
    // "skrána" is a noun here, not a copula-governed participle, so the state
    // exclusion correctly does NOT fire — recording WHY the defect remains.
    const occ = findWriteOccurrences('Sýndu mér skrána.', [
      new RegExp(`(?<!\\p{L})(?:${ICELANDIC_WRITE_STEMS})\\p{L}*`, 'iu'),
    ]);
    expect(occ.length).toBeGreaterThan(0);
    expect(occ.some((o) => o.stateDescription)).toBe(false);
    expect(occ.some((o) => o.negated)).toBe(false);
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
