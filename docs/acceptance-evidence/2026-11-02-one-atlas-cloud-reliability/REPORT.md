# ONE ATLAS — Cloud-first DeepSeek reliability and real-workflow acceptance

Date: 2026-11-02
Builder acceptance, **not** an independent review or certification.
Production data, conversations, settings, credentials and the archived installer were not modified.
No commit, push, tag or installer was created. All changes are uncommitted in the working tree.

---

## 1. Baseline and scope

- Branch: `feat/atlas-b2-project-intelligence`
- HEAD: `6bc537df96333af4e09674e7c6bf5ab4b20f812b`
- Tree: `5d5c57bdd111c7f445bd660c1182729ed4cdfdf4`
- Installed application: `3.79.38-rc.1`; SQLite schema **44**
- Reviewed prior evidence: `docs/acceptance-evidence/2026-11-02-one-atlas-cloud-agent/REPORT.md`
- Pre-existing dirty tracked documentation (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`, two docs,
  one release-candidate manifest) and all untracked acceptance artefacts were preserved untouched.

**Changed production files (8):**

| File | Change |
|---|---|
| `src/renderer/lib/atlasRuntime/taskRequestedFields.ts` | **new** pure reader: did the user explicitly name an owner / due date, with what literal value, and is it unambiguous? |
| `src/renderer/lib/atlasRuntime/turnAttribution.ts` | **new** effective route/model attribution (requested vs provider-reported, verified flag) |
| `src/renderer/lib/defaultCloudRoute.ts` | **new** intended default route + documented precedence (`explicit` vs `unconfigured-default`) |
| `src/renderer/lib/toolExecutor.ts` | `create_task` completeness gate: recover an unambiguous stated field, refuse an ambiguous/impossible one, name the owner in the confirmation |
| `src/renderer/lib/agentController.ts` | per-route attribution; assistant metadata and telemetry now carry the effective provider/model; actionable notice when cloud is selected but unconfigured |
| `src/renderer/lib/cloudProviderFactory.ts` | fallback wrapper reports the provider that actually answered; boot hydration resolves the intended unconfigured default; the header probe hydrates before probing |
| `src/renderer/lib/openRouterService.ts` | compiled default model is the pinned DeepSeek 1017 snapshot |
| `src/renderer/pages/Settings.tsx` + `src/renderer/store/useAiSettingsStore.ts` + `src-tauri/src/commands/settings.rs` + `src-tauri/src/database.rs` | cloud-first fresh-install defaults and Settings' initial model (production stored values are never rewritten) |

**Added tests / evidence:**

- `src/renderer/tests/taskRequestedFields.test.ts` (11), `taskRequestedFieldsPure.test.ts` (15)
- `src/renderer/tests/turnAttribution.test.ts` (9), `defaultCloudRoute.test.ts` (9)
- `src/renderer/tests/meetingExtractionRealModel.benchmark.test.ts` (live-only, one call)
- `scripts/benchmarks/meeting-extraction/{corpus,answer-key}.json` (frozen synthetic Icelandic corpus)
- `.e2e-tauri/one-atlas-cloud-agent-acceptance.mjs` (extended with fresh-default, attribution and artifact checks)
- this evidence directory

No schema migration, no new table, no second executor, no second task API and no second validation system.

---

## 2. Root cause — explicit task fields were dropped

**PROVEN path:** natural-language request → model prompt → `create_task` arguments → `toolExecutor`
provenance guard → approval/duplicate checks → `task:create` → persisted row → confirmation.

The model sometimes emitted `create_task` with only a title/project while the user had explicitly stated
an assignee and a due date. Two independent gaps allowed that to become a silent partial success:

1. **The provenance guard was one-directional.** `mutationProvenance.ts` stopped a model from
   *inventing* a value (an owner not in the user's message, a date the message did not contain). It had
   no concept of a value the user *did* state but the model *omitted*. Nothing compared the tool
   arguments against the user's own words in the other direction.
2. **The confirmation described only what was present.** It printed the due date and priority, never the
   assignee, so a row missing the owner still read as fully created.

The correction is app-side and deterministic, not a prompt request:

- `taskRequestedFields.ts` reads explicit owner labels (`ábyrgð`, `ábyrgðarmaður`, `eigandi`,
  `assignee`, `owner`, `úthlutaðu`, …) and due-date labels (`skiladagur`, `skilafrestur`, `frestur`,
  `deadline`, `due`) plus a real date expression. Prose that merely contains the word ("ábyrgð á
  brunavörnum") is not a request; a label with no readable/unambiguous value is a *problem*, not silence.
- The `create_task` handler (non-proposal branch only) then:
  - **recovers** an omitted owner from the single literal name the user wrote, or an omitted date from
    the single real calendar day in the message (`endOfLocalDay`, end-of-day like the register);
  - **overrides** a different model value with the user's own when the request is unambiguous;
  - **refuses before the write** with `metadata.notApplied` and names the field when the owner is
    ambiguous/unreadable or the date is impossible/ambiguous. The refusal ends with the
    `wasApplied()` contract sentence, so no confirmation can be composed on top of it.
- `isRealIsoCalendarDate` rejects `2026-02-31` instead of letting `new Date` roll it to 3 March.
- The success text now names the owner as well as the due date.
- The proposal-bound branch is untouched: a human-approved proposal applies exactly what was approved.
- No duplicate is possible in recovery: recovery happens before the duplicate check and before
  `task:create`; a repeat continuation is still blocked as `duplicate`.

**Verified:** the 11 executor cases (explicit fields persisted; omitted owner recovered; omitted date
recovered; different model date replaced; none-requested stays valid; ambiguous owner refused with no
write; impossible day refused with no write; repeated continuation creates one row; missing proposal
context refused with no write; model-supplied proposal field stripped; refusal reports no write) and 15
pure reader cases. The native isolated run wrote one row with `assignee = Anna Jónsdóttir`,
`dueDate = 2026-11-15` and a confirmation naming both; the durable operation log records the model's
own arguments carrying the same values.

---

## 3. Root cause — a cloud turn was labelled `qwen3.5:4b`

**PROVEN:** the `AgentResponse` metadata was constructed as `model: chatModel`, and `chatModel` is the
**configured local foreground model**, regardless of the route that actually answered. The legacy
`ai:telemetryAppend` call had the same shape. The AI-requests ledger and the consent audit were correct;
only the durable assistant entry lied.

The correction tracks one `TurnAttribution` for the turn:

- set immediately before each route starts producing output — cloud stream, local stream, both
  local-timeout/error cloud fallbacks, and the follow-up leg (which is where a write usually happens);
- updated with the provider's own reported model (`onProviderMetadata`), and with the provider that
  actually ran after an approved cloud→cloud fallback (the fallback wrapper now adds `provider`);
- stored as `model` (requested), `provider`, `route`, `reportedModel` (only when the provider stated it)
  and `modelIdentityVerified` (true only when a returned identity exists);
- used for assistant metadata **and** `ai:telemetryAppend`.

Historical entries are untouched. No schema change: the fields ride in the existing metadata JSON.
A cancelled turn is not persisted, so its placeholder metadata is not a durable claim.

**Verified (native, final isolated run, after a process restart):**

```json
{
  "model": "deepseek/deepseek-v4.1-flash-1017",
  "provider": "openrouter",
  "reportedModel": "deepseek/deepseek-v4.1-flash-1017",
  "route": "cloud",
  "modelIdentityVerified": true
}
```

All 14 AI-requests rows in that run are the pinned DeepSeek model (no Gemini, no Qwen, no non-target
request). The local row from earlier runs is `qwen3.5:4b` / `llamacpp`.

---

## 4. Default cloud-model resolution

**Documented precedence** (`defaultCloudRoute.ts`):

1. An **explicit stored selection always wins** — provider and model, unchanged. A user on DeepSeek
   Direct (`cloud_provider=deepseek`, `deepseek_model=deepseek-flash`) resolves as `explicit`.
2. `cloud_provider` is the explicit provider choice; it is never inferred from credential presence.
3. Only an OpenRouter selection with **no stored model** is `unconfigured-default`; it resolves to the
   pinned OpenRouter snapshot `deepseek/deepseek-v4.1-flash-1017`.
4. Gemini, DeepSeek Direct and custom endpoints keep their own models; DeepSeek Direct remains fully
   selectable.

Implementation:

- `AI_SETTINGS_DEFAULTS.aiProvider` and `cloudProvider` are `openrouter` for a fresh profile.
- Rust `default_settings().ai_provider` and the `settings` table's column default are `openrouter` for a
  fresh database. Existing rows are never rewritten (proven by the isolated seed: `ai_provider` /
  `cloud_provider` are `openrouter`; the production row remains DeepSeek Direct).
- `initCloudServicesFromDB` resolves an unconfigured OpenRouter selection to the pinned id **without
  writing settings**.
- The OpenRouter service's compiled default and Settings' initial model state are the same pinned id, so
  the header/Settings probes cannot reach an unrelated model before hydration. `runCloudModelTest`
  hydrates from saved settings first.
- If cloud is selected but no credential exists, the turn still falls back to local under the existing
  policy, but now prepends an **app-authored, actionable notice** saying the answer came from the local
  model and where to configure a key. No silent substitution to an unrelated model.
- Explicit Local (`aiProvider='ollama'`) remains local and unchanged.

**Verified:** 9 precedence/leaf tests; native fresh-DB `defaults` check (`openrouter/openrouter`);
Settings showed the pinned model and id; the pinned model survived the restart; the final run recorded
**zero non-target requests** (the earlier Gemini boot probe is gone).

---

## 5. Implementation details / reused components

Reused, not replaced: the ONE `toolExecutor`, `create_task` handler, duplicate check, mutation-authority
grant, proposal-bound path, `wasApplied()` contract, cloud consent gate, `getCloudServiceWithFallback`,
`routeTurn`, the bounded 3-iteration / 90-second follow-up loop, the AI-requests ledger, the P-10/P-11
extraction + approval infrastructure, and the existing assistant-message metadata JSON.

New code is confined to the three pure modules and small call-site changes. Total diff: 8 files,
+273/−24 production lines, plus tests and evidence.

---

## 6. Focused regression results

| Suite | Result |
|---|---|
| `taskRequestedFields.test.ts` (executor + mocked IPC) | **11/11** |
| `taskRequestedFieldsPure.test.ts` | **15/15** |
| `defaultCloudRoute.test.ts` | **9/9** |
| `turnAttribution.test.ts` | **9/9** |
| routing/consent/providers batch (`cloudConsent`, `cloudFallback`, `cloudProviders`, `atlasRuntime`, attribution, defaults) | **217/217** |
| P-10/P-11/task/claim batch (`meetingMinutesTaskExtraction`, `meetingTaskProposalReview`, `b3MeetingApply`, `updateTaskTargeting`, `registerTargeting`, `claimCheck`, `toolInvariant`) | **283/283** |
| header/probe batch (`aiStatusDotsLocal369`, providers, fallback) | **79/79** |
| `npx tsc --noEmit` | **0 errors** |
| Full parallel unit suite (run 2, idle machine) | **8,861 passed / 25 skipped / 2 timeouts**; both timed-out files (`markdownIntegrity`, `meetingMinutesRead`) pass individually (13 s and 13.5 s, first-test module load). The same class of load-time flakiness is recorded in the prior acceptance. |
| Full parallel unit suite (run 1, immediately after a 29-minute LTO build) | 8,839 passed; 24 load-related failures, all 7 files pass individually |

No test was changed to make a score pass. The live benchmark test is skipped unless
`ATLAS_MEETING_BENCH_LIVE=1`.

---

## 7. Real DeepSeek meeting-extraction benchmark

Frozen synthetic Icelandic corpus and answer key (SHA-256 recorded in the evidence JSON; the harness
asserts both files are byte-identical before and after the run):

- corpus `934694bb3544597b49da71a29cd876d9c1cf60e548d6c85eb4c92b5669b6a0f9`
- key `c303c2ad13f793bf1806086201eb781706f01dfdd9566ce365efceb8fcadea8b`

11 items: explicit new task; existing task referenced again; conditional action; negated instruction;
decision-not-a-task; ambiguous owner; explicit deadline; already-completed task; two actions in one item;
missing information; hedged intention. Expected: **7 tasks**, 5 non-tasks.

The real model (`deepseek-flash`, DeepSeek Direct) ran through the **production prompt**
(`buildMeetingTaskExtractionPrompt`), parser, field/date resolution and validation
(`extractMeetingTasks`), with only IPC persistence injected and the real cloud-consent gate driven as an
operator "Allow this request" click.

| Metric | Run 1 | Run 2 |
|---|---|---|
| Precision (actionable) | **100%** | **100%** |
| Recall | **85.7%** (6/7) | **71.4%** (5/7) |
| Owner accuracy | **100%** | **100%** |
| Date accuracy | **100%** | **100%** |
| Evidence accuracy (verbatim quote in the item) | **100%** | **100%** |
| Invented actions / decisions treated as actions | **0** | **0** |
| Duplicate proposals | 0 stored (parser refused a second same-candidate proposal) | 0 stored |
| Unauthorized task creation | **0** | **0** |
| Stored pending proposals | 6 | 5 |
| Token usage (provider-reported) | 1,212 prompt / 700 completion | 1,212 prompt (1,024 cached) / 625 completion |
| Cost | ~$0.00060 | ~$0.00041 |

Targets: precision ≥90 **PASS**, recall ≥70 **PASS**, owner/date ≥90 **PASS**, no invented verified
action **PASS**, no unauthorized write **PASS**, no duplicate write **PASS**, every stored proposal
matched its key **PASS**.

**Reported failures / near misses (not hidden):**

- **One proposal per candidate is a parser rule, and the prompt invites two.** On the two-action item the
  model correctly returned two proposals; the parser refused the second as `candidate_duplicate`
  (`parseMeetingTaskExtractionReply` de-duplicates by candidate; the service does the same). Recall is
  therefore capped at 6/7 for this corpus. This is a **pre-existing contract inconsistency**, reported,
  not changed in this pass (changing it would alter P-8a/P-11 identity and approval semantics).
- **An ambiguous owner is stored as a compound string.** For "Anna Jónsdóttir og Jón Jónsson" the model
  faithfully copied both names and the resolver accepted the literal phrase, so the pending proposal's
  assignee is the compound string rather than `needs_review`. Owner accuracy was scored only on
  single-owner items; this is a genuine P-10 representation gap.
- Run 2 missed the missing-information action ("Skoða þarf rakavandamál…") entirely; that is the
  recall variance (85.7% → 71.4%), not a precision failure.

---

## 8. Multi-step cloud-agent results (real DeepSeek 1017)

Final isolated native run, real OpenRouter pinned model, synthetic projects only, 49 assertions:

| Step | Result |
|---|---|
| Project overview / risk question | PASS — `list_risks`; correct risk, owner, project; no other-project data |
| Task listing + comparison | PASS — multiple tools; Icelandic synthesis of recorded facts |
| Meeting-minute retrieval | PASS — minutes read in the multi-tool turn |
| Cross-reference with existing tasks | PASS — answer compares tasks, risk, RFI, open loops |
| Correct task proposal | PASS — one `create_task`; title, project, owner and date correct |
| Explicit approval | PASS — every cloud leg asked consent; request-scoped grants bound to project + model |
| Exactly-once persistence | PASS — exactly one row; durable operation log + undo recipe; no duplicate |
| Artifact creation | PASS — "Framvinda steypu" with the requested sections, verified from `artifact_get` |
| Conversation restart | PASS — 8–9 durable message ids, unique; conversation recalled; model/provider persisted |
| Correct completion report | PASS — verified confirmation constructed from the applied write; one model claim was corrected app-side in earlier runs |

The 3-iteration / 90-second follow-up loop was not exhausted in any turn. The longest turn (artifact
creation) was 59–145 s in different runs; the wall clock is dominated by **provider generation**
(individual model calls 12–85 s), not by iteration exhaustion. No unbounded execution was introduced.

---

## 9. Provider-routing and consent matrix

| Case | Result |
|---|---|
| DeepSeek Direct (`deepseek-flash`) | **PASS live** — meeting benchmark, real provider usage returned |
| OpenRouter pinned `deepseek/deepseek-v4.1-flash-1017` | **PASS live** — 49/49 native, 14/14 requests target model |
| Explicit Gemini | **NOT VERIFIED live** — no Gemini credential in this environment; code path covered by unit tests |
| Another supported cloud model | **NOT VERIFIED live** — not configured |
| Explicit Local | **PARTIALLY VERIFIED** — app started llama-server and a real `qwen3.5:4b`/`llamacpp` request succeeded; no interactive local turn |
| No credentials | **PASS** — fresh isolated seed made no cloud request; unit fail-closed |
| Denied cloud consent | **PASS** — unit (`cloudConsent`), prior native consent suite |
| Expired / mismatched consent | **PASS** — unit |
| Provider timeout / rate limit / interrupted stream | **PASS** — unit (`cloudFallback` 21 cases) |
| Invalid tool arguments | **PASS** — focused executor cases; refusal creates nothing |
| App restart | **PASS** — native, metadata and selection persisted |

No unauthorized fallback, no unauthorized write, and no provider substitution without a consent grant
bound to the recipients were observed.

---

## 10. Actual model-attribution evidence

From the final isolated database, durable assistant metadata after a restart:

- 4 cloud turns carry `route: "cloud"`, `provider: "openrouter"`, `model:
  "deepseek/deepseek-v4.1-flash-1017"`, `reportedModel` the same, `modelIdentityVerified: true`.
- The task-write turn carries the same metadata plus the app-generated verified confirmation
  `✓ Task created — Steypa í kjallara 2`.
- `ai_telemetry` rows name the pinned model/provider (not the local model).
- An earlier run's local request is attributed `qwen3.5:4b` / `llamacpp`.
- `reportedModel` is recorded only when OpenRouter returned `data.model`; otherwise the entry says
  `model` (requested) with `modelIdentityVerified: false` — no invented snapshot identity.

---

## 11. Local Atlas preservation

- Explicit Local remains a separate route; `routeTurn` still honours `aiProvider === 'ollama'` even when
  cloud is configured, and the cloud notice is not shown for an explicit local choice.
- The app started llama-server and completed a real local request during the isolated run
  (`qwen3.5:4b`, provider `llamacpp`, 7.3 s, success); no external provider was called for that leg.
- Local routing, tool subsetting, conversation persistence and local attribution are otherwise unchanged.
- No Qwen inference redesign or capability expansion was attempted.

---

## 12. Latency and cost reconciliation

The prior report's totals (376,786 tokens / $0.03084 and 396,711 / $0.03312) are **cumulative estimated
`tokens_used` across every request leg of a run**, not unique content. Each follow-up re-sends the
growing prompt, and the Atlas directive is largely cacheable.

Final native run (14 requests, 6 conversational turns):

- streamed rows: 23,024 + 25,055 + 47,693 + 57,641 + 20,790 + 22,905 + 28,826 + 17,435 + 20,388 +
  27,307 = **291,064** estimated tokens; estimated cost **$0.02487**; plus probes ≈ **$0.025**.
- per-turn wall clock: A 35–40 s, B 88 s, C 16–24 s, D1 44–56 s, D2 23–48 s, E 59–145 s.
- provider call time dominates; tool execution adds seconds. No timeout/fallback occurred.

**Measured vs estimated:** DeepSeek Direct non-streaming calls returned real provider usage
(prompt/completion/cache tokens), which is what the meeting benchmark reports. OpenRouter **streamed**
calls do not include usage in the SSE frames the app requests, so `ai_model_performance.tokens_used`
and its `cost_usd` are **estimates** from text length; the pricing function applies the provider's
published rate to that estimate. The ledger is internally consistent but must not be presented as a
provider invoice. This is why a very large token total at a very low cost is arithmetically plausible
(cache-hit input is $0.003/M versus $0.15/M miss on DeepSeek Direct).

---

## 13. Native Windows acceptance

- Binary under test: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`,
  version `3.79.38-rc.1`, **28,318,108 bytes**, SHA-256
  `89BB62E679A56095B038E6EBA75E4C9BF23465D8083C27CFC25EDDA9A4296115`, built from the changed source at
  14:53:23 with `tauri build --no-bundle` (no installer).
- Isolated data root and WebView2 profile under `%TEMP%`; the production DB, profile and salt were not
  touched. Only the encrypted OpenRouter credential **ciphertext** and the salt were copied into the
  isolated root, as the prior acceptance did.
- **49/49 assertions, 0 failures.** Covers: fresh-install cloud-first defaults; provider/model identity;
  Settings pinned model; Test Model tool-calling; Icelandic risk question; multi-tool comparison;
  task write with owner + date + operation log + undo; project isolation; continuation across a project
  switch; process restart; durable attribution; artifact creation and read-back; ledger integrity.
- The final run recorded **zero non-target model requests**; all 14 rows are the pinned DeepSeek model.
- Evidence: `native-cloud-acceptance-final.json` (plus the two earlier runs for comparison).
- The harness needed three corrections to run against the current runtime (empty-root acceptance
  preflight is incompatible with the acceptance feature in a release profile; ordinary
  `GUNNARS_DATA_DIR` isolation on the release build is used instead; the artifact check now reads the
  durable tool record). These are test-harness changes, not product changes.

---

## 14. Remaining limitations

1. **P-10 parser admits one proposal per saved item.** A two-action item's second proposal is refused as
   `candidate_duplicate`, although the prompt asks for both. Recall is capped for such items. Pre-existing,
   reported, not changed (would alter P-8a/P-11 identity).
2. **Ambiguous owner is stored as a compound assignee** rather than `needs_review`; the register has one
   `assignee` field. Pre-existing representation gap.
3. **OpenRouter streamed token counts are estimates**, not provider-reported usage; only DeepSeek Direct
   non-streaming calls provided measured usage in this pass.
4. **Gemini, other cloud providers and an interactive explicit-local turn were NOT VERIFIED live** in this
   environment (no credentials / no interactive local session). Their code paths are unit-tested.
5. **The task-field recovery path was not triggered by a real omission in the final native run** — the
   model supplied the fields. The recovery and refusal paths are proven by the 11 executor cases and 15
   pure cases; the native run proves the fields reach the row and the confirmation.
6. **The full parallel unit suite has load-sensitive timeouts** (2 in the idle rerun, 24 immediately after
   the LTO build); every flagged file passes individually. No product failure was found.
7. **No full Rust test suite was run.** The changed Rust lines compiled in the release build, and the
   fresh-database SQL default is proven by the native `defaults` check (`openrouter/openrouter`).
8. The harness reads the production OpenRouter credential ciphertext (never the plaintext) to exercise
   the real provider; this is the established acceptance pattern and was limited to the isolated DB.
9. No installer was built or run; the accepted installer is untouched.
10. Meeting extraction was measured on 11 synthetic items; it is evidence for this bounded corpus, not a
    general precision/recall guarantee.
11. The completeness gate is driven by the **trusted user message** (`context.rawUserMessage`). A surface
    that supplies none keeps the previous behaviour (the provenance guard still prevents invented values,
    but cannot detect an omission). The interactive cloud chat and the follow-up loop supply it; this is
    the same trust boundary the existing provenance guard uses.

---

## 15. Final verdict

**`DEEPSEEK PRIMARY ATLAS ACCEPTED`**

The two demonstrated reliability defects are corrected and verified end to end on the changed native
build: explicitly requested task fields are recovered or the write is refused truthfully, and every
cloud turn is attributed to the model and provider that actually answered. The intended DeepSeek V4.1
Flash 1017 route is the fresh-install default, explicit user selections (including DeepSeek Direct and
Gemini) remain untouched, and local mode remains available and correctly attributed. The real-model
meeting benchmark meets all stated targets.

Two pre-existing P-10 extraction limitations are documented above (one proposal per item; compound
ambiguous owner) and do not fail the stated targets, but they are real quality gaps in that subsystem.

---

## 16. Closeout correction (2026-11-02, final documentation pass)

The verification matrix above records Gemini as NOT VERIFIED live because the isolated acceptance
database deliberately clears non-primary provider credentials. That is correct for the isolated
run, but the production `settings` row DOES hold a stored encrypted Gemini credential
(`gemini_api_key` non-empty; `cloud_provider=deepseek`). The credential was **not exercised**:
no authorised live Gemini run with an explicit cost ceiling was performed in this closeout. The
status remains **NOT VERIFIED live**; the accurate reason is "stored but not exercised", not "no
credential".

---

## 17. Correction (2026-11-02, P-10 multi-action pass) — supersedes limitation 1 above

The first limitation in section 14 (`P-10 parser admits one proposal per saved item`) has been
corrected in the development tree. `parseMeetingTaskExtractionReply` no longer de-duplicates by
candidate number; it rejects only an IDENTICAL entry (same candidate, quote AND title). The
extraction service admits one proposal per distinct canonical quote offset scoped to the saved item,
and refuses a reused quote (`evidence_reused`) or an identically titled repeat (`duplicate_action`)
rather than silently superseding or duplicating an action. Proposal identity, the P-8a keys, the
partial unique pending index, P-11 review and the P-9 exactly-once task link are unchanged; no
migration was needed.

The precision/recall figures in sections 3 and 7, and the stored-proposal counts, remain the
measurements of the PRE-correction build and are preserved. The frozen corpus answer key already
contains both actions for item 9 (`K9a`/`K9b`). A post-correction live rerun is recorded here as
`meeting-benchmark-multi-action-2026-11-02.json`: **DeepSeek Direct `deepseek-flash`** (not the
pinned OpenRouter 1017 snapshot) returned BOTH item-9 actions and both were stored, with 100 %
recall, precision, owner, date and evidence accuracy, 7 stored proposals, 0 task writes and 0
duplicates. That run's own `inventedActions` target reports **1** because the scorer counts a
HEDGED extra on non-task candidate 11 as invented even though the app stored nothing for it and
treats it as report-only; the scorer was deliberately not changed in this pass. Native WebView2
acceptance (48/48 partial, 51/51 both-approved) is recorded in
`docs/ATLAS_RUNTIME_CURRENT_STATE.md` section 28. Deterministic, SQLite, P-11 and Rust P-9 evidence
is recorded there too.
