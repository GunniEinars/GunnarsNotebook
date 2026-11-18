---
paths:
  - "src/renderer/lib/communications/**"
  - "src/renderer/lib/assistant/**"
  - "src/renderer/lib/inboxWatcher.ts"
  - "src/renderer/lib/calendarWatcher.ts"
  - "src/renderer/lib/calendarSense.ts"
  - "src/renderer/lib/assistantSituation.ts"
  - "src/renderer/lib/projectTextMatch.ts"
  - "src/renderer/components/ai/AtlasSourceLinks.tsx"
  - "scripts/outlook_*.ps1"
  - "src-tauri/src/commands/outlook_session.rs"
  - "src-tauri/src/commands/communications.rs"
  - "src-tauri/src/commands/assistant_memory.rs"
---

# Communications and Outlook

Path-scoped rules. Claude Code loads this automatically for matching files; other agents: AGENTS.md lists this file, read it before changing this area. The incident history behind each rule is in docs/history/agent-instructions-2026-11-17/ (search the section title in the origin tag).

## Key files

| File | Purpose |
|---|---|
| `scripts/outlook_inbox.ps1`, `outlook_calendar.ps1`, `outlook_attachment.ps1` | Inbound senses: classic Outlook COM, read-only, paged; `-FixturePath` is the test seam |
| `src-tauri/src/commands/outlook_session.rs` | The ONE entry point for Outlook reads (`outlook_fetch_inbox`/`outlook_fetch_calendar` in `system.rs`, `outlook_read_attachment` in `attachment.rs`) |
| `src/renderer/lib/inboxWatcher.ts`, `calendarWatcher.ts`, `projectTextMatch.ts` | Opt-in watchers; the shared text-to-project engine |
| `src/renderer/lib/communications/` | Evidence pipeline; `assistant/` is the memory layer (`progressiveSearch.ts` = the ONE provider-backed mailbox search) |
| `src/renderer/lib/calendarSense.ts`, `assistantSituation.ts` | Chat calendar sense; assistant-state block for the prompt's volatile tail |
| `src/renderer/components/ai/AtlasSourceLinks.tsx` | Chat to source (`CommunicationDetailDialog`) |
| `docs/ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md` | The email-to-project contract |
| `.e2e-tauri/atlas-acceptance-mailbox.mjs` | Real-mailbox acceptance; request from `GNN_ACCEPT_*` env vars |

## Rules

### Outlook readers and the session gate
- Classic Outlook only (new Outlook `olk.exe` has no COM); Graph/OAuth not implemented. Strictly read-only: never send, reply, move, delete or mark read. Resolve PowerShell by ABSOLUTE path; embed scripts with `include_str!`; format filter dates with `InvariantCulture`. (§ Atlas has one inbound sense)
- `Restrict()` is a coarse pre-filter, never ground truth (over-returns for mail and calendar, verified live). Mail: newest-first, stop at the first item past the cutoff. Calendar: re-check each item's own `Start`; set `IncludeRecurrences = $true` and `Sort('[Start]')` BEFORE anything else; skip Private/Confidential meetings inside the script before they use a page slot.
- `outlook_session.rs` is the ONE entry point: one COM read at a time process-wide (a second caller waits). 90 s timeout KILLS only the child it spawned and removes the staged script on every exit path; never reintroduce `recv_timeout` + `wait_with_output`. A timeout arms a 60 s cool-down. Readers never start Outlook (`GetActiveObject`; `New-Object` only after the running check); closed Outlook returns `ok:false` / `outlook_unavailable`; `MainWindowTitle` containing `Outlook Data File` or starting `Opening - ` is refused before COM. Guards `outlookSessionSafety.test.ts`, Rust `outlook_session::tests`. (§ One Outlook session at a time)
- Flags `-IncludeSubfolders`, `-IncludeArchive` (top-level "Archive"; Deleted/Junk unreachable); `-SearchText`/`-FromText`/`-SubjectText` require every whitespace-separated word, ordinal case-insensitive.

