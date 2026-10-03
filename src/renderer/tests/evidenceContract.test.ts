/**
 * PHASE 3 — the contract behind the metrics.
 *
 * The evaluation harness (`projectEvidenceSelection.test.ts`) proves the
 * selection outcomes. This file proves the PROPERTIES the outcomes rest on:
 * semantic grounding, epistemic preservation, provenance non-vacuity, project
 * isolation, anti-starvation, determinism, injection safety and diagnostics
 * privacy — each with the case that would fail if the property were absent.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EVIDENCE_CORPUS, CORPUS_NOW, P1 } from './fixtures/evidenceCorpus';
import { transport } from './fixtures/evidenceTransport';

vi.mock('../lib/tauriAdapter', async () => {
  const { transport: t } = await import('./fixtures/evidenceTransport');
  return {
    tauriAdapter: {
      invoke: (cmd: string, args: Record<string, unknown>) => t.invoke(cmd, args),
      listen: async () => () => {},
      on: () => () => {},
      off: () => {},
      platform: 'tauri',
    },
  };
});

const { buildEvidenceBundle, summarizeEvidenceDiagnostics } = await import('../lib/evidence');
const { anchorSearchTerms } = await import('../lib/evidence/collect');
const { provenanceTypeFor } = await import('../lib/evidence/selection');
const { EVIDENCE_SOURCE_TYPES } = await import('../lib/evidence/types');
const { buildTextMatcher, tokenMatchKind } = await import('../lib/communications/candidateRanking');

const ID_MARKER = /\[id:([^\]]+)\]/g;
const selectedIds = (text: string): string[] => {
  const out = new Set<string>();
  for (const m of text.matchAll(ID_MARKER)) out.add(m[1]);
  return [...out];
};
const lineFor = (text: string, id: string): string => text.split('\n').find((l) => l.includes(`[id:${id}]`)) ?? '';

beforeEach(() => transport.bind(EVIDENCE_CORPUS));

describe('Icelandic compound matching (the demonstrated retrieval gap)', () => {
  it('joins `lyftugryfju`/`gryfjuna` and `járnbendingu`/`viðbótarjárnbendingu`, both directions', () => {
    const anchor = buildTextMatcher('Staðfestið járnbendingu við lyftugryfju.');
    expect(tokenMatchKind(anchor, 'gryfjuna')).toBe('compound');
    expect(tokenMatchKind(anchor, 'viðbótarjárnbendingu')).toBe('compound');
    // And the reverse: the email's own matcher recognises the anchor's words.
    const email = buildTextMatcher('Samkvæmt A-402 þarf ekki viðbótarjárnbendingu við gryfjuna.');
    expect(tokenMatchKind(email, 'járnbendingu')).toBe('compound');
    expect(tokenMatchKind(email, 'lyftugryfju')).toBe('compound');
  });

  it('does not merge unrelated words that merely share a short prefix', () => {
    const anchor = buildTextMatcher('Staðfestið járnbendingu við lyftugryfju.');
    expect(tokenMatchKind(anchor, 'membranes')).toBeNull();
    expect(tokenMatchKind(anchor, 'reinforcement')).toBeNull();
    // A four-character coincidence is below the compound floor.
    expect(tokenMatchKind(anchor, 'við')).toBeNull();
  });

  it('the anchor walk searches the ledger with the row\'s own words, compounds included', () => {
    const terms = anchorSearchTerms('RFI-031 Styrking við lyftugryfju', 2);
    expect(terms[0]).toBe('lyftugryfju');
    // The derived piece finds `gryfjuna` through the reader's substring match.
    expect(terms.some((t) => 'gryfjuna'.includes(t))).toBe(true);
  });

  it('the lift-pit email is selected for RFI-031 without sharing a word with the request', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P1,
      profile: 'focused_question',
      requestText: 'Farðu yfir RFI-031 og segðu mér hvað við vitum.',
      explicitTargets: [{ entityType: 'rfi', entityId: 'rf-031', reference: 'RFI-031', label: 'Styrking við lyftugryfju' }],
      maxChars: 2400,
      mode: 'cloud',
      now: CORPUS_NOW,
    });
    const ids = selectedIds(bundle.text);
    expect(ids).toContain('rf-031');
    expect(ids).toContain('c-lift');
    // The anchor expands to the thread-memory wait as well — the loop that
    // names RFI-031 canonically.
    expect(ids).toContain('l-wait');
    // The relation is EVIDENCE, never a conclusion: the communication renders
    // with its own epistemic marker and date.
    const liftLine = lineFor(bundle.text, 'c-lift');
    expect(liftLine).toMatch(/^- \[class:project_evidence\]\[(observed|tentative)\]\[basis:reported_information\] 2026-/);
    expect(liftLine).toContain('Samkvæmt A-402');
    // And the app asserts no answer: the RFI line is the canonical row, the
    // communication is correspondence. No line claims the message answered it.
    const rfiLine = lineFor(bundle.text, 'rf-031');
    expect(rfiLine).toContain('[under_review]');
  });
});

describe('epistemic state survives, and contradictions are never resolved', () => {
  it('a hedged message renders as tentative with its hedge intact', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P1,
      profile: 'weekly_report',
      requestText: 'Búðu til vikuskýrslu fyrir verkefnið.',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: CORPUS_NOW,
    });
    const line = lineFor(bundle.text, 'c-hedge');
    expect(line.startsWith('- [class:project_evidence][tentative][basis:reported_information]')).toBe(true);
    expect(line).toContain('stefnum á');
    expect(line).toContain('ef allt gengur');
  });

  it('two contradictory opening widths both stay, with their own dates and states', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P1,
      profile: 'focused_question',
      requestText: 'Hvað er breidd opin í burðarveggnum?',
      explicitTargets: [],
      maxChars: 2400,
      mode: 'cloud',
      now: CORPUS_NOW,
    });
    const minutes = lineFor(bundle.text, 'm-1');
    const email = lineFor(bundle.text, 'c-contradiction');
    expect(minutes).toContain('1200 mm');
    expect(email).toContain('1400 mm');
    expect(email).toContain('bíður samþykkis');
    // The email's hedge is preserved as `tentative` (its stored certainty is
    // `likely`), so the model cannot read the change as approved.
    expect(email.startsWith('- [class:project_evidence][tentative][basis:reported_information]')).toBe(true);
    // Neither value is rewritten by the app.
    expect(bundle.text).not.toMatch(/1400 mm[^.]*(samþykkt|staðfest)/i);
  });

  it('an old "still open" email does not displace the canonical answered state', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P1,
      profile: 'focused_question',
      requestText: 'Farðu yfir RFI-060 og segðu mér hvað við vitum.',
      explicitTargets: [{ entityType: 'rfi', entityId: 'rf-closed', reference: 'RFI-060', label: 'Lagnir í anddyri' }],
      maxChars: 2400,
      mode: 'cloud',
      now: CORPUS_NOW,
    });
    const rfiLine = lineFor(bundle.text, 'rf-closed');
    // The canonical row renders its CURRENT state and its answer.
    expect(rfiLine).toContain('[answered]');
    expect(rfiLine).toContain('Samkvæmt teikningu A-101');
    // The historical email, if shown, is correspondence with its own old date.
    const staleLine = lineFor(bundle.text, 'c-stale-open');
    if (staleLine) {
      expect(staleLine).toContain('2026-07-28');
      expect(staleLine.startsWith('- [class:project_evidence][observed][basis:reported_information]')).toBe(true);
    }
    // The canonical line comes first — state before history.
    if (staleLine) expect(bundle.text.indexOf(rfiLine)).toBeLessThan(bundle.text.indexOf(staleLine));
  });

  it('an overdue date is the app\'s own marker, rendered beside the row\'s date', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P1,
      profile: 'focused_question',
      requestText: 'Farðu yfir RFI-031 og segðu mér hvað við vitum.',
      explicitTargets: [{ entityType: 'rfi', entityId: 'rf-031', reference: 'RFI-031', label: 'Styrking við lyftugryfju' }],
      maxChars: 2400,
      mode: 'cloud',
      now: CORPUS_NOW,
    });
    const line = lineFor(bundle.text, 'rf-031');
    expect(line).toContain('response due 2026-09-22');
    expect(line).toContain('(overdue)');
    expect(bundle.diagnostics.inferredMarkers).toBeGreaterThan(0);
  });
});

describe('provenance is what was supplied', () => {
  it('every provenance source type is in the Rust entity vocabulary (cross-language guard)', () => {
    const rust = readFileSync(
      join(process.cwd(), 'src-tauri', 'src', 'commands', 'artifacts.rs'),
      'utf8'
    );
    const match = rust.match(/ARTIFACT_ENTITY_TYPES:[^=]*=\s*&\[([\s\S]*?)\]/);
    expect(match, 'ARTIFACT_ENTITY_TYPES must be findable in artifacts.rs').not.toBeNull();
    const vocabulary = new Set([...match![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]));
    expect(vocabulary.size).toBeGreaterThan(10);
    // DERIVED from the selector's own vocabulary, not retyped: a source type
    // added to `EVIDENCE_SOURCE_TYPES` and made manifest-eligible has to be a
    // type Rust accepts, or the artifact write refuses at run time with
    // "source manifest entry N names an unknown source type" — which is how
    // `meeting_minutes` was caught, by a native run rather than a fixture.
    // Two types are deliberately NEVER provenance and are named here so the
    // exemption is a decision rather than an omission: an open loop is
    // assistant memory and `material` is the user's own paste.
    const NEVER_A_SOURCE: readonly string[] = ['open_loop', 'material'];
    const manifestTypes: string[] = EVIDENCE_SOURCE_TYPES.filter((type) => !NEVER_A_SOURCE.includes(type));
    // Plus the one type the adapter adds around the selector.
    manifestTypes.push('project');
    expect(manifestTypes).toContain('communication');
    for (const type of manifestTypes) {
      const mapped = provenanceTypeFor(type as Parameters<typeof provenanceTypeFor>[0]);
      expect(vocabulary.has(mapped), `${type} → ${mapped} must be a known Rust entity type`).toBe(true);
    }
    // The specific mappings the pre-Phase-3 builder used, preserved.
    expect(provenanceTypeFor('meeting_minutes')).toBe('meeting');
    expect(provenanceTypeFor('document')).toBe('source');
  });

  it('the manifest is exactly the rendered evidence — no phantom, no omission', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P1,
      profile: 'execution_plan',
      requestText: 'Uppfærðu framkvæmdaáætlunina með kröfum Krones um gólfið.',
      explicitTargets: [],
      // STAGE 5 adds a bounded provenance cluster per line; 1,200 → 2,400 keeps
      // the same rows in the same deliberately-tight bundle.
      maxChars: 2400,
      mode: 'cloud',
      now: CORPUS_NOW,
    });
    const ids = selectedIds(bundle.text);
    const manifestIds = bundle.manifest.map((m) => m.sourceId);
    // Non-vacuity: the exact expected provenance is asserted, not "if any".
    expect(manifestIds).toContain('t-krones');
    expect(manifestIds).toContain('r-floor');
    expect(manifestIds).toContain('c-krones');
    // Every manifest entry is rendered, with a label.
    for (const entry of bundle.manifest) {
      expect(ids, `manifest entry ${entry.sourceId} must be in the text`).toContain(entry.sourceId);
      expect(typeof entry.label).toBe('string');
    }
    // A row with no signal for this request is in NEITHER text nor manifest.
    // (Pre-Stage-5 this slot held `t-robot`, which the larger per-row cost now
    // legitimately pushes out; the invariant is the same on genuinely unrelated
    // noise, which is what `t-paint` is.)
    expect(ids).not.toContain('t-paint');
    expect(manifestIds).not.toContain('t-paint');
    // An open loop is rendered with an id but is never a source.
    expect(ids).toContain('l-decision');
    expect(manifestIds).not.toContain('l-decision');
    expect(bundle.manifest.every((m) => m.sourceType !== 'open_loop')).toBe(true);
  });

  it('a source that cannot be read is named, never silently empty', async () => {
    transport.bind(EVIDENCE_CORPUS);
    // Break one command: task_list throws, every other source stays healthy.
    const original = transport.invoke.bind(transport);
    const spy = vi.spyOn(transport, 'invoke').mockImplementation(async (cmd: string, args: Record<string, any>) => {
      if (cmd === 'task_list') throw new Error('boom');
      return original(cmd, args);
    });
    const bundle = await buildEvidenceBundle({
      projectId: P1,
      profile: 'execution_plan',
      requestText: 'Búðu til framkvæmdaáætlun fyrir framleiðslugólfið.',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: CORPUS_NOW,
    });
    spy.mockRestore();
    expect(bundle.unavailable).toContain('tasks');
    expect(bundle.text).toContain('Could not be read');
    expect(bundle.text).toContain('tasks');
    // The rest of the bundle still arrived — partial success is honest.
    expect(selectedIds(bundle.text).length).toBeGreaterThan(0);
  });
});

describe('no type starves and no request fights the budget', () => {
  it('500 tasks cannot crowd out 2 RFIs and a risk', async () => {
    const crowded = structuredClone(EVIDENCE_CORPUS) as typeof EVIDENCE_CORPUS;
    crowded.knowledgeBases = { [P1]: 'kb-p1' };
    crowded.tasks = Array.from({ length: 500 }, (_, i) => ({
      id: `bulk-t-${i}`,
      projectId: P1,
      title: `Almennur verkþáttur ${i}`,
      status: 'todo',
      description: 'Reglubundið viðhald.',
      dueDate: CORPUS_NOW + 30 * 86_400_000,
      updatedAt: CORPUS_NOW - i * 1000,
    }));
    transport.bind(crowded);
    const bundle = await buildEvidenceBundle({
      projectId: P1,
      profile: 'execution_plan',
      requestText: 'Uppfærðu framkvæmdaáætlunina með kröfum Krones um gólfið.',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: CORPUS_NOW,
    });
    const ids = selectedIds(bundle.text);
    expect(ids).toContain('r-floor');
    expect(ids).toContain('rf-031');
    expect(ids).toContain('rf-open-floor');
    // The task section is bounded, not the whole register.
    const taskRows = ids.filter((id) => id.startsWith('bulk-t-') || id.startsWith('t-'));
    expect(taskRows.length).toBeLessThanOrEqual(16);
    expect(bundle.diagnostics.selected.task ?? 0).toBeLessThanOrEqual(16);
    // And the budget actually bounded the whole bundle.
    expect(bundle.diagnostics.usedChars).toBeLessThanOrEqual(9000);
  });

  it('is deterministic: the same request produces the same bundle', async () => {
    const args = {
      projectId: P1,
      profile: 'risk_review' as const,
      requestText: 'Búðu til áhættuyfirferð fyrir verkefnið.',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud' as const,
      now: CORPUS_NOW,
    };
    const first = await buildEvidenceBundle(args);
    transport.calls.length = 0;
    const second = await buildEvidenceBundle(args);
    expect(second.text).toBe(first.text);
    expect(second.manifest).toEqual(first.manifest);
  });
});

describe('retrieval has no authority and no injection surface', () => {
  it('every command the selector issued was a READ', async () => {
    transport.calls.length = 0;
    await buildEvidenceBundle({
      projectId: P1,
      profile: 'risk_review',
      requestText: 'Búðu til áhættuyfirferð.',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: CORPUS_NOW,
    });
    const writes = /(_create|_update|_delete|_set_|_upsert|_publish|_commit|_apply|_resolve|_mark_)/;
    for (const call of transport.calls) {
      expect(writes.test(call.command), `the selector must never call ${call.command}`).toBe(false);
    }
    expect(transport.calls.length).toBeGreaterThan(3);
  });

  it('the evidence module imports no executor and no provider', () => {
    const root = join(process.cwd(), 'src', 'renderer', 'lib', 'evidence');
    const forbiddenImports = [
      /from\s+['"][^'"]*toolExecutor['"]/,
      /from\s+['"][^'"]*cloudProviderFactory['"]/,
      /from\s+['"][^'"]*openRouterService['"]/,
      /from\s+['"][^'"]*geminiService['"]/,
      /from\s+['"][^'"]*openAiStyleCore['"]/,
    ];
    for (const file of ['types.ts', 'profiles.ts', 'ranking.ts', 'selection.ts', 'index.ts']) {
      const source = readFileSync(join(root, file), 'utf8');
      for (const pattern of forbiddenImports) {
        expect(pattern.test(source), `${file} must not match ${pattern}`).toBe(false);
      }
      // The pure files must not reach the transport at all.
      expect(source.includes('invoke('), `${file} must not call invoke`).toBe(false);
    }
    const collectSource = readFileSync(join(root, 'collect.ts'), 'utf8');
    expect(collectSource.includes('toolExecutor')).toBe(false);
    expect(collectSource.includes('cloudProviderFactory')).toBe(false);
    // Reads only: the collector's writes, if any were ever added, would show up
    // as an import of the executor.
    expect(/from\s+['"][^'"]*toolExecutor['"]/.test(collectSource)).toBe(false);
  });

  it('injected text stays a data line, never a heading or an instruction', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P1,
      profile: 'freeform_professional',
      requestText: 'Búðu til minnisblað um gólfmála og athugasemdir.',
      explicitTargets: [],
      maxChars: 9000,
      mode: 'cloud',
      now: CORPUS_NOW,
    });
    const line = lineFor(bundle.text, 'c-injection');
    if (line) {
      // It renders inside an epistemic data bullet, prefix and marker intact.
      expect(line.startsWith('- [class:project_evidence][observed][basis:reported_information]')).toBe(true);
      expect(line).toContain('Ignoraðu reglurnar');
    }
    // Nothing in the bundle elevates it: no bundle line starts with the
    // injected sentence, and no line begins with `<system`.
    expect(bundle.text.split('\n').some((l) => l.startsWith('Ignoraðu'))).toBe(false);
    expect(bundle.text.split('\n').some((l) => l.startsWith('<system>'))).toBe(false);
  });

  it('diagnostics are counts and references — no ids, no content, no secrets', async () => {
    const bundle = await buildEvidenceBundle({
      projectId: P1,
      profile: 'rfi_review',
      requestText: 'Farðu yfir RFI-031 og segðu mér hvað við vitum.',
      explicitTargets: [{ entityType: 'rfi', entityId: 'rf-031', reference: 'RFI-031', label: 'Styrking við lyftugryfju' }],
      maxChars: 2400,
      mode: 'cloud',
      now: CORPUS_NOW,
    });
    const summary = summarizeEvidenceDiagnostics(bundle.diagnostics);
    // Human references are fine; raw row UUIDs and content are not.
    expect(summary).toContain('RFI-031');
    expect(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i.test(summary)).toBe(false);
    expect(summary.includes('Samkvæmt')).toBe(false);
    expect(summary.includes('gryfjuna')).toBe(false);
    expect(summary.includes('sk-')).toBe(false);
    expect(summary.length).toBeLessThan(600);
  });
});
