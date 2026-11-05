# ATLAS B2 - C7 Notebook Clear lifecycle closure

**Status: implementation complete in the working tree; verified by focused, full and native gates.
NOT installed, NOT pushed, NOT production-certified, and NOT a declaration of final B2 acceptance.**
Installed production remains **v3.79.36** and the frozen **v3.79.37** installer is unchanged.

This pass closes the two conditions left by the independent C6 acceptance:

1. a new message could be submitted while a durable Clear of the same Notebook conversation was
   pending;
2. the existing before/after evidence did not isolate the Clear-after-unmount defect from the
   remount-history defect.

It does not begin B3, redesign Atlas, or change an unrelated workflow.

---

## 1. Exact original cause

- **The Clear was asynchronous and the send path did not know it existed.** `ConfirmDialog` closed
  on confirm, `clearChat` awaited `agentController.clearContext(...)`, and `sendMessage` had no
  notion of a Clear in flight. During that window Enter, the Send button, the automatic
  `autoSendQuery` operation and a reopened panel all reached `sendMessage`, appended an optimistic
  user bubble and dispatched a model turn into the conversation being cleared.
- **The Notebook stream could write after a clear.** `useNotebookChatStore.startStream` wrote tokens
  and the final `pendingResponse` unconditionally. A response already in flight when a durable Clear
  succeeded could append to the cleared bucket, or to a NEW turn's placeholder, and its `finally`
  could clear the loading flag of a newer stream.
- **The C6 before/after conflated two defects.** It ran against the pre-C6 tree, where the message
  store was keyed by conversation id only AND the Clear completion used a frozen displayed-identity
  check. All ten cases failed for the shared-store reason, so the Clear-completion defect was never
  independently demonstrated.

## 2. Minimal implementation and reused infrastructure

No second queue, conversation store, resolver or clear controller was introduced.

| Layer | Change |
|---|---|
| `src/renderer/store/useNotebookChatStore.ts` (existing) | per-identity `clearingByConversation` count and `clearAttemptByConversation` ordinal; `begin/endConversationClear`, `isConversationClearing`, `getClearAttempt`; `recordConversationCleared` also drops that identity's loading flag; `startStream` captures the identity's transcript generation and refuses every token, pending response, error bubble, timestamp update and loading-flag write once it changes |
| `src/renderer/components/notebook/EnhancedChatPanel.tsx` (existing) | subscribes to the shared clearing state; visible `Clearing conversation…` status; Send/input disabled; Clear action disabled while clearing; `ConfirmDialog loading`; `sendMessage` is the ONE submission boundary and refuses with a toast; a dispatch-time re-check withdraws an optimistic turn overtaken by a Clear; clear completion is gated by live instance + dialog identity + latest attempt; a stale `pendingResponse` snapshot is not applied |
| `src/renderer/i18n/locales/{en,is}/notebook.json` | the three clearing labels, both languages |
| `agentController.clearContext` | **unchanged** — the durable identity, empty-row tombstone, local mirror and clear epoch were already correct in C4/C6 |

The clearing state is keyed by the SAME `conversationStorageId(conversationId, projectId)` used for
the durable transcript and the display bucket, so portfolio/A/B remain independent.

## 3. Per-conversation clearing-state lifecycle

1. `clearChat` pins the displayed identity and calls `beginConversationClear(identity)` **before**
   the first await. The identity is marked clearing and an attempt ordinal is issued synchronously.
2. While the count is above zero:
   - `sendMessage` refuses at entry and again immediately before model dispatch;
   - the input and Send button are disabled, Enter is prevented, and the footer shows a live
     `Clearing conversation…` status;
   - the Clear action cannot start a second attempt;
   - only that identity is blocked — a different project or the portfolio is unaffected.
3. On success: `recordConversationCleared(identity)` drops the bucket and pending response and
   advances the generation (so a late stream or stale history read cannot resurrect the thread);
   then `endConversationClear` releases the flag.
4. On failure: no message state is touched (the thread is preserved), the flag is released, a
   later attempt is allowed, and the failure toast is raised only while the initiating instance is
   live, still displays the cleared identity, and is still the latest attempt.
5. `endConversationClear` runs in a `finally`, so every path releases its own attempt. A completion
   after unmount still releases the flag, and a reopened panel for the same identity is still
   blocked until it does.
