# Gunnars Notebook v3.79.37 — release candidate archive (unbundled; NOT installed)

Archived: 2026-10-25
Status: **BUILT, TESTED, NATIVE-ACCEPTED AND ARCHIVED — NOT INSTALLED, NOT LAUNCHED, NOT PUSHED.**
Installed production at archive time: **v3.79.36** (unchanged).

Source commit: **`dc0143121f13c27f918917e180a335a55e46c27a`**
(`fix(jarvis): gate tool-started workflows on the full operator message`) on
`feat/v3.79.23-atlas-adaptive-reasoning`, on top of reviewed baseline `30cc4aa`.

## Version declarations

| File | Version |
|---|---|
| `src-tauri/Cargo.toml` | 3.79.37 |
| `src-tauri/Cargo.lock` (package `gunnars-notebook`) | 3.79.37 |
| `src-tauri/tauri.conf.json` | 3.79.37 |
| `package.json` | 3.79.37 |
| `package-lock.json` (root + `packages[""]`) | 3.79.37 (stale 3.68.1 corrected) |
| Artifact `FileVersion` / `ProductVersion` | 3.79.37 / 3.79.37 |

Tauri identifier: **`com.gunnar.notebook`** — deliberately unchanged.

## Artifact

| File | Bytes | SHA-256 |
|---|---:|---|
| `gunnars-notebook.exe` (standalone, unbundled) | 27,610,836 | `AFFF29BEA26AB96EFF298747E08656EE04571073D46A8306E1CCD366B20B35E2` |

**No NSIS installer was built.** The `.exe` is git-ignored by repository policy; this manifest and
`SHA256SUMS.txt` are the tracked record.

## Build

`npx --no-install tauri build --no-bundle --target x86_64-pc-windows-gnu` (release), MSYS2 MingW64,
Rust/cargo 1.97.1, tauri-cli 2.10.0, Node v24.12.0, Windows 11 25H2 build 26200.

## Acceptance (on THIS binary)

| Suite | Result |
|---|---|
| Full TypeScript unit suite | 7,579 passed / 23 skipped / 0 failed (442 files) |
| Full Rust suite | 573 passed / 0 failed / 10 ignored |
| tsc / ESLint / ps1 lint / encoding / Markdown | 0 errors / 0 errors / 19 clean / PASS |
| Native authority + approval | 19/19 |
| Native master (approval/minutes/readiness) | 36/36 |
| Native UI closeout (vision/Extract/Restore/dead endpoint) | 29/29 |
| Native offline JARVIS with real Qwen3.5-4B | 53/53 |
| Native pause delta | 45/45 |
| Native smoke | PASS |

Evidence: [`docs/acceptance-evidence/2026-10-25-v3.79.37-rc/`](../../docs/acceptance-evidence/2026-10-25-v3.79.37-rc/README.md).
Report: [`docs/V3_79_37_RELEASE_CANDIDATE_PREPARATION.md`](../../docs/V3_79_37_RELEASE_CANDIDATE_PREPARATION.md).

## Installed baseline (must remain unchanged)

| Item | Value |
|---|---|
| Installed release | **v3.79.36** |
| Executable | `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe` |
| Bytes | 27,451,415 |
| SHA-256 | `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F` |
| FileVersion | 3.79.36 |
| Production DB SHA-256 | `17E03585CC26EAC68334D91F7A7583057D1163E58011ED8DD0165DDC9AA5FAF0` (unchanged) |

## Not authorised

No installer construction or execution, no installation/upgrade, no installed-production launch,
no production database/Settings/schema write, no model or llama.cpp replacement, no cloud inference
and no Git push. Installer + first launch are a separate authorisation gate with the backup/restore
drill and rollback archive in the preparation report §12–§13.

---

## Addendum — 2026-10-25: installer built later and archived

The statement above — "No NSIS installer was built" — remains true **for the preparation that
produced this candidate**. An NSIS installer was built afterwards, at 18:03:59Z on 2026-10-25, and
is now archived separately:

| Item | Value |
|---|---|
| Archive | [`release-archive/v3.79.37/`](../v3.79.37/) |
| Installer | `Gunnars Notebook_3.79.37_x64-setup.exe` |
| Bytes / SHA-256 | 9,446,896 / `7B86FDF51F655AC44EB44767DB6BC321C3D95AA9AA26DE635462CE8B4C0D6D6C` |
| Signature | **NotSigned** |
| Execution status | **Never executed; not installed; not launched.** |

The installer is **not** byte-reproducible from this unbundled candidate (`AFFF29BE…B35E2`); the
build-output executable is `984D845E…0045B`. The expected installed payload `B9BD44E6…D1F0`
remains **UNVERIFIED**. Nothing in this addendum changes the candidate's acceptance status or
authorises installation. See
[`release-archive/v3.79.37/RELEASE_MANIFEST.md`](../v3.79.37/RELEASE_MANIFEST.md).
