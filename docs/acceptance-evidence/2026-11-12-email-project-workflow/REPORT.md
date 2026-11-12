# ONE ATLAS — real email-to-project workflow (3.79.51-rc.1)

**Date:** 2026-11-12
**Status:** builder acceptance on an isolated VACUUM copy of the real G9 data, with the real
configured DeepSeek Direct route and the real Outlook mailbox (read-only). **No installer was
executed; no production data, settings or application was modified.**
**Verdicts:** `REAL EMAIL RETRIEVAL PASSED` · `COMPLETE RELEVANT EMAIL COVERAGE PASSED` ·
`EMAIL-TO-PROJECT RECONCILIATION PASSED` · `PROPOSAL CREATION PASSED` ·
`APPROVED PROJECT UPDATES APPLIED PASSED` · `USEFUL MODEL-AUTHORED FIRST TURN PASSED` ·
`SAFE PROJECT UPDATES PASSED` · `COMPLETE FIRST-TURN OWNER WORKFLOW PASSED` — **34/34 checks**

Evidence: [`real-email-project-workflow.json`](real-email-project-workflow.json) (the authoritative
record: checks, exact turns, tool calls, provider rows, before/after counts and answers),
[`final-first-turn-answer-3.79.51-rc.1.md`](final-first-turn-answer-3.79.51-rc.1.md).
The 3.79.50 record is preserved unchanged in
[`REPORT-3.79.50.md`](REPORT-3.79.50.md) and
[`real-email-project-workflow-3.79.50.json`](real-email-project-workflow-3.79.50.json).

## What 3.79.51 corrects

The 3.79.50 corrections (project-scoped `fetch_inbox` / `review_communications`, project-derived
`search_communications` criteria, discoverable unassigned communications, a synthesis instead of a
raw dump) are preserved. This release completes the workflow the owner asked for:

| Gate | Correction |
|---|---|
| Complete review | A project review drains its queue in bounded 50-message batches (up to 200 per request), reports the **project-scoped** remainder, and resumes from the durable queue. The old run analysed 24 of 47 and left 24. |
| Proposal identity | A creation's proposal identity is the project **plus the proposed value (title)**. Distinct proposed tasks/risks no longer supersede each other; only an update of the same row+field supersedes across values. The old rule expired 44 distinct items as “superseded”. |
| G9 relevance | `G9b` is a scope variant of `G9` (a real separate `G9b` project keeps its identity); `G9/G11` matches; project **participants** derived from the project's own contacts/correspondence (`Krones`, `JTV`, `Ölgerðin`) and the sender's own domain are evidence. A person's name is never a token; two projects claiming a participant remain ambiguous. |
| Authority | A mailbox-review turn (`emailin / pósthólfið / 3 vikur / mailbox`) is **proposal-only**: every canonical write tool is withheld and the write envelope refuses one. The model is told to use `review_communications` and report the pending proposals. The executor refusal remains the backstop. |
| One approval step | Communications proposals are grouped by project in Project Intelligence with **“Approve all N for `<project>`”**. Each proposal still goes through revalidate → claim → the ONE executor → `wasApplied` → read-back; an existing record is reported “already recorded”, never duplicated. |
| Analysis budget | A reply cut off at the 900-token analysis cap is retried ONCE with a 2,400-token budget and a compact JSON instruction. A message already failed for truncation is re-queued by an explicit project review (bounded, truncation cause only). |
| Honesty | Response metadata `answerAuthoredBy` (`model` / `mixed` / `application`) and character counts make it impossible to count an app-authored floor as model completion. The review result carries a machine-readable `COVERAGE — analysed=…; remaining=…; failed=…; …` line. |

## Acceptance (34/34 on the final 3.79.51-rc.1 binary)

Environment: disposable VACUUM copy of the production database (194 communications, 57 historical),
conversations/telemetry cleared, outbound Telegram credentials neutralised, the real configured
DeepSeek Direct route (`deepseek-flash`), and the real Outlook mailbox read-only. The exact
08:57 context turn, 09:03 first email request and 09:07 retry were replayed; then the one approval
step was driven through the real Project Intelligence control. Every helper made 0 requests.

### Email retrieval and complete relevant coverage

- **09:03:** 100 messages scanned, **43 new ledger rows** (10 filed on G9, 33 unassociated, **0 on
  another project**), 46 project messages awaited analysis → **46 analysed, 0 remaining,
  0 failed**.
- **09:07:** the retry read the mailbox again (0 new) and analysed the remaining **39 → 39
  analysed, 0 remaining, 0 failed**.
- **Final G9 state:** **107 analysed, 0 pending, 0 failed.** The review's own
  `COVERAGE` line and the project-scoped database state agree.
- The two messages that could not be assigned to one project are reported as needing manual
  assignment; they are not silently attributed.

### G9 relevance

- **94 of 107** G9 communications carry a `G9b` / `G9/G11` / `Krones` / `JTV` / `Ölgerðin` /
  `niðurrif` marker.
- **10 newly associated** in this run include the `RE: G9 - Stál í millivegg` thread, the
  `G9 - Securitas … 12.11.2026` minutes, `RE: Prework - Niðurrif`, the JTV automatic reply and the
  DroneDeploy/Ölgerðin invitation.
- A participant token claimed by two projects is **ambiguous**; a real separate `G9b` project keeps
  its identity. No Menningarhús mail was attributed to G9, and no G9 mail to another project.

### Proposals and the one approval step

- **55 proposals raised** from the two reviews, **55 distinct** pending creations (27 at 09:03,
  plus 28 at 09:07). No distinct proposal was expired by the supersede rule.
