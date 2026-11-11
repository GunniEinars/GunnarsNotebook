# Release GO / NO-GO — ONE ATLAS

**Date:** 2026-11-04
**Audit source:** `37112cb` / tree `ee3db8c` (verified).
**Installed:** v3.79.38-rc.1 (unchanged; not launched).
**Audit binary:** unbundled `AE564D01…C633`.
**Decision scope:** whether to build the next integrated Windows release candidate.
It does **not** authorise an installer, installation, upgrade, push or tag.

---

## Decision: **NO-GO**

**Reason:** four unresolved P1 findings, at least two of which are
authority/integrity boundaries, plus a release-provenance inconsistency and
mandatory acceptance gates that were not executed. No P0 data-loss/corruption
was confirmed, and the application is not "broken"; the NO-GO is about
**readiness to certify a candidate**, not about the app being unusable.

---

## Decision-rule check

| Rule | Result |
|---|---|
| No unresolved P0 | **PASS** — none confirmed |
| No unresolved release-blocking P1 | **FAIL** — P1-01…P1-04 |
| Required critical integration gates passed | **FAIL** — gates 8, 10–18 not executed; gate 3 has 1 error; gate 2 is not reproducible in one run |
| Schema and backup/restore safety accepted | **PARTIAL** — source controls strong; drill NOT RE-RUN; embeddings excluded with no re-embed; scheduled writer weak (P2-11) |
| Baseline and version provenance reconciled | **FAIL** — P1-04; addendum written but archive not corrected and version not bumped |
| Candidate-build prerequisites confirmed | **FAIL** — version owners still `3.79.38-rc.1`; no candidate artefact |

---

## Blocking findings

### P1-01 — Telegram approval channel not bound to the allowlist (authority)
A blocked Telegram sender can overwrite the persisted push target before the
allowlist check, and `handle_callback_query` accepts an approval from any sender.
This is an **unintended execution** path for a high-impact write.
**Must be fixed and natively re-tested before any candidate.**

> **Superseding status (2026-11-04):** corrected in the working tree, uncommitted and not
> installed. Inbound push-target registration is allowlist-gated; delivery binds the approval to an
> individually authorized actor, chat and project; callbacks validate and consume that binding
> before queueing; legacy unbound approvals fail closed. Evidence:
> [`../2026-11-04-p1-01-telegram-approval-identity/REPORT.md`](../2026-11-04-p1-01-telegram-approval-identity/REPORT.md).
> The original audit text above is preserved. P1-02…P1-04 and the release decision remain open.

### P1-02 — Cloud consent does not cover feature-level egress (privacy)
Photo AI analysis and artifact structure repair (among 13+ call sites) call
`getCloudService*` without the ONE consent gate; the repair can use an
unauthorised fallback provider.
**Must be fixed before any candidate that ships those features as "consented".**

### P1-03 — Missions/Watches reported armed while they cannot run (honesty/reliability)
`create_mission`/`watch_for_event` promise future action while proactive
monitoring is off by default and fail-closed.
**Must be fixed (truthful reply or refusal) before any candidate.**

### P1-04 — Release baseline/provenance inconsistent (release integrity)
Archived HEAD declares `3.79.37`; version-consistent commit is `6bc537d`; all
five owners still declare the installed version. No candidate exists for HEAD.
**Must be reconciled before any candidate is built.**

### N-01 — Native lifecycle acceptance fails 3 assertions (integration)
`.e2e-tauri/lifecycle-ui.mjs` fails: frozen/closed writes are correctly refused
but the refusal names request authority instead of the lifecycle state, and an
active-project profile write from a frozen-project conversation did not apply.
**Must be resolved (or the contract explicitly re-decided with owner approval)
before any candidate.**

---

## What may proceed

- A **bounded correction stage** for P1-01…P1-04, each as its own increment with
  a regression test and native acceptance where applicable.
- A **re-run of the mandatory native gates** (consent indicator, JARVIS workday,
  Mission lifecycle, RFI/deliverable status, Event Watch, meeting approval, RAG,
  memory continuity, HTTP/Telegram, dashboard/i18n, restart/offline, backup drill)
  on the corrected tree.
- P2/P3 cleanup after the P1s, or in parallel where it does not touch the P1
  files.

## What may NOT proceed

- NSIS packaging, installation, upgrade, push or tag.
- Claiming any NOT TESTED gate as passed.
- Declaring the full unit suite green: 24 tests failed in the parallel run and all
  four files pass only in isolation.
- Treating the installed v3.79.38-rc.1 as originating from `98c9958`; the
  best-supported baseline is `6bc537d`, and even that is not cryptographically
  proven.

---

## Conditions to convert to **CONDITIONAL GO** → **GO**

1. P1-01 fixed; native test proves a non-allowlisted sender cannot set the push
   target or resolve an approval.
2. P1-02 fixed; a consent-denied turn dispatches zero feature-provider requests;
   repair recipients are bound to the turn's grant.
3. P1-03 fixed; monitoring OFF yields a truthful dormant result (or refusal).
4. P1-04 reconciled: archive addendum, five version owners bumped, candidate
   source identity recorded and reproducible.
5. Gate 2 reproducible: one full-suite run with 0 failures (or the flaky files
   quarantined with an explicit, reviewed reason).
6. Gate 3: 0 ESLint errors.
7. Remaining mandatory native gates executed and recorded, or explicitly waived
   by the owner with a measurable reason.
8. Backup/restore drill re-run against a disposable schema-44 copy.
9. Lifecycle harness green (N-01 resolved), and the full unit suite reproducible
   in one run with 0 failures; ESLint 0 errors.

Only then can a candidate be built. Even a GO does **not** authorise installing it.

---

## P1-01 closeout addendum (2026-11-04)

**P1-01 status: CLOSED LOCALLY.** The local commit  ix(atlas): bind Telegram approvals to
authorized identities fixes the finding and is **not installed, tagged or pushed**. Original audit
text above is preserved.

- **Condition 1 is met** (identity-bound delivery and callback, proven through the real handler
  functions on isolated on-disk SQLite): a non-allowlisted sender changes no push target and no
  approval actor; a group id alone grants no individual approval authority; a callback is refused
  unless sender, chat, approval row and project match the delivered binding; replay, expiry,
  revocation, corrupted binding and legacy unbound approvals fail closed; the renderer requires a
  non-empty exact project.
- **Independent adversarial review** reproduced and corrected two durability defects the builder
  report had not covered: a consumed decision lived only in process memory (lost on restart), and a
  failed resend deleted the binding of an already-delivered card. Decisions are now persisted and
  claimed once at drain; only a send that CREATED the binding may release it.
- **Evidence:** `docs/acceptance-evidence/2026-11-04-p1-01-telegram-approval-identity/REPORT.md`;
  focused Rust **32/32**, full Rust **739/0/11**, focused TS **103 + 198**, 	sc 0, changed-file
  ESLint 0 errors. Default full renderer run: 244 s, 9,052 passed / 42 failed; every failure is the
  pre-existing `toolExecutor` dynamic-import flake under parallel load, and the 7 affected files
  pass 102/102 together. **The full suite is not claimed green** (condition 5 remains open).
- **Decision unchanged: NO-GO.** P1-02, P1-03, P1-04, N-01, the release-provenance/version bump
  and the unexecuted native gates remain blockers. No installer, installation, push or tag.
