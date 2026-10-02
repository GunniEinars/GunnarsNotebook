# ATLAS RUNTIME — STAGE 1 CERTIFICATION
## Request semantics & project-authority closure

**Programme:** Post-v3.79.9 Atlas naturalness / persistence / multimodal architecture programme
**Stage:** B / Stage 1 — request semantics & authority closure (deterministic safety release)
**Baseline:** v3.79.9, commit `8f93b78`
**Release:** v3.79.10 (patch)
**Branch:** `feature/atlas-pm-workflows`
**Companion documents:** `docs/ATLAS_RUNTIME_AS_IS_AUDIT.md`, `docs/ATLAS_RUNTIME_TARGET_PLAN.md`

> This document is a BUILDER report. It is not an independent review and does not
> certify production behaviour beyond the evidence named. Live-provider wording
> is marked NOT VERIFIED; deterministic routing and native UI behaviour are
> verified as stated.

---

## 1. ROOT CAUSES

### RC-1 — Negation/interrogation is lost on the canonical-write path

`classifyTurn` (`src/renderer/lib/atlasRuntime/intent.ts`) computed `verb` and
`writeKind` from the **raw** message. `routeCapability`'s canonical fallback
(`capability.ts`) then trusted `intent.verb`/`intent.writeKind`. The
negation handling that already existed for *document* verbs (`positiveRequestText`)
never reached canonical writes. Consequently:

- `"Actually don't create it yet — just show me what it would say."` →
  `write`/`create` → `create_canonical_records`, and because the message named
  no register the write envelope was **unrestricted** — the application offered
  and authorised the exact write the user forbade.
- `"Why did you mark this as confirmed?"` → `mark` is a write verb and
  `isPastActionQuestion` did not recognise an interrogative *explanation*
  question → `update_canonical_records`.
- `"Analyze these images but don't change anything."` → `change` made it a
  `write`/`update` → `update_canonical_records`.

The failure mode was limited in damage by `resolveWriteTarget` (refuses a
non-existent/ambiguous row) and `wasApplied()`/`checkTurnClaim` (a false success
narrative is corrected) — but the harness **offered and authorised** a write the
user excluded.

### RC-2 — Project-container mutations bypass lifecycle authority

`PROJECT_SCOPED_REGISTERS` (`turnPolicy.ts`) excluded the `project` register, and
`update_project` / `update_project_profile` / `delete_project` called only the
scope-only `checkScopeBlocksWrite`. A Frozen / Closed / unknown-lifecycle project
could still have its name, status or description changed, or be deleted, by
Atlas — the one register the lifecycle system's stated contract did not cover.

### RC-3 — Basline test-fixture bookkeeping

Commit `8f93b78` added `.e2e-tauri/atlas-acceptance-vision-image-type.mjs`
(which drives the NOTEBOOK chat and uses the transient `disabled` start wait) but
did not record it in `TRANSIENT_START_WAIT_BASELINE`, so
`harnessLifecycle.test.ts` failed at the HEAD baseline. Test bookkeeping only.

---

## 2. EXACT ROUTING CHANGES

All changes are in the deterministic runtime; no prompt text grants or removes
authority.

**`src/renderer/lib/atlasRuntime/intent.ts`**

- New `TurnIntent.noWrite: boolean` — the application's verdict that the user's
  own message requests no change.
- New single concept: a write verb is **positive** only when no negation governs
  it. Governed by `writeVerbIsNegated(text, start, end)`, which is
  **clause-scoped** (a negation never crosses `. ; , ! ? — –` or `og/en/síðan/svo/and/but/then`)
  and bilingual:
  - leading negation (`do not / don't / never / without / avoid / not / no`,
    `ekki / aldrei / hvorki / án (þess að)`) with a forget/fail cancellation
    (`don't forget to update` is a request);
  - trailing negation (`birtu þetta ekki`, `breyttu engu`,
    `make no changes`, `create no tasks`).
