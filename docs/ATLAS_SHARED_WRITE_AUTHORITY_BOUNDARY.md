# Shared write-authority boundary — ordinary Atlas chat

**Status:** implemented and verified in the development working tree. **Installed production
remains v3.79.36.** Offline JARVIS native synthetic acceptance **PASS** (2026-10-25 closeout) and
the post-acceptance pause/recovery delta **PASS** (45/45); the independent release preflight is
**PASS for preparation only**. Not installed, launched or pushed by this change.

This record closes the single reachable HIGH left by the independent verification of commit
`96aeb152cf1d354b4820ab070594abf64ec25fb7`:

> ordinary Atlas chat could authorize and execute a write even though
> `instructionBoundary.writesAllowed === false`.

The five original H2 JARVIS injection bypasses were confirmed fixed, H1 selected-project binding
and M1 restore integrity were confirmed PASS. Nothing in this change reopens them. It is a
focused fix to the **shared** chat authority boundary, not a new architecture phase.

---

## 1. Root cause

`jarvis/instructionBoundary.ts` already refuses to authorise a write when a message is long and
structurally ambiguous (no delimiter, no fenced block, no labelled content section, no quoted
block): it returns `reliable: false` and `writesAllowed: false`, and extracts only a
best-effort leading paragraph for READ-ONLY planning.

Only the JARVIS workflow path consumed that answer. The ordinary chat controller read
`instructionBoundary.instruction` and then built its write authority from that same text:

- `resolveChatMutationAuthority({ userMessage: authorityMessage, ... })`
- `deriveWriteEnvelope(authorityMessage, turnIntent, ...)`
- `deriveTurnMutationPolicy(authorityMessage, turnIntent)`
- `checkDirectCRUD(authorityMessage)`
- `checkConfirmation(...)` / autopilot / the document-turn grant rebuild

For the reported exploit the leading paragraph is the whole message, so it still contained the
tail `JARVIS: create a task.` The boundary said "no write", and every downstream consumer
disagreed with it. A synthetic model `create_task` then received a real `task:create` grant and the
real executor wrote one row.

**The missing concept was a carrier for the boundary's own answer.** The splitter had made the
decision; the chat path had no way to be bound by it.

---

## 2. The fix — one decision, applied at every mutation boundary

New: [`src/renderer/lib/atlasRuntime/instructionWriteGate.ts`](../src/renderer/lib/atlasRuntime/instructionWriteGate.ts).

`instructionWriteGate(boundary)` is the ONE decision. It opens only when the boundary has a
non-empty instruction AND `reliable === true` AND `writesAllowed === true`. It is deliberately
tiny and pure, and it does not re-classify anything: it is the application's own conservative
refusal made binding downstream.

The controller computes it **once per turn** and applies it to every ordinary-chat mutation
boundary:

| Path | Before | After |
|---|---|---|
| Register grants (`resolveChatMutationAuthority`) | resolved from the text, even when the boundary denied writes | `gateWriteGrants` → `[]` |
| Document-turn grants (`resolveDocumentTurnAuthority`) | rebuilt without the boundary | `gateWriteGrants` → `[]` |
| Write envelope | derived, widened, inherited, notebook-restricted | `gateWriteEnvelope` applied LAST → `noWrite: true`, `unrestricted: false` |
| Turn mutation policy | derived → "default allow" | `gateTurnMutationPolicy` → `projectWritesAllowed: false` (`instruction-boundary`) |
| Direct CRUD (streaming) | `checkDirectCRUD(authorityMessage)` | not run when the gate denies |
| Direct CRUD (legacy `processRequest`) | same | not run when the gate denies |
| Confirmation of a pending proposal | executed on any `yes` | requires an open gate |
| Workflow-continuity `apply` | executed | requires an open gate; envelope/policy gated too |
| Autopilot enable/disable | executed | `allowMutations: false` → enable/disable refused; status/insight reads still work |
| `deriveTurnWriteAuthority` (deterministic sub-paths) | re-derived from the text passed in | re-runs the boundary itself and gates envelope + policy (self-contained fail-closed) |
| Legacy `processRequest` grants | resolved from the text | `gateWriteGrants` |
| Model dispatch, LLM-failure fallback, follow-up loop | receive the turn objects | they reuse the SAME gated envelope, policy and authority |
| Project/task/artifact/calendar writes | indirectly authorised by the text | no grant, `noWrite`, project writes denied |

A denied turn also **does not become the scope source for a later bare confirmation**
(`lastTurnEnvelopes` is only written when the boundary authorised the turn). A write-denied turn
never asked for anything, so a following "yes" must not inherit its scope.

The textual classifier remains a **heuristic**, not a proof of operator intent. What changed is
that its refusal is now carried into every downstream decision instead of being read by only one
of them.

### Deliberate non-changes

- No global write disable. Legitimate direct writes are unaffected (positive controls below).
- No second executor, classifier, agent or memory system.
- No schema migration.
- The JARVIS H2 lead check (`jarvisWriteAuthority`) is unchanged and still runs.
- Typed app-owned operations (Notebook Extract Tasks) keep their independent narrowing.

