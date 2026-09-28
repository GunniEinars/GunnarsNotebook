# ATLAS 3.78.1 — VISUAL SURVEY BUILDER REPORT

**Release:** 3.78.1 (bounded hardening pass on 3.78.0)
**Branch:** `feature/atlas-pm-workflows`
**Method:** root causes proven first (`docs/ATLAS_3_78_VISUAL_SURVEY_DEFECT_INVESTIGATION.md`),
one bounded implementation, then deterministic + native + live proof.
**Status:** implementation gates passed — **not independently certified**; ready for independent review.

---

## 1. PROVEN ROOT CAUSES

All four investigated areas, plus two defects found while proving them. Each was reproduced from
real artefacts before any production change (§11 of the investigation report has the evidence):

| # | Defect | Root cause (proven) |
|---|---|---|
| A | Notebook images show **0 KB** | `SourcesPanel`/chat selector/DigestModal computed `Math.round(doc.content.length / 1024)` — the extracted TEXT — not the file bytes. 136/144-char vision captions on 2.2/4.2 MB photos round to "0 KB". Classification **A — display/metadata only**; bytes intact (SHA-256 match). |
| B | Explicit **Artifact creation does not write** | The `[DOCUMENT ANALYSIS MODE]` pipeline forbids tools: the UI prompt says "Do NOT use action blocks or tool calls", the heavy cloud branch appends "Do NOT use show_result or action blocks", and the `<RESULT>` fallback replaces the answer with "✓ Analysis complete — results shown in results panel." The capability line asked for `create_artifact` in the same prompt. |
| B′ | **Router misroute** | Both pilot prompts routed to `publish_artifact` because the weak publication verb `release` matched the SECTION TITLE "Demolition Release — Current Blockers". |
| B″ | **Prohibition widened authority** | `explicitCanonicalAsks` read "Do NOT create or modify Tasks…" and "It is NOT a request to create or modify any canonical project register" as ASKS, widening the write envelope to `task`/`project`. |
| C | Correction used **register-row wording** | `unattemptedWriteNotice` is register-specific; the `unattempted` verdict is family-blind and nothing passed the capability's family. |
| C′ | Chat-panel document checkboxes were **dead** | `Notebook.tsx` never passed `onDocumentsChange`, so a checked box reverted — found by the native harness. |
| D | **Over-inference** in the visual survey | The synthesis layer (text model over vision captions) had NO evidence contract. Raw qwen3-vl output (as recorded at ingestion and re-run fresh) contains no service identities, structural roles, treatment advice or proximity-connectivity claims. |

## 2. EXACT FILES CHANGED

**New (production):**
`src/renderer/lib/documentSize.ts` · `src/renderer/lib/atlasRuntime/documentWriteTurn.ts` ·
`src/renderer/lib/vision/evidenceDiscipline.ts`

**Changed (production):**
`src/renderer/lib/agentController.ts` · `src/renderer/lib/atlasRuntime/capability.ts` ·
`src/renderer/lib/atlasRuntime/claimCheck.ts` · `src/renderer/lib/routedChat.ts` ·
`src/renderer/components/notebook/SourcesPanel.tsx` ·
`src/renderer/components/notebook/EnhancedChatPanel.tsx` ·
`src/renderer/components/notebook/DigestModal.tsx` · `src/renderer/pages/Notebook.tsx`

**Version (lockstep):** `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`
(+ `src-tauri/Cargo.lock` package entry, via the normal build).

**Tests:** `notebookDocumentSize` · `documentWriteTurn` · `visualEvidenceDiscipline` ·
`claimWriteFamily` · `documentTurnRouting` · `artifactNotebookProvenance` (+ one updated source pin
in `claimBoundaryAdversarial`).

**Harnesses:** `.e2e-tauri/visual-survey-defect.mjs` (deterministic, fake model) ·
`.e2e-tauri/atlas-acceptance-visual-survey.mjs` (live, real provider + real images; identity via
`GNN_ACCEPT_KB_ID`/`GNN_ACCEPT_DOCS`, never committed).

**Docs:** the investigation report + this report.

`package-lock.json` root version was inspected: it is stale at 3.68.1 and **four consecutive
releases did not update it** — the normal bump does not touch it, so it was left untouched (no
lockfile regeneration).

## 3. ARCHITECTURE PRESERVED

No new agent, no second vision system, no parallel artifact engine, no storage/schema change, no
capability-router replacement. One executor, `wasApplied()` as mutation truth, `targetResolution`,
lifecycle gating, the write envelope, artifact revisions/publications and the claim check are all
unchanged in behaviour. The normalization/repair/validator guards were **not weakened** — the
text-only attempt-1 refusal (`repair_content_changed`) still refuses (artifact-journey 8c/8e).

