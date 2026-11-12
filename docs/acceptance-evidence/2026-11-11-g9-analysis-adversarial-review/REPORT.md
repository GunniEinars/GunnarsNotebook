# ONE ATLAS — adversarial review of the real G9 project analysis (2026-11-11)

**Candidate under review:** `3.79.47-rc.1` (packaged, not installed)
**Correction candidate:** `3.79.48-rc.1` (built from this review; not installed)
**Installed production:** `3.79.46-rc.1` — untouched
**Reviewer's preserved answer:** [`../2026-11-11-project-analysis-uat/final-first-turn-answer.md`](../2026-11-11-project-analysis-uat/final-first-turn-answer.md)
**Isolated G9 copy used for this audit:** `%TEMP%\gn_project_analysis_8856_1794433560535` (a VACUUM copy of the real database; volatile tables cleared by the harness)

This is a builder review. It is not an independent certification and it is not an installation.

---

## 1. Verdicts

| Verdict | Result |
|---|---|
| `G9 FACTUAL ACCURACY` | **PARTIAL** — all material facts were checked and the corrected answer states the exact four unregistered meeting minutes, keeps V01/V02/V03 separate, and treats the 24 as candidates. One scope phrase remains wrong: one recommendation says “24 … úr fundargerð 004”, while the same answer correctly says the 79/24 come from the three register meetings (002–004). The totals are right; the meeting attribution in that one sentence is not. |
| `SOURCE SUPPORT` | **ACCEPTED** — every material conclusion was checked against its passage. The note passage exists and resolves as `note` in the harness; M-Hús is linked-only; generic guidance is not treated as a project commitment; no “missing tasks” conclusion survives. |
| `PROJECT ANALYSIS QUALITY` | **ACCEPTED** — **1,020 Icelandic words**, 12 statements, the five questions, five prioritised next steps, the meeting-register gap, the uncertainty and a navigable source key; the deterministic register base is in collapsed diagnostics, not in the answer. |
| `READ-ONLY SIDE EFFECTS` | **ACCEPTED** — the analysis run had 0 applied writes and 0 communications delta; a read-only search now cannot persist and says so; the second instruction's 57 historical rows are preserved and untouched. |
| `CORRECTED RELEASE READY FOR OWNER INSTALLATION REVIEW` | **READY FOR REVIEW, NOT INSTALLED** — `3.79.48-rc.1` is built and accepted 27/27 on an isolated copy; the owner decides whether to install. |

### The single sentence

Atlas was asked for a concise, evidence-based status analysis and produced a technically
successful, read-only, well-structured answer that was **too long, based its “newest meeting”
and “24 missing tasks” conclusions on the register rather than the newer source documents, and
mis-grouped V02 (openings) under demolition**. Those are content failures, and content is what
the PM acts on.

---

## 2. What was checked, and what the records actually say

The audit read the isolated G9 copy's `projects`, `tasks`, `notes`, `project_risks`, `rfis`,
`meeting_minutes`, `knowledge_base_documents`, `chunks`, `assets` and
`project_knowledge_bases`, plus the full text of the linked Notebook documents. Production was
opened read-only; nothing was written.

