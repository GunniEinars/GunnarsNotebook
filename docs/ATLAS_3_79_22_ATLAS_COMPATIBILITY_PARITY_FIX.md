# ATLAS 3.79.22 — Atlas Compatibility / Production Action-Parsing Parity

> v3.79.21 remains RELEASED AND FROZEN and was not modified, moved or retagged.
> v3.79.22 is a NEW WORKSTREAM. It is NOT tagged and NOT certified.

## 1. Starting HEAD and repository state

- Branch: `fix/v3.79.22-atlas-compatibility-parity`
- Starting HEAD: `10ca0aea358cc2d56cf50729257dbf5767f57e96`
- v3.79.21 tag object: `7fe15acf0791d10d09c3edad6583f67c9305095c`
- v3.79.21 peeled runtime: `9019cd365c6fa64ac6c0b7e83634761a7413d08f` (unchanged)
- The v3.79.22 changes were uncommitted when this pass began.

## 2. Objective

Close the false-positive / false-negative gap between the Atlas compatibility
verifier and the REAL production action parser, so the verifier can never:

- reject a shape production dispatches (a false capability failure), or
- report a model VERIFIED on syntax production would not act on (a false
  positive).

## 3. Root cause

The verifier ran its own strict reader (`probes.parseActionBlocks`):

- it OMITTED the inline `name(arg=value)` strategy production runs;
- it ADDED a string-aware bare-nested-object fallback production does not have.

Both directions are wrong: the first hid production-valid shapes; the second
credited verifier-only syntax.

## 4. The parity contract

STRUCTURAL parsing is shared and identical. The ONLY difference is tool-name
AUTHORIZATION:

- production gates a name with `agentController.isValidToolName` (the real
  registry);
- the verifier gates a name with its own explicit allowlist.

For equivalent allowed names and the same output, both parsers return equivalent
normalized candidate calls.

## 5. Final parser architecture

- `src/renderer/lib/atlasRuntime/actionBlockParser.ts` — the ONE structural
  parser (`parseActionBlockToolCalls`, `toolArgsOf`, the four strategies, the
  bracket repair, the bare-artifact tolerance). Moved verbatim from
  `AgentController` (prior 3.79.22 pass).
- `agentController.parseToolCalls` passes `isValidToolName` and owns ids/logging.
- `probes.parseActionBlocks` passes `isVerifierToolName` and no other difference.

## 6. Inline `name(arg=value)` format — can it be shared? YES

Production dispatches it (gated by its real tool list), so the verifier must see
it. It is now shared for both callers. The false-positive fear is handled by
AUTHORIZATION: the verifier's allowlist contains only real advertised tools plus
its synthetic `read_probe_fact`, so an arbitrary prose-derived token is never a
call.

## 7. The extra verifier-only bare-object fallback — REMOVED (option C)

`firstBalancedJsonObject` was deleted. Production never dispatches an unfenced
bare object with a nested `args` wrapper, so crediting it was the false positive
this release removes. `firstBalancedJsonObject` and the `maskForeignNamedFences`
/ `toolArgsOf` imports it needed are gone from `probes.ts`.

## 8. Probe temperature determinism

- `buildCloudIo.complete` and `buildLocalIo.complete` now send
  `temperature: PROBE_TEMPERATURE` (= 0).
- `textAiService.executeChatMessages` gained an OPTIONAL `temperature`; when
  omitted the existing chat default applies, so every other caller is
  byte-for-byte unchanged.
- Probe-only: normal Atlas chat, artifact generation, the autonomous loop and
  user conversations never set it.
- Bounded retry is unchanged: only `timed_out`, `provider_error` and
  `empty_response` retry once; a non-empty prose answer that emits no action
  remains a legitimate failed case. No retry-until-green.

## 9. Failure classification

