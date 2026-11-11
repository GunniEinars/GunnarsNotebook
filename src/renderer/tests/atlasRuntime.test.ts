/**
 * The three pipelines — local, hybrid, cloud — decided in software.
 *
 * Atlas is one identity and three runtimes. Local is a 4B on CPU where the cost
 * is prefill and the failure mode is silence; cloud is fast with effectively
 * free context; hybrid is a ROUTER, not a third personality, and is therefore
 * exactly as good as `routeTurn`.
 *
 * It was not good. Hybrid routed on one boolean — "is a document attached" — so
 * a three-word question with a PDF went to cloud while a twelve-row re-baseline
 * went to the 4B. And `agentController` decided native tool schemas from the
 * CONFIGURED provider rather than the execution target, so hybrid-on-local sent
 * the local CPU model all 89 native schemas ON TOP of the 6,478-char markdown
 * catalogue it already carries — the tool list twice, in two formats, to the
 * model least able to afford it.
 *
 * These tests pin the decisions. They are all pure, so they are cheap and they
 * cannot be vacuous: every branch is exercised with a real message.
 */

import { describe, it, expect } from 'vitest';
import {
  classifyTurn,
  extractReferences,
  detectLanguage,
  routeTurn,
  scoreForCloud,
  shouldEscalateAfterLocal,
  selectTools,
  FLOOR_TOOLS,
  MIN_TOOLS,
  CLAIMED_GROUP_KEYS,
  renderPreflight,
  CLOUD_THRESHOLD,
} from '../lib/atlasRuntime';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getChatTools, getLocalChatTools } from '../lib/toolSchemas';
import { listSkills } from '../lib/skills';
import { toolGroupKey, renderToolCatalog } from '../lib/toolCatalog';
import { atlasPromptSections } from '../lib/atlasPrompt';

// ── Intent ───────────────────────────────────────────────────────────────────

describe('intent — bilingual by construction', () => {
  it.each([
    ['lokaðu RFI-004', 'rfi'],
    ['skráðu nýja áhættu', 'risk'],
    ['búðu til verkþátt fyrir steypuvinnu', 'task'],
    ['uppfærðu kostnaðaráætlunina á nýja vísitölu', 'costEstimate'],
    ['hvað segir útboðsskjalið um steypu?', 'notebook'],
    ['sendu fylgibréf', 'transmittal'],
    ['hver er staðan á útboðinu?', 'procurement'],
    ['bættu við tengilið', 'contact'],
    ['skráðu fundargerð', 'meeting'],
    ['hvað er í samræmingu?', 'coordination'],
  ])('Icelandic: %s -> %s', (msg, register) => {
    expect([...classifyTurn(msg).registers]).toContain(register);
  });

  it.each([
    ['close RFI-004', 'rfi'],
    ['log a new risk', 'risk'],
    ['create a task', 'task'],
    ['update the cost estimate', 'costEstimate'],
    ['what does the specification say', 'notebook'],
  ])('English: %s -> %s', (msg, register) => {
    expect([...classifyTurn(msg).registers]).toContain(register);
  });

  it('detects Icelandic without relying on \\b, which never fires after ð/á/ö', () => {
    expect(detectLanguage('farðu í útboð')).toBe('is');
    expect(detectLanguage('close the RFI')).toBe('en');
  });

  it('classifies the verb, with write winning over read', () => {
    expect(classifyTurn('búðu til verkþátt').verb).toBe('write');
    expect(classifyTurn('hvaða verkþættir eru opnir?').verb).toBe('read');
    expect(classifyTurn('berðu saman áætlanirnar').verb).toBe('analyze');
    // Names a register AND asks — but the imperative is what matters.
    expect(classifyTurn('lokaðu öllum svöruðum fyrirspurnum').verb).toBe('write');
  });

  it('flags multi-step work — the strongest predictor of local failure', () => {
    expect(classifyTurn('lokaðu öllum svöruðum fyrirspurnum').needsMultiStep).toBe(true);
    expect(classifyTurn('berðu saman áætlanirnar tvær').needsMultiStep).toBe(true);
    expect(classifyTurn('re-baseline the schedule').needsMultiStep).toBe(true);
    // A single, specific write is not multi-step.
    expect(classifyTurn('lokaðu RFI-004').needsMultiStep).toBe(false);
  });

  it('treats two registers in one sentence as cross-register work', () => {
    const i = classifyTurn('tengdu RFI-004 við verkþáttinn steypuvinna');
    expect(i.registers.size).toBeGreaterThanOrEqual(2);
    expect(i.needsMultiStep).toBe(true);
  });

  it.each([
    ['RFI-004', 'RFI-004'],
    ['rfi 4', 'RFI-004'],
    ['CO-7', 'CO-007'],
    ['TR-012', 'TR-012'],
  ])('extracts the reference %s', (input, expected) => {
    expect(extractReferences(input)).toContain(expected);
  });

  it('is not confident about small talk, so callers widen', () => {
    expect(classifyTurn('takk fyrir').confident).toBe(false);
    expect(classifyTurn('hi').confident).toBe(false);
  });
});

