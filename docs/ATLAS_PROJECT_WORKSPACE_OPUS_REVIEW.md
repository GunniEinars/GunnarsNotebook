# ATLAS PROJECT WORKSPACE — OPUS INDEPENDENT REVIEW

## Reviewed baseline

| | |
|---|---|
| Version reviewed | 3.69.0 (Atlas Project Workspace, implemented by DeepSeek V4.1 Flash) |
| Version delivered | **3.69.1** |
| Branch | `feature/atlas-pm-workflows` |
| Previous stable | 3.68.1 — `2ea2d84` |
| Commits under review | `a58a58c` `e92c7ab` `e658c4f` `c876a65` `0fd7c06` `0f96d48` `24f8aaa` `b9d42db` (70 files, +13,097 / −561) |
| Starting commit | `b9d42db` |
| Ending commit | `e58253d` (code) + the release commit (docs) — see *Commits* |
| Reviewer | Claude Opus 5.5 (independent senior reviewer, test engineer, security reviewer, release maintainer) |

## Review method

The 3.69.0 report was treated as a list of claims to test, not as evidence. Every
claim was checked in this order: authority → persistence → routing → editing →
canonical integration → publishing → cross-surface UX → real-model behaviour →
security → performance → docs.

1. **Diff inspection.** The whole 3.68.1..3.69.0 diff was read — the Rust artifact
   domain (`commands/artifacts.rs`), the renderer artifact layer (`lib/artifacts/*`),
   the runtime (`atlasRuntime/{capability,claims,claimCheck,writeEnvelope,intent}`),
   the seven artifact tool handlers in `toolExecutor`, the chat controller and the
   workspace components — with every tracked file decoded as UTF-8.
2. **Reproduce before fixing.** Each defect below was reproduced first: against the
   3.69.0 modules in a unit harness (the real `checkTurnClaim`, the real
   `toolExecutor` with an in-memory store mirroring the Rust commands' shapes, the
   real `AgentController` compression), or in the **built release binary** through
   WebDriver. Every regression test was run against the old code and seen to fail.
3. **Native, against the built binary.** A new harness, `artifact-journey.mjs`,
   drives the release exe with the fake model boundary on an isolated database
   across a **real process restart**. It was written to cover exactly the gaps the
   3.69.0 report admitted (restart reopen, large-edit preview natively, stale
   editor, publication immutability, global-chat routing, lifecycle) and it is what
   found the four defects that no unit test could see (D-1, D-2, D-3, D-12).
4. **Live provider.** `atlas-acceptance-artifacts.mjs` runs the brief's Icelandic
   journey on a **copy** of the real database with the user's configured provider,
   through the app's own credential path.
5. **Visual.** Publications were rendered by Microsoft Word 16 (COM, read-only) to
   PDF and inspected page by page.
6. **Security.** Independent code review of every new command and sink, plus a
   reproducible DeepSweep rescan reconciled against the 3.68.1 ledger.

## Claims reproduced

| 3.69.0 claim | Reproduced? |
|---|---|
| One Atlas identity / one executor cover artifacts (inv. 31) | **Yes** — all seven artifact tools execute through `toolExecutor`; no second assistant, agent or memory. |
| Artifact edits are writes (inv. 21) | **Yes** — `edit_`/`publish_` are write prefixes; sandbox, review veto and lifecycle gate all see them. |
| Frozen/Closed policy applies to artifact writes (inv. 32) | **Partly** — true for calls carrying a project; **not** for an edit/publish by title from global chat (D-8, fixed). |
| Deterministic capability router, no destination question (inv. 16–17) | **Mostly** — the design is right and the fast-path hijack fix holds; 15 of 42 measured phrasings routed wrong (D-7, fixed). |
| Answer-centred claim check (inv. 24) | **The shape, yes; the evidence scoping, no** (D-5, fixed). |
| Write envelope prevents fan-out (inv. 25) | **The shape, yes; row identity, no** (D-6, fixed). |
| Typed history, corrections never replayed (inv. 26) | **For replayed turns, yes; through the rolling summary, no** (D-9, fixed). |
| Verified confirmations app-generated and unforgeable (inv. 22–23) | **Unforgeable, yes. Delivered, no**: a model-driven write's line never reached the live chat (D-1, fixed). |
| Revisions recoverable; restore appends; autosave is not a revision (inv. 27) | **Restore, yes. Autosave rewrote a PUBLISHED revision** (D-10, fixed). |
| The human and Atlas edit the same artifact (inv. 28) | **The same row, yes — and the editor overwrote Atlas's revision with a stale copy** (D-11, fixed). |
| Large edits preview; the user applies them | **The decision, yes. The card never rendered on any surface** (D-2, fixed). |
| Publication: file + document row + record + status, read back | **Not atomic**: four calls, orphans on failure, same-title overwrite (D-13, fixed). |
| Provenance: "the revision stores what it drew from" | **No**: the bundle was built AFTER the model wrote and the manifest listed rows it never saw (D-14, fixed). |
| Entity links resolve live labels; a document never prints an id | **No**: an unresolved link printed its raw id (D-15, fixed). |
| Tasks from a document: preview, exactly-once | **Mostly**: a one-word or "(owner)"-suffixed action was recreated every run (D-16, fixed). |
| Local capability advertising | **Not consistent with local capability** — create/edit were offered to the 4B (D-17, fixed). |
| Yfirferð integrates with artifacts (`lib/artifacts/intake.ts`) | **Did not reproduce** — see *Claims that did NOT reproduce*. |
| Gates: tsc 0, lint, unit suite, native | tsc 0 — yes. **Lint had 1 error** (`artifactDocumentQa.test.ts`, a vacuous `\|\| true`); **`agentController.ts` was not UTF-8** (D-4) and every gate still passed. |

## Defects found

Severity scale: **Critical** — data loss or a false authority/success statement on
a contract record; **High** — a guarantee the release states does not hold on a
normal path; **Medium** — wrong on a realistic but narrower path; **Low** —
cosmetic or diagnostic.

### D-1 — The model path never delivered its response to the chat · **High**
- **Root cause.** `AgentController.processMessageStream` ends the model path with
  `return response`. Both chat surfaces consume the stream with `for await`, which
  receives only yielded values — never a generator's return value. Every fast path
  yielded its response; the model path did not.
- **User impact.** For every turn that reached a model: the app-verified
  confirmation (invariant 23) did not render in the live chat; the large-edit
  preview card never appeared; the Notebook's scaffold hand-off and the answer's
  `sources` never arrived. They appeared only after a remount re-read history.
- **Why tests missed it.** Native Part 26 asserted `[data-verified]` after
  "Create a task called …", which the CRUD fast path handles — and that path yields.
  The unit test for the double-execution fix even states "yields the finished
  AgentResponse", which was true only of the fast paths.
- **Fix.** `yield response` before `return response` on the model path.
- **Regression test.** `artifactPreviewDelivery369` — every response-returning exit
  of `processMessageStream` must yield that response first (fails on 3.69.0).
- **Native proof.** `artifact-journey` `1-verified` failed on the pre-fix build and
  passes on 3.69.1.

### D-2 — The large-edit preview was unreachable · **High**
- **Root cause.** `edit_artifact` put the proposal on `metadata.artifactEditPreview`
  of the TOOL result; nothing copied it onto the response the chat renders from
  (and D-1 would have dropped it anyway).
- **User impact.** A large edit answered "review the proposal and confirm it" with
  nothing on screen to review — the feature did not exist for the user.
- **Why tests missed it.** `artifactEditTool.test` inspected only the tool result;
  the 3.69.0 report listed the native preview as not done.
