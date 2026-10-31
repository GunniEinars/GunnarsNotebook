import { describe, it, expect, beforeEach } from 'vitest';
import {
  validateAlertMessage,
  composeAlert,
  isDuplicateAlert,
  classifyDuplicateAlert,
  rememberAlert,
  hasExcessiveRepetition,
  __resetAlertDedup,
} from '../lib/autonomousAgent/alertQuality';

describe('validateAlertMessage', () => {
  it('rejects the exact reported bug — truncated, dangling Icelandic', () => {
    // The real message the user received on Telegram, cut off at "til a".
    const bug = 'Kallaðu á kláruðu kóða fyrir aðrar breytingar til a';
    const r = validateAlertMessage(bug);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/truncat/i);
  });

  it('rejects empty and whitespace-only', () => {
    expect(validateAlertMessage('').ok).toBe(false);
    expect(validateAlertMessage('    ').ok).toBe(false);
  });

  it('rejects too-short / too-few-words alerts', () => {
    expect(validateAlertMessage('Overrun!').ok).toBe(false);
    expect(validateAlertMessage('Budget over budget').ok).toBe(false);
  });

  it('accepts a complete, useful alert', () => {
    const good =
      'Verkefni Harbour Bridge er 27% yfir kostnaðaráætlun — hafðu samband við verkkaupa strax.';
    const r = validateAlertMessage(good);
    expect(r.ok).toBe(true);
  });

  it('accepts an English alert ending in an emoji', () => {
    const r = validateAlertMessage('RFI-014 on Skarfabakki has been overdue for 21 days 🚨');
    expect(r.ok).toBe(true);
  });

  it('does not reject a complete sentence that merely ends without a period', () => {
    const r = validateAlertMessage('Client sign-off on CO-3 is now 10 days overdue and blocking work');
    expect(r.ok).toBe(true);
  });

  it('rejects the NEW gibberish class — grammatically-complete looping word-salad', () => {
    // The exact junk that reached the user's phone on 2026-07-07 (passed the old gate).
    const bug =
      'Kallaðu á kláruðu kóða fyrir aðrar breytingar til að kalla fram á kóða fyrir aðrar breytingar';
    const r = validateAlertMessage(bug);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/repetit|looping|salad/i);
  });
});

describe('hasExcessiveRepetition', () => {
  it('flags a repeated 3-word sequence', () => {
    expect(hasExcessiveRepetition('code for other changes to code for other changes')).toBe(true);
  });

  it('does not flag normal prose', () => {
    expect(
      hasExcessiveRepetition('Harbour Bridge budget is 27% over the approved figure — call the client today.')
    ).toBe(false);
  });

  it('ignores short messages', () => {
    expect(hasExcessiveRepetition('budget over budget')).toBe(false);
  });

  /**
   * Regression: the loop detector was rejecting real alerts.
   *
   * Any alert listing two or more items in parallel repeats the stock phrase
   * around them, and Icelandic repeats more of it than English. Three of six
   * realistic Icelandic alerts — including "two RFIs are N days overdue" and
   * "coordination is blocked between these disciplines" — were silently dropped
   * as "looping word-salad" and never reached the phone. Silently withholding a
   * genuine escalation is a worse failure than a slightly noisy one.
   */
  describe('enumeration is not looping', () => {
    it.each([
      ['two overdue RFIs', 'Ölgerðin: RFI-004 er 21 dag fram yfir tímamörk. RFI-007 er 18 daga fram yfir tímamörk.'],
      ['two waiting COs', 'Ölgerðin: CO-007 bíður svars í 21 dag og CO-009 bíður svars í 18 daga.'],
      ['three overdue RFIs', 'Ölgerðin: RFI-004 er 21 dag fram yfir tímamörk. RFI-007 er 18 daga fram yfir tímamörk. RFI-009 er 15 daga fram yfir tímamörk.'],
      ['blocked handoffs', 'Ölgerðin: samræming stöðvuð — ARK til BURD undirstöðuteikningar eru ekki afhentar, og ARK til LAGN teikningar eru ekki afhentar.'],
    ])('lets a real Icelandic alert through: %s', (_label, alert) => {
      expect(hasExcessiveRepetition(alert)).toBe(false);
      expect(validateAlertMessage(alert).ok).toBe(true);
    });

    it('still rejects a loop that repeats the SAME values', () => {
      // The escape hatch is anchored on DISTINCT values; repeating one item
      // verbatim collapses lexical diversity and stays rejected.
      expect(hasExcessiveRepetition('RFI-004 er 21 dag RFI-004 er 21 dag RFI-004 er 21 dag')).toBe(true);
    });

    it('still rejects looping junk that carries no concrete values', () => {
      expect(hasExcessiveRepetition('Verkefnið er í gangi og verkefnið er í gangi og verkefnið er í gangi')).toBe(true);
      expect(hasExcessiveRepetition('til a til a til a til a til a til a')).toBe(true);
    });
  });
});

describe('composeAlert', () => {
  it('always prefixes an understandable "why am I getting this" header', () => {
    const out = composeAlert('Budget is 27% over.', 'Harbour Bridge');
    expect(out.startsWith('⚠️ Atlas alert — Harbour Bridge')).toBe(true);
    expect(out).toContain('Budget is 27% over.');
  });

  it('does not duplicate the reason when the message already states it', () => {
    const out = composeAlert('Budget is 27% over.', 'X', 'Budget is 27% over');
    expect(out.match(/Budget is 27% over/gi)?.length).toBe(1);
  });
});

describe('dedup window', () => {
  beforeEach(() => __resetAlertDedup());

  it('suppresses an identical repeat but allows the first send', () => {
    const msg = composeAlert('Budget on X is 27% over — call the client.', 'X');
    expect(isDuplicateAlert(msg)).toBe(false);
    rememberAlert(msg);
    expect(isDuplicateAlert(msg)).toBe(true);
  });

  it('suppresses a near-identical reworded repeat', () => {
    const a = composeAlert('Budget on Project X is 27% over the approved figure now.', 'X');
    rememberAlert(a);
    const b = composeAlert('Budget on Project X is 27% over the approved figure today.', 'X');
    expect(isDuplicateAlert(b)).toBe(true);
  });

  it('classifies an identical repeat as exact — that precise text WAS delivered', () => {
    const msg = composeAlert('Budget on X is 27% over — call the client.', 'X');
    rememberAlert(msg);
    expect(classifyDuplicateAlert(msg)).toBe('exact');
  });

  it('classifies a reworded repeat as near — only something similar was delivered', () => {
    const a = composeAlert('Budget on Project X is 27% over the approved figure now.', 'X');
    rememberAlert(a);
    const b = composeAlert('Budget on Project X is 27% over the approved figure today.', 'X');
    expect(classifyDuplicateAlert(b)).toBe('near');
  });

  it('classifies a genuinely different alert as not a duplicate', () => {
    rememberAlert(composeAlert('Budget on X is 27% over.', 'X'));
    const other = composeAlert('RFI-9 on Y is 30 days overdue and blocking steel.', 'Y');
    expect(classifyDuplicateAlert(other)).toBeNull();
  });

  it('allows a genuinely different alert', () => {
    rememberAlert(composeAlert('Budget on X is 27% over.', 'X'));
    const other = composeAlert('RFI-9 on Y is 30 days overdue and blocking steel.', 'Y');
    expect(isDuplicateAlert(other)).toBe(false);
  });
});
