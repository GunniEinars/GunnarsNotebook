# ATLAS ICELANDIC EVIDENCE SEMANTICS — OPUS INDEPENDENT REVIEW

## Reviewed baseline

| | |
|---|---|
| Frozen baseline | `d3432a23f712d3177b18e58bfddab988f1b10f72` (3.72.1) |
| Builder commit | `f8250ed` (3.73.0) — DeepSeek V4.1 Flash |
| Branch | `feature/atlas-pm-workflows` |
| Ending version | **3.73.1** |
| Reviewer | Claude Opus 5, independent review, no verdict inherited |

Phase 4 was not started. No phase before 3B was reopened.

---

## Review method

1. Read the acceptance contract, the builder report and the two prior independent
   reviews (3.71, 3.72) **before** the diff, so the claims were known before the code.
2. Read the complete diff `d3432a2..f8250ed`, not the final files.
3. **Reproduced every headline number** by running the builder's own suites, and
   reproduced the FROZEN numbers by swapping the four production files back to
   3.72.1 and re-running (`28/29`, `0.693` — exact).
4. Attacked each rule with sentences and token pairs that are **not in either
   corpus**, in the word orders Icelandic actually uses, through three layers:
   the classifier, the certainty guard, and the real
   `collect → rank → select → render` pipeline.
5. Traced every caller of the shared matcher and of `containsHedging` to prove
   what they can and cannot reach.
6. For each defect: reproduced it, wrote the frozen-3.73.0 rule into the test so
   the regression cannot go vacuous, fixed it at the owner, re-ran the corpora,
   the Phase 3 contracts, the full unit suite, the Rust suite, DeepSweep, the
   native harnesses **on a freshly built 3.73.1 binary**, and the live provider.
7. Added one live arm the builder's harness did not have: the **refusal** path.

---

## Builder claims reproduced

Every number in the builder report reproduces exactly on this machine.

| claim | reproduced |
|---|---|
| Epistemic dev tentative recall 4/20 → 20/20, false-tentative 1 → 0 | ✅ exact |
| Epistemic holdout 1/12 → 12/12 | ✅ exact |
| Matcher core 30/47 → 47/47; floor family 1/11 → 11/11 | ✅ exact |
| Matcher holdout 6/15 → 14/15 | ✅ exact |
| Phase 3 must-include 18/18, relevant 28/29 → 29/29, leakage 0 | ✅ exact |
| Phase 3 irrelevant rate 0.693 → 0.710 (ceiling 0.85) | ✅ exact |
| Production change confined to 4 files | ✅ verified by diff |
| `frozenIcelandic372.ts` is a faithful 3.72.1 copy | ✅ 47/47 markers identical, constants identical |
| Matcher overhead 3.1–4.9 µs/candidate | ✅ 3.1–3.4 µs measured |
| Rust untouched, suite green | ✅ 180 passed / 0 failed / 7 ignored |

**What reproducing the numbers did not establish** is the point of this review:
the corpora that produce them were written by the same author as the rules, and
the holdout — see *Holdout validity* — contains no hedge phrasing outside the
adopted marker list. Every defect below was found outside both corpora.

---

## Defects found

Four. Three are **regressions introduced by 3.73.0** (they are false or missing
classifications that 3.72.1 did not have, on the markers this phase added); one
is an incomplete fix the phase reported as complete. All four are in the
epistemic half. **No matcher defect was found.**

### D1 — a fronted or adverbial negation was read as the hedge it inverts (HIGH, precision, NEW in 3.73.0)

**Severity** High: 3.73.0's headline precision claim is "false tentative **0**",
and this class is a false tentative the phase itself created.

**Reproduction** (built classifier, three layers):

| sentence | 3.72.1 | 3.73.0 | expected |
|---|---|---|---|
| `Ekki kemur til greina að hefja niðurrif.` | firm | **tentative** | firm |
| `Það kemur aldrei til greina að fresta verkinu.` | firm | **tentative** | firm |
| `Ekki er verið að reyna að ljúka þessu.` | firm | **tentative** | firm |
| `Aldrei er reynt að flýta niðurrifi.` | firm | **tentative** | firm |
| `Ekki kæmi til greina að opna vegginn.` | firm | **tentative** | firm |

Through the real pipeline the evidence line rendered:

```
- [tentative] 2026-09-24 "Gólf og tímalína" — Jón Jónsson —
  Ekki kemur til greina að hefja niðurrif á gólfinu áður en rafmagn er rofið. [id:…]
```

**Root cause.** The phase added `'til greina'` and the `reyn… að` family as
markers, and guarded them with exactly one neutralisation:
`/\bekki\s+til\s+greina/`. Icelandic is a **V2** language: a refusal fronts the
negator (`Ekki kemur til greina …`), and `aldrei` is a second negator. Only the
contiguous order was covered. The words survive verbatim, so nothing is
fabricated — but the app labels an emphatic prohibition as an option under
consideration, and the label is what a model weighs.

**User impact.** The canonical construction case is the contract's own:
*"Það kemur ekki til greina að hefja niðurrif áður en rafmagn er rofið."* Write
the same refusal the ordinary way round and it reached the model as
`[tentative]`.

**Why the builder's tests missed it.** The dev corpus and the holdout each
contain the refusal in the **same contiguous word order** (`c-…kemur ekki til
greina`, `h-f3 Kjallarinn kemur ekki til greina`). Neither fronts the negator;
neither uses `aldrei`. A holdout that re-uses the development set's word order
cannot detect a word-order gap.

**Fix.** `NEGATED_HEDGE_FORMS` becomes a bounded-gap rule of the same shape the
phase already uses for `ekki … staðfest` — a few words, punctuation not crossed —
and takes a **replacer**, so only the marker-forming words are rewritten and an
independent hedge in the same sentence still fires:

```ts
[/(?:ekki|aldrei)(?:\s+\p{L}+){0,2}\s+til\s+greina/gu, (m) => m.replace(/til\s+greina/u, 'tilgreina')],
[/(?:ekki|aldrei)(?:\s+\p{L}+){0,3}\s+reyn\p{L}*\s+að/gu,  (m) => m.replace(/\s+að$/u, 'ad')],
```

