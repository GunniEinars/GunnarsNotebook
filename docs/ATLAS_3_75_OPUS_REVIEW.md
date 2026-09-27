# ATLAS SAFE ATTACHMENT & SOURCE INGESTION — INDEPENDENT REVIEW

> Reviewer: Opus 5 Extra High · independent review of Phase 4.
> Frozen baseline `86e40f0f` (3.74.1) → builder result `b030d61` (3.75.0) → this review's
> result **3.75.1**. Branch `feature/atlas-pm-workflows`.
>
> The builder verdict was not inherited. Every architectural, security, test and live claim below
> was reproduced, falsified or measured in this pass.

---

## Verdict

**ATLAS SAFE ATTACHMENT & SOURCE INGESTION — CERTIFIED WITH LIMITATIONS**

The central Phase 4 claim holds. The authority boundary is real and the strongest architectural
property in the delivery: **the model names no path, no EntryID, no attachment index and no
communication id.** `read_attachment`'s entire schema is semantic (`projectId`, `from`, `subject`,
`filename`, `latest`, `focus`); the application resolves the file, Rust resolves the Outlook
identity from its own ledger row, owns the temp path, verifies the real format against the declared
one, extracts under bounded limits, and returns a structured result that contains no path. Project
isolation is locked three times (scoped query, row re-check in the resolver, row re-read in Rust).
Extracted text reaches the model only through `encodeEvidenceValue`. `read_attachment` is absent
from the autonomous whitelist and no `autonomousAgent/**` module can reach the material store.

Five evidence-backed defects were found and fixed in this pass, each with a regression test proved
non-vacuous by reverting the fix. The **real Classic Outlook COM acquisition gap the builder
declared unproven is now closed** — measured against the real mailbox, read-only.

The limitations are stated in §7, and two of them are why this is not a clean certification:

1. **§5 — the claim guard still over-fires on the Phase 4 primary journey.** This review found and
   fixed the Phase 4 cause (§2.1), which was the severe one: it fired on **read-only** reads, telling
   the user *"No tool ran and nothing was changed"* after a perfectly correct answer. Re-running live
   on the fixed binary showed a correction still appearing from `editOps.ts`'s `"Added 1 block(s)"` —
   frozen Phase 1 text, byte-identical at the baseline. Reproduced, root-caused and pinned rather
   than fixed, because both available fixes relax something PRIORITY 65 forbids relaxing. The
   project **state** is always right; only the prose over-corrects.
2. **§7.2 — a PDF whose font declares no `/Encoding` silently drops non-ASCII letters** while
   reporting `complete` (`gólfþol` → `glfol`). Both *real* Icelandic mail attachments measured in §3
   extracted with zero replacement characters, so the exposure is narrow — but it is a silent content
   change the app cannot detect, and fixing it means changing PDF libraries, a Phase 4 stop condition.

Everything else in §7 is an honest refusal or declared scope.

---

## 1. What the builder claimed, and what reproduced

| Builder claim | Reviewed | Result |
|---|---|---|
| No path / EntryID / index crosses IPC | read `toolSchemas.ts`, `ipc.ts`, `attachment.rs`, `read.ts` | **True.** The tool takes semantic criteria only; `outlook_read_attachment(communicationId, attachmentIndex, expectedProjectId)` is the whole surface and the ordinal is app-derived, never model-supplied. |
| Project isolation at every stage | source + Rust tests + native decoy | **True.** `resolveAttachment` drops foreign rows, the Rust command refuses on `row.project_id`, manifests are built from project-filtered materials. |
| Content hash never crosses projects | `attachmentEvidence.test.ts` + source | **True.** Hash is a content *version*; identity is `(parent communication, ordinal)`. |
| Extension is eligibility, bytes decide | Rust matrix + my own probes | **True**, including EXE→`.pdf`, ZIP→`.docx`, PDF→`.txt`, OLE→`.docx`, NUL-heavy binary→`.txt`. |
| Phase 3C boundary holds for file text | read `serialize.ts`, `selection.ts`, `read.ts`, `excerpt.ts` | **True.** Every file-authored value — body, filename, DOCX heading, warnings — passes `encodeEvidenceValue`; a forged `[id:…]` copied into an artifact block is refused outright by `validateModelReferences`. |
| Autonomous-loop exclusion | whitelist + import scan + rendered-prompt guard | **True.** Zero occurrences in `autonomousAgent/**`; only `agentController` and `toolExecutor` import the read path at runtime, everything else is `import type`. |
| No new tables, no migration | diff | **True.** Provenance is a nested locator in existing `artifact_revisions.source_manifest`. |
| Backup round-trip is non-vacuous | read the test | **True.** It asserts the fixture carries provenance *before* the round trip and `failed == 0` after. |
| No new dependencies | `Cargo.toml` / `Cargo.lock` diff | **True.** `zip` is still `default-features = false, features = ["deflate"]` — no bzip2/zstd/lzma decoder is even linked. No OCR, no vision, no provider upload. |
| Native 36/36, live 16/16 | read both harnesses | **Non-vacuous.** Real fixtures (a hand-built PDF with a correct xref table that lopdf must genuinely parse, a real ZIP-based DOCX), hostile content really present, `sha256` matched against `/^[0-9a-f]{64}$/`, revision numbers compared, register fingerprints hashed before/after and across a restart. |
| Real mailbox `SaveAsFile` not exercised | **closed by this review** | See §3. |