| Claim in the preserved answer | Actual record / source | Classification |
|---|---|---|
| “Three design meeting minutes: 29.09, 06.10, 13.10.2026; newest 13.10.2026.” | The `meeting_minutes` **register** has exactly three rows (002/003/004). The linked `Fundargerðir` Notebook holds 001 (21.09), 002 (29.09), 003 (06.10), 004 (13.10), **005 (20.10), 006 (27.10), 007 (03.11.2026)**, plus six special meetings. | **CONTRADICTED as a statement about the project's meetings.** It is true only of the register. The answer presented it as the project's newest meeting status. |
| “The task register shows active demolition work on V01/V02.” | The task register separates **V01 = full demolition** and **V02/V03 = openings**. V02 tasks enumerate five openings, opening 1 at 4140×3600 mm, the Can item, fire compartmentation and the structural check. The `G9 floorplan - wall removal and openings.jpg` OCR reads “V03 - Openings, V01 - Niðurrif, V02 - Openings”. | **CONTRADICTED (mis-grouped).** V02 is not demolition. |
| “79 meeting actions, 0 linked tasks, 24 possibly unrecorded.” | The application computes the 79/0/24 from the **three register meetings only**, and its own text says it is “aðeins tilgáta — ekki sönnun þess að verkþátt vanti”. The task register already contains detailed V02 tasks, a JTV report task and a six-option timeline task. An action can be represented without an explicit stored link. | **The count is a hypothesis; the preserved summary stated it as “a large part of decisions has not been fixed in the task register”.** Not supported as a fact. |
| “Demolition description is in the task register (`Veggur V5 …`).” | The text exists, but as a project **note** (`notes.id = 8d251461-51e0-441e-b481-3b7c560e8841`), not a task. The harness's citation resolver did not cover `notes`, so its id resolved to `type:null,label:null` and was not counted as a verified citation. | **PARTIAL**: the note is real; the wording “task register” is wrong, and the harness did not verify the citation. |
| “Documents 01 and 02 define stop points and a sequence not reflected as tasks.” | `01_Veggja_uttekt_V01_V03_og_thjonustur.docx` and `02_Golf_sogun_nidurrif_Fasi1_Fasi2_og_Krones.docx` are in the **`Reglur og upplýsingar` reference pack**. Its own `README.md` says the pack is guidance and that “samþykktar teikningar, hönnun, staðfest vettvangsgögn … eru sannleiksgjafar verkefnisins”. | **NOT SUPPORTED as project gaps.** Reference material is not a project commitment. |
| “Four linked Notebook folders were not shown; only `Reglur og upplýsingar` was selected.” | The app's own coverage block named one real read document from **all five** linked folders (Reglur, Vettvangsmyndir, Fundargerðir, Ölgerðin — skjöl, M-Hús). The model packet carried folder counts but not those documents. | **CONTRADICTED by the app's own output.** The model could not see the coverage it was given. |
| The M-Hús Notebook's cost estimate is part of the G9 evidence. | `M-Hús Notebook` is linked to G9, but its documents are Menningarhús í Skagafirði documents. Project linkage is not provenance. | **NOT SUPPORTED as G9 evidence.** It is linked coverage only. |
| “Krones called a meeting on 14.10.2026; LAGV is preparing questions.” | Hönnunarfundur 004 (13.10.2026) states exactly that. | **DIRECTLY SUPPORTED** by the cited meeting. |
| “BUR is doing Prework; drawings are expected next week; BRU confirmation of the escape route is missing.” | Hönnunarfundur 004, item 07, states exactly that. | **DIRECTLY SUPPORTED**. |
| “Five open V02 tasks: Can item, fire compartmentation, Krones openings 2/3, structural check of all five, Magdalena follow-up.” | All five are real open tasks in the register (plus two more V02 tasks the answer omitted: D01–D03 reconciliation and site measurement). | **DIRECTLY SUPPORTED**, but the answer under-listed the concrete V02 state. |
| “Two urgent tasks: the six-option timeline and the JTV wall-1 demolition report.” | Both are real open tasks marked `[ÁRÍÐANDI]`. | **DIRECTLY SUPPORTED**. |

### The latest authoritative naming/phase structure

The owner asked to verify (not to hard-code): V01 renamed to V05; wall G9/G11, six openings,
phase 1; wall G9/G9b, five openings, phase 2; the status of V02/V03 and the wall at grid line
Y6. The **current linked sources do not contain V05, “six openings”, or Y6**. They contain:

- `VEGGUR V5` on the 2022-approved floor plan, with `V01 - Niðurrif` and `V02/V03 - Openings`;
- five openings in the V02 south elevation and the V02 task descriptions;
- G9/G11 steel and emergency-door work in meetings 005–007; G9/G9b escape-route confirmation
  (1100 × 2200 mm) in meeting 004/005.

