/**
 * write-basis CANDIDATES — pure evidence, never authority.
 *
 * Proves the pre-enforcement half of v3.79.23 Commit 2a:
 *   • explicit write commands become clause-scoped candidates;
 *   • state reports ("RFI-004 er enn í vinnslu.") become UNRESOLVED candidates
 *     that carry the verbatim phrase and grant nothing;
 *   • questions, read framing, source attribution and quoted text produce
 *     nothing;
 *   • a compound request yields SEPARATE clause candidates, never a union of
 *     registers and kinds;
 *   • a bare confirmation inherits nothing.
 */

import { describe, it, expect } from 'vitest';
import {
  analyzeWriteBasis,
  findExplicitWriteCandidates,
  findStateReportCandidates,
} from '../lib/atlasRuntime/writeBasis';

describe('explicit candidates — clauses that ask for a change', () => {
  it('recognises an imperative with a reference and a register', () => {
    const candidates = findExplicitWriteCandidates('Skráðu athugasemd við RFI-004.');
    expect(candidates).toHaveLength(1);
    const c = candidates[0];
    expect(c.kind).toBe('explicit_candidate');
    expect(c.actionFamily).toBe('create');
    expect(c.register).toBe('rfi');
    expect(c.reference).toBe('RFI-004');
    expect(c.provenance.source).toBe('current_user_message');
    expect(c.provenance.instruction).toContain('Skráðu');
  });

  it('marks an update family as requiring an existing target', () => {
    const [c] = findExplicitWriteCandidates('Lokaðu RFI-004.');
    expect(c.actionFamily).toBe('update');
    expect(c.constraints?.existingTargetRequired).toBe(true);
  });

  it('a read-only turn produces no explicit candidate', () => {
    expect(findExplicitWriteCandidates('Sýndu mér skrána.')).toHaveLength(0);
    expect(findExplicitWriteCandidates('Hvað stendur í skránni?')).toHaveLength(0);
  });
});

describe('state-report candidates — asserted state, unresolved', () => {
  it('recognises "RFI-004 er enn í vinnslu." as an unresolved candidate', () => {
    const candidates = findStateReportCandidates('RFI-004 er enn í vinnslu.');
    expect(candidates).toHaveLength(1);
    const c = candidates[0];
    expect(c.kind).toBe('state_report_candidate');
    expect(c.actionFamily).toBe('update');
    expect(c.reference).toBe('RFI-004');
    expect(c.register).toBe('rfi');
    expect(c.statusAssertion.phrase).toContain('vinnslu');
    expect(c.statusAssertion.negated).toBe(false);
    // Unresolved evidence, never a permission.
    expect(c.constraints.resolved).toBe(false);
    expect(c.constraints.existingTargetRequired).toBe(true);
    expect(c.constraints.field).toBe('status');
  });

  it('recognises a bare status assertion "AF-102 samþykkt."', () => {
    const candidates = findStateReportCandidates('AF-102 samþykkt.');
    expect(candidates).toHaveLength(1);
    expect(candidates[0].reference).toBe('AF-102');
    expect(candidates[0].statusAssertion.phrase).toBe('samþykkt');
  });

  it('carries a negated status verbatim without interpreting it', () => {
    const [c] = findStateReportCandidates('RFI-004 er ekki í vinnslu.');
    expect(c.statusAssertion.negated).toBe(true);
  });

  it('a question about a state is not a candidate', () => {
    expect(findStateReportCandidates('Er RFI-004 enn í vinnslu?')).toHaveLength(0);
    expect(findStateReportCandidates('Hvað er staðan á RFI-004?')).toHaveLength(0);
  });

  it('a read framing is not a candidate', () => {
    expect(findStateReportCandidates('Sýndu mér RFI-004.')).toHaveLength(0);
  });

  it('a source-attributed statement is not a candidate', () => {
    expect(findStateReportCandidates('RFI-004 er enn í vinnslu, samkvæmt skjalinu.')).toHaveLength(0);
  });

  it('a fully quoted statement is not a candidate', () => {
    expect(findStateReportCandidates('"RFI-004 er enn í vinnslu."')).toHaveLength(0);
  });

  it('an unresolved reference cannot produce a candidate at all', () => {
    expect(findStateReportCandidates('Er eitthvað í vinnslu?')).toHaveLength(0);
    expect(findStateReportCandidates('Það er enn í vinnslu.')).toHaveLength(0);
  });
});

