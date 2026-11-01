/**
 * The language ONE ATLAS uses for APPLICATION-AUTHORED deterministic output.
 *
 * There are two established language facts in this application and they answer
 * different questions:
 *
 *   • `useLocaleStore.uiLanguage` — the INTERFACE (chrome) language, i18next's
 *     active language. It is persisted in the browser and applied at boot by
 *     `applyPersistedUiLanguage()`.
 *   • `useSettingsStore.language` — the "AI Response Language" setting:
 *     `'auto'` mirrors the language of the user's own message, `'en'`/`'is'`
 *     force one. `agentController.buildLanguageRule()` already gives the model
 *     that instruction.
 *
 * Deterministic answers (project status/briefing/review, meeting handoff) are
 * REPLIES, not chrome, so they follow the reply rule — never a second
 * mechanism. `'auto'` resolves the turn's own language with the same
 * `detectLanguage()` the Atlas runtime already uses for intent classification.
 * A request with no language signal falls back to the interface language, which
 * is a display default, not authority.
 */

import { detectLanguage } from './atlasRuntime/intent';
import { useSettingsStore } from '../store/useSettingsStore';
import { useLocaleStore } from '../store/useLocaleStore';

export type OutputLanguage = 'en' | 'is';

export function normaliseOutputLanguage(value: unknown): OutputLanguage {
  return value === 'is' ? 'is' : 'en';
}

/**
 * Which language application-authored reply text is written in.
 *
 * @param requestText the OPERATOR's own instruction for this turn (never
 *   document text, a tool result or model output). Used only under `'auto'`.
 */
export function resolveOutputLanguage(requestText?: string): OutputLanguage {
  const setting = useSettingsStore.getState().language;
  if (setting === 'is' || setting === 'en') return setting;

  const detected = detectLanguage(String(requestText ?? '').trim());
  if (detected === 'is') return 'is';
  if (detected === 'en') return 'en';

  // No language signal (a bare project name, an empty turn): show the interface
  // language. This cannot grant authority and does not change any calculation.
  return normaliseOutputLanguage(useLocaleStore.getState().uiLanguage);
}