### Paging and the sync cursor
- Total order: mail `(ReceivedTime desc, EntryID desc)`, calendar `(Start asc, EntryID asc, OriginalStart asc)`; buffer each equal-timestamp run whole; merge per-folder buffers into ONE order (`outlookReader.test.ts`).
- Readers report `truncated` / `incomplete` (`MaxScan`) / `complete`, computed AFTER enrichment; the client never guesses past them; a cap is never silent.
- `lastInboxSyncAt` is a coverage boundary, not a clock: advance only on `complete: true`, only to the window's fixed upper bound (never `Date.now()`); windows overlap by `CURSOR_OVERLAP_MS` (5 min); only the `sync.ts` state machine writes it (`communicationCatchUp.test.ts`, `communicationSync.test.ts`).
- The per-cycle ceiling DEFERS, never truncates: `MAX_CATCHUP_BATCHES_PER_CYCLE` 4 / `MAX_CATCHUP_RECORDS_PER_CYCLE` 240, then durable `catch_up_incomplete` with reason, resume next cycle; failures and stalls take the same path; `lastCatchUpIncomplete` reaches the in-app log. No lookback horizon (floor = safe cursor minus overlap); only a first-ever sync reads a bounded recent window. The calendar pages its whole window per poll. (§ The reader cap could skip mail)

### Watchers and matching
- Watchers are opt-in, default OFF (`inboxWatchEnabled`/`inboxWatchMinutes`, `calendarWatchEnabled`/`calendarWatchMinutes`). The inbox watcher never files mail; it matches, queues a reactive trigger, the planning cycle chooses. Seen mail tracked by EntryID.
- Matching is deterministic (no model call) in `projectTextMatch.ts`; never copy it into a watcher. `MATCH_TIER_ORDER`: number, name, participant, abbreviation, contact, token. The abbreviation rule reads FROM the message; `norm()` strips commas; fold the Icelandic definite article (`húsið` to `hús`). Test with real subject shapes (`inboxWatcher.test.ts`).
- `MATCH_BODY_CHARS` 1600; the planning prompt gets 1000 body chars. Extract `#134`-style refs with `extractTicketRefs()`/`dedupeTicketRefs()`, never via the model; suppress all-already-logged digests, flag new ones `NEW:`.
- A project's leading code (`G9` in `G9 - Ölgerðin`) is a whole-word name-strength identifier via `projectCodeToken()` (`G9/G11` matches). A 1-2 letter suffix (`G9b`) is a scope variant and DOES match the `G9` project, unless a real project owns `G9b` as its own code, which keeps its identity (`projectTextMatch.ts` tier 2c). Participants (project contacts, observed correspondence, sender domain) are evidence; a PERSON'S NAME is never a token; a participant claimed by two projects is ambiguous.
- Calendar dedup is `events.outlook_entry_id` (v30), checked before the planner sees a meeting; the prompt hands the exact entry id. `create_event` stays out of `APPROVAL_REQUIRED_TOOLS` (dedup key + `repeatGuard` 72 h). No reschedule detection.
- `observationLayer` reads `entity_links` back as labelled edges (`RFI-007 --affects--> task "..."`); `entity_link_list` matches both directions; re-asserting an edge is `INSERT OR IGNORE`. Tools `link_entities`, `list_links`.