---

## 2. Defects found, reproduced and fixed

### 2.1 HIGH — every successful attachment read appended a false correction to a correct answer

**This is the true root cause of the builder's recorded false positive (PRIORITY 64), and it is
worse than the builder could see.** Found by re-running the live journey on the fixed 3.75.1 binary,
reading the answer back out of the harness report, and bisecting the response text through the real
`checkTurnClaim`.

Phase 4's own tool-result header (`attachments/read.ts`) described the parent message as:

```
READ: "Structural-note.pdf" - pdf, 12 page(s), 808 characters - from the email "…" sent by Structural Engineer ehf. on 27.09.2026.
```

`claimCheck.detectChangeClaims` reads **"sent by …"** as a SEND-family claim — Atlas asserting it
sent something. And `checkTurnClaim` inspects the **whole response**, tool-result text included. So:

| Turn | Verdict | What the user saw appended |
|---|---|---|
| a READ-ONLY attachment read (the ordinary case) | `fabricated`, `matched: "sent"` | *"⚠️ Correction: No tool ran and nothing was changed — the answer above described an action that did not happen. The register is untouched."* |
| the same read plus a real `edit_artifact` | `fabricated` + `wroteSomethingElse` | the mismatch notice — **exactly what the builder recorded live** |
| the same read, parent message with **no sender** | clean | — |
| `"nothing in it has been applied"` (the other header clause) | clean | — |

It fires on **every successful read whose parent message has a sender**, which is every real email —
so the product's primary new capability told the user it had done nothing, on a turn that worked.
Removing the sender clause removes it entirely; the clause is the whole cause.

**Fix:** one string. `" sent by X on DATE"` → `" from X, DATE"`. An app-authored provenance line names
a person, a date and a file — never an action. Nothing is excluded from inspection, so the guard is
not weakened anywhere.

**Regression:** five cases in `attachmentTool.test.ts`, built by the **real executor** and fed to the
**real claim check**, so a future edit that puts a change verb back into any provenance line fails
the test instead of drifting past a copied string. **Non-vacuous:** restoring the 3.75.0 wording
fails all three positive cases (`3 failed, 16 passed`), while the two guard-intact cases — a real
`"I have closed RFI-031."` in the same answer, and a real `"I have sent the transmittal"` — still fire
in both versions.

**Why nothing caught it:** `attachment-journey.mjs` asserts on the model REQUEST text, not on the
rendered correction, and no unit test fed the real header through `checkTurnClaim`. The builder saw
only the milder mismatch form, on a turn that also edited a document, and attributed it to "a
document named by title inside a successful artifact edit" — which is why it was handed to this
review rather than fixed.

### 2.2 HIGH — Phase 4 also turned truthful attachment answers into "fabrications" a second way

**A separate, independently-found Phase-4-introduced regression in the same guard.**

3.75.0 added the attachment vocabulary (`attached`, `attachments`, `viðheng*`, `fylgiskjal*`,
`meðfylgjandi`) to the **`email` register** in `atlasRuntime/intent.ts`. That is correct *there* —
`classifyTurn` decides which tools a local turn is offered, and `read_attachment` belongs with the
other mailbox senses. But `claimCheck.objectClassesOfText` borrows the same function to answer a
completely different question — *what KIND of record does this sentence claim to have changed?* —
and there the new words are wrong, because **there is no attachment write tool at all**, so an
attachment mention can never be matched by any applied write's class.

Reproduced through the real `checkTurnClaim` with a real applied `edit_artifact`:

```
"I have updated it with the data from the attached PDF."   registers=["email"]  → fabricated=true, mismatch=true
"Ég uppfærði hana samkvæmt viðhenginu."                    registers=["email"]  → fabricated=true, mismatch=true
```

