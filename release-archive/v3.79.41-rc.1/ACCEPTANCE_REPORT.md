# 3.79.41-rc.1 - release candidate acceptance report

**Verdict:** `INTEGRATED RELEASE CANDIDATE READY` (builder acceptance) - subject to the owner
creating a fresh pre-upgrade snapshot and performing the installation test. This is not an
independent certification, and the installer was **not executed**.

Full detail: `docs/acceptance-evidence/2026-11-08-one-atlas-3.79.41-rc.1/REPORT.md`.
Provenance: `PROVENANCE.json` (verified OK). Payload: `PACKAGED_PAYLOAD_VERIFICATION.md`.

## Source identity

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| Accepted code closeout | `f9295bc58cadf0116da23abc291f3b994df0c3fa` (tree `084d3940...`) |
| Build HEAD | `3a1ff496fd7ca467de484123ee14833c23ba35ad` (tree `063fe3f663ebf34a1356fc378f276b16b9a331fc`) |
| Build delta vs closeout | version strings only (5 files, 6 lines) |
| Build inputs clean | yes (worktree dirty only by preserved documentation/evidence) |

## Artifacts

| Item | Value |
|---|---|
| Installer | 9,960,021 bytes, SHA-256 `6997817CEAB72057BAE494B4C450C324679F1F96E6A9DEC4072AD1BEEAFC39DA` |
| Standalone executable | 28,719,063 bytes, SHA-256 `A1CC7B539AE87F083D70B74FBC122A9914BD4901196B342581709E75BA120562` |
| Derived packaged payload | 28,719,063 bytes, SHA-256 `92F144EC30E748FAACCBCCC14A38C152FB722B5A88A00168AC7EB91B8547B186` |
| Version | 3.79.41-rc.1 (FileVersion/ProductVersion) |
| Signature | NotSigned |
| Install mode | NSIS currentUser |

## Gates

- tsc: 0 errors.
- Focused structured-planning renderer tests: 154/154.
- Full renderer: 9,508 passed / 25 skipped / 1 failed (documented U+000C historical evidence).
- Rust: 833 passed / 0 failed / 13 ignored.
- ESLint: 1 known pre-existing test-only `prefer-const`; 5,355 standing warnings.
- `lint:ps1`: 19 clean.
- Native: smoke PASS; batch task planning 93/93; new-project workflow 61/62 (known fixture-queue
  document-review rendering limitation, both runs); durable weekly report 30/30; briefing 39/39;
  cloud fixture 34/34; schema-45 no-op boot drill 23/23.
- Production database/salt byte-identical; installed app untouched; stashes intact; no push/tag.

## Not run

- Installer execution (no disposable Windows environment).
- A new live DeepSeek run (source not materially changed since the accepted live run).