- **Fix.** `latestArtifactEditPreview(executedToolCalls)` onto the response
  metadata (superseded by a later applied edit in the same turn).
- **Regression test.** `artifactPreviewDelivery369` (selection rules + the wire).
- **Native proof.** `artifact-journey` step 5: the card renders; the preview changes
  nothing; dismiss changes nothing; apply appends exactly one revision; a stale
  preview and one applied after the project was frozen are both refused.

### D-3 — A preview's own text was a false completed-change claim · **High**
- **Root cause.** The preview result printed the patch's past-tense `changeSummary`
  ("Removed paragraph; Removed paragraph; …") for a change that had not happened,
  without the `wasApplied()` contract sentence.
- **User impact.** The claim check (correctly) appended "⚠️ Leiðrétting: Ekkert tól
  var keyrt…" under a proposal that was legitimate — so the user saw a lie and a
  false correction of it.
- **Fix.** `describeProposedEdit` — conditional wording from the app's counts
  ("would remove 5 blocks"), ending "Nothing was changed."
- **Regression test.** `artifactEditTool.test` asserts the real executor's text has
  no completed-change verb and passes `checkTurnClaim`; a second test proves the
  3.69.0 wording WAS corrected (non-vacuous).
- **Native proof.** `artifact-journey` step 5 answers.

### D-4 — `agentController.ts` shipped in Windows-1252 · **High**
- **Root cause.** Written through an ANSI encoder in `a58a58c`: every Icelandic
  character became one CP1252 byte; characters CP1252 cannot hold became `?`.
- **User impact.** The built app carried `(Reyni aftur � sk�jam�delinu.)` as a
  user-facing string, a broken Icelandic error-detection regex, and a prompt
  telling the model the user writes "(�slenska)".
- **Why tests missed it.** Node read the same bytes the same wrong way in the code
  and in the assertion; `tsc` does not check encoding.
- **Fix.** Byte-exact recovery of the 78 affected lines from 3.68.1; five comment
  glyphs restored by hand.
- **Regression test.** `sourceEncoding.test` — a fatal UTF-8 decode over source,
  directives, locales, Rust, harnesses and docs (proved to fail on a CP1252 file).

### D-5 — Claim evidence was not scoped to what the claim was about · **High**
- **Root causes.** (1) every applied write was recorded twice, once WITHOUT
  references, and a reference-less record clears any claim of its family — a write
  to RFI-030 vouched for "I updated RFI-031"; (2) no object scope — `create_artifact`
  cleared "✓ Task created"; (3) ASCII `\b` in the reference parser read "útgáfa 01"
  as `TGÁFA-001`; (4) "Yes. Revision 01 is ready." answering "was it published?"
  claimed a change with no change verb and was not seen.
- **Fix.** One evidence record per write, with references; object classes; Unicode
  boundaries; affirmative-answer claims with their own notice.
- **Regression test.** `claimEvidenceScope369` (all four fail on 3.69.0).

### D-6 — The write envelope matched rows by substring and widened on prohibitions · **High**
- **Root causes.** "Lokaðu RFI-031" authorised RFI-310…319; the risk half of a
  compound request was refused; an explicit id pointing at ANOTHER project's RFI-031
  was written; "…but don't change any project tasks" WIDENED the envelope to tasks;
  "tasks from this document" authorised only a PROJECT create.
- **Fix.** Whole-reference row identity (`namedReferenceVerdict`), cross-project
  duplicate references refused, prohibitions narrow, the router's
  tasks-from-document hint.
- **Regression test.** `writeAuthority369` — through the real executor, reading the
  rows back.

### D-7 — The capability router misrouted 15 of 42 measured phrasings · **Medium**
- Examples: "Búðu til fundardagskrá…" → chat; an English agenda → a calendar
  event; "Bættu ábyrgðaraðila við töfluna" → chat; "Gerðu skýrslu…" → chat; a
  dropped accent → chat; "What is the issue with RFI-031?" → publish; "Búðu til
  verkefni fyrir þau atriði…" → a PROJECT create; "Did you create the task?" → a
  create. **Fix:** vocabulary, inflection and question handling in `capability.ts` /
  `intent.ts`. **Test:** `capabilityRouter369` (each changed row noted inline with
  its 3.69.0 result).

### D-8 — Artifact tools could act on the wrong project, or skip the lifecycle gate · **High**
- A `_projectName` that failed to resolve fell back to the page on screen (the
  run_skill F-1 shape); a project the user named lost to the active route; an
  edit/publish by TITLE from global chat skipped the Frozen/Closed gate (it only
  looked at `args.projectId || context.projectId`); an open document of ANOTHER
  project fell through to "the project's only artifact"; a model link to another
  project's row was stored and later printed. **Fix:** `artifactProjectScope`,
  `resolveArtifactAgainst`, `artifactLifecycleRefusal` on the RESOLVED artifact's
  project, reference validation at write time. **Test:** `artifactToolScope369`.
  **Native:** `artifact-journey` steps 2, 3, 9.

### D-9 — Claim corrections reached the model through the rolling summary · **Medium**
- `historyForModel` excluded corrections from replayed turns, but compression built
  its summary from every entry, so "⚠️ Correction: No tool ran…" came back inside
  `[Earlier conversation summary: …]` on every later prompt, and corrections pushed
  real turns out of the verbatim window. **Fix:** summarise `historyForModel`;
  count only model-visible entries. **Test:** `historyCompression369` (through the
  real controller, asserting the text the model would receive).

### D-10 — A published revision was rewritten by the next keystroke · **Critical**
- **Root cause.** Autosave updated the current revision in place, and after a
  publication the current revision WAS the published one.
- **User impact.** Formal Document 01's recorded revision silently changed after
  issue — the record of what was sent to a client no longer matched the file.
- **Fix.** Autosave on a published revision APPENDS "Edited after publication NN";
  `status_after_new_revision` returns the artifact to draft.
- **Tests.** Rust `a_published_revision_is_never_rewritten_by_autosave`.
- **Native proof.** `artifact-journey` step 6: typing after 01 appends a revision;
  the published revision's blocks and Document 01's bytes/hash are unchanged; 02
  renders the new revision and coexists with 01; both survive a restart.

### D-11 — The editor overwrote Atlas's revision with a stale copy · **Critical**
- **Root cause.** No compare-and-swap anywhere; the workspace refreshed only its
  list, so an editor holding revision 1 autosaved INTO Atlas's revision 2.
- **User impact.** Atlas's edit vanished while history claimed it happened.
- **Fix.** `baseRevisionId` on every update/autosave/restore; Rust refuses a stale
  base and moves the pointer only if unchanged; the workspace shows a conflict
  (load latest / keep mine) and a clean editor adopts the new revision; closing
  within the debounce no longer drops typing; an empty draft block no longer fails
  the whole save.
