/**
 * The Coordination page's own string table was double-encoded.
 *
 * Reported live, and confirmed in the DOM: `StaÃ°laÃ° net`, `NÃ½tt hliÃ°`,
 * `NÃ½ tenging`, `Ã–ll staÃ°a`, `Loka hliÃ°i`, `EyÃ°a` — while every other page
 * rendered Icelandic correctly. The cause was in the source file itself: UTF-8
 * bytes had been decoded as Windows-1252 and saved again, so the file held the
 * mojibake as literal characters. A runtime conversion would have been a patch
 * over a corrupted source; the strings are repaired at their source instead.
 *
 * This guard reads the real component source and fails on any residue, so the
 * corruption cannot return through another editor write.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SOURCE = readFileSync(
  join(process.cwd(), 'src/renderer/pages/CoordinationRegister.tsx'),
  'utf8',
);

const CORRECT = [
  'Staðlað net',
  'Nýtt hlið',
  'Ný tenging',
  'Öll staða',
  'Loka hliði',
  'Eyða',
];

// The three lead bytes of a UTF-8 sequence decoded as Windows-1252. Icelandic
// text never contains any of them, so their presence is always corruption.
const MOJIBAKE = /Ã.|Â.|â€./;

describe('Coordination page Icelandic text', () => {
  it('contains the correct strings at their source', () => {
    for (const text of CORRECT) {
      expect(SOURCE, `missing ${text}`).toContain(text);
    }
  });

  it('contains no double-encoded sequence anywhere', () => {
    const matches = SOURCE.match(MOJIBAKE) ?? [];
    expect(matches, `mojibake found: ${matches.slice(0, 6).join(' | ')}`).toHaveLength(0);
  });

  it('still renders the Icelandic-only page in its established language', () => {
    // The page is deliberately not routed through the i18n catalogs; the
    // repair must not silently turn it into English.
    expect(SOURCE).toContain('<h1 className="text-xl font-semibold">Samræming</h1>');
    expect(SOURCE).toContain('Engar tengingar skráðar.');
  });

  it('keeps the mutation flows and their accessible names intact', () => {
    expect(SOURCE).toContain('title="Loka hliði"');
    expect(SOURCE).toContain('title="Eyða"');
    expect(SOURCE).toContain('Eyða tengingu?');
    expect(SOURCE).toContain('Eyða hliði?');
    expect(SOURCE).toContain('ipc.coordination.interface.create');
    expect(SOURCE).toContain('ipc.coordination.milestone.update');
  });
});
