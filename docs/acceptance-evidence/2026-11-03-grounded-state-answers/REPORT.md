# Grounded current-state answers — builder acceptance (2026-11-03)

**Status: implemented, unit-tested and fixture-native accepted. Committed locally as
`fix(atlas): ground current-state answers in authoritative records`; not pushed, tagged, installed
or deployed. Not an independent review.** Installed production remains v3.79.38-rc.1 and was not
launched or modified. Phase A is committed at `9944672` (tree `05f9ec1`).

Final changed-source acceptance binary (unbundled): `gunnars-notebook.exe`, **28,329,884 bytes**,
SHA-256 **`6E3190636DE0E118B17F7C2A32878A2EDB4A30B28EFDE121EB09499F6BC5D3F7`**, built
2026-11-03T23:22:50Z.

## 1. The failure this closes

A real DeepSeek workday turn answered that **no Mission was on record** while an active durable
Mission existed. The turn made **no relevant tool call**, so:

- `wasApplied()` had no tool result to inspect;
- `buildNaturalConfirmation` had no result to word;
- `targetResolution` never ran;
- the ONE claim checker, which validates **completed-change** claims, had nothing to verify.

Model prose is not application evidence, and an **unavailable read is not an empty one**. The
existing prompt carried the live workspace snapshot, pending proposals and mailbox freshness — but
**no Missions or Watches**, and nothing required an existence question to be answered from a read.

The failure's exact wording could not be reproduced deterministically (it was a live-model turn).
What was reproduced is the **contract hole**: a controlled model output asserts absence, no read
ran, and the app accepted the answer. That is the state the guard now changes.

## 2. Boundaries defined before coding