---

## 3. Failed plan-builder default (section 5)

`buildJarvisPlan` treated an omitted `writesAuthorized` as permission (`input.writesAuthorized !== false`). Every production caller passed it explicitly, but the default was the same
"omission is consent" shape the engine already refuses for `userMessageTrusted`.

- `buildJarvisPlan` now uses `input.writesAuthorized === true`.
- `JarvisEngine.start` uses `input.writesAuthorized === true && writeDecision.writesAllowed`.
- Production callers verified: the chat controller passes
  `jarvisWriteAuthority(trustedUserText).writesAllowed`; the tool bridge passes
  `authority.writesAuthorized`; the engine passes its validated value into the plan builder.
- Regression: a direct `buildJarvisPlan` call with the flag omitted plans **zero** action steps;
  `false` plans zero; an explicit `true` still plans the controlled `create_task`.

Test fixtures that emulate the engine now pass the decision explicitly, matching the real
caller.

---

## 4. Restoration-error observability (section 6)

Restoration was already safe: an unexpected exception clears every unverified run, records
`getRestoreError()`, publishes an empty settled snapshot and never retries a historical write. The
surface then rendered **nothing**, which reads as "no workflow".

- `useJarvisStore` exposes `restoreError`, read from the engine on bind and on every snapshot.
- `JarvisWorkflowPanel` renders a fixed, non-sensitive notice:
  *"Saved workflow history could not be verified."* It states that no saved workflow is shown, and
  that no workflow was started, resumed or re-run from the stored record. It points at the project
  registers for the current state and at the application log for the technical reason.
- The raw error text is **not** rendered (it may contain a path), no completed/failed status is
  shown, and nothing implies a previously executed action was undone.
- Tested with a real store and the real panel, and with a real engine whose injected load throws.

---

## 5. Reproduction — pre-fix evidence

The permanent regression is
[`src/renderer/tests/sharedWriteAuthorityBoundary.test.ts`](../src/renderer/tests/sharedWriteAuthorityBoundary.test.ts).
It drives the real `agentController.processMessageStream`, the real grant resolver, the real
envelope and the real `toolExecutor.execute`; only IPC and the provider stream are synthetic.

Pre-fix run of the initial 15 cases: **7 failed / 8 passed**. The first case logged:

```
[Atlas] Resolved 1 write grant(s) for this turn { grants: [ { op: 'create', family: 'task', target: 'create' } ] }
```

and the synthetic `task:create` recorder held one row, while
`splitInstructionAndContent(...).writesAllowed === false`. The failing cases were:

1. the 900-character English tail exploit;
2. the Icelandic write-command tail;
3. the 700 / 900 / 1,200-character length matrix;
4. the greeting-preface embedded workflow command (ordinary chat);
5. a model `create_task` after a read-only `list_tasks` in the same turn;
6. a model-proposed write naming another project;
7. the two-turn continuity case whose first turn was untrusted.

Post-fix: **19/19 pass**, including the two added deterministic-path cases (direct CRUD and
autopilot).

---

## 6. Real ordinary-chat executor authorization matrix (post-fix)

Each negative case asserts zero mutation grants on every executed call, `writeEnvelope.noWrite === true`,
zero synthetic business rows, no project expansion, no autopilot action and no JARVIS start.

| Case | Result |
|---|---|
| 700 / 900 / 1,200-character unseparated English message + write tail | refused |
| Long Icelandic write-command tail | refused |
| Short quoted email content + injected command | refused |
| `DOCUMENT:` labelled source text + injected command | refused |
| `User request:` injection after a read-only question | refused |
| Fenced content + injected command | refused |
| Markdown-emphasised `Frá:` header + injected command | refused |
| Greeting preface + embedded `JARVIS:` write command | refused |
| Model-generated `create_task` with no write authority | refused at the executor |
| Second tool call (`create_task` after `list_tasks`) | refused at the executor |
| Follow-up loop: `create_task` after a read-only `list_tasks` leg | refused at the executor; the follow-up reuses the turn's gated authority and envelope |
| Follow-up turn after an untrusted turn | its OWN boundary decides; denied turn wrote nothing |
| Model-proposed change to another project | zero grants, zero rows in either project |
| Deterministic direct-CRUD path on a denied message | not run; zero rows |
| Autopilot mutation on a denied message | not run; zero setting change |

### Legitimate positive controls

| Case | Result |
|---|---|
| A. `Búðu til verkþátt sem heitir "Steypa".` | one task, correct project, grant present |
| B. `Create a task called "Pour the slab".` in a trusted project | one task, correct project |
| C. Notebook Extract Tasks | unchanged (H1 suite); task create only in the selected canonical project |
| D. `JARVIS: greindu þessi skjöl.` | read-only workflow, zero action steps |
| E. Explicit JARVIS write at the instruction lead | bounded Phase B action step, unchanged |
| F. Long email/document summarisation | useful read-only answer, zero writes |
| G. Previously validated approval / confirmation | ELIGIBLE only through its existing immutable, bound one-shot path; content cannot create or change an approval |

