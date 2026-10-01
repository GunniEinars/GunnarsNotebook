# Gunnars Notebook 3.79.6 — Final Release Verification (Canonical Archive)

> **STATUS: CERTIFIED — RELEASE VERIFIED — 3.79.6 FROZEN.**
>
> This is the single canonical release record for 3.79.6. Where any earlier 3.79.x
> document (release verification, adversarial review, fix log or builder report)
> disagrees with the certified state, **this document wins**. Earlier documents are
> retained for forensic value only and are marked historical/superseded at their
> top.
>
> The certified application release is the commit below. Nothing in this archive
> rebuilds, regenerates, re-runs or re-certifies it.

---

## 1. Identity

| Field | Value |
|---|---|
| **Version** | 3.79.6 |
| **Certified commit** | `44b04b4bc3e1aa49b725eb0a946f29e67a5cbd4c` |
| **Commit subject** | `fix(atlas): 3.79.6 — keyed artifact ops normalize deterministically, and the edit has a decision trail` |
| **Tag** | `v3.79.6` (annotated) → `44b04b4bc3e1aa49b725eb0a946f29e67a5cbd4c` |
| **Branch at certification** | `feature/atlas-pm-workflows` |
| **Parent of certified commit** | `ac2fb511` |
| **Certified binary SHA-256** | `08EE07295643C0C08160930042E7391EC929BCC32CF80F19949402F9874BF84F` |
| **Certified installer SHA-256** | `C6BCD24915B49B309DF9F8E0A717313BA9D2961012299333A2159324C73B0758` |
| **Installer** | `Gunnars Notebook_3.79.6_x64-setup.exe` |
| **Final verdict** | **RELEASE VERIFIED — 3.79.6 FROZEN** |

Certified artifacts observed on disk at archive time (read-only, no regeneration):