describe('compound requests stay clause-scoped — no union', () => {
  it('"Show me RFI-002 and add a note to it." is a READ clause + a CREATE NOTE clause', () => {
    const message = 'Show me RFI-002 and add a note to it.';
    const evidence = analyzeWriteBasis(message);
    const candidates = findExplicitWriteCandidates(message);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].actionFamily).toBe('create');
    expect(candidates[0].register).toBe('note');
    // The READ clause is visible as a clause and contributes no write candidate.
    expect(evidence.clauses.some((c) => c.verb === 'read')).toBe(true);
    // No free-standing union of registers/kinds that would authorise an
    // unrequested combination.
    expect(Object.prototype.hasOwnProperty.call(evidence, 'registers')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(evidence, 'kinds')).toBe(false);
  });
});

describe('quote isolation — quoted content never becomes a command', () => {
  it('a fully quoted command produces no explicit candidate', () => {
    expect(findExplicitWriteCandidates('"Skráðu nýtt RFI."')).toHaveLength(0);
    // And no clause reads as a write: quoted content is not the user's instruction.
    expect(analyzeWriteBasis('"Skráðu nýtt RFI."').clauses.every((c) => !c.isWrite)).toBe(true);
  });

  it('a command quoted inside a question produces no explicit candidate', () => {
    expect(findExplicitWriteCandidates("Segðu mér hvað 'Skráðu nýtt RFI' þýðir.")).toHaveLength(0);
  });

  it('the user’s own command around a quoted prohibition is still a candidate', () => {
    const candidates = findExplicitWriteCandidates('Bættu við textanum: "Ekki breyta neinu."');
    expect(candidates).toHaveLength(1);
    expect(candidates[0].actionFamily).toBe('create');
  });
});

describe('confirmations inherit nothing (2a)', () => {
  it('a bare "Já." / "Yes." produces no candidate', () => {
    for (const message of ['Já.', 'Yes.', 'Já, gerðu það.']) {
      const evidence = analyzeWriteBasis(message);
      expect(evidence.kind, message).toBe('none');
      expect(evidence.candidates, message).toHaveLength(0);
    }
  });
});

describe('analyzeWriteBasis — the summary verdict', () => {
  it('reports none when nothing is asked or asserted', () => {
    const evidence = analyzeWriteBasis('Hvað er nýtt í morgun?');
    expect(evidence.kind).toBe('none');
    expect(evidence.candidates).toHaveLength(0);
  });

  it('reports explicit_candidate when a command is present', () => {
    expect(analyzeWriteBasis('Skráðu nýtt RFI.').kind).toBe('explicit_candidate');
  });

  it('reports state_report_candidate when only a state is asserted', () => {
    expect(analyzeWriteBasis('RFI-004 er enn í vinnslu.').kind).toBe('state_report_candidate');
  });

  it('never produces a resolved grant', () => {
    const evidence = analyzeWriteBasis('Skráðu athugasemd við RFI-004.');
    expect(evidence.candidates.length).toBeGreaterThan(0);
    for (const candidate of evidence.candidates) {
      const record = candidate as unknown as Record<string, unknown>;
      expect(Object.prototype.hasOwnProperty.call(record, 'resolved'), 'no resolved field').toBe(false);
      expect(Object.prototype.hasOwnProperty.call(record, 'allowed'), 'no allowed field').toBe(false);
      if (candidate.kind === 'state_report_candidate') {
        expect(candidate.constraints.resolved).toBe(false);
      }
    }
  });
});

describe('writeBasis is a pure evidence module', () => {
  it('imports no executor, envelope, claim or IPC surface', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/renderer/lib/atlasRuntime/writeBasis.ts'), 'utf8');
    for (const forbidden of ['toolExecutor', 'writeEnvelope', 'checkWriteAuthority', 'tauriAdapter', "from './ipc'", "from '../ipc'"]) {
      expect(src.includes(forbidden), forbidden).toBe(false);
    }
  });
});