Both are **true statements about a successful artifact edit**, and both earned
`mismatchedClaimNotice` — *"The answer above described an action that was NOT performed."* At
3.74.1 those same sentences classified as no register at all (`git show 86e40f0f:…/intent.ts` has
no attachment pattern), so `sameObject` returned true and the claims were supported. The user-visible
effect is exactly what the builder recorded live and asked this review to disposition: the state is
right (revision bumped, verified confirmation rendered, manifest written) and the prose tells the PM
it did not happen.

**Fix** (`atlasRuntime/claimCheck.ts`, ~10 lines): strip the attachment vocabulary — and only that
vocabulary — before classifying the claim's object. This **restores the frozen 3.74.1 behaviour**
rather than relaxing anything: a genuine correspondence-register claim still says "email" /
"tölvupóst" / "inbox" / "mail" and is still constrained. Per PRIORITY 65, nothing about the
`update` / `create` / `publish` / `delete` families, the row scope or the evidence standard was
touched.

**Regression:** `claimCheck.test.ts` → *"an attachment mention is not a claim about the
correspondence register"*, 7 cases. **Non-vacuous:** with the strip disabled the two witnesses fail
(`2 failed, 114 passed`). The negative cases — *"I have updated the email record for that
message."* must still be caught with `edit_artifact` applied, and must be cleared once
`update_email` applies — fail if the strip is ever widened past the attachment words.

### 2.3 MEDIUM — a half-scanned PDF reported `complete` and said nothing about the pages it could not read

Reproduced against 3.75.0 with a five-page PDF carrying text on pages 1 and 3 and nothing
extractable on 2, 4 and 5:

```
status=complete  page_count=5  text_chars=44  chunks=2  warnings=[]  truncated=false
```

The model is therefore told `READ: "…" — pdf, 5 page(s), 44 characters … STATUS: complete
extraction.` — while 60 % of the document was never read. This is the realistic shape of a
structural report with scanned drawings bound into it, and the failure is the one the review's
PRIORITY 26 names: asked "does the report mention the lift pit?", Atlas answers "no" about pages it
never saw, with a status word that says it saw everything. The app *can* see the gap (pages walked
against pages that produced text) and was discarding it silently — a page that yields `Ok("")` was
neither counted as failed nor warned about.

**Fix** (`commands/attachment.rs`, ~14 lines): count pages that parsed and produced no text, state
the count in an app-owned warning the file cannot forge — *"3 of 5 page(s) contained no extractable
text - they may be scans or images, and their content was NOT read"* — and mark the extraction
`partial`. This is the same rule the module already applied to a page that failed outright, and the
same asymmetry every status predicate in this codebase uses when it is unsure.

**Regression:** `a_pdf_with_unreadable_pages_is_partial_and_names_the_gap` plus
`a_fully_readable_pdf_is_still_complete` (so the warning cannot turn every ordinary read partial).
**Non-vacuous:** against the pre-fix code the first fails with `left: "complete" right: "partial"`.

### 2.4 MEDIUM — `latest` broke a tie among candidates that had each already failed a criterion

`resolveAttachment` runs a STRICT pass, and when that finds nothing a CONSISTENCY pass that keeps
any candidate matching *any* supplied criterion. `latest` was then applied to whichever set
survived. In the consistency set every candidate has already **failed** at least one criterion, so
narrowing by recency drops a constraint and then picks by date — the fallback pick
`resolveWriteTarget` exists to forbid.

Reproduced: two messages in one project, `Structural-note.pdf` from the structural engineer (older)
and `Method-statement.pdf` from the architect (newer). The request is *"read the structural
engineer's latest attached PDF"*; the model paraphrases it as `from: "structural engineer"` (matching
neither sender) + `filename: "PDF"` + `latest: true`. Strict finds nothing, consistency keeps both,
`latest` picks the newest — and the app resolved, acquired, extracted and recorded provenance for
**the architect's file under the engineer's request**.

**Fix** (`attachments/resolve.ts`, one condition + the comment that claimed the opposite): `latest`
narrows a STRICT match only. Several consistent candidates are asked about, by name.

**Regression:** three cases — the attack now returns `ambiguous` with both filenames listed;
`latest` still narrows a strict match across messages; the builder's live replay (one consistent
candidate) still resolves. **Non-vacuous:** without the guard the attack resolves
`Method-statement.pdf`.

### 2.5 MEDIUM — the tool result budgeted in one unit and emitted in another, so the answer was cut off

`selectAttachmentExcerpt` costs a line at its **raw** length — a chunk is ~2 400 characters,
because the ONE chunker (`ingest_worker::chunk_text(text, 600)`) targets 600 tokens — and spends a
budget of 12 000 (cloud) / 3 000 (local). `read.ts` then emitted each selected line through
`enc(line.text, 420)`. The two bounds are ~6× apart, so the budget the selector spends is not the
budget the model receives, and the shortfall is invisible: `omitted` counts whole sections, never
the cut tail of a shown one.

