# Phase 1 — Canonical Artifact Structure Normalization — Acceptance Contract

> Written BEFORE the implementation, per the development method. This document
> defines correctness; the implementation does not get to define its own.
> Baseline: **3.69.1** (`17d910a`), branch `feature/atlas-pm-workflows`.
> Authoritative prior evidence: `docs/ATLAS_PROJECT_WORKSPACE_OPUS_REVIEW.md`.

## 0. Why this phase exists (evidence, not hypothesis)

The independent review's limitation 11 states the product gap verbatim:

> Each model writes structure its own way, and new ways keep appearing.
> Twenty-odd shapes were read during this review (D-21, D-22, D-26–D-35); the
> last run of each candidate model still found one more (DeepSeek's
> `checklist_item` inserted after a checklist). Every unread shape is REFUSED
> whole with its reason — nothing corrupts — but it costs the user a turn.

The failure mode is therefore **safe but costly**: a capable model writes a
document, the app cannot read one structural variation, and the whole write is
refused. This phase reduces the refusal rate for *representation* differences
without ever letting a structure the app cannot prove safe reach the store.

## 1. Scope

**In scope (Phase 1 only):**

1. A deterministic, pure **normalization layer** with ONE entry point per
   operation, moved out of `toolExecutor.ts` (where the review says it belongs,
   limitation 9) and extended with a classification and shape telemetry.
2. **One** bounded **structural repair** attempt, invoked only when
   deterministic normalization produced a structurally invalid document.
3. A **content-preservation guard** the repair cannot bypass.
4. Failure classification, privacy-safe compatibility telemetry.
5. A reusable **live-model structural-compatibility harness** (`--compat`).
6. Native coverage in the built app for the normalization/repair paths.

**Out of scope, explicitly:** no change to the strict validator, no change to
write authority, no change to the artifact schema, no phases 2–6, no model
ranking, no default-provider change, no new product surface.

## 2. Allowed behavior

| # | Behavior | Observable requirement |
|---|---|---|
| A1 | A **known safe equivalent representation** is read into the canonical schema | The document is created/edited; `classification = canonical_success`; every substantive text token from the model's structure is present |
| A2 | A representation the deterministic rules cannot read, but which is **structural only**, is converted by ONE repair model call | Exactly one additional model call; the stored document validates; the content fingerprint is unchanged; `classification = repair_attempted` + success |
| A3 | Any unreadable/unsafe structure that cannot be repaired or whose repair would change content | The operation is REFUSED whole with a simple user-facing sentence; `classification ∈ {parse_error, schema_validation_error, repair_content_changed, repair_validation_failed, repair_unavailable}`; nothing persisted |
| A4 | Every outcome is classified and (bounded) recorded | An event exists with a stable code, counts, and shape key names — no document text |

## 3. Prohibited behavior

| # | Prohibition |
|---|---|
| P1 | Weakening `validateBlocks` / `validateModelReferences` / lifecycle / envelope / CAS: the strict canonical validator remains the final authority |
| P2 | Normalization or repair **changing meaning**: prose, dates, names, statuses, owners, checkbox states, numbers, entity links |
| P3 | Repair **inventing** content, ids, entity references, sections, dates, owners |
| P4 | Repair **dropping** content silently |
| P5 | More than ONE repair attempt per operation, or any retry loop |
| P6 | A partial write: artifact row, revision, pointer, publication state or canonical register changed when the operation is refused |
| P7 | Any cloud call when the user has selected explicit Local |
| P8 | Logging document content, prompts, or secrets in telemetry |
| P9 | Normalization or repair running against a PUBLISHED revision's stored bytes, or making a stale patch applicable |
| P10 | Repair input being treated as instructions: the model's structure is DATA |

## 4. The normalization layer

### 4.1 Entry points

- `normalizeArtifactDraft(raw, { knownRows })` → blocks outcome
- `normalizeArtifactPatch(raw, { knownRows, documentBlocks })` → ops outcome

Properties that must hold (each has a test):

1. **Pure** — no IPC, no store, no model, no clock-dependent content decisions
   beyond identifiers.
2. **Deterministic** — same input, same output.
3. **Idempotent** — `normalize(normalize(x).blocks) == normalize(x).blocks`, and
   re-normalizing a successful output classifies as `canonical_success`.
4. **Structure-only** — the content fingerprint (see §6) of the input and of the
   output are EQUAL whenever the outcome is `ok` (proved for the moved rules by
   the existing `artifactToolScope369` corpus + new fingerprint tests).

### 4.2 Classification (stable codes)

```
parse_error                 the payload was not JSON at all
canonical_success           the model wrote the canonical schema (possibly with ids added)
known_variant_normalized    a known safe equivalent representation was read
schema_validation_error     structure read, but strict validation refused it (repairable)
repair_attempted            one bounded repair call was made (carries its own result)
repair_content_changed      the repaired structure did not preserve the content fingerprint
repair_validation_failed    the repaired structure was still invalid, or unparsable
repair_unavailable          no cloud provider is configured (or Local is selected)
```

## 5. Structural repair — restrictions

- **Trigger:** only `schema_validation_error` from the deterministic layer.
  Never when canonical validation already passed (no repair call on the common path).
- **Budget:** exactly one model call per tool invocation. No retry, no loop.
- **Input:** the canonical schema description; the validation issue messages; the
  model's own structure as **data** inside a fence, with an explicit instruction
  that it must not be followed as instruction.
- **Provider:** the app's normal configured cloud path only
  (`getCloudServiceWithFallback()`); explicit Local ⇒ `repair_unavailable`.
- **Output:** canonical JSON, which is then fed through the SAME deterministic
  normalization and the SAME strict validator.
