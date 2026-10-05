/**
 * P8-8B — listing/reporting phrasing is not a mutation claim.
 *
 * The claim check exists to catch a model that says it changed something it did
 * not. Read/report statements must never be mistaken for one. This is the
 * Icelandic + English regression corpus for that boundary.
 */

import { describe, it, expect } from 'vitest';
import { checkTurnClaim } from '../lib/atlasRuntime/claimCheck';
import { classifyTurn } from '../lib/atlasRuntime';

const verdictFor = (modelText: string, userMessage = 'lokaðu RFI-004') =>
  checkTurnClaim({ intent: classifyTurn(userMessage), modelText, userMessage } as any);

describe('P8-8B — read/report statements are NOT mutation claims', () => {
  const readOnly = [
    'Ég fann RFI-004 í skránni.',
    'Ég hef talið upp þær línur sem passa.',
    'Hér eru RFI-arnar sem eru opnar.',
    'Ég hef skráð hér fyrir neðan það sem ég fann.',
    'I found the email you asked about.',
    'I listed the open items below.',
    'Here are the matching rows.',
  ];
  it.each(readOnly)('no fabrication is claimed for: %s', (text) => {
    const v = verdictFor(text);
    expect(v.fabricated).toBe(false);
    expect(v.announcedOnly).toBe(false);
  });
});

describe('P8-8B — real mutation claims are still caught', () => {
  const mutating = [
    'Ég stofnaði nýtt RFI.',
    'Ég uppfærði RFI-004 og lokaði henni.',
    'Ég eyddi línunni.',
    'I created a new RFI.',
    'I updated RFI-004.',
    'I deleted the row.',
  ];
  it.each(mutating)('a completed change is detected for: %s', (text) => {
    const v = verdictFor(text);
    expect(v.fabricated).toBe(true);
  });
});
