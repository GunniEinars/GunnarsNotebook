# ATLAS PROJECT EVIDENCE SELECTION — BUILDER REPORT

> Phase 3 of the Atlas development program. Builder: DeepSeek-V4.1-Flash (Code mode).
> This is a builder report, not a certification. It ends
> `IMPLEMENTATION GATES PASSED — READY FOR INDEPENDENT REVIEW` and stops.

## Baseline

- Starting commit: `0629f29`
- Starting version: `3.71.1` (frozen; Phase 1 and Phase 2 frozen and independently reviewed)
- Branch: `feature/atlas-pm-workflows`
- Built version for acceptance: **3.72.0** (`src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`)

## Acceptance contract

`docs/ATLAS_PHASE_3_PROJECT_EVIDENCE_ACCEPTANCE.md`, written BEFORE the
implementation, defines: the evidence candidate model; evidence types; query
features; work-product profiles; ranking rules; semantic grounding; budget and
anti-starvation; context order and format; provenance and non-vacuity;
epistemic states; temporal relevance; edit/source-material behaviour; project
isolation; lifecycle; failure/diagnostics; the no-reranker rule; the evaluation
corpus, scenarios and metrics; native and live acceptance; prohibitions P1–P12;
change budget; versioning; and stop conditions. §3 of that document is the
audit of the actual 3.71.1 flow (recorded before any code was written).

Key proof obligations fixed in advance: zero cross-project leakage; must-include
rows never lose their place; a manifest entry is evidence actually supplied;
epistemic states preserved; no model call for ranking; no new persisted state.

## Existing retrieval architecture (what was reused)

- `lib/artifacts/contextBuilder.ts` — kept as the artifact-facing adapter, its
  public contract (`text`/`manifest`/`sections`/`unavailable`) and the
  provenance rule unchanged; the selection inside it replaced.
- `communications/candidateRanking.ts` — reused `contentTokens`, `stemToken`
  and the document-frequency idea; one shared compound-aware matcher added.
- `communications/types.ts` `parseStoredAnalysis` + `findings.containsHedging` —
  the existing certainty and hedging semantics, reused, never re-implemented.
- `communications/threadEntityMemory.ts` link identity
  (`communication_thread:<provider:threadId>`) — read for anchored relatedness.
- `entityPreflight` resolution results — extended additively with the row's own
  `projectId` (scope for a named row when the turn named no project).
- The one ledger (`communication_list` / `communication_search`), the linked
  knowledge base (`project_get_linked_knowledge_bases` →
  `knowledgebase_list_documents`), and the register `list_*` commands.
- `taskStatus` / `riskStatus` / `rfiStatus` / `registerStatus` predicates for
  state and overdue maths — no fourth vocabulary.
- The existing prompt injection point (`preflightAppend` in `agentController`).

## Evidence candidate model

`src/renderer/lib/evidence/types.ts`. One transient representation, built per
turn, never persisted, never a second copy of a record: `id`, `sourceType`
(task · risk · rfi · deliverable · event · meeting_minutes · communication ·
open_loop · document · material), `reference`, `title`, `status`, `timestamp`,
`updatedAt`, `text` (the row's own words — where "lift pit" lives), `entities`
(validated finding targets), `anchors` (explicit-target ids this candidate
relates to), `inferredFlags` (app-derived markers), `epistemic`, `note`,
`materiality`, `open`, `manifestEligible`, and the source row for rendering.
Lifetime: one turn; nothing is cached across turns and nothing is written.

## Ranking

`evidence/ranking.ts`, pure and deterministic, every score a named reason list:

1. **Explicit target** (+1000) — the row the user named; rendered first.
2. **Anchored relatedness** — a real `entity_links` edge, a validated finding
   naming the anchor, thread memory, or ≥2 content tokens shared with the
   ANCHOR's own text (not only the request).
3. **Request relevance** — shared content tokens weighted by document frequency
   over this project's candidate set.
4. **Materiality** — the row's own facts (risk score, awaiting RFI, overdue,
   due within horizon), never a model judgement.
5. **State** — open/unresolved over terminal (profile-dependent).
6. **Recency** — bounded, profile-scaled; `weekly_report` gets the change
   window. A three-week-old unanswered RFI outranks a recently completed errand.
7. Ties break on profile type order then id → identical requests produce
   identical bundles.

