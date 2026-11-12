# ONE ATLAS — email → project workflow

**Status:** implemented in **3.79.51-rc.1**; the 3.79.50 retrieval/scoping fixes are preserved and
this release completes the review, relevance, approval and reporting gates. Builder-accepted on an
isolated copy of the real G9 data with the real configured DeepSeek Direct route and the real
Outlook mailbox (read-only). **Not installed and not independently reviewed.**
Acceptance: [`docs/acceptance-evidence/2026-11-12-email-project-workflow/REPORT.md`](acceptance-evidence/2026-11-12-email-project-workflow/REPORT.md).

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
  → ONE approval step: Project Intelligence → “Approve all … for <project>”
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
- **No auto-apply.** Findings become `atlas_action_proposals`; a human applies them with the one
  Project Intelligence approval step. `apply_workflow_proposals` is for a task proposal set created
  by `propose_canonical_records`, not for communications proposals. The model is told this in the
  tool description and the mailbox-review prompt.
- **Reads are not the answer.** A successful read is not appended to the owner-facing body; the
  full result stays in `toolCalls[].resultContent`. A refused/failed read is surfaced.
- **The answer has a floor.** The follow-up answer budget is 4,096 tokens. The final answer step
  uses the tool-free Atlas identity. If the model produces no usable prose, the application
  appends the review's bounded key findings and exact pending proposals — never a raw dump.
- **Coverage is stated.** A paged read that stops short says so; the review reports the analysed
  count and the remaining queue. “Not full coverage” is a valid, honest outcome.

## Known limits

- A project review analyses at most **200 messages per request** (four bounded batches of 50). A
  larger project backlog is reported honestly and the next review resumes from the same durable
  queue. Nothing is skipped; the per-request ceiling is work, not coverage.
- The review raises one proposal per validated action finding. The **duplicate guard at apply time**
  refuses a task/risk the project already records, and the batch reports it as “already recorded”;
  near-duplicates with different wording are model content and are shown for the human decision.
  There is deliberately no fuzzy title matching.
- Model behaviour remains variable. The mailbox-review turn now withholds every write tool and the
  prompt names the proposal path; a model that still emits an unauthorised write is refused by the
  envelope. A deterministic floor is appended only when the model produces no usable prose, and
  `answerAuthoredBy` records that fact so it cannot be counted as model completion.
- Not live-tested in this release: OpenRouter's `deepseek/deepseek-v4.1-flash-1017` snapshot, Gemini
  Direct, explicit Local, Telegram, or install/upgrade. The installer was built and **not executed**.
