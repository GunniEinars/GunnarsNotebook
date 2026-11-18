# Gunnars Notebook - Build Guide (GNU toolchain)

How to build, run and clean the app on this machine. Rules for agents live in `AGENTS.md` (section 3);
release state lives in `docs/APP_STATUS.md` (newest entry first). This file holds neither release notes nor
version numbers: read the version from `package.json`.

The app builds with **MSYS2 MinGW64** and the `x86_64-pc-windows-gnu` Rust target. No MSVC, no admin.
Never switch to MSVC.

## Prerequisites

| Tool | Location | Notes |
| --- | --- | --- |
| MSYS2 MinGW64 | `C:\Users\goe\msys64\mingw64\bin` | `pacman -S mingw-w64-x86_64-toolchain`; provides `windres`, `clang`, `ar` |
| Rust (GNU) | `C:\Users\goe\.cargo\bin` | `rustup default stable-x86_64-pc-windows-gnu` |
| Node.js | `C:\Users\goe\nodejs` | `npm install` pulls the Tauri CLI |
| Python | on `PATH`, or set `GUNNARS_FILE_PYTHON` | only for the packaged file worker; needs PyInstaller, PyMuPDF (`fitz`), Pillow, python-docx, openpyxl, python-pptx, pywin32 |

Last verified working (2026-11-18): Node 24.12, Rust 1.97.1 (`stable-x86_64-pc-windows-gnu`), MSYS2 GCC
15.2 and clang 21.1, Python 3.12 for the file worker. On a fresh clone, run `npm ci` first.

`src-tauri/.cargo/config.toml` pins the target and linker. `build.ps1` and `dev.ps1` set `PATH`,
`LIBRARY_PATH`, `CPATH` and `CARGO_BUILD_TARGET` themselves, so they work from any shell.

## Build an installer

```powershell
powershell -ExecutionPolicy Bypass -File ./build.ps1
```

Always use `build.ps1`. It is the only supported route because it:

1. stops a running app, stale `cargo`/`rustc`/`gcc` processes and dev ports (1420, 5173, 5174, 5180, 5185, 5190, 6000);
2. runs the version-consistency guard (`npm run version:check`) and refuses to build if the five version
   owners disagree: `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`,
   `src-tauri/tauri.conf.json`;
3. builds the packaged file worker (`scripts/files/build_worker.ps1`, output `src-tauri/resources/file-tools/`,
   git-ignored) and refuses to ship an installer without it;
4. runs `tauri build --target x86_64-pc-windows-gnu` (Vite frontend, Rust, NSIS) and returns the build's real
   exit code.

Calling `npx tauri build` by hand skips steps 2 and 3 and can produce an installer with no file worker.
Run `npx tsc --noEmit` first; it must report 0 errors.

| Output | Path |
| --- | --- |
| Binary | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| Installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_<version>_x64-setup.exe` |

A built installer is not an accepted release. Archive, verify and install it by the release process
(`docs/ATLAS_RELEASE_PROCESS.md`); accepted installers live in `release-archive/v<version>/` with a
`SHA256SUMS.txt`. Do not push, tag, build an installer, install or launch the production app without the
owner's explicit approval (`AGENTS.md`).

## Dev mode

```powershell
npm run dev:tauri     # runs dev.ps1: same environment setup as build.ps1, then `tauri dev` on localhost:1420
```

Use the native Tauri window. A browser tab on `localhost:1420` or `5173` has no Tauri IPC bridge, so SQLite,
file operations and the AI stack do not work there (UI-only checks at best).

## Installing over an existing version

No uninstall. The per-user NSIS installer replaces the app binaries only and never touches the data in
`%APPDATA%\com.gunnar.notebook\` (the database is `database\gunnars.db`). Schema migrations run on first
launch, incrementally, gated by `PRAGMA user_version`. Read the current schema from the database or
`docs/APP_STATUS.md`; do not copy it into this file. Take a verified backup before upgrading production.

## Disk and build-artifact maintenance

`src-tauri/target/` is disposable build output, git-ignored, and a full GNU tree can exceed 60 GB.
Reclaim it between build sessions; the next `build.ps1` regenerates everything (expect a full rebuild).

Before cleaning, confirm nothing in `target/` is the only copy of something you need:

- The accepted installer must already be in `release-archive/v<version>/` with a `SHA256SUMS.txt` whose hash
  matches (`Get-FileHash <file> -Algorithm SHA256`). If it exists only under `target/.../bundle/nsis/`,
  copy it and a `SHA256SUMS.txt` into `release-archive/` first.
- `file-tools.exe` is archived per release and rebuilt by the build; it is safe to lose from `target/`.

Clean (not while a build or the dev app is running):

```powershell
$env:PATH = "C:\Users\goe\msys64\mingw64\bin;C:\Users\goe\.cargo\bin;$env:PATH"
cargo clean --manifest-path src-tauri/Cargo.toml
Remove-Item -Recurse -Force src-tauri/target -ErrorAction SilentlyContinue   # if a stub remains
```

- **Never `cargo clean` immediately before a build**; it can trigger linker error 53 under MSYS2. Clean at the
  end of a session, build in the next one.
- Never delete `node_modules/`, `.e2e-tauri/driver/`, `.venv*`, `%APPDATA%\com.gunnar.notebook`,
  `%LOCALAPPDATA%\Gunnars Notebook` (the installed app), `release/`, `release-archive/` or uncommitted source.
- Use `npm run dev:tauri` (debug profile) for daily work; build release only for an installer. Do not add
  automatic deletion jobs or change the Cargo config.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `gcc`, `clang` or `windres.exe` not found | Run through `build.ps1` / `dev.ps1`, or add `C:\Users\goe\msys64\mingw64\bin` to `PATH` |
| `cannot find -lwindows` | `pacman -S mingw-w64-x86_64-crt-git` in MSYS2 |
| `linker 'link.exe' not found` | MSVC toolchain selected: `rustup default stable-x86_64-pc-windows-gnu` |
| Linker error 53 | Usually a `cargo clean` right before the build under MSYS2: rebuild via `build.ps1` in a fresh session |
| `cargo metadata ... program not found` | `C:\Users\goe\.cargo\bin` missing from `PATH`; use `build.ps1` |
| Version owners disagree | Make the five version owners match, then `npm run version:check` |
| File worker could not be built | Python packages missing; install the list under Prerequisites, or set `GUNNARS_FILE_PYTHON` |
| `No matching HTML proxy module` | Move inline CSS out of `index.html` into a `.css` file |
| TypeScript errors | Fix all before building; Rust can compile while the frontend is broken |
| A `.ps1` fails to parse | Keep every script pure ASCII (PowerShell 5.1); check with `npm run lint:ps1` |
