# ATLAS 3.79.4 — INDEPENDENT ADVERSARIAL REVIEW (DeepSeek Flash)

**Scope:** the DeepSeek implementation at HEAD `10911f6` (`879c87b` + `10911f6`), baseline
`373dabc` — the `artifact` action-fence fix and the five live defects behind it.
**Executing reviewer:** DeepSeek Flash (`deepseek/deepseek-flash`), fresh context, no shared
session with the builder. The brief prescribes this file name; the model attribution line is the
honest one.
**Method:** inspect the exact diff, reproduce every claimed behaviour through the real production
paths, attack the six focus areas, then drive the BUILT binary and the real provider. Nothing in
the builder report, commit messages, comments or tests was accepted as evidence.
**Result:** three real production defects found and fixed (one HIGH, two MEDIUM), plus a
build-blocking encoding defect repaired in the unfinished working-tree patch. All mandatory gates
re-run on the final `3.79.5` binary: green. Full disclosure of what was and was not proven below.

---

## 1. Repository state — verified, and what HEAD did not contain

```
10911f6 docs(atlas): record the 3.79.4 implementation commit hash …   ← HEAD
879c87b fix(atlas): the real Icelandic survey request created nothing … (3.79.4)
373dabc docs(atlas): record the review commit hash in the 3.79.2 GLM review report  ← baseline
```

The committed diff (19 files, +2,504/−109) matches the brief's description of 3.79.4. **But the
working tree was not clean.** Uncommitted on top of HEAD:

* an unfinished 3.79.5 patch in `atlasRuntime/writeEnvelope.ts` (a per-op publish prohibition) plus
  its tests in `artifactFence3794.test.ts`;
* a version bump to `3.79.5` in four manifest files, written through a BOM-adding encoder with
  `Cargo.toml` re-encoded as CP1252 (`â€”` in four comment lines);
* one unrelated pre-existing untracked doc (`ATLAS_3_77_REAL_PROJECT_STARTUP_AUDIT.md`).

The unfinished patch was treated as untrusted work under review, not as evidence. Its defect claim
was independently reproduced against the committed module before it was adopted (D1 below). Its
encoding damage was reproduced as a hard build failure (D4 below) and repaired.

## 2. The six focus areas — verdicts

### AREA 1 — EXECUTION BOUNDARY: can arbitrary code fences become executable?

**Attacked:** `typescript`, `javascript`, `sql`, `markdown`, `text`, `yaml`, `python`, `banana`,
`toolkit`, plus case variants and prefix variants (`Action`, `JSON`, `actionable`, `action_x`,
`json5`), plus whitespace names (` json`, ` ac`, `\tjson`), numeric/underscore/punctuated names
(`123`, `_x`, `sql; drop table x`) and a Unicode continuation (`toolé`).

* The nine names the brief lists are **not executable on either reader** — verified in TypeScript
  (`hasActionFence` / `parseActionFences` / `maskForeignNamedFences` / the real
  `AgentController.parseToolCalls` / the capability probe) and in Rust (`parse_action_blocks_rust`),
  with a flat `{"tool":"delete_task","id":"x"}` body so the fallback tolerance could not excuse a
  miss.
* **Two boundary divergences were found and fixed (D2).** The renderer executed a body inside
  ` ```123 `/` ```_x `/` ```sql; drop ` (its "named fence" test required a letter-initial ASCII
  token), while the routed Rust reader executed a body inside ` ``` json `/` ``` ac ` (it decided
  recognition by trimming the info line, while its fence parser required the raw prefix). Both
  readers now apply ONE predicate. Post-fix probes: every named shape masked, zero dispatch; bare
  fences and unfenced JSON still dispatch (the 4B tolerance is untouched).

### AREA 2 — AUTHORITY: recognition of an artifact fence must never grant write authority

* **"Do not create a Work Product."** — refused. Reproduced through the real executor: the
  bare-document call is blocked with `metadata.notApplied` and no `artifact_create` IPC is issued.
  (The committed 3.79.4 added the `artifact` group to the prohibition vocabulary; it works.)
* **"Create a draft but do not publish it."** — **was NOT enforced in 3.79.4.** `publish_artifact`
  was ALLOWED on that sentence, and on `"Búðu til drög en ekki birtu hana."`,
  `"Do not publish the Work Product yet."` and `"Birtu þetta ekki."` — reproduced side by side
  against the committed module. Found and fixed (D1).
* **Quoted/source text does not grant authority.** A `[DOCUMENT: …]` block carrying a
  `{"tool":"create_rfi",…}` example is stripped by `extractCleanMessage` before classification
  (the 3.78.1 rule); the envelope does not see it. The real survey request keeps its create and
  refuses its publish.
* **Foreign-project visual evidence remains rejected.** Driven through the real executor with the
  resolver answering `not_authorized`: `"Image evidence … names a source that is not in this
  project's documents … Nothing was changed."`, `notApplied: true`, zero create IPC.
