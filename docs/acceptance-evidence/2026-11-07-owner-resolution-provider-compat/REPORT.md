# ONE ATLAS — grounded task-owner provenance and provider compatibility (2026-11-07)

**Status: Stage B/C builder verification after an adversarial review. All five review findings
were corrected and every regression was mutation-proven (§6b), then the owner behaviour was
exercised end-to-end on the real configured provider (§5b: 37/37). Committed locally in the
grounded-owner closeout. Installed production remains `3.79.40-rc.1`, schema 45.**

Baseline: branch `feat/atlas-b2-project-intelligence`; Stage A commit
`be4f33eb2ed6e9cc7576ea7510ede9465ed84f4f` (tree
`2180345437153c732c33f462ce352d2b57ecae82`). Both prior stashes and all unrelated dirty/untracked
work are preserved.

---

## 1. Owner-resolution inventory (reused, not rebuilt)

| Capability | Where it already lived | Reused how |
|---|---|---|
| Canonical owner field | `tasks.assignee` (free text) | Unchanged. No owner foreign key, no personnel table, no schema migration. |
| Who the user named | `atlasRuntime/taskRequestedFields.ts` (`readRequestedTaskFields`) | Imported for the `explicit` class and for conflict detection. |
| Who a person IS | `assistant/identity.ts` (`resolvePersonIdentity`) | Imported for known-contact / ambiguity / project-link facts. |
| Owner ambiguity | `taskBatch.ts` (`ambiguousOwner`) | Unchanged; still blocks an ambiguous owner at review/apply. |
| Team rollup | `teamRollup.ts` | Unchanged; still name-matches `assignee` to contacts. |
| Meeting action owners | `meetingMinutesTaskExtraction.ts` | Unchanged; the meeting-proposal path is separate and unaffected. |
| Reviewed-plan persistence | `propose_canonical_records` → `apply_workflow_proposals` → `task_create_batch` | Unchanged. Owner values come only from the reviewed payload. |

There was **no** source-grounded responsibility service, and none was created. `project_contacts`
is an identity/address-book record (name, company, email, phone, role, notes, project links,
internal flag); it says nothing about who is responsible for a particular task.

## 2. Implementation (small extension, no new subsystem)

- `src/renderer/lib/atlasRuntime/ownerProvenance.ts` (new, pure):
  - `assessProposedOwner()` → `explicit | suggested | unassigned`, plus known-contact /
    project-link / ambiguity / conflict facts and an app-authored note. `explicit` additionally
    requires that the owner clause clearly names THIS task.
  - `detectOwnerRequirement()` → whether the user asked for owners on the tasks (EN + IS).
  - `contactFactsFromRows()` → parses the real `contact:list` shape, including the `projects` JSON
    string.
- `src/renderer/lib/atlasRuntime/taskRequestedFields.ts` gained `readOwnerAssignments()`, which
  reads every responsibility span per clause without changing the first-span behaviour of
  `readRequestedTaskFields` used by `create_task`.
- `toolExecutor.propose_canonical_records` derives the authoritative instruction half with
  `splitInstructionAndContent`, clears all model-supplied provenance keys, reads contacts ONCE,
  annotates each reviewed item, and renders provenance in the plan card. A failed contact read is
  recorded as unavailable, never as "not a contact".
- `taskBatch.planProposalTaskApply` strips the provenance fields before the task batch, so only the
  reviewed `assignee` can persist. No schema change.

**What is deliberately NOT implemented:** a "source-supported" responsibility classifier. Proving
that a document or a project record assigns DUTY to a person requires a structured responsibility
record (or verified evidence entailment), which this app does not have. Contact membership is
explicitly not evidence of duty. A non-explicit owner is therefore a suggestion the user confirms
by approving the plan.

## 3. Owner behaviour matrix

| Case | Result |
|---|---|
| Owner explicitly named by the user in the clause describing this task | `explicit` — "owner Anna Jónsdóttir (from your request)" |
| Several task-specific owners in one request | each `explicit` only for its own clause; a name in another task's clause stays suggested |
| Name present in the message but not attached to the task | `suggested` — "appears in your request but is not clearly attached to this task" |
| Name inside a pasted email/document body | `suggested` (the instruction/content boundary excludes data) |
| Model supplies `ownerProvenance`/`ownerRequired`/ambiguity flags | cleared and recomputed; the model cannot claim "explicit" or "you asked for owners" |
| User names a first name, contact has the full name | `explicit` (token match, accents preserved) |
| One unique plausible contact, user named nobody | `suggested — confirm (known project contact)` (or "known contact" when project links are absent) |
| Contact linked only to another project | `suggested — known contact, but not linked to this project` |
| No owner information | `unassigned` — "owner not specified"; never filled from contacts |
| Owner named in a document but not assigned | `suggested`; the app does not treat presence in a document/contact list as duty |
| Two contacts with the same name | `suggested — matches more than one contact`; the existing `ambiguousOwner` rule blocks that item |
| User named a different person than the plan proposes | `suggested` + conflict note naming the user's person |
| Contact read fails | `suggested — confirm (the contact list could not be read)` (never "not a contact") |
| User demands an owner for every task | highlighted in the plan; a missing owner is not invented and is not blocked by default |
| Approved plan | Only the reviewed `assignee` persists, verbatim; provenance metadata is stripped |

