# ATLAS 3.76.0 — CLAIM VERIFICATION & EXECUTION TRUTH BOUNDARY
## Acceptance contract (frozen before production changes)

> Frozen baseline: **3.75.1**, commit `fe1bee8a6f3592afa378da5804d56aea6bfab9f7`,
> branch `feature/atlas-pm-workflows`. This contract was written first, per the phase
> specification, and nothing in `src/` changed until it existed.

---

## 1. Problem statement

The claim checker (`src/renderer/lib/atlasRuntime/claimCheck.ts`) currently inspects the
**composed final response** as one string. That string mixes authors:

- model-authored prose;
- application-authored tool-result receipts (`buildNaturalConfirmation`, `editOps`
  summaries, attachment headers, refusals);
- app-authored execution-state lines (`✓ Analysis complete`, error/empty notices).

Consequences reproduced on 3.75.1 (see §7 for the measured baseline):

- `editOps.ts` summarises a **successful** artifact edit as
  `"Added 1 block(s) (paragraph)."` — "Added" is a CREATE-family claim, `edit_artifact`
  is an UPDATE-family write, so the app's own receipt makes the guard report a
  fabrication on a genuinely successful edit.
- Phase 4's attachment read receipt reads `"… from X, <date>"` after the 3.75.1
  wording fix; before that fix `"sent by X on <date>"` was read as a SEND claim made
  **by Atlas**. The wording was patched; the ownership defect was not.
- Any future receipt wording ("Inserted", "Saved revision", "Deleted 1 item") is
  one string edit away from a new false correction.

The architectural rule this phase enforces:

```
MODEL-AUTHORED PROSE  →  claim extraction  →  structured execution evidence
APP-AUTHORED TEXT     →  never claim text; it IS evidence/status
SOURCE / ATTACHMENT   →  data, never a claim
USER TEXT             →  instruction, never a claim
```

**Primary invariant.** Claim verification examines model-authored text only. It never
classifies trusted application-authored execution text as a model claim.

**Secondary invariant.** Execution truth stays deterministic: whether something was
created / updated / deleted / published / sent / read / applied continues to come from
structured application state (`wasApplied()`-derived records, tool result metadata),
never from prose and never from the model.

**Third invariant.** The fix is provenance/ownership, **not a word list**. No rule may
suppress a claim because its verb ("Added", "Updated", …) appeared near a tool result.

---

## 2. Vocabulary — the four text authors

| Kind | Definition in this codebase | Examples |
|---|---|---|
| **MODEL-AUTHORED** | Text a model produced and the turn displayed or stored: the streamed preamble before an action block, follow-up summaries. | "I have updated the execution plan." |
| **TRUSTED APP-AUTHORED** | Text the application composed from its own execution results and status: confirmations, refusals, receipts, status lines. Deterministic, but **not infallible** — structured result fields outrank prose (§9). | `Added 1 block(s) (paragraph).`, `Nothing was changed.`, `✓ Analysis complete — results shown in results panel.` |
| **UNTRUSTED SOURCE DATA** | Attachment/document/mail content. Phase 3C owns its serialization boundary; this phase must not duplicate that logic. | a PDF line reading "RFI-031 is closed" |
| **USER-AUTHORED** | The user's request. Instruction/context, never an execution assertion. | "Update the execution plan." |

## 3. Claim-authoring sources and ownership contract

`checkTurnClaim` consumes:

```ts
interface ClaimCheckInput {
  intent: TurnIntent;
  /** MODEL-AUTHORED ONLY. The only text scanned for claims. */
  modelText: string;
  /** TRUSTED APP-AUTHORED text composed into the visible response.
   *  Never scanned for claims; consulted only for the wasApplied() contract
   *  sentence ("Nothing was changed.") so a refusal is not told twice. */
  trustedText?: string;
  appliedTools: string[];
  executedTools?: string[];
  conversationWrites?: AppliedWriteRecord[];
  ledgerWrites?: AppliedWriteRecord[];
  appliedWrites?: AppliedWriteRecord[];
  /** Attachment reads executed this turn, with their extraction status. */
  attachmentReads?: AttachmentReadRecord[];   // NEW — structured extraction evidence
  userMessage?: string;
}
```

- The field is **named `modelText`, not `responseText`**: the old name invited exactly
  the misuse this phase removes. Every call site was updated; no compatibility alias
  is left in place.
- `trustedText` is explicitly a **separate field**, not a substring range and not a
  marker convention. No `[tool]` scanning, no `modelTextLength` slicing.
- Ownership metadata is **transient** — it exists only during response construction.
  The stored chat message remains one string (no new persistence).

## 4. Response composition order (verified against the repository, 3.75.1)

`AgentController.processMessageStream` (chat surface):

1. Model streams. Visible chunks are yielded through `streamChunk` (action fences and
   raw-JSON tool calls suppressed). `fullContent` accumulates the raw output.