6. A later clear attempt for the same identity gets a higher ordinal. An earlier completion can no
   longer close a dialog or raise a toast once a newer attempt exists, and the identity stays
   clearing until the last in-flight attempt settles.

## 4. Before/after evidence isolating the C6 Clear defect

New suite: `src/renderer/tests/b2NotebookClearAfterUnmountIsolation.test.tsx`.

C6's corrected identity-keyed store is kept. Only the **old Clear UI completion** is temporarily
restored in `clearChat`:

```ts
// success: the pre-C6 wide key
store.clearMessages(conversationId);
// failure: an unconditional toast
toast.error(t('ai:clearChatFailedTitle'), t('ai:clearChatFailedMessage'));
```

Under the identity-keyed store the old wide key is the **base/portfolio** identity. A
project→project wildcard wipe cannot recur once the store is identity-keyed, which is the store half
of C6 and is deliberately preserved. The success case therefore displays the **portfolio
conversation** after the unmount — the conversation the old completion actually targets. This suite
does not claim that a remount-history failure proves the Clear defect.

| Case | Old completion | Corrected completion |
|---|---|---|
| Successful Clear of project A after unmount must not clear the conversation now displayed | **FAIL** — expected `PORTFOLIO ISOLATION HISTORY`, received the welcome/empty state (base bucket wiped) | **PASS** |
| Failed Clear of project A after unmount must not report against the conversation now displayed | **FAIL** — `toast.error` called once while B was displayed | **PASS** — no toast, B intact, A preserved |

- Before log: `docs/acceptance-evidence/2026-10-27-b2-c7-clear-lifecycle/clear-after-unmount-before.txt`
  (**2 failed / 0 passed**).
- After log: `.../clear-after-unmount-after.txt` (**2 passed / 0 failed**).
- The corrected source was restored **byte-for-byte** after the temporary patch:
  `EnhancedChatPanel.tsx` SHA-256
  `5B4983F7C152570415E571529EFB1D9CCC5F314CC5380F376AD5D9C922320069`, 101,420 bytes — verified
  before and after the restore. The before/after run was performed against this exact final source.

## 5. New-turn-during-Clear regression results

New suite: `src/renderer/tests/b2NotebookClearLifecycle.test.tsx` — **9/9 passed**. It renders the
real `EnhancedChatPanel`, the real `useNotebookChatStore` and the real `agentController`, with a
deferred `ai:saveConversation` and a controllable model-dispatch seam.

| Scenario | Verified |
|---|---|
| Send button / Enter / programmatic auto-send while Clear A is pending | `processMessageStream` dispatch count **0**; no user bubble appended; warning toast; input retained. The Enter case re-enables the DOM node so the event reaches the handler: the handler's own guard refuses, not merely the disabled attribute. |
| Clear A pending → unmount → reopen A → programmatic send | still blocked by the shared store; dispatch **0**; no message added |
| Clear A succeeds | A's durable row empty, store bucket empty, visible thread empty, flag released, Send re-enabled and a later turn dispatches |
| Clear A fails | A's history preserved in UI and durable row, flag released, one truthful toast, a later Clear succeeds |
| Clear A pending → reopen B | B's Send enabled and one B turn dispatches; B's thread/responses intact when A later settles |
| A → B → A during pending Clear | A still shows the clearing status and blocks sends; B remains independent |
| Two attempts for one identity | the UI refuses a second attempt; an overlapping store attempt keeps the flag until both settle; only the latest completion is local |
| Delayed pre-clear history read | resolved after the clear succeeds and is discarded; no resurrection |
| In-flight streaming model response settling after a successful Clear | tokens, tail, final response and pending state never reach the cleared thread; durable row stays empty |
| Delayed non-streaming (reasoning) response settling after a successful Clear | the post-await append is generation-gated; no reasoning message appears and the durable row stays empty |

## 6. Full regression

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Focused B2 set (9 files: C6 remount, C5 identity race, C7 lifecycle, C7 isolation, project history, standalone conversation, project isolation, cloud consent, authorization correction) | **123/123 passed** |
| Full renderer unit suite | **7,923 passed / 23 skipped / 0 failed** across the full set: **465 files / 7,901 tests** in one run with the timing-sensitive file excluded, plus that file alone **22/22** (466 files total) |
| Rust suite (`--skip export_bindings --test-threads=1`) | **581 passed / 0 failed / 10 ignored** |
| ESLint | **0 errors** (4,533 standing warnings) |
| PowerShell lint | **19 clean** |
| Native standalone history | **29/29 PASS** |
| Native consent closure | **16/16 PASS** |
| Native scripted B2 isolation | **26/26 PASS** |
| Native local wait | **13/13 PASS** |
| Native deterministic timeout/cancellation | **18/18 PASS** |
| Production data/profile roots | byte-identical before/after every native run |

