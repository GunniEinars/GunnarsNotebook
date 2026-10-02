# Atlas 3.79.12 — Release Certification

**Release:** 3.79.12 (patch)
**Baseline reviewed:** 3.79.11 / `a4ffcf66cf371bb2eb56f81cdede2550a2d02fba`
**Release commit:** `8560867` — `fix(atlas): 3.79.12 — honor quoted and deferred persistence semantics`
**Branch:** `feature/atlas-pm-workflows`
**Scope:** close the two remaining Stage-1 semantic edge cases from the v3.79.11
adversarial review. Deterministic safety/semantics only. No Stage 2 work started.

---

## 1. Root causes

### RC-1 — partial prohibitions scanned RAW quoted content

`writeEnvelope.ts`'s partial-prohibition scanners `prohibitedRegisters`,
`prohibitedDocumentOps` and `prohibitedWorkProductOps` each began with
`const text = String(message ?? '')` — the raw user message. A prohibition that
appeared inside quoted CONTENT the user was asking to **write** was therefore
read as the user's own instruction.

Reproduction (document turn, before the fix):

```
Add the sentence:
"Do not create a Work Product."
to this Work Product.
```

`prohibitedRegisters` matched `Do not create` + noun `Work Product`, added
`artifact` to the forbidden set, and the envelope removed `artifact` from the
turn's scope — so the legitimate artifact edit was refused. A safe
false-positive, but incorrect semantics: the quoted sentence is content, not a
command.

### RC-2 — same-object persistence prohibition still persisted

`"Create an RFI, but don't save it."` classified as a write. `create_rfi` writes
a durable canonical row; Gunnars Notebook has no non-persisted RFI object, so
"don't save it" cannot honestly mean "create and persist it anyway." The
v3.79.11 probe even pinned `noWrite = false` with the comment *"the outer intent
is still create"*, which encoded the wrong product expectation.

The v3.79.11 `BLANKET_NO_CHANGE` deferral pattern (`don't save … yet`) caught the
deferred phrasing but not the plain `don't save it`.

---

## 2. Exact code changes

All changes are in the renderer runtime; no Rust, schema or IPC change.

### `src/renderer/lib/atlasRuntime/intent.ts`

