# ATLAS B2 - C8 Global Atlas pending-Clear closure

**Status: implementation complete in the working tree; verified by focused, full and native gates.
NOT installed, NOT pushed, NOT production-certified, and NOT a declaration of final B2
acceptance.** Installed production remains **v3.79.36**; the frozen **v3.79.37** installer is
unchanged. No staging, commit, push, installer, installation or production launch was performed.

This is the bounded corrective pass for the one remaining defect in the independent C7 final
acceptance:

- Notebook pending-Clear lifecycle: **PASS**
- C6 isolated before/after: **PASS**
- Full regression and native B2 gates: **PASS**
- Global Atlas pending-Clear submission: **FAIL**
- Final B2 verdict: **NO-GO**

The defect was a user turn submitted and dispatched while a durable Clear of the same Global Atlas
conversation was pending, then silently lost when the Clear completed. C8 closes that boundary
without beginning another architecture or feature phase.

---

## 1. Proven original defect

### 1.1 Source trace

`ChatInterface.handleSend` had no notion of a Clear in flight. `clearChat` awaited
`agentController.clearContext`, and during that await the composer was still usable:

- **The optimistic turn was appended before any Clear check.**
  `handleSend` called `setMessages(prev => [...prev, userMessage])` and then
  `agentController.processMessageStream(...)`.
- **The controller's epoch guard cannot reject this turn by itself.**
  `clearContext` advances `conversationClearEpoch` **before** the durable write
  (`agentController.ts` ~8451). A turn that starts *after* that increment reads the NEW epoch in
  `getContext` (~6924), so its later `saveContext` compares new-to-new (~7336-7344) and is
  accepted. The epoch protects a context loaded *before* the clear, not a turn started during it.
- **Per-chunk UI writes were unconditional.** The streaming loop updated the last message with
  every chunk and the final `AgentResponse` replaced it; the `catch` appended an error bubble
  without checking whether the transcript had been cleared. A clear completion set the welcome
  message, but a late chunk/final/error could write over it.

### 1.2 Pre-fix reproduction (real components, deferred durable Clear)

The focused suite was run with **only the C8 submission guards temporarily removed** — the real
`ChatInterface`, the real `agentController` (`clearContext` / `getContext` / `saveContext`), the
real canonical identity, and a deferred `ai:saveConversation` for Project A. The clearing UI and
disabled controls were left in place so the observation isolates the submission boundary itself.

| Observed during pending Clear A | Pre-fix (guards removed) | After C8 |
|---|---|---|
| `processMessageStream` dispatches | **1** | **0** |
| Optimistic user bubble in the transcript | **true** | **false** |
| Warning feedback raised | **false** | **true** |
| Clearing indicator visible | true | true |
| Textarea / Send / Clear disabled | true | true |

Evidence: `docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/global-clear-before.txt`
(1 failed / 0 passed) and `global-clear-after.txt` (8 passed / 0 failed). The source was restored
**byte-for-byte** after the temporary patch: `ChatInterface.tsx` SHA-256
`329626EF12B63363DF18DEE060EB62A87F62AD5896E5170F48E68B33542D946B`, 66,799 bytes, verified
before and after the restore. The before/after run was performed against that exact final source.

---

## 2. Minimal implementation and reused architecture

No second resolver, persistence path, transcript store or chat controller was introduced.

| Layer | Change |
|---|---|
| `src/renderer/store/useGlobalChatClearStore.ts` (new) | Global-Atlas-owned in-flight bookkeeping only: per-identity clearing count, clear-attempt ordinal and clear generation. Keyed by `conversationStorageId(conversationId, projectId)`. In-memory by design. |
| `src/renderer/components/ai/ChatInterface.tsx` (existing) | Derives the displayed canonical identity; begins the Clear synchronously; shows a live clearing status; blocks Send/Enter/attach/Clear; guards `handleSend` at entry, after scope resolution and immediately before dispatch; appends the optimistic bubble only after the dispatch guard; generation/turn-token guards on every stream, final, catch and finally write; only the latest attempt applies component-local completion effects. |
| `src/renderer/i18n/locales/{en,is}/ai.json` | Three clearing labels in both languages. |
| `agentController.clearContext` | **unchanged** — durable tombstone/delete, local mirror, consent withdrawal, working-set clearing and the clear epoch were already correct. |
| `src/renderer/lib/conversationIdentity.ts` | **unchanged** — the ONE canonical identity used by the durable row and the controller. |