- `isNoWriteRequest(message)` — true for a negated-only write, a past-action
  question, an advisory/counterfactual question (`Should I…?`, `Would it…?`,
  `What would…?`, `Show me how you would…`, `Which risks should be updated?`,
  `Hvaða áhættur ættu að vera uppfærðar?`, `Ætti ég…?`) or a blanket no-change
  fence (`Do not change anything`, `ekki breyta neinu`).
- `isPastActionQuestion` now also recognises interrogative **explanation**
  questions (`Why did you mark…?`, `What did you change?`, `Af hverju…?`).
- `hasExplicitWriteRequest` / `isReviewOnlyTurn` / `classifyTurn` all read the
  same negation-aware predicate, so `verb`, `writeKind`, `noWrite` and the
  review-turn permission cannot drift.

**`src/renderer/lib/atlasRuntime/capability.ts`**

- `routeCapabilityCore` returns `answer_in_chat` when `intent.noWrite` is true —
  before the durable-noun, publish and canonical fallbacks. This is the point the
  negated canonical write used to reach.

**`src/renderer/lib/atlasRuntime/writeEnvelope.ts`**

- New `WriteAuthorityEnvelope.noWrite`, set from `intent.noWrite` and enforced in
  `checkWriteAuthority` **before every other rule, including `unrestricted`**.
  `inheritEnvelope` resets `noWrite` to `false` (a bare "yes" is a fresh positive
  request and inherits the previous scope, never its fence).

**`src/renderer/lib/atlasRuntime/toolSelection.ts`**

- New `applyNoWriteConstraint(tools, intent)` removes **every** `isWriteOperationName`
  tool from a no-write turn, on cloud as well as local, applied last so no
  fallback re-offers a mutation.

**Documented semantics preserved (not redefined):** a polite question-form request
(`Can you / could you / will you / would you create …?`, `Geturðu …?`) stays a
**request**. `isPastActionQuestion` already documented that; Stage 1 preserves it.

---

## 3. EXACT LIFECYCLE CHANGES

**`src/renderer/lib/atlasRuntime/intent.ts`** — the `project` register now claims
the `project_profile` group key (so `update_project_profile` is derived as a
project-scoped tool by `toolGroupKey`).

**`src/renderer/lib/atlasRuntime/turnPolicy.ts`**

- `project` joins `PROJECT_SCOPED_REGISTERS`, so the review-turn veto and the tool
  subset cover the container as well as its rows.
- New `isProjectContainerWrite(name)` for `update_project`, `update_project_profile`,
  `delete_project`.

**`src/renderer/lib/toolExecutor.ts`**

- The central lifecycle gate **skips** container writes (it runs before a name has
  become an id and would read the route project), and each container handler
  checks `blockMutationForProjectId` on the **resolved** project immediately before
  mutation — the same gate every other write uses, no second lifecycle system.
  The central scope + review-veto gate still covers the container.
- `recordAppliedOutcome` refuses to record a **write** whose result content is
  empty (see §5).

**Semantics:** Frozen, Closed and unrecognised-lifecycle projects refuse update,
profile update and delete. A `finished` **status** (`completed` / `archived` /
`cancelled`) is protected by the same existing policy, because
`blockMutationForProjectId` is the one gate. Authority is read fresh at write
time and follows the **resolved target**, never the route project.

---

## 4. TEST CASES (deterministic)

New files:

- `src/renderer/tests/atlasRuntimeStage1.test.ts` — 50 cases. The three audited
  failures; the naturalness matrix; the required English + Icelandic negation /
  no-write / interrogative vocabulary; read/review questions (short and long);
  English `without`/`ekki`/`án þess að` prohibitions; "don't forget to" staying a
  request; a prohibition in one clause not silencing a positive write in the
  next; and tool exposure (every write tool removed from a no-write turn, on
  cloud and local).
- `src/renderer/tests/projectLifecycleAuthorityStage1.test.ts` — 22 cases driving
  the REAL `toolExecutor.execute()` against a mocked adapter and asserting the
  persisted rows: active allowed; frozen/closed/unknown/terminal refused; delete
  never reaching `project:delete`; no-reference refusal; and the Phase-6
  semantics+authority combinations.