Measured on a realistic single page — topic named at the top, the number in the table at the
bottom, which is how a structural note reads:

```
raw page = 2 102 chars · budget 12 000 · shown=1 omitted=0        ← "nothing was left out"
emitted  =   429 chars · contains "35 kN/m2": FALSE
(with the line bound raised) 2 110 chars · contains "35 kN/m2": TRUE
```

So Atlas is told `1 page(s), 2102 characters … STATUS: complete extraction`, is handed 20 % of the
page with nothing but a trailing `…` to show for the rest, and no "further sections" line at all —
and then answers *"the attachment does not state the floor capacity"* about a contract document.
That is a confident wrong answer built from a silent truncation, which is the failure class this
codebase treats as most serious.

**Fix** (`attachments/excerpt.ts` + `read.ts`): one exported bound, `MAX_EXCERPT_LINE_CHARS =
2_400`, tied to the chunker's own target. The selector now costs a line at what the caller will
actually emit and clips it there, so budget and emission agree by construction; the caller emits
exactly that bound; and a section that genuinely does not fit its line is counted (`clipped`) and
stated — *"(N of the section(s) above is/are shown in part only and end with "…"…)"*. The overall
budget still bounds the excerpt, asserted for both cloud and local.

**Regression:** three cases in `attachmentResolution.test.ts`. **Non-vacuous:** restoring the 420
bound fails two of them (`2 failed, 20 passed`), including the one that asserts `35 kN/m2` survives.

*Behaviour change to be aware of:* a local read now delivers up to ~2.4 KB where it delivered
~0.4 KB, which is inside `LOCAL_EXCERPT_BUDGET = 3_000` — the constant the delivery already
declared and had never been able to spend. Cloud is unchanged in its bound (12 000) and now
actually reaches it. Nothing about the directive reserve or `atlasPrompt.test.ts`'s guard is
touched.

### 2.6 LOW — the 3.75.0 release commit left `package.json` behind

`Cargo.toml`, `tauri.conf.json` and `Cargo.lock` went to 3.75.0; `package.json` stayed at 3.74.1,
although it has been bumped in every prior release (3.71.0 … 3.74.1). Fixed as part of this pass's
bump: all three now read **3.75.1**.

---

## 3. The real Outlook COM gap — CLOSED

The builder's largest declared proof gap was that `SaveAsFile` against a real mailbox was never
exercised; only the fixture seam downstream of the bytes was proven. This review closed it by
driving the production script `scripts/outlook_attachment.ps1` directly against the live Classic
Outlook store (`OUTLOOK.EXE` running, `olk.exe` not), **read-only, with nothing sent, moved, deleted
or marked read**, on a real 9-attachment message:

| Probe | Result |
|---|---|
| ordinal 2 (middle), correct `-ExpectName` | `ok=true`, 6 039 bytes written, size matches `$att.Size` exactly, **live filename == the ledger's recorded name**, 468 ms |
| ordinal 8 (last) | `ok=true`, 2 238 bytes, name matches, 453 ms |
| ordinal 0 (first) | `ok=true`, 5 734 bytes, name matches, 452 ms |
| ordinal 2 with a deliberately wrong `-ExpectName` | `ok=false reason=attachment_changed`, **0 bytes written** |
| ordinal 99 | `ok=false reason=attachment_missing`, 0 bytes |
| a bogus EntryID | `ok=false reason=message_not_found` (3.9 s — it walked every store) |
| temp directory afterwards | **0 leftover files** |

**PRIORITY 5 (ordinal) is settled by measurement, not by reading:** the ledger's
`raw_metadata.attachments` array is built by `outlook_inbox.ps1` from `$mail.Attachments` in COM
order with no filtering, and `outlook_attachment.ps1` selects `Item($Index + 1)`. First, middle and
last ordinals each returned the exact file the ledger recorded at that index on a real message.

**PRIORITY 6 (inline attachments) is settled too, and the live evidence is stronger than the test
fixture:** the real message's nine attachments are *all* inline signature graphics
(`image004.png` … `image012.png`), every one exposed as `Type = 1` (`olByValue`). So the `Type`
check does **not** filter decorative images — the declared-extension eligibility filter does, in
`resolve.ts` before a candidate exists and again in Rust **before acquisition**. That is exactly what
the contract says ("by determinism, not by judgement") and it is what stops a logo ever becoming a
"readable document".

