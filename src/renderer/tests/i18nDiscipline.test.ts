/**
 * EN/IS translation resources and their call sites, held to the same discipline
 * as dates and currency (see localeDiscipline.test.ts) for the same reason: a
 * silently wrong or missing string is worse than an obviously broken one.
 *
 *   1. Key parity. Namespaces are hand-edited JSON, and a key added to en/*.json
 *      without its is/*.json twin renders as a raw key or an English fallback
 *      under the Icelandic toggle — indistinguishable from "translated" unless
 *      checked mechanically.
 *
 *   2. No `{{count}}` interpolation variable, anywhere. i18next auto-resolves an
 *      `_one`/`_other` suffix via Intl.PluralRules the instant it sees a `count`
 *      option — the exact ICU dependency that silently broke dateFormat and
 *      currencyFormat on WebView2's trimmed ICU build (ADR in dateFormat.ts /
 *      currencyFormat.ts). Plural keys here are explicit (`fooOne` / `fooOther`)
 *      and branched in plain JS instead — see i18n/index.ts.
 *
 *   3. Flat keys only. Nested JSON objects would make the parity check below
 *      miss a mismatch, and react-i18next's default keySeparator ('.') would
 *      silently reinterpret a dotted key as a nesting path.
 *
 *   4. Every literal `t('ns:key')` call site resolves to a real key. A typo'd
 *      key renders as the raw string `ns:key` in the UI — this catches it at
 *      test time instead of when someone toggles to Icelandic and reads it.
 *      Dynamic keys (template literals, e.g. the nav bar's `t(`nav:${href}`,
 *      fallback)`) always carry a JS fallback and are intentionally excluded —
 *      grep can't resolve them, and they don't need it to fail safe.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const RENDERER = join(process.cwd(), 'src', 'renderer');
const LOCALES = join(RENDERER, 'i18n', 'locales');

function sourceFiles(dir: string, acc: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'tests' || entry.name === 'bindings' || entry.name === 'i18n') continue;
      sourceFiles(full, acc);
    } else if (/\.tsx?$/.test(entry.name)) {
      acc.push(full);
    }
  }
  return acc;
}

function namespaceFiles(lang: 'en' | 'is'): string[] {
  try {
    return readdirSync(join(LOCALES, lang)).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
}

function loadNamespace(lang: 'en' | 'is', file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(LOCALES, lang, file), 'utf8'));
}

const EN_NAMESPACES = namespaceFiles('en');
const IS_NAMESPACES = namespaceFiles('is');

describe('i18n discipline', () => {
  it('every en namespace file has an is twin and vice versa', () => {
    const enSet = new Set(EN_NAMESPACES);
    const isSet = new Set(IS_NAMESPACES);
    const missingIs = EN_NAMESPACES.filter((f) => !isSet.has(f));
    const missingEn = IS_NAMESPACES.filter((f) => !enSet.has(f));
    expect(missingIs, `locales/is/ is missing: ${missingIs.join(', ')}`).toEqual([]);
    expect(missingEn, `locales/en/ is missing: ${missingEn.join(', ')}`).toEqual([]);
  });

  it('every namespace has identical keys in en and is', () => {
    const offenders: string[] = [];
    for (const file of EN_NAMESPACES) {
      if (!IS_NAMESPACES.includes(file)) continue; // reported by the previous test
      const en = Object.keys(loadNamespace('en', file)).sort();
      const is = Object.keys(loadNamespace('is', file)).sort();
      const enSet = new Set(en);
      const isSet = new Set(is);
      const missingIs = en.filter((k) => !isSet.has(k));
      const missingEn = is.filter((k) => !enSet.has(k));
      if (missingIs.length) offenders.push(`${file}: is/ missing key(s) ${missingIs.join(', ')}`);
      if (missingEn.length) offenders.push(`${file}: en/ missing key(s) ${missingEn.join(', ')}`);
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('no key is a nested object — flat keys only', () => {
    const offenders: string[] = [];
    for (const lang of ['en', 'is'] as const) {
      for (const file of namespaceFiles(lang)) {
        const ns = loadNamespace(lang, file);
        for (const [key, value] of Object.entries(ns)) {
          if (typeof value === 'object' && value !== null) {
            offenders.push(`locales/${lang}/${file}: "${key}" is a nested object`);
          }
        }
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('no translation value is empty', () => {
    const offenders: string[] = [];
    for (const lang of ['en', 'is'] as const) {
      for (const file of namespaceFiles(lang)) {
        const ns = loadNamespace(lang, file);
        for (const [key, value] of Object.entries(ns)) {
          if (typeof value === 'string' && value.trim() === '') {
            offenders.push(`locales/${lang}/${file}: "${key}" is empty`);
          }
        }
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('never interpolates a variable named `count`', () => {
    // Reserved by i18next to trigger Intl.PluralRules-based suffix resolution.
    // See the header comment and i18n/index.ts.
    const offenders: string[] = [];
    for (const lang of ['en', 'is'] as const) {
      for (const file of namespaceFiles(lang)) {
        const ns = loadNamespace(lang, file);
        for (const [key, value] of Object.entries(ns)) {
          if (typeof value === 'string' && /\{\{\s*count\s*\}\}/.test(value)) {
            offenders.push(`locales/${lang}/${file}: "${key}" uses {{count}} — use {{n}} and branch _one/_other in JS`);
          }
        }
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('every literal "ns:key" string (direct t() call or a label-key lookup map) resolves to a real key', () => {
    const enByNamespace = new Map(EN_NAMESPACES.map((f) => [f.replace(/\.json$/, ''), loadNamespace('en', f)]));
    const nsAlternation = EN_NAMESPACES.map((f) => f.replace(/\.json$/, '')).join('|');
    // Two shapes, both restricted to a real namespace name so they don't
    // false-positive on an unrelated "foo:bar" string:
    //   1. t('ns:key') — a direct call.
    //   2. identifier: 'ns:key' — a label-key lookup map, e.g.
    //      STATUS_LABEL_KEY = { draft: 'registers:coStatusDraft', ... }, read
    //      later via t(STATUS_LABEL_KEY[status]). This shape is what the
    //      original t(...)-only pattern missed (found live:
    //      ChangeOrderRegister.tsx's coStatus*/coType* keys shipped broken).
    // Matching ANY 'ns:key' string regardless of shape was tried and reverted:
    // several namespace names ("project", "ai", "settings", "tasks") collide
    // with real IPC channel prefixes (tauriAdapter.invoke('project:list', …)),
    // so it flagged legitimate IPC calls as broken translation keys. The
    // `identifier:` / `t(` prefix requirement is what tells the two apart —
    // an IPC call's string is a bare function argument, never preceded by
    // `someName:`.
    const DIRECT_CALL = new RegExp(String.raw`\bt\(\s*['"](${nsAlternation}):([\w.-]+)['"]`, 'g');
    const LOOKUP_MAP_VALUE = new RegExp(String.raw`[a-zA-Z_$][\w]*\s*:\s*['"](${nsAlternation}):([\w.-]+)['"]`, 'g');
    // LOOKUP_MAP_VALUE's `identifier: 'ns:key'` shape also matches IPC
    // routing/action-metadata objects that happen to use the same
    // `domain:verb` convention as an IPC channel name (e.g. `{ type:
    // 'project:delete' }` in an activity-log entry) — a real, distinct use of
    // the same string shape, not a translation lookup. These files are known
    // to contain that pattern and never contain an i18n label-key map.
    //
    // Empty since 3.77.0: the one entry (`AiAuditPanel.tsx`) was removed with
    // the file itself when the duplicate bottom AI Actions launcher was
    // consolidated into the header Actions menu — its successor
    // (`AiActionsPanel.tsx`) carries no such string.
    const LOOKUP_MAP_EXCLUDED: string[] = [];
    const LOOKUP_MAP_EXCLUDED_DIRS = ['lib/'];

    const offenders: string[] = [];
    for (const file of sourceFiles(RENDERER)) {
      const rel = relative(RENDERER, file).replace(/[\\/]+/g, '/');
      const src = readFileSync(file, 'utf8');
      const skipLookupMap = LOOKUP_MAP_EXCLUDED.includes(rel) || LOOKUP_MAP_EXCLUDED_DIRS.some((d) => rel.startsWith(d));
      const seen = new Set<number>(); // dedup: LOOKUP_MAP_VALUE's leading \b can overlap DIRECT_CALL matches
      for (const CALL of skipLookupMap ? [DIRECT_CALL] : [DIRECT_CALL, LOOKUP_MAP_VALUE]) {
        for (const m of src.matchAll(CALL)) {
          if (seen.has(m.index)) continue;
          seen.add(m.index);
          const [, ns, key] = m;
          const namespace = enByNamespace.get(ns);
          const line = src.slice(0, m.index).split('\n').length;
          if (!namespace) {
            offenders.push(`${rel}:${line}: unknown namespace "${ns}" in '${ns}:${key}'`);
            continue;
          }
          if (!(key in namespace)) {
            offenders.push(`${rel}:${line}: '${ns}:${key}' — no such key in locales/en/${ns}.json`);
          }
        }
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });
});
