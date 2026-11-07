# ONE ATLAS post-upgrade stabilization (2026-11-06, completed 2026-11-07)

**Status:** development-tree correction and acceptance record. The installed application is the
accepted **3.79.40-rc.1** and was not rebuilt, reinstalled or modified by this work. Nothing here
is committed, pushed, tagged or deployed.

This record covers the post-installation findings on the verified branch:

1. Project Knowledge reported `document_count: 0` for every linked notebook — **fixed**.
2. The automatic cloud health probes were traced and checked against the ONE ATLAS privacy /
   consent contract — **verified content-free**.
3. The accepted installation's capability boundaries and the false DPAPI credential claim — **recorded
   truthfully**.
4. Cost estimates could not be saved to a Notebook — **root-caused and fixed** (§4a).

---

## 1. Verified source baseline

- Source tree: `C:\Users\goe\Build\GunnarsNotebook`.
- **Actual branch: `feat/atlas-b2-project-intelligence`**, HEAD `3c5a7ea`
  (`test(release): re-run batch acceptance on 3.79.40-rc.1`).
- **Relationship to the named branch:** `feature/atlas-pm-workflows` is **not** the current branch.
  Its tip is `543f314` (`docs: v3.79.12 release certification (commit 8560867)`) and it is an
  **ancestor** of the current branch (the merge base is exactly `543f314`). The implementation work
  lives on `feat/atlas-b2-project-intelligence`; the earlier stabilization record named the wrong
  branch and is corrected here.
- Declared version: **3.79.40-rc.1** (`package.json`, Cargo, Tauri config, lockfiles agree).
- Installed production: **3.79.40-rc.1**, SQLite **schema 45**, preserved. This work did not open,
  migrate, write or launch the installed application or its database.
- Pre-existing dirty files and both stashes were left untouched (see §8).

---

## 2. Project Knowledge document-count defect

### Root cause

`project_get_linked_knowledge_bases` in `src-tauri/src/commands/entities.rs` built every returned
`KnowledgeBase` with:

```rust
document_count: 0, // Will be calculated if needed, or join
```

The comment described the missing work; the hardcoded zero shipped. The Notebook page counts
documents differently (`knowledgebase_list`), so the Notebook showed documents while Project
Detail → Knowledge showed **0**.

### The authoritative source

There is **no** `knowledge_bases.document_count` column in the schema. The authoritative count is
the number of `knowledge_base_documents` rows for a notebook:

```sql
SELECT kb.id, kb.name, kb.description, kb.created_at, kb.updated_at, COUNT(kbd.id)
FROM knowledge_bases kb
JOIN project_knowledge_bases pkb ON kb.id = pkb.knowledge_base_id
LEFT JOIN knowledge_base_documents kbd ON kb.id = kbd.knowledge_base_id
WHERE pkb.project_id = ?1
GROUP BY kb.id
ORDER BY kb.updated_at DESC
```

This is the same projection `knowledgebase_list` already used. The project filter stays on
`project_knowledge_bases`, so a notebook linked only to another project is never returned, and a
shared notebook (linked to two projects) reports the same canonical count to both. A deleted
document is a deleted row, so it cannot be counted.

### Correction

Only `project_get_linked_knowledge_bases` changed: it selects the six canonical fields explicitly
(no `kb.*` positional assumption) and reads `COUNT(kbd.id)` into `document_count`. No table,
migration, parser, Notebook system or deletion semantics changed.

### Regression tests (Rust, real on-disk SQLite)

`commands::entities::project_linked_kb_document_count_tests` — **6/6**:

| Case | Assertion |
|---|---|
| populated linked notebook | reports 2 |
| empty linked notebook | reports 0 |
| unlinked notebook | never returned |
| cross-project isolation | A never sees B's notebook; B never sees A's; each count is its own |
| shared notebook linked to A and B | both report the same canonical 1 |
| document deleted | count drops to 1 |

**Non-vacuity:** the suite was added before the fix and **4 of 6 failed** against the hardcoded
zero (populated, isolation, shared, deleted). After the fix, 6/6 pass.

### Native UI proof

`.e2e-tauri/project-knowledge-count.mjs` drives the changed-source built binary, a disposable data
root and profile, and the real Project Detail → Knowledge tab. It seeds two projects, four
notebooks and five documents through IPC, asserts the IPC counts, then reads the rendered
`<h4>notebook</h4><p>N skjöl / N documents</p>` text:

- the populated linked notebook renders **2**;
- the empty linked notebook renders **0**;
- Alpha's Linked Libraries never lists Beta's or the unlinked notebook;
- navigating away and back re-derives the same count;
- Beta's own Knowledge tab renders **1** and never lists Alpha's notebook.