**Timing-related failure recorded separately (not a demonstrated product failure).** The default
parallel `npm run test` run on this loaded workstation (65–83 % CPU with Microsoft Teams and
Windows SearchHost active) failed 2 of 7,946 tests, both in the unrelated Global-Atlas
consent-timing suite `b2StandaloneConversation.test.tsx`:
"clearing during a pending cloud-consent prompt cancels only that prompt and clears A" and "the
vision pre-pass asks for authorization on the resolved project, not the portfolio". Both poll
`waitForPendingConsent` 30 times; the file passes **22/22 alone** and in the focused 9-file set
(**123/123**). The full set was therefore completed as the excluded run plus that file alone, both
green. Nothing in Notebook Clear, its store or its panel is on either failing path. The failing run
is preserved as
`docs/acceptance-evidence/2026-10-27-b2-c7-clear-lifecycle/full-renderer-unit-default-parallel.txt`;
the green runs are `full-renderer-unit.txt` and `b2StandaloneConversation-alone.txt`. (A
single-worker run is not a valid suite mode here: several tests share module-level state by design
and fail only when isolation is removed.)

## 7. Remaining limitations

- **The exact native unmount/remount Clear race is not injected natively.** Release WebView2 exposes
  no CDP endpoint and a deferred durable Clear would require a production delay hook or a CSP
  change. The proof is the real-component / real-store / real-controller deferred-IPC suite above.
- **A Clear that fails after its initiating panel unmounted is intentionally silent.** The durable
  history is preserved and shown when the conversation is reopened; a toast on whatever is now on
  screen would be a false attribution.
- **A hung durable write leaves that identity truthfully blocked** until the write settles or the
  app restarts. There is no clear timeout or force-cancel; the Clear action remains disabled.
- **While a Clear is pending the single action control is the disabled clearing indicator.** Stop is
  therefore not available until the clear settles; a model turn already in flight is generation-gated
  and cannot repopulate the cleared thread. The durable clear is a short local write, and a failed
  clear releases the control immediately.
- **The clearing state is in-memory.** It is deliberately not persisted: a process restart has no
  in-flight Clear to resume, so there is nothing to block, and persisting a stale flag would block a
  conversation for ever.
- **C7's submission boundary is the Notebook surface named in the mission.** Global Atlas
  (`ChatInterface`) keeps its accepted C5 completion gating; its new-turn-during-Clear behaviour was
  not changed in this pass and is not claimed as closed here.
- **No NSIS installer was built, installed or executed; no production launch, database, Settings,
  credential, model or Windows-security operation was performed.**

## 8. Source and binary identity

| SHA-256 | Bytes | File |
|---|---|---|
| `8F7509F2FFEEB476609D90B253F3FEFA5291645E758B25AC4391B4CF597F0F50` | 15,654 | `src/renderer/store/useNotebookChatStore.ts` |
| `5B4983F7C152570415E571529EFB1D9CCC5F314CC5380F376AD5D9C922320069` | 101,420 | `src/renderer/components/notebook/EnhancedChatPanel.tsx` |
| `C3EE7950B5AEE20AC9160DDA2F8A02F85B896AD0F864943A8B667746CCDF595A` | 31,373 | `src/renderer/i18n/locales/en/notebook.json` |
| `AC80178948C2A804BB6BAA4A87E7960933A6CE1B67D45E550C988F1B422BC397` | 33,382 | `src/renderer/i18n/locales/is/notebook.json` |
| `CD91633C85FDC4F1DAE2521D9588CCF3FF13A2E95BB8349BF2515CC3B0716679` | 23,505 | `src/renderer/tests/b2NotebookClearLifecycle.test.tsx` |
| `9B7740D7FE347C97D0C7E556BCA688630ECDF67E7D56296457B851D3EB119ED7` | 11,171 | `src/renderer/tests/b2NotebookClearAfterUnmountIsolation.test.tsx` |
| `48AFC935D4CBBA193A9275A3DE849B584199B721D0F022B4439D90B726A2BE42` | 782 | `src/renderer/lib/conversationIdentity.ts` (unchanged from C6) |
| `4D0DD06018857B5296951940D0F13312F9F003524AB5C6E1E681853AE64B3B86` | 406,543 | `src/renderer/lib/agentController.ts` (unchanged from C6) |

