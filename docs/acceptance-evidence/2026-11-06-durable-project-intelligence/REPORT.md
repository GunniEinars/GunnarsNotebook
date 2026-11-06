# ONE ATLAS — durable project intelligence (2026-11-06, builder)

**Status: development tree, UNCOMMITTED for architectural review.** The decision-integration
closeout is committed locally as `3f436039f1437e18a2a20bfc065602835ee35965` / tree
`a5e891eb4d73b1f0c5f0821f19e7a1072e1926e0`. Installed production remains `3.79.39-rc.1`; no
installer, installation, push, tag or production write was made.

This increment connects the EXISTING project note record to the deterministic briefing and the
artifact evidence bundle. **No decision register, schema migration, agent, memory store or report
engine was added.**

## 1. Source-grounded inventory

| Surface | Existing source | Project scope | Decision representation | Gap found |
|---|---|---|---|---|
| Project notes | `notes`; `note:list/search/get/create/update` | `project_id` (SQL) | free text; documented title marker | retrievable, not in briefing/evidence |
| Deterministic project briefing | `gatherProjectBriefing()` | `projectId` + row checks | none (commitments + correspondence) | no decisions-made section |
| Evidence bundle | `lib/evidence/collect.ts` | `projectId` on every command | meeting `decisions[]`, open loops | notes absent |
| Artifact/report generation | `artifacts/contextBuilder.ts` → evidence bundle | artifact project | `decision_summary` had no note source | a decision summary could not cite a decision note |
| Hand-over | `handoverService.ts` | project | "Key notes & decisions" | already present; reused, not duplicated |
| Open loops | `assistant_open_loops` | `project_id` | unresolved obligation | correctly separate, not a decision record |
| Project overview `DecisionItem` | `overview.ts` | project | a decision still NEEDED | not a decision made |
| Pre-inference state | `assistantSituation.ts` | project/portfolio | none | no visible decision note before inference |

## 2. Implemented connection

- **One classifier** `src/renderer/lib/projectNotes.ts`: a decision note is a note whose TITLE
  begins with `Ákvörðun:` / `Decision:` (colon or dash). Everything else is an ordinary note. No
  approval, decider or date is inferred.
- **Briefing** `RECORDED DECISIONS — PROJECT NOTES`: decision notes first, bounded to 20, each with
  its own title, excerpt, date and `[id:…]`; ordinary notes counted and explicitly not presented as
  decisions; a failed read is UNKNOWN; note text is encoded so it cannot forge a section.
- **Evidence** `note` is a first-class source for `project_brief`, `decision_summary`,
  `weekly_report`, `freeform_professional`, `focused_question`; candidates carry
  `epistemic: observed`, `sourceClass: project_evidence`, `evidenceBasis: reported_information`,
  `manifestEligible: true` and `[decision note]` / `[project note]`.
- **Pre-inference** at most three recorded decision notes in the chat prompt tail, with distinct
  `read` / `failed` / `not_scoped` states and no false "none" on failure.
- **Isolation** `note_search` filters by `project_id` in SQL; the renderer keeps a second row-level
  lock; `list_notes`/`search_notes` refuse an unresolved/ambiguous project instead of widening; an
  empty search is refused. Frozen/Closed reads stay readable; note creation is lifecycle-gated.

## 3. Verification

### Renderer / TypeScript

- `npx tsc --noEmit` — 0 errors.
- Focused suites (actual runs):
  - `atlasDecisionCapability` + `projectLifecycleAuthority` — **36 passed**
  - Part B briefing/evidence/tool/controller/localization/situation batch — **144 passed**
  - `assistantSituation` + `projectOverviewController` after the new tests — **49 passed**
  - encoding / i18n / invariant guards — **38 passed**
- Full renderer suite (final run after the partial-intent fix) — recorded in §4.
- Changed-file ESLint — **0 errors** (standing `no-explicit-any` warnings only).

