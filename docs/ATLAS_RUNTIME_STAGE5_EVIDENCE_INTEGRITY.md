# ATLAS RUNTIME STAGE 5 — EVIDENCE & EPISTEMIC INTEGRITY

**Status:** IMPLEMENTATION COMPLETE — READY FOR INDEPENDENT REVIEW
**Baseline:** v3.79.16, runtime commit `eaf2d2d`, certification commit `034556d` (frozen; Stage 1–4 complete)
**Scope:** evidence integrity only. No new table, no schema migration, no second truth store,
no authority ladder, no write-authority change.

> Working record, not a certificate. Native and live-provider acceptance were **not executed in
> this session** (see §6). An independent reviewer must build and run them.

---

## 1. The question this stage answers

**What do I know, why do I know it, and how strong is that knowledge?** — without widening write
authority. Stage 5 labels what already exists; it decides no truth and grants no permission.

## 2. The four axes (categorical, never a ladder)

| Axis | Values | Meaning |
|---|---|---|
| `SourceClass` | application_state · project_evidence · reference_material · work_product · conversation · model_narrative · unknown | relationship to the project |
| `EvidenceBasis` | canonical_application_state · direct_visual_record · direct_site_observation · design_intent · regulatory_requirement · technical_reference · reported_information · user_confirmation · authored_work_product · model_interpretation · historical_precedent · unknown | WHY this source can speak. Categorical — never ranked, never numeric |
| `EvidenceEpistemic` | confirmed · observed · inferred · tentative · unknown | how strongly the app states THIS candidate |
| `Currentness` | current · superseded · unknown | unknown ≠ current; superseded ≠ hidden |

Modality (`native_text` · `vision_transcription` · `visual_observation` · `mixed` · unknown) and
`DocRole` are separate. `docRole` never implies `sourceClass`: a current drawing is
`drawing` + `project_evidence`; the same drawing from a historical project is `drawing` +
`reference_material`.

**No global ranking of `EvidenceBasis` exists.** The existing priority (explicit target → anchored
relatedness → semantic relevance → materiality → open state → recency) is unchanged.

## 3. Where semantics live (ownership unchanged)

| Owner | What it keeps |
|---|---|
| `src/renderer/lib/evidence/` | the shared vocabulary, candidate classification, rendering, manifest projection |
| `artifact_revisions.source_manifest` | the immutable durable revision provenance snapshot |
| `knowledge_base_documents.metadata` | durable document classification (additive JSON, no migration) |
| attachment/file provenance | source identity, hashes, page/chunk, modality |

The stores are not collapsed; only their **semantics** are unified.

## 4. Implementation, phase by phase

- **Phase 0 — baseline.** `tsc` 0; `vitest` 4,793 passed / 8 skipped / 271 files; `cargo`
  274 passed / 0 failed / 9 ignored; `eslint` 0 errors.
- **Phase 1 — model-narrative quarantine.** The communication collector no longer renders the
  stored `analysisJson.summary` (model synthesis); the message's own excerpt is the source, while
  validated findings may still ANCHOR it. Digest and `PROJECT_STATE` documents classify as
  `model_narrative` / `model_interpretation` / `inferred` and are manifest-ineligible. Minni
  (`formatMemoriesForPrompt`) is marked `[model-generated]`.
- **Phase 2 — shared taxonomy.** `SourceClass`, `EvidenceBasis`, `Currentness`,
  `EvidenceModality`, `DocRole` in `evidence/types.ts` + `evidence/vocabulary.ts`, with strict
  fail-closed parsers. `EvidenceCandidate`, `EvidenceManifestEntry` and `SourceManifestEntry`
  gained optional additive fields.
- **Phase 3 — collector semantics.** Register rows are `application_state` /
  `canonical_application_state` / `confirmed`, with `[reported]` on their free text; the six
  narrative row types are named. Documents are classified from TRUSTED metadata only
  (`evidence/documentClass.ts`); extensions carry no meaning. Raw image = `direct_visual_record`,
  OCR = `vision_transcription`/`inferred`, AI caption = `visual_observation` /
  `model_interpretation` / `inferred` / `[model-generated]`. A user's declarative confirmation is
  `conversation` / `user_confirmation` / `confirmed` with `[user-confirmed]` and is
  manifest-ineligible (no durable row). The artifact self-reference guard excludes the artifact's
  own publication documents.