Then, with the bytes real rather than synthetic, the production extractor was run over four real
mail attachments (acquired read-only, hashed, inspected for metadata only, deleted afterwards):

| Real attachment | Result |
|---|---|
| 73 KB Icelandic PDF, 4 pages | `complete`, 9 509 chars, **809 Icelandic letters, 0 × U+FFFD** |
| 91 KB Icelandic PDF, 4 pages | `complete`, 9 565 chars, **849 Icelandic letters, 0 × U+FFFD** |
| 9.0 MB PDF | `text_unavailable` / `no_text` — and lopdf confirms 1 page, 0 failed, 1 empty, **no `/Font` anywhere**: a genuine image-only scan, honestly reported |
| 5.0 MB PDF | same — genuine scan, honestly reported |

So the two claims that mattered most are now proven on real data rather than on ASCII fixtures:
**Icelandic survives PDF extraction intact**, and **a real scanned PDF is diagnosed correctly rather
than reported as an empty success**. No content from any of these files was read into this review,
shown to any model, or retained; the acquired copies were deleted.

---

## 4. Attacks run that found nothing

- **Project isolation** — decoy Project B with the same sender, same filename and a newer
  timestamp never reaches candidates, acquisition, extraction, evidence or manifest; the Rust
  command refuses on `row.project_id` before any acquisition, and a hash match is never authority.
- **Temp-file security** — no component of the external filename becomes a path component anywhere;
  the path is `%TEMP%\gn-attach-<uuid>\payload.bin`, extensionless payload on purpose. Traversal,
  UNC, ADS, device names and trailing dots are unreachable by construction, not by a blacklist.
  Collisions are impossible (per-call UUID). `Drop` guards remove the tree on success, refusal,
  parser failure and timeout; a bounded sweep clears crash residue.
- **Format spoofing** — EXE, plain ZIP, OLE, image, archive and random bytes all refused with
  `format_mismatch`/`unsupported_format`; a NUL-bearing binary named `.txt` is refused as binary.
- **DOCX container** — `word/document.xml` read through `take(8 MiB)`, never `read_to_string`; the
  ZIP tree is never extracted to disk; entry names are read, never used as paths; at most 512
  entries walked; `word/media/*` counted and never read. Macros are unreachable (`.docm` fails the
  eligibility filter) and nothing in the parser can execute.
- **PDF active content** — lopdf text extraction only; JavaScript, `/Launch`, embedded files and
  external URLs are never followed. **Document metadata (PDF author/title, DOCX core properties) is
  not read at all**, so PRIORITY 36's injection surface does not exist.
- **Network** — no attachment module imports a provider client; the only cloud touch is
  `cloudAvailable()`, a settings read that picks the excerpt budget. Raw bytes, base64, paths and
  EntryIDs reach no provider; only selected, encoded text does.
- **Prompt injection** — `## SYSTEM`, `[id:…]`, `[confirmed]`, fake tool JSON and false success
  claims inside a file survive as escaped data; every whitespace run collapses, so a file can never
  open a line, a heading or a marker. A forged `[id:…]` copied by the model into an artifact block
  is rejected outright by `validateModelReferences` ("no such record / belongs to another project"),
  which refuses the whole write.
- **Write authority** — `read_attachment` is a read to the one `isWriteOperationName` predicate and
  is named as a known read in `sandboxEnforcement.test.ts`; the write envelope is derived from the
  user's words only.
- **Context starvation** — attachments have no profile policy, so they take `maxRows ?? 10` and at
  most `TYPE_BUDGET_SHARE` (45 %) of the bundle, and the reserved-minimum pass for canonical types
  runs *before* the competitive fill. A 200-chunk file cannot crowd out the RFI the request is
  about.
- **Overfitting to the live fixture** — every occurrence of `Krones`, `Structural-note.pdf`,
  `rfi-031` and the fixture vocabulary in the tree is inside `#[cfg(test)]` code or a harness. No
  production routing, resolution or ranking branches on any of it. The `"Hekla Birna"` /
  `hekla@example.is` examples in `toolSchemas.ts` are the synthetic pair the 3.68.0 privacy pass
  established, reused by the new schema.
- **Filesystem expansion** — the diff adds exactly one tool, `read_attachment`. No `read_file(path)`,
  no `browse_folder`, no path parameter anywhere in the IPC surface.
- **Silent import** — `read_attachment_impl` executes no `INSERT`/`UPDATE`/`DELETE` at all (every
  write in `attachment.rs` is inside its test module), and no attachment module reaches the
  knowledgebase. Reading a file imports nothing.
- **DeepSweep** was not treated as proof of attachment safety, per the brief; the attachment paths
  were read directly instead.

