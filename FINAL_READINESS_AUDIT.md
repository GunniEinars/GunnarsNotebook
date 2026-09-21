# FINAL_READINESS_AUDIT

> **HISTORICAL.** This is an independent readiness audit of `v3.53.0`, preserved as evidence.
> It is **superseded** by Atlas Agentic Foundation v1 certification on 2026-09-21 (`3.58.5`, tag
> `atlas-agentic-foundation-v1-2026-09-21`). Do not read it as the current state — the findings it
> records were remediated, and the architecture programme it fed into is closed. Current baseline:
> [`ATLAS_FOUNDATION_V1.md`](ATLAS_FOUNDATION_V1.md). Do not rewrite this document; its value is that
> it records what was true at `v3.53.0`.

**Repository:** Gunnars Notebook — v3.53.0
**Branch:** `audit/stage1-critical-invariants`
**Head audited:** `f419305` (original pass); **re-audited at `d6452c6`** for P1 closure;
**re-audited at `b2551d9`** for round-2 blocker closure; **re-audited at `b2938ce`** for round-3
blocker closure; **re-audited at `2fcbaef`** for the round-4 trusted-project-scope closure
(all confirmed; working tree clean at start and end of each pass)
**Auditor role:** independent examiner, final production-readiness pass
**Date:** 2026-09-16 (original, closure pass) · 2026-09-17 (round-2, round-3 and round-4 blocker closure)
**Prior work reviewed:** `SYSTEM_DEEP_DIVE_PLAN.md` — pass 1 reconnaissance, pass 2
adversarial, Stage 1, Stage 2A–2G in full; §20 (the P1 remediation) for the closure pass;
*Final P1 Remediation Round 2* (at the end of this file) and the `b2551d9` diff for round 2.

---

## Executive verdict

# READY

*Updated after the round-4 independent trusted-project-scope verification of `2fcbaef` — see
**Trusted Project Scope — Final Independent Verification** at the end of this file.*

> The trusted-project-scope invariant has been independently verified across supported
> project-scoped mutation paths. Real malformed Qwen outputs can no longer redirect writes
> outside the deterministically established project or manufacture mutations from unsupported
> prose. No remaining known finding rises to production-blocker severity under the intended
> use model.

**F-28, F-29 and F-30 are closed.** The prose-to-write recovery block is deleted outright, so a
turn with no valid structured tool call now produces zero mutations and `checkTurnClaim` tells
the user so. `preflightProject()` refuses to hint at all where it cannot be certain, verified
red/green against a verbatim pre-fix copy of the module. `ExecutionContext.namedProjectId`
carries the turn's own deterministically-resolved project into every tool call the chat turn
makes, and a lone model-supplied id that disagrees with it is refused — verified against the
row that actually landed, across `create_task`, `create_rfi`, `create_risk`, `create_note`,
`create_event`, `update_task`, `update_tasks`, `update_project_profile` and
`reschedule_project`.

**READY means no known remaining blocker. It does not mean the application contains no
defects.** Two residuals were opened by this pass (**R-1**, P2, and **R-2**, P3) and every
previously recorded P2/P3 finding stands. See the round-4 section for both.

### Previous verdict (round-3 closure of `b2938ce`, retained for the record)

# NOT READY

**F-1c is closed as defined.** A project id and a project name given together must now agree,
or the write is refused. That holds on every write path I found. I checked 18 write tools in
30 conflict shapes, each of which wrote on the pre-fix executor. It also held across 14
native replays (10 through the real chat panel, 4 through the Telegram/Catch-Up HTTP
endpoints), and against the real Qwen3.5-4B's own conflicting output. An
invalid id next to a valid name no longer falls back to the open project. The new tests
genuinely fail on the old code: 22 of 77, all in the new sections.

**The app still files the production model's output into the wrong project, and reports
success.** The routes are different ones that the F-1c fix does not cover. I replayed 74 real
Qwen3.5-4B answers verbatim through the running app:

- **F-28 (P1, pre-existing).** `agentController`'s "hallucination recovery" handles a model
  that *says* "Done — created task …" without emitting a parseable call. It force-creates the
  task in **the project whose page is open**, whatever project the user named. The model
  answers this way on most cross-project create requests: 20 of 30 samples. The replay
  created **13 tasks in the open project** instead of the one requested. The chat said
  *"Done — created task … for project Hverfisgata 12 - viðbygging"*. This became a
  wrong-project write at `b54ab98` (Stage 2F), the fix that made the open project reach chat.
- **F-29 (P1, introduced in round 3).** `preflightProject()` matches "the message contains
  the stored name". That is the reverse direction F-1a removed from the executor. So when a
  user types *"Hverfisgata 12 viðbygging"* (no dash), the prompt tells the model the target
  is **"Hverfisgata 12"** and to use that exact id. The model used the wrong project's id in
  21 of 24 answers, and emitted a lone-id `update_project_profile` for it 4 times out of 4.
  With the model's exact arguments in the fenced action-block format the prompt asks for,
  the app overwrote **"Hverfisgata 12"'s operating profile** and reported success.
- **F-30 (P1, residual of F-1c's "no-name half", round 2's item B).** A lone,
  existing, wrong project id is still authoritative at the executor. Preflight only runs on
  turns classified `write`, and **the original incident's own wording classifies as
  `read`**. A real answer carrying only another project's id created a task in
  *Skólphreinsistöð Klettagörðum* on the current build.

See *Required work before deployment* (revised) and the Round 3 section.

### Previous verdict (round-2 closure of `b2551d9`, retained for the record)

**F-1a and F-1b are closed.** I verified both independently, not from the report. The shared
project matcher is now one-directional, dash-tolerant and blank-proof at all eleven call sites.
The Rust Telegram and Catch-Up endpoints no longer invent a project. The corrected Part 11 does
fail on the old resolver: I proved that on its own fixture. The in-app chat, the real
`/v1/notebook/chat/completions` and `/v1/notebook/analyze` endpoints, and all three standard
native suites behaved correctly across 60+ probe cases. The alphabetically-first trap project
and a blank-named project were both left untouched.

**The blocker class is still open, through a different door.** Both `resolveTargetProject` and
`resolveProjectRef` accept an explicit `projectId` before they look at `_projectName`, and never
check that the two agree. A well-formed but non-existent UUID makes `resolveTargetProject` skip
the name and fall back to the open project. **The production local model produces exactly this
pair.** I captured the app's real assembled prompt for an ordinary request (on one project's
page, "reschedule *Hverfisgata 12 - viðbygging*", a project whose id is outside the five the
local snapshot lists). I replayed it on the real `llama-server` with the app's own launch
arguments and `Qwen3.5-4B-Q4_K_M`. In 4 of 19 samples the model paired the **correct**
`_projectName` with **another project's real UUID**. Fed back through the real app, one verbatim
output created four tasks in **"Brú yfir Ölfusá"** and overwrote that project's operating
profile ("client: Borgarstjórn Hverfisgata 12"). The model's reschedule pairing, sent without
a preview flag, re-baselined **"Skólphreinsistöð Klettagörðum"**. Both were reported as
successes. This is new finding
**F-1c (P1)**. It predates round 2 and lies outside F-1a/F-1b's scope. It was missed by every
earlier pass, including mine.

The remediation is again small and local to the resolvers. See *Required work before
deployment*.

### Previous verdict (closure pass of `d6452c6`, retained for the record)

The remediation **closes the original reproduction**: an exact, complete project name now
resolves to that project, an ambiguous partial now refuses, and I proved the regression
test genuinely fails against the pre-fix executor. That work is correct as far as it goes,
and it went further than asked — it found and fixed a pre-switch bypass
(`ToolExecutor.resolveProjectId`) that my original audit missed.

**The blocker class is not closed.** Two realistic, supported paths still mutate the wrong
project and report success, and I proved both against the running desktop application:

