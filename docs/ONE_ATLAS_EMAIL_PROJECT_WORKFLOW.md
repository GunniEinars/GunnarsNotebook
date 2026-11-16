# ONE ATLAS — email → project workflow

**Status:** implemented in **3.79.52-rc.1**; the 3.79.50 retrieval/scoping fixes and the 3.79.51
complete-review fixes are preserved. 3.79.52 adds thread-aware analysis and a reviewed,
selective proposal workflow. Builder-accepted on an isolated copy of the real G9 data with the real
configured DeepSeek Direct route and the real Outlook mailbox (read-only). **Installed for real
owner UAT on 2026-11-12; not independently reviewed.** The same workflow was re-verified **34/34**
on the **3.79.53-rc.1** candidate (which adds the Outlook session gate); that candidate is **not
installed**, so the installed 3.79.52 still lacks the gate. Candidate acceptance:
[`docs/acceptance-evidence/2026-11-16-outlook-gate/REPORT.md`](acceptance-evidence/2026-11-16-outlook-gate/REPORT.md).
Acceptance: [`docs/acceptance-evidence/2026-11-12-email-project-workflow/REPORT.md`](acceptance-evidence/2026-11-12-email-project-workflow/REPORT.md)
(3.79.51 workflow), [`REPORT-3.79.52.md`](acceptance-evidence/2026-11-12-email-project-workflow/REPORT-3.79.52.md)
(this review), and [`proposal-audit-55.json`](acceptance-evidence/2026-11-12-email-project-workflow/proposal-audit-55.json)
(the per-proposal audit).

## The user outcome

“Look at the last three weeks of email for this project, combine it with what you already know, and
update the project.” The application must:

1. read the mailbox for **that project** (or say truthfully that it could not);
2. never send another project's correspondence to the cloud;
3. reconcile the mail against tasks, RFIs, risks, meetings, deliverables, open loops and the
   project's Notebook documents;
4. produce one synthesis with findings, coverage, uncertainties and `[id:…]` sources;
5. raise a concrete update plan, apply only authorised ordinary changes, and never claim a write
   that did not happen;
6. keep the detailed tool output in collapsed diagnostics, not in the owner's answer.

## Data flow

```
Outlook (local, read-only)
  → project text matcher / association engine (local)
  → communications ledger (exactly-once on provider + externalId)
  → scoped analysis queue (project_id)
  → bounded cloud analysis batches (project-bound consent; up to 4 × 50)
  → validated findings → distinct pending proposals + key findings
  → ONE chat synthesis (the model; proposal-only turn)
  → REVIEWED approval: Project Intelligence → per-proposal or group
    Approve / Reject / Defer (never an unreviewed bulk apply)
  → the existing per-proposal revalidation → claim → ONE executor → wasApplied / read-back
```

The cloud never receives the mailbox; it receives only the **prepared project analysis packet**.
`fetch_inbox` and `search_communications` filter the provider messages locally before returning
anything, so a project-scoped request cannot carry another project's mail into the turn.

A project review is **resumable, not truncated**: the pipeline analyses at most 50 per batch, and
`review_communications` repeats it while the project queue keeps making progress (at most four
batches / 200 messages in one request). The remaining count comes from the **project-scoped** queue
after the last batch, so “24 of 47 analysed, 24 remain” can no longer describe another project's
backlog. A larger backlog is reported and the next review continues from the same durable queue;
duplicates are prevented by `(provider, externalId)` and the proposal dedupe key, not by deleting
anything.

## Tool contracts

| Tool | Scope | Contract |
|---|---|---|
| `fetch_inbox` | project read | optional `projectId`; the provider read is local; only messages the canonical matcher places on the project are returned/stored; a strong match (number/name/code variant/participant/abbreviation) is filed with evidence, a token-only match stays unresolved |
| `review_communications` | project read | optional `projectId` and `windowDays`; associates only in-scope unresolved rows, drains that project’s pending queue in bounded batches (≤200 per request), binds each cloud batch to that project, reports coverage, exactly-once proposals and key findings; metadata carries `analyzed`, `relevantPending`, `remaining`, `analysisFailed`, `proposalsCreated`, `deferred` |
| `search_communications` | project read | a resolved project’s number/code/name words **and participant tokens** are provider criteria; ledger rows are searched by the same terms; project-scoped results are filtered locally; another project’s row is excluded |
| `list_communications` | project read | exact project rows plus existing unresolved messages that name the project, labelled “association pending” |
| `communication_pending_analysis` | Rust | optional `project_id`, applied before the LIMIT |