Evidence: `docs/acceptance-evidence/2026-11-06-post-upgrade-stabilization/project-knowledge-count-native.json`.

**Verdict: PROJECT KNOWLEDGE COUNTS FIXED.**

---

## 3. Cloud health-probe trace (`AiStatusDots`)

### What runs

`components/ai/AiStatusDots.tsx` mounts in the header. On a confirmed NORMAL startup it checks
local llama.cpp, Ollama and cloud health on mount and every 60 seconds. The cloud branch:

1. `cloudEnabled()` is false when `aiProvider === 'ollama'` → the cloud dot is **off** and no
   cloud request is made.
2. `getCloudService()` resolves the configured provider (or an isolated test-provider override).
3. If that provider is configured **and** `getProviderHealth(provider).state === 'unknown'`, it
   calls `runCloudModelTest()`.
4. `runCloudModelTest()` hydrates saved settings from the database and sends
   `svc.chat('Say OK', undefined, { maxTokens: 10 })`.
5. The result is written to provider-scoped `cloudHealth.ts`. A known `ok` or `unhealthy` verdict
   stops further probes.

### Answers to the audit questions

| Question | Finding |
|---|---|
| Which providers are contacted | Only the configured primary: `openrouter`, `gemini`, `deepseek`, or `openai-compatible`. The probe uses `getCloudService()`, not the fallback ladder. |
| Without an explicit cloud-chat consent decision? | Yes. The probe is a diagnostic and does not consult `cloudConsent`. It is not a content dispatch. |
| Only generic health-check content? | Yes. The request is one user message `"Say OK"`, `max_tokens: 10`, no system prompt, no tools, no images, no documents. |
| Can project/conversation/document/source content enter? | No. The call site passes only the literal `"Say OK"` and `maxTokens: 10`. The adapters add nothing when `systemPrompt`, `tools` and `images` are omitted. |
| How does it obtain credentials? | `initCloudServicesFromDB()` reads `settings:get` (Rust decrypts the stored provider key) and installs it on the in-memory adapter. The probe never logs, exports or persists the key. |
| Can background tests be disabled? | Explicit Local (`aiProvider='ollama'`) disables the cloud probe entirely. Acceptance mode and unresolved acceptance status suppress every probe. There is no separate health-probe toggle. Opening Settings also auto-runs one plain probe when a cloud provider is configured (operator-initiated view). |
| Can configuration changes trigger unrequested probes? | Yes. A different provider has `unknown` health, so the next 60-second tick probes it. A model change inside the same provider may not re-probe because health is provider-scoped. This is a content-free connectivity check, not content egress. |

### Privacy / consent finding

There is no reproduced content-egress defect:

- the payload is a constant;
- no conversation, project, register row, document, source excerpt or credential is included;
- the probe is provider-scoped and never uses the fallback chain;
- explicit Local sends nothing;
- the existing consent contract governs **user-content dispatch** and is unchanged.

The distinction is therefore:

- **Provider-connectivity check** — `"Say OK"`, 10 tokens, no user content, automatic, one verdict
  per provider.
- **AI chat/data-egress request** — user content, conversation history, documents or images; must
  pass `cloudConsent.ts`.

The classification is already recorded in `p1CloudEgressCoverage.test.ts` as `diagnostic`
("Provider health probe ('Say OK'); sends no project or document content").

### Regression tests

`src/renderer/tests/cloudHealthProbeBoundary.test.tsx` — **6/6**:

- the transport sends exactly one user message `"Say OK"`, no system prompt, tools or images;
- a control proves a real caller's system prompt and tools still pass through (the probe is not a
  blanket strip);
- the production probe call site is the exact content-free arguments and its function carries no
  project/conversation/document/system-prompt/tool/image parameter;
- the header probes only while provider health is `unknown`; a known `ok` or `unhealthy` verdict
  sends nothing.

**Verdict: CLOUD HEALTH PROBES VERIFIED SAFE** for the audited content-free diagnostic. This is
not a claim that every provider call in the app is consent-gated; feature and chat egress are
covered separately by `cloudConsent.ts` and `featureCloudConsent.ts`.

---

## 4. Post-upgrade capability boundaries

Installed ONE ATLAS is accepted for the executed upgrade and **read-only workflows**. The
following production-data paths are **unexercised** and must not be claimed as proven on
production (these are the owner's post-upgrade audit findings, recorded here rather than
re-derived by this work):

- **Production contains no recorded decision-marker notes.** The `Ákvörðun:` / `Decision:` note
  path, the briefing's recorded-decision section, the weekly report's decision section and the
  durable decision-provenance path were exercised on synthetic data only.
- **Production contains no artifacts.** Work Products, revisions, publications and the weekly
  report save path were exercised on synthetic data only.
