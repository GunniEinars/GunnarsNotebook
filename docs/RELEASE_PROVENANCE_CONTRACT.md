# ONE ATLAS release provenance contract

**Status:** established by P1-04 (2026-11-05). This document defines what a new
Windows artifact must be able to prove about itself. It does **not** claim that
any historical artifact has been retroactively proven, and it does **not**
authorise a new release.

---

## 1. The rule

Every new ONE ATLAS Windows binary must be traceable to:

1. one declared **source state** (branch, HEAD, tree, and whether the build inputs
   were clean);
2. one **application version** shared by every version owner;
3. one **artifact identity** (path, byte count, SHA-256, embedded Windows
   version, embedded icon);
4. the **schema version** the source targets;
5. the **toolchain and target** used; and
6. the **acceptance evidence** that exercised it.

A dirty working tree is never silently presented as a clean commit-derived
artifact. `source.worktreeClean` and `source.buildInputsClean` are recorded
separately, with the dirty paths named.

## 2. Version owners

There is one declared product version and five files that must agree:

| Owner | Kind | Why it matters |
|---|---|---|
| `package.json` (`version`) | declared | The product version imported by the renderer (`atlasCapability/runner.ts`) and read by npm. |
| `package-lock.json` (`version` and `packages[""].version`) | derived | Lockfile metadata; a stale value makes tooling disagree with the package. |
| `src-tauri/Cargo.toml` (`[package] version`) | declared | The Rust crate version compiled into the backend. |
| `src-tauri/Cargo.lock` (`gunnars-notebook` entry) | derived | Cargo's lock record of the crate version. |
| `src-tauri/tauri.conf.json` (`version`) | declared | The version Tauri stamps into the Windows executable and the NSIS package. |

`scripts/version-consistency.cjs` is the ONE guard. It reads all five, compares
declared owners, requires derived owners to follow, and exits non-zero on any
mismatch. It runs:

- from `npm run version:check`;
- from `build.ps1` **before** the Tauri build (a mismatch refuses to compile);
- from `src/renderer/tests/versionConsistency.test.ts`, which also proves the
  failure path against a disposable fixture.

The in-app version is **derived**, not a separate owner: the renderer reads
`version` from `package.json`. The Windows `FileVersion`/`ProductVersion` are
**derived** from `tauri.conf.json`. There is no hand-maintained version string
in the UI.

## 3. Recording a build

After an unbundled build from a recorded source state:

```bash
node scripts/release-provenance.mjs record \
  --out docs/acceptance-evidence/<dir>/build-provenance.json \
  --acceptance docs/acceptance-evidence/<dir>/REPORT.md \
  --notes "unbundled audit baseline; no installer"
```

The recorder writes:

```jsonc
{
  "manifestVersion": 1,
  "application": { "name", "identifier", "version" },
  "versionOwners": [ { "id", "kind", "version" } ],
  "source": {
    "branch", "head", "tree",
    "worktreeClean", "buildInputsClean",
    "dirtyPaths", "buildInputDirtyPaths", "notes"
  },
  "toolchain": { "node", "rustc", "cargo", "target", "platform", "arch" },
  "build": { "command", "configuration", "bundle", "packaged" },
  "artifact": {
    "path", "bytes", "sha256",
    "windowsVersion": { "FileVersion", "ProductVersion", ... },
    "icon": { "matched", "mismatchPixels", ... }
  },
  "installer": null,
  "schemaVersion": 44,
  "branding": { "iconIcoSha256", "masterSha256" },
  "acceptanceEvidence": [ "..." ],
  "packaging": { ... },
  "knownExclusions": [ "..." ]
}
```

It refuses to record when the version owners disagree, because a manifest for an
ambiguous identity is worse than no manifest.

## 4. Verifying a manifest

```bash
node scripts/release-provenance.mjs verify <manifest.json>
```

Verification checks the manifest shape, re-reads the current version owners,
re-hashes the artifact and installer when they are present, and reports source
drift. Source drift is a **warning**, not an integrity failure: the manifest
describes the snapshot the artifact was built from, and the source may legitimately
move on. A changed artifact hash is an **error**.

## 5. What this contract does NOT claim

- **No byte-for-byte reproducibility.** No repeated-build experiment has
  established it, and none is claimed.
- **No reconstruction of historical provenance.** The installed
  `v3.79.38-rc.1` predates this contract. Its best-supported source is
  `6bc537d` / tree `5d5c57b`, but that is *best-supported*, not proven. See
  `release-archive/v3.79.38-rc.1/` and the full-system audit
  `PROVENANCE_ADDENDUM.md`.
- **No signature.** Historical and current candidates are `NotSigned`. This
  contract records hashes, not Authenticode trust.
- **No install.** A recorded unbundled executable is not an installer and must
  not be described as one.

## 6. Installer contract (for a future candidate)

When an NSIS package is eventually produced, the manifest gains:

- `installer.path`, `installer.bytes`, `installer.sha256`;
- the installer's `FileVersion` / `ProductVersion`, which Tauri derives from
  `tauri.conf.json`;
- `NotSigned` (or the signing identity, if signing is introduced);
- the install mode (`currentUser`) and payload contents;
- the installer **icon** (from `bundle.windows.nsis.installerIcon`).

A manifest that names an installer MUST also say `build.packaged: true`,
`build.bundle: "nsis"` and `build.configuration: "release, bundled (NSIS)"`, and MUST NOT keep
the "NSIS installer not built by this record" exclusion. A manifest that says "unbundled" while
naming a packaged installer contradicts its own artifact.

The installer's source identity is the same recorded source snapshot. Packaging
does not make a dirty build clean.

## 7. Dirty-worktree policy

- A build from `HEAD` with **no modified build inputs** may use the manifest's
  `source.head` / `source.tree` as its declared snapshot.
- A build with modified or untracked **build inputs** (`src/`, `src-tauri/`,
  package metadata, scripts, build configuration) is recorded with
  `buildInputsClean: false` and the exact paths. It is a **working-tree
  snapshot**, not a commit-derived artifact.
- Unrelated dirty documentation or pre-existing untracked evidence is listed in
  `dirtyPaths` but does not by itself make the *code* snapshot dirty. The two
  fields keep that distinction explicit.
- Never commit a build artifact as evidence for a different source state.

## 8. Related files

- `scripts/version-consistency.cjs` — the version guard.
- `scripts/release-provenance.mjs` — the recorder/verifier.
- `src/renderer/tests/versionConsistency.test.ts` — the guard's regression test.
- `docs/ATLAS_RELEASE_PROCESS.md` — the broader build/certify/freeze workflow.
- `docs/acceptance-evidence/2026-11-05-p1-04-release-provenance/` — this
  increment's evidence.