`fetch_inbox` and `review_communications` moved from **PORTFOLIO** to **PROJECT** in
`atlasRuntime/toolScope.ts`. A one-project cloud grant now authorizes them, and the executor binds
`projectId`. They still do not write project registers; their writes are the local ledger and the
pending proposals.

## Invariants

- **The mailbox is local; the cloud gets evidence.** Provider messages are read through the existing
  Outlook COM reader. Project filtering happens before any message is returned or ingested for the
  turn. A foreign-project row is never included.
- **One Outlook session at a time; the reader never launches Outlook.** `fetch_inbox`,
  `check_calendar` and attachment reads go through `commands/outlook_session.rs`: a process-wide
  gate serializes them, a timeout kills only the helper it started, and a timeout arms a 60-second
  cool-down. All three scripts require an already-running classic Outlook, refuse while it is
  opening or showing a data-file dialog, and never start it. This prevents a wedged Outlook from
  producing one "exhausted all shared resources" dialog per parallel read. The read-only, paging
  and project-scoping contracts are unchanged.
- **Project identity comes from the project row.** `projectCodeToken()` treats the leading code in
  the project's own name (`G9` in `G9 - Ölgerðin`) as a whole-word, name-strength identifier.
  `G9/G11` normalises to two words and matches. A **scope suffix** `G9b`/`G9a` is the same project
  only when no other project owns that longer code; a real `G9b` project keeps its identity. The
  token floor rule remains for ordinary words.
- **A project's own participants are evidence.** The matcher may identify the project by a
  distinctive client/consultant/supplier token derived from the project's **own** canonical contacts
  and observed correspondence (`Krones`, `JTV`, `Ölgerðin`). It is not a global vendor list, the
  token must be a whole word, and if two projects claim it the result is **ambiguous**, never a
  coin-flip. **A person's name is never a participant token** — the live 3.79.51 run showed that a
  Menningarhús contact called Gunnar made G9 mail ambiguous. Only company names, email-domain labels
  and a conservative generic-word stop list are used; the sender's own domain can also resolve a
  participant.
- **A mailbox review is a proposal-only turn.** `classifyTurn` marks “look at my email / last three
  weeks / mailbox” as `mailboxReview`. The tool subset withholds every canonical write and the
  write envelope refuses one even if a grant existed; the model is instructed to use
  `review_communications` and report the pending proposals. This is why the live `create_rfi`
  attempts stop: the model is never offered the tool, and the executor's refusal remains the
  backstop. It is not `noWrite` — the user did ask for the project to be updated, so a fabricated
  “I updated it” is still corrected.
- **Distinct proposals coexist.** A creation's proposal identity is the project **plus its proposed
  value (title)**; two different proposed tasks/risks are two decisions, not a newer value of one.
  Only an UPDATE of the same target row+field supersedes across values. The same title still
  dedupes. This is what prevents a 40-item change set collapsing to the last two findings.
- **One approval step.** Project Intelligence groups pending proposals by project and offers one
  “Approve all N for <project>” action. It calls the same `approveAndApplyProposal` per proposal:
  revalidation → claim → ONE executor → `wasApplied` → read-back. A record the register already
  holds is reported as “already recorded”, never duplicated. Nothing is auto-applied by the chat.
- **A truncated analysis is a budget failure, not a dead message.** The normal
  analysis budget is 900 output tokens; a live meeting-minutes summary can exceed it. A reply cut
  off at the limit is retried ONCE with a 2,400-token budget and a compact JSON instruction. A
  message already marked `failed` for the truncation cause is re-queued by an explicit project
  review (bounded at 20) so the improved budget can finish it. A still-truncated reply stays
  queued/retryable and is reported — never accepted as a partial object.
- **Coverage is machine-readable.** The review result carries
  `COVERAGE — analysed=N; remaining=R; failed=F; notAuthorized=A; deferred=D; lifecycleDeferred=L; queueBefore=B; rearmedTruncation=T`.
  The acceptance and the model both read that line, so a partial run cannot be shown as complete.
- **Answer authorship is recorded.** Response metadata `answerAuthoredBy` is `model`, `mixed` or
  `application`, computed from the structural answer segments. An acceptance run must not count an
  application-authored floor as proof that the model completed the workflow.
- **Unassigned is not unrelated.** Existing `project_id = NULL` rows are discoverable when their
  text names the project, but they are labelled “association pending” and are not automatically
  assigned. Association requires evidence from the canonical engine.
- **Analysis is project-scoped.** The queue query filters by `project_id` before the limit; the
  cloud packet is built from that project's rows; the consent request binds the project. A
  Portfolio review remains available when no project is in scope.