**Deliberately not reused:** the Notebook `useNotebookChatStore` clearing flag. Global Atlas keeps
its own lifecycle state; Notebook C7 is untouched.

---

## 3. Per-identity clearing contract

The clearing key is the **actual displayed conversation identity**:

```
conversationStorageId(MAIN_CHAT_CONVERSATION_ID, routeProjectId || surfaceProjectId || undefined)
```

The route project wins over a standalone page's `surfaceProjectId`, exactly as
`resolveTurnProjectScope` does. No project means the explicit portfolio/base identity. Portfolio,
Project A and Project B therefore never share a clearing key.

1. `clearChat` pins the displayed key and calls `beginClear` **synchronously, before the first
   await**. The confirmation dialog closes, but the identity remains clearing.
2. While the count is above zero:
   - `handleSend` refuses at entry with a warning toast; nothing is appended;
   - after `resolveSurfaceProjectScope`, it re-checks the **resolved** identity and refuses again;
   - immediately before `processMessageStream`, it re-checks the live clearing flag, the clear
     generation, the turn token and the displayed identity. A turn that was validly started before
     the Clear is withdrawn **before** the optimistic bubble exists;
   - the textarea, Send, attach and Clear controls are disabled; Enter and a programmatic button
     click still reach `handleSend`, which is the authority;
   - only that identity is blocked — Project B and the portfolio remain readable and usable.
3. On success: `recordCleared(key)` advances the generation for that identity; `endClear(key)`
   releases the marker in the `finally`; only the conversation still on screen is replaced with the
   welcome/empty state; a history read that began before the Clear is invalidated.
4. On failure: no message state is touched, the marker is released, a later attempt is allowed, and
   the failure toast is raised only while the conversation it targeted is still displayed.
5. Every early path (`identity changed`, `scope invalid`, `target identity changed`, resolution
   failure) returns through the same `finally`, so the marker cannot leak.
6. A later attempt gets a higher ordinal. It cannot close another attempt's dialog or raise another
   attempt's toast; the identity stays clearing until the last in-flight attempt settles.
7. A successful Clear advances the **clear generation**. A running turn captured the generation
   before dispatch; once it changes, that turn may not write a token, a final body, an error bubble
   or the busy state — even if the user has returned to the same conversation. A turn token
   additionally stops an older turn from releasing a newer turn's composer.

### Why the epoch increment alone was insufficient

The controller epoch answers "was this context loaded before a clear?" It does **not** answer "is
this turn being dispatched into a conversation whose Clear is still writing?" C8 adds the missing
pending-clear boundary in front of dispatch, and a success-only generation in front of every write
back into the transcript. The two mechanisms are complementary: the epoch protects the durable row
from a pre-clear context; the pending marker + generation protect the conversation from a turn
started during the Clear.

---

## 4. Before/after Global Atlas reproduction

New suite: `src/renderer/tests/b2GlobalChatClearLifecycle.test.tsx` — **8/8 passed**.

It renders the real `ChatInterface`, drives the real `agentController` clear/history/save methods,
and holds the durable Project A `ai:saveConversation` open with a deferred IPC promise. Only the
native conversation store, the model providers and the toast surface are mocked. The ordinary
post-Clear turn is a **real controller turn** that persists into the cleared row.

| Scenario | Verified |
|---|---|
| Send + Enter + button while Clear A is pending | **0 dispatches**, no user bubble, warning toast, input/controls disabled; the real handler is reached by re-enabling the DOM node, so the guard — not only the attribute — refuses |
| Clear A succeeds | A's durable row empty, UI empty, marker released, composer re-enabled |
| Subsequent normal turn | real controller dispatches and persists the turn into A |
| Clear A fails | A preserved in UI and storage, one truthful failure toast, marker released, retry succeeds |
| Clear A pending → Project B | B history and B turn work; B's conversation is untouched when A settles |
| Portfolio ↔ project | a portfolio Clear blocks only the base conversation; a project Clear leaves the portfolio intact |
| A → B → A during pending Clear | A still shows the clearing status and blocks sends; B remains independent |
| Clear while a turn is running | the stale partial/tail/final never reach the cleared thread; the composer is released when settling |
| Delayed pre-clear history read | resolved after the Clear succeeds and discarded; no resurrection |
| Two overlapping Clear attempts | the boundary stays until both settle; only the latest attempt owns local completion effects |