- **Phase 4 — trusted document metadata writer.** `evidence/documentMetadata.ts`: a
  read-modify-write MERGE over `knowledge_base_documents.metadata` that touches only the Stage-5
  keys and preserves every unrelated key; validates values against the vocabulary; enforces
  same-knowledge-base supersession. The `update_document_classification` tool (cloud-only) exposes
  it through the ONE executor, gated by project lifecycle and by proving the notebook belongs to
  the resolved project. Published artifacts already carry `metadata.artifactId` from Rust, so the
  work-product path needs no migration.
- **Phase 5 — artifact provenance.** `SourceManifestEntry` gained optional `sourceClass`,
  `evidenceBasis`, `currentness`, `modality`; the collector carries them onto the manifest; the
  narrative `[reported]` note is persisted. The persistence-side self-reference strip in
  `toolExecutor` removes a source entry resolving to the artifact's own published document. Rust
  `validate_source_manifest` validates the new optional fields without weakening the existing
  sourceType / visual-hash / project checks.
- **Phase 6 — grammar.** `renderEvidenceLine` emits the canonical cluster
  `[class:…][epistemic][basis:…][currentness:…][modality:…]` in order, then the app-owned
  `[reported]` / `[model-generated]` / `[user-confirmed]` markers. `encodeEvidenceValue` remains
  the ONE escaping boundary, so source text can never forge a Stage-5 token.
- **Phase 7 — adversarial suites.** `stage5Vocabulary`, `stage5CollectorSemantics`,
  `stage5CollectorBundle`, `stage5NarrativeQuarantine`, `stage5DocumentMetadata`,
  `stage5DocumentClassificationTool` (+54 tests), plus a Rust manifest
  validation/immutability test.

## 5. G9 A–J (deterministic evidence)

| Case | Deterministic status | Basis |
|---|---|---|
| A. image sign ≠ fire compartment | PASS (evidence level) | caption is `model_interpretation`/`inferred`; `direct_visual_record` only with trusted metadata |
| B. service/pipe ≠ circuit identity | PASS (evidence level) | no basis asserts function/ownership/state |
| C. regulation vs site condition | PASS | `regulatory_requirement` vs `direct_visual_record`/`model_interpretation` |
| D. user confirmation, no durable fact | PASS | `conversation`/`user_confirmation`/`confirmed`, manifest-ineligible |
| E. new photo vs old survey both visible | PASS | epistemic preserved; no contradiction resolution; both render |
| F. Rev B supersedes Rev A | PASS | `[currentness:superseded]`; remains retrievable; not hidden |
| G. absent load data preserved | PASS (evidence level) | no collecting path invents a value |
| H. historical drawing stays reference | PASS | trusted `reference_material`/`historical_precedent` |
| I. AI meeting analysis ≠ provenance | PASS | `analysisJson` quarantined; the raw record is the source |
| J. Artifact A self-citation prevented | PASS | collector exclusion + persistence strip |

The final "does the MODEL refrain from concluding" delta is a live-provider acceptance and is
**not** claimed here.

## 6. Validation (this session)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run --testTimeout=120000` | **4,849 passed / 8 skipped / 0 failed** (281 files passed, 2 skipped) |
| `npx vitest run` (default) | equivalent pass set, but a few files flake on 30 s transform/import timeouts under full parallel load; every failing file passes in isolation and none is related to Stage 5 |
| `cargo test -- --skip export_bindings --test-threads=1` | **275 passed / 0 failed / 9 ignored** (baseline 274 + the Stage-5 Rust test) |
| `npm run lint` | **0 errors** (3,195 standing `no-explicit-any` warnings) |
| `sourceEncoding.test.ts` | passed (all new/edited sources are UTF-8) |
| Stage-5 suites | 54/54 |
| Native WebView2 harness | **NOT RUN** — needs a rebuilt 3.79.x binary; the frozen 3.79.16 binary does not contain Stage 5 |
| Live-provider acceptance | **NOT RUN** — no provider key/harness execution in this session |

## 7. Backward compatibility

Legacy documents and manifests missing the new fields read fail-closed as `unknown`/absent and do
not crash. No migration. Old revision manifests are immutable and never rewritten when a source's
metadata later changes.

## 8. Deliberately NOT done (Stage 6/7 boundaries)

No Minni/pulse/living-brief consolidation, no automatic durable extraction of user-confirmed
facts, no contradiction table or reconciliation graph, no planning/autonomy change.