* **App-owned text is not authority.** The visual-evidence discipline block rode the turn message
  into routing in 3.79.4; it is now stripped before `classifyTurn` / `routeCapability` /
  `deriveWriteEnvelope` (verified end-to-end on the composed Notebook message). The strip itself
  over-reached and was hardened (D3).

### AREA 3 — BARE ARTIFACT → CREATE: representation only?

* The conversion fires **only for a fence NAMED `artifact`** and only for the
  `{title|name, blocks}` shape with no tool key. A bare document inside ` ```action `, ` ```json `,
  ` ```tool ` or ` ```ac ` executes nothing (probed). A `json`-fenced document cannot manufacture a
  create.
* **No authority is manufactured:** on "Do not create a Work Product." the call is refused; on
  edit-only turns (`"Bættu atriði við gátlistann í skjalinu."` → `documentOps: {edit}`;
  `"Breyttu skjalinu…"` → notebook/update scope) the create is refused; on the publish-only
  canonical turns (`"Birtu verkvöruna."`, `"Gefðu verkvöruna út."`, `"Publish the Work Product."`)
  the create is refused by `document-op`; on the real Icelandic request the create is allowed and
  the publish is refused.
* **No target guessing:** `create_artifact` resolves its project through the same
  `artifactProjectScope` every artifact write uses (exact-or-refuse; a named-but-unresolvable
  project refuses, it never falls back to the page on screen).
* **No validation bypass:** the call travels the normal handler — type alias resolution,
  `normalizeDraftForTool` + `validateBlocks`, source-name resolution, app-stamped visual evidence,
  reference validation, read-back verification. Driven end-to-end by
  `artifactFence3794.test.ts` against the three captured wire shapes (`LIVE_BLOCKS_RUN_1/2/3`).

### AREA 4 — APP TEXT VS USER TEXT

* Routing/write authority derives from `extractCleanMessage`, which now strips the app-owned
  discipline block; the model still receives the FULL message (the prompt pushes `message`, not
  `cleanMessage` — verified in the source), so the discipline still reaches the model.
* **The fix over-deleted.** The strip cut at the FIRST heading occurrence anywhere in the text, so
  a user turn that itself mentions the heading lost everything after it
  (`"Sjáðu þetta: # VISUAL EVIDENCE DISCIPLINE er texti sem ég vil að þú útskýrir."` became
  `"Sjáðu þetta:"`; `"Hvað þýðir # VISUAL EVIDENCE DISCIPLINE? Útskýrðu hana."` became
  `"Hvað þýðir"`). Found and fixed (D3): the strip now anchors on a sentence only the app's own
  constant carries, and cuts at the LAST such heading.

### AREA 5 — balanceJsonBrackets

Attacked with: valid JSON (nested, brackets inside strings, escaped quotes, backslash endings);
truncated strings (`{"a":"never ends` → `null`); missing commas (no structural change → `null`);
missing trailing closers (`{"a":[1,2]` → recovered); stray closers; mismatched bracket types; the
captured real provider bodies; and the run-3 dropped-`]` shape.

* **Valid JSON is never changed** (`null` for every valid input).
* **Only `}` and `]` characters are ever added or removed** — asserted mechanically: stripping all
  closer characters from input and output yields identical strings on every malformed case. No
  value, quote, comma or string content is ever invented.
* Unterminated strings refuse (`null`).
* A non-null result that still does not parse (e.g. `{"a":` → `{"a":}`) is harmless: the ONE
  production caller re-parses and falls through on failure. No caller trusts the result without
  `JSON.parse`. (Verified repo-wide: one production call site, `agentController:5524`.)

### AREA 6 — REAL ICELANDIC WORKFLOW

See §5. 3/3 Icelandic + 1/1 English on the final binary.

---

## 3. Defects found and fixed

### D1 (HIGH — authority): "do not publish" was unenforceable outside document scope

**REPRODUCTION** (committed `HEAD:writeEnvelope.ts` loaded as a sibling module, real
`deriveWriteEnvelope` + `checkWriteAuthority`):