2. `parseToolCalls` / native-call decoding → for each call:
   `toolExecutor.execute` → `{ content, metadata }` → `wasApplied()` →
   `recordAppliedOutcome` (appliedTools / appliedWrites / verifiedConfirmations) and
   `buildNaturalConfirmation` (**app-authored receipt, embedding the tool result**).
3. On tool turns: `fullContent = confirmText` — the model preamble is **dropped from
   the stored content** but was already displayed live. Follow-up loop (≤3 iterations,
   90 s budget) appends model follow-up summaries and further app receipts.
4. Claim check runs once on the composed `fullContent` (the defect).
5. Corrections are appended and yielded; `metadata.claimCorrection` +
   `answerWithoutCorrection` are persisted as a **separate `claim_correction` history
   entry**, never replayed to a later model (`historySemantics.ts`).

For 3.76.0 the turn tracks two explicit segment lists during composition:

- **model segments**: displayed preamble (`extractPrefixBeforeFirstAction` of the raw
  content) and every follow-up summary;
- **app segments**: every confirmation/receipt, parse-failure notice, and
  app-authored status replacement.

`modelText = modelSegments.join('\n\n')`, `trustedText = appSegments.join('\n\n')`.
No reordering of the response system; the stored message is unchanged.

`routedChat.ts` (Telegram / ZeroClaw) and the capability runner pass model text only —
their reply text is model-authored unless it carries an action block (which the claim
check skips because Rust will execute it).

## 5. Structured execution evidence (what verifies what)

| Claim family | Accepted structured evidence | Source |
|---|---|---|
| create | `create_*`, `add_*`, `log_*`, `save_*`, `import_*`, `scaffold_*`, `refine_*`, `analyze_and_create_tasks` applied | `appliedWrites` / `appliedTools` (wasApplied) |
| update | any other write prefix applied (incl. `edit_artifact`) | same |
| delete | `delete_*`, `folder_delete` applied | same |
| publish | `publish_*` applied — a save/generate does NOT count | same |
| generate | `generate_*`, `render_*` (accepted by `generated`/`saved`) | same |
| send | `send_*` applied (e.g. `send_telegram_message`) | same |
| link / schedule / sync | the matching verb prefix applied | same |
| **read (attachment)** | **executed `read_attachment` metadata** `attachmentRead.status`: `complete` supports any read claim; `partial` supports a plain read claim but NOT a completeness claim; anything else (`failed|refused|unsupported|protected|text_unavailable|not_found|ambiguous`) supports none | `executedToolCalls[].resultMetadata.attachmentRead` (structured) — never prose |

- A **claim is cleared only by evidence of an accepted family**; a reference the
  sentence names must agree with the written row's references (unchanged, 3.69.0).
- **A passing claim check grants no authority and re-runs nothing.** It is
  observational/corrective; `toolExecutor`, the write envelope, lifecycle gates and
  target resolution are untouched.
- **A failed claim check never rolls back.** A correct edit stays applied; only the
  prose is corrected.

## 6. Claim families in scope

Existing, unchanged: `created, updated, changed, moved, saved, recorded, logged,
closed, reopened, completed, approved, applied, synced, published, generated, sent,
linked, scheduled, deleted, removed, restored`.

**Added: `read`** — attachment-read claims only:
- detected when a sentence names an attachment (`viðheng*`, `fylgiskjal*`,
  `meðfylgjandi`, "the attachment", "the attached <file|document|pdf>", "the PDF") with
  a past/perfect read verb (`las`, `hef lesið`, `I read`, `I've read`, `I reviewed`,
  `went through`) — never present tense, never an imperative;
- a **completeness** flag is set by `entire|whole|complete|in full|allt|alla|allan|í
  heild|heildina` in the same sentence;
- verified against `attachmentReads` (§5). Partial extraction must not support
  "I reviewed the entire PDF"; a failed/text-unavailable extraction supports no read
  claim. A hedged admission ("I could only extract part of the PDF") contains no
  completeness term and is not corrected.

Deliberately **not** added: import-as-source (no tool exists — Part 53: no evidence,
no family), canonical-state assertions ("RFI-031 is answered" is a state description
owned by grounding, not an execution claim), general attribution parsing
("the email says …" — a recorded limitation, §11).

## 7. Failure / correction behaviour

- `fabricated` (asserted completed change, no evidence), `announcedOnly` (imminent,
  never performed), `unattempted` (write request, no write attempted) — unchanged.
- `wroteSomethingElse` (a different write applied) — unchanged; the mismatch notice
  still must not say "nothing was changed" when something was.
- **NEW `readMismatch?: 'partial' | 'unread'`** — set only when the unsupported claim
  was a read claim. The correction is about the read and must not deny a successful
  read, must not say "no tool ran" when a read ran, and must not say "nothing was
  changed" when an unrelated write applied in the same turn. The read notices
  (`readStatusNotice`) carry neither sentence. Cloud escalation is not triggered by a
  read mismatch.
- Corrections never recursively re-enter the check (single pass, before append;
  `claim_correction` entries are excluded from model history).