- New code `malformed_action` (distinct from `tool_not_called`).
- New `CapabilityFailureStage` taxonomy set at the observation site:
  `no_action`, `malformed_action`, `repaired_action`, `wrong_tool`,
  `invalid_arguments`, `tool_execution_failed`, `tool_result_followup_failed`,
  `document_not_created`, `document_readback_failed`, `edit_not_applied`,
  `timeout`, `provider_error`, `empty_response`.
- Retained on the case diagnostic and the dimension result; surfaced as
  `data-stage`, in the app log summary and in the live report JSON. The UI stays
  concise and renders the existing code sentences.
- `CAPABILITY_TEST_VERSION` 2 → 3 (probe design changed), so stale records are
  invalidated rather than reused.

## 10. Model metadata wording

`modelToolsUnknown` changed in both locales:

- en: "Capability metadata not published in the model list"
- is: "Hæfnigögn ekki birt í líkanalistanum"

UNKNOWN is now distinct from UNSUPPORTED ("no tool calling"). The three concepts
stay separate: catalogue metadata, the native provider tool probe, and the
measured Atlas compatibility result.

## 11. Files changed

Runtime:
- `src/renderer/lib/atlasRuntime/actionBlockParser.ts` (new)
- `src/renderer/lib/agentController.ts`
- `src/renderer/lib/atlasCapability/probes.ts`
- `src/renderer/lib/atlasCapability/runner.ts`
- `src/renderer/lib/atlasCapability/types.ts`
- `src/renderer/lib/textAiService.ts`
- `src/renderer/store/useAtlasCapabilityStore.ts`
- `src/renderer/components/settings/AtlasCompatibilityCard.tsx`
- `src/renderer/i18n/locales/en/settings.json`
- `src/renderer/i18n/locales/is/settings.json`

Tests/harness:
- `src/renderer/tests/actionBlockParserParity.test.ts` (new)
- `src/renderer/tests/artifactFence3794.test.ts`
- `src/renderer/tests/atlasCapabilityProbes.test.ts`
- `src/renderer/tests/atlasCapabilityRunner.test.ts`
- `src/renderer/tests/modelPicker.test.tsx`
- `.e2e-tauri/capability-verification.mjs`

Release tooling (separate commit):
- `.e2e-tauri/lib/installed-hash.mjs`
- `src/renderer/tests/installedHashProvenance.test.ts`

## 12. Version locations

`package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`,
`src-tauri/tauri.conf.json` → `3.79.22`. No version file was invented.

## 13. Deterministic gates

- `npx tsc --noEmit` → 0 errors.
- Unit suite → 5,966 passed / 8 skipped (361 files passed, 2 skipped).
- ESLint → 0 errors (changed files carry the repo's standing `no-explicit-any`
  warnings only).
- `npm run build:renderer` → built OK (4,795 modules).
- Rust source unchanged; Rust tests not rerun (only the Cargo version bumped).
- `node .e2e-tauri/verify-installed-hash.mjs --version 3.79.22` → classification
  B, all five checks pass, exit 0.

## 14. Non-vacuity against v3.79.21

`actionBlockParserParity.test.ts` reconstructs the pre-3.79.22 verifier and shows
it returned DIFFERENT answers on the shapes this release fixes:

- it returned `[]` for the bare artifact document (GAP 1 would have failed);
- it ACCEPTED the verifier-only bare nested object (the removed false positive);
- it returned `[]` for an inline real-tool call production dispatches.

## 15. Adversarial self-check (Phase 7)

1. Compatibility structurally parses nothing production would not — identical
   structural strategies; `read_probe_fact` is authorization, not structure.
2. Production can read names in its registry that are not advertised; that is an
   authorization difference with diagnostic-only effect (never a false VERIFIED).
3. Differences are limited to explicit tool-name authorization.
4. A synthetic probe tool is never authorized in production (proved by test).
5. Prose cannot become a VERIFIED call on a name outside the allowlist; a real
   tool named inline is one production dispatches too.
