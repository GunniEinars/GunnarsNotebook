/**
 * P1-A — the persisted interface language is active at BOOT.
 *
 * The daily-use acceptance reported the whole application staying English until
 * Settings was opened. The cause was module reachability, not the setting: the
 * locale store was imported ONLY by the lazy Settings route, so its persisted
 * value reached i18next only when that chunk loaded.
 *
 * These tests exercise the bootstrap seam (`applyPersistedUiLanguage`), the ONE
 * persisted value, and the ONE i18next instance. They do not assert component
 * formatting.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const RENDERER = join(process.cwd(), 'src', 'renderer');
const STORAGE_KEY = 'gunnars-ui-locale';

function persist(language: unknown): void {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ state: { uiLanguage: language }, version: 1 })
  );
}

async function boot() {
  const locale = await import('../store/useLocaleStore');
  const i18n = (await import('../i18n')).default;
  const applied = locale.applyPersistedUiLanguage();
  return { locale, i18n, applied };
}

describe('P1-A — persisted interface language at startup', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it('applies an Icelandic persisted preference before the first render', async () => {
    persist('is');
    const { applied, i18n, locale } = await boot();
    expect(applied).toBe('is');
    expect(i18n.language).toBe('is');
    expect(locale.useLocaleStore.getState().uiLanguage).toBe('is');
    // Proof the language is really loaded, not just the flag set.
    expect(i18n.t('project:mtReviewTitle')).toBe('Verkefnatillögur úr fundargerð');
  });

  it('applies an English persisted preference before the first render', async () => {
    persist('en');
    const { applied, i18n } = await boot();
    expect(applied).toBe('en');
    expect(i18n.language).toBe('en');
    expect(i18n.t('project:mtReviewTitle')).toBe('Task proposals from the meeting');
  });

  it('keeps the existing English fallback when no preference is saved', async () => {
    const { applied, i18n } = await boot();
    expect(applied).toBe('en');
    expect(i18n.language).toBe('en');
  });

  it('falls back honestly on a corrupt preference instead of failing to start', async () => {
    persist('fr');
    const { applied, i18n, locale } = await boot();
    expect(applied).toBe('en');
    expect(i18n.language).toBe('en');
    // The picker shows the language actually in use.
    expect(locale.useLocaleStore.getState().uiLanguage).toBe('en');
  });

  it('survives unreadable persisted JSON without throwing', async () => {
    localStorage.setItem(STORAGE_KEY, '{not json');
    const { applied } = await boot();
    expect(applied).toBe('en');
  });

  it('applies a language change immediately, without opening Settings', async () => {
    const { locale, i18n } = await boot();
    expect(i18n.language).toBe('en');
    locale.useLocaleStore.getState().setUiLanguage('is');
    expect(i18n.language).toBe('is');
    expect(i18n.t('project:mtReviewTitle')).toBe('Verkefnatillögur úr fundargerð');
  });

  it('restart (a fresh module graph) keeps the selected language', async () => {
    persist('is');
    await boot();
    vi.resetModules();
    const { applied, i18n } = await boot();
    expect(applied).toBe('is');
    expect(i18n.language).toBe('is');
  });

  it('both ONE ATLAS chat surfaces read the ONE i18next instance', () => {
    // Not a formatting assertion: both surfaces must consume the global i18n
    // instance (no second locale store, no per-surface language state).
    for (const rel of [
      'components/ai/ChatInterface.tsx',
      'components/notebook/EnhancedChatPanel.tsx',
    ]) {
      const path = join(RENDERER, rel);
      let src: string;
      try {
        src = readFileSync(path, 'utf8');
      } catch {
        throw new Error(`${rel} is missing — the ONE ATLAS chat surface moved`);
      }
      expect(src).toContain('useTranslation');
      expect(src).not.toContain('gunnars-ui-locale');
    }
  });

  it('the bootstrap applies the language BEFORE the first render', () => {
    const main = readFileSync(join(RENDERER, 'main.tsx'), 'utf8');
    const initAt = main.indexOf('applyPersistedUiLanguage()');
    const renderAt = main.indexOf('renderApp()');
    expect(initAt).toBeGreaterThan(-1);
    expect(renderAt).toBeGreaterThan(-1);
    expect(initAt).toBeLessThan(renderAt);
    // The store must be reachable from the bootstrap, not only from Settings.
    expect(main).toContain("from './store/useLocaleStore'");
  });
});
