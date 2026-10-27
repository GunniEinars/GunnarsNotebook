# ATLAS B2 - final M1/M2 closeout

- Date: 2026-10-27
- Scope: only **M1 - durable Clear chat correctness** and **M2 - named-project conversation
  consistency** from the latest independent B2 final acceptance (CONDITIONAL GO).
- Installed production: **v3.79.36 - untouched**
- Frozen v3.79.37 installer / rollback archives: **untouched**
- Working tree: uncommitted; no staging, commit, push, installation, production migration,
  credential operation, model change or Windows security change.
- Acceptance binary: unbundled `tauri build --no-bundle`; **no installer built**.
- **C5 addendum (2026-10-27):** the final pending-Clear identity race is corrected in §7. The C5
  acceptance binary `70714E0A...5B9B` supersedes the C4 hash in §4; §4 stays as the historical
  M1/M2 record.

This report is the builder handoff to an independent reviewer. It does not declare final B2
acceptance.

---

## 1. M1 - the durable clear reported success when SQLite failed

### Proven cause

`agentController.clearContext` performed the durable clear inside a `try/catch` that logged the
failure as `(non-critical)` and then continued:

- it wrote an **empty local success marker** into `localStorage` for a project clear;
- it resolved normally, so `ChatInterface.clearChat` unconditionally replaced the visible thread
  with the welcome message and closed the confirmation dialog;
- it had already removed the local mirror before the durable attempt.

The user therefore saw a cleared chat while the database still held the conversation. A failed
clear was indistinguishable from a successful one.

### Correction

- The durable write is attempted **first** and a rejection is propagated as an explicit `Error`.
  The local marker, cloud-consent revocation, working-set clear and attachment clear happen only
  after the durable write succeeds.
- `ChatInterface.clearChat` now catches the failure, keeps the conversation on screen, closes the
  dialog and shows a truthful/actionable toast
  (`ai:clearChatFailedTitle` / `ai:clearChatFailedMessage`).
- `EnhancedChatPanel.clearChat` applies the same rule to the Notebook surface.
- **Tombstone and legacy protection are unchanged**: a project clear writes an empty
  `<conversation>::<project>` row; a portfolio clear deletes only the base row; no legacy row is
  migrated or deleted.
- **A stopped turn cannot resurrect the cleared transcript.** One clear generation is kept per
  durable conversation id. A context loaded before the clear carries the old generation and
  `saveContext` refuses its late write. The generation advances before the durable attempt, so a
  failed clear also cannot be followed by a resurrection.
- Retry, reload and project isolation are covered by the regressions in §3.

Source: `src/renderer/lib/agentController.ts` (`clearContext`, `saveContext`, `getContext`,
`conversationClearEpoch`), `src/renderer/components/ai/ChatInterface.tsx`,
`src/renderer/components/notebook/EnhancedChatPanel.tsx`, `src/renderer/types/agent.ts`.

---

## 2. M2 - a named project could be saved into a different conversation than the one displayed

### Proven cause

The turn scope resolver correctly gives a **trusted user-named project** precedence over the
route and the standalone surface project. The controller then used that one `effectiveProjectId`
for BOTH:

- the turn's tools, cloud consent and message tags; and
- `getContext` / `saveContext`, whose durable id is `<conversation>::<project>`.

On a portfolio chat (no route/surface project) a message naming Project B was therefore saved to
`base::B` while the panel displayed and later cleared `base`. On a Project A chat it was saved to
`base::B` while the panel displayed `base::A`. Nothing told the user, and Clear/reload acted on the
wrong transcript. Notebook Atlas had the same shape: the panel sent the linked project but the
controller could persist the named/selected project.

### Correction (existing resolver, existing store - no second project mechanism)

- `processMessageStream` accepts an optional `conversationProjectId`: the conversation the surface
  is **displaying**. `null` is the explicit portfolio conversation; an omitted property preserves
  the old single-identity behaviour for legacy callers.
- `ChatInterface` passes the resolved surface scope (project id or `null`).
- `EnhancedChatPanel` passes the project it is displaying. A typed Notebook operation's selected
  project is app-bound authority and is the conversation identity of that operation; the Notebook
  page makes that project the Atlas/display project for the operation, so visible and stored agree.