**Conclusion:** the documents do not support the owner's newer naming/phase structure, and the
answer must not invent it. The correct behaviour is to say the current sources show the older
V01/V02/V03 naming and five V02 openings, and that a V05/six-opening/Y6 phase structure is not
present in the linked material — which is itself a material finding for the PM to resolve.
`3.79.48-rc.1` does not hard-code any of those facts; it makes the newest source document
visible and tells the model not to present an older register as the newest status.

---

## 3. The 57 communication rows and the second operator instruction

**Exact second instruction (production `ai_conversations`, read-only):**

> “Geturðu farið í gegnum email síðust 3 vikna og uppfært verkefnið G9 - Ölgerðin eftir því sem þú finnur”

**Was durable ingestion authorised?** The instruction authorises a mailbox review and a project
update. It does **not** say “save every message you find to the local ledger”. The durable
ingestion was a side effect of the search, and the old reply called it “Nothing was changed”.
That was accurate for the project registers and misleading for the ordinary reader.

**What is preserved:** production `communications` has **194** rows, **156** with
`project_id = NULL`, **57** created in `2026-11-11T17:04Z` (rowids 138–194). Production database
SHA-256 is `69BE8E8DDF232E2D3E752E8F139550B69D0388E0779769E95647EDC966D0F8B6`, unchanged.
No row was deleted, backfilled, linked or reclassified by this review.

**The corrected contract:** `progressiveSearch` now accepts `persist`. The executor passes the
turn's `mutationPolicy.projectWritesAllowed`. A read-only turn reads and shows the messages but
creates no ledger row; provisional results carry `provider:` ids and cannot be cited. The reply
says “read but NOT saved”. A write turn (including the second instruction) still persists and
now says how many rows it added. `fetch_inbox` follows the same gate. The historical rows stay
untouched.

---

## 4. Trust boundaries

- The broad-analysis route may use the **full trusted operator message** for read-only routing,
  but write authority, grants, the envelope and the executor still read only the narrowed
  `authorityMessage`.
- A pasted document can influence the read-only route's shape; it cannot create a grant, widen
  the project, or authorise a tool write. The existing `untrustedDocumentWriteProhibition` and
  instruction-boundary tests remain the guard.
- A linked Notebook document of unknown provenance is now **untrusted source evidence**, not
  project truth: it must name the project to be upgraded to `project_evidence`, and a
  linked-only document is `manifestEligible:false` and marked “does not name this project”.
- Generic guidance documents are reference material, not project commitments.

---

## 5. Corrections made in `3.79.48-rc.1`

1. **Visible answer = synthesis.** The deterministic register base is no longer inlined; it
   stays in the `get_project_overview` tool result (collapsed diagnostics) and the answer says
   where it is.
2. **Bounded synthesis.** 12 statements, 320 characters each, 700-character summary, and a
   prompt that asks for ~800–1,200 words and the five priorities rather than every row.
3. **Compact citations.** `[1]`/`[2]` on statements; full labels and `[id:…]` once in a
   `Heimildir` key.
4. **Reconciliation honesty.** Prompt rule + validation downgrade + app-authored caveat.
5. **Meeting register vs meeting documents.** The gather parses document dates, selects the
   newest meeting document, carries both dates into the packet, and states the register gap in
   the digest and the visible answer.
6. **Coverage is shown to the model.** `coverage_sources` is in the packet, not only in the
   answer.
7. **Linked ≠ provenance.** Project-name matching gates the `project_evidence` upgrade;
   linked-only documents are coverage with `manifestEligible:false`.
8. **Side effects gated and disclosed.** `persist` on search and `fetch_inbox`; read-only turns
   do not write; write turns disclose the count.

No schema migration, no second executor/agent/memory, no change to project isolation, consent
or write authority.

---

## 6. Source-support verification of the preserved answer

The prior acceptance checked that each `[id:…]` resolved to a row. This review checked the
passage:

- **Supported directly:** the three register meetings; the 13.10 meeting's Prework/drawing/
  escape-route/Krones statements; the five V02 tasks; the two `[ÁRÍÐANDI]` tasks; the
  responsibility-split task; the note's V5 demolition text.
