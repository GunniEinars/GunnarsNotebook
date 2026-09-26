# Phase 3B — Icelandic Evidence Semantics — Acceptance Contract

> Written BEFORE the implementation, per the development method. This document
> defines correctness; the implementation does not get to define its own.
> Baseline: **3.72.1** (`d3432a23f712d3177b18e58bfddab988f1b10f72`), branch
> `feature/atlas-pm-workflows`.
> Frozen prior phases: Phase 3 (`docs/ATLAS_PHASE_3_PROJECT_EVIDENCE_ACCEPTANCE.md`,
> independent review `docs/ATLAS_3_72_OPUS_REVIEW.md` — CERTIFIED WITH
> LIMITATIONS), Phase 2, Phase 1. None is reopened.
> The two limitations this phase exists to close are the review's **L1**
> (three common Icelandic hedges render as `[observed]`) and **L2** (a
> four-character Icelandic root cannot be joined: `gólf` / `gólfþol` /
> `gólfið` are three stems; the B-krones `t-robot` miss).

## 0. Why this phase exists

Phase 3's independent review certified the evidence architecture with two
limitations that are materially relevant to Atlas's actual Icelandic
construction use:

- **L1 — epistemic language.** `kemur til greina`, `reynum að` and `gæti verið`
  are rendered `[observed]` when they are tentative. A PM writing "Við reynum
  að klára á föstudag" must not become "Verkinu lýkur á föstudag" in a work
  product.
- **L2 — short Icelandic construction roots.** The five-character stem cannot
  relate `gólf` / `gólfið` / `gólfþol` / `gólfplata`, and the compound rule
  requires the shorter token to be ≥5 characters, so a floor-related row whose
  only connection is *gólf* is unreachable (the review's remaining B-krones
  miss).

## 1. Scope

**In scope:**

1. Bounded improvement of the ONE hedging classifier
   (`communications/findings.ts::containsHedging`) with the L1 phrasings, their
   bounded grammatical variants, and a bounded negation rule so an obvious
   inversion (`kemur ekki til greina`) is not read as the hedge it inverts.
2. A bounded **compound-only carve-out** in the ONE shared token matcher
   (`communications/candidateRanking.ts`): a small, declared set of
   four-character construction roots, matched only when a token carries the root
   at its start (or when the other token carries it at its start) — never a
   global stem-length change.
3. Two hand-labelled deterministic corpora (epistemic language; construction
   morphology), each split into a development set and a holdout written before
   implementation, plus a frozen-3.72.1 baseline copy for non-vacuity.
4. Qualifier preservation verification through the real pipeline
   (communication → candidate → ranking → rendering → final context), and
   qualifier-attachment safety for mixed firm/tentative messages.
5. Native (built-app) acceptance for the brewery floor scenario and the
   tentative scenario, and live-model acceptance when credentials are available.

**Out of scope, explicitly (STOP conditions — Part 49):**

- A general Icelandic NLP subsystem, morphological analysis, a large hand-written
  dictionary (hundreds of words), a third-party NLP engine, embeddings, an LLM
  classifier, a semantic reranker, a translation API.
- Changing `STEMMER_CHARS` (the global minimum root length) or any other global
  matching constant.
- Changing Phase 3 ranking arithmetic, admission rules, budget allocation,
  provenance semantics, write authority, lifecycle gating, the communications
  ranking thresholds (`rankEntityCandidates`), the entity preflight, or any
  canonical write path.
- Attachment ingestion, Artifact freshness, automatic Artifact updates, Phase 4.

## 2. Standing principles (inherited, not weakened)

1. Retrieval broadens EVIDENCE, never AUTHORITY. Morphology never enters write
   target resolution.
2. One owner per rule: one hedge classifier, one token matcher. No second
   vocabulary, no forked matcher.
3. No second project truth; no new persisted state, no schema, no cache.
4. Deterministic: no model call, no provider call, Local == Cloud.
5. Degradation is honest and unavailable sources are named.

## 3. Audit — where the two behaviours live (recorded before implementation)