6. A bare artifact response now passes creation exactly when production creates
   the artifact.
7. Repaired bracket output passes exactly when production repairs it (same code).
8. String args are normalized identically (same `toolArgsOf`).
9. Temperature 0 is probe-only.
10. Normal Atlas sampling is unchanged (verified by unit + source assertions).
11. No success predicate weakened.
12. Document creation still verifies only after create + required-content
    readback.
13. Document editing still verifies only after a changed readback.
14. UNKNOWN catalogue metadata remains distinct from verified capability.

## 16. Build artifacts (fresh v3.79.22 GNU release build)

- Standalone EXE: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
  - SHA-256 `9EF31D37C711F3923738BA21C1E579BB034C3BA09F2FDBF4B8B357A432067586`
  - size 27,373,041; FileVersion/ProductVersion 3.79.22
- Installer: `.../bundle/nsis/Gunnars Notebook_3.79.22_x64-setup.exe`
  - SHA-256 `E562F035B92ECF173F6FC2293E51C766333614377D0F64D59FBB2F73E4035041`
  - size 9,292,627
- Installed-from-installer product (measured):
  - SHA-256 `F278B0CD6CDD7960E8DA5A299BDCD21686922B3507634D575C64DAB1626DB411`
  - same size; bundle-type marker is the only byte difference.

## 17. Live Gemini Direct verification

Exact operator command (one clean run; do not retry until green):

```
node .e2e-tauri/capability-verification.mjs --live --arm gemini-direct
```

Provider `gemini`, model `gemini-3.1-flash-lite`; the harness copies the real
database, neutralises outbound credentials, patches the copy to the arm, and
runs the built binary. The report includes the exact failure stage per case.

**HARNESS HARDENING (post-adjudication) + first real live run** —
[`ATLAS_3_79_22_HARNESS_FIX.md`](ATLAS_3_79_22_HARNESS_FIX.md). The original
live invocation failed every dimension as `provider_error` in ~276 ms because the
DB copy did not carry the `.encryption_salt` and the harness had no credential
preflight (and could still exit 0 on six failed dimensions). The harness now
builds a self-contained isolated root (database **and** matching salt, launched
with `GUNNARS_DATA_DIR` + `GUNNARS_DB_PATH`), classifies the credential distinctly
(`CREDENTIAL_MISSING` / `CREDENTIAL_DECRYPT_FAILED` / provider rejection), and
certifies a live arm only when every required dimension is `verified` **and** the
app's ledger proves a target-provider request. Run once, clean: 4 of 6 dimensions
verified; `tool_use` failed `empty_response`, `artifact_create` failed
`repair_refused`; provider auth 200; 14 Gemini requests recorded; production DB and
salt unchanged; exit non-zero. **NOT CERTIFIED.** Harness/test/docs only — no
runtime change.

## 18. Remaining limitations

- The verifier's allowlist is the advertised catalogue, a subset of production's
  full gate; names gated-but-unadvertised read as `tool_not_called` in the
  verifier vs `wrong_tool` in production. Diagnostic-only; never a false pass.
- `read_probe_fact` is (by design) verifier-only.
- The live Gemini run executed once against a valid, provider-accepted
  credential, but 2 of the 6 required dimensions failed on this attempt
  (`tool_use: empty_response`, `artifact_create: repair_refused`), so the arm is
  **NOT CERTIFIED**. The harness fix itself is complete and proven; whether these
  two failures are model nondeterminism or a probe-design issue is a separate,
  out-of-scope runtime question.

## 19. Release policy

- v3.79.21: RELEASED AND FROZEN. Untouched.
- v3.79.22: new workstream; NOT tagged; NOT certified before the live run.
- Exact commits: runtime `6c1351d12c59d7b00e7ba6aa50dd09bfc118c863`; harness/test
  tooling `84473987f5386f8f9a10db70f008bec641e2e1c0`.