Work-product profiles (`evidence/profiles.ts`) map the existing artifact types
to type weights, reservations and caps: execution_plan, risk_review,
meeting_agenda, meeting_minutes, weekly_report, rfi_review, project_brief,
decision_summary, checklist, freeform_professional, plus `focused_question` for
a chat turn that names rows. No per-artifact pipeline exists.

## Semantic grounding

- **Anchored expansion**: for an explicit target, the collector derives search
  terms from the ROW's own text and walks the ledger
  (`anchorSearchTerms` → `communication_search`); candidates are then ranked
  against the anchor's text. The canonical case works: "Farðu yfir RFI-031"
  reaches the email "Samkvæmt A-402 þarf ekki viðbótarjárnbendingu við
  gryfjuna", which never says `RFI-031`.
- **Icelandic compounds**: one shared matcher added to `candidateRanking.ts`
  (`buildTextMatcher` / `tokenMatchKind` / `matchedTokens`) — exact, 5-char
  stem, and a symmetric compound rule (the shorter token's 5-char stem at a
  join inside a longer token ≥8 chars). `lyftugryfju`↔`gryfjuna` and
  `járnbendingu`↔`viðbótarjárnbendingu` both match in both directions; the
  existing `rankEntityCandidates` behaviour was deliberately NOT changed.
- **Relation, never conclusion**: the stored relation and verbatim evidence are
  rendered as metadata (`about RFI-031 [answers]: "…"`); no finding, proposal
  or register write is ever produced by retrieval.
- Thread memory and validated finding ids are read as anchors; nothing writes.

## Context budget

- Budgets unchanged: artifacts 9,000 chars cloud / 1,500 local;
  focused chat 2,400 cloud / 900 local. The prompt was not enlarged.
- Allocation: (1) explicit targets, bounded per row and to 10 rows;
  (2) reserved per-type minimums scaled to the budget (a 1,200-char bundle
  cannot afford eleven reservations); (3) competitive fill of rows a SIGNAL
  selected — relevance, anchor, materiality, an explicit name — under per-type
  caps (≤16 tasks against 12 RFIs etc.) and a 45 % per-type character ceiling;
  (4) a bounded fallback only when nothing at all was admitted.
- Anti-starvation proven: 500 tasks + 2 RFIs + 1 risk → both RFIs and the risk
  are selected, tasks capped at 16.
- Duplicates: identity dedupe only; cross-source redundancy (a decision in
  minutes and its open loop) is kept, each with its own provenance.
- Measured bundle sizes across the corpus: **1,885–2,313 chars** (well inside
  the 9,000 budget); no case exceeded its budget.

## Provenance

- `contextBuilder` builds the manifest from exactly the rendered candidates
  (`manifestEligible`), with the app's own entity vocabulary
  (`meeting_minutes → meeting`, `document → source`, matching the pre-Phase-3
  mappings and guarded against `ARTIFACT_ENTITY_TYPES`).
- Open loops and turn material render with ids but are never sources; a
  name-only document is not a source.
- Non-vacuity: per-case manifest agreement (rendered ids ↔ manifest, both
  directions) plus an explicit test that an omitted row is in neither, that a
  named row IS, and that a failed source is named instead of silently absent.