- **The local `qwen3.5:4b` response took approximately 153 seconds** in the owner's run. This is a
  measured latency limitation of CPU inference on this machine, not evidence of a functional
  failure. It does not change the accepted installation or the cloud-first default.
- **The encryption salt is a PBKDF2 salt**, not a DPAPI-protected secret. The previous
  "DPAPI-protected material" claim was incorrect and is corrected in
  `docs/ATLAS_CAPABILITY_BASELINE_2026-10-25.md` §7.10 and clarified in
  `docs/BACKUP_RESTORE_RECOVERY.md` (encryption-salt row). No secret-handling system was added,
  and no key, salt or credential was read, copied, rotated or exported.

---

## 4a. Cost estimate → Notebook persistence (resolved 2026-11-07)

### Discovered path

The only production route is the Atlas tool `save_cost_estimate_to_notebook`
(`toolExecutor` → `tauriAdapter` → `cost_estimate_save_to_notebook` in
`src-tauri/src/commands/knowledge.rs`). There is no Save-to-Notebook UI control. The command reads
the `cost_estimates` row, resolves a `<project> - Cost Estimates` notebook, writes the readable
estimate document, and returns a message. Project Knowledge and the Notebook read the result through
`knowledgebase_list`, `knowledgebase_list_documents` and `project_get_linked_knowledge_bases`.

### Root cause (two independent defects)

1. **A non-existent column.** The command INSERTed
   `knowledge_bases (…, document_count, …)` and then ran
   `UPDATE knowledge_bases SET document_count = document_count + 1`. Schema 45 has **no**
   `knowledge_bases.document_count` column — the authoritative count is derived from
   `knowledge_base_documents`. A new project notebook therefore failed at the INSERT, before any
   document row existed.
2. **A deadlock on the existing-notebook path.** The command held the shared `database` mutex guard
   across `knowledgebase_add_document`, which opens its own connection through the same
   non-reentrant mutex. With a notebook already present, the save could never complete.
3. **A second wiring defect, found while proving the native path.** `toolExecutor` passed a bare
   string to `costEstimate:saveToNotebook`; the adapter turned that into `{ data: id }`, while the
   Rust command declares `cost_estimate_id` (JS `costEstimateId`). The shipped call was rejected
   before the handler ran:
   `invalid args 'costEstimateId' … missing required key costEstimateId`.

### Failing-before proof (direct, not inferred)

The new Rust test module was compiled against the **HEAD** command and the new-notebook case was run
on disposable schema-45 SQLite (process‑exit 101):

```text
test …cost_estimate_notebook_tests::a_new_project_notebook_is_created_linked_and_counted ... FAILED
panicked: save to notebook: "Failed to create knowledge base: table knowledge_bases has no column named document_count"
test result: FAILED. 0 passed; 1 failed
```

A permanent schema guard also executes the exact old INSERT and UPDATE and asserts both are
rejected. The native harness reproduces the shipped argument shape and records the missing-key
rejection (`legacy-data-arg-rejected`).

### Correction (reuse, not a new system)

Only the save command and its call site changed. It now:

- reads the estimate and project name in a **scoped borrow**, then releases the shared connection
  before any helper opens its own;
- resolves or creates the project-scoped notebook **and its project link in one
  `database::with_transaction`** (no `document_count`, no second notebook service);
- reuses the **canonical `knowledgebase_add_document`** writer, preserving content, `type:
  'cost_estimate'` and the estimate metadata (`cost_estimate_id`, `project_id`, `version`,
  `currency`, `grand_total`, timestamps);
- **reads the document back** before claiming success, with failure cleanup that removes only the
  row/notebook it created;
- **derives the count** on every read path — no counter is written, and no `document_count` column
  was added.

Ownership is scoped by the estimate's project. A same-named notebook linked to another project is
never reused; an unlinked same-name notebook is adopted (linked) rather than duplicated; a
project-less estimate uses one unlinked notebook.

### Native acceptance (`.e2e-tauri/cost-estimate-notebook.mjs`, 33/33)

On the final changed-source unbundled binary (28,699,644 bytes, SHA-256
`70E38B2955D8E06FE60A9BF8AF1866C9430EC6D8177D025E1AAA3E18A07BD59C`), disposable data root and
WebView2 profile, real commands and actual SQLite:

- the shipped `{ data: id }` shape is rejected; `costEstimateId` saves one linked notebook with
  `documentCount = 1`;
- a second save reuses the notebook and creates exactly one additional versioned document (2, never
  3);
- Project Knowledge renders **2 documents**; the Notebook lists both and the result panel shows the
  Cost Estimate header, `486500000.00` and the `Safnblað` sheet;
- a second project receives its own notebook with 1 document, while a same-named notebook linked to
  the first project remains **0 documents** (no cross-project write);