- **No auto-apply.** Findings become `atlas_action_proposals`; a human reviews and applies them in
  Project Intelligence. `apply_workflow_proposals` is for a task proposal set created by
  `propose_canonical_records`, not for communications proposals. The model is told this in the tool
  description and the mailbox-review prompt.
- **Reads are not the answer.** A successful read is not appended to the owner-facing body; the
  full result stays in `toolCalls[].resultContent`. A refused/failed read is surfaced.
- **The answer has a floor.** The follow-up answer budget is 4,096 tokens. The final answer step
  uses the tool-free Atlas identity. If the model produces no usable prose, the application
  appends the review's bounded key findings and exact pending proposals — never a raw dump.
- **Coverage is stated.** A paged read that stops short says so; the review reports the analysed
  count and the remaining queue. “Not full coverage” is a valid, honest outcome.

## The 55-proposal audit and selective review (3.79.52)

The 3.79.51 acceptance applied **55** proposals in one reviewed project set. A per-proposal audit
against the source emails, the project's existing open rows and each thread's later replies found:

- **34 genuinely distinct, justified actions** (27 ready as proposed; 7 flagged for a re-title,
  re-date, standing-instruction or weak-support review);
- **21 removed**: 2 duplicates of an existing open task, 7 paraphrases of another proposal, 4
  stale questions already answered by a later reply, 2 completed/superseded design-meeting steps,
  1 superseded risk, 2 past-dated or duplicate meeting items, 2 non-actions or satisfied requests,
  and 1 other stale duplicate. Every decision, its source message and its reason is in
  [`proposal-audit-55.json`](acceptance-evidence/2026-11-12-email-project-workflow/proposal-audit-55.json).

The review surface now supports the decision the audit required:

- **Per proposal:** Approve, **Defer**, Reject, Open source. Deferral is durable (`deferred`), applies
  nothing and is reversible with **Restore**; rejection is final.
- **Per project group:** Approve all, **Defer all** and **Reject all** (confirmed). “Approve all” is
  never the only practical action; the model is told not to recommend it for an unreviewed set.
- **Review evidence:** source sender/date, the verbatim evidence, the live current value against the
  proposed value, a **possible existing record**, a **similar pending proposal** and **the newest
  later reply in the thread** (which may already answer the source).
- **The application decides nothing semantically.** The hints are deterministic lexical/thread
  signals, not suppression; a distinct creation is never silently expired (the 3.79.50 failure).
- **Thread-aware analysis.** Analysis now sees up to four sibling messages labelled `earlier`/`later`
  and is told that a later reply which answers or corrects the source supersedes it, so no action is
  raised from it. `ANALYSIS_VERSION` is `lci-3`, so an older conclusion is re-derived rather than
  trusted.
- **Native proof:** `.e2e-tauri/one-atlas-proposal-review.mjs` **42/42** on the built binary against
  the audited 55: 55 cards, hints, confirm on group reject, defer/restore, 21 rejected with no write,
  34 applied through the ONE executor, 34 rows read back, no other project changed and production
  byte-identical. The live 3.79.52 workflow run is **34/34** and produced **46** proposals (33
  tasks + 13 risks) from the complete 144-message G9 review; that set is preserved for owner review
  and is not claimed as individually audited. The model answer was 7,889 characters, model-authored,
  and said 12 of the 46 were shown in the answer and the rest must be reviewed in Project Intelligence.

## Known limits

- A project review analyses at most **200 messages per request** (four bounded batches of 50). A
  larger project backlog is reported honestly and the next review resumes from the same durable
  queue. Nothing is skipped; the per-request ceiling is work, not coverage.
- The review raises one proposal per validated action finding. The **duplicate guard at apply time**
  refuses a task/risk the project already records, and the batch reports it as “already recorded”.
  Near-duplicates with different wording are model content; the review shows a **conservative lexical
  hint** (possible existing record or similar pending proposal) and a **later-thread-reply** hint, but
  it never suppresses a distinct creation. The human decides. The lexical hint deliberately does not
  claim to find every paraphrase — the 3.79.51 audit’s P01/P02 were found by reading the existing
  task, not by string matching.
- Model behaviour remains variable. The mailbox-review turn now withholds every write tool and the
  prompt names the proposal path; a model that still emits an unauthorised write is refused by the
  envelope. A deterministic floor is appended only when the model produces no usable prose, and
  `answerAuthoredBy` records that fact so it cannot be counted as model completion.
- Not live-tested in this release: OpenRouter's `deepseek/deepseek-v4.1-flash-1017` snapshot, Gemini
  Direct, explicit Local, Telegram, or install/upgrade. The installer was built and **not executed**.
