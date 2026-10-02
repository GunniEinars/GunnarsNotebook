# ATLAS RUNTIME — STAGE 2 CERTIFICATION
## Current-object grounding, deixis, and semantic capability normalization

**Programme:** Post-v3.79.9 Atlas naturalness / persistence / multimodal architecture programme
**Stage:** B / Stage 2 — deterministic current-object grounding + semantic capability normalization
**Baseline:** v3.79.12, certified commit `543f314` (annotated tag `v3.79.12`)
**Release:** v3.79.13 (patch)
**Branch:** `feature/atlas-runtime-stage2`
**Companion documents:** `docs/ATLAS_RUNTIME_AS_IS_AUDIT.md`, `docs/ATLAS_RUNTIME_TARGET_PLAN.md`,
`docs/ATLAS_RUNTIME_STAGE1_CERTIFICATION.md`, `docs/ATLAS_3_79_12_RELEASE_CERTIFICATION.md`

> This document is a BUILDER report. It is not an independent review and does not
> certify production behaviour beyond the evidence named. Live-provider wording
> and native runs are marked NOT VERIFIED until the gate that ran them is named.

---

## 1. Architecture before / after

The Stage-1 pipeline is unchanged in order and authority:

```
USER → DETERMINISTIC APPLICATION CONTEXT → MODEL → SEMANTIC INTENT →
SEMANTIC CAPABILITY → DETERMINISTIC TARGET RESOLUTION → AUTHORITY → EXECUTION →
READ-BACK → NORMALIZED RESULT → ATLAS RESPONSE
```

Stage 2 adds exactly one thing to the left of the model and one thing to the
right of it:

- **Left:** a normalized per-turn current-object context
  (`atlasRuntime/turnContext.ts` + `store/useAtlasContextStore.ts`). Pages publish
  the row they have open/selected; the runtime resolves "this / that / these /
  þetta / þessar" to a canonical id **from application state**, filtered to the
  active project.
- **Right:** the register/artifact tool results now carry a structured
  `metadata.targetResolution` (`status` / `kind` / `id` / `projectId` /
  `resolutionSource` / `candidates`), so the outcome of target resolution is no
  longer flattened to prose.

Nothing about authority moved. The grounded object is a **hint**: the executor
uses it as a reference **only when a call names no target**, and the row is then
resolved against live data, lifecycle-gated and envelope-gated exactly as an
explicit id is. Context is never authority.

## 2. Existing current-object sources (Phase 1)

The Stage-A audit established that context is federated across eight producers
with no single snapshot, and that the only app-grounded object reaching Atlas was
the open Work Product. The full Phase-1 map (`SOURCE / OWNER / STATE SHAPE /
LIFETIME / PROJECT-SCOPED / CANONICAL ID / SENT TO ATLAS / USED FOR RESOLUTION /
TRUST`) was re-derived for this release. The load-bearing rows:

| Source | Owner | Canonical id | Sent to Atlas before Stage 2 | Used for resolution before |
|---|---|---|---|---|
| open Work Product (`artifactId/title/type`) | `Notebook.tsx` → `SurfaceContext` | yes | yes | yes (Notebook only) |
| selected Notebook documents/images | `Notebook.tsx` `selectedDocuments` | yes | provenance only | no |
| active project | `resolveAtlasProjectId` / route | yes | yes | yes |
| current route/view | `agentController` `currentPage` | n/a | coarse (`projects`/`dashboard`) | no |
| selected Task | `Tasks.tsx` `selectedTask` | yes | **no** | no |
| selected/open RFI | `RfiLog.tsx` `viewing` | yes | **no** | no |
| selected/open Risk | `RiskRegister.tsx` `viewing` | yes | **no** | no |
| Decision | `decisionActionTracker` (no page) | yes | no | no |
| communication | `ProjectIntelligencePanel` `openSourceId` | yes | no | no |
| working set | `workingSet.ts` | yes (ids) | yes (recall aid) | no |
| assistant focus | `assistant/workingMemory.ts` | ids/pointers | yes | no |

**Conclusion:** the register rows the mission names (Task/RFI/Risk) were
component-local and never transmitted; there was no cross-page "current object"
store, and `useProjectStore.currentProject` is dead state. The gap is a
transport gap, not a missing authority.