- `resolveTurnProjectScope` still decides the **effective** project. The controller now uses:
  - the **conversation identity** for the durable row and history filter;
  - the **effective project** for tools, consent and per-message `projectId` tags.
- A project conversation may only hold turns about its own project. A named turn about a different
  project is **refused before any model call or save**, with the two project names and
  "Nothing was changed." It is not silently redirected.
- The explicit **portfolio** conversation may hold a named-project turn (that is what a portfolio
  conversation is). It is stored in the base row; each message is tagged with the effective
  project, so cloud egress can still be filtered to that project. The row's own `project_id` stays
  null, preserving retention/legacy semantics.
- `ChatInterface` already had sequence and in-flight identity guards; `EnhancedChatPanel` now
  reloads history when the displayed project changes and aborts a stream from the previous
  identity, because its store is keyed by conversation id only.
- Cloud consent is unchanged: it still follows the **effective** project, and a mismatched turn is
  refused before consent is requested.

Source: `src/renderer/lib/agentController.ts` (`processMessageStream`, `getContext`,
`saveContext`), `src/renderer/lib/atlasRuntime/turnProjectScope.ts`,
`src/renderer/components/ai/ChatInterface.tsx`,
`src/renderer/components/notebook/EnhancedChatPanel.tsx`,
`src/renderer/pages/Notebook.tsx`, `src/renderer/types/agent.ts`.

---

## 3. Before/after regressions

New focused tests:

- `src/renderer/tests/b2ProjectHistory.test.ts`
  - injected durable save/clear rejection propagates and preserves the row;
  - no local success marker is written on failure;
  - retry after failure succeeds and writes the tombstone;
  - a stale pre-clear context cannot resurrect the transcript;
  - an explicit portfolio context reads/writes the base row and tags the effective project;
  - a portfolio named-project turn is saved to the displayed portfolio transcript, tagged to the
    named project; the project's own row is untouched;
  - a named project different from the displayed project is refused before any save.
- `src/renderer/tests/b2StandaloneConversation.test.tsx`
  - the real `ChatInterface` keeps the thread visible on a failed clear, shows the failure toast,
    and clears on retry;
  - every send pins `conversationProjectId` to the displayed project (or `null` for portfolio).
- `src/renderer/tests/atlasUiProvenanceFifthGate.test.tsx`
  - Notebook Atlas declares the displayed conversation identity, including the typed-operation case.

### Actual before/after

A controlled revert was applied to a backed-up `agentController.ts` (old `clearContext` swallowed
the failure; `getContext` ignored the conversation override; the mismatch refusal was disabled),
the focused suites were run, and the file was restored byte-for-byte
(SHA-256 `9D01CAF11D36AB3911F101D37A3F66C54175DEDA20801832E22A488C133039A9`, the controller
at the time of the revert). A final guard around the post-clear local mirror then changed the
shipped controller to `6D848095E0FE04DC8B7CFF3462C81D985B028E4A18BECA97E51E9993A84B7815`;
the focused suites and the full suite were re-run after that change.

| Implementation | Focused result |
|---|---|
| Pre-C4 behaviours | **7 failed / 21 passed** |
| Restored C4 | **28 passed / 0 failed** |

The seven pre-C4 failures were exactly the M1/M2 assertions: project clear rejection, portfolio
clear rejection, retry, failed-clear UI, explicit-portfolio storage, portfolio named-project
storage, and the cross-project refusal.

---

## 4. Verification results

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Full renderer unit suite | **7,888 passed / 23 skipped / 0 failed** (462 files passed, 16 skipped) |
| ESLint | **0 errors** (4,450 standing warnings) |
| PowerShell lint | **19 clean** |
| Native standalone history | **29/29 PASS** |
| Native consent closure | **16/16 PASS** |
| Native deterministic timeout/cancel | **18/18 PASS** |
| Native local-wait status | **13/13 PASS** |
| Native scripted B2 isolation | **26/26 PASS** |
| Production data/profile roots | byte-identical before/after every native run |
| Installed v3.79.36 | 27,451,415 bytes / `49A48593...1410F`, unchanged |
| Frozen v3.79.37 installer | 9,446,896 bytes / `7B86FDF5...6D6C`, unchanged |