- `src/renderer/tests/sandboxEnforcement.test.ts` — extended to require
  `blockMutationForProjectId(` in the three container handlers.
- `src/renderer/tests/atlasRuntime.test.ts` — `update_project_profile` removed
  from the cross-cutting list (it is now claimed by the project register).
- `src/renderer/tests/harnessLifecycle.test.ts` — the vision harness recorded.

Every new assertion is a replay of a real request, not a copied implementation.

---

## 5. `wasApplied('')` ANALYSIS

`wasApplied('')` returns `true` by design (`toolOutcome.ts`): an unknown/empty
shape counts as applied because "a missing confirmation on a successful write is
worse than a slightly redundant one", and `confirmationHonesty.test.ts` pins it.

Investigation: the only handlers that return an empty `content` today are the
display tools `show_result` and the Studio `generate_*` helpers — neither is a
write (`isWriteOperationName` is false). No write handler returns empty, so there
is **no reachable false durable-success path** at v3.79.9.

Stage-1 hardening (small, at the durable-success boundary only): the
`wasApplied('')` contract is left unchanged, and `recordAppliedOutcome` now
refuses to record a **write** whose result content is empty. This keeps a future
write that says nothing out of the app-verified record (`appliedWrites`,
`verifiedConfirmations`) without changing the deliberate general semantics.

---

## 6. NATIVE ACCEPTANCE

`.e2e-tauri/lifecycle-ui.mjs` was extended (the same isolated-database,
fake-model, two-session harness that already drives the real Lifecycle controls):

- **5b** — on a Frozen project: Atlas is asked to `update_project_profile`; the
  profile stays absent and the refusal names the frozen state. Atlas is then
  asked to update a **different, active** project; it succeeds — proving authority
  follows the resolved target.
- **6b** — on an Active project: the fake model is made to emit a forbidden
  `create_task` on `"Greindu þetta en breyttu engu."` and a forbidden `create_rfi`
  on `"Ekki búa það til ennþá."`; both are refused and the task/RFI counts are
  unchanged — the app, not model obedience, enforces the fence.
- **8b** — on a Closed project (after a real process restart): Atlas is asked to
  `update_project` (status → `on_hold`); the status is unchanged and the refusal
  names the closed state.

Existing steps remain: freeze/reactivate/close/reopen through the real controls,
register-write refusal on Frozen and Closed, apply-once when Active, and the
register/dashboard visibility behaviour.

Results, on the built v3.79.10 binary:

| Harness | Result |
|---|---|
| `lifecycle-ui.mjs` (freeze/reactivate/close/reopen + new 5b / 6b / 8b) | **PASS** |
| `smoke.mjs` | **PASS** |
| `project-library-journey.mjs` | **PASS** |
| `artifact-journey.mjs` | **PASS — 93 assertions across a restart** |
| `atlas-acceptance-vision-image-type.mjs` (live provider) | **PASS — 26 checks, 0 failures** |

The lifecycle run's own output for the new steps:

```
step 5b — a frozen project's own profile cannot be changed
  ✓ 5b-container: a frozen project's PROFILE update was refused (no profile stored)
  ✓ 5b-container: the profile refusal names the frozen state
  ✓ 5b-switch: authority follows the RESOLVED target — the ACTIVE project is
      still writable while the frozen one is refused
step 6b — a model that ignores "don't change anything" is still refused
  ✓ 6b-no-write: a forbidden create_task … wrote nothing (tasks 1 → 1)
  ✓ 6b-no-write: a forbidden create_rfi … wrote nothing (RFIs 1 → 1)
step 8b — a closed project's status cannot be changed by Atlas
  ✓ 8b-container: a CLOSED project's status change was refused (status "active")
```

---

## 7. PROJECT AUTHORITY PROOF

`projectLifecycleAuthorityStage1.test.ts` drives the real executor (23 cases):

| State | update_project | update_project_profile | delete_project |
|---|---|---|---|
| Active | allowed, row written | allowed, profile written | allowed, row deleted |
| Frozen | refused, row untouched | refused, no profile | refused, `project:delete` never called |
| Closed | refused | refused | refused |
| Unknown value | refused (fail-closed) | refused | refused |
| Terminal status | refused | refused | refused |
| No resolvable target | refused | refused | refused |