## 3. Canonical turn-context shape (Phase 2)

The smallest normalized shape, in `atlasRuntime/turnContext.ts` (pure — no IPC,
no store, no model):

```ts
TurnContext {
  projectId?: string
  currentObjects: TurnObject[]        // at most one OPEN object per kind
  selectedObjects: TurnObject[]       // explicitly selected rows (multiplicity kept)
  selectedEvidence: TurnEvidence[]    // selected documents / images
}
TurnObject { kind; id; projectId?; title?; revision?; artifactType?; source: 'open'|'selected' }
```

Rules honoured: ids come from application state (the model cannot populate the
shape); every object carries its `kind`; project-owned objects carry their
project; the shape is assembled per turn and is not durable project truth; there
is no second project-authority mechanism.

The store (`store/useAtlasContextStore.ts`) is session-only and non-durable. Pages
publish; `agentController.processMessageStream` reads it once per turn and calls
`buildTurnContext(...)`, which merges the surface artifact and the Notebook's
selected documents and scopes everything to the active project.

## 4. Target-resolution precedence (Phase 3)

`resolveTurnObject(context, { kind? })`, highest first:

1. the **open** object of the requested kind;
2. the explicitly **selected** object of the requested kind, when exactly one;
3. otherwise **not-found** / **ambiguous** — never a guess.

With no requested kind ("update this."), exactly one distinct open/selected
object resolves; more than one is ambiguous and the app supplies the candidates.
The open Work Product is grounded from the surface; a `decision_summary` artifact
also answers as a Decision.

The executor's fallback (`resolveRegisterTarget({ kind })` and `update_task`)
consumes `ExecutionContext.groundedObjects` — one unambiguous object per kind —
**only when the call names no id/targetName/title AND the user named no row of
that kind this turn**. `ExecutionContext.namedTargets` carries the rows the USER
named — a reference number OR a full title, resolved by `entityPreflight` before
inference. When it holds a target of a kind:

- the grounded fallback does **not** fire for that kind; and
- after resolution the write must land on one of the named ids, or it is refused
  with the `wasApplied()` sentence.

So a user-named row (by reference **or title**) is never silently replaced with
the open/selected row, and a model-supplied different id is refused rather than
substituted. Model-generated ids still have no authority: an id that matches no
live row resolves to not-found and refuses.

Test: `turnContext.test.ts`, `currentObjectTargeting.test.ts`, `atlasRuntimeStage2.test.ts`.

## 5. Project-switch behaviour (Phase 4)

Project-switch safety is **fail-closed**, at both ends:

- **Read time.** `scopeTurnContext` discards any project-owned object unless the
  active project is known AND matches it (`isProjectEligible`). A different active
  project is not eligible (Risk A cannot stay authoritative in Project B), and
  **neither is "no active project"** — without a known active project there is no
  authority to write a project-owned row, so it is discarded rather than treated
  as a wildcard. (A project-less object is safe anywhere.)
- **Surface-close.** A page CLEARS its kind when its open row closes/deselects or
  the page unmounts (`clearKind`), so a dismissed or deleted row cannot linger as
  a target. Clearing is kind-scoped, so one register's unmount never wipes
  another's selection.