The full-run flake observed once in the B/portfolio scenario was a test timing issue (the single
shared composer was still unwinding B's turn when the assertion ran); the test now waits for the
composer to settle before asserting, without weakening the assertion. It then passed in the full
parallel suite.

Focused C7/C8 set (10 files): **131/131 passed**, including all 123 accepted C7 Notebook cases plus
the 8 C8 cases.

---

## 5. Full regression

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Focused B2/C7/C8 set (10 files) | **131/131 passed** |
| Full renderer unit suite | **7,931 passed / 23 skipped / 0 failed** in the established two-part form: **7,909 passed / 23 skipped (466 files passed, 16 skipped)** with the timing-sensitive consent file excluded, plus `b2StandaloneConversation.test.tsx` alone **22/22** |
| Rust suite (`--skip export_bindings --test-threads=1`) | **581 passed / 0 failed / 10 ignored** (59 filtered) |
| ESLint (`npm run lint`) | **0 errors** (4,562 standing warnings) |
| PowerShell lint | **19 clean** |
| Native standalone history | **29/29 PASS** |
| Native consent closure | **16/16 PASS** |
| Native scripted B2 isolation | **26/26 PASS** |
| Native local wait | **13/13 PASS** |
| Native deterministic timeout/cancellation | **18/18 PASS** |
| Production data/profile roots | **byte-identical before/after every native run** |

**Timing-related failure recorded separately.** The default parallel full run on this loaded
workstation failed 2 of 7,954 tests, both in the unrelated Global-Atlas consent-timing suite
`b2StandaloneConversation.test.tsx` ("clearing during a pending cloud-consent prompt…" and "the
vision pre-pass asks for authorization…"), where `waitForPendingConsent` polls 30 times. The file
passes **22/22 alone** and within the focused set. This is the same class of timing failure C7
recorded; it is not on the C8 Clear path. Failing log:
`full-renderer-unit.txt` / `full-renderer-unit-2.txt`; green runs:
`full-renderer-unit-excluding-consent.txt`, `b2StandaloneConversation-alone.txt`.

---

## 6. Remaining limitations

- **In-memory by design.** A process restart has no in-flight Clear to resume; persisting a stale
  marker would block a conversation for ever.
- **A hung durable write leaves that identity truthfully blocked** until the write settles or the
  app restarts. There is no clear timeout or force-cancel, and the Clear action stays disabled.
- **A Clear that fails after the initiating view switched away is silent.** Its durable history is
  preserved and shown when the conversation is reopened; a toast on whatever is now on screen would
  be a false attribution.
- **The native harnesses do not inject a deferred Clear.** Release WebView2 exposes no CDP endpoint
  and a production delay hook would violate the acceptance boundary. The real-component /
  real-controller / deferred-IPC suite is the race proof; the five native gates prove the
  surrounding B2 behaviour and production isolation.
- **The Global clearing marker is not the Notebook marker.** They share the canonical identity
  convention and the durable clear, but each surface owns its own lifecycle state. C7 is preserved.
- **No final B2 acceptance is claimed.** Independent review, an installer decision and installation
  remain separate authorisations.

---

## 7. Source and binary identity

### C8 source

| SHA-256 | Bytes | File |
|---|---|---|
| `329626EF12B63363DF18DEE060EB62A87F62AD5896E5170F48E68B33542D946B` | 66,799 | `src/renderer/components/ai/ChatInterface.tsx` |
| `5BE1C76AF312A42039FD0B86DACA87ED205AE9C263C613B2D8E49C79A7B1B558` | 3,435 | `src/renderer/store/useGlobalChatClearStore.ts` |
| `9800D1170CC1036ACE26298DA32B3626F592DDDE9DDA3A56C5E3EE2DA6971697` | 8,794 | `src/renderer/i18n/locales/en/ai.json` |
| `6F40D8F6B3959BAED214BD5F119D0AD71ABD09941ED6C3E7CD75F03A617C45F4` | 9,471 | `src/renderer/i18n/locales/is/ai.json` |
| `A88DDBED179DFB57FA2B86C3B0FBD6C50140B41563D3B5F19957D170955DF828` | 27,026 | `src/renderer/tests/b2GlobalChatClearLifecycle.test.tsx` |
| `48AFC935D4CBBA193A9275A3DE849B584199B721D0F022B4439D90B726A2BE42` | 782 | `src/renderer/lib/conversationIdentity.ts` (unchanged) |
| `4D0DD06018857B5296951940D0F13312F9F003524AB5C6E1E681853AE64B3B86` | 406,543 | `src/renderer/lib/agentController.ts` (unchanged) |

### Acceptance binary

`src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`, **27,697,309 bytes**,
SHA-256 `C0C8036B008014EC11D819B812581C53DA5032CBB334D473741BE0BC920D0CCE`, FileVersion
**3.79.37**, unbundled (`tauri build --no-bundle`); renderer 56.08s, Rust release 9m28s. No
installer was produced.

### C7 historical identity correction

The independent reviewer found the C7 **pre-guard** hash `D8828B99...34FA` still appearing as the
C7 acceptance binary in the authorization manifest §5 and the C7 report §10. The C7 acceptance
binary is:

`ECD411FA87AA31D20E78773D3858737029C02443706D8027F4746BF945119792`, 27,696,285 bytes.

`D8828B99...34FA` is the C7 pre-guard build and is not an acceptance artifact. Both references are
corrected; the C8 binary above is the new artifact and is not presented as C7.

---

## 8. Production integrity

| Artifact | Identity | Changed |
|---|---|---|
| Installed production v3.79.36 | 27,451,415 bytes / `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F` | **No** |
| Frozen v3.79.37 installer | 9,446,896 bytes / `7B86FDF51F655AC44EB44767DB6BC321C3D95AA9AA26DE635462CE8B4C0D6D6C` | **No** |
| Production data root | 1,460 files / 800,029,989 bytes / digest `d456db2d199ce148c5a02755beedb2edda76bc9c028b11a3e5c2f2bfcc3ff386` | **No** |
| Production profile root | 5,508 files / 264,027,823 bytes / digest `efc06b60bb0c992bcfead4ada69c8b6598ace17963643076f5848354b9efdca6` | **No** |

Every native harness reported the two production roots byte-identical before and after its
isolated run. The independent pre/post snapshot comparison is
`prod-snapshot-comparison.json` (`dataChanged:false`, `localChanged:false`).

---

## 9. Independent review handoff

1. Replay `b2GlobalChatClearLifecycle.test.tsx`: while Clear A is durably pending, Send, Enter and
   the re-enabled button must dispatch nothing, append no bubble and announce the block; B and the
   portfolio must remain independent.
2. Confirm `clearChat` calls `beginClear` before its first `await`, and that every early return
   passes through the `finally`.
3. Confirm `handleSend` re-checks the live clearing flag and generation against the **resolved**
   identity immediately before `processMessageStream`, and that the optimistic bubble is appended
   only after that guard.
4. Confirm a successful Clear advances the generation and that a stale stream/final/error cannot
   write into the cleared identity; confirm the composer is released only for the turn that owns
   it.
5. Re-run the C7 Notebook suites unchanged; the Notebook clearing store and panel must not be
   coupled to this Global marker.
6. Re-run the five native gates on binary `C0C8036B...0CCE` and compare the production roots.

Evidence: `docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/` (`SUMMARY.json`, before/after,
focused/full/Rust/lint logs, five native logs and reports, production snapshots). Prior C4/C7
evidence is preserved under `preserved-prior/` and was restored to its original directories after
the C8 native runs.

**This report does not declare final B2 acceptance.** Independent review, an installer decision and
installation remain separate authorisations.