```
"Create a draft but do not publish it." | committed allowed: true  | fixed allowed: false (prohibited)
"Búðu til drög en ekki birtu hana."     | committed allowed: true  | fixed allowed: false (prohibited)
"Do not publish the Work Product yet."  | committed allowed: true  | fixed allowed: false (prohibited)
"Birtu þetta ekki."                     | committed allowed: true  | fixed allowed: false (prohibited)
```

**ROOT CAUSE:** the envelope's `PROHIBITION_PATTERNS` contained no publish verb, and
`forbiddenGroupKeys` is a *register/group* set — a group prohibition would have refused the create
the same sentence asks for. The one instruction a draft request always carries was the one signal
with no representation in the authority model.

**FIX** (`writeEnvelope.ts`, the unfinished patch reviewed, verified and adopted): a new
`forbiddenDocumentOps` set with three bilingual publish-negation patterns (both orders: "do not
publish", "ekki birta", "Birtu þetta ekki"), enforced per-op before `unrestricted` and carried
through `inheritEnvelope`. Per-OP, never the artifact group — the same sentence keeps its create.

**REGRESSION PROOF:** 5 tests in `artifactFence3794.test.ts` (7 prohibition phrasings refused;
the same sentences' create allowed; plain publish requests not prohibited; the real survey request;
the Work-Product group prohibition still refuses both). Non-vacuous: the four reproductions above
were `allowed: true` on the committed module.

**ADJACENT PATHS CHECKED:** `inheritEnvelope` (carries the set); the document-scope branch (also
derives it); `realSurvey3792.test.ts` rule expectation updated from `document-op` to the more
precise `prohibited` (same refusal).

**REMAINING RISK:** pattern-based — a publish prohibition phrased outside the covered families
(e.g. "Ekki má birta þetta") is missed; false positives can only over-prohibit a publish the turn
did not request. Generic phrasings that name no Work Product ("Publish it.") remain non-narrowed
by the router (pre-existing widening policy).

### D2 (MEDIUM — execution boundary): the two readers disagreed about what is content

**REPRODUCTION (renderer):** `AgentController.parseToolCalls` dispatched `delete_task` from inside
` ```123 `, ` ```_x ` and ` ```sql; drop table x ` fences (flat object body). Renderer masking
leaked the body (`masked leaks: true`).
**REPRODUCTION (routed reader):** a temporary Rust probe executed `create_task` from inside a
` ``` json ` fence —

```
PROBE: spaced ``` json fence EXECUTED: [Object {"args": Object {"title": String("x")}, "tool": String("create_task")}]
```

— while the renderer masked that same shape. A JSON example the chat surface treated as content
was executable through the Telegram/API reader.

**ROOT CAUSE:** two independently written predicates. The renderer's "named fence" test required
`^[A-Za-z][A-Za-z0-9_-]*$`; Rust's decided recognition by `trimmed info line ∈ names` (so ` json`
was "recognised" for masking) while its fence parser required the raw ` ```json ` prefix — leaving
the bare-line tolerance to execute inside it. The name-boundary classes also differed (ASCII vs
Unicode).

**FIX:** one predicate, implemented identically in both languages:
recognition = the raw text after ``` starts with a family name AND the name ends there (Unicode
letter/digit boundary), via the new `action_fence_name_at` in `settings.rs` and the updated
`fenceNameEndsAt` in `actionFence.ts`; masking = a non-empty info string that is not itself a JSON
payload, in `blank_foreign_named_fences` and `maskForeignNamedFences` alike.

**REGRESSION PROOF:** TS `3.79.5 — a fence that is not exactly an action name is content` (8 named
shapes × no-dispatch + masking + tolerance controls) and Rust
`a_spaced_action_fence_name_is_content` / `non_action_named_fences_are_content` /
`the_unfenced_and_bare_fence_tolerance_survives`. Non-vacuous: the TS regression fails against the
reverted predicate (`masked body leaked for "123"`), and the Rust spaced-fence probe failed
pre-fix with the executed block above.

**ADJACENT PATHS CHECKED:** the capability probe (`parseActionBlocks`) and `routedChat`'s
`carriesToolCall` read the same predicates and were probed on all shapes; the unrefused real
prohibition/phrase cases still dispatch.

**REMAINING RISK:** `api_server.rs`'s *display* stripper still removes any fenced block (bare-```
  tolerance) from Telegram replies — pre-existing, display-only, nothing executes; recorded below.

### D3 (LOW/MEDIUM — user text loss): the app-text strip cut the user's own words

