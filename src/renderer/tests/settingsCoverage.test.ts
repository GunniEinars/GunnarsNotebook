/**
 * A setting you cannot change is not a setting.
 *
 * Adding a field to `AI_SETTINGS_DEFAULTS` is half the job. If nothing in
 * Settings.tsx reads or writes it, the value is frozen at its default forever
 * and the only sign is a user saying "I can't change this" — which is exactly
 * how the `NumericField` bug surfaced, and how a genuinely orphaned setting
 * would surface too.
 *
 * This checks the wiring end to end:
 *   1. every setting is reachable from the Settings page, and
 *   2. the save path writes the WHOLE draft, so a new field cannot be silently
 *      dropped on the way to the store.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AI_SETTINGS_DEFAULTS } from '../store/useAiSettingsStore';

const SETTINGS_TSX = readFileSync(
  join(process.cwd(), 'src', 'renderer', 'pages', 'Settings.tsx'),
  'utf8'
);

/**
 * Settings that legitimately have no control of their own.
 * Each entry is a claim that the value is set some other way — keep it short,
 * because "no UI" is usually a bug rather than a design.
 */
const NO_DIRECT_CONTROL = new Set<string>([
  // Derived from the provider/engine choice via computeAdaptiveDefaults().
  'numCtx',
]);

describe('every AI setting is reachable', () => {
  it('is referenced somewhere on the Settings page', () => {
    const orphans = Object.keys(AI_SETTINGS_DEFAULTS).filter(
      (key) => !NO_DIRECT_CONTROL.has(key) && !SETTINGS_TSX.includes(key)
    );

    expect(
      orphans,
      `these settings exist but nothing on the Settings page touches them, so they are ` +
        `stuck at their default forever:\n${orphans.join('\n')}`
    ).toEqual([]);
  });

  it('has a control for the inbox watcher, not just a stored value', () => {
    // The feature is opt-in, so if the toggle is missing it can never be
    // switched on and the whole inbound path is dead code.
    expect(SETTINGS_TSX).toContain('inboxWatchEnabled');
    expect(SETTINGS_TSX).toContain('inboxWatchMinutes');
    expect(SETTINGS_TSX).toMatch(/patchAiDraft\(\{\s*inboxWatchEnabled/);
  });

  it('has a control for the calendar watcher, not just a stored value', () => {
    expect(SETTINGS_TSX).toContain('calendarWatchEnabled');
    expect(SETTINGS_TSX).toContain('calendarWatchMinutes');
    expect(SETTINGS_TSX).toMatch(/patchAiDraft\(\{\s*calendarWatchEnabled/);
  });
});

describe('the save path cannot drop a field', () => {
  it('spreads the whole draft rather than listing fields by hand', () => {
    // A hand-written list is the failure mode where adding a setting silently
    // fails to persist. `{ ...aiDraft, … }` makes that impossible.
    expect(SETTINGS_TSX).toMatch(/const savedAi = \{\s*\n?\s*\.\.\.aiDraft,/);
  });

  it('folds the separate-state fields back into the draft after saving', () => {
    // Otherwise the store holds the new value while the draft holds the old
    // one and "Unsaved changes" stays on screen forever, however many times
    // Save is pressed.
    expect(SETTINGS_TSX).toContain('setAiDraft(savedAi)');
  });

  it('derives the dirty check from the settings keys, not a hand-written list', () => {
    expect(SETTINGS_TSX).toMatch(/Object\.keys\(AI_SETTINGS_DEFAULTS\)/);
  });
});

describe('numeric fields commit on blur, not only when already valid', () => {
  it('does not gate the keystroke on the value being in range', () => {
    // The regression: `if (!isNaN(n) && n >= min && n <= max) onChange(n)` as
    // the ONLY commit path makes any field with min > 9 impossible to type
    // into, because every multi-digit value passes through an out-of-range
    // prefix. There must be a blur/Enter commit that clamps instead.
    expect(SETTINGS_TSX).toMatch(/onBlur=\{\(e\) => \{/);
    expect(SETTINGS_TSX).toContain('Math.min(max, Math.max(min, n))');
  });
});