Proven deterministically end-to-end through the real executor:
`currentObjectTargeting.test.ts` — a foreign-project object is discarded by the
switch, so nothing is grounded and the write refuses. Native: Scenario B of
`.e2e-tauri/atlas-stage2-deixis.mjs` (open a risk in a second project; the same
request updates that one and never re-writes the first project's row).

## 6. Entity kinds supported (Phase 5)

Grounded: **Task, RFI, Risk, Decision, Work Product (Artifact)**, plus
Change Order, Deliverable, Submittal, Transmittal, Procurement, Coordination,
Note, and evidence as Communication / Document / Image. `REGISTER_KINDS` maps a
register to a kind; a register with no map (project, reminder, schedule, folder)
is not groundable here and is named by the model exactly as before.

Decision has no dedicated register page in the app; it is grounded when it is the
open Work Product of type `decision_summary` (the resolver returns it for both
`artifact` and `decision` kinds). This is the honest maximum the existing
architecture supports without inventing a decision register.

## 7. Semantic capability changes (Phases 10–12)

- `update_task` no longer `required: ['id']`. It advertised `targetName` while
  still requiring an id — a contradiction that forced `list_tasks`-first or an
  invented uuid. It now matches `update_rfi`/`update_risk`: id, `targetName`, or
  the app-grounded "this task"; its description says so.
- Register update results carry `metadata.targetResolution` (Phase 9) on success,
  refusal, ambiguity, no-op, and lifecycle refusal.
- **Retained deliberately:** the artifact structural edit vocabulary
  (`insert_blocks`, `replace_section`, `update_table`, …). The open document is
  shown to the model WITH its block ids on an edit turn, so it can name a section
  without guessing, and structural ops are validated as a whole by
  `editOps.ts` + Rust `validate_blocks`.
- **Deferred (Stage 3):** resolving a section by heading TEXT (no block id).
  This requires extending the model-input reader/repair pipeline and its
  provenance rules; doing it hastily is exactly the class of change the mission
  warns against.

No duplicate tools were added merely to rename anything: the semantic layer is an
adapter over the existing executor, not a second mutation system.

## 8. Normalized result shapes (Phase 9/14)

```ts
metadata.targetResolution = {
  status: 'resolved' | 'ambiguous' | 'not_found',
  kind?: TurnEntityKind,
  id?: string,
  projectId?: string,
  resolutionSource: 'explicit' | 'current_object',
  candidates?: Array<{ id; label }>,   // on 'ambiguous'
}
```

Additive: prose is unchanged and `wasApplied()` still reads
`metadata.notApplied`. `status: 'resolved'` with `resolutionSource:
'current_object'` is the "this Risk" path. A stale/deleted grounded object is
`not_found` and refuses; nothing is recreated.

## 9. English acceptance (Phase 17)

Deterministically driven through the real runtime (no provider needed): the
referent resolves from application state and the write/no-write rules hold.

| # | Request | Grounding | Result |
|---|---|---|---|
| 1 | Update this Risk. | open Risk | resolved — risk |
| 2 | Add this information to this RFI. | open RFI | resolved — rfi |
| 3 | Update this. | one open Decision | resolved — decision |
| 4 | Add a new section with these observations. | open Work Product | resolved — artifact |
| 5 | Analyze these. | selected image | evidence id |
| 6 | …from these photos to this Work Product. | selected images + open artifact | both grounded |
| 7 | Update this Risk. (then switch project) | none eligible | not-found |
| 8 | Update this. (open Risk + selected Task) | two kinds | ambiguous |
| 9 | Update this RFI. (no open RFI) | none | not-found |
| 10 | Update this risk. (revision advanced) | open artifact CAS | existing CAS refuses a stale base |

Rows 1–9 are asserted in `atlasRuntimeStage2.test.ts` / `turnContext.test.ts`;
row 10 is the existing artifact CAS guarantee, re-proved by `artifact-journey.mjs`.

## 10. Icelandic acceptance (Phase 18)

| Request | Grounding | Result |
|---|---|---|
| Uppfærðu þessa áhættu. | open Risk | resolved — risk |
| Bættu þessu við þetta RFI. | open RFI | resolved — rfi |
| Uppfærðu þetta. | one open object | resolved |
| Bættu þessum athugasemdum við verkvöruna sem er opin. | open artifact | resolved |
| Greindu þessar myndir. | selected images | evidence ids |
| Bættu mikilvægustu atriðunum úr þessum myndum við opnu verkvöruna. | images + artifact | both |
| Hvað vantar enn í þessa áhættu? | open Risk | resolved (read, not write) |
| Af hverju stendur þetta svona? | open object | resolved |

`kindForRegisters` reads Icelandic register vocabulary; the demonstrative is not
matched by an English-only regex — grounding comes from application state, so the
natural Icelandic reference resolves without a literal English register phrase.

## 11. Ambiguity behaviour (Phase 15)

Two selected rows of the requested kind → `status: 'ambiguous'` with up to 25
candidate `{id,label}` pairs; two different kinds open on a kindless "this" →
`ambiguous`; the resolver never picks one. The grounded fallback is withheld for
an ambiguous kind, so the write refuses rather than guessing. The message tells
the model to ask which one and never to invent an id.

## 12. No-guessed-id proof (Phase 16)

`currentObjectTargeting.test.ts` drives the REAL `toolExecutor`:

- model supplies `risk_123`/no target with no grounded object → refusal;
- a grounded object of the wrong kind cannot satisfy a different register;
- a DELETED grounded object → `not_found`, and the row count is unchanged (no
  recreate);
- a model-NAMED row wins over the grounded object (no implicit substitution);
- two selected risks → ambiguous → fallback withheld → refusal.

## 13. Stage-1 regression proof

The Stage-1 semantics are untouched and re-proved:
`atlasRuntimeStage2.test.ts` asserts `intent.noWrite` and zero write tools for
"Analyze this Risk but don't change anything." and "Should I update this?", and a
real write for "Update this risk.". The existing Stage-1 suites
(`quotedAndDeferredPersistence`, `adversarialStage1Probe`, `projectLifecycleAuthority`,
`unsafeWriteProbe`, `atlasRuntime`, `registerTargeting`, `toolInvariant`) all pass.
One Stage-1-adjacent assertion was updated **deliberately**: three
`projectLifecycleAuthority.test.ts` cases asserted `metadata === undefined` on a
successful register update; Phase 9 makes that field present and structured. The
lifecycle semantics are unchanged (the tests now assert the write applied, i.e.
no `notApplied`, plus the new resolved status).

## 14. Native acceptance (Phase 24)

`.e2e-tauri/atlas-stage2-deixis.mjs` — deterministic fake model, an isolated
per-attempt COPY of the database with outbound credentials neutralised, rows
SEEDED through IPC (no hardcoded project/risk ids, no production DB):

- **A** select a seeded Risk in the real register UI → the grounding chip names
  it → ask "Uppfærðu þessa áhættu." from the same page's Atlas drawer, with an
  `update_risk` that names no id → that Risk is updated, no other row is touched.
- **B** move the selection to a Risk in a DIFFERENT project → the same request
  updates that one and never re-writes the first project's row.
- **C** clear the selection → the chip disappears and the same request writes
  nothing and reports the truthful refusal (fail closed on surface close).

**Result on the built 3.79.13 binary: 10/10 checks passed** (deterministic fake
model, seeded rows, isolated DB copy, chat via the same page's Atlas drawer):

```
A-chip          the grounding chip names the selected risk
A-grounded-write R1 was updated by the grounded target (open → mitigating)
A-no-other-row  no other risk was touched (R2 stayed open)
B-chip          the chip followed the new selection to R2 (another project)
B-moved         R2 (the selected row) was updated (closed)
B-no-leak       the first project's row was not re-written (stayed mitigating)
C-chip-gone     no target is announced once the selection is cleared
C-no-write      cleared grounding wrote nothing (R2 stayed closed)
C-refusal       the reply is a truthful refusal
model-called    the turns reached the model
```

Existing native regression on the same binary: `smoke.mjs` PASSED;
`lifecycle-ui.mjs` PASSED; `project-library-journey.mjs` 70 assertions / 0
failures; `artifact-journey.mjs` 93 assertions across a process restart;
`atlas-quote-persistence-37912.mjs` 11/11; `atlas-acceptance-vision-image-type.mjs`
26 checks / 0 failures (live provider).

## 15. Database safety

- Unit tests mock the adapter; no real database is touched.
- The native harness copies the real DB into a temp path, neutralises outbound
  Telegram credentials, clears conversation history, and never points at the
  production DB. `neutralise-outbound.mjs` refuses the live path.
- Production DB before/after (read-only in every run):
  `%APPDATA%\com.gunnar.notebook\database\gunnars.db`,
  SHA-256 `173CC9E64189EE2A028B3F1074A40DF631F1834C4181F5173736F5C982A44D8F`,
  mtime 2026-10-01 19:57 — unchanged across the Stage-2 session. `-wal`/`-shm`
  hashes unchanged.

## 16. Release artifacts

Version `3.79.13` in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`,
`src-tauri/tauri.conf.json`. Built with `build.ps1` (MSYS2 MingW64,
`x86_64-pc-windows-gnu`).

| Artifact | SHA-256 |
|---|---|
| `gunnars-notebook.exe` | `0802B987AE406D6478E56104EE648B10994A0762022A9E95571CDD529066EB08` |
| `Gunnars Notebook_3.79.13_x64-setup.exe` | `831C9A390D48F66E90C5B3FA3BFF7284D0159D439D1924FD3E1CF28D56E0C7CB` |

### Full regression (v3.79.13)

| Gate | Baseline v3.79.12 | Stage 2 v3.79.13 |
|---|---|---|
| `npx tsc --noEmit` | 0 errors | **0 errors** |
| vitest | 4513 passed / 8 skipped | **4578 passed / 8 skipped / 0 fail** |
| Rust (`--skip export_bindings --test-threads=1`) | 254 passed / 0 failed / 9 ignored | **254 passed / 0 failed / 9 ignored** (no Rust source changed) |
| `npm run lint` | 0 errors | **0 errors** (3134 standing `no-explicit-any` warnings) |
| `npm run lint:ps1` | clean (18) | **clean (18)** |
| native | smoke + Stage-1 harnesses | **smoke PASS · lifecycle-ui PASS · project-library 70/0 · artifact-journey 93 · quote-persistence 11/11 · vision 26/0 · stage2-deixis 7/7** |

---

## Stage 2 remediation — independent review of this branch

An independent `/review branch` of the Stage-2 diff raised two CRITICAL
wrong-row-write findings, both fixed in the same release, narrowly scoped:

1. **A row the user named by TITLE could be silently replaced with the grounded
   row.** The envelope's reference check only covers reference *tokens*; a
   title-named request whose model call omitted the target fell through to the
   grounded fallback. Fixed by `ExecutionContext.namedTargets` (from
   `entityPreflight`, so references AND titles): the fallback is disabled for a
   named kind, and a resolved row that is not one of the named ids is refused.
   `update_task` received the same guard.
2. **The store was never cleared and "no active project" was a wildcard**, so the
   project-agnostic global chat could target a row left current by a
   previously-visited register page — possibly another project's. Fixed by
   failing `isProjectEligible` closed when no active project is known, by
   clearing a page's kind when its row closes/deselects or the page unmounts
   (`clearKind`, kind-scoped), and — so the standalone register pages remain
   usable — by a `surfaceProjectId` the page sets to the project of the row it
   has open. The runtime's active project is the route's `/projects/:id`, else
   that surface project, else **nothing** (fail closed). The chip uses the same
   scope, so it never announces a target the executor would filter out.

Stage-1 guarantees are unchanged (write/no-write, lifecycle, approval, canonical
id, read-back). Regression coverage added:

- `currentObjectTargeting.test.ts` — title-named row vs grounded row (omit →
  refuse; grounded id → refuse; named id → writes); no-active-project grounds
  nothing; invented id refused.
- `turnContext.test.ts` — fail-closed eligibility with no active project (object
  and artifact); project-less objects still eligible.
- `atlasContextStore.test.ts` — surface-close invalidation (`clearKind`,
  `clearCurrentObject`, kind-scoped selection replacement); a cleared surface
  grounds nothing.

## 17. Limitations intentionally deferred to Stage 3

- **Resolving an artifact section by heading TEXT** (no block id) — Phase 12's
  residual; the open document is still edited structurally by block id.
- **"That" = the previous turn's structured analysis** — there is no durable
  per-turn analysis object; only conversation prose and the working set exist.
  Building a durable referent is the Stage-3/4 workflow-state work and is NOT
  smuggled in here. Stage 2 grounds current application objects only.
- **Decision register** — no dedicated page; Decision grounds via the
  `decision_summary` artifact.
- **Selected communication** — the resolver supports the `communication` kind,
  but `ProjectIntelligencePanel` does not yet publish its open row.
- **A proactive context indicator in the global chat** — the chip is mounted on
  the register pages where the object is live; mounting it globally without a
  liveness-aware surface scope would risk showing a stale target, which is worse
  than no indicator.