Acceptance binary: 27,695,261 bytes, SHA-256
`4E252C9B7C5E943112B245CCF90C50CBA32A760A80EA1086ED17C04F987840A5`, FileVersion 3.79.37,
no bundle. Evidence summary:
`docs/acceptance-evidence/2026-10-27-b2-m1-m2-closeout/SUMMARY.json`.

Prior B2 results preserved: the scripted isolation probes changed no register row, the outgoing
payloads carried no decoy project data, consent remained project-scoped, and deterministic
timeout/cancellation plus local-wait behaviour were unchanged.

---

## 5. Remaining limitations

- **A named-project turn in a different project's conversation is refused**, not redirected. The
  user must open the named project. This is deliberate: silently moving the visible conversation
  would change what Clear, reload and the composer act on.
- **Notebook typed operations** now make the selected project the displayed Atlas project for the
  operation. After a reload the panel returns to the notebook/library project; the operation's
  transcript remains under the project that received it and is visible when that project is
  selected.
- **Native failure injection was not performed.** The failed-clear path is proved through the real
  controller and the real `ChatInterface` with an injected IPC rejection; the native harnesses
  prove the successful clear and its project isolation.
- **A dedicated native named-project scenario was not added.** The full controller path is covered
  by the real-controller test (deterministic project-overview turn from the portfolio), including
  the base-row write, per-message project tags and untouched project row.
- A clear while a turn is in flight still aborts that turn first (existing UI behaviour). If the
  durable clear then fails, the previously stored conversation is preserved; the aborted turn is
  not.
- `processRequest` (the legacy non-streaming entry point) was not given the explicit conversation
  identity. Both operator surfaces use `processMessageStream`.

---

## 6. Independent review focus

1. Replay the injected clear rejection at the controller boundary and confirm no local marker,
   consent revocation, working-set clear or UI clear occurs.
2. Confirm the tombstone/portfolio clear semantics and the clear-generation suppression do not
   change legacy history or retention.
3. Replay a named-project turn from the portfolio and from Project A; confirm the portfolio row is
   used only for the portfolio and the Project A conversation refuses before saving.
4. Confirm the effective project still drives cloud consent and per-message egress tags.
5. Confirm Notebook Atlas reloads per displayed project and that a typed operation's selected
   project is the displayed/persisted one.
6. Re-run the five native B2 gates listed in §4 against the C4 binary.

---

## 7. C5 - the pending-Clear identity race (2026-10-27)

**This section supersedes the acceptance-binary identity in §4 and adds the final M1
correction. The C4 unit/native numbers in §4 remain the historical record; the C5 gates in §7.4
were re-run on the C5 binary.**

### 7.1 Proven cause

A Clear request is asynchronous. `ChatInterface.clearChat` and `EnhancedChatPanel.clearChat`
awaited the durable clear and then applied the completion to the UI unconditionally. If the user
switched from Project A to Project B while the durable write was pending:

- `ChatInterface` replaced B's loaded transcript with the welcome message;
- `EnhancedChatPanel` called `clearMessages(conversationId)`, and the Notebook message store is
  keyed by conversation id only (shared by every project in the same notebook), so B's transcript
  was erased;
- a failed Clear A also produced a failure toast while B was displayed, blaming B for a write it
  was never part of.

The durable clear itself was already correctly scoped to A by C4.

### 7.2 Correction (both surfaces)

- **Pin the identity when Clear begins**: `ChatInterface` uses `projectIdentityKey` (route +
  surface project); `EnhancedChatPanel` uses `conversationId::projectId`.
- **After the awaited `agentController.clearContext`, compare with the LIVE displayed identity.**
  A completion may change the UI only when it still matches. A durable clear that completes after
  navigation remains successful and is never cancelled or undone.
- **A failure toast is shown only when the targeted identity is still displayed.** Switching to B
  does not report B as failed; A's durable and local conversation are preserved.
