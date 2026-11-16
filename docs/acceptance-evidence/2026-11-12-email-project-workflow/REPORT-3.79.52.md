# ONE ATLAS — 3.79.52-rc.1 final proposal audit and selective-approval acceptance

**Status:** builder acceptance of the release candidate. **3.79.52-rc.1 was installed for real owner
UAT on 2026-11-12**; the installed selective review and live workflow are recorded in
[`../2026-11-12-one-atlas-3.79.52-rc.1-install/REPORT.md`](../2026-11-12-one-atlas-3.79.52-rc.1-install/REPORT.md).
No push, tag or production write. This is not an independent review.

**Source:** code HEAD `4882b49a78dbb27f86e1e330fe0b303bccebaf61`, tree
`dc6f6ee8d6206969ea099adf342b86e952f10a25`. The following commit `1a53eb1` is docs/evidence
only; the provenance record confirms **build inputs clean**. See
[`build-provenance-3.79.52.json`](build-provenance-3.79.52.json).

---

## 1. Original 55-proposal audit

The 3.79.51 acceptance applied **55** proposals (44 tasks + 11 risks) in one bulk step. Every
proposal was checked against its source communication (subject, sender, date, body and **later
messages in the same thread**), the project's existing open tasks/risks and the other pending
proposals. The machine-readable audit is
[`proposal-audit-55.json`](proposal-audit-55.json); the original run is
[`real-email-project-workflow-3.79.51.json`](real-email-project-workflow-3.79.51.json).

**Result: 34 genuinely distinct, justified actions; 21 removed.** Of the 34, **27 are ready as
proposed** and **7 are flagged** for a re-title (2), a standing instruction (1), time-bound/overdue
status (3) or weak support (1).

| Removed | Count | What it was |
|---|---:|---|
| Duplicate of an existing open task | 2 | P01 (op 1 minimum height) already exists as `8f2a260a`; P02 (openings to the pallet area) as `8da5e657` |
| Paraphrase of another proposal | 7 | the Rönning lamp requests (one follow-up kept), the demolition-document actions (one deliverable kept), the Krones-layout risks (one risk kept), the column/bridge risk, and the escape-route follow-up |
| Stale question answered by a later reply | 4 | emergency shower and door 9B/G9 (Jón Sindri, 17 Oct), HEA availability (pr.stal, 5 Nov), old-connection measurement (pr.stal, “Geri það”, 10 Nov) |
| Completed/superseded design-meeting step | 2 | send the Securitas DWG / hold the design meeting — the 12 Nov Securitas meeting happened |
| Superseded risk | 1 | “design stalled for lack of grounds” after the 12 Nov design review |
| Past-dated or duplicate meeting item | 2 | the proposed 28 Oct Teams meeting; the 22 Oct demolition meeting |
| Non-action or satisfied request | 2 | “confirm receipt of DroneDeploy” is not a task; the access invitation was sent on 22 Oct |
| Other stale duplicate | 1 | the duplicate Krones-layout risk from the reply email |

Every decision carries its source message id, date, sender, verbatim evidence and the reason; see
the audit JSON. **No proposal was removed merely because the count was high.** The 21 removals are
named duplicates, stale decisions, non-actions or satisfied requests.

## 2. Duplicates, unsupported items and stale decisions found

- **Duplicates of existing records:** P01, P02.
- **Semantic duplicates among the 55:** P06/P08, P09/P10, P19/P20, P29/P31/P32, P38/P44/P46/P47,
  P40/P45, P48/P51, P49/P50.