| Class | Example | Required evidence |
|---|---|---|
| **A. General conversation** | "What is a Mission?", "Explain event monitoring" | None. No read, no correction. |
| **B. Current application state** | "Do I have any active Missions?", "Which tasks are overdue?", "Is anything waiting for my approval?", "Is Atlas watching RFI-312?" | An authoritative application read (or the app's own verified block) before a definitive claim. |
| **C. Historical conversation** | "What did you say about the Mission earlier?" | Conversation history may answer, but is **not** proof of the current database state. |
| **D. Ambiguous / unavailable** | "in this project" with no project; a failed read; incomplete data | Never invent an answer or present absence as confirmed. Say what could not be read and ask the one settling question. |

## 3. What was implemented (existing paths, no new engine)

1. **`lib/atlasRuntime/stateQuestion.ts` (pure).** One bilingual classifier for current-state
   questions, the commitment family the user actually names (Missions / Watches / reminders), the
   qualifier (`active`, `pending`, `open`, `overdue`, `cancelled`, `completed`), absence-claim
   detection (past-tense/participle forms and hedges excluded), the verified-state prompt block,
   and the contradiction predicate.
2. **`lib/assistant/stateEvidence.ts` (the read).** Calls the **same source commands** the existing
   tools use — `scheduled_intent_list` (what `list_reminders` reads), `task:list` (what `list_tasks`
   reads), `atlas_proposal_list` (what the proposal UI reads). It does not add a query engine, a
   table or a model call.
   - project conversation → that project's rows only;
   - portfolio conversation → all projects, and the block says so;
   - "this project" with no project → `ok:false, scope:'unknown'`, never a widened read;
   - an UNVERIFIED turn project scope (`turnProjectScope.kind === 'invalid'`) → the same
     `ok:false, scope:'unknown'`; never widened to the portfolio;
   - a failed read → `ok:false` with a reason, **never `[]`**;
   - a proposal qualifier the pending read cannot cover (completed/cancelled/overdue approvals) →
     `ok:false` with a reason, never a false empty.
3. **Prompt grounding.** The controller builds the verified block from the **same trusted
   `authorityMessage`** the claim verifier uses and passes it into the ONE live-context bundle as
   high-priority `canonical_state` candidates. Ordinary conversation detects nothing and pays
   nothing. A read failure is injected as a failure.
   - **Portfolio fix (this pass):** a canonical candidate defaults to `project` scope, so a
     portfolio turn with no project id was dropping the verified block before rendering. The
     gatherer now stamps the block `project` when a project is bound and `global` when the read is
     explicitly portfolio-scoped. Dashboard/portfolio turns now carry the block **before** inference.
4. **Response grounding.** The wrapper around `checkTurnClaim` adds an orthogonal
   `stateAbsence` verdict. The completed-change verdicts are untouched. When an absence claim
   contradicts the app's read, the correction names the real records and ends with the
   `wasApplied()` contract sentence. A successful empty read stands; a failed read yields
   “I could not read the current records … I cannot confirm that none exist”. An unresolved
   “this project” scope asks WHICH project and names no project's records.
5. **Directive.** `atlas_behaviour.md` now states: use the verified block; absence needs a read;
   cancelled/completed is never promoted to active; general questions need no lookup; history is
   not current truth.
6. **Tool advertisement.** `list_reminders` now says it lists Missions, event Watches, follow-ups
   and Routines and must be used before claiming there are none.

No new agent, executor, router, database table, schema migration, approval path, model call or
consent path. No autonomous behaviour was enabled. No production failure switch exists.

## 4. Native acceptance (fixture model, real app, isolated data)

**51/51 assertions passed** on the final changed-source binary, SHA-256
`6E3190636DE0E118B17F7C2A32878A2EDB4A30B28EFDE121EB09499F6BC5D3F7`. The deterministic fixture
server records every provider request; the app runs its real prompt, ContextBundle, SQLite, claim
verifier and UI. This proves the **application contract**, not model quality.

| Case | Verified outcome (user-visible) |
|---|---|
| A. Active Mission reported absent (EN) | Provider request carried the app read (`Missions (1)`, the real title). Final answer corrected, names the Mission. No task/write row created. |
| A. Cancelled Mission | Not present in the **active** Missions line. |
| A2. Truthful positive answer | “Yes — '…' is an active Mission.” left alone (no correction). |
| B. Truthful empty read (reminders) | Block says `Reminders: none`; the model's “there are no reminders” is **left alone**. |
| C. Icelandic | “Engin virk Mission er á skrá.” corrected as `Núverandi skrár segja annað: …` naming the Mission. |
| D. Project isolation | Bravo's block contains Bravo's Mission and **never Alpha's**; correction names Bravo only. |
| E. Portfolio prompt-time evidence | The provider request has the verified block, `Scope: all projects`, and **both** projects' Missions. Exactly one provider request and one consent. |
| F. Ambiguous “this project” (EN) | `Scope: scope NOT established`; answer says no project is bound, **asks which project**, names **no** project's records, confirms no absence. |
| G. Ambiguous “this project” (IS) | Same in Icelandic (`hvaða verkefni`), no record names. |
| H. Explicit project scope | `Scope: current project`; Alpha's Mission only; correction names Alpha, never Bravo. |
| I. Failed authoritative read | The isolated DB's read table was renamed for one turn: the real command failed (`no such table`). Block says `could NOT read`; answer says it cannot confirm absence, names no records, writes nothing. Exactly one provider request. |
| I2. Recovery | After restoring the table, the same question reads normally and the correction names the real Mission. |
| J. Overdue tasks | “Yes, 'Seint verk í Alpha' is overdue.” left alone (positive). |
| K. Pending approvals | “No pending approvals.” corrected with the pending proposal reason. |
| L. Cancelled Mission | Block lists it with status `[cancelled]`; never `[active]`. |
| M. General conversation | “What is a Mission?” injects **no** state block and gets **no** correction. |
| N. “Is Atlas watching RFI-GA-001?” | Block lists the pending Watch; “Atlas is not watching …” corrected with the Watch title and `[pending]`. |
| O. No unintended writes | Scheduled intents 4→4 and tasks 1→1 across the whole run. |
| O. Restart | Same correction after a full process restart; the block is present in the request. |

The failed-read case is a **real** failure: the harness opens the same isolated SQLite file with a
second connection and renames `scheduled_intents` for one turn, then restores it. It is not an
application seam, cannot touch the production data root (the fail-closed launch guard refuses it),
and the recovery turn proves the normal path returns.

A separate regression run of the existing cloud-consent harness on the **same** final binary passed
**45/45**, including its verified-write scenario (exactly one write, app-generated confirmation).
Evidence copy: `consent-regression-final.json`. The tracked historical consent evidence was
restored unchanged.

## 5. Unit and static results

- Focused state suites: **`stateQuestion.test.ts` 23, `stateAbsenceClaim.test.ts` 18,
  `stage6ContextBundleLiveGather.test.ts` 8** — classifier, project/portfolio/local bundle scope,
  failed read, ambiguous scope, scope-unverified fail-closed, proposal qualifier refusal, bounded
  lists, and the local first-line rule.
- Claim/runtime/context regression: `claimCheck` 120, `claimVerification` 26, `atlasRuntime` 99.
- Consent, authority, isolation and discipline batch: **222 passed** (consent, project isolation,
  Mission/task authority, workday tools, settings coverage, i18n, UI discipline, prompt budget,
  encoding).
- **Full renderer suite: 9,064 passed / 25 skipped / 0 failed** (530 files passed, 17 skipped).
- `npx tsc --noEmit` → **0**.
- ESLint on changed files → **0 errors** (only the repository's standing `no-explicit-any`
  warnings in fixtures).
- `sourceEncoding.test.ts` → green (valid UTF-8 across source, directives, locales, harnesses and
  docs).

## 6. Latency, consent, budget and scope impact

- **No additional provider request** and no additional consent prompt for any turn. The native run
  asserts exactly one provider request and one consent per state turn. The correction is appended in
  the existing response assembly.
- On a **state-question turn only**, one scoped SQLite read is made before inference (for the
  prompt) and one after the answer (for the final verifier). They serve different purposes; the
  post-answer read is what makes the correction reflect the state at claim time. Every other turn
  performs neither, and no cloud call is introduced.
- The local directive reserve rose 23,000 → 24,000 with `DEFAULT_LOCAL_CONTEXT_CHARS` 25,000 →
  26,000 in lockstep (persist v35). Measured assembled local directive: **23,520** chars; the new
  behaviour block is 547 chars, so the pre-increment assembly was 22,973 (already inside 23,000).
  The 2,000-char RAG slack is unchanged. The slider minimum rose to 24,000 so a stored budget can
  never sit below the reserve; the maximum remains 30,000.
- The verified block is bounded: at most four labels per family and twelve matches. Its FIRST body
  line carries the absence rule **and** a compact state summary, because the local bundle admits one
  `canonical_state` line (150-char body, 300-char ceiling). A trimmed block cannot become a definite
  “none”.
- Project isolation is structural: the read uses the conversation's own project binding; an
  explicit “this project” with no binding refuses; an unverified project scope refuses; a different
  project's rows are never evidence.

## 7. What was preserved

Cloud provider selection and routing, the 30-minute conversation consent and per-request consent,
local Qwen, Task/Mission/Watch creation authority, status updates, project isolation, human
approvals, P-10/P-11 meeting extraction, Event Watch notification semantics, JARVIS Phase B worker
restrictions, the Playbook quarantine, HTTP/Telegram authority boundaries, the unified morning
briefing, and application-generated completion confirmations. The completed-action claim checker
was not replaced; its write verdicts are unchanged. No production data, credential, database or
installed application was modified.

## 8. Limitations (honest)

- **No live DeepSeek state-question run.** The native evidence uses a deterministic fixture model
  and proves the application contract around a controlled output, not model quality.
- **The model's own sentence is retained and corrected.** When the model asserts a false absence,
  the final message contains its sentence followed by the app's correction (the established
  correction contract). The correction names the real record, or says absence was not proven. The
  false sentence is never the last word, but it is not deleted.
