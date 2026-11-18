# Release provenance addendum — v3.79.38-rc.1

**Date:** 2026-11-04
**Status:** audit reconciliation. This addendum does **not** modify or erase
`release-archive/v3.79.38-rc.1/BUILD_METADATA.txt` or
`RELEASE_CANDIDATE_MANIFEST.md`. It records what the archive asserts, what the
source proves, and what remains uncertain.

---

## 1. Original archived assertion

`release-archive/v3.79.38-rc.1/BUILD_METADATA.txt` states:

| Item | Archived value |
|---|---|
| Version | `3.79.38-rc.1` |
| Source HEAD | `98c9958f4aa3a10ded3128bf8e7e97d1ed97f6a2` |
| Source tree | `ba155c665adaae7b1f71653f9bd100583de0cd89` |
| Build command | `powershell -ExecutionPolicy Bypass -File ./build.ps1` |
| Executable bytes | 28,316,060 |
| Executable SHA-256 | `D51B1B2566F4E8630AF6F1D09BCF35F65853E12990BB00ECD8720EF628D963A0` |
| Installer bytes | 9,732,693 |
| Installer SHA-256 | `32D076A9BAE18A407BA6AD61159275D3B5634B43082AC012CB095DD537CC7CE7` |
| FileVersion / ProductVersion | `3.79.38-rc.1` / `3.79.38-rc.1` |
| Authenticode | NotSigned |

`RELEASE_CANDIDATE_MANIFEST.md` §1 repeats the same HEAD/tree and §4 describes the
retention correction (`maybeSweepDurableConversations` /
`AUTOMATIC_DURABLE_CONVERSATION_SWEEP_ENABLED = false`).

`INSTALLED_ACCEPTANCE_2026-11-02.md` records:

| Item | Installed value |
|---|---|
| Installed executable SHA-256 | `0AAD47137E8E3F36D28D200B92D7560EDB00E4DA8DB5615C05A399A4125D12D7` |
| Source HEAD (claimed) | `98c9958f4aa3a10ded3128bf8e7e97d1ed97f6a2` |

---

## 2. Source evidence

Verified directly against the repository on 2026-11-04:

- `98c9958f4aa3a10ded3128bf8e7e97d1ed97f6a2`:
  - commit date `2026-11-02 02:50:51 +0000`
  - tree `ba155c665adaae7b1f71653f9bd100583de0cd89` — **matches the archived tree**
  - **declares `3.79.37`** in `package.json` and `src-tauri/tauri.conf.json`
  - does **not** contain the retention correction the manifest §4 documents.
- `6bc537df96333af4e09674e7c6bf5ab4b20f812b`:
  - commit date `2026-11-02 09:17:47 +0000`
  - tree `5d5c57bdd111c7f445bd660c1182729ed4cdfdf4`
  - **declares `3.79.38-rc.1`** in `package.json`, `src-tauri/Cargo.toml`,
    `src-tauri/tauri.conf.json`, and the lockfiles
  - is the **direct child** of `98c9958`
  - contains the retention correction (`conversationRetentionSweep.ts`,
    `agentController.ts`, `oneAtlasReleaseRetention.test.ts`,
    `stage6DurableRetentionIntegration.test.ts`).

### Consequences

1. The archived source identity is **internally inconsistent**: tree `ba155c6`
   (`98c9958`) declares version `3.79.37`, while the archived binary and
   installer declare `3.79.38-rc.1` and the manifest documents a retention change
   that does not exist at `98c9958`.
2. A binary carrying `FileVersion 3.79.38-rc.1` **cannot** have been produced by
   a build whose `tauri.conf.json` declares `3.79.37`. The archive's recorded
   `Source HEAD`/`Source tree` therefore cannot both be the source of the
   archived binary.
3. `6bc537d` is the **version-consistent and content-consistent** commit for the
   archived release candidate: it bumps the five version owners, and it contains
   the retention correction the manifest describes.

---

## 3. Binary and installer hashes

