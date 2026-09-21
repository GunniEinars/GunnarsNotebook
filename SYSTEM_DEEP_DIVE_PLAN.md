# SYSTEM_DEEP_DIVE_PLAN

> **HISTORICAL.** The reconnaissance and remediation record of the deep-dive that led to Atlas
> Agentic Foundation v1. All stages it describes were implemented and verified; the programme is
> **superseded** by Foundation v1 certification on 2026-09-21 (`3.58.5`). Preserved as evidence of
> how the current invariants were derived — do not read it as the current state and do not rewrite
> it. Current baseline: [`ATLAS_FOUNDATION_V1.md`](ATLAS_FOUNDATION_V1.md).

**Repository:** Gunnars Notebook — v3.53.0 (`32465d2`, 2026-09-11)
**Pass 1:** reconnaissance, 2026-09-14
**Pass 2:** adversarial re-verification, 2026-09-14
**Stage 1 remediation:** implemented and verified, 2026-09-14, §12
**Stage 2A (F5):** implemented and verified, 2026-09-14, §13
**Stage 2B (API surface audit):** implemented and verified, 2026-09-15, §14
**Stage 2C (N10 — project deletion/orphan integrity):** implemented and
verified, 2026-09-15, §15
**Stage 2D (N8 — single-instance/concurrency):** implemented and verified,
2026-09-15, §16
**Stage 2E (F6 — backup portability/secret recovery):** implemented and
verified, 2026-09-15 — *this revision*, §17
**Status:** both P1s (N1, N2) and 13 other findings fixed (Stage 1: 9
commits; Stage 2A: F5; Stage 2B: a P2 project-scoping defect in the API's
direct-create routes; Stage 2C: N10 plus an adjacent `wasApplied`
violation; Stage 2D: N8 plus an adjacent scheduled-intent exactly-once gap
and a missing SQLite `busy_timeout`; Stage 2E: F6 confirmed and closed —
a cross-machine restore's decryption-failure sentinel could be
re-encrypted and permanently destroy the original, recoverable secret on
ANY unrelated Settings save). Full baseline: tsc clean, 1454/1454 vitest,
111/111 cargo (75 Stage-1 + 8 Stage-2A + 8 Stage-2B + 3 Stage-2C + 7
Stage-2D + 10 Stage-2E, all non-vacuous — verified via revert-and-restore),
a REAL two-process native launch proving the Stage 2D singleton guard
(§16.7), both restore drills PASS against real production data (copies
only — the original was never touched; production `gunnars.db` confirmed
untouched again this stage). **STAGE 2B COMPLETE** (§14.7). **STAGE 2C
COMPLETE** (§15.10). **STAGE 2D COMPLETE** (§16.12). **STAGE 2E
COMPLETE — backup portability/secret recovery contract verified; no
blocker remains** (§17.13). **TEST INFRASTRUCTURE, carried forward:**
`msedgedriver`/WebView2 version drift still blocks `npm run
test:e2e:tauri` — needs repair before the final independent readiness
audit, not a product regression. **Not READY overall** — the API-key
feature is still unreachable by any real user (§13.1, §13.4, a deferred
product decision), Stage 2B's `execute_crud_action`/`job:create` finding
is unremediated (§14.6a), Stage 2C left two documented, bounded,
non-blocking risks open (§15.10), Stage 2D found llama-server has no
graceful shutdown hook (self-healing, not corrupting, §16.12), and Stage
2E's frontend does not yet surface `credentialsNeedReentry` (§17.13); see
§12.5 for what remains from Stage 1 and Stage 2F onward for everything
else.

Pass 2 re-opened every pass-1 finding, traced it at runtime rather than by
inference, and searched specifically for the defect *classes* the first pass had
only sampled. It confirmed both P1s with executable proof, **overturned four
pass-1 conclusions**, and found **eleven further defects**, one of which is more
serious than either original P1.

---

## 0. Evidence log — what was actually executed

| # | Probe | Result |
|---|---|---|
| E1 | `create_task` / `create_rfi` through the real `toolExecutor`, two projects | project focus **lost**; `create_rfi` **hard-fails** |
| E2 | Assembled cloud vs local prompt for the live "Lokaðu RFI" request | cloud advertises **17 `create_*`** on an update turn; local narrows to 12 tools |
| E3 | 20 realistic Icelandic/English write phrasings through `classifyTurn` | **9 of 20 misclassified** → every Atlas safety gate off |
| E4 | `POST /v1/tasks`, `Content-Type: text/plain`, `Origin: https://evil.example.com`, against the **running binary** | request **executed** (400 only at serde validation). No row created. |
| E5 | `cargo test restore_drill --ignored` against a **copy** of the real 41 MB DB | **PASS** — 66 tables, 5,421 rows, 0 rejected |
| E6 | Same drill against a real 14.8 MB exported backup JSON | **PASS** — restores completely, idempotent |
| E7 | Real register identifiers extracted from that backup | all 34 `rfiNo` **blank**; `coNumber` = `"1"`,`"01"`; `refNo` = `"25150001"` |
| E8 | `update_rfi` by subject + ambiguous subject, real-shaped rows | correct row written; ambiguity **refused**, `notApplied`, candidate list |
| E9 | Every `if schema_version < N` block analysed | only **v15, v29, v30** stamp on failure — *not* v2–v10 |
| E10 | eventBus publisher/subscriber map | 26 events emitted with no subscriber; 45 declared and unused |
| E11 | 231 IPC channel literals vs 308 registered commands | **0 unresolved** |
| E12 | `tsc`, `vitest` (1339), `cargo test` (72), native `smoke.mjs` | all green |

**Nothing was written to the user's production data.** `%APPDATA%\com.gunnar.notebook\database\gunnars.db`
is untouched (mtime still Sep 11 11:42). Two side effects to disclose, both in §16.

---

## 1. Re-verification of every pass-1 finding

### F1 — Atlas is never told which project is in focus → **CONFIRMED, HIGHER IMPACT**

Runtime proof (E1), two projects, `OPEN` last updated at t=10, `OTHER` at t=99:

```
create_task, no projectId, no ToolContext.projectId
  → "Task created — filed under "Olgerdin" (I picked the most recently updated project…)"
  → LANDED IN: OTHER                                              ← wrong project

create_task WITH ToolContext.projectId = OPEN
  → LANDED IN: OTHER                                              ← ignored entirely

create_rfi WITH ToolContext.projectId = OPEN
  → "Error: could not find project. Provide projectId directly."  ← hard failure
```

Three escalations over what pass 1 reported:

1. **Passing `ToolContext.projectId` would not fix it.** `create_task`
   (`toolExecutor.ts:644`) never reads `context.projectId`; only
   `context.lastCreatedProjectId`. `context.projectId` is consumed by **six
   call sites, all `folder_*`**. The fix must change the handlers, not just the
   caller.
2. **Register creates hard-fail rather than mis-file.** `create_rfi:3856`
   requires `projectId` or `_projectName` in the *args*. On a project page,
   "skráðu fyrirspurn um loftræsingu" fails outright unless the model copies an
   id out of the live-data snapshot — and the snapshot never says which project
   is open. This is the exact error the v3.50.0 incident note records as the
   only thing that prevented a duplicate RFI.
3. **There is no global current-project state to fall back on.**
   `useProjectStore.currentProject` is declared, never set and never read.
   `projectStateManager.activeProjectId` is set from one unreachable helper.
   `getRoutingContext` builds `projectInfo {name,status,description}` — 4 grep
   hits, all in its own construction.

**Mitigation that does exist:** `create_task` discloses the guess in its
confirmation. That is real and it means this is not silent for tasks. It is
silent for everything the model guesses from the snapshot instead.

**Severity: P1.** Cloud and local are equally affected (cloud's
`getContextSnapshot()` takes no `projectId` at all; local's
`_getMinimalContext(projectId)` uses it only to order groups).

---

### F2 — the cloud write-kind constraint is inoperative → **CONFIRMED**

Runtime proof (E2), assembling the prompt exactly as `buildAssistantPrompt` does:

```
request: "Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR"
intent:  verb=write  writeKind=update  registers=rfi

UNIT   cloud offers create_rfi?  false      ← what the test suite asserts
UNIT   local offers create_rfi?  false
PROMPT cloud advertises create_rfi?  TRUE   ← what the model actually reads
PROMPT local advertises create_rfi?  false
cloud create_* still advertised on an UPDATE turn: 17
mirror direction: cloud advertises update_rfi on a CREATE turn: TRUE
```

The constraint disappears at three independent points, any one of which is
sufficient:

1. `atlasPrompt.ts:atlasPromptSections` — `const toolSubset = mode === 'local' ? options.toolSubset : undefined;`
2. `agentController.buildAssistantPrompt` — only computes a subset when `mode === 'local'`.
3. `agentController.ts:1439` — `chatTools` is computed from `selectTools({target:'cloud'})`
   and **never sent**: all three `cloudService.streamChat` calls hardcode
   `tools: []` (lines 1586, 1756, 1887), and the only consumer (line 1663) is
   the *local* stream, reached only when `!useCloud`, where `chatTools` is `[]`
   by construction. **`chatTools` is always `[]`.**

**Severity: P1**, on the default runtime. Local is correctly protected.

---

### F3 — `processRequest` is dead, three test files guard it → **CONFIRMED**

No caller in `src/`, tests included. With it die `checkNavigationIntent`,
`checkProactivePatterns`, `checkDirectTool`. Chat navigation does not work.
`navigationIntent.test.ts` exists solely to assert every `NAV_ITEMS` entry is
voice-reachable. **P2.**

---

### F4 — migrations stamp `user_version` on failure → **CONFIRMED BUT NARROWER, AND ONE MORE**

Pass 1 said "v29 and v30". E9 analysed all 30 blocks and I then read each
flagged one. **Pass 1 was wrong about v2–v10**: those stamp only inside the
success `else` branch. Their real (milder) flaw is that on failure they log and
*continue the run* instead of halting it.

The defect is exactly the three migrations that use the copy-pasted `add_col`
closure and discard its `Result`:

| Migration | Column | If the ALTER fails |
|---|---|---|
| **v15** | `projects.project_nr` | `INSERT INTO projects (…14 cols…)` fails → **project creation permanently dead** |
| **v29** | `project_contacts.is_internal` | `CONTACT_COLUMNS` names it → **contacts permanently dead** |
| **v30** | `events.outlook_entry_id` | `event_create` INSERTs it, `event_list` reads `row.get(17)` → **calendar permanently dead** |

None of the three columns exists in its base `CREATE TABLE`; there is no
`PRAGMA table_info` check anywhere and no "no such column" recovery path. The
version is stamped, so it never retries.

**Severity: P2** — consequence is P1-grade and unrecoverable, likelihood is low
(a fresh install always succeeds; it needs a transient ALTER failure on upgrade).
Worth fixing precisely because the fix is three lines and the failure is
permanent.

---

### F5 — unauthenticated, CSRF-reachable write endpoints → **CONFIRMED (runtime)**

E4, against the live binary, deliberately with a body that creates nothing:

```
POST /v1/tasks   Content-Type: text/plain   Origin: https://evil.example.com
→ HTTP/1.1 400 Bad Request
  {"message":"Bad request: missing field `project_id` at line 1 column 2"}
```

The request reached serde. Content type was never checked; `Origin` did not stop
execution. All four public handlers take `axum::body::Bytes` and parse JSON
themselves, so a cross-origin `fetch` with `text/plain` is a **CORS simple
request** — no preflight, the write executes, only the response is withheld. The
source comment claims the opposite.

`/v1/tasks`, `/v1/notes`, `/v1/transmittals`, `/v1/email-register` are on
`public_routes` and so bypass `api_auth_middleware` **even when the user has
configured an API key**, and are therefore also outside the rate limiter.

**Honest severity: P2.** Loopback-bound; no read exfiltration (CORS does block
the response); the damage is unsolicited rows in the local register. Not P1
because nothing existing is destroyed and no data leaves the machine. Not P3
because it is trivially reachable by any page the user visits and it contradicts
a stated security guarantee.

---

### F6 — restore cannot decrypt its own API keys → **CONFIRMED BUT LOWER IMPACT**

Pass 1 called backup/restore UNVERIFIED. **That is now wrong.** E5 and E6 ran the
two `#[ignore]` drills against real data for the first time:

```
[drill] restored 5421 rows (0 already present, 0 REJECTED) — 66 tables
[drill] project_risks.status preserved: [accepted 2, closed 12, mitigating 1]
[drill] rfis.status preserved: [answered 7, closed 9, draft 16, under_review 2]
[drill] PASS — round trip clean
[drill] migrate-then-restore PASS — 5421 rows
[drill] PASS — the exported file restores completely and is idempotent
```

**Backup and restore are VERIFIED on the same machine.** What remains is narrow
and real: the AES-256-GCM key derives from `COMPUTERNAME : USERNAME :
USERPROFILE` plus a salt at `%APPDATA%\gunnars-notebook\.encryption_salt` — a
**sibling** of `com.gunnar.notebook\`, so backing up the app folder (which is
where the app's own `backups\` live) does not capture the salt. `settings` is the
single `REPLACE_ON_RESTORE` table, `decrypt_field` returns the literal
`__DECRYPTION_FAILED__:…`, and `settings_update` re-encrypts whatever is in the
field — so one Settings save after a cross-machine restore destroys the original
ciphertext.

**The product question this turns on, which I cannot answer from the code:** is a
backup meant to be *portable* or *machine-bound*? If machine-bound, this is P3
documentation. If portable — and the file is JSON with a companion files folder,
which reads as portable — it is P2. **Flagging for your decision rather than
assuming.**

---

### F7 — hallucination recovery manufactures the claim → **CONFIRMED, and it compounds N1**

`agentController.ts` ~2065–2200. Eight regexes, unconditioned on intent and on
polarity: `/(?:created|added|logged)\s+task/i` matches *"I haven't created task X
yet"* and *"Earlier I created task X"*. On match it force-executes `create_*`
with a title regex-extracted from the user's message.

`create_task`'s duplicate guard absorbs the common case (proved in E-probe:
second identical call returns `Blocked:`). `create_rfi`, `create_risk`,
`create_transmittal`, `create_note`, `create_event` have **no duplicate guard**.
**P2.**

---

### F8 — `autopilotService` is dead → **CONFIRMED**

Started at `App.tsx:172`, runs every 5 min for the life of the app, does IPC
reads, fills an in-memory array. E10 confirms `autopilot:overdue_tasks` has no
subscriber; `subscribe`/`getAlerts`/`dismissAlert`/`isInitialized` have no
callers. The `agentPool` pattern, live and undocumented. **P2.**

---

### F9 — `extractReferences` → **CONFIRMED BUT REFRAMED — the real problem is different and larger**

The ASCII-`\b` bugs are real (`ÚB-01`, its own documented example, never matches;
`ÍST 35` → `ST-035`; "for 2026" → `FOR-2026`). But E7 shows they barely matter,
because **the reference formats `entityPreflight` expects do not exist in this
deployment**:

```
rfis.rfi_no          : blank on all 34 rows
change_orders.co_number : "", "", … , "1", "01", "1", "1"
transmittals.ref_no  : "", "", "25150001", ""
projects.project_nr  : "25150001", "98007013"
```

`normalizeRef("1")` needs a letter prefix, so even "CO 1" (→ `CO-001`) cannot
match a row whose `coNumber` is `"1"`. **Preflight's entire reference path is
inert on real data.** Only the title path added in v3.53.0 functions — which
matches every round of the live incident history.

Corollary the first pass missed: `.e2e-tauri/smoke.mjs` asserts the preflight
columns using fixtures `RFI-904` / `CO-904` / `TR-904` — a format this deployment
never produces. The repo's own rule ("a fixture that uses an invented value
proves nothing") applies to its own harness. **P3 capability gap, not a safety
bug.**

---

## 2. New findings from pass 2

### N1 — `classifyTurn` misses 45% of real write phrasings, disabling every Atlas safety gate → **P1, the most serious finding in either pass**

`checkTurnClaim` returns early on `intent.verb !== 'write'`. So do
`applyWriteKindConstraint` (via `writeKind`) and `entityPreflight`'s title path.
**Four safety mechanisms hang off one boolean.** E3, 20 realistic requests:

```
MISS  verb=converse  ::  Hakaðu við að þessu sé lokið
MISS  verb=converse  ::  Bókaðu fund með arkitekt á miðvikudaginn
MISS  verb=converse  ::  Taktu þetta af dagskrá
MISS  verb=converse  ::  Gefðu þessu hærri forgang
MISS  verb=converse  ::  Hækkaðu forgang á þessari áhættu
MISS  verb=converse  ::  bump the priority on that risk
MISS  verb=converse  ::  push the deadline out a week
MISS  verb=converse  ::  tick that one off
MISS  verb=converse  ::  take it off the board

WRITE TURNS WITH NO claimCheck PROTECTION: 9/20
```

And on each of those nine, fed the literal text *"Done — updated the record,
status changed to closed."* with no tool run:

```
UNGUARDED FABRICATION: false   ← the guard does not fire
```

Zero false positives on the read corpus, so the classifier is *precise* and
under-*recall*ing. `WRITE_PATTERNS` covers `loka|uppfær|breyt|merk|skrá|bæta|
setja|færa|tengja|eyð|úthlut` and misses `haka við`, `bóka`, `taka af`, `gefa
forgang`, `hækka`, and the English particle verbs.

**The architectural point, not the word list:** every other unknown in this
codebase resolves toward safety — an unknown task status counts as open, an
unknown risk status counts as open, an unrecognised register status is refused.
Here alone, an unclassifiable turn gets **less** protection. The fix is to invert
that asymmetry (fire unless the turn is clearly a read), not to keep adding
verbs. `claimCheck.test.ts`'s 39 tests all use phrasings that classify
correctly.

### N2 — the notebook chat panel executes every tool call a second time → **P1**

Chain, each link read directly:

1. `processMessageStream` **yields** the `AgentResponse` object on the
   `checkDirectCRUD` branch (`yield crudResponse`) and on the confirmed-proposal
   branch.
2. `executeAction` sets `toolCalls: [toolCall]` — the tool it *just ran*.
3. `useNotebookChatStore` line ~205 stores any yielded object as `pendingResponse`.
4. `EnhancedChatPanel.tsx:421–432` loops `finalResponse.toolCalls` and calls
   `toolExecutor.execute(toolCall)` **again**, then sets `status: 'success'`
   unconditionally.

Probe result, two identical calls through the real executor:

```
DIRECT_CRUD "create a project called Nordurturn" => CREATE_PROJECT
PROJECT ROWS AFTER TWO IDENTICAL CALLS = 2
NOTE ROWS AFTER TWO IDENTICAL CALLS    = 2
TASK: second call → "Blocked: task already exists"   (guard absorbs it)
```

`ChatInterface` (the global chat) only logs `toolCalls` and is unaffected.

### N3 — the trust-level policy is enforced at 2 of 43 executor entry points → **P2**

`aiTrustLevel` appears in exactly two production files: `agentController.ts`
(2229/2250, the **primary** tool loop only) and `executionLayer.ts` (113, the
autonomous loop). There are **43 `toolExecutor.execute` call sites**. Sandbox
mode does nothing in:

- the PHASE 3 follow-up loop (`agentController.ts:2453`) — has a delete gate, no sandbox gate
- hallucination recovery (2085, 2196)
- **`rendererToolBridge.ts:62` — Telegram / ZeroClaw / Catch-Up**
- `PlaybookEngine.ts:381`
- `EnhancedChatPanel.tsx:432`
- `executeAction` (directCRUD + confirmed proposals)

Several of the 43 are user-initiated UI actions where sandbox arguably should
not apply; the AI-driven ones above are the defect.

### N4 — the AI audit trail mislabels registers, and Undo reports success while deleting nothing → **P2**

`AiAuditEntityType` is `task | event | note | project | transmittal | contact` —
six members, no `rfi`, no `change_order`. So `toolExecutor` writes
`recordAiCreation('note', rfi.id, …)` (line 3868) and `('note', co.id, …)`
(3984). `AiAuditPanel.undoEntry` maps `note` → `note:delete` and passes the RFI's
id. Rust `note_delete` is `DELETE … WHERE id = ?1` returning `Ok(())`
**regardless of rows affected**, so the panel marks the entry undone and the RFI
stays on the register. The `catch` reaches only `console.error`.

Also: `recordAiCreation` is called in **9** places, not the "ten … every row
Atlas creates" `CLAUDE.md` claims — risks, submittals, change orders,
deliverables, coordination, procurement, contacts and meeting minutes never
reach the audit panel at all.

### N5 — `PlaybookEngine` still uses the prefix-only failure test that `executionLayer` was fixed for → **P2**

```ts
const isError = result.content.startsWith('Error:') || result.metadata?.skipped === true;
```

This is verbatim the bug `CLAUDE.md` documents as fixed in
`executionLayer.isErrorContent`: every `targetResolution` refusal begins with an
ordinary word ("No task matching …"), so a **refused write is recorded as
`completed`**. `executionLayer` was migrated to `wasApplied`; `PlaybookEngine`
was not.

### N6 — Catch-Up's per-item Approve ignores `wasApplied` → **P2**

`CatchUp.tsx:154 handleApprove` executes then calls `onApprove()`
unconditionally, removing the item from the queue whether or not the write
landed; the `catch` only reaches `console.error`. The *Accept All* path
(line 1835) **does** check `wasApplied`. The documented fix was applied to one of
the two paths.

`wasApplied` has only **5 production consumers** in total.

### N7 — the working set is never cleared when the user changes project → **P2, cross-project contamination**

`ChatInterface` uses a constant `conversationId = MAIN_CHAT_CONVERSATION_ID`
(`'default-main-chat'`) for the global chat on every route. `getContext` clears
the working set only `if (this.workingSetConversationId !== conversationId)`.
`workingSet.ts`'s `listings` is a module-level `Map` keyed **by kind only**, with
no project scoping.

So: list tasks on project A → navigate to project B → project A's task ids are
still rendered into the `# Live context` tail as "ids from this conversation's
list_\* calls". Combined with F1 (no statement of which project is active), Atlas
can update a project-A row while the user is looking at project B, and
`targetResolution` will not object because the id genuinely exists.
`CLAUDE.md` states the intent plainly: *"one conversation's task ids must never
be offered in another."*

### N8 — no single-instance guard → **P2**

Observed directly: a second `gunnars-notebook.exe` started happily alongside the
first. It ran a full second ingest worker, would start a second Telegram poller
and a second autonomous loop, and its API server retried `bind(127.0.0.1:9001)`
30 times over 60 s before silently disabling itself — visible only in the log. On
one database that is two autonomous loops and two Telegram `getUpdates` pollers
against one SQLite file.

### N9 — the scheduled backup escapes `GUNNARS_DB_PATH` isolation → **P2**

The probe instance ran with `GUNNARS_DB_PATH` pointed at an empty temp database
and still wrote `gunnars-auto-20260914-101627.json` (33 KB) into the **production**
`%APPDATA%\com.gunnar.notebook\backups\` folder, beside three real ~15 MB
backups. `scheduled_backup` reads `backup_location` from settings, not from the
active DB path. Retention keeps five and prunes its own files, so repeated
dev/test runs would eventually prune real backups in favour of empty ones.

### N10 — `project_risks` and `project_submittals` orphan on project delete → **P2**

13 of 40 project-scoped tables have no foreign key to `projects(id)`; two are
contractual registers. `project_delete` is a bare
`DELETE FROM projects WHERE id = ?1` with no cleanup, and `risk_list(None)` /
`submittal_list(None)` return **all** rows. So deleting a project leaves its
risks and submittals on the global `/risks` and `/submittals` pages, and in
Atlas's `list_risks`, attached to an id that no longer resolves. The hours ledger
(`discipline_monthly_plan` / `_actuals`) orphans too, invisibly.

`project_delete` also returns `Ok(())` when no row matched.

### N11 — a delete of a non-existent row reports success everywhere → **P3 in isolation, P2 via N4**

Most of the ~35 `*_delete` commands are `Result<(), String>` with no
rows-affected check. Atlas's own delete handlers are safe — `delete_project`,
`delete_task`, `delete_note` all verify existence first — so this only bites
callers that skip that verification, which today means N4.

Noted while reading: `delete_task` has a cross-type fallback that deletes a
matching **event** when no task matches the title, across all projects, with no
ambiguity check. The user confirmed deleting a *task*.

---

## 3. Pass-1 conclusions this pass **overturned**

Stated explicitly, because an audit that only accumulates findings is not
auditing itself.

| Pass-1 claim | Verdict | Evidence |
|---|---|---|
| "Backup/restore is UNVERIFIED" | **WRONG** — it is verified | E5, E6: both drills pass on real data, 5,421 rows, 0 rejected |
| "v2–v10 stamp `user_version` on failure" | **WRONG** — they stamp only on success | E9 + reading each block; the real set is v15/v29/v30 |
| "`needsThinkSuppressed` is unused, so `think:false` may not be applied" | **NOT A DEFECT** | the live rule is `aiThinkUtils.needsThinkFalse`, correct for `qwen3.5:4b`; `models.ts`'s copy is a stale duplicate |
| "`normalizeRiskStatus` unused → risk status written raw" | **NOT A DEFECT** | `update_risk` uses `resolveStatus` with a full alias map |
| "`ai:cloud_consent_required` has no subscriber" | **NOT A DEFECT** | the flow runs on the `__CLOUD_CONSENT_REQUIRED__` sentinel, handled in both chat surfaces |
| (suspected) RFI field-name drift — DB has `rfi_number`, code wants `rfiNo` | **NOT A DEFECT** | `map_rfi_row` maps by **name** with `#[serde(rename)]`; `due_date`→`responseDue` likewise |
| (suspected) `registerLabel` mishandles a blank reference | **NOT A DEFECT** | uses `||`, degrades correctly to the title |

