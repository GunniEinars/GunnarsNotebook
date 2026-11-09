# ONE ATLAS — product consolidation implementation map

Status: **DESIGN MAP (2026-11-09).** Grounded in the code that exists; it proposes reuse and the
smallest real changes. It does **not** authorise a navigation redesign, removal of pages, or a new
approval system. The correction increment implemented only the Notebook-to-project reconciliation
(see `ONE_ATLAS_NOTEBOOK_TO_PROJECT_RECONCILIATION.md`).

## Requirement → existing owner → what genuinely changes

### 1. One Atlas (Notebook Chat is not a competing assistant)

**Already true at the runtime boundary.** Both chat surfaces call the ONE controller:

| Surface | Entry |
|---|---|
| Global Atlas | `components/ai/ChatInterface.tsx` → `agentController.processMessageStream` |
| Notebook Atlas | `components/notebook/EnhancedChatPanel.tsx` → `agentController.processMessageStream` |

They share `classifyTurn`, `routeCapability`, the write envelope, grants, `toolExecutor`, claims,
and the durable conversation store (`conversationIdentity.ts`). There is no second executor.

**What genuinely needs to change (next increment):**
- A user-facing **capability parity check**: a Notebook turn must be able to do everything a Global
  turn can for its project (registers, work products, reconciliation), and must not fall back to a
  surface-only prompt. The Notebook surface passes a composed prompt; the AUTHORITY message is
  already separated (`turnAuthorityInput.ts`). Verify every new capability is advertised on both.
- Conversation identity: Notebook uses `EnhancedChatPanel`'s own conversation id; it must keep
  using `conversationStorageId` (project-scoped) so a project conversation never merges with the
  portfolio. Already enforced; add a UI regression when the surface changes.
- **Do not** create a notebook-specific system prompt or tool catalogue. Add tools/instructions to
  `toolSchemas.ts` / `directives/` only.

### 2. One document ingestion path (upload once, reuse everywhere)

**Existing owner:** `knowledgebase_add_document` → `ingest_worker` → `assets` +
`source_assets/<assetId>/<sha>` → chunks/embeddings. The Notebook is the document truth.

**Gap:** Meeting Minutes copies a file (`attach_meeting_minutes` → `attachFileToRecord`) and Calendar
has no document link. See `ONE_ATLAS_NOTEBOOK_MEETING_MINUTES_LINKAGE.md` for the exact trace and the
minimal reference-based integration (`sourceDocumentId`/`assetId` in `meeting_minutes.data.files[]`,
no second copy).

**What genuinely changes:** one optional reference field in the existing meeting-minutes JSON and one
input to two existing handlers. No new ingestion path, no new table.

### 3. Multiple Notebook folders, discovered without user selection

**Existing owner:** `project_knowledge_bases` (link table) + `project_get_linked_knowledge_bases`
(authoritative count/filter) + `search_knowledge_base` (fan-out over every linked KB when given a
`projectId`).

**What was missing and is now fixed:** `list_knowledge_bases` had no project form and was classified
as a portfolio read, so a project-scoped cloud turn was refused. It now has a project-scoped form
(Rust link-table read) and `PROJECT_READ` classification; the egress gate binds the authorized
project.

**What genuinely changes (next):**
- The reconciliation prompt already tells Atlas to read all project-linked notebooks. The model must
  call `list_knowledge_bases` with the project and `search_knowledge_base` with `projectId`; the
  follow-up loop must not narrow those away on a reconciliation turn.
- Do not add a folder picker: the link table is the authorization and discovery boundary.

### 4. Less approval friction for ordinary internal project changes

**Existing owners:** `mutationAuthority.ts` (one-shot grants), `chatAuthority.ts` (resolver),
`writeEnvelope.ts` (user-intent envelope), `humanApproval.ts` (destructive/externally consequential).

**What genuinely changes (next increment, design only):**
- A clear operator instruction that names an ordinary internal change and its target should mint the
  bounded grant(s) directly, without a second confirmation prompt. The existing
  `resolveChatMutationAuthority` + `buildProposalApplyGrants` already do this for tasks; extend the
  same resolver to the remaining registers **only where the handler already has resolution and
  read-back**.
- Keep every existing boundary: project isolation, Frozen/Closed lifecycle, non-operator instruction
  boundaries (`turnAuthorityInput.ts`), destructive/human-approval gates, claim verification.
- Do **not** replace `ApprovalCard`/`humanApproval`; do not add a blanket "autonomous" mode.

### 5. Actual task completion (carry out, verify, report)

**Existing owners:** `propose_canonical_records` (reviewable plan), `apply_workflow_proposals`
(bounded apply), `task_create_batch` (atomic new tasks), `update_task` (existing rows),
`updateDiff.ts` (no-op refusal), `wasApplied()` (truth), read-back in both apply paths.

**This increment closed the missing half:** a reconciliation can now propose changes to EXISTING
tasks in the same set, with the canonical row, original value, proposed value, source document +
verbatim excerpt, source class, staleness stamp, a bounded single-record grant and a persisted
read-back verification. Applying is a separate explicit turn; nothing is written from the proposal.

**What genuinely changes (next):** the same update-proposal shape for other registers **only if**
their existing `update_*` handler has strict resolution, a field whitelist and read-back. Otherwise
the correct answer remains "use the register's own update tool", which this workflow now says
explicitly.

## Components that must NOT be duplicated

- `toolExecutor` (ONE executor).
- `mutationAuthority` / `chatAuthority` / `writeEnvelope` (ONE authority).
- `humanApproval` + `ApprovalCard` (ONE high-impact gate).
- `ingest_worker` + `assets` + `source_assets` (ONE ingestion).
- `trace`/Activity (`agent_action_log`, `atlas_activity`) for audit.
- `dateFormat.ts` / `currencyFormat.ts` for all rendering.
- `atlasPrompt.ts` + `directives/` for every prompt.

## Suggested order for the consolidation increment

1. Meeting Minutes document reference (small, high user value, no schema).
2. Notebook Chat capability parity + one shared conversation identity regression.
3. Register-wide reconciliation updates, one register at a time, only with handler read-back.
4. Approval-friction tuning in the resolver (not in the UI), with the existing gates intact.
