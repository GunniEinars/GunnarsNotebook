# FINAL_READINESS_AUDIT

**Repository:** Gunnars Notebook — v3.53.0
**Branch:** `audit/stage1-critical-invariants`
**Head audited:** `f419305` (original pass); **re-audited at `d6452c6`** for P1 closure
(both confirmed; working tree clean at start and end of each pass)
**Auditor role:** independent examiner, final production-readiness pass
**Date:** 2026-09-16
**Prior work reviewed:** `SYSTEM_DEEP_DIVE_PLAN.md` — pass 1 reconnaissance, pass 2
adversarial, Stage 1, Stage 2A–2G in full; §20 (the P1 remediation) for the closure pass.

---

## Executive verdict

# NOT READY

*Updated after the P1 closure verification of `d6452c6` — see the next section.*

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
| **F-1a** | **Shared project matcher accepts reverse containment** (`needle.includes(hay)`): a punctuation/wording variant of a longer project's name resolves uniquely to the shorter project. Reaches `update_task`, `create_*`, `reschedule_project` and `projectId`-as-name; proven in the real chat panel. Also resolves every unmatched name to a blank-named project if one exists | **P1** | **BLOCKER** | Realistic supported path to wrong-project mutation reported as success |
| **F-1b** | **Telegram / Catch-Up endpoint injects the alphabetically-first project** into `args.projectId` whenever it is empty (`api_server.rs:699/724`, `:1039`); the renderer trusts it as explicit. No-project creates, `_projectName` creates and Catch-Up extractions land in an arbitrary project; proven through the real HTTP endpoint | **P1** | **BLOCKER** | Live surface bypasses the fix; fails the brief's mandatory Telegram criteria |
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
| F-18 | Native E2E Part 11 cannot fail on the pre-fix code: its creation order lists the exact-name project first, so first-match resolution passes both assertions. Covers neither dash variants nor the Telegram endpoint | — | TEST / TOOLING DEBT — **required with F-1a/F-1b** | The runtime evidence for this blocker must be able to fail |
| F-19 | Atlas `create_project` accepts `name: ''`; a blank-named project then captures every unmatched project name (F-1a) | P2 | SHOULD FIX SOON (closed by F-1a's fix if blank names never partially match) | UI dialogs already reject blank names |
| F-20 | CSV import (`RfiLog.tsx`, `Tasks.tsx`): an unknown or ambiguous project cell imports into the page default (`projects[0]` on Tasks) while the preview shows the typed name; the ambiguous case now lands in an unrelated project (previously in one of the two it named); the Tasks empty-cell change is a no-op | P2 | SHOULD FIX SOON | Human-initiated, previewed, creates only — not an agent overwriting records |
| F-21 | Telegram's Rust action-block validator allows only 21 core tools and requires `id` for every update/delete: name-addressed updates, `reschedule_project` and every register tool are silently dropped, and the reply is the model's prose with no notice. Contradicts `CLAUDE.md`'s "Telegram gets every tool through the bridge" | P2 | SHOULD FIX SOON | Functional/honesty gap on the site surface; causes no mutation |
| F-22 | `list_tasks` with an ambiguous project name returns `No tasks found.` rather than asking which project | P3 | TECHNICAL DEBT | Read-only; misleading, not mutating |
| F-23 | `SYSTEM_DEEP_DIVE_PLAN.md` §20 overstates two points: `resolve_entity` is blocked on Telegram by the Rust parser allowlist, not by the (ungated) bridge; and the Tasks.tsx empty-cell fix changes nothing | — | DOCUMENTATION DEBT | Conclusions otherwise hold |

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
   not how frequently a real `qwen3.5:4b` produces them.

---

## Required work before deployment

*Revised after the closure pass. The original item — "fix F-1" — is done for the case it
described. My recommendation for it ("else exactly one substring match") was itself too
loose; the items below replace it.*

1. **F-1a — make project matching one-directional and punctuation-tolerant.** A project
   matcher (not the row matcher, whose reverse direction is a separate question) that:
   compares exact names after normalising case, whitespace **and dash/punctuation
   variants**; accepts a partial only when the **project's name contains the reference**
   and exactly one project does; never accepts "the reference contains the project's name";
   and never partially matches a blank name. Reject blank names in `create_project` /
   `update_project` (F-19). Every site in §20 already calls one function, so this is a
   single change.
2. **F-1b — stop injecting a default project on the Telegram and Catch-Up endpoints.**
   Remove the `default_project_id` injection in `handle_notebook_chat_completions` and the
   `get_or_create_default_project` fallback in `handle_catchup_analysis`, or restrict both to
   "exactly one project exists". Never inject when `_projectName`/`projectName` is present.
   `resolveTargetProject` already refuses cleanly when nothing resolves; let it.
3. **F-18 — make the runtime evidence able to fail.** In Part 11, create the exact-named
   project first so the longer one lists first; add a dash-variant case; and add a Telegram
   case that POSTs to `/v1/notebook/chat/completions` (no project, and a named project) and
   asserts on the SQLite row. Confirm each fails against the current code before the fix.

Everything else in the table above can ship and be scheduled.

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