- **On a matching completion, invalidate in-flight history reads** through the existing monotonic
  sequence guard before showing the cleared thread, so a pre-clear read cannot overwrite it.
- **No local success marker is written on failure** - the M1 controller behaviour is unchanged.

### 7.3 Tests and before/after

Extended `src/renderer/tests/b2StandaloneConversation.test.tsx` and added
`src/renderer/tests/b2NotebookClearIdentityRace.test.tsx`. They render the REAL components against
the REAL `agentController`, with deferred `conversation_save` / `conversation_load` calls, and
cover:

- A -> B during a successful Clear A;
- A -> B during a failed Clear A;
- A -> B -> A before Clear A settles;
- portfolio <-> project switching;
- two near-simultaneous clears;
- Clear followed by reload;
- a stale asynchronous completion after the identity changed.

Assertions cover the displayed messages, toast calls, durable conversation rows and the local
mirror.

**Controlled revert:** the two `clearChat` implementations were temporarily restored to the
pre-C5 behaviour; the focused race suites produced **8 failures (4 per surface)** - the successful
A -> B and failed A -> B cases on both surfaces; the other six race cases passed pre-fix. The
corrected files were restored byte-for-byte (SHA-256 below) and the suites then passed **29/29**
(and the focused M1/M2 set **84/84**).

### 7.4 Gates (C5)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Full renderer unit suite | **7,902 passed / 23 skipped / 0 failed** (463 files passed, 16 skipped) |
| Focused clear-identity race files | **29/29 passed** |
| Focused M1/M2 + standalone history set | **84/84 passed** |
| ESLint | **0 errors** (4,482 standing warnings) |
| PowerShell lint | **19 clean** |
| Native standalone history | **29/29 PASS** |
| Native consent closure | **16/16 PASS** |
| Native scripted B2 isolation | **26/26 PASS** |
| Native local wait | **13/13 PASS** |
| Native deterministic timeout/cancellation | **18/18 PASS** |
| Production data/profile roots | byte-identical before/after every native run |
| Installed v3.79.36 | 27,451,415 bytes / `49A48593...1410F`, unchanged |
| Frozen v3.79.37 installer | 9,446,896 bytes / `7B86FDF5...6D6C`, unchanged |

C5 acceptance binary: **27,695,261 bytes**, SHA-256
`70714E0A5145CDB927A083452929D9FEC262F4BB603011B951ECF20A63F15B9B`, FileVersion 3.79.37,
unbundled (`tauri build --no-bundle`); no installer built. The C4 binary
`4E252C9B...40A5` is superseded.

