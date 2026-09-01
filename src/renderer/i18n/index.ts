import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

/**
 * Every namespace file under locales/<lng>/*.json is picked up automatically —
 * add a new namespace by adding the file, never by editing this loader.
 */
const enModules = import.meta.glob('./locales/en/*.json', { eager: true }) as Record<string, { default: Record<string, string> }>;
const isModules = import.meta.glob('./locales/is/*.json', { eager: true }) as Record<string, { default: Record<string, string> }>;

function toResources(modules: Record<string, { default: Record<string, string> }>) {
  const out: Record<string, Record<string, string>> = {};
  for (const [path, mod] of Object.entries(modules)) {
    const ns = path.split('/').pop()!.replace('.json', '');
    out[ns] = mod.default;
  }
  return out;
}

i18n.use(initReactI18next).init({
  resources: {
    en: toResources(enModules),
    is: toResources(isModules),
  },
  lng: 'en',
  fallbackLng: 'en',
  ns: ['common'],
  defaultNS: 'common',
  interpolation: { escapeValue: false }, // React already escapes
  returnEmptyString: false,
});

// IMPORTANT: never pass an interpolation variable named `count` to t(). Doing so
// makes i18next auto-resolve _one/_other key suffixes via Intl.PluralRules — the
// exact ICU dependency that silently broke dateFormat/currencyFormat on WebView2's
// trimmed ICU build (see dateFormat.ts, currencyFormat.ts). Write explicit
// singular/plural keys and branch on them in plain JS instead (the app already
// does this for English elsewhere, e.g. `n !== 1 ? 's' : ''`), and interpolate
// the number under a different variable name (e.g. `{{n}}`).

export default i18n;