Acceptance binary: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`,
**27,696,285 bytes**, SHA-256
`ECD411FA87AA31D20E78773D3858737029C02443706D8027F4746BF945119792`, FileVersion **3.79.37**,
unbundled (`tauri build --no-bundle`); rebuild completed in about 13m 45s after a 1m 34s renderer
build. No installer was produced. The binary was built from the final source hashes above, and all
five native gates were re-run against it.

## 9. Production integrity

| Artifact | Identity | Changed |
|---|---|---|
| Installed production v3.79.36 | 27,451,415 bytes / `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F` | **No** |
| Frozen v3.79.37 installer | 9,446,896 bytes / `7B86FDF51F655AC44EB44767DB6BC321C3D95AA9AA26DE635462CE8B4C0D6D6C` | **No** |
| Production data root | 1,460 files / 800,029,989 bytes / digest `d456db2d199ce148c5a02755beedb2edda76bc9c028b11a3e5c2f2bfcc3ff386` | **No** |
| Production profile root | 5,508 files / 264,027,823 bytes / digest `efc06b60bb0c992bcfead4ada69c8b6598ace17963643076f5848354b9efdca6` | **No** |

Every native harness reported the two roots byte-identical before and after its isolated run.

## 10. Independent final-review handoff

Review focus:

1. Replay `b2NotebookClearLifecycle.test.tsx`: while Clear A is pending, Send/Enter/auto-send must
   dispatch nothing, add no bubble and announce the block; B must remain fully usable.
2. Replay the unmount/reopen A and A→B→A cases; the shared clearing state must survive the remount
   and be released on both success and failure.
3. Replay `b2NotebookClearAfterUnmountIsolation.test.tsx` and re-apply the documented old completion
   locally; confirm the two targeted assertions fail, then restore and confirm they pass.
4. Confirm a pending model response cannot write into a cleared identity (tokens, pending response,
   error bubble, loading flag) and that an old stream cannot clear a NEW stream's loading flag.
5. Confirm no second store/queue/controller was added and that the clearing key is the SAME
   `conversationStorageId` used for durability.
6. Re-run the five native gates on binary `ECD411FA...9792` and compare the production roots.
   (`D8828B99...34FA` was the C7 **pre-guard** build and is not the C7 acceptance artifact. The C7
   acceptance binary is 27,696,285 bytes / `ECD411FA87AA31D20E78773D3858737029C02443706D8027F4746BF945119792`;
   it is historical and superseded by the C8 binary.)

Evidence: `docs/acceptance-evidence/2026-10-27-b2-c7-clear-lifecycle/` (`SUMMARY.json` plus the
before/after, gate and native logs). C6 evidence under `2026-10-27-b2-notebook-remount/` is
preserved unchanged.

**This report does not declare final B2 acceptance.** An independent review, an installer decision
and installation remain separate authorisations.

---

## N-01 addendum — write authority at the persistence boundary (2026-11-05, uncommitted)

The lifecycle UI and its transitions were already correct; the remaining gap was that two
deterministic doors wrote through `scheduledIntent.create` without the tool executor's gate, and
`project_create` accepted a raw lifecycle string. Both are now enforced where the row is written
(Rust), with the renderer policy reused in front of each door, and the project-container chat grant
was restored so a refusal names the lifecycle state instead of "request authority". See
`docs/acceptance-evidence/2026-11-05-n01-lifecycle-write-authority/REPORT.md`.
### N-01 second-context review (2026-11-05)

The lifecycle write path now holds its decision and its INSERT in one `BEGIN IMMEDIATE` transaction,
closing a check-then-act race against a concurrent freeze. The historical `5b-container`,
`5b-switch` and `8b-container` assertions pass on the corrected binary, and the P1-03 native fixture
was updated because `project_create` now refuses an unrecognised lifecycle. See
`docs/acceptance-evidence/2026-11-05-n01-lifecycle-write-authority/REPORT.md` §14.