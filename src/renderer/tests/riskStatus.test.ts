/**
 * A risk being mitigated is still a risk.
 *
 * `risk.status === 'open'` was written out ~15 times across the renderer while
 * Rust stored `status` as free text and two different frontend enums disagreed
 * about what the values were. `mitigating` — written by `scheduleRiskService`'s
 * enum and by Atlas through `update_risk` — matched none of those fifteen
 * checks.
 *
 * Replayed against the live Menningarhúsið í Skagafirði register, that meant
 * the single highest-scoring risk (score 25) was counted nowhere: not open, not
 * critical, not in Atlas's urgency score, not in the weekly report, not in the
 * hand-over PDF. These pin the rule so it cannot regress.
 */

import { describe, it, expect } from 'vitest';
import {
  isOpenRisk, isClosedRisk, isTerminalRiskStatus, isCriticalOpenRisk, isHighOpenRisk,
  normalizeRiskStatus, riskLevel, RISK_STATUSES, TERMINAL_RISK_STATUSES,
} from '../lib/riskStatus';

const risk = (status: string, riskScore = 10) => ({ status, riskScore });

describe('what counts as open', () => {
  it('counts a risk under active mitigation as open', () => {
    // The incident: score 25, status `mitigating`, invisible everywhere.
    expect(isOpenRisk(risk('mitigating', 25))).toBe(true);
    expect(isCriticalOpenRisk(risk('mitigating', 25))).toBe(true);
  });

  it('counts a materialised risk as open — it became an issue', () => {
    expect(isOpenRisk(risk('occurred', 20))).toBe(true);
  });

  it('counts plain open as open', () => {
    expect(isOpenRisk(risk('open'))).toBe(true);
  });

  it('does not count a risk that has been dealt with', () => {
    expect(isOpenRisk(risk('mitigated'))).toBe(false);
    expect(isOpenRisk(risk('accepted'))).toBe(false);
    expect(isOpenRisk(risk('closed'))).toBe(false);
  });

  it('counts an unknown status as open', () => {
    // Losing a risk off the register is worse than showing one too many.
    expect(isOpenRisk(risk('under-review'))).toBe(true);
    expect(isOpenRisk(risk('eitthvað'))).toBe(true);
    expect(isOpenRisk(risk(''))).toBe(true);
    expect(isOpenRisk({})).toBe(true);
    expect(isOpenRisk(null)).toBe(true);
  });

  it('ignores case and surrounding whitespace', () => {
    expect(isOpenRisk(risk(' MITIGATED '))).toBe(false);
    expect(isOpenRisk(risk('Closed'))).toBe(false);
  });
});

describe('isClosedRisk', () => {
  it('is the terminal set, and mitigating is not in it', () => {
    expect(isClosedRisk(risk('mitigated'))).toBe(true);
    expect(isClosedRisk(risk('mitigating'))).toBe(false);
    expect(isTerminalRiskStatus('accepted')).toBe(true);
    expect([...TERMINAL_RISK_STATUSES].sort()).toEqual(['accepted', 'closed', 'mitigated']);
  });
});

describe('score bands', () => {
  it('matches the bands the register and the PDF both used', () => {
    expect(riskLevel(25)).toBe('critical');
    expect(riskLevel(15)).toBe('critical');
    expect(riskLevel(14)).toBe('high');
    expect(riskLevel(9)).toBe('high');
    expect(riskLevel(8)).toBe('medium');
    expect(riskLevel(4)).toBe('medium');
    expect(riskLevel(3)).toBe('low');
    expect(riskLevel(0)).toBe('low');
    expect(riskLevel(null)).toBe('low');
  });

  it('separates critical from high without overlap', () => {
    expect(isCriticalOpenRisk(risk('open', 16))).toBe(true);
    expect(isHighOpenRisk(risk('open', 16))).toBe(false);
    expect(isHighOpenRisk(risk('open', 12))).toBe(true);
    expect(isCriticalOpenRisk(risk('open', 12))).toBe(false);
  });

  it('never calls a closed risk critical, however high it scores', () => {
    expect(isCriticalOpenRisk(risk('closed', 25))).toBe(false);
    expect(isHighOpenRisk(risk('mitigated', 12))).toBe(false);
  });
});

describe('normalizeRiskStatus', () => {
  it('maps the words a model or an import actually uses', () => {
    expect(normalizeRiskStatus('in mitigation')).toBe('mitigating');
    expect(normalizeRiskStatus('MITIGATING')).toBe('mitigating');
    expect(normalizeRiskStatus('treated')).toBe('mitigated');
    expect(normalizeRiskStatus('tolerated')).toBe('accepted');
    expect(normalizeRiskStatus('resolved')).toBe('closed');
    expect(normalizeRiskStatus('materialised')).toBe('occurred');
  });

  it('defaults to open rather than to a terminal state', () => {
    // An unrecognised status must never silently retire a risk.
    expect(normalizeRiskStatus('nonsense')).toBe('open');
    expect(normalizeRiskStatus('')).toBe('open');
    expect(normalizeRiskStatus(null)).toBe('open');
  });

  it('round-trips every declared status', () => {
    for (const s of RISK_STATUSES) expect(normalizeRiskStatus(s)).toBe(s);
  });
});

describe('the live register', () => {
  it('finds the exposure the old check missed', () => {
    // The seven real rows from Menningarhúsið í Skagafirði.
    const register = [
      risk('mitigating', 25), risk('mitigated', 16), risk('closed', 12),
      risk('mitigated', 9), risk('closed', 4), risk('closed', 2), risk('accepted', 2),
    ];
    const oldWay = register.filter((r) => r.status === 'open');
    const nowWay = register.filter(isOpenRisk);

    expect(oldWay).toHaveLength(0);          // what every counter used to see
    expect(nowWay).toHaveLength(1);          // the score-25 risk, back on the board
    expect(register.filter(isCriticalOpenRisk)).toHaveLength(1);
  });
});