No legitimate phrase documented in this repository's coverage was newly refused. The greeting
case `Hæ, búðu til verkþátt` still works by design: a greeting is a preface for
**embedded-directive** detection only.

---

## 7. Verification at this development pass

- `npx tsc --noEmit`: **0 errors**.
- New focused suites: shared boundary **19/19**, plan fail-closed **5/5**, restore visibility
  **1/1**, restore-error panel **2/2**.
- All JARVIS gate suites (Phase B, third/fourth/fifth/sixth gate, H1/H2/M1, final H1/M1, offline
  transport and security, worker reliability): **265/265**.
- Full renderer unit suite: see the release-note record appended to `CLAUDE.md` /
  `AGENTS.md` / `GEMINI.md` for the exact final counts.
- Full Rust suite: **571 passed / 0 failed / 10 ignored** (`--skip export_bindings
  --test-threads=1`).
- `npm run lint`: **0 errors** (standing `no-explicit-any` warnings only).
- `npm run lint:ps1`: **19 scripts clean**.
- Encoding guard (`sourceEncoding.test.ts`), Atlas runtime/capability, mutation authority,
  Notebook Extract Tasks, autonomy, Playbook quarantine and approval/confirmation suites are part
  of the full run above.

Native WebView2 acceptance, a live provider run, an installer, installation, a production first
launch, production DB/Settings access, DPAPI/credential operations and model downloads were
**NOT RUN / NOT PERFORMED**.

---

## 8. Limitations

- The instruction/content boundary is a **deterministic heuristic**, not proof of operator intent.
  It is now fail-closed for writes on every ordinary-chat path, which is the property that
  matters; it is not a security boundary against a user deliberately composing an ambiguous
  message.
- A structural boundary that the splitter can separate is still trusted: if the instruction half
  genuinely asks for a write, that write remains authorised. Pasted content can never widen it.
- Autopilot status/insight reads still work on a write-denied turn (they change nothing);
  enable/disable is refused.
- The full-flow confirmation path is gated on the CURRENT turn's boundary; a previously validated,
  app-bound approval is unchanged and remains executable through its own immutable path.
- `agent_action_log` attestations used elsewhere remain ordinary SQLite, not cryptographically
  authenticated (unchanged by this pass).
- Telegram's chat turn still resolves the local backend and does not run the renderer claim check
  (pre-existing, documented limitation; its tool execution goes through the ONE executor and the
  same mutation authority).

---

## 9. Repository state

- Base commit: `96aeb152cf1d354b4820ab070594abf64ec25fb7` on
  `feat/v3.79.23-atlas-adaptive-reasoning`.
- The change is **uncommitted** in the development working tree. **No commit and no push were
  made**: this repository's machine-local `post-commit` hook auto-pushes every commit, and this
  task explicitly forbids pushing.
- Installed v3.79.36, all release archives and every rollback backup are untouched.

---

## 10. v3.79.37 — the full-message tool-authority grant (Gate 1)

The independent preflight demonstrated one remaining latent MEDIUM: a trusted message whose FULL
text fails the reliable write-authority boundary

```
JARVIS: create a task

<a long pasted section>
```

still allowed `authorizeJarvisToolStart` to re-derive `writesAuthorized: true` from the NARROWED
instruction (`JARVIS: create a task`). Current controller routing started the direct path (which
ANDed the full-message decision) before the model could call the tool, so it was not exploitable —
but the trust contract was unsafe under any routing change.

The fix is structural:

- `src/renderer/lib/jarvis/turnAuthority.ts` mints ONE frozen, WeakSet-branded
  `JarvisTurnAuthority` per trusted turn from the **full operator message**. Its
  `writesAuthorized` is `jarvisWriteAuthority(full).writesAllowed`.
- Every interactive execution context carries the **full** `trustedUserMessage` and the grant.
  `authorizeJarvisToolStart` now REQUIRES a valid grant; a supplied message must be byte-identical
  to the grant's full message; its returned `writesAuthorized` is the grant ANDed with a
  recomputation from the same full text, so it can only narrow.
- Missing provenance (no grant), a forged object, a shortened instruction, or a mismatched message
  all fail closed with `notApplied`. Telegram, the renderer bridge, the autonomous loop and any
  other caller that supplies neither a grant nor the operator's full message are unchanged and
  remain refused.
- The engine re-derives from the same full message and ANDs with `input.writesAuthorized === true`.
- No cryptography, DPAPI, credential or database migration was introduced; the grant is a
  one-turn in-memory decision, like the existing human-approval grant.

Permanent regression: `src/renderer/tests/jarvisFullMessageToolAuthority.test.ts` (12 cases) drives
the real controller, executor, production bridge handler, planner and authority functions. The
demonstrated turn produces **zero write-capable actions and zero synthetic database writes**, while
legitimate read-only analysis and an explicit leading write request still work.

**Status:** implemented and verified in the v3.79.37 release-candidate source. **Installed
production remains v3.79.36.** No installer, installation, production launch or push is authorised
by this change.