## 4. NOTEBOOK 0 KB — FINDING AND RESOLUTION

Finding: the label showed extracted text, not the file. Resolution:
`documentSizeLabel(doc)` returns the real persisted bytes (`2.1 MB`, `8.0 KB`, `0 B` honestly) when
`metadata.size` is present, an explicitly-labelled text size (`149 B text`) when there is no file,
and `size unknown` otherwise — never a false `0 KB`. Applied at all three call sites.

## 5. IMAGE-BYTE IDENTITY PROOF

Both pilot files exist on disk; stored `size_bytes` and SHA-256 in `assets` match the files
(2,210,483 B / 4,247,571 B east/west, hashes recomputed). `ingest_jobs` completed; `asset_vision`
rows carry `qwen3-vl:4b-instruct`. The native harness re-proves upload→disk byte equality
(`0-upload`: stored == on-disk).

## 6. RAW VISION ATTRIBUTION

Raw qwen3-vl output (recorded at ingestion in the live DB **and re-run fresh** for this report with
the exact ingest prompt): captions and observations only — machinery, fencing, shelving, ductwork,
railings; `safety_risks: []`, `suggested_tasks: []` in the fresh run. **No** "cable ladder",
"junction box", "process pipe", "load-bearing", "shear wall", "primary support", "drain/isolate".
Final classification: the over-claims originated in the **text-model synthesis** layer — which had
no evidence contract. Fix applied there.

## 7. ARTIFACT ROUTING FIX

`agentController` computes `documentWriteTurn = hasInlineDocContext && isDocumentWriteCapability(capability)`;
for those turns the heavy `<RESULT>`-only instruction is not appended, the `<RESULT>` Results-panel
substitution cannot fire, and `rewriteReadOnlyDocumentInstruction` replaces the read-only sentence in
the turn's own message with the app's create instruction (cloud) or the honest local note. Router
fixes: `release`/`issue` count only with a document object; `work product` routes to
`create_artifact`; a prohibition never widens the envelope; the canonical block vocabulary is stated
in the capability line. The chat panel's `onDocumentsChange` is wired (selection can persist).

## 8. CORRECTION-FAMILY FIX

`ClaimWriteFamily = 'register' | 'artifact'` on `unattemptedWriteNotice`, `fabricationNotice` and
`unfulfilledIntentNotice`. Artifact wording says the Work Product was not created, offers the
one-step recovery ("ask me again"), never asks for a row/reference/id, and keeps
`Nothing was changed.` Register wording is byte-identical. Family derived from the capability in
`agentController` and from `routeCapability` in `routedChat`.

## 9. EVIDENCE-FIDELITY FIX

`VISUAL_EVIDENCE_DISCIPLINE` (app-owned, ~1.6 KB) states OBSERVATION / INFERENCE / REQUIRED
VERIFICATION, `UNKNOWN — IDENTIFICATION REQUIRED`, proximity≠connectivity with
"POSSIBLE RELATIONSHIP — VERIFY ON SITE", no liveness/ownership/function claims, conditional
treatment advice, no structural role from a photograph, incomplete coverage is not negative
evidence, enumerate without splitting/double-counting, attribute to source. Appended by
`EnhancedChatPanel` only when a selected source is visual. No schema churn; reuses the 3.77
reader's doctrine and the evidence vocabulary.

## 10. ALL TESTS ADDED

6 unit files / **53 tests**: size label + old-expression witness + call-site pins; write-turn
capability/rewrite/wiring (four provider calls, both gates, family call sites, manifest mapper);
discipline clauses + application decision + panel wiring; claim-family wording (EN/IS, all three
verdicts) + verdict stability; pilot-prompt routing + prohibition/narrowing + regressions;
executor-level provenance (real `toolExecutor`, dedupe). 2 native harnesses (§12).

## 11. OLD/BROKEN BEHAVIOUR PROOF