| Artefact | Bytes | SHA-256 |
|---|---|---|
| Archived build output (recorded, not stored in the archive) | 28,316,060 | `D51B1B2566F4E8630AF6F1D09BCF35F65853E12990BB00ECD8720EF628D963A0` |
| Archived installer `Gunnars Notebook_3.79.38-rc.1_x64-setup.exe` | 9,732,693 | `32D076A9BAE18A407BA6AD61159275D3B5634B43082AC012CB095DD537CC7CE7` |
| Installed executable `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe` | 28,316,060 | `0AAD47137E8E3F36D28D200B92D7560EDB00E4DA8DB5615C05A399A4125D12D7` |
| Installed FileVersion / ProductVersion | — | `3.79.38-rc.1` / `3.79.38-rc.1` |

The installed executable and the archived build-output executable have the **same
byte count but different hashes**. NSIS packaging/installation can alter the
payload, so a hash difference alone is not proof of a different source. However,
the archive does **not** store the build-output executable, and the installer
payload was not extracted during this audit, so the relationship between
`D51B1B…` and `0AAD47…` was **not** independently proven here.

---

## 4. Best-supported baseline

**Best-supported source baseline for installed v3.79.38-rc.1:**
`6bc537df96333af4e09674e7c6bf5ab4b20f812b` (tree
`5d5c57bdd111c7f445bd660c1182729ed4cdfdf4`).

Rationale, in order of strength:

1. The version string matches exactly (all five owners).
2. It is the direct child of the archived commit, so it is the minimal commit
   that reconciles the version and the documented retention correction.
3. The release manifest documents that correction, and only `6bc537d` contains
   it.
4. The installed binary reports the same version.

**What is NOT proven:** that the archived installer's payload is byte-for-byte a
build of `6bc537d`. No build attestation, reproducible-build hash, or signed
provenance exists in the archive. The installed binary's exact source commit
therefore remains *best-supported*, not *cryptographically proven*.

---

## 5. Confidence and remaining uncertainty

| Question | Answer | Confidence |
|---|---|---|
| Is `98c9958` the source of a `3.79.38-rc.1` binary? | No — its tree declares `3.79.37` | **High** (source) |
| Is `6bc537d` the version-consistent source? | Yes | **High** (source) |
| Does the archived manifest describe code absent from `98c9958`? | Yes — the retention correction | **High** (source) |
| Was the installed binary built from `6bc537d`? | Best-supported, not proven | **Medium** |
| Is the installed binary identical to the archived build output? | Unknown — hashes differ; payload not extracted | **Low / unverified** |
| Is the installer signed? | No — `NotSigned` | **High** (metadata) |

---

## 6. Source-to-installed comparison basis

For the later release decision, compare installed vs current source as follows:

- **Installed code baseline:** `6bc537d` / tree `5d5c57b` (best-supported).
- **Audit source baseline:** `37112cbbf6019df7712862d7683fe61c4b92decc` /
  tree `ee3db8c4e693b2e07bf5c9e40643614734391a2e` (verified this audit).
- **Delta:** `git diff --stat 6bc537d 37112cb` — recorded separately in the
  master report. It includes the phase A/B consent-indicator, grounded-state,
  consent-copy, Mission/Watch/RFI authority and meeting-proposal increments.
- **Do not** present that delta as "installed source" or as a release artefact.
  No installer exists for `37112cb`, and the installed application is unchanged.

---

## 7. Recommended correction (not performed — audit stage)

1. Replace the archive's `Source HEAD`/`Source tree` with the version-consistent
   `6bc537d`/`5d5c57b`, and record that the original values were corrected, not
   erased. **Do not** silently rewrite history.
2. Add a signed/reproducible build attestation for the next candidate.
3. Extract and hash the installer payload once, in an isolated environment, to
   close the `D51B1B…` ↔ `0AAD47…` question.
4. Bump all five version owners before building any new candidate (current
   source still declares `3.79.38-rc.1`).