## 4. Provider compatibility

| Route | How a plan can arrive | Deterministic evidence | Live |
|---|---|---|---|
| DeepSeek Direct (`deepseek-flash`) | native tool call, a textual action block, or one `atlas-plan-json` block | request body pins `tool_choice: 'required'`, `thinking: {type:'disabled'}`, 2,400 visible tokens, no reasoning reserve | **LIVE 28/28** |
| OpenRouter | native/textual/structured → same handler | request body pins the same forced choice and omits `reasoning` when disabled | not configured live |
| Gemini Direct | textual (native capability `unknown`) → same fence parser | capability + parser fixture | live key not used |
| Explicit Local | textual follow-up → same fence parser; no cloud reroute | source-pinned ordering assertion | not run: llama-server was not running |

All three reply shapes converge on `propose_canonical_records`; the structured route creates
nothing and remains subject to the existing review, grant, lifecycle, batch and read-back paths.

## 5. Live versus fixture — clearly separated

- **REAL (DeepSeek Direct, rebuilt binary):** 7 provider requests, 94,948 input / 2,833 output
  tokens, ~$0.00866 (ledger). First turn proposed 3 grounded tasks, 0 canonical writes; ONE
  approval created exactly 3 (`Created 3 tasks.`); replay created nothing; an explicit
  `dependsOn: [1]` plan persisted to the real task id; a fresh conversation named
  `requirements.md`; consent denial dispatched nothing; production data/profile byte-identical.
  The model omitted owners on all three tasks; the app classified them `unassigned` and invented
  no name.
- **FIXTURE (deterministic):** native batch/structured harness **93/93** (owner-provenance checks
  added); provider request/response contract tests; the owner behaviour matrix.
- **NOT CONTACTED:** OpenRouter and Gemini Direct. Their adapters were exercised only with
  deterministic request/response fixtures.

## 5b. Final live owner-provenance acceptance (2026-11-07) — 37/37

The earlier live run did not exercise owners (the model omitted them). A focused four-case live
run on the same real route and isolated build then proved the whole owner contract:

| Case | What the model produced | App result |
|---|---|---|
| Exact owners on two named tasks | `Steypa` → Anna Jónsdóttir, `Málun` → Jón Jónsson | both `explicit` — "from your request"; 0 writes before approval; one approval created exactly 2 with the reviewed assignees verbatim; replay wrote nothing |
| Owner inside a pasted email (`Ábyrgð: Anna Jónsdóttir`) | 4 plan items, Anna proposed for each | all `suggested`; never `explicit`; no "from your request" claim; 0 writes |
| No owner supplied | 2 plan items, no assignee | both `unassigned` — "owner not specified"; nothing invented; 0 writes |
| Ambiguous contacts (`Jón Jónsson` + `Jón Jónsson eldri`) | owner Jón Jónsson | `suggested` + "matches more than one contact"; ⚠ on the plan; approval refused the item and named both contacts; 0 writes |
| Duplicate identical contact rows (`Anna Jónsdóttir` twice) | owner Anna Jónsdóttir | not a false ambiguity; `explicit`; one task created with exactly the reviewed assignee |

11 provider requests, 161,099 input / 6,102 output tokens, ~$0.01499 (ledger). Production data and
profile byte-identical. Harness: `.e2e-tauri/one-atlas-owner-provenance-live.mjs`; accepted run:
`docs/acceptance-evidence/2026-11-07-grounded-owner-live/owner-live-2026-11-08T00-07-28-865Z.json`;
report: `docs/acceptance-evidence/2026-11-07-grounded-owner-live/REPORT.md`.

Binary: unbundled release, 28,720,007 bytes, SHA-256
`487AE3D71DA91CB37DCD3A354323785F74EAA39F7494EF6589E069BE814F37BF`, version `3.79.40-rc.1`.
Live report: `docs/acceptance-evidence/2026-11-07-structured-planning-live/structured-live-2026-11-07T23-44-30-938Z.json`.
Native report: `docs/acceptance-evidence/2026-11-06-one-atlas-batch-task-planning/native-batch-task-planning.json`.

## 6. Gates

- `npx tsc --noEmit` — 0 errors.
- Focused suites — **574 passed across 19 files** (owner provenance 18, provider compatibility 8,
  structured intake 21, grounding 5, taskBatch 21, continuity/persistence 9, workflow 59,
  follow-up obligation 13, hybrid protocol 38, claim check 120, cloud consent 23, source encoding 4,
  plus atlas runtime/capability, sandbox, tool invariant, one-assistant, loop invariants and
  register targeting).