**REPRODUCTION:** `AgentController.extractCleanMessage("Hvað þýðir # VISUAL EVIDENCE DISCIPLINE?
Útskýrðu hana.")` returned `"Hvað þýðir"` — everything after the heading deleted from the text the
router and the write envelope are derived from.

**ROOT CAUSE:** `indexOf(DISCIPLINE_HEADING)` cut at the first occurrence anywhere in the message,
although the app appends its block last; no check that the text was actually the app's block.

**FIX** (`vision/evidenceDiscipline.ts`): cut only at the LAST heading that is followed by the
block's signature sentence (`The sources for this request are images or image-derived text.` — part
of the constant `EnhancedChatPanel` appends verbatim). A mere mention is returned unchanged.

**REGRESSION PROOF:** 4 pure tests in `visualEvidenceDiscipline.test.ts` + 2 controller-level tests
in `artifactFence3794.test.ts` (composed Notebook message routes on the user request alone and
still routes to `create_artifact`; a heading mention survives). Non-vacuous: both mention tests
fail against the reverted strip (`Expected "Hvað þýðir # VISUAL EVIDENCE DISCIPLINE? Útskýrðu
hana." / Received "Hvað þýðir"`).

**ADJACENT PATHS CHECKED:** the same function is the only app-text stripper reached by
`extractCleanMessage`; the model message (`chatMessages.push({role:'user', content: message})`) is
untouched, so the discipline still reaches the model.

**REMAINING RISK:** a message containing a *verbatim copy* of the block still loses what follows
it; the router then widens rather than narrows (fail-open), recorded as a limitation.

### D4 (build blocker, found in the unfinished patch): BOM'd manifests + CP1252 Cargo.toml

**REPRODUCTION:** with the working tree as found, the Rust build fails before compiling:
`unable to parse JSON Tauri config file at …\tauri.conf.json because expected value at line 1
column 1`; `sourceEncoding.test.ts` additionally fails on the three BOMs (its guard is explicit),
and `Cargo.toml`'s comments were re-encoded as CP1252.

**ROOT CAUSE:** PowerShell `Set-Content/Out-File -Encoding utf8` (BOM) and an ANSI encoder — the
trap `AGENTS.md` documents for `.ps1` files, applied to JSON/Toml.

**FIX:** all four manifests rewritten from HEAD byte-exact except the single version line,
UTF-8 without BOM (`node` writer, verified `bom=false`).

**REGRESSION PROOF:** `sourceEncoding.test.ts` green (its BOM guard is the standing regression);
the release build succeeded.

---

## 4. Non-vacuity ledger

| regression | reverted target | observed failure |
|---|---|---|
| TS named-fence predicate | old `^[A-Za-z]…` + ASCII boundary | `masked body leaked for "123"` |
| Rust spaced-fence content test | old `recognised.contains(trimmed)` | pre-fix probe: `spaced ``` json fence EXECUTED: …` |
| Publish prohibition (5 tests) | committed `writeEnvelope.ts` | all four sentences `allowed: true` on the committed module |
| App-text strip (2 mention tests) | old `indexOf` strip | `Received "Hvað þýðir"` |
| BOM guard | — | pre-repair: Rust build failed on `tauri.conf.json` |

## 5. Gates — final run, on the final `3.79.5` tree and binary

| gate | result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npm run test` | **4,019 passed** / 8 skipped (236 files) |
| `cargo test -- --skip export_bindings --test-threads=1` | **254 passed**, 0 failed, 7 ignored |
| `npm run lint` | **0 errors** (2,907 standing `no-explicit-any` warnings) |
| `npm run lint:ps1` | 18 scripts clean |
| DeepSweep (`scripts/deepsweep-scan.mjs`, ledger `docs/deepsweep-ledger-2026-09-30.csv`) | **0 requiring review** (434 classified + 1,323 third-party notices; no new rule/file rows vs 3.79.4) |
| native smoke (`npm run test:e2e:tauri`) | PASSED |
| native artifact journey | **93 assertions** across a real process restart |
| native lifecycle-ui | PASSED (freeze / reactivate / close / reopen, restart, refusal on Frozen/Closed) |
| native Atlas E2E | **28 scenarios / 254 assertions** |
| visual survey journey (`atlas-acceptance-visual-survey.mjs`, live provider, real images) | **26 checks / 0 failures** (incl. DOCX media embedding + registered publish) |
| live Icelandic survey acceptance (built binary, Gemini Direct, 2 real photographs, isolated DB) | **3/3** |
| live English regression | **1/1** |
| build route | `build.ps1` → `Gunnars Notebook_3.79.5_x64-setup.exe` |