### Chat senses and the shared ledger
- Every provider read (chat `fetch_inbox`, `check_calendar`, `review_communications`, watchers) enters the SAME `communications` ledger via `runInboxSync`/`runCalendarSync`: one row, one analysis, one proposal.
- `check_calendar` resolves windows in TypeScript (`resolveCalendarWindow`; `window_start_ms`/`window_end_ms`); the model never computes a date or count. `sync_calendar` previews by default; `preview: false` only after user confirmation, creates exactly the missing project-matched meetings, re-checks identity before each write, reads back. A meeting two live projects can claim is ambiguous: reported, never created. Preview/nothing-created returns `notApplied`.
- `review_communications` reports the cap from the queue ("5 analysed; 7 remain"), never as full coverage. In Local mode `analyzePending` leaves the queue untouched (no `analysisAttempts` increment, no hidden cloud call).
- `list_atlas_activity` answers "Hvað hefur þú gert í dag?"; empty means nothing recorded. `atlas_behaviour.md` honesty contract: READ is not ANALYSED is not PROPOSED is not CREATED.
- Freshness is recorded fact: `assistantSituation.freshnessLine` states per sense "never read yet" / "last read N min ago" / "the last read attempt failed N min ago (reason)"; a failed read is never "nothing new". No automatic mailbox read on chat turns (needs design review).
- "Since we last spoke": `briefingWatermark.ts` keeps a monotonic `(at, id)` mark per scope in `app_state`; ties break on id; a project scope never advances the portfolio mark. Advance ONLY on delivery via `commitDeliveredBriefing` (an `isBriefingRequest` turn whose answer reached the user, mark = what the block SHOWED), never from analysis. Say when none was ever delivered (`briefingDelivery.test.ts`).
- `AtlasSourceLinks.tsx` asks the ledger whether each `[id:...]` IS a communication, opens the EXISTING dialog ("Skoða heimild"), labels are subjects, rewrites nothing (`atlasSourceLinks.test.tsx`).
- `LOCAL_DIRECTIVE_RESERVE_CHARS` and `DEFAULT_LOCAL_CONTEXT_CHARS` (`models.ts`) move in lockstep, keeping the 2,000-char RAG slack.

### Ambient Atlas evidence pipeline
- `communications` (v36) is exactly-once: UNIQUE `(provider, external_id)` (Outlook EntryID), never subject/body.
- The model never names a tool, writes arguments or computes a date: it returns finding kind, candidate id, verbatim excerpt, verbatim date phrase, certainty. `capabilities.ts` maps to the tool; `dates.ts` resolves against the message's OWN timestamp; `findings.ts` drops findings whose evidence is absent and degrades unpinnable ones to information.
- No analysis before a `trusted` project. One cloud call per message, `MAX_ANALYSES_PER_CYCLE` 5, `MAX_ANALYSIS_ATTEMPTS` 3, cloud-only; skip unchanged messages (`ANALYSIS_VERSION` `lci-3`; stale re-armed); defer while `timestamp > now`. Truncation at `ANALYSIS_MAX_TOKENS` 900 retries ONCE at `ANALYSIS_REPAIR_MAX_TOKENS` 2400. Up to four sibling thread messages labelled `earlier`/`later`; a later answering/correcting reply supersedes the source.
- One proposal subsystem, two producers: `atlas_action_proposals` has `source_kind`, `source_communication_id`, `evidence_text`; communication proposals are identified by source MESSAGE, Mission ones by Mission; `atlas_proposal_create` validates the shapes separately. `loadProposals()` is Mission-only; use `loadCommunicationProposals()`.
- Identity `communication|tool|row|field|value`. Same value twice = one proposal. An UPDATE with a new value supersedes the pending one. A CREATION is identified by project plus proposed value (title): distinct titles coexist, same title dedupes. A value returning after a terminal predecessor gets an occurrence-scoped key (`|communicationId`). Frozen/Closed projects raise no ambient proposals.
- `atlas_proposal_list` prefix lookup and every `communication_search` `LIKE` need explicit `ESCAPE '\'` (`the_dedupe_prefix_lookup_really_matches`).
- Approval revalidates, then writes: refuse an RFI no longer awaiting a response (`isAwaitingResponse({ status })`, a ROW) or a terminal task, expiring with a truthful reason; then `claim()`, the ONE executor, `wasApplied()`, read-back. Nothing auto-applies; `apply_workflow_proposals` is for task proposal sets only.
- `list_communications` must be in `AUTONOMOUS_TOOL_WHITELIST`, `isValidToolName`, the local catalogue and the `email` register in `intent.ts` (group `communication`). `renderInboxMatchesForPrompt` shows a pointer only for messages carried by a validated analysis; uninterpreted mail stays in full.
- Briefing counts only meetings that happened, never pads "changes detected" with ambiguous messages, puts proposed changes under "Needs attention". Lifecycle-deferred evidence is `deferredLifecycle` + `deferredLifecycleProjectIds`, named as stored, not failed (`reviewNow.test.ts`, E2E-15). No UI success toast on a refused write.
- Date helpers accept epoch-ms. `database::execute()` is a non-reentrant `Mutex`: inside a held guard use `conn.execute`. `update_rfi` resolves or refuses via `resolveStatus` against `rfiStatus.ts` (never tolerant `normalizeRfiStatus`); `update_deliverable` validates its status.
- Guards: `communicationIntelligence.e2e.test.ts` (E2E-9 isolation, 12-15 senses, 18/19 search, 20-22 loops/contacts), `communicationDates`/`Association`/`Findings`/`Proposals`.

