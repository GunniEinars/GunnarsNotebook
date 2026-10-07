# ATLAS 3.79.22 — Atlas Compatibility / Production Action-Parsing Parity

> v3.79.21 remains RELEASED AND FROZEN and was not modified, moved or retagged.
> v3.79.22 is a NEW WORKSTREAM. It is **NOT tagged**. Its deterministic gates
> have PASSED and the final runtime is frozen for review; its Gemini Direct live
> arm did NOT qualify (§21). No runtime source changed during final certification.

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
  invalidated rather than reused. The follow-up runtime passes advanced it again
  to **4**; the value pinned by the FINAL runtime `620324b` is 4.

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

## 16. Build artifacts (FINAL v3.79.22 GNU release build)

Built from the FINAL runtime commit `620324b90853dc30c76c167d249e12a8d8af156d`.

- Standalone build output:
  `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
  - SHA-256 `E32DBE89DC5905958CB657840699926920996CF2C75C6E1BA3584332C09CF701`
  - size 27,373,553; FileVersion/ProductVersion 3.79.22
- Installer: `.../bundle/nsis/Gunnars Notebook_3.79.22_x64-setup.exe`
  - SHA-256 `2F8A26DD93CE6809CAFBB0AAFDB1D7171C00E20C5E566BA55491FF7CC34FB84C`
- Installed-from-installer product (measured, classification **B**):
  - SHA-256 `B158B85F6AFC87F1CFF16D757E0F881EBF82CED58D9C4BEFFB47D58FAA8B6FF5`
  - size 27,373,553 — same as the build output; Tauri's bundle-type marker
    (`…_VAR_UNK` → `…_VAR_NSS`) is the only byte difference.

`node .e2e-tauri/verify-installed-hash.mjs --version 3.79.22` → classification
**B**, all five checks PASS, explicit `--version 3.79.22` target, a bare
invocation is REFUSED, exit 0. The three certified hashes are pinned in
`.e2e-tauri/lib/installed-hash.mjs`.

> **Superseded (do NOT reuse)** — the pre-`620324b` build (runtime `6c1351d`):
> standalone `9EF31D37C711F3923738BA21C1E579BB034C3BA09F2FDBF4B8B357A432067586`,
> installer `E562F035B92ECF173F6FC2293E51C766333614377D0F64D59FBB2F73E4035041`,
> installed `F278B0CD6CDD7960E8DA5A299BDCD21686922B3507634D575C64DAB1626DB411`,
> size 27,373,041. Those artefacts belong to the earlier probe build and are
> **not** the release candidate.

## 17. Live Gemini Direct verification — the three-run history

Exact operator command (one clean run; do not retry until green):

```
node .e2e-tauri/capability-verification.mjs --live --arm gemini-direct
```

Provider `gemini`, model `gemini-3.1-flash-lite`; the harness copies the real
database, neutralises outbound credentials, patches the copy to the arm, and
runs the built binary. The report records the credential preflight, provider
auth, per-dimension code/stage, attribution and certification.

The Gemini Direct arm was exercised three times. **Only Run 3 is authoritative.**

| Run | Started (UTC) | Result | Authoritative? |
|---|---|---|---|
| 1 | pre-harness-fix | 0/6 — six `provider_error` in ~276 ms; no request left the app | NO (harness defect) |
| 2 | 2026-10-07T08:14:37Z | 4/6 — `tool_use: empty_response`, `artifact_create: repair_refused` | NO (superseded instrument) |
| 3 | 2026-10-07T09:36:40Z | **5/6** — `tool_use` VERIFIED, `artifact_create` FAILED | **YES** |

- **Run 1 measured nothing.** The harness copied the database without the
  matching `.encryption_salt`, the app's local decrypt failed, and `chat()` threw
  before any fetch; the runner flattened that to `provider_error`. This is the
  defect [`ATLAS_3_79_22_HARNESS_FIX.md`](ATLAS_3_79_22_HARNESS_FIX.md) §1 removed.
- **Run 2 was real but on a superseded instrument** (HARNESS_FIX §4): it reached
  Gemini (14 target-provider requests) and did not false-pass, but its
  `tool_use: empty_response` came from a probe that could measure itself and was
  not grounded in production's context. Runtime commits `47e86a1`, `b04aafb` and
  the final `620324b` replaced that probe with the proven canonical read tool
  (`list_tasks`), so Run 2 describes an instrument that no longer exists and is
  **not** the release candidate's result.
- **Run 3 is the release candidate's result.** It is the only run against the
  FINAL runtime commit `620324b`, with the corrected instrument. The full result
  and the certification it underpins are recorded in §20–§22.

## 18. Remaining limitations

- The verifier's allowlist is the advertised catalogue, a subset of production's
  full gate; names gated-but-unadvertised read as `tool_not_called` in the
  verifier vs `wrong_tool` in production. Diagnostic-only; never a false pass.
- The synthetic `read_probe_fact` tool was used only by the early probes; the
  final generic `tool_use` probe reuses the real, read-only `list_tasks`, so the
  generic dimension measures production's own dispatch channel (§20).
- The live Gemini Direct arm is **NOT CERTIFIED**: on the authoritative Run 3,
  5 of 6 required dimensions verified and `artifact_create` failed
  (`repair_refused` / `repair_content_changed` / `document_not_created`). The
  compatibility instrument is verified and working; the failure is a genuine
  capability result of this model on this attempt (§21).
- **Known, non-blocking, harness-only:** a vision-teardown race and pre-existing
  temp-root hygiene remain in the live/native harnesses. Neither affects product
  runtime; both were present before this release and are recorded here rather
  than hidden (§22).

## 19. Release policy

- v3.79.21: RELEASED AND FROZEN. Untouched.
- v3.79.22: new workstream; **NOT tagged**. Deterministic gates PASSED, the final
  runtime is frozen for review, and the Gemini Direct live arm did not qualify
  (§21) — a model-capability result, not a product defect.
- Final runtime commit: `620324b90853dc30c76c167d249e12a8d8af156d`.
- Post-runtime harness/test tooling: `7cc844a` (installed-hash re-pin) and
  `28b4e3f` (recorded Run 3 measurement). Original harness/test tooling:
  `84473987f5386f8f9a10db70f008bec641e2e1c0`.

## 20. Final certification results (FINAL runtime `620324b`)

Deterministic + native certification, run on the FINAL runtime commit
`620324b90853dc30c76c167d249e12a8d8af156d`.

| Gate | Result |
|---|---|
| Unit suite | **6,005 passed / 0 failed / 8 skipped** |
| TypeScript (`tsc --noEmit`) | **0 errors** |
| ESLint | **0 errors** |
| Rust suite | **341 passed / 0 failed / 10 ignored** |
| PowerShell lint (`lint:ps1`) | **18 clean** |
| Source encoding | **4/4** |
| Native smoke | **54/54** |
| Native isolation | **18/18** |
| Native graceful quit | **10/10** |
| Operator acceptance | **47/47, 1 skipped** (deterministic **46/46**) |
| Compact tool-result | **13/13** |
| Cloud seam | **PASS** |
| Vision pipeline | **16/16 PASS** |
| Atlas E2E | **28 scenarios / 255 assertions / 0 failures** |
| Production database | **UNCHANGED** |
| Production encryption salt | **UNCHANGED** |

**No runtime change was made during certification.**
`git diff --name-only 620324b HEAD -- src-tauri/src src/renderer/lib
src/renderer/components src/renderer/pages src/renderer/store` is **empty**. The
only post-`620324b` commits are harness/test (`7cc844a`) and the recorded Run 3
measurement (`28b4e3f`); this docs closure adds nothing else.

## 21. Gemini 3.1 Flash-Lite — authoritative result and qualification

Authoritative run: **Run 3**, provider `gemini`, model `gemini-3.1-flash-lite`,
`startedAt` `2026-10-07T09:36:40.886Z` (`.e2e-tauri/capability-live-report.json`).

| Dimension | State | Detail |
|---|---|---|
| Conversation | **VERIFIED** | — |
| Tool use | **VERIFIED** | real production tool `list_tasks`; `executionReached=true`, `readbackReached=true` |
| Tool result follow-up | **VERIFIED** | 4/4 cases |
| Canonical / project reads | **VERIFIED** | `list_tasks`, `list_rfis` |
| Document creation | **FAILED** | `repair_refused`, `repairCode=repair_content_changed`, `stage=document_not_created` |
| Document editing | **VERIFIED** | 2/2 cases |

- Credential preflight `usable / OK`; salt copied; provider auth `200`.
- Attribution: **13** `gemini` / `gemini-3.1-flash-lite` requests in the run window.
- Ordinary chat after verification: `gemini / gemini-3.1-flash-lite`, `localRows=0`.
- Production database and salt: **UNCHANGED**.
- Attestation: **`NOT_CERTIFIED`** — the single failure is `artifact_create`.

**5 of 6 dimensions verified. This is NOT 6/6 and the arm is NOT certified.**

**Gemini 3.1 Flash-Lite is NOT QUALIFIED AS PRIMARY ATLAS BRAIN.** The
artifact-creation dimension is a genuine failure of this model on this workload
and must always be stated, never hidden. This is a **model capability result, not
a v3.79.22 product defect** — the creation pipeline and its required-content
readback are unchanged, and the other five dimensions verify them.

## 22. Known, non-blocking, harness-only risks

Recorded so they are not mistaken for product defects and not quietly dropped:

- **Vision-teardown race** — a known race in the live/native vision harness
  teardown. Harness-only; no product-runtime effect. Remains a known risk.
- **Pre-existing temp-root hygiene** — stale `gn_capability_*` / isolated-root
  temp artefacts can outlive a harness run on Windows (handles release
  asynchronously). Pre-existing and **non-blocking**; the harness sweeps them on
  the next start (`cleanupStaleCapabilityTemp()` in
  `.e2e-tauri/lib/capability-isolation.mjs`).

Neither risk changed under v3.79.22 and neither gates the release.

## 23. Compatibility instrument verification

In Run 3 the compatibility instrument itself was proven:

- credential preflight classified the copied database + copied salt `usable / OK`;
- one bounded provider auth call returned `200`;
- the app's own ledger attributed the run to `gemini` / `gemini-3.1-flash-lite`
  (13 matching requests), and the ordinary-chat check required both provider and
  model to match (`localRows=0`);
- the production database and `.encryption_salt` were byte-identical before and
  after;
- the run **refused to false-pass** — it exited non-zero and attested
  `NOT_CERTIFIED` for the one genuine failure.

The instrument is verified and honest. It measures the model; it does not take
part in it.