One harness bootstrap collision was observed when `atlas-e2e.mjs` and `lifecycle-ui.mjs` were
launched in parallel (`session not created: Chrome instance exited`); rerun serially it passed
28/254. Not a product defect.

## 6. Live evidence — the Icelandic workflow on the final binary

Three isolated runs (`GNN_ACCEPT_RUNS=3`), each on a fresh WAL-complete copy of the production
database, outbound credentials neutralised, the two real wall photographs selected, only the
request injected:

| run | fence | type | blocks | visuals | registers | publications | restart |
|---|---|---|---|---|---|---|---|
| 1 | `action` | `freeform_professional` | 9 | both | 0 writes | 0 | persists |
| 2 | `action` | `freeform_professional` | 10 | both | 0 writes | 0 | persists |
| 3 | `action` | `freeform_professional` | 9 | both | 0 writes | 0 | persists |

Each run: exactly ONE new draft artifact in the KB's project; both photographs embedded as
app-stamped `visual_evidence` (canonical ids, 64-hex content hash, format, resolver serves verified
bytes); provenance names both sources; answer is prose, no fence, no raw action JSON, no
placeholder id; zero Tasks / RFIs / Risks / Decisions / publications. The Decisions check was
verified independently of the harness: `app_state.gunnars_notebook_decisions_actions` is
byte-identical (25,059 chars) between the real database and the acceptance copy — no decision was
written by any run. English regression: 1/1 (`freeform_professional`, 20 blocks, both photographs,
zero registers, zero publications, restart green).

**Honest boundary:** in all final live runs Gemini wrote the standard `action` fence, so the
`artifact`-fenced dispatch was not re-observed on the wire in this session. It is proven by
replaying the captured 3.79.3 wire shapes byte-exact through the real parser and executor
(`artifactFence3794.test.ts`), not by a new live capture.

## 7. What this review could NOT prove / remaining limitations

1. **Telegram/ZeroClaw end-to-end** was not driven live this session; the routed reader is covered
   by Rust unit tests and the shared-predicate regression, not by a live bot turn.
2. **`api_server.rs::strip_action_blocks` display tolerance:** any fenced block (including a named
   foreign one) is removed from a Telegram reply. Pre-existing, display-only — nothing executes
   from it — but the comment claiming "a fence named something else is content, not a block" is
   inaccurate for that function.
3. **Single-line fenced JSON** (`` ```{"tool":…}``` ``) dispatches in the renderer but not in the
   Rust reader (whose bare-line tolerance requires the line to start with `{`). Pre-existing, not
   introduced or worsened here; the shapes the 4B actually writes (unfenced, or a bare fence on its
   own line) work on both.
4. **A verbatim copy of the discipline block inside a user message** still loses what follows it
   (D3 residual); the strip now requires the block's signature sentence, so a mere mention or a
   heading quote survives.
5. **Publish prohibitions phrased outside the covered families** (e.g. "Ekki má birta þetta") are
   not enforced; and generic publish phrasings that name no Work Product widen by policy.
6. **`WORK_PRODUCT_NOUN` includes the generic Icelandic `skjal`** — an over-inclusive prohibition
   noun. The asymmetry (refusing a write the user forbade) is the documented preference; noted,
   not changed.
7. **The 3.79.4 builder's own live acceptance was not re-derived beyond the shared harness**; this
   review re-ran the harness itself rather than trusting the recorded counts.

## 8. Commits / HEAD

* Baseline reviewed: `373dabc`.
* Implementation under review: `879c87b` + `10911f6` (HEAD).
* Adversarial-review fixes: `9edf8ed` — the commit that contains this report's code changes —
  12 files (`actionFence.ts`, `settings.rs`, `evidenceDiscipline.ts`, `writeEnvelope.ts`, three
  test files, four manifests, the DeepSweep ledger).
* Final HEAD after this report: `3.79.5` on `feature/atlas-pm-workflows`.

## 9. Final verdict basis

* Every focus area was attacked with reproductions, not inspection alone.
* Three real defects were found and fixed with non-vacuous regressions; one build-blocking encoding
  defect in the unfinished patch was repaired.
* All mandatory gates pass on the final tree and the final built binary, including the live Gemini
  Direct Icelandic 3/3 and English 1/1.
* The limitations in §7 are real but bounded, documented, and none of them is a release blocker as
  scoped by this review.

INDEPENDENT ADVERSARIAL REVIEW PASSED WITH LIMITATIONS