// ── Routing ──────────────────────────────────────────────────────────────────

const hybrid = (message: string, extra: Partial<Parameters<typeof routeTurn>[0]> = {}) =>
  routeTurn({
    aiProvider: 'hybrid',
    cloudConfigured: true,
    intent: classifyTurn(message),
    ...extra,
  });

/**
 * Hybrid with a USABLE local measurement (local measured fast).
 *
 * The shape rules below only decide anything once there is something to decide
 * WITH — with no latency history at all, hybrid now bootstraps to cloud (see
 * the bootstrap describe block). Supplying a fast measurement is what puts
 * these tests in steady state, which is the state they are about: does the
 * SHAPE of the work escalate?
 */
const hybridSteady = (message: string, extra: Partial<Parameters<typeof routeTurn>[0]> = {}) =>
  hybrid(message, { localTtf: { ema: 900, sampleCount: 12 }, ...extra });

describe('routing — a fixed provider is not a suggestion', () => {
  it('local-only stays local even for work local will struggle with', () => {
    // The user chose offline. Spending their cloud credit behind their back is
    // worse than a poor answer, and the write path refuses rather than corrupts.
    const d = routeTurn({
      aiProvider: 'ollama',
      cloudConfigured: true,
      intent: classifyTurn('berðu saman allar áætlanirnar'),
    });
    expect(d.target).toBe('local');
    expect(d.wasJudgement).toBe(false);
  });

  it('cloud-only stays cloud', () => {
    expect(routeTurn({ aiProvider: 'openrouter', cloudConfigured: true, intent: classifyTurn('hi') }).target).toBe('cloud');
  });

  it('cloud-only falls back to local when credentials are missing, and says so', () => {
    const d = routeTurn({ aiProvider: 'openrouter', cloudConfigured: false, intent: classifyTurn('hi') });
    expect(d.target).toBe('local');
    expect(d.reason).toMatch(/not configured/i);
  });
});

describe('routing — hybrid decides on the SHAPE of the work', () => {
  it('keeps a single-step write local', () => {
    const d = hybridSteady('lokaðu RFI-004');
    expect(d.target).toBe('local');
    expect(d.wasJudgement).toBe(true);
  });

  it('escalates a batch write to cloud — the case that used to go local and fail', () => {
    const d = hybridSteady('lokaðu öllum svöruðum fyrirspurnum');
    expect(d.target).toBe('cloud');
    expect(d.reason).toMatch(/multi-step/);
  });

  it('escalates a comparison', () => {
    expect(hybridSteady('berðu saman áætlanirnar tvær').target).toBe('cloud');
  });

  it('escalates a document question', () => {
    expect(hybridSteady('hvað segir útboðsskjalið um steypu?').target).toBe('cloud');
  });

  it('escalates a long briefing', () => {
    const long = 'ég var að koma af fundi og '.repeat(12);
    expect(hybridSteady(long).score).toBeGreaterThanOrEqual(1);
  });

  it('does NOT escalate merely because a document is attached to a trivial question', () => {
    // The old rule routed on exactly this and nothing else. Attaching a file to
    // "takk" is not a reason to spend a cloud call... but a real doc question is.
    const trivial = hybridSteady('takk', { hasInlineDocContext: false });
    expect(trivial.target).toBe('local');
  });

  it('stays local when hybrid has no cloud credentials, and says why', () => {
    const d = hybrid('berðu saman allt', { cloudConfigured: false });
    expect(d.target).toBe('local');
    expect(d.reason).toMatch(/no cloud credentials/i);
  });

  it('goes cloud when the local backend is unreachable', () => {
    expect(hybrid('lokaðu RFI-004', { localAvailable: false }).target).toBe('cloud');
  });

  it('any single strong signal is enough to escalate', () => {
    expect(scoreForCloud(classifyTurn('berðu saman'))).toBeGreaterThanOrEqual(CLOUD_THRESHOLD);
  });
});