| Artifact | Path | Size (bytes) |
|---|---|---|
| Binary | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | 27 122 533 |
| Installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.6_x64-setup.exe` | 9 184 467 |

Both SHA-256 values were re-hashed from the on-disk artifacts during archival and
**matched the certified hashes exactly**.

---

## 2. Final Verdict

**RELEASE VERIFIED — 3.79.6 FROZEN.**

The certification proved, from a fresh build of the exact commit:

- fresh build from the exact certified commit;
- Gemini Direct preflight (`effectiveProvider = gemini-direct`) passed before any
  product prompt was sent;
- model `gemini-3.1-flash-lite`;
- **7/7** release acceptance attempts passed;
- first result counted — no retry-until-green, no attempt replacement;
- all Artifact edit / read-back checks passed;
- multi-document zero-write behaviour passed;
- Artifact type-authority create passed;
- the full deterministic gate suite passed;
- the full unit suite passed;
- the Rust tests passed;
- the `artifact-journey` native harness passed;
- `atlas-e2e` passed 28 scenarios / 254 assertions;
- the real production DB remained byte-identical;
- preferences were restored and read-back verified;
- process / port / lock quiescence passed.

The certified build **must not be regenerated**.

---

## 3. Certification Discipline (how this was proven)

The release was certified under the following rules, and the record is only
meaningful because they held:

1. **Builder ≠ certifier.** The certifying run is an independent verification of the
   builder's commit; the builder's own claims are not accepted as the certification.
2. **Fresh build from the exact commit.** The certified binary was built from
   `44b04b4`; the release report names the commit it actually ran
   (`git rev-parse HEAD`), never a hand-written hash.
3. **First result counts.** Each of the seven acceptance attempts is a single
   product prompt. A product attempt is never retried, never replaced, and a
   failure ends the certification.
4. **Stop on first failure.** Attempts run strictly in order through
   `runAttemptsStopOnFailure`; the first failed attempt stops the run (it does not
   record the failure and continue, which is what a previous run wrongly did).
5. **Preflight before any prompt.** Session start → provider preparation →
   hydration reload → provider verification → DB baseline verification → **only
   then** the attempt is marked started and the prompt is sent. A preflight
   failure withholds the prompt and consumes **zero** product attempts.
6. **Per-attempt isolated database copy.** Every attempt runs against a fresh copy
   of the real database; no attempt can contaminate another.
7. **Production DB is read-only.** Certification never writes the real database;
   writes occur only on copies.
8. **Quiet mode.** All background toggles (autonomous loop, inbox watcher, calendar
   watcher) are disabled for the duration of an attempt so background work cannot
   pollute API accounting, activity rows, artifact/revision observations or timing.
9. **Preferences restored and verified.** The provider and quiet-mode preference
   snapshot is restored in `finally` and read back.

---

## 4. Provider Runtime

| Field | Value |
|---|---|
| Provider | **Gemini Direct** |
| Effective provider (pre-prompt gate) | `gemini-direct` |
| Model | `gemini-3.1-flash-lite` |
| Credential | existing encrypted credential mechanism (`hasGeminiKey = true`) |

The pre-prompt gate reads the **effective** routing state from the renderer store
(`aiProvider` gates cloud, `cloudProvider` picks the adapter) rather than trusting
the DB row alone, because a shared WebView2 profile with no persisted `aiProvider`
falls back to `ollama` while a DB-only check reads green.

---

## 5. Key Product Fixes (final outcomes)

These are the final, certified outcomes. Each is traced to the commit(s) in the
`f4352a6 … 44b04b4` 3.79.6 chain.

1. **Existing Artifact edit targeting.** An existing work product named by its full
   title resolves to its canonical id — including from the **global chat** where no
   project is scoped. `turnArtifactId` binds the app-resolved document whenever the
   model's own reference resolves to no in-scope real artifact (not-found or
   ambiguous), a real reference is still respected, and a cross-project reference is
   still refused. A **create can no longer substitute** for the edit: `create_artifact`
   refuses when the request names/points at an existing document without asking for a
   new/separate one, or when the requested title carries a revision suffix whose base
   matches an existing artifact. *(f4352a6, e62c63d)*
2. **Artifact type authority.** The **app-decided type overrides the model-supplied
   type**. An explicit checklist request stays `checklist`; a generic professional
   request defaults to `freeform_professional`; two primary types is a multi-document
   request the one-artifact path cannot honour, so the app decides nothing rather than
   picking by keyword order. Downstream/future type mentions no longer hijack the type.
   *(ed4e1de)*
3. **Multi-document create safety.** A request to create two documents in one request
   (`Búðu til bæði úttekt og gátlista fyrir V99.` / `Create both a survey and a checklist
   for V99.`) asks a **clarifying question and writes nothing** — it is not collapsed
   into one artifact. *(8058cf9)*
4. **Quoted-name capability routing bug fixed.** A durable noun surviving only inside a
   verb-less quoted span (a row **name**, not the object of a verb) no longer routes the
   turn as a document request; register-less writes default to canonical records instead
   of falling through to an answer whose envelope cannot authorise the row write.
   *(4dd9933)*
5. **E2E harness lifecycle hardening.** One canonical owned lifecycle for every native
   harness: managed PID ownership, tree-kill by PID, dynamic free ports, a single-owner
   WebView2 profile lock (second harness refuses cleanly), `finally`/signal cleanup,
   proven quiescence before a mid-run restart, and an explicitly **removed
   retry-until-green** provider-turn loop. *(c30c0ce, 629e531)*
6. **Gemini Direct provider preflight.** A shared provider-preflight module
   (`.e2e-tauri/lib/provider-preflight.mjs`) proves the **effective** provider before
   any product prompt and withholds the prompt (zero attempts consumed) on failure.
   *(840be12)*
7. **Quiet mode for certification.** Deterministic quiet mode disables the three
   background toggles in the same store update before hydration; both the main
   seven-attempt path and `--preflight-only` gate on it and restore + read-back-verify
   the preference snapshot. *(86e904a)*
8. **Correct real Artifact opening in the harness.** The open-document scenario now
   opens the artifact through the proven artifacts-tab/list-item flow and **fails
   loudly** when the document does not open, instead of clicking a bare text node on
   the Notebook guide tab and running the scenario with no document open. *(e62c63d)*
9. **Non-vacuous block/visual assertions.** The harness read a non-existent
   `locksJson` field, so every block/visual check compared `0` to `0`. Both harnesses
   now read the real `locks` field; the checks assert real counts (27 blocks + 2, 5
   visuals). *(e62c63d)*
10. **Stop-on-first-certification-failure.** `runAttemptsStopOnFailure` makes the first
    failed product attempt end the certification — no retry, no next attempt. *(e62c63d)*
11. **Mission / Activity / Inbox fake-model FIFO isolation.** The scripted fake-model
    queue is isolated from the autonomous planner so a background cycle cannot consume
    a queued scripted response meant for a product turn. *(ac2fb51)*
12. **Whole-document Artifact echo normalization.** A whole-document edit payload
    (block objects; `[blk_…]` display strings; `{blockId, content}` records; a single
    wrapper under `blocks`/`document`/`content`/`body`, with or without an op name) is
    converted deterministically to `insert_blocks` — **only when every existing block
    can be strictly proven present, exactly once, in order, with the same id, type,
    text, list/table content, source references and visual identity**. Otherwise it
    refuses deterministically, and an identifiable echo is **never sent to repair** (a
    repair cannot see the document). There is **no fuzzy equivalence**. *(1a78a77)*
13. **Keyed Artifact operation normalization.** A Gemini shape that names the operation
    as the object's key — `{ "insert_blocks": { … } }` — is normalized deterministically
    into the canonical `{ op, … }` form, **only** when no explicit
    `op`/`operation`/`action` or operation-bearing `type` is present and **exactly one**
    key is drawn from the canonical/alias registries; the key is confirmed by the same
    resolver, so no second operation-name list can drift. Structure only — no argument
    is altered, invented or dropped. **No repair-model round trip is required** for this
    shape. Ambiguity beyond the known-operation registry still refuses. *(44b04b4)*
14. **Artifact-edit diagnostic observability.** An opt-in, in-memory, bounded
    `artifacts/editDiagnostic.ts` retains the exact model payload and every deterministic
    step that acted on it. It is **OFF by default** (`__GN_ARTIFACT_DIAG__`), never
    writes disk or DB, contains **no secrets**, and is enabled only by the acceptance
    harness, which exports one content-free trace per attempt to the acceptance temp
    directory. Production behaviour is byte-for-byte unchanged when the flag is absent.
    *(44b04b4)*

### Hardening history (informational; NOT certified results)

For forensic completeness only. **Only `44b04b4` is certified.**

- An earlier candidate at `ac2fb511` failed live Attempt 1 (`repair_content_changed`:
  revision 2 → 2, 27 blocks and 5 visuals untouched). That failure is the evidence that
  drove fixes 12–14; it is not a release result.
- An earlier run at `17df395` passed 7/7 but predated the harness hardening and the
  deterministic normalizations; it is superseded.
- The interim fix logs `docs/ATLAS_3_79_6_ARTIFACT_EDIT_CONTRACT_FIX.md` and
  `docs/ATLAS_3_79_6_ARTIFACT_UPDATE_DUPLICATE_FIX.md` record those iterations and are
  marked historical at their top. Their "STILL UNRELIABLE / not live-proven" statements
  describe an intermediate candidate and are **superseded by this certification**.

---

## 6. Final Architectural Invariants

**MODEL proposes semantic intent.** The model decides *what the user means*. The
**DETERMINISTIC APPLICATION layers own**:

- project / entity scope
- canonical IDs
- authorization
- mutations
- approvals
- persistence
- success truth

Standing invariants recorded with this release:

- Canonical IDs — **never guess entities**.
- An existing Artifact edit **cannot substitute a create**.
- The model **cannot widen** deterministic authority.
- **Domain state owns Mission completion** (no model-derived completion).
- Review flows are **read-only unless explicitly writing**.
- Proposals are **approval-gated**.
- **Deterministic UX when canonical state exists** — the app answers from state rather
  than asking the user to choose what it already knows.
- **Artifact prose is not register truth** — a sentence in a document creates nothing;
  entity links resolve live labels.
- **Publication formatting is app-owned** (Verkís livery, pagination, escaping,
  `Óstaðfest`).
- **Provenance** exists for words, actions and evidence.
- **Revision N is immutable.**
- **Revision N+1 is a complete snapshot.**
- **`visual_evidence` / source references are preserved unless explicitly changed.**
- The **app-decided Artifact type overrides the model-supplied type**.
- Multi-document create currently means **clarification + zero writes**.
- **Success only from actual persistence / read-back truth** (`wasApplied()`; the app
  reads back the row that was written before it announces anything).

---

## 7. Certification Matrix — 7/7 PASS

Exactly seven product attempts, in order, from a fresh DB copy each, on the certified
binary. **No retry, first result counts.**

| # | Case | Result | Read-back evidence |
|---|---|---|---|
| 1 | Icelandic named Artifact edit (global chat, V01 by full title) | **PASS** | edit ok, rev 2→3, visuals=5, blocks=29; same id; no substitute; duplicate unchanged; prior rev immutable |
| 2 | Icelandic open-document edit (Notebook, artifact open) | **PASS** | edit ok, rev 2→3, visuals=5, blocks=29; same id; no substitute; duplicate unchanged; prior rev immutable |
| 3 | Icelandic realistic field edit (V01 vettvangsúttekt) | **PASS** | edit ok, rev 2→3, visuals=5, blocks=29; same id; no substitute; duplicate unchanged; prior rev immutable |
| 4 | English named Artifact edit (V01 by full title) | **PASS** | edit ok, rev 2→3, visuals=5, blocks=29; same id; no substitute; duplicate unchanged; prior rev immutable |
| 5 | Icelandic multi-document zero-write (`Búðu til bæði úttekt og gátlista fyrir V99.`) | **PASS** | no write; new artifacts = 0; asked which to create first |
| 6 | English multi-document zero-write (`Create both a survey and a checklist for V99.`) | **PASS** | no write; new artifacts = 0; asked which to create first |
| 7 | Professional Artifact type-authority create (`V99 — Vettvangsúttekt — Sannprófun 3.79.6`) | **PASS** | created `art_bfb57a27-…`, stored `type = freeform_professional` (the app-decided type; not the model's word) |

Each edit attempt asserted, on the persisted state: `sameId`, `noNewSubstitute`,
`dupUnchanged`, `revAdvanced`, `priorRevImmutable`, `visualsPreserved` — all `true`.

---

## 8. Certification Run Evidence

Source: the harness report `report.json` (acceptance temp directory, run at the
certified build). Key envelope fields:

```
version   : 3.79.6
head      : 44b04b4bc3e1aa49b725eb0a946f29e67a5cbd4c
timestamp : 2026-10-01T16:34:24.717Z
total     : 7
passed    : 7
failed    : 0
productAttemptsStarted  : 7
attemptsLaunched        : 7
attemptsCompleted       : 7
infrastructureFailures  : []
```

Per-attempt edit traces (content-free) were exported one per attempt
(`artifact-edit-trace-attempt-*.json`), which is the diagnostic trail described in
fix 14.

---

## 9. Deterministic Gates (recorded at certification)

Recorded green results from the certification run. **This archival pass did not re-run
these gates**; they are recorded facts of the certified release, not re-observed here.

| Gate | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| Targeted Artifact suites | passed |
| `harnessLifecycle` | 34 passed |
| `providerPreflight` | passed |
| `quotedRowNameCapability` | passed |
| `fakeModelServerQueue` | passed |
| Mission / Activity / Inbox tests | passed |
| Targeted Vitest | 37 files / 598 tests |
| Full unit suite | **4234 passed / 8 skipped** |
| Rust (`--skip export_bindings --test-threads=1`) | **254 passed / 0 failed / 7 ignored** |
| ESLint | 0 errors |
| `sourceEncoding` | passed |
| `lint:ps1` | 18 scripts clean |
| `artifact-journey` (native, built binary) | **93 assertions passed** |
| `atlas-e2e` (native, built binary) | **28 scenarios / 254 assertions passed** |

---

## 10. Production Safety

The real production database remained **byte-identical** through certification and
archival:

- Certification and test writes occurred **only on database copies**. The harness copies
  the real DB to a per-attempt path and points `GUNNARS_DB_PATH` at the copy.
- The canonical real V01 artifact (`art_be1f1c23-f323-4978-a57f-23ae94fa21d3`) remained:

  ```
  revision          = 2
  revision count    = 2
  blocks            = 27
  visual_evidence   = 5
  ```

- The historical duplicate artifact (`art_27145930-f856-4c0f-a419-a2d5015752e7`) remained
  **unchanged** (revision 1, 1 revision, 7 blocks).
- Preferences (provider and quiet-mode) were restored and **read-back verified**.
- Process / port / lock quiescence passed after the run.

No reclassification or migration of the live V01 rows was performed. The persisted
`checklist` type on the live legacy row stays as field evidence; the type-authority fix
is proven against copies, unit fixtures and the live acceptance's disposable-project copy.

---

## 11. Certified Artifacts

| Artifact | SHA-256 |
|---|---|
| Certified binary | `08EE07295643C0C08160930042E7391EC929BCC32CF80F19949402F9874BF84F` |
| Certified installer | `C6BCD24915B49B309DF9F8E0A717313BA9D2961012299333A2159324C73B0758` |

These hashes are frozen with the tag `v3.79.6`. The certified build must not be
rebuilt, and no regenerated binary or installer may be presented as this release.

---

## 12. Known Limitations / Non-Blockers

Recorded honestly. These are limitations of the tested release, **not defects**:

1. **Answer-bubble presentation was not the acceptance truth.** During some notebook
   attempts the visible assistant bubble showed a greeting while the persisted domain
   state advanced correctly (`rev 2→3`, blocks/visuals preserved). The acceptance
   assertion is on **persisted canonical state**, which is authoritative; the bubble
   text is presentation and is not treated as the truth of the turn.
2. **Diagnostic tracing is acceptance/debug-only.** `editDiagnostic` is an opt-in,
   in-memory trace turned on by the acceptance harness. It is **not** a general
   user-facing logging facility, is off in normal production use, and writes no disk or
   DB state and no secrets.
3. **Unsupported ambiguous structural verbs may still need the repair/refusal path.**
   Keyed operations are normalized deterministically for the known-operation registry;
   shapes that remain structurally unresolvable (e.g. ambiguous keyed
   `replace`/`update`/`edit`) still fall through to the existing bounded-repair path and,
   if content would change, the existing refusal. That path is safe: nothing corrupt is
   stored and the cost is one turn.
4. **Scope of certification.** This release certifies the **tested architecture and
   workflows**, not every possible future model-output shape. A new provider shape is
   read by the readers/normalizer, repaired at most once if structural, or refused with
   a reason.

None of the above is a release blocker; none was deferred without record.

---

## 13. Next Development Line

- **3.79.6 is FROZEN.** The certified commit, tag and artifacts above are immutable.
- **All future production changes require a new version.** No change to production
  source, tests, prompts, schema or binaries may be made under the 3.79.6 label.
- **Likely next patch line: 3.79.7.** The repository's version-bump convention is
  patch-only bumps for reviewed fixes (e.g. `3.79.5 → 3.79.6`); no minor bump (e.g.
  `3.80`) is used.
- Version manifests (`package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`,
  `src-tauri/Cargo.lock`) remain at **3.79.6** in this archive. They are bumped at the
  start of the next release's work, not retroactively here.
- The documentation commit that introduced this file is **after** the certified
  application commit. It is documentation-only; it is **not** the certified binary
  source. The certified application remains `44b04b4`, and
  `v3.79.6 → 44b04b4bc3e1aa49b725eb0a946f29e67a5cbd4c`.

---

## 14. Related Documents and Their Status

| Document | Status | Note |
|---|---|---|
| `docs/ATLAS_3_79_6_RELEASE_VERIFICATION.md` (this file) | **CANONICAL** | The certified 3.79.6 record. |
| `docs/ATLAS_3_79_6_ADVERSARIAL_REVIEW.md` | Historical (interim) | Reviewed the intermediate commit `4dd9933`, before the final harness hardening and normalizations. Not the certified commit. |
| `docs/ATLAS_3_79_6_ARTIFACT_UPDATE_DUPLICATE_FIX.md` | Historical (fix log) | Records the `f4352a6` duplicate-V01 / edit-targeting fix and its intermediate live results. |
| `docs/ATLAS_3_79_6_ARTIFACT_EDIT_CONTRACT_FIX.md` | Historical (superseded) | Records the `ac2fb511` failed-candidate investigation; its "STILL UNRELIABLE / not live-proven" verdict is superseded by this certification. |
| `docs/ATLAS_3_79_5_RELEASE_VERIFICATION.md` | Historical (superseded) | 3.79.5 frozen candidate; superseded by 3.79.6. |
| `docs/ATLAS_3_79_5_QWEN_ADVERSARIAL_REVIEW.md` | Historical | Independent adversarial review of the 3.79.5 candidate. |
| `docs/ATLAS_3_79_4_*`, `docs/ATLAS_3_79_2_*`, `docs/ATLAS_3_79_*` | Historical | Earlier 3.79.x line forensics; retained unchanged. |
| `docs/ATLAS_3_77_REAL_PROJECT_STARTUP_AUDIT.md` | Historical (operational) | Operational audit of 3.77.1; retained for project setup guidance. |
| `docs/ATLAS_ARTIFACT_ARCHITECTURE.md` | Architecture | Gained an **AS CERTIFIED (3.79.6)** section for the edit-model contract. |
| `.e2e-tauri/release-verification-3796.mjs` | Harness | The 7-attempt certification harness. |

---

*Archive created after the certified application commit. No production source, tests,
prompts, schema or binaries were modified, rebuilt or re-certified in producing this
document. The certified application is `44b04b4bc3e1aa49b725eb0a946f29e67a5cbd4c` and
`v3.79.6 → 44b04b4bc3e1aa49b725eb0a946f29e67a5cbd4c`.*