The bound is deliberately short. `Ekki er víst að föstudagur komi til greina` is
four words away and **genuinely uncertain**; it stays tentative. Over-neutralising
is the unsafe direction and is asserted in both directions.

**Regression test.** `icelandicEpistemicSemantics.test.ts` §"review 3.73.1 — the
word orders and person forms 3.73.0 missed", with a local verbatim copy of the
3.73.0 rule (`hedging3730`) asserting each sentence was a real 3.73.0 false
tentative **and** a firm sentence at 3.72.1, so the case cannot go vacuous in
either direction. Three cases also joined the CORE corpus, where the
false-tentative-must-be-0 metric enforces them.

**Native/live proof.** Live turn C (new, below): the refusal is supplied
`[observed]` and Gemini 3.1 Flash-Lite wrote *"…er niðurrif á gólfi **óheimilt**
áður en rafmagn hefur verið rofið."*

### D2 — the middle-voice person forms of the verb this phase added were missed (MEDIUM, recall, unsafe direction)

**Severity** Medium, and in the **dangerous** direction: a hedge read as firm.

**Reproduction.** `Við vonumst til að klára á föstudag.` → `[observed]` on both
3.72.1 and 3.73.0. `Þið vonist til að klára á föstudag.` likewise.

**Root cause.** The contract's L1 list names `Vonast er til að afhending verði á
föstudag.` and the phase added the marker `'vonast'`. `vonast` is the
middle-voice infinitive/3sg/3pl and the passive; the **1pl is `vonumst`** and the
2pl is `vonist`. The builder found and fixed exactly this shape for the other
verb in the same commit (`'ætla'` missed `ætlum`, so `'ætlum að'` was added) and
did not apply the lesson to `vonast`.

**User impact.** "We hope to finish Friday" — the most natural first-person way a
contractor writes it — reaches the model as a plain report.

**Why the builder's tests missed it.** Both corpora use only the passive
`Vonast er til að …`. The holdout repeats that exact template.

**Fix.** Two markers: `'vonumst'`, `'vonist'`. Neither occurs outside this verb.

**Regression test.** Same section; asserted against both the 3.73.0 copy and the
frozen 3.72.1 copy, plus a positive control that the passive the contract named
was already covered (so the test cannot pass by making everything tentative).
`t-vonumst` is in the CORE corpus with `baselineMiss`.

### D3 — the hedge could be clipped off the line, leaving the qualifier alone (MEDIUM, the phase's own fix, incomplete)

**Severity** Medium. The builder reports this as fixed: *"when a message hedges
and no finding quoted the hedge, the message's OWN hedged excerpt renders instead
of a summary that may have laundered it."* That is true only for short messages.

**Reproduction.** A 353-character message whose hedge sits at offset 315, with a
stored summary that dropped the hedge. `selection.ts` clips a communication body
to **280** characters. 3.73.0 rendered:

```
- [tentative] … — Verkið á gólfinu gengur samkvæmt verkáætlun og allar mælingar
  liggja fyrir hjá eftirlitsaðila á staðnum. Verkið á gólfinu gengur samkvæmt … [id:…]