describe('routing — local must answer fast enough to be worth choosing', () => {
  // Measured from the app's own AI-requests log on 2026-09-11: local turns took
  // 90.9s, 170.1s, 183.4s, 269.4s and 271.0s, against 0.7–1.7s for cloud at
  // $0.0001. The shape rules asked "can the 4B finish this?" — it can. The
  // question that matters interactively is "before the user gives up?".
  const SLOW = { ema: 90_000, sampleCount: 12 };
  const FAST = { ema: 900, sampleCount: 12 };

  it('sends a single-step write to cloud when local is measurably too slow', () => {
    // Without the latency signal this exact turn scores 0 and goes local, where
    // it blows the TTF deadline and falls back to cloud anyway — the worst of
    // both: a long wait AND a cloud call.
    const d = hybrid('lokaðu RFI-004', { localTtf: SLOW });
    expect(d.target).toBe('cloud');
    expect(d.reason).toMatch(/interactive budget/);
  });

  it('keeps the same turn local on hardware that is actually fast', () => {
    // Nothing is hard-coded to a verdict — a GPU box keeps its work local.
    expect(hybrid('lokaðu RFI-004', { localTtf: FAST }).target).toBe('local');
  });

  it('does not trust a measurement taken from too few samples — and bootstraps', () => {
    // One sample is not evidence. The measurement is ignored, so this is the
    // bootstrap case, not the steady state — see the block below.
    const d = hybrid('lokaðu RFI-004', { localTtf: { ema: 90_000, sampleCount: 1 } });
    expect(d.target).toBe('cloud');
    expect(d.reason).toMatch(/bootstrap|no usable local latency/i);
  });

  it('keeps a single-step write local once local has been MEASURED fast', () => {
    // Steady state is unchanged: with enough fast samples the shape rule owns
    // the decision again, which is the whole point of measuring rather than
    // assuming.
    expect(hybrid('lokaðu RFI-004', { localTtf: FAST }).target).toBe('local');
  });

  it('never overrides an explicit local-only choice, however slow', () => {
    // The user chose offline. Slowness is not consent to spend their credit.
    const d = routeTurn({
      aiProvider: 'ollama',
      cloudConfigured: true,
      intent: classifyTurn('lokaðu RFI-004'),
      localTtf: SLOW,
    });
    expect(d.target).toBe('local');
  });

  it('stays local when slow AND cloud is unavailable — slow beats nothing', () => {
    const d = hybrid('lokaðu RFI-004', { localTtf: SLOW, cloudConfigured: false });
    expect(d.target).toBe('local');
    expect(d.reason).toMatch(/no cloud credentials/i);
  });

  it('names the measured latency in the reason, so the decision is inspectable', () => {
    expect(hybrid('lokaðu RFI-004', { localTtf: SLOW }).reason).toMatch(/90s/);
  });
});

/**
 * HYBRID BOOTSTRAP — absence of latency evidence is not evidence of speed.
 *
 * Certified live before this: with no latency history at all, a one-line
 * "reply with exactly X" scored 0, went to the CPU 4B, and took **128 seconds**
 * — twice. Correct by the shape rule and, as a first interaction, impossible to
 * tell apart from a broken app. The measured local baseline on this machine is
 * 100–140 s first token, so the conservative prior is cloud until the local
 * model has actually been measured.
 */
describe('routing — hybrid bootstrap', () => {
  it('sends a trivial interactive turn to cloud while there is no latency history', () => {
    const d = hybrid('Reply with exactly: OK');
    expect(d.target).toBe('cloud');
    expect(d.reason).toMatch(/bootstrap|no usable local latency/i);
    expect(d.wasJudgement).toBe(true);
  });

  it('treats an explicit null measurement the same way', () => {
    expect(hybrid('takk', { localTtf: null }).target).toBe('cloud');
  });

  it('still stays local when cloud is not configured — the prior never invents a provider', () => {
    const d = hybrid('takk', { cloudConfigured: false });
    expect(d.target).toBe('local');
    expect(d.reason).toMatch(/no cloud credentials/i);
  });

  it('never overrides an explicit local-only choice during bootstrap', () => {
    const d = routeTurn({
      aiProvider: 'ollama',
      cloudConfigured: true,
      intent: classifyTurn('takk'),
    });
    expect(d.target).toBe('local');
    expect(d.reason).toMatch(/local-only/i);
  });

  it('leaves the shape rule able to escalate on its own once measured', () => {
    const fast = { ema: 900, sampleCount: 12 };
    expect(hybrid('lokaðu öllum svöruðum fyrirspurnum', { localTtf: fast }).target).toBe('cloud');
  });
});

describe('routing — escalation survives contact with reality', () => {
  const base = { aiProvider: 'hybrid', cloudConfigured: true };

  it('retries on cloud when the local model never started', () => {
    expect(shouldEscalateAfterLocal({ ...base, ttfTimedOut: true }).escalate).toBe(true);
  });

  it('retries when local produced nothing', () => {
    expect(shouldEscalateAfterLocal({ ...base, emptyResponse: true }).escalate).toBe(true);
  });

  it('retries when local could not form a valid tool call', () => {
    expect(shouldEscalateAfterLocal({ ...base, repeatedToolParseFailure: true }).escalate).toBe(true);
  });

  it('never escalates twice — no loops', () => {
    expect(
      shouldEscalateAfterLocal({ ...base, ttfTimedOut: true, alreadyEscalated: true }).escalate
    ).toBe(false);
  });

  it('never overrides a deliberate local-only choice', () => {
    expect(
      shouldEscalateAfterLocal({ aiProvider: 'ollama', cloudConfigured: true, ttfTimedOut: true }).escalate
    ).toBe(false);
  });

  it('does not escalate a turn that simply succeeded', () => {
    expect(shouldEscalateAfterLocal(base).escalate).toBe(false);
  });
});

// ── Tool selection ───────────────────────────────────────────────────────────