- **Words are invariant**: changing a trusted receipt from "Added 1 block(s)" to
  "Inserted 1 block(s)" to "Saved revision" does not change the model-claim outcome,
  because the receipt is not claim text.

## 8. Artifact create/edit claims

- `create_artifact` → create family; `edit_artifact` → update family (default prefix).
- A successful edit + truthful model prose ⇒ **no correction**, whatever the app
  receipt says.
- Stale revision refused / validation refused / frozen project ⇒ the write did not
  apply; a model saying "I updated it" is corrected (Phase 1 guarantees intact).
- Published-immutability refusal ⇒ same: no applied write, correction stands.

## 9. Canonical register / send / publish / delete claims

Unchanged from 3.69.0–3.75.1: family + object class + row reference scoping; publish
requires a publish; delete requires a delete; send requires `send_*`. A tool RESULT is
trusted but not infallible: where a structured field and prose disagree, the
structured field decides (e.g. `metadata.notApplied` — not the word "Updated").

## 10. Trusted-app-text boundary (test contract)

1. Trusted app text containing `Created / Added / Updated / Saved / Published /
   Deleted / Sent` in any combination produces **zero** model claims (Part 27).
2. The sentence `"Added 1 block(s) (paragraph). Revision 2 saved …"` (the exact
   `editOps` receipt) passed as `trustedText` after a real `edit_artifact` ⇒ clean.
3. The same string passed as `modelText` (the 3.75.1 call pattern) still reads as a
   claim — the permanent witness that the fix is the ownership boundary and not a
   vocabulary blacklist.
4. Source content containing claim verbs (`"We updated the drawing and sent it"`) is
   never fed to the claim check as model text; Phase 3C owns the serialization
   boundary and is not duplicated here.
5. User text with an update verb ("Update the execution plan.") is a request; the
   checker never derives a positive claim from it.

## 11. Known limitations (recorded, not fixed here)

- Model attribution phrasing without quotes ("The email says the task was updated.")
  is still read by the lexical detector as a claim. Part 64 permits recording this
  limitation; no semantic entailment system is built.
- A read claim in a LATER turn (no read tool executed that turn) is corrected with the
  "no attachment was read in this request" notice; there is no conversation-scoped
  read ledger.
- PDF `/Encoding` decoding quality (Phase 4 review) is extraction work, not claim work.

## 12. Test corpus and acceptance plan

- **Corpus** (`src/renderer/tests/claimBoundaryCorpus.ts`): hand-labelled cases covering
  model-only claims, app-only claim verbs, source-only claim verbs, mixed
  model/app text, mixed read/write claims, failed tools, successful tools, wrong
  target, wrong operation type, Icelandic and English. Each case carries the segments
  AND the composed string the 3.75.1 call pattern would have passed.
- **Baseline** recorded against `fe1bee8` before any production edit (§15 of the
  builder report).
- **Holdout** (`.holdout.ts`): different wording, different receipt phrasings,
  different operation combinations — no development string reused.
- **Non-vacuity**: re-merging the segments (the old call pattern) must reproduce the
  recorded false positive; the corpus must fail if the boundary is removed.
- **Native** (`.e2e-tauri/claim-boundary.mjs`, built binary, fake model server):
  successful attachment read + Artifact edit whose receipt carries update verbs ⇒ NO
  false correction; forced refused edit + model claim ⇒ correction remains.
- **Live**: OpenRouter `google/gemini-3.1-flash-lite`, the Phase 4 primary journey
  ("Read the structural engineer's latest attached PDF … update the execution plan.
  Do not change project registers.") ⇒ no false correction, zero register writes; a
  forced-false-claim turn (stale edit) ⇒ correction stays.
- **Local**: explicit Local mode runs the same check with no cloud call (the check is
  pure TypeScript; asserted by design and by a local-path run).

## 13. Out of scope (must not be implemented in 3.76.0)

OCR · vision · scanned-document fallback · drawing understanding · artifact freshness ·
model routing changes · autonomous-loop redesign · new agents · new claim-verifier
model · general semantic parser · new response persistence model · database migration ·
foundation-prompt rewrite · provider retry/fallback changes · broad tool-executor
rewrite · PDF decoding changes.

## 14. Stop conditions

STOP and reassess if the work appears to require: a model-based claim verifier; a
persistent response-segment store; a schema migration; changes to `toolExecutor`'s
write path, the write envelope, lifecycle authority or `wasApplied()` semantics;
more than ~8–10 production files; or any entry in §13.

## 15. Verification contract (what the phase must prove)

1. Trusted app text cannot become a model claim — by API shape and by test.
2. Model-authored claims are still checked in both languages, including the exact live
   incident transcript.
3. A successful artifact edit yields no false correction even when the receipt says
   "Added …".
4. A failed/refused edit still earns its correction.
5. Read claims track extraction status (complete / partial / unavailable).
6. Mixed claims correct only the unsupported part.
7. Wording invariance: receipt wording changes do not alter outcomes.
8. Phase 1/3/3B/3C/4 suites and the native journeys pass unmodified.