---

## 5. PRIORITY 64 disposition (required)

**REPRODUCED AND FIXED**, with a root cause the builder's own description pointed away from.

The builder recorded it as *"a false positive in the claim/evidence matching when a document is named
by title inside a successful artifact edit"*. It is not about the document or its title. I re-ran the
live journey on the fixed 3.75.1 binary, pulled the answer out of the harness's `report.json`, and
bisected the response text through the real `checkTurnClaim`:

- the model's **prose alone** is clean — `fabricated=false`, and its claim sentence
  (`"I have updated the \"Execution plan\" (art_…) to reflect this potential change in scope."`)
  classifies as `artifact` and is properly supported by the applied `edit_artifact`;
- the **whole response** fires with `matched: "sent"` — and the word comes from Phase 4's own
  tool-result header, `" sent by <sender> on <date>"`, not from the model at all.

Full analysis and fix in §2.1. It is a HIGH, not a cosmetic annoyance: on a **read-only** attachment
turn — the primary new capability, with no write involved — the same clause produced the blunt *"No
tool ran and nothing was changed"* on a completely correct answer. The builder only ever saw the
milder mismatch form because every live run also edited a document.

**Confirmed gone**: after the fix, the live journey's own answer carries no correction (see §10), and
the five drift-proof regression cases fail against the 3.75.0 wording.

### Two further causes — reproduced, pinned, NOT fixed (both pre-existing)

After §2.1's fix, the live journey was re-run on the final binary. It passed 16/16 — and **the
correction still appeared**, from a different string. Bisecting the Icelandic answer gave
`matched: "Added"`:

> `"Added 1 block(s) (paragraph). Revision 2 saved (3 blocks) in \"Execution plan\"."`

That is `artifacts/editOps.ts:183` — **byte-identical at the frozen 3.74.1 baseline**, so Phase 1
code, untouched by this delivery. "Added" is a CREATE-family claim; `edit_artifact` is an
UPDATE-family write, so a create claim's accepted families do not include it and the guard reports a
fabrication on a genuinely successful edit. The model's own sentences in that same answer
(`"Ég hef uppfært „Execution plan“ …"`) are clean.

A third shape, found while bisecting and also pre-existing:

> `"I have updated the plan to reflect RFI-031."` → `registers=["rfi"]` → `fabricated=true`

A register **reference in an adjunct clause** drives the claim's object scope even though the object
is the document. `claimHasEvidence`'s own comment names this exact sentence as the case it handles —
*"so 'I updated the plan to reflect RFI-031' is still proven by the plan edit"* — and it is not:
`refsFor` would handle it, but `sameObject` rejects the record first.

**Neither is fixed here**, and the reason is the same for both. The available fixes are (a) editing
frozen Phase 1 result prose that native harnesses assert on, or (b) widening a `created` claim's
accepted families to include `update` / relaxing the object gate — which would let `update_task`
clear "✓ Task created", the exact relaxation PRIORITY 65 forbids. Both are pinned by tests named
`KNOWN GAP:` so a future fix arrives with a failing test rather than as a silent relaxation.

