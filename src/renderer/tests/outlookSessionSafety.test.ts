/**
 * The Outlook safety contract, pinned at the source boundary.
 *
 * The live harnesses prove what a healthy Outlook does. This guard proves the
 * pieces that made a wedged Outlook worse:
 *
 *  - a reader must never START classic Outlook (repeated COM activation is what
 *    produced the "Outlook has exhausted all shared resources" loop);
 *  - the Rust commands must go through the ONE serialized runner, not spawn
 *    their own PowerShell and time out without killing it;
 *  - the runner must kill its own child and arm a cool-down on a timeout.
 *
 * A source guard is the right level here because the affected calls need a real
 * Outlook/MAPI session, which a unit test cannot create. The reader's paging is
 * proven separately by `outlookReader.test.ts` through the fixture seam.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function read(relative: string): string {
  return readFileSync(join(process.cwd(), relative), 'utf8');
}

const inbox = read('scripts/outlook_inbox.ps1');
const calendar = read('scripts/outlook_calendar.ps1');
const attachment = read('scripts/outlook_attachment.ps1');
const systemRs = read('src-tauri/src/commands/system.rs');
const attachmentRs = read('src-tauri/src/commands/attachment.rs');
const sessionRs = read('src-tauri/src/commands/outlook_session.rs');

describe('Outlook readers never launch Outlook', () => {
  for (const [name, source] of [
    ['inbox', inbox],
    ['calendar', calendar],
    ['attachment', attachment],
  ] as const) {
    it(`${name} refuses when classic Outlook is not running`, () => {
      expect(source.toLowerCase()).toContain('outlook is not running');
      expect(source).toContain("GetActiveObject('Outlook.Application')");
    });

    it(`${name} has no auto-start path`, () => {
      expect(source).not.toMatch(/Start-Process[^\n]*outlook/i);
      expect(source).not.toMatch(/\/recycle/i);
      expect(source).not.toMatch(/did not finish starting within 30 seconds/);
    });
  }
});

describe('The Rust commands use the ONE serialized Outlook runner', () => {
  it('the inbox and calendar commands call run_outlook_script with READ_TIMEOUT', () => {
    expect(systemRs).toMatch(/run_outlook_script\("inbox", SCRIPT, &args, READ_TIMEOUT\)/);
    expect(systemRs).toMatch(/run_outlook_script\("calendar", SCRIPT, &args, READ_TIMEOUT\)/);
    expect(systemRs).not.toMatch(/recv_timeout/);
    expect(systemRs).not.toMatch(/child\.wait_with_output\(\)/);
  });

  it('the attachment command uses the same runner with its own timeout', () => {
    expect(attachmentRs).toMatch(
      /run_outlook_script\("attachment", SCRIPT, &args, ATTACHMENT_TIMEOUT\)/,
    );
    expect(attachmentRs).not.toMatch(/recv_timeout/);
    expect(attachmentRs).not.toMatch(/child\.wait_with_output\(\)/);
  });

  it('the runner serializes, kills its own child, and arms a cool-down', () => {
    expect(sessionRs).toMatch(/GATE\.acquire\(GATE_WAIT\)/);
    expect(sessionRs).toContain('child.kill()');
    expect(sessionRs).toContain('note_unresponsive');
    expect(sessionRs).toContain('TIMEOUT_COOLDOWN');
  });
});