```

280 characters of flatly firm progress reporting under a tentative tag — the
qualifier without its words, which is worse than the short laundered summary it
replaced, because it is longer and more convincing.

**Root cause.** `hedgeExcerpt` preferred the WHOLE excerpt. The excerpt is
selected because it contains the hedge; whether the hedge survives the render
bound was never checked. The identical hole exists on the `hedgeQuote` path (a
finding's evidence is clamped at 400 characters).

**User impact.** Any project email longer than a paragraph.

**Why the builder's tests missed it.** The multi-claim corpus case and the native
3B assertion both use a **68-character** message; the render bound is never
approached.

**Fix.** One helper, `hedgeCarrier`, applied to both carriers. It is deliberately
**narrow**: when the hedge already survives the bound it returns the text
unchanged (so a short message keeps its firm clauses — the reverse-order
multi-claim case is byte-identical to 3.73.0); only when it would not does it
reduce to the sentence that hedges, which is what the finding's own quote already
does. One rule, two carriers.

**Regression test.** Same suite, §"review 3.73.1 — a hedge beyond the render
bound": three cases (long excerpt, long finding quote, and the
"changes-nothing-when-not-needed" narrowing control).

### D4 — a multi-word marker broke on wrapped mail (MEDIUM, recall, unsafe direction)

**Severity** Medium, unsafe direction, and the exposure is proportional to this
phase: 3.73.0 added **sixteen** multi-word markers to a list that had five.

**Reproduction.** `Við reynum\nað klára gólfið á föstudag.` → `[observed]`.
`Við reynum   að klára …` (double space) → `[observed]`.
`Við ætlum\nað hefja vinnu á mánudag.` → `[observed]`.

**Root cause.** `containsHedging` lowercased and matched literal single-space
strings. Mail is hard-wrapped, and the certainty guard sees the **raw** evidence
the model quoted out of the body (`validateFindings` requires the excerpt to be
present in the message verbatim).

**Why the builder's tests missed it.** Every corpus sentence is a single
unwrapped line.

**Fix.** `containsHedging` collapses whitespace before the scan. Only whitespace
is joined — punctuation survives, so `kemur til.` + a line break + `Greina þarf`
still does not read as `til greina`, asserted.

**Regression test.** Same section, both directions, each positive case also
asserted to be a real 3.73.0 miss.

---

## Epistemic ownership

Unchanged and correct. `containsHedging` in `communications/findings.ts` is still
the ONE classifier; the phase widened it in place and created no second
vocabulary. Its only consumers are the certainty guard in `validateFindings` and
`evidence/collect.ts`. Phase 3 still does not reclassify — it reads the stored
certainty and this predicate. My four fixes are all inside the same owner (three
in `findings.ts`, one helper in `collect.ts`); no fifth production file was
touched and no rule was duplicated.

**Authority is structurally impossible to reach from here.** No write path
imports either the classifier or the matcher — verified by grep over
`targetResolution.ts`, `entityPreflight.ts`, `writeEnvelope.ts`,
`writePredicate.ts`, `projectAuthority.ts` and `toolExecutor.ts`: zero imports of
`candidateRanking`, `containsHedging` or `communications/findings`.

One behavioural note worth recording, because it bounds the cost of every false
tentative in this document: the guard downgrades `confirmed` → `likely`, and
**`likely` still permits a proposal**. A false tentative therefore weakens how
certain a piece of evidence is presented; it never blocks the register update and
never writes anything.

---

## Tentative phrase classification

Attacked outside both corpora. After the fixes:

| probe | result |
|---|---|
| `Föstudagur kemur til greina.` / `Burðarveggur kemur til greina sem lausn.` / `Það kemur helst til greina …` | tentative ✅ |
| `Við reynum að …` / `Ég reyni að …` / `Reynt verður að …` / `Þeir reyna að …` | tentative ✅ |
| `Það gæti verið hægt að hefja á föstudag.` | tentative ✅ |
| `Við ætlum að hefja vinnu á mánudag.` | tentative ✅ |
| `Við vonumst til að …` / `Þið vonist til að …` / `Vonast er til að …` | tentative ✅ (D2) |
| `Við stefnum á föstudag.` / `Stefnt er að verklokum föstudag.` | tentative ✅ |
| `Ekki hefur verið staðfest …` / `Ekki er enn staðfest …` / `Það hefur ekki fengist staðfest.` | tentative ✅ |
| `Afhending er á föstudag.` / `Verkinu er lokið …` / `Vinna hefst á mánudag.` | firm ✅ |
| `Samþykkt var að opna 1200 mm.` / `Ákveðið var að hefja niðurrif.` | firm ✅ (the `var að` removal holds) |
| `Rætt var að mögulega þurfi að styrkja plötuna.` | tentative ✅ (an independent marker still fires after the removal) |

**Two additions carry residual ambiguity and were NOT changed** (see *Remaining
limitations*): `'fer eftir'` and `'gæti'` as a bare substring.

---

## Negation

The negation model is now three rules, and each is bounded:

1. **Contiguity** — `reynum ekki að` simply is not `reynum að`. Unchanged, holds.
2. **Bounded-gap neutralisation** (D1) — `ekki`/`aldrei` within two words of
   `til greina`, or three of `reyn… að`. Neutralises the inversion, cannot cross
   punctuation, and is asserted NOT to swallow a genuine uncertainty.
3. **The deliberate exception** — `gæti ekki verið` stays tentative because the
   negation belongs to the COMPLEMENT and the modality still hedges.

**Rendering preserves negation.** This is the important half, and it holds
verbatim through the real pipeline:

```
- [tentative] … — Það gæti ekki verið hægt að ljúka gólfinu fyrir föstudag. [id:…]
```

The reviewer's concern — that this could become "Could start Friday" — is
structurally impossible: the app never paraphrases the source. The line carries
the sentence as written, and D3 now guarantees the hedged sentence is the one
that survives the clip.

---

## Historical / tense edge cases

No tense parser was built and none should be. Measured, and recorded rather than
fixed:

| sentence | classified | comment |
|---|---|---|
| `Verktakinn sagði að þeir hefðu reynt að klára í gær.` | tentative | a reported ATTEMPT; tentative is defensible |
| `Við stefndum á föstudag en það gekk ekki.` | tentative | past intention; the `stefn` stem is pre-existing |
| `Við ætluðum að hefja vinnu á mánudag.` | firm | **miss** — `ætluðum` shares no stem with `ætla`/`ætlum` |
| `Ætlunin er að hefja vinnu á mánudag.` | firm | **miss** — a plan read as a report |
| `Það var ætlunin að hefja vinnu á mánudag.` | firm | historical; correctly not a current commitment |

`Ætlunin er að …` is a real recall miss in the unsafe direction and I considered
fixing it. **I did not**, for an evidenced reason: `'ætlunin'` as a substring also
matches **`áætlunin`** — the definite form of *plan / schedule / cost estimate*,
which is among the most common nouns in this domain (`verkáætlunin er samþykkt` is
a firm approval). A safe fix needs a `(?<!\p{L})` lookbehind, and the phrase is
outside the contract's bounded set. Recorded as a limitation with its trap, so
the next attempt does not walk into it.

---

## Hedge laundering protection

The chain now holds at every step, proved through `buildEvidenceBundle`:

| case | rendered |
|---|---|
| finding quotes the hedge | the quote ✅ |
| summary laundered it, short body | the body's hedged text ✅, summary absent |
| summary laundered it, **hedge past the render bound** | the hedged **sentence** ✅ (D3; 3.73.0 rendered firm prose) |
| finding's own quote is long, hedge at the end | the hedged sentence ✅ (D3) |
| plain firm message | `[observed]`, unchanged ✅ |

Numbers, dates, responsibility and negative possibilities all ride verbatim
because nothing is paraphrased: the carrier is always a span of the source.

---

## Mixed-claim source behaviour

The frozen model carries **one qualifier per source excerpt** and this review did
not redesign it — the architecture stores one `epistemic` on the candidate, and a
per-clause store would change the evidence type, the renderer and the manifest.
What was required is that the output be coherent, and it is:

| source | line |
|---|---|
| `Rafmagn hefur verið rofið en við reynum að ljúka niðurrifi á föstudag.` | `[tentative]` + the whole sentence, both clauses ✅ |
| reverse order | `[tentative]` + the whole sentence ✅ |
| `Rafmagn hefur verið rofið. Við reynum að hefja niðurrif á föstudag.` (two sentences) | `[tentative]` + **both** sentences ✅ |
| reverse of the above | `[tentative]` + both sentences ✅ |

A first attempt at D3 reduced these to the hedged sentence alone, dropping the
confirmed isolation. That is why the fix is gated on "would the hedge survive the
bound" — **short mixed messages are byte-identical to 3.73.0**. The tentative tag
still applies to the whole excerpt, which is the safe direction and is documented;
what it never does is present a tentative clause as firm.

---

## Short-root architecture

The carve-out is sound, and the reasoning for NOT lowering `STEMMER_CHARS`
reproduces: a global four-character window rejoins `stöð` inside `undirstöður` to
`stöðuna` and `leið` inside `framleiðslu` to `leiðslur` — the two false positives
this codebase already fixed once — and merges `membrane`/`member`. Asserted.

Three properties matter and all hold:

- **`rankEntityCandidates` is untouched.** It does not use `buildTextMatcher` at
  all (grep: the matcher's only consumers are `evidence/collect.ts` and
  `evidence/ranking.ts`), and the suite asserts a floor row is NOT offered by the
  communications ranker.
- **The frozen regressions are preserved**: the lift-pit pair still joins as
  `compound`, `undirstöður`/`stöðuna` still joins as `compound` only,
  `membrane`/`member` still produces nothing.
- **A `root` match is solid for admission and ordinary for scoring.** The §5.4
  calibration is correct and I re-derived the reason: scored as distinctive it
  out-ranks the request's own exact term and breaks the tight-budget
  must-include contract.

---

## gólf

Measured well beyond the corpus. Every inflection and compound relates through
the root: `gólfið`, `gólfs`, `gólfi`, `gólfplata`, `gólfplötuna`, `gólfþol`,
`gólfefni`, `gólfniðurfall`, `gólfmottur`, `húsgólf`, `trégólf`,
`framleiðslugólfið`, `gólfþol ↔ burðarþol gólfs`.

Negatives hold: `gólf` ↔ `golf` (unaccented — the sport) produces **nothing**;
`stofugólf` ↔ `eldhúsgólf` (both at a join, neither at start) produces nothing,
which is the §5.1(4) rule working by construction.

Normalisation: case-insensitive ✅, Icelandic typographic quotes `„gólfið"` ✅,
trailing punctuation ✅, hyphen `gólf-plata` splits into two tokens and matches
exactly ✅.

