/**
 * ATLAS RUNTIME STAGE 5 — BLOCKER B2: USER-CONFIRMATION FAILS CLOSED.
 *
 * Independent review reproduction — all three were INCORRECTLY user-confirmed:
 *   "If all four openings are new, update the survey."   (conditional)
 *   "The contractor says all four openings are new."     (reported speech)
 *   "Not all four openings are new."                     (negation)
 *
 * A turn becomes `[class:conversation][confirmed][basis:user_confirmation]
 * [user-confirmed]` ONLY when the user's own utterance deterministically
 * asserts the proposition. Conditional / hypothetical / reported / negated /
 * hedged / interrogative clauses are refused. Prefer a false negative over a
 * false confirmed fact.
 *
 * Non-vacuity: the three false positives above extract a confirmation against
 * 3.79.x and return null once the guards exist.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EvidenceCorpus } from './fixtures/evidenceCorpus';
import { extractUserConfirmation } from '../lib/evidence/userConfirmation';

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

const { transport } = await import('./fixtures/evidenceTransport');
const { buildEvidenceBundle } = await import('../lib/evidence');

const P = 'p-stage5-confirm';
const NOW = 1_700_000_000_000;

const EMPTY_CORPUS = {
  projects: [{ id: P, name: 'B2', status: 'active', metadata: {} }],
  knowledgeBases: {},
  tasks: [],
  risks: [],
  rfis: [],
  deliverables: [],
  events: [],
  minutes: [],
  communications: [],
  loops: [],
  documents: [],
  links: [],
} as unknown as EvidenceCorpus;

beforeEach(() => transport.bind(EMPTY_CORPUS));

describe('B2 — English: a proposition is confirmed only when the user asserts it', () => {
  it('QUESTION is refused', () => {
    expect(extractUserConfirmation('Are all four V02 openings new?')).toBeNull();
  });

  it('HYPOTHETICAL is refused', () => {
    expect(extractUserConfirmation('If all four openings are new, update the survey.')).toBeNull();
  });

  it('REPORTED SPEECH is refused', () => {
    expect(extractUserConfirmation('The contractor says all four openings are new.')).toBeNull();
    expect(extractUserConfirmation('According to the site report, all four openings are new.')).toBeNull();
    expect(extractUserConfirmation('They told us all four openings are new.')).toBeNull();
  });

  it('NEGATION is refused', () => {
    expect(extractUserConfirmation('Not all four openings are new.')).toBeNull();
    expect(extractUserConfirmation('All four openings are not new.')).toBeNull();
  });

  it('HEDGED is refused', () => {
    expect(extractUserConfirmation('I think all four openings might be new.')).toBeNull();
    expect(extractUserConfirmation('Maybe all four openings are new.')).toBeNull();
    expect(extractUserConfirmation('Perhaps all four openings are newly installed.')).toBeNull();
  });

  it('EXPLICIT confirmation is extracted', () => {
    expect(extractUserConfirmation('All four V02 openings are new.')).toContain('All four V02 openings are new');
  });

  it('CORRECTION is extracted (a leading "No," is affirmation, not negation)', () => {
    expect(extractUserConfirmation('No, opening 1 is new too — they are all new.')).toContain('new');
  });
});

describe('B2 — Icelandic: the same guards, in the language Atlas works in', () => {
  it('CONDITIONAL is refused', () => {
    expect(extractUserConfirmation('Ef allar fjórar opnanir eru nýjar, uppfærðu könnunina.')).toBeNull();
  });

  it('REPORTED SPEECH is refused', () => {
    expect(extractUserConfirmation('Verktakinn segir að allar fjórar opnanir eru nýjar.')).toBeNull();
    expect(extractUserConfirmation('Samkvæmt skýrslunni eru allar fjórar opnanir nýjar.')).toBeNull();
  });

  it('NEGATION is refused', () => {
    expect(extractUserConfirmation('Allar fjórar opnanir eru ekki nýjar.')).toBeNull();
  });

  it('EXPLICIT confirmation is extracted', () => {
    expect(extractUserConfirmation('Allar fjórar V02 opnanir eru nýjar.')).toContain('nýjar');
  });
});

describe('B2 — a refused turn creates no confirmation candidate and no durable row', () => {
  it('the blocked messages produce NO confirmation evidence', async () => {
    for (const message of [
      'If all four openings are new, update the survey.',
      'The contractor says all four openings are new.',
      'Not all four openings are new.',
      'Ef allar fjórar opnanir eru nýjar, uppfærðu könnunina.',
      'Allar fjórar opnanir eru ekki nýjar.',
    ]) {
      transport.bind(EMPTY_CORPUS);
      const bundle = await buildEvidenceBundle({
        projectId: P,
        profile: 'focused_question',
        requestText: message,
        explicitTargets: [],
        maxChars: 2400,
        mode: 'cloud',
        now: NOW,
      });
      expect(bundle.text, message).not.toContain('user-confirmation');
      expect(bundle.manifest.some((m) => m.sourceId === 'material:user-confirmation'), message).toBe(false);
      // Collection is read-only: no write verb may ever appear.
      expect(transport.calls.every((c) => !/(create|update|add|write|delete)/.test(c.command)), message).toBe(true);
    }
  });

  it('the explicit confirmation renders [user-confirmed] and is manifest-ineligible', async () => {
    transport.bind(EMPTY_CORPUS);
    const bundle = await buildEvidenceBundle({
      projectId: P,
      profile: 'focused_question',
      requestText: 'All four V02 openings are new.',
      explicitTargets: [],
      maxChars: 2400,
      mode: 'cloud',
      now: NOW,
    });
    const line = bundle.text.split('\n').find((l) => l.includes('user-confirmation')) ?? '';
    expect(line).toContain('[class:conversation][confirmed][basis:user_confirmation]');
    expect(line).toContain('[user-confirmed]');
    expect(bundle.manifest.some((m) => m.sourceId === 'material:user-confirmation')).toBe(false);
    expect(transport.calls.every((c) => !/(create|update|add|write|delete)/.test(c.command))).toBe(true);
  });
});
