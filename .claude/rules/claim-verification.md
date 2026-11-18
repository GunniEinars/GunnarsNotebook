---
paths:
  - "src/renderer/lib/atlasRuntime/claimCheck.ts"
  - "src/renderer/lib/atlasRuntime/claims.ts"
  - "src/renderer/lib/atlasRuntime/claimVerification.ts"
  - "src/renderer/lib/atlasRuntime/executionOutcome.ts"
  - "src/renderer/lib/atlasRuntime/quotedSpans.ts"
  - "src/renderer/lib/agentController.ts"
  - "src/renderer/lib/routedChat.ts"
  - "src/renderer/lib/rendererToolBridge.ts"
  - "src-tauri/src/renderer_bridge.rs"
---

# Claim verification and execution truth

Path-scoped rules. Claude Code loads this automatically for matching files; other agents: AGENTS.md lists this file, read it before changing this area. Split out of `atlas-runtime.md` on 2026-11-17. The incident history behind each rule is in docs/history/agent-instructions-2026-11-17/ (search the section title in the origin tag).

## Key files

| File | Purpose |
|---|---|
| `src/renderer/lib/atlasRuntime/claimCheck.ts` | Atlas must never SAY it changed something it did not change; owns the rule and the wording |
| `src/renderer/lib/atlasRuntime/claims.ts` | Claim detection: `CONCEPTS`, `CLAIM_ACCEPTANCE`, precision exclusions (`hasOfferOrQuestion`) |
| `src/renderer/lib/atlasRuntime/claimVerification.ts` | The ONE verifier: verdict → correction (`claimCorrection` / `correctionNotesFor`) |
| `src/renderer/lib/atlasRuntime/executionOutcome.ts` | Pure `ExecutionOutcome` normaliser |
| `src/renderer/lib/atlasRuntime/quotedSpans.ts` | Neutralises short quoted names before claim matching |

## Rules

### Claim checking
- `atlasRuntime/claimCheck.ts` judges the RESPONSE, not the command (Foundation invariant 24): `fabricated` and `announcedOnly` are evaluated on EVERY turn whatever the user's turn was classified as; only `unattempted` is limited to a confidently classified write turn. Applied-write evidence (this turn, earlier verified writes, the Activity ledger) is what clears a claim. (§ Atlas claimed to close an RFI it never touched; § 3.69.0 Phase 0A)
- Three verdicts, worst first, each with the bluntest wording winning: `fabricated` (asserts a completed change no evidence supports); `announcedOnly` ("I will now close ...": requires IMMEDIACY such as "now"/"núna", and a conditional such as "þegar þú staðfestir"/"once you confirm" vetoes it; waiting for confirmation is never punished); `unattempted` (write requested, no write tool attempted, answer claims nothing, e.g. a bare listing; restricted to a confidently classified `write` turn). `unattempted` guards the OUTCOME, not any one cause. A write that RAN and refused is excluded via `executedTools`, as is a reply already carrying the `wasApplied()` contract sentence. The correction is blunt, bilingual, says the register is untouched, and ends with the `wasApplied()` contract sentence so the action log, Telegram bridge and `executionLayer.isErrorContent` read it as not-applied. Guard: `claimCheck.test.ts`. (§ Atlas claimed to close an RFI it never touched; § The executor accepted a name)
- Match past tense and participles only (Icelandic -aði/-ði/-ti, participle -að/-t, e.g. "Búið að loka", "Lokið"); never infinitives (`loka`, `uppfæra`, `breyta`), which appear in advice and in the user's own request. A read tool does not excuse a missing write; only an applied WRITE clears the claim. The asymmetry leans toward firing. Guards: `claimParticipleTaxonomy.test.ts`, `claimWriteFamily.test.ts`, `claimBoundaryAdversarial.test.ts`, `documentWriteTurn.test.ts`. (§ Atlas claimed to close an RFI it never touched)
- Each Icelandic participle resolves to its OWN action family in `claims.ts` `CONCEPTS`, so "birt" or "eytt" is never cleared by an update (`CLAIM_ACCEPTANCE.published = ['publish']`, `deleted = ['delete']`); the tolerant mappings `skráð` → recorded and `tengt`/`fært` → update are deliberate. A correction must not lie: `mismatchedClaimNotice` omits the `wasApplied()` sentence when something really was changed. (§ 3.71.x model capability verification)
- Precision is tested as hard as detection: state descriptions (copula + participle, "RFI-031 er lokuð"), offers, questions and advice are NOT claims (`hasOfferOrQuestion`). Verified confirmations and refusals ARE replayed into model history; only `claim_correction` is excluded. (§ 3.69.0 Phase 0A / 0C)
- Quoted names are not claims: `detectChangeClaims` matches on the sentence with short single-line quoted spans neutralised (`neutraliseQuotedNames`, `quotedSpans.ts`), records the ORIGINAL sentence so a reference inside a quoted title still anchors the claim, and still catches a verb outside the quotes. (§ A quoted title is a name, not a claim)
- Evidence is recorded ONCE, with references (a reference-less record clears every claim of its family). `create_artifact` does not clear "Task created". The reference parser must not read "útgáfa 01" as `TGÁFA-001` (ASCII `\b`). "Yes. Revision 01 is ready." answering "was it published?" is an affirmation claim. (§ Claim evidence, write authority and history)
- App-generated text in a not-applied result must never contain a completed-change sentence: a proposal says what it WOULD do from the app's counts (`describeProposedEdit`) and ends with the `wasApplied()` contract sentence. (§ The large-edit preview was unreachable)
- ONE verifier: `atlasRuntime/claimVerification.ts` (`claimCorrection` / `correctionNotesFor`) owns the verdict-to-correction mapping and is called by `agentController`, `routedChat` and the renderer bridge; `claimCheck.ts` owns the rule and wording. Never copy a safety rule into a second place. `routedChat` runs `checkTurnClaim` at all three exits (cloud, local, fallback) and skips it only when the reply carries an action block Rust will execute, and handles all three verdicts. (§ Atlas claimed to close an RFI; § 3.79.16 Stage 4)
- The follow-up tool loop (PHASE 3) must reuse the turn's own `finalSystemPrompt` (catalogue as narrowed, including the write-kind constraint), never `buildAtlasAgentPrompt` (no catalogue). It must run on the model the turn was routed to (branch on `useCloud`; never a hardcoded `ollamaService.executeChatRequest`). Its silent exits (empty/unparseable follow-up, summary under six characters, exceptions) go to `appWarn`, not `console.warn`. Guard: `claimCheck.test.ts` asserts the loop carries `finalSystemPrompt` and branches on `useCloud`. (§ The follow-up loop was asked to act and given no tools; § The executor accepted a name)
- Compression summarises `historyForModel` only, so a `claim_correction` never returns inside `[Earlier conversation summary: ...]`. (§ Claim evidence, write authority and history)