With the production changes stashed, the new suite **fails 20 of 53 assertions across 5 of 6
files** (the sixth pins the executor's manifest pass-through, which was never broken). The exact
pre-fix behaviours are asserted in-test: `release`→publish, prohibition→`['task']`/`['project']`,
`Math.round(content/1024)` → `0KB`, family-blind notice text.

## 12. NEW BEHAVIOUR PROOF

* **`.e2e-tauri/visual-survey-defect.mjs` — 20/20 assertions**, built binary, isolated DB, real
  upload → real ingest → chat selector → model stand-in, **across a process restart**:
  selection persists; badges read real bytes; the model receives the create instruction and the
  discipline and NO prohibition/`<RESULT>`; exactly ONE artifact with both source ids in
  `sourceManifest`; zero canonical register writes; no Results-panel substitution; the artifact
  correction names the Work Product and never a row; artifact + provenance survive restart.
* **`.e2e-tauri/atlas-acceptance-visual-survey.mjs` — 14/14 checks** (real provider, real
  pre-ingested images, DB copy with WAL, outbound neutralised): provider
  `openrouter/google/gemini-3.1-flash-lite`; both real documents selected; exactly ONE artifact
  `Wall Demolition — Existing Conditions Survey` (freeform_professional, 8 blocks) in the KB's own
  project `64517cf7…`; `sourceManifest` names both photographs; content 1,898 chars with a
  Verification-Required column, `UNKNOWN — IDENTIFICATION REQUIRED`, structural verification
  phrased as a requirement ("must be verified by a structural engineer to confirm they are
  non-load-bearing"), coverage limitations stated ("Lack of visible hazards … does not imply the
  absence of utilities"); zero canonical register writes; no other project touched; no correction.
* Regressions on the built binary: **smoke PASSED**, **artifact-journey 81/81 across a restart**
  (including the 8c/8e refusals and provenance), **lifecycle-ui PASSED** (39 checks).

## 13. REAL qwen3-vl RUN

Fresh run for this report (exact ingest prompt, `qwen3-vl:4b-instruct`, Ollama :11434) on both
pilot photographs: west 175 s, east 81 s — output quoted in §6 (observations only; no service
identity, structural role, treatment advice or connectivity). The ingestion runs recorded in the
live DB (13:46, built 3.78.0) are the same model and shape.

## 14. REAL GEMINI 3.1 FLASH-LITE RUN

The live acceptance above: model calls recorded in `ai_performance_list` during the turn —
`openrouter` 3,251 ms and 840 ms (the streaming turn plus its follow-up), plus one `llamacpp`
6,209 ms local health/TTF probe; the turn completed in 4.8 s and created the artifact.

## 15. NATIVE BUILD RESULT

Release build only through the canonical path (`npm run build:tauri` → `build.ps1`), twice
(15:50 initial, 16:07 after the manifest-type correction). Binary
`src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` 26,439,250 B (16:07);
installer `Gunnars Notebook_3.78.1_x64-setup.exe` 8,983,579 B (16:07). Exit codes not masked.

## 16. PERSISTENCE / RESTART RESULT

Native harness session 2: the artifact and its `sourceManifest` reopen after a full process
restart on the same database (`R-restart` ×2). The artifact-journey restart block also passed with
its publications byte-identical.

## 17. CANONICAL REGISTER-WRITE COUNT

**Zero** in every run: native (`B-registers`: rfis/risks/submittals/change orders/tasks/notes/
deliverables unchanged), live (`4-registers`: rfis/tasks/risks/submittals/change orders unchanged
for the project; `4-isolation`: every other project's fingerprint identical).

## 18. DEEPSWEEP RESULT

`node scripts/deepsweep-scan.mjs --csv …`: every finding on the changed files classifies as
scanner false positive (prose matching a rule), test-only, or intentional; **0 requiring review**,
consistent with the standing ledger.

## 19. KNOWN LIMITATIONS

* The native harness bounds its ingest wait (30 s) and does not depend on vision output; a real
  vision ingest of the synthetic fixtures can exceed that on a contended CPU (observed: the shared
  machine was running an unrelated `scripts/needle` benchmark at ~100 % CPU during part of the
  session). The real-vision proof therefore rests on the live database's recorded ingestion (hash
  matched) plus the fresh direct qwen run — not on a completed re-ingest during the harness.
* The live journey retried once (the user's own recovery) only if the first attempt created
  nothing; it did not need to.
* `docs/ATLAS_3_77_REAL_PROJECT_STARTUP_AUDIT.md` sits untracked in the tree and is not part of
  this change; it was left alone.
* The 2,766 standing `@typescript-eslint/no-explicit-any` warnings are unchanged in kind; eslint
  exits 0 errors.
* The live harness reads real document identity from environment variables by design; a CI run must
  supply them.

## 20. EXACT COMMIT

Code + tests + harnesses + both reports: **`2ccb9103631c0563867358ade8f2b9e43610c3b6`**
("fix(atlas): the visual survey journey - image size truth, document-turn writes, correction
family, evidence discipline (3.78.1)"), auto-pushed to `origin/feature/atlas-pm-workflows` by the
repository's post-commit hook. The hash line of this section lives in the documentation-only
follow-up commit immediately after it.

---

**Verdict: IMPLEMENTATION GATES PASSED — READY FOR INDEPENDENT REVIEW.**
This report is the builder's own evidence, not independent certification.
