# ATLAS B2 - B2-RESIDUAL-01 standalone conversation identity correction

- Date: 2026-10-26/27
- Scope: the single remaining B2 release blocker, **B2-RESIDUAL-01 - standalone-page
  conversation history and project identity divergence**
- Installed production: **v3.79.36 - untouched**
- Frozen v3.79.37 installer / rollback archives: **untouched**
- Working tree: uncommitted; no staging, commit, push, installation, production migration,
  credential operation or Windows security change
- Acceptance binary: unbundled `tauri build --no-bundle`; **no installer built**

This report does not declare final B2 acceptance. It hands the correction to an independent
reviewer.

> **Superseded for source/binary identity by C4 (2026-10-27).** The final M1/M2 closeout is
> [`ATLAS_B2_FINAL_M1_M2_CLOSEOUT.md`](ATLAS_B2_FINAL_M1_M2_CLOSEOUT.md); its source and binary
> identity are authoritative in
> [`ATLAS_B2_FINAL_AUTHORIZATION_MANIFEST.md`](ATLAS_B2_FINAL_AUTHORIZATION_MANIFEST.md) §C4. The
> standalone-surface correction recorded below is unchanged and remains in force.

---

## 1. Proven original cause

The independent acceptance was correct. Two different identities were live at once on a
standalone page:

- `/tasks`, `/rfis` and `/risks` have **no route project** (`/projects/:id` does not match).
- Those pages publish the project of the open/selected row through
  `useAtlasContextStore.surfaceProjectId`.
- `agentController.processMessageStream` already resolved the ONE canonical turn scope from
  `operation -> named project -> route -> surface` (`resolveTurnProjectScope`).
- **`ChatInterface` did not use that scope for conversation state.** It read the raw route id:
  - history load: `getContext(conversationId, params.id || undefined)`
  - clear: `clearContext(conversationId, params.id || undefined)`
  - vision pre-pass: `buildCloudDispatchRequest({ projectId: params.id ?? null })`
  - and it passed `params.id` to the controller instead of the pinned effective id.

So on a standalone page the turn ran under Project A, while the panel loaded and cleared the
**portfolio/base** transcript. Additionally:

- `agentController.clearContext` deleted `base::A` **and the shared base row**, so clearing A
  erased the portfolio conversation and could wipe another project's legacy messages.
- RAG received the raw route `projectId` (undefined on standalone pages), so retrieval was
  portfolio-wide even though the prompt was project-scoped.
- No sequence guard existed for asynchronous history reads, and no turn-identity guard existed for
  an in-flight response. A slow A read could overwrite B, and an A answer could be appended to the
  UI after the user selected B.
- The vision pre-pass asked for a **portfolio-scope image authorization** on a standalone project
  turn.

Affected execution paths: standalone Tasks/RFIs/Risks page -> surface publisher -> ChatInterface
history display, send, vision authorization, clear, grant revocation; controller RAG retrieval;
Notebook Atlas history load/clear (same raw-id mismatch against its linked project).

---

## 2. Exact correction

### One identity, already owned by the application

`agentController` gained `resolveSurfaceProjectScope(routeProjectId?)`. It is not a new resolver:
it calls the SAME `resolveTurnProjectScope` and the SAME live `project:list` read used by the turn
path. The project-list read was factored into `readProjectIdentityRows()` and is shared. No second
project resolver and no second conversation store were introduced.

### ChatInterface

`ChatInterface` now:

- subscribes to `surfaceProjectId` and keys conversation identity on route + surface;
- resolves the validated scope before history load, send, clear and vision;
- loads `getContext(conversationId, scope.kind === 'project' ? scope.id : undefined)`;
- **refuses** an explicit identity that cannot be read rather than falling back to the portfolio;
- pins the turn to the resolved project id when calling `processMessageStream`, so a later surface
  change cannot re-scope an in-flight turn;
- carries a monotonic history sequence guard, so a slow response for an identity the user has left
  can never overwrite the conversation now on screen;
- aborts an in-flight turn on a UI identity change and checks the identity at every stream chunk
  and before the final response, so old-project tokens are neither rendered nor confirmed under
  the new identity;
- uses the resolved project and project name for the vision consent request;
- revalidates the identity immediately before clear; an unreadable identity clears nothing.

### Controller clear

`clearContext` now:

- revokes cloud grants only for the identified scope (project or explicit portfolio) and closes a
  pending prompt only when it belongs to that same scope;