### Rust

- `cargo test note_search_project_filter -- --test-threads=1` — **1 passed**, including the
  portfolio read and the project filter.

### Native

- Unbundled release build and the extended `one-atlas-briefing-acceptance.mjs` run are recorded in
  §4. The harness seeds two projects, each with a decision note, an ordinary note and a decoy note,
  then drives the real WebView2 UI and restarts the process before the fresh-conversation check.

## 4. Final counts

**Native (unbundled release build, isolated Windows/Tauri/SQLite + WebView2 profile, deterministic
localhost provider):** `one-atlas-briefing-acceptance.mjs` — **39/39 checks PASS** on the rebuilt
binary that includes the Part A ranking fix — SHA-256
`DFD7CC939EA59853248370763D230D631718724EABF296431E5EFFC2F88154C2` (28,685,880 bytes). The native
transcript recorded:

- Two synthetic projects; each seeded with 5 tasks, a deliverable, meeting minutes, a commitment,
  recorded correspondence, **one decision note**, **one ordinary note** and a cross-project decoy.
- EN briefing: `RECORDED DECISIONS — PROJECT NOTES`, the decision title, decider and
  `[id:<note>]`; `1 other project note(s) are recorded and are NOT presented as decisions`; the
  note body is present, the ordinary note is absent; the decoy is absent.
- IS briefing: `SKRÁÐAR ÁKVARÐANIR — VERKEFNISNÓTUR` + the note.
- Status mode stays the compact overview (no briefing sections).
- A failed mailbox read is `FAILED/UNKNOWN`; the review mark is not advanced.
- Every turn made **zero provider/model requests**; register/note counts were unchanged before and
  after; production data root/profile untouched.
- **Restart** of the process, then **Clear Chat through the real control**, then a fresh turn asking
  for key decisions, unresolved items, risks and next actions: the decision note, its id, the
  ordinary-note count, the 5-task/1-overdue summary and the priorities section were all present;
  zero provider requests; zero note/register writes; the compact status request persisted in the
  fresh conversation.

**Renderer:** full suite **9,378 passed / 1 failed / 25 skipped** (573 files). The single failure is
the **pre-existing** `markdownIntegrity` finding: a U+000C form feed in the tracked historical file
`docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md` (not touched by this
increment; preserved as historical evidence). All new and touched files pass.

**Rust:** `cargo test note_search_project_filter -- --test-threads=1` — **1 passed** (project filter
+ portfolio read). The build compiles the full crate with the new command signature.

**TypeScript / lint / encoding:** `npx tsc --noEmit` **0 errors**; changed-file ESLint **0 errors**;
`sourceEncoding`, `i18nDiscipline`, `localeDiscipline`, `noSelfRecursiveHelpers`, `toolInvariant`,
`sandboxEnforcement` — **38/38 passed**.

**Direct SQLite evidence from the isolated native root**
(`%TEMP%\gn_one_atlas_briefing_31620_1793983058135\database\gunnars.db`, read-only):

```
projects: Briefing Alpha 472b7087-e53d-4513-ba91-257eb90b4af3 (lifecycle active)
          Briefing Decoy faa1a13e-ac4c-469b-aa64-df8887815eef (lifecycle active)
notes:    "Ákvörðun: BREEAM Excellent — Briefing Alpha"   1a72665f-c304-4398-a1e2-b1d3af1d6cf3 → Alpha
          "Ákvörðun: BREEAM Excellent — Briefing Decoy"   173b35b0-50df-44c4-bb3c-c8df2edd0712 → Decoy
          "Briefing Alpha — fundargerð 12. ágúst"         dd1c8c9e-4b94-43c5-a95a-4c2d122d917f → Alpha
          "Briefing Decoy — fundargerð 12. ágúst"         8410c6d4-e117-48a4-812b-28d56e63367e → Decoy
tasks:    5 rows for each project
conversation: default-main-chat, 24,666 bytes (the cleared, fresh transcript)
```