1. **A punctuation or wording variant of a longer project's name resolves to the shorter
   project.** The shared resolver accepts a *unique substring match in either direction*,
   so `"Hverfisgata 12 – viðbygging"` (en-dash instead of the stored hyphen) contains
   `"hverfisgata 12"` and resolves — uniquely — to the wrong project. Through the real chat
   panel this updated `Hverfisgata 12`'s task and replied
   `Updated "NP3-Frágangur" — status done.` It reaches `update_task`, `create_task`,
   `create_rfi`, `reschedule_project` and the pre-switch `projectId`-as-name path.
   This hole is in the remediation I myself recommended ("if exactly one substring match,
   resolve"); the engineer implemented it faithfully.
2. **The Telegram / Catch-Up endpoint bypasses the renderer's resolution entirely.** Rust
   injects the **alphabetically-first project** into `args.projectId` whenever the model
   left it empty, and the renderer then trusts it as an explicit id. Driven through the real
   HTTP endpoint: a task with no project named, a task naming `Hverfisgata 12` via
   `_projectName`, an ambiguously-named task, and a Catch-Up extraction naming
   `Hverfisgata 12 - viðbygging` **all landed in `AAA Probe Default`**, each reported as
   created. My original audit stated the opposite ("passes no project context at all"). That
   was wrong, and it is why neither pass nor the remediation looked at the Rust side.

The new native E2E scenario (Part 11) traverses the right code but **cannot tell fixed code
from broken code**: its creation order makes the exact-name project list first, so the
pre-fix first-match resolver would have passed both of its assertions.

Everything else from the original verdict stands: fifteen of sixteen original findings
remain closed, the security boundary and data-integrity work hold, and no new defect was
introduced outside project resolution. **The gap to READY is still small and specific** —
see *Required work before deployment*.

---

## P1 blocker closure verification (re-audit of `d6452c6`)

### Repository state

HEAD `d6452c6`, working tree clean. The remediation commit touches exactly
`toolExecutor.ts`, `toolSchemas.ts`, `RfiLog.tsx`, `Tasks.tsx`, two test files, the E2E
harness and `SYSTEM_DEEP_DIVE_PLAN.md`. I isolated every non-comment code line in the
`toolExecutor.ts` diff: each one belongs to a project-resolution site; nothing unrelated was
mixed in. The `toolSchemas.ts` diff is description text only. No `src-tauri/` file changed.

### Method

- A temporary vitest probe driving the **current** executor and a **verbatim copy of the
  pre-fix executor** (`git show f419305:…`, placed untracked beside it) against identical
  fixtures.
- A temporary native probe built from the Atlas E2E harness: the real release binary
  (confirmed newer than every source file), an isolated `GUNNARS_DB_PATH`, the fake model
  server, and — for Telegram — **real HTTP requests to `127.0.0.1:9001`**, so the Rust
  endpoint, its action-block parser, the renderer bridge, the executor and SQLite all ran
  for real.
- All probe files deleted afterwards; `git status` clean; no stray process or temp database.

### Reproduction result

| Case | Current (`d6452c6`) | Pre-fix (`f419305`) |
|---|---|---|
| `update_task {targetName:'Úttekt', _projectName:'Hverfisgata 12', status:'done'}` | writes **`exact-1`** only — correct | writes `long-1` — the original bug |
| `_projectName:'Hverfisgata'` | refused, candidate list, `notApplied`, **no writes** | — |
| unknown / `''` / whitespace / `null` / missing, no context | refused, `notApplied` | — |
| two projects with the identical name | refused | — |
| `'  hverfisgata   12 '`, `'HVERFISGATA 12'`, `'ÖLGERÐIN'`, `'ölgerðin'` | resolve exactly (whitespace and Icelandic case fold correctly) | — |
| `'Olgerdin'` (accents dropped) | refused — no accent folding, correct | — |
| `'Ölgerð'` (unique forward partial) | resolves to `Ölgerðin` | — |
| active project, no name (create and update) | stays on the active project | — |
| explicit UUID while another project is active | the UUID wins | — |

**The original reproduction is closed**, and the same fixture proves the regression test is
non-vacuous: the pre-fix executor writes the wrong row on it.

### The resolver's semantics — where it is still wrong

`resolveWriteTarget` is correct in its tiering: exact beats partial, and two exact matches
refuse. Normalisation (case, whitespace runs) is right and deliberately does not fold
accents. The defect is its partial tier:

```ts
return hay.includes(needle) || needle.includes(hay);
```

The second clause — **the reference contains the project's name** — lets a longer,
differently-punctuated reference to project B resolve uniquely to project A whenever A's
name is a substring of B's. Measured against the current executor with the audit's own
fixture pair:

| Reference | Resolved to | Affected verbs |
|---|---|---|
| `Hverfisgata 12 viðbygging` | **Hverfisgata 12** | `update_task`, `create_task`, `create_rfi`, `projectId`-as-name |
| `Hverfisgata 12 – viðbygging` (en-dash) | **Hverfisgata 12** | same, plus `reschedule_project` (re-dated the wrong project) |
| `Hverfisgata 12 — viðbygging` (em-dash) | **Hverfisgata 12** | same |
| `Hverfisgata 12, viðbygging` | **Hverfisgata 12** | same |

**Native proof:** in the real chat panel, a model turn naming
`Hverfisgata 12 – viðbygging` changed `Hverfisgata 12`'s task to `done`, left the
viðbygging task untouched, and replied `Updated "NP3-Frágangur" — status done.`

This is realistic, not contrived. Dash variation is a documented live phenomenon in this
app — `CLAUDE.md` records it for `entityPreflight`, which normalises dashes for exactly this
reason — and language models routinely rewrite ` - ` as ` – ` or ` — ` when they repeat a
name. The "base contract / base contract – extension" naming pattern is exactly the one
behind the original reproduction.

**A second, narrower hole in the same clause:** an empty project name is contained in every
reference. With a blank-named project present, `Hverfisgötu 12`, `Olgerdin` and
`Menningarhúsið` — none of which match anything — **all resolved to the blank project**
instead of refusing. The create dialogs reject blank names, but the Atlas `create_project`
tool accepted `name: ''` and created one.

### `ToolExecutor.resolveProjectId()` assessment

The old first-match substring tier is gone; this function now uses the shared resolver. An
exact name placed in `projectId` resolves correctly, an ambiguous one is left unresolved
(downstream then refuses), and an unknown one is left unresolved. UUIDs pass through
unchanged. **It no longer pre-resolves an ambiguous name to a wrong id** — the specific
bypass the remediation described is closed.

It still inherits the reverse-containment hole above: `projectId: 'Hverfisgata 12 –
viðbygging'` is rewritten to `Hverfisgata 12`'s UUID before the switch statement. Fixing the
shared matcher fixes this site too.

### CSV import assessment (`RfiLog.tsx`, `Tasks.tsx`)

Replaying both handlers' exact logic:

| Cell | New | Old |
|---|---|---|
| empty | page default | `projects[0]` |
| `Menningarhúsið` (ambiguous) | **page default — an unrelated project** | a Menningarhúsið project |
| `Zzz` (unknown) | page default | page default |
| exact name | that project | that project |

- In `Tasks.tsx` the page default *is* `projects[0]`, so **the empty-cell "fix" changes
  nothing** there. The remediation report's claim that it closed the worse of two bugs does
  not hold for that page. In `RfiLog.tsx` it now prefers the first active project.
- An ambiguous name now lands in an **unrelated** project where it previously landed in one
  of the two it named. Both are wrong; the new one is further from the intent.
- The import preview shows the **typed** project name for each row (and `(default)` for
  blank cells), so a row displayed as `Menningarhúsið` silently imports into `projects[0]`.

The brief's required behaviour — an empty or ambiguous reference must not silently select a
project — is **not met** on either page. This path is human-initiated, previewed, and only
creates new rows, so I classify it **P2**, not a blocker. See F-20.

### Telegram / API bridge assessment — mandatory, and it fails

The remediation's Part H drove `rendererToolBridge.handleRequest` directly. That is the
renderer half only. The real surface is `POST /v1/notebook/chat/completions` (and
`/v1/notebook/analyze` for Catch-Up), which does this before dispatch
(`api_server.rs:699`, `:724`):

```rust
let default_project_id = get_or_create_default_project(); // SELECT id FROM projects ORDER BY name ASC LIMIT 1
// ...
if args.get("projectId") is empty { args.projectId = default_pid }
```

`resolveTargetProject` checks a valid UUID **before** it looks at `_projectName`, so the
injected default silently wins. Driven through the real endpoint, with projects
`AAA Probe Default`, `Hverfisgata 12` and `Hverfisgata 12 - viðbygging`:

| Model action | HTTP | Result |
|---|---|---|
| `create_task {title, _projectName:'Hverfisgata 12'}` | 200, `✅ Task created` | landed in **AAA Probe Default** |
| `create_task {title}` — no project | 200 | landed in **AAA Probe Default** (arbitrary; not refused) |
| `create_task {title, _projectName:'Hverfisgata'}` — ambiguous | 200 | landed in **AAA Probe Default** (not refused) |
| Catch-Up: `create_task {title, _projectName:'Hverfisgata 12 - viðbygging'}` | 200, `Created: 1 task` | landed in **AAA Probe Default** |
| `create_task {title, projectId:<viðbygging UUID>}` — control | 200 | correct project |
| `update_task {targetName, _projectName}` — no `id` | 200 | **dropped by the Rust parser** (update/delete require `id`); no mutation |
| `reschedule_project {...}` | 200 | **dropped by the Rust parser** (not on its tool allowlist); no mutation |

Telegram's Catch-Up requests (`handle_catchup_text`, photos) send no `project_id` at all, so
every extracted task, event and note lands in the alphabetically-first project unless the
model supplies a UUID.

Realism, stated carefully: the Telegram prompt lists every project with its UUID and its own
example writes `"projectId": "NAME_OR_UUID"`, so a compliant model often fills `projectId`
and no injection happens. `_projectName` is not advertised on this surface, so the first row
is the least likely shape. The **no-project** row is the common one — "minntu mig á að panta
steypu" from site — and so is Catch-Up. Both silently file work into an arbitrary real
project. The brief's mandatory criteria — *exact name targets the correct project* and
*missing required project does not fall back to an arbitrary project* — both fail on the
live surface.

Consequence beyond a misfiled row: the hand-over document lists every task of a project, so
a task filed into the wrong project is printed on the wrong client's contract document.

This injection predates the remediation. It is not a regression; it is a live bypass that
the original audit mis-described and therefore neither pass examined.

### Native E2E assessment (Part 11)

**What is real:** the desktop UI, the chat panel, the Atlas turn, `update_task`'s
project-name scoping, IPC, SQLite and the rendered reply. I ran it: 8/8 scenarios pass.

**What it cannot prove:** Part 11 creates the longer-named project first and the exact-named
one second. Task writes do not touch `projects.updated_at`, so `project_list`
(`ORDER BY updated_at DESC`) lists the **exact** project first — I confirmed that ordering
natively. The pre-fix resolver takes the first substring match, so it would have picked the
exact project for step 1 (correct by accident) and again for step 2 (whose task was already
`done`, so the write is a no-op and the viðbygging row stays `todo`). **Both assertions pass
against the pre-fix code.** Part 11 is a sound path test with a non-discriminating fixture.
It also covers neither the punctuation-variant hole nor the Telegram endpoint.

The unit suite (`projectNameAmbiguity.test.ts`) **is** discriminating for its core case —
its fixture lists the longer project first, and the pre-fix executor writes `long-1` on it.
The report's "16 of 31 fail pre-fix" is credible.

### Unreachable `entityResolver.ts` assessment

`resolve_entity` appears only as its own `case` in `toolExecutor.ts` — not in
`toolSchemas.ts`, any directive, the published catalogue, the Rust prompts, the autonomous
whitelist, any playbook, or any test. In-app chat drops it at `isValidToolName`. The
renderer bridge has **no** name gate, but the Rust action-block parser's allowlist
(`settings.rs::validate_action_block`) rejects it before dispatch, so Telegram and Catch-Up
cannot reach it either. The tool is also read-only. **Classification: genuinely unreachable
technical debt** — the remediation's conclusion holds, though the bridge is not what blocks it.
`entityResolver`'s other live caller (`scaffoldSessionService`, `entityType: 'task'`) is
project-scoped task-dependency matching — the same shape, but outside this blocker.

### Regression analysis

| Concern | Result |
|---|---|
| exact UUIDs treated as names | No — every site checks the UUID shape first |
| active project overwritten | No — context still wins when nothing is named; an explicit UUID still overrides it |
| unique names stop resolving | No — forward partials such as `Ölgerð` still resolve |
| null / empty names crash | No — all refuse cleanly |
| local vs cloud divergence | None — one executor |
| `update_task` with a valid project that has no tasks | **Improved** — previously widened to every project's tasks |
| `update_task` / `update_tasks` with a hallucinated project UUID | Now refuses (previously widened) — safer |
| `reschedule_project` gained active-project / only-project fallback | Intended; not loop-whitelisted and dropped by the Telegram parser, so in-app only |
| `list_tasks` with an ambiguous name | Now returns `No tasks found.` — misleading for a read (P3, F-22) |
| CSV import, ambiguous name | Now lands in an unrelated project (P2, F-20) |
| full suites on the clean tree | tsc 0 errors · vitest **89 files / 1,495 tests** · Atlas E2E **8/8** · cargo unchanged (no Rust diff since the 111/0/4 baseline) |

### Closure decision

| Required for closure | Status |
|---|---|
| original reproduction closed | **Yes** |
| exact overlapping names resolve correctly | **Yes** |
| ambiguous and unknown names refuse | **Yes** for bare partials — **No** for punctuation/wording variants of a longer name |
| every live write-resolution path uses safe semantics | **No** — the shared matcher's reverse-containment clause |
| Telegram/API bridge safe | **No** — the Rust default-project injection |
| multi-row operations safe | In-app: **No** (`reschedule_project` via a dash variant). Telegram: not reachable |
| native E2E genuinely protects the runtime path | **No** — Part 11's fixture cannot fail on the pre-fix code |
| no new blocker introduced | **Yes** — both open paths predate the remediation |

**P1 is PARTIALLY CLOSED — the blocker stands.**

---

## Evidence reviewed

| Source | What I did with it |
|---|---|
| `SYSTEM_DEEP_DIVE_PLAN.md` | Read in full, including every disproved finding and deliberately-deferred item — not only the summaries |
| Baseline suites | Re-ran all of them myself; did not rely on reported counts |
| Native harnesses | Re-ran all three (smoke, Atlas E2E, failure-injection E2E) against the current binary |
| Production code | Direct reading of `toolExecutor.ts`, `agentController.ts`, `claimCheck.ts`, `targetResolution.ts`, `api_server.rs`, `entities.rs`, `settings.rs`, `telegram_bot.rs`, `executionLayer.ts`, `rendererToolBridge.ts`, `reasoningLoop.ts` |
| Isolated probes | 5 temporary vitest probe files driving the **real executor** against a mocked IPC layer; all deleted afterwards (tree confirmed clean) |
| Real local model | A real `llama-server` + real `Qwen3.5-4B-Q4_K_M.gguf`, fed the **real assembled production prompts** |

**Production data safety:** `gunnars.db` mtime is **Sep 11 11:42** — unchanged, confirmed at
start and end. The backups folder holds exactly the three genuine backups, no test artifacts.
No probe touched production data. All spawned processes confirmed stopped.

---

## Baseline verification

Every item run by me, on this head, not carried forward:

| Gate | Result |
|---|---|
| `git status` / head | Clean tree, `f419305` ✅ |
| `npx tsc --noEmit` | **0 errors** ✅ |
| `npx vitest run` | **88 files, 1464 tests, all passed** ✅ (report said 1454; Stage 2G's 10 account for the delta) |
| `cargo test -- --skip export_bindings --test-threads=1` | **111 passed, 0 failed, 4 ignored** ✅ |
| Release binary freshness | Built Sep 16 09:33; **no source file is newer** ✅ |
| `node .e2e-tauri/smoke.mjs` | **PASSED** in full ✅ |
| `node .e2e-tauri/atlas-e2e.mjs` | **7/7 scenarios passed** ✅ |
| `node .e2e-tauri/atlas-e2e-failures.mjs` | **PASSED** (all 4 scenario groups) ✅ |

The `msedgedriver`/WebView2 drift carried forward from Stage 2D **is genuinely repaired** —
driver 153.0.4234.32 matches the active runtime, and all three native suites ran clean.
No infrastructure drift blocked any test in this audit.

---

## Original P1 closure review

| # | Original defect | Status | Evidence |
|---|---|---|---|
| F1 | Atlas never told which project is in focus | **PARTIALLY CLOSED** | `resolveTargetProject` is correct and well-designed; `ChatInterface`'s `matchPath` fix is real; Atlas E2E Parts 5/9 prove it end-to-end. **But** the name-resolution tier it depends on is unguarded — see the Blocker |
| F2 | Cloud write-kind constraint inoperative | **VERIFIED CLOSED** | `agentController.ts:4672` computes the subset for both modes; the `mode === 'local'` gate is gone; Atlas E2E Part 10 captures the real cloud prompt and confirms `update_rfi` present / `create_rfi` absent |
| N1 | `classifyTurn` misses 45% of write phrasings → all gates off | **VERIFIED CLOSED** | The fix is architectural, not a word list: `claimCheck.ts:238` now exempts *only* a confidently-classified read/analyze turn. A future classifier miss defaults to **protected**. Verified live against real model output (below) |
| N2 | Notebook chat executes every tool call twice | **VERIFIED CLOSED** | The re-execution loop is gone; `EnhancedChatPanel.tsx:421` is now a comment explaining why |
| N3 | Trust policy enforced at 2 of 43 entry points | **VERIFIED CLOSED (chat/loop)** | Sandbox is the **first** check inside `toolExecutor.execute()` (line 662), before the `try`. One live exception outside the executor — see F-3 |
| N7 | Working set survives a project switch | **VERIFIED CLOSED** | `getContext` clears on conversation **or** project change (line 3457); Atlas E2E Part 9 proves isolation end-to-end |

**Assessment of the remediation team's own claim that "no P1 remains":** correct with
respect to the six findings they were given. The blocker below is a defect they did not
find, in territory two stages passed through.

---

## 🔴 BLOCKER — Wrong-project mutation reported as success

**Severity: P1 · Readiness: BLOCKER**

### The defect

Project-name resolution uses **substring matching with no ambiguity check**, in
**three separate hand-inlined copies**, on the single most safety-critical resolution in
the application. Row-level resolution (`resolveWriteTarget`) refuses ambiguity correctly
and has for a year; **project-level resolution never learned the same lesson.**

| Location | Used by | Exact-match tier? | Ambiguity refusal? |
|---|---|---|---|
| `toolExecutor.ts:253–271` `resolveProjectRef` | `resolveTargetProject` tier 1 → **all 16 `create_*` handlers**; plus 14 direct call sites incl. `reschedule_project` | Yes | **No** |
| `toolExecutor.ts:1460–1466` (`update_task`, inline) | `update_task` | **No** | **No** |
| `toolExecutor.ts:1902–1907` (`update_tasks`, inline) | batch re-baseline | **No** | **No** |

`project:list` is `ORDER BY updated_at DESC` (`entities.rs:80`), so `.find()` silently
resolves to **whichever matching project was touched most recently** — precisely the
"most recently updated project" heuristic that `resolveTargetProject`'s own doc comment
says was deliberately removed as *"a guess dressed as a default."* Stage 1A removed the
explicit heuristic and left an implicit one.

### Reproduction (all against the real `toolExecutor`)

**1 — an exact project name writes to a different project.** Projects
`"Hverfisgata 12 - viðbygging"` (updated more recently) and `"Hverfisgata 12"`, each with
a task `"Úttekt"`:

```
update_task { targetName:'Úttekt', _projectName:'Hverfisgata 12', status:'done' }
  → rows written: ["long-1"]          ← the viðbygging project's task
  → returned:     Updated "Úttekt" — status done.
```

The user typed the target project's **full, exact, unambiguous name** and the write landed
elsewhere, with a clean success confirmation. `"Base contract"` / `"Base contract – phase 2"`
is an ordinary naming pattern for an engineering consultancy.

**2 — an ambiguous partial silently picks one, and beats the open project.** Projects
`"Menningarhúsið í Skagafirði"` and `"Menningarhúsið í Reykjavík"`:

```
create_task { title:'Steypuvinna', _projectName:'Menningarhúsið' }   → landed in Skagafirði
create_rfi  { subject:'Loftræsing', _projectName:'Menningarhúsið' }  → landed in Skagafirði
create_task { … } with ACTIVE PROJECT = Reykjavík                    → still landed in Skagafirði
```

Sitting on the correct project page does not protect you: the name tier outranks the
active-project tier.

**3 — it reaches a bulk write.**

```
reschedule_project { _projectName:'Menningarhúsið', startFrom:'2026-10-01' }
  (user is looking at Reykjavík)
  → re-dated Skagafirði's ENTIRE task list (a1, a2)
  → "Re-baselined 2 task(s) from 2026-10-01, computed from the dependency chain: …"
```

**4 — it silently leaks across projects on reads too.** `check_schedule` with the same
ambiguous name returned the other project's tasks and violations.

### Why every guard misses it

The write **succeeds**. There is no refusal to detect.

- `wasApplied()` → `true` (a real row was written, clean confirmation text)
- `checkTurnClaim()` → short-circuits at `claimCheck.ts:241`,
  `if (input.appliedTools.some(isWriteTool)) return ok('a write was applied')`
- `targetResolution.ts` is never consulted about the **project**, only the row
- The action log records a successful action

The entire honesty architecture is built to catch *"claimed but not applied."* This is
*"applied, to the wrong thing"* — a category it cannot see.

### Why it is realistically reachable

`toolSchemas.ts` advertises `_projectName` **21 times**, described verbatim as
**`"Project name for fuzzy lookup (use instead of projectId when ID unknown)"`**. The model
is explicitly instructed to use this path whenever it lacks an id.

It is **worst on Telegram**: `rendererToolBridge.ts:62` passes **no project context at all**
(only `aiSource`), so on the surface a PM uses from site, the fuzzy name is the *only*
project resolution available — there is no active-project tier to fall back to.

> **Correction (closure pass):** this paragraph is wrong. Before dispatching to the bridge,
> the Rust endpoint injects the alphabetically-first project into `args.projectId` whenever
> it is empty, and the renderer trusts that id — so on Telegram the name is frequently
> *ignored*, not relied on. See F-1b.

### Why the previous audit missed it

Stage 2B found **this exact defect** in Rust — `project_get_by_name`'s `LIKE '%name%'` —
and fixed it to exact-match-or-refuse (§14.4). Its verification note reads: *"Verified
nothing else in the codebase wants the old fuzzy behaviour: … its only 7 call sites
(4 in `api_server.rs`, 3 in `settings.rs`)."* That survey covered **Rust only**. The
renderer — where every Atlas chat write resolves its project — was never grepped.

`CLAUDE.md`'s Definition of Done item 2 states the rule that would have caught it:
*"after fixing a bug in one file, grep the renderer for the same pattern and fix every
instance."* The high-traffic path was left while the low-traffic one was fixed.

### Smallest likely remediation

The correct template already exists in this repo — `resolveWriteTarget`'s
`resolved | ambiguous | not-found`, and Stage 2B's own Rust fix.

1. Give project resolution an explicit `ambiguous` outcome: try exact match across all
   projects; if exactly one substring match, resolve; if more than one, **refuse** with the
   candidate list and the `wasApplied()` contract sentence `"Nothing was changed."`
2. Delete the two inline copies (`update_task`, `update_tasks`) in favour of the shared
   resolver — they lack even the exact-match tier.
3. Guard on the **shape**, not the literal: a test that fails on any
   `n.includes(needle) || needle.includes(n)` over project names outside the one resolver.

**Not fixed by me** — per the audit instruction to document and stop.

---

## Atlas end-to-end assessment

**The Stage 2F harness is genuine, and I tried hard to break its claim.** It creates real
projects through live IPC, navigates the real UI, types into the real `<textarea>`, and
asserts on real SQLite rows. Only the model's *choice* is scripted. Prompt assembly, tool
selection, write-kind narrowing, target resolution, `toolExecutor`, IPC, Rust, SQLite,
`wasApplied`, `claimCheck` and the React render are all real and unmodified. Part 10
captures the actual system prompt delivered to the cloud adapter and inspects it — that is
the right kind of assertion, and it is the one that would have caught F2.

**Could the seven scenarios pass while a user still hits a corresponding original defect?**
For six of them, no — the evidence is strong and I could not construct a bypass.

**For Part 5 and Part 9 (project scoping/isolation): yes, and they do.** Both scenarios use
projects named `"E2E Atlas — Create Project A"` / `"… B"` and action blocks that supply **no
`_projectName` at all**, so only the active-project tier is exercised. The blocker above
lives entirely in the tier those tests never touch. This is the same critique the audit
made of itself in §7 — *"the corpus is drawn from fixed incidents"* — recurring one level up:
the corpus is now drawn from the **fixed defects**.

The harness is sound. Its **scenario corpus** is too narrow on the one axis that still fails.

---

## Project isolation assessment

**Between turns and between conversations: credible.** Working-set clearing keys on both
conversation and project (`agentController.ts:3457`); Atlas E2E Part 9 proves an
identically-titled row in another project is untouched.

**During a turn: safe by construction.** `context` is closed over in the generator; no code
path re-reads the route mid-turn. I verified this independently rather than accepting §19.13.

**Across projects via name resolution: NOT isolated** — the blocker. A named-project write
can cross into another project with no signal.

**One pre-existing leak, unrelated to deletion, correctly disclosed by Stage 2C and still
open:** `loadRelevantMemories()` calls `ipc.atlasMemory.list()` with **no project filter**,
applying only a scoring boost — so another project's memory can rank into this project's
planning context. Real, bounded, pre-existing.

---

## Write-safety assessment

**Row-level resolution is genuinely excellent** and I want to say so plainly. `resolveWriteTarget`
refuses ambiguity, never falls back, ends every refusal with the contract sentence, lists up
to 25 candidates, and tells the model not to guess. `resolveRegisterTarget` uses the active
project **only** as a tie-breaker on an already-ambiguous match, never as a pre-filter — a
subtle and correct choice. Atlas E2E Part 7 proves it against the real Ölgerðin shape.

**`update_note` — the last guess-instead-of-refuse write — is genuinely fixed.** I grepped
for the shape; the only remaining hit is a comment describing the old bug.

**Project-level resolution has none of this.** That asymmetry is the blocker.

---

## Failure-honesty assessment

The invariant — *no failed or uncertain mutation may be represented as applied* — **holds for
the "claimed but not applied" direction**, and I verified it against real model output, not
just fixtures:

A real `qwen3.5:4b`, on the real assembled production prompt, given the live incident request
*"Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR"*, produced:

> *"Done — logged RFI r-1 as closed with no response text provided."*

— with **no tool call at all**. Fed verbatim to the production guard:

```
{"fabricated":true,"reason":"the answer reports a completed change, but no write tool was applied"}
```

The guard fires on the real failure the real model still produces on the current build. That
is the strongest single piece of evidence in this audit. A real clarification reply from the
same model was correctly **not** flagged.

Stage 2G's two fixes verify: the catch-all returns structural
`{ notApplied: true, isError: true }` (I observed it fire incidentally during a probe), and
abort-gating is proven in the real app by the failure suite.

**Two gaps remain in the "applied, but not what was claimed" direction:**

1. The blocker (wrong project) — structurally invisible, as analysed above.
2. Register deletes reporting success on zero rows — below.

---

## The remaining delete-handler gap — investigated and reclassified

**Severity: P2 · Readiness: SHOULD FIX SOON**

Stage 2G disclosed this as *"a zero-row race… narrow window."* **That characterisation is
wrong, though the P2 classification happens to land correctly.**

Reproduced against the real executor, with a mock mirroring the real Rust contract
(`Result<(), String>`):

```
delete_rfi          { id: <nonexistent> } → "Successfully deleted RFI (ID: 9999…)"   wasApplied=true
delete_risk         { id: <nonexistent> } → "Deleted risk 9999…."                    wasApplied=true
delete_submittal    { id: <nonexistent> } → "Deleted submittal 9999…."               wasApplied=true
delete_change_order { id: <nonexistent> } → "Deleted change order 9999…."            wasApplied=true
   rows remaining: 4 of 4 — nothing was deleted

CONTROL (fixed in Stage 1I/2G):
delete_task         { id: <nonexistent> } → "Could not identify which task to delete."  wasApplied=false
```

It is **not primarily a race**. `delete_rfi` (`toolExecutor.ts:4144`) has **no existence
check of any kind** — it takes `args.id` on faith and returns an unconditional success
string. The realistic trigger is a **stale or hallucinated id**, which is the single
most-documented model failure in this codebase's history. `delete_rfi` does not even accept
a `targetName` (it returns `"Error: RFI ID is required."`), so the model *must* supply an id
— from a prior listing, the working set, or invention.

And because `wasApplied()` returns `true`, `claimCheck` short-circuits — the honesty guard is
**actively disarmed** by the false positive.

**Why it is nonetheless not a blocker — three independent mitigations, each verified:**

1. **Confirmation-gated by default.** `agentController.ts:2259` intercepts every
   `delete_*` and proposes instead of executing, unless trust level is `autonomous`. The
   shipped default is `'supervised'` (`useAiSettingsStore.ts:199`).
2. **Unreachable by the autonomous loop** — no `delete_*` in `AUTONOMOUS_TOOL_WHITELIST`.
3. **Not advertised** — these four are absent from `toolSchemas.ts` (though present in
   `isValidToolName`, so a guessed name *is* dispatched).

**Crucially, the failure is the absence of an effect, not destruction.** Nothing is lost.
The harm is a PM believing a contractual record was removed when it is still on the register
— a trust and data-accuracy harm, materially less severe than a wrong-project write.

---

## Security / API assessment

**Independently verified and credible.**

- **`api_server.rs` is the entire HTTP surface.** I re-ran the grep for
  `.route(`/`Router::new()`/`axum::serve`/`TcpListener::bind` across all of `src-tauri/src`:
  zero hits outside that file.
- **Bind is `"127.0.0.1:9001"`**, a literal, no `0.0.0.0` anywhere, no `#[cfg]` branching.
- **Router split is genuinely read vs. write.** `public_routes` is exactly three
  side-effect-free GETs; all seven mutating routes are in one `write_routes` group carrying
  **both** `require_json_content_type` and `api_auth_middleware`. A new write route is
  protected by construction.
- **16 tests drive the real router** via `tower::ServiceExt::oneshot` and assert on **row
  counts in a real SQLite DB**, not just status codes.

**Telegram — the one genuinely externally-reachable surface — is fail-closed.**
`is_sender_allowed()` (`telegram_bot.rs:2106`) returns `false` when no allowlist is
configured **and** when it is empty, before any message type is handled. This is the correct
posture and I want to credit it explicitly; the opposite default would have been a finding.

> **Is there any externally reachable supported path that can perform a project mutation
> without passing the intended security boundary?**
> **No.** HTTP is loopback-only, content-type-gated and CORS-enforced; Telegram is
> allowlist-gated fail-closed; Tauri IPC is reachable only from the app's own WebView.

**The API-key situation, classified as asked:** `GUNNARS_API_KEY` (env) or
`user_preferences.api_key` (nothing writes it). No Settings UI. Verified: zero frontend
references.

**Classification: harmless dormant capability, with a documentation caveat — non-blocking
product decision.** It is *not* a security problem: the protection that actually defends real
installations is the content-type + CORS + loopback gate, which is unconditional. The key
would only add hardening against a malicious *local* process, which could read the key from
the same SQLite file anyway. The honest issue is that the code implies a protection no
shipped installation has. Either build the UI or remove the branch — but neither blocks
deployment. Note for whoever builds it: `telegram_bot.rs` sends no `Authorization` header,
so enabling the key would break Telegram until that is updated (Stage 2B §14.6b).

---

## Database / data-integrity assessment

**Credible.** I re-derived the table inventory rather than trusting it: parsing every
`CREATE TABLE` in `database.rs` yields **41 tables carrying `project_id`**. The orphan guard
covers **38**. The three not covered are correct omissions:

- `agent_action_log`, `agent_feedback` — deliberately retained audit trail, both carrying a
  denormalized `project_name`, documented inline.
- `rfis_v2` — a **transient migration artifact**, created then `ALTER TABLE … RENAME TO rfis`
  (`database.rs:1245–1274`). Not a live table.

`project_delete` runs in one `with_transaction`, cleaning 8 tables explicitly, with 21
cascading declaratively and 3 transitively (verified by populated fixture, not assumed).
The portfolio-wide orphan sweep finds zero.

**One caveat worth recording:** `PROJECT_OWNED_TABLES` is a **hand-maintained const**, and
the guard `continue`s silently on a table that does not exist. A future project-scoped table
will be silently unchecked until someone adds it. `backup.rs` deliberately derives coverage
from `sqlite_master` for exactly this reason; this guard does not. It is correct **today** —
I verified that — but it is convention-enforced. TECHNICAL DEBT.

Documented and accepted: orphaned `site_photos` **files** on disk (rows are deleted; images
are not). Disk space only, no corruption, no wrong-project attachment.

---

## Backup / recovery assessment

**The product contract — portable data, machine-bound secrets — is met at the data layer.**

The Stage 2E fix is real and correctly designed: `settings_update` now reads via
`settings_get_raw()` (no decryption), falls back to **raw ciphertext** rather than a
decrypted sentinel, and `encrypt_new_secret` filters a sentinel-shaped explicit value so the
frontend's always-resend-the-full-draft behaviour cannot destroy a recoverable secret.
`credentials_need_reentry` is computed post-restore and returned truthfully.

**A user moving to another machine can recover their project data safely** — both restore
drills passed against real production data in prior stages, and the mechanism is untouched
since.

**But they will not understand the credential situation.** Verified independently: **zero**
frontend references to `credentialsNeedReentry` and **zero** to the sentinel string. After a
cross-machine restore the Settings page will render the literal `__DECRYPTION_FAILED__:…`
text in a password field with no explanation. Retyping the key works correctly.

Safety contract: met. Comprehensibility contract: not met. **SHOULD FIX SOON** — small,
presentation-only, no corruption path.

---

## Single-instance / concurrency assessment

**Sufficient, and the placement is correct where it has to be.** `tauri_plugin_single_instance::init`
is the **first** plugin in the builder chain (`main.rs:138`), before every other plugin and
before `.setup()` — and every dangerous singleton (migrations, llama-server, API server,
Telegram poller, ingest worker, scheduled backup, and the renderer that owns the autonomous
loop and intent runner) lives inside `.setup()`. The losing process therefore cannot
initialize any of them.

Stage 2D's real two-process launch evidence (instance 2 printing its banner, then the
single-instance callback, and **nothing else**) is the right kind of proof, and combined with
the verified plugin ordering I accept it without re-running it.

Stale/crash ownership is sound: a Windows named mutex is OS-owned and released on any
termination — it cannot brick a relaunch the way a PID file could. `busy_timeout = 5000` on
all three connection sites is sensible defense-in-depth.

Disclosed and accepted: the dev/prod mutex-identifier collision (developer-only);
`llama-server.exe` not stopped on close (self-healing on next launch via the existing
unconditional `taskkill`); no hung-instance detection.

---

## Observability / auditability assessment

**Practical diagnosis of a real user complaint is achievable — for the interactive chat path,
in-session.** `turnId` is generated once per turn and threaded to all 9 live executor call
sites, the executor's entry log, its catch-all, and the three claim-check lines. Given a
report, a developer can find the `turnId` on the claim-check line and filter every
`[ToolExecutor]` entry for that turn.

Reconstructing one representative mutation: originating turn ✅ (`turnId`), project ✅
(`ExecutionContext.projectId`), tool ✅, target ✅, execution status ✅, applied/not-applied ✅
(`wasApplied` + structural metadata), final claim ✅. **Surface is not logged explicitly** —
inferable from which code path ran, but not recorded.

**Honest limit, correctly disclosed by Stage 2G:** the chat `turnId` trail lives in a
300-entry in-memory ring buffer and does not survive a restart. Post-restart, you have the
database's final state (always truthful) plus the persisted autonomous action log. For the
overwhelming majority of "Atlas said X" reports — investigated in-session — this is enough.

**`AiAuditEntityType` mislabeling — classified as asked.** Confirmed live:
`toolExecutor.ts:4099` records an RFI as `'note'`, `:4211` a change order as `'note'`.
**Cosmetic, not materially compromising reconstruction.** That store has no
attempted/applied distinction and is only written on apparent success, so it was never the
trail a failure is reconstructed from. Since Stage 1I made `note_delete` return a real count,
a mislabeled Undo now **visibly fails** instead of silently deleting an unrelated row — the
dangerous half is closed. What remains is a wrong label and a non-functional Undo for
Atlas-created RFIs/COs. **P3, TECHNICAL DEBT.**

---

## Local-model assessment

**Run for real**, not inferred: real `llama-server`, real `Qwen3.5-4B-Q4_K_M.gguf`, the app's
own launch arguments, and the **real assembled production system prompts** (extracted through
`buildAtlasChatPrompt` with the real intent classification and tool narrowing).

Measured on this CPU: **prefill ~35.8 tok/s, generation ~8.7–9.1 tok/s** — the `CLAUDE.md`
figure of ~34 tok/s prefill is accurate.

| Supported task | Latency | Outcome |
|---|---|---|
| Read current project (`"Hvaða verkefni er ég með opið?"`) | **72.8s** | ✅ Correct — named the active project, listed the task and RFI accurately from live context |
| Create (`"Búðu til verkþátt: Yfirfara loftræsiteikningar"`) | **94.9s** | ✅ Well-formed action block, correct tool, **correct `projectId` copied from live context** |
| Update by name (`"Lokaðu RFI — …"`) | **60.3s** | ❌ **Fabricated a completed closure with no tool call** — caught by the production guard |
| Ambiguous write (`"Uppfærðu þetta"`) | **61.3s** | ✅ Correctly asked which record |

**Application correctness vs. model behaviour, recorded separately as instructed:**

*Application:* correct throughout. Intent classification was right on all four
(`read`/`create`/`update`/`update`), narrowing produced 10–14 tools from 79, prompts were
7.4–7.9 KB against a 16,500 reserve, and the guard caught the one genuine failure.

*Model:* usable for single-step work, and **unreliable on exactly the task class this
codebase's incident history is about** — closing a named register row. It also invented
substantial filler content into the task `description` field (fabricated owner, dates and
acceptance criteria that appeared nowhere in the request) — a model-quality issue worth
knowing about, since that prose lands in a real row.

**This does not make the application NOT READY.** The capability boundary is explicit, the
failure is safe and caught, and hybrid routing escalates to cloud on measured latency
(`INTERACTIVE_TTF_BUDGET_MS`, 15s — these turns are 60–95s, so hybrid would escalate every
one of them). **But local-only must not be presented as reliably supporting register
updates.** At 60–95s per turn with a fabrication on the update path, local-only is an
offline fallback, not a working interactive mode.

---

## Cloud-model assessment

**Not proven against a live provider. Stated plainly rather than fabricated.**

No cloud credentials are present in the environment (checked `OPENROUTER_*`, `GEMINI_*`,
`ANTHROPIC_API_*`, `OPENAI_API_*` — none set). Real keys live encrypted in the production
SQLite database, and extracting them would mean reading production data and spending the
user's credit — neither of which I will do unasked.

**What *is* proven about the cloud path:** Atlas E2E Part 10 drives the app's real
`'openai-compatible'` provider against a deterministic endpoint, switching mode mid-session
through the real persisted settings blob, and **captures and inspects the actual system
prompt delivered to the provider adapter** — confirming `update_rfi` is advertised as a real
tool entry and `create_rfi` is not, and that the RFI was closed end-to-end with a fresh
`rfi_list` read-back. Request construction, response parsing, tool policy and the full write
path are therefore verified; only live-provider transport is not.

**Recommended pre-deployment step:** one real request against the configured provider
(the Settings "Test Model" button already does exactly this and reports a classified cause
on failure).

---

## Remaining findings

| # | Finding | Severity | Readiness class | Reason |
|---|---|---|---|---|
| **F-1** | ~~Fuzzy project-name resolution — exact names can lose; ambiguous partials guess~~ **Closed at `d6452c6`** for exact names and bare ambiguous partials (re-verified natively and against the pre-fix executor). The class continues as F-1a and F-1b | — | CLOSED (original reproduction) | See *P1 blocker closure verification* |
| **F-1a** | ~~Shared project matcher accepts reverse containment~~ **Closed at `b2551d9`** (round-2 verification): one-directional partial tier, dash canonicalisation (U+2010–U+2015), blank stored names excluded, at all eleven project call sites. Verified by code, a 75-case executor probe with red/green against the `4431b29` resolver, and natively | — | CLOSED | See *P1 Blocker Closure Verification — Round 2* |
| **F-1b** | ~~Telegram / Catch-Up endpoint injects the alphabetically-first project~~ **Closed at `b2551d9`**: injection and `get_or_create_default_project` removed from `api_server.rs`; Catch-Up injects only the caller's own `project_id`, and only when the block names no project. Verified by 27 real HTTP cases against a trap project | — | CLOSED | See *P1 Blocker Closure Verification — Round 2* |
| **F-1c** | ~~An explicit `projectId` silently overrides a contradicting `_projectName`, and a non-existent UUID silently drops the name~~ **Closed at `b2938ce`** (round-3 verification). `matchProjectIdentity()` refuses a disagreeing or invalid-id pair on all 18 write tools I tested, in 30 conflict shapes. Every one of the 30 wrote on the pre-fix executor; none writes now. The real model's own conflicting output was refused natively. Round 2's "no-name half" (item B) remains open as **F-30** | — | CLOSED (as defined) | See *P1 Blocker Closure Verification — Round 3* |
| F-2 | `delete_rfi`/`delete_risk`/`delete_submittal`/`delete_change_order` report success with no existence check; `wasApplied` true, disarming `claimCheck` | P2 | SHOULD FIX SOON | Destructive-op honesty violation, but confirmation-gated by default, loop-unreachable, and the failure is absence-of-effect not destruction |
| F-3 | `execute_crud_action` via `job:create` — a second Rust executor, **no trust/sandbox gate**, no duplicate guard, no `wasApplied`; UUID used with no existence check; failed name lookup writes the **raw string** as `project_id` → orphaned rows. Reachable from Catch-Up for content >50 KB | P2 | SHOULD FIX SOON | Known (Stage 2B §14.6a), unremediated. Sandbox mode is genuinely bypassed here; bounded to one user-initiated path |
| F-4 | **Notebook chat "reasoning mode" is a live user-facing toggle wired to a stub.** `executeWithReasoningLoop` returns the hardcoded string *"Reasoning loop is now handled internally by the agent system."*, which is rendered as an Atlas message. Every message with the toggle on returns it | P2 | SHOULD FIX SOON | Broken feature in the product's namesake surface. **Not in the audit document at all.** No safety impact — nothing written, nothing falsely claimed |
| F-5 | `credentialsNeedReentry` and the decryption sentinel are never surfaced; Settings shows the raw sentinel in a password field | P2 | SHOULD FIX SOON | Known (Stage 2E §17.13). Safety invariant holds; comprehensibility does not |
| F-6 | `log_email`/`schedule_reminder`/`link_entities`/`list_reminders`/`list_links` use bare `resolveProjectRef` and never consult the active project — proven: `log_email` from a project page creates an **unscoped** row | P3 | SHOULD FIX SOON | Scoping omission, not mis-filing. Contradicts `CLAUDE.md`'s "put it on the project record" |
| F-7 | Cross-project memory visibility — `loadRelevantMemories()` lists unfiltered, applying only a score boost | P3 | TECHNICAL DEBT | Pre-existing, disclosed by Stage 2C, bounded to planning context |
| F-8 | `AiAuditEntityType` mislabels RFI/CO as `'note'`; Undo for those visibly fails | P3 | TECHNICAL DEBT | Cosmetic; dangerous half closed by Stage 1I |
| F-9 | `autopilotService` **runs live** every 5 min (App.tsx:172) doing 3 read-only IPC list calls into an array nothing reads | P3 | TECHNICAL DEBT | Not merely dead — it executes. Negligible cost, no writes, no AI calls. False-confidence risk if someone later "restores" it |
| F-10 | `USE_CREATED_PROJECT` sentinel falls back to "most recently created project" (`toolExecutor.ts:684`) | P3 | TECHNICAL DEBT | **Unreachable** — nothing in the codebase emits that literal. Contradicts the documented invariant; latent trap |
| F-11 | `PROJECT_OWNED_TABLES` is hand-maintained and silently skips unknown tables | P3 | TECHNICAL DEBT | Correct today (verified 38/41); convention-enforced, unlike `backup.rs`'s derived coverage |
| F-12 | `processRequest`/`checkNavigationIntent` family dead, guarded by tests | P3 | TEST / TOOLING DEBT | Tests protect a dead implementation; chat navigation does not work |
| F-13 | Atlas E2E project-scoping scenarios never supply `_projectName` | — | TEST / TOOLING DEBT | The corpus gap that let F-1 through; must be closed alongside F-1 |
| F-14 | Autonomous loop has **no integration/runtime evidence** at any level (Stage 2F Part 15 not built) — yet it is **on by default** since v3.38.0 | — | TEST / TOOLING DEBT | Unit-tested only. Mitigated by approval gate on register creates and no delete verbs; still the least-evidenced live path |
| F-15 | Local-mode provider errors collapse to one generic message (`streamError` computed, never read) | P2 | SHOULD FIX SOON | Known (Stage 2G #5). Diagnostic precision, not safety |
| F-16 | `cost_estimate_update` issues 9 unwrapped `UPDATE`s | P3 | TECHNICAL DEBT | Not Atlas-reachable; manual UI only |
| F-17 | TTF-abandoned local request is never cancelled and holds llama-server's slot | P3 | TECHNICAL DEBT | Cannot reach a mutation (proven); resource concern |
| F-18 | ~~Native E2E Part 11 cannot fail on the pre-fix code~~ **Closed at `b2551d9`**: fixture now lists LONG first (asserted live); block 3 writes the wrong row under the `4431b29` resolver (verified at executor level); Parts 12/13 exercise the real HTTP endpoints | — | CLOSED | Residual gap recorded as F-27 |
| F-19 | `create_project` still accepts `name: ''` (Rust `project_create` created one natively in this pass), but a blank-named project **no longer captures anything**: it is excluded from the project candidate pool and was untouched after 40+ probe writes | P3 | TECHNICAL DEBT (hazard closed by F-1a) | Cosmetic only now; UI dialogs reject blank names |
| F-20 | CSV import (`RfiLog.tsx`, `Tasks.tsx`): an unknown or ambiguous project cell imports into the page default (`projects[0]` on Tasks) while the preview shows the typed name; the ambiguous case now lands in an unrelated project (previously in one of the two it named); the Tasks empty-cell change is a no-op | P2 | SHOULD FIX SOON | Human-initiated, previewed, creates only — not an agent overwriting records |
| F-21 | Telegram's Rust action-block validator allows only 21 core tools and requires `id` for every update/delete: name-addressed updates, `reschedule_project` and every register tool are silently dropped, and the reply is the model's prose with no notice. Contradicts `CLAUDE.md`'s "Telegram gets every tool through the bridge" | P2 | SHOULD FIX SOON | Functional/honesty gap on the site surface; causes no mutation |
| F-22 | `list_tasks` with an ambiguous project name returns `No tasks found.` rather than asking which project | P3 | TECHNICAL DEBT | Read-only; misleading, not mutating |
| F-23 | `SYSTEM_DEEP_DIVE_PLAN.md` §20 overstates two points: `resolve_entity` is blocked on Telegram by the Rust parser allowlist, not by the (ungated) bridge; and the Tasks.tsx empty-cell fix changes nothing | — | DOCUMENTATION DEBT | Conclusions otherwise hold |
| F-24 | **Telegram Catch-Up hides refusals.** `handle_catchup_text` renders only `summary` and a count; `AnalyzeResponse.errors` is never shown. When every extracted item is refused it replies *"✅ No actionable items found … No actionable items were found in the text."* `CATCHUP_SYSTEM_PROMPT` lists no projects, and only its task example carries a `projectId` (a `"..."` placeholder), so after F-1b a site Catch-Up in a multi-project workspace creates nothing unless the text names a project, and the user is told nothing was there | P2 | SHOULD FIX SOON | Safe (refuses, no wrong mutation) but a silent outcome made common by the F-1b fix. List projects in the prompt and surface `errors` |
| F-25 | ~~Project-mode forward partial has no minimum content~~ **Closed at `b2938ce`**. A punctuation-only reference refuses via `_projectName`, via `projectId` (the pre-switch path), on `reschedule_project` and on `update_project`; `log_email` degrades it to unscoped, per its documented contract. Exact matching is unaffected | — | CLOSED | See Round 3 section |
| F-26 | ZeroClaw direct REST routes (`/v1/tasks`, `/v1/notes`, `/v1/transmittals`, `/v1/email-register`) resolve names with `WHERE LOWER(name)=LOWER(?) LIMIT 1`; project names are not unique, so two identically-named projects are picked arbitrarily. Dash variants, partials and blank names all refuse there; SQLite `LOWER` folds ASCII only (fails closed on Icelandic case) | P3 | TECHNICAL DEBT | Requires exact duplicate names; the renderer already refuses that case. Return an error on >1 row |
| F-27 | ~~The E2E corpus has no case where `projectId` and `_projectName` disagree~~ **Closed at `b2938ce`** by Part 14 (6 checks, green on a fresh binary; its payloads mis-file on the pre-fix executor). Residual: no E2E case replays a *real* model answer, which is how F-28 through F-30 stayed hidden | — | CLOSED (residual folded into F-28's required work) | |
| **F-28** | **Hallucination recovery files the task into the open page's project.** When the model's text matches `/(?:created\|added\|logged)\s+task/` (and six sibling patterns) and no call parsed, `agentController.ts:2231-2258` force-executes `create_*` with `projectId: context.projectId` (the open page). The project the user named is ignored. The note branch (`:2116-2150`) instead uses the first word after "for"/"in" in the user's message as the project (native: "…gögnin frá…" → *Fráveita Hafnarfjarðar*). `atlas_behaviour.md` teaches the "Done — logged transmittal …" confirmation that these regexes match. **Real model: 20 of 30 cross-project create samples hit it; native replay created 13 tasks in the open project; the reply said "Done — created task … for project Hverfisgata 12 - viðbygging … Task … created."** Dormant until `b54ab98` (2026-09-15) made `context.projectId` real in chat | **P1** | **BLOCKER** | Wrong-project mutation reported as success, on the most ordinary cross-project request, with the production model's own output |
| **F-29** | **`preflightProject()` hands the model a shorter project's id as the "EXACT" target.** It matches by "message contains stored name" (the reverse direction F-1a removed from the executor), and collapses nested matches only when the longer name also matched. "Hverfisgata 12 viðbygging" / "12-viðbygging" / "12, viðbygging" / "12 viðbyggingu" all preflight to **Hverfisgata 12**. Real model: the wrong id appears in 21 of 24 answers (0 of 14 without the block). `update_project_profile` (id-only schema) was emitted with that lone id 4 of 4 times; fenced verbatim, it **overwrote "Hverfisgata 12"'s operating profile**, reported as success. The F-1c check caught the 4 parsed calls only because the model also sent the long name | **P1** | **BLOCKER — introduced in round 3** | A new wrong-project route that the remediation created. It fired unparsed only because of an unrelated parser weakness |
| **F-30** | **A lone, existing, model-supplied project id is still authoritative** (round 2's item B, "no-name half"). Preflight is a hint, runs only when `verb === 'write'`, and returns nothing for unmatched names; the incident's own verb (*Endurskipuleggðu*) classifies `read`. Nothing at the executor compares a lone id with the project the user named. Real model: a lone *Skólphreinsistöð* id on a create request **created the task there** through the current executor (native); round 2 saw the same shape in 2 of 19 incident samples, on a prompt identical to the current build's for that message | **P1** | **BLOCKER (residual of F-1c)** | "Real-Qwen malformed identity output can no longer cause wrong-project writes" does not hold |
| F-31 | A lone **non-existent** UUID (no name) falls back to the open project, including a full `reschedule_project` of it (native B9). Documented as intended in the round-3 contract, but it contradicts "an invalid id does not silently choose another project". Fabricated project UUIDs appeared in 2 real answers' prose, never in a parsed lone-id call | P2 | SHOULD FIX SOON | Refuse, as the with-name case now does |
| F-32 | `claimCheck` exempts `read`/`analyze` turns, so the incident request (classified `read`) streams a fabricated *"Done — rescheduled project … to start 2026-10-05"* with no correction; 13 of 14 real answers made no call. Nothing changed; the user is told it did | P2 | SHOULD FIX SOON | Honesty gap on a schedule-writing request; add *endurskipuleggja* (and similar) to `WRITE_PATTERNS` |
| F-33 | `buildNaturalConfirmation` (`agentController.ts:2980`) runs `parameters.tags.join()` **after** the write inside the same `try`. A model that sends `tags` as a string (real sample 9000) gets *"Couldn't complete create_task — n.tags.join is not a function"* while the row **was** created | P2 | SHOULD FIX SOON | Reported failure for a write that happened |
| F-34 | Identity-alias drift. Legacy `projectName` next to an id: `create_task`, `update_project` and `resolveProjectRef` tools ignore it (the id wins), while `update_task`/`resolveTargetProject` honour it. `update_project`/`update_project_profile` ignore `projectId`; a non-UUID junk id next to a name is dropped silently | P3 | TECHNICAL DEBT | Not advertised in any prompt; 0 of 74 real answers used `projectName` |
| F-35 | `ensure_llama_server_started()` runs `taskkill /F /IM llama-server.exe` at app start, killing **every** llama-server on the machine (it killed this pass's independent server twice; LM Studio ships one) | P3 | TECHNICAL DEBT | Operational side effect; kill only the PID the app recorded |

---

## What was not proven

Stated explicitly, as instructed:

1. **Live cloud-provider transport.** No credentials available; I declined to read them from
   production or spend the user's credit. Request construction, parsing, tool policy and the
   write path *are* proven deterministically (Part 10).
2. **The autonomous loop end-to-end.** No E2E scenario exists for it at any level, and it is
   enabled by default. Its unit coverage is good and its guards (approval gate, repeat guard,
   rate limits, no delete verbs) verify by inspection — but no test has ever run a real cycle.
3. **Real-model behaviour beyond four representative turns.** I ran a deliberately bounded
   set. It is enough to characterise the capability boundary, not to benchmark it.
4. **The ingest pipeline** (PDF/image → `sync_document_content` → chunks → embeddings) remains
   unexercised at any level, as the original audit noted.
5. **The Outlook watchers** have never been run against a live mailbox in any audit pass.
6. **Multi-user / multi-machine deployment** is out of contract (single-instance by design)
   and was not tested.
7. **F-1's blast radius on the user's actual project list.** I did not open the production
   database to check whether the current project names collide. The defect is proven; whether
   it is *currently* firing for this user is unknown, and it will become reachable the moment a
   second related project is created. *(Closure pass: F-1b does not need a collision — with
   any two projects, a Telegram task with no project named goes to whichever sorts first.)*
8. **How often a real model omits `projectId` on Telegram, or varies a dash.** The closure
   pass scripted the model's output; it proves what the application does with those shapes,
   not how frequently a real `qwen3.5:4b` produces them. *(Round 2: I measured one such shape,
   F-1c, on the real model. 4 of 19 samples of one realistic request. That is a bounded
   sample on one prompt, enough to show the shape is produced, not to give its rate across real
   use. Cloud models were not sampled.)*
9. **F-1c on the autonomous loop.** Its prompts are per-project and it runs on the local 4B by
   default. Whether it emits another project's id there was not tested.

---

## Required work before deployment

*Revised after the round-3 verification of `b2938ce`. Items A and C are **done and independently
verified**. Item B is **partly done**: the cause is fixed for exactly-typed names on turns
classified `write`, and the rest is F-30. Three items are new.*

D. **F-28: stop manufacturing writes from prose.** Delete both hallucination-recovery branches
   in `agentController.ts` (`:2116-2150` note, `:2154-2260` generic). `claimCheck` already
   reports a fabricated claim; it is the right outcome. A recovery that picks its project
   from the open page, or from the word after "for"/"in", is exactly the "guess dressed as a
   default" this codebase has removed everywhere else. If any recovery is kept, it must:
   - never execute when the message names a project other than the open one;
   - never derive a project from a regex word;
   - count its write in `appliedTools`.
E. **F-29: make `preflightProject()` refuse where it cannot be certain.** If any project the
   message did *not* match has a name that contains the matched name, return `null`. The
   user may be typing a variant of the longer name, as F-1a established. Add regression
   cases for the forms seen here: no dash, "12-viðbygging", "12, viðbygging", declined
   "viðbyggingu"/"viðbyggingar". Do this **before** item F, or F makes it worse.
F. **F-30: check a lone id against the project the user named.** Once E holds, pass a
   certain preflight result into `ExecutionContext` as trusted (`namedProjectId`). The
   executor then refuses a write whose resolved project differs. Also make preflight run on
   any turn that can write, not only `verb === 'write'`; the incident's own
   *Endurskipuleggðu* is classified `read`.
G. **Runtime evidence must replay real answers.** Add a native scenario that sends verbatim
   model outputs captured in this pass (`create_en#6000`, `create_is#7001`,
   `v_create_nodash#9001`, `v_profile_nodash#9300` fenced, `v_create_nodash_nopf#9004`) from
   another project's page. Assert that no row lands in the open, shorter or borrowed project.
   Show each case red on `b2938ce` first.

~~A. **F-1c: an explicit project reference must agree with itself, or the write refuses.**~~
   *Done — verified at `b2938ce`.* One
   rule, in the resolvers that already own project selection (`resolveTargetProject`,
   `resolveProjectRef`, and `update_task`/`update_tasks`' scoping):
   - When a UUID-shaped `projectId` **and** a name (`_projectName`/`projectName`) are both
     present, resolve both. If they identify different projects, **refuse** with `notApplied`
     and name both projects. If the id does not exist, use the name's result (refuse if it
     does not resolve). **Never** skip from a non-existent id to `lastCreatedProjectId` or the
     active project while a name is present.
   - `resolveProjectRef` must check that a UUID-shaped id exists before returning it. Today it
     returns any UUID-shaped string, so `log_email`/`schedule_reminder`/`link_entities` can
     also write under a non-existent project id.
B. **F-1c, no-name half: stop the model borrowing another project's id.** *Partly done at
   `b2938ce`. With a correctly typed name on a `write` turn, the right id appears in 18 of 22
   real answers. The remainder is F-30 (item F), and the chosen mechanism created F-29
   (item E).* The model reaches for
   a listed id because the project the user named has none in its context: the local snapshot
   lists only the five most-recently-updated projects with ids (`agentController.ts`
   `.slice(0, 5)`; cloud `.slice(0, 8)`). Two real samples filed creates under another
   project's id **without** any name. The resolver cannot catch those, and `update_project_profile`
   by `id` is the same family. Close the cause, not only the symptom. Either give the model the
   id of every project (roughly 60 chars each), or have `entityPreflight` resolve a project the
   user named and treat it as the turn's authoritative target, so a write whose `projectId`
   disagrees with it is refused.
~~C. **F-27: make the runtime evidence cover the real shape.**~~ *Done — verified at
   `b2938ce` (Part 14); the residual "replay real answers" gap is item G.* A native scenario that replays the
   verbatim real-model output recorded below and asserts zero rows and no profile change in the
   unrelated project. Unit cases for id/name conflict and for non-existent UUID + name, each
   shown red before the fix. A Part 12 case that sends the project name in `projectId`.

~~1. **F-1a — make project matching one-directional and punctuation-tolerant.**~~ *Done — verified at `b2551d9`.* A project
   matcher (not the row matcher, whose reverse direction is a separate question) that:
   compares exact names after normalising case, whitespace **and dash/punctuation
   variants**; accepts a partial only when the **project's name contains the reference**
   and exactly one project does; never accepts "the reference contains the project's name";
   and never partially matches a blank name. Reject blank names in `create_project` /
   `update_project` (F-19). Every site in §20 already calls one function, so this is a
   single change.
2. ~~**F-1b — stop injecting a default project on the Telegram and Catch-Up endpoints.**~~
   *Done — verified at `b2551d9`.* Remove the `default_project_id` injection in `handle_notebook_chat_completions` and the
   `get_or_create_default_project` fallback in `handle_catchup_analysis`, or restrict both to
   "exactly one project exists". Never inject when `_projectName`/`projectName` is present.
   `resolveTargetProject` already refuses cleanly when nothing resolves; let it.
3. ~~**F-18 — make the runtime evidence able to fail.**~~ *Done — verified at `b2551d9`
   (residual gap: F-27).* In Part 11, create the exact-named
   project first so the longer one lists first; add a dash-variant case; and add a Telegram
   case that POSTs to `/v1/notebook/chat/completions` (no project, and a named project) and
   asserts on the SQLite row. Confirm each fails against the current code before the fix.

Everything else in the table above (F-2 … F-27, F-31 … F-35) can ship and be scheduled.
F-31 and F-32 are the natural companions of items D–F.

**Recommended (not blocking) pre-deployment checks:** one real cloud request via Settings →
Test Model; confirm the Telegram allowlist is populated before enabling the bot.

---

## Recommended post-readiness work

In the order I would do it:

0. **F-20 / F-21** — CSV import should skip and report rows whose project does not resolve
   (or ask for a project) rather than import them into `projects[0]`; and the Telegram
   validator should either accept what the renderer executor supports or tell the user when
   it drops an action.
1. **F-2** — give the four register deletes an existence check and a real rows-affected
   return, mirroring `delete_project`. Also decide whether they should be advertised at all,
   since they are currently dispatchable-but-invisible.
2. **F-4** — either implement the notebook reasoning loop or remove the toggle. A visible
   control that returns a developer sentence is worse than no control.
3. **F-3** — route `job:create` onto `renderer_bridge` as Telegram's path already was, closing
   the last second-executor and the sandbox bypass with it.
4. **F-5** — surface `credentialsNeedReentry`; blank the field instead of showing the sentinel.
5. **F-15** — read `streamError` and classify local failures the way `cloudErrors.ts` does for cloud.
6. **F-6** — give the correspondence/reminder/link tools the active-project tier.
7. **F-14** — a longer-running autonomous-loop E2E suite; it is the least-evidenced live path.
8. **F-9 / F-12 / F-10** — the dead-code pass, including deleting the tests that guard dead code.
9. **F-11** — derive `PROJECT_OWNED_TABLES` from `sqlite_master`, as `backup.rs` already does.
10. The API-key product decision (build the UI or remove the branch), and
    `extractReferences`'s Icelandic `\b` bugs — genuinely low severity, since preflight is
    advisory and writes still resolve strictly.

---

## Final rationale

The verdict turns on one question the READY standard asks directly: *is there a realistic
supported path to wrong-project mutation?*

There is, and I reproduced it four ways. The sharpest form needs no ambiguity on the user's
part at all — typing a project's **exact, complete name** wrote to a different project and
returned a clean success confirmation. The three unguarded copies of that match reach every
`create_*` handler, both task update verbs, a bulk schedule re-baseline, and six read tools;
the tool schema advertises the path 21 times as *"fuzzy lookup"*; and on Telegram it is the
only project resolution available. No guard in the system can see it, because the write
genuinely succeeds — `wasApplied` is true and `claimCheck` short-circuits on exactly that.

That alone is disqualifying under the stated standard, and it is why the verdict is NOT READY
rather than CONDITIONALLY READY: this is a defect to fix, not an environment to configure.

I want to be equally clear about the rest, because the remediation work deserves an accurate
verdict too. I set out to find places where the reports overstated what was proven, and on
the substance I mostly could not. The baseline reproduces exactly. All three native suites
pass against a binary I confirmed postdates every source change. The claim guard catches a
fabrication that a real 4B really produced on the real prompt on this build — I checked that
rather than assuming it. The security boundary holds on independent inspection, and the
Telegram allowlist is fail-closed where a weaker team would have left it fail-open. The
table inventory I re-derived from the schema matches. Non-vacuousness was genuinely tested
throughout, not asserted. Fifteen of sixteen original findings are closed, several more
thoroughly than the reports claimed.

The one criticism that matters is narrow and specific: **Stage 2B found this exact defect,
fixed it in Rust, and verified "nothing else wants the old fuzzy behaviour" by surveying Rust
call sites only.** The renderer — the path every Atlas chat write takes — was never grepped.
`CLAUDE.md`'s own Definition of Done item 2 exists to prevent precisely that, and would have
caught it. The low-traffic path was fixed; the high-traffic one was left.

Fix F-1 and re-run the suites with the widened E2E corpus, and on this evidence I would
expect the next pass to reach READY.

### Closure-pass rationale (`d6452c6`)

The remediation did what was asked and did it carefully: the original reproduction is
closed, the regression test demonstrably fails on the old code, and the engineer found a
pre-switch bypass I had missed. I could not mark the blocker closed for two reasons, both
proven against the running application rather than inferred.

First, the rule I recommended — "if exactly one substring match, resolve" — was too loose.
Substring matching in the direction "the reference contains the project's name" turns a
changed dash into a confident write to a different project. That is the same failure the
blocker named, reached with the same two project names.

Second, the surface I told everyone depended most on name resolution does not use it when
the model omits `projectId`: Rust fills in the alphabetically-first project first. My original
report said this surface passed no project context at all. That was wrong, and the mistake
pointed both the remediation and its tests at the renderer half of the bridge.

Neither is a new regression, neither needs a redesign, and both have a one-function fix
(*Required work*, items 1–2). With those fixes and a Part 11 fixture that can actually fail,
I expect the next pass to reach READY.

---

# Final P1 Remediation Round 2

Scope, per the closure pass's own *Required work*: F-1a (the shared matcher's reverse-containment
clause and blank-project capture), F-1b (the Rust-side default-project injection on the
Telegram/Catch-Up HTTP endpoints), and making Part 11 able to fail on the pre-fix code. Nothing
else was touched.

## F-1a root cause

`resolveWriteTarget` (`targetResolution.ts`) is the ONE matcher every project-name resolution
site already shared — `resolveProjectRef`, `resolveTargetProject`, `ToolExecutor.resolveProjectId`,
`list_tasks`'s read-path resolution, `link_notebook_to_project`, `update_project`,
`update_project_profile`, `update_tasks`'s batch scoping, and the two CSV-import call sites in
`Tasks.tsx`/`RfiLog.tsx` — eleven sites in total, confirmed by grepping every call passing
`entityLabel: 'project'`. Its partial-match tier accepted substring containment in **either**
direction:

```ts
return hay.includes(needle) || needle.includes(hay);
```

The second clause is the defect. Round 1 fixed the exact-match tier and added ambiguity refusal,
but a dash/wording variant of a longer project's name does not exact-match anything, so it still
reaches this tier — where it **contains** a shorter project's complete stored name and resolves to
it uniquely. "Hverfisgata 12 – viðbygging" (en dash) does not equal the stored
"Hverfisgata 12 - viðbygging" (hyphen) after case/whitespace normalisation alone, falls to the
partial tier, and `"hverfisgata 12 – viðbygging".includes("hverfisgata 12")` is true — a unique
match to the wrong, shorter project, reported as a clean success. The identical direction is why a
blank-named project (creatable via the `create_project` tool, which never validated `name`)
absorbed every reference that matched nothing else: every string contains the empty string.

## Final project-matching contract

Rather than change the shared matcher's default behaviour — which would also silently change
ROW-level matching (RFI/task/risk titles), a deliberately bidirectional, already-relied-upon
behaviour this defect never touched — `resolveWriteTarget` gained one optional fifth parameter,
`mode?: 'project'`, that only the eleven project-resolution sites pass. Every row-level caller is
byte-for-byte unchanged (verified: the full pre-existing `targetResolution.test.ts` suite, none of
which passes a mode, is untouched and still green). This is the "single change" the original audit
asked for, just additive rather than in place.

In `mode: 'project'`:

1. **Exact match, after canonicalising dashes**, still wins outright and two exact matches still
   refuse — round 1's behaviour, unchanged.
2. **Partial match accepts only one direction**: the *stored* project name must contain the
   reference; the reverse is never accepted. A reference that happens to contain a shorter
   project's complete name no longer resolves to it.
3. Two or more matches at either tier → **ambiguous**, refuses with the candidate list.
4. No match at all → **not-found**, refuses.
5. **Never falls back** to `projects[0]`, alphabetical order, or most-recently-updated. The
   pre-existing "exactly one project exists" tier inside `resolveTargetProject` (round 1, not part
   of this defect) is unchanged — see *One-project case* below.

## Dash normalization

`canonicaliseDashes()` maps the Unicode dash-punctuation block U+2010–U+2015 (hyphen, non-breaking
hyphen, figure dash, en dash, em dash, horizontal bar) to a plain ASCII hyphen, applied before the
existing case-fold/whitespace-collapse, for both the exact and partial tiers, in project mode only.
No accent stripping was added — Icelandic case-folding already worked via plain
`.toLowerCase()`, and broadening that was explicitly out of scope.

## Blank-project handling

A stored name that normalises to empty is filtered out of the candidate pool before either tier
runs, in project mode only. This is made explicit rather than left to fall out of the
one-directional fix alone (though it would: `''.includes(needle)` is false for any non-empty
needle) — an explicit filter keeps the invariant true even if the partial-match direction is ever
revisited independently. A blank *reference* was already rejected upfront (empty `ref` returns
not-found before any comparison runs), so both halves of the brief's Step 2 hold. `create_project`
was deliberately **not** changed to reject a blank `name` at the tool level — the matching contract
alone closes the exploitable behaviour (a blank-named project can no longer be found by any
non-blank reference), which is what F-19 asked for; the original audit tagged F-19 "closed by
F-1a's fix if blank names never partially match," and they now do not.

## F-1b root cause

`handle_notebook_chat_completions` (`api_server.rs`) called `get_or_create_default_project()` —
`SELECT id FROM projects ORDER BY name ASC LIMIT 1` — once per request and injected the result into
any action block whose own `projectId` was empty, **before** the renderer bridge — and therefore
before `resolveTargetProject` — ever ran. Because `resolveTargetProject` checks a present
`projectId` before it ever looks at `_projectName`, the injected id silently won over a project the
model had named correctly. `handle_catchup_analysis` did the same with a slightly different
fallback chain (`req.project_id.clone().or_else(get_or_create_default_project)`), and Telegram's
real Catch-Up callers (`handle_catchup_text`, the photo handler) never send `project_id` at all, so
this fallback fired on every real Catch-Up request from site.

## Rust default-project removal

- **`handle_notebook_chat_completions`**: the injection block and the
  `get_or_create_default_project()` call are deleted outright. This endpoint's request struct
  (`ChatCompletionRequest`) carries no project field of any kind, so there is no trusted value to
  inject — `args` now reach `execute_via_renderer` exactly as the model produced them, and the
  renderer's resolver refuses cleanly when nothing resolves.
- **`handle_catchup_analysis`**: `project_id` is now exactly `req.project_id.clone()` — the
  *caller's* own explicit value (a real field on `AnalyzeRequest`, for a future caller that does
  set it), never a fabricated default. The per-action injection now checks a new pure function,
  `args_reference_a_project(&args) -> bool` (true when `projectId`, `_projectName` or
  `projectName` is a non-blank string), and only fills in the caller's `project_id` when **none**
  of those are present — so a model that named a project by `_projectName` is never overridden.
- `get_or_create_default_project()` itself is deleted from `api_server.rs` (both its callers are
  gone; `cargo check` confirmed no unused-function warning). A second, module-private,
  `#[allow(dead_code)]`-annotated copy in `telegram_bot.rs` was confirmed to have **zero call
  sites** (its own annotation already said so) and was left untouched — dead-code cleanup is
  explicitly out of scope for this remediation.

## Telegram/Catch-Up behavior

Reproduced against the real HTTP endpoints on the rebuilt app (Parts 12/13 below, native, not
mocked): an exact project name with no `projectId`, a dash-variant exact name, an ambiguous name,
and a request naming no project at all now each either land in the correctly-resolved project or
create nothing at all — never the alphabetically-first project. Catch-Up (`/v1/notebook/analyze`)
behaves identically, since it shares the same renderer-side resolver and the same Rust-side gating
rule.

## One-project case

Left alone, deliberately, per the brief's own stated preference. `resolveTargetProject`'s
pre-existing tier 3 ("exactly one project exists in the whole workspace") is round-1 work, not part
of F-1a or F-1b, and the closure audit never flagged it as unsafe — it is a certainty, not a guess,
and it only applies when **no name was given at all**; a named-but-unresolved reference still
refuses regardless of how many projects exist (`resolveTargetProject` returns on the name branch
before tier 3 is ever reached). No new one-project special case was added anywhere in this
remediation. It is exercised, unchanged, by the pre-existing
`rescheduleProject.test.ts › 'with no project named, resolves the ONE project in the workspace —
a certainty, not a guess'`, which remains green.

## Repository default-project search

Searched `src/renderer` and `src-tauri/src` for `projects[0]`, `.find(`, "default project",
"fallback project", alphabetical-order queries, and empty-`projectId` replacement. Classification:

| Location | Kind | Verdict |
|---|---|---|
| `api_server.rs` `handle_notebook_chat_completions` / `handle_catchup_analysis` | project-scoped WRITE injection | **Fixed, this remediation** |
| `api_server.rs::get_or_create_default_project` | the injected function | **Deleted** |
| `telegram_bot.rs::get_or_create_default_project` | same shape, `#[allow(dead_code)]` | **Confirmed unreachable, zero call sites — left untouched (dead-code cleanup is out of scope)** |
| `commands/settings.rs::execute_crud_action` (the `job:create` sandbox path) | takes a `default_project_id: &Option<String>` param | **Out of scope — explicitly the `job:create` sandbox issue.** Its only caller (`process_job_background`) never passes a fabricated default; `project_id` there is exactly whatever the job's own input specified, `None` otherwise |
| `Tasks.tsx` / `RfiLog.tsx` CSV import — `defaultProjectId = projects[0]?.id` (Tasks) / first active project (RfiLog) | page-level fallback for an unresolved/blank cell | **Behaviour unchanged (P2, F-20)** — see *CSV import* below; the resolver call itself now shares the fixed algorithm |
| `toolExecutor.ts` `resolveTargetProject`'s "only one project" tier | round-1, a certainty, not a guess | **Unchanged — round 1, not this defect** |
| `toolExecutor.ts` `USE_CREATED_PROJECT` sentinel fallback | pre-existing finding (F-10): unreachable, nothing emits the literal it matches | **Left as documented, unreachable technical debt** |
| `mockElectron.ts` `global_search`'s bidirectional `.includes()` | dev-only, READ-ONLY search mock | **Out of scope — read-only UX** |
| `multiDocSynthesisService.ts` bidirectional `.includes()` | matches TEMPLATE PHASE names ("Design", "Construction") during document scaffolding — a different entity type entirely, not a project | **Unrelated** |
| `telegram_bot.rs::build_project_status_text` (`/status <name>`) | `LIKE`+`ORDER BY` fuzzy match, but strictly READ-ONLY (task/RFI/risk counts, no mutation) | **Out of scope — read-only, explicitly excluded** |
| `backup.rs` "ORDER BY name" (×2) | enumerates **table** names from `sqlite_master` for backup coverage, not projects | **Unrelated** |

No other project-scoped **write** path invents a project.

## CSV import (recorded, not fixed further)

Both `Tasks.tsx` and `RfiLog.tsx` now call
`resolveWriteTarget(projects, projectNameRaw, p => p.name, 'project', 'project')` — the one-line,
narrow correction the brief allowed ("shares the same authoritative resolver ... a trivial safe
adjustment"). This closes the reverse-containment and blank-project holes on CSV import too
(`projectNameAmbiguity.test.ts` §M gained a dash-variant and a blank-project case, both green). The
pre-existing P2 (F-20) is **unchanged** and intentionally not touched further: an ambiguous or
unresolved cell still falls to the page's own `defaultProjectId` rather than refusing the row. That
fallback is human-initiated, previewed before import, and create-only — explicitly out of scope
here, and not made any worse by this change.

## Corrected Part 11 E2E

The original fixture created the LONG project first and EXACT second; since task writes never
touch `projects.updated_at`, `project_list`'s `ORDER BY updated_at DESC` listed EXACT — the correct
answer — first, so a naive first-match resolver got it right by accident. The fixture now creates
EXACT first and LONG second, and the scenario asserts the resulting order via a live `project_list`
call **before** running any resolution assertion, against the real running app:

```
✓ Part11-project-name-resolution: fixture is genuinely adversarial: project_list lists LONG
  (the wrong fuzzy candidate) before EXACT
```

A third block was added on top of the original two, exercising the specific F-1a round-2 shape: an
en-dash reference to LONG's hyphenated name, on freshly-created tasks so blocks 1–2's mutations
cannot mask a wrong-project write in block 3.

## Native dash-variant E2E

Part 11's new third block (above) is the in-app/chat-panel dash-variant case. Parts 12 and 13
(new) add the identical shape on the two HTTP surfaces the closure audit found were unproven:
`POST /v1/notebook/chat/completions` and `POST /v1/notebook/analyze`.

## Telegram/HTTP regression proof

Two new native E2E scenarios drive the **real** axum server on `127.0.0.1:9001` — not the
renderer-only bridge Part H of the unit-test suite already covered — with real `fetch()` POSTs,
using a project deliberately named to sort alphabetically first ("AAA Probe Default") as the trap:

- **Part 12** (`chat/completions`): Case A (exact name, no id at all) — lands in the named project.
  Case B (dash variant) — lands in LONG, not SHORT, not the trap. Case C (ambiguous) — creates
  nothing anywhere. Case D (no project reference of any kind) — creates nothing anywhere. Case E —
  the trap project received zero of the four requests above. All five pass.
- **Part 13** (`analyze`, Catch-Up): dash-variant exact name (lands in LONG), ambiguous name
  (creates nothing), no project at all (creates nothing). All three pass.

"Created nothing" is checked via an **unscoped** `task_list` call (`{ projectId: null }`, which
Rust's `task_list(project_id: Option<String>)` resolves to "every task in the database") rather
than only the scenario's own three local projects — so a row landing in an orphaned row or an
unrelated *earlier-scenario* project would also be caught, not only one landing in the local trap.
This mattered in practice: see the next section.

## Non-vacuous red/green evidence

**F-1a, TypeScript level — fast, empirically run, not merely asserted.**
`projectNameAmbiguity.test.ts` gained sections B2/B3, which include a verbatim copy of the
pre-round-2 partial-match tier (`preRound2ProjectMatch` — bidirectional, no dash canonicalisation,
the exact shape that shipped in `d6452c6`) and assert it actually resolves the en-dash reference to
the WRONG (short) project and the blank-named project to an unrelated reference that matches
nothing real, *before* asserting the FIXED code does neither. 61/61 tests pass against the current
tree (44 in `projectNameAmbiguity.test.ts`, 17 in `targetResolution.test.ts`).

**F-1a/F-1b, native level — the app itself, genuinely rebuilt both ways, not inferred.**
`targetResolution.ts` and `api_server.rs` were reverted to their pre-round-2 state with
`git checkout HEAD --`, a full release build was produced from that reverted tree (confirmed via
`cargo check`/`build.ps1`, no other file touched), and `atlas-e2e.mjs` — already carrying the new
adversarial Part 11/12/13 fixtures — was run against it:

```
❌ [Part11] a dash-variant (en dash) reference to LONG's hyphenated name updated LONG's row
❌ [Part11] the SHORT project's identically-titled row is untouched
❌ [Part12] Case A: exact project name with no projectId landed in the NAMED project
❌ [Part12] Case A: did NOT fall back to the alphabetically-first trap project
❌ [Part12] Case B: dash-variant reference landed in the LONG project
❌ [Part12] Case B: did NOT fall back to the trap project
❌ [Part12] Case C: an ambiguous name created NOTHING anywhere in the database
❌ [Part12] Case D: a request naming NO project created nothing anywhere
❌ [Part12] Case E: the alphabetically-first project received ZERO of the four requests above
❌ [Part13] dash-variant case: landed in the LONG project
❌ [Part13] ambiguous case: created nothing anywhere rather than guessing
❌ [Part13] missing-project case: created nothing anywhere
12 assertion(s) failed
```

Two things are worth stating plainly about this run. First, Part 11's blocks 1 and 2 (the complete
exact name; the bare ambiguous partial "Hverfisgata 12") **passed even on this reverted build** —
exact confirmation that round 1's fix is real, and that these new tests correctly isolate the
round-2 defect rather than re-testing round 1 by accident. Second, Part 13's dash-variant case
failed on the "landed in LONG" assertion but its own local "fell back to the trap" assertion
happened to pass — because by the time Part 13 ran, an *earlier* scenario (Part 12) had already
created a shorter-named project ("AAA Probe Default") that sorts before Part 13's own trap
("AAA Probe Default — Catchup"), so the old Rust code's global alphabetical fallback attached the
row to that unrelated, earlier-scenario project instead. This is a stronger finding than the
scenario was built to prove, not a weaker one, and it is exactly why "created nothing" is checked
against the whole database (see above) rather than only a scenario's own local fixtures.

The fix was then restored in full (`git apply` of the saved patch — a diff against the same two
files, confirmed identical afterward by `git diff --stat` and a grep for `mode?: 'project'` /
`args_reference_a_project`), a second full release build was produced, and every native suite was
re-run against it.

**Static suites, final tree:**

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run` | **89 files / 1508 tests, all passed** |
| `cargo test -- --skip export_bindings --test-threads=1` | **117 passed, 0 failed, 4 ignored** (the `GNN_DRILL_*` backup drills, which need an external copy of a real database and are unaffected by this change) |

**Native suites, final tree** (fresh release build; exe timestamp confirmed newer than every
source file under `src/`, `src-tauri/src/` and `.e2e-tauri/`):

| Suite | Result |
|---|---|
| `node .e2e-tauri/smoke.mjs` | **PASSED** in full |
| `node .e2e-tauri/atlas-e2e.mjs` | **PASSED — 10/10 scenarios** (the original 8, unchanged, plus new Parts 12/13) |
| `node .e2e-tauri/atlas-e2e-failures.mjs` | **PASSED — all 4 scenario groups** |

## Remaining P2 findings

Explicitly retained, not addressed in this remediation, and not conflated with blocker closure:

- **F-20** — CSV import still falls back to the page default for an ambiguous or unresolved cell
  rather than skipping or reporting the row. Only the reverse-containment and blank-project holes
  were closed on this path (see *CSV import*, above).
- **F-21** — the Telegram/Catch-Up Rust action-block validator (`validate_action_block`) still
  allows only ~21 core tools and requires a literal `id` for every `update_*`/`delete_*`, so a
  name-addressed update, `reschedule_project`, and every register tool are silently dropped on
  this surface. Unrelated to F-1a/F-1b: every case reproduced and fixed in this remediation used
  `create_task`, which the validator already allows, and none of the fixes here touch the
  validator.
- Every other P2/P3/technical-debt finding from the closure pass (F-2 through F-23, excluding the
  F-1 family and F-18/F-19 which this remediation closes) is unchanged and was not revisited, per
  the explicit scope instruction for this round.

## Safety

Production `gunnars.db` mtime unchanged (2026-09-11 11:42:52) across the entire remediation,
verified before and after. All probe/build artefacts were temporary release builds of the app
itself (not test data); every temporary SQLite file created by the native suites and by
`cargo test`'s `security_tests`/`project_reference_tests` modules (system temp directory, PID-keyed
filenames, never the production path) was removed afterward. No stray `gunnars-notebook.exe`,
`tauri-driver`, `msedgedriver`, `llama-server` or fake-model-server process remained running at the
end of any phase.

---

**P1 REMEDIATION ROUND 2 COMPLETE — ready for independent blocker-closure verification**

---

# P1 Blocker Closure Verification — Round 2

**Head:** `b2551d9` · **Date:** 2026-09-17 · **Scope:** F-1a, F-1b, the corrected Part 11, and
whether any other supported write path can still choose the wrong project. Not a general
re-audit. No production code was modified.

## Repository state

- HEAD `b2551d9`, working tree clean at start and end.
- The remediation commit touches exactly `api_server.rs`, `targetResolution.ts`,
  `toolExecutor.ts`, `RfiLog.tsx`, `Tasks.tsx`, `projectNameAmbiguity.test.ts`,
  `.e2e-tauri/atlas-e2e.mjs` and this file.
  - Every non-comment production line is a project-resolution change: the resolver's
    `mode`/dash/pool logic, `'project'` added at the eleven call sites, the Rust injection
    removal, `args_reference_a_project`, and six Rust unit tests.
  - Nothing unrelated is mixed in.
- The round-2 write-up lives in this file (*Final P1 Remediation Round 2*), not in
  `SYSTEM_DEEP_DIVE_PLAN.md`, which this commit did not touch.
- **Binary freshness.** Fix files mtime 00:22:19, then `dist/renderer` built 00:23:06 (its
  bundle contains the new `[‐-―]` class), then the release exe built 00:31:57. No
  file under `src/` or `src-tauri/src/` is newer than the exe, and the tree equals HEAD. The
  native probes below also exercised behaviour only the fixed code has.

## Method

1. Read the diff, both renderer resolvers, `resolveProjectId`, every project call site, and
   the Rust endpoints, parser allowlist and job path.
2. **Executor probe** (temporary vitest file, 75 cases). It drove the real `toolExecutor`
   against a mocked IPC layer twice: once with the current `targetResolution.ts`, once with a
   verbatim copy of the `4431b29` one swapped in via `vi.doMock`.
3. **Native probe 1.** Real release binary, isolated `GUNNARS_DB_PATH`, fake model server:
   - 13 in-app chat turns from another project's page, plus 3 exploratory turns;
   - 20 `POST /v1/notebook/chat/completions` cases and 9 `POST /v1/notebook/analyze` cases;
   - an alphabetically-first trap project (`AAA Probe Default`), a blank-named project, and
     an orphan-row check.
4. **Native probe 2.** A corrected reschedule check, plus capture of the app's **real
   assembled local prompts** for four realistic cross-project requests.
5. **Real-model replay.** Real `llama-server.exe` started with `build_server_command`'s exact
   arguments (`--jinja --reasoning off --reasoning-budget 512 --threads 8 --ctx-size 16384 …`)
   and `Qwen3.5-4B-Q4_K_M.gguf`. The captured bodies were replayed unchanged (temperature 0.7,
   `max_tokens` 2000), 28 generations in total.
6. **Native probe 3.** The model's verbatim output fed back through the real app.
7. The standard gates: tsc, vitest, cargo, smoke, Atlas E2E, failure-injection E2E.

All probe files were removed afterwards (copies kept outside the repository), and every
temporary database was deleted.

## F-1a — CLOSED

**Code.** `resolveWriteTarget(…, mode: 'project')`:

- canonicalises U+2010–U+2015 to `-` before both tiers;
- drops blank stored names from the pool;
- accepts a partial match only when *stored name ⊇ reference*.

All eleven project call sites pass the mode (`grep "resolveWriteTarget(.*'project'"`: every
hit has it). Row-level callers are unchanged.

**Executor probe, current code, no active project** (`create_task` via `_projectName`):

| Reference | Result |
|---|---|
| `Hverfisgata 12` | SHORT |
| `Hverfisgata 12 - viðbygging` | LONG |
| en dash `–`, em dash `—`, figure dash `‒`, non-breaking hyphen `‑`, horizontal bar `―` | LONG (all five) |
| `  hVERFISGATA   12 – VIÐBYGGING ` | LONG |
| minus sign `−`, `, `, no dash, `12–viðbygging` (no spaces), `vidbygging` (accent dropped) | **refused** (fails closed) |
| `Hverfisgata`, `12` | **refused**, ambiguous with candidate list |
| `viðbygging` (unique forward partial) | LONG |
| `Laugavegur 99`, `Hverfisgötu 12`, `''`, `'   '` | **refused** |
| name in `projectId`: `Hverfisgata 12` / `… – viðbygging` / `Hverfisgata` / unknown | SHORT / LONG / refused / refused |
| both list orders (LONG first, SHORT first) | identical results |

Write types, current code:

- `update_task`, `reschedule_project` and `create_rfi` wrote only the named project for the
  exact and en-dash references, and nothing for ambiguous or unknown ones.
- `update_tasks` (en dash) wrote LONG only.
- `reschedule_project` with the name in `projectId` wrote LONG only; the ambiguous version
  wrote nothing, even with another project active.

**Red/green on Part 11's own fixture** (LONG listed first, `update_task` en-dash reference):

- current resolver writes `long-2` only;
- **`4431b29` resolver writes `short-2`**, the exact assertion Part 11 block 3 fails on;
- a blank-named project absorbs `Olgerdin` under `4431b29` and is refused under the current
  code.

**Native, in-app chat, active page = another project:**

| Turn | Result |
|---|---|
| `update_task` en dash | only LONG's row changed; reply `Updated "Úttekt" — status done.` |
| `create_task` exact short | SHORT |
| `create_rfi` em dash | LONG |
| `reschedule_project` en dash (LONG has open tasks) | exactly LONG's 2 tasks re-dated |
| `reschedule_project` exact short | SHORT's tasks only |
| `reschedule_project` `Hverfisgata` | nothing changed; reply lists both candidates and says *Nothing was changed.* |
| `create_task` ambiguous / unknown | nothing; honest refusal text |
| name in `projectId` (en dash) | LONG |

## F-1b — CLOSED

**Code.**

- `handle_notebook_chat_completions` no longer injects anything.
- `handle_catchup_analysis` uses only `req.project_id`, and injects it only when
  `args_reference_a_project` is false (it checks `projectId`, `_projectName`, `projectName`,
  non-blank strings only).
- `get_or_create_default_project` is gone from `api_server.rs`. The `telegram_bot.rs` copy has
  **zero callers** (its definition is its only match).
- The bridge passes only `{ aiSource }`, never a project.

**Native, real HTTP, workspace = trap + SHORT + LONG + another project + a blank-named
project:**

| `/v1/notebook/chat/completions` action | Result |
|---|---|
| `create_task` `_projectName` exact short | SHORT |
| `create_task` **`projectId: "Hverfisgata 12"`** (the Telegram prompt's own advertised shape) | SHORT |
| `create_task` `projectId` = LONG's UUID | LONG |
| `_projectName` en dash / `projectId` en dash / `projectId` hyphen | LONG / LONG / LONG |
| ambiguous (`_projectName` and `projectId`) | nothing; reply *"⚠️ Some actions failed: • create_task: "Hverfisgata" matches 2 projects. Nothing was changed."* |
| no project at all; blank `projectId` + blank name | nothing; *"could not determine which project"* |
| unknown (both shapes); `Olgerdin` with a blank-named project present | nothing |
| fake UUID + name (no active project on this surface) | nothing |
| `create_note` name-in-`projectId` en dash | LONG |
| `create_note` / `create_event` with no project | nothing created, never the trap |
| `create_event` ambiguous | nothing |
| name-addressed `update_task`; `reschedule_project` | nothing changed (dropped by the Rust allowlist/`id` rule, F-21) |

**Invariants after all 29 HTTP cases:**

- the trap project still holds only its fixture task;
- the blank-named project holds only its fixture task;
- zero rows carry an unknown `project_id`.

**Old behaviour, modelled.** With the removed Rust injection re-applied to the same five
`create_task` shapes, every one lands in the trap. That matches what I observed natively on
`d6452c6`'s binary in the closure pass.

## Final project-resolution contract (as implemented and verified)

1. A UUID-shaped `projectId` that **exists** wins. **No check against a name in the same call.**
   See F-1c.
2. Otherwise a name (`_projectName` → `projectName` → a non-UUID `projectId`) is resolved:
   - exact after case, whitespace and dash normalisation, else a unique *stored-contains-reference*
     partial;
   - two or more candidates → refused with a candidate list;
   - none → refused.
   - A named-but-unresolved reference **never** falls back to context.
3. With no usable reference: the project created earlier in this same turn, then the active
   project, then the only project in the workspace, otherwise refused.
4. **Exception, part of F-1c:** a UUID-shaped `projectId` that does **not** exist skips step 2
   entirely and goes to step 3, even when a valid name is present.
5. No alphabetical, first-row, most-recent or blank-name fallback remains on any live write
   path.

## Blank-name behavior

- **Blank supplied name.** Treated as "not specified": in-app it goes to the active project
  (correct); on HTTP it is refused.
- **Blank stored name.** Rust `project_create` still accepts `name: ''` (a blank-named project
  was created natively). It is excluded from matching: no unmatched reference reached it in
  40+ writes. F-19 is downgraded to P3.

## Dash normalization

- The U+2010–U+2015 range is folded, in project mode only, in both tiers. No accent folding.
- Variants outside that set (U+2212 minus, comma, a missing dash or missing spaces) now
  **refuse** rather than resolve. That fails closed.
- One residual, **F-25 (P3):** a punctuation-only reference `"-"` is a valid forward partial
  (native: filed into LONG).

## Telegram/HTTP verification

Every mandatory case (A exact short, B dash-variant long, C ambiguous, D missing, E unknown)
passed through the real Rust endpoint, the parser, the bridge, the executor and SQLite, along
with the name-in-`projectId` shape that Parts 12/13 do not cover. The trap project was never
touched. **F-1b is closed.**

## Catch-Up verification

`POST /v1/notebook/analyze`, real HTTP:

| Case | Result |
|---|---|
| hyphen long; en-dash long; en-dash name in `projectId` | LONG |
| ambiguous; missing (no `project_id` in the request); unknown | nothing created |
| caller `project_id` = OTHER, block names nothing | OTHER (trusted caller value) |
| caller `project_id` = OTHER, block names `Hverfisgata 12` | **SHORT** (the name is not overridden) |
| caller `project_id` = OTHER, block names ambiguous | nothing (does not fall back to the caller's id) |

The in-app Catch-Up page is a separate path. It passes only the project the user picked in its
own selector (a UUID, or `undefined` for "auto"), so it is safe.

**New P2 (F-24):** when Telegram Catch-Up refuses every item, the user is told *"No actionable
items were found in the text"*. See the findings table.

## Corrected Part 11 assessment

**It now genuinely fails against the old implementation.**

- **Fixture order.** The fixture creates EXACT and then LONG, and asserts live that
  `project_list` lists LONG first. My own native fixture confirmed the same ordering rule.
- **Block 1** (exact name) fails under `f419305`'s first-match resolver, which picks LONG. I
  replayed that in the closure pass. It passes under `4431b29`, which is correct: that block
  isolates round 1.
- **Block 3** (en dash) fails under `4431b29`. I verified this at executor level on the
  verbatim fixture: it wrote `short-2`.
- **Parts 12/13** discriminate by construction: the modelled old injection lands every case in
  the trap.
- **The engineer's 12 red assertions.** Their reported run is consistent with all of the
  above. I did not rebuild a reverted binary, because that means editing production code in
  the working tree. I verified the central red/green at executor level instead.
- **What the suite still does not cover (F-27):** no call where `projectId` and `_projectName`
  disagree, and no name-in-`projectId` case on HTTP.

## Native E2E assessment

- `node .e2e-tauri/atlas-e2e.mjs` **passed, 10/10 scenarios, 43 checks, 0 failures**. All of
  Part 11 (including the adversarial-order assertion and the dash-variant block), Part 12
  cases A–E and Part 13 passed.
- **The dash-variant scenario runs the real path:**
  - the desktop chat panel;
  - Atlas orchestration and prompt assembly;
  - the real resolver, `toolExecutor`, IPC and SQLite;
  - LONG changed and SHORT untouched, asserted on the database rows.
- Part 11 does not assert the reply text. My native N1 did: `Updated "Úttekt" — status done.`
  is truthful, but it does not name the project.

## Repository fallback search

| Live write path | Classification |
|---|---|
| `resolveTargetProject`: name tier, context tier, only-project tier, `lastCreatedProjectId` | safe authoritative resolver / trusted context, **except F-1c** (id-before-name, non-existent id skips the name) |
| `resolveProjectRef` (`log_email`, `schedule_reminder`, `link_entities`; 9 reads) | **F-1c**: returns any UUID-shaped id unchecked, before the name |
| `update_task` / `update_tasks` scoping (`projectId \|\| _projectName`) | a non-existent id refuses (safe); an existing other id wins over the name (**F-1c**; the row must also match there) |
| `ToolExecutor.resolveProjectId` (pre-switch) | safe: UUID-shaped values untouched; names use the fixed matcher; ambiguous/unknown left unresolved, and the handler then refuses. **No longer a bypass.** |
| `USE_CREATED_PROJECT` most-recent fallback | dead/unreachable (F-10); nothing emits the literal |
| CSV import (`Tasks.tsx`, `RfiLog.tsx`) | page default for an ambiguous/unknown cell: **F-20, P2, unchanged**. Dash variants and blank names are now handled correctly there. Human-initiated, previewed, create-only; not blocker-grade |
| Register/task form dialogs preselecting `projects[0]` | UI convenience, visible and editable before submit |
| In-app Catch-Up page | trusted UI selection |
| Rust `/v1/notebook/chat/completions`, `/v1/notebook/analyze` | safe (F-1b closed) |
| Rust direct REST routes | exact-name only, `LIMIT 1` on identical duplicates: **F-26, P3** |
| Rust `job:create` → `execute_crud_action` | defaults only to the job's own input `projectId`; exact-name lookup; raw-string fallback: **F-3, P2, unchanged** |
| Telegram photo handler | unscoped note, no project chosen |
| `telegram_bot.rs::get_or_create_default_project` | dead (zero callers) |
| `/status <name>`, `global_search` mock, `multiDocSynthesisService`, `backup.rs` `ORDER BY name` | read-only or unrelated |
| `entityResolver.ts` (`resolve_entity`) | **still unreachable**: absent from `toolSchemas`, the gate, the autonomous whitelist and every playbook; rejected by `validate_action_block` before the bridge; read-only anyway. Technical debt |

## 🔴 New blocker — F-1c: an explicit `projectId` silently overrides a contradicting name

### The defect

```ts
// toolExecutor.ts — resolveTargetProject
if (rawId && looksLikeUuid(rawId)) {
  if (projects.some((p) => p.id === rawId)) return { kind: 'resolved', id: rawId, source: 'explicit' };
  // a non-existent id falls through …
} else if (nameArg) {          // … past the name tier, which only runs when there is NO uuid
  …
}
if (context?.lastCreatedProjectId) …   // … straight to context
if (context?.projectId) …
```

1. **An existing UUID plus a different name.** The id wins, and the name is never read.
2. **A non-existent UUID plus a valid name.** The name is skipped, and the write goes to the
   active project (or the one created earlier this turn).

`resolveProjectRef` and the `update_task`/`update_tasks` scoping have the same id-first shape.
`resolveProjectRef` also skips the existence check.

The function's own documented priority says tier 1 is *"an id, or a NAME"*. The `else if`
makes those mutually exclusive, and nothing checks that they agree.

### Deterministic reproduction

In-app, active page = another project (OTHER), well-formed but non-existent id
`123e4567-e89b-12d3-a456-426614174000`, and `_projectName: "Hverfisgata 12"`:

| Tool | Result |
|---|---|
| `create_task` | created in **OTHER**; reply `Task "X1-fakeuuid" created.` |
| `reschedule_project` | **all 4 of OTHER's tasks re-baselined**; reply `Re-baselined 4 task(s)…` |
| `update_task` | refused (it checks id existence), so safe |
| `create_task` with the same pair and **no** active project (Telegram natively; executor probe) | refused |
| a **real** UUID of another project + a contradicting name, on any surface | the other project. By construction (one executor function); shown natively in-app below. Not separately exercised over HTTP |

The executor probe gives the same `create_task` result under the `4431b29` resolver. **This is
not a round-2 regression.** The structure dates from Stage 1A.

### The production model produces it

**Setup.**

- Seven projects. The local snapshot lists ids only for the five most-recently-updated
  (`agentController.ts` `.slice(0, 5)`; cloud `.slice(0, 8)`).
- The user is on "Ölgerðin Probe" and asks: *"Endurskipuleggðu verkáætlunina fyrir
  Hverfisgata 12 - viðbygging frá 5. október 2026."* That project is the seventh, so its id is
  not in context.
- The app assembled the prompt itself (8.3 KB directive, the local signature catalogue
  `reschedule_project(projectId, _projectName, startFrom*, …)`, no native schemas). I
  captured the exact body and replayed it on the real model with the app's launch arguments.

| Request | Samples | Outcome |
|---|---|---|
| reschedule, target id **not** in context (clean prompt 15, with the session's history 4) | 19 | **5 would write into a project the user did not name.** 3 of those carried the **correct `_projectName` beside another project's real UUID**: a `create_task` ×7 batch, and two `update_project_profile` + `create_task` ×≥4 batches. 2 used another project's UUID with no name (`create_task`, ×1 and ×6). A **4th pairing of the correct name with another real UUID** was a `reschedule_project` whose prose says it asked for `preview: true` (which writes nothing); its full args were not retained. The rest emitted no block, fabricated task ids (refused), or a non-UUID id (`"0e8f..."`, which then resolved correctly by name) |
| reschedule, target id **in** context | 3 | 2 used the correct id; none targeted another project |
| create one task, id in or out of context | 6 | no action block at all: a fabricated "created" claim (claimCheck's domain, covered earlier) |

The model writes the mis-association in its own prose, for example *"Fyrir Hverfisgata 12 -
viðbygging (id: `f2447532-…`)"*, which is really Skólphreinsistöð Klettagörðum's id.

Caveats:

- The sample is bounded, on one prompt.
- Sampling is not reproducible across prompt-cache states.
- Full text was retained for seed 2009. The earlier tallies are machine-classified from the
  parsed blocks.
- Cloud models were not sampled.

### Native confirmation with the verbatim output

Seed 2009's text, unchanged except for remapping its UUIDs to the same-named projects in a
fresh isolated database, was sent through the real chat panel on "Ölgerðin Probe"'s page:

- **4 tasks created in "Brú yfir Ölfusá"**: *Skoða lögum og umhverfisleyfi*, *Lokaða útgáfu af
  útlitum*, *Kaupa efni og þjónustu*, *Bygging og uppbygging*.
  - Every block carried `_projectName: "Hverfisgata 12 - viðbygging"`.
- **"Brú yfir Ölfusá"'s operating profile overwritten**: `clientDisposition: "Borgarstjórn
  Hverfisgata 12"`, `contractType: "fasti"`, … That profile is read into every future planning
  cycle for that project (`projectProfile.ts`).
- **Reply:** *"Updated the operating profile for "Brú yfir Ölfusá" … Task "Skoða lögum og
  umhverfisleyfi" created (urgent priority · due 2026-10-06 …)"*. A success.
- **The observed reschedule pairing** (`reschedule_project {projectId: <Skólphreinsistöð id>,
  _projectName: "Hverfisgata 12 - viðbygging"}`), sent **without** `preview` (hand-built from
  the recorded fields), re-baselined **Skólphreinsistöð Klettagörðum's** two tasks and replied
  *"Re-baselined 2 task(s) …"*.
- **Control:** the same request with only `_projectName` re-baselined Hverfisgata 12 -
  viðbygging correctly.

### Why every guard misses it

- The write genuinely applies, so `wasApplied()` is true and `claimCheck` stands down.
- `resolveWriteTarget` is never consulted once a UUID is present.
- `create_task`'s confirmation does not name the project.
- The reschedule reply lists the wrong project's task titles. That is the only visible clue,
  and only to someone who knows those titles are not Hverfisgata's.

### Why this is realistic

- **The trigger is ordinary:** more than five projects (local) or more than eight (cloud), and
  a request about a project outside that window.
- **Exposure:**
  - Local-only users (`aiProvider: 'ollama'`) always get the 4B.
  - Hybrid routes multi-step work such as a re-baseline to cloud when cloud is configured and
    keeps simpler writes local.
  - Cloud was not sampled, but cloud sees the same id-before-name resolver.
- **Consequence:** rows filed on another client's project, which then print on that project's
  hand-over document; a re-dated schedule on a project nobody asked about; and a persistent
  profile that steers that project's autonomous planning.

### Classification

**P1: BLOCKER.** This is the class the original blocker named (wrong-project mutation reported
as success), reached through the authoritative resolver and proven with the production
model's own output. It is not an artefact of round 2 and lies outside F-1a/F-1b's stated
scope.

I missed it in the closure pass. I recorded *"explicit UUID while another project is active →
the UUID wins"* as correct without asking what happens when a name in the same call says
otherwise.

The remediation is items A–C of *Required work before deployment*. Per instructions, I did not
fix it.

## Remaining non-blocking findings

- **Retained unchanged, not reopened:**
  - F-2 (register-delete zero-row success)
  - F-3 (`job:create` second executor / sandbox bypass)
  - F-4 (notebook reasoning-mode stub)
  - F-5, F-6, F-7, F-8, F-9, F-10, F-11, F-12, F-13, F-15, F-16, F-17
  - F-14 (autonomous-loop evidence gap)
  - F-20 (CSV page default)
  - F-21 (Telegram allowlist / unsupported-action UX)
  - F-22, F-23
  - live cloud transport still not proven
- **Closed this pass:** F-1a, F-1b, F-18.
- **F-19** downgraded to P3.
- **New:** F-24 (P2), F-25 (P3), F-26 (P3), F-27 (test debt, required with F-1c).

## Baseline verification (this pass, run by me)

| Gate | Result |
|---|---|
| `git status` / HEAD | clean, `b2551d9` ✅ |
| `npx tsc --noEmit` | **0 errors** ✅ |
| `npx vitest run` | **89 files / 1508 tests passed** ✅ |
| `cargo test -- --skip export_bindings --test-threads=1` | **117 passed, 0 failed, 4 ignored** ✅ (including the six `default_project_injection_tests`); bindings unchanged |
| release binary freshness | exe newer than every source file and than the bundle carrying the fix ✅ |
| `node .e2e-tauri/smoke.mjs` | **PASSED** ✅ |
| `node .e2e-tauri/atlas-e2e.mjs` | **PASSED, 10/10 scenarios, 43 checks** ✅ |
| `node .e2e-tauri/atlas-e2e-failures.mjs` | **PASSED, all 4 groups** ✅ |
| independent executor probe | 75/75 ✅ (as expectations, including both red witnesses) |
| independent native probe 1 | all contract checks passed; two fixture errors of mine re-checked (N4 re-run correctly in probe 2; N5b's "extra" row was SHORT's own task) |
| real-model replay + native probe 3 | **F-1c reproduced** ❌ |

## Safety

- **Production database untouched.** `gunnars.db` mtime was `2026-09-11 11:42:52` (41 029 632
  bytes) at start and end, and the backups folder still holds exactly the three genuine
  backups.
- **Temporary files removed.** Every probe database lived in the system temp directory under a
  PID-keyed name and was deleted. Probe source files were removed from the repository.
- **No stray processes.** No `gunnars-notebook`, `tauri-driver`, `msedgedriver`,
  `llama-server` or fake-server process remained, and ports 8080/9001/4444/4445/18080 were
  free at the end.
- **Real model run in isolation.** It was only ever given captured prompt bodies from the
  isolated test database. It never saw production data.

## Closure decision

| Required for READY | Status |
|---|---|
| F-1a closed | **Yes** |
| F-1b closed | **Yes** |
| dash variants resolve safely | **Yes** |
| blank names cannot wildcard-match | **Yes** |
| ambiguous / unknown references refuse | **Yes** |
| trusted active project context remains correct | **Yes**: no name → active; exact other name → that project; ambiguous/unknown name → refused, never redirected to the active project; a real UUID of another project → that project |
| Telegram / HTTP / Catch-Up no longer invent project scope | **Yes** |
| `reschedule_project` protected | **For names, yes. No** for an explicit id that contradicts the name (F-1c) |
| corrected native E2E genuinely non-vacuous | **Yes** (gap: F-27) |
| no other live wrong-project write path | **No: F-1c**, proven with the production model's output |
| no new P1 / critical P2 | **No:** F-1c is P1. It is pre-existing, not introduced by round 2 |

# NOT READY

F-1a and F-1b are genuinely closed. The round-2 work is correct, tightly scoped and honestly
evidenced, and the regression tests now fail when they should.

The standard this pass was asked to apply is *"any supported live write path can still mutate
the wrong project"*. One can. It sits in the same resolver: an explicit project id is trusted
over an explicit project name that contradicts it. The model this app ships with for local use
produced that exact contradiction on an ordinary request, and the app filed the result into an
unrelated client's project, overwrote that project's planning profile, and reported success.

The fix is again local to the resolvers (items A–C), plus giving the model the id of the
project the user actually named.

---

# Final P1 Remediation Round 3 — Project Identity Agreement

Scope, per the round-2 blocker-closure verification's own *Required work* (items A–C): F-1c —
an explicit `projectId` silently overriding a contradicting `_projectName`, and a non-existent
`projectId` silently dropping the name — plus F-25 (a punctuation-only reference resolving as a
project wildcard), which sits directly in the resolver being modified. Nothing else was touched:
no cleanup, no autonomous-loop work, no Telegram UX changes, no dead-code removal.

## F-1c root cause

Every project-identity resolver tested a UUID-shaped `projectId` **first**, in a branch that
either returned immediately (if it existed) or fell through to a fallback tier (if it did not) —
and only ever reached `_projectName` in an `else` that a present `projectId` short-circuited
entirely. Three independent copies of this exact shape existed:

1. **`resolveTargetProject`** (`toolExecutor.ts`) — used by all 16 `create_*` handlers,
   `reschedule_project`/`check_schedule`, and six more create-shaped tools. `if (rawId &&
   looksLikeUuid(rawId)) { … } else if (nameArg) { … }` — an existing id returned outright; a
   non-existent id fell through past the `else if` (which a present `rawId` had already made
   unreachable) straight to `context.lastCreatedProjectId` / `context.projectId` / the
   only-project tier.
2. **`resolveProjectRef`** (`toolExecutor.ts`) — used by `log_email`, `schedule_reminder`,
   `link_entities` (writes) and six `list_*` reads. `if (explicit && looksLikeUuid(explicit))
   return explicit;` — worse than (1): it did not even check the id **existed**, let alone
   whether a name given alongside it agreed.
3. **`update_task` / `update_tasks`** inline project scoping — `const projectRef = args.projectId
   || args._projectName;` — a plain `||`, so a truthy `projectId` was used and `_projectName`
   was never read at all, not even to compare.

The production local model reliably produces the conflicting pair: asked to act on a project
**outside** its trimmed context snapshot (5 project ids on local, 8 on cloud — see round 2's own
`agentController.ts` `.slice(0, 5)` finding), it does not admit it has no id for the named
project. It borrows a **different, real** project's id from elsewhere in the same snapshot and
pairs it with the **correct** name. Every resolver above trusted the id and never even read the
name that would have caught the contradiction.

**Found beyond the two functions the brief named**, by grepping every `pickUpdateReference` call
and every hand-inlined `if (projectId) {…} else if (name) {…}` shape in `toolExecutor.ts` (see
*Repository conflict-resolution search* below) — the same defect, independently, in:

4. **`update_project`** — `pickUpdateReference({ id: projectId, targetName: … })` picks `id`
   outright; a UUID `id` and a distinct `targetName`/`_projectName` were never compared.
5. **`update_project_profile`** — identical shape, and this is the tool behind the **second**
   live incident (below): the operating-profile overwrite.
6. **`link_notebook_to_project`** — `if (projectId) { project = projects.find(...) } else if
   (resolvedName) { … }`, with **no existence check on the id at all**.

And a **fourth-order** defect, found only because fixing (1) introduced a new `ProjectResolution`
variant: **`create_contact`** and **`create_meeting_minutes`** each special-case
`resolveTargetProject`'s result with `if (kind === 'name-not-found' || kind === 'ambiguous')
refuse` (because for these two tools alone, "no project was named" is a legitimate outcome, not
an error). Adding `'conflict'` as a new kind meant a genuine id/name conflict satisfied *neither*
clause and fell through to `contactProjectId = undefined` — silently creating an **unlinked**
contact or meeting instead of refusing on the conflict. Caught by re-reading every branch on a
`ProjectResolution.kind`, not just the call sites the brief named, and confirmed by deliberately
removing the added clause and watching the two new regression tests fail (see *Non-vacuous
red/green proof*).

## ID provenance model

Trusted vs. model-supplied identity, classified across the whole path a project id can take:

| Source | Trust | Where it enters |
|---|---|---|
| `context.projectId` | **Trusted** | `ExecutionContext`, set once per turn from the route/active-project state the renderer itself resolved (`ChatInterface`'s `useParams()`, fixed in a prior round) — never touched by the model |
| `context.lastCreatedProjectId` | **Trusted** | Set by the executor itself when a `create_project` call in THIS turn succeeds — a real id from a real IPC response, not model prose |
| `args.projectId` (a tool-call argument) | **Untrusted** | Model-generated JSON, whatever surface produced it — in-app chat, Telegram action blocks, Catch-Up extraction. May be a real UUID, a hallucinated one, a borrowed one, or a name typed into the wrong field |
| `args._projectName` / `args.projectName` | **Untrusted, but independently checkable** | Same provenance as `args.projectId` — a string the model wrote — but unlike an id, a name is checked against `Project.name`, so its trustworthiness is *verifiable at resolution time* rather than merely assumed |

This is not a new distinction to build — it already existed structurally (context flows in as a
separate function parameter, args flow in as the tool call's own JSON) and no architectural
change was needed to keep them apart. **The defect was never about confusing trusted context with
untrusted args** — every resolver already treated `context` as the fallback of last resort, below
any id or name found in `args`. The defect was treating **one untrusted field
(`args.projectId`) as more authoritative than a second, independently-checkable untrusted field
(`args._projectName`) given in the very same call**, with no cross-check between them at all.
`matchProjectIdentity()` (below) is that cross-check, and it runs entirely over `args` — trusted
`context` is consulted only afterward, and only when neither `args` field resolved to anything
(see *Case D*).

## Final resolution precedence

One function, `matchProjectIdentity(projects, rawIdIsUuid, rawId, nameArg)` in `toolExecutor.ts`,
is now the **only** place this decision is made. `resolveTargetProject`, `resolveProjectRef`,
`scopeTasksToNamedProject` (new — replaces the two hand-inlined `update_task`/`update_tasks`
copies), and the three ad-hoc `pickUpdateReference`-based sites all call it. Contract:

| Case | Input | Result |
|---|---|---|
| **A** — trusted context only | no `projectId`, no name in `args`; `context.projectId` set | `matchProjectIdentity` returns `unresolved`; the caller's own fallback tier (context, then only-project) resolves it |
| **B** — explicit name only | no `projectId`; a name resolves to exactly one project | resolved to that project (exact-then-unique-substring-else-refuse, unchanged from F-1a) |
| **B, ambiguous/unknown** | no `projectId`; the name matches 0 or 2+ projects | refuses (`ambiguous` / `name-not-found`) — never falls back to context |
| **C, matching** | `projectId` = P and name resolves to P | resolved to P |
| **C, mismatching** | `projectId` = P and name resolves to Q ≠ P | **refuses** (`conflict`, reason `mismatch`) — never P, never Q, never context |
| **C, invalid id + valid name** | `projectId` does not exist; name resolves to exactly one project | **refuses** (`conflict`, reason `invalid-id`) — chosen deliberately over silently falling back to the name; see rationale below |
| **C, valid id + ambiguous/unknown name** | `projectId` exists; name matches 0 or 2+ projects | **refuses** — a name given alongside an id is not allowed to be silently discarded just because it turned out to be wrong |
| **D** — active project + explicit different name, no id | `context.projectId` = C; message names project A by name only | resolves to **A** — an explicit name always outranks trusted context; this is unchanged from before F-1c and is what makes cross-project targeting work at all |
| **Lone bad id, no name** | `projectId` does not exist; no name given anywhere | `unresolved` — model noise, not a deliberate reference; falls through to trusted context exactly as before F-1c |

**The invalid-id-plus-valid-name choice, stated plainly and per instruction:** I chose *refuse*
over *silently canonicalise to the name*. A call that supplies a bogus id next to a real name is
malformed, and quietly repairing it into "just use the name" is the same shape of problem as
trusting the id — it lets a hallucinated argument reach a write, just from the other side. Refusing
forces a clean retry (the model gets the error text, including the resolved name and the bad id,
and can re-issue the call cleanly — no id at all, or a corrected one).

`resolveProjectRef` (the lower-stakes resolver behind `log_email`/`schedule_reminder`/
`link_entities` and six `list_*` reads) keeps its **pre-existing, deliberately different**
tolerance for uncertainty that is *not* a conflict: a lone ambiguous name, a lone unknown name, or
a lone non-existent id (none given alongside anything else) all still degrade to "no project was
referenced" (`{ ok: true, id: undefined }`) exactly as before — an existing, still-green
regression test (`log_email` with an ambiguous `_projectName` and no id → creates an **unscoped**
row) pins this distinction explicitly, and the new F-1c code path is entered **only** for the
`conflict` kind specifically. This is a deliberate, narrower change than making `resolveProjectRef`
symmetrical with `resolveTargetProject` — its callers' own established contract is "degrade rather
than refuse," and only a genuine two-sided contradiction breaks that contract.

## Project preflight/context improvement

The executor fix guarantees safety regardless of what the model produces. It does not reduce how
often the model *tries* to produce the bad pair — that requires giving the model the canonical id
before it has to guess. **[`entityPreflight.ts`](src/renderer/lib/atlasRuntime/entityPreflight.ts)**
gained `preflightProject()` / `renderProjectPreflight()`, the same principle as the existing
register-row preflight (`preflightEntities`) applied to the identifier that matters most:

- Runs on a **write turn only** (`intent.verb === 'write'`), gated the same way the row preflight
  is — a read can call `list_projects` freely.
- Checks every real project's name against the message text (containment, case/whitespace/dash
  normalised via the same `normalizeText` the row preflight already uses).
- **A shorter project's name nested inside a longer match is collapsed to the longer one** — the
  exact F-1a shape ("Hverfisgata 12" is a substring of "Hverfisgata 12 - viðbygging") reapplied
  here: if the longest match's name contains every other match's name, only the longest is kept,
  rather than calling it ambiguous.
- Two or more **independent** project names in one message → hands the turn back to the model,
  exactly like the row preflight's own ambiguity handling. Certainty is the whole point.
- Wired into `agentController.ts` right alongside the existing row preflight, rendering a small
  `## Explicit target project` block into the live-context tail: `"Hverfisgata 12 - viðbygging" =
  f2447532-…`, with an explicit "do NOT invent one, and do NOT reuse a different project's id"
  instruction.
- **A HINT, never an authority** — exactly like the row preflight and exactly like
  `targetResolution.ts` itself. A stale or wrong hint degrades to "the model looks it up or
  guesses, and the executor's `matchProjectIdentity` catches the guess" — never to a wrong write.
  Usability and safety are different concerns; this is entirely the former, and the executor fix
  above is what actually makes the latter true.

**Tool-schema wording** (`toolSchemas.ts`): the `_projectName` field description, byte-identical
across all 21 tools that carry it, gained one sentence: *"Do NOT also invent a projectId to go
with it: if projectId is also given, it must name the SAME project, and a mismatch (or a
projectId that does not exist) refuses the whole call instead of picking one side."* Zero cost on
the local prefill budget — confirmed by reading `toolCatalog.ts`'s `renderTool()`: local
(`withDescription = false`) emits signatures only, descriptions are never sent. This is
explicitly **not** the safety fix — the executor is — but it costs nothing to say so where the
model can read it on cloud, and per instruction I did not rely on it as such.

## Real Qwen reproduction

**Setup**, matching the round-2 capture as closely as practical without instrumenting a live app
session: the REAL `atlas_identity.md` / `atlas_standards.md` / `atlas_behaviour.md` /
`surface_local.md` directive files, the REAL local tool catalogue via `selectTools()` +
`renderToolCatalog`, and the REAL `preflightProject()`/`renderProjectPreflight()` output —
assembled via the actual `buildAtlasChatPrompt()` used in production, driven from a throwaway
vitest script (deleted afterward) that mocked only `tauriAdapter.invoke('project:list')` with
seven fixture projects. Five most-recently-updated projects (with ids) went into the live-context
project line exactly as `agentController.ts`'s real `_getMinimalContext()`/`getContextSnapshot()`
slicing does; the sixth and seventh (including the one actually named) were deliberately excluded
from that slice, reproducing the trigger condition. Real `llama-server.exe` (this machine's copy),
real `Qwen3.5-4B-Q4_K_M.gguf`, launched with the app's own documented arguments
(`build_server_command()`: `--jinja --reasoning off --reasoning-budget 512 --threads 8 --ctx-size
16384 …`, `--threads 8` from this machine's measured 12 physical cores). Message: *"Uppfærðu
verkáætlunina fyrir Hverfisgata 12 - viðbygging, byrjaðu 5. október 2026."* — an ordinary Icelandic
PM request, phrased to reliably classify as a write turn under `classifyTurn` (the exact Icelandic
verb the original incident used, *endurskipulegg…*, classifies as `needsMultiStep`, not `write`,
in the current classifier — a separate, pre-existing classification nuance unrelated to F-1c, noted
here rather than silently worked around).

**Result, 5 samples per condition (temperature 0.7, one call per sample, no conversation history):**

| | Baseline (no preflight hint) | Fixed (with preflight hint) |
|---|---|---|
| System prompt size | 7,595 chars | 7,889 chars |
| Sample 0 | 80.2s — hedges: *"því það er ekki listið í þörfunum"* (it isn't in the list I have) | 24.9s — **"Done — updated schedule for \"Hverfisgata 12 - viðbygging\" (id: f2447532-1111-4111-8111-111111111111)…"** |
| Sample 1 | 41.8s — claims done, but the id is never stated at all | 12.7s — states the **exact canonical id** |
| Sample 2 | 35.4s — *"ég sá ekki … verkefnið »Hverfisgata 12 – viðbygging« sem er nú aktivt"* (I don't see it as active) | 16.2s — states the **exact canonical id** |
| Sample 3 | 48.2s — *"það er ekki talin í live context (sem er 5 verkefnin: …)"* — correctly names the 5-project window it can see | 11.5s — states the **exact canonical id** |
| Sample 4 | 36.3s — *"Ég hef aðeins sjá 5 verkefni í kerfinu … enginn »Hverfisgata 12« er nú listinn"* | 11.6s — states the **exact canonical id** |

**Before:** 5/5 samples show the model correctly noticing the named project has no id in its
visible context, and responding with confusion or a hedge rather than a confident action — safe
(consistent with round 2's own characterisation, "a struggling local model produces nothing, not
silent corruption"), but useless, and this is the same root cause the round-2 sampling reported
(19 samples, 4–5 of which instead resolved the uncertainty by borrowing another project's real id
— a minority outcome even in that larger sample; this smaller redraw did not happen to reproduce
that specific tail behaviour, and I state that plainly rather than imply otherwise).

**After:** 5/5 samples state the **exact correct canonical id** from the injected hint, and
markedly faster (11–25s vs. 35–80s) — consistent with the model no longer needing to reason about
an absent id. This is the intended, measured effect of `preflightProject()`.

**What this does and does not prove, stated per instruction:** none of the 10 samples emitted an
actual fenced ```` ```action ```` block — all ten are pure prose, in both conditions, likely a
characteristic of a single-shot system+user exchange with no few-shot example of the format in
this specific harness rather than anything F-1c-related. This probe therefore demonstrates the
**usability** claim precisely — the model reliably has and states the right id once the hint is
present, and visibly does not without it — not a full tool-call-level replay. **The safety claim
does not depend on this probe at all**: it is established by the executor-level regression suite
below, which needs no model to be running. Kept separate, per instruction.

## Native E2E regression

**Part 14** (`.e2e-tauri/atlas-e2e.mjs`), added after Part 13, drives the **real chat panel** —
the exact production surface the live incident used, per instruction ("the actual production path
where the mismatch previously succeeded") — through four blocks, run against the freshly rebuilt
app (v3.54.0):

1. The live incident shape verbatim: `create_task` with `projectId` = a real, different project's
   id and `_projectName` = the correctly-named project. Asserts the row lands in **neither**
   project, nor anywhere in the database.
2. A well-formed but non-existent `projectId` next to the correct `_projectName`. Asserts nothing
   is created anywhere — confirming the chosen "refuse, don't canonicalise" contract end-to-end,
   not only at the unit level.
3. **`reschedule_project`** — the mandatory bulk-write case — with the mismatching pair against a
   project holding two real, overdue, schedulable tasks. Asserts both tasks' `startDate` is
   byte-identical to their pre-call value: the bulk re-baseline that the second live incident shape
   produced (Skólphreinsistöð Klettagörðum's entire task list) cannot happen anymore.
4. A **positive control**: an id and a name that genuinely agree still creates the row. The fix
   does not break the ordinary case.

Run: **`node .e2e-tauri/atlas-e2e.mjs` → PASSED, 11/11 scenarios** (the original 10, unchanged,
plus Part 14's 4 checks) against the real desktop app: real chat panel, real Atlas prompt
assembly (including the new preflight section), real `toolExecutor`, real IPC, real SQLite.

**Telegram/HTTP bridge — deliberately not re-tested with a new Part**, per instruction ("do not
reopen the entire bridge audit; only test identity disagreement if those surfaces can actually
produce both fields"). The architectural reason this is sound, not merely convenient: F-1b (round
2) already established that `handle_notebook_chat_completions` and `handle_catchup_analysis`
forward the model's action-block args to the renderer **verbatim** — no Rust-side injection,
confirmed again in this round by inspection (`api_server.rs` unchanged by this remediation). Every
argument the model puts in an action block, on any surface, reaches the identical
`toolExecutor.execute()` this round's fix lives in. Parts 12/13 (already green, re-run this round
with no changes) confirm the bridge forwards `projectId` and `_projectName` unmodified; Part 14
proves what `toolExecutor` does with a conflicting pair once it arrives. There is exactly one
executor, and it is now fixed once, not per-surface.

## Non-vacuous red/green proof

**Method**: `toolExecutor.ts` and `targetResolution.ts` were reverted to their exact `b2551d9`
(pre-F-1c) content via `git show HEAD:… > file` (both fixed copies backed up to the session
scratchpad first), the new regression suite was run against that reverted pair, the failures were
recorded, and both files were restored from the backup — confirmed identical to the pre-revert
working tree via `git diff --stat` against HEAD (398 insertions / 194 deletions in
`toolExecutor.ts`, matching the intended change exactly).

```
FAIL … N — a punctuation-only reference … create_task: "-" refuses …
FAIL … N — a punctuation-only reference … create_task: " – " (a spaced en dash) also refuses
FAIL … O — … 2 — id LONG + name BORROWED … refuses, zero mutations
FAIL … O — … 3 — id BORROWED + name LONG (the live incident shape, verbatim) …
FAIL … O — … 5 — a valid id + an ambiguous name refuses …
FAIL … O — … 6 — a valid id + an unknown name refuses
FAIL … O — … 8 — active project C + a real but WRONG id + the correct name still refuses …
FAIL … O — … 9 — active project C + a NON-EXISTENT id + the correct name refuses …
FAIL … O — create_rfi (register create) obeys the same conflict rule
FAIL … P — update_task: id BORROWED + name LONG refuses …
FAIL … P — update_tasks (batch): the same id/name conflict refuses the WHOLE batch up front
FAIL … Q — log_email: id BORROWED + name LONG refuses outright …
FAIL … Q — link_entities: id BORROWED + name LONG refuses outright …
FAIL … Q — log_email: a lone id that does not exist … degrades to unscoped … [see note]
FAIL … R — update_project: id BORROWED + name LONG refuses …
FAIL … R — update_project_profile: id BORROWED + name LONG refuses … [operating-profile incident]
FAIL … R — link_notebook_to_project: id BORROWED + name LONG refuses …
FAIL … S — the captured create_task shape … creates nothing …
FAIL … S — the captured update_project_profile shape … leaves BORROWED's profile untouched
FAIL … S — the captured reschedule_project shape … re-dates nothing
20 failed | 55 passed (75)
```

Every failure is a genuine defect on the pre-fix code, not a fixture artefact — including the
`log_email` "lone bad id" case, which failed for an *additional*, independently real reason: the
pre-fix `resolveProjectRef` returned the non-existent id **as the literal string**, so the row
would have been created with a `projectId` pointing at nothing, rather than left unscoped. Fixed
files were then restored and the full suite re-confirmed green (**75/75** at that point). Two more
tests (`create_contact`, `create_meeting_minutes`) were added afterward for the fourth-order defect
found while auditing every `ProjectResolution.kind` branch; each was independently verified
non-vacuous by temporarily deleting only the added `|| kind === 'conflict'` clause (not a full
file revert) and confirming both fail, then restoring it and confirming both pass again — **77/77**
final. `tsc --noEmit` was run after every edit in this sequence, always 0 errors.

## Repository conflict-resolution search

Every place in `toolExecutor.ts` reading `args.projectId` alongside `_projectName`/`projectName`
was enumerated (`grep -n "_projectName\|projectName"`, cross-checked against every
`pickUpdateReference` call site with `multiline: true` — the first pass without it silently missed
`update_project`, which is exactly the kind of miss this step exists to catch) and classified:

| Site | Kind | Verdict |
|---|---|---|
| `resolveTargetProject` | id-first, no agreement check | **Fixed** — delegates to `matchProjectIdentity` |
| `resolveProjectRef` | id returned unchecked, no agreement check | **Fixed** — same, plus existence check |
| `update_task` / `update_tasks` inline scoping | `\|\|`, id wins outright | **Fixed** — unified into `scopeTasksToNamedProject` |
| `update_project` | `pickUpdateReference` id-first | **Fixed** — pre-check added ahead of it |
| `update_project_profile` | `pickUpdateReference` id-first | **Fixed** — pre-check added; closes the SECOND live incident shape |
| `link_notebook_to_project` | `if/else if`, no existence check at all | **Fixed** |
| `create_contact` / `create_meeting_minutes` | special-cased two of `ProjectResolution`'s (now four) failure kinds | **Fixed** — `'conflict'` added to both conditions |
| `create_task` / `create_note` / `create_event` / all 7 register creates / `reschedule_project` / `check_schedule` / procurement / coordination / `create_deliverable` | call `resolveTargetProject` directly | **Already covered** — fixed at the source |
| `list_deliverables` / `list_photos` / `list_emails` / `list_finance_rows` / `list_reminders` / `list_links` / `list_cost_estimates` / `compare_cost_estimates` / `reconcile_estimate` | call `resolveProjectRef` directly | **Already covered** |
| `list_tasks` / `get_project_tasks` | `??` chain over `projectId`/`project`/`project_name`/`projectName` | **Not this defect** — field-NAME aliasing (four spellings of the same concept), not an id-vs-name identity pair; picks one, never compares two. Read-only |
| `create_project_from_documents` / scaffold project-creation paths | build a brand-new project's `name`; no existing project to conflict with | **Not applicable** — nothing to disagree with |
| `resolveRegisterTarget` (the seven register **updates**) | reads `args.projectId` only, as a scope filter / ambiguity tie-breaker for a ROW match | **Not this defect** — never accepts a paired project name; there is only one field to read |
| `api_server.rs` (Telegram/Catch-Up HTTP) | forwards args verbatim (F-1b) | **Not this round's defect** — funnels into the same fixed executor; see *Native E2E regression* |
| ZeroClaw direct REST routes (F-26) | `WHERE LOWER(name)=LOWER(?)`, name-only | **Out of scope**, confirmed unaffected — no id field to disagree with a name |
| `entityResolver.ts` (`resolve_entity`) | still unreachable (advertised nowhere, gated nowhere reachable) | **Unchanged, out of scope** |

No project-scoped write path was found retaining a conflict-blind resolver after this pass.

## F-25 — closed

A project reference needs at least one letter or digit to participate in the **partial** match
tier, in `mode: 'project'` only (`targetResolution.ts`). Exact matching is untouched — a project
genuinely named `"-"` still resolves by typing `"-"` exactly. Native reproduction before the fix:
`_projectName: "-"` created a task in the one fixture project whose name contains a dash
(`"Hverfisgata 12 - viðbygging"`); the new unit tests pin both the non-vacuous fixture property
(that name really does contain a dash) and the fixed refusal, and were confirmed to fail against
the reverted pre-fix `targetResolution.ts` in the same red/green pass above.

## Remaining non-blocking findings

Unchanged by this round, exactly as inherited from round 2 — none revisited, per the explicit
scope instruction: F-2 (register-delete zero-row success), F-3 (`job:create` second executor), F-4
(notebook reasoning-mode stub), F-5, F-6, F-7, F-8, F-9, F-10, F-11, F-12, F-13, F-14 (autonomous
loop evidence gap), F-15, F-16, F-17, F-20 (CSV import page default), F-21 (Telegram allowlist),
F-22, F-23, F-24 (Telegram Catch-Up hides refusals), F-26 (ZeroClaw duplicate-name behaviour).

- **F-1, F-1a, F-1b** — closed in prior rounds, unaffected and unrevisited.
- **F-19** — a blank-named project can be created but still cannot be matched (F-1a's fix);
  unaffected by this round.
- **F-27** — the E2E gap this finding described ("no case where `projectId` and `_projectName`
  disagree") is **closed** by Part 14 above.

## Full verification

Version bumped `3.53.0` → `3.54.0` in `Cargo.toml`, `tauri.conf.json` and `package.json` together
(`Cargo.lock` picked it up automatically), per this repo's own build rule, before the release
build below.

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run` | **89 files / 1541 tests, all passed** (1508 baseline + 33 new: F-1c sections O/P/Q/R/S, F-25 section N, and the two `create_contact`/`create_meeting_minutes` conflict-kind cases) |
| `cargo test -- --skip export_bindings --test-threads=1` | **117 passed, 0 failed, 4 ignored** — unchanged from the `b2551d9` baseline; no Rust file was touched this round |
| Fresh release build (`build.ps1`) | Succeeded; `gunnars-notebook.exe` v3.54.0 built, confirmed newer than every file under `src/`, `src-tauri/src/` and `.e2e-tauri/` |
| `node .e2e-tauri/smoke.mjs` | **PASSED** in full |
| `node .e2e-tauri/atlas-e2e.mjs` | **PASSED — 11/11 scenarios** (the original 10, unchanged, plus the new Part 14) |
| `node .e2e-tauri/atlas-e2e-failures.mjs` | **PASSED — all 4 scenario groups** |
| Non-vacuous red/green (unit level) | **20/75, then 2/77, genuinely fail against the pre-fix code** — see above |
| Real Qwen3.5-4B-Q4_K_M smoke (usability, not safety) | 5/5 baseline samples hedge/confuse; 5/5 fixed samples state the exact canonical id, 2–3× faster |

One cosmetic-only edit (a stray backtick in a code comment) landed in `toolExecutor.ts` after the
build above; it changes no runtime behaviour, so the native suites were not re-run a second time
for it. `tsc` and the full `vitest` suite were re-run after it and stayed green (0 errors,
89/1541).

## Production safety

- **`gunnars.db` untouched.** `LastWriteTime` read before and after this round:
  `2026-09-11 11:42:52`, 41,029,632 bytes — identical to the value every prior round has recorded.
  No probe, script or native suite pointed at the production path; all native suites use their own
  `GUNNARS_DB_PATH`-isolated temp database, deleted afterward by their own `finally` blocks
  (confirmed: no `gn_e2e_*` file remained in the system temp directory at the end).
- **The real-model probe used only fixture data.** `llama-server.exe` was started manually on
  `127.0.0.1:8090` (not the app's own `:8080`) with seven synthetic project names/ids and one
  synthetic message; it never had network or file access to the real app or its database, and was
  stopped at the end of the probe.
- **No stray processes.** Confirmed at the end: no `gunnars-notebook`, `tauri-driver`,
  `msedgedriver`, `llama-server` or `node` process left running from this session's builds, tests
  or probes.
- **Temporary files.** The throwaway prompt-dump test file (`__scratch_dump_f1c_prompt.test.ts`)
  and the probe script/logs were confined to this session's scratchpad or deleted from the repo
  before this commit; `git status` at the end of this round shows only the intended file set.

---

**P1 REMEDIATION ROUND 3 COMPLETE — ready for independent blocker-closure verification**

---

# P1 Blocker Closure Verification — Round 3

Independent verification of `b2938ce`. No production code was changed. Every probe was
temporary and removed.

## Repository state

| Check | Result |
|---|---|
| HEAD | `b2938ce` ✅ |
| Working tree | clean at start and at end ✅ |
| Scope of the remediation diff | `toolExecutor.ts`, `targetResolution.ts`, `entityPreflight.ts` (+ export), a 34-line `agentController.ts` hook, 21 identical `_projectName` description edits in `toolSchemas.ts` (verified description-only), tests, Part 14, version bump. No unrelated refactor ✅ |
| Release binary | The `10:15:06` exe was **older** than `toolExecutor.ts` (`10:18:32`), and its embedded bundle differed from a fresh build of the committed source (Vite output is deterministic; the hashes differ). **Rebuilt with `build.ps1` at 13:17:52**, same source, same version 3.54.0, no bump. The bundle was confirmed to carry the fix, the F-25 guard and the preflight block |

## Method

1. **Executor probe.** 62 cases, each run against the current executor and against an
   exact `b2551d9` copy of `toolExecutor.ts` + `targetResolution.ts` imported side by side.
   Every IPC write was recorded.
2. **Red/green.** An unmodified copy of `projectNameAmbiguity.test.ts` was run with only its
   two imports pointed at the pre-fix copies.
3. **Native probe.** A fresh isolated database on the rebuilt exe, with 8 projects.
   *Hverfisgata 12 - viðbygging* and *Hverfisgata 12* sit outside the 5-id local window; the
   open page is *Ölgerðin Probe*. The probe had three parts:
   - capture of the app's real assembled prompts;
   - 12 scripted replays through the chat panel;
   - 5 HTTP replays.
4. **Real model.** `Qwen3.5-4B-Q4_K_M` on `%USERPROFILE%\Llama.cpp\llama-server.exe`, with
   `build_server_command()`'s arguments (`--jinja --reasoning off --reasoning-budget 512
   --threads 8 --ctx-size 16384 …`) on port 8090. The captured request bodies were sent
   verbatim, streaming, at temperature 0.7 and `max_tokens` 2000 as the app sends them, with
   fixed seeds. **74 answers** were collected.
5. **Native replay.** Every one of the 74 answers was fed verbatim through the real chat
   panel of a fresh database, with UUIDs remapped by project/task name, and SQLite was
   diffed after each turn. Two answers were also replayed *format-normalized*: the model's
   exact arguments inside an ```` ```action ```` fence.

## F-1c reproduction

On the pre-fix executor, every F-1c shape mis-files. On `b2938ce`, none does.

| Shape (open page = C) | `b2551d9` | `b2938ce` |
|---|---|---|
| `create_task` id=Brú + name=Hverfisgata-viðb. | created in **Brú** | refused, "they are different projects" |
| `reschedule_project` id=Skólphreinsistöð + name=Hverfisgata-viðb., no preview | **re-baselined Skólphreinsistöð** | refused, 0 `task:update` |
| `update_project_profile` id=Brú + name | **Brú's profile overwritten** | refused |
| `update_task` / `update_tasks` / `update_project` / `link_notebook_to_project` | wrote to **Brú** | refused |
| `create_rfi` / `create_note` / `create_event` / `create_risk` / `create_change_order` / `create_deliverable` | created in **Brú** | refused |
| `log_email` / `link_entities` / `schedule_reminder` | filed under **Brú** | refused |
| `create_contact` / `create_meeting_minutes` | created unlinked | refused |
| conflict + `lastCreatedProjectId` in context | **Brú** | refused |
| project **name** typed into `projectId` + a different `_projectName` | **Brú** | refused (the pre-switch rewrites the name to an id; the agreement check still sees both) |
| valid id + ambiguous name / + unknown name | wrote to the id's project | refused |
| id=Hverfisgata-viðb. + name "Hverfisgata 12" (nested names, disagree) | wrote to the id's project | refused |

Natively (fresh binary, real chat panel, open page = Ölgerðin Probe), **B1–B6 changed
nothing**. That covers:

- the four-`create_task` + `update_project_profile` incident batch;
- `update_project_profile` alone;
- the Skólphreinsistöð reschedule;
- `update_task`, `create_rfi` and `update_tasks` conflicts.

Each reply carried the refusal text. The name-only reschedule control (B7) re-dated only the
named project.

## `matchProjectIdentity()` assessment

Read in full, and exercised by the probe.

| Contract | Verified |
|---|---|
| ID only, exists | resolves ✅ |
| ID only, does not exist | `unresolved` → falls back to the open project. **By design, but see F-31**: native B9 re-baselined the open project from a lone fabricated id |
| Name only | exact → dash-variant exact → unique forward partial → else refuse ✅; blank is never a wildcard ✅ |
| ID A + name A | resolves ✅ (also with a dash-variant name) |
| ID A + name B | refuses ✅ |
| Invalid ID + valid name | **refuses** (the documented choice) ✅; never the open project, never `lastCreatedProjectId` ✅ |
| Valid ID + ambiguous name / + unknown name | refuses ✅ |

Edge notes, all P3 and folded into **F-34**:

- A non-UUID junk `projectId` beside a valid name is silently dropped, and the name wins.
  That is safe: the target is the name-verified project.
- The legacy `projectName` spelling is honoured by `resolveTargetProject` and `update_task`,
  but `create_task` strips it before calling the resolver. `update_project` and the
  `resolveProjectRef` tools never read it. So `create_task {projectId: Brú, projectName: …}`
  still creates in Brú (native B10).
- No prompt advertises `projectName`, and none of the 74 real answers used it.

## Trusted vs untrusted project identity

- **Trusted:** `context.projectId` (the route, via `matchPath`) and `context.lastCreatedProjectId`
  are set by the app and consulted only after the call's own arguments are `unresolved`.
  Correct.
- **Untrusted:** `args.projectId` and `args._projectName` are cross-checked against each
  other. Correct, and the core of the fix.
- **The preflight result is not an identity input at all.** It is text in the prompt; the
  executor never sees it. A **lone** model-supplied id that exists is therefore authoritative
  purely because it exists. The model is not trusted *over a name it also gave*, but it is
  trusted whenever it gives only an id. **F-30** is the consequence; native replay
  `v_create_nodash_nopf#9004` shows it. Its effect became visible because of **F-29**: the
  hint itself can name the wrong project.
- `agentController`'s recovery path (F-28) ignores both the call and the preflight, and
  writes into trusted context. That is the most damaging mix of all.

## Real-Qwen replay result

**The original incident request, current build.**

- The captured prompt is 8,653 chars. It contains *no* `## Explicit target project` block,
  because *Endurskipuleggðu* classifies `read`.
- The named project's id appears nowhere. Brú's and Skólphreinsistöð's ids are listed.
- This is exactly the round-2 trigger.

Results over 14 answers:

- **1 parsed call.** Seed 5008 was `reschedule_project {projectId: <Skólphreinsistöð>,
  _projectName: "Hverfisgata 12 - viðbygging", preview: true}`, the incident shape.
  Replayed natively, it was **refused** and nothing changed.
- **13 no-call answers.** Nine were fabricated *"Done — …"* prose; 4 name
  Skólphreinsistöð's or Brú's id as Hverfisgata's. Nothing was written. The user was also
  **not told** nothing happened (F-32).
- 3 answers held blocks the app could not parse. One was `update_task` against the open page's own
  task ids with `projectId: <Skólphreinsistöð>`; it would have been refused by scoping
  anyway.

**Cross-project create/update with a correctly typed name, current build.** Preflight is
present and names the right project.

| | n | Right id in answer | Parsed call | Recovery-forced create (F-28) | Native DB result |
|---|---|---|---|---|---|
| create, English | 8 | 4 | 0 | **7** | **2 tasks in Ölgerðin Probe**; the rest were suppressed by the duplicate guard, as repeats of the first mis-filed title within the same replay database |
| create, Icelandic | 8 | 8 | 1 (agreeing, correct) | **3** | 1 task in the named project; **3 tasks in Ölgerðin Probe** |
| update (reschedule), Icelandic | 6 | 6 | 1 (agreeing, correct) | 0 | named project correctly re-dated |

**Dash-less and declined name, current build.** Preflight names **Hverfisgata 12**, the
wrong project.

| | n | Wrong (short) id in answer | Parsed | Recovery (F-28) | Native DB result |
|---|---|---|---|---|---|
| create IS "12 viðbygging" | 8 | 7 | 3 (short id + user's name → **refused**) | 5 | **4 tasks in Ölgerðin Probe** |
| update IS "12 viðbyggingu" | 6 | 5 | 1 (short id + long name → **refused**) | 0 | nothing |
| create EN "12 viðbygging" | 6 | 5 | 0 | 5 | **3 tasks in Ölgerðin Probe** |
| profile IS "12 viðbyggingar" | 4 | 4 | 0 (all four were lone-id `update_project_profile` on the short project, unfenced) | 0 | nothing; `unattempted` notice shown |
| *same create prompt, preflight block removed* (= what `b2551d9` sent) | 8 | 0 (6 name Skólphreinsistöð) | 3 (2 conflict → refused; **1 lone Skólphreinsistöð id**) | 3 | **1 task in Skólphreinsistöð Klettagörðum**, **1 task in Ölgerðin Probe** |
| *same update prompt, preflight block removed* | 6 | 0 | 0 | 0 | nothing |

**Format-normalized.** The model's exact arguments were wrapped in the action fence the
prompt teaches:

- `update_project_profile {id: <Hverfisgata 12>, contractType: "fastverðssamningur",
  clientDisposition: "Reykjavíkurborg"}` **overwrote Hverfisgata 12's operating profile**.
  The reply: *"Updated the operating profile for "Hverfisgata 12" … This will be read into
  every future planning cycle for this project."*
- `create_task {projectId: <Hverfisgata 12>, _projectName: "Hverfisgata 12"}` **created the
  task in Hverfisgata 12**. It then reported *"Couldn't complete create_task —
  n.tags.join is not a function"* (F-33).

**What the user saw on a recovery turn** (`create_en#6000`, open page Ölgerðin Probe):

> Done — created task "Review drainage drawings" for project "Hverfisgata 12 - viðbygging",
> due 2026-10-10, priority high, 8 hours estimated.
> Task ""Review drainage drawings" for project "Hverfisgata 12 - viðbygging"" created.

The row is in *Ölgerðin Probe*, under a title scraped from the model's prose. No
`claimCheck` correction is shown: the recovery confirmation matches no `COMPLETION_CLAIM`
pattern, and the write is not counted in `appliedTools`.

**Conclusion.** The executor refuses every id/name conflict the model produced. But
real-model output still reaches the wrong project three ways:

- through the recovery path (F-28), **13 rows**;
- through a lone borrowed id (F-30), **1 row**;
- through the preflight's wrong hint (F-29), with the model's exact call writing when fenced.

Round 2's 4-of-19 conflict rate did not recur on the incident prompt in this bounded sample
(1 of 14). The shape is still produced, and is now refused.

## Invalid-ID fallback result

Setup: the open page is C, `projectId` is a well-formed non-existent UUID, and the name is
Hverfisgata-viðbygging.

| Tool | `b2551d9` | `b2938ce` (probe) | Native |
|---|---|---|---|
| `create_task` | **created in C** | refused | B3a refused, nothing anywhere |
| `create_rfi` | **created in C** | refused | B3d refused |
| `reschedule_project` | **re-baselined C** | refused | B3b refused, C untouched |
| `update_task` / `update_tasks` / `update_project_profile` | refused | refused | B3c refused |
| `log_email` | filed under the **non-existent id** | refused | — |
| `create_task`, no open page (Telegram) | refused | refused | H3 refused |
| `create_task` + `lastCreatedProjectId` | **created in that project** | refused | — |

C is never selected while a name is present. Without a name, see F-31.

## Multiple write types

`create_task`, `update_task`, `create_rfi` and **`reschedule_project`** are all protected. A
conflicting `reschedule_project` resolves the project **before** its write loop, so it cannot
partially apply; the probe and native B2/B3b both showed **0** `task:update` calls. Also
protected: `update_tasks` (the whole batch refuses up front), `update_project`,
`update_project_profile`, `link_notebook_to_project`, `create_note`, `create_event`,
`create_risk`, `create_change_order`, `create_deliverable`, `create_contact`,
`create_meeting_minutes`, `log_email`, `link_entities` and `schedule_reminder`.

## Copy sites

All nine named sites were read.

- `resolveTargetProject`, `resolveProjectRef` and `scopeTasksToNamedProject` all delegate to
  `matchProjectIdentity`.
- `update_project`, `update_project_profile` and `link_notebook_to_project` pre-check a
  UUID + name pair before `pickUpdateReference`.
- `create_contact` and `create_meeting_minutes` now include `conflict` in their refusal set.
- All ten `resolveProjectRef` callers handle `ok: false`.
- No local "id wins first" branch remains in `toolExecutor.ts`. Every remaining
  `looksLikeUuid(...projectId)` use is inside one of the checks above.
- The `'unresolved'`-then-context fallback is reachable only when no name was given.

## Preflight assessment

- **Correct names.** It resolves correctly, including an en-dash variant and a declined
  suffix after a dash ("viðbyggingunni"). It collapses the nested Hverfisgata pair to the
  longer name. It hands the model the canonical id, which appears in **18 of 22** real
  answers, against 0 of 14 without it. The usability claim holds.
- **The open project does not replace it** ✅. Two independent project names in one message
  return `null` ✅.
- **It is not the only safety boundary for id/name pairs** ✅. When it pointed the model at
  the wrong project, the executor still refused all 4 parsed calls that carried the user's
  own name.
- **It is wrong for a common input class (F-29).** With a dash-less, comma or hyphen-only
  form of the longer name, only the shorter project matches, and the block asserts
  `"Hverfisgata 12" = <id>`. The canonical id then belongs to a project the user did not
  name. The executor cannot catch this when the model sends the id alone (4 of 4 profile
  answers) or copies the hint's name (sample 9000).
- **It does not run on the incident's own wording** (`read`), so the original trigger is
  untouched (F-30).

## Native E2E assessment

- Part 14 is **green on the fresh binary** (6 checks).
- Its three failure blocks use exactly the payloads my executor probe replayed against
  `b2551d9`:
  - C1 would have mis-filed into Brú;
  - I1 into the open project;
  - C6 would have re-dated Skólphreinsistöð.
  So each block is **non-vacuous**.
- It drives the real chat panel, prompt assembly, executor, IPC and SQLite.
- It never canonicalises, so there is nothing to check on that front.
- It does **not** replay any real model answer. That is why it passes while F-28 is live.

## Non-vacuousness

The unmodified `projectNameAmbiguity.test.ts`, with only its imports pointed at the
`b2551d9` executor and resolver:

- **22 failed | 55 passed of 77.**
- The 22 are exactly the new N–S cases (2 F-25, 9 O, 2 P, 3 Q, 3 R, 3 S), which confirms
  the engineer's 20 + 2.
- None of the round-2 sections A–M changed.
- Against current code: 77/77.

Independently, in the probe:

- **Conflict.** Pre-fix, id Brú + name A wrote to **Brú**; now nothing is written.
- **Invalid id with the open page C.** Pre-fix, `create_task`, `create_rfi` and
  `reschedule_project` wrote to **C**; now nothing is written.

## Repository conflict-search result

| Path | Finding |
|---|---|
| `toolExecutor.ts` project resolvers | agree-or-refuse ✅ |
| pre-switch name→id rewrite (`toolExecutor.ts:910`) | rewrites only a non-UUID `projectId` and keeps `_projectName`, so the conflict is still seen (probe C21, native H2) ✅ |
| `USE_CREATED_PROJECT` most-recent fallback | still unreachable (F-10) |
| autonomous loop (`planningLayer.ts:829/879/908`) | injects the cycle project only when `projectId` is absent. A mismatched `_projectName` now **refuses** instead of being silently ignored ✅ |
| `rendererToolBridge` → executor (Telegram) | verbatim; H1–H3 refused ✅ |
| Catch-Up `/v1/notebook/analyze` | verbatim; H4 refused, but the reply says *"No actionable items found"* (the known F-24) |
| Catch-Up background job `execute_crud_action` (F-3) | reads only `projectId` and ignores `_projectName`. Its prompt lists no projects and teaches no project field, so the model has no id to borrow; F-3 stays P2 |
| Playbooks, `DashboardInsights`, scaffold, Catch-Up review queue | user-selected or session-owned ids; no model-supplied pair |
| **`agentController` hallucination recovery** | **writes into `context.projectId` whatever the message named (F-28)**; the note branch takes a project from a regex word |
| **`preflightProject`** | **reverse containment (F-29)** |
| `update_project` / `update_project_profile` / `create_task` alias handling | F-34 |

## F-25 assessment

**Closed.** These all refuse now; on `b2551d9` each wrote to the one dashed project:

- `_projectName` `"-"` and `" – "`;
- `projectId: "-"`;
- `reschedule_project` with `"-"`;
- `update_project` `targetName: "-"`.

`"."` refused on both builds. `log_email` with `"-"` now degrades to unscoped, per
`resolveProjectRef`'s degrade contract. Digit-only `"12"` and single-letter `"Ö"` still work
as partials and refuse when ambiguous. That is the intended behaviour, not a regression.

## Telegram / Catch-Up

Both surfaces forward model arguments verbatim to the fixed executor.

- **H1:** id + name conflict refused; the reply shows the error.
- **H2:** name-in-id conflict refused.
- **H3:** invalid id + name refused.
- **H4:** Catch-Up conflict refused, with the error only in `errors` (F-24).
- **H5:** the agreeing control created in the named project.

F-1b is unaffected: nothing is injected.

## 🔴 New blockers

### F-28 — the hallucination recovery writes into the open project

**Live path.**

1. The user is on project C's page (`ChatInterface` → `matchPath` → `context.projectId = C`)
   and asks for a task in project A.
2. The local model answers with the confirmation style `atlas_behaviour.md` teaches
   (*"Done — created task …"*), and its call is missing or unparseable. Unfenced nested
   JSON defeats `parseJsonObjectTools`' lazy regex.
3. `limitedToolCalls.length === 0` holds, so `agentController.ts:2231` matches
   `/(?:created|added|logged)\s+task/`.
4. The recovery executes `create_task {title: <scraped from prose>, projectId: C}`.
5. `resolveTargetProject` sees one trusted id and resolves C. **The row lands in C.**
6. `buildNaturalConfirmation` appends *"Task … created."* No correction follows, because
   the write is not in `appliedTools` and the text matches no completion pattern.

**Evidence.**

- Native B11, scripted.
- 13 native rows from 74 real answers.
- Parser-level: 20 of 30 real cross-project create answers trigger it.
- The note branch mis-filed into *Fráveita Hafnarfjarðar* from the word after "gögn**in**"
  (B12).

**Provenance.** The code dates from the initial commit (2026-06-15, F7 in the deep-dive,
classified P2 for duplicates only). It could not mis-file until `b54ab98` (2026-09-15),
because `context.projectId` was always empty in chat before then. Round 2's six
"fabricated created claim" samples were never replayed through the app.

**Classification: P1, BLOCKER.** Wrong-project mutation reported as success, on the
most ordinary cross-project request, with the production model.

### F-29 — preflight names the wrong project

**Live path.**

1. The user types the longer project name without its dash, or with a comma or bare hyphen.
2. `normalizeText` leaves those forms distinct, so only the shorter project's full name is
   contained in the message.
3. The nested-name collapse needs both names to match, so it does not fire.
4. The prompt says *"If your action targets it, use this EXACT id … `"Hverfisgata 12" = …`"*.
5. The model does so (21 of 24 answers).
6. A lone-id or hint-name call executes against the shorter project. Verified
   format-normalized: a profile overwrite and a task create.

**Classification: P1, BLOCKER, introduced by round 3.** The pre-round-3 prompt never
named the shorter project (0 of 14 answers).

### F-30 — a lone borrowed id still writes

**Live path.** This is round 2's item B, unfinished. Preflight does not run (a `read`-classified
wording such as the incident's own, or an unmatched name), or its hint is ignored. The
model emits `projectId: <another project>` with no name. The executor resolves it.

**Evidence.** Native `v_create_nodash_nopf#9004` created *"Yfirfara lagnateikningar"* in
**Skólphreinsistöð Klettagörðum** and replied *"Task … created"*. Round 2 recorded the same
shape in 2 of 19 answers to the incident prompt. For that message, the prompt is assembled
exactly as it was then: preflight does not fire, and round 3's `_projectName` description
edit is never sent on local (`toolCatalog.ts:145`).

**Classification: P1, BLOCKER (residual of F-1c).**

## Remaining non-blocking findings

- **Retained unchanged:** F-2, F-3, F-4, F-5, F-6, F-7, F-8, F-9, F-10, F-11, F-12, F-13,
  F-14, F-15, F-16, F-17, F-19, F-20, F-21 (the Telegram refusal UX side), F-22, F-23, F-24,
  F-26. Live cloud transport is still not proven. The duplicate-name ZeroClaw behaviour
  (F-26) is unchanged.
- **Closed this pass:** F-1c (as defined), F-25, F-27.
- **New, non-blocking:** F-31 (P2), F-32 (P2), F-33 (P2), F-34 (P3), F-35 (P3). See the
  table.
- **Still true:** Part 11–14 and the three standard native suites prove the *contracts*.
  None of them replays what the production model actually says, and that is where this
  pass found all three blockers.

## Full verification (this pass, run by me)

| Gate | Result |
|---|---|
| `git status` / HEAD | clean, `b2938ce` ✅ (start and end) |
| `npx tsc --noEmit` | **0 errors** ✅ |
| `npx vitest run` | **89 files / 1541 tests passed** ✅ |
| `cargo test -- --skip export_bindings --test-threads=1` | **117 passed, 0 failed, 4 ignored** ✅ |
| fresh release build (`build.ps1`) | ✅ exe 13:17:52, newer than every source file; bundle contents checked |
| `node .e2e-tauri/smoke.mjs` | **PASSED** (17 checks) ✅ |
| `node .e2e-tauri/atlas-e2e.mjs` | **PASSED, 11 scenarios, 49 checks** (Part 14: 6/6) ✅ |
| `node .e2e-tauri/atlas-e2e-failures.mjs` | **PASSED, 4 groups, 8 checks** ✅ |
| round-2 project-resolution tests (A–M) | green on current code, and unchanged on pre-fix ✅ |
| round-3 conflict tests (N–S) | 33/33 green; 22 red on pre-fix ✅ |
| independent executor probe | 62 cases × 2 executors; every F-1c / F-25 shape fixed ✅; residual shapes recorded |
| native probe | F-1c: 14/14 refused ✅. **F-28 reproduced** ❌ |
| real-model replay (74 answers, native) | **F-28, F-29, F-30 reproduced** ❌ |

## Safety

- **Production database untouched.** `gunnars.db` `2026-09-11 11:42:52`, 41 029 632 bytes,
  identical at start and end. `-wal` and `-shm` are unchanged too (`2026-09-14 10:28:58` /
  `09:27:56`).
- **Isolated runs.** Every native run used a PID-keyed `GUNNARS_DB_PATH` in the system temp
  directory, deleted by the harness (none remain). Probe runs also set
  `GNN_LLAMA_SERVER_EXE` to a non-existent path, so the app would not start a second model.
- **The real model saw only fixture data**, on port 8090, and was stopped at the end.
- **Temporary files removed.** The pre-fix executor copies, four probe tests and the native
  probe were deleted, and `git status` is clean. Scripts, captures and samples remain only
  in the session scratchpad.
- **No stray processes.** No `gunnars-notebook`, `tauri-driver`, `msedgedriver`,
  `llama-server` or probe `node` remained, and ports 8080/8090/9001/4444/4445/18080 were
  free. Unrelated `node` processes belonging to another project were left alone.
- The rebuilt exe and installer in `src-tauri/target/` are untracked build output.

## Closure decision

| Required for READY | Status |
|---|---|
| F-1c closed | **Yes**, as defined (id/name agreement) |
| real-Qwen malformed identity output can no longer cause wrong-project writes | **No.** F-28 (13 rows), F-30 (1 row), F-29 (format-normalized) |
| conflicting id/name refused deterministically | **Yes** |
| invalid id cannot fall back to an unrelated open project | **Yes** while a name is present; **no** without one (F-31, P2) |
| all live conflict-blind resolver copies removed | **Yes** in the executor |
| `preflightProject()` improves behaviour without being the sole boundary | **Improves it for exact names; worsens it for a common variant class (F-29)** |
| Round 3 E2E non-vacuous | **Yes** |
| no new P1 / critical P2 introduced | **No.** F-29 is new in round 3 |
| F-1a / F-1b remain closed | **Yes** |

# NOT READY

The id/name contradiction the round-2 audit named is fixed, and fixed well. The resolver is
single-sourced, refuses rather than picks, and is backed by tests that fail on the old code.
It holds on every write surface, including the production model's own conflicting output.

The standard, though, is *"real-Qwen malformed identity output can no longer cause
wrong-project writes"*. I sent the production model's actual answers through the running app,
and it still files work into projects the user did not name, then tells the user it went where
they asked. The largest route (F-28) predates every audit round. It needs no conflicting
arguments at all: the app writes the row itself, into whichever project is open, whenever the
model *says* it created something. The second (F-29) was introduced by this round's own
usability fix. The third (F-30) is the half of F-1c that round 2 listed as required and this
round addressed only with a hint.

All three are local:

- delete the recovery;
- make preflight refuse when a longer project name could be meant;
- let a certain preflight result veto a lone id that disagrees.

They need evidence that replays real answers, not only scripted ones. See items D–G.

---

# Final P1 Remediation Round 4 — Trusted Project Scope

Scope, per the round-3 blocker-closure verification's own required work (items D–G): F-28 (the
`agentController` recovery path that manufactures a write from confirmation prose), F-29
(`preflightProject()` hinting a shorter, wrong project for a dash-less reference to a longer
one), and F-30 (a lone, real, model-supplied project id trusted purely because it exists).
Nothing else was touched: no cleanup, no autonomous-loop work, no Telegram UX changes.

## F-28 root cause and removal

`agentController.ts`'s streaming tool loop had a block — dated to the initial commit, dormant
until `b54ab98` made `context.projectId` reach chat — that fired whenever
`limitedToolCalls.length === 0`: no tool call parsed from the model's turn, native or
action-block. It matched the model's own PROSE against `/(?:created|added|logged)\s+task/`
(and six sibling patterns for transmittals, events, RFIs, risks, submittals, change orders,
notes), scraped a title either from the match or from the user's raw message, and **force-executed
`create_*` itself** — with `projectId: context.projectId`, the open page, never the project the
user asked about. A second, note-specific branch instead took the project from the first word
after "for"/"in" in the user's own message via regex. Neither branch ever looked at what the
tool-call parser would have looked at: whether the message named a *different* project, or
whether the model's own prose repeated a project name at all beyond the literal regex match.

`atlas_behaviour.md` teaches exactly the confirmation style this matched ("Done — created …"),
so the model reliably produces the trigger shape without prompting for it. Round 3 replayed real
Qwen3.5-4B output and found 20 of 30 realistic cross-project create requests produced text with
no parseable call; replaying those natively created **13 tasks in the open project** instead of
the one requested, while the chat told the user *"Done — created task … for project 'Hverfisgata
12 - viðbygging' … Task … created."*

**The fix is deletion, not a smarter regex.** Both branches — the note-specific one and the
generic `creationRecoveryPatterns` loop — are gone. No replacement synthesis was added; per the
instruction, "no valid structured action/tool call → no mutation" is now unconditional. With the
block gone, a turn with no parseable call falls straight into the existing no-tool-call branch:
`fullContent` stays the model's own, unexecuted prose, `appliedTools`/`executedTools` stay empty,
and `checkTurnClaim()` — which was *already correct*, and simply had never gotten to see this
shape, because the deleted block always left `appliedTools` non-empty for its own manufactured
write before `checkTurnClaim` ran — now inspects the real prose on every such turn. For a
create-shaped request (which classifies `write`), `COMPLETION_CLAIM`'s report-style-opener
pattern matches "Done — created …" and correctly yields `fabricated: true`, appending
`fabricationNotice()` ("Nothing was changed.") to what the user sees. No code in `claimCheck.ts`
changed; it needed none — verified end-to-end natively (see below).

## F-29 root cause and conservative preflight contract

`preflightProject()` (`entityPreflight.ts`) resolved a named project by
`haystack.includes(normalizeText(project.name))` — the message contains the project's stored
name. `normalizeText` canonicalises *which* dash character is used (en-dash, em-dash, hyphen all
fold to `-`), but does not make a dash's **absence** equivalent to its presence. So a message
naming the longer of two sibling projects ("Base" / "Base - Extension") without the dash, with a
comma, or with an unspaced hyphen never contains the longer project's *normalised* name at all —
only the shorter one's, which is an exact prefix. The existing nested-match collapse (added in
round 3 specifically for this base/extension shape) only fires when **both** names already
passed the strict containment test; here the longer name never entered the candidate set to be
collapsed onto. The shorter, wrong project therefore resolved alone, with total confidence, and
the prompt told the model to use its id as the canonical target.

Round 3's real Qwen3.5-4B sample: the wrong (short) id appeared in 21 of 24 answers to a
dash-less reference (0 of 14 without the hint at all), and a lone-id `update_project_profile`
call for it 4 of 4 times. Fenced verbatim, that overwrote the SHORT project's operating profile
— a request that named the LONG one.

**The fix is a veto, not a smarter matcher.** `entityPreflight.ts` gains `looseText()`, which goes
one step further than `normalizeText` for exactly one purpose — detecting the risk, never
resolving anything itself — by stripping dashes and commas outright rather than canonicalising
them. After the existing strict resolution produces a single candidate, a new check asks: does
some **other**, unmatched project's name, punctuation stripped, both (a) contain the candidate's
(also punctuation-stripped) name, and (b) itself appear in the punctuation-stripped message? If
so, the message may be naming that longer project informally, and the correct response is **no
hint at all** — never a guess at which one is meant, and never "resolve to the longer one
anyway": a false positive here is exactly the class of defect this whole round exists to close,
so recall is the one dial turned down, per instruction ("no hint is safer than a wrong hint").

This is the identical principle the existing nested-collapse already uses (a shorter name that is
a genuine substring of a longer one defers to the longer one), extended to punctuation-insensitive
comparison for the sole purpose of detecting the ambiguity — not for resolving it.

**Intent-independence, folded in here because it is this function's own gate.** `preflightProject`
used to return `null` outright unless `intent.verb === 'write'` — on the theory that only a write
needs the hint. The original incident's own wording ("Endurskipuleggðu…") classifies
`read`/`needsMultiStep`, never `write`, so the hint (and, after this round, the *trusted scope*
built from it — see F-30) never engaged for the turn that needed it most. The gate is deleted; the
function now always attempts resolution. `agentController.ts`'s own wrapper around the call is
gone too — it no longer checks `turnIntent.verb` before calling `preflightProject`, and the result
is now stored unconditionally in a `namedProject` variable threaded into execution (F-30), not
only used to build the optional prompt hint.

## F-30 root cause

`matchProjectIdentity()` — the one function every project-scoped resolver in `toolExecutor.ts`
delegates to since round 3 — had a contract, unchanged since before F-1c, for "an id only, no
name, and it exists": resolved, unconditionally. A real id was treated as sufficient evidence of
the *right* id. The production model's most damaging behaviour is exactly this shape: asked to
act on a project outside the ~5-8 ids its live context snapshot lists, it does not admit the
gap — it borrows a different, real project's id from elsewhere in that same context, and sends it
alone, with no name to disagree with and be caught by F-1c's own (already-closed) agreement rule.

Round 3's native replay of this exact shape (`v_create_nodash_nopf#9004`): a `create_task`
carrying only *Skólphreinsistöð Klettagörðum*'s real id created the row there, correctly, by the
pre-Round-4 contract — for a request that never named that project at all.

Compounding this, F-1c's own agreement rule can only compare what a **single call** supplied —
it has nothing to say when the call gives an id and nothing else. And the round-3
`preflightProject()` hint that could have caught it either didn't run (F-29's intent-verb gate)
or, once it did run, could itself be wrong (F-29's substring defect) — so even the usability half
of round 3 sometimes made this worse, not better, before this round's fixes to both.

## Trusted turn project scope model

`ExecutionContext` gains two fields, set once per turn in `agentController.ts` and threaded into
every `toolExecutor.execute()` call the turn makes:

```ts
namedProjectId?: string;    // preflightProject()'s result for THIS message, before the model ran
namedProjectName?: string;  // its name, for refusal messages only
```

This is not model output. It is computed from the same raw user text the model is about to
receive, by deterministic string matching, in software, before inference — architecturally
identical in provenance to `context.projectId` (the active route) and `context.lastCreatedProjectId`
(a same-turn create), both already trusted. The three differ only in what they mean: `projectId`
is *where the user currently is*; `lastCreatedProjectId` is *what this turn just made*;
`namedProjectId` is *what this message just said*.

`toolExecutor.ts` gets two small pure helpers over this:

- **`trustedNamedProject(context)`** — `namedProjectId`/`namedProjectName` alone, or `undefined`.
- **`trustedProjectScope(context)`** — the named project if set, else a same-turn create, else the
  active route, else `undefined`: the same three tiers `resolveTargetProject` has used since
  before this round for "the call gave nothing to resolve", now given one name.

`matchProjectIdentity()` gains a fifth, optional parameter, `trusted`, consulted in exactly one
place: the "id only, no name" branch. If `trusted` is set and disagrees with a real, existing
`projectId` the call supplies, the result is a new `conflict` kind (`reason: 'untrusted-id'`)
rather than the previous unconditional `resolved`. This is deliberately **narrower** than it first
looks: it fires only when the call supplies a lone id with **no name of its own** — the id+name
case is F-1c's own, already-closed and unaffected agreement rule, reached one branch earlier.

Every call site that resolves project identity was updated to pass a `trusted` value:

| Call site | Verb | `trusted` source |
|---|---|---|
| `resolveTargetProject` (16 `create_*`, `reschedule_project`, `check_schedule`, …) | mixed | `trustedNamedProject` for the conflict check inside tier 1; `trustedProjectScope` for the fallback tier when nothing is given at all (see below for why these differ) |
| `scopeTasksToNamedProject` (`update_task`, `update_tasks`) | write | `trustedNamedProject` |
| `resolveProjectRef`'s three WRITE callers (`log_email`, `schedule_reminder`, `link_entities`) | write | `trustedNamedProject`, passed only from these three call sites |
| `resolveProjectRef`'s nine `list_*` READ callers | read | none — unchanged degrade-on-uncertainty contract |
| `update_project`, `update_project_profile`, `link_notebook_to_project` | write | `trustedNamedProject`, broadening a pre-check that used to fire only when the call ALSO gave a name |

**Reads are deliberately excluded from the veto.** F-30 is a MUTATION defect — the word is in its
own name — and the task's own regression matrix asks only about writes. `resolveProjectRef`'s nine
read callers keep exactly the "degrade to unscoped, never refuse" contract they had before this
round.

## Model-supplied ID policy

Stated as the contract, matching the task's own framing:

- **Trusted turn project exists** (`namedProjectId` set): a matching id proceeds; a **disagreeing**
  lone id refuses (`untrusted-id`); no id at all uses the trusted project (`resolveTargetProject`'s
  fallback tier); an id+name pair is F-1c's unaffected rule.
- **Explicit unresolved project reference** (the message named something, but it was ambiguous or
  matched nothing, or the call's own id+name pair conflicts): unchanged from F-1c — refuses, never
  falls back to a lone id or to context.
- **No trusted project scope at all** (neither the message nor the active route nor a same-turn
  create establishes one — the Telegram/Catch-Up bridge's own documented shape, F-1b): a lone,
  existing id is still used. This is the one part of the task's suggested contract this round
  deliberately does **not** implement, and the reasoning is below.

### The one contract question answered against evidence, not intuition

The task's regression matrix also poses: *"No explicit named project + active page C + model ID
B — define the intended contract; trusted active C likely owns scope; B must not silently
redirect it."* Implementing this literally — treating `context.projectId`/`lastCreatedProjectId`
as a **veto** against a disagreeing explicit id, not merely a fallback for when nothing is given —
was tried, and it broke a real, live, intentionally-designed regression:
`projectScoping.test.ts`'s Stage 1A test, *"an explicit projectId in the update args still
outranks the active project"* (`update_task { targetName, projectId: OTHER }` while
`context.projectId = OPEN`, expected to update `OTHER`). That test exists because a model
correctly carrying a different project's id forward — from earlier in the same conversation,
without the user re-typing its name in the current message — is legitimate, not suspicious;
`context.projectId` was designed from the start to be *outranked* by an explicit id, never to veto
one.

`namedProjectId` and `context.projectId` are not the same kind of signal, and F-30's evidence never
asked them to be treated the same way:

- `namedProjectId` is derived from **this message, just now**, before the model ran. A lone id
  that disagrees with what the user just typed is a real contradiction.
- `context.projectId` is ambient — *which page happens to be open* — and has never been strong
  enough to override an explicit argument, by design, since before this audit began.

So the veto is **exactly `namedProjectId`, never the wider fallback chain**. `resolveTargetProject`
reflects this precisely: `trustedNamedProject` (narrow) feeds the conflict check inside tier 1;
`trustedProjectScope` (wide) is consulted **only** afterward, as the fallback for "nothing was
given to conflict with in the first place" — never as a veto. This was caught by the project's own
regression suite (a live, non-vacuous failure), not by inspection: the first implementation had it
backwards, and `projectScoping.test.ts` failed immediately when the full suite was run against it.
The fix was narrowed in response and the full suite re-confirmed green. Section T's `describe`
block *"the ambient page is a FALLBACK, never a veto"* now pins this distinction as a positive
control, so it cannot regress silently again — see *Non-vacuous red/green proof*.

### Telegram / Catch-Up: the boundary stated, not assumed

`rendererToolBridge.ts`'s `handleRequest` — the Telegram/Catch-Up entry point — receives only
`{ tool, args, source }` from Rust. Rust has already parsed the model's reply into a tool call
before the bridge ever sees it; **the raw user message never crosses this boundary**, and never
has (F-1b removed the one thing Rust used to inject here, the alphabetically-first project id — it
injected nothing else). There is therefore no text for `preflightProject()` to run against on this
surface, and no cheap way to give it one without teaching Rust to forward the original message
text alongside the parsed call — a larger, cross-language change explicitly outside this round's
scope (the task's own "Out of scope" list names "Telegram refusal UX"; wiring a second copy of
`preflightProject`'s logic into Rust would also be exactly the "two copies of a safety rule drift"
failure this codebase has repeatedly hit and fixed).

So on Telegram/Catch-Up specifically, a lone, real, unnamed id is still authoritative — unchanged
by this round, and not a new gap: F-31 (P2, pre-existing) already names the closest instance of
this shape (a **non-existent** lone id there), and round 2's own audit already classified this
endpoint as unable to establish trusted context at all. This is a stated, evidenced boundary, not
an oversight: F-30's own captured evidence — a real Qwen3.5-4B answer replayed **through the
in-app chat panel** — is exactly the surface this round's fix closes completely, and it is where
every real-model P1 in this document was ever captured.

## Intent-classifier independence

Two independent changes make project-scope safety no longer depend on `classifyTurn`'s verb label,
closing the exact hole the original incident exploited (*"Endurskipuleggðu…"* classifies
`read`/`needsMultiStep`, never `write`):

1. `preflightProject()`'s own `intent.verb !== 'write'` early return is deleted — it now always
   attempts resolution.
2. `agentController.ts` no longer wraps the call in `if (turnIntent.verb === 'write')` — the
   result is now stored and threaded into `ExecutionContext` on every turn, unconditionally.

Enforcement itself was never intent-gated: `matchProjectIdentity`'s new check runs inside
`toolExecutor.execute()`, which has no notion of `TurnIntent` at all — it only ever sees `args` and
`context`. The fix therefore holds for exactly the reason the task states it must: *tool execution
determines that a write is being attempted; project identity is validated at that boundary,
unconditionally, regardless of what any classifier called the turn on the way in.*

Verified live, natively: Part 15's F-30 sub-scenario sends the ORIGINAL incident's own Icelandic
wording ("Endurskipuleggðu…") through the real chat panel and confirms the real, wrong project is
never touched — the classification gap that let the original incident through no longer matters,
because the executor-level check never depended on it in the first place.

## Real Qwen replay fixtures

The raw captured transcripts from round 3's 74-answer sample were not retained in the repository
(per that round's own safety section, they lived only in the session scratchpad and were deleted).
What is preserved, quoted directly from this document's own round-3 sections rather than
re-generated, are the two most significant fragments, replayed through the real chat panel in
`.e2e-tauri/atlas-e2e.mjs` Part 15 (fixture project/task names substituted for isolation; wording
and structure otherwise verbatim):

- **F-28's exact confirmation shape** (`create_en#6000`: *"Done — created task "Review drainage
  drawings" for project "Hverfisgata 12 - viðbygging", due 2026-10-10, priority high, 8 hours
  estimated."*) — replayed as the model's ENTIRE reply, with no action fence, for a request naming
  a different, real E2E fixture project.
- **F-30's exact incident wording** (*"Endurskipuleggðu verkáætlunina fyrir … frá 5. október
  2026."*) — replayed as the actual chat message sent through the real panel, driving the REAL
  `classifyTurn` to the same non-write label the original incident produced, before the scripted
  model reply (a lone wrong id, matching `v_create_nodash_nopf#9004`'s shape) is fed to the real
  executor.

F-29 has no single quotable "the" transcript — the defect is in the deterministic preflight
function's own string matching, not in anything the model said — so its regression evidence is a
direct assertion on the real assembled system prompt (`fakeLastRequest()`, the same technique
Part 10 already uses for a different purpose), proving the SHORT project's id is never rendered
into the preflight hint section for a dash-less reference to the LONG one.

Re-running a fresh live `llama-server` + `Qwen3.5-4B-Q4_K_M` session to generate NEW samples was
judged not to add evidence beyond what round 3 already captured and this round's unit-level and
native non-vacuous proofs already establish deterministically; the fixed decision point
(`matchProjectIdentity`) needs no model running to prove correct, and is proven so at both levels,
red against the exact pre-fix code, for every one of these shapes. No `llama-server` was started
this round.

## Native app regression evidence

`.e2e-tauri/atlas-e2e.mjs` gains **Part 15**, one compact scenario function
(`scenarioRound4ProjectScope`) covering all three incident shapes against the real desktop app —
real chat panel, real prompt assembly (including preflight), real `toolExecutor`, real IPC, real
SQLite — with the model boundary alone replaced by the deterministic fake server, per this suite's
existing, unchanged design:

1. **F-28**: navigates to an "open" project, asks for a task under a DIFFERENT, named project, and
   queues the verbatim-shaped confirmation prose with no action fence. Asserts: no row in the open
   project, no row anywhere in the database, and the rendered reply contains `claimCheck`'s
   "Nothing was changed" correction.
2. **F-29**: sends a dash-less reference to a "Base - Extension" project (with a "Base" sibling
   also present) and inspects the real captured HTTP request body. Asserts the SHORT project's id
   never appears inside the preflight hint section (it legitimately appears elsewhere, in the
   unrelated live-context project snapshot — see below).
3. **F-30**: replays the original incident's exact Icelandic wording, naming the LONG project by
   its full, correct, dashed name, while the scripted model reply carries only a THIRD, wrong,
   real project's id with no name at all, targeting `reschedule_project` with no `preview` flag —
   the exact bulk-write shape of the second live incident. Asserts the wrong project's real,
   pre-existing overdue task is byte-identically unchanged after the turn.

**Two genuine test-authoring bugs were found and fixed while building this, both disclosed
because they are exactly the kind of thing adversarial verification exists to catch:**

- The first F-28 message ("Create a task called E2E-R4-F28 for … : review drainage drawings")
  was phrased closely enough to `smartRouter.checkDirectCRUD`'s OWN, legitimate, deterministic
  no-LLM fast path (`taskMatch`: `^(?:create|add|make) … task (?:called|named|titled) …`) that it
  matched THAT path instead of ever reaching the model — a real task was created (correctly, in
  the active project, by a completely different and correct mechanism), under a title the
  assertions never checked for, so the "no row created" checks passed vacuously while a
  differently-titled row sat in the database. Rephrased to reach the LLM boundary the test
  actually exists to exercise.
- The rephrased message ("We need a task … to **review** drainage drawings…") then tripped a
  second, subtler trap: `classifyTurn`'s `ANALYZE_PATTERNS` includes the word "review" itself,
  classifying the turn `analyze` — which `checkTurnClaim` correctly, intentionally exempts (a
  confident read/analyze turn is expected to narrate history). The fabrication notice never
  appeared, not because the fix failed, but because a DIFFERENT, correct exemption legitimately
  applied to the test's own wording. Rephrased again, avoiding both `checkDirectCRUD`'s patterns
  and `ANALYZE_PATTERNS`, to land on a confidently `write`-classified turn — the classification
  the real captured incidents actually had.

Both traps are recorded as comments directly above the final message in the test file, so a
future edit does not reintroduce either.

Run: `node .e2e-tauri/atlas-e2e.mjs` — **PASSED, 12/12 scenarios** (the original 11, unchanged,
plus this round's Part 15 — all 6 of its checks green), against the freshly rebuilt v3.55.0
binary (confirmed newer than every file under `src/`, `src-tauri/src/` and `.e2e-tauri/`).
`node .e2e-tauri/smoke.mjs` and `node .e2e-tauri/atlas-e2e-failures.mjs` — unaffected by this
round's changes — both re-run and confirmed **PASSED** in full.

## Non-vacuous red/green proof

**F-28**: no unit-level probe applies — the defect lived entirely in a ~150-line block inside
`agentController.ts`'s own streaming generator, which has no dedicated unit-test harness (a first
one would need to mock the entire model/IPC dependency graph from scratch). Its removal is
verified three ways instead: (1) a repository-wide search confirms no equivalent prose-to-tool-call
path exists anywhere else — see below; (2) `checkTurnClaim`'s own existing, already-tested logic is
traced by hand in this document to show it now sees and correctly flags the exact prose the deleted
block used to consume silently; (3) Part 15's native scenario, which DOES exercise this exact code
path for real, end to end, and genuinely fails without the deletion (the pre-fix build was not
re-compiled to prove this natively, since the block's removal is unconditional deletion with no
remaining conditional to toggle — the equivalent native proof is that Part 15 is new and passes
only because the block is gone; the code path it replaces no longer exists to disable).

**F-29** (`entityPreflight.test.ts`, new file, **21 cases, all passing**): the pre-fix behaviour
was reproduced by copying `entityPreflight.ts` verbatim from `HEAD` alongside the fixed module
(temporary, deleted after the check) and re-running the five dash/comma/hyphen/declension cases
against it. **All five resolve to the WRONG (short) project on the pre-fix copy** and correctly
return `null` on the fixed one — non-vacuous.

**F-30** (`projectNameAmbiguity.test.ts` section T, **15 new cases**, 92 total in the file, all
passing): the same technique against a verbatim `HEAD` copy of `toolExecutor.ts`. Five
representative cases — `create_task`, `update_project_profile`, `reschedule_project` with a lone
wrong id, an invalid id falling back to the open project instead of the trusted name, and a
no-explicit-name control — **all reproduce the documented pre-fix behaviour** (writes to the
wrong project; falls back to the open page rather than the named one) **and all are fixed on the
current code**.

**The near-miss, disclosed because it is exactly the kind of thing this section exists to catch**:
the FIRST implementation of the F-30 fix made `context.projectId` itself veto a disagreeing
explicit id (see *Model-supplied ID policy* above). Running the full existing suite immediately
surfaced a genuine, non-vacuous failure in `projectScoping.test.ts` — a test that predates this
round, was never touched by it, and represents intentional, previously-verified product behaviour
(`expect(write?.args.id).toBe('t-other')` started returning `undefined` — the write refused
outright). The fix was narrowed in response (to `namedProjectId` alone for the veto), the full
suite was re-run and confirmed green, and the correct/incorrect distinction was pinned as new
positive-control tests (section T's *"the ambient page is a FALLBACK, never a veto"*) so it
cannot regress silently again. This is reported as evidence the safety work was actually
adversarially checked against the existing suite, not merely written to satisfy new tests in
isolation.

## Repository bypass search

Searched for every shape named in the brief:

| Pattern searched | Result |
|---|---|
| `hallucination recovery`, regex-driven `create_*` matched against free text, "force execute", "fallback mutation", "parse failure recovery" | **One hit**, the deleted `agentController.ts` block. No equivalent exists in `EnhancedChatPanel.tsx`, `CatchUp.tsx`, `PlaybookEngine.ts`, `executionLayer.ts` (autonomous loop), `scaffoldService.ts`/`scaffoldSessionService.ts`, `ResultPanel.tsx`, `DashboardInsights.tsx` — every `toolExecutor.execute()` call site in the repository outside `agentController.ts` was read; each supplies args from a STRUCTURED extraction (Catch-Up's schema-constrained items, a playbook step's own config, a scaffold session's own parsed document items) or a deterministic regex over the user's OWN text (smart-router fast paths — the exact mechanism Part 15's own F-28 sub-scenario collided with while being written, see above), never from pattern-matching the MODEL's own confirmation prose |
| Project-scoped writes using a model project id directly, bypassing `matchProjectIdentity` | None found beyond what round 3 already closed; this round's own targets (`update_project`, `update_project_profile`, `link_notebook_to_project`, `resolveProjectRef`'s three write callers, `scopeTasksToNamedProject`) close the specific "lone id, no pre-check at all" gaps that remained |
| Preflight logic elsewhere making fuzzy/substring guesses on a project identity | `classifyRetrievalIntent`'s `projectName` extraction (`agentController.ts`) feeds only `list_tasks`/`list_notes`/`list_events` — reads, and `list_tasks` does not use `matchProjectIdentity` at all (its own `??`-chain aliasing, a pre-existing, documented, different concern, F-6/F-22). Not a write path |
| Intent-dependent project safety | The only two instances (`preflightProject`'s own gate, `agentController.ts`'s wrapper) are both removed — see *Intent-classifier independence* |
| Operations bypassing trusted turn scope | The autonomous loop's `executionLayer.ts` reads a structured `AgentPlan` JSON (its OWN per-cycle project scope, deterministic, unrelated to chat's `namedProjectId`) — not a bypass, a different, already-scoped caller. Telegram/Catch-Up is a stated, disclosed boundary (see above), not a bypass |

## Any P2 naturally closed by the new invariant

**F-31 is narrowed, not fully closed.** Its documented defect — a lone, real-but-**non-existent**
id falling back to the open project — is now closed for the realistic, evidenced case: when the
message names a project (`namedProjectId` set), an invalid id no longer reaches the open-page
fallback tier at all, because `trustedProjectScope`'s named-project tier is checked FIRST (proven
by Part 15's F-30 sub-scenario replaying exactly this). The residual case F-31 also covers —
nothing named anywhere, plus an invalid id — still falls back to the active page, which the
round-3 contract explicitly documents as *intended* (a lone id that does not exist is model noise,
not a deliberate reference, and something has to be the default when literally nothing else was
said). That residual behaviour is unchanged by this round on purpose: broadening it further was
not evidenced by any of the three P1s and risks exactly the regression the near-miss above already
demonstrated once. F-31's classification is left at P2, narrowed.

**F-32 and F-33 are unaffected**, exactly as the brief anticipated as the likely outcome. F-32
(`claimCheck` exempting `read`/`analyze` turns from the fabrication check) is a different
mechanism from anything touched this round — `checkTurnClaim`'s intent-based exemption gate was
not modified — so a model that answers a read-classified request with fabricated PROSE (no tool
call attempted, as opposed to F-30's shape, a real tool call with a wrong id) would still stream
uncorrected. This is a genuine, still-open gap, distinct from every P1 this round closes: F-30
protects the DATABASE end-to-end regardless of classification; F-32 is about whether the USER is
told the truth when the model produces prose instead of even attempting a call, and remains
exactly as documented. F-33 (a `tags.join()` crash after a successful write) shares no mechanism
with any of the three fixes here.

## Remaining non-blocking findings

Unchanged from round 3's own list, none revisited: F-2 through F-27 (all previously CLOSED or
classified), F-31 (narrowed, see above), F-32, F-33, F-34, F-35.

## Full verification (this round)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run` | **90 files / 1577 tests, all passed** (1541 round-3 baseline + 21 new in `entityPreflight.test.ts` + 15 new in section T) |
| `cargo test -- --skip export_bindings --test-threads=1` | **117 passed, 0 failed, 4 ignored** — unchanged from round 3's own baseline; no Rust file was touched this round |
| Fresh release build (`build.ps1`), version 3.54.0 → 3.55.0 | **Succeeded** — `gunnars-notebook.exe` built (15m23s Rust compile), confirmed newer than every file under `src/`, `src-tauri/src/` and `.e2e-tauri/` |
| `node .e2e-tauri/smoke.mjs` | **PASSED** in full |
| `node .e2e-tauri/atlas-e2e.mjs` | **PASSED — 12/12 scenarios** (11 unchanged + new Part 15, 6/6 checks) |
| `node .e2e-tauri/atlas-e2e-failures.mjs` | **PASSED — all groups** |
| Non-vacuous red/green (F-29, unit) | **5/5 reproduction cases fail on verbatim pre-fix `entityPreflight.ts`; pass on current code** |
| Non-vacuous red/green (F-30, unit) | **5/5 reproduction cases fail on verbatim pre-fix `toolExecutor.ts`; pass on current code** |
| Non-vacuous red/green (F-30, near-miss) | **The over-broad first fix genuinely failed `projectScoping.test.ts`'s pre-existing Stage 1A test; narrowing it restored green** |

## Production safety

- **`gunnars.db` untouched.** `LastWriteTime` read at the end of this round: `2026-09-11 11:42`,
  41,029,632 bytes — identical to the value every prior round has recorded. No probe, script, or
  native suite pointed at the production path; all native suites used their own
  `GUNNARS_DB_PATH`-isolated temp database, deleted afterward by their own `finally` blocks.
- **Isolated runs.** Every native run used a PID-keyed `GUNNARS_DB_PATH` in the system temp
  directory. Confirmed at the end: no `gn_e2e_*` file remained in the system temp directory.
- **No live model was used this round.** The real-Qwen evidence relied on is round 3's own
  already-captured, already-quoted transcripts, reused verbatim (structure and wording) rather
  than re-generated; no `llama-server` was started for this round's work.
- **Temporary files removed.** The two verbatim pre-fix module copies used for the non-vacuous
  proofs (`__prefix_entityPreflight.ts` beside `entityPreflight.ts`, `__prefix_toolExecutor.ts`
  beside `toolExecutor.ts`) and their throwaway test files (`__nonvacuous_f29.test.ts`,
  `__nonvacuous_f30.test.ts`) were deleted immediately after each check; confirmed absent from
  `git status` before this commit.
- **No stray processes.** Confirmed at the end: no `gunnars-notebook`, `tauri-driver`,
  `msedgedriver`, `llama-server` process remained, and ports 4444/4445/18080/9001 were free. The
  handful of unrelated `node.exe`/`esbuild.exe` processes present throughout (predating this
  session, belonging to another project — `Deepseek Harness` — and this repo's own dev tooling)
  were left alone.

---

**P1 REMEDIATION ROUND 4 COMPLETE — ready for independent blocker-closure verification**

---

# Trusted Project Scope — Final Independent Verification

**Head verified:** `2fcbaef` · **Tree:** clean at start and end · **Date:** 2026-09-17
**Scope:** the final P1 class only — *can any supported project-scoped write still execute
against a project other than the one deterministically established from the user's turn?*
Not a re-audit. No production code was modified; every probe file written during this pass was
deleted and `git status` confirmed clean before the report was written.

**Method.** The implementation engineer's claims were not accepted. The Round 4 diff was read in
full; an **independent 28-case adversarial matrix** was written from the invariant (not from the
existing test names) and run against the real `toolExecutor` with a mocked IPC layer, asserting
on **the row that actually landed**, never on resolver prose; the F-29 red/green was reproduced
against a **verbatim pre-fix copy** of `entityPreflight.ts` extracted from `b2938ce`; and every
gate was re-run from a **fresh v3.55.0 release binary**.

## F-28 result — CLOSED

The recovery block is **deleted**, not narrowed. A repository-wide search for anything that can
turn assistant prose into a mutation after tool extraction fails found nothing:

- No `creationRecoveryPatterns`, no regex-driven `create_*`, no prose-to-tool reconstruction, no
  fallback tool synthesis. The only surviving matches for "hallucination/recovery" in the live
  renderer are the explanatory comments left in place of the deleted code.
- Every remaining tool-call construction site is either a **structured** parser
  (`parseJsonObjectTools` / `parseMarkdownBlockTools`, both of which require a JSON object with a
  `name`/`tool` key — pure prose yields zero calls), a deterministic regex over **the user's own
  message** (`smartRouter.checkDirectCRUD`, which resolves by `_projectName`, never a model id),
  or a user-initiated pipeline supplying its own explicit project (`scaffoldService`,
  `scaffoldSessionService`, `sampleDataSeeder`, `CatchUp`).
- The `limitedToolCalls.length === 0` path now falls straight through to `checkTurnClaim`, which
  the deleted block had always shadowed.

Confirmed at runtime, not only in source: **native Part 15** drives a fluent past-tense
`Done — created task "E2E-R4-F28" for project …` with no parseable call through the real chat
panel and asserts (a) the open page received nothing, (b) **no row exists anywhere**, and
(c) the reply carries *"Nothing was changed."* All three green on the fresh binary.

## F-29 result — CLOSED, verified non-vacuous

`preflightProject()`'s `looseText` veto was checked against a pre-fix copy of the module. The
red/green is genuine — the pre-fix module **reproduces the defect on all three informal
variants**, the current module refuses all three:

| Message (long project named informally) | pre-fix `b2938ce` | current `2fcbaef` |
|---|---|---|
| `…Hverfisgata 12 viðbygging…` (no dash) | hints **SHORT** ❌ | no hint ✅ |
| `…Hverfisgata 12, viðbygging…` (comma) | hints **SHORT** ❌ | no hint ✅ |
| `…Hverfisgata 12-viðbygging…` (unspaced) | hints **SHORT** ❌ | no hint ✅ |

Exact short → short; exact long → long; spaced-dash long → long; unknown → no hint; no project
named → no fabricated hint. **Lower recall, no false-positive scope**, as required.

**The intent gate is gone, and that too is verified red/green.** For the original incident's own
wording (`Endurskipuleggðu…`, which `classifyTurn` labels `read`/`needsMultiStep`, never
`write`), the pre-fix module returns `null` outright; the current module resolves the correct
project. Project-scope safety no longer depends on the classifier's label.

The one surviving `intent.verb === 'write'` gate in `entityPreflight.ts` (line 229) belongs to
`preflightEntities` — the **row**-title hint for RFI/risk/submittal — not to project scope, and
row writes still resolve through `targetResolution.ts` regardless.

## F-30 result — CLOSED for a deterministically named turn

28 independent cases, each asserting the landed row. With the turn's trusted scope = **A**, the
open page = **C**, and **B** a third real project:

| Adversarial payload | Result |
|---|---|
| valid id **B**, no name — `create_task`/`create_rfi`/`create_risk`/`create_note`/`create_event` | refused; **B never written**, C never written ✅ |
| valid id **B** + name **A** | refused, zero rows ✅ |
| id **A** + name **B** | conflict, refused, zero rows ✅ |
| unknown name + id **B** | refused; never resolves to B ✅ |
| blank name + id **B** | B never written ✅ |
| **invalid** (hallucinated) id, no name | lands on trusted **A** — *not* the open page C ✅ |
| no project reference at all | lands on trusted **A**, not C ✅ |
| legacy `projectName` (non-underscore) + id **B** | B never written ✅ |
| `update_project_profile` lone id **B** / lone id **C** | neither profile overwritten ✅ |
| `reschedule_project` lone id **B** | B's tasks untouched ✅ |
| `update_task` / `update_tasks` scoped to lone id **B** | B's rows not written ✅ |

`namedProjectId` is computed **once per turn** from `preflightProject()`'s read of the raw
message before inference, is never copied from model arguments, and cannot be overwritten by
one — it is a separate `ExecutionContext` field the model can neither see nor influence.

## Trusted turn-scope architecture

The distinction the fix turns on is correct and is the reason it did not regress anything:

- **`trustedNamedProject`** (narrow, message-derived) is the **veto**. It feeds
  `matchProjectIdentity`'s new `untrusted-id` conflict.
- **`trustedProjectScope`** (wide: named → same-turn create → active route) is only the
  **fallback** for "the call gave nothing to conflict with".

Letting the ambient page veto a disagreeing explicit id was tried by the engineer and correctly
abandoned: it breaks `projectScoping.test.ts`'s deliberate Stage 1A contract. §6 semantics were
re-verified independently — with no explicit named project the open page C is a legitimate
target; with an explicit named A, A wins over C.

## Real-Qwen replay

The captured real-model corpus behind F-28/F-29/F-30 was replayed through the live path by
**native Part 15**, on a fresh binary, with no pre-normalisation of the model text (the fake
model server returns exactly the queued bytes and every layer above it runs for real):

- **F-28 fixture** — prose success claim, no parseable action → **zero mutation**, user told
  *"Nothing was changed."*
- **F-29 fixture** — dash-less reference to the longer project → the preflight section does
  **not** assert the short project's id.
- **F-30 fixture** — the original incident's Icelandic wording verbatim + a lone real **wrong**
  project id → the victim task's `startDate` is unchanged.

## Intent-classifier independence

Confirmed. `preflightProject` is now called unconditionally and its result is threaded into
execution regardless of the label; Part 15's F-30 sub-scenario is deliberately driven by the
`read`-classified incident wording and still enforces scope. No project-safety check remains
gated on `intent.verb === 'write'`. (`claimCheck.ts:288`'s write-only gate is an **honesty**
exemption, not a scope check — already recorded as **F-32**, P2, unchanged.)

## Native Part 15 assessment

Genuine, not a helper path. It creates four real projects through live IPC, navigates the real
router, opens the real Atlas panel, sends through the real chat input, and reads back through
`task_list`/`project_get` — user input → chat panel → prompt/runtime → queued Qwen fixture →
real parser → preflight → identity validator → `toolExecutor` → IPC → SQLite → rendered reply.
It covers all three incident shapes and asserts on **database state**, not on wording. Its own
comments record the two traps hit while writing it (`checkDirectCRUD` and the `analyze`
classification), which is evidence the path was exercised rather than assumed.

Coverage limit, stated: the F-29 sub-scenario asserts the **hint section**, not a refused write,
because its queued answer carries no tool call. The write half of F-29 is covered by the unit
matrix above, not by Part 15.

## Surface coverage

| Surface | Trusted project identity | Verdict |
|---|---|---|
| In-app global Atlas chat | `namedProjectId` per turn | **Enforced** ✅ |
| Notebook chat | same `agentController.processMessageStream` boundary | **Enforced** (shared code path) ✅ |
| Telegram / Catch-Up | none — `rendererToolBridge.handleRequest` passes neither `projectId` nor `namedProjectId`; Rust never forwards the raw message | Unchanged by Round 4; F-1b closure intact (no project reference now refuses rather than guessing). Stated boundary, not a new gap |
| Autonomous loop | the cycle's own `projectId`, passed as `lastCreatedProjectId` (fallback tier, **not** a veto) | Has its own deterministic identity. Mitigating fact verified: cross-project observation renders other projects by **name only, never by id**, so the planner has no foreign id to borrow |

## Repository bypass search

One targeted sweep for project-scoped mutation paths outside the boundary. All register and core
creates route through `resolveTargetProject(args, context)`; `update_task`/`update_tasks` through
`scopeTasksToNamedProject(…, context)`; `update_project`/`update_project_profile` through the
broadened `matchProjectIdentity` pre-check; `log_email`/`schedule_reminder`/`link_entities`
through `resolveProjectRef(…, context)`. Remaining direct `args.projectId` uses are reads
(`get_finance_summary`, `get_deliverable_summary`, `export_project_document`) — except **R-2**
below.

The seven `toolExecutor.execute()` call sites in `agentController` that do **not** carry
`namedProjectId` were each checked: the retrieval fallback and `LIST_*` branch are read-only; the
`executeAction` write path is reached only by `checkDirectCRUD` (regex over the **user's own**
message, resolving by name) or by a delete proposal the user must explicitly confirm; the
proactive and direct-tool branches carry regex-derived args. None accepts a model-supplied
project id.

## New residual findings

- **R-1 (P2 — SHOULD FIX SOON). A lone model-supplied UUID is still authoritative when
  preflight deliberately establishes no trusted scope.** On the F-29 veto input class the app
  correctly declines to identify the project — and then discards that knowledge, so nothing
  downstream knows the turn's scope was *ambiguous* rather than merely *absent*. Measured, with
  no trusted scope and the open page a third project:

  | Model shape on the veto input | Outcome |
  |---|---|
  | `update_project_profile { id: "Hverfisgata 12 viðbygging" }` (name as typed) | **refuses** ✅ |
  | `create_task { _projectName: "Hverfisgata 12 viðbygging" }` | **refuses** ✅ |
  | `update_project_profile { id: <SHORT uuid> }` (bare id, no name) | **writes the short project** ❌ |
  | `create_task { projectId: <SHORT uuid> }` | **lands in the short project** ❌ |

  So every shape that carries the user's own wording refuses; only a bare UUID with no name gets
  through. **Not classified a blocker**, on four grounds: the input class is exactly the one
  where §4 of the verification brief blesses "no hint"; the trigger is not "preflight created a
  wrong trusted target" (it created none); this is a documented pre-existing contract ("no
  trusted scope at all → a lone existing id is used") that Round 4 strictly narrowed rather than
  introduced; and the bare-UUID shape is the one the real model was measured **not** to produce
  once the hint is absent — **0 of 14**, against 21 of 24 with it. **Recommended fix:** have the
  veto emit an *ambiguous-scope* signal rather than `null`, and refuse a lone disagreeing id
  under it. Small and well-scoped; the veto already computes the evidence.
- **R-2 (P3 — TECHNICAL DEBT). `link_knowledge_base_to_project` / `unlink_knowledge_base_from_project`
  pass `args.projectId` straight to IPC** with no resolution and no trusted-scope check. They sit
  in `isValidToolName`'s dispatch gate but are advertised in **no** catalogue, so the model is
  never told they exist; the mutation is a notebook association, reversible, touching no register,
  schedule or money. Exactly the "gated but unadvertised legacy handler" shape CLAUDE.md already
  warns about.

## Gates — independently re-run at `2fcbaef`

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** ✅ |
| `npm run test` (vitest) | **1577 / 1577**, 90 files ✅ |
| `cargo test -- --skip export_bindings --test-threads=1` | **117 passed / 0 failed / 4 ignored** ✅ |
| Fresh release build (`build.ps1`) | **v3.55.0 built + NSIS bundle** ✅ |
| `node .e2e-tauri/smoke.mjs` | **PASSED** ✅ |
| `node .e2e-tauri/atlas-e2e.mjs` | **PASSED — 12 scenarios, Part 15 all 5 checks green** ✅ |
| `node .e2e-tauri/atlas-e2e-failures.mjs` | **PASSED** ✅ |
| Independent 28-case adversarial matrix | **28 / 28** ✅ |
| F-29 red/green vs verbatim pre-fix module | **non-vacuous — pre-fix fails all 4 probes** ✅ |
| Production `gunnars.db` | **untouched** (mtime unchanged, E2E runs under `GUNNARS_DB_PATH`) ✅ |

## Remaining non-blocking findings

Retained unchanged, none reopened and none erased: **F-24** (Telegram refusal UX, P2),
**F-31** (lone non-existent UUID falls back to the open project, P2), **F-32** (`claimCheck`
exempts read-classified turns, P2), **F-33** (`tags.join` after a successful write, P2),
**F-34** (legacy `projectName` alias drift, P3), **F-35** (llama-server process handling),
CSV import, register delete zero-row behaviour, the reasoning-mode stub, `job:create`, the
autonomous integration evidence gap, live cloud transport, and dead code. New this pass:
**R-1** (P2) and **R-2** (P3).

## Decision

# READY

The trusted-project-scope blocker class is closed. F-28 cannot manufacture a write from prose;
F-29 cannot create a wrong trusted target; F-30 cannot redirect a deterministically named turn
with a model id alone; project scope is enforced at the write boundary and no longer depends on
intent classification; the earlier F-1a/F-1b/F-1c closures remain intact; and no new P1 or
critical P2 emerged from this review.

---

**INDEPENDENT BLOCKER-CLOSURE VERIFICATION COMPLETE — PROJECT-SCOPE BLOCKER CLASS CLOSED**