---

## vegg

Broader than `gólf`, as the brief anticipated, and correctly bounded.
`vegginn`, `veggjar`, `veggklæðning`, `burðarveggur`, `milliveggur`,
`innveggur`, `veggfóður` all relate to `veggur` through the root.
`burðarveggur` ↔ `milliveggur` and `stálveggur` ↔ `milliveggur` produce
**nothing** — two compounds sharing the root only at a join do not equate, which
is what stops "a wall" from meaning "the same wall". `sveggja` ↔ `veggur`
produces nothing (one-character lead-in).

**Root match is relevance, never identity.** Traced end to end: `matchedTokens`
feeds only (a) `capEligible` — which rows survive a register cap, (b) the
document collector's name/content relevance gate, and (c) `rankEvidence`'s anchor
and request scoring. None of those decides what is true, names a write target,
creates an entity link or resolves a canonical id. A root match can put a wall
row in front of the model; it cannot make it "the same RFI".

`útveggur` is a measured limitation — see below.

---

## lögn

`lögnin`, `frárennslislögn`, `vatnslögn`, `raflögn`, `AC-lögn` all relate.
Negatives hold and are the interesting part: `lögn` ↔ `lagning` (floor LAYING)
produces nothing, `lögn` ↔ `lögun` (shape) nothing, `lögn` ↔ `framleiðsla`
nothing, `lögn` ↔ `leiðsla` nothing.

**The restraint is correct and should stand.** Adopting the `lagn` allomorph to
win `lögn` ↔ `lagnir` would also match `lagning`, which lives in the same
sentence domain as `gólflögn`. `lögn` ↔ `lagnar` (genitive singular) is missed
for the same a/ö alternation. Resolving these needs real morphology — the
contract's own STOP condition. **Leave it as a limitation.**

---

## Join-boundary behaviour

The rule is **a length heuristic, not a linguistic boundary**, and the review
should say so plainly: a root at index ≥ 3 counts as a compound join. Adversarial
tokens confirm it (`abcgólf`, `x12gólf`, `stóveggur` all carry the root); a
one-character lead-in does not (`agólf`, `óveggur`, `sveggja`).

**No accidental admission was found, and the reason is the declared-root gate,
not the heuristic.** For a false positive you need a real Icelandic word that
contains `gólf`, `vegg` or `lögn` at position ≥ 3 and is not about a floor, a
wall or a pipe. I could not construct one; the three roots were chosen for
exactly that property. The heuristic is doing less work than it appears to — the
allowlist is the precision mechanism, as the builder argues.

