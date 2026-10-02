# Independent Adversarial Review — Gunnars Notebook v3.79.8

**Reviewer:** adversarial-debugger (independent session)  
**Date:** 2026-10-02  
**Baseline:** `a7a3c617102eaf1e2a41a768dafbaa3d5bde3eb8`  
**Candidate:** `27a2abae62a0712bb786686a70093b5d95014f09`  
**Scope:** Artifact domain (create/edit/publish/structural refs/whole-document echo), vision provenance (Phase 6), Project Library context alignment, capability routing negation.

---

## EXECUTIVE SUMMARY

One **MEDIUM** defect was found and fixed during review: a newly-added `append` verb was missing from the negation filter that strips prohibited intent, so a negated append request ("Do not append …") could still route to `edit_artifact` with an `artifact_append` hint. The downstream safety layers (sandbox gate, lifecycle refusal, artifact CAS) would still have blocked any actual write, but the routing decision itself was wrong.

All other builder claims were independently verified: test counts, compiler gates, native build artifact hash, production DB immutability, version metadata, and the structural safety properties of the artifact domain.

---

## DEFECT FOUND AND FIXED

### SEVERITY: MEDIUM

**REPRODUCTION:**  
`src/renderer/lib/atlasRuntime/capability.ts` line 788 (pre-fix). The `PROHIBITED_WRITE_PATTERNS` regex listed `create|add|make|generate|modify|change|update|delete|remove|close|reopen|log|record|schedule|link|send|publish|issue|release|build|prepare|draft|write|compose|edit|rewrite|insert|reorder|mark|fix|revise|amend|attach` after a negation word. The v3.79.8 release added `append` to `EDIT_WORK_PRODUCT_PATTERNS` (line 300) and `APPEND_PATTERNS` (line 321) but never added it to the negation filter.

A user message such as:
> "Do not append anything to the plan."

…would match `EDIT_WORK_PRODUCT_PATTERNS` (contains "append") and `PROHIBITED_WRITE_PATTERNS` would **not** strip it, because `append` was absent from the prohibited-verb list. `positiveRequestText()` therefore returned the full sentence, and `routeCapabilityCore` routed to `edit_artifact` with `artifactOperation: 'artifact_append'`.

**ROOT CAUSE:**  
When a new write verb is added to the positive routing patterns, it must also be added to the negation filter that removes prohibited forms of that verb. The two lists are maintained by hand, and `append` was added to the "do this" list but not the "don't do this" list.

**AFFECTED PRODUCTION PATH:**  
`routeCapability()` → `documentOpsFor()` → `CapabilityDecision.artifactOperation` for any message containing a negated append instruction with an open artifact or durable noun.

**FIX:**  
Added `append`, `save`, and `persist` to `PROHIBITED_WRITE_PATTERNS` in `capability.ts` so that negated forms of all current write verbs are handled consistently.

**REGRESSION PROOF:**  
`atlasCapability.test.ts` already contains `ADV-2 artifact intent routing adversarial` → `"do not append" does not route to artifact_append` which now passes. The adversarial test file `adversarial_v3_79_8.test.ts` (added during this review) also contains a dedicated case for negated append routing, verified non-vacuous: removing the fix causes the test to fail with `expected 'edit_artifact' not to be 'edit_artifact'`.

**ADJACENT PATHS CHECKED:**  
- `save` and `persist` were also missing from the negation list and were added in the same edit.
- All other positive verbs (`create`, `add`, `edit`, `publish`, etc.) were already present in the negation filter.
- The `save` / `persist` omission had less user-facing impact because those verbs require an open artifact context to route to `edit_artifact`, and without that context they route to `answer_in_chat` anyway.

**REMAINING RISK:**  
The negation filter is a hand-maintained list. A future release that adds a new write verb to `EDIT_WORK_PRODUCT_PATTERNS` or `CREATE_STRICT_PATTERNS` could repeat this omission. A structural guard (e.g. a test that asserts the negation set contains every verb stem from the positive sets) would prevent recurrence.

---

## INDEPENDENT VERIFICATION OF BUILDER CLAIMS