- clears the working set and attachment materials for the erased conversation;
- clears **only** the identified storage id;
- for a project, writes an **empty project-specific tombstone row** instead of deleting the
  storage id. `getContext` treats that row as present and does not fall back to the legacy base
  row, while the base row keeps the portfolio's and every other project's messages intact;
- for the explicit portfolio scope, deletes the base row only.

### RAG and Notebook Atlas

- The streaming RAG call now passes `effectiveProjectId`, not the raw route id.
- `EnhancedChatPanel` loads and clears the SAME project-scoped conversation it already sends with.

### Grant revocation

`clearCloudConsentForConversation(conversationId, projectId?)` is scope-filtered when the second
argument is present; omitting it preserves the older whole-conversation behaviour for callers that
mean it. The controller always passes the identified scope.

---

## 3. Canonical identity references

| Concern | Source of truth |
|---|---|
| Turn/project resolution | `src/renderer/lib/atlasRuntime/turnProjectScope.ts` -> `resolveTurnProjectScope` |
| Live project rows | `src/renderer/lib/agentController.ts` -> `readProjectIdentityRows` |
| Surface publisher | `src/renderer/store/useAtlasContextStore.ts` -> `surfaceProjectId` |
| Standalone publishers | `src/renderer/pages/Tasks.tsx`, `RfiLog.tsx`, `RiskRegister.tsx` |
| Conversation storage id | `conversationStorageId()` in `agentController.ts` (`base::<projectId>`) |
| Legacy fallback | `agentController.getContext` (read-only; attempts the base row only when the project row is absent) |
| Cloud consent | `src/renderer/lib/cloudConsent.ts` (projectId + projectName in the request) |
| RAG scope | `src/renderer/lib/ragService.ts` (project-linked KB selection, unchanged) |

---

## 4. Standalone history and clear evidence

New unit/component tests (`b2StandaloneConversation.test.tsx`) render the REAL `ChatInterface` and
use the REAL `agentController` history/clear/scope methods:

- `/tasks`, `/rfis`, `/risks` with a Project A row selected -> Project A transcript only;
- A -> B -> A never shows the other project;
- remount/reload with the selection restored -> the A turn returns;
- no project identity -> the explicit portfolio conversation (preserved);
- unreadable explicit project -> refusal, no portfolio transcript, no send;
- clearing A leaves B and the portfolio rows intact and leaves A durably empty;
- clear during a pending consent cancels only that prompt and clears only A;
- out-of-order history reads cannot overwrite the newly selected project;
- navigating to B during a pending inference aborts A and never renders or confirms the old answer;
- vision authorization is requested for A (project scope + name), not the portfolio.

Before/after proof: with the pre-correction lines temporarily restored, **11 of 12** component
tests failed (the preserved portfolio case passed), and **2 of 3** new controller clear tests failed.
Both source files were restored byte-for-byte and the tests then passed.

Native acceptance (`.e2e-tauri/atlas-b2-standalone-history.mjs`, 29/29):

- isolated synthetic Projects A/B, real `/tasks`, `/rfis`, `/risks` controls;
- A history displayed; a real turn sent; **29/29** including:
  - consent `data-cloud-consent-scope="project"`, project id A, project name `B2 Standalone Alpha`;
  - one request to the **127.0.0.1 localhost mock**, payload containing A history and neither B nor
    portfolio markers;
  - persistence under `default-main-chat::<A>` (4 messages), B and base untouched;
  - reload + restored selection shows the A turn;
  - switch to B / return to A isolated;
  - clear A -> A row exists with 0 messages; B row and base row unchanged; portfolio still visible
    on `/dashboard`;
  - production data and profile roots byte-identical.

---

## 5. RAG and vision alignment evidence

- RAG: `projectOverviewController.test.ts` drives the real controller with `projectId: undefined`
  and `surfaceProjectId = A`; `ragService.query` is called with `{ projectId: A }`.
  `stage6KbScope.test.ts` now resolves different linked KBs for Project A and Project B and asserts
  a Project A query searches only `kb-a-linked`, never `kb-b-linked`.
- Vision: `b2StandaloneConversation.test.tsx` asserts the pending request is
  `{ projectId: A, projectName: 'Alpha Standalone', trigger: 'vision' }`; the native harness asserts
  the real consent bar carries the same identity before any provider request. The existing
  content-bound cloud authorization was not weakened: the same digest-bound, one-request grant gate
  runs.

