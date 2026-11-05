# Legacy GUNNAR header avatar removed — UI acceptance

**Status:** implemented, native-accepted on the changed-source unbundled build, committed locally.
No installer, installation, push, tag or production-data write. Installed production remains
v3.79.38-rc.1.

- Branch: `feat/atlas-b2-project-intelligence`
- Parent commit (N-01): `a6ea76f22a5d9436d9295577e20617fbb85f8084`
- Corrected binary: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
  — SHA-256 `E2F7700FEE948C2EF220A6EAD0F2FFCB0501A45A7C0C1F7EBAD1D42502148BAD`
  (`npx tauri build --target x86_64-pc-windows-gnu --no-bundle`)
- Native data root: disposable `%TEMP%\gn_header_avatar_*`; no provider configured.

## 1. Exact source component

`src/renderer/components/layout/Header.tsx`, the trailing block of the right-hand action cluster:

```tsx
{/* User Menu */}
<div
  role="img"
  aria-label={t('layout:userAvatarAria', { name: 'Gunnar' })}
  className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-primary to-primary/80 text-[10px] font-bold text-primary-foreground shadow-sm uppercase tracking-tighter overflow-hidden"
>
  Gunnar
</div>
```

## 2. Was it functional?

**No.** It was a decorative `<div role="img">` with an `aria-label` and the literal text
`Gunnar`. It opened no menu, held no account identity or action, and controlled no workflow — no
logout, account switching, profile or settings surface was attached to it. Nothing was removed from
the product's capability, so no replacement account UI was built.

## 3. Files changed

| File | Change |
|---|---|
| `src/renderer/components/layout/Header.tsx` | removed the avatar block only; the Atlas button and every other action are unchanged |
| `src/renderer/i18n/locales/en/layout.json` | removed the now-unused `userAvatarAria` key |
| `src/renderer/i18n/locales/is/layout.json` | removed the same key (en/is parity preserved) |
| `.e2e-tauri/header-avatar-removal.mjs` | new native acceptance harness (17 assertions + screenshots) |
| `docs/acceptance-evidence/2026-11-05-header-avatar-removal/` | this report, the native JSON result and three header screenshots |
| `docs/ONE_ATLAS_BRANDING.md` | records the removal and that the avatar must not return |

No other component, CSS class, import or asset was touched. The approved ONE ATLAS emblem
(`one-atlas-emblem.png`), the loading splash, the Windows EXE/installer/shell icons and the product
name are unchanged.

## 4. Atlas button preserved

- Present, visible and enabled: `[aria-controls="ai-assistant-panel"]`, text **Atlas**.
- It remains the LAST control in the right-hand cluster (4 children), so no empty slot remains.
- It still toggles the Atlas sidebar: `aria-expanded` flips and the `role="complementary"` panel
  slides on screen (left 624 at 1024 px) and fully off screen again.
- Visual appearance and behaviour are byte-identical apart from the removed sibling.

## 5. Layout and screenshots

Measured in the live DOM:

| Width | Right inset after Atlas | Header padding-right | Horizontal overflow |
|---|---|---|---|
| 1440 px | 24 px | 24 px | none |
| 1024 px (supported minimum) | 24 px | 24 px | none |

Screenshots (header element, real built app):

- `header-light-1440.png`
- `header-light-1024.png`
- `header-dark-1440.png`

The light shots force the `light` class; the app's isolated default follows this machine's
dark system theme, so the presentation under test is stated explicitly.

At 1024 px the NAVIGATION RAIL scrolls horizontally (`overflow-x-auto`, hidden scrollbar) — that is
the pre-existing header design, unchanged by this removal, and the page itself does not overflow.
Removing the 40 px avatar frees space rather than consuming it.

## 6. Regression results

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Changed-file ESLint (`Header.tsx`) | **0 errors / 0 warnings** |
| Locale JSON validity | both files parse |
| `i18nDiscipline` / `sourceEncoding` / `uiDiscipline` / `localeDiscipline` | **21 passed** |
| `oneAtlasBranding.test.tsx` + `navigationIntent.test.ts` | **24 passed** (9 branding, 15 nav) |
| Native header acceptance (`header-avatar-removal.mjs`) | **17/17 PASS** |
| Native startup smoke (`npm run test:e2e:tauri`) | **pre-existing failure, unrelated** — see §7 |

## 7. Pre-existing smoke failure (NOT caused by this change, NOT fixed here)

`npm run test:e2e:tauri` reaches the Atlas Project Onboarding section and fails at:

> `the applied rows are not marked as already monitored`

The assertion waits for the text `/Already monitoring/i`, but P1-03 commit **`2d20a55`**
(`fix(atlas): keep saved commitments out of armed duplicate and setup copy`) changed
`project:setupAlready` to **"Already saved"** in both locales. That commit predates N-01 and this
change. The smoke assertion is therefore stale, and it is unrelated to the header (this change
touches `Header.tsx` and the `layout` namespace only). It is recorded here rather than fixed, to
keep the avatar-removal commit scoped. A later increment should update the assertion to the truthful
copy.

## 8. Remaining limitations

- The header's `aria-controls="ai-assistant-panel"` points at an id the sidebar does not carry.
  This is a **pre-existing** accessibility mismatch, unchanged by this removal and not repaired
  here (out of scope); the native assertion drives the real `role="complementary"` sidebar instead.
- The nav rail scrolls horizontally at 1024 px, by design and before this change.
- Fixture/isolated acceptance only: no live production-data launch, no installer.

## 9. Verdict

**LEGACY GUNNAR HEADER AVATAR REMOVED** — the avatar was decorative, is gone with no placeholder,
the Atlas button and every other header action are preserved, and the right inset matches the
header padding at 1024 and 1440 px in light and dark.