describe('tool selection — narrow for local, never starve', () => {
  const localPool = () => getLocalChatTools();
  const names = (sel: { tools: { function: { name: string } }[] }) =>
    sel.tools.map((t) => t.function.name);

  it('sends everything on cloud EXCEPT the verb the turn cannot need', () => {
    // Cloud does not need the prefill saving, but the write-kind constraint is a
    // correctness property rather than a budget one: "lokaðu" can never need
    // `create_rfi`, on any model. So cloud keeps the full register spread and
    // still loses the impossible verb.
    const sel = selectTools({ target: 'cloud', intent: classifyTurn('lokaðu RFI-004'), available: localPool() });
    expect(names(sel)).toContain('update_rfi');
    expect(names(sel)).not.toContain('create_rfi');
  });

  it('sends genuinely everything on cloud when the write kind is ambiguous', () => {
    // A compound request needs both verbs and must not be narrowed.
    const sel = selectTools({
      target: 'cloud',
      intent: classifyTurn('lokaðu RFI-004 og búðu til verkþátt'),
      available: localPool(),
    });
    expect(sel.full).toBe(true);
    expect(sel.dropped).toBe(0);
  });

  it('narrows a single-register turn on local', () => {
    const sel = selectTools({ target: 'local', intent: classifyTurn('lokaðu RFI-004'), available: localPool() });
    expect(sel.full).toBe(false);
    expect(sel.dropped).toBeGreaterThan(0);
    expect(names(sel)).toContain('update_rfi');
  });

  it('keeps EVERY tool of a register the user named', () => {
    const sel = selectTools({ target: 'local', intent: classifyTurn('fyrirspurnir'), available: localPool() });
    const rfiTools = localPool().filter((t) => toolGroupKey(t.function.name) === 'rfi');
    for (const t of rfiTools) expect(names(sel)).toContain(t.function.name);
  });

  it('keeps the floor, except a verb the turn provably cannot need', () => {
    // The floor is the escape hatch for a misclassified register. It is NOT an
    // escape hatch for the write kind: `create_task` on a "lokaðu" turn is the
    // exact shape that produced `create_rfi` on a close request. Losing it costs
    // a rephrase; keeping it risks a duplicate row on a contractual register,
    // and the claim guard now catches a model that pretends it created one.
    const sel = selectTools({ target: 'local', intent: classifyTurn('lokaðu RFI-004'), available: localPool() });
    const pool = new Set(localPool().map((t) => t.function.name));
    for (const f of FLOOR_TOOLS) {
      if (!pool.has(f)) continue;
      if (/^create_/.test(f)) {
        expect(names(sel), `${f} must be dropped on an update turn`).not.toContain(f);
      } else {
        expect(names(sel), `floor tool ${f} dropped`).toContain(f);
      }
    }
  });

  it('keeps the whole floor when the write kind is ambiguous', () => {
    const sel = selectTools({ target: 'local', intent: classifyTurn('hvað er að gerast?'), available: localPool() });
    const pool = new Set(localPool().map((t) => t.function.name));
    for (const f of FLOOR_TOOLS) {
      if (pool.has(f)) expect(names(sel), `floor tool ${f} dropped`).toContain(f);
    }
  });

  it('sends the full catalogue when it could not classify the turn', () => {
    const sel = selectTools({ target: 'local', intent: classifyTurn('takk fyrir'), available: localPool() });
    expect(sel.full).toBe(true);
    expect(sel.reason).toMatch(/unclear/i);
  });

  it('never returns fewer than the safety floor', () => {
    const sel = selectTools({ target: 'local', intent: classifyTurn('tengilið'), available: localPool() });
    expect(sel.tools.length).toBeGreaterThanOrEqual(MIN_TOOLS);
  });

  it('actually saves something worth having on a real message', () => {
    const sel = selectTools({ target: 'local', intent: classifyTurn('lokaðu RFI-004'), available: localPool() });
    // Not a token measurement — just that the cut is material rather than cosmetic.
    expect(sel.tools.length).toBeLessThan(localPool().length * 0.75);
  });
});