- The chat wrote **0 project rows**. The model said so and named the one step:
  “Dashboard → Project Intelligence → Approve all updates for G9 - Ölgerðin”.
- The real control applied all 55 through the existing per-proposal path:
  **55 applied / 0 expired / 0 failed**, creating **44 tasks and 11 risks**, with **44 distinct
  task titles** (no duplicate). The created rows are read back from the database and their titles
  are matched to the reviewed proposals.
- **Other projects' registers did not change.**

### The real owner-facing answer (inspected, not inferred)

The 09:03 answer is **5,782 characters, `answerAuthoredBy: model`** (requested and reported
`deepseek-flash`, route `cloud`). It is a genuine synthesis, not a deterministic floor:

- states the coverage: “46 skilaboð bíðuðu greiningar, **46 greind, 0 eftir í biðröð, 0
  mistókust**”;
- states plainly “**Ekkert hefur verið skrifað í neinn verkefnaregister.** Þetta var greining
  eingöngu; 27 tillögur bíða samþykkis”;
- cites real sources with `[id:…]` (Krones openings, the G9/G9b service door, HEB280, Securitas
  smoke extraction, Ferill drawings, meeting 007);
- distinguishes fact from inference (“Þetta er tillaga forritsins um samsvörun, ekki sönnun þess að
  verkþátt vanti”);
- names the contradictions (who decides walls 3–4; undocumented cost impact; the unanswered
  column/emergency-shower question) and the unconfirmed items;
- lists the one approval step and the next actions, and reports the two messages awaiting
  assignment.

The 09:07 answer is **4,231 characters, `answerAuthoredBy: model`**, and restates the complete
coverage and the pending-state honestly after the second pass.

## Why the 3.79.50 data read 194→233, 0→46 and “2 pending”

These were real data effects of the earlier run, and they are explained rather than repeated:

- **Communications 194 → 233 (+39)** were **local ledger rows** from the mailbox read: 2 filed on
  G9 and 37 unassociated. None was a project-register write, and none was sent to the cloud unless
  a project-scoped read later found it by evidence. The 57 historical rows were preserved.
- **Proposals 0 → 46** were proposal rows raised by the analyses. **44 of them were distinct,
  legitimate actions**, but the old `supersedePrefix` dropped the proposed value for creations, so
  every `create_task`/`create_risk` proposal for the project superseded the previous one. Only the
  last **2** survived as “pending”. That was not duplicate suppression; it was silent loss of a
  change set. The 3.79.51 identity rule fixes it: **55 distinct proposals** survive in this run and
  the same title still dedupes.
- **The two pending proposals** in 3.79.50 were never applied; they awaited approval. In 3.79.51 the
  one approval step applies the whole reviewed set, and the result is read back.

## Data safety

- Production database byte-identical before and after:
  `4fc0638f7843aeda0875fd88f4f98f39dc71ab10ed1e6c5897fc58de3c8c2e8e`.
- The isolated copy: communications **194 → 237**, proposals **0 → 55**, tasks **100 → 144**,
  risks **15 → 26**; notes, RFIs, change orders, meeting minutes, documents and artifacts
  unchanged.
- All 57 historical communications still present by ID; **none reclassified** onto another project;
  **0** communications filed on another project; no other project's register changed.
- No installer was executed; no production launch, write, settings change, push or tag.

## Gates

- `npx tsc --noEmit` — **0 errors**.
- Full renderer unit suite — **9,845 passed / 25 skipped / 0 failed** (620 files; 603 passed,
  17 skipped).
- Focused: `emailProjectWorkflow` **17/17**, `communicationAnalysisCause` **5/5** (including the
  larger-budget truncation retry), `reviewNow` + `communicationIntelligence.e2e` **54/54**,
  association/progressive-search **66/66**, invariant/encoding/i18n guards green.
- Rust focused `commands::communications::tests` — **9 passed / 0 failed**.
- ESLint changed files — **0 errors** (standing `no-explicit-any` warnings only).
- `node scripts/version-consistency.cjs` — **OK: 3.79.51-rc.1**; `git diff --check` — clean.
- **Native live acceptance — 34/34** on the final binary, with the real Outlook and DeepSeek
  Direct route.

## Built artifact (not installed, not pushed)

- Version identity **3.79.51-rc.1** in `package.json`, `package-lock.json`, `Cargo.toml`,
  `Cargo.lock` and `tauri.conf.json`.
- `gunnars-notebook.exe` — **29,132,405 bytes**, SHA-256
  `0B529B948A018405488898564C64BAC58B8305C4F8F4DEACF03A86AA7CE784F9`.
- `Gunnars Notebook_3.79.51-rc.1_x64-setup.exe` — **44,474,759 bytes**, SHA-256
  `D67F74CBF65E4018E654BE434DD62B4620EF359DC3E6046B9B54B9D8B566A999`, unsigned.
  **Installer execution NOT RUN.**
- Installed production remains 3.79.49-rc.1. No commit, push, tag, install or production write was
  performed.

## What is not claimed

- This is a builder acceptance on an isolated copy, not an independent review or a production
  certification.
- Model content remains variable: the mailbox-review turn is made safe by withholding writes, not
  by making the model infallible.
- The 33 unassociated new messages are not G9 evidence; 2 messages could not be assigned to one
  project and need a manual decision. They are reported, not guessed.
- Not live-tested: OpenRouter's `deepseek/deepseek-v4.1-flash-1017` snapshot, Gemini Direct,
  explicit Local, Telegram, or install/upgrade.