- **Tests.** Rust `a_save_computed_against_an_older_revision_is_refused`;
  `artifactWorkspace369` (real component, a command mock enforcing Rust's rule).
- **Native proof.** `artifact-journey` step 4 (Atlas writes while the typing is
  still inside the 1.5 s autosave window; the stale save is refused; the banner
  shows; load latest shows revision 2; a clean editor adopts).

### D-12 — Quoted titles were read as claims · **Medium**
- A document titled "Langt skjal (breytt)" put "breytt" (changed) into every
  message quoting it; the claim check corrected a proposal that changed nothing.
  Found natively. **Fix:** `neutraliseQuotedNames` (short single-line quoted spans;
  the original sentence is still recorded for reference anchoring). **Test:**
  `claimEvidenceScope369` — the quoted cases pass, a verb outside the quotes and a
  quoted paragraph are still caught; both key cases fail with the rule disabled.

### D-13 — Publication was not a transaction · **High**
- Four renderer calls (write file, add document row, record publication, set
  status): a failure part-way left an orphan file or a publication pointing at
  nothing, and two artifacts with the same title overwrote each other's formal
  document; a long Icelandic title could lose its revision label. **Fix:**
  `artifact_publish_commit` — one Rust transaction with file compensation;
  `publication_file_name` carries title + revision; `published` is set only there
  (`artifact_set_status('published')` refused). **Tests:** Rust
  `a_failure_at_any_stage_publishes_nothing_and_leaves_no_file` (TEMP triggers at
  each stage), `a_same_titled_artifact_never_overwrites_another_formal_document`,
  `a_long_icelandic_title_keeps_its_revision_label_and_extension`,
  `published_is_a_fact_not_a_setting`; `artifactPublish.test` rewritten around the
  contract (its old third case asserted a false "Nothing was changed" after a
  committed publication).

### D-14 — "Project knowledge" was not in front of the model · **High**
- The bundle was built AFTER `create_artifact` had already received the model's
  blocks; only its manifest was stored — listing rows the model had never seen.
  It also read wrong field names (deliverable `dueDate` vs `plannedDue`).
  **Fix:** the bundle is built before inference (cloud) and shown under "# Project
  knowledge for this document"; the manifest records exactly what was shown plus
  what the document links. **Native proof:** `artifact-journey` step 1 inspects the
  fake model's request: the RFI and its question were in it, the other project's
  same-numbered RFI was not, and every recorded source was in the request.

### D-15 — An unresolved link printed its raw id in the formal document · **Medium**
- **Fix:** label or a marker ("Fyrirspurn (færsla fannst ekki)"). **Test:**
  `artifactRender.test`. **Visual:** confirmed in Word.

### D-16 — Tasks from a document were not exactly-once for short actions · **Medium**
- A one-word action or an "(owner)"-suffixed one did not match the task it had
  created, so every run created it again. **Fix:** provenance-link identity first,
  then normalised equality, then whole-word containment. **Test:**
  `artifactDomain369`. **Native:** `artifact-journey` step 7 (a repeat creates zero).

### D-17 — Create/edit were advertised to the local 4B · **Medium**
- Authoring a professional document is a long structured write the CPU 4B cannot do
  reliably (see *Local mode*). **Fix:** removed from `LOCAL_TOOL_NAMES`; on hybrid an
  authoring turn is routed to cloud (`forceCloud`); an explicit Local choice stays
  local and the prompt states the limitation.

### D-18 — A formal document said a full chapter was empty · **Medium**
- Found in Word: every H1 whose content lived in H2 subsections printed "Ekkert
  skráð í þennan kafla." directly above its own subsection. **Fix:**
  `RenderSection.empty` is hierarchical. **Test:** `artifactRender.test`.

### D-19 — Smaller defects · **Low**
- The Sources toggle did nothing while History was open (one drawer, history won);
  now exclusive (`artifactWorkspace369`). Table cell text sat flush on the rules;
  cell margins added. A vacuous `if (… || true)` in `artifactDocumentQa.test` (the
  one ESLint error). The smoke harness depended on Python, absent on the review
  machine; now `node:sqlite`.

### Found by the LIVE provider (Gemini 3.1 Flash-Lite, the documented model)

Every defect below passed the whole fake-model suite, because a scripted model
writes exactly the shapes the app expects. They appeared only when a real model
wrote the content, and each was captured byte-for-byte with an in-page tap on the
provider exchange before it was fixed.

### D-20 — On every document turn the write envelope was UNRESTRICTED · **Critical**
- **Root cause.** `deriveWriteEnvelope` took its registers from the words of the
  whole message. On a document turn those words are CONTENT — a plan "for changes"
  (change order), "use what we know from the project" (project), a section "about
  handover" (deliverable), or a paste of site notes — so every artifact request
  read as a compound request, and a compound request widens to unrestricted.
  Measured with the real router on the live messages: create, edit and publish
  turns were all `unrestricted: true`; "Bættu stuttum kafla aftast …" did not
  even route as an edit (no "við" particle) and became a canonical create.
- **User impact (live).** From unconfirmed site notes + "update the plan", the
  model ran `update_task` twice — a status to in-progress and two owner
  assignments. On a turn that asked to add a section, it PUBLISHED the formal
  document. On a publish turn it created a second artifact. Invariant 25 (no
  fan-out) and 29 (review material only SUGGESTS canonical changes) did not hold
  on the surface they were written for.
- **Why tests missed it.** The envelope tests used short single-intent messages;
  the native suite's fake model never reached for an unrequested tool; the first
  version of my own live harness compared register ROW COUNTS, which an in-place
  status/owner change does not move.
- **Fix.** The router settles a DOCUMENT turn and hands the envelope its
  `documentOps` (create / edit / publish — only those the request asked for) and
  its `canonicalAsks` (registers an INSTRUCTION clause explicitly asks to change:
  a clause with its own write verb, not about the document, not a pasted list
  line). A document turn is never unrestricted; the name-allowance does not apply
  (pasted material is not the user naming a row). "…and update the task
  deadlines" and "…and add the missing risks to the register" still authorise
  their registers.
- **Regression test.** `writeAuthority369` "a document turn authorises the document
  work it asked for" — the five live messages; the site-notes register write
  through the real executor changes nothing; the explicit-ask cases still pass.
  `capabilityRouter369` pins the "bættu … kafla" route.
- **Live proof.** After the fix, the same journey: site notes changed no register
  row in place (status, owner, date, priority compared per row); a stray edit on a
  publish turn was refused with "the request asked to publish the document, not to
  edit one … Nothing was changed."

### D-21 — Artifact creation failed with the documented model · **High**
- Gemini writes plan blocks in natural shorthand — `{"heading": …}`,
  `{"text": …}`, `{"list": […]}`, a heading carrying its section body as
  `"content": "- a\n- b"`, `{"type":"h2","content":…}`, `level: "7"` — and copies
  the grounding bundle's `[id:…]` markers into prose. Every one was refused whole
  ("unknown type", "empty heading", "invalid heading level", "no list items").
  **Fix:** `canonicalBlocks` reads those shapes (a section becomes heading + body,
  dash lines a bullet list, numbered lines a numbered list), clamps levels, and
  `liftInlineIdMarkers` turns a marker for a row the model was SHOWN into an
  `entity_reference` link and drops any other id — a formal document never prints
  one. Anything genuinely unnamed is still refused with the reason.
  **Tests:** `artifactToolScope369` (the live shapes verbatim; 5 of 6 fail before).
  **Caught before release:** my first version of this reader kept a section's
  heading and dropped its `content` — a plan created "successfully" as three empty
  headings. The live run found it; `canonicalBlocks` now never drops a body, with a
  test that every body word reaches the stored document.

### D-22 — Edits from chat could not name the blocks they edit · **High**
- An edit turn was told "edit the artifact in scope" and shown no block id, and a
  structured patch must name real ids; `read_artifact` did not continue the turn,
  so a model that read first stopped there. When shown the document, the model
  wrote its ops back in the DISPLAY format (`{"type":"update_block","content":
  "bullets: (item itm_1) … | …"}`, typed markers `[task:uuid]`, op names
  `replace`/under `type`/`operation`).
- **Fix:** an edit turn is shown the open document with its block ids (its own
  project only — context, not authority); `read_artifact` continues the turn; the
  display format is readable back (item and row ids kept; a replacement keeps the
  replaced block's type); unambiguous op aliases map, and the patch is still
  validated whole against real ids. **Tests:** `artifactPreviewDelivery369`,
  `artifactToolScope369` (the live edit verbatim, fails before). **Native:**
  `artifact-journey` `4-open-doc` asserts the model's request carries the block ids.

### D-23 — Negated completions were corrected as fabrications · **Medium**
- Honest refusals — "Í þessu verkefni er ekkert … skráð enn", "ekkert skjal …
  hefur verið stofnað", "No document has been created yet" — got "⚠️ Leiðrétting:
  … lýsti aðgerð sem átti sér ekki stað". **Fix:** clause-scoped negation (a
  negator before the verb in its own clause); a claim after "…ekki fundið RFI-031
  svo ég stofnaði nýja" is still caught. **Tests:** `claimEvidenceScope369`.

### D-24 — Explicit Local still called the cloud · **Medium** (pre-existing)
- The header status dots ran a real cloud generation every five minutes whenever
  a key was stored, whatever the provider. **Fix:** with Local selected the check
  is skipped and the dot reads "not used — Local mode is selected".
  **Test:** `aiStatusDotsLocal369` (fails on the old component).

### D-25 — The document editor had 0 px of width with the Atlas panel open · **Medium** (pre-existing)
- Found by the native suite (Part 28): beside the Notebook's own columns and the
  Atlas panel, the fixed-width outline and drawer took the whole centre column.
  **Fix:** below 640 px the outline hides and the drawer overlays.
  **Test:** `artifactWorkspace369`; **native:** Part 28 passes.

### D-26 — A small edit could silently delete a whole chapter · **High**
- **Live.** "Færðu rafmagnsrof og einangrun lagna fremst í undirbúninginn …" moved
  the two items out of chapter 3, and the model then deleted the emptied chapter —
  heading, its description paragraph, its list — a phase the user had asked for
  in A. Three deletes is under every size threshold, so it applied without a
  preview.
- **Fix.** `assessEditSize` treats a heading that exists before and not after as
  a structural change: a preview naming the section ("it would remove the section
  "3. Framkvæmdir""), whatever the block count. Moving or retitling a chapter
  keeps its heading id and still applies directly.
- **Test.** `artifactToolScope369` "an edit that deletes a whole SECTION is a
  proposal" (both halves).

### D-27 — A miscounted bracket lost the whole turn · **High**
- **Live.** "Bættu stuttum kafla aftast …" arrived as
  `{"tool":"edit_artifact",…,"ops":[{…}]}]}}` — one stray `]`, one extra `}` —
  and the reply was "_(Action could not be completed …)_". The NEXT turn
  ("publish 02") re-sent the edit, which the envelope correctly refused, and
  published.
- **Fix.** `balanceJsonBrackets` (`atlasRuntime/actionFence.ts`) runs only when an
  action block fails to parse: a closer that closes nothing is dropped, closers
  still owed are appended, string contents are never read as brackets, nothing is
  invented; the repair is logged. The repaired call passes every validation a
  well-formed one does.
- **Test.** `actionBlockRepair369` (the live block verbatim, through the real
  `parseToolCalls`).

### D-28 — The same version could be issued as a new document revision · **Medium**
- **Live.** Consequence of D-27: "publish 02" published the unchanged revision,
  so Document 01 and Document 02 were the same content under two labels — a
  reader of 02 expects a change.
- **Fix.** `publish_commit_in` refuses, inside the transaction, a revision that
  already has a publication, naming the document revision it already is. Applies
  to the Publish button and to Atlas alike.
- **Test.** Rust `an_unchanged_version_is_never_issued_again_under_a_new_label`.

### D-29 — The documented model's edit vocabulary · **High**
Each captured live, each a refusal ("Unknown operation", "insert_blocks carried no
blocks") or, worse, a silent misreading:
- `replace_list` / `update_paragraph` (a replace verb + a block-type noun) →
  `replace_block`; the real ops sharing a prefix (`update_table`,
  `update_checklist_item`) keep their own contracts.
- `add_block`, `add_section`, `append_block`, `insert_section` → `insert_blocks`;
  a single `block` is read as a one-block list.
- An insert with NO anchor was placed at the very top, above chapter 1 ("aftast" —
  at the end — arrived with no `afterId`). It now appends at the end; an explicit
  `afterId: null` still means the start.
- **Silent misreading:** the display-format reader's heading pattern ran across
  lines, so "# Frágangur\nbody\n- item" became ONE heading whose title was the
  whole section. The view format is one line per block; several lines are read
  as a body, and a markdown heading line inside a body is a heading.
- A replacement `block` carrying a fresh id of its own was refused ("must carry
  the block with the same id it replaces"); `blockId` names the target, so the
  replacement takes it (build k).
- A link written as `{id: <a row's uuid>}` with no type refused the whole create
  ('unknown type "undefined"'); it is read as a link only for a row the turn showed
  the model, or with an explicit `entityType` + `entityId` (build l).
- Other models, other shapes (run on the final builds to test provider independence):
  Gemini 3.5 Flash sent a whole document as ONE `{"type":"markdown"}` block, named an
  op's target `id`/`targetId` instead of `blockId`, and sent links back as
  `type: "link"`; DeepSeek Direct wrote links with the row in `id` and no `entityId`.
  Gemini 3.1 Flash-Lite, on later builds, used `edit_block`, named a replace's target
  only as the supplied block's own id, and packed several display-format blocks onto ONE
  line ("[blk_new_001] # 2.1 … [blk_new_002] …") — the markers were STORED as text in the
  plan until a block marker became a line break. Gemini 3.5 Flash put heading text under
  `value`. The same row linked twice in a run of links (a lifted marker plus the model's
  own link) printed twice in the DOCX; it is one link now. Op field names are assigned PER operation — a
  move's "target" is its destination, never the block that moves, so an ambiguous
  move is refused rather than guessed (a first, global version of this mapping would
  have moved the wrong block and was corrected before any build shipped it).
  All read now, each by a rule that cannot invent: a markdown body is read like any
  body (emphasis stripped, a rule is a divider), a target name is only a NAME (the
  patch is still validated against real ids), and every link-shaped block goes through
  the one untyped-link rule (a row the model was shown, or an explicit type + id).
- **Tests.** `artifactToolScope369` ("add a section at the end", typed replace
  verbs, the real-op contract, the replacement id, untyped links both ways, the
  markdown document, target names, link-typed and id-only links).

### D-30 — A bare "yes" was unrestricted, and created an RFI nobody asked for · **High**
- **Live.** "Búðu til verkefni fyrir þau atriði sem við þurfum að fylgja eftir."
  (tasks, from the open document) → "Já, búðu þau til." On its own a confirmation
  names no register, so it widened to unrestricted; the model created four tasks
  AND an RFI ("Staðfesting á gólfálagi"). The harness counted tasks only.
- **Fix.** `isBareConfirmation` (a short message that opens with an affirmative
  and names no register or row of its own) inherits the previous turn's envelope
  in the same conversation (`inheritEnvelope`, 30-minute window) — only when
  that envelope was restricted, so "yes" after a question behaves exactly as
  before, and a confirmation that adds its own ask ("Já, og bættu við áhættu …")
  is judged on its own words.
- **Tests.** `writeAuthority369` (recognition both ways; tasks allowed, RFI and
  project refused; the copy is independent; the wiring). The live harness now
  fails a D step in which any register other than tasks grows.

### D-31 — "Tasks from the document" never told the model which document · **Medium**
- **Live.** The instruction said "use `create_artifact_tasks` on the document in
  scope" with no id in sight; Gemini answered that the action items were "not
  available as a readable document", and on the confirmation created tasks one by
  one with `create_task` and invented due dates.
- **Fix.** The open document's identity is injected on a tasks-from-document turn
  exactly as on a publish turn (own project only): "call create_artifact_tasks
  with this id … do not create tasks one by one with create_task".
- **Test.** `artifactPreviewDelivery369`.

### D-32 — "Búðu til verkefnin aftur" was a PROJECT request · **Low**
- **Live.** With the document open, the repeat read "verkefnin" as projects; the
  envelope refused the model's `create_task` calls "because the request named
  project" — the right outcome for the wrong reason, and the wrong reason would
  also have refused a legitimate first request phrased that way.
- **Fix.** With a document open, the definite "verkefnin" / "the tasks" is
  tasks-from-document, so a repeat goes through `create_artifact_tasks`, which
  converges to zero by design.
- **Test.** `capabilityRouter369` (with and without an open document).

### D-33 — A backup restore lost every artifact revision and publication · **Critical**
- **Found by** the restore drill on the copy kept from the final live run — the first
  drill ever run against a database holding an artifact.
- **Root cause.** `backup::restore` retried deferred (foreign-key) rows ONCE. The
  artifact chain is three deep with every child sorting before its parent
  (`artifact_publications` < `artifact_revisions` < `artifacts` < `projects`), so on
  the single retry the revisions were tried before their artifact had landed:
  "artifact_revisions (3 rows): FOREIGN KEY constraint failed". A real recovery would
  have restored every document as an empty shell with no content and no history.
- **Why tests missed it.** The synthetic restore tests had two-level chains; the real
  database had no artifacts until the live runs created one.
- **Fix.** The second pass repeats until a pass inserts nothing (it always terminates).
- **Regression test.** `a_three_level_chain_restores_whole` (its fixture asserts every
  child sorts before its parent, so it fails under a single retry).
- **Proof.** The drill on the same copy: 6,372 rows, 0 rejected; revisions, pointers and
  publications byte-identical; the app's own export file restores completely.

### D-34 — An internal id printed in the formal document · **High**
- **Live** (google/gemini-3.5-flash): the plan's introduction read "…PRÓFUN
  Framleiðslugólf (id: 64a26add-…)", and Document 01 printed the project's UUID —
  the one thing invariant 30's app-owned format promises never to do.
- **Root cause.** The inline-id reader knew only the square-bracket forms the bundle
  itself uses (`[id:…]`, `[task:…]`).
- **Fix.** Round brackets are read too, for id-shaped values only; "(sjá kafla 3)"
  and "(ID: óstaðfest)" are content and stay.
- **Test.** `artifactToolScope369` (the live sentence; bracketed prose untouched).

### D-35 — Two inserts in one patch collided with each other · **High**
- **Live** (google/gemini-3.5-flash): "An inserted block reuses an id that already
  exists" — the APP's own generated ids. `normalizeModelBlocks` restarts its id
  counter per call, so two inserts normalised in the same millisecond received the
  same id; an inserted block re-using an existing id (a move written as insert +
  delete) failed the same way.
- **Fix.** One set of taken ids spans the whole patch (the document's and every id
  already assigned); a colliding inserted block gets a fresh id. `insert_after` /
  `insert_before` with the anchor as `blockId` are read as `insert_blocks`.
- **Tests.** `artifactToolScope369` (insert + delete move; three positioned inserts).

### D-36 — A plan's descriptive sentences were offered as tasks · **High**
- **Live** (DeepSeek Direct): the tasks-from-document preview listed "Hún byggir á
  skráðum verkþáttum, áhættu, fyrirspurn og afurðum verkefnisins." and "Allt sem
  ekki er skráð í verkefninu er merkt Óstaðfest." as MISSING ACTIONS — confirming
  would have created nonsense tasks.
- **Root cause.** `actionExtraction`'s Icelandic verb stems matched any ending, so a
  past participle or adjective ("skráðum", "skráð" — recorded) counted as an
  instruction ("skrá" — record).
- **Fix.** After a stem, an "ð" is accepted only as the imperative "-ðu" ("skráðu",
  "pantaðu"); the infinitive ("Panta krana …") still qualifies.
- **Test.** `artifactActionExtraction` (both sentences out, imperative and infinitive in).

### D-37 — "[object Object]" in the tasks preview · **Medium**
- **Live** (DeepSeek Direct): `create_artifact_tasks` received `items` as objects
  and the answer printed "[object Object]" six times. An object item is read by its
  text (`text`/`title`/`name`/`label`/`content`). **Test.** `artifactToolScope369`.

## Claims that did NOT reproduce

- **Yfirferð → artifact integration.** The 3.69.0 plan names `lib/artifacts/intake.ts`
  and an Yfirferð intake path; **neither exists**. `CatchUp.tsx` has no artifact
  code. What does work: pasting site material into the Notebook chat with the
  artifact open routes to `edit_artifact` with source material present (Test C).
  Invariant 29 ("Yfirferð stays intake, not shadow truth") is therefore true only
  vacuously for artifacts.
- **"Large edits preview … and apply from `ArtifactEditPreview`"** — not reachable
  in 3.69.0 (D-2).
- **"Provenance is written"** — not what was shown (D-14).
- **Autosave "updates the current revision (typing is not a revision)"** — true, and
  that is precisely what rewrote published revisions (D-10).

## Phase 0 authority

- **Universal claim checking.** Answer-centred and correct in shape; now evidence-
  scoped (D-5), quote-aware (D-12), with affirmation claims, and reaching the live
  chat (D-1). Precision was tested as hard as detection (state descriptions, offers,
  questions, conditionals, prohibitions and quoted names do not fire).
- **Fan-out envelope.** Row identity is exact; compound requests widen; prohibitions
  narrow; cross-project duplicate references refuse (D-6).
- **Correction-history isolation.** Replayed turns and the rolling summary both
  exclude `claim_correction` (D-9).
- **Verified confirmation integrity.** The channel is still one a model cannot write
  to (`metadata.verifiedConfirmations` → `data-verified`); it is now also delivered
  live for model-driven writes (D-1). Native: `artifact-journey` `1-verified`.

## Capability routing

- **Project chat / global chat.** Global chat with a named project creates in THAT
  project (native step 1); an unresolvable name creates nothing anywhere (step 2).
- **Notebook.** The open artifact is surface context for edit/publish; an open
  document of another project is never edited (D-8).
- **Yfirferð.** No artifact integration exists (see above).
- **Ambiguity.** "Fix this" with nothing open answers in chat; "Lagaðu þetta" with a
  document open edits it; "Nei, ég meinti hitt" never acts.
- **Fast-path interaction.** The 3.69.0 fix holds: a work-product request is never
  taken by the CRUD fast path; the turn is classified once.

## Artifact persistence

| Behaviour | Result |
|---|---|
| Create | Reads back the same document; unknown project creates nothing (Rust tests + native). |
| Edit | Appends exactly one revision; targeted patches keep block ids. |
| Autosave | Draft: in place. Published: appends a working revision (D-10). |
| Revision / restore | Restore appends, never destroys; flushes pending typing first. |
| Restart | Content, full history, publications, sources and link labels reopen after a real process restart (native session 2). |
| Concurrency / stale state | CAS on every write; conflict UI; clean-editor adoption (D-11). |

## Structured editing

- **Atomicity.** Any invalid op refuses the whole patch; a malformed table row is a
  refusal, not an exception; the caller's patch is never mutated.
- **Block validation.** Renderer and Rust both validate; empty draft blocks are left
  out of a save rather than failing it.
- **Large-edit preview.** Decided by the app; delivered (D-2); honest text (D-3);
  revalidated at apply (base revision + lifecycle).

## Project knowledge

- **Context selection.** Per artifact type, bounded per section and per bundle, the
  rows the request is about first.
- **Project isolation.** Native: the other project's same-numbered RFI never reached
  the request. Live: see below.
- **Source manifest.** Exactly what was shown plus what the document links.
- **Semantic entity grounding.** Links are validated against the project at write
  time; labels resolve live; no id is ever printed.

## Canonical write integration

- **Action extraction** is deterministic and identity-based (D-16).
- **Preview.** `extract_artifact_actions` writes nothing.
- **Exactly-once.** Native step 7: a repeat creates zero; no PROJECT is created for
  "verkefni".
- **Write envelope.** Tasks-from-document authorises TASKS in the artifact's
  project, and nothing else (D-6).

## Professional publication

- **Transaction sequence** and **failure injection** — D-13 (Rust tests with a
  trigger at each stage: nothing published, no file left).
- **Revision immutability** — D-10; native step 6.
- **Document storage** — file under the project notebook's library folder, a
  `knowledge_base_documents` row, an `artifact_publications` row with the SHA-256
  of the bytes; native asserts the file on disk IS the recorded hash.
- **Verified confirmation** — from the committed read-back only.

## Visual document QA

Rendered by Microsoft Word 16 (COM, read-only open) to PDF and inspected:

| Document | Pages | Result |
|---|---|---|
| Short (checklist, callout, link) | 1 | Logo, navy rule, meta table, ☒/☐ glyphs, callout marker, footer "01 · date · Blaðsíða 1 / 1". |
| Long (12 chapters × subsections) | 17 | Correct pagination and footer ("Blaðsíða 17 / 17"); **D-18 found here** and fixed. |
| Wide table (9 columns) | 1 | Fits the page; cells wrap; empty cells print *Óstaðfest*. |
| 90-row table | 3 (after margins) | Header row repeats on every page; no split rows. |
| Icelandic typography | 1 | áéíóúýþæöð / ÁÉÍÓÚÝÞÆÖÐ, „gæsalappir“, en/em dashes, m², kN/m², 1.234.567 kr., 15.10.2026 — all correct. |

The live publications (Test E and revision 02) were rendered the same way — see
*Live provider acceptance*.

## Live provider acceptance

Driven by `.e2e-tauri/atlas-acceptance-artifacts.mjs` against the built release
binary on a COPY of the real database (Telegram neutralised, conversations cleared,
the borrowed WebView2 localStorage restored, the run's library folder removed), with
**Gemini 3.1 Flash-Lite** — invariant 11's model — writing the content. Provider
facts crossed the WebView boundary as booleans only; no key was read into Node.

| Run | Binary | Result | What it found |
|---|---|---|---|
| i | build i | A, C (no writes), D, E, F, G-01 passed; B/C/G edits refused | D-22 (edits could not name blocks) |
| j | build j | 33/35 — C and G-02 failed | D-26, D-27, D-28, D-29 (captured with an in-page tap of the provider exchange) |
| diag | build j | 34/35 — the confirmation turn created an RFI | D-30, D-31, D-32 |
| k | build k | 34/35 — only C failed | the replacement-id shape (fixed in `23800d5`) |
| l | build l | A refused whole, the rest cascaded | links written as `{id: <row uuid>}` with no type (fixed in `84b569b`) |
| m | build m | 34/35 — only B failed | B named a block id that never existed (`_e`, extrapolated from `_0…_d`); refused whole, nothing changed |
| n | build n (+ restore fix), **via OpenRouter** | 34/35 | one request arrived as two verified edits — the harness's "exactly one revision" was stricter than the contract (relaxed) |
| o | build o, via OpenRouter | **35/35 ✅** | — |
| p | build p, via OpenRouter | **35/35 ✅** | — |
| q | build q | 31/35 | "edit_block"; a move without a readable destination; an OpenRouter **429** mid-answer (limitation 12) |
| r | build r | 34/35, then **35/35** on the tapped rerun | a replace named its target only as the supplied block's id |
| s | build s | 34/35 | several display-format blocks packed on one line — markers STORED as text (fixed) |
| t | build t | 35/35 on one of two runs | a `task_list` type; the other models found D-36 and D-37 |
| **u** | **build u (final)** | **35/35 ✅ twice** | — |

On the final build u (twice), and on o and p: A created the plan in the right project with no destination question,
three phases, 7 recorded sources and the app-verified line; B applied a targeted
patch (15/15 block ids kept); C changed **no register row** (compared by content —
status, owner, date, priority) and kept "Við stefnum á föstudag" a plan, not a fact;
D created tasks only (**no RFI, no risk**), a repeat created none, and the creation
was confirmed by the verified line; E published Document 01 whose bytes match the
recorded SHA-256, with its library row and no internal id in the DOCX; F reopened
content, full history, sources and link labels after a real process restart; G
published Document 02 of a **later** revision with Document 01 byte-identical; no
other project's 134 rows changed. Turn times 2.4–6.5 s on build u.

**What the model still does its own way, recorded rather than hidden:** in D it
created the tasks with plain `create_task` and due dates it inferred, not through
`create_artifact_tasks` (the envelope held — tasks only); and on build m one edit
(B) named a block id that had never existed — it extrapolated `_e` from the ids
`_0 … _d` it was shown (verified in the kept copy: revision 1 never held it). The
patch was refused whole and nothing changed; on build k the same step applied. On
the final build every turn of both Flash-Lite journeys applied correctly; across ALL
runs, every turn either applied correctly or was refused with its reason, and every
authority boundary held.

The configured OpenRouter model (`openai/gpt-5.6-luna`) was run earlier for provider
independence: it writes no action blocks, so it created nothing and the app said so.

## Cloud model guidance — measured on this workload

Every model below was run through the SAME live journey (35 checks: create, targeted
edit, messy site notes, tasks exactly-once, publish 01, restart, edit + publish 02,
isolation), from inside the built app, on a copy of the real database. Prices are
OpenRouter's live catalogue (USD per 1M tokens in / out); a real Atlas turn carries
~8–12k input tokens, so the input price dominates.

| Model (route) | Live journey (35 checks) | Turn time | Price in / out per 1M | ≈ per turn |
|---|---|---|---|---|
| **`google/gemini-3.1-flash-lite`** (OpenRouter) | **35/35 on builds o, p and u (twice)**; on t one of two runs 35/35 | 2.4–6.5 s | $0.25 / $1.50 | ~$0.003 |
| `google/gemini-3.5-flash` (OpenRouter) | **35/35 on build u**; earlier builds surfaced the shapes D-29/D-34/D-35 (fixed) | 2.6–10.7 s | $1.50 / $9.00 | ~$0.018 |
| `deepseek-flash` (DeepSeek Direct) | 34/35 and 22/35 on build u — twice answered that it "had no tools" although every request carried the catalogue (verified by tap); `checklist_item` refused | 8–20 s | $0.15–0.30 / $0.60–1.20 (time of day) | ~$0.002–0.0035 |
| `z-ai/glm-5.3-flash` (OpenRouter) | 5/35 — announced the plan and never created it (44 s) | 20–44 s | $0.15 / $0.50 | ~$0.002 |
| `openai/gpt-5.6-luna` (OpenRouter — **the currently configured model**) | writes no action blocks at all: creates and edits nothing | — | — | — |

**Recommendation.**

1. **Primary: `google/gemini-3.1-flash-lite` through OpenRouter, on paid credit.** The only
   model that passed the whole document journey repeatedly, the fastest, and it is
   invariant 11's documented model. The Gemini FREE tier is the unreliable part (per-minute
   and per-day caps), not the model — paid Flash-Lite costs about a third of a cent per
   turn. A long day of Atlas use (~300 turns) is about $1.
2. **Step-up / second choice: `google/gemini-3.5-flash` through OpenRouter.** Passed the
   whole journey on the final build and writes somewhat richer plans, at ~6× the price and
   ~2× the latency. Worth it for heavy document work; not needed for everyday turns.
3. **Keep a Gemini Direct key configured** as well: "cloud backs up cloud" falls back to it
   automatically when OpenRouter refuses a request before any output (a rate limit
   mid-answer is deliberately not spliced — see limitation 12).
4. **Not recommended for Atlas today:** DeepSeek Direct (cheap, but slower and it
   intermittently decides it has no tools), GLM 5.3 Flash (announces instead of acting),
   and GPT-5.6-luna (no action blocks — switch away from it).

These are measurements on this workload with this app, not a benchmark certification:
two to four journeys per model. Invariant 11 is unchanged.

## Local mode

Run live on the final binary (`atlas-acceptance-artifacts.mjs --local`, build u, a copy
of the real database, provider set to the fully local stack):

- **It created nothing** — 0 artifacts — and said why: authoring the document needs the
  cloud model; it offered the plan as a chat answer instead.
- **It made no cloud call.** The AI-requests ledger holds exactly one row for the turn,
  `llamacpp`; no OpenRouter, Gemini or DeepSeek row.
- By construction and unit test: `create_artifact`/`edit_artifact` are not in the local
  catalogue (D-17), and the header status dot no longer calls the cloud (D-24).
- Honest limits (13): the turn took **300 s** on this CPU and its Icelandic was poor in
  places.

## Lifecycle

| State | Result |
|---|---|
| Active | Create, edit, publish allowed. |
| Frozen | Create refused; edit and publish by TITLE from global chat refused (D-8); read allowed (native step 3); a preview proposed while active and applied after freezing is refused (step 5). |
| Closed | Same gate as Frozen (`artifactLifecycleRefusal` via `blockMutationForProjectId`); `lifecycle-ui.mjs` passes through the real controls. |
| Reopened | Writes allowed again (native step 5 reactivates and continues). |
| Restart | The frozen project is still refused after a process restart (native step 9). |

## Security

- **Independent code review.** `artifact_publish_commit` writes only under
  `<app_data>/library/<kbId>/` with a sanitised single-component file name
  (`sanitize_library_file_name`, allow-list); the KB id is validated as a real row;
  no model-supplied path reaches the filesystem. All SQL is parameterised; `LIKE`
  prefixes escape with an explicit `ESCAPE`. Block text is escaped by the renderer
  (`xmlSafe`, `esc`); the model never supplies markup, SQL or a path. The print path
  is unchanged (sandboxed iframe, `containsExecutableMarkup`). No new Tauri
  capability. Harness hygiene: the live harness never reads a key into Node (booleans
  only cross the WebView boundary), neutralises Telegram in its copy, and restores
  the borrowed WebView2 localStorage.
- **DeepSweep reconciliation.** `scripts/deepsweep-scan.mjs` on the final tree: 77
  rules, **210 canonical findings, 0 requiring review** (98 scanner false positives,
  87 intentional, 12 test-only, 9 documentation, 4 dev tooling) plus 1,323
  third-party licence notices (git-ignored driver download) and 187 worktree
  duplicates. Six are new against the 3.68.1 ledger — a non-security `Math.random`
  block id, three English-prose "SQL" false positives, two test-only matches — all
  classified. Ledger: `docs/deepsweep-ledger-2026-09-25.csv`.
- **New root causes.** Two are AUTHORITY defects rather than classic security ones —
  the unrestricted document-turn envelope (D-20) and the unscoped bare confirmation
  (D-30): each let a model write to a register the user never asked to change. Both
  fixed, both reproduced live first. None of the others is security-relevant. One isolation gap recorded:
  `GUNNARS_DB_PATH` isolates the database but not the library folder, so every
  native harness that publishes writes into the user's real `library/` (the artifact
  harnesses now clean up after themselves; the older suites still do not).

## Backup / restore

Run against a COPY kept from the final live run (it holds a real artifact with three
revisions and two publications): `GNN_DRILL_DB=<copy> cargo test backup::restore_drill
-- --ignored --nocapture --test-threads=1`.

- **First run: FAILED** — 3 revisions and 2 publications rejected (D-33).
- **After the fix: 4/4 drills pass.** 74 tables / 6,372 rows exported and restored,
  **0 rejected**; register status distributions preserved; migrate-then-restore passes;
  the app's own export writes a file that restores completely and idempotently; artifact
  revisions, current-revision pointers and publications preserved **byte-for-byte**.

## Performance

- **Live turns, final build u (Flash-Lite via OpenRouter):** create 4.2–5.7 s, targeted
  edit 3.0–6.5 s, site update 4.1–4.3 s, tasks 3.0 s, publish (render + library + record +
  read-back) 2.4–3.0 s, reopen after a restart 5.1 s, edit + publish 02 5.7–5.9 s.
  Gemini 3.5 Flash: 2.6–10.7 s. DeepSeek Direct: 8–20 s.
- **Native, 400-block document (`artifact-journey`):** create 52 ms, read 22 ms,
  autosave 66 ms, open in the editor 2.1 s, publish 273 ms; app boot 2.0 s.
- A local llama.cpp call of ~6–7 s appears once after each app start: the start-up warm-up
  of the local model (limitation 8), not part of any turn.

## Tests audited

- `artifactEditTool.test` asserted only the tool result → added the claim-check
  assertion on the real text and a non-vacuity test of the old wording.
- `artifactPublish.test` case 3 asserted "Nothing was changed" after a COMMITTED
  publication → rewritten around the transactional contract.
- `artifactDocumentQa.test` had `if (name !== '06-mixed' || true)` → removed.
- `doubleToolExecution.test`'s premise ("the stream yields the finished response")
  was true only of the fast paths → pinned by `artifactPreviewDelivery369`.
- Native Part 26 proved the verified line on a FAST-path create only → the artifact
  journey proves it on a MODEL-driven create.
- `smoke.mjs` could not run without Python → `node:sqlite`.

## Full gates

On the final source `e58253d` (built as **build u** via `build.ps1`,
`Gunnars Notebook_3.69.1_x64-setup.exe`):

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run` | **3,145 passed**, 5 skipped, 0 failed (182 files) |
| `cargo test -- --skip export_bindings --test-threads=1` | **179 passed**, 0 failed, 7 ignored (the drills) |
| Backup drill on a copy holding a real artifact | **4/4** — 6,373 rows, 0 rejected, artifact revisions byte-identical (after D-33) |
| `npm run lint` | **0 errors** (2,576 standing `no-explicit-any` warnings) |
| `npm run lint:ps1` | 17 scripts clean |
| DeepSweep rescan | 210 canonical findings, **0 requiring review** (+1,323 third-party licence notices counted, 187 worktree duplicates); ledger `docs/deepsweep-ledger-2026-09-25.csv` |
| Native `artifact-journey` | **50/50** across a real process restart |
| Native `smoke` (`npm run test:e2e:tauri`) | **passed** |
| Native `lifecycle-ui` | **passed** |
| Native `atlas-e2e` | **28 scenarios, 254 assertions, passed** |
| Native `day-in-the-life` | **passed** |
| Live journey, Gemini 3.1 Flash-Lite via OpenRouter | **35/35 twice** on build u |
| Live journey, Gemini 3.5 Flash | **35/35** on build u |
| Live `--local` | nothing created, no cloud call |
| Every commit type-checks alone | yes (tsc on each commit's tree in a temporary index) |

**Cleanup, verified:** the live database is byte-identical to the fingerprint taken at the
start (`gunnars.db` 91D0F2…, 49,934,336 bytes; `-wal` A06F74…; `-shm` 03EA6C…); every
copy of it was deleted; the user's library folder is identical to its starting state (four
E2E test folders removed); 258 temporary test databases removed; no app, driver or model
server left running. (A `scripts/needle` benchmark process started on 2026-09-22 is still
running; it predates this review and was left alone.)

## Remaining limitations

Stated plainly, none of them hidden behind a green gate:

1. **Yfirferð has no artifact integration.** The 3.69.0 plan's `intake.ts` does
   not exist. Site material pasted into the Notebook chat with a document open is
   the working path (Test C); invariant 29 holds for artifacts only because there
   is no second path to hold it on.
2. **Model output is open-ended; the app's tolerance is finite.** Every live
   failure shape captured in this review is read now (D-21, D-22, D-27, D-29), and
   anything still unreadable is REFUSED with its reason — never half-applied. A
   new shape from a future model will surface the same way: an honest refusal,
   then a fix. The fake-model suite cannot find these; only a live turn can.
3. **The configured OpenRouter model (`openai/gpt-5.6-luna`) writes no action
   blocks.** It answers in prose and the app correctly reports that nothing was
   created. It cannot author a document here; Gemini 3.1 Flash-Lite, the
   documented model (invariant 11), can.
4. **Explicit Local cannot author a document.** `create_artifact`/`edit_artifact`
   are not advertised to the 4B (D-17): authoring a structured professional
   document is a long write it cannot do reliably. Local says so and creates
   nothing. Reading a document works; publishing is the workspace's Publish button,
   which involves no model and works in every mode (`publish_artifact` is not offered
   to the local model).
5. **Tasks "from the document" may be created by the model, with its own dates.** The
   deterministic path (`create_artifact_tasks`) sets no due date and converges to zero on
   a repeat. Live, Gemini created the tasks with plain `create_task` instead, with due
   dates it inferred from the plan — the envelope kept it to tasks only, and the verified
   line reported each one, but the dates are the model's reading, not a stated fact.
6. **`GUNNARS_DB_PATH` isolates the database, not the library folder.** Every
   native harness that publishes writes files into the user's real
   `library/<kbId>/`. The two artifact harnesses remove what they created; the
   older suites (`smoke`, `atlas-e2e`) still leave their test notebook's folder
   behind (removed by hand after this review's runs).
7. **`atlas-e2e.mjs` does not restore the WebView2 profile it borrows**; the two
   artifact harnesses do.
8. **The local model is warmed at every start, in every provider mode**
   (`App.tsx` → `warmupEssentialModel`, one token, ~6.5 s on this CPU). By design —
   the autonomous loop's engine defaults to local — but it is a local model call in
   a cloud session, and the AI-requests ledger shows it as one.
9. **`toolExecutor.ts` (9,451 lines) and `agentController.ts` (5,650) grew
   further.** The model-output readers added here are pure functions that belong
   in `lib/artifacts/`; moving them is a refactor this review did not take on.

10. **A live model occasionally names a block that does not exist.** On the final
    build Gemini extrapolated a block id from the sequence it was shown. The app does
    not guess which block was meant: the whole patch is refused, nothing changes, and
    the user asks again. Readable, never corrupting — but it costs a turn.
11. **Each model writes structure its own way, and new ways keep appearing.** Twenty-odd
    shapes were read during this review (D-21, D-22, D-26–D-35); the last run of each
    candidate model still found one more (DeepSeek's `checklist_item` inserted after a
    checklist). Every unread shape is REFUSED whole with its reason — nothing corrupts —
    but it costs the user a turn. The widest-tested model (Flash-Lite) is the one to use.
12. **A rate limit that arrives mid-answer ends the turn.** "Cloud backs up cloud" switches
    provider only when the failure comes before any output; once the model has begun
    (even a hidden action block), two providers are never spliced together, so the turn
    ends with the honest provider error (seen live: an OpenRouter 429 on build q).
13. **Explicit Local is honest but slow and rough.** It created nothing and made no cloud
    call, but the one local turn took 300 s on this CPU and its Icelandic was poor in
    places. Local is a fallback for reading and short questions, not for documents.

## Verdict

**CERTIFIED WITH LIMITATIONS.**

Every gate passes on the final binary, the whole live journey passes twice with the
documented model, and every authority boundary held on every live run of every model:
no register row changed from pasted material, no unrequested register was written, no
document was created or published on a turn that did not ask for it, no refused write was
announced as done, no other project was touched, and a backup now restores what it backs
up. The architecture of 3.69.0 is sound. What it lacked was a live model and a real-data
drill — 16 of the 37 defects in this review (D-20–D-23, D-26–D-37) were found only by
one or the other, and every one of them had passed the whole fake-model suite.

The limitations are real and listed: above all (11) each model writes structure its own
way and a new way still turns up — always refused whole, never corrupting, but it costs
a turn; use the model that was tested widest (see *Cloud model guidance*). Yfirferð has
no artifact path (1), and the local model cannot author documents (4, 13).

## Commits

Separated by root cause; each commit's tree type-checks on its own. All pushed to
`origin/feature/atlas-pm-workflows`.

| Commit | Root cause |
|---|---|
| `aabfc02` | agentController.ts recovered from its Windows-1252 write (encoding only) — D-4 |
| `239cbe0` | the artifact domain: immutable published revisions, CAS, one-transaction publication, section emptiness, the section-removal preview — D-10, D-11, D-13, D-18, D-26, D-28 |
| `6aa06c5` | claims, the write envelope and routing scoped to what they are about — D-5, D-6, D-7, D-12, D-20, D-23, D-30, D-32 |
| `3f266c1` | the model path delivers its response; the tools read what a real model writes — D-1, D-2, D-3, D-9, D-14, D-21, D-22, D-27, D-29, D-31 |
| `f72c9fc` | explicit Local no longer calls the cloud for the status dot — D-24 |
| `ae6020c` | the native artifact journey and the live-provider acceptance harnesses |
| `23800d5` | a replacement block takes the id of the block it replaces |
| `27aec60` | lint fix in a test |
| `84b569b` | a link written without a type is a link to a row the model was shown |
| `495844e` | the restore retries until no progress, so artifact revisions survive — D-33 |
| `331d44a` | ids in round brackets; inserts colliding with each other; insert_after/before — D-34, D-35 |
| `cbbbbe8` | a whole document sent as one markdown block |
| `f93d887` | version 3.69.1 |
| `72de6a5` | an op's target under another name; a link sent back as type "link" |
| `4fd602c` | an entity_reference with the row in `id` and no entityId |
| `0c36b64` | op field names read PER operation (a move's "target" is never the block that moves); `edit_block` |
| `ff1c085` | a replace names its target by the supplied block's own id |
| `8d4ee27` | display-format blocks packed on one line; "value" headings; duplicate links |
| `e58253d` | participles are not actions; task items as objects; two block shapes — D-36, D-37 |
| release | release notes (CLAUDE/AGENTS/GEMINI), architecture record, this review, BUILD/APP status, the DeepSweep ledger |

