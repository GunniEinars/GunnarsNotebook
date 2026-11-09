# ONE ATLAS — Notebook-to-project reconciliation

Status: **implemented in the development tree (2026-11-09), uncommitted, awaiting independent review
and native/live acceptance.** Installed production remains `3.79.41-rc.1`.

The owner request this serves:

> `Uppfærðu G9-Ölgerðin verkefnið með þeim nýju upplýsingum sem hafa verið uppfærðar með nýjum
> skjölum þar inni`

## Routing

`atlasRuntime/capability.ts` settles a PROJECT-WIDE reconciliation onto the EXISTING proposal
capability (`propose_canonical_records`), register `task`, with `reconciliation: true`. It fires only
when all of these hold:

- the turn is a WRITE (`intent.verb === 'write'`, `writeKind` update/unknown);
- it names the project/`verkefnið` AND a document noun (`skjöl`, `gögn`, `fundargerðir`, `notebook`,
  `documents`, …) AND a "new/updated" word;
- it names no specific row (`intent.references` empty) and asks for no new document (`createVerb`
  false) and has no open artifact.

A specific row update ("Uppfærðu verkþátt 5 …") stays a normal update; a document creation stays
`create_artifact`; a read-only question ("Hvað hefur verið uppfært …?") never routes here.

The route EXECUTES NOTHING. It records a proposal set; a later explicit approval applies it.

## What a reconciliation proposal contains

### New records — `items`

The existing create-proposal payloads (`create_task` arguments). Nothing is created until the user
accepts.

### Changes to EXISTING tasks — `updates`

Each update carries exactly the fields Stage 2 requires:

| Field | Source |
|---|---|
| Existing canonical record id | `resolveWriteTarget` against the project-scoped `task:list`; ambiguous/unknown → NO binding |
| Original value | read from the resolved row when the plan is prepared (`currentValues`) |
| Proposed new value | `changes`, restricted to `TASK_UPDATE_PROPOSAL_FIELDS` |
| Exact source + excerpt | `evidence[]` (`documentId`/`documentName` + verbatim `excerpt`) |
| Authority | `sourceClass` = `authoritative` / `conflicting` / `unverified`; default `unverified` |
| Requested fields only | any other key is refused |
| Review state | the proposal item (`proposed`/`selected`/`dismissed`/`applied`) |
| Verified apply | `update_task` → read-back → `verifyTaskUpdateApplied` per field |

The source is verified against the project's LINKED notebooks (`project_get_linked_knowledge_bases`
+ `knowledgebase:list_documents`). A cited document/asset that is not there is a review problem, not
evidence.

## Safety rules (all deterministic)

- **Done is not a document's to grant.** A proposed `status: done|archived` is refused with
  `A task may not be marked "done" from a document statement…`; completion needs a separate explicit
  instruction naming the task.
- **A status change needs `authoritative` evidence.** `unverified`/`conflicting` evidence cannot move
  a task's state.
- **Conflicting sources are shown, never chosen.**
- **An ambiguous owner is refused** (two contact records with the same name). An owner that matches
  no project contact is also REFUSED on an update (fail-closed): a document must not assign
  responsibility to an unverified person. A create plan may still suggest an owner, which the
  reviewer confirms when approving the plan.
- **Vocabulary is never coerced.** Status must resolve through `taskStatus.ts`; priority through
  `TASK_PRIORITIES`; an ISO date or an epoch passes; anything else is refused.
- **Dependencies** must be tasks in the same project and not the task itself.
- **Staleness:** the row's `updatedAt` is captured when the plan is prepared; a row edited before
  apply fails that item truthfully.
- **Scope:** every read and write is project-scoped; a task in another project is never bound.
- **Other registers:** this workflow updates TASKS only. An RFI/risk/etc. change is named in the
  answer with the register's own update tool as the required next step — the task path never
  pretends to cover it.

## Approval and apply

The apply turn is separate and explicit ("apply the changes", "create them", "Já"). The controller:

1. mints ONE coordinator grant for `apply_workflow_proposals` bound to the reviewed `setId` +
   `itemIds`;
2. mints one `operation: 'update'` single grant per selected, problem-free update, bound to the
   resolved task id and the reviewed field set (`proposalApplyAuthority.ts`);
3. the executor applies NEW records through the existing atomic `task_create_batch`;
4. applies each EXISTING update through the ONE `update_task` handler, with `rawUserMessage`
   removed so user-reviewed fields are not treated as model inference, then reads the row back and
   verifies every requested field;
5. reports created / updated / refused from what the database returned. A partial success is
   `notApplied: false` only when at least one change landed; a refusal never becomes a success.

An update with a review problem receives NO grant, so the executor refuses it even if a component
bug tried to run it.

## Reuse, not a second subsystem

No new executor, proposal store, approval system, ingestion path, schema or task-update handler was
added. The path is: existing proposal tool → existing workflow state → existing grants → existing
`update_task` / `task_create_batch` → existing `wasApplied()` and read-back.

## Live acceptance corrections (2026-11-09)

The first real DeepSeek Direct run produced a correct, source-grounded plan — an UPDATE for the
existing `Steypa í kjallara` task with `dueDate: 2026-12-15` and evidence from BOTH linked notebooks,
plus a genuinely new `Klára brunahólfun í kjallara` task — and still failed end-to-end for two
application reasons:

1. **A legitimate proposal turn was corrected as an "unattempted write".** `claimCheck.unattempted`
   fires when a write-shaped turn ran no write tool. A reconciliation turn correctly runs
   `propose_canonical_records` (a read that records a set); the generic correction replaced the plan
   with "you asked for a change but I only fetched information". `ClaimCheckInput.proposalRecorded`
   (from the tool result's `workflowReferent.setId`) now suppresses ONLY `unattempted`.
   `fabricated` and `announcedOnly` still fire — a completed-change claim with no applied write is
   still corrected.
2. **The natural Icelandic approval did not resolve as an apply.** "Já, framkvæmdu breytingarnar sem
   eru staðfestar." names the CHANGES, not "tillögur" or a pronoun, so `referencesProposalSet` was
   false and the turn fell through to the model, which re-read documents; its later
   `apply_workflow_proposals` attempt was correctly refused for lack of a grant. The continuity
   resolver now recognises an approval verb (`framkvæma`, `staðfesta`, `samþykkja`, apply, execute,
   approve, confirm) plus a change/proposal noun (`breytingar`, `tillögur`, `uppfærslur`, changes,
   updates, proposals). A specific "Breyttu verkþætti 5" remains a normal update.
3. **One turn, one proposal set.** A model that proposes twice in the same turn now replaces its
   same-turn set (the referent layer already did), so the user cannot face P1 and P3 as parallel
   plans.

## Known limitations

- Updates are supported for the TASK register only. Other registers are named, not silently handled.
- A re-extraction that cites a different quote for the same change is a different review item (the
  evidence is the identity); the reviewer decides.
- The review is approve/dismiss/revise through the existing continuity; there is no per-field inline
  editor.
- The proposal can be large; the review is bounded by `MAX_ITEMS_PER_SET` (20) and 10 updates.
- A document that says work is finished is still useful context; it is shown, never applied.
