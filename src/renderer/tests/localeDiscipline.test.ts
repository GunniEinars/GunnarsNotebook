/**
 * Dates, times and money are assembled — never handed to Intl.
 *
 * The date sweep fixed 85 `toLocaleDateString()` calls and then stopped there,
 * so three whole classes of the same bug survived it and were found live on the
 * Menningarhúsið í Skagafirði project:
 *
 *   1. `toLocaleTimeString([], …)` in 21 places. `[]` means "machine locale", so
 *      every timestamp in the app rendered `2:30 PM` on this en-US Windows
 *      install instead of the 24-hour `14:30` Iceland uses.
 *
 *   2. `Intl.NumberFormat('is-IS', { currency: 'ISK' })` in the cost-estimate
 *      and procurement screens. Correct on a full-ICU runtime, silently wrong on
 *      a WebView2 with trimmed ICU data — it falls back to the machine locale
 *      rather than throwing.
 *
 *   3. Worst: the date sweep itself was a codemod that caught `Number
 *      .toLocaleString()` alongside `Date.toLocaleString()`, so ten places ended
 *      up formatting MONEY through `formatDateTime`. A 486.500.000 kr. budget
 *      rendered as a date in 1985 on the project card, the project detail page,
 *      the hand-over view and the exported report, and Atlas was handed
 *      "07.01.1970 03:47" as a project's pending cost impact to reason about.
 *
 * So the rule is enforced here rather than remembered. `dateFormat.ts` and
 * `currencyFormat.ts` are the only modules allowed to think about locales.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const RENDERER = join(process.cwd(), 'src', 'renderer');

function sourceFiles(dir: string, acc: string[] = []): string[] {
  // Tolerate a directory that vanishes or is briefly locked mid-scan: these guards
  // walk the tree while a build or an editor may be writing, and a transient EBUSY
  // must not read as "the codebase is broken".
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'tests' || entry.name === 'bindings') continue;
      sourceFiles(full, acc);
    } else if (/\.tsx?$/.test(entry.name)) {
      acc.push(full);
    }
  }
  return acc;
}

const FORMATTERS = ['lib/dateFormat.ts', 'lib/currencyFormat.ts'];

/**
 * AI API billing is genuinely priced in US dollars by the provider, so it is the
 * one place `en-US` / `USD` is correct rather than an oversight. Project money —
 * budgets, change orders, bids, labour — is ISK and belongs in currencyFormat.
 */
const AI_BILLING_USD = ['lib/pricingConfig.ts'];

function scan(): Array<{ file: string; src: string }> {
  return sourceFiles(RENDERER).map((file) => ({
    file: relative(RENDERER, file).replace(/[\\/]+/g, '/'),
    src: readFileSync(file, 'utf8'),
  }));
}

describe('locale discipline', () => {
  it('never calls toLocaleDateString or toLocaleTimeString outside dateFormat.ts', () => {
    const offenders: string[] = [];
    for (const { file, src } of scan()) {
      if (FORMATTERS.includes(file)) continue;
      for (const m of src.matchAll(/\.toLocale(DateString|TimeString)\s*\(/g)) {
        const line = src.slice(0, m.index).split('\n').length;
        offenders.push(`${file}:${line} — .toLocale${m[1]}()`);
      }
    }
    expect(
      offenders,
      `these follow the MACHINE locale, so a date reads 2/15/2026 and a time 2:30 PM.\n` +
        `Use formatDate / formatDateTime / formatDateShort / formatTime / formatDateLong:\n${offenders.join('\n')}`
    ).toEqual([]);
  });

  it('never formats a number through toLocaleString outside the formatters', () => {
    const offenders: string[] = [];
    for (const { file, src } of scan()) {
      if (FORMATTERS.includes(file)) continue;
      for (const m of src.matchAll(/\.toLocaleString\s*\(/g)) {
        const line = src.slice(0, m.index).split('\n').length;
        offenders.push(`${file}:${line} — .toLocaleString()`);
      }
    }
    expect(
      offenders,
      `grouping follows the machine locale here. Use formatNumber / formatCurrency:\n${offenders.join('\n')}`
    ).toEqual([]);
  });

  it('never builds a currency formatter with Intl outside currencyFormat.ts', () => {
    const offenders: string[] = [];
    for (const { file, src } of scan()) {
      if (FORMATTERS.includes(file) || AI_BILLING_USD.includes(file)) continue;
      for (const m of src.matchAll(/new Intl\.NumberFormat\s*\(/g)) {
        const line = src.slice(0, m.index).split('\n').length;
        offenders.push(`${file}:${line} — new Intl.NumberFormat()`);
      }
    }
    expect(
      offenders,
      `Intl.NumberFormat('is-IS') falls back to the machine locale on a trimmed-ICU\n` +
        `WebView2 without throwing. Use formatCurrency / formatNumber:\n${offenders.join('\n')}`
    ).toEqual([]);
  });

  it('never formats money through a date helper', () => {
    // The codemod-damage check. `formatDateTime(project.budget)` type-checks
    // perfectly — both are numbers — so only a text rule catches it.
    const MONEY = String.raw`\w*(?:budget|Budget|cost|Cost|amount|Amount|price|Price|value|Value|total|Total|impact|Impact|grandTotal|tokens|Tokens|requests|Requests)\w*`;
    const DATE_FN = 'formatDate|formatDateTime|formatDateShort|formatDateLong|formatTime';
    const rx = new RegExp(String.raw`\b(${DATE_FN})\s*\(\s*[\w.?\[\]]*${MONEY}\b`, 'g');

    const offenders: string[] = [];
    for (const { file, src } of scan()) {
      if (FORMATTERS.includes(file)) continue;
      for (const m of src.matchAll(rx)) {
        const line = src.slice(0, m.index).split('\n').length;
        offenders.push(`${file}:${line} — ${m[0].trim()}`);
      }
    }
    expect(
      offenders,
      `a money or count value is being rendered as a date/time:\n${offenders.join('\n')}`
    ).toEqual([]);
  });
});