The EN/IS/fresh turns rendered only Alpha's decision note with `[id:1a72665f…]`; the Decoy's
decision note never appeared, and the ordinary notes were counted, not promoted.

**Live model:** no live DeepSeek run was made for this increment. The deterministic native run is the
relevant acceptance because the new code makes NO model call; the prior live DeepSeek 42/42
acceptance covers the decision-as-note retrieval path this increment reuses. The production provider
credential and encryption salt were not copied or read.

## 5. Limitations

- Classification is title-based and conservative; a note without the marker is not a decision.
- A note is a saved project note, not a formal approval record (ADR-01 remains a proposal).
- Weekly status (the model-prompt service) was not given a new prompt section; the deterministic
  briefing and the artifact `weekly_report` evidence profile carry the note.
- Model quality can still produce a false absence claim; the application's `claimCheck` corrects it.

## 6. Part A adversarial review (2026-11-06)

The implementation was reviewed against the 14 grounding/isolation criteria before closeout. One
material defect was reproduced and corrected:

- **An OLD recorded decision could be absent from a weekly report.** `weekly_report` names `note`
  with no reserved minimum, and a decision note's only ranking signal was materiality 8 — below the
  `material to this work` threshold that makes a row admissible. Recency was therefore the only
  signal, so a 120-day-old decision lost its place to an ordinary note updated today, and the
  report that exists to record the decision did not mention it. Reproduced through the real
  evidence builder (one open task, one old decision note, one recent ordinary note).
  **Fix:** decision candidates carry materiality 20 and `rankEvidence` adds a named
  `recorded project decision` signal (weight 90), so a recorded decision is admissible on its own
  and outranks an ordinary note's recency. `projectNoteEvidence.test.ts` now replays the exact
  case; a recent decision note still renders `[decision note]`, an ordinary note stays
  `[project note]`, and no approval is implied.

The remaining criteria were verified without a code change:

- conservative title-marker classification (`projectNotes.ts`); ordinary notes are not promoted;
  a decision note is never called approved; note text is encoded everywhere it reaches a prompt or
  a rendered section (`encodeEvidenceValue`), so it cannot forge a section or an `[id:…]` marker;
  every evidence id is the note row's own id; a failed read is UNKNOWN in the briefing, the
  pre-inference block and the evidence bundle; the briefing/evidence reads are live (no durable
  copy) and project-scoped twice (SQL filter + row check); the read-only paths make no model call
  and grant no authority; Frozen/Closed reads remain available; `claimCheck` is untouched.

### A3 — note-query bound (no native LIMIT added)

`note_list(project_id)` has no pagination and returns whole rows; `idx_notes_project_id` exists.
The briefing/evidence/assistant paths read the project's notes, sort decision notes first with a
total `(updatedAt, id)` tie-break in TypeScript, then bound the list. A SQL `LIMIT` was **not**
added because:

- the decision marker is a TypeScript rule; filtering in SQL would duplicate the ONE classifier and
  could drift from `projectNotes.ts`;
- the briefing reports `decisionNotesTotal` and `notesOtherCount` from the FULL read, so a bounded
  query would make the remainder false;
- a naive `LIMIT n` could still hide an older decision behind newer ordinary notes.

Decision-first ordering plus the recorded-decision ranking signal is what makes the bound safe.
`projectBriefing.test.ts` seeds 40 newer ordinary notes and one old decision note and asserts the
decision is still rendered with its id; `projectNoteEvidence.test.ts` covers the same ordering in
the evidence bundle. The production database (read-only) holds 39 notes across two projects (max
30), so the full read is small in practice; the structural argument does not depend on that number.

### Part A native re-verification

The native briefing harness was re-run against a freshly built unbundled binary from this exact
source (the ranking fix is included), and the counts are recorded below in §4. No installer,
installation, push, tag or production write was made.