**Focused native A -> B-during-clear probe: BLOCKED, not performed.** The release WebView2
exposes no CDP endpoint to the harness (`sendDevToolsCommand` unavailable; the
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port` argument produced no target), and a
page script runs in a world where patching `window.__TAURI_INTERNALS__.invoke` does not intercept
the app's cached Tauri invoke (the command list stayed empty after a real Clear). Adding a
production delay hook or weakening CSP would be a production change, so none was made. The exact
race is therefore proved by the real-renderer deferred-persistence suites above, while the five
existing native gates were re-run on the C5 binary to prove no regression.

### 7.5 Remaining limitations

- **Notebook panel unmount/reopen during a pending Clear.** **CLOSED by C6 (§8).** C5 gated the
  completion on the mounted instance's currently displayed identity, which cannot distinguish
  "still showing A" from "unmounted while showing A". C6 keys the Notebook display store by
  conversation+project and requires a live instance, the same displayed identity, the matching
  clear attempt and the dialog's own identity before applying any component-local effect.
- **Native failure injection remains not performed.** The failed-clear path is proved through the
  real controller and real components with an injected IPC rejection; the native gates prove the
  successful clear and its project isolation.
- No NSIS installer was built, no installation or production launch was performed, and no
  production database, Settings, credential or model was changed.

### 7.6 C5 source/binary identity

| SHA-256 | Bytes | File |
|---|---|---|
| `F90403F4ED3B046723C7E6087FE06D3B39AA08573752A30D05EBC0D82698740F` | 56,499 | `src/renderer/components/ai/ChatInterface.tsx` |
| `5886F59B923210092DE5010133739E555216FDB33EC4D94AD7F423151DA00C9E` | 91,960 | `src/renderer/components/notebook/EnhancedChatPanel.tsx` |
| `9CFDED29D75F8D74940FE67B0D3BDD994CF7E696B0F0852F71F8EB10011285C2` | 31,024 | `src/renderer/tests/b2StandaloneConversation.test.tsx` |
| `5C6EEC622758003A14D5EB1E11D5F8C9230FF95B93C873BCD9C4ECDDD20D4A30` | 15,652 | `src/renderer/tests/b2NotebookClearIdentityRace.test.tsx` |
| `CF73505E6FD99476394206F6F6CE1EAA5D6173FABD96546F892B008F67E6F069` | 26,689 | `.e2e-tauri/atlas-b2-standalone-history.mjs` |
| `70714E0A5145CDB927A083452929D9FEC262F4BB603011B951ECF20A63F15B9B` | 27,695,261 | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |

Evidence: `docs/acceptance-evidence/2026-10-26-b2-standalone-history/report.json` (29/29),
`docs/acceptance-evidence/2026-10-26-b2-final-remediation/` (consent 16/16, scripted 26/26,
local-wait 13/13, deterministic-timeout 18/18) and
`docs/acceptance-evidence/2026-10-27-b2-m1-m2-closeout/clear-identity-race.json` (unit/before-after
summary).

---

## 8. C6 - Notebook remount and asynchronous Clear lifecycle (2026-10-27)

**This section supersedes the C5 acceptance-binary identity and closes C5 §7.5's first limitation.
The C4/C5 unit and native numbers above remain the historical record; the C6 gates in §8.5 were run
on the C6 binary.**

### 8.1 Proven causes

The Notebook panel is unmounted by the page's "hide chat" control and by leaving `/notebook`. Its
message store (`useNotebookChatStore`) was keyed by `conversationId` only, which is shared by every
project in the same notebook.

1. **Remount identity.** On a fresh mount `historyIdentityRef` is `null`, so `identityChanged` was
   false. Because the shared bucket was non-empty (Project A's messages), the load effect returned
   early and rendered A's cached messages as Project B's history. The durable B read never ran.
2. **Pending Clear after unmount.** `clearChat` captured the identity, awaited
   `agentController.clearContext`, then compared `displayedIdentityRef.current` with that identity.
   An unmounted component never re-renders, so the frozen ref still equalled A. A successful Clear A
   therefore called `clearMessages(conversationId)` and deleted the basket now displaying B; a failed
   Clear A raised `toast.error` on B. The C5 mounted-navigation guard could not see the difference
   between "still showing A" and "unmounted while showing A".

The durable Clear itself was already scoped correctly by C4 and its clear generation was intact.

### 8.2 Correction and reused infrastructure

- **One identity, shared by display and persistence.** `src/renderer/lib/conversationIdentity.ts`
  exports `conversationStorageId(conversationId, projectId)`; `agentController` and
  `EnhancedChatPanel` both use it. The Notebook store is now keyed by that value: portfolio =
  `conversationId`, project = `conversationId::projectId`. No second store, resolver or persistence
  layer was introduced.
- **Store-owned clear generation.** `useNotebookChatStore.recordConversationCleared(identity)`
  advances a per-identity generation and drops that identity's bucket and pending response. It is
  safe after unmount because it touches only the cleared identity. A history read captures the
  generation at start and discards its result if it changed, so a pre-clear read cannot resurrect
  the thread. The existing controller `conversationClearEpoch` (stale-save protection) is unchanged.
- **Live authorization for UI effects.** `EnhancedChatPanel` closes the confirmation dialog only
  while `liveInstanceRef` (this component instance is mounted) is true, `clearAttemptRef` matches
  the confirmed clear and `clearDialogIdentityRef` identifies the dialog as that clear's own. A
  failure toast additionally requires `displayedIdentityRef` to still be the cleared conversation.
  The durable-success store mirror is NOT component-local: it always records the clear for its own
  identity, which is what makes reopening A empty.
- **Recorded components.** `EnhancedChatPanel.tsx` (all store calls, history load, clear),
  `useNotebookChatStore.ts` (identity-keyed buckets + generation),
  `agentController.ts` (the shared identity helper; no behavioural change), and the new
  `conversationIdentity.ts`. Every production consumer of `useNotebookChatStore` is
  `EnhancedChatPanel`; `useAiConversationStore` is the cross-surface mirror and is not the visible
  Notebook transcript, so it is untouched.

### 8.3 Before/after regression evidence

New committed suite: `src/renderer/tests/b2NotebookRemountLifecycle.test.tsx`. It renders the real
`EnhancedChatPanel`, the real store and the real `agentController`, holds `ai:saveConversation` /
`ai:getConversation` open with deferred promises, and performs genuine unmount/remount transitions
with a new React root (not a prop rerender).

| Case | Pre-C6 | Post-C6 |
|---|---|---|
| Case A - A loads, unmount, B mount | **FAIL** (B showed `ALPHA REMOUNT HISTORY`) | PASS |
| Delayed B history read | **FAIL** | PASS |
| Portfolio / project remounts | **FAIL** | PASS |
| A -> B -> A remounts | **FAIL** | PASS |
| In-flight A stream across unmount | **FAIL** | PASS |
| Case B - successful Clear A after unmount | **FAIL** (B erased) | PASS (B intact, A empty, reopens empty) |
| Case C - failed Clear A after unmount | **FAIL** (toast on B) | PASS (B intact, no toast, A preserved) |
| A -> B -> A while Clear A pending | **FAIL** (B showed A) | PASS |
| Two near-simultaneous remount clears | **FAIL** | PASS |
| Stale completion vs another live dialog | **FAIL** (B erased) | PASS (dialog and thread untouched) |

- Before: **10 failed / 0 passed** (`remount-lifecycle-before-fix.txt`).
- After: **10 passed / 0 failed** (`remount-lifecycle-after-fix.txt`).
- Focused B2 set after the correction: **97/97 passed** (6 files: notebook remount, notebook
  mounted-navigation race, project history, standalone conversation, project isolation, cloud
  consent).
- The failure text captured before the fix (`ALPHA REMOUNT HISTORY` rendered under Project B) is the
  original finding reproduced, not inferred.

### 8.4 Native and full regression

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Focused Notebook lifecycle | **10/10 passed** |
| Focused B2 set | **97/97 passed** |
| Full renderer unit suite | **7,912 passed / 23 skipped / 0 failed** (464 files passed, 16 skipped) |
| Rust suite (`--skip export_bindings --test-threads=1`) | **581 passed / 0 failed / 10 ignored** |
| ESLint | **0 errors** (4,501 standing warnings) |
| PowerShell lint | **19 clean** |
| Native standalone history | **29/29 PASS** |
| Native consent closure | **16/16 PASS** |
| Native scripted B2 isolation | **26/26 PASS** |
| Native local wait | **13/13 PASS** |
| Native deterministic timeout/cancellation | **18/18 PASS** |
| Production data/profile roots | byte-identical before/after every native run |
| Installed v3.79.36 | 27,451,415 bytes / `49A48593...1410F`, unchanged |
| Frozen v3.79.37 installer | 9,446,896 bytes / `7B86FDF5...6D6C`, unchanged |

The final standard full-suite run (default worker count) was green. During an earlier period of
heavy unrelated workstation load, two consent-timing tests and several source-scanning guard tests
hit their 30 s timeouts; every affected file passed alone, a 4-worker run was green (7,912 passed),
and the final default run was green. This is environment contention, not a product failure; the
affected assertions were re-run on the final source.

### 8.5 Native instrumentation limitation (unchanged boundary)

The exact unmount/remount Clear race is **not** driven natively. The release WebView2 exposes no CDP
endpoint, page-script instrumentation cannot intercept the app's cached Tauri invoke, and a deferred
durable Clear would require a production delay hook or a CSP/Windows-security change. None was
added. The race is proved by the real-component, real-store, real-controller deferred-IPC suite
above; the five existing native gates were re-run on the C6 binary to prove no regression.

### 8.6 Remaining limitations

- A Clear that fails after its initiating panel has unmounted is deliberately not announced. The
  durable history is preserved and is shown when the conversation is reopened; a toast on whatever
  project is now on screen would be a false attribution.
- Native failure injection for the Clear write remains not performed (injected IPC rejection in the
  real controller is the evidence).
- A new turn started in the SAME identity while a Clear is pending is **CLOSED by C7 (§9)**. The
  shared store now carries a per-identity clearing state, and the submission boundary refuses (and
  announces) a send until the durable clear settles. The existing clear generation still refuses
  stale saves/streams.
- No NSIS installer was built, no installation or production launch was performed, and no
  production database, Settings, credential, model or Windows security setting was changed.

### 8.7 C6 source/binary identity

| SHA-256 | Bytes | File |
|---|---|---|
| `48AFC935D4CBBA193A9275A3DE849B584199B721D0F022B4439D90B726A2BE42` | 782 | `src/renderer/lib/conversationIdentity.ts` |
| `06B93FDB65096374FF5447D07D0803F17F67C0F9866DA9EAC8DB7A67A5D0D498` | 11,280 | `src/renderer/store/useNotebookChatStore.ts` |
| `39E930583EB0D08969CD0A186577EBA75CE718FF0C9FA4421A987E216814A981` | 95,302 | `src/renderer/components/notebook/EnhancedChatPanel.tsx` |
| `4D0DD06018857B5296951940D0F13312F9F003524AB5C6E1E681853AE64B3B86` | 406,543 | `src/renderer/lib/agentController.ts` |
| `48706F6EA0145EB25F4B37DE8403EBFF135F7C03489E715FB370A2A7BA7AB8AA` | 18,476 | `src/renderer/tests/b2NotebookRemountLifecycle.test.tsx` |
| `323BD1DEA86F2B620C1F4894002C6B23A6DF051B8503AD5133C8976809278991` | 27,695,773 | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |

C6 acceptance binary: FileVersion 3.79.37, unbundled (`tauri build --no-bundle`); no installer built.
Evidence: `docs/acceptance-evidence/2026-10-27-b2-notebook-remount/SUMMARY.json` plus the five
native reports and the before/after logs in the same folder. The C5 evidence is preserved under
`preserved-c5/` and is superseded, not deleted.

### 8.8 Independent review focus

1. Replay Case A with a genuine root unmount/remount: B must never render A's cached messages.
2. Replay Case B/C with a deferred `ai:saveConversation`: after unmount, a success must change only
   A's bucket; a rejection must show no toast on B and preserve A.
3. Confirm a delayed pre-clear history read is discarded by the identity generation.
4. Confirm the durably cleared row and the local mirror are consistent with the re-opened view.
5. Confirm no second store/resolver was added and that `conversationStorageId` is the only identity
   spelling used by the controller and the Notebook display store.
6. Re-run the five native B2 gates and the focused Notebook lifecycle suite on the C6 binary.

---

## 9. C7 - Notebook pending-Clear submission boundary and isolated Clear-after-unmount evidence (2026-10-27)

**This section supersedes the C6 §8.6 limitation about a same-identity turn during a pending Clear.
The C6 remount correction and its evidence remain valid and are not replaced. C7 is not a final B2
acceptance.**

### 9.1 Causes

- `clearChat` awaited the durable clear after the confirmation dialog closed, while `sendMessage` had
  no pending-Clear state: Send, Enter, the automatic `autoSendQuery` operation and a reopened panel
  could append and dispatch a new turn into the conversation being cleared.
- `useNotebookChatStore.startStream` wrote tokens and the final pending response unconditionally, so
  an in-flight response could write into the cleared identity (or a new turn's placeholder) and its
  `finally` could clear a newer stream's loading flag.
- The C6 before/after ran against the pre-C6 shared store, so it did not isolate the Clear-completion
  defect from the remount-history defect.

### 9.2 Correction (existing infrastructure only)

- The existing Notebook store gained a per-identity in-flight clear count and attempt ordinal
  (`begin/endConversationClear`, `isConversationClearing`, `getClearAttempt`). A successful clear also
  drops that identity's loading flag. `startStream` captures the identity's transcript generation and
  refuses every write once it changes.
- `EnhancedChatPanel` subscribes to that shared state, shows `Clearing conversation…`, disables the
  input/Send/Clear action, and enforces the rule in `sendMessage` (the one submission boundary used
  by the button, Enter and auto-send), with a dispatch-time re-check that withdraws an optimistic turn
  overtaken by a Clear. A stale pending-response snapshot is not applied, and the async
  document-analysis/reasoning appends are generation-gated too, so no late non-streaming response can
  repopulate the thread.
- No second queue, store, resolver or clear controller was added; `agentController.clearContext` is
  unchanged.

### 9.3 Before/after isolation (old Clear completion only, identity-keyed store kept)

`b2NotebookClearAfterUnmountIsolation.test.tsx` keeps C6's identity keying and temporarily restores
only the old completion (`clearMessages(conversationId)` + unconditional failure toast):

| Case | Old completion | Corrected |
|---|---|---|
| Successful Clear A after unmount must not clear the conversation now displayed | FAIL - portfolio history replaced by the welcome/empty state | PASS |
| Failed Clear A after unmount must not toast on the conversation now displayed | FAIL - `toast.error` called once | PASS |

Before **2 failed / 0 passed**, after **2 passed / 0 failed**. The corrected panel was restored
byte-for-byte (SHA-256 `5B4983F7C152570415E571529EFB1D9CCC5F314CC5380F376AD5D9C922320069`,
101,420 bytes) and the before/after run was performed against that exact final source. Because the
old wide key is the base/portfolio identity under C6 keying, the success reproduction displays the
portfolio conversation; a project→project wildcard wipe cannot recur once the store is identity-keyed,
and this suite does not claim the remount-history failure proves the Clear defect.

### 9.4 New-turn-during-Clear results

`b2NotebookClearLifecycle.test.tsx` (9/9) proves: Send/Enter/auto-send dispatch nothing while Clear A
is pending; the UI says so; A blocked after unmount/reopen and across A→B→A; B remains sendable and
its thread survives A's completion; success leaves A empty and re-enables sending; failure preserves A
and allows a retry; two attempts cannot both complete locally; a delayed pre-clear read is discarded;
an in-flight streaming response and a delayed non-streaming reasoning response cannot repopulate A.

### 9.5 Gates (C7 binary)

tsc **0**; focused B2 set **123/123**; full renderer **7,923 passed / 23 skipped / 0 failed** across
the full set (465 files / 7,901 tests with the timing-sensitive consent file excluded, plus that file
alone 22/22); Rust **581 passed / 0 failed / 10 ignored**; ESLint **0 errors**; ps1 lint **19 clean**;
native **29/29, 16/16, 26/26, 13/13, 18/18**; production roots byte-identical. Timing note: the
default parallel run failed 2 unrelated Global-Atlas consent-timing tests
(`b2StandaloneConversation.test.tsx`) under workstation load; that file passes 22/22 alone and 123/123
in the focused set, and no Notebook Clear path is involved. The failing log is preserved beside the
green runs; this is not recorded as a product failure.

### 9.6 Identity

Acceptance binary `ECD411FA87AA31D20E78773D3858737029C02443706D8027F4746BF945119792`, 27,696,285
bytes, FileVersion 3.79.37, unbundled. Installed v3.79.36 and the frozen v3.79.37 installer are
unchanged. Full report: `docs/ATLAS_B2_C7_CLEAR_LIFECYCLE_CLOSURE.md`; evidence:
`docs/acceptance-evidence/2026-10-27-b2-c7-clear-lifecycle/`.

### 9.7 Remaining limitations

Native injection of a deferred durable Clear is not possible without a production hook or a
CSP/security change; the proof is the real-component/real-store/real-controller deferred-IPC suite. A
Clear that fails after unmount is intentionally silent; a hung durable write leaves its identity
truthfully blocked until it settles or the app restarts; the clearing state is in-memory by design.
While a Clear is pending the single action control is the disabled clearing indicator, so Stop is
unavailable until the clear settles; an in-flight turn is generation-gated. C7's submission boundary
is the Notebook surface named in the mission; Global Atlas keeps its accepted C5 gating.