- Full renderer — **9,508 passed / 1 pre-existing unrelated U+000C failure / 25 skipped**. The
  failure is `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md:122:52`
  (untracked historical evidence), not this increment.
- Rust — task persistence **23/23** (unchanged by Stage B/C; recompiled by the rebuild).
- Native smoke — PASS on the rebuilt binary.
- Native structured batch/plan harness — **93/93** on the rebuilt binary.
- Live DeepSeek Direct structured acceptance — **28/28** on the rebuilt binary.
- Changed-file ESLint — 0 errors.
- Source encoding — valid UTF-8.
- Version identity — consistent `3.79.40-rc.1`.
- Production data/profile — byte-identical before and after the live run.

## 6b. Independent review corrections (all five fixed; every regression mutation-proven)

An adversarial review of the uncommitted increment found five issues. Every correction is covered
by a regression that was run against a temporarily re-introduced pre-fix shape and **failed**, then
passed after restoration:

| # | Finding | Correction | Mutation proof (pre-fix failure) |
|---|---|---|---|
| 1 | Model-supplied `ownerProvenance`/`ownerNote`/`ownerRequired`/ambiguity/conflict flags survived, so a model could claim the user asked for owners | `OWNER_PROVENANCE_PAYLOAD_KEYS` is cleared before the app recomputes the whole state; the list is shared by annotation and batch apply | Remove the clear loop → spoof regression fails (`expected true to be undefined`) |
| 2 | Provenance/owner-requirement used the full typed message, so a pasted `Ábyrgð:` line became “from your request” | `splitInstructionAndContent` — only the reliable instruction half may support `explicit` / “you asked for owners” | Use the full message → pasted regression fails (says `explicit`, not suggested) |
| 3 | Only the FIRST owner span was read, so a second explicitly named owner became a false conflict | `readOwnerAssignments` reads every clause; a clause must name THIS task (full title or distinctive words); names elsewhere are suggested | Return only the first clause → multi-owner regression fails (Jón not explicit) |
| 4 | The stripping assertions were vacuous (batch args are already whitelisted) | Assert directly on `planProposalTaskApply(...).rawTasks`; keep the batch-arg assertion for the reviewed `assignee` | Remove the strip → new assertion fails (`to not have property "ownerProvenance"`) |
| 5 | The assessor used an identity-based ambiguity rule while enforcement used `ambiguousOwner`, so display and write could disagree | The caller passes the ENFORCED `ambiguousOwner` decision; the module has no second ambiguity algorithm. Duplicate identical contact records are a display fact, not a refusal | Remove the enforced-ambiguity branch → regression fails (no “more than one contact” note) |

The acceptance criterion is enforced: `explicit` requires the reliable user instruction to clearly
associate that person with the relevant task. Everything else is `suggested`, `ambiguous` or
`unassigned`. The reviewed `assignee` value is unchanged by provenance, and provenance metadata
cannot authorise or influence a canonical write (it is stripped before the batch and is not part of
the IPC whitelist).

## 7. Limitations

- **No verified source-supported owner class.** A non-explicit owner is a suggestion the user
  confirms; contact membership is not proof of responsibility.
- Explicit association is deliberately conservative: a task title must appear in the owner clause
  (full title, two distinctive words, or the single distinctive word of a short title). A model
  paraphrase of the title, or an owner sentence that names no task, stays `suggested`.
- `assignee` remains free text; accent-insensitive matching is deliberately not used; an ambiguous
  name blocks the affected item.
- OpenRouter and Gemini are fixture-only in this increment; Explicit Local is source-pinned only
  because llama-server was not running.
- Deterministic fixtures prove contracts, not model quality.
- The accepted live run (§5b) exercised `explicit`, `suggested`, `unassigned`, ambiguous and
  duplicate-record owners end to end. The provider remains variable: an earlier run omitted owners
  it was given, and Case 2 over-generated a four-item plan from one email. Those are model-quality
  observations; the app classified them truthfully and wrote nothing before approval.
- The increment is committed locally in the grounded-owner closeout; nothing was installed, pushed
  or tagged.

## 8. Verdicts

- **Stage A — `STRUCTURED PLANNING CLOSED`** (committed `be4f33e`).
- **Owner resolution — `GROUNDED OWNER PROVENANCE ACCEPTED`** (explicit/suggested/unassigned,
  ambiguity and duplicate records live-proven 37/37; no verified source-supported responsibility
  class).
- **Provider compatibility — `MULTI-PROVIDER STRUCTURED PLANNING PARTIAL`** (DeepSeek Direct live
  and owner-accepted; OpenRouter/Gemini/local deterministic or source-pinned only).