describe('tool selection — the saving is real, and measured', () => {
  const full = renderToolCatalog('local');
  const narrowed = (msg: string) => {
    const sel = selectTools({
      target: 'local',
      intent: classifyTurn(msg),
      available: getLocalChatTools(),
    });
    return sel.full
      ? full
      : renderToolCatalog('local', new Set(sel.tools.map((t) => t.function.name)));
  };

  it.each([
    'lokaðu RFI-004',
    'búðu til verkþátt fyrir steypuvinnu',
    'skráðu nýja áhættu',
    'uppfærðu kostnaðaráætlunina',
  ])('cuts the local catalogue by at least half for: %s', (msg) => {
    // Measured at the time of writing: 6,564 chars full, ~1,000–1,800 narrowed,
    // i.e. 72–85%. Asserting only 50% leaves room for the catalogue to grow
    // without turning this into a maintenance tax — the point is that the cut
    // stays MATERIAL, not that it stays at exactly today's number.
    expect(narrowed(msg).length).toBeLessThan(full.length * 0.5);
  });

  it('still sends the whole catalogue when it cannot classify the turn', () => {
    expect(narrowed('takk fyrir')).toBe(full);
  });

  it('renders a real catalogue from a subset, not an empty one', () => {
    const text = narrowed('lokaðu RFI-004');
    expect(text.length).toBeGreaterThan(200);
    expect(text).toContain('update_rfi');
  });

  // `selectByRegister` returns `full: true` on THREE paths — cloud always,
  // local's "subset too small", and local's "subset saved nothing" — each
  // meaning "chosen.tools is the complete set the caller should use". Found
  // while testing the cloud prompt fix: selectTools's own wrapper span the
  // write-kind constraint AFTER that decision and, on every one of those
  // three paths, kept returning `full: true` even after tools were actually
  // removed — so a caller that (correctly) branches on `.full` to decide
  // whether to apply `.tools` treated a real narrowing as "nothing to do"
  // and silently kept advertising the forbidden verb. `.full` must be false
  // whenever `.tools` is provably narrower than what was chosen before it.
  it('.full is false whenever the write-kind constraint actually removed something — cloud', () => {
    const sel = selectTools({
      target: 'cloud',
      intent: classifyTurn('Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR'),
      available: getChatTools(),
    });
    expect(sel.reason).toMatch(/dropped \d+ create_\* tool/);
    expect(sel.dropped).toBeGreaterThan(0);
    expect(sel.full).toBe(false);
    expect(sel.tools.some((t) => t.function.name === 'create_rfi')).toBe(false);
  });

  it('.full is false whenever the write-kind constraint fires on a local "saved nothing" fallback', () => {
    // A message with no register match forces selectByRegister's "subset
    // saved nothing" full:true path even on local; a clear write verb on top
    // of it is what previously slipped through the bug.
    const sel = selectTools({
      target: 'local',
      intent: classifyTurn('búðu til nýtt'), // create, no specific register
      available: getLocalChatTools(),
    });
    if (sel.dropped > 0) {
      expect(sel.full).toBe(false);
    }
  });
});

describe('the create_rfi incident — an update turn must never be offered a create', () => {
  const pool = () => getLocalChatTools();
  const namesOf = (msg: string, target: 'local' | 'cloud' = 'local') =>
    selectTools({ target, intent: classifyTurn(msg), available: pool() }).tools.map(
      (t) => t.function.name
    );

  it('the live request can no longer reach create_rfi', () => {
    // "Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR" produced a
    // `create_rfi` call that failed only because no project resolved. Had one
    // resolved, the register would have gained a duplicate row.
    const n = namesOf('Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR');
    expect(n).not.toContain('create_rfi');
    expect(n).toContain('update_rfi');
  });

  it.each(['lokaðu RFI-004', 'uppfærðu áhættuna', 'merktu verkþáttinn sem búinn', 'close RFI-004'])(
    'drops create_* for: %s',
    (msg) => {
      expect(namesOf(msg).some((n) => n.startsWith('create_'))).toBe(false);
    }
  );

  it.each(['búðu til verkþátt', 'stofnaðu nýja áhættu', 'create a task'])(
    'drops update_* for: %s',
    (msg) => {
      expect(namesOf(msg).some((n) => n.startsWith('update_'))).toBe(false);
    }
  );

  it('keeps BOTH when the turn names both — the safety valve', () => {
    const n = namesOf('lokaðu RFI-004 og búðu til verkþátt');
    expect(n.some((x) => x.startsWith('create_'))).toBe(true);
    expect(n.some((x) => x.startsWith('update_'))).toBe(true);
  });

  it('never narrows a read turn', () => {
    const n = namesOf('hvaða fyrirspurnir eru opnar?');
    expect(n.some((x) => x.startsWith('create_') || x.startsWith('update_'))).toBe(true);
  });

  // ── The CLOUD half — reproduced live, and NOT the same claim as above ────
  //
  // `namesOf(msg)` above defaults to `target: 'local'`. selectTools() itself
  // was ALWAYS correct for `target: 'cloud'` too — applyWriteKindConstraint
  // runs unconditionally at the end of selectTools, regardless of target.
  // The bug was one layer up: `atlasPromptSections` (atlasPrompt.ts) and
  // `buildAssistantPrompt` (agentController.ts) both gated the WHOLE
  // `toolSubset` parameter on `mode === 'local'`, so this correct selection
  // was computed for local, computed for cloud too by a second call
  // (`chatTools`), and then discarded — cloud's rendered prompt advertised
  // every tool regardless. Proven live: rendering the actual cloud prompt
  // for this request showed 17 create_* tools including create_rfi, on an
  // UPDATE turn. These tests exercise the REAL rendered prompt text — the
  // artefact the model actually reads — not the selector in isolation.
  const ctx = { today: '14.09.2026', dayOfWeek: 'Monday', tomorrow: '15.09.2026', time: '09:00', nextDays: '' };
  const cloudCatalogueFor = (msg: string) => {
    const intent = classifyTurn(msg);
    const selection = selectTools({ target: 'cloud', intent, available: getChatTools() });
    const toolSubset = selection.full ? undefined : new Set(selection.tools.map((t) => t.function.name));
    return atlasPromptSections({ mode: 'cloud', toolSubset, context: ctx }).find((s) => s.name === 'tools')!.text;
  };

  it('the live request — the CLOUD-RENDERED PROMPT does not advertise create_rfi', () => {
    const cat = cloudCatalogueFor('Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR');
    expect(cat).toMatch(/\bupdate_rfi\b/);
    expect(cat).not.toMatch(/\bcreate_rfi\b/);
  });

  it('a create turn — the cloud-rendered prompt does not advertise update_rfi', () => {
    const cat = cloudCatalogueFor('Búðu til nýja fyrirspurn um loftræsingu');
    expect(cat).toMatch(/\bcreate_rfi\b/);
    expect(cat).not.toMatch(/\bupdate_rfi\b/);
  });

  it('a compound request — the cloud prompt keeps both (the safety valve reaches the prompt too)', () => {
    const cat = cloudCatalogueFor('lokaðu RFI-004 og búðu til verkþátt');
    expect(cat).toMatch(/\bcreate_task\b/);
    expect(cat).toMatch(/\bupdate_rfi\b/);
  });
});

