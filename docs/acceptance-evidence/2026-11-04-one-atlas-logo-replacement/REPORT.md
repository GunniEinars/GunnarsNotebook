# ONE ATLAS logo replacement — acceptance evidence (2026-11-04)

**Verdict: `ONE ATLAS LOGO REPLACEMENT ACCEPTED`** for the development working tree.

This is a builder acceptance, not an independent review and not a release. The installed production
release (`v3.79.38-rc.1`) and its data were not modified. No installer was built, installed, pushed
or tagged. A separate independent review is recorded in §10; it re-verified the assets and committed
the accepted implementation locally.

## 1. Verified baseline

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD | `25f8efa829c2a9b6da84f80749c4534883e4b7d6` |
| Tree | `f9ebd8b5005a906acdb3d7a73f5a9a27546c2aff` |
| Stashes | preserved (not touched) |
| Installed release | `v3.79.38-rc.1`, unchanged |

## 2. Approved source image

The attached image was recovered as the session's own PNG attachment (not a regenerated image).

| Property | Value |
|---|---|
| Preserved path | `src-tauri/icons/source/one-atlas-logo-master.png` |
| Dimensions / mode | 1254 x 1254, RGB, near-white background |
| Bytes / SHA-256 | 1,599,602 / `7B67D3AD098D26F7A1E65F3BF2F5485A581B93AC6492F7BE9E4ED3ABFBFAC2AB` |

The background was made transparent by a border flood fill only; the enclosed white globe ring and
book pages are preserved. The emblem (globe + brain + open book) is cropped for shell icons because
the wordmark is unreadable at 16-32 px. The full transparent lockup is preserved at
`src-tauri/icons/source/one-atlas-logo.png`.

## 3. Old-logo inventory and disposition

| Location | Old state | New state |
|---|---|---|
| `src-tauri/tauri.conf.json` `bundle.icon` | old icon files | same paths, new files |
| `src-tauri/tauri.conf.production.json` | stale, non-active config (v0.1.0) | not modified; its `icons/icon.ico` path resolves to the new ICO |
| `src-tauri/icons/icon.ico` | one 256 px frame | seven frames: 16/24/32/48/64/128/256 |
| `src-tauri/icons/icon.png` | old logo, 512 | new emblem, 512 |
| `32x32.png`, `64x64.png`, `128x128.png`, `128x128@2x.png` | old logo | new emblem |
| `icon.icns`, `Square*.png`, `StoreLogo.png` | old logo | regenerated from the approved mark |
| `android/`, `ios/` legacy icon sets | old logo | regenerated for consistency (not used by the Windows bundle) |
| `public/icon.ico` | old logo | byte-identical new multi-resolution ICO |
| `index.html` loading splash | text only | emblem + "Gunnars Notebook / ATLAS AI" |
| Header / brand | no product image | emblem at the leading edge, 36 px |
| Settings / About | no About page and no product-logo slot | nothing to replace; no new panel invented |
| `ReminderManager` notification icon | `/icons/icon.ico` (does not exist) | `/icon.ico` (the real asset) |
| `scripts/resize-icon.js` | read `AI Notebook.png` (old logo) | reads the prepared new square, writes the full set |
| `src-tauri/icons/AI Notebook.png`, `AI-Notebook-Square.png`, `icon.jpg` | old logo sources | removed (git history retains them) |
| System tray | no tray feature or code | unchanged — not applicable |
| Provider/UI/integration icons | unrelated | untouched |

## 4. New assets