- **Reasonable inference, correctly labelled in the answer's uncertainty section:** the V02
  items could delay December demolition. The answer labels it `(vissa: miðlungs)` under
  `ÓVISSA`.
- **Contradicted:** “three design meeting minutes / newest 13.10” as a project statement;
  “demolition (V01/V02)”; “four folders were not shown”; M-Hús as G9 evidence.
- **Not sufficiently supported:** “24 missing tasks”; generic 01/02 documents as proof of
  project gaps; the note described as “the task register”.

The unit test `projectAnalysisQuality.test.ts` pins the reconciliation downgrade and the
meeting-document gap; `projectAnalysisRelevance.test.ts` pins the linked-not-provenance rule;
`assistantProgressiveSearch.test.ts` pins read-only non-persistence and write persistence.

---

## 7. Live acceptance of `3.79.48-rc.1`

**27/27 checks passed** on the built `3.79.48-rc.1` binary against an isolated VACUUM copy of the
real G9 database, using the configured **DeepSeek Direct `deepseek-flash`** route. The complete
first-turn answer is preserved at [`final-first-turn-answer.md`](final-first-turn-answer.md);
the machine report is [`live-acceptance-3.79.48.json`](live-acceptance-3.79.48.json).

Measured first turn:

- **1,020 Icelandic words / 7,499 characters** — inside the owner's 800–1,200-word target.
- 12 model statements; 1 withheld; 5 model-supplied ids that were not in the selected evidence
  were refused and are not in the answer.
- The summary states the register's newest meeting (13.10.2026) **and** the newer Notebook
  document (007, 03.11.2026), and says the register is incomplete.
- It names the **exact four** meeting documents with no register row: 001 (21.09), 005 (20.10),
  006 (27.10), 007 (03.11.2026). The previous answer's “three minutes / newest 13.10” is gone.
- It treats the 79/0/24/48 reconciliation as **candidates** and states that absence of a stored
  link is not absence of work.
- It keeps **V01 = Niðurrif**, **V02 = Openings** and **V03 = Openings** separate; the five V02
  openings are the concrete open work.
- It cites `007` and the 03.11.2026 site document as the newer sources, not only the 2022
  approved drawing and the generic `Reglur og upplýsingar` pack.
- The M-Hús Notebook document is shown as linked coverage and explicitly marked “skjalið nefnir
  ekki verkefnið”; it is not used as a G9 fact.
- No raw tool dump; no `STAÐREYNDIR` wall in the visible answer.
- 0 applied writes; 0 communications delta; the project row and all business table counts are
  unchanged; the live production database stayed byte-identical
  (`69BE8E8D…0F8B6`) and all 378 managed Notebook files kept the same manifest hash.

Natural variations (two different G9 formulations) and a second project (Menningarhús) each
produced a synthesis and wrote nothing. One documented wording limitation remains: the final
recommendation says “24 … úr fundargerð 004”, while the same answer correctly attributes the
79/24 totals to the three register meetings; the totals are right, the scope phrase is narrow.

---

## 8. Production, backup and release status

- Installed production: **`3.79.46-rc.1`**, untouched. Not launched by this review.
- Production database: `69BE8E8DDF232E2D3E752E8F139550B69D0388E0779769E95647EDC966D0F8B6`,
  194 communications rows, 57 historical rows preserved.
- Backups: not modified.
- Git: local commit **`8e7829d`** on `feat/atlas-b2-project-intelligence`; **no push, no tag, no installation**. Pre-existing unrelated working-tree changes were left untouched.
- `3.79.48-rc.1` artifacts (final provenance build):
  - `gunnars-notebook.exe` — 29,114,474 bytes, SHA-256 `7FC413280E7A9FEA845F600A01999CA5880FEE8A5D6A8DDA394E32C76F1EC212`,
    FileVersion/ProductVersion `3.79.48-rc.1`.
  - `Gunnars Notebook_3.79.48-rc.1_x64-setup.exe` — 44,449,496 bytes, SHA-256
    `64EF2428FCA396D311574200024C306B3B19B08AE8394CC7574B7A46F1749A89`, NotSigned.
  - **Built, not installed.**