- an unknown estimate is refused (`Failed to find cost estimate`) and creates nothing;
- a process restart preserves the notebooks and documents;
- deleting one document through the real Sources control drops the canonical count to **1**, and
  Project Knowledge shows **1 document**; the deletion persists across a second restart.

Evidence: `docs/acceptance-evidence/2026-11-06-post-upgrade-stabilization/cost-estimate-notebook-native.json`.

**Verdict: COST ESTIMATE → NOTEBOOK PERSISTENCE FIXED.**

---

## 5. What this work did not change

- No new database table, parser, Notebook system, provider-routing architecture, agent, executor,
  scheduler or consent store.
- **No stored document-count column** was introduced; both the Project Knowledge count and the
  cost-estimate save continue to derive the count from `knowledge_base_documents`.
- No change to project isolation, document deletion/purge semantics, sharing, backups, schema or
  migrations.
- No API key, salt or credential operation.
- No installer rebuild, installation, production launch, production database/Settings write, push
  or tag.
- Installed production remains **3.79.40-rc.1**.

---

## 6. Verification summary

| Gate | Result |
|---|---|
| Project Knowledge Rust count tests (real on-disk SQLite) | **6/6 pass** after the fix; **4/6 failed before it** |
| Cost-estimate → Notebook Rust tests (real on-disk SQLite) | **10/10 pass**; the new-notebook case **failed against HEAD** with `no column named document_count` |
| Full Rust suite (`--skip export_bindings --test-threads=1`) | **822 passed / 0 failed / 13 ignored** (66 filtered) |
| Focused renderer suites (19 files) | **268 passed / 0 failed** |
| Full renderer suite | **9,422 passed / 1 pre-existing failure / 25 skipped** (579 files) |
| The one renderer failure | `markdownIntegrity`: `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md:122:52 U+000C` — pre-existing historical evidence, deliberately preserved, unrelated |
| `tsc --noEmit` | **0 errors** |
| Changed-file ESLint | **0 errors** (566 standing `no-explicit-any` warnings across the touched files) |
| `lint:ps1` | **19 clean** |
| Native cost-estimate persistence acceptance | **33/33** — `.e2e-tauri/cost-estimate-notebook.mjs`; evidence JSON above |
| Native Project Knowledge UI acceptance | **12/12** — `.e2e-tauri/project-knowledge-count.mjs`; evidence JSON above |
| Native smoke on the final binary | **PASS** (`npm run test:e2e:tauri`) |

Final changed-source unbundled binary: 28,699,644 bytes, SHA-256
`70E38B2955D8E06FE60A9BF8AF1866C9430EC6D8177D025E1AAA3E18A07BD59C`. The installed
`C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe` remains 28,693,836 bytes,
FileVersion 3.79.40-rc.1, last written before this work. No installer was built by this increment
(`tauri build --no-bundle`; no bundle/installer output was produced).

---

## 7. Worktree preservation

- Both Git stashes (`gn3796-prior-session-diagnostics`, `Teleport auto-stash`) are untouched.
- Pre-existing modified/untracked files (acceptance evidence, release archives, documentation
  from other increments) were not reverted, reformatted or staged.
- The focused corrections and their evidence are committed locally as one commit; the exact HEAD
  and tree are recorded in the final report.

---

## 8. Remaining owner-impactful limitations

1. Production still has no decision-marker notes or artifacts; those exact production-data paths
   are unexercised.
2. Local `qwen3.5:4b` latency (~153 s) is a real limitation for interactive local use.
3. The health probe is content-free but still contacts the configured provider automatically when
   a verdict is unknown; explicit Local is the only global opt-out.
4. A same-provider model change may not re-probe because health is provider-scoped; this affects
   status-dot freshness, not privacy.
5. **Cost-estimate saves are versioned snapshots.** There is no dedupe by contract: each successful
   save creates one document named `<title> (v<version>)`. A retry after a *successful* save would
   create a second snapshot; the command reports success truthfully, so a retry is not induced by a
   false failure.
6. **Cost-estimate documents are keyword-retrievable, not semantically indexed.** They are stored
   as `type: 'cost_estimate'` in `knowledge_base_documents` (the existing contract) and are found by
   `knowledgebase_query`'s text branch. They are not `document` assets in the schema-45
   chunk/embedding pipeline; adding that would be a separate integration, not part of this repair.
7. The verified cost-estimate count/provenance paths ran on synthetic data; production contains no
   cost-estimate notebook to observe.

---

## 9. Verdicts

- **PROJECT KNOWLEDGE COUNTS FIXED**
- **CLOUD HEALTH PROBES VERIFIED SAFE**
- **COST ESTIMATE → NOTEBOOK PERSISTENCE FIXED**
- **POST-UPGRADE STABILIZATION CLOSED**