| concern | owner | consumers |
|---|---|---|
| tentative / observed for a communication | `containsHedging` in `lib/communications/findings.ts` (marker list, substring, case-insensitive) | (a) `validateFindings` certainty guard: `confirmed` → `likely` when the model's own chosen evidence hedges; (b) `evidence/collect.ts::communicationCandidate`: `epistemic = hedged ? 'tentative' : 'observed'` and the verbatim hedge quote |
| token matching | `lib/communications/candidateRanking.ts` (`tokenize`, `stemToken` = 5-char prefix, `buildTextMatcher`, `tokenMatchKind`, `matchedTokens`, `matchedTokenKinds`) | evidence ranking (`evidence/ranking.ts`), evidence collection (`capEligible`, documents, `anchorSearchTerms`), and — by its own copy of the rules, deliberately — `rankEntityCandidates` for communications |

Findings carried into the design:

- Phase 3 does **not** reclassify epistemic state: it reads the stored
  certainty and `containsHedging` verbatim. There is no third opinion to fix —
  the owner itself is widened, in place.
- The 5-character stem is used by BOTH the prefix rule and the compound-window
  rule. Lowering it globally would (a) make the compound window four characters
  (`stöð` inside `undirstöður` would equal the stem of `stöðuna`) and (b) merge
  English pairs the current comment names (`membrane` / `member`). The carve-out
  therefore touches the **compound path only** and leaves the prefix stem at 5.