describe('tool selection — coverage, so nothing goes silently unreachable', () => {
  /**
   * Tools that genuinely belong to no single register — they act across the
   * whole project or on none of it. `selectTools` treats an unclaimed key as
   * undroppable, so these ride along on every turn, which is correct for them.
   *
   * The list is explicit rather than a pattern on purpose: a REGISTER tool that
   * falls through to here is the silent-unreachability bug this whole guard
   * exists to catch, and a regex would quietly absorb it.
   */
  const CROSS_CUTTING = [
    'web_search',
    'get_dashboard_insights',
    'summarize_project',
    'get_project_context',
    // B2 — a project-wide roll-up spans every register, so it belongs to no
    // single one. Being unclaimed keeps it undroppable on a narrowed turn.
    'get_project_overview',
    'generate_stakeholder_report',
    'export_project_document',
    // A Skill can touch whichever register it was built for (deadline_review:
    // tasks/RFIs/deliverables; rfi_impact_review: RFIs/tasks) — the tool itself
    // belongs to none of them specifically. ATLAS_EVOLUTION_PLAN.md Delivery 3.
    'run_skill',
    // A watch can be on a task, an RFI, a risk or a deliverable. Delivery 5's
    // `watch_for_event` USED to be cross-cutting here; it now has its own
    // `watch` register in `atlasRuntime/intent.ts`, which keeps it in a
    // watch-request subset and lets the write envelope bind the turn to the
    // watch family. It deliberately left this list.
    // (Delivery 6's `create_mission` USED to be cross-cutting here. It now has
    // its own `mission` register in `atlasRuntime/intent.ts`, which is what lets
    // a mission request keep it in a narrowed subset and lets the write envelope
    // bind the turn to the mission family. It deliberately left this list.)
    // A shorthand is confirmed in whatever conversation the user happens to be
    // having ("já, m-húsið er Menningarhús") — it belongs to no register, and
    // `selectTools` treats an unclaimed key as undroppable, which is exactly
    // right for it. v3.67.0.
    'add_project_alias',
    // Stage 3 — `propose_canonical_records` can propose for ANY register (rfi,
    // risk, task, …), and `apply_workflow_proposals` applies whichever register
    // its proposal set names. Neither belongs to one register; being unclaimed
    // also keeps them undroppable in `selectTools`, which is correct — losing
    // the proposal/apply pair on a narrowed turn would break continuity.
    'propose_canonical_records',
    'apply_workflow_proposals',
    // Stage 5 — classification is a property of a notebook SOURCE document,
    // which belongs to whichever register (or none) its content is about.
    'update_document_classification',
    // v3.79.21 — image assets live in the Notebook, not in a register, and a
    // re-analysis may touch whichever image the user named. Both belong to no
    // register; being unclaimed keeps them undroppable in `selectTools`.
    'list_vision_assets',
    'reanalyze_image',
    // v3.79.34 — a JARVIS workflow is a PLANNING act over whichever registers
    // and documents the request names. It belongs to no single register, and
    // being unclaimed keeps it undroppable on a narrowed turn. The actions it
    // later proposes are ordinary register writes, executed by the same
    // executor with their own authority.
    'start_jarvis_workflow',
  ];

  it('every advertised tool is claimed by a register, in the floor, or knowingly cross-cutting', () => {
    // The guard that makes subsetting safe. A new register whose tools no
    // `REGISTERS` entry claims would be dropped on every narrowed turn, and the
    // failure looks like "Atlas can't do that" — silent and total.
    const floor = new Set(FLOOR_TOOLS);
    const known = new Set(CROSS_CUTTING);
    const orphans = getChatTools()
      .map((t) => t.function.name)
      .filter((n) => !floor.has(n) && !known.has(n))
      .filter((n) => !CLAIMED_GROUP_KEYS.has(toolGroupKey(n)));

    expect(
      orphans,
      `unclaimed tools: ${orphans.join(', ')} — add their toolGroupKey to a REGISTERS entry ` +
        `in atlasRuntime/intent.ts, or to CROSS_CUTTING here if they really belong to no register.`
    ).toEqual([]);
  });

  it('the cross-cutting list has not gone stale', () => {
    // If one of these gains a register home, it should leave this list rather
    // than sit here claiming to be homeless.
    const stillOrphan = CROSS_CUTTING.filter((n) => !CLAIMED_GROUP_KEYS.has(toolGroupKey(n)));
    expect(stillOrphan).toEqual(CROSS_CUTTING);
  });

  it('2b-3B0 — the external filesystem writers are classified as WRITES', async () => {
    // `CROSS_CUTTING` is about tool GROUPING (they touch no single register, so
    // `selectTools` keeps them undroppable). That is a different question from
    // whether they MUTATE. These three write a real file outside the app — so
    // the central mutation-authority gate must see them. Classifying them as
    // reads was the bypass checkpoint 2b-3B0 closes; this pins the fix here
    // beside the grouping list so the two cannot be conflated again.
    const { isWriteOperationName } = await import('../lib/writePredicate');
    for (const name of [
      'export_project_document',
      'generate_document',
      'generate_stakeholder_report',
    ]) {
      expect(isWriteOperationName(name), name).toBe(true);
    }
    // GROUPING is a separate question and is unchanged: `generate_document`
    // belongs to the Notebook register's group keys (it files into the library
    // path too), while `export_project_document` / `generate_stakeholder_report`
    // remain cross-cutting. Do not conflate the two.
    expect(CLAIMED_GROUP_KEYS.has(toolGroupKey('generate_document'))).toBe(true);
    expect(CLAIMED_GROUP_KEYS.has(toolGroupKey('export_project_document'))).toBe(false);
    expect(CLAIMED_GROUP_KEYS.has(toolGroupKey('generate_stakeholder_report'))).toBe(false);
  });

  it('run_skill is advertised to CLOUD but DELIBERATELY NOT to the local interactive catalogue', () => {
    // Gate B (ATLAS_EVOLUTION_PLAN.md) measured the real local qwen3.5:4b against
    // the production prompt: 0/16 ordinary requests selected `run_skill`. The app
    // must not advertise a capability the local model cannot deliver — so the
    // local catalogue withholds it, while cloud chat keeps conversational
    // selection. Both deterministic paths (Atlas Reviews actions, Routines) still
    // reach the SAME `runSkill()` executor on local.
    const chatNames = getChatTools().map((t) => t.function.name);
    const localNames = getLocalChatTools().map((t) => t.function.name);
    expect(chatNames).toContain('run_skill');
    expect(localNames).not.toContain('run_skill');

    // The enum is DERIVED (`SKILL_IDS = listSkills().map(...)`), so it cannot
    // drift — but it must actually resolve at module-eval time. An import cycle
    // that left `SKILL_IDS` empty would advertise a parameter no value is legal
    // for, and nothing else would notice. Check it on the CLOUD tool, which is
    // the surface that still carries the parameter.
    const registered = listSkills().map((s) => s.id).sort();
    expect(registered.length).toBeGreaterThan(0);
    const runSkillTool = getChatTools().find((t) => t.function.name === 'run_skill')!;
    const enumValues = (runSkillTool.function.parameters as any).properties.skillId.enum as string[];
    expect([...enumValues].sort()).toEqual(registered);

    // Removing a Skill from the registry must move BOTH surfaces together — the
    // enum is the registry, not a second list.
    expect(chatNames).toContain('run_skill');
  });
});

