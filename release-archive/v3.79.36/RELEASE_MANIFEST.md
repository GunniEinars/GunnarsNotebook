# Gunnars Notebook v3.79.36 — release archive (patch candidate, NOT installed)

> **HISTORICAL PRE-INSTALL RECORD.** The status lines below describe the state when this archive was
> written on 2026-10-23. v3.79.36 was subsequently installed and first-launched successfully the
> same day — see
> [`docs/GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md`](../../docs/GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md).
> The artifacts, hashes and preflight evidence in this file are unchanged.

Archived: 2026-10-23
Status: **BUILT, REVIEWED, TESTED AND ARCHIVED — NOT INSTALLED, NOT LAUNCHED, NOT PUSHED.**
Installed Personal Pilot at archive time: **v3.79.35** (unchanged).

Review base: source HEAD `967f1d0951937f551118c28cbf3c377eb9140234`.
M0 implementation commit: `183ea97` — `fix(playbooks): quarantine automatic execution and require
bound approval for every tool write`.
Documentation-only commits after the fix: `cd17661`, `967f1d0` — `git diff --name-only
183ea97..HEAD` lists Markdown files only, and the working tree contains no modified source file.

The definitive rebuilt candidate was produced from the reviewed source before those documentation
commits. No source changed after the build. No rebuild was performed during preflight (no
justified code change existed), so source-to-binary correspondence is established by the clean
source tree, the embedded version metadata, and the artifact hashes below matching the reviewed
final build recorded in
[`docs/ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md`](../../docs/ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md).

## Version declarations

| File | Version |
|---|---|
| `src-tauri/Cargo.toml` | 3.79.36 |
| `src-tauri/Cargo.lock` (package `gunnars-notebook`) | 3.79.36 |
| `src-tauri/tauri.conf.json` | 3.79.36 |
| `package.json` | 3.79.36 |
| Artifact `FileVersion` / `ProductVersion` | 3.79.36 (standalone exe and NSIS installer) |

## Artifacts

| File | Bytes | SHA-256 |
|---|---:|---|
| `gunnars-notebook.exe` (standalone) | 27,451,415 | `746F257BA0F34DBA10E80E47A66B9B83F9EE80FBEACC9A342F1B259770F2F0C9` |
| `Gunnars Notebook_3.79.36_x64-setup.exe` | 9,386,190 | `4E17569D272E9913B0D8BE0A108DF71F0038DAC1256430FCEBBE798821464DF5` |

Both archived copies were re-hashed after copying and match these values. The `.exe` files are
git-ignored by repository policy; this manifest, `ACCEPTANCE.md` and `SHA256SUMS.txt` are the
tracked record.

Earlier candidate hashes (`FA082A00…` / `7A624E87…`) are **obsolete** and were not used.

## Installed baseline (must remain unchanged)

| Item | Value |
|---|---|
| Installed release | **v3.79.35** |
| Executable | `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe` |
| Bytes | 27,443,905 |
| SHA-256 | `1C732B777CF8B615C860344D856A33E9B939155F4156553B6918801CB99A6F50` |
| `FileVersion` / registry `DisplayVersion` | 3.79.35 / 3.79.35 |

## Preflight verification (2026-10-23)

| Gate | Result |
|---|---|
| Source HEAD | **PASS** — `967f1d0951937f551118c28cbf3c377eb9140234` |
| Clean source tree | **PASS** — no modified tracked file; `git status` shows only untracked evidence/archives |
| Version declarations | **PASS** — 3.79.36 in all four declarations and both artifacts |
| Artifact sizes and hashes | **PASS** — exact match to the values above; archived copies re-hashed |
| Installer metadata | **PASS** — `FileVersion`/`ProductVersion` 3.79.36; **NotSigned** (standing release property, not new) |
| Targeted Playbook / JARVIS / Markdown tests | **PASS** — 6 files, 100 tests, 0 failures (this preflight) |
| `npx tsc --noEmit` | **PASS** — 0 errors (this preflight) |
| Production database | **PASS** — schema 42, `integrity_check` ok, 0 foreign-key violations, 81 user tables / 14,051 rows |
| Fresh rollback backup | **PASS** — `release-archive/rollback-v3.79.35-before-v3.79.36-20261023-224450`; 1,462 payload files, manifest verified 0 mismatches |
| Installation / launch / push | **NOT PERFORMED** — requires separate authorization |

Targeted suites re-run in this preflight: `playbookQuarantine` (31), `playbookApproval` (7),
`playbookResume` (16), `autonomySafety` (17), `jarvisPhaseB` (25), `markdownIntegrity` (4).
These supplement, and do not replace, the full-suite and native evidence recorded in the hotfix
report.