- `rankEntityCandidates` deliberately does not use the compound rule ("one owner
  of the RULES, two consumers with their own thresholds"). The carve-out must
  not change the communications ranking; its corpus is tuned separately.

## 4. Corpus A — epistemic Icelandic

File: `src/renderer/tests/fixtures/icelandicSemanticsCorpus.ts` (development)
and `src/renderer/tests/fixtures/icelandicSemanticsHoldout.ts` (holdout).

Categories use the frozen vocabulary of `lib/evidence/types.ts`
(`confirmed | observed | inferred | tentative | unknown`) and the frozen
certainty vocabulary of `lib/communications/types.ts`
(`confirmed | likely | watch | uncertain`). **No new epistemic category is
invented.** A communication is never `confirmed` (that state belongs to
canonical rows); a firm statement in a message is `observed`, and the
"confirmed" category below measures the certainty guard, which is where a
model's `confirmed` claim on firm evidence must survive and on hedged evidence
must be downgraded to `likely`.

| name in this corpus | meaning | measured as |
|---|---|---|
| `confirmed` | a firm statement of fact or decision | certainty guard keeps `confirmed`; evidence line `[observed]` |
| `observed` | a plain report of what a source says, no hedge | certainty guard keeps `confirmed`; line `[observed]` |
| `tentative` | the source hedges | certainty guard downgrades to `likely`; line `[tentative]` |
| `conditional` | contingent language not yet decided | mapped to `tentative` (the existing architecture treats `að því gefnu` / `ef allt gengur` as hedges; a conditional outcome is not settled) |
| `unknown` | nothing established by the sentence itself | mapped to `tentative` only when the sentence is an explicit lack-of-confirmation; otherwise no marker fires (the architecture has no sentence-level `unknown`; a canonical row's absent status is where `unknown` already lives) |

Cases (CORE; the fixture carries the exact sentences, variants and labels):

- **Confirmed:** `Afhending er á föstudag.` · `Samþykkt var að opna 1200 mm gat.`
  · `RFI-031 hefur verið svarað.` · `Verkinu er lokið.` · `Styrking samkvæmt
  A-402 hefur verið samþykkt.` plus variants.
- **Observed:** `Á vettvangi sást sprunga í plötunni.` · `Rafmagnsstigi liggur
  með veggnum.` · `AC lögn er fest við vegginn.` · `Vatn sást við
  lyftugryfjuna.`
- **Tentative (the L1 set):** `Við stefnum á föstudag.` · `Föstudagur kemur til
  greina.` · `Við reynum að klára fyrir föstudag.` · `Þetta gæti verið tilbúið
  í næstu viku.` · `Líklega þarf að styrkja plötuna.` · `Mögulega þarf að færa
  rafmagnsstigann.` · `Við ætlum að reyna að ljúka þessu á morgun.` · `Það
  gæti þurft viðbótarstyrkingu.` · `Vonast er til að afhending verði á
  föstudag.` plus tense/person variants from the bounded set
  (`ég reyni að`, `við reynum að`, `reynt verður að`, `gætum`, `gætu`,
  `stefnt er að`, `við stefnum að`).
- **Conditional / unknown:** `Ef samþykki fæst verður opið stækkað.` · `Ekki
  hefur verið staðfest hvort platan þoli álagið.` · `Óljóst er hvort loka þurfi
  allri framleiðslunni.` · `Það fer eftir samþykki verkkaupa.` · `Ekki liggur
  fyrir hvort búnaðurinn komi á föstudag.`
- **Negation / contrast (firm; must NOT be tagged tentative):** `Ekki er gert
  ráð fyrir afhendingu á föstudag.` · `Það kemur ekki til greina að hefja
  niðurrif áður en rafmagn er rofið.` · `Við reynum ekki að klára þetta í
  þessari viku.` · and the one deliberate exception by design: `Það gæti ekki
  verið hægt að halda framleiðslu gangandi.` — negation of the COMPLEMENT, the
  modality `gæti` still hedges, so this one IS tentative.
- **Multi-claim:** `Rafmagn hefur verið rofið en við reynum að ljúka niðurrifi
  á föstudag.` — the frozen data model carries ONE qualifier per source
  excerpt (documented; not redesigned here). The safe behaviour is required:
  the message is `[tentative]`, and the verbatim hedged clause is what renders,
  never a laundered summary ("Niðurrif hefst á föstudag").

### 4.1 Epistemic acceptance thresholds

Measured three ways, all deterministic: (1) the classifier itself, (2) the
certainty guard through `validateFindings`, (3) the real evidence path
(`collectProjectEvidence` → candidate → rendered line).

| metric | CORE requirement | holdout requirement |
|---|---|---|
| tentative recall (tentative cases reported hedged, all three paths) | **100 %** (every L1 phrase and variant is binding) | ≥ 90 % |
| false tentative (firm/confirmed/observed cases tagged tentative) | **0** | **0** |
| negation inversions (the four Part 7 sentences classified per the labels above) | **all correct** | all correct |
| regressions on the frozen Phase 3 epistemic cases (`c-hedge`, `c-contradiction`, `c-stale-open`) | **0** | — |

The `unknown` row of the table: the bounded markers may only add tentative-ness
for the explicit lack-of-confirmation phrasings listed; nothing else may change.

## 5. Corpus B — Icelandic construction morphology

File: same two fixtures; a labelled pair corpus (`textA`, `textB`, expected
relation, binding class). Sentence-level cases accompany the token pairs.

Expected relation values:

- **`match`** — the two sides must relate through the shared matcher (any kind).
- **`no-match`** — no relation of any kind may be produced.
- **`corroboration-only`** — the pair may join through the pre-existing generic
  five-character compound window (Phase 3's "a join is corroboration, not a
  reason"), but must never produce a solid (exact/stem/root) match and must not
  admit a row on its own, proved end-to-end through the real ranker.

### 5.1 Matching rule constraints (the carve-out)

1. `STEMMER_CHARS` stays 5. No global lowering of the minimum root length.
2. The carve-out lives in the compound path of the ONE matcher
   (`tokenMatchKind`/`buildTextMatcher`); `rankEntityCandidates` is not changed.
3. The declared roots are **four characters**, at most **twelve**, each a core
   construction noun, each tied to a corpus family that demands it. Declared
   spelling variants are allowed only for a real, regular alternation
   (`lögn`/`lagn` is the a→ö u-umlaut; `lagnir` is the plural of `lögn`). No
   per-word dictionary beyond the declared set.
4. A token "carries" a root when the token equals the root or begins with it
   (at start), or contains it at a later position (at a join). Two tokens match
   on a shared root **only when at least one side carries it at token start**.
   Consequence, by construction: two compounds that merely share a root at a
   join (`burðarveggur` / `milliveggur`) do NOT equate.
5. A root match is a **solid** signal (the same weight class as a shared word),
   because the root is allowlisted and high-specificity; the generic five-
   character window remains `compound` (corroboration). A new match kind
   `'root'` carries this distinction to callers.
6. Exact identifiers (`RFI-031`, `A-402`, `Krones`, `DN100`) and 3-character
   roots are outside the carve-out; identifiers keep exact/squashed matching.

### 5.2 Required labels (binding)

**Floor family (Part 10) — all `match`, CORE:**

| pair | relation |
|---|---|
| `gólf` ↔ `gólfið` | match |
| `gólf` ↔ `gólfplata` | match |
| `gólf` ↔ `gólfþol` | match |
| `gólf` ↔ `gólfefni` | match |
| `gólfplata` ↔ `gólfplötuna` | match (pre-existing stem) |
| `gólfþol` ↔ `burðarþol gólfs` | match (both tokens carry GÓLF at start) |

**Wall family (Part 11) — CORE:** `veggur`↔`vegginn`, `veggur`↔`veggjar`,
`veggur`↔`burðarveggur`, `burðarveggur`↔`burðarvegginn` (`match`);
`burðarveggur`↔`milliveggur` (`no-match` — the Part 11 caution, by
construction §5.1(4)).

**Pipe family (Part 12) — CORE:** `lögn`↔`lögnin`, `lögn`↔`frárennslislögn`,
`lögn`↔`vatnslögn`, `lögn`↔`AC-lögn`, `lögn`↔`lagnir` (`match`);
`framleiðslu`↔`leiðslur` (`corroboration-only`).

**Foundation / structural (Part 13) — CORE:** `undirstaða`↔`undirstöður`↔
`undirstöðuna` (`match`, pre-existing stem); `undirstöður`↔`stöðuna`
(`corroboration-only`).

**Pit family (Part 14) — CORE:** `gryfja`↔`gryfjuna`,
`lyftugryfja`↔`lyftugryfjuna`, `gryfja`↔`lyftugryfja`,
`lyftugryfja`↔`kjallaragryfja` (`match`, pre-existing compound window — the
Phase 3 success must be preserved). The required negatives protect the Part 14
caution that shared LOCATION vocabulary is not equivalence:
`lyftugryfja`↔`kjallari` (`no-match` — "the basement" is a different word and
no relation may be inferred), `gryfja`↔`gröf` (`no-match` — an inflection pair
the frozen matcher already cannot join; recorded as a known morphological
miss, not a defect). Note the deliberate limit, recorded: when a row IS
lexically a `gryfj…` word it will relate (corroboration at most); the matcher
is retrieval relevance, never identity, and never feeds write resolution
(§2.1, Part 34).

**Reinforcement / demolition / electrical (Parts 15–17) — CORE:** `styrking`↔
`styrkja`↔`styrkt`↔`burðarstyrking` (`match`), `járnbending`↔`járnbenda`
(`match`), `styrking`↔`járnbending` (`no-match`), `niðurrif`↔`niðurrifsverk`
↔`niðurrifið` (`match`), `framkvæmd`↔`framkvæmdir`↔`framkvæmdaáætlun`
(`match`), `rafmagnsrof`↔`rafmagnsstigi` (`match` — retrieval relevance, not
semantic identity; pre-existing), `rafmagnsrof`↔`rafmagnslögn` (`match`).

**Mixed language (Part 18) — CORE:** the fixture's sides each contain the
Icelandic term, and the English words around it must not break the match —
`Krones gólfþol`↔`Styrkja þarf gólfið` (`match`, through `gólf`);
`robot arm álag`↔`Álag á gólfplötu` (`match`, through `álag` + `gólf`);
`cable ladder`↔`Rafmagnsstigi liggur með veggnum.` (`match`, through
`rafmagnsstigi`); `gólffrávik`↔`gólfplata` (`match`, through the root);
`machine anchors í gólfi`↔`Festingar í gólfplötu` (`match`, through
`festingar`/`gólf`). Deliberately recorded: no English→Icelandic translation
bridge is built — an English-only side relates only through the Icelandic
terms the fixture actually shares.

**Codes (Part 19) — CORE:** `RFI-031`, `A-402`, `M-101`, `Krones`, `DN100`
match EXACTLY (written form, hyphens and spaces interchangeable as today) and
never through the stem/root rules: `RFI-031`↔`RFI-310` no-match; `A-402`↔
`A-402` match; `DN100`↔`DN100` match; `M-101` in text matches the token.

**Stress negatives (Part 37) — CORE `no-match` (any kind) unless stated:**

- `membrane` ↔ `member` (the English pair the 5-char stem deliberately protects).
- `gleraugu` ↔ `gler` — hmm: `gleraugu` starts with the root `gler` only if
  `gler` is declared (it is not, in the adopted set) → no-match; recorded.
- Same-suffix pairs: `stöðugleiki`/`staða` (`no-match`), `hitastig`/`stigi`
  (`corroboration-only`, pre-existing window `astig`/`stigi`? — authored by
  measurement in the fixture).
- Same short prefix, unrelated meaning: authored in the fixture with measured
  labels (`stöng`/`stöðugleiki`, `þak`/`þakklæti` — the 3-char traps that stay
  outside the carve-out and must remain `no-match`).

### 5.3 Matcher acceptance thresholds

| metric | CORE | holdout |
|---|---|---|
| required `match` positives | **100 %** | ≥ 90 % |
| required `no-match` negatives violated | **0** | 0 |
| required `corroboration-only` pairs escalated to solid | **0** | 0 |
| required `corroboration-only` pairs admitted end-to-end on that pair alone | **0** | 0 |
| frozen baseline non-vacuity | every CORE positive fails against the frozen 3.72.1 rule copy; every new negative is genuinely new (the frozen rule did not already satisfy it for the wrong reason) | — |
| Phase 3 corpus regression (`projectEvidenceSelection`, `projectEvidenceReview`) | the frozen contracts — must-include, forbidden, leakage = 0, manifest agreement — unchanged; relevant recall may only improve | — |
| cross-project leakage (new floor decoys in a second project) | **0** | 0 |

### 5.4 Amendment — recorded during implementation, before the final gates

Two decisions changed from the pre-implementation text, each forced by measured
corpus evidence and each narrowing (never widening) the phase:

1. **No spelling variants; the declared set is exactly `gólf`, `vegg`, `lögn`.**
   §5.1(3) admitted a variant pair for a real alternation and named
   `lögn`/`lagn`. Implementation evidence rejected it: the `lagn` spelling would
   also match `lagning` (floor LAYING — `gólflögn` vs `gólfLagning` live in the
   same sentence domain), which is exactly the same-prefix/unrelated-meaning
   false positive this phase exists to avoid. `lögn`↔`lagnir` is therefore a
   **recorded extended miss** (u-umlaut), and `lögn`↔`lagning` a CORE
   `no-match`, both in the corpus. Nothing else changed in the rule.
2. **A root match is solid for ADMISSION, scored at the ordinary token rate.**
   §5.1(5) said "same weight class as a shared word". The Phase 3 Krones corpus
   disproved the scoring half: scored as a distinctive token, the robot-arm note
   (a root match) out-ranked the task matching the request's own exact term
   `Krones`, and the reviewed must-include contract for a 1,200-character budget
   broke. A root relates a compound COMPONENT to the request (`gólfþol` to
   `gólfið`) — weaker evidence than sharing the word itself — so it is
   admissible on its own (what the L2 fix needs) and scored at the ordinary rate
   (`requestTokenCommon`), exactly the tier the module already documents for
   corroborating joins. With this calibration the Phase 3 corpus returns to its
   frozen contracts and its relevant recall improves 27/29 → 29/29 (the two
   review-recorded misses are found).

## 6. Cross-project safety (Part 35)

Project isolation is re-attacked with the NEW vocabulary: a second project holds
the same floor terms, the same RFI reference and the same tentative phrases.
Every bundle run in the corpus harness and the native harness asserts ZERO
foreign ids in the rendered text AND in the manifest. The collector's second
per-row lock and the transport-level unscoped-command attack are both re-run.

## 7. Provenance and source semantics (Parts 44, 30)

- No new source type, no new manifest entry, no phantom provenance: a tentative
  classification changes a qualifier, never provenance.
- The new match kind affects SELECTION only. The manifest continues to equal
  the rendered evidence exactly (existing non-vacuity tests re-run).
- The floor evidence selected by the carve-out appears in the manifest exactly
  as any other rendered row (native assertion).

## 8. Prompt-structure safety (Part 36)

New phrases and matcher work must not reintroduce structure forgery: the
existing encoding tests (`sourceEncoding.test.ts`) and the selection's
whitespace-collapse guards are re-run, and the corpus's adversarial strings are
checked to render as one line each. No new heading, marker or qualifier string
is introduced by this phase.

## 9. Performance (Part 45)

The carve-out and the marker additions are O(tokens × roots) with roots ≤ 12 and
marker matching unchanged in shape (substring scan; one bounded regex
neutralisation on a shorter string). Measured before/after on a
production-shaped candidate set (the brewery corpus + the large-project
fixture): assert the added cost is reported (no micro-optimisation unless the
number justifies it).

## 10. Native built-app acceptance (Part 41)

Extend `.e2e-tauri/evidence-selection.mjs` (deterministic fake-model server,
disposable DB, the built binary):

1. Seed the floor evidence sentences from the brief —
   `Meta þarf gólfþol áður en Krones búnaður er festur.`,
   `Styrkja þarf gólfið undir róbótaarmi.`,
   `Álag á gólfplötu vegna snúningsálags þarf staðfestingu.` — plus decoys, in
   TWO projects with near-identical wording.
2. Drive a real artifact-generation turn (`Búðu til framkvæmdaáætlun fyrir
   framleiðslugólfið ...`).
3. Assert on the CAPTURED prompt: the floor evidence is present; the decoy
   project's rows are absent; a tentative sentence carries its qualifier.
4. Assert the created revision's `source_manifest` contains the floor sources
   and no foreign id.
5. Assert zero canonical writes (register counts unchanged).

## 11. Live acceptance (Parts 42–43), mandatory when credentials are configured

Through the built binary, the configured provider, a DISPOSABLE seeded project
and a COPY of the database with outbound credentials neutralised:

- **Tentative:** evidence `Við reynum að ljúka niðurrifi fyrir föstudag.` /
  `Föstudagur kemur til greina.` / `Þetta gæti verið tilbúið í næstu viku.`;
  ask for a work product; inspect the captured bundle and the generated
  Artifact. The model must receive the correct qualifier; generated content
  must not turn tentative claims into confirmed statements. If the model still
  writes flat prose, the report must distinguish model-generation behaviour
  from Phase 3B classification (the deterministic classifier is not changed to
  compensate for one model's prose).
- **Floor:** ask a floor/Krones question or request; verify the floor evidence
  is supplied, unrelated evidence excluded, the manifest accurate, and zero
  canonical writes.
- If no key is available, record **NOT RUN** with the reason. Never invent
  numbers.

## 12. Stop conditions

Stop and report (do not widen) if safe improvement requires: full Icelandic
morphological analysis, a dictionary beyond the declared bounded set, a
third-party NLP engine, embeddings, a model reranker, a new language service, a
change to `STEMMER_CHARS`, a change to the communications ranking, or any
production change beyond roughly 8–10 files.

## 13. Change budget

Production files expected: `communications/findings.ts`,
`communications/candidateRanking.ts`, and (only if a corpus case proves it
necessary) `evidence/collect.ts` for hedge-quote fallback. Everything else is
fixtures, tests, docs and one native harness. Tripwire: a new language module,
a dictionary file, or a matcher fork means STOP.

## 14. Versioning, commits, verdict

Builder version **3.73.0**, bumped only after the two corpora exist, the
baseline is measured, the deterministic implementation passes, the holdout
passes, the Phase 3 regressions pass, the native brewery scenario passes, and
the live run is passed or honestly recorded NOT RUN.

Conceptual commits: `docs(atlas)` contract → `test(atlas)` corpora + baseline →
`feat(atlas)` epistemic classification → `feat(atlas)` short-compound matching →
`test(atlas)` acceptance + native → `release` 3.73.0 + builder report.

The builder may conclude only
`IMPLEMENTATION GATES PASSED — READY FOR INDEPENDENT REVIEW` or
`IMPLEMENTATION BLOCKED`. Then STOP — Phase 4 is not started.