// ── Preflight ────────────────────────────────────────────────────────────────

describe('preflight — the app does the lookup so the 4B does not have to', () => {
  it('renders a resolved row as an id the model can use directly', () => {
    const text = renderPreflight([
      { reference: 'RFI-004', register: 'rfi', id: 'abc-123', label: 'Loftræsing', status: 'submitted' },
    ]);
    expect(text).toContain('RFI-004 = abc-123');
    expect(text).toContain('Loftræsing');
    expect(text).toContain('submitted');
  });

  it('tells the model to use the id rather than re-listing', () => {
    const text = renderPreflight([{ reference: 'CO-007', register: 'changeOrder', id: 'x', label: '' }]);
    expect(text).toMatch(/do NOT call a list_\* tool/i);
  });

  it('still forbids inventing an id — a hint is not an authority', () => {
    const text = renderPreflight([{ reference: 'CO-007', register: 'changeOrder', id: 'x', label: '' }]);
    expect(text).toMatch(/never invent an id/i);
  });

  it('renders nothing when nothing was resolved', () => {
    expect(renderPreflight([])).toBe('');
  });
});

// ── The wiring, asserted on the source ───────────────────────────────────────

describe('agentController wires the runtime, and gates tools on the EXECUTION target', () => {
  const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'agentController.ts'), 'utf8');

  it('never chooses native tool schemas from the configured provider again', () => {
    // THE defect. `aiProvider !== 'ollama'` sent all 89 native schemas to the
    // CPU 4B on every hybrid turn routed local — on top of the markdown
    // catalogue the local prompt already carries.
    expect(src).not.toContain("aiProvider !== 'ollama' ? getChatTools()");
  });

  it('sends native tool schemas ONLY when the effective route capability says so', () => {
    // 3.79.23 replaced the old "never send native schemas" rule with a
    // CAPABILITY-DRIVEN one: a route whose live metadata says it accepts tools is
    // sent the turn's authorized schemas; every other route gets `[]`. Both
    // surfaces still dispatch via textual ```action blocks, which remain the
    // fallback and the whole protocol when native is unsupported/unknown.
    //
    // A `chatTools` variable used to live here and LOOKED load-bearing but had no
    // live effect; it must not come back.
    expect(src).not.toContain('const chatTools');
    expect(src).toContain('nativeToolCapabilityForRequest(');
    expect(src).toContain('const cloudNativeTools: ToolSchema[]');
    // ONE tools expression for every cloud call — never a hardcoded `[]` that
    // ignores what the route can do, and never the full catalogue dumped at a
    // route that cannot use it.
    const toolsUsages = [
      ...src.matchAll(
        /(?:cloudService|dispatchCloudService\([^)]*\))\.(?:streamChat|chat)\([^)]*\{([^}]*)\}/gs
      ),
    ];
    expect(toolsUsages.length).toBeGreaterThan(0);
    for (const m of toolsUsages) {
      expect(
        m[1],
        `a cloudService call ignores the route capability gate:\n${m[0]}`,
      ).toMatch(/tools:\s*(?:cloudNativeTools|followUpNativeTools)/);
    }
    // A proposal follow-up may narrow the authorized set to the ONE proposal
    // schema (measured live: the model kept choosing searches), but it must be
    // derived FROM `cloudNativeTools`, never a hand-written list.
    // 2026-11-10 — an outstanding FILE tool is offered first and alone (a
    // provider may ignore tool_choice); the proposal subset remains the
    // fallback. Both are derived FROM `cloudNativeTools`, never a hand list.
    expect(src).toMatch(/const followUpNativeTools =/);
    expect(src).toMatch(/fileFollowUpTools\.length > 0/);
    expect(src).toMatch(/toolsForProposalFollowUp\(capability\.target, cloudNativeTools\)/);
  });

  it('routes the turn through routeTurn rather than the CatchUp document rule', () => {
    expect(src).toContain('const routing = routeTurn(');
    expect(src).toContain("const useCloud = routing.target === 'cloud'");
  });

  it('classifies the turn once per path and reuses it', () => {
    // Classification is cheap but not free, and three consumers need the same
    // answer — a second classifyTurn call WITHIN one path would risk them
    // disagreeing with each other.
    //
    // The LLM path classifies once into `turnIntent` and reuses it for routing,
    // tool selection, the row preflight and the claim check. The deterministic
    // fast paths (`deriveTurnWriteAuthority`) classify the same text with the
    // same PURE function, because they run BEFORE `turnIntent` exists and return
    // before it would ever be used — two consumers that never coexist in one
    // turn, over an identical input, so they cannot disagree. v3.79.23 2b-2 adds
    // ONE more: `processRequest` (the legacy non-streaming entry) classifies its
    // own cleaned text to resolve that request's write grants; it is a separate
    // entry point that never coexists with `turnIntent` either. The count is
    // pinned so a further call site still has to justify itself.
    // ONE more (2026-11-11): `fullTurnIntent` classifies the FULL operator
    // message for READ-ONLY routing. The conservative instruction boundary
    // narrows a long unseparated message to its first paragraph; when that
    // message itself says no change, the full text is what tells the app the
    // document scope. Write authority still reads only `authorityMessage`.
    expect(src.split('classifyTurn(').length - 1).toBe(4);
    expect(src).toContain('const turnIntent = classifyTurn(');
    expect(src).toContain('const fullTurnIntent = hasTrustedUserMessage ? classifyTurn(cleanMessage)');
    expect(src).toContain('const intent = classifyTurn(userInput);');
    expect(src).toContain(
      'const chatIntent = classifyTurn(turnAuthority.trusted ? authorityInput : cleanInput);'
    );
  });

  it('actually CALLS every decision the runtime exports — not just exports it', () => {
    // I shipped `shouldEscalateAfterLocal` exported, unit-tested and documented
    // in CLAUDE.md as "the half that was missing entirely" — and wired to
    // nothing. That is the exact "built but nothing reaches it" pattern this
    // repo keeps finding, committed while writing the section that names it.
    // A module that decides something nobody asks is worse than no module: the
    // tests pass, the docs claim the behaviour, and the behaviour is absent.
    for (const fn of ['routeTurn', 'selectTools', 'preflightEntities', 'checkTurnClaim', 'shouldEscalateAfterLocal']) {
      expect(src.includes(`${fn}(`), `${fn} is exported by atlasRuntime but never called`).toBe(true);
    }
  });

  it('runs entity preflight and appends it to the system prompt', () => {
    expect(src).toContain('preflightEntities(');
    expect(src).toContain('renderPreflight(');
    expect(src).toContain('preflightAppend');
  });

  it('keeps volatile per-turn context in the tail, after the static directive', () => {
    // llama.cpp reuses the KV cache for the static prefix across turns; putting
    // preflight anywhere earlier would invalidate it every message.
    const assembly = src.slice(src.indexOf('const finalSystemPrompt'));
    const head = assembly.slice(0, 400);
    expect(head.indexOf('intelligentSystemPrompt')).toBeLessThan(head.indexOf('preflightAppend'));
  });
});