## Security acceptance provenance

The M0 security review and adversarial review are recorded in
[`docs/ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md`](../../docs/ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md).
The final rebuilt binary's recorded native evidence is:

- `.e2e-tauri/smoke.mjs` — PASS.
- `.e2e-tauri/atlas-autonomy-safety.mjs` — 26/26 PASS.
- `.e2e-tauri/atlas-jarvis-phase-b.mjs` — 40/40 PASS (every scenario A–N).
- `.e2e-tauri/atlas-playbook-approval.mjs` — 17/17 PASS.

**Not claimed as native acceptance:** the threshold-trigger route has no built-in threshold
Playbook and no Playbooks create/edit UI. It is proven by unit tests replaying the real
`evaluateThresholds` entry point and by source assertions only. Multi-card ordering and the
50-step cap are likewise unit/source tests. No native threshold control was driven.

## Security properties established

- Every automatic Playbook ingress fails closed under the quarantine: scheduler, scheduled checks,
  timer, event, threshold, `executePlaybook`, `executeStep`, `executeToolCall` and
  `resumeExecution`.
- Proactive OFF cannot start automatic Playbooks: the one gate consumes the shared
  `decideAutonomyStart()` decision and the runtime status; unknown/missing reads deny.
- Every Playbook tool write requires the durable, bound, one-shot `ApprovalCard`; the card and
  `executeApprovedAction` share `requiresBoundHumanApproval()`, derived from the one write predicate.
- A stale, cancelled, rejected, consumed or restart-orphaned card cannot execute a write
  (`isPlaybookApprovalLive` at the execution boundary; boot discards pre-boot `playbook:` cards).
- Double approval does not duplicate a write (`claimedApprovals`; a failed execution releases the
  claim for a genuine retry).
- CatchUp calls `approveStep`/`rejectStep`; it cannot call `resumeExecution` without the verified
  pending step and restart at index 0.
- The 50-step cap settles `failed` with the remaining-step count, never `completed`.
- Automatic `brief_update` and scaffold steps are refused before mutation; a manual `brief_update`
  is lifecycle-checked.
- Manual continuation is bounded to the verified pending step; `approvedStepId` grants only that
  step's pause skip and the gate is re-read before continuation.
- Phase A/B JARVIS guarantees remain intact (targeted `jarvisPhaseB` 25/25 in this preflight, plus
  the archived 40/40 native harness).

## Known limitations

1. **The threshold-trigger route is unit/source proven only** — no native threshold UI exists.
2. The Playbook in-memory approval queue remains a manual pause surface; migrating it to
   `agent_approvals` is M2 debt. It is never authorization.
3. Every Playbook tool write pauses on a card, including ordinary task/note updates. This is
   deliberate and stricter than interactive chat.
4. The quarantine remains `true`. Automatic execution cannot run in this build.
5. A Playbook execution is in-memory; a restart discards its durable card and the run must be
   restarted. There is no wall-clock TTL beyond the shared durable queue's own behaviour.
6. Scaffold and automatic brief-update steps are unsupported.
7. Edit-before-approve is retired for every bound card.
8. A run that reaches 50 steps is `failed`, not `completed`.
9. The candidate is **not installed**. Installation, first launch and post-install acceptance
   require separate operator authorization.
10. The installer is not code-signed (consistent with prior releases in this archive). Verify the
    SHA-256 above before any future installation.

## Evidence

- [`ACCEPTANCE.md`](ACCEPTANCE.md) — preflight acceptance record beside this manifest.
- [`docs/ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md`](../../docs/ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md)
  — the M0 report, review record and recorded native evidence.
- [`docs/ATLAS_JARVIS_PHASE_C.md`](../../docs/ATLAS_JARVIS_PHASE_C.md) — M0 implemented; M1+ planned.
- [`docs/ATLAS_OFFLINE_CAPABILITY_AUDIT.md`](../../docs/ATLAS_OFFLINE_CAPABILITY_AUDIT.md) — offline
  and local-model work remains proposed/not applied.
- [`release-archive/rollback-v3.79.35-before-v3.79.36-20261023-224450`](../rollback-v3.79.35-before-v3.79.36-20261023-224450)
  — fresh verified rollback backup.

## Preserved

Every previous rollback backup and release archive is untouched. No production Settings, database
content, credentials, `.encryption_salt` or DPAPI state was changed. No installer was executed and
no candidate was launched against production data.