| Asset | Size | SHA-256 |
|---|---|---|
| `source/one-atlas-icon-square.png` | 1024 x 1024 | `952E92DFB34A172F09F52637FC96DAC13914A08B7E7D8BC2F5D0A82A20ED5C6C` |
| `icons/icon.ico` | 16-256, 7 frames | `F0371B9094B83B82C13251AB371CBD017C71F7B1C95B97F3EDF825BB5E584EE7` |
| `icons/icon.png` | 512 x 512 | `0959DACB4C92FDDDD4A7DB8A32F1C2BA3665C49A4AB75249ED02382A1778934D` |
| `public/icon.ico` | identical | `F0371B9094B83B82C13251AB371CBD017C71F7B1C95B97F3EDF825BB5E584EE7` |
| `public/branding/one-atlas-emblem.png` | 256 x 256, alpha | `6F6BAE0A0CC310B329EB366A62C2074D69403A47FBE566B606839816DF77A241` |
| `src/renderer/assets/one-atlas-emblem.png` | 256 x 256, alpha | `6F6BAE0A0CC310B329EB366A62C2074D69403A47FBE566B606839816DF77A241` |

The ICO frames are RGBA PNG. A visual check on both light and dark backgrounds found no white tile
and no halo. See `02-icon-sizes-light.png`, `03-icon-sizes-dark.png`, `04-small-zoom-light.png`,
`05-small-zoom-dark.png`, `11-exe-embedded-icons-light.png`,
`12-exe-embedded-icons-dark.png` and `13-before-after-light.png` / `13-before-after-dark.png`.
The 1024 px minimum-width layout is captured in `14-window-1024-min-width.png`.

Visual acceptance: the 16 px silhouette remains a globe/book mark (detail is necessarily reduced);
24 px and 32 px read as the mark; 48 px and above are crisp; proportions are preserved; the
light and dark comparisons show no background rectangle, halo or stretch.

## 5. Executable and native results

| Check | Result |
|---|---|
| Unbundled release build | PASS — `npx tauri build --target x86_64-pc-windows-gnu --no-bundle` |
| Final EXE | 28,484,971 bytes, FileVersion `3.79.38-rc.1`, SHA-256 `D17088C375EF0D5BABDEEF280158D71E0060D4537BAC2ABD70143017829280E6` |
| EXE `RT_ICON` resources | 7 frames, 32-bit: 16, 24, 32, 48, 64, 128, 256 |
| EXE vs ICO payload match | exact byte-length match for all seven frames |
| Window title-bar icon | new mark (see `08-window-titlebar.png`) |
| Taskbar button icon | new mark on dark taskbar (see `10-taskbar-button.png`) |
| Frontend header | new emblem, transparent, no black tile (see `09-header-branding.png`) |
| 1024 px layout | header controls stay on one line; nav scrolls (see `14-window-1024-min-width.png`) |
| Loading splash | new emblem + product identity (see `06-loading-splash.png`) |
| Startup | app loaded against an isolated disposable root; no regression |
| Tray | **NOT APPLICABLE** — the application has no system tray |

The native run applied the existing isolation contract directly: `GUNNARS_DATA_DIR` and
`WEBVIEW2_USER_DATA_FOLDER` were explicitly pointed at a disposable directory under `%TEMP%`
(asserted to be under `%TEMP%` before launch, and carrying the `.gn-e2e-disposable` marker).
Production data and the production WebView2 profile were not opened. The test instance was closed
after capture. (The guarded launcher was tried first; it detached the child and the child exited
with its parent, so the same contract was applied in-process instead.)

## 6. Installer and shortcut configuration

- `bundle.windows.nsis.installerIcon = "icons/icon.ico"` is now explicit in the active
  `src-tauri/tauri.conf.json`.
- NSIS creates desktop and Start Menu shortcuts from the installed executable, so they inherit the
  executable icon.
- **The NSIS installer was not built and no shortcut was created or inspected.** Actual installer
  and shortcut icon behaviour is **NOT YET TESTED** until the next authorised release-candidate
  installer acceptance.
- Windows icon caches were not cleared. Existing manually pinned taskbar entries are owned by the
  shell and may need to be unpinned/re-pinned after an upgrade; this is a Windows behaviour, not
  something the application can guarantee.

## 7. Tests run

- `npx tsc --noEmit` — 0 errors.
- `npx vitest run src/renderer/tests/oneAtlasBranding.test.tsx` — 6/6.
- `npx eslint` on the changed source files — 0 errors, 3 standing warnings (2 pre-existing
  `ReminderManager` warnings and one test-only `any`).