---

## 6. Regression results

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Renderer unit suite | **7,878 passed / 23 skipped / 0 failed** (462 files passed, 16 skipped) |
| Rust suite (`--skip export_bindings --test-threads=1`) | **581 passed / 0 failed / 10 ignored** |
| ESLint | 0 errors |
| PowerShell lint | 19 clean |
| Native scripted B2 | **26/26 PASS** |
| Native consent closure | **16/16 PASS** |
| Native local-wait | **13/13 PASS** |
| Native deterministic timeout/cancel | **18/18 PASS** |
| Native standalone history (new) | **29/29 PASS** |
| Production roots | byte-identical before/after every native run |

The prior B2 security and reliability results are preserved: BLOCKER-01 and BLOCKER-02 remain
closed; deterministic timeout, scripted B2, local wait and the full unit/Rust suites are green.

---

## 7. Binary and source identity

| Field | Value |
|---|---|
| Path | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| Size | **27,695,261 bytes** |
| SHA-256 | `DB3ED7DD7A94C7A0A9FC4720B6D6B7374EF284FEADAD8566054D478F33664D32` |
| FileVersion | 3.79.37 (working tree; not installed) |
| Bundle | none (`tauri build --no-bundle`) |
| Installer | **not built** |
| Source manifest | `docs/ATLAS_B2_FINAL_AUTHORIZATION_MANIFEST.md` (C3 section) |
| New evidence | `docs/acceptance-evidence/2026-10-26-b2-standalone-history/report.json` |
| Before/after | `docs/acceptance-evidence/2026-10-26-b2-final-remediation/regression-before-after.md` |

The build command was the documented acceptance command (MSYS2 + Cargo on PATH):

```powershell
$env:PATH="C:\Users\goe\msys64\mingw64\bin;C:\Users\goe\nodejs;C:\Users\goe\.cargo\bin;$env:PATH"
$env:LIBRARY_PATH="C:\Users\goe\msys64\mingw64\lib"
$env:CPATH="C:\Users\goe\msys64\mingw64\include"
$env:CARGO_BUILD_TARGET="x86_64-pc-windows-gnu"
npx --no-install tauri build --no-bundle --target x86_64-pc-windows-gnu
```

No `cargo clean`; no installer; no installation.

---

## 8. Explicit unverified limitations

- The independent reviewer has not yet reviewed this correction. This report is the builder's
  handoff, not a certification.
- `atlas-b2-final-remediation-scripted.mjs` and the timeout/local-wait harnesses use real local
  Qwen/llama.cpp or the deterministic controlled backend as before; no external cloud model was
  called.
- The standalone harness drives `/tasks`, `/rfis` and `/risks`. Other standalone register pages
  that publish `surfaceProjectId` reuse the same store and ChatInterface path but were not each
  driven natively in this pass.
- The legacy fallback is read-only. An explicitly cleared project writes a tombstone; a database
  restored from an older backup that lacks the tombstone, or a tombstone later pruned by the
  existing 90-day conversation-retention age policy, can re-expose that project's legacy messages
  until the next clear. This is the backward-compatibility trade-off chosen to avoid migrating or
  deleting the shared legacy row. It does not affect a transcript stored after this correction,
  because that project row exists and is not the legacy fallback.
- `update_note`'s older substring-resolution and the controller's local-run behaviour for an
  invalid scope are outside this correction and were not changed here.
- No installer, installation, production launch, production database write, credential/DPAPI
  operation, model download, cloud inference or Git push was performed.

---

## 9. Production safety evidence

Every native harness recorded `collectProductionSnapshot()` before/after and reported
`dataChanged: false` and `localChanged: false`. The standalone harness additionally used an
isolated `GUNNARS_DATA_DIR` and `WEBVIEW2_USER_DATA_FOLDER`, synced its provider only to a
localhost mock, and removed its temporary root. Installed v3.79.36 and the frozen v3.79.37
installer/archives were not touched.

---

## 10. Recommendation

Recommend independent final B2 acceptance of this correction, with focus on:

1. the pre-correction reproduction (11/12 UI + 2/3 controller failures) and the exact reverted
   lines;
2. the project-scoped consent attributes and the outgoing-payload markers on a standalone page;
3. clear-A tombstone semantics vs. legacy-row preservation;
4. RAG project scope on a surface-only identity;
5. the prior B2 timeout/consent/scripted gates remaining green.
