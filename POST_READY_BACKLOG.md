# Post-READY Backlog

> Baseline: `atlas-verified-ready-2026-09-17` (commit `8a8f08f`). Verdict: **READY** — see
> `FINAL_READINESS_AUDIT.md`. This file tracks everything the audit left open. None of it is a
> production blocker; all of it is known and documented. Do not fix these directly on
> `audit/stage1-critical-invariants` — that branch is now historical evidence. Work from
> `feature/atlas-evolution` or a dedicated fix branch cut from the tag.
>
> Finding ids (`F-n`, `R-n`) are the audit's own — cross-reference `FINAL_READINESS_AUDIT.md` for
> full detail, repro steps and verification notes before fixing any of these. Do not re-litigate
> the audit; if a description here looks wrong, the audit file is authoritative, not this index.

## Priority order

Per the audit's own closing direction: prioritize by (1) data-integrity risk, (2)
wrong-user-belief risk, (3) autonomous amplification risk, (4) frequency/reachability. The
HIGH PRIORITY item below is first because it is the direct, named continuation of the safety
work this audit just closed — everything else is independent.

---

## HIGH PRIORITY P2

### R-1 — Ambiguous project scope collapses to "no scope" — CLOSED (Delivery 1, `feature/atlas-evolution`)

**Closed.** `preflightProject()` now returns the full `ProjectScopeState` (`trusted | ambiguous |
explicit_unresolved | none`), never a collapsing `null`, and `matchProjectIdentity()` in
`toolExecutor.ts` refuses unconditionally — before even looking at the call's own id/name — when
scope is `ambiguous`/`explicit_unresolved`. Non-vacuous: 11 new regression tests
(`projectNameAmbiguity.test.ts` section "U") were run against the pre-fix code first and all 11
failed for the predicted reason (a lone model-supplied id was wrongly trusted); all 11 pass
post-fix. Full detail: `ATLAS_EVOLUTION_PLAN.md`, "Delivery 1 — Results".

Original finding, retained for the record:

`preflightProject()` now correctly refuses to hint when an explicit project reference is
informal/ambiguous (the F-29 fix) — but the refusal is indistinguishable downstream from "the
user never mentioned a project at all." A lone model-supplied UUID with no accompanying name
still lands on whatever that bare id resolves to, because nothing downstream knows the turn's
scope was *ambiguous* rather than *absent*.

Measured: every model shape that carries the user's own wording (a name, however informal)
already refuses correctly. Only a bare UUID with no name gets through — and the real model was
measured to produce that shape 0/14 times once the informal hint is removed (vs. 21/24 when the
hint was present), so this is a narrow, low-frequency residual, not a live incident repeat.