Native: step 5b (Frozen profile refused, active target still writable) and step
8b (Closed status refused after restart).

---

## 8. WRITE / NO-WRITE PROOF

Deterministic: for each explicit no-write request, `intent.noWrite` is true,
`envelope.noWrite` is true, and `checkWriteAuthority` returns `allowed:false` for
**every** write tool in the catalogue. `selectTools` returns zero write tools on
those turns (cloud and local). Symmetrically, `"Create the RFI we just
discussed."` and `"Update this risk with that new information."` remain
write-capable and pass the envelope.

Native: step 6b drives the model to emit forbidden writes on a no-write turn and
asserts zero DB mutation.

---

## 9. DATABASE SAFETY

- All unit tests mock the adapter; no real database is touched.
- All native harnesses run against an **isolated scratch database**
  (`GUNNARS_DB_PATH` / `os.tmpdir()`), never `%APPDATA%/com.gunnar.notebook/database/gunnars.db`.
  The vision acceptance makes a copy of the real database, neutralises outbound
  credentials (`neutralise-outbound.mjs`) and points the app at the copy.
- Production DB before/after (read-only in every run):
  `C:\Users\goe\AppData\Roaming\com.gunnar.notebook\database\gunnars.db`,
  SHA-256 `173CC9E64189EE2A028B3F1074A40DF631F1834C4181F5173736F5C982A44D8F`,
  last written **2026-10-01 19:57**, i.e. before this build session began — the
  file was never opened for writing by any test or harness.

---

## 10. RELEASE HASHES / COMMIT

- Binary: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
  SHA-256 `77A840378A9D219FCE8FC4047FF121B0D0F26E668EE69C9FBD67E69D01E63AD0`
  (built 2026-10-02 12:26, embedding the final `dist/renderer` bundle built 12:18).
- Installer: `…/release/bundle/nsis/Gunnars Notebook_3.79.10_x64-setup.exe`
  SHA-256 `C6823B66036E9081AAD6BB91204272F2AB7D2D4E13911BBDADE648967242EFAD`.
- Commit: recorded in the builder report / repository history for v3.79.10.

### Full regression (v3.79.10)

| Gate | Baseline v3.79.9 | Stage 1 v3.79.10 |
|---|---|---|
| `npx tsc --noEmit` | 0 errors | **0 errors** |
| vitest | 4359 pass / 8 skip / **1 fail** | **4433 pass / 8 skip / 0 fail** |
| Rust (`--skip export_bindings --test-threads=1`) | 254 pass / 0 fail / 9 ignored | **254 pass / 0 fail / 9 ignored** |
| `npm run lint` | 0 errors | **0 errors** (3111 warnings, standing `no-explicit-any`) |
| `npm run lint:ps1` | clean | **clean (18 scripts)** |
| native smoke | pass | **pass** |

---

## 11. REMAINING LIMITATIONS

- Live-provider wording is exercised only by the live native vision acceptance
  (26/26 — a pre-existing feature, not Stage 1). No paid live provider turn was
  run for the Stage 1 semantics themselves; those are enforced deterministically
  and verified through the fake-model native harness.
- `wasApplied('')` itself remains permissive by design (non-writes legitimately
  return empty); only the durable-write recording path was hardened.
- The negation detector is regex-based, not a full parser. It is intentionally
  asymmetric toward refusing an ambiguous write; an unusual phrasing can require a
  rephrase.
- Read-shaped turns ("Show me the RFIs") still expose non-project-scoped write
  tools (contact / reminder / link) to the model, because such a turn can
  legitimately carry a non-project ask ("remind me tomorrow"). The universal
  fence is reserved for the explicit no-write class. Recorded, not changed here.
- Stage 2+ (current-object deixis, capability normalization, durable workflow
  continuation, verifier strengthening, archive boundary, memory anti-drift) is
  explicitly out of scope and untouched.