### Association and entity grounding
- Compare references through one `squash()` (separators collapsed, leading zeros dropped).
- A project number plus a register reference on ANOTHER project is not a contradiction (RFI numbering restarts per project); the mail's own identification decides; with NO project named, two projects holding the reference IS ambiguous (E2E-9). Contact membership is a `contact`-tier signal, never an identification; the contacts cache drops on any contact/project/email-intel change (E2E-22/22b).
- Chain: known project, thread memory, bounded retrieval, model, evidence validation, `projectAuthority`; every candidate is a real row of the ONE trusted project.
- `candidateRanking.ts` is pure, LEXICAL (no embeddings). Admit a row when the message NAMES it, thread memory links it, or at least TWO content words are shared; weight scarce tokens by per-call document frequency; handle Icelandic inflection (`STEMMER_CHARS`). Return a SHORTLIST with per-type caps; empty stays empty.
- Thread memory: `entity_links` keyed `provider:threadId` to `rfi`, from VALIDATED findings only, idempotent; a PRIOR (`threadLinked: 6`), never an override; survives freeze/close.
- `EntityRelation` = `related | informs | answers | modifies | contradicts | supersedes`, separate from `FindingKind`; `related`/`informs`/`contradicts`/`supersedes` never become an update; applies only where an entity exists (`new_action`, `risk_signal` bypass).
- Hedging in the model's own excerpt (`containsHedging`: "við stefnum á föstudag", "ætti að vera tilbúið", "líklega", "að því gefnu að", "expect", "should be") downgrades `confirmed` to `likely`, one direction only.

### Mailbox search and the assistant memory layer
- `search_communications` searches the ledger FIRST, then `assistant/progressiveSearch.ts` reads the mailbox (never recreate single-pass `providerSearch.ts`). Conjunctive criteria, order `(timestamp DESC, id DESC)`, `externalIds` filter for read-back; refuse an unusable date; use `calendarSense.parseIsoDay`.
- Found messages go through the SAME `ingestInboxMessages`; a search NEVER advances the cursor, analyses or mutates ("READ ONLY and NOT yet interpreted"). Results carry `[id:...]`, stored analysis as *Atlas read it as*, verbatim body. A failed read is a failure, never "nothing matched" (`communicationSearch.test.ts`, E2E-18/19). Exception, disclosed: when a search on a write-authorised turn stores ledger rows, the reply says "No project register was changed; N message(s) were added to the local communications ledger" with created/alreadyKnown counts (`progressiveSearch.ts`).
- Keep clues SEPARATE (person / topic / projectAlias / subject / entityRef / dateHint / window), never one AND-string. Passes specific to broad (person+topic, person, topic, alias, subject, reference, then across subfolders + Archive), windows hint +-1 day, +-1 week, 90, 365, 730 days. Bounds `MAX_PROVIDER_PASSES` 24, `MAX_PROVIDER_MESSAGES` 80, `MAX_PAGES_PER_PASS` 3, `SEARCH_MAX_SCAN` 12000, `SEARCH_TIME_BUDGET_MS` 150 s (enforced inside a pass); any bound hit is reported incomplete; "nothing matched" only if the WIDEST window's passes read to the end. Results carry `providerRead`, `complete`, `incompleteReason`, pages, scanned, window, folders. A resolved project's number/code/name words are criteria; its unassigned rows surface as "association pending" (`assistantProgressiveSearch.test.ts`).
- The chat follow-up loop triggers on `metadata.insufficientEvidence` and on evidence-returning reads (`search_communications`, `list_open_loops`, `fetch_inbox`, `check_calendar`, `review_communications`, `list_communications`); answers in prose, bounded by an iteration cap and 90 s; records `wasApplied()` for follow-up writes.
- Memory sits ABOVE the canonical world: no generic memory table, vector store, self-modifying prompt memory or model-owned authority.
- Working memory `assistant_focus_v1:<conversationId>` in `app_state`, `FOCUS_TTL_MS` 12 h: person/topic/message pointer REPLACED per search, project merges and is written only when UNIQUE.
- `identity.ts`: exact email beats name; then full name; then observed senders; two candidates are `ambiguous`; NEVER invent an address.
- Aliases (`assistant_alias`, v39) only for shorthands the engine cannot derive; one alias, at most ONE project; only `user` confirmation moves a mapping (Rust-enforced); observed aliases need at least 2 messages NAMING the token; whole-word runs only (`textMentionsAliasKey`); lifecycle authority applies.
- Open loops (`assistant_open_loops`, v39): only obligations no register represents; from findings that survived `findings.ts`, earned no proposal, certainty at least `likely`, with source id and verbatim excerpt; dedupe key has an excerpt discriminator. `waiting_on` resolves on a LATER same-thread message from the party (names by token, not substring); canonical-row loops reconcile (RFI only on answered/closed/rejected/cancelled; deliverable on `delivered`); `deferred`/`blocked` survives re-analysis. Apart from those two paths, only a person closes a loop; nothing closes because it "looks finished". `resolve_open_loop` passes `blockMutationForProjectId`; `resolve_` is a write prefix for `writePredicate`. Tools `list_open_loops`, `resolve_open_loop`, `add_project_alias`.
- `contextEngine.ts`: `CONTEXT_BUDGET_CLOUD` 1800 / `CONTEXT_BUDGET_LOCAL` 700 chars, 20 s cache, degrades to '', correspondence POINTERS only.
- Guards: `assistantIdentity`, `assistantProjectAliases`, `assistantOpenLoops`, `assistantWorkingMemory`, `assistantContextEngine`, `assistantTools` tests; Rust `commands::assistant_memory::tests`. Chat senses: `calendarSense`, `calendarSync`, `assistantSensesTools`, `assistantSenses` tests.