**Not a blocker** because: this is the exact input class the verification brief already blesses
as "no hint should be given"; the defect is a pre-existing, documented contract ("no trusted
scope at all → a lone existing id is used") that round 4 narrowed rather than introduced; and no
real-model answer has produced the dangerous shape once the informal hint is gone.

**Direction, not a prescription — decide during implementation:** have the veto emit a distinct
signal (e.g. `explicit_unresolved` / `ambiguous`, not `null`) and have the write path refuse a
lone disagreeing id under that signal exactly as it already refuses when a name is present. See
"PRODUCT DIRECTION" section of the evolution plan for the conceptual `TurnProjectScope` shape.
Requires a regression test that fails against the current `null`-collapsing behavior before the
fix, per Rule 10 (no vacuous safety tests).

**Where:** `src/renderer/lib/atlasRuntime/entityPreflight.ts` (`preflightProject`), consumed via
`ExecutionContext.namedProjectId` in `toolExecutor.ts`.

---

## NORMAL P2

### F-2 — Register deletes report success with no existence check
`delete_rfi` / `delete_risk` / `delete_submittal` / `delete_change_order` return `wasApplied:
true` regardless of whether a row existed to delete, which disarms `claimCheck`. Confirmation-gated
by default and loop-unreachable; the failure mode is "claims to have deleted nothing" rather than
unintended destruction.

### F-3 — `job:create` is a second, unguarded executor
`execute_crud_action` (Catch-Up's background-job path, reachable for content >50 KB) has no
trust/sandbox gate, no duplicate guard, no `wasApplied`, uses a UUID with no existence check, and
writes a failed name-lookup's raw string as `project_id` — orphaning rows. Bounded to one
user-initiated path but is a real second implementation of write-safety rules that live everywhere
else in one place. See also R-2's "unadvertised legacy handler" shape — this is the same class.

### F-4 — Notebook chat "reasoning mode" toggle is wired to a stub
`executeWithReasoningLoop` returns a hardcoded placeholder string, rendered as an Atlas message,
for every message sent with the toggle on. Broken feature in the product's namesake surface; no
safety impact (nothing written, nothing falsely claimed).

### F-5 — Decryption sentinel leaks into Settings UI
`credentialsNeedReentry` and the decryption-failure sentinel are never surfaced distinctly;
Settings shows the raw sentinel in a password field instead of a "re-enter your key" prompt.

### F-15 — Local-mode provider errors collapse to one generic message
`streamError` is computed but never read on the local path, so every local failure shows the same
generic text instead of the classified cause `cloudErrors.ts` already provides for cloud.

### F-20 — CSV import silently mis-files on an unresolved/ambiguous project cell
`RfiLog.tsx` / `Tasks.tsx` CSV import: an unknown project cell falls back to the page default
(`projects[0]` on Tasks) while the preview shows the typed name; an ambiguous cell can land in an
unrelated project. Human-initiated and previewed (not an agent silently overwriting records), but
the actual landed row disagrees with what the preview showed.

### F-21 — Telegram's Rust action-block validator silently drops most tools
The validator allows only 21 core tools and requires `id` for every update/delete — so
name-addressed updates, `reschedule_project`, and every register tool are silently dropped, with
the reply showing the model's prose and no notice that nothing happened. Directly contradicts
CLAUDE.md's "Telegram gets every tool through the bridge." No mutation results, but the site
surface is where a PM is most likely to believe an action landed.

### F-24 — Telegram Catch-Up hides refusals
When every extracted item is refused, the reply is "No actionable items were found in the text,"
with `AnalyzeResponse.errors` never shown. `CATCHUP_SYSTEM_PROMPT` lists no projects, so after the
F-1b fix a site Catch-Up in a multi-project workspace silently produces nothing unless the text
names a project. Safe (refuses, no wrong mutation), but the F-1b fix made this silent outcome
common where it used to be rare.

### F-31 — A lone non-existent UUID falls back to the open project (narrowed, not closed)
Closed for the case where the message names a project (`namedProjectId` set — an invalid id no
longer reaches the open page). Still open when no project is named at all: a fabricated/stale
project UUID with nothing to conflict against silently resolves to whichever project the user has
open, including a full `reschedule_project` of it. Fabricated UUIDs appeared in 2 real model
answers' prose, never yet in a parsed lone-id call — recommended fix is the same shape as R-1:
refuse, don't fall back.

### F-32 — `claimCheck` exempts `read`/`analyze`-classified turns
The original incident's own request classified as `read`, so a fabricated "Done — rescheduled
project … to start 2026-10-05" streamed with no correction even though `claimCheck` exists
precisely to catch this. Fix direction already named in the audit: add *endurskipuleggja* (and
equivalents) to `WRITE_PATTERNS` so the intent classifier stops mislabeling reschedule requests as
reads. Interacts with R-1/F-31 — same review pass is efficient.

### F-33 — A successful write can report itself as a failure
`buildNaturalConfirmation` (`agentController.ts:2980`) runs `parameters.tags.join()` *after* the
write, inside the same `try`. A model sending `tags` as a string (observed in real model output)
gets "Couldn't complete create_task — n.tags.join is not a function" while the row **was**
created. Inverse of the usual bug class here (a failure claimed as success) — this is a success
reported as a failure, which still corrodes trust in Atlas's own confirmations.

---

## P3 / TECHNICAL DEBT

- **F-6** — `log_email` / `schedule_reminder` / `link_entities` / `list_reminders` / `list_links`
  use bare `resolveProjectRef` and never consult the active project; `log_email` from a project
  page can create an unscoped row. Contradicts CLAUDE.md's "put it on the project record."
- **F-7** — Cross-project memory visibility: `loadRelevantMemories()` lists unfiltered across the
  whole portfolio, applying only a score boost rather than a hard project filter.
- **F-8** — `AiAuditEntityType` mislabels RFI/CO rows as `'note'`; Undo for those visibly fails.
- **F-9** — `autopilotService` runs live every 5 minutes doing 3 read-only IPC calls into an array
  nothing reads. Not dead code — it *executes* — but negligible cost and no writes.
- **F-10** — `USE_CREATED_PROJECT` sentinel falls back to "most recently created project"
  (`toolExecutor.ts:684`); currently unreachable (nothing emits that literal) but a latent trap if
  something starts emitting it.
- **F-11** — `PROJECT_OWNED_TABLES` is hand-maintained and silently skips unknown tables. Correct
  today (verified 38/41) but convention-enforced rather than derived, unlike `backup.rs`.
- **F-12** — `processRequest`/`checkNavigationIntent` family is dead code, guarded by tests that
  protect a dead implementation. Chat-driven navigation does not currently work.
- **F-16** — `cost_estimate_update` issues 9 unwrapped `UPDATE`s. Not Atlas-reachable (manual UI
  only).
- **F-17** — A TTF-abandoned local request is never cancelled and holds llama-server's slot.
  Cannot reach a mutation; a resource/availability concern only.
- **F-19** — `create_project` still accepts `name: ''`; cosmetic now that a blank-named project no
  longer captures anything (excluded from the candidate pool per the F-1a fix).
- **F-22** — `list_tasks` with an ambiguous project name returns "No tasks found" rather than
  asking which project. Read-only; misleading, not mutating.
- **F-26** — ZeroClaw direct REST routes resolve project names with `WHERE LOWER(name)=LOWER(?)
  LIMIT 1` — picks arbitrarily between duplicate names, and SQLite `LOWER` folds ASCII only
  (fails closed on Icelandic case, i.e. refuses rather than mis-resolving). Requires exact
  duplicate names to trigger; the renderer already refuses that case elsewhere.
- **F-34** — Legacy `projectName` alias drift: some tools honor it next to an id, some ignore it
  (the id always wins in those), and a non-UUID junk id next to a valid name is dropped silently
  in `update_project`/`update_project_profile`. Not advertised in any prompt; 0 of 74 real model
  answers used it.
- **F-35** — `ensure_llama_server_started()` runs `taskkill /F /IM llama-server.exe` at app start,
  killing every llama-server process on the machine, not just the one this app owns (observed
  killing an independent test server, and would kill LM Studio's).
- **R-2** — `link_knowledge_base_to_project` / `unlink_knowledge_base_from_project` pass
  `args.projectId` straight to IPC with no resolution and no trusted-scope check. Gated in
  `isValidToolName` but advertised in no catalogue, so unreachable by the model today. Reversible,
  touches no register/schedule/money. Same "gated but unadvertised legacy handler" shape as the
  deliverable/finance handlers CLAUDE.md already documents — fix by either wiring trusted scope
  through it or deleting it if nothing needs it.
- Duplicate project-name behavior on legacy/ZeroClaw routes (see F-26).
- Reasoning-mode UI wired to a stub (see F-4).
- Dead/unreachable architecture generally — sweep for the next `agentPool`-shaped island the way
  CLAUDE.md's v3.43.0/v3.36.1 sections did, on a regular cadence rather than only when reported.

## TEST / TOOLING DEBT

- **F-13** — Atlas E2E project-scoping scenarios did not originally supply `_projectName` — the
  corpus gap that let F-1 through. Closed alongside F-1's fix; keep new scenarios honest about
  supplying (or deliberately omitting) it.
- **F-14** — The autonomous loop has no integration/runtime evidence at any level beyond unit
  tests, despite being on-by-default since v3.38.0. Mitigated by the approval gate on register
  creates and the absence of delete verbs in the whitelist, but it remains the least-evidenced
  live path in the app. **This is the same gap Phase 15 of the evolution plan calls out for
  Missions/Routines — closing it once, generically, benefits both.**
- Live cloud-provider transport smoke test gap (no test exercises a real OpenRouter/Gemini network
  call end-to-end; everything is mocked at the transport boundary).
- `job:create` sandbox review (see F-3) — needs a decision on whether to fix in place or retire the
  path in favor of routing Catch-Up's large-content case through the one real executor.

## PRODUCT DECISIONS (not defects — need a call, not a fix)

- Whether `log_email`/`schedule_reminder`/`link_entities` should default-scope to the active
  project (F-6) or whether unscoped-by-default is intentional for a cross-project inbox.
- Whether `link_knowledge_base_to_project`/`unlink_...` (R-2) should be wired into trusted scope
  and advertised, or removed as unreachable dead capability.
- Whether CSV import (F-20) should refuse an ambiguous row outright (matching the chat-write
  refusal contract) rather than falling back to a default project.

---

## Explicitly NOT in this backlog

Anything the audit closed (F-1a/F-1b/F-1c, F-18, F-23, F-25, F-27, F-28, F-29, F-30) is done —
see `FINAL_READINESS_AUDIT.md` if you need the closure evidence, but do not reopen or re-verify it
as part of ordinary feature work. This backlog is deliberately only the residue.
