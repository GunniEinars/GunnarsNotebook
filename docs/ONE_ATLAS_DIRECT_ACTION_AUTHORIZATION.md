# ONE ATLAS — direct-action authorization (Stage B, implemented 2026-11-09)

**Status: IMPLEMENTED in the development tree, left UNCOMMITTED for final review.** The authority
model itself is unchanged: one identity, one chat-authority resolver, one bounded single-use grant,
one executor, one approval system. This stage closes the one gap that made the operator repeat an
explicit instruction: an ordinary internal update earned a grant only when it settled a canonical
`status`.

---

## 1. The flow (unchanged)

```
operator's typed message
  → instruction/content boundary            (jarvis/instructionBoundary.ts)
  → ONE write gate                          (atlasRuntime/instructionWriteGate.ts)
  → turn classification                     (atlasRuntime/intent.ts, capability.ts)
  → app-resolved targets                    (entityPreflight.ts, targetResolution.ts)
  → bounded mutation grants                 (atlasRuntime/chatAuthority.ts)
       + settled ordinary fields            (atlasRuntime/directActionAuthority.ts)  ← new
  → write envelope                          (atlasRuntime/writeEnvelope.ts)
  → the ONE executor                        (lib/toolExecutor.ts)
      ├─ sandbox / turn policy
      ├─ project lifecycle                  (projectAuthority.ts)
      ├─ human approval for high-impact     (humanApproval.ts)
      ├─ the handler's own validation
      └─ read-back
  → wasApplied()                            (lib/toolOutcome.ts)
  → claim check                             (atlasRuntime/claimCheck.ts)
```

Grants are still minted only from the **trusted instruction half** the surface supplied
(`authorityMessage`), after `instructionWriteGate` says writes are allowed. Document text, retrieved
evidence, imported email and model output are never an authority source.

## 2. What now executes without a second approval

For a single, app-resolved target in the authorised project, an explicitly settled ordinary field
earns the SAME bounded single-use grant the chat authority already issued for `status`:

| Register | Ordinary fields a clause can settle |
|---|---|
| task | `status`, `dueDate`, `assignee`, `priority` |
| RFI | `status`, `responseDue` |
| risk | `status`, `dueDate` |
| deliverable | `status`, `dueDate` |

Plus the existing ordinary creates: `create_task` (single), `create_tasks` (a concrete named batch),
`create_project`, and the register `create_*` grants. A due-date example:

> „Breyttu skiladegi verkþáttarins "Steypa í kjallara" í 15. desember."

resolves the one task the app already matched, binds `dueDate` to the one day the user wrote, and
runs `update_task` through the executor. A different field, a different date, a different task, a
frozen project or a replay is refused by the existing gate.

The settled-field resolver is deliberately narrow:

- a deadline LABEL with no readable day, an ambiguous/imprecise date, an unparseable owner or an
  unknown priority produces **no grant** (the turn asks a focused question instead of writing a
  partial change);
- a quoted title cannot supply a date/owner/priority (quoted spans are blanked);
- a field in another sentence is not bound (the clause is widened only through an ordinal period,
  never across a real sentence end);
- a pasted document is excluded by the instruction boundary, so a write verb inside it cannot
  authorise anything.

## 3. What still requires clarification, review or approval

Unchanged, and deliberately not reachable from the new resolver:

- conflicting dates/requirements, ambiguous target rows or responsibility;
- unsupported interpretations of technical documents;
- deletion, folder writes, publication and any irreversible/high-impact operation
  (`humanApproval.ts` / `APPROVAL_REQUIRED_TOOLS`);
- external communication (Telegram) and formal publication;
- cross-project changes outside the authorised project;
- any provider request (the separate `cloudConsent` grant is never implied by a write grant).

Document-derived reconciliation remains a REVIEWED proposal set: retrieval is relevance-ranked and
the change is the model's reading of a source, so the plan is approved before it is applied. A
negative instruction („Farðu bara yfir skjölin", „Sýndu mér tillögur fyrst", „Ekki breyta neinu",
"Do not execute the changes") yields zero grants and zero writes, including after a tool
continuation; a denial is not stored as scope a later "yes" could inherit.

## 4. Audit, idempotency and truthful confirmation

The handler still writes only through `toolExecutor`, reads back every changed row, logs the
operation with an undo recipe, refuses a no-op (`updateDiff.ts`), refuses a replay of the used
grant, and refuses a different project. The app-generated verified confirmation (not model prose)
reports what actually landed; a failure or refusal says **“Nothing was changed.”**

## 5. Evidence

- `src/renderer/tests/directActionAuthority.test.ts` — 21 cases: the settled fields, the executor
  (real classifier, preflight, gate and executor; only IPC mocked), sibling-field/value/target
  refusal, explicit project creation, all five negative-instruction shapes, ambiguous/imprecise
  dates, and pasted-content injection.
- Existing authority suites re-run unchanged: 424 cases across chat/task/mission/project authority,
  provenance, write-basis, continuity, sandbox and tool invariants.
- Full renderer suite: **9,608 passed / 25 skipped**, with the one pre-existing
  `markdownIntegrity` U+000C failure in a 2026-11-04 evidence file (not touched by this increment).
- Live DeepSeek Direct acceptance (`docs/acceptance-evidence/2026-11-09-meeting-source-live/`):
  **35/35**. The explicit due-date update and explicit task create executed with durable read-back
  and an `ai_operations_log` row, with no second approval; the negation and pasted-injection turns
  wrote nothing; a repeated update after a process restart changed nothing. The reconciliation
  workflow remained a reviewed proposal (34/34 application checks in
  `docs/acceptance-evidence/2026-11-09-notebook-reconciliation/`), which is the deliberate
  document-derived boundary in §3.

## 6. Explicitly out of scope

No model-supplied authority, no blanket “approve all writes”, no change to destructive /
publication / external-communication / cloud-consent policy, no new agent, executor, router,
permission store or schema. Batch token updates (`update_tasks`) from an unlisted set are not
authorised by chat; the reviewed proposal path remains the only bulk-write route.