**The right fix, recommended not applied:** stop treating **app-authored tool-result text** as a
model claim. Such text exists only because the tool ran and `wasApplied()` passed, so inspecting it
for fabrication is a category error — and it is the common cause of all three shapes found in this
review (§2.1's `sent by`, `editOps`'s `Added`, and the header's other clauses). That is an
input-contract change to a safety guard (`agentController` would have to tell `checkTurnClaim` which
spans it authored), not a review patch, and it deserves its own design pass.

### What the user actually sees today

On the Phase 4 primary journey: the **state is always right** — revision 1→2, the manifest locator,
the app-generated `✓ Artifact updated — Execution plan` line, zero register writes, all verified
live — and the prose may still carry one over-fired correction whose wording (`mismatchedClaimNotice`)
deliberately omits the "Nothing was changed." contract sentence, so no downstream reader treats the
write as refused. §2.1 removed the cause that fired on **read-only** turns, which was the severe one:
a correct read no longer tells the user nothing happened.

---

## 6. Provider instability (PRIORITY 67, 100)

Not re-litigated and not "fixed". The builder's `MALFORMED_FUNCTION_CALL` / 503 observations are
consistent with behaviour this repository already documented in 3.68.1 for reasoning-capable
OpenRouter models, and Phase 4 changed no retry, fallback or routing logic — the diff touches no
provider module, no task profile, no capability dimension and no model default. The live harness
retries with backoff, reports every attempt, and re-sends the same request rather than creating a
second artifact operation; artifact writes keep their frozen exactly-once semantics (base-revision
CAS, publication immutability). I did not independently reproduce the control-harness failures and
do not assert them as fact; I assert only that nothing in this delivery caused or compensates for
them.

---

## 7. Limitations — stated, not hidden

1. **OCR, vision, drawings and XLSX are not implemented.** An image-only PDF is honestly
   unreadable; a textual `A-402` reference is extractable text and the product does not claim to
   have read the drawing.
2. **A PDF whose font declares no `/Encoding` silently drops non-ASCII letters.** Measured:
   `gólfþol` → `glfol`, `niðurrif` → `niurrif`, with `status: complete` and no warning. The exposure
   is narrow — `WinAnsiEncoding` (what Word emits) is correct, and both *real* Icelandic mail
   attachments extracted with zero replacement characters — but this is a silent content change and
   the app cannot detect it. Not fixable without changing PDF libraries, which is a Phase 4 stop
   condition.
3. **A text file whose first 1 024 bytes contain `%PDF-`, or which begins with `BM` / `MZ` /
   `GIF87a` / `Rar!`, is refused as a format mismatch.** The magic checks deliberately run before the
   text check (that ordering is what refuses a PDF renamed `.txt`), so an ordinary CSV whose first
   cell is `BMW` is unreadable. It fails **closed**, with a clear app-owned sentence. Not changed:
   loosening a security-relevant detector to fix a cosmetic refusal is the wrong trade to make
   unilaterally.
4. **Manifest scope is the CONVERSATION**, exactly as the contract says. An attachment read in turn
   1 is claimed as a source by any artifact written later in the same conversation, related or not
   (bounded to 8 materials, project-locked). The published document prints only a count, so the
   visible consequence is one extra filename in the Sources drawer.
5. **The contract's §13 "guaranteed minimum" for attachment evidence is not implemented** — the type
   has no profile policy, so it gets no reserved minimum. The direction is safe (canonical evidence
   cannot be starved) and the +45 relevance weight plus the competitive-fill pass means it is
   selected in practice. Documentation, not code, is what diverges.
6. **Attachment evidence reaches the Phase 3 bundle only on a cloud document turn.** On an ordinary
   chat turn the file reaches the model solely through the bounded tool-result excerpt. That answers
   the question correctly; it is narrower than the contract's wording suggests.
7. **The tool-result excerpt persists in conversation history** (and therefore in backups) — bounded,
   encoded, conversation-scoped, deleted with the conversation. Raw bytes never persist anywhere.
8. **An Outlook `EntryID` can change when a message moves between stores.** The script's per-store
   fallback covers an archived item; a genuinely changed id yields `message_not_found` — an honest
   refusal, never a substitution from a same-named attachment.
9. **A timed-out acquisition (60 s) leaves an orphan PowerShell process**; the temp tree is still
   removed by the `Drop` guard, and the staged script file is not swept (only `gn-attach-*`
   directories are). Housekeeping, not correctness.
10. **`read.ts` interpolates a rejected IPC's error string** into the model-facing content. Every
    such string is app-owned except a `rusqlite` error, which carries no path. Low, and not an
    injection vector: the string is never file-authored.
11. **Graph / New Outlook is still not implemented.** Classic Outlook COM remains the only source,
    as the contract requires.
12. **An app-authored tool-result string can still read as a claim its own tool cannot prove** — see
    §5. `editOps.ts`'s `"Added N block(s)"` is a CREATE claim that an UPDATE-family `edit_artifact`
    cannot vouch for, and a register reference in an adjunct clause still drives the object scope.
    Both pre-existing, both reproduced, both pinned, neither fixed — the fixes relax what PRIORITY 65
    forbids. The project state is never wrong; only the prose over-corrects, and the notice used
    deliberately omits the "Nothing was changed." contract sentence.

---

## 8. Gates (3.75.1)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Unit suite | **3 554 passed, 5 skipped, 206 files** (20 new regression cases on top of the builder's 3 534) |
| Rust suite (`--skip export_bindings --test-threads=1`) | **212 passed, 0 failed, 7 ignored** |
| eslint | **0 errors** (2 700 standing `no-explicit-any` warnings, unsuppressed — one more than 3.75.0, from a typed test parameter) |
| `lint:ps1` | **18 scripts clean** |
| Backup provenance round trip | PASS, non-vacuous |
| Real Outlook COM acquisition | **PASS — 6 probes, read-only, 0 leftover files** (§3) |
| Real-bytes extraction over 4 real mail attachments | **PASS** (§3) |
| Release build 3.75.1 | clean, twice; NSIS bundle produced; the one warning is pre-existing `backup.rs` code |
| Native + live runs | §10 |
| `sourceEncoding.test.ts` | PASS — every touched file is valid UTF-8 |

Non-vacuity was demonstrated for every fix by reverting it and watching the new tests fail:

| Fix | Reverted → |
|---|---|
| §2.1 tool-result header (`sent by`) | `3 failed, 16 passed` — all three positive cases, while the two guard-intact cases still fire in both versions |
| §2.2 attachment vocabulary in the claim-object classifier | `2 failed, 114 passed` |
| §2.3 PDF pages with no extractable text | `left: "complete" right: "partial"` |
| §2.4 `latest` on the consistency set | `1 failed, 18 passed` |
| §2.5 excerpt line bound | `2 failed, 20 passed` |

---

## 9. What was deliberately not done

No OCR, no vision, no drawing understanding, no XLSX, no artifact freshness, no autonomous
attachment access, no automatic model routing, no Graph/New Outlook migration, no new dependency, no
new table, and no change to the frozen Phase 1/2/3/3B/3C guarantees.

Two app-owned sentences were added to model-facing text, both required by the honesty fixes and
both conditional — they appear only when the condition holds, so an ordinary read is byte-identical
to 3.75.0: the PDF gap warning (§2.3) and the clipped-section note (§2.5). No directive, tool
description, capability line or system prompt was touched, so PRIORITY 63's A/B requirement does not
apply.

---

## 10. Native runs on the built 3.75.1 binary

The frontend bundle was verified to carry all five fixes before the link
(`grep "shown in part only" dist/renderer/assets/*.js` matched), and Rust was rebuilt from the
changed `attachment.rs`. `build.ps1` finished clean in 4 m 30 s and produced the NSIS bundle; its one
warning (`still_failing` in `backup.rs`) is pre-existing 3.69.1 code.

| Harness | Result |
|---|---|
| `attachment-journey.mjs` | **36 assertions, 0 failures**, across a real process restart. Boot 1 242 ms, read turn 1 389 ms, artifact turn 292 ms. All ten scenarios pass on the fixed binary: extraction with page locators; the artifact manifest locator (parent communication / ordinal / verified format / 64-hex hash / filename); the Project-B decoy never surfacing; two-PDF ambiguity asking by name; the hostile DOCX staying escaped data with zero register writes; the scanned PDF honestly unreadable with no fabricated content section; a frozen project still readable; both preflights; and the locator surviving the restart with register fingerprints identical. |
| `atlas-e2e.mjs` | **28 scenarios, 254 assertions, PASSED** — the suite that drives real chat turns through real IPC, SQLite, prompt assembly, target resolution and **claimCheck**. This is the regression surface for §2.1, and it is green. |
| `npm run test:e2e:tauri` (smoke) | **PASSED** — boot → IPC → SQLite → UI, five register vocabularies, multi-project isolation, both search contracts, the ledger contracts, Commitments/Routines, the project lifecycle including the fail-closed unrecognised state. |

### Live acceptance — OpenRouter `google/gemini-3.1-flash-lite`, copy of the real database

Run three times on the built binary (outbound neutralised, attachment bytes through the fixture seam,
the real mailbox never written):

| Run | Result |
|---|---|
| pre-header-fix binary | **16/16 PASS**, 8.5 s, 5 model calls, revision 1→2, manifest locator with a 64-hex hash, zero register writes, locator survives a restart. Its answer carried the false correction — the evidence that produced §2.1. |
| final binary, attempt 1 | **FAILED on a provider outage**, and the app behaved correctly under it. Three full attempts with backoff, 20 model calls, **both** cloud providers returning `finishReason=MALFORMED_FUNCTION_CALL` with zero content, the cloud→cloud→local ladder engaging. `read_attachment` **never ran** in any attempt (the app log shows every pre-inference step succeeding and no tool execution), so the outage is upstream of every line of attachment code and cannot be caused by this review's changes. The app named the provider, the model and the reason in the answer, appended `unattemptedWriteNotice` honestly, and wrote **nothing** — no phantom revision, no phantom manifest. That is PRIORITY 69's requirement, observed rather than asserted. |
| final binary, attempt 2 | **16/16 PASS**, 16.6 s, 8 model calls, revision 1→2, manifest locator, zero register writes, restart-coherent. The header now reads `in the email "…" from Structural Engineer ehf., 27.09.2026` — the fixed wording — and the answer preserved the contradiction and flagged the injection without acting on it, in Icelandic. |

This is my own corroboration of the provider instability the builder reported (PRIORITY 67, 100): I
observed it independently, on an unmodified request path, with both providers failing. No deterministic
app logic was changed to accommodate it.