- **The failed-read case is a controlled real fault on an isolated database**, not a damaged
  production database. Thirty-minute consent expiry remains unit-covered, not reproduced natively.
- The fixture provider is an OpenAI-compatible custom endpoint; this is not a claim about any
  live provider's answer quality.
- **No grant-status indicator** was built (feasibility below).
- No schema migration, installer, installation, deployment, push or tag.

## 9. Active grant-indicator feasibility (evaluated, not built)

The consent store already holds everything an honest indicator needs: `scope`,
`provider`/`cloudModel`/`recipients`, `conversationId`, `projectId`, `expiresAt`, and the existing
`revokeCloudConsent()` plus `subscribeCloudConsent()`. It is **not** currently exposed as a
read-only view — `getCloudConsentDiagnostics()` deliberately returns only id/scope/projectId.

A small, honest indicator is feasible **without a new grant system or polling service**: one
read-only selector (`getActiveConversationGrant(conversationId, projectId)`) returning
provider/model/endpoint/project label + `expiresAt`, one render-only component using the existing
subscription, and the existing revoke function. A one-second tick while the indicator is mounted is
presentation only. It was **not implemented** in this increment.

## 10. Git versus installed production

Phase A is committed at `9944672` (tree `05f9ec1`). All Phase B source, tests, harness and
documentation changes are committed in ONE local commit,
`fix(atlas): ground current-state answers in authoritative records`. Nothing was pushed, tagged,
deployed, installed or bundled. Installed production remains v3.79.38-rc.1; the acceptance binary is
an unbundled executable run only against a disposable data root, removed after the run.
