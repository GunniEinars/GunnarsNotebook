# v3.79.36 — final release preflight acceptance

> **HISTORICAL PRE-INSTALL RECORD.** "Not performed: installation, launch" below is true of this
> preflight. v3.79.36 was installed and first-launched afterwards on 2026-10-23 — see
> [`docs/GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md`](../../docs/GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md).

**Date:** 2026-10-23
**Scope:** source and artifact identity, installed-baseline integrity, fresh rollback backup,
targeted security regression, documentation/archive consistency, installation safety.
**Not performed:** installation, launch, rebuild, production Settings change, paid AI benchmark,
Phase C M1, local-model installation, credential or DPAPI access.

## 1. Gate matrix

| # | Gate | Result | Evidence |
|---|---|---|---|
| 1 | Source HEAD matches the requested commit | **PASS** | `git rev-parse HEAD` = `967f1d0951937f551118c28cbf3c377eb9140234` |
| 2 | Final standalone artifact identity | **PASS** | 27,451,415 bytes; SHA-256 `746F257BA0F34DBA10E80E47A66B9B83F9EE80FBEACC9A342F1B259770F2F0C9` |
| 3 | Final NSIS installer identity | **PASS** | 9,386,190 bytes; SHA-256 `4E17569D272E9913B0D8BE0A108DF71F0038DAC1256430FCEBBE798821464DF5` |
| 4 | Version metadata and declarations | **PASS** | `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`, `package.json`, exe and installer `FileVersion`/`ProductVersion` = 3.79.36 |
| 5 | Source-to-binary correspondence | **PASS with stated method** | Clean source tree; reviewed fix `183ea97`; only Markdown commits after it; artifact hashes match the reviewed build. No rebuild was performed |
| 6 | Archive integrity | **PASS** | Archived copies re-hashed byte-for-byte; `SHA256SUMS.txt` matches |
| 7 | Installed v3.79.35 identity | **PASS** | 27,443,905 bytes; SHA-256 `1C732B777CF8B615C860344D856A33E9B939155F4156553B6918801CB99A6F50`; registry and FileVersion 3.79.35 |
| 8 | Database schema, integrity, foreign keys | **PASS** | schema 42; `integrity_check` ok; 0 FK violations; 81 user tables; 14,051 rows |
| 9 | Production record counts and AI Settings | **PASS** | Counts unchanged from the v3.79.35 baseline; provider/models/backup settings as recorded in the rollback `BACKUP_INFO.txt`. Proactive agent OFF |
| 10 | Fresh rollback backup | **PASS** | `release-archive/rollback-v3.79.35-before-v3.79.36-20261023-224450`; 1,462 payload files; manifest verified with 0 mismatches |
| 11 | Automatic Playbook ingress fails closed | **PASS** | Gate at every ingress and execution boundary; `playbookQuarantine` 31/31 |
| 12 | Proactive OFF cannot start automatic Playbooks | **PASS** | Shared `decideAutonomyStart()` + runtime status; `autonomySafety` 17/17 |
| 13 | Every Playbook tool write needs bound one-shot approval | **PASS** | `humanApproval.ts` + `toolExecutor` + `ApprovalCard` + `executeApprovedAction`; `playbookApproval` 7/7 |
| 14 | Stale/cancelled/rejected/consumed cards cannot write | **PASS** | `isPlaybookApprovalLive`, boot discard, claim set; `playbookApproval` + `playbookResume` |
| 15 | Double approval does not duplicate a write | **PASS** | `claimedApprovals`; one-shot test 7/7 |
| 16 | CatchUp cannot restart completed steps | **PASS** | `CatchUp.tsx` calls `approveStep`/`rejectStep`; `resumeExecution` requires verified pending step; `playbookResume` 16/16 |
| 17 | 50-step cap reported truthfully | **PASS** | `stoppedAtStepLimit` → `failed` + remaining count; `playbookResume` test |
| 18 | Automatic brief_update and scaffold refused | **PASS** | PlaybookEngine step guards; `playbookQuarantine` + `playbookResume` |
| 19 | Manual continuation bounded | **PASS** | Verified pending step + `approvedStepId` + gate re-read; `playbookResume` 16/16 |
| 20 | Phase A/B JARVIS guarantees intact | **PASS** | `jarvisPhaseB` 25/25 in this preflight; archived native 40/40 |
| 21 | Documentation status truth | **PASS** | v3.79.35 installed; v3.79.36 candidate not installed; M0 implemented; M1+ planned; offline/model work planned |
| 22 | Markdown integrity guard | **PASS** | `markdownIntegrity` 4/4 |
| 23 | Installation safety | **PASS (no action taken)** | Installer not executed; candidate not launched; no Settings, monitoring, quarantine, credential, salt or DPAPI change |

## 2. Targeted test run (this preflight)