- **Defect found by the native run and fixed**: the first live manifest carried
  `sourceType: 'meeting_minutes'`, which Rust's `ARTIFACT_ENTITY_TYPES` does not
  know — every artifact create would have refused ("source manifest entry 9
  names an unknown source type"). Fixed by the provenance mapping above, with a
  cross-language test that reads the Rust constant.

## Epistemic state

- `confirmed` (a register row's current state) · `observed` (a source that
  states something) · `tentative` (the stored certainty hedges, or the rendered
  excerpt hedges, via the EXISTING `containsHedging`) · `inferred` (app-derived
  `(overdue)` markers, counted in diagnostics) · `unknown`.
- A hedged message renders VERBATIM when it hedges (a summary normalises
  "við stefnum á" into "stefnir á" — the hedge would be laundered); plain
  messages render their validated summary.
- Contradictions are never resolved: the minutes' `1200 mm` and the email's
  `1400 mm, bíður samþykkis` both render with their own dates and states.
- Canonical state outranks historical prose: an old "RFI-060 er enn opin"
  email renders as correspondence after the RFI's own `answered` line.
- No numeric confidence anywhere.

## Evaluation corpus

`src/renderer/tests/fixtures/evidenceCorpus.ts` — synthetic, production-shaped,
hand-labelled BEFORE tuning; two projects with near-identical decoys (same wall,
same reference, same lift-pit email). 10 labelled cases: A demolition,
B Krones floor load, C unlabelled RFI, D weekly, E agenda, F risk review,
G cross-project decoy, H prompt injection, I contradiction,
J canonical-over-history. Icelandic throughout, including compounds
(`lyftugryfja`/`gryfjun`), English technical words inside Icelandic sentences
(`Krones`, `robotarm`), abbreviations (`A-402`, `40 kN/m²`), and register
vocabulary. The harness runs the REAL `collect → rank → select` pipeline; only
the IPC transport is replaced (with fixtures mirroring the real commands).

## Retrieval metrics (factual, from the deterministic harness)

| case | selected | must-include | relevant | irrelevant rate | leakage | manifest | budget |
|---|---|---|---|---|---|---|---|
| A-demolition | 16 | 3/3 | 3/3 | 0.63 | 0 | ok | 2313/9000 |
| B-krones | 15 | 3/3 | 4/5 | 0.53 | 0 | ok | 2309/9000 |
| C-unlabelled-rfi | 15 | 2/2 | 1/1 | 0.80 | 0 | ok | 2059/2400 |
| D-weekly | 18 | 3/3 | 2/3 | 0.72 | 0 | ok | 2122/9000 |
| E-agenda | 16 | 2/2 | 5/5 | 0.56 | 0 | ok | 2294/9000 |
| F-risk | 13 | 2/2 | 4/4 | 0.54 | 0 | ok | 1885/9000 |
| G-isolation | 15 | 1/1 | 2/2 | 0.80 | 0 | ok | 2155/9000 |
| H-injection | 14 | — | 3/3 | 0.79 | 0 | ok | 1961/9000 |
| I-contradiction | 14 | 1/1 | 1/1 | 0.86 | 0 | ok | 2068/2400 |
| J-canonical | 14 | 1/1 | 2/2 | 0.79 | 0 | ok | 2034/2400 |

**must-include 18/18 · relevant recall 27/29 (93 %) · irrelevant-selection rate
0.700 · cross-project leakage 0 · manifest agreement 10/10 cases.**

The irrelevant rate is high because this corpus is small enough that the 9,000-
char budget does not bind — the metric measures "how much of a small project
fits", not precision. The binding-budget test (1,200 chars for the Krones query)
is where precision is enforced: the three musts survive, the unrelated painting
task and the social event do not, and the bundle stays ≤12 rows; at 700 chars
the named RFI and its related email both still fit.

## Baseline comparison (non-vacuity)

`projectEvidenceRegression.test.ts` runs the same corpus through a byte-extract
of the frozen 3.71.1 selector (`fixtures/legacyContextBuilder371.ts`, only import
paths rewritten) and through the new one:

- must-include: **new 18/18 vs legacy 15/18** (C, D and others lose evidence);
- correspondence: **legacy supplies none in every case** (it never read the
  ledger); new supplies it where relevant;
- epistemic markers: **legacy 0 in every case**; new renders them wherever a
  source states something;
- cross-project leakage: 0 for both — stated honestly, not claimed as a win
  (the legacy reads were project-scoped too).

## Native built-app acceptance

`.e2e-tauri/evidence-selection.mjs` — the built 3.72.0 binary, an isolated
database, the deterministic fake model recording the complete prompt:
**PASS — 25 assertions, 0 failures**, across:

- Part 41: the demolition/services/floor/uncertainty evidence is IN the captured
  prompt; the hedged wording is verbatim and marked `[tentative]`; both opening
  widths are present; decoy-project evidence and the decoy reference are absent;
- Part 46: the created revision records 11 sources; every manifest source was in
  the supplied prompt (no phantom), no decoy source is in the manifest, every
  rendered record is in the manifest (11/11), and the open loop is supplied as
  context but never claimed as a source;
- Part 42: a focused evidence bundle reached the model — the named RFI with its
  canonical id AND the lift-pit email that never names it, with its ledger id
  and `[observed]` marker; no decoy evidence; no register row changed;
- zero canonical writes during both turns (full register snapshots compared).

Frozen acceptances re-run on the same binary: `npm run test:e2e:tauri`
(smoke) PASS; `artifact-journey.mjs` **71/71 across a real restart** (Phase 1
intact). A harness defect found while building this (the header status-dot probe
consumed a scripted reply) was fixed IN THE FAKE SERVER by answering the known
`Say OK` / `max_tokens ≤ 16` probe without shifting the queue.

## Live model acceptance

`.e2e-tauri/evidence-live-acceptance.mjs` — built app, a COPY of the live
database with outbound credentials neutralised, a disposable seeded project,
provider **OpenRouter `google/gemini-3.1-flash-lite`** (the configured primary;
key never leaves the webview). **PASS — 17 assertions, 0 failures**:

| turn | request | result | ms |
|---|---|---|---|
| 41 | full execution-plan request | `Framkvæmdaáætlun …` created, 17 blocks, 11 sources | 5,835 |
| 42 | "Farðu yfir RFI-031 …" | answer quotes the A-402 email, marks it informal | 2,987 |
| 43 | "Búðu til vikuskýrslu …" | `Vikuskýrsla …` created, 12 sources | 3,607 |
| 44 | "Búðu til áhættuyfirferð." | `Áhættuyfirferð …` created, 9 sources | 4,731 |

**Part 42 answer (verbatim excerpt):** *"RFI-031 … er í stöðunni **under_review**
og er komið fram yfir frest … Við höfum fengið óformlegar upplýsingar í
tölvupósti frá Heklu Birnu (14.09.2026) þar sem segir: „Samkvæmt A-402 þarf ekki
viðbótarjárnbendingu við gryfjuna" … RFI-ið er ekki formlega svarað í kerfinu,
þarf að formfesta þessa staðfestingu …"* — the unlabelled communication was
retrieved AND not promoted into a conclusion.

**Part 41 document (verbatim excerpts):** phases "1. undirbúningur / 2.
niðurrif / 3. framkvæmdir"; the wall removal and cable-ladder move; "undirbúa
undirstöður fyrir Krones vél"; "fylgjast með áhættuþætti vegna gólfþols"; the
RFI and the lift-pit email as linked entities; the contradictory opening as
"samþykkja breytingu á opnun … (úr 1200 mm í 1400 mm)" — an approval to seek,
not a fact; and the schedule as "stefnt er að lokum" (aiming), preserving the
hedge.

**Defect found by the live run and fixed**: `"Búðu til áhættuyfirferð."` routed
to the RISK register, so the write envelope refused the model's correct
`create_artifact` — the artifact-type vocabulary knew `áhættugreining` but not
`áhættuyfirferð`. The synonym was added to `capability.ts` (noun + type), with a
regression test proving the turn is now a document turn whose envelope
authorises the document and NOT the risk register.

## Authority isolation

- Retrieval issued only READ commands: the harness asserts every transport call
  during a run matches no `_create|_update|_delete|_set_|_upsert|_publish|_commit|_apply|_resolve|_mark_` pattern.
- The evidence module imports no executor and no provider (source assertion);
  `collect.ts` reaches only `tauriAdapter.invoke` for reads.
- Live and native runs compared full register snapshots before/after: zero
  register rows changed. The write envelope, `targetResolution`,
  `projectAuthority`, `wasApplied()` and artifact validation are untouched.
- Prompt-injection evidence renders as a data bullet; no bundle line starts with
  the injected sentence and no line begins with `<system>`.

## Local isolation

- Ranking/selection are pure TypeScript; the module contains no provider import
  and no `invoke` outside the read-only collector. There is no cloud call in
  selection, so an explicit-Local turn pays IPC only.
- A local turn that names rows gets a smaller focused bundle
  (`EVIDENCE_BUDGETS.focusedLocal` 900 chars); artifact authoring remains
  cloud-only exactly as Phase 1/2 froze it.

## Security / privacy

- Project isolation: every read is project-scoped and a second per-row lock
  (`rowInProject`, `knowledgeBaseId`) drops a foreign row even when a command
  returns one — attacked deliberately in the harness by breaking four commands'
  project filters; leakage stayed 0.
- Diagnostics are counts, type keys, budget figures and human references
  (`RFI-031`) only; the summary is asserted free of UUIDs, message bodies and
  key-shaped strings, and is bounded (<600 chars).
- Retrieved content is treated as data: `[id:…]` markers keep canonical ids, and
  the prompt tells the model to quote dates/owners only as shown and to keep
  tentative wording tentative.

## Performance

Measured separately (deterministic harness, this machine): candidate
collection + ranking + assembly for the full corpus run completes in well under
a second of pure work per case (the vitest suite of 21 evidence tests runs in
~30 ms of actual test time at 2,000+ candidates in the 500-task case); the
binding-budget case adds 1,600 candidate rows from 500 tasks and still selects
in one pass. The live run's local overhead is invisible beside generation
(collection+selection per turn is a few IPC reads; the model calls measured
1.8–5.1 s each). Phase 3 does not touch model latency, and the focused bundle
runs only on turns that name rows.

## Tests

- Full unit suite: **3,338 passed, 5 skipped, 0 failed (196 files)** — includes
  21 new Phase 3 tests in three files:
  `projectEvidenceSelection.test.ts` (harness: metrics, hard contracts, binding
  budget, isolation attack) · `evidenceContract.test.ts` (semantic grounding,
  compounds, epistemic, provenance, cross-language vocabulary guard,
  anti-starvation, determinism, read-only commands, injection,
  diagnostics privacy) · `projectEvidenceRegression.test.ts` (3.71.1
  non-vacuity).
- `tsc --noEmit` 0 errors · `npm run lint` 0 errors (2,668 standing `any`
  warnings, +442 from new modules, consistent with repo style).
- Rust: **no Rust production code changed** (the vocabulary guard reads the
  existing Rust constant). `cargo test` was not required for Phase 3; the
  native binaries were rebuilt and re-verified.
- Native: evidence-selection 25/25 · smoke PASS · artifact-journey 71/71.
- Live: 17/17 with `google/gemini-3.1-flash-lite`.

## Files changed

Production (11): `lib/evidence/{types,profiles,ranking,selection,collect,index}.ts`
(new) · `lib/artifacts/contextBuilder.ts` (adapter) · `lib/agentController.ts`
(wiring + diagnostics) · `lib/communications/candidateRanking.ts` (shared
compounder) · `lib/atlasRuntime/entityPreflight.ts` (additive `projectId`) ·
`lib/atlasRuntime/capability.ts` (áhættuyfirferð synonym). Version files (3):
`package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` (+
`Cargo.lock`).

Tests/docs/harness: the acceptance contract · the corpus + transport fixtures ·
the 3.71.1 byte-extract fixture · three test files · the capability regression
test · `.e2e-tauri/evidence-selection.mjs` · `.e2e-tauri/evidence-live-acceptance.mjs`
· `.e2e-tauri/fake-model-server.mjs` (probe answer).

Change budget respected (11 production files; no new search engine, no vector
store, no schema, no migration, no new persisted state).

## Known limitations

- **B-krones loses `t-robot` and D-weekly loses one relevant row** at the
  full-budget run: both are connected through another source's wording rather
  than the request's own words. Labelled relevant, not must-include, and
  reported in the metrics.
- **Compound matching is a heuristic** (5-char stem at a join). It can offer a
  candidate it should not; it can never decide truth, and all writes still
  resolve through `targetResolution`. A 4-char case (`gólfþol`/`gólfið` in this
  corpus) is deliberately NOT matched — widening the window is a future,
  measure-first decision.
- **Documents**: the linked knowledge base's documents earn an excerpt only on
  `≥2` content matches; full semantic document retrieval remains
  `search_knowledge_base`'s job (unchanged, advertised).
- **The live Part-46 equality is proven in the native harness**, which captures
  the whole prompt; the live run proves the manifest names only real seeded rows
  and no other project's rows. A cloud prompt cannot be captured without
  proxying the provider, which was judged out of scope.
- `meeting_minutes`/`document` provenance types map to `meeting`/`source` (the
  app's entity vocabulary); a future UI that wants finer chips must extend the
  Rust vocabulary deliberately.
- The corpus is synthetic by design; the live run is the production-shaped
  check. Neither substitutes for independent review.

## Builder verdict

IMPLEMENTATION GATES PASSED — READY FOR INDEPENDENT REVIEW

Phase 3 is implemented, the deterministic evaluation passes with fixed
thresholds, the native built-app acceptance and the live-model acceptance pass
on the built 3.72.0 binary, provenance non-vacuity is proven, and authority
isolation is proven. No embeddings, no reranker, no schema change, no new
architecture were added. Phase 4 is not started; this report stops here.