- Renderer build (run by `tauri build`) — PASS; `dist/renderer/index.html` references
  `./branding/one-atlas-emblem.png` and `./icon.ico`; both are present.
- Rust build — PASS with the repository's existing warnings; no new warning category.
- Not run: the full unit suite, Rust suite, Playwright/Tauri E2E suites. No code path outside
  branding was changed, so the focused checks and the native launch were used.

## 8. Defects found and fixed during acceptance

1. **Cargo did not rerun the build script when `icon.ico` changed.** The first rebuilt EXE still
   carried the old Atlas figure. `src-tauri/build.rs` now declares `icons/`, `icons/icon.ico` and
   `icons/source` as build inputs; the next build embedded the new resource.
2. **Sharp's `contain` padding was opaque black for the UI emblem.** The header showed a black tile
   behind the mark. The pipeline now pads with `alpha: 0`; the final native capture shows the
   header background through the image.
3. **The added mark squeezed the 1024 px header** and the presence label wrapped onto two lines.
   The right-side controls are now `shrink-0` and the label is `whitespace-nowrap`; the nav keeps
   its existing horizontal scroll. The 1024 px capture confirms the fix.

## 9. Worktree state (at builder acceptance)

All changes were uncommitted at builder acceptance. Neither stash was touched, nothing was pushed
or tagged, no installer was created, and the installed application was not modified. Historical
release archives and unrelated dirty/untracked files are preserved.

## 10. Independent review addendum (2026-11-04)

A separate review re-verified the artwork and the integration, then committed the accepted
implementation locally. It did not install, push, tag or build an installer.

- **Master integrity:** `one-atlas-logo-master.png` is 1254 x 1254 and still SHA-256
  `7B67D3AD098D26F7A1E65F3BF2F5485A581B93AC6492F7BE9E4ED3ABFBFAC2AB`.
- **Derived alpha:** the transparent square/emblem preserve the white globe ring, book pages and
  the artwork's own soft shadow. There is no opaque background tile and no edge fringe around the
  mark; the light area under the book is the approved artwork's shadow, not a cutout halo. Icons at
  16/24/32/48/64/128/256 were inspected on light and dark; proportions and colours are unchanged.
- **Reproducibility:** the pipeline was re-run twice. Every PNG, the 7-frame ICO and both UI
  emblems were byte-identical. `icon.icns` chunk ORDER varies between `tauri icon` runs; all ICNS
  chunk payloads are byte-identical (verified chunk-by-chunk), so this is container ordering, not
  a visual difference.
- **EXE resources:** the built executable was re-parsed independently. `RT_ICON` 1-7 are 16, 24,
  32, 48, 64, 128 and 256 px, all 32-bit PNG, and each is byte-identical to the matching
  `icon.ico` frame. `RT_GROUP_ICON` 32512 lists all seven.
- **Native UI:** an isolated WebDriver launch of the built binary rendered the 36 px transparent
  header mark (`naturalWidth` 256, no background) at 1024 x 768 with `scrollWidth === innerWidth`.
  `15-independent-native-header-1024.png` is that capture.
- **Splash evidence correction:** the original `06-loading-splash.png` caught the blank transition
  between the loading document and the mounted app, not the splash. The splash was recaptured
  natively by blocking the bundle through Edge CDP; `06b-loading-splash-native.png` shows the
  emblem, product name and `ATLAS AI` on the dark loading surface.
- **Tests:** `oneAtlasBranding.test.tsx` now also pins the master SHA-256, asserts no active file
  references the deleted legacy filenames, asserts the pipeline reads only the prepared square and
  asserts the calendar notification uses the real `/icon.ico`. It passes 9/9; `tsc` and the
  encoding/UI-discipline suites pass.
- **Commit:** `feat(atlas): replace Windows application branding with approved ONE ATLAS logo`.
  Installed production remains `v3.79.38-rc.1`. NSIS installer, shortcut refresh, uninstaller
  branding and installed-icon behaviour remain **NOT YET TESTED** for the release-candidate gate.