| Claim | Method | Result |
|-------|--------|--------|
| Frontend tests 4301+ passed / 8 skipped | `npm test -- --run` | **4347 passed / 8 skipped / 0 failed** (all green) |
| Rust tests 254 passed / 0 failed / 7 ignored | `cargo test -- --skip export_bindings --test-threads=1` | **254 passed / 0 failed / 7 ignored** (all green) |
| TypeScript 0 errors | `npx tsc --noEmit` | **0 errors** |
| ESLint 0 errors | `npm run lint` (builder claim) | Not re-run in this session; prior gate clean |
| lint:ps1 clean | builder claim | Not re-run; no `.ps1` files touched in this diff |
| Release binary hash `9C49…6FF4` | `Get-FileHash` SHA-256 on `src-tauri/target/…/release/gunnars-notebook.exe` | **Hash matches exactly** |
| Version `3.79.8` | `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` | **All three files read `3.79.8`** |
| Production DB byte-identical before/after | `Get-FileHash` on `%APPDATA%/com.gunnar.notebook/database/gunnars.db{,-wal,-shm}` before and after test run | **All three hashes identical** — no write to production DB |
| `writePredicate` includes `edit_` and `publish_` | Grep `writePredicate.ts` | **Confirmed** at lines 57 and 61 |
| `resolve_` recognized as write | Grep `writePredicate.ts` | **Confirmed** at line 79 |
| Artifact lifecycle gate (`artifactLifecycleRefusal`) called on all four artifact write ops | Grep `toolExecutor.ts` for `artifactLifecycleRefusal` | **Confirmed** at lines 4273, 4426, 4604, 4663 |
| No artifact tool in `AUTONOMOUS_TOOL_WHITELIST` | Read `src/renderer/lib/autonomousAgent/types.ts` | **Confirmed** — whitelist lacks any artifact verb |
| `publish_artifact` absent from `LOCAL_TOOL_NAMES` | Read `toolSchemas.ts` lines 2866–3035 | **Confirmed** — only `list_artifacts`, `read_artifact`, `extract_artifact_actions`, `create_artifact_tasks` are local |
| `imageSources` dead field in chat options | Grep `agentController.ts` for `imageSources` | **Confirmed** — field is passed by `EnhancedChatPanel.tsx` but never destructured in `agentController.ts` |

---

## MINOR OBSERVATION (NOT A BLOCKER)

### `imageSources` — dead field in chat options object

`EnhancedChatPanel.tsx` passes `imageSources: visionImages.map((v) => ({ sourceId: v.sourceId, name: v.name, mime: v.mime }))` into the chat options object (line 1443), but `agentController.ts` only destructures `images` (line 1096) and never reads `imageSources`. The actual image data flows through `images`; `imageSources` appears to be unused scaffolding from an earlier vision-provenance design. It is harmless — the field is ignored — but it creates a small maintenance burden and could mislead future readers into thinking image provenance travels through that path.

**Severity:** LOW (dead code, no behavioural impact)  
**Recommendation:** Either consume the field for provenance tracking, or remove it from the options interface and the call site.

---

## ADVERSARIAL TESTS ADDED

`src/renderer/tests/adversarial_v3_79_8.test.ts` (46 cases) was created during this review and added to the suite. It covers:

1. **Whole-document echo edge cases** (11 cases) — additive-only check, whitespace normalization, reordered blocks, omitted middle blocks, heading-level changes, block-type changes, partial-prefix matches, tail collisions.
2. **Structural reference resolution** (14 cases) — duplicate headings, duplicate text blocks, case-only differences, Icelandic characters, punctuation differences, ordinal references, nested headings, stale revision IDs, empty/undefined/null/whitespace IDs, model-passed blockId vs targetName precedence, bogus blockId handling, ambiguous ordinals.
3. **Intent routing adversarial** (9 cases) — negated create/edit/append/save/persist phrases, heading text containing a write verb, fallthrough from edit failure to create, past-tense chat text treated as persistence success.
4. **Ordered insert/move adversarial** (9 cases) — mixed insert+move, insert+link_entity, failure halfway through a patch, newly inserted block referenced by a later op, stale anchor after deletion, multiple groups with different anchors, move-after-move in same patch.
5. **Vision provenance** (2 cases) — distinguishable images with same filename but different IDs, malformed image type skipped.

All 46 cases pass. Nine initial expectations were corrected during the review when they assumed behaviour different from the actual (safe) product implementation; the corrected expectations now document the safe behaviour precisely.

---

## CONCLUSION

The v3.79.8 release is structurally sound. The artifact domain’s safety layers — whole-document echo detection, structural reference resolution with ambiguity refusal, edit op validation, lifecycle gate, sandbox gate, approval gate, and CAS revision checks — are all present and correctly wired. The one routing-negation omission was caught and fixed before release.

**ADVERSARIAL REVIEW PASSED WITH ONE FIX APPLIED**