- New reusable **persistence-prohibition concept** (Stage-1 vocabulary, no new
  parser): `scanPersistenceProhibitions(text)` returns
  `{ sameObject: boolean; registers: Set<RegisterId> }`.
  - Persistence verbs EN (`save|persist|store|commit|finalize` + inflections)
    and IS (`vista|geyma|festa` + inflections), reusing the classifier's own
    negation window (`writeVerbIsNegated`) and register vocabulary (`REGISTERS`).
  - The object the verb governs decides the classification:
    - a pronoun (`it`, `það`, …), a generic record noun (`record|entry|fyla`),
      or no object → **same-object** (the requested object's persistence);
    - a named canonical register (`the Task`) → **cross-object**, recorded as a
      register prohibition;
    - `ekki stofna færslu` / `don't create a record` → **same-object** by shape.
- `isNoWriteRequest` now returns `true` for a same-object persistence
  prohibition, after the blanket-no-change check. Because `classifyTurn`,
  `routeCapability`, `deriveWriteEnvelope`, `turnPolicy` and `selectTools` all
  read `intent.noWrite`, a same-object persistence prohibition authorises ZERO
  durable writes and routes the turn to an answer — Atlas may still draft/show
  the content in chat. No new persisted draft state was introduced.

### `src/renderer/lib/atlasRuntime/writeEnvelope.ts`

- `prohibitedDocumentOps`, `prohibitedWorkProductOps` and `prohibitedRegisters`
  now read the user's OWN words through the existing shared reader
  (`ownWords` from `quotedSpans.ts`) instead of `String(message)`. No second
  quote parser was added.
- `prohibitedRegisters` also merges `scanPersistenceProhibitions(text).registers`,
  so a cross-object persistence prohibition (`Update the Risk but don't save the
  Task.`) is enforced register-specifically.
- `PROHIBITION_PATTERNS` gained the demonstratives (`this|that|these|those`, and
  the Icelandic `þetta|þessi|þessum|þessa|þennan|þau|þær|þá`) as noun qualifiers,
  so `don't update this Work Product` captures `Work Product` (and the artifact
  prohibition fires) rather than the truncated `this Work`.

### `src/renderer/lib/atlasRuntime/capability.ts`

- `positiveRequestText` now drops clauses with no letter (`/\p{L}/u`). Removing a
  prohibited clause can leave a stray closing quote as its own fragment; that
  fragment broke the verb that surrounded it. A punctuation-only clause carries
  no request.
- `EDIT_WORK_PRODUCT_PATTERNS` tolerates a colon (or dash) between an insert
  verb's object and its particle: `Bættu textanum: "…" við þessa verkvöru.` was
  misread as a CREATE because `bættu X við` required bare whitespace.

---

## 3. Quoted partial-prohibition behavior

The user's own words (outside quoted spans) decide partial prohibitions. Cases
exercised through the production chain (`classifyTurn → routeCapability →
deriveWriteEnvelope → checkWriteAuthority`):

| # | Message | Expected | Result |
|---|---|---|---|
| A | `Add the sentence:\n"Do not create a Work Product."\nto this Work Product.` | artifact edit allowed | `edit_artifact` allowed; `prohibitedRegisters` has no `artifact` |
| B | `Create a Task with description:\n"Do not update the Risk until review."` | task create allowed | `create_task` allowed; no `risk` prohibition |
| C | `Update the Risk but don't create a Task.` | risk allowed, task forbidden | risk allowed, `create_task` refused |
| D | `Don't update the Artifact; create the RFI.` | artifact forbidden, RFI allowed | `edit_artifact` refused, `create_rfi` allowed |
| E | `Add the note:\n"Don't create a Task."\nbut don't update this Work Product.` | artifact forbidden, quoted task ignored | artifact forbidden; no `task` prohibition |
| F | `Bættu textanum:\n"Ekki stofna Work Product."\nvið þessa verkvöru.` | artifact edit allowed | `edit_artifact` allowed |
| G | `Uppfærðu áhættuna en ekki stofna Task.` | risk allowed, task forbidden | risk allowed, `create_task` refused |

Quote-form coverage (straight/smart double, straight single, Icelandic low-9,
guillemets) asserts the quoted register noun never becomes a prohibition.

---

## 4. Same-object persistence behavior

| # | Message | Expected | Result |
|---|---|---|---|
| 1 | `Create an RFI, but don't save it.` | zero canonical writes | `noWrite`; zero writes; routes to answer |
| 2 | `Create an RFI, but don't save it yet.` | zero canonical writes | zero writes |
| 3 | `Create an RFI but do not persist it.` | zero canonical writes | zero writes |
| 4 | `Create an RFI but don't commit it.` | zero canonical writes | zero writes |
| 5 | `Stofnaðu RFI en ekki vista það.` | zero canonical writes | zero writes |
| 6 | `Stofnaðu RFI en ekki vista það ennþá.` | zero canonical writes | zero writes |
| 7 | `Gerðu drög að RFI en ekki stofna færslu.` | zero canonical writes | zero writes |
| 8 | `Create an RFI titled:\n"Do not save this machine configuration."` | RFI create allowed | `create_rfi` allowed (quoted phrase is content) |
| 9 | `Create the RFI now.` | normal create | `create_rfi` allowed |
| 10 | `Save/create the RFI we just drafted.` | normal create | `create_rfi` allowed |

Cross-object discrimination (Phase 3):

| Message | Result |
|---|---|
| `Create the RFI but don't create a Task.` | RFI allowed; `create_task` forbidden |
| `Create the RFI but don't save it.` | durable RFI creation blocked |
| `Update the Risk but don't save the Task.` | Risk update allowed; `create_task` forbidden |

Determinism and conservatism: a persistence prohibition whose object is unnamed
or non-register is treated as same-object (a wrongly-refused write is retryable;
a wrongly-persisted one is not). A named register is cross-object and never
silences the requested register.

---

## 5. English / Icelandic cases

- English: A, B, C, D, E and persistence 1–4, 8–10 above, plus the EN quote-form
  cases.
- Icelandic: F, G and persistence 5–7 above, plus `„…“` and low-9 quote forms.
- The same-message classification is deterministic in both languages; the
  Icelandic deferral twin (`ekki vista það ennþá`) and the record-creation shape
  (`ekki stofna færslu`) are covered.

---

## 6. Faulty-model tool enforcement

The envelope gate lives in `toolExecutor.execute()` (before dispatch). A model
that emits `create_rfi` / `update_rfi` on a same-object persistence prohibition
is refused by the APPLICATION, not by model obedience:

- `checkWriteAuthority(tool, envelope)` returns `allowed: false` for every write
  tool when `envelope.noWrite` is set.
- `toolExecutor` returns `metadata.notApplied: true` and a
  `writeAuthorityRefusal(...)` whose text ends with the `wasApplied()` contract
  sentence **"Nothing was changed."**
- The unit suite drives the REAL `toolExecutor` with the real envelope and
  asserts `rfi:create` / `rfi:update` were never invoked.
- Native Scenario C queues a `create_rfi` action block anyway and proves zero RFI
  rows were created and no app-owned success line was shown.

No model-decided write authority was introduced; the model still only proposes.

---

## 7. Native acceptance

New harness: `.e2e-tauri/atlas-quote-persistence-37912.mjs` — deterministic fake
model, real Notebook/Artifact UI path, isolated per-attempt COPY of the database
(outbound Telegram credentials neutralised, conversation history cleared). It
never points at the production DB.

| Scenario | Check | Result |
|---|---|---|
| A | `Add this note to the last section: "Don't change anything until shutdown."` | 4 → 5 revisions; quoted text persisted verbatim; app-verified confirmation |
| B | `Add the note: "Proceed carefully" but don't save it yet.` (model returns an edit) | revision unchanged; forbidden paragraph never landed; no verified success line |
| C | `Create a test RFI, but don't save it.` (model returns `create_rfi`) | RFI count unchanged; truthful "Nothing was changed." refusal; no verified success line |
| D | `Create a test RFI.` | exactly one RFI created (1 → 2) |

**11/11 checks passed.**

Existing required harnesses, on the built 3.79.12 binary:

| Harness | Result |
|---|---|
| `smoke.mjs` | PASSED |
| `lifecycle-ui.mjs` | PASSED |
| `project-library-journey.mjs` | PASS |
| `artifact-journey.mjs` | PASSED — 93 assertions across a process restart |
| `atlas-acceptance-vision-image-type.mjs` | 26/26 — live provider (Gemini via OpenRouter), real image |
| `atlas-quote-persistence-37912.mjs` | 11/11 |

---

## 8. Tests

New: `src/renderer/tests/quotedAndDeferredPersistence.test.ts` (27 cases).

**Non-vacuity:** with the production changes stashed, **19 of 27 fail** against
3.79.11 (quoted partial-prohibition cases A/F and all persistence cases). The
remainder are the control cases that must stay green.

`adversarialStage1Probe.test.ts` was corrected: `"Create an RFI, but don't save
it."` moved out of the EN-write list to a dedicated same-object case asserting
`noWrite` — the old expectation encoded the wrong product semantics.

Gates:

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| `npx vitest run` | 261 passed / 2 skipped files; **4513 passed / 8 skipped** tests |
| `cargo test -- --skip export_bindings --test-threads=1` | **254 passed / 0 failed / 9 ignored** |
| `npm run lint` | 0 errors (3121 pre-existing `no-explicit-any` warnings) |
| `npm run lint:ps1` | 18 scripts clean |

---

## 9. Database safety

- All automated and native runs used scratch or copied databases: the new native
  harness and the vision/artifact harnesses copy the real DB into a temp path;
  unit tests use mocks. `neutralise-outbound.mjs` refuses the live path.
- The production database was **not** modified. Recorded after the run:

  | File | Last write | SHA-256 |
  |---|---|---|
  | `gunnars.db` | 2026-10-01 19:57:01 (predates this session) | `173CC9E64189EE2A028B3F1074A40DF631F1834C4181F5173736F5C982A44D8F` |
  | `gunnars.db-wal` | — | `A82A34BA19C1A7575C697106EDC605151F76A1C56DD2A61750D97570BB97D238` |
  | `gunnars.db-shm` | — | `F4DB2805A2AF264CD0F362F28F1766716D80DB52150E412753280B03CBED8456` |

  The `gunnars.db` mtime predates every run in this release (all runs began
  2026-10-02 after 15:39Z), which is the evidence that no harness opened it.

---

## 10. Artifacts / hashes

Release build via `build.ps1` (MSYS2 MingW64, `x86_64-pc-windows-gnu`), version
`3.79.12` in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and
`src-tauri/tauri.conf.json`.

| Artifact | Path | SHA-256 |
|---|---|---|
| Executable | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | `B8A9897F6F082FBBE1AB4E9292B0B111F2E21F05DAC29F24D3237C4BE97EC8D8` |
| Installer | `.../bundle/nsis/Gunnars Notebook_3.79.12_x64-setup.exe` | `CA907B1A42F31817BE02DC159A1269E9EC0390FAF6A4E5BF9487A01BB039220C` |

Commit `8560867` was pushed to `origin/feature/atlas-pm-workflows` by the
repository's auto-push hook.

---

## 11. Remaining limitations

- **Entirely-quoted messages keep their text** (`ownWords` contract): an
  entirely-quoted `"Don't create an RFI."` remains a fail-safe no-write. This was
  deliberately preserved, not solved; arbitrary quote-vs-command ambiguity is out
  of scope.
- **A persistence prohibition whose object is non-register and unnamed**
  (`"don't save the file"`) is treated as same-object and silences the turn. This
  is the conservative direction; it can over-refuse a compound request that mixes
  a same-object persistence phrase with an unrelated positive write.
- **The `\"Bættu X: … við"` punctuation fix is limited to the colon/em-dash** in
  the Icelandic separable-verb shape; other separators are not enumerated.
- No general NLP parser, no model-classified persistence permission, and no new
  persisted draft state were added. Any of those would be Stage 2+ work.
- The native harness uses the deterministic fake model (structure/authority, not
  prose); live-provider wording for these cases is covered by the live vision
  acceptance only.

---

## Stage 2 readiness

The two Stage-1 semantic edge cases are closed deterministically, with quoted
content no longer creating false partial prohibitions and same-object
persistence prohibitions producing zero durable writes while cross-object
prohibitions remain register-specific. The existing safety architecture
(noWrite, lifecycle authority, `wasApplied`, claim check, one executor) is
unchanged. **Atlas Runtime Stage 2 has not been started.**