- **Stale by a later thread reply:** P03, P04, P14, P19/P20, P35/P36, P38 group, P47.
- **Stale by a later event outside the thread:** P11, P12, P13 (the 12 Nov Securitas meeting).
- **Unsupported/non-action:** P35 (confirm receipt), P09 (Krones's external review, merged into the
  owner's follow-up P10), P43 (weak support — kept and flagged).
- **Time-bound and still real:** P30, P39, P40 — kept with an explicit re-date flag, not deleted.

## 3. Final justified proposal count

**34 of the original 55.**

The 3.79.52 complete-coverage live run is a **new** set, not a re-audit of the 55: it produced
**46 proposals (33 tasks + 13 risks)** from 144/144 analysed G9 messages. That set is preserved in
[`real-email-project-workflow-3.79.52.json`](real-email-project-workflow-3.79.52.json) and the
first-turn answer in
[`final-first-turn-answer-3.79.52-rc.1.md`](final-first-turn-answer-3.79.52-rc.1.md). It was not
individually audited in this pass and is not claimed to be 34; the owner reviews it in Project
Intelligence. The audit's 34 is the proven final count for the audited 55.

## 4. Evidence of selective approval and safe application

Native `.e2e-tauri/one-atlas-proposal-review.mjs` on the **final built binary**, against a
disposable copy of the 3.79.51 acceptance database reset to its audited state:

- **42/42 checks.**
- 55 proposal cards; the group actions are **Approve all / Defer all / Reject all**; group reject
  asks for confirmation.
- 11 similar-pending hints, 36 later-thread-reply hints and 6 possible-existing-record hints on the
  55 set.
- Two proposals **deferred**, then **restored**; both reversible, no project write.
- The 21 removed proposals **rejected** one by one; **21 denied**, no project write.
- The 34 justified proposals remained pending, then **34 applied** through the ONE executor:
  **26 tasks + 8 risks** read back, every approved title present.
- **No other project changed.**
- **Production database byte-identical**:
  `4fc0638f7843aeda0875fd88f4f98f39dc71ab10ed1e6c5897fc58de3c8c2e8e`.

Live DeepSeek Direct workflow on the final binary, isolated copy of the real G9 data, real Outlook
read-only: **34/34**, **144/144** relevant messages analysed (0 pending, 0 failed), **46 proposals**,
all applied in the isolated copy and read back, 57 historical communications preserved, no other
project changed, production database byte-identical. The first answer says nothing was written and
that the 46 pending updates are reviewed in Project Intelligence; the earlier 47-proposal run
produced the explicit “review one by one or in groups” wording. The prompt forbids presenting
“Approve all” as the way to handle an unreviewed set; model variance remains.

## 5. Actual first-turn DeepSeek response

Verbatim in
[`final-first-turn-answer-3.79.52-rc.1.md`](final-first-turn-answer-3.79.52-rc.1.md) (7,889
characters, model-authored). It opens:

> **G9 - Ölgerðin (98007013)** — yfirferð lokið. Fyrst það sem máli skiptir um aðgerðarheimild:
> **ég hef ekki breytt neinu verkefnagagni.** Þessi lota er vinnslulota sem einungis leggur til:
> póstyfirferðin reisti 46 tillögur að verkefnauppfærslum sem bíða þín í Project Intelligence.

It reports 101 messages read, 44 new on the record, 143 analysed, 0 queued, 0 failed, 5 messages
needing manual classification, 12 of the 46 proposals shown in the answer and the other 34 in the
panel. It cites `[id:…]` sources and never claims a write.

## 6. Documentation synchronization

Updated in this release:

- `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` — the 3.79.52 section (audit, controls, native evidence,
  hashes, verdicts).
- `docs/ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md` — thread-aware analysis, the audited 34/21 result,
  selective review, corrected known limits.
- `README.md`, `docs/APP_STATUS.md`, `docs/BUILD_STATUS.md`,
  `docs/ATLAS_RUNTIME_CURRENT_STATE.md`, `docs/ONE_ATLAS_CAPABILITY_MATRIX.md` — current state
  3.79.52-rc.1 and the audited workflow.
- This report, `proposal-audit-55.json`, the preserved 3.79.51 evidence, the final 3.79.52 evidence
  and the selective-review JSON.

## 7. Git commit and exact release hashes

Source commits (local, not pushed):

- `2f86807` — complete email-to-project review + selective approval (3.79.52 source).
- `2ef035d` — require a reviewed proposal set, not bulk approval.
- `4882b49` — keep the local directive inside its reserve (code HEAD; build inputs clean).
- `1a53eb1` — audit, evidence and release-note documentation.
- `fbae3f1` — build-provenance record (current HEAD; docs only, no build input changed).

Gates: `tsc` 0; full renderer **9,859 passed / 25 skipped / 0 failed**; Rust proposal suite
**10/10**; ESLint **0 errors** (158 standing warnings on the changed files); native selective
**42/42**; live DeepSeek **34/34**. The earlier full run had one failure — the documented-hash
length guard — caused by a 63-character hash in this report; it was corrected and the guard now
passes 4/4.

Artifacts (built from HEAD `4882b49`):

| Artifact | Bytes | SHA-256 |
|---|---:|---|
| `gunnars-notebook.exe` | 29,138,799 | `0F944BFF24F70762638C45D1B915E568E990C37409753EBE3B40A4C40CA2439B` |
| `Gunnars Notebook_3.79.52-rc.1_x64-setup.exe` | 44,460,945 | `C8E6708B1BE9EA2F05A5B14F4B10C78CA1C29CBB16CC21DD60C2BD574360B499` |

FileVersion/ProductVersion `3.79.52-rc.1`. The installer is **NotSigned** and **was not executed**.

## 8. Production preservation

- Installed production is still **3.79.49-rc.1**; it was not installed, launched or modified by this
  review.
- The live database hash before and after every harness run:
  `4fc0638f7843aeda0875fd88f4f98f39dc71ab10ed1e6c5897fc58de3c8c2e8e` — **unchanged**.
- All harnesses ran against disposable copies with outbound messaging neutralised; the real Outlook
  mailbox was read-only.
- No production credential, project, register, conversation or backup was rewritten.

---

## Final verdicts

- **PROJECT UPDATE QUALITY — PARTIAL.** 34 of the audited 55 are justified; the new complete-coverage
  run produced 46 proposals that are preserved for owner review and are not individually audited.
- **DUPLICATE AND STALE ACTION CONTROL — PARTIAL.** Exact dedupe, apply-time guards and review
  signals; no semantic auto-suppression; 21 of 55 were duplicates/stale/non-actions.
- **SELECTIVE APPROVAL — ACCEPTED.** 42/42 native: per-row Approve/Defer/Reject, group
  Approve/Defer/Reject with confirmation, evidence, existing/similar/later-reply hints, read-back
  and isolation.
- **READY FOR OWNER INSTALLATION.** The 3.79.52-rc.1 candidate is built and accepted on the final
  binary. The owner must review the 46 pending proposals individually or in groups — never as an
  unreviewed whole.