### Execution truth and Telegram parity
- Invariant: NO VERIFIED APPLICATION RESULT = NO VERIFIED EXECUTION CLAIM, on every surface including Telegram. `executionOutcome.ts` (pure) is the app-owned normaliser `ExecutionOutcome { status, code, operation, target, actualEffects, verification, recovery }` with status vocabulary `success | refused | ambiguous | not_found | stale | conflict | partial | failed | unavailable | cancelled | unknown`; `unknown` is never success. `wasApplied()` stays the one success predicate and `outcomeFromToolResult` reads it. Add codes at the narrowest authoritative layer (`projectLifecycle.blockProjectMutation`, `projectAuthority` fail-closed, the `toolExecutor` sandbox/review-turn gates) as additive `metadata.outcomeCode`. `rendererToolBridge` attaches `metadata.outcome` beside the untouched `metadata.notApplied`. (§ 3.79.16 Atlas Runtime Stage 4)
- Telegram keeps the local backend for generation; only the VERDICT comes from the renderer: `renderer_bridge::verify_execution_claim` emits `atlas:claim-verify-request` with the model text plus the execution facts Rust holds (`metadata.notApplied`), and the ONE verifier returns the correction to append. The bridge may accept/correct/append; it never executes, retries or authorises. `chat_via_renderer` and `routedChat` stay dormant (do not route Telegram through them). (§ 3.79.16 Stage 4)
- No hidden retry: `recovery` is advice, never authority. A timeout, uncertain persistence, read-back failure or conflict surfaces a semantic result and never silently repeats a mutation; retry stays Stage-1 controlled and revalidated. Guards: `executionOutcome.test.ts`, `claimVerification.test.ts`, `telegramChatPath.test.ts`, `.e2e-tauri/atlas-stage4-failure-recovery.mjs`. Do not change Stage-1 `writeEnvelope`/`turnPolicy`/`writePredicate`, Stage-2 `targetResolution`/`turnContext`, Stage-3 `workflowContinuity`, or the `wasApplied()` predicate when touching the verifier. (§ 3.79.16 Stage 4)