```
npx vitest run src/renderer/tests/playbookQuarantine.test.ts \
  src/renderer/tests/playbookApproval.test.ts \
  src/renderer/tests/playbookResume.test.ts \
  src/renderer/tests/autonomySafety.test.ts \
  src/renderer/tests/jarvisPhaseB.test.ts \
  src/renderer/tests/markdownIntegrity.test.ts \
  --testTimeout=60000 --maxWorkers=2

Test Files  6 passed (6)
Tests       100 passed (100)
```

These are targeted checks. The full-suite result (7,294 passed / 22 skipped / 0 failed) and the
native harness results are historical evidence recorded in
[`docs/ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md`](../../docs/ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md);
they were not re-run in full during this preflight.

**Explicit limitation:** the threshold-trigger route is covered by unit tests that replay the real
`evaluateThresholds` entry point and by source assertions, not by a native UI control (none exists).
Multi-card sequencing and the step cap are also unit/source tests. They are not presented here as
native acceptance.

## 3. Artifact correspondence

| Item | Required | Observed |
|---|---|---|
| HEAD | `967f1d0951937f551118c28cbf3c377eb9140234` | match |
| Standalone size | 27,451,415 | match |
| Standalone SHA-256 | `746F257BA0F34DBA10E80E47A66B9B83F9EE80FBEACC9A342F1B259770F2F0C9` | match |
| Installer size | 9,386,190 | match |
| Installer SHA-256 | `4E17569D272E9913B0D8BE0A108DF71F0038DAC1256430FCEBBE798821464DF5` | match |
| Standalone FileVersion | 3.79.36 | match |
| Installer FileVersion | 3.79.36 | match |
| Installed exe SHA-256 | `1C732B777CF8B615C860344D856A33E9B939155F4156553B6918801CB99A6F50` | match |

No byte-exact rebuild was performed, because the preflight forbids a rebuild without a justified
code change. The correspondence chain is: reviewed source commit → clean source tree → embedded
version metadata → artifact hashes identical to the reviewed final build.

## 4. Installed baseline and rollback

- Installed release **v3.79.35** remains untouched; no application process was running.
- Fresh rollback root:
  `release-archive/rollback-v3.79.35-before-v3.79.36-20261023-224450`
- Payload: `app` (3 files), `appdata` (1,458 files), `shortcuts` (1 file) = **1,462 files**.
- Database snapshot: 57,724,928 bytes, SHA-256
  `1EECFED8C13D7142C9AAB7FB6E0B1E71AB592425B34A2F64BB56F141EE2978D6`, identical to the live
  `.db` file; integrity ok; 0 foreign-key violations.
- `MANIFEST.sha256`: 1,462 entries; SHA-256
  `206199FCD560BAEF68A46B7734E37C97284EC5558CC71DB795C69171DDFB2933`; re-hash verification
  **0 mismatches**.
- `.encryption_salt` was not read, copied, inspected, hashed, decrypted or revalidated. No DPAPI
  operation and no credential export occurred.
- The required read-only SQLite inspection caused SQLite to materialize an empty `-wal` (0 bytes)
  and `-shm` (32 KB) beside the live database. The `.db` content hash did not change; those
  transient files are excluded from the rollback snapshot.

All earlier rollback backups and release archives were preserved.

## 5. Documentation and archive

- v3.79.35 is recorded as installed and first-launch accepted.
- v3.79.36 is recorded as implemented, rebuilt, reviewed and tested, **not installed**.
- Phase C M0 is recorded as implemented in the v3.79.36 candidate; M1 and later remain planned.
- Offline llama.cpp and new GGUF selection remain planned/proposed, not implemented.
- Obsolete candidate hashes are labelled obsolete in the M0 report.
- A documentation-only correction aligned the Phase C status line, the offline-audit reference and
  the M0 test counts.
- This archive contains the two verified artifacts, `ACCEPTANCE.md`, `RELEASE_MANIFEST.md` and
  `SHA256SUMS.txt`.

## 6. Remaining limitations

The full list is in `RELEASE_MANIFEST.md` §Known limitations and the M0 report §5. The material
ones for installation are:

1. The threshold path is unit/source proven only; there is no native threshold control.
2. The Playbook in-memory approval queue is not durable and remains M2 debt (never authorization).
3. Every Playbook tool write pauses for approval; long Playbooks need one card per write.
4. The quarantine remains `true`; automatic Playbook execution is off.
5. A restarted Playbook run cannot resume; its pre-boot card is intentionally discarded.
6. The installer is not code-signed; verify its SHA-256 before installation.
7. Installation, first launch and post-install acceptance are not covered by this record.

## 7. Verdict

**FINAL PREFLIGHT PASS — READY FOR SEPARATE INSTALL AUTHORIZATION.**
No installer was executed. No candidate was launched against production data.