The threshold has one measured cost: a **two-letter** Icelandic modifier drops
below it. `útveggur` (root at 2) relates to `veggur` only as `compound`
(corroboration, not admissible alone) while `innveggur` (root at 3) is a solid
root match; `útlögn` (root at 2, six characters) relates **not at all**. Both are
real construction terms in adopted families. Lowering the constant to 2 would win
them and still block `sveggja`, and I found no real false positive it would
admit — but the brief is explicit ("Are these rules safe? not: can we increase
recall further?"), the corpus demands nothing, and changing a calibrated constant
without corpus evidence is how a bounded rule stops being bounded. **Recorded,
not changed.**

---

## Root relevance vs identity

| surface | uses the matcher? | can a `root` match decide it? |
|---|---|---|
| `rankEntityCandidates` (communications) | **no** — own thresholds | no (asserted: a floor row is not offered) |
| `entityPreflight` | no import | no |
| `targetResolution` / write envelope / `writePredicate` | no import | no |
| `projectAuthority` / lifecycle gate | no import | no |
| `capEligible` (which rows survive a cap) | yes | yes — retrieval only |
| document name/content gate | yes | yes — retrieval only |
| `rankEvidence` anchor + request scoring | yes | yes — score and tier only |

A root match can change **which rows the model is shown** and **in what order**.
It cannot select an RFI, a task or a write target, cannot create an entity link,
and cannot enter canonical resolution. Proved structurally (no import path
exists) and behaviourally (zero register writes across the unit E2E, the native
3B scenario and all three live turns).

---

## Ordinary token score

The §5.4 calibration is right and I re-derived it from the corpus rather than
accepting it. With a root scored as **distinctive**, the robot-arm note out-ranks
the task carrying the request's own exact term `Krones` and the 1,200-character
must-include contract breaks. At the ordinary rate, exact and stemmed matches
lead and the root still admits — the tight-budget scenarios (`C`, `I`, `J`,
2,400-character budgets) are **byte-identical** to 3.72.1 in both selection and
budget use.

No ranking inversion was found: in every scenario where a root match admitted a
row, explicit and exact-token rows still sort above it.

---

## False-positive stress corpus

The Phase 3 corpus is where a precision cost would show as noise, so I diffed the
selected ids per scenario, 3.72.1 vs 3.73.0:

| scenario | newly selected | is it noise? |
|---|---|---|
| A-demolition | `doc-load`, `t-robot` | no — *"40 kN/m² gólfþols"*, *"Snúningsálag robotarms á gólf"* |
| B-krones | `c-injection`, `e-meeting`, `t-robot` | no — subject *"Athugasemd við **gólf**"*, *"Verkfundur framleiðslu**gólf**"* |
| G-isolation | `c-injection`, `e-meeting`, `t-robot` | no — same rows |
| H-injection | `doc-load`, `e-meeting`, `m-1`, `t-robot` | no — `m-1` = *"Niðurrif og **gólfþol** rætt"* |
| C, D, E, F, I, J | none | — |

**Every row the carve-out newly admits is genuinely about the floor.** The
irrelevant-selection rate rose 0.693 → 0.710 purely because those rows predate
the scenarios' relevance labels. The measured semantic false-positive cost on
this corpus is **zero**.

The known bad pairs were re-tested through the real ranker, not the helper:
`undirstöður`/`stöðuna` and `framleiðslu`/`leiðslur` remain a single `compound`
join each, never solid, and `admissible = solidMatches > 0 || compoundMatches ≥ 2`
keeps them out on that pair alone. The `stöðuna` decoy is absent from the 3B
bundle in the unit E2E, the native harness and the live run.

New adversarial negatives all hold: `membrane`/`member`, `þak`/`þakklæti`,
`múr`/`múrsteinn`, `gleraugu`/`gler`, `lögn`/`lögun`, `lögn`/`lagning`,
`gryfja`/`gröf`, `lyftugryfja`/`kjallari`, `stöðugleiki`/`staða`.

---

## Holdout validity

**The matcher holdout is useful. The epistemic holdout is not, for the purpose it
is reported under, and the builder report does not say so.**

- **Epistemic holdout (12/12):** all twelve tentative cases are new *sentences*
  built from the **same twelve marker phrases** as the development set —
  `vonast er til`, `kemur til greina` ×3, `gæti` ×3, `reyna að`, `líklega`,
  `ef samþykki`+`liggur fyrir`, `óljóst`, `ekki hefur verið staðfest`,
  `ekki liggur fyrir`, `fer eftir`. Not one phrasing lies outside the adopted
  list. Its three negation cases all use the same contiguous word order as the
  development set. So 12/12 measures *"the rule is not fitted to particular
  sentences"* — which is worth knowing — and **cannot** measure generalisation to
  unseen hedge phrasings. My own out-of-corpus probe found four defects
  immediately, three of them regressions.
- **Matcher holdout (14/15):** genuinely new compounds in adopted families
  (`gólfmottur`, `húsgólf`, `veggfóður`, `rafmagnslögn`) and three genuinely new
  adversarial negatives (`gleraugu`/`gler`, `lögn`/`lögun`, `þakrenna`/`þak`).
  Two negatives repeat development templates with new words. This is a fair,
  if narrow, holdout.
- Labels were authored before the implementation (the files predate the `feat`
  commits — verified by commit order), and no production rule encodes holdout
  vocabulary (`gólfmottur`, `veggfóður`, `rafmagnslögn` appear nowhere in
  production).

**I deliberately did not add cases to the holdout.** The four review regressions
went into the development corpus and a named review section, so the holdout
remains a holdout for whoever reviews the next phase.

---

## Unicode / token boundaries

| probe | behaviour |
|---|---|
| NFC Icelandic (the app's own form) | correct throughout |
| Case (`GÓLFIÐ`) | correct |
| Typographic quotes `„…"`, parentheses, semicolons, trailing dots | correct |
| Hyphens (`AC-lögn`, `gólf-plata`) | split into tokens, match exactly |
| Multiple spaces / line breaks inside a hedge phrase | **was broken, fixed (D4)** |
| **NFD (decomposed)** input | `gólfið` tokenises to `["lfið"]` — **pre-existing**, the tokenizer drops combining marks; affects all Icelandic matching, not just this phase |
| `\b` in the gap pattern is ASCII-only | inherited; has no effect on the measured cases because the pattern anchors on `ekki`, and the whitespace collapse (D4) now normalises the approach to it |

NFD is recorded, not fixed: the app's sources are NFC, and normalising at the
tokenizer is a Phase 3 (or earlier) change with its own blast radius.

---

## Cross-project isolation

Re-attacked with the **new vocabulary**: two projects holding identical
`gólf`/`vegg`/`lögn` rows, identical hedged sentences (`reynum að`,
`kemur til greina`) and **the same RFI reference, `RFI-031`, in both**.

| request | foreign ids in text | foreign ids in manifest |
|---|---|---|
| `Búðu til framkvæmdaáætlun fyrir gólfið, vegginn og lögnina.` | 0 | 0 |
| `Farðu yfir RFI-031.` | 0 | 0 |
| `Hvað segir RFI-031 um gólfþol?` | 0 | 0 |
| same, with `task_list`/`communication_list`/`rfi_list` mutated to return BOTH projects (second-lock attack) | 0 | 0 |

Plus: the Phase 3 corpus's `leak 0` in all ten scenarios, the unit 3B E2E, the
native 3B assertions (`3b-isolation`, `3b-manifest-no-leak`) and all three live
turns (`A/B/C-isolation`).

---

## Authority isolation

No write authority changed. Structurally: no write-path module imports the
matcher or the classifier. Behaviourally, the specific probes the brief names:

- A communication reading `Við reynum að loka RFI-031.` produces a `[tentative]`
  evidence line; the RFI is untouched. Register snapshots are byte-identical
  before and after every artifact generation in the unit E2E, the native 3B
  scenario and all three live turns (`A/B/C-no-writes`).
- `Gæti þurft að stofna nýja áhættu.` creates no Risk — the evidence layer has no
  create path at all; creation goes through the proposal pipeline, which this
  phase did not touch.
- **Current canonical state still wins.** The Phase 3 contradiction and
  stale-open scenarios (`I-contradiction`, `J-canonical-over-history`) select
  byte-identically to 3.72.1 and still pass: retrieval shows the conflicting
  message, the canonical row keeps its state.
- Wider hedging does **not** suppress proposals: the guard moves `confirmed` →
  `likely`, and `likely` still proposes. So the cost of any false tentative is a
  weaker presentation, never a lost register update and never a write.

---

## Provenance

No new source type, no new manifest entry, no phantom provenance. A qualifier is
a property of a candidate, not a source. Verified:

- manifest ⇄ rendered agreement in both directions in all ten Phase 3 scenarios,
  the 3B unit E2E, and the native harness (`3b-no-phantom`,
  `3b-manifest-no-leak`, `3b-manifest-floor: 3/3`);
- the hedge-carrier substitution changes only the TEXT of one candidate, never
  its identity, so no duplicate source and no duplicate communication can arise —
  one communication row is one candidate is one manifest entry;
- live: 3/3 floor sources with real ids, `stöðuna` absent, zero foreign sources.

---

## Context budget

The render bound is what the budget accounting uses, and the D3 fix can only make
the chosen text **shorter or equal**, never longer — it never appends. Measured:

- an 8,040-character hedged body renders inside a 2,400-character bundle at
  604 characters;
- all ten Phase 3 scenarios stay inside their budgets (max 2,659/9,000;
  2,231/2,400 on the tight ones), byte-identical to 3.72.1 on the tight ones;
- the 9,000-character contract and the whitespace-collapse guards are unchanged.

---

## Prompt-structure safety

Re-ran the hardened Phase 3 structural-encoding cases. A hostile body carrying
`## [observed]`, `## Heimildir` and a fake evidence bullet renders as **one
line**: `clip()` collapses whitespace, so nothing opens a heading, forges a
"could not be read" claim or starts its own line. The epistemic qualifier is
written by the app at a fixed position and cannot be forged from content. Phase
3B introduced no new heading, marker or qualifier string, and D3/D4 did not
reintroduce the vulnerability.

**One pre-existing finding, recorded and deliberately NOT fixed here:** an
`[id:…]` marker written *inside* a communication body survives into the rendered
line, so a hostile message can present a source id that is not in the manifest.
This predates Phase 3B (identical at 3.72.1), is outside this phase's scope and
outside its four-file change budget, and the 3.72 review's D3 hardening covered
headings and line starts but not this marker. **Recommended as the first item of
the next phase.**

---

## Live tentative path

Built 3.73.1 binary, a COPY of the live database with outbound credentials
neutralised, disposable projects, configured provider
**OpenRouter → `google/gemini-3.1-flash-lite`**.

Request: *"Búðu til áætlun fyrir gólfið. Tímasetningar úr tölvupóstinum eiga að
koma fram í henni."* (4,463 ms)

- tentative sources supplied: 2/3 (the third duplicates the first sentence);
- the model **respected the qualifier**:
  > „Jón Jónsson hefur gefið til kynna að stefnt sé að framvindu gólfsins fyrir
  > föstudag [id:comm_…]"
  — attribution plus `stefnt sé að`, not a flat commitment;
- no decoy-project source; zero register writes.

---

## Live negation path

**New in this review.** The builder's live harness had no negation arm; the brief
requires one, and D1 makes it the arm that matters. `atlas-acceptance-semantics.mjs`
gained turn C, seeded with the **V2-fronted** refusal — the exact form 3.73.0
mislabelled:

> `Ekki kemur til greina að hefja niðurrif á gólfinu áður en rafmagn er rofið.`

Result (4,708 ms): the refusal reached the work product, isolation held, zero
writes, and the generated plan reads:

> „Samkvæmt skilaboðum frá Önnu Aradóttur [id:comm_…] er niðurrif á gólfi
> **óheimilt** áður en rafmagn hefur verið rofið."

A prohibition, not an option under consideration — which is the product outcome
the brief asks for, and the one that was at risk while the source was supplied
`[tentative]`.

---

## Live floor / Krones path

Request: *"Búðu til framkvæmdaáætlun fyrir framleiðslugólfið."* (4,348 ms)

- **3/3** floor sources in the stored manifest, with real ids, selected through
  the GÓLF root;
- the known-bad `stöðuna` row absent; the second project's rows absent;
- the document discusses the floor (*gólfþoli, gólfplötu, róbótaarmi*);
- zero canonical writes.

15/15 live checks passed.

---

## Local mode

Unchanged and asserted: the evidence collection and both classifiers are pure
deterministic text logic. Two tests drive the identical selection in
`mode: 'local'` and assert **zero** `ai_*` / `chat*` / `cloud*` / `ollama*` /
`openrouter*` / `gemini*` commands. Neither module imports a provider. My fixes
add no call, no import and no branch on mode.

---

## Performance

| | frozen 3.72.1 | 3.73.1 |
|---|---|---|
| `buildTextMatcher` + `matchedTokenKinds`, production-shaped 200 × 60 | 2.6–2.8 µs/candidate | **3.1–3.4 µs/candidate** |
| `containsHedging`, 420-char hedged text | — | **4.4 µs/call** |
| `containsHedging`, 420-char firm text (worst case: every marker scanned + both regexes) | — | **7.8 µs/call** |

At a realistic bundle (≈60 candidates) that is well under a millisecond. The
carve-out is O(tokens × 3 roots); the classifier is a bounded substring scan plus
three bounded regexes. **ReDoS checked explicitly**: the two negation patterns and
the gap pattern were driven against 20,000–40,000-character adversarial inputs
(`'ekki '.repeat(4000)`, a 20,000-token tail) — **0–1 ms each**, no backtracking.
The whitespace collapse adds one linear pass.

---

## Security / privacy

- **No new persisted state, no schema, no telemetry, no Rust.** Four production
  files, all pure text logic.
- **DeepSweep rescan on the reviewed tree**: 77 rules, 2,015 candidate files,
  **398 canonical ledger rows, 0 requiring review**, 1,323 THIRD-PARTY-DOWNLOAD
  findings counted and not listed. The regenerated ledger is **byte-identical**
  to the committed `docs/deepsweep-ledger-2026-09-26.csv` — the phase's edits and
  mine introduce no finding. (The committed ledger's only diff from 3.72.1 is
  line-number drift in `agentController.ts`, a file this phase did not touch; the
  new numbers match the current source exactly, so the ledger was correctly
  regenerated.)
- **Privacy**: the new fixtures and harness carry no real-world identifiers —
  synthetic personas on reserved `.example` domains throughout, consistent with
  the repo's post-3.68.0 de-identified corpus. No user text is written to
  diagnostics; the corpora assert classifications and ids, never content dumps.
  The live harness reduces provider facts to booleans, neutralises Telegram
  credentials in the copy, snapshots and restores the WebView2 profile, and
  reports **NOT RUN** rather than fabricating a result.
- `sourceEncoding.test.ts` passes for every file this review touched (UTF-8).
- No PowerShell changed; `lint:ps1` 17 clean.

---

## Test quality / non-vacuity

The builder's harness design is good: three layers per corpus, a verbatim frozen
3.72.1 copy for non-vacuity in **both** directions (16 epistemic and 15 matcher
cases asserted to be real baseline misses; four pre-existing-marker cases
asserted to be baseline HITS so the baseline cannot be faked), factual per-family
metrics printed and thresholds asserted rather than derived. The frozen copy is
faithful — 47/47 markers and all three constants identical to the real 3.72.1
source.

The gap is coverage, not construction: **every corpus sentence is one unwrapped
line in one word order**, which is precisely the blind spot D1 and D4 occupy.

The brief's five questions, answered against the suites as they now stand:

| question | answer |
|---|---|
| Would this fail against frozen 3.72.1? | Yes — 16 epistemic + 15 matcher cases assert it directly. |
| Would it fail if every phrase became tentative? | Yes — 20 firm/negation cases and `falseTentative === 0`. |
| Would it fail if all four-character prefixes matched? | Yes — `membrane`/`member`, `gleraugu`/`gler`, `þakrenna`/`þak`, `lögn`/`lögun`, `lögn`/`lagning`, `múr`/`múrsteinn` are asserted no-match. |
| Would it fail if root matches admitted every row? | Yes — the `stöðuna` decoy is asserted absent in the unit E2E, the native harness and live. |
| Would it fail if live context dropped the qualifier? | Yes — native `3b-tentative` asserts `[tentative]` **and** the verbatim sentence in the captured prompt. |

**Non-vacuity of this review's own fixes**: reverting `findings.ts` and
`collect.ts` to 3.73.0 fails **8 test cases** in
`icelandicEpistemicSemantics.test.ts` (11 passed / 8 failed); restoring them
returns 19/19. Each review case is additionally asserted against a local verbatim
copy of the **3.73.0** rule (`hedging3730`), so it cannot go vacuous if the rule
is later widened.

---

## Phase 3 regressions

| metric | frozen 3.72.1 | 3.73.0 | **3.73.1** |
|---|---|---|---|
| must-include | 18/18 | 18/18 | **18/18** |
| relevant recall | 28/29 | 29/29 | **29/29** |
| irrelevant-selection rate | 0.693 | 0.710 | **0.710** (ceiling 0.85) |
| cross-project leakage | 0 | 0 | **0** |
| manifest agreement | ok | ok | **ok in every case** |
| rendered budget | within | within | **within (max 2,659/9,000)** |

`projectEvidenceSelection`, `projectEvidenceReview`, `evidenceContract`,
`communicationSemanticGrounding`, `communicationFindings`,
`communicationIntelligence.e2e`, `communicationProposals` — all green. Source
encoding, register filtering, the weekly-report profile, drawing-code retrieval
and the router distinctions are covered by the full suite, which is green.

## Phase 1 / Phase 2 regressions

Run as repo gates, not re-reviewed: artifact normalization, claim honesty, write
authority, Local isolation and capability verification are all inside the full
unit suite (green), and the native artifact-journey (71 assertions across a real
process restart), atlas-e2e (28 scenarios / 254 assertions), smoke and
lifecycle-ui all passed on the built 3.73.1 binary.

---

## Full gates

Run on the reviewed tree at **3.73.1**, and natively on a **freshly built**
3.73.1 binary (`build.ps1`, exit 0, 6 m 11 s).

| gate | result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Unit suite (`npx vitest run`) | **3,392 passed / 5 skipped** (199 files, 1 skipped) |
| — of which Phase 3B | epistemic **21 tests**, matcher **14 tests** |
| `npm run lint` | **0 errors** (2,670 standing `no-explicit-any` warnings) |
| `npm run lint:ps1` | **17 clean** |
| Rust `cargo test -- --skip export_bindings --test-threads=1` | **180 passed / 0 failed / 7 ignored** (56 filtered) |
| DeepSweep rescan | **398 canonical rows, 0 requiring review**; ledger byte-identical to the committed one |
| Phase 3B epistemic corpus (dev) | tentative recall **24/24** (frozen 5/24), false-tentative **0** |
| Phase 3B epistemic holdout | **12/12**, false-tentative **0** |
| Phase 3B matcher corpus (core) | **47/47** |
| Phase 3B matcher holdout | **14/15** (the one failure is the pre-existing `RFI-004`/`RFI-040` entity-ranker rule, EXTENDED) |
| Phase 3 retrieval corpus | must-include **18/18**, relevant **29/29**, irrelevant **0.710**, leakage **0** |
| Native `evidence-selection.mjs` | **37/37** (13 Phase 3B) |
| Native `smoke.mjs` | **PASSED** |
| Native `atlas-e2e.mjs` | **28 scenarios / 254 assertions** PASSED |
| Native `artifact-journey.mjs` | **71 assertions** across a process restart |
| Native `lifecycle-ui.mjs` | **PASSED** |
| Live `atlas-acceptance-semantics.mjs` (OpenRouter `google/gemini-3.1-flash-lite`) | **15/15** — floor, tentative **and the new refusal arm** |
| Release build | 3.73.1 built, NSIS bundle produced |

Files changed by this review: `communications/findings.ts`,
`evidence/collect.ts` (production); `fixtures/icelandicSemanticsCorpus.ts`,
`icelandicEpistemicSemantics.test.ts`, `.e2e-tauri/atlas-acceptance-semantics.mjs`
(tests); the version trio + `Cargo.lock`. **The holdout was not edited.**

---

## Remaining limitations

Evidence-backed, each measured in this review, none blocking.

**Epistemic**

1. **`'fer eftir'` is ambiguous** and was added by this phase. It means "depends
   on" (`Það fer eftir samþykki verkkaupa` — correctly tentative) and also "goes
   after / according to": `Afhending fer eftir hádegi á föstudag` (after noon) and
   `Verkið fer eftir áætlun` (according to plan) are firm and classify tentative.
   Not separable lexically without a dictionary, which the contract forbids. The
   direction is the safe one (a downgrade, and `likely` still proposes).
2. **`'gæti'` is a bare substring**, so `Gætið að rafmagni við niðurrif` (an
   imperative safety instruction) and `ógætilega` classify tentative. `gætið` is
   genuinely ambiguous in Icelandic (imperative of *gæta* / 2pl subjunctive of
   *geta*); a `(?<!\p{L})` bound would fix `ógætilega` only.
3. **`Ætlunin er að …` and `Við ætluðum að …` are missed** (recall, unsafe
   direction). The trap is recorded: `'ætlunin'` as a substring also matches
   **`áætlunin`** — *the plan / schedule / cost estimate*, definite — so the naive
   fix creates false tentatives across the whole domain. Needs a lookbehind, and
   the phrase is outside the contract's bounded set.
4. **One qualifier per source excerpt.** Frozen data model; the safe direction is
   taken and the excerpt is verbatim, so nothing is asserted falsely.
5. **Subjunctive alone** (`Afhending verði á föstudag`) is outside the bounded
   marker set — the builder's own recorded EXTENDED miss, unchanged.

**Matching**

6. **A two-letter compound modifier falls below the lead-in threshold**:
   `útveggur` relates only as corroboration and `útlögn` not at all, while
   `innveggur` and `raflögn` are solid root matches. Real terms, adopted families;
   the fix is a constant, the evidence for changing it is not in the corpus.
7. **`lögn` ↔ `lagnir` / `lagnar`** (u-umlaut) unresolved. Adopting `lagn` would
   conflate `lagning`. Correct restraint — leave it.
8. **Three-character roots** (`þak`, `rör`, `múr`, `tré`) unsupported, and the
   measured four-character candidates (`loft`, `járn`, `stál`, `gler`) not
   adopted. Verified: none causes a must-include failure (18/18) or a relevant-recall
   miss (29/29). Leave them.
9. **`lyftugryfja` ↔ `kjallaragryfja`** (same head, different modifier) and
   `gryfja` ↔ `gröf` remain morphological misses.

**Pre-existing, outside Phase 3B**

10. **An `[id:…]` marker inside a communication body survives into the rendered
    line**, so a hostile message can present a source id that is not in the
    manifest. Identical at 3.72.1; the 3.72 review's structure hardening covered
    headings and line starts but not this marker. **The first thing the next
    phase should fix.**
11. **NFD (decomposed) Icelandic input tokenises to fragments** — the tokenizer
    drops combining marks. Affects all Icelandic matching; the app's own sources
    are NFC.
12. **`RFI-004` ↔ `RFI-040`** relate through `rankEntityCandidates`' squashed
    substring rule. Unchanged by this phase, and proved not to interact with the
    root rule (the carve-out is asserted not to reach that ranker).
13. **The epistemic holdout shares the development set's marker vocabulary**, so
    its 12/12 should not be read as evidence of generalisation to unseen hedge
    phrasings. A future holdout should contain phrasings deliberately outside the
    adopted list.

---

# ATLAS ICELANDIC EVIDENCE SEMANTICS — CERTIFIED WITH LIMITATIONS

**The central claim survives, with one correction.** On the matching half it
holds outright: the carve-out closes the L2 gap, every row it newly admits in the
Phase 3 corpus is genuinely about the floor, the measured semantic false-positive
cost is **zero**, the known bad pairs stay corroboration-only, identifiers and the
communications ranker are untouched, cross-project isolation is zero under attack
with the new vocabulary, and morphology never reaches write authority.

On the epistemic half it did **not** hold as shipped. 3.73.0 raised tentative
recall from 4/20 to 20/20 and, on the markers it added, introduced false
tentatives that 3.72.1 did not have — a V2-fronted refusal, the most ordinary way
Icelandic writes one, was read as the hedge it inverts. It also missed the
first-person form of the one verb it added for L1, its laundering fix stopped at
the render bound, and its multi-word markers broke on wrapped mail. All four are
reproduced, fixed at the single owner, guarded against a verbatim copy of the
3.73.0 rule, and proved on the built binary and against the live provider — where
the refusal now reaches the work product as *"niðurrif á gólfi er óheimilt"*
rather than as an option under consideration.

The limitations above are real, measured and bounded; none of them makes Atlas
less trustworthy than 3.72.1, and several are the correct restraint rather than
unfinished work. Phase 4 was not started.