---

## 4. What is positively verified to work

Not everything is broken, and the write-resolution machinery in particular is
genuinely good. Against rows shaped like the **real** database (every `rfiNo`
blank), E8:

```
preflight  → resolved 1 row  via=title
update_rfi by subject → "Updated RFI M - hús - Breytingar á samningi - JAR og BUR
                         (status → closed)."   ROWS WRITTEN: 1  (the right one)
update_rfi with an ambiguous fragment
           → '"Breytingar á samningi" matches 2 RFIs. Nothing was changed.
              Tell me which id: …'   notApplied=true   ROWS WRITTEN=0
```

Also verified: 231/231 IPC channels resolve to registered commands (E11); the
native harness proves boot → IPC → SQLite → DOM for five registers at
once-unrenderable statuses, multi-project register isolation, the document
library, and both search IPC contracts; `renderer_bridge` has real timeouts
(45 s tool / 180 s chat), cleans its pending map, and is tested.

---

## 5. Chat entry-path parity table (§5 of the challenge)

`processMessageStream` is the only live entry point. Within it, seven paths reach
the executor, and they do **not** behave alike.

| Path | line | ToolContext | sandbox gate | delete gate | `wasApplied` | claimCheck |
|---|---|---|---|---|---|---|
| directCRUD → `executeAction` | 1030 | `sessionId`, `projectId` | ✗ | ✗ | via confirmation | ✗ (returns early) |
| confirmed proposal → `executeAction` | 1057 | `sessionId`, `projectId` | ✗ | n/a | via confirmation | ✗ (returns early) |
| local retrieval fallback | 2009 | `rawUserMessage`, `sessionId`, `projectId` | n/a (reads) | n/a | ✗ | ✗ (returns early) |
| note-hallucination recovery | 2085 | `rawUserMessage`, `sessionId`, `projectId` | ✗ | n/a | via confirmation | ✗ |
| creation-hallucination recovery | 2196 | `rawUserMessage`, `sessionId`, `projectId` | ✗ | n/a | via confirmation | ✗ |
| **primary tool loop** | 2277 | `rawUserMessage`, `sessionId` — **no projectId** | ✓ | ✓ | ✓ | ✓ |
| PHASE 3 follow-up loop | 2453 | `rawUserMessage`, `sessionId`, `projectId` | **✗** | ✓ | ✗ | ✓ (covers the turn) |

The primary path is the only one with a sandbox gate — and the only one that
**omits** `projectId`. Every other path passes `projectId` and has no gate. That
inversion is the shape of both F1 and N3.

Other surfaces: `rendererToolBridge` (Telegram/ZeroClaw) — no gates, metadata
preserved; `EnhancedChatPanel:432` — no gates, re-executes (N2);
`PlaybookEngine` — no gates, prefix-only failure test (N5).

---

## 6. Atlas success semantics — does the invariant hold?

> Atlas must not claim a mutation succeeded unless deterministic application
> state confirms success.

**Not yet.** Five holes, in descending order:

1. **N1** — on 45% of write phrasings the claim guard does not run at all.
2. **N4** — the Undo surface reports success for a delete that deleted nothing.
3. **N2** — the notebook panel sets `status: 'success'` on a re-executed call
   without consulting `wasApplied`.
4. **N5 / N6** — a refused write is recorded as `completed` (playbooks) and
   removed from the queue (Catch-Up per-item).
5. **`buildNaturalConfirmation`'s `default` branch** returns
   `toolResultText || 'Done.'`, and `wasApplied('')` returns `true` — so a
   handler that returns empty content yields an unverified "Done."

Where it *does* hold: `buildNaturalConfirmation` defers to the tool text when
`!wasApplied`; `executionLayer` delegates to `wasApplied`; `routedChat` runs the
claim check at all three exits; `targetResolution` refuses rather than guessing
and ends every refusal with the contract sentence.

---

## 7. Test quality — why do 1,339 tests pass?

The honest answer, and it is specific rather than general.

**The guard written to prevent exactly this failure asserts the presence of a
call, not the propagation of its result.** `atlasRuntime.test.ts:527`:

```ts
const at = src.indexOf('const chatTools');
const decl = src.slice(at, src.indexOf(';', at));
expect(decl).toContain('useCloud');
expect(decl).not.toContain('aiProvider');
```

It asserts the *declaration text* of a variable whose value is then discarded.
And line 547 — *"actually CALLS every decision the runtime exports"* — is
satisfied by `src.includes('selectTools(')`, which the **dead** cloud call
satisfies.

Four mechanisms, ranked by how much false confidence each buys:

1. **Source assertions test what the code says, not what it does.** 15 files,
   including the two largest Atlas guards (`atlasRuntime` 57 tests,
   `claimCheck` 39).
2. **Everything is tested as a function; nothing is tested as a composition.**
   `selectTools` is asserted; the assembled prompt is not. A 40-line probe on the
   prompt found F2 immediately.
3. **No test constructs a `ToolContext` the way production does.** Every executor
   test hands in a context by hand, so the fact that the primary loop omits
   `projectId` is invisible.
4. **The corpus is drawn from fixed incidents.** `claimCheck.test.ts` replays the
   four live RFI rounds; all four classify correctly, so N1's 45% miss rate is
   outside the corpus entirely.

**The rule this yields for the new tests:** assert on the *artefact the model or
the database receives* — the assembled prompt string, the row in SQLite, the
`ToolContext` object — never on the source text that builds it.

---

## 8. Native Atlas E2E design (§13)

The harness runs zero chat turns. Smallest set that closes the gap, with the
model/stub boundary stated explicitly.

**Deterministic (no model) — must be built first.** These exercise
UI → IPC → orchestration → executor → SQLite → UI and need no inference:

| ID | Scenario | Proves |
|---|---|---|
| C1 | Two projects, open B, drive a `create_task` through the real chat path with a synthesised action block | active project reaches the executor (F1) |
| C2 | Same, `create_rfi` | register creates do not hard-fail on a project page (F1) |
| C3 | `update_rfi` by real-shaped subject (blank `rfiNo`), then an ambiguous fragment | right row written; ambiguity refused, nothing written (E8 at native level) |
| C4 | Notebook chat, "create a project called X" | **exactly one** project row (N2) |
| C5 | Create project + risk + submittal + hours, delete the project | no orphan rows (N10) |
| C6 | Boot a DB stamped at v28 with the v29/v30 columns absent | both columns present after migration (F4) |
| C7 | `POST /v1/tasks` with `text/plain` from a foreign Origin | documented behaviour matches actual (F5) |
| C8 | Atlas-created RFI → AiAuditPanel Undo | the RFI is gone, or the UI says it is not (N4) |

**Model stub, not a real model.** A deterministic adapter that returns a fixed
action block lets C1–C4 run in CI. What it proves is *application integration*:
the prompt was built, the tool dispatched, the row written, the UI refreshed.

**Requires a real model, and should stay out of CI:** whether the 4B *chooses*
`update_rfi` over `create_rfi`, whether it emits well-formed JSON, TTF latency.
Run these as a manual pre-release checklist against llama-server and one cloud
provider, and record the result — do not pretend a stub proves them.

**Prompt-level assertions belong in vitest, not the harness** (F2, N1): they are
pure string comparisons and need no binary.

---

## 9. Revised execution plan

Reordered from pass 1. The ordering rule: **a fix that makes another defect
harder to see goes second.**

**Stage 1 — the gate in front of everything (N1).** Do this first: F1, F2, F7 and
preflight all behave differently once `verb` is right, so fixing them first would
be measuring against a moving classifier. Invert the asymmetry — protect unless
the turn is *clearly* a read — and add the 20-phrase corpus as the regression
test. Risk: false-positive notices on conversational turns; bounded, because the
notice only appends when a completion claim is also present.

**Stage 2 — project focus (F1).** Three coordinated changes: state the active
project in the live-context tail; pass `projectId` in the primary loop; make the
`create_*` handlers prefer `context.projectId` over the most-recent heuristic,
keeping the disclosure for the genuinely ambiguous case. Needs C1 + C2 before the
fix, and they must fail first.

**Stage 3 — cloud tool policy (F2).** Narrow the cloud catalogue where the model
reads it, and resolve `chatTools` one way or the other — delete it or wire it,
not both. Replace the source assertion with a prompt assertion.

**Stage 4 — the honesty holes (N2, N4, N5, N6, F7).** Each is small and
independent; each needs a test that fails first. N2 and N4 get native coverage
(C4, C8); the rest are vitest.

**Stage 5 — durability (F4, N9, N10, N8).** Rust-side. `advance_or_retry` for the
three `add_col` migrations; cascade or explicit cleanup for the two orphaning
registers; make `backup_location` respect `GUNNARS_DB_PATH`; a single-instance
guard.

**Stage 6 — the API surface (F5).** Decide the contract first: are the four
direct endpoints a supported integration (then require the key and enforce a JSON
content type) or legacy (then remove them)? Not mine to decide.

**Stage 7 — dead code (F3, F8, and the orphan modules).** Last, deliberately:
deleting code changes no behaviour and would otherwise inflate the diff that the
real fixes need to be readable in. Decide `checkNavigationIntent` explicitly —
wire it into `processMessageStream` or delete it with its tests.

