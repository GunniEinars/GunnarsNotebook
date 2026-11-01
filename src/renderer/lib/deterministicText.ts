/**
 * Application-authored deterministic text, in the reply language.
 *
 * The deterministic project overview/briefing/review and the meeting handoff are
 * written by the APPLICATION, so they must be readable in the same language the
 * reply is in. They are not React components and cannot use `useTranslation`,
 * so they read the ONE i18next instance directly (the same imperative pattern
 * `ErrorBoundary` already uses).
 *
 * English is the source language and every `en` value is byte-identical to the
 * text these renderers produced before localization, so a turn that resolves to
 * English is unchanged.
 */

import i18n from '../i18n';
import type { OutputLanguage } from './outputLanguage';

/** Translate any namespace key as-is (e.g. `project:projectStatusActive`). */
export function translate(
  language: OutputLanguage | undefined,
  key: string,
  vars?: Record<string, unknown>
): string {
  return i18n.t(key, {
    lng: language ?? 'en',
    ...(vars ?? {}),
  }) as string;
}

export function dt(
  language: OutputLanguage | undefined,
  key: string,
  vars?: Record<string, unknown>
): string {
  return translate(language, `deterministic:${key}`, vars);
}

/**
 * Icelandic plural selection, done in JS on purpose.
 *
 * Never pass a variable named `count` to i18next: it triggers Intl.PluralRules,
 * the exact ICU dependency that silently broke dateFormat/currencyFormat on
 * WebView2's trimmed ICU build (see i18n/index.ts). These are explicit
 * one/other keys branched here instead.
 */
export function plural(language: OutputLanguage, n: number, oneKey: string, otherKey: string): string {
  if (language === 'en') return dt(language, n === 1 ? oneKey : otherKey);
  const mod10 = n % 10;
  const mod100 = n % 100;
  const singular = mod10 === 1 && mod100 !== 11;
  return dt(language, singular ? oneKey : otherKey);
}

/** `5 tasks` / `5 verkþættir`, with the noun in the language's own plural form. */
export function counted(
  language: OutputLanguage,
  n: number,
  oneKey: string,
  otherKey: string
): string {
  return `${n} ${plural(language, n, oneKey, otherKey)}`;
}