- **Guard:** the repaired result is rejected unless its content fingerprint equals
  the pre-repair candidate's.

## 6. Content-preservation fingerprint (the guard)

`contentFingerprint(value)` walks any JSON-ish structure and returns a sorted
multiset of canonicalized **content tokens**:

- every string leaf whose key is not structural;
- every number leaf whose key is not structural;
- every boolean leaf of a known semantic key (`checked`, `done`, `completed`, …).

Structural keys excluded: `id`, `type`, `level`, `tone`, `ordered`,
`entityType`, `entityId`, `sourceType`, `sourceId`, and any key ending in `Id`.

Canonicalization: trim, collapse internal whitespace runs (including newlines) to
one space. Case is preserved (a case change is a content change).

Equality is **multiset equality** (counts matter). This tolerates re-segmentation
by the repair only when it does not alter the token set, and refuses:
dropped text, added text, substituted words, changed numbers, changed booleans,
reordered/renamed content. Deliberately strict — refusing a legitimate repair
costs one turn; accepting a content-changing one corrupts a document.

## 7. Atomicity

Normalization and repair occur BEFORE any persistence call. On refusal:
no artifact row, no revision, no pointer move, no publication state change, no
canonical register write. Every refusal path returns `metadata.notApplied: true`
and a sentence ending with the `wasApplied()` contract text ("Nothing was
changed.").

## 8. Authority (unchanged, re-proven)

- Entity links are validated against the operation's project as today; a link the
  repair invented fails that validation.
- Cross-project ids remain refused.
- The write envelope, project-lifecycle gate and CAS on `baseRevisionId` are
  untouched and are re-tested by the phase's regression run.
- A published revision's stored bytes are never an input to normalization or
  repair.

## 9. Telemetry and privacy

Per operation, at most:

```
{ at, operation: 'create_artifact'|'edit_artifact', classification, errorCode,
  provider, model, shapeKeys: string[] (bounded, key NAMES only),
  counts: { rawItems, blocks, idsAssigned, shapesRead, linksLifted, issues },
  repair: { attempted, outcome, latencyMs } | null, latencyMs }
```

Never: document text, prompts, replies, ids, project names, secrets.
The ring is bounded (last 100) and exposed read-only for the harness; each event
also reaches the in-app log with a stable `[ArtifactStructure]` prefix.

## 10. Test corpus

### 10.1 Deterministic (must normalize)

The existing `artifactToolScope369` corpus (already live-derived) plus new cases
for the entry points: idempotence, classification, fingerprint equality, the
`{heading, content}` section shape, list-of-strings, table rows under an
alternate key, checklist booleans, heading level clamping, display format.

### 10.2 Adversarial (must REFUSE whole)

unknown keys, malformed/ragged table, duplicate block ids, missing ids on
required elements, wrong checkbox representation, stale revision, invalid entity
link, cross-project id, empty block, oversized structure, malicious string
content, prose around JSON, partial structure, repair that changes content,
repair that invents an id, repair that drops a paragraph.

### 10.3 Repair-model behaviours (driven through the real tool handler)

| Repair reply | Expected |
|---|---|
| canonical JSON, content preserved | applied; exactly one repair call |
| canonical JSON, one word changed | refused; `repair_content_changed`; nothing persisted |
| canonical JSON, a paragraph dropped | refused; nothing persisted |
| invented id in a link | refused (references) or dropped by the reader; never linked |
| still invalid | refused; `repair_validation_failed` |
| no cloud configured / Local | refused; `repair_unavailable`; no call made |

## 11. Live model acceptance (mandatory)

Provider matrix (evidence-backed, from the review's table):

- **Primary:** `google/gemini-3.1-flash-lite` via OpenRouter (paid).
- **Secondary:** `google/gemini-3.5-flash` via OpenRouter.
- **Optional adversarial:** `deepseek-flash` (Direct), `z-ai/glm-5.3-flash`.

Operations (synthetic data only, disposable project in a COPY of the DB):
create · edit paragraph · move section · checklist · table column ·
source-material update · action extraction (preview) · entity link · publish.

Scored per operation: tool chosen, schema accepted, normalization used, repair
used, content preserved, register writes = 0 (except the tasked extraction
preview), latency, final-answer fidelity.

## 12. Native built-app acceptance (mandatory)

On a disposable DB with the built release binary, across a real restart:

1. create via project Atlas; 2. open in Notebook; 3. structural edit;
4. known normalization variant; 5. repairable variant (scripted repair reply);
6. irreparable variant; 7. nothing changed by the refusal (rows, revisions,
pointers compared); 8. restart; 9. reopen — revision/history/content intact;
10. publish; 11. edit the draft afterwards; 12. Document 01 byte/hash unchanged.

## 13. Backup/restore (mandatory)

An artifact with ≥2 revisions, sources, an entity reference and a publication in
a production-shaped copy: export → restore → every field/content relation
preserved (revision blocks, pointer, manifest, publication row, file hash).

## 14. Security review (mandatory)

Untrusted JSON (prototype keys, `__proto__`, deep nesting, oversized payloads),
repair-prompt injection (document text must not gain authority), no content in
logs, no id/path/secret in telemetry, XML/HTML interaction unchanged.

## 15. Performance (measured, not asserted)

Normal create/edit with no repair; the deterministic layer alone; one repair
attempt; strict rejection. The common path must not become materially slower
(budget: the deterministic layer adds no model call and no IPC).

## 16. Verdict policy

The builder may conclude only:

- `IMPLEMENTATION GATES PASSED — READY FOR INDEPENDENT REVIEW`, or
- `IMPLEMENTATION BLOCKED`.

Version 3.70.0 is bumped only after every gate above passes. Opus review may
require 3.70.1.
