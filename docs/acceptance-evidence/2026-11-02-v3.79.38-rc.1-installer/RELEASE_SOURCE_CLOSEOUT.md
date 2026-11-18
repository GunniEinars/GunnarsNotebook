# v3.79.38-rc.1 — release source closeout and source-content manifest

**Recorded:** 2026-11-02 (controlled development upgrade task)

## Git identity

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| Final commit HEAD | `6bc537df96333af4e09674e7c6bf5ab4b20f812b` |
| Final commit tree | `5d5c57bdd111c7f445bd660c1182729ed4cdfdf4` |
| Baseline before commit | `98c9958f4aa3a10ded3128bf8e7e97d1ed97f6a2` |
| Commit subject | `release(atlas): finalize v3.79.38-rc.1 internal candidate` |
| Push / tag / publication | None |

## Committed files (exactly 12)

| SHA-256 | Bytes | File |
|---|---:|---|
| `DC321CDF0CDE9E7FE008B21B12D4D41238D03A876E951028F53BBA2BBC127E5D` | 4006 | `package.json` |
| `8475919D23EEAE764464D33851CEC286046B065DD269237507A727F31EC3C1B2` | 520667 | `package-lock.json` |
| `4EC4F77C4BD7DC411EE419EA9897D600F017C3F8D98352AB6804883890B80E75` | 4469 | `src-tauri/Cargo.toml` |
| `F4EC6D6F54ED974049261CB36C9A207B159C20AEE90CB78CD4E2EEC7DDF88B49` | 158997 | `src-tauri/Cargo.lock` |
| `C5F3C8497D77426B0934CAD2DE5B57A3035BF7401A8063014E0B138D4E44015D` | 2159 | `src-tauri/tauri.conf.json` |
| `68249C81EE2DA601FA7627994EB9CE27A1FCA73A591121A156BE548AE99EABF2` | 435648 | `src/renderer/lib/agentController.ts` |
| `D236735391E9A2B4D646275581F9388C273A6E9873B7C6370AB975C44982171A` | 8546 | `src/renderer/lib/conversationRetentionSweep.ts` |
| `C722C50C21D60EFD039BE3C9E19A6B4217179AAE827AAF475A82034748B342DD` | 6857 | `src/renderer/tests/stage6DurableRetentionIntegration.test.ts` |
| `EF07F31F3FAA53E00BB56CE6FA41E707D56DFD9AC6CA88093C0B5B78E8D77934` | 13721 | `src/renderer/tests/oneAtlasReleaseRetention.test.ts` |
| `B58F8053BBC1AF09B9E5ABB1EB587280FF8C798233BC1564105014BA1DFF514F` | 29754 | `.e2e-tauri/one-atlas-briefing-acceptance.mjs` |
| `E019AD7CDD91DA43C5341C23E37BC2086BB1FA60F1EF341626EE3057FEA5DBEA` | 31249 | `.e2e-tauri/one-atlas-project-review-acceptance.mjs` |
| `9C5BA63ACE39011B26FBE448C5FEE4F3DC4145BDC37C406A5B76DA37F92A0B76` | 55954 | `.e2e-tauri/one-atlas-daily-use-acceptance.mjs` |

## Installer and executable identity (unchanged)

| Item | Value |
|---|---|
| Installer | `release-archive/v3.79.38-rc.1/Gunnars Notebook_3.79.38-rc.1_x64-setup.exe` |
| Installer bytes | `9,732,693` |
| Installer SHA-256 | `32D076A9BAE18A407BA6AD61159275D3B5634B43082AC012CB095DD537CC7CE7` |
| Standalone build SHA-256 (recorded) | `D51B1B2566F4E8630AF6F1D09BCF35F65853E12990BB00ECD8720EF628D963A0` |
| Installed executable SHA-256 | `0AAD47137E8E3F36D28D200B92D7560EDB00E4DA8DB5615C05A399A4125D12D7` |

## Relationship between the committed source and the already-built installer

The accepted installer and installed executable were built BEFORE this commit, from the same working-tree
content that this commit now records. `BUILD_METADATA.txt` records the commit tree `ba155c66…` because the
twelve release files were uncommitted at build time; that value is the pre-commit HEAD tree, not a
content hash of the built sources.

This commit does not modify any of the twelve file contents, rebuild the installer, or replace the
installed binary. The installer bytes remain the accepted `32D076A9…7CE7`; the installed executable
remains the accepted `0AAD4713…12D7`. The source-to-installer relationship is therefore asserted on
identical file content (hashes above), not on a post-commit rebuild.

## Verification performed for this closeout

- Focused retention tests: 39/39 passed (`oneAtlasReleaseRetention`, `stage6DurableRetentionIntegration`, `stage6Retention`).
- `npx tsc --noEmit`: 0 errors.
- ESLint on changed renderer files: 0 errors.
- `git diff --cached --check`: clean (no whitespace errors).
- `sourceEncoding.test.ts`: 4/4 passed (all source/directive/locale/harness/doc files valid UTF-8).

## Scope note

The working tree still contains pre-existing unrelated documentation changes and untracked acceptance
artifacts. Both Git stashes were preserved. No reset, clean, stash apply or archive overwrite was made.