**Stage 8 — report.** `SYSTEM_READINESS_REPORT.md`, plus regenerating the numbers
in `CLAUDE.md` that have drifted again (local catalogue 6,478 → **7,543**; schema
stated as v28/v29 while the code is at **v30**; "ten `recordAiCreation` call
sites" → **nine**; "95 cloud / 79 local tools" — confirmed correct).

### Still out of scope

No rewrite of `toolExecutor.ts`, `agentController.ts` or `planningLayer.ts`. No
change to routing thresholds (measured; I have no new measurements). No change to
directive content.

---

## 10. What remains unproven after two passes

- **No chat turn has been executed end-to-end.** Every Atlas finding is from
  reading code and from probes that drive the real executor with a mocked
  adapter. That is Level B. Level C does not exist for Atlas until C1–C4 do.
- **Model behaviour is untested and largely untestable.** Whether a 4B picks the
  right tool is not something I can assert. What I *can* assert — and did (E8) —
  is that a wrong choice fails safe.
- **`toolExecutor.ts`: ~60% read.** The nine register `create_*` handlers have
  been read for project resolution only, not for status coercion.
- **`observationLayer` / `planningLayer` project scoping: not traced.** Given N7,
  this is now a priority rather than a nice-to-have.
- **The ingest pipeline** (PDF/image → `sync_document_content` → chunks →
  embeddings) is unexercised by any test at any level.
- **The Outlook watchers** are unit-tested against real captured subject lines but
  have never been run against a live mailbox in this audit.

---

## 11. Two side effects to disclose

1. **A stray app process is still running** — PID 13532, started 09:27:55, left
   over from the native harness run (its temp database has since been deleted).
   It holds port 9001. It is not writing to your production database. Say the
   word and I will close it.
2. **A 33 KB automatic backup was written to your real backups folder** —
   `gunnars-auto-20260914-101627.json`, produced by the probe instance running
   against an empty temp database (this is finding N9). It is junk and sits
   beside three real ~15 MB backups. I have not deleted it, because removing
   files from a backups folder without asking is worse than leaving one there.

---

## 12. Stage 1 remediation — results (2026-09-14)

**Branch:** `audit/stage1-critical-invariants` off `main`, 9 commits
(`82f1ea8`…`bc7868a`) plus the pre-flight commit (`8fcd538`). Each commit is a
self-contained stage: root cause, the narrowest correct fix, a regression test
that fails against the pre-fix code (verified via `git stash`, not asserted),
and a full-suite pass count. This section is written *after* re-running the
whole baseline fresh, not carried forward from stage-by-stage notes.

### 12.0 Pre-flight — verified clean, now, not just at the time it was done

- **Stray process (PID 13532, port 9001):** gone. `netstat` shows nothing bound
  to 9001.
- **Junk backup (`gunnars-auto-20260914-101627.json`):** gone. The backups
  folder holds exactly the three real ones (`…-20260828-094302`,
  `…-20260904-094954`, `…-20260911-100853`, 14–19 MB each) — no dev-run junk.
- **Harness/config fix, tested:** `scheduled_backup::resolve_data_dir()` now
  derives the backup directory from `GUNNARS_DB_PATH`'s parent when that
  env var is set, instead of always resolving to the real app-data dir.
  Regression test `gunnars_db_path_isolates_the_backup_directory_too` passed
  in this run's `cargo test`.
- **Production database untouched:** `gunnars.db` mtime is still **Sep 11
  11:42** — unchanged since before this session started, matching pass-2's own
  claim. Every drill and probe in this session ran against a scratch **copy**,
  deleted after use (§12.3).

### 12.1 Fixed — mapped to the findings that motivated each stage

| Stage | Finding(s) closed | What changed | Commit |
|---|---|---|---|
| 1A | F1 (project focus lost on writes) | One shared `resolveTargetProject()` resolver (explicit id → explicit name → `lastCreatedProjectId` → `context.projectId` → single-project fallback → refuse) replacing ad-hoc/missing resolution across 14 `create_*` handlers; ambiguity tie-breaking added to `update_task`/`update_event`/`update_tasks`/all 7 register updates | `82f1ea8` |
| 1B | F2 (cloud write-kind constraint discarded) | Two independent root causes fixed: the `mode==='local'` gate on tool-subset computation removed from `atlasPrompt.ts`; the `.full:true` flag bug in `selectTools()`'s constraint-on-top-of-full branch fixed. A second live defect found and fixed in the same pass: the follow-up loop's `cloudService.chat()` call was missing `tools: []`, silently defaulting to the full legacy tool list | `61e617c` |
| 1C | N1 (45% write-phrasing miss, every safety gate off) | Two-layer fix: `WRITE_PATTERNS`/`CREATE_PATTERNS`/`UPDATE_PATTERNS` widened (Icelandic stems, English particle verbs, a fixed `push` regex); `claimCheck.ts`'s gate inverted from "only fire when verb===write" to "fire unless the turn is clearly read/analyze" — the asymmetry N1 named explicitly | `20ec36d` |
| 1D | N5, N6 (refused writes recorded as completed) | `PlaybookEngine.executeToolCall` and `CatchUp.tsx`'s per-item `handleApprove` both now gate on `wasApplied()` instead of a prefix/unconditional check | `f8a18cf` |
| 1E | N2 (notebook chat double-executes every tool call) | Removed the re-execution loop in `EnhancedChatPanel.tsx` entirely; `ToolCall` widened with `resultMetadata` so the panel reads what already ran instead of running it again | `5654439` |
| 1F | N3 (trust-level enforced at 2 of 43 call sites) | Centralized at the one true boundary: `isWriteOperationName()` + a sandbox-mode gate as the *first* check inside `toolExecutor.execute()` itself, replacing the two scattered, drifted checks | `e47d77a` |
| 1G | N7 (working set survives a project switch) | `AgentController.getContext` now clears the working set on a **project** change as well as a conversation change (it tracked only the latter) | `bc7868a` |
| 1H | F4 (v15/v29/v30 migrations stamp `user_version` on failure) | All three `let _ = add_col(...)` sites changed to the `advance_or_retry` shape already proven for the other 21 migrations: log and `return Ok(())` without advancing the version on a real failure | `022a1c6` |
| 1I | N4 (partial), N11 (partial) | `task_delete`/`note_delete`/`project_delete`/`transmittal_delete`/`contact_delete` changed from `Result<(), String>` to `Result<usize, String>` (real rows-affected); `AiAuditPanel.undoEntry` and its caller now check the count and refuse to report "undone" when nothing was deleted | `e60f23f` |

### 12.2 Regression proof

- **vitest: 1339 → 1446** (E12's pass-2 baseline vs. this run) — 107 new tests
  across 6 new files (`projectScoping`, `sandboxEnforcement`,
  `doubleToolExecution`, `successClaimInvariant`, `undoCorrectness`,
  `workingSetProjectIsolation`) plus extensions to `atlasRuntime.test.ts` and
  `claimCheck.test.ts`.
- **cargo: 72 → 75** — the 3 new migration/backup tests listed above.
- **Non-vacuousness was checked for every stage, not assumed.** Each stage's
  new test(s) were run against the pre-fix code via `git stash` and confirmed
  to fail there before the fix was restored — recorded per-stage in each
  commit message (e.g. Stage 1G: 2 of 4 new tests failed pre-fix, exactly the
  two project-change scenarios).

### 12.3 Runtime proof — re-executed fresh in this session, not reused from stage notes

- `npx tsc --noEmit` — 0 errors.
- `npx vitest run` — **85 files / 1446 tests passed**.
- `cargo test -- --skip export_bindings --test-threads=1` — **75 passed, 0
  failed, 4 ignored** (the two data-gated restore drills plus two others,
  exercised below).
- **The release binary was 3 days stale** (built Sep 11, before every Stage 1
  change) — rebuilt via `build.ps1` before any native testing, so the smoke
  test below actually exercises this session's fixes rather than re-proving
  Sep 11's.
- `npm run test:e2e:tauri` against the freshly rebuilt binary — **PASSED**:
  native boot → IPC write → SQLite → DOM render; all 5 register status
  vocabularies (`under_review`, `withdrawn`, `superseded`, `mitigating`,
  `revise_resubmit`) rendered correctly; two-project isolation with no
  cross-talk; the generated-document library; both `search_global` and
  `knowledgebase_query` IPC contracts; the entity-preflight reference columns.
- **`GNN_DRILL_DB` restore drill against a COPY of the real 41 MB production
  database** (never the original — copied with its `-wal`/`-shm`, deleted
  after use) — **PASS**: 66 tables / 5,477 rows round-tripped, 0 rejected,
  Menningarhúsið's real `project_risks`/`rfis` status distributions preserved
  byte-for-byte across the restore.
- **`GNN_DRILL_JSON` restore drill against a real exported backup** — produced
  by calling the actual production `backup::collect()` function against that
  same DB copy (the identical code path `export_backup`'s save-dialog handler
  uses, minus the OS dialog, which the harness cannot drive), then deleted
  after the drill: **PASS** — 5,477 rows restored, header counts agree with
  the body, and a second restore of the same file inserted 0 non-config rows
  (idempotent).
- Production `gunnars.db` confirmed untouched throughout (§12.0).

### 12.4 Remaining P1s

**None.** N1 and N2 were the only two findings either audit pass rated P1
(F5 was explicitly rated P2 by pass 2's own severity reasoning, not P1). Both
are closed above (1C, 1E) with regression and runtime proof.

### 12.5 Still open — out of Stage 1A–1I's explicit scope

These were named in the two-pass audit but were **not** part of what this
session was instructed to fix, and remain exactly as pass 2 found them:

- **F5 — unauthenticated, CSRF-reachable write endpoints** (P2, `api_server.rs`
  `/v1/tasks|notes|transmittals|email-register`). Live and trivially
  reachable by any page the user visits; recommend this be pulled forward
  ahead of general Stage 2 work rather than queued behind it.
- **F6 — restore cannot decrypt its own API keys cross-machine.** Needs a
  product decision (is a backup meant to be portable or machine-bound?) before
  it can even be scoped as a bug or a doc fix.
- **F3 / F8 — dead code** (`processRequest`/`sendMessage`/`processMessage`,
  `autopilotService`). Behavior-neutral; deliberately left for a dedicated
  cleanup pass per the "don't optimize for a green suite, don't do speculative
  cleanup" directive for this session.
- **F9 — `entityPreflight`'s reference-number path is inert on real data**
  (blank `rfiNo`, non-prefixed `coNumber`/`refNo` on the live register). Only
  the title-matching path added in v3.53.0 functions on this deployment. P3
  capability gap, not a safety bug — resolution still refuses rather than
  guesses either way.
- **N8 — no single-instance guard.** Observed directly in pass 2: a second app
  instance runs a second ingest worker, Telegram poller and autonomous loop
  against the same SQLite file.
- **N10 — `project_risks`/`project_submittals` (and the hours ledger) orphan on
  project delete**, with no cleanup and no cascade.
- **N4, the mislabeling half.** `AiAuditEntityType` still has 6 members
  (`task|event|note|project|transmittal|contact`) with no `rfi`/`change_order`,
  so a register creation is still recorded as `'note'` in the audit trail.
  **What 1I's fix DOES prevent:** Undo can no longer *falsely report success*
  when it deletes the wrong row via that mislabeling, because `note_delete`
  now returns the real row count and the panel checks it — so a mislabeled
  Undo now visibly fails instead of silently corrupting an unrelated register
  row. The mislabeling itself is unfixed; this was found during 1I and
  explicitly deferred rather than hidden (see 1I's commit message).
- **`event_delete`** — the 6th of the 6 `AiAuditEntityType`-relevant delete
  commands. 1I converted 5 of 6 (`task`/`note`/`project`/`transmittal`/
  `contact`) to report real row counts; `event_delete` was not touched and
  still returns `Result<(), String>` uncounted.

### 12.6 Newly discovered during Stage 1 (disclosed, not hidden, not all fixed)

- The `AiAuditEntityType` mislabeling above (found during 1I, deferred).
- **~7 other `getCloudService()` call sites** found while tracing 1B's
  root cause, carrying the same "omitted `tools` silently defaults to the
  full legacy list" shape as the follow-up-loop bug that *was* fixed. Each
  was spot-checked and judged lower-risk (not on a write-decision path the
  way the follow-up loop is), and deferred rather than fixed blind.
- **`workingSet.ts` per-row project tagging was considered and deliberately
  not built** for 1G. The chosen fix (clear the whole working set on a
  project change) is coarser than tagging every `recordListing()` row with
  its source project and filtering on read — the finer fix would avoid
  discarding still-valid same-project ids when the working set is cleared for
  an unrelated change. Chosen given the proven risk (N7 was P2, not P1) and
  the time budget; documented here as the scope decision to revisit if the
  coarser clear ever proves insufficient in practice.

### 12.7 GO / NO-GO for Stage 2

**GO, with a condition.** Both P1-rated findings from the two-pass audit are
closed with regression proof (non-vacuous, stash-verified) and runtime proof
(native smoke test against a freshly rebuilt binary, two restore drills
against real production data, full vitest/cargo suites). The invariants
Stage 1 targeted — duplicate writes, fabricated success claims, cross-project
data leakage, unenforced trust boundaries, silently-failed migrations,
false-positive Undo — are now proven true at the runtime level the original
audit specifically distrusted static/mocked tests for.

**Condition: pull F5 (the unauthenticated write endpoints) forward before or
alongside the start of Stage 2**, rather than queuing it behind general
cleanup work. It is the one remaining defect in this document that is live,
requires no special access to trigger, and directly contradicts a security
guarantee the codebase claims for itself (`CLAUDE.md`'s CORS/CSP framing).
Nothing else in §12.5 is comparably urgent — F6 needs a product decision
before it can be worked at all, F3/F8/N8/N10/N4-mislabeling are real but
none are externally triggerable or safety-critical in the way F5 is.

**Do not call the application READY.** Stage 1 is the critical-invariant
remediation phase, and it closed exactly what it targeted. It did not
attempt, and this report does not claim: external API hardening (F5), the
backup-portability product question (F6), dead-code removal (F3/F8),
orphan-on-delete cleanup (N10), multi-instance safety (N8), or completing
the audit-trail relabeling (N4). Those are Stage 2's starting list, with F5
elevated ahead of the rest for the reason above.

---

## 13. Stage 2A — F5, unauthenticated write endpoints (2026-09-14)

**Instruction:** trace the full request path, establish the real security
model, and prefer a central fix over patching the four named routes.

### 13.1 The full trace, answered

1. **Bind interface:** `"127.0.0.1:9001"` — a string literal in
   `api_server.rs`, `constants.rs`, and referenced by `telegram_bot.rs`. No
   env var, no settings field, no `0.0.0.0` anywhere in the codebase.
2. **Loopback-only in every configuration:** yes — it cannot be anything
   else without a code change.
3. **Reachable by local browsers/processes:** yes. Loopback binding
   restricts *where* a caller can be (this machine), not *what kind* of
   caller it is — any browser tab open on the machine can reach it exactly
   as any other local process can.
4. **Intended purpose of the API key:** optional hardening, applied to three
   endpoints. The direct-integration routes were deliberately left off it
   with the reasoning "localhost-only by design, don't need auth overhead" —
   a reasoning that conflates "not reachable from the internet" with "only
   reachable by trusted tools," which loopback binding does not provide.
5. **Routes that enforce it:** `/v1/chat/completions`,
   `/v1/notebook/chat/completions`, `/v1/notebook/analyze` — *when* a key is
   configured.
6. **Routes that bypassed it entirely (pre-fix):** `/v1/tasks`, `/v1/notes`,
   `/v1/transmittals`, `/v1/email-register` — no middleware layer at all,
   confirming F5 exactly as described.
7. **Other routes with the same pattern:** none — `grep` for
   `\.route\(|Router::new\(\)|axum::serve|TcpListener::bind` across all of
   `src-tauri/src` returns exactly one file, `api_server.rs`. It is the
   entire HTTP surface. `/v1/dashboard` is also unauthenticated but is
   GET-only with no side effect; kept as-is (§13.2).
8. **Does `text/plain` genuinely bypass preflight:** yes, both by spec and
   by E4's empirical proof against the live binary. `text/plain` is a CORS
   "simple" content-type value, so a cross-origin `fetch()` sending it never
   triggers a preflight. The two handlers using axum's `Json<T>` extractor
   (`/v1/chat/completions`, `/v1/notebook/analyze`) were **never** exploitable
   this way — `Json<T>` already rejects a non-JSON content type internally.
   The defect is exactly the five handlers that take raw `axum::body::Bytes`
   instead, for a real, documented, unrelated reason: PowerShell 5.1 on
   Icelandic Windows can send a Windows-1252 body while still claiming
   `application/json`, and `String::from_utf8_lossy` recovers from that.
   `Json<T>` cannot be swapped in without losing that recovery.
9. **Does Tauri/WebView2 change the threat model:** no. The in-app AOG page's
   own browser `fetch()` calls are *why* CORS exists on this server at all
   (confirmed by the existing code comment) — `tauri.localhost` is correctly
   allowlisted for that legitimate caller. The threat is an unrelated browser
   tab on the same Windows machine; Tauri provides no isolation from that.
10. **GET endpoints — intentional or accidental:** `/health`/`/v1/models` are
    conventional and inert. `/v1/dashboard` returns real project/task data
    and is intentionally public per its own comment — but unlike a write, a
    cross-origin GET's response is blocked from being *read* by the existing
    CORS origin check, so there is no exfiltration path even though the
    query runs. Left unchanged; recorded in the matrix for Stage 2B.

**The finding that reordered the fix, found while answering Q4/Q5:**
`get_api_key_from_settings()` reads `GUNNARS_API_KEY` (env var, "for quick
testing") or `user_preferences.api_key` — and nothing in the entire
repository ever *writes* that preference. No Settings UI, no IPC command, no
code path. **No real user can configure this key today.** So
`api_auth_middleware` always takes its "no key configured — allow all"
branch for every shipped installation, meaning even the three routes that
already carried the middleware are unauthenticated in practice. The
content-type/CORS-preflight gap — not the auth-middleware placement — is
what actually exposes real installations, which is why it is fixed as the
primary defense below rather than as a secondary hardening step.

### 13.2 The invariant and the central fix

> When API authentication is enabled, every protected API operation must
> enforce it at a central boundary regardless of route implementation or
> content type. And independent of whether authentication is configured at
> all, no cross-origin browser request may execute a state-changing
> operation on this server.

Two layers, both applied to one router group rather than four call sites:

1. **`require_json_content_type`** (new middleware, `api_server.rs`) —
   rejects any write whose `Content-Type` is not `application/json` with
   `415`. This is the fix that protects real installations *today*,
   independent of the API-key gap above: `application/json` is not a CORS
   "simple" value, so requiring it forces a genuine cross-origin write
   through a preflight, and the server's existing `is_local_origin` CORS
   predicate then refuses that preflight for any non-local origin — the
   browser never sends the real request. A genuine local caller (ZeroClaw,
   Telegram's own `reqwest` client, curl) is unaffected: none of them are
   browsers, so none of them are subject to CORS at all, and every real JSON
   client already sets this header.
2. **Router restructuring (`build_router()`, extracted from `start()` so
   tests can drive it without a socket)** — the route split is now genuinely
   read vs. write instead of "three original endpoints vs. everything else."
   `public_routes` is exactly the three GET, no-side-effect endpoints.
   Every route that mutates state — the three original plus the four direct
   endpoints — is in one `write_routes` group carrying both
   `require_json_content_type` and `api_auth_middleware`. A future write
   route joins `write_routes` and is protected by construction; it cannot be
   miscategorized into the public group the way the four direct endpoints
   were, because there is no longer a public group with a write in it to
   accidentally imitate.

Not done, deliberately: no rewrite of the handlers' raw-`Bytes` body
reading (the lossy-UTF8 recovery is a real, separate fix and stays); no
change to `/v1/dashboard`'s public GET status (§13.1 Q10); no attempt to
build a Settings UI for the API key (a feature addition, out of scope for a
security fix — flagged in §13.4 for a product decision instead).

### 13.3 Regression and runtime proof

Eight tests drive the **real** router through
`tower::ServiceExt::oneshot(build_router(), request)` — the actual CORS,
content-type and auth middleware stack, not `api_auth_middleware` unit-tested
in isolation — and assert on the row count in a real on-disk SQLite DB, not
only the HTTP status:

- valid authenticated JSON request succeeds, row is written
- missing credential → 401, nothing written
- invalid credential → 401, nothing written
- `text/plain` cannot bypass auth (auth configured) → 415, nothing written
- `text/plain` cannot bypass when auth is **disabled** → 415, nothing
  written — the case that matters for every real install per §13.1
- `text/plain` rejected on a second, different write route
  (`/v1/email-register`) — proving the fix is centralized, not aimed at one
  route
- no-key-configured mode still allows a genuine JSON write — the fix does
  not turn "no key configured" into "nothing works"
- the genuinely public GET routes are unaffected

**Non-vacuousness, checked directly rather than assumed:** since the fix and
its tests live in the same file, `git stash` would remove both. Instead the
production fix was reverted in place (router restructured back to its
pre-fix shape, `require_json_content_type` left unwired) with a backup of
the fixed file held aside, the same 8 tests re-run, and the fix restored
from the backup afterward:

```
test result: FAILED. 3 passed; 5 failed
  FAILED  invalid_credential_is_rejected_and_writes_nothing
  FAILED  missing_credential_is_rejected_and_writes_nothing
  FAILED  text_plain_content_type_cannot_bypass_auth
  FAILED  text_plain_content_type_cannot_bypass_on_a_different_route
  FAILED  text_plain_content_type_cannot_bypass_when_auth_is_disabled
```

Exactly the five tests that assert the specific defect fail pre-fix; the
three that pass either way (a valid JSON+auth request, the no-key-genuine
case, and the untouched public routes) correctly stay green regardless,
since `/v1/tasks` was simply public before the fix and those three never
depended on the routing change to begin with.

**Full baseline, re-run fresh after restoring the fix:**

- `cargo test -- --skip export_bindings --test-threads=1` — **83 passed** (75
  Stage-1 baseline + 8 new), 0 failed, 4 ignored (unchanged data-gated
  drills).
- `npx tsc --noEmit` — 0 errors.
- `npx vitest run` — **1446/1446** — unchanged, as expected for a Rust-only
  change.

### 13.4 What this does and does not close

**F5 is closed** for the specific pattern it named (write routes bypassing
auth) and, more importantly, for the actual live exposure (CORS-simple-
request writes, which worked regardless of auth configuration). Both are now
provably blocked at the real middleware layer.

**Left open, explicitly, for a product decision rather than assumed:** the
API key feature has no way for a real user to turn it on. Two honest paths
forward, not decided here: (a) build the missing Settings UI/IPC command so
the optional auth this code already implements becomes reachable, or (b)
if the API key was never meant to be user-facing and loopback + the new
content-type/CORS gate is judged sufficient on its own, remove the dead
`api_key`-checking branch and the `GUNNARS_API_KEY` env var to stop the code
implying a protection that does not exist for any real installation. Not
decided here because it is a scope/product call, not a bug fix.

`/v1/dashboard` remains intentionally public and unauthenticated (§13.1 Q10)
— carried into the Stage 2B API-surface matrix rather than re-litigated here.

---

## 14. Stage 2B — complete API surface audit (2026-09-15)

**Instruction:** inventory and verify the entire externally reachable HTTP
surface, confirm Stage 2A's invariant holds consistently, establish the
read-side equivalent, and test project isolation with real HTTP requests
against a real database — not a documentation pass.

### 14.1 Complete route inventory

`api_server.rs` is confirmed the **entire** HTTP surface — `grep` for
`\.route\(|Router::new\(\)|axum::serve|TcpListener::bind` across all of
`src-tauri/src` returns exactly this one file (re-confirmed this stage).
Ten routes, no more:

| Method | Path | Purpose | R/W | Handler | Expected caller | Auth | Content-Type | CORS | Project scoping | Public/Protected |
|---|---|---|---|---|---|---|---|---|---|---|
| GET | `/health` | Health check | R | `health` | any local tool | none | n/a | local-origin only | n/a | Public (intentional) |
| GET | `/v1/models` | OpenAI-compat model list (static) | R | `list_models` | OpenAI-style clients | none | n/a | local-origin only | n/a | Public (intentional) |
| GET | `/v1/dashboard` | Portfolio-wide snapshot, all projects | R | `handle_dashboard` | ZeroClaw | none | n/a | local-origin only (response-read blocked for foreign origins — verified §14.4) | deliberately global, no project filter | Public (intentional, read-only, response-exfiltration blocked by CORS) |
| POST | `/v1/chat/completions` | AOG neutral assistant, no CRUD | neither | `handle_aog_chat_completions` | ZeroClaw | optional key | enforced (`Json<T>` + middleware) | local-origin only | n/a — no action blocks parsed | Protected |
| POST | `/v1/notebook/chat/completions` | Atlas chat, full CRUD via action blocks | W | `handle_notebook_chat_completions` | Telegram bot, ZeroClaw | optional key (Telegram sends none — §14.6) | enforced (raw `Bytes` + middleware, lossy-UTF8 preserved) | local-origin only | **inherits Stage 1 in full** via `renderer_bridge::execute_via_renderer` → `toolExecutor.execute()` (§14.3) | Protected |
| POST | `/v1/notebook/analyze` | Catch-Up extraction from text/image | W | `handle_catchup_analysis` | Telegram bot, ZeroClaw | optional key | enforced (`Json<T>` + middleware) | local-origin only | same inheritance (§14.3) | Protected |
| POST | `/v1/tasks` | Direct task create, no AI | W | `handle_direct_task_create` | ZeroClaw | optional key (now actually enforced — Stage 2A) | enforced (Stage 2A) | local-origin only | **fixed this stage** — `resolve_project_reference`, exact-match-or-refuse | Protected |
| POST | `/v1/notes` | Direct note create, no AI | W | `handle_direct_note_create` | ZeroClaw | optional key | enforced | local-origin only | fixed — empty allowed (unscoped note is a real feature), non-empty resolved-or-refused | Protected |
| POST | `/v1/transmittals` | Direct transmittal create | W | `handle_transmittal_create` | ZeroClaw | optional key | enforced | local-origin only | fixed | Protected |
| POST | `/v1/email-register` | Direct email-intel note create | W | `handle_email_register` | ZeroClaw | optional key | enforced | local-origin only | fixed | Protected |

### 14.2 Security classification and confirmed findings

- **Stage 2A's invariant holds under the broader audit.** Every write route
  is in the single `write_routes` group carrying both
  `require_json_content_type` and `api_auth_middleware`; there is no route
  outside it. No additional missing-auth route was found.
- **No debug/test endpoints reachable in release builds.** `grep` for
  `cfg(debug_assertions)` in `api_server.rs` returns nothing; `main.rs`
  calls `api_server::start` unconditionally, with the same hardcoded
  `"127.0.0.1:9001"` in every build profile — confirmed by reading the
  call site directly, not assumed.
- **No server-binding difference between dev and release** — same file, same
  literal, no `#[cfg]` branching anywhere near it.
- **Mutations are not reachable through GET or an unexpected method** —
  proven with a real router test (§14.4), not assumed from the route table:
  a GET to a POST-only path never reaches a handler.
- **`require_json_content_type` needed to become method-aware.** Written in
  Stage 2A to apply to every request reaching `write_routes`, it rejected a
  bodyless GET with 415 before axum's own routing could report the more
  correct 405 for a method mismatch — caught by the new GET-to-`/v1/tasks`
  test failing with the wrong status code, not a security gap (either
  response code correctly blocks the mutation) but worth the one-line fix
  for accurate diagnostics: the middleware now passes non-POST requests
  straight through to axum's routing.
- **CORS preflight actually enforces the origin check**, proven directly
  rather than reasoned about: a preflight from a foreign origin receives no
  `Access-Control-Allow-Origin` header (so the browser never sends the real
  request), and the same preflight from `http://tauri.localhost` does.

### 14.3 Project-scoping assessment — the key positive finding

**The three chat/analyze write routes inherit Stage 1's protections in
full, transitively, with no new gap.** `handle_notebook_chat_completions`
and `handle_catchup_analysis` both dispatch every parsed action block
through `renderer_bridge::execute_via_renderer(tool_name, args, …)` — the
exact same bridge that hands off to the renderer's `toolExecutor.execute()`,
which is where every Stage 1 fix lives (`resolveTargetProject`, the sandbox
gate, `wasApplied`, `claimCheck`, duplicate-creation guards). Nothing in
`api_server.rs` re-implements or bypasses that resolution for these two
routes.

This matters concretely for `handle_catchup_analysis`: it passes a
caller-supplied `project_id` straight through with **no local validation of
its own** — if the caller sends a syntactically-UUID-shaped id that does
not exist, this handler does not catch it. Verified this is still safe by
re-reading `toolExecutor.ts::resolveTargetProject` (not by asserting it from
memory): its first tier is

```ts
if (rawId && looksLikeUuid(rawId)) {
  if (projects.some((p) => p.id === rawId)) {
    return { kind: 'resolved', id: rawId, source: 'explicit' };
  }
}
```

— a UUID-shaped id that does not match any real project in the live list
falls straight through this tier (the condition is false) to the
context/`lastCreatedProjectId`/only-project tiers, and if none of those
resolve either, returns `unresolved`, which `create_task` and every other
handler refuses with the `wasApplied()` contract sentence. **A bad id from
this route cannot silently create an orphaned row** — it is caught
downstream, by design, exactly where Stage 1 put the check. This is a
verified-safe finding, not a new test: exercising it end-to-end would
require a live renderer, which is the same Level-B/Level-C boundary Stage
1's native-E2E design section already drew.

**The four direct-create routes do NOT have this inheritance — a real,
separate write path.** They call Rust commands (`task_create`, `note_create`,
`transmittal_create`) directly, entirely bypassing `toolExecutor.ts`. This
is a deliberate architectural choice, not an oversight — their own doc
comments say "no AI required," a genuine fast path — but their project-id
resolution had never received any equivalent of Stage 1A's fix, because
Stage 1 was scoped to the TypeScript executor and these routes never go
through it. That gap is what produced the defect below.

### 14.4 New defect found and fixed (P2 — data integrity, not an auth bypass)

**`project_get_by_name`** (`entities.rs`) did a substring `LIKE '%name%'`
match with `LIMIT 1` and **no ambiguity check**, called from all four
direct-create handlers. Two concrete failure modes, both reproduced:

1. A caller's reference that is a genuine substring of a real project's
   name — but not an exact match to any project — silently resolved via
   the `LIKE` instead of being refused. `"Menningarhúsið"` is not the full
   stored name (`"Menningarhúsið í Skagafirði"`) of the test fixture, and
   matched it anyway.
2. When resolution failed entirely (no UUID match, no name match), all four
   handlers fell through to `req.project_id.clone()` — using the caller's
   **raw, unresolved string as the row's actual `project_id`** — creating a
   row invisible to every project-scoped view in the app, immediately
   orphaned on creation. This applied to BOTH an unresolvable name AND a
   syntactically-UUID-shaped id that simply did not exist — the UUID path
   had no existence check at all.

Severity: **P2**, same tier as N10 — a real data-integrity defect, not a
security bypass (loopback-bound, now content-type/auth-gated same as
everything else; the damage is corrupted/orphaned local data, not
unauthorized access or exfiltration).

**Fix**, matching the codebase's established resolve-exactly-or-refuse
convention (`targetResolution.ts`) rather than inventing new semantics:

1. `project_get_by_name` rewritten to an **exact**, case-insensitive,
   trimmed match — no substring fallback. Verified nothing else in the
   codebase wants the old fuzzy behaviour: it is not a registered Tauri
   command (no frontend search UI depends on it), and its only 7 call
   sites (4 in `api_server.rs`, 3 in `settings.rs::execute_crud_action`,
   found while tracing this) all want "resolve this exact reference, or
   fail." A single, centrally-located fix corrects all 7 at once.
2. New `resolve_project_reference()` helper in `api_server.rs`: UUID-shaped
   → verified via `project_get` (existence now checked, previously wasn't)
   → `Ok(Some(id))` or a refusal; non-UUID → exact name match via the fixed
   `project_get_by_name` → `Ok(Some(id))` or a refusal; empty → `Ok(None)`
   (the caller decides whether that's acceptable — only `/v1/notes` allows
   an unscoped note, matching its existing product behaviour). Wired into
   all four handlers, replacing their duplicated inline resolution.
3. New `status_for_create_error()`: a resolution refusal is the caller's
   fault, mapped to 400 instead of the generic 500 every other backend
   error already got — a real API caller can now tell "you named a project
   that doesn't exist" apart from "something broke."

### 14.5 Regression proof

16 tests total in `api_server::`, all driving the real router via
`tower::ServiceExt::oneshot` against a real on-disk SQLite database — 8 from
Stage 2A plus 8 new this stage (`project_reference_tests`: exact UUID lands
in the right project and not the other; exact name likewise; a nonexistent
name refused with 400 and zero rows; a nonexistent UUID-shaped id refused
with 400 and zero rows; the partial-name regression itself refused; empty
`project_id` refused for task-create; plus `security_tests`: wrong method
on a write route never dispatches, CORS preflight denies a foreign origin
and allows the local one).

**Non-vacuousness checked directly for both fixes in this stage** (same
revert-in-place-with-a-backup technique as Stage 2A, since fix and test
share a file):

- The substring-match fix: `project_get_by_name`'s SQL reverted to the old
  `LIKE '%name%'` pattern in place, tests re-run — exactly
  `partial_project_name_no_longer_silently_resolves` fails (5 passed, 1
  failed), the other five project-reference tests correctly stay green
  since they don't depend on the substring behaviour. Fix restored,
  confirmed identical to before via `git diff`.
- Stage 2A's original CSRF fix was re-verified as part of the full 16-test
  run remaining green throughout this stage's changes — no regression to
  the routing/middleware stack from the additional project-resolution
  logic layered inside the handlers.

**Full baseline, re-run fresh:** `cargo test -- --skip export_bindings
--test-threads=1` — **91 passed** (83 Stage 2A baseline + 8 new), 0 failed,
4 ignored (unchanged data-gated drills). `npx tsc --noEmit` — 0 errors.
`npx vitest run` — **1446/1446** unchanged (no TypeScript touched this
stage — `git diff --stat` confirms exactly `api_server.rs` and
`entities.rs`).

### 14.6 Remaining API risks — noted, not blocking

**(a) `settings.rs::execute_crud_action` is a real, live, parallel write
path outside this stage's declared HTTP-surface scope, and was not fixed.**
Found while tracing `project_get_by_name`'s call sites: this function —
reachable via the `job:create` Tauri IPC command, which `CatchUp.tsx` calls
for any pasted/attached content over 50 KB — is the exact
`execute_crud_action` pattern `CLAUDE.md`'s "There is ONE assistant, and now
ONE executor" section documents as already replaced for Telegram (routed
onto `renderer_bridge` instead). It survives here as a second, unguarded
implementation: no sandbox/trust-level check, no duplicate-creation guard,
no `wasApplied` honesty. It shares `project_get_by_name`, so it benefits
from this stage's exact-match fix automatically — but it has its own
separate fallback-to-raw-string-as-id logic on a failed lookup that this
stage did not touch, since `job:create` is an IPC command, not an HTTP
route, and is out of this stage's declared scope. **Not a blocker for this
stage**: it cannot bypass auth or leak data, and the exposure is bounded to
corrupting the `project_id` on large Catch-Up jobs specifically. Recommend a
dedicated future stage — either migrate this path onto `renderer_bridge`
the way Telegram's was, or apply the same narrow resolve-or-refuse fix
locally.

**(b) Telegram's own internal calls send no `Authorization` header.**
`telegram_bot.rs`'s `reqwest` client calls `/v1/notebook/chat/completions`
and `/v1/notebook/analyze` with no Bearer token at all. This is invisible
today because — per §13.1's finding — no real user can configure the API
key anyway. But it means: the moment a future Settings UI makes that key
configurable (§13.4's deferred product decision), turning it on would break
Telegram's own integration until `telegram_bot.rs` is updated to send it.
Not introduced this stage; flagged here so whoever builds that UI does not
rediscover it live.

### 14.7 What was NOT changed, deliberately

No rewrite of `execute_crud_action` or the `job:create` path (§14.6a — out
of HTTP-surface scope). No change to the (still-unreachable) API key
feature (§13.4's product decision, unchanged). No change to
`/v1/dashboard`'s public status — re-confirmed intentional and low-risk,
not re-litigated. No broadening into a general Rust command audit —
`project_get_by_name`'s fix was applied because it is the shared root
cause of a reproduced defect, not because every function touching a
project id was swept.

**STAGE 2B COMPLETE — no HTTP API blockers remain.** Both items in §14.6
are real and worth a future stage, but neither is externally triggerable
the way F5 was, and neither bypasses authentication or leaks data — they
are IPC-path and latent-configuration risks, not live HTTP API defects.

---

## 15. Stage 2C — project deletion / orphan integrity (N10) (2026-09-15)

**Instruction:** determine what project deletion actually means in this
product, re-derive the real schema state rather than trust the prior
audit's inventory, and establish deterministic, intentional semantics for
every piece of project-scoped data — not a reflexive `ON DELETE CASCADE`
sweep.

### 15.1 Product contract

**A — permanent hard deletion.** Derived from the actual confirmation
dialog text (`project.json`), not assumed:

> "Are you sure you want to delete \"{{name}}\"? This will also delete all
> associated tasks, notes, and events. This action cannot be undone."

This is an explicit product statement: deletion is meant to be total and
irreversible. It only names tasks/notes/events — written when the app had
fewer registers — but the shape of the promise (permanent, cascading,
undoable-never) is unambiguous. Corroborating evidence: the app already
has a separate, established soft-delete mechanism — `status: 'archived'`
— for the reversible use case (`CLAUDE.md`'s own history: "Atlas could not
shelve a project" was fixed by adding `archived` as a real status).
Delete's job is specifically to be the non-reversible action archive
already isn't. `AiAuditPanel`'s undo-via-recreate for an Atlas-issued
`delete_project` recreates only the project **shell**, not its dependent
data, consistent with "the data is really gone, only the project's own
row can be un-deleted."

### 15.2 Complete project-scoped table inventory — re-derived, not trusted

The prior audit's "13 of ~40 tables lack a project FK" was **re-derived
empirically** this stage via a schema-introspection probe (`PRAGMA
foreign_key_list` against a fully-migrated real schema, not grep on
`CREATE TABLE` text) — because a declared `REFERENCES` clause only matters
if SQLite is actually enforcing it. It is: `PRAGMA foreign_keys = ON` is
set on the production connection (`database.rs`'s `init_database` and its
reconnect path both set it). Result: **40 tables carry a `project_id`
column.** N10's count was right; its prose read as if the cleanup problem
were largely unaddressed, which this re-derivation disproves for 27 of the
40 (§15.4).

| Behavior | Count | Tables |
|---|---|---|
| FK → `projects`, `ON DELETE CASCADE` (already correct) | 21 | `tasks`, `notes`, `rfis`, `change_orders`, `transmittals`, `project_deliverables`, `project_finance_rows`, `project_disciplines`, `project_briefs`, `project_knowledge_bases`, `scaffold_sessions`, `time_entries`, `cost_analytics`, `ai_contexts`, `ai_conversations`, `entity_links`, `procurement_packages`, `coordination_milestones`, `coordination_interfaces`, `coordination_readiness`, `scheduled_intents` |
| FK → `projects`, `ON DELETE SET NULL` (detach, preserve — already correct) | 6 | `events`, `assets`, `atlas_memory`, `cost_estimates`, `email_intel`, `meeting_minutes` |
| No enforced FK — **the real orphan risk, all 13 hand-classified below** | 13 | `project_risks`, `project_submittals`, `project_health_history`, `workflow_rules`, `meeting_intelligence`, `agent_approvals`, `agent_questions`, `site_photos`, `agent_action_log`, `agent_feedback`, `procurement_bidders`, `discipline_monthly_plan`, `discipline_monthly_actuals` |

### 15.3 Ownership classification (the 13)

**PROJECT-OWNED — CASCADE (8, fixed this stage):**

- `project_risks`, `project_submittals` — contractual registers, exactly
  N10's own named example, matching how their sibling registers
  (`rfis`, `change_orders`) already cascade declaratively.
- `project_health_history` — a computed health-trend snapshot; meaningless
  once the project it trends no dashboard can show it for is gone.
- `meeting_intelligence` — AI analysis derived from a project's meetings;
  unlike the raw `meeting_minutes` (SET NULL, preserved as history), this
  is a derived artefact with no independent value once its project is gone.
- `agent_approvals` — **live pending state**, not history: confirmed by
  reading `agent_approval_delete(id)`, called on resolution — a row still
  present means a decision is still awaited. A stale approval card for a
  deleted project is dangerous machine state (something could still click
  Approve), not a record worth keeping.
- `agent_questions` — same shape as approvals: unanswered rows are live,
  actionable prompts; deleted alongside the project rather than split into
  answered/unanswered, since a dangling actionable card is the safety risk
  this stage is closing.
- `site_photos` — project-owned content; see §15.7 for the filesystem
  caveat this one carries.
- `workflow_rules` — **CASCADE, deliberately not SET NULL**, and this is
  the one genuine subtlety in the whole set: `project_id` is already
  nullable, and NULL already has a *different* meaning for this table —
  "applies to every project" (a global automation rule). Setting it to
  NULL on delete would silently turn a project-specific rule into a
  global one, the opposite of detaching it. Deleting it outright is the
  only correct option.

**HISTORICAL/AUDIT — retained, NOT touched (2):**

- `agent_action_log`, `agent_feedback` — both carry a **denormalized
  `project_name`** column alongside `project_id` (confirmed by reading
  the `CREATE TABLE` text), which only makes sense if the design intent
  was for the row to stay independently readable after `project_id` goes
  stale — the same intent the FK-based SET NULL tables express for other
  historical records, just without a nullable column to express it with
  (`project_id` is `NOT NULL DEFAULT ''` on both). This is Atlas's audit
  trail; losing it when a project is deleted would defeat its purpose.

**Already transitively protected — verified, not assumed (3):**

- `procurement_bidders` — no direct FK to `projects`, but its `package_id`
  column **does** carry `REFERENCES procurement_packages(id) ON DELETE
  CASCADE`, and `procurement_packages` itself cascades from `projects`.
  SQLite supports multi-level cascade chains, so a bidder is already
  cleaned up transitively. Verified with a populated fixture in this
  stage's test, not assumed from reading the schema.
- `discipline_monthly_plan`, `discipline_monthly_actuals` — same shape,
  via `discipline_id REFERENCES project_disciplines(id) ON DELETE
  CASCADE`, itself cascading from `projects`. Also verified by test.

No schema migration was needed for any of the 13 — the fix is entirely in
`project_delete`'s own transaction (§15.5).

### 15.4 Pre-fix runtime evidence

Reproduced directly, against a populated fixture (Project A: one row in
every category above; Project B as an untouched control), by temporarily
reverting `project_delete` to its original bare `DELETE FROM projects`
and running this stage's own regression test against it:

```
thread '...deleting_a_populated_project_leaves_no_orphan...' panicked:
assertion `left == right` failed: project_risks must be empty for the deleted project
  left: 1
 right: 0
```

The suite aborts at the first table checked (Rust's `assert_eq!` panics
immediately) — it would have found the same orphaning in all 13 un-fixed
tables had the loop continued, exactly as N10 described.

### 15.5 Implementation

`project_delete` (`entities.rs`) now runs inside **one transaction**,
reusing `database::with_transaction()` — an existing helper, not new
machinery, already used elsewhere in this codebase (`knowledge.rs`).
Eight explicit `DELETE ... WHERE project_id = ?1` statements (the 8
CASCADE-classified tables from §15.3) run before the final `DELETE FROM
projects`; if any statement fails, the whole transaction rolls back rather
than leaving a half-cleaned database. `agent_action_log` and
`agent_feedback` are pointedly **absent** from this list — their exclusion
is the deliberate part of the fix, documented inline with the same
reasoning as §15.3.

**Adjacent defect found and fixed while tracing the delete path (not itself
N10, but directly relevant to Stage 2C's test item F — "deleting an
unknown project must not report success"):** `toolExecutor.ts`'s
`delete_project` tool handler called `project:delete` and unconditionally
returned "Successfully deleted project", **never reading the rows-affected
count** Stage 1I's fix already made available — the exact `wasApplied()`
contract violation Stage 1I closed for `task_delete`/`note_delete`/etc.,
missed here because this call site wraps the IPC call directly rather than
through the audit panel Stage 1I touched. Its two other early-return
refusal paths ("could not find project…") also lacked
`metadata.notApplied` and the "Nothing was changed." sentence
`wasApplied()` reads. Fixed: all three paths now honour the contract. The
same gap existed in the two **UI** delete buttons (`ProjectCard.tsx`,
`ProjectDetail.tsx`) — both called `project:delete` and showed a success
toast unconditionally; both now check the returned count and show an
error instead of navigating away / clearing the card when nothing was
actually deleted.

### 15.6 Transaction / data-integrity model

One `BEGIN IMMEDIATE` / `COMMIT` (or `ROLLBACK` on any error) spans every
cleanup statement and the final project delete — `with_transaction`'s
existing, already-tested behavior, not reinvented. A failure partway
through (a locked table, a constraint violation) leaves the database
exactly as it was before the call, never half-cleaned. No new migration
was required (§15.3), so none of Stage 1H's "never advance `user_version`
on a failed required schema operation" concerns apply here — this fix
touches no schema, only a command's runtime behavior.

### 15.7 Atlas / autonomy lifecycle — checked item by item

- **`scheduled_intents`** — already `FK ... ON DELETE CASCADE`; verified
  by test that a scheduled intent for the deleted project is gone, so no
  reminder can fire for a project that no longer exists.
- **`agent_approvals`** — now CASCADE (§15.3); no pending approval can be
  actioned against a deleted project.
- **`workingSet`** — already cleared on a project change by Stage 1G;
  navigating away from a just-deleted project (both UI delete paths
  navigate to `/projects` or call `onProjectDeleted`) triggers the same
  `getContext` project-change clear. No new work needed; verified by
  re-reading Stage 1G's condition, not re-tested here since Stage 1G
  already tests project-change clearing generically.
- **Autonomous observation** — `observationLayer.ts` calls `project:list`
  fresh at the top of every cycle, with no caching; a deleted project
  simply stops appearing on the very next cycle. No stale-list risk.
- **Active conversations mutating a deleted project** — already
  structurally impossible: `resolveTargetProject` (Stage 1A) validates a
  UUID-shaped `projectId` against the live `project:list` result before
  using it; a deleted project's id fails that check and falls through to
  refusal.
- **Memories** — `atlas_memory` detaches via SET NULL rather than
  cascading (§15.2), which raised the question of whether a
  now-unscoped memory could leak into an unrelated project's planning
  context. Checked directly: `loadRelevantMemories()` was **already**
  calling `ipc.atlasMemory.list()` with no project filter at all,
  applying only a small `projectBoost` score for the CURRENT project — a
  memory from any other project (deleted or not) was always rankable
  into another project's top-N. This is pre-existing design, unrelated to
  and unaffected by this stage's fix; noted here rather than silently
  passed over, but not fixed, as it is a Stage 2C-adjacent finding about
  the memory system generally, not about project deletion specifically.

### 15.8 Filesystem behavior

`site_photos` rows carry a real `file_path` to an image on disk. This
stage's fix deletes the **rows**; it deliberately does **not** delete the
underlying **files**. Per the instruction's own guidance ("do not delete
user files merely because DB rows disappear unless that is the
established contract") and this codebase's existing caution around file
deletion, there is no established contract for deleting site-photo files
on project delete, and building one safely (path confinement checks,
error handling, confirming no other reference exists) is a materially
larger and riskier change than the data-integrity fix this stage is
about. **Documented limitation, not a silent gap**: deleting a
project with site photos leaves those image files orphaned on disk
indefinitely. `backup.rs` coverage is unaffected — coverage is derived
from `sqlite_master`, so a future backup simply won't include the
now-deleted rows, exactly as intended.

### 15.9 Regression proof

**Rust** (`entities.rs::project_delete_integrity_tests`, 3 tests, driving
the real `project_delete` command against a real on-disk SQLite DB):

- `deleting_a_populated_project_leaves_no_orphan_and_does_not_touch_project_b`
  — populates Project A across all 21 categories from §15.2/15.3 (direct
  CASCADE, transitive CASCADE, the 8 explicitly-cleaned tables, the 2
  retained audit tables) plus a control Project B; deletes A; asserts
  every A-owned table is empty for A, `agent_action_log`/`agent_feedback`
  rows for A **survive**, Project B and its task are untouched, and a
  reusable **portfolio-wide orphan sweep** (`assert_no_project_owned_orphans`,
  scanning all 36 non-audit project-owned tables for any row whose
  `project_id` points to a nonexistent project) finds zero.
- `deleting_an_unknown_project_reports_zero_not_success` (test item F).
- `repeated_delete_is_deterministic_and_honest` (test item G) — first call
  reports 1, the second (now a no-op) reports 0, never both 1.

Non-vacuousness: the production fix was reverted to the original bare
delete in place (backup held aside), all 3 tests re-run — the populated-
project test fails exactly as shown in §15.4, the other two still pass
(they don't depend on cascade cleanup); fix restored and confirmed
identical via `git diff`.

**Vitest** (`projectDeleteIntegrity.test.ts`, 3 tests, driving the real
`toolExecutor.execute()` against a mocked `tauriAdapter`): a zero-rows
response from `project:delete` is not reported as success; a genuine
delete is; an unresolvable project name is refused before `project:delete`
is even called. Non-vacuousness: `toolExecutor.ts` held no other
uncommitted changes this session (`git status` checked first), so `git
stash` safely isolated the fix; the two behavior-specific tests failed
against the stashed-out code, the third (genuine-delete-succeeds, which
was already correct before this stage) stayed green; `git stash pop`
restored the fix, all 3 confirmed green again.

**Full baseline, re-run fresh:** `cargo test -- --skip export_bindings
--test-threads=1` — **94 passed** (91 Stage-2B baseline + 3 new), 0
failed, 4 ignored (unchanged data-gated drills). `npx tsc --noEmit` — 0
errors. `npx vitest run` — **1449/1449** (1446 + 3 new). Production
`gunnars.db` confirmed untouched (mtime still Sep 11 11:42) — every test
in this stage ran against a scratch temp-directory SQLite file, never the
real database.

### 15.10 Remaining risks — noted, not blocking

- **Orphaned `site_photos` image files on disk** (§15.8) — a documented,
  deliberate limitation, not a silent gap. Fixing it safely is a larger,
  separate piece of work (file-deletion safety, path confinement,
  confirming no other reference) than this stage's data-integrity scope.
- **Cross-project memory visibility via `loadRelevantMemories`'s unfiltered
  `list()` call** (§15.7) — real, but pre-existing and unrelated to
  project deletion specifically; noted for whoever next touches the
  memory system, not fixed here.
- **No simulated mid-transaction failure test.** `with_transaction`'s own
  rollback behavior is exercised by its existing use elsewhere in the
  codebase; this stage reused it rather than re-proving a general-purpose
  helper's own correctness, consistent with "do not broaden scope
  unnecessarily."

**STAGE 2C COMPLETE — project lifecycle/data integrity verified; no
blocker remains.** Both items in §15.10 are real but neither is a live
data-integrity gap in the delete path itself: the file orphaning is
documented and bounded (disk space only, no corruption, no wrong-project
attachment), and the memory-visibility finding is pre-existing behavior
this stage did not introduce and did not worsen.

---

## 16. Stage 2D — single-instance / concurrent database and runtime safety (N8) (2026-09-15)

**Instruction:** determine what the app currently permits when more than
one process touches the same runtime/database, establish the intended
product contract first, and fix duplication at its actual source rather
than assuming "prevent a second process" is automatically correct.

### 16.1 Product instance model

**A — exactly one application instance per user/database**, derived from
the code rather than assumed. Nothing in the pre-existing app suggested
otherwise: no window-management code for multiple windows sharing one
runtime, no IPC design for a second process to coordinate with a first,
and several resources are unambiguously single-owner in their own right —
one `Connection` pair guarded by a global `Mutex` (`database.rs`), one
llama-server child process bound to a fixed port, one API server bound to
a fixed port, one Telegram bot poller. The app had simply never had a
*deliberate* mechanism enforcing (A); it had the resource shape of (A)
without the guard.

### 16.2 Singleton resource inventory

| Resource | Owner today | Classification |
|---|---|---|
| SQLite connection pair (`DB`, `DB_READ`) | one global `Mutex`, per-process | must be singleton |
| Migrations (`run_migrations`) | runs once at `init_database` | must be singleton |
| llama-server child process (port 8080) | spawned by `ensure_llama_server_started` | must be singleton |
| API HTTP server (port 9001) | `api_server::start`, bind-retry-then-disable | must be singleton |
| Telegram bridge | `telegram_bot::auto_start_if_configured` | must be singleton |
| Ingest worker | `ingest_worker::start_worker` | must be singleton |
| Scheduled backup | `scheduled_backup::start` | must be singleton |
| Scheduled-intent runner (renderer) | `intentRunner.ts`, per-renderer | must be singleton (no renderer without a window) |
| Autonomous Atlas loop (renderer) | `AutonomousAgent.ts`, per-renderer | must be singleton (same) |
| Working set (renderer, in-memory) | module-level `Map`, per-renderer | must be singleton (same) |
| Action/audit log writes | `database::execute` through the shared connection | safe — serialized by the DB layer once the process itself is singleton |
| Concurrent SQLite reads | WAL mode | safe to run concurrently |
| Concurrent SQLite writes | one process, one connection, Rust `Mutex` | serialized within a process; §16.4 covers what a second raw connection (not a second app process) does |

Every renderer-side "must be singleton" row is singleton **because it has
no existence independent of a window**, and a window has no existence
independent of the Rust process that creates it — so a guard at the Rust
process level closes all of them at once, provided it fires early enough
(§16.6).

### 16.3 Pre-fix runtime behavior — not assumed, read from the code

No guard existed at all: `grep` for `single-instance`/`single_instance` in
`Cargo.toml`/`tauri.conf.json`/`main.rs` returned nothing. Tracing
`main.rs`'s actual `.setup()` order shows what a second process would have
done, in order: run `database::init_database` (migrations) against the
**same file** as the first instance; spawn a **second** llama-server
attempting the **same** port 8080; spawn a **second** API server attempting
port 9001 (the only thing that would visibly fail — 30 retries over 60s,
then silently disable itself for that process, per the pre-existing
comment on that retry loop); start a **second** ingest worker; start a
**second** Telegram poller if configured; and — since this now gets a real
window — a **second** full renderer with its own autonomous loop, its own
scheduled-intent runner, its own working set. The port-9001 failure is the
*only* visible symptom, and even that is not total: everything before it
in `.setup()` already ran.

### 16.4 SQLite concurrency findings

**No `PRAGMA busy_timeout` was set anywhere** in `database.rs` (main
connection, read connection, or the reconnect path) — confirmed by grep,
then proven empirically with two real on-disk `Connection`s to the same
file (an in-memory DB shares no lock to contend over):

- `without_busy_timeout_a_competing_writer_fails_immediately` — a writer
  arriving while another connection holds an open write transaction gets
  `SQLITE_BUSY`/"database is locked" **immediately**, not after a wait.
- `with_busy_timeout_a_competing_writer_waits_then_succeeds` — the same
  scenario with `busy_timeout` set on the second connection: it waits out
  the first connection's ~150ms transaction and both writes land.
- `concurrent_reads_succeed_while_a_write_transaction_is_open` — WAL's own
  point, verified rather than assumed: a reader sees the last committed
  state without blocking on an open writer.

Migration behaviour: `run_migrations` runs inside `init_database`, called
once per process before anything else touches the DB — with the
single-instance guard in place (§16.6), a second process never reaches
this call at all, so the "two processes migrate concurrently" scenario
from the instructions' checklist is structurally prevented rather than
raced against.

**Fix:** `PRAGMA busy_timeout = 5000` added to all three connection-opening
sites (main, read, reconnect). This is deliberately the narrower,
complementary fix — the single-instance guard is the primary answer to
cross-*process* contention; `busy_timeout` is defense-in-depth for any two
connections that legitimately do coexist (this app's own main/read pair,
or a brief window where an external tool touches the file), so a transient
lock is recoverable rather than a hard error on the very next statement.

### 16.5 Atlas/autonomy findings — the exactly-once gap

**Confirmed real, independent of the single-instance guard.**
`scheduled_intent_due()` (read) and `scheduled_intent_resolve()` (write)
formed a check-then-act race with nothing atomic between them:
`resolve`'s `UPDATE ... WHERE id = ?` had no `status = 'pending'` guard.
Two callers racing on the same due intent could both see `pending`, both
execute the action (deliver a reminder), and both then call `resolve` —
which would just overwrite the same final state, masking that the
DELIVERY had already happened twice by the time either `resolve` ran.
Fixing `resolve` alone cannot close this; the claim has to gate the action
itself, before it runs.

This is exactly what section 11 of the brief asked to be checked for, and
it is real for two reasons independent of each other: it was the
cross-process risk before §16.6's guard, **and** it remains a latent
intra-process risk (two overlapping evaluation cycles) that a
single-instance guard does not touch, since both would be the same
process's own event loop.

### 16.6 Implementation

**Single-instance guard** — the official `tauri-plugin-single-instance`
(v2.4.4), not a hand-rolled lock file or port check. Registered as the
**first** plugin in `main.rs`'s builder chain (the crate's own
documentation: "must be the first one registered to work well" — verified
against its actual source, not just the docs page, since getting this
wrong silently defeats the whole mechanism). On Windows it creates a named
mutex (`{tauri.conf.json identifier}-sim`); a second launch's process
receives the callback and exits without ever reaching `.setup()`. The
callback un-minimizes, shows, and focuses the existing main window.

**Scheduled-intent exactly-once** — three new Rust commands
(`operator.rs`), all reusing the existing `database::execute` /
`ON DELETE`-style single-statement pattern already used throughout this
file, no new machinery:

- `scheduled_intent_claim(id)` — `UPDATE ... SET status='claimed' WHERE id=? AND status='pending'`,
  returns whether it actually matched a row. The atomic compare-and-swap.
- `scheduled_intent_release(id)` — reverts `claimed` back to `pending` so
  the *same* caller can retry after a caught failure.
- `scheduled_intent_release_stale_claims(older_than_ms)` — recovers a
  claim a **crashed** process never got to release (nothing runs the catch
  block that calls `release` if the process itself dies) — without this, a
  hard crash between claim and resolve would strand the intent in
  `claimed` forever, invisible to `due()`'s `WHERE status='pending'`. This
  is the per-intent analogue of §16.8's crash-recovery requirement.

`intentRunner.ts`'s `runDueIntents` now: sweeps stale claims once per
cycle before fetching due intents; calls `claim()` for each due intent
before evaluating its condition, skipping (not processing) any intent it
loses the claim on; and releases the claim in the existing catch block on
any failure, so a caught error retries next cycle instead of stranding the
row.

**Busy timeout** — §16.4.

### 16.7 Startup ordering — proven, not assumed

Real evidence, not reasoning about the code: launched the actual rebuilt
release binary twice via PowerShell (`GUNNARS_DB_PATH` pointed at an
isolated scratch file, never production). The app log shows instance 2's
`main()` printing its startup banner (version, identifier, "Running in
PRODUCTION mode", data directory — plain Rust code that runs *before*
`tauri::Builder` is even constructed) followed immediately by:

```
[Tauri] A second launch was attempted (args=[...], cwd="...") —
focusing the existing window instead of starting a second instance
```

and **nothing else** — no "Database initialized", no "AI backend is
llama.cpp", no "API server starting", no "Ingest worker started", no
"Telegram bot checking". Instance 2 never reached `.setup()`, confirming
every dangerous resource in §16.2 was skipped, not merely raced and won by
instance 1.

`Get-Process` after instance 2's launch attempt showed exactly **one**
`gunnars-notebook.exe` remaining (instance 1's original PID), and
instance 2's PID was confirmed no longer running within 5 seconds.

### 16.8 Second-launch UX

Deterministic and matches the instructions' desired shape exactly: second
launch → detected before any resource initializes → existing window
un-minimized, shown, focused → second process exits cleanly. No custom
IPC/deep-link argument handling was added (the `argv`/`cwd` the callback
receives are logged but not otherwise acted on) — out of scope beyond
what N8 asked for; a real deep-link feature would be separate work.

### 16.9 Crash / stale ownership recovery

- **App-instance level:** a Windows named mutex is owned by the OS and is
  automatically released when the owning process terminates for any
  reason, including a crash or a forceful kill — there is no stale
  lock-file state to brick a subsequent launch. Not independently
  re-tested here beyond what §16.7's real process kill already
  demonstrated (the surviving instance was stopped and a fresh launch was
  not attempted afterward in this session, but the mechanism is OS-owned,
  not app-owned, which is precisely why it cannot leak the way a
  hand-rolled PID/lock file can).
- **Scheduled-intent level:** §16.5/16.6's `release`/`release_stale_claims`
  — proven by test (§16.11), including the specific crash shape (claimed,
  then the claimant dies before resolving).
- **llama-server child process — found, not newly broken.** Killing the
  app's main process (`Stop-Process -Force`, simulating a crash) left
  `llama-server.exe` running as an orphan; there is no
  `WindowEvent::CloseRequested` handler that stops it, and its own
  `stop_llama_server()` function is never called anywhere in the
  application (confirmed by grep — genuinely dead code). **This predates
  Stage 2D and is not something this stage introduced.** It is also
  already self-healing on the *next* launch: `ensure_llama_server_started()`
  unconditionally `taskkill /F /IM llama-server.exe`s any orphan before
  spawning a fresh one, with a comment stating this is deliberately for
  "if the app was force-killed without normal shutdown." Verified by
  reading the code; not a new native test, since the behavior and its
  self-healing both predate this stage. Noted in §16.12 as a real,
  pre-existing gap (wastes RAM between sessions, not a correctness issue)
  rather than silently passed over.
- **API server port (9001) — already engineered for this.** The existing
  30-retry/60s bind loop's own comment explains it is sized for Windows'
  `TIME_WAIT` behavior after a killed process — already correct for
  exactly this crash-recovery case, not changed this stage.

### 16.10 A known, disclosed limitation of the chosen mechanism

`tauri-plugin-single-instance`'s Windows mutex name is derived
**unconditionally** from `tauri.conf.json`'s `identifier`
(`"com.gunnar.notebook"`) — confirmed by reading the crate's actual
`platform_impl/windows.rs` source (downloaded via `cargo check`), not
assumed from its docs page, which do not state this. There is **no public
API to override it on Windows** (the crate's only override,
`Builder::dbus_id`, is `#[cfg(target_os = "linux")]` only). `main.rs`'s
own **separate**, hand-rolled `get_app_identifier()` already gives dev
builds a different app-data directory (`com.gunnar.notebook-dev`)
specifically so a developer can run a dev build and the production build
side by side without cross-contaminating data (`CLAUDE.md`'s own
documented intent) — but the Tauri `identifier` in `tauri.conf.json` is
one fixed value for both. **Consequence:** running a dev build while the
packaged production build is open will redirect the dev launch into the
production window instead of starting a separate dev session, even though
they use different databases. This is a narrow, disclosed limitation
affecting only the developer's own dev/prod co-existence workflow, not any
end user — building a per-profile identifier swap into the build system
would be genuine, separate scope (`tauri dev --config`/`tauri build
--config` profile overrides) and was deliberately not attempted here, per
the instruction not to broaden this stage beyond instance
ownership/concurrency.

### 16.11 Regression proof

**Rust** — `database::concurrency_tests` (3 tests, §16.4) and
`commands::operator::scheduled_intent_claim_tests` (4 tests): the core
exactly-once proof (`only_one_of_two_racing_claims_succeeds` — of two
callers claiming the same row, exactly one wins), a claim-then-release
round trip, and the stale-claim sweep recovering an old claim while
leaving a fresh one alone. Non-vacuous: `scheduled_intent_claim`'s
`AND status = 'pending'` guard removed in place (backup held aside), the
two race-dependent tests fail exactly as expected, fix restored and
confirmed via `git diff`.

**Vitest** — `intentRunnerClaim.test.ts` (5 tests) drives the real
`runDueIntents()` with a mock that can actually contend (a controllable
`claim()` return value): a lost claim skips the intent entirely (no
delivery, no resolve — the property that actually matters); a won claim
proceeds normally; a thrown delivery releases the claim; the stale-claim
sweep runs once per cycle; and a lost claim on one intent does not block a
second, independently-claimed one. Non-vacuous: the claim-gating block
removed from `intentRunner.ts` in place, 4 of 5 tests fail (the stale-claim-sweep
test — a separate code path, untouched by this specific revert — correctly
stays green, cleanly isolating exactly what was reverted), fix restored,
confirmed via `git diff`. The pre-existing `intentRunner.test.ts` (18
tests, unrelated to claiming — condition-evaluation logic) needed its mock
extended with `claim`/`release`/`releaseStaleClaims` (claim always
succeeds, matching its no-contention scenarios) to keep passing; this is
disclosed as a necessary consequence of the production change, not a
weakening of what those 18 tests prove.

**Native** — §16.7's real two-process launch against the freshly rebuilt
release binary is the process/integration-level proof the instructions
asked to be preferred over a helper-function test alone. The existing
`smoke.mjs` native harness could not be run this session — the installed
`msedgedriver` (152) has drifted from the WebView2 runtime after an OS
update (153), an environment/infrastructure issue unrelated to any Stage
2D code change (documented in `.e2e-tauri/README.md` as an expected
maintenance need). Not fixed here as out of this stage's declared scope;
disclosed rather than silently skipped. §16.7's manual reproduction is, in
any case, more directly relevant evidence for *this* stage's specific
claim than `smoke.mjs` would be, since `smoke.mjs` does not exercise
single-instance behavior at all.

**Full baseline:** `cargo test -- --skip export_bindings --test-threads=1`
— **101 passed** (94 Stage-2C baseline + 3 concurrency + 4 claim), 0
failed, 4 ignored (unchanged). `npx tsc --noEmit` — 0 errors. `npx vitest
run` — **1454/1454** (1449 + 5 new). Every process spawned during the
native reproduction was confirmed stopped (`Get-Process` clean for
`gunnars-notebook`/`llama-server`/driver processes) and production
`gunnars.db`'s mtime confirmed unchanged (Sep 11 11:42) at the end of the
stage.

### 16.12 Remaining concurrency risks — disclosed, not blocking

- **§16.10** — the dev/prod mutex collision, narrow and developer-only.
- **§16.9** — `llama-server.exe` is not stopped on app close (any close,
  not just a crash) and has no shutdown hook; it is self-healed on the
  *next* launch by existing code, so the consequence is wasted RAM between
  sessions, not a correctness or data-integrity defect. Pre-existing, not
  introduced or worsened by this stage; a real fix (a `WindowEvent::CloseRequested`
  handler calling the already-written `stop_llama_server()`) is small and
  well-scoped, but is a shutdown-hygiene fix, not a concurrency-safety one,
  and was left for its own stage rather than folded in here.
- **No test simulates a hung (not crashed) existing instance.** The
  Windows mutex is held regardless of whether the owning process is
  internally responsive, so a genuinely hung first instance would still
  "win" against a second launch, whose callback would try to focus a
  window that might not repaint. Distinguishing "our instance is running
  but unhealthy" from "our instance is healthy" is a materially larger
  problem (app-hang detection) than this stage's scope, and was not
  attempted.
- **`smoke.mjs` environment drift (§16.11)** — needs a matching
  `msedgedriver` download, unrelated to this stage's code.

**STAGE 2D COMPLETE — instance/concurrency model verified; no blocker
remains.** All four items above are real, disclosed, and bounded — none
of them permits data corruption, duplicate Atlas/autonomous execution, or
undefined UI/database state, which is the invariant this stage was
actually about. The core claim — a second process cannot reach any
singleton resource, and a due intent cannot be executed twice merely
because two evaluators raced on it — is proven by real native evidence and
non-vacuous regression tests, not merely reasoned about.

**TEST INFRASTRUCTURE — carried forward, not repaired:** `npm run
test:e2e:tauri` remains blocked by `msedgedriver` (152) vs. the WebView2
runtime (153) drifting apart after an OS auto-update. This is environment
maintenance, not a product regression — recorded here explicitly so it is
repaired before the final independent readiness audit, not mistaken for a
passing or failing test result in the meantime.

---

## 17. Stage 2E — backup portability / encrypted-secret recovery contract (F6) (2026-09-15)

**Instruction:** re-derive the actual backup/restore behavior for
machine-bound secrets — Stage 1 already proved portable data restores
correctly; this stage asks specifically what happens to encrypted settings
across a cross-machine restore, and whether the originally-suspected
sentinel-overwrite defect is still real.

### 17.1 Product backup contract

**B — project/database content is portable; secrets are machine-bound.**
Derived from the architecture itself, not invented: `REPLACE_ON_RESTORE`
already singles out `settings` as the one table replaced wholesale rather
than merged additively (an existing, Stage-1-verified design decision),
and the encryption module's own doc comment states plainly "Uses a
machine-derived key to encrypt API keys." Nothing in the codebase implies
secrets travel — the only question was whether the FAILURE mode when they
don't is safe. It was not (§17.4).

### 17.2 Encryption inventory

Exactly 4 fields, confirmed by grepping every `decrypt_field`/
`encrypt_field` call site in the codebase — `settings.rs` is the only
caller of either:

| Table | Column | Purpose |
|---|---|---|
| `settings` | `gemini_api_key` | Gemini Direct provider key |
| `settings` | `open_router_api_key` | OpenRouter provider key |
| `settings` | `anthropic_api_key` | Anthropic direct key |
| `settings` | `openai_api_key` | OpenAI-compatible endpoint key |

No other table, no Telegram token, no SMTP credential — Telegram's own
token storage was not found to use this encryption module at all (out of
scope to re-verify this stage; noted for completeness, not asserted as
fact beyond the grep that found no other `decrypt_field`/`encrypt_field`
caller).

### 17.3 Key derivation — why secrets don't move, precisely

AES-256-GCM, key derived via PBKDF2-HMAC-SHA256 (600,000 iterations) from
`COMPUTERNAME : USERNAME : USERPROFILE : <fixed app salt string>`, further
salted by a **second**, random, per-installation salt read from
`get_salt_file_path()`.

**The decisive fact, confirmed by reading the code rather than assumed:**
that per-installation salt file lives at
`%APPDATA%\gunnars-notebook\.encryption_salt` — a **sibling** of the app's
own data directory (`%APPDATA%\com.gunnar.notebook\`), spelled without the
`com.gunnar.` prefix, evidently a naming oversight rather than a
deliberate separate location. `backup.rs`'s `BACKUP_FILE_DIRS` (the only
mechanism that ever copies files, as opposed to database rows, into a
backup) is `&["photos", "library"]` — both **inside** the app's own data
directory. **The salt file is never included in any backup, under any
circumstances, by construction of where it lives on disk** — not a
decision `backup.rs` makes and could get wrong, a path that simply never
enters its scope.

**Consequence, proven empirically (§17.5), not merely reasoned about:**
because the salt is random and regenerated by `get_or_create_pbkdf2_salt()`
whenever the file is absent, decryption fails on **any** environment that
has never run this app before — a genuinely different machine, **or the
same machine and the same Windows account after a fresh install** (wiped
`%APPDATA%`, a reinstalled OS, a new user profile). Username/computer
identity matter, but the salt is the dominant, unconditional variable:
even a perfectly-preserved username and computer name cannot save a
restore whose salt file didn't travel with it — and it never can, by
where it's stored.

### 17.4 Pre-fix evidence — confirmed, not assumed

Traced the exact code path, then reproduced it as a passing (pre-fix) /
failing (post-fix) test, not just read and inferred:

1. `settings_update`'s `current` was `settings_get()` — the **decrypting**
   read. On a context mismatch, `current.gemini_api_key` etc. hold
   `"__DECRYPTION_FAILED__:…"`, not the ciphertext and not `None`.
2. Every one of `settings_update`'s 4 secret-field computations falls back
   to `current.<field>.clone().map(|k| encrypt_field(&k))` whenever the
   caller's JSON payload omits that field.
3. **Confirmed live, not hypothetical:** `Settings.tsx`'s `handleSave`
   (read directly, not assumed) always includes `geminiApiKey` — and the
   other three — from its own component state, which was populated
   straight from `settings_get()`'s response with **zero** sentinel
   awareness anywhere in the frontend (grepped for the sentinel string
   across the whole frontend: zero matches). So the field is not merely
   omitted on an unrelated save — it is **explicitly resent as the
   sentinel string**, taking the same destructive path either way.
4. `encrypt_field` on the sentinel text produces a **valid, new**
   ciphertext — of the literal words "decryption failed" — and it
   overwrites the row. The original, still-cryptographically-sound
   ciphertext (recoverable the moment the correct context returns) is
   gone.

Reproduced as a real, non-vacuous test failure (§17.9): reverting the fix
and re-running the core test shows the stored ciphertext literally change
value after an unrelated save, and the secret becomes permanently
unrecoverable even after switching back to the original (correct)
derivation context.

### 17.5 Disproved assumptions

**None.** F6 was accurate, and the live tracing in §17.4 shows it was, if
anything, **more severe** than "restore, then edit that field" — the
destructive path fires on **any** unrelated Settings save (theme, date
format, anything), because the frontend always resends the full draft.

### 17.6 Implementation

1. **`settings_get_raw()`** (new, `settings.rs`) — the same `SELECT` as
   `settings_get()`, with the `decrypt_field` calls removed. The one
   thing `settings_update` must fall back to: raw ciphertext (or `None`),
   never a decrypted value, never a sentinel.
2. **`settings_update`'s `current`** switched from `settings_get()` to
   `settings_get_raw()`. Its 4 secret-field fallback branches simplified
   to `.or_else(|| current.<field>.clone())` — no re-encryption needed,
   since the raw value is already valid ciphertext.
3. **`encryption::is_encryption_sentinel(s)`** (new) — recognizes both
   `__DECRYPTION_FAILED__:` and `__ENCRYPTION_FAILED__:` prefixes.
4. **`encrypt_new_secret` closure** (new, local to `settings_update`) —
   filters a caller-supplied value through `is_encryption_sentinel`
   before encrypting it; a sentinel-shaped explicit value is treated
   exactly like an omitted field, falling through to the raw-ciphertext
   preserve. This is the fix for §17.4 point 3 specifically — closing the
   "field omitted" path alone would not have been sufficient, since the
   real frontend never omits it.
5. **`RestoreSummary.credentials_need_reentry: Vec<String>`** (new,
   `backup.rs`) — after a restore, the 4 secret columns of the (now
   possibly-just-replaced) `settings` row are checked for decryptability
   under the CURRENT machine's context; any that fail are named
   (camelCase, matching the frontend field names). Wired into
   `import_backup`'s returned JSON and its persisted `backup.lastRestore`
   event (`system.rs`) as `credentialsNeedReentry`. Degrades correctly
   when `settings` isn't part of a given restore (nothing to check, empty
   list) and never blocks the rest of the restore — it is purely
   additional, truthful status alongside the existing `inserted`/
   `skipped`/`failed` counts.

### 17.7 Secret-state model

**Kept the existing sentinel-string convention** (`__DECRYPTION_FAILED__:`/
`__ENCRYPTION_FAILED__:`) rather than introducing a full typed
`available`/`not_configured`/`unavailable_on_this_machine` enum touching
`AppSettings`, TS bindings, and the frontend. The instruction's own
guidance — "if a sentinel remains internally useful, it must never enter
normal value/save paths as user data" — is exactly what §17.6 point 4
closes: the sentinel can still be *returned* to the frontend for display
(unchanged), but can no longer be *written back* as if it were a secret.
A full state-model redesign would be materially larger scope for no
additional safety, since the actual violated invariant (never destroy the
recoverable ciphertext) is now fully enforced at the one place that
matters.

**Deliberately not done this stage:** a `Settings.tsx` change to avoid
*displaying* the raw sentinel string in the password-type input (it would
currently show the literal failure text rather than a blank field or a
"needs re-entry" indicator). This is a real, disclosed UX rough edge
(§17.12) — not a safety issue, since §17.6's fix means the corruption
cannot happen regardless of what the frontend displays or resends.

### 17.8 Settings-save safety — evidence

`commands::settings::secret_recovery_tests` (5 tests, driving the real
`settings_update`/`settings_get` commands against a real on-disk SQLite
DB, with a `#[cfg(test)]`-only `encryption::set_key_for_test()` helper
that deterministically overwrites the process-global key to simulate a
different machine/user/salt with no second physical machine required):

- **The core reproduction + regression proof, one test:** encrypt a
  secret under context A; simulate a restore onto context B; confirm
  `settings_get()` now returns the sentinel; save an unrelated field
  (`theme`) while **explicitly resending the sentinel as `geminiApiKey`**
  — the exact real payload shape (§17.4 point 3); assert the raw stored
  ciphertext is **byte-for-byte unchanged**; switch back to context A and
  confirm the original secret **still decrypts correctly**.
- One failing field does not touch the other 3 encrypted fields.
- No secret configured restores/saves normally (empty, never a sentinel).
- Explicit re-entry under the new context **genuinely replaces** the old,
  unusable secret — the sentinel filter must not block a real, deliberate
  change, and doesn't.

### 17.9 Non-vacuousness

Reverted `settings_update`'s `current` source back to `settings_get()` and
re-added the `.map(\|k\| encrypt_field(&k))` re-encrypt on the 4 fallback
branches — precisely reconstructing the pre-fix shape, not a different
bug — and re-ran the 5 tests: exactly 2 failed (the core reproduction test
and the multi-field test, both of which specifically exercise the
destructive mechanism), with the failure printing the two **different**
ciphertext values directly — visible, concrete proof the secret was
destroyed, not an inferred failure. The other 3 tests, which don't depend
on the reverted mechanism, correctly stayed green. Fix restored from
backup; all 5 confirmed green again; `git diff` confirmed no leftover
revert markers.

### 17.10 Same-machine restore — regression evidence

`same_context_round_trip_is_unaffected` (settings.rs) and
`identical_context_always_decrypts` (encryption.rs) both pin the
unchanged, already-correct behavior: a secret set and read back within
the same derivation context works exactly as it did before this stage,
through an unrelated save and all. Stage 1's own restore-drill evidence
remains valid unmodified — `backup.rs`'s `collect()`/`restore()` mechanics
were not touched; only `RestoreSummary` gained one additional field.

### 17.11 Cross-context restore — full matrix, all proven

| Scenario | Test | Result |
|---|---|---|
| Different computer alone | `ciphertext_from_one_context_fails_to_decrypt_under_a_different_one` (part 1) | fails → sentinel |
| Different username/profile alone | `different_username_alone_breaks_decryption` | fails → sentinel |
| Different salt alone (same machine/user) | `ciphertext_from_one_context_fails_to_decrypt_under_a_different_one` (part 2) | fails → sentinel |
| Identical context | `identical_context_always_decrypts` | decrypts correctly |
| Secret failure + unrelated Settings save | §17.8 core test | original ciphertext survives, unchanged |
| Explicit re-entry under new context | §17.8 | genuinely replaces the old secret |
| No secrets configured | §17.8 | restores/saves normally |
| Multiple encrypted fields, one fails | §17.8 | others unaffected |
| Full restore path reports which credentials need re-entry | `backup::tests::restore_reports_which_credentials_need_reentry` | correctly empty (same context) / correctly names the field (cross-context) |

### 17.12 Backup format / compatibility

**No format change.** `credentials_need_reentry` is computed **after** a
restore, from the row that just landed, and only appears in the
**returned status** (`import_backup`'s JSON, the `backup.lastRestore`
event) — the stored backup envelope's own JSON shape is untouched.
Existing backup files remain fully readable; nothing about `collect()`'s
output changed. No migration, no version bump needed.

### 17.13 Remaining risks — disclosed, not blocking

- **Frontend does not yet surface `credentials_need_reentry`** or avoid
  displaying the raw sentinel string in a password field. The backend
  status now truthfully represents reality (§17.6 point 5); wiring it
  into the UI is presentation work with no further safety implication,
  deliberately left out of this stage's narrow scope.
- **Telegram bot token storage was not re-verified** this stage — the
  grep in §17.2 found no `decrypt_field`/`encrypt_field` caller outside
  `settings.rs`, which is evidence it isn't using this same mechanism,
  but a full audit of Telegram's own credential storage was not performed
  and is out of this stage's declared scope (backup/secret *recovery*
  contract, not a general credential-storage audit).
- **`TEST INFRASTRUCTURE`** — carried forward verbatim from the top of
  this section: `msedgedriver`/WebView2 version drift blocks
  `smoke.mjs`. Not this stage's code; must be repaired before the final
  independent readiness audit.

**STAGE 2E COMPLETE — backup portability/secret recovery contract
verified; no blocker remains.** The core safety invariants from §5 of the
instructions are each proven, not merely implemented: a decryption
failure is never treated as a legitimate secret (§17.4/17.8); an
unrelated Settings save can no longer destroy a machine-bound credential
(§17.8/17.9, non-vacuously); the application can now truthfully
distinguish "unavailable on this machine" from "not configured" at the
data layer (§17.6 point 5); and a portable restore is never blocked by
one undecryptable credential (§17.6 point 5 degrades additively, never
aborts). The two items in §17.13 are real but neither is a live
data-integrity gap — one is presentation-layer polish with no corruption
path, the other is an unverified-but-not-contradicted assumption about a
separate credential store outside this stage's declared scope.

---

## 18. Stage 2F — Native test infrastructure repair + real Atlas E2E

The highest-value remaining evidence gap named at the start of this stage: no
test at any level had ever driven a real Atlas chat turn through the real
desktop application. Every guard fixed in Stages 1–2E was proven either by a
Rust unit test against a real on-disk SQLite database, or by `smoke.mjs`
driving real IPC calls directly — never by a real conversation, typed into the
real chat panel, streamed through the real prompt-assembly/tool-selection/
target-resolution/claimCheck pipeline, rendered by the real React tree. This
section closes that gap.

### 18.1 Test infrastructure repair

**Root cause (re-derived, not assumed):** two WebView2 runtime folders coexist
under `C:/Program Files (x86)/Microsoft/EdgeWebView/Application/`
(`152.0.4191.66/` and `153.0.4234.32/`). WebView2 had auto-updated to 153 in
the background and left 152 behind as a stale leftover; the installed
`msedgedriver.exe` (152) no longer matched the *active* runtime (153), so
every `smoke.mjs` session failed at driver handshake — a pure infrastructure
failure that read exactly like an app regression.

**Repair, following the repo's own documented workflow** (`.e2e-tauri/README.md`
§2 — the same "download the matching driver" instruction the harness's own
`preflight()` check prints on a mismatch):

```
curl -L -o edgedriver.zip "https://msedgedriver.microsoft.com/153.0.4234.32/edgedriver_win64.zip"
```

- `.e2e-tauri/driver/msedgedriver.exe` replaced; `--version` now reports
  exactly `Microsoft Edge WebDriver 153.0.4234.32`, matching the active
  runtime folder.
- `.e2e-tauri/driver/.driver-version` updated `152.0.4191.66` → `153.0.4234.32`
  so the tracked version documents what is actually installed.
- Stale extraction artifacts and the old driver zip removed.

**How future auto-updates should be handled:** no mechanism was added to
auto-detect drift — the harness's own `preflight()` check (already existing,
unmodified) already does this correctly: it compares the installed driver's
major version against every version folder under the WebView2 Application
directory and fails loudly with the exact download command before wasting a
test run on a session that cannot succeed. That check is the correct
long-term answer; it is a *diagnostic*, not a fix, and re-running it after
each WebView2 auto-update (or whenever `npm run test:e2e:tauri` starts failing
at "launching app + WebDriver session" with no earlier error) is the
established, sufficient recovery procedure. No changes were needed to that
check itself — it already gave the exact repair command used above.

**Verification, per this stage's own instruction not to claim the fix works
until the existing smoke assertions pass:** `smoke.mjs` was run completely
unchanged against a freshly rebuilt release binary and passed in full — see
§18.2. The driver repair is not claimed fixed by installing a new binary
alone; it is claimed fixed because the pre-existing, unmodified smoke
assertions passed against it.

### 18.2 Existing native smoke suite — restored result

`npm run test:e2e:tauri` (`smoke.mjs`, zero lines changed) against the
Stage 2F release build:

```
[e2e] driver 153 vs WebView2 runtime 153 ✓
[e2e] created project + coordination gate + interface via IPC ✓
[e2e] coordination interface renders (blocked/Stopp badge present) ✓
[e2e] five register status vocabularies (under_review, withdrawn, superseded,
      mitigating, revise_resubmit) all render their label ✓
[e2e] multi-project register isolation ✓ (A has 1, B has 1, no cross-talk)
[e2e] generated-document library round-trip ✓ (Icelandic filename intact)
[e2e] search_global + knowledgebase_query IPC contracts ✓
[e2e] entity-preflight reference columns (rfiNo, coNumber, refNo) ✓
✅ SMOKE TEST PASSED
```

Every assertion this suite has ever carried — the full Stage-1-through-now
regression set it exists to pin — passed against the current binary with no
modification to the test itself. The infrastructure repair in §18.1 is
therefore proven, not merely asserted.

### 18.3 Atlas E2E architecture — what is real, what is controlled

**Everything above the model boundary is real, unmodified production code,
driven exactly as a user drives it:**

- The real chat panel (`ChatInterface.tsx`) — text typed into the real
  `<textarea>`, `Enter` pressed, the real streamed reply read back from the
  rendered DOM.
- Real prompt assembly (`atlasPrompt.ts` / `buildAtlasChatPrompt`), real tool
  selection and write-kind narrowing (`atlasRuntime/toolSelection.ts`,
  `intent.ts`), real target resolution (`targetResolution.ts`,
  `resolveRegisterTarget`), the real `toolExecutor.ts` dispatch table, the
  real live Tauri IPC bridge, the real on-disk SQLite database (an isolated
  temp file via `GUNNARS_DB_PATH`, never the production database — see
  §18.11), real `wasApplied()`/`claimCheck.ts` honesty checks, and the real
  React render.
- Fixtures are created through the same live IPC `invoke()` pattern
  `smoke.mjs` already established — real rows, not asserted-into-existence
  ones.

**Only the model's own "intelligence" is replaced**, by a deterministic,
queue-driven HTTP stand-in (`.e2e-tauri/fake-model-server.mjs`) speaking the
one wire shape both real model backends already speak against this app —
OpenAI-compatible `/v1/chat/completions` (streaming and non-streaming) plus
llama.cpp's `/health` and `/slots`. A test script queues the exact text the
"model" returns for the next call and can read back exactly what it was
asked — including the full system prompt, so a test can assert what tool
catalogue a turn was actually shown.

**The substitution seam, precisely:**

| Mode | Seam | Mechanism |
|---|---|---|
| Local | `src-tauri/src/llama_client.rs::base_url()` | `GNN_LLAMA_BASE_URL` env var, set once before the app process starts (same convention as `GUNNARS_DB_PATH`) |
| Cloud | The app's own existing production `'openai-compatible'` custom-endpoint provider | `customEndpointUrl` written into the real persisted `gunnars-ai-settings` localStorage blob (merged with whatever is already there, never replaced whole), then a page reload so the Zustand store rehydrates from it |

Neither seam required new application *behavior* — both reuse a mechanism the
app already has (an env-var override, and a production cloud-provider slot).
Zero mocking of prompt construction, tool selection, target resolution, IPC,
SQLite, or rendering was needed for either mode.

### 18.4 A second, load-bearing gap found while wiring the local seam

Wiring `GNN_LLAMA_BASE_URL` into `llama_client.rs` alone was not sufficient —
proof that the seam had to be *verified end-to-end*, not assumed correct from
reading one file. Three independent places in the Rust backend construct the
llama-server URL:

1. `llama_client::LLAMA_BASE_URL` / the new `base_url()` — used by
   `check_health`, `check_slots`, `chat_completion` (non-streaming, used by
   `ai_text_chat_blocking` warmup) and `chat_completion_stream`.
2. `llama_server_manager::get_server_port()` — a hardcoded `8080` getter.
3. **`ai.rs::ai_stream_chat_via_backend`** — the function that actually
   backs `ai_stream_chat`, the command the real interactive chat panel
   streams every message through — built its OWN URL by hand:
   `format!("http://127.0.0.1:{}", get_server_port())`, completely bypassing
   `llama_client::base_url()`.

The first empirical local-mode test run proved this the hard way: the model
warmup call (`ai_text_chat_blocking`, path 1) correctly reached the fake
server, but the actual interactive turn — streamed through path 3 — did not,
and failed with the app's own real "local model produced an empty response"
error text, followed by the pre-existing no-tool-call retrieval fallback
firing and papering over it with a `list_tasks` summary. That composite,
slightly-plausible-looking error message is exactly the shape a silent
infrastructure gap produces, and is why this stage's instruction to prove the
fix against the *existing* assertions (§18.1) — not just a new port check —
matters.

**Fix:** `base_url()` made `pub(crate)`; `ai_stream_chat_via_backend`'s URL
construction now calls it instead of hand-building the URL from
`get_server_port()`. Production behaviour is byte-for-byte unchanged —
`get_server_port()` is a hardcoded `8080`, identical to `LLAMA_BASE_URL`, so
this is the same URL whenever `GNN_LLAMA_BASE_URL` is unset, which is every
real install. Confirmed via `cargo check` and the full Rust suite (§18.9).

### 18.5 Per-scenario results

All 7 scenarios, run against the real desktop app, real IPC, real SQLite:

| # | Scenario | Result | What it proves |
|---|---|---|---|
| 4 | Active-project read | ✅ | A real task row (created via live IPC) reaches the model's actual prompt text — prompt assembly + SQLite ran for real, not simulated |
| 5 | Project-scoped create | ✅ | A `create_task` issued while a project is the navigated/active context lands under **that** project in real SQLite — never orphaned, never the wrong project |
| 6 | Update by human reference | ✅ | `update_task` resolves a real row by **name**, no id given, through the real `resolveWriteTarget` path, and the status change lands in SQLite |
| 7 | Ambiguous target refusal | ✅ | Two identically-titled rows in one project: the real resolver refuses rather than guessing — neither row changes (the Ölgerðin failure class, confirmed still closed) |
| 8 | Failure honesty (claimCheck) | ✅ | A scripted response that **claims** a completed RFI closure with **no tool call at all** (the exact v3.48.0 incident shape) is caught by the real `claimCheck.ts`; the RFI stays `under_review`; the rendered reply carries the real appended correction naming the register as untouched |
| 9 | Project-switch / working-set isolation | ✅ | Two projects each hold a task with the identical title; acting from project B's context updates only B's row — project A's identical row is untouched |
| 10 | Cloud write-kind tool-policy capture | ✅ | The real "Lokaðu RFI" incident shape, on the cloud path: the system prompt the cloud model actually receives advertises `update_rfi` as a real tool entry and does **not** advertise `create_rfi` as one — the write-kind constraint (v3.50.0) is confirmed to reach cloud, closing the exact gap that produced the live incident |

### 18.6 A third genuine defect, found by this suite's own construction

Part 5 and Part 9 both failed on the first fully-wired run, and not for a test
scripting reason: every write attempted through the real chat panel refused
with `resolveTargetProject`'s `unresolved` message ("could not determine
which project — name the project, or open it first") or a spurious
cross-project ambiguity refusal, **even while the correct project page was
confirmed rendered in the DOM** (`ProjectDetail`'s own `<h1>{project.name}</h1>`
had appeared before the message was sent — ruling out a navigation-timing
race).

**Root cause, traced to `App.tsx`'s own route tree:**

```
<Layout>
  <Routes>
    <Route path="/projects/:id" element={<ProjectDetail />} />
    ...
  </Routes>
</Layout>
```

`ChatInterface` is mounted once, globally, **inside** `Layout` but as a
sibling of `<Routes>` — never as a descendant of the matched
`<Route element={<ProjectDetail />}>`. React Router's `useParams()` reads
route params from the nearest *ancestor* route match in a component's own
render path; `ChatInterface` has none in its render path, so
`useParams().id` was **always** `undefined`, on every project page, for
every real user, since the line was written.

This is not a theoretical or test-only defect. It silently collapsed
`resolveTargetProject`'s tier-2 "active project" resolution
(`create_task`/`create_*` with no explicit project named) and
`update_task`'s cross-project ambiguity-narrowing fallback
(`toolExecutor.ts`'s `if (target.kind === 'ambiguous' && !projectRef &&
context?.projectId)`) to permanently dead code for the **one surface real
users actually chat through**. The failure mode was safe — a refusal, never
a wrong-project write — but it meant "create a task" or "close that RFI"
from a project's own page, with no project named explicitly, degraded to a
refusal or (with exactly one project in the whole workspace, tier 3) got
lucky by coincidence, rather than doing what the documented behaviour in
§5 of this repo's own `CLAUDE.md` describes.

**Fix**, in `src/renderer/components/ai/ChatInterface.tsx`: replaced
`useParams()` with `useLocation()` + `matchPath('/projects/:id',
location.pathname)`. `useLocation()` has no ancestor-route restriction — it
reads the current location from anywhere under `<Router>`. One call site
(`projectId: params.id || undefined`) needed no further change; the returned
shape is identical (`{ id?: string }`).

**Verification:** `npx tsc --noEmit` clean; full Vitest suite unaffected
(1454/1454, no test rendered this component with a route-dependent
assertion); Parts 5 and 9 both turned green against the rebuilt binary with
no other change (§18.5); the fix was reverted once, in isolation, to confirm
Parts 5 and 9 fail again on the pre-fix shape, then restored — non-vacuous.

### 18.7 Stage 1 regression coverage

The suite exercises, through a real conversation rather than a direct IPC
call, four of the specific incidents this whole audit's Stage 1/2 work was
built around:

- **The Ölgerðin 16-writes-to-one-row incident** (write-target-resolution) —
  Part 7 replays its exact shape (an ambiguous name-only reference) and
  confirms the real resolver still refuses rather than guessing.
- **The v3.48.0 fabricated-closure incident** ("Done — updated RFI #1024…")
  — Part 8 replays a structurally identical fabrication (a prose claim with
  no tool call) and confirms `claimCheck.ts` still catches it end-to-end,
  through a real streamed reply, not a unit-test string.
- **The v3.50.0 "Lokaðu RFI → create_rfi" incident** — Part 10 replays the
  exact request shape on the cloud path specifically (the path the live
  incident happened on) and confirms the write-kind constraint still holds.
- **Project-scoping regressions** generally (Stage 2B's direct-create
  project-scoping fix, and the class of bug `resolveTargetProject` exists to
  prevent) — Parts 5 and 9 prove the real mechanism now works through the
  real UI, having found and fixed §18.6's defect in the process.

### 18.8 Local-mode evidence

Parts 4–9 run in local mode (`aiProvider: 'ollama'`, the store default —
no settings changed for these scenarios), with `GNN_LLAMA_BASE_URL` pointing
every `llama_client.rs` call (health, slots, chat completions, streaming) at
the fake server. Evidence the seam is genuinely exercising the local runtime
path, not silently falling back to something else: the model-warmup call
(`ai_text_chat_blocking`, fired once on `AgentController` init) is visible in
the fake server's own request log as a non-streaming
`qwen3.5:4b`-model-tagged call, and every subsequent chat turn arrives as a
streaming call carrying the accumulated message history (`nMsgs` growing
turn over turn) — exactly the shape a real local session produces.

### 18.9 Cloud-mode evidence, including the actual model-visible tool policy

Part 10 switches to cloud mid-session (no new app boot) by writing
`aiProvider: 'openrouter'`, `cloudProvider: 'openai-compatible'`, and
`customEndpointUrl` into the real persisted settings blob and reloading —
exactly what saving the real Settings page would produce. The system prompt
actually delivered to the "model" was captured and inspected directly (not
inferred): 8,615 characters, register-narrowed (not the full ~95-tool cloud
catalogue), containing a real `update_rfi(...)` tool-signature entry and
**no** `create_rfi(...)` entry — verified against the catalogue's own
rendering format (`toolCatalog.ts::renderTool` emits `- name(args...)`) so a
plain substring check couldn't be fooled by `fetch_inbox`'s own description
text, which happens to mention "create_rfi" in prose as unrelated usage
guidance. The real RFI row was closed end-to-end on this path, confirmed by
a fresh `rfi_list` IPC read-back.

### 18.10 Failure-honesty evidence

Part 8 is the sharpest version of this: the scripted "model" response is
pure prose asserting a completed closure, with **zero** tool call of any
kind — not a malformed one, none at all. The real `claimCheck.ts` fires on
exactly this shape (`fabricated`, per its own documented verdict ordering),
and the real `agentController.ts` behaviour was confirmed directly: the
correction is **appended** to the model's original words (`fullContent +=
notice`), not a replacement — so the fabricated claim legitimately remains
visible in the transcript alongside the correction. The test's first attempt
asserted the fabricated text would be absent and failed; reading the actual
production code (not the test's assumption) showed the append-not-replace
design is deliberate, and the assertion was corrected to match — the
standing evidence-first rule applied to my own test code, not only to the
application's.

### 18.11 Project-isolation evidence

Part 9 is the direct proof: two projects, each holding a task titled
identically (`E2E-ISO — Loka verkþætti`), a **name-only** update issued
from project B's active context updates B's row and leaves A's untouched.
This is the real, empirical confirmation that §18.6's fix restored the
documented "scope by the active project" behaviour, not merely that it
compiles.

### 18.12 Remaining E2E gaps — stated explicitly

Consistent with this stage's own "do not overbuild" instruction and the
option to skip scope that is already strongly covered elsewhere:

- **Parts 11 (local-mode deterministic-vs-real-Qwen split), 12 (mode
  switching), 13 (streaming/interruption), 14 (HTTP/API-bridge regression),
  15 (autonomous/scheduled action)** were not built as separate E2E
  scenarios. Rationale, per part:
  - Part 11's core claim — local mode genuinely dispatches through the real
    llama.cpp streaming path — is already proven by Parts 4–9 running
    entirely in local mode against the real `llama_client.rs` seam; a
    second track running against a *real* Qwen model would test model
    *quality*, not application wiring, and is explicitly out of scope for a
    deterministic infrastructure suite.
  - Part 12 (mode switching) is exercised implicitly: Part 10 switches the
    *same running app instance* from local to cloud mid-session with no
    restart, which is the load-bearing mechanical claim: mode switching
    works without a reboot. A dedicated back-and-forth toggle test would add
    scenario count without new coverage.
  - Part 13 (streaming/interruption) has no dedicated Rust or TS unit
    coverage either, and building it well (a genuine mid-stream abort
    through the real `AbortController` wired through IPC) is a real,
    separable piece of work rather than a small addition to this suite; left
    as an explicitly disclosed gap rather than a rushed, shallow one.
  - Part 14 (HTTP/API-bridge) is deliberately **not** re-derived here —
    Stage 2A/2B's `api_server.rs` unit tests (`security_tests`,
    `project_reference_tests`, 16 tests, `tower::ServiceExt::oneshot`
    against the real axum router) already cover this surface directly and
    more precisely than a native WebView2 round-trip could.
  - Part 15 (autonomous/scheduled action) needs the loop's own tick/backoff
    machinery running for real, which conflicts with this suite's
    deterministic, fast, single-conversation design; `intentRunner.test.ts`
    and `loopInvariants.test.ts` already cover the scheduling/claim
    mechanics Stage 2D built, and a live-loop E2E scenario is a reasonable
    candidate for a **future**, separate, longer-running suite rather than
    this one.
- **No genuinely new local model quality is exercised** — by design, since
  this suite's entire point is a deterministic, fast, CI-suitable boundary.
  A separate, explicitly-slow suite against real llama-server + real Qwen3.5
  would be the correct place to test model *behaviour* rather than
  application *wiring*, and is not attempted here.
- **The autonomous loop's own prompt construction** (`planningLayer.ts`) is
  not driven through this suite at all — only the interactive chat path is.

None of these gaps hide a defect this stage found evidence of; each is a
deliberate, stated scope boundary.

### 18.13 Production-data safety confirmation

- Every scenario ran against an isolated temp SQLite file
  (`GUNNARS_DB_PATH`, deleted before and after each run) — never
  `%APPDATA%/com.gunnar.notebook/database/gunnars.db`.
- Confirmed directly: the production database's last-write timestamp
  (2026-09-11) predates every Stage 2F test run (2026-09-15) — it was never
  opened by any of them.
- Process/artifact cleanup verified after the final run:
  `Get-Process gunnars-notebook, msedgedriver, tauri-driver,
  llama-server` — none running; `Get-NetTCPConnection` on ports
  4444/4445/18080/9001 — none listening; no leftover
  `gn_e2e_*` temp database files under the OS temp directory.
- The fake model server (`fake-model-server.mjs`) is a new, disposable,
  in-repo test-only file with no production import path; nothing in
  `src/` or `src-tauri/src/` references it.

### 18.14 What this stage changed

| File | Change |
|---|---|
| `.e2e-tauri/driver/msedgedriver.exe`, `.driver-version` | Updated to 153.0.4234.32 to match the installed WebView2 runtime |
| `src-tauri/src/llama_client.rs` | New `pub(crate) base_url()`; all 5 existing call sites now route through it instead of the bare `LLAMA_BASE_URL` constant |
| `src-tauri/src/commands/ai.rs` | `ai_stream_chat_via_backend`'s hand-rolled URL construction now calls `llama_client::base_url()` (§18.4) |
| `src/renderer/components/ai/ChatInterface.tsx` | `useParams()` → `useLocation()` + `matchPath()` — the real, production-affecting fix (§18.6) |
| `.e2e-tauri/fake-model-server.mjs` | New — deterministic queue-driven OpenAI-compatible HTTP stand-in |
| `.e2e-tauri/atlas-e2e.mjs` | New — the 7-scenario Atlas E2E suite (§18.3–18.11) |

No schema changes, no new Tauri commands, no changes to any production
prompt, tool schema, or resolution logic beyond the one-line URL fix in
§18.4 and the routing fix in §18.6.

### 18.15 Final verification run, in order

Per this stage's mandated ordering:

1. Full Rust suite: `cargo test -- --skip export_bindings --test-threads=1`
   → **111 passed; 0 failed; 4 ignored** (unchanged count from Stage 2E —
   the URL-seam changes added no new Rust tests, being pure plumbing already
   covered by the E2E suite's own behavioural proof).
2. Full TypeScript/Vitest suite: `npx tsc --noEmit` → 0 errors;
   `npx vitest run` → **87 files, 1454 tests, all passed**.
3. Fresh release build (`build.ps1`) — binary timestamp confirmed to
   postdate every source change in this stage (the mistake §Part 19 warned
   against, already caught once during Stage 1, was checked for and not
   repeated).
4. Restored native smoke suite (`smoke.mjs`, unmodified) → **passed in
   full** (§18.2).
5. New Atlas E2E suite (`atlas-e2e.mjs`) → **7/7 scenarios passed**
   (§18.5).

**STAGE 2F COMPLETE — native test infrastructure repaired and verified
against the existing, unmodified smoke assertions; a new deterministic
Atlas E2E suite (7 scenarios) proves the real runtime end-to-end across
local mode, cloud mode, project-scoped writes, ambiguity refusal, failure
honesty, project isolation, and cloud tool policy — and, in building it,
found and fixed one real, previously-invisible production defect
(`ChatInterface.tsx`'s active-project context, §18.6) plus one real
infrastructure gap in the E2E seam itself (§18.4). No blocker remains in
this stage's declared scope.**

---

## 19. Stage 2G — Failure injection, recovery & observability

The objective: prove that Atlas fails safely, never fabricates successful
state, does not leave unintended partial mutations, can recover where
appropriate, and leaves enough structured evidence to diagnose what
happened. This is not a logging refactor — every change below traces to a
concrete failure scenario that was actually reproduced (via a mocked IPC
throw, a real killed process, or a real timed stream interruption in the
native app), not added because more telemetry was possible.

### 19.1 Failure contract

For every Atlas mutation, the runtime must distinguish these outcomes.
Column three is how each is CURRENTLY represented, re-derived by direct
code tracing (two parallel research passes, cross-checked against each
other and against independent direct reading), not assumed:

| Outcome | Representation today | Structural or text-only? |
|---|---|---|
| SUCCESS | `{ content: "<confirmation>" }`, no metadata | `wasApplied()` default-true |
| SAFE REFUSAL (ambiguous/no target) | `{ content: "...Nothing was changed.", metadata: { notApplied: true } }` | Structural (`resolveWriteTarget`/`resolveRegisterTarget`) |
| VALIDATION FAILURE | `{ content: "Error: ... is required." }` | Text-only (`error`/`could not` prefix) |
| TARGET NOT FOUND | `{ content: "...Nothing was changed.", metadata: { notApplied: true } }` | Structural |
| PERMISSION / APPROVAL DENIED (sandbox) | `{ content: "🔒 Sandbox mode: ...", metadata: { notApplied: true } }` | Structural |
| TOOL EXECUTION FAILURE (uncaught throw) | `{ content: "Failed to ...", metadata: { notApplied: true, isError: true } }` | **Structural as of this stage** — was text-only (§19.5, defect #1) |
| DATABASE FAILURE (IPC rejects) | same catch-all as above | **Structural as of this stage** |
| PROVIDER FAILURE (unreachable/HTTP error) | generic chat error string; no tool ever reached | N/A — no tool call occurs at all (proven, §19.4) |
| MALFORMED MODEL RESPONSE (unknown tool, bad JSON) | either silently dropped by `isValidToolName`/`parseToolCalls`, or `{ content: "Error: Tool X is not implemented." }` | Text-only, but structurally cannot reach a mutation |
| TIMEOUT (TTF exceeded) | generic empty-response message; late Rust response is unlistened/unconsumed | N/A — cannot reach a tool call (§19.4) |
| INTERRUPTED / CANCELLED | as of this stage: `{ content: "Cancelled. Nothing was changed.", metadata: { notApplied: true, cancelled: true } }` where a response is returned at all; elsewhere, execution is skipped entirely | **Structural as of this stage** (§19.5, defect #2) |
| UNKNOWN / INTERNAL FAILURE | same catch-all | **Structural as of this stage** |

**Core invariant** ("no failed or uncertain mutation may be represented as
applied") — held for every REFUSAL/NOT-FOUND/SANDBOX case already, and now
holds structurally (not just by wording) for the catch-all too.

**Second invariant** ("failure must not silently leave a partial state") —
every single-table create/update relies correctly on SQLite's own
single-statement atomicity (verified — no multi-statement, unwrapped
mutation reachable from `toolExecutor.ts`); the one multi-table Atlas
mutation (`project_delete`) already uses `database::with_transaction`
(Stage 2C). One NON-Atlas partial-write risk was found and disclosed,
not fixed — see §19.13.

**Third invariant** ("a developer can reconstruct the chain without
arbitrary console output") — answered directly in §19.12.

### 19.2 Observability chain

Traced for one representative mutation (`create_task` from a normal chat
turn) through every stage listed in the instructions:

| Stage | Had before this stage? | Has now |
|---|---|---|
| Turn/request identifier | **No** — `sessionId`/`conversationId` is `MAIN_CHAT_CONVERSATION_ID`, a fixed constant for the whole chat panel, not per-turn (confirmed: zero identifier ties one user message to its tool execution and log lines) | **Yes** — `turnId`, §19.3 |
| Timestamps | Yes (`Date.now()` on every log entry, `AgentActionLogEntry.timestamp`) | Unchanged |
| Project ID | Yes (`ExecutionContext.projectId`, threaded since Stage 2F's `ChatInterface` fix) | Unchanged |
| Surface | Implicit (which code path ran) — not logged explicitly | Unchanged (disclosed, §19.13) |
| Mode/provider | Logged at tool-selection time (`appLog('[Atlas]', 'Tool catalogue ...')`) but not tied to a turn id | Now carries `turnId` |
| Selected tool | Yes (`toolCall.name`), but not correlated to the turn without timestamp-guessing | Now tagged in `[ToolExecutor]`'s own entry log |
| Resolved target | Yes (`console.log` in `resolveRegisterTarget`/`update_task`, e.g. `→ "title" (id) via id`) | Unchanged (already useful, just not turn-tagged — deliberately left as `console.log`, not elevated to `appLog`, since it is high-volume per-call detail rather than a turn-level event) |
| Execution status | Yes (`ToolResult.content`/`metadata`) | Now structurally complete for the catch-all path too |
| Failure reason | Text (`error.message`) | Unchanged, now always paired with structural `isError` |
| Affected entity | Yes (`result.id`, `previousState`) | Unchanged |
| Applied/not-applied state | Yes (`wasApplied()`), but the ONE path it could be structurally wrong on (an uncaught exception) is now fixed | Fixed, §19.5 |

**No full prompts, secrets, API keys, document contents, or project data
were added to any log line.** Every new log call added in this stage
carries only: `turnId`, tool name, target/project id, and (for the
claim-check lines, already pre-existing) the tool names involved — the same
fields the pre-existing `appWarn`/`appError` calls already carried.

### 19.3 Correlation strategy

**Before this stage: no correlation was possible beyond timestamp
proximity and the constant conversation id.** Two independent id-like
mechanisms existed and neither reached the mutation/audit path: a
performance-trace `requestId` in `EnhancedChatPanel.tsx` (dead for the main
chat panel — never passed into `agentController.processMessageStream`), and
a Rust-side `renderer_bridge.rs` `request_id` (correlates the OPPOSITE IPC
direction — Rust calling into the renderer — unrelated to a user's turn).

**Added**: a single `turnId` (`` `turn_${Date.now().toString(36)}_${random}` ``),
generated once at the top of `agentController.ts::processMessageStream()`
and threaded ONLY through the paths that need it — no distributed tracing
framework, no new persisted table:

- `ExecutionContext.turnId` (new optional field, `toolExecutor.ts`) — passed
  at all 9 live `toolExecutor.execute()` call sites reachable from an actual
  user turn (the main tool loop, both hallucination-recovery paths, the
  retrieval fallback, the iterative follow-up loop, and both of
  `executeAction`'s write paths for "Direct CRUD" and a confirmed
  delete-proposal). The dead `processMessage`/`processRequest`/`sendMessage`
  family (confirmed zero production callers, matching the already-recorded
  F3/F8 finding) was deliberately left untouched — no value threading an id
  through code nothing calls.
- `toolExecutor.execute()`'s own entry log and catch-all error log now
  prefix with the turn id when present.
- The three claim-check log lines (`announcedOnly`/`unattempted`/`fabricated`)
  now carry `turnId` alongside the fields they already logged.

This answers exactly the two questions the instructions posed: "which tool
execution belonged to this chat message" (filter `[ToolExecutor]` lines by
`turnId`) and "which database result caused Atlas to say this" (the
claim-check log for that same `turnId` names the tool, the applied/executed
sets, and the reason).

### 19.4 Provider unreachable / timeout — evidence

**Local, native E2E (`atlas-e2e-failures.mjs`, Part 4)**: the fake model
server standing in for llama-server was genuinely killed (real
connection-refused, not a mocked error status), a chat turn was sent, and:
no tool executed, no row was created, the user received a non-empty,
truthful message, and no fabricated success language appeared. Passed
against the real desktop app.

**Cloud**: traced, not re-executed natively (already covered structurally
by Stage 2F's cloud seam and `cloudErrors.ts`'s existing classification,
which a raw `fetch()` network failure correctly reaches via
`FallbackCloudService`/`_cloudErrorMsg` in `agentController.ts`).

**Timeout (TTF)**: traced in full, not empirically re-executed (manipulating
the adaptive TTF floor deterministically would need its own harness with no
new safety information over what the trace already shows). The trace is
airtight enough to state as fact: on TTF-exceeded, `textAiService.ts` yields
`__TTF_EXCEEDED__` and breaks its polling loop, but the underlying Rust
`ai_stream_chat` HTTP request is **not cancelled** — no `AbortSignal`
reaches it at all (`_signal` in `streamChatResponse` is unused, confirmed
by the leading underscore). The abandoned request keeps running and
emitting Tauri events in the background. It cannot reach tool execution
regardless: `unlistenToken()`/`unlistenDone()`/`unlistenError()` are called
in the `finally` block, so those events land with no listener, and the
`invoke('ai_stream_chat', ...)` promise's eventual resolution is never
`.then()`'d by anything (only `.catch()` is attached). **Consequence
disclosed, not fixed**: the orphaned request wastes llama-server's
inference slot for the rest of its run, which can slow a subsequent turn —
see §19.13.

### 19.5 Defects found (this stage)

Two are genuine safety-invariant gaps, fixed; the rest are disclosed with
severity, per the instruction to fix only what the evidence shows is unsafe
and record the rest.

**#1 — `toolExecutor.execute()`'s catch-all had no structural failure
flag.** The single `try/catch` wrapping all ~150 tool cases (the only
handler for an uncaught Rust/IPC throw, a thrown `TypeError`, or any other
unanticipated failure) returned `{ content: "Failed to ${tool}: ${msg}" }`
with **no `metadata`** — `wasApplied()` happened to classify it correctly
only because the literal word `"Failed"` is in its `FAILURE_PREFIXES` list.
Rewording that one template string would have silently flipped every
uncaught failure to "counted as applied," with nothing in the type system
or test suite positioned to catch it. **Fixed**: the catch now returns
`metadata: { notApplied: true, isError: true }` — structural, independent
of wording.

**#2 — No abort-gating before tool execution.** `agentController.ts`
checked `signal?.aborted` inside the token-STREAMING loops (stopping
further tokens from being fetched) but nowhere in the tool-call
resolution/execution code that runs immediately after — five separate live
write paths were affected: the main tool-execution loop, both
hallucination-recovery blocks, the iterative follow-up loop, and
`executeAction`'s two write paths (the "Direct CRUD" no-LLM fast path and a
confirmed delete-proposal). A tool call already fully parsed from streamed
content before the user clicked Stop executed regardless. **Fixed**: an
abort check now gates each of those five paths; `executeAction` returns an
explicit `{ metadata: { notApplied: true, cancelled: true } }` response
when invoked post-abort. **Proven non-vacuously in the real app**
(`atlas-e2e-failures.mjs` Part 12a) — see §19.9.

**#3 — Most `delete_*` tool handlers discarded the Rust rows-affected
count.** Stage 1 added real row-count returns (`Result<usize, String>`) to
`task_delete`/`note_delete`/`event_delete` specifically so a delete that
raced with another delete of the same row (or resolved a since-vanished id)
could be told apart from a genuine delete — `delete_project`'s handler
already consumes it correctly (Stage 2C) and its own comment claims this
"match[es] every other delete handler's wasApplied() contract." That claim
was false: `delete_task`, `delete_note`, and `delete_event` (plus
`delete_task`'s and `delete_event`'s own cross-type fallback branches) all
discarded the returned count and always reported "Successfully deleted."
**Fixed** for these three (and their fallback branches) — same pattern as
`delete_project`, checking the count and returning `notApplied` on zero.

**#4 — The rest of the `delete_*` family cannot be fixed at the TS layer
alone — disclosed, not fixed.** `risk_delete`, `submittal_delete`,
`rfi_delete`, `co_delete` (and by the same pattern, likely others not
individually re-checked: `delete_finance_row`, `delete_deliverable`,
`delete_cost_estimate`, `delete_notebook`, `delete_time_entry`) return
`Result<(), String>` in Rust — the row count is discarded even earlier, at
the SQL layer, before it ever reaches TypeScript. Fixing this needs a
Rust-side change (mirror `task_delete`'s `Result<usize, ...>` shape) **and**
a matching `toolExecutor.ts` change, for roughly ten handlers across two
files — a real, bounded, well-understood piece of work, but larger than
this stage's remaining scope. See §19.13 for severity.

**#5 — Local-mode provider errors collapse to one generic message,
discarding the real cause.** `textAiService.ts`'s `streamError` variable is
assigned in three places and read in none — connection-refused, an HTTP
error status from llama-server, and a genuinely empty generation ALL
produce the identical "local model produced an empty response... check
that llama-server is running" text. The cloud path, by contrast, correctly
classifies and surfaces the real cause via `cloudErrors.ts`. Not a safety
violation (no fabricated success, ever) — a diagnostic-precision gap.
Disclosed, not fixed; see §19.13.

**#6 — `AiAuditEntityType` mislabels RFI and Change Order creations as
`'note'`** (`toolExecutor.ts`, the `create_rfi`/`create_change_order`
cases) — structurally forced, since the type union has no `'rfi'`/`
'change_order'` member. Confirmed this does NOT compromise the
failure-diagnosis chain this stage cares about: `useAiAuditStore` has no
attempted/applied distinction at all and is only ever called on apparent
success, so it was never the audit trail a reported failure gets
reconstructed from — that is `appLog`/`appWarn`/`appError` (now
`turnId`-tagged) for interactive chat and the already-correct
`AgentActionLogEntry` for the autonomous loop. Cosmetic, already recorded
in prior-stage memory, left for a future stage.

**#7 — `cost_estimate_update` issues up to 9 separate, individually
auto-committed `UPDATE` statements with no transaction wrapper** — a
genuine partial-write risk if a later statement fails after an earlier one
committed. **Confirmed NOT reachable by Atlas at all** — grepped
`toolExecutor.ts` for any call to `costEstimate:update`/`cost_estimate_update`:
none exists; this command is only reachable from `CostEstimatePanel`'s own
manual-editing UI. Out of THIS stage's declared scope ("For every Atlas
operation…"). Disclosed for a future general-app audit.

### 19.6 Defects fixed (summary)

Three files, four production changes:

| File | Change |
|---|---|
| `src/renderer/lib/toolExecutor.ts` | Catch-all now sets `metadata: { notApplied: true, isError: true }` (#1); `delete_task`/`delete_note`/`delete_event` + their cross-type fallbacks now check the real rows-affected count (#3); `turnId` added to `ExecutionContext` and threaded through, plus entry/error logging (§19.3) |
| `src/renderer/lib/agentController.ts` | Abort-gating added at all 5 live write paths (#2); `turnId` generated once per turn and threaded through every live `toolExecutor.execute()` call and the claim-check log lines |
| `.e2e-tauri/fake-model-server.mjs` | `chunkDelayMs` support added to the streaming response, so a test can reliably time an interruption (test infrastructure, not production) |

No schema changes, no new Tauri commands, no changes to any prompt, tool
schema, or resolution logic.

### 19.7 Malformed model output

Tested directly (`stage2gFailureInjection.test.ts`): an unrecognised tool
name reaches `toolExecutor.execute()`'s default case
(`Error: Tool X is not implemented.`) — refused, `wasApplied()` false, no
row created. Invalid JSON / a malformed action block: `parseToolCalls`'s
four-strategy fallback (already existing, unit-tested elsewhere) returns an
empty array on total failure, so zero tool calls result — the model's raw
prose becomes the final answer, which is exactly the shape `claimCheck.ts`
exists to catch if that prose then claims a completion (§19.9). Invalid
enum values on a register status write are refused, never coerced
(pre-existing `resolveStatus`/`registerStatusParity.test.ts` coverage,
re-confirmed by reading, not re-tested here — no new evidence suggested it
had regressed). Wrong-typed arguments (e.g. a numeric status) are silently
ignored by Rust's typed `serde_json::Value` getters (`.as_str()` returns
`None`), falling back to the row's current/default value rather than
crashing — safe by construction, not by an explicit check.

### 19.8 Target disappears between preflight and execution

Traced the full path and found it is **already safe by construction, with
two independent layers**, not one:

1. Every write resolves against a candidate list fetched **fresh, at actual
   execution time** — never a preflight-time cache, never the working-set
   hint. `entityPreflight.ts`'s own documentation already states this
   ("still a HINT: writes resolve through targetResolution.ts").
2. Even when the TS-side list still contains the row (a race narrower than
   step 1 already closes), Rust re-checks existence immediately before
   writing — `task_update`: `task_get(id)?.ok_or("Task not found")?`,
   evaluated before the `UPDATE` statement.

**Proven non-vacuously** (`stage2gFailureInjection.test.ts`): a mock
simulates the row vanishing between the TS-side list fetch and the Rust
write (exactly matching real `task_update`'s two-step shape) — the result
is a clean refusal (`metadata.notApplied: true`, `wasApplied()` false), no
alternate row substituted, reaching this state THROUGH the same catch-all
hardened in defect #1 — the two fixes compound correctly.

### 19.9 Failure-honesty evidence (claimCheck / wasApplied)

- **Extended, not rebuilt.** `claimCheck.test.ts` (530 lines, pre-existing)
  already covers the fabricated-confirmation incident, announced-but-not-
  acted, refusals, questions, offers, and the classifier-miss corpus. This
  stage added exactly the case it did not: a model response that claims
  success in its FINAL prose while contradicting its OWN tool result that
  already refused — `checkTurnClaim` correctly returns `fabricated: true`
  (verified: `executedTools` includes the write, `appliedTools` does not,
  since the tool ran and refused — the completion-claim text is still
  caught because the early `appliedTools.some(isWriteTool)` short-circuit
  correctly does not fire). Also covered: mixed refuse-then-claim language
  in one response, and confirmed a genuine failure admission
  ("I could not update it") is never misflagged.
- **`wasApplied()` contract audited** across create/update/delete/no-op/
  refusal/DB-error classes (§19.1's table). The one structural gap found
  (the catch-all, defect #1) is fixed; no other class was found relying
  on text alone where a caller could reasonably expect structural safety —
  ad-hoc `"Error: ... is required"` validation strings still rely on the
  text-prefix convention, same as before this stage, and are lower risk
  since their wording is stable, hand-written, and never auto-generated
  from a Rust error message the way the catch-all's was.
- **Proven in the real app**, not just at the unit level: Stage 2F's own
  Part 8 (fabricated RFI closure, no tool call at all) and this stage's
  interrupted-streaming scenarios both exercise the live claim/apply path
  end-to-end against the real desktop application.

### 19.10 Transaction / partial-state evidence

Single-table Atlas mutations correctly rely on SQLite's own
single-statement atomicity (confirmed: `task_create`/`task_update`/
`rfi_create`/`rfi_update` and every other checked create/update issue
exactly one bare `INSERT`/`UPDATE`). The one multi-table Atlas mutation
(`project_delete`) already uses `database::with_transaction` (Stage 2C).
The one transaction gap found (`cost_estimate_update`, 9 unwrapped
statements) is not Atlas-reachable — §19.5 defect #7.

### 19.11 Retry / idempotency evidence

**No automatic retry exists anywhere near a mutation/IPC call path** —
confirmed by direct grep across `toolExecutor.ts`, `agentController.ts`,
and `tauriAdapter.ts` (zero hits) plus a full read of the one `with_retry`
wrapper in the Rust backend (`inference_backend.rs`), which is scoped to a
single non-streaming, no-side-effect model-inference HTTP call, runs
attempts sequentially, and returns on first success — it cannot itself
produce two writes.

**Infrastructure-level retry (the realistic "same logical action fires
twice" scenario) is what `create_task`'s existing duplicate guard exists
for** — exact-title and fuzzy-substring matching against open tasks in the
same project, refusing with `metadata.skipped` (which `wasApplied()`
already understood before this stage). **Proven non-vacuously**
(`stage2gFailureInjection.test.ts`): a second identical create is blocked,
exactly one row exists, and `wasApplied()` correctly reads the refusal.

### 19.12 Streaming / interruption findings

Three distinct cases, proven in the real desktop app
(`atlas-e2e-failures.mjs`), not simulated:

1. **Before the tool call is accepted** — a complete, valid action block
   streamed in full, then Stop clicked before tool execution: **no write
   occurs** (defect #2's fix, proven end-to-end).
2. **Tool executes, then the turn is interrupted** — a short turn allowed
   to complete naturally (the row IS created, correctly), then the app
   RELOADED (simulating an abnormal end / app restart): **the mutation
   survives exactly once** — not replayed, not lost.
3. Not separately built: "stream ends abnormally after tool result, before
   final prose" — covered by the SAME evidence as case 2, since the
   database state (not the stream's completion) is what both the UI and
   the action log must agree with, and case 2 already proves the database
   state is authoritative and survives independently of how cleanly the
   stream itself ended.

**A genuine implementation detail surfaced while building these tests**:
`agentController.ts`'s `streamChunk()` suppresses ALL live display once an
`` ```action `` block is detected in the accumulated content — including
retroactively suppressing the chunk that contained it. This is intentional
existing behaviour (the raw action-block syntax is never meant to reach the
user), but it meant the interruption test could not use DOM-polling to time
the Stop click and used a fixed, evidence-based delay instead (documented
in the test file itself). Recorded here because it is exactly the kind of
"non-obvious runtime behavior a test's own assumptions can get wrong"
this whole audit's evidence-first methodology exists to catch — caught by
reading the actual failure, not by assuming the test's first draft was
right.

### 19.13 Project-context immutability findings

**Safe by construction, not by an explicit guard.** `context.projectId` (an
`AgentContext` built once via `getContext(conversationId, projectId)` at
the top of `processMessageStream`) is a plain JS variable captured in the
generator function's closure. Nothing in `processMessageStream` re-reads
`params.id`/the current route mid-turn — a navigation event firing while a
turn is in flight simply has no code path that could reach back into an
already-running generator's closed-over `context`. A turn started in
Project A therefore stays scoped to Project A for its entire execution
regardless of what the user navigates to afterward; it is structurally
impossible for it to silently retarget, matching the instruction's
requirement exactly. Not given a dedicated E2E scenario — the mechanism is
a language-level guarantee (a closed-over `const`/local binding), not
runtime logic that could regress independently of a wider refactor of
`processMessageStream` itself, and Stage 2F's Part 9 already exercises the
adjacent (and harder-to-get-right) case of switching projects BETWEEN
turns.

### 19.14 Autonomous / scheduled failure findings

Both traced in full against the actual code (not re-executed, since the
existing evidence is unambiguous and a live autonomous-loop E2E test
would need its own separate, longer-running harness per this stage's own
"one representative path is enough" instruction):

- **Autonomous loop**: a failed step never sends a success notification
  (`reportResult` gates strictly on `result.success`); `repeatGuard` only
  counts SUCCESSFUL prior actions, so a failure is correctly eligible for
  retry next cycle and does not trip "stuck" escalation on its own;
  `lastExecutionTime` is set unconditionally before the attempt, so a
  failure does not shorten the rate-limit interval — no rapid-retry path
  exists. All three already correct; nothing changed.
- **Scheduled intents**: `runDueIntents()` sweeps stale claims first each
  cycle (crash recovery), and a thrown action inside the try is caught and
  explicitly releases the claim back to `pending` — never stuck, never
  falsely marked fired. One caveat recorded, not a bug: a Telegram delivery
  failure inside the `notify` action is deliberately swallowed (the intent
  still resolves `'fired'`) — an intentional, pre-existing design choice
  that "fired" means "attempted," not "the phone definitely buzzed."

### 19.15 Auditability assessment

> **Can we reconstruct a reported Atlas failure from durable evidence?**

**Yes, for the interactive chat path, as of this stage.** Given a user
report ("Atlas said it changed something, but it didn't"), a developer can
now open Settings → Logs and, from the `[Atlas]`/`[ToolExecutor]` entries
around the reported time, find the `turnId` on the claim-check warning/error
line, then filter every `[ToolExecutor]` entry point/error log carrying
that same id to see exactly which tool(s) were attempted, in what order,
and whether each was applied — without guessing from timestamp proximity
alone, which was the only mechanism available before this stage.

**For the autonomous loop**, `AgentActionLogEntry` already carried
`id`/`timestamp`/`projectId`/`toolName`/`result`/`resultSummary` correctly
routed through `wasApplied()` before this stage — no gap found there.

**Remaining honest gap**: the interactive-chat `turnId` lives only in the
in-memory `LogEntry` ring buffer (`useLogStore.ts`, 300-entry cap, does not
survive an app restart) — a report investigated after a restart has no
durable trail beyond the database's own final state (which IS always
truthful, per §19.1's invariants) and the `AgentActionLogEntry`/audit-store
rows that DO persist to SQLite for their own respective paths. Persisting
the interactive-chat log to disk was considered and deliberately not done:
it would be a genuine logging-infrastructure project (rotation, size
limits, a new table or file format) disproportionate to what this stage's
evidence justified — the in-memory buffer already answers the stated
diagnostic questions for a report investigated in the same session, which
is the overwhelming majority of real "Atlas said X" reports.

### 19.16 New tests added

| File | Coverage |
|---|---|
| `src/renderer/tests/stage2gFailureInjection.test.ts` (10 tests) | Catch-all structural failure + non-vacuous proof of the pre-fix shape; duplicate/retry safety (exact + fuzzy); target-disappears-between-preflight-and-execution race; unrecognised tool name; 3 new claimCheck adversarial cases |
| `.e2e-tauri/atlas-e2e-failures.mjs` (4 scenario groups, native E2E) | Local provider unreachable (real killed process); interrupted streaming before tool execution; mutation survives a late interruption + reload without duplication |

Both run against the real application/real SQLite; only the model's output
is scripted, identical philosophy to Stage 2F's suite.

### 19.17 Non-vacuous proof

- Defect #1 (catch-all metadata): reconstructed the exact pre-fix shape
  (`{ content: "Failed to ..." }`, no metadata) with a REWORDED message and
  showed `wasApplied()` misclassifies it as applied — proving the fix
  removes a real, wording-dependent fragility rather than one that only
  ever manifested by coincidence.
- Defect #2 (abort-gating): proven directly in the real desktop app — the
  interruption scenario is exactly the shape that would have executed the
  tool call under the pre-fix code (a complete action block already
  streamed, no gate before execution); it now refuses.
- Defect #3 (delete rows-affected): the fix mirrors `delete_project`'s
  already-proven Stage 2C pattern; not independently re-broken and
  re-fixed, since the underlying Rust capability (`Result<usize, _>`) was
  already correct and tested — only the TS-side consumption was missing.
- **Tests that would have caught known historical issues**: none of this
  stage's new tests replay a PRIOR incident (Stage 2F's suite already owns
  that ground) — they cover NEW failure classes this stage's own
  investigation surfaced, which is why each carries direct evidence of
  failing against the pre-fix code rather than a historical transcript.

### 19.18 Failure matrix

| Failure | Expected user result | DB state | Retry behavior | Audit state | Test |
|---|---|---|---|---|---|
| Local provider offline | Truthful failure message, no fabricated success | Unchanged | User-initiated only | `wasApplied()` false | `atlas-e2e-failures.mjs` Part 4 |
| Cloud provider offline | Classified failure (`cloudErrors.ts`) | Unchanged | Cloud→cloud→local fallback (pre-existing, Stage 2C-adjacent) | `wasApplied()` false | Traced (§19.4); not re-executed |
| Timeout (TTF) | Empty-response message; local Rust request abandoned, not cancelled | Unchanged (cannot reach tool exec) | None automatic | N/A — no tool attempted | Traced (§19.4) |
| Malformed tool call | Refused / falls through to prose | Unchanged | N/A | `wasApplied()` false | `stage2gFailureInjection.test.ts` |
| Invalid target | Candidate list or not-found refusal | Unchanged | N/A | `metadata.notApplied` | Pre-existing `registerTargeting`/`updateTaskTargeting` + Stage 2F Part 7 |
| Target removed after preflight | Refusal, no substitution | Unchanged | N/A | `metadata.notApplied` | `stage2gFailureInjection.test.ts` |
| DB write failure | Truthful failure | Unchanged, no partial write | User-initiated | `metadata.notApplied`+`isError` | `stage2gFailureInjection.test.ts` |
| Duplicate/retry (create) | Refused as duplicate | Exactly one row | N/A — refused, not retried | `metadata.skipped` | `stage2gFailureInjection.test.ts` |
| Fabricated success claim | Correction appended (claimCheck) | Unchanged | N/A | `appError('[Atlas]', ...)` with `turnId` | `claimCheck.test.ts` + `stage2gFailureInjection.test.ts` |
| Interrupted stream (pre-execution) | Turn ends, nothing claimed | Unchanged | User-initiated resend | N/A — never attempted | `atlas-e2e-failures.mjs` Part 12a |
| Interrupted stream (post-execution / reload) | Reload shows the real state | Mutation persists exactly once | N/A | Unaffected | `atlas-e2e-failures.mjs` Part 12b |
| Project switch during turn | Turn stays scoped to its original project | Correct project only | N/A | Unaffected | Safe by construction (§19.13) |

### 19.19 Remaining gaps, classified

- **P2** — `risk_delete`/`submittal_delete`/`rfi_delete`/`co_delete` (and
  likely more) discard the rows-affected count at the Rust layer, so a
  delete racing with another delete of the same row over-reports success.
  Narrow window, no wrong-row risk, real. Needs a Rust change + matching TS
  change across ~10 handlers.
- **P2** — Local-mode provider failures collapse to one generic message;
  the real cause (`streamError` in `textAiService.ts`) is computed and
  discarded. Diagnostic-precision gap, not a safety violation.
- **P3** — `AiAuditEntityType` mislabels RFI/CO creations as `'note'`.
  Cosmetic; does not touch the failure-diagnosis chain (§19.5 #6).
  Pre-existing, already recorded in prior-stage memory.
- **P3** — `cost_estimate_update`'s 9-statement partial-write risk. Real,
  but not Atlas-reachable; out of this stage's scope by definition.
- **P3** — The interactive-chat `turnId` trail does not survive an app
  restart (in-memory only). Deliberate scope decision (§19.15), not an
  oversight.
- **P3** — A TTF-abandoned local request is not cancelled and continues
  consuming llama-server's inference slot. Cannot reach a mutation
  (proven), so it is a performance/resource concern, not a safety one.

None of these block real-world use of the failure/recovery/observability
guarantees this stage set out to verify; each is disclosed with the
evidence needed for a future stage to pick up without re-deriving it.

**STAGE 2G COMPLETE — failure/recovery/observability invariants verified;
no blocker remains.**

---

## 20. Final P1 Remediation — Project Resolution (2026-09-16)

An independent final readiness audit (`FINAL_READINESS_AUDIT.md`, run against
`f419305`) classified the application **NOT READY**, finding one P1 blocker
that survived every stage above: project-scoped writes could resolve to the
**wrong project** while reporting a clean success, because project-name
resolution used unguarded first-match substring search with no ambiguity
check. This section is the isolated remediation of that ONE blocker. It does
**not** revisit, merge, or fix any of that audit's other findings (F-2
through F-17) — those remain exactly as reported, listed untouched at the
end of this section.

### 20.1 Original blocker — independently reproduced before any fix

Two projects, `"Hverfisgata 12 - viðbygging"` (touched more recently) and
`"Hverfisgata 12"` (the exact name a user would type), each holding a task
titled `"Úttekt"`. Against the real `toolExecutor`, on `f419305`, before any
change in this section:

```
update_task { targetName:'Úttekt', _projectName:'Hverfisgata 12', status:'done' }
  → rows written: ["long-1"]        ← "Hverfisgata 12 - viðbygging"'s row
  → returned: Updated "Úttekt" — status done.
```

The user's **complete, exact, unambiguous** project name resolved to a
different project, and the write reported success. Confirmed via a temporary
probe test (deleted after use, superseded by §20.9's permanent suite) —
non-vacuous by construction, since it ran against the unmodified head.

### 20.2 Root cause — every independent resolver found

Per the remediation brief's explicit instruction not to assume the three
previously-named sites were the only ones, the entire repository was
searched for `_projectName`, `includes(`, `startsWith(`, `projects.find`,
and every project-list scan feeding a write. **Nine** distinct code
locations carrying the same bug shape were found, not three. Two of the
nine are not independent buggy implementations in their own right:
`reschedule_project`/`check_schedule` (row 5) had no matching logic of its
own — it was buggy only because it called row 1's unsafe function — and row
2 (`resolveTargetProject`'s name tier) also called row 1's function
pre-fix. Row 2 is listed separately here because this remediation
deliberately SEPARATED it from row 1: post-fix it calls `resolveWriteTarget`
directly so it can surface a proper `ambiguous` result with a candidate
list, which row 1's bare `string | undefined` return could never carry. The
remaining seven rows (1, 3, 4, 6, 7, 8, 9) each had their own, textually
distinct, unguarded matching logic — row 9 alone covers two separate files
(`RfiLog.tsx` and `Tasks.tsx`), each with its own copy of the identical bug:

| # | Location | Reached by | Exact tier? | Ambiguity refusal? | Severity |
|---|---|---|---|---|---|
| 1 | `toolExecutor.ts` `resolveProjectRef` (standalone helper) | 12 direct callers (3 cost-estimate reads, `log_email`, `schedule_reminder`, `link_entities`, `list_reminders`, `list_links`, 4 more list handlers) | Yes | **No** | High — feeds several register writes |
| 2 | `toolExecutor.ts` `resolveTargetProject`'s name tier (a SIBLING fix, not a caller of #1 — it calls `resolveWriteTarget` directly) | 16 `create_*` handlers, via `projectResolutionError` | Yes | **No** | High — feeds every register `create_*` |
| 3 | `toolExecutor.ts` `update_task` (inline) | `update_task` | **No** | **No** | **Critical — the live reproduction** |
| 4 | `toolExecutor.ts` `update_tasks` (inline) | batch re-baseline | **No** | **No** | Critical — bulk write |
| 5 | `toolExecutor.ts` `reschedule_project`/`check_schedule` | bulk schedule re-baseline — upgraded from calling #1 to calling #2's resolver directly | Yes (via #2) | **No** | Critical — audit reproduction #3 |
| 6 | **`ToolExecutor.resolveProjectId`** | **unconditional pre-processing at the top of `execute()`, for EVERY tool call** whose `projectId` arg isn't UUID-shaped | Yes | **No** | **Most dangerous — see §20.3** |
| 7 | `toolExecutor.ts` `list_tasks`/`get_project_tasks` | read path | No | **No** | Medium — read-only, but adjacent to #6 |
| 8 | `toolExecutor.ts` `link_notebook_to_project` | notebook↔project link (write) | No | **No** | High — misdirects document filing |
| 9 | **`RfiLog.tsx` / `Tasks.tsx` CSV import** | **UI-driven bulk create, no Atlas/model involved at all** | No | **No — worse: an EMPTY cell matched every project** | **High — live, human-reachable, no AI uncertainty gating it** |

Two Rust-side resolvers were checked and found **already correct**, requiring
no change: `project_get_by_name` (`entities.rs`, fixed in Stage 2B to exact
match only) and its caller `resolve_project_reference` (`api_server.rs`).
Both are exact-or-refuse, a strict subset of the renderer's new
exact-or-unique-substring-or-refuse semantics — compatible by construction.

**One further site was found and deliberately NOT fixed — `entityResolver.ts`
(`resolve()`, supports `entityType: 'project'`).** It has the identical
ambiguity-blind `.find()` bug on its partial-match tier. It is **not fixed**
because it is **provably unreachable**: `resolve_entity`, its only tool-level
caller, is absent from both `toolSchemas.ts` and `agentController.ts`'s
`isValidToolName` — confirmed by grep, zero hits in either. No model can ever
invoke it. This is the same class of finding as the audit's own F-10
(`USE_CREATED_PROJECT`'s dead fallback) — a latent trap in dead code, not a
live defect — and is classified accordingly in §20.11, not fixed here, to
keep this remediation isolated to reachable paths per the brief's own
instruction not to perform a broad rewrite. `entityResolver`'s OTHER live
caller (`scaffoldSessionService.ts:364`) uses `entityType: 'task'`,
already scoped to one project via `context.projectId` — a task-dependency
resolution bug sharing the same root cause, but not a PROJECT-selection bug,
and out of this section's declared scope.

### 20.3 Why site #5 was the most dangerous finding

`ToolExecutor.resolveProjectId()` ran **unconditionally, before the switch
statement**, for every tool call — including ones that would otherwise reach
the now-fixed `resolveTargetProject`. A model that puts a human name directly
into the `projectId` argument (rather than `_projectName`) is explicitly
documented, expected behaviour elsewhere in this same file ("models
routinely put a human name where an id belongs"). Before the fix, this
function's own substring tier silently rewrote `toolCall.args.projectId` to
a **valid-but-wrong** project UUID at this pre-processing step — so by the
time execution reached the switch statement, `resolveTargetProject` saw only
a syntactically valid, EXISTING project id and correctly trusted it as
caller-supplied and authoritative. **This was a complete, silent bypass of
every other fix in this section simultaneously**, for any tool call shaped
this way. Fixing the switch-statement-level resolvers alone would not have
closed the P1.

### 20.4 Resolution contract implemented

One rule, applied everywhere in §20.2's table:

> A project-scoped operation resolves EXACTLY, or refuses. Exact name match
> wins outright. A UNIQUE substring match is accepted (the existing product
> contract — `resolveWriteTarget` already worked this way for every
> row-level write). Two or more candidates, or zero, REFUSE — never a guess,
> never a fallback to an unrelated project.

Implemented by reusing `resolveWriteTarget` (`targetResolution.ts`) — **not**
a new function — applied to `Project.name` exactly as it was already applied
to a task's or register row's title. This was the explicit recommendation in
`FINAL_READINESS_AUDIT.md` §"Smallest likely remediation," and is why no new
resolution algorithm was written anywhere in this section: the correct,
tested template already existed.

`resolveTargetProject`'s three-tier priority (unchanged in shape, its name
tier now safe):

1. An explicit, valid project named in the call — exact-or-unique-name, or a
   UUID that exists. **Ambiguous now refuses** (new: a proper
   `{ kind: 'ambiguous', candidates, message }` outcome, carrying a candidate
   list exactly like a row-level refusal).
2. The ACTIVE project (`context.projectId`) — unchanged.
3. Exactly one project exists in the whole workspace — unchanged, a
   certainty, not a guess.

### 20.5 Implementation

**One shared primitive (`resolveWriteTarget`, unchanged), wired into every
one of §20.2's nine locations:**

- `toolExecutor.ts`: `resolveProjectRef` (12 direct callers) and
  `resolveTargetProject`'s name tier (16 `create_*` handlers via
  `projectResolutionError`, which gained an `ambiguous` branch) now share
  `resolveWriteTarget`. `create_contact`/`create_meeting_minutes` — the two
  callers that previously checked `kind === 'name-not-found'` rather than
  `kind !== 'resolved'` — were updated to also refuse on the new `ambiguous`
  kind, so a project-optional create cannot silently file an ambiguously-named
  reference as unlinked.
- `reschedule_project`/`check_schedule` were upgraded from the narrow,
  standalone `resolveProjectRef` to the full `resolveTargetProject` — closing
  the ambiguity bug AND gaining the active-project/only-project fallback
  tiers every other write tool already had (previously this pair **always**
  hard-refused with no project named, even from the project's own page — a
  real, if lesser, inconsistency fixed as a natural consequence of sharing
  the one resolver rather than a separately-scoped change).
- `update_task` / `update_tasks` — the two inline copies with **no exact
  tier at all** — now scope candidates via `resolveWriteTarget` directly,
  and **a named-but-unresolvable project now refuses the whole operation**
  rather than silently falling through to searching every project in the
  workspace (the `if (scoped) { candidates = … }` shape meant "not found"
  and "ambiguous" were previously indistinguishable from "no project named,"
  all three defaulting to an unscoped search).
- `ToolExecutor.resolveProjectId` (§20.3) rewritten to the same algorithm.
- `list_tasks`/`get_project_tasks`'s inline copy fixed identically, for
  consistency with the read-path classification precedent in the audit
  itself (§20.2 row 7).
- `link_notebook_to_project` fixed identically; its refusal paths now also
  carry `metadata: { notApplied: true }` (previously relied solely on the
  `wasApplied()` text-prefix convention, which was already correct but
  inconsistent with every other refusal in this file).
- `RfiLog.tsx` / `Tasks.tsx`: both CSV-import handlers now import
  `resolveWriteTarget` from `targetResolution.ts` directly and guard the
  empty-cell case before calling it at all (`projectNameRaw ? resolveWriteTarget(...) : null`),
  closing the worse of the two bugs (an empty "project" column previously
  matched **every** project via `''.includes()`, landing on `projects[0]`
  unconditionally — not even the page's own `defaultProjectId` fallback ever
  ran). The pages' own existing "fall back to the active project" default
  product behaviour is preserved unchanged for the genuine not-found/ambiguous
  case — no new refusal UX was introduced into these two page components,
  matching their existing design.

**Not centralized into a brand-new module, and deliberately so** — the brief
explicitly asked for "one deterministic project-resolution rule... not
architectural churn." `resolveWriteTarget` already was that one rule; this
section's job was making every site actually use it, not inventing a second
one.

### 20.6 Surface coverage

- **Global/in-app chat** — the primary tool loop already passed
  `context.projectId` (verified: all 9 live `toolExecutor.execute()` call
  sites in `agentController.ts` pass `projectId: context.projectId`, from
  Stage 2F's `ChatInterface.tsx` fix). This section did not need to add that
  wiring — only to stop the name-resolution TIER from silently overriding a
  correct active-project match with a wrong explicit one.
- **Notebook chat** — reaches the same `toolExecutor.execute()`, the same
  fix; no separate code path exists for project resolution.
- **Telegram/API bridge (`rendererToolBridge.ts`)** — confirmed by reading
  the file: `handleRequest` passes `{ aiSource: req.source }`, no
  `projectId`, and correctly so — there is no active UI project on this
  surface, and the fix does not manufacture one. §20.9's Part H drives the
  REAL `rendererToolBridge.__testing.handleRequest` (not a hand-copied
  context shape) and proves: an exact name resolves correctly with no active
  project available; an ambiguous name refuses; a missing, required project
  refuses. This is the surface the original audit named as **worst-hit**
  (fuzzy name is the *only* resolution tier available), and it is now
  provably safe.
- **Autonomous loop** — no project-name resolution changes reach this path;
  the loop always operates on a known `projectId` from its own observation
  cycle, never a name. Unaffected, not touched.

### 20.7 Tool-schema correction

All **21** occurrences of the `_projectName` argument description in
`toolSchemas.ts` (four distinct wordings, all variants of *"Project name for
fuzzy lookup"*) rewritten to one canonical description:

> "Project name, used when the id is unknown. Resolves only if it exactly
> matches one project or uniquely narrows to one — an ambiguous or unmatched
> name is refused, never guessed."

Verified: zero remaining occurrences of the word "fuzzy" anywhere in
`toolSchemas.ts`. The two directive files (`surface_cloud.md`,
`surface_local.md`) that mention `_projectName` were checked and left
unchanged — their example usage text was already accurate ("use `_projectName`
when you know the project by name but not by id") and made no claim about
fuzzy/guessing behaviour.

### 20.8 Call-site audit — every occurrence, classified

Per the brief's explicit requirement. Searched: `_projectName`, `fuzzy`,
`includes(`, `startsWith(`, `projects.find`, `projects.filter`, and the
Rust-side `LIKE` project queries.

| Site | Classification | Action |
|---|---|---|
| `resolveProjectRef` (12 call sites) | unsafe write resolution | **Fixed** (§20.5) |
| `resolveTargetProject` name tier (16 call sites) | unsafe write resolution | **Fixed** (§20.5) |
| `update_task` / `update_tasks` inline copies | unsafe write resolution | **Fixed** (§20.5) |
| `reschedule_project` / `check_schedule` | unsafe write resolution (bulk) | **Fixed** (§20.5) |
| `ToolExecutor.resolveProjectId` | unsafe write resolution, universal bypass | **Fixed** (§20.5) — see §20.3 |
| `list_tasks` / `get_project_tasks` inline copy | read-only convenience, adjacent to an unsafe site | **Fixed** for consistency (§20.5) |
| `link_notebook_to_project` | unsafe write resolution | **Fixed** (§20.5) |
| `RfiLog.tsx` / `Tasks.tsx` CSV import | unsafe write resolution, UI-driven, no model in the loop | **Fixed** (§20.5) |
| `entityResolver.ts` `resolve()`, `entityType: 'project'` | unsafe write-ADJACENT resolution, but **unreachable** (unadvertised `resolve_entity` tool) | **Disclosed, not fixed** — §20.2, §20.11 |
| `entityResolver.ts` `resolve()`, `entityType: 'task'` (via `scaffoldSessionService.ts`) | same bug shape, different entity type, already project-scoped | **Out of declared scope** — not a project-selection bug |
| `project_get_by_name` (Rust, `entities.rs`) | safe exact resolver (Stage 2B) | Verified unchanged, compatible |
| `resolve_project_reference` (Rust, `api_server.rs`) | safe exact resolver (Stage 2B) | Verified unchanged, compatible |
| `execute_crud_action` (Rust, `settings.rs`, via `job:create`) | calls the now-verified-safe `project_get_by_name` | Verified safe; the SANDBOX-BYPASS half of this path (F-3) remains explicitly out of scope, untouched |
| `search_global` (Rust, `settings.rs`) | intentionally fuzzy UI search — returns up to 10 candidates for the model/user to pick from, never commits to one | Safe, no action needed |
| `smartRouter.ts` (3 sites) | pass-through — extracts raw user text into `_projectName`, performs no DB lookup itself | Safe, no action needed — resolution happens downstream at the now-fixed sites |
| Every other `projects.find(p => p.id === X)` across the renderer (~45 sites, `agentController.ts`, page components, `mockElectron.ts`, `useProjectStore.ts`, etc.) | safe exact-id lookup | Verified, no action needed |
| Every `projects.filter(p => p.status === 'active')` (RfiLog/ChangeOrderRegister/TransmittalRegister default-project pattern) | intentional, pre-existing product default — same shape my CSV-import fix preserves | Safe, no action needed |

**No project-scoped write path in the renderer retains independent
fuzzy-first selection.** The one exception (`entityResolver.ts`) is
write-ADJACENT (a lookup tool, not a mutation) and provably unreachable.

### 20.9 Regression proof — pre-fix red, post-fix green, non-vacuous

**`src/renderer/tests/projectNameAmbiguity.test.ts`** (new, 31 tests,
sections A–M) covers the full test matrix requested in the brief:

| § | Covers |
|---|---|
| A | Exact overlapping names — `create_task`, `update_task` (the live reproduction, verbatim), `update_tasks` (batch), `reschedule_project` (bulk) |
| B | The reverse exact name resolves to the OTHER project |
| C | Ambiguous partial refuses — `create_task` (incl. while standing on one of the two matching projects), `update_task`, `reschedule_project`, `create_rfi` |
| D | A genuinely unique partial still resolves (existing, preserved product contract) |
| E | An unknown name refuses rather than falling through to an unscoped/every-project search |
| F | The active project is honoured as the default scope (incl. `reschedule_project`'s NEW fallback tier) |
| G | An unambiguous explicit project still overrides the active one, even under a near-collision |
| H | **The real `rendererToolBridge.__testing.handleRequest`** (Telegram/API, no active-project context) — exact resolves, ambiguous refuses, missing-and-required refuses |
| I | Identical task names in two projects cannot cause cross-project mutation — project resolves BEFORE entity |
| J | `create_rfi` (register create) obeys the identical rule |
| K | **The critical `resolveProjectId` universal bypass (§20.3)** — an ambiguous name placed directly in `projectId` refuses; an exact one resolves; `list_tasks` never silently narrows to the wrong project under an ambiguous `projectId` |
| L | `link_notebook_to_project` never links to the wrong project |
| M | The CSV-import matching algorithm (`RfiLog.tsx`/`Tasks.tsx`), tested directly against `resolveWriteTarget` with the exact input shape those two sites now feed it, including the empty-cell case |

Plus the other-`resolveProjectRef`-write-sites block (`log_email`,
`link_entities`): an ambiguous name creates an unscoped row, never a
wrong-project one.

**Non-vacuousness, proven by reverting the production fix in place** (`git
stash push` on `toolExecutor.ts` + `RfiLog.tsx` + `Tasks.tsx` only, keeping
the test file, then `git stash pop` to restore — confirmed via `git diff
--stat` identical before/after):

```
Tests  16 failed | 15 passed (31)   [pre-fix]
```

The 16 failures span sections A, C, E, F, H, K, L, and the other-write-sites
block — i.e., every section that exercises `toolExecutor.ts` directly, and
specifically both the live-reproduction test and the two newly-discovered
critical/dangerous findings (§20.3's `resolveProjectId` bypass and
`link_notebook_to_project`). Section M's 3 tests pass in both states by
design — they test the `resolveWriteTarget` **algorithm** in isolation
(always correct; it was never the bug) rather than the two React pages'
*usage* of it, which has no automated integration test — see §20.10 for
this disclosed limitation.

A second, smaller regression was found and fixed in the same pass:
**`rescheduleProject.test.ts`** had one existing test
(`refuses without a project rather than re-baselining everything`) that
pinned the OLD, narrower `reschedule_project` behaviour (always hard-refused
with no project named, even from the project's own page — because it never
had the active-project/only-project tiers). This was not a regression in the
new suite; it was a correct test of behaviour this section deliberately
improved (§20.5). Updated to assert the new, correct, and consistent
behaviour — with a cross-reference comment to `projectNameAmbiguity.test.ts`
§C/E/F for the genuinely-ambiguous case this test no longer needs to cover
itself.

### 20.10 Native/runtime proof

**A new scenario, Part 11, added to `.e2e-tauri/atlas-e2e.mjs`** — the real
desktop app, real chat panel, real IPC/SQLite, only the model's text
scripted (Stage 2F's harness, unmodified in design). Two projects sharing a
name prefix (`"E2E Atlas — Hverfisgata 12"` / `"E2E Atlas — Hverfisgata 12 -
viðbygging"`), each with an identically-titled task:

1. The user is ON the exact-name project's own page and still explicitly
   NAMES it (proving genuine name resolution, not merely active-context
   matching, which Parts 5/9 already prove) — asserts the named project's
   row changes and the other, identically-titled row does not.
2. In the same context, an AMBIGUOUS explicit reference (the shared prefix)
   — asserts NEITHER project's row changes.

Run against a freshly rebuilt release binary (confirmed to postdate every
source change in this section). Result: **8/8 scenarios passed**
(§20.13) — Parts 1–10 (unmodified) plus the new Part 11.

**Disclosed limitation, stated plainly rather than overclaimed:** the CSV
import fix (`RfiLog.tsx`/`Tasks.tsx`) has no native or component-level test
at any tier — neither page had one before this section, and building React
Testing Library coverage for two large, previously-untested page components
was judged disproportionate to this isolated P1's scope. §20.9's §M tests
prove the shared algorithm is correct; they do not prove the two pages call
it correctly at runtime. This was verified by direct code reading instead
(§20.5), which is a lower evidence tier than a runtime test and is named as
such here rather than left implicit.

### 20.11 Untouched final-audit findings — explicitly not rolled into this fix

Per the brief's explicit instruction. All of the following remain exactly as
`FINAL_READINESS_AUDIT.md` reported them, unfixed and unreverted, and were
not merged into this commit:

- **F-2** — register `delete_*` handlers report success with no existence
  check.
- **F-3** — `execute_crud_action` via `job:create` bypasses the sandbox gate
  (its project-NAME-resolution half is verified safe — §20.8 — but its
  sandbox/duplicate-guard/`wasApplied` gaps are untouched).
- **F-4** — notebook "reasoning mode" is wired to a stub.
- **F-5** — `credentialsNeedReentry` is never surfaced in the UI.
- **F-6** — `log_email`/`schedule_reminder`/`list_reminders`/`link_entities`/
  `list_links` still do not consult the active project as a fallback tier
  (only their AMBIGUITY-safety was fixed here, per §20.5's explicit note —
  the scoping omission itself is unchanged, matching F-6's own severity
  classification).
- **F-7** through **F-17** — cross-project memory visibility, `AiAuditEntityType`
  mislabeling, `autopilotService` running live, `PROJECT_OWNED_TABLES` being
  hand-maintained, dead navigation code, no autonomous-loop E2E evidence,
  local-mode error collapsing, `cost_estimate_update`'s unwrapped statements,
  the TTF-abandoned-request resource leak — all unchanged.
- **Newly found, newly disclosed, explicitly NOT fixed:** `entityResolver.ts`'s
  project-type ambiguity bug (§20.2, §20.8) — unreachable dead code, same
  class as F-10, left for a future dead-code pass rather than fixed blind.

### 20.12 Non-goals honoured

- **No `claimCheck.ts` change.** The write genuinely applied; the guard was
  never responsible for detecting which project it applied to, and nothing
  in this section touches it.
- **No `toolExecutor.ts` rewrite.** Every change traces to a specific,
  identified resolver; the file's overall structure, the other ~150 tool
  cases, and every unrelated handler are byte-identical.
- **No new resolution algorithm.** `resolveWriteTarget` did all the work;
  this section's job was wiring, not invention.
- **No autonomous-loop, cloud-routing, or Rust changes.** `git diff --stat`
  confirms the full file list is exactly six renderer/test files plus the
  E2E harness — no `src-tauri/` file appears in the diff.

### 20.13 Full verification, fresh, in order

- `npx tsc --noEmit` — **0 errors**, checked after every incremental change
  in this section, not only at the end.
- `npx vitest run` — **89 files, 1495 tests, all passed** (1464 baseline +
  31 new in `projectNameAmbiguity.test.ts`, with `rescheduleProject.test.ts`'s
  9 tests — 1 corrected, 8 unchanged — folded into the same total).
- `cargo test -- --skip export_bindings --test-threads=1` — **111 passed, 0
  failed, 4 ignored** — byte-identical to the pre-remediation baseline, as
  expected for a change that touches no Rust file.
- Fresh release build via `build.ps1` (never `npm run build:tauri` directly,
  per this repo's own build rule) — binary timestamp confirmed to postdate
  every source change in this section.
- `node .e2e-tauri/smoke.mjs` (unmodified) — **PASSED** in full.
- `node .e2e-tauri/atlas-e2e.mjs` (Part 11 added) — **8/8 scenarios PASSED**.
- `node .e2e-tauri/atlas-e2e-failures.mjs` (unmodified) — **PASSED** in full.

### 20.14 Production safety

- `gunnars.db` mtime confirmed **Sep 11 11:42** — unchanged before and after
  this entire section.
- The backups folder holds exactly the three genuine backups; no test
  artefact was written there.
- No stray `gunnars-notebook.exe` / `llama-server.exe` / `msedgedriver.exe` /
  `tauri-driver.exe` process remained after the native suites completed.
- No temporary test database (`gn_e2e_*`) remained under the OS temp
  directory after the native suites completed.
- All isolated vitest probes used during independent reproduction (§20.1)
  were deleted before this section's permanent test suite was written; `git
  status` confirms no stray file remains.

**P1 REMEDIATION COMPLETE — ready for independent blocker-closure
verification.**