### Email-to-project workflow and proposal review
- `fetch_inbox` and `review_communications` are PROJECT reads (project-scoped grants must not refuse them): filter the provider result locally, bind the analysis batch to one project.
- Project `review_communications` drains in 50-message batches (`COMPLETE_PROJECT_REVIEW_MAX_ANALYSES` 200, `..._MAX_BATCHES` 4), reports the PROJECT-scoped remainder and `COVERAGE — analysed=…; remaining=…; failed=…`. An explicit project review re-queues rows that failed ONLY because the reply was truncated (`rearmTruncatedFailures` in `reviewNow.ts`), bounded; a still-truncated reply stays truthful and retryable.
- A mailbox review is proposal-only: `classifyTurn` sets `mailboxReview`, canonical write tools are withheld, the write envelope and executor refuse writes.
- Don't append successful reads to the owner-facing body; follow-up answer budget 4,096 tokens; the final step uses the tool-free Atlas identity; a short/refusal-only answer is completed from key findings and exact pending proposals; record `answerAuthoredBy` (`model`/`mixed`/`application`).
- Review UI: per row Approve, Defer (durable `deferred`, Restore reverses), Reject (final); per group "Approve all N for <project>", Defer all, Reject all (confirmed). "Approve all" is never the only practical action nor recommended for an unreviewed set. Existing records report "already recorded".
- Show source sender/date, verbatim quote, current vs proposed value, possible existing record, similar pending proposal, newest later reply. These hints NEVER suppress or expire a distinct proposal.

## Known limitations
- Outlook (classic COM) is the only live source (`READY WITH CONNECTION LIMITATION`). No semantic auto-suppression of duplicate/stale proposals. Calendar copies do not follow Outlook reschedules.
- Stale archive text: "five-tier" matching (six tiers), 12-pass cap (24), `providerSearch.ts`/`freshness.ts` (deleted), calendar `Restrict()` "unproven" (verified), old `supersedePrefix` creation rule (replaced).
- This file exceeds the 14,000-character ceiling to keep binding rules (about 80 KB of source).
