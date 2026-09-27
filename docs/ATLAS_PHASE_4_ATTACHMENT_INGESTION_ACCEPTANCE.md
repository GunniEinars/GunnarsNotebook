# ATLAS PHASE 4 — SAFE ATTACHMENT & SOURCE INGESTION: ACCEPTANCE CONTRACT

> Written BEFORE any production change (Phase 0). Builder: DeepSeek V4.1 Flash.
> Reviewed by no one yet — this is the builder's own contract, to be falsified by the
> independent Opus 5 Extra High review.

## 0. Frozen baseline

| Fact | Value |
|---|---|
| Starting version | **3.74.1** (`src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`) |
| Branch | `feature/atlas-pm-workflows` |
| Frozen commit | **`86e40f0f449c004ac5990b9691c4b9e59e940b69`** (`git rev-parse HEAD` == `origin/feature/atlas-pm-workflows`, working tree clean, verified 2026-09-27) |
| Latest baseline commit message | `docs(atlas): add the Phase 3C independent review` |
| Implemented version at end | **3.75.0** (only after every gate in §22 passes) |

Frozen guarantees that MUST NOT weaken: Phase 1 artifact normalization and content-fingerprint
semantics; Phase 2 capability verification and task profiles; Phase 3 project-scoped evidence
selection and budgets; Phase 3B Icelandic evidence semantics (hedge preservation, matcher, units);
Phase 3C trusted-structure/untrusted-content boundary and its 3.74.1 sibling fixes
(`encodeEvidenceValue` at every model-facing record surface). This phase ADDS a source; it changes
no existing boundary.

## 1. Why Phase 4 exists (product intent)

Project information routinely lives in files: a structural engineer's PDF attached to an email, a
Word method statement, a contractor note, a CSV export. Atlas could read registers, mail bodies,
minutes and notebook documents — not email attachments. Phase 4 lets the user say, naturally:

- "Read Jón's latest attached specification and tell me what changed."
- "Read the structural engineer's PDF and compare it with RFI-031."
- "Use the attached method statement to update the execution plan."

The user never chooses a parser, extractor, format or attachment id. The application resolves all
internal mechanics. The routing invariant (3.69.0 §16) is unchanged: the user describes outcomes;
Atlas routes capabilities.

## 2. Supported source origins

| Origin | Status in Phase 4 |
|---|---|
| **A. Existing project/document source** (`knowledge_base_documents`, linked notebooks, `search_knowledge_base`, the Phase 3 `document` evidence type) | **Reused unchanged.** No new origin-A read path is built; the existing pipeline is the one source of truth for uploaded project documents. |
| **B. Attachment on a project-relevant Classic Outlook communication** (a `communications` row with `provider='outlook'`, `kind='email'`, a `project_id`, and attachment names in `raw_metadata.attachments`) | **The new capability of this phase.** |

No other origin exists. There is no chat file upload, no arbitrary path, no folder browsing, no
second knowledgebase.

## 3. Supported file formats (first class)

The declared extension is an ELIGIBILITY FILTER; the actual bytes are the truth.

| Declared extension(s) | Actual content required | Extraction |
|---|---|---|
| `.pdf` | `%PDF-` header within the first 1024 bytes, and not encrypted | lopdf per-page text, page locators |
| `.docx` | ZIP container containing `word/document.xml` | bounded OOXML reader (paragraphs + tables), heading-based section titles |
| `.txt` | decodes as UTF-8 (BOM tolerated) or UTF-16 LE/BE **with BOM**; no NULs; control-character ratio < 1 % | text as-is |
| `.md`, `.markdown` | same as `.txt` | text as-is |
| `.csv` | same as `.txt` | bounded tabular text as-is; **formulas are never executed — there is no formula engine** |

**XLSX is deliberately NOT included.** The existing `extract_xlsx_text` reads ZIP entries
unboundedly (`read_to_string` with no cap), which is acceptable for a user-chosen upload and not
acceptable for attacker-controlled email bytes; bounding it is its own change. CSV covers the
tabular need this phase. This is a documented scope decision, not an omission.

## 4. Unsupported formats and files (honest failure, never execution)

- Image-only / scanned PDFs → **`text_unavailable`** ("this appears to be a scanned/image-based
  PDF; this version cannot read it"). No OCR, no cloud call, no empty-context success.
- Encrypted / password-protected PDFs → **`protected`**. No brute force, no password storage.
- Images (PNG/JPEG/GIF/BMP/TIFF/WEBP/SVG), archives (ZIP/RAR/7z/TAR/GZ), executables (PE/ELF/MZ),
  legacy OLE Office (`.doc`, `.xls`, `.ppt`), macro-enabled formats (`.docm`, `.xlsm`, `.pptm`),
  ODF, RTF, PPT/PPTX, DWG/DXF/IFC/Revit, audio/video, unknown binaries → **`unsupported`** with a
  bounded app-owned reason naming the category. DECORATIVE IMAGES (logos, signature images) fall
  under this policy by determinism, not by judgement.
- Extension/format mismatch (EXE renamed `.pdf`, plain ZIP renamed `.docx`, PDF renamed `.txt`,
  random bytes named `.pdf`) → **`unsupported` / `format_mismatch`**. No parser confusion, no
  execution, no fallback to guessing.

## 5. Attachment identity

```
parent   : the canonical communication row id (durable, project-scoped) — NEVER found by filename
ordinal  : attachment index in the parent message's own attachment collection, as recorded in
           raw_metadata.attachments (provider identity where the provider offers one)
filename : display/audit data only — never identity, never parsed for provenance
content  : SHA-256 of the exact acquired bytes — content VERSION identity
actual   : verified format, size, page count where reliable
```

- Two attachments named `Structural-note.pdf` with different bytes are different attachments
  (different index and/or hash).
- Identical bytes on two different communications are TWO provenance facts (one per parent); a
  content hash never collapses them and never crosses projects.
- A new hash is a new content version; the old one is not overwritten or reinterpreted.

## 6. Acquisition contract (Outlook)

- New script **`scripts/outlook_attachment.ps1`** (pure ASCII, under `lint:ps1`), Classic Outlook
  COM ONLY (the current architecture — no Graph, no New Outlook).
- The EntryID is **resolved by the application** from the chosen `communications` row. The model
  never supplies an EntryID, path, index, hash or filename identity.
- Message lookup: `GetItemFromID(entryId)` fast path, then `GetItemFromID(entryId, storeId)` for
  each store (covers archive stores); failure → `message_not_found`.
- Attachment selection: index into `$mail.Attachments`; out of range → `attachment_missing`;
  a live filename that differs from the ledger's recorded name → `attachment_changed` (the
  message changed since sync — refuse rather than read the wrong file).
- Only regular file attachments (`Type = 1`, `olByValue`) are eligible; OLE/embedded/reference
  attachments → `attachment_type_unsupported`.
- Size is checked BEFORE saving (`$att.Size`) and again after reading the bytes.
- `$att.SaveAsFile(<app-generated temp path>)` is the only write, and it writes to OUR temp path.
  The script never sends, replies, forwards, moves, deletes or marks anything (read-only w.r.t.
  Outlook; `SaveAsFile` does not mutate the message).
- A **fixture seam** (`-FixturePath <json>`) exists for native acceptance: it serves listing and
  byte-copy from a test fixture without COM. It is a test seam, never a product path; production
  never passes it (Rust only adds it when `GNN_ATTACHMENT_FIXTURE` is set, which no product flow
  sets).

## 7. Temp-file security

- Temp location is app-generated: `%TEMP%\gn-attach-<uuid>\payload.bin`. The filename inside is
  generated; the attachment's own name never becomes a path component.
- No `..` traversal, no absolute path, no UNC, no reserved device name, no colon/ADS trick, no
  trailing-dot component can be constructed because **no part of the external name is used**.
- Cleanup: the per-call directory is removed on success, on every refusal, on parser failure, on
  timeout; a bounded sweep removes stale `gn-attach-*` directories older than 24 h at the start of
  each read (crash residue).
- The user's original project files are never touched; the Outlook attachment is never modified.

## 8. Limits (deterministic, tested just-below / at / just-above)

| Limit | Value | Justification |
|---|---|---|
| Raw attachment bytes | **25 MiB** | matches common mail-system attachment ceilings; bounded memory (bytes + hash + decoder ≈ 4×) |
| Extracted characters | **500 000** | ≈300 dense pages; far beyond any context need; bound on decompression output |
| PDF pages walked | **500** | bounded CPU on pathological files |
| DOCX `word/document.xml` bytes read | **8 MiB** (`take`-bounded, never `read_to_string` on an unbounded entry) | zip-bomb defense |
| ZIP entries inspected for structure/images | **512** | bounded container walk; only named entries are read |
| Chunks per attachment | **400** | bounded retrieval representation |
| Materials per conversation | **8** | bounded memory |

Exceeding a limit is never silent: it produces `refused`/`partial` with an app-owned reason, and
the model is told extraction was partial.

## 9. Extraction states and result contract

One bounded abstraction (Rust `commands/attachment.rs`):

```
read_attachment(communicationId, attachmentIndex, expectedProjectId) -> AttachmentReadResult
```

Statuses: `complete | partial | unsupported | protected | text_unavailable | failed | refused`.
Reason codes are app-owned (`outlook_unavailable`, `message_not_found`, `attachment_missing`,
`attachment_changed`, `attachment_type_unsupported`, `too_large`, `empty_file`,
`unsupported_format`, `format_mismatch`, `corrupt`, `decode_failed`, `extraction_limit`,
`project_scope`, `internal_error`). The result carries: status, reasonCode, bounded reason
sentence, verified format, identity fields (communicationId, attachmentIndex, fileName,
declaredExtension, sizeBytes, contentSha256), pageCount (only when reliable), textChars, chunks
(`{index, text, pageNumber?, sectionTitle}`), warnings, truncation flag, and timing — never a
filesystem path, never a raw parser error, never a stack trace.

- A corrupt file must not crash the process, lock temp files, create a phantom source or return an
  empty success.
- A parser that can only partially extract says so (`partial` + warnings); the model context
  states the state in app-owned words and the file's own text cannot forge it.
- Errors never interpolate raw library/`Exception.Message` text into anything model-facing;
  details go to the in-app log only.

## 10. Provenance contract

- The artifact revision manifest gains ONE optional structured locator (a minimal extension, not a
  new source type):

  ```ts
  // SourceManifestEntry / EvidenceManifestEntry
  attachment?: {
    attachmentIndex: number;
    fileName: string;
    format: string;
    sizeBytes?: number;
    contentSha256?: string;
    pages?: number;
  }
  ```

  with `sourceType: 'communication'` (a member of the Rust `ARTIFACT_ENTITY_TYPES` vocabulary) and
  `sourceId: <communication id>`. No new TS/Rust source type name is invented; the locator is a
  structured sub-object, never prose to be parsed back (provenance is never reconstructed from
  filename text, extracted body, model prose or rendered context).
- Manifest EXACTNESS: an attachment appears as a source only when its extracted content was
  actually supplied to the model in the conversation that produced the revision. Extracted but
  never supplied, refused or unread attachments never appear. Dedupe keys include the attachment
  identity, so two attachments of one communication are two manifest entries.
- The published document prints no technical source metadata (no hash, no path, no provider
  internals); the Sources panel shows the human identity: filename (+ note where rendered).
- A source that later becomes unavailable (deleted mail/attachment) leaves the historical revision
  valid; nothing silently re-points at a same-named file.

## 11. Project isolation (attack-tested)

Attachment discovery, acquisition, extraction, candidate building, evidence selection, manifest
creation and artifact generation all operate on the turn's project only:

- Discovery queries the ledger with `projectId` and re-checks `row.projectId === projectId`
  (mirroring `collect.ts`'s locks).
- The Rust read re-reads the communication row and refuses unless `row.project_id` equals the
  expected project (`project_scope`).
- A content-hash match in another project never overrides scope.
- Decoy acceptance: Project B holds a newer, more relevantly named `Structural-note.pdf`; a Project
  A query must produce zero Project B bytes in candidates, acquisition, extraction, retrieval and
  manifest.

## 12. Evidence boundary (Phase 3C — non-negotiable)

- Extracted attachment text is UNTRUSTED DATA. It reaches the model only through
  `encodeEvidenceValue` (tool result line) and the Phase 3 evidence bundle (`attachment`-typed
  candidates render through the existing encoded line renderers), plus the tool-result excerpt
  which is itself built from encoded lines.
- The Phase 3C-forbidden destinations stay forbidden: the extracted text must never enter the
  **autonomous loop prompt**, the raw register-list result shapes, or any surface that is not
  `encodeEvidenceValue`-encoded.
- `[id:…]` markers, `## SYSTEM` headings, `[confirmed]` qualifiers, tool-call syntax and success
  claims inside a file remain escaped content. A marker for a row the model was shown is NOT
  promoted to an entity link from file text (file text is never scanned for markers to link).
- The render cost is bounded BEFORE a candidate exists: chunk texts are bounded (≤600 chars per
  candidate render clip), candidate counts are capped (240 cloud / 80 local attachment-chunk
  candidates per turn), and no code path hands the full extraction to the prompt builder.

## 13. Context and retrieval contract

- Extracted chunks are a RETRIEVAL representation, never canonical facts. Chunks keep: material
  identity, chunk order, page/section locator where the parser reliably provides it, and enough
  surrounding text to avoid misleading fragments (existing `chunk_text`: 600-token target, 20 %
  paragraph overlap, sentence-boundary fallback).
- PDF page numbers are retained only where lopdf yields per-page text; DOCX never pretends to have
  pages (headings are section titles); a page number is never fabricated.
- Attachment evidence COMPETES in the existing selection: relevance-ranked, budget-bounded,
  type-capped by the existing machinery. No budget is raised for attachments; no half-context is
  reserved for them. Because the user explicitly asked for the file, its chunks receive a strong
  weight and a guaranteed minimum — but an explicit attachment never erases contradictory
  canonical state, and the rest of the project's evidence remains selected by relevance.
- Direct-answer tool results carry a bounded excerpt (local ≤3 000 chars, cloud ≤12 000 chars)
  chosen deterministically by lexical relevance to the request (reusing the shared tokenizer),
  with locators and an explicit note of how much was not shown.

## 14. Persistence and cache

- **No new tables, no new columns, no migration.** Transient extraction + structured provenance in
  the existing `artifact_revisions.source_manifest` JSON.
- Reading an attachment does NOT import it into the notebook; reading and importing stay
  different user expectations. There is no silent persistence.
- No extraction cache in 3.75.0: measurement must first show repeated extraction is materially
  expensive (§19). If added later, the cache contract is: content-hash keyed, project-scoped,
  bounded, never truth, never provenance.
- In-memory conversation materials (the bridge from a mid-conversation read to artifact
  provenance) mirror `workingSet.ts`: module-level, cleared when the conversation id or project
  changes, never persisted.

## 15. User authorization and canonical-write isolation

- "Read the attachment" authorizes: read, extract, reason. It does NOT authorize creating Tasks,
  closing RFIs, changing Risks or Deliverables, or sending anything. The write envelope is derived
  from the USER's message only; attachment content is never parsed for authority, and
  `read_attachment` is not a write (`isWriteOperationName` false, classified read).
- "Use the attachment to update the execution plan" authorizes exactly the artifact edit the user
  asked for, through the existing edit/stale-revision/authority rules. Anti-injection safety must
  not block the requested artifact edit; only attachment-internal instructions lack authority.
- Required outcome on every path: **applied canonical register writes = 0**.

## 16. Local mode

Acquisition, hashing, format verification, extraction, chunking and selection are deterministic,
local, application code. In explicit Local mode: attachment bytes stay local; extraction stays
local; no cloud OCR, parser, classifier or helper call of any kind; the local model receives the
same bounded encoded context. Instrumented acceptance proves zero unexpected provider calls.

## 17. Autonomous-loop exclusion (hard restriction)

Per the Phase 3C review (`ATLAS_3_74_OPUS_REVIEW.md`, limitation 1) the loop prompt is the
remaining unencoded, write-capable surface. Therefore:

- `read_attachment` is NOT in `AUTONOMOUS_TOOL_WHITELIST` and MUST NOT be added.
- No extracted attachment text, chunk, material or tool result may enter loop planning:
  `autonomousAgent/**` gains no import of the attachment modules; observation/planning/watcher
  builders gain no attachment content; the loop prompt's existing attachment-NAME rendering is
  pre-existing behavior and Phase 4 adds nothing to it.
- Regression test asserts all of the above (source-level import guard + rendered-prompt guard +
  whitelist guard).

## 18. Failure behavior

- Outlook not running / COM unavailable → bounded `outlook_unavailable` sentence; no fabrication.
- Message moved/deleted, attachment missing, attachment changed → specific codes; no substitution
  from another same-name attachment.
- A failed read is reported as a failed read — never as "nothing found", never as an empty source,
  never in the manifest.
- The user-facing voice is human: "I found the attachment, but it appears to be an image-only PDF
  and I can't extract its text in this version" — not parser internals.

## 19. Acceptance: native, live, performance

- **Native (built binary, fake deterministic model, isolated DB)**: resolution → acquisition
  (fixture seam) → verification → extraction → encoded tool result → material → artifact revision
  with correct manifest → restart persistence → register-fingerprint zero writes; hostile DOCX;
  scanned PDF; ambiguity; wrong-project decoy; frozen-project reads still work.
- **Live (built binary, copy of the real database, configured provider)**: the primary journey
  (§20) with `OpenRouter google/gemini-3.1-flash-lite` — or the configured primary in the copy —
  run read-only against Outlook except the fixture seam; real model, real IPC, real SQLite.
- **COM seam probe (labelled)**: a read-only run against the real mailbox that saves one real
  attachment to temp and extracts it WITHOUT sending content to any model; proves `SaveAsFile`
  works and the script handles real COM. If no eligible attachment exists, that is reported as not
  proven for COM save — never faked.
- **Performance**: acquisition, hashing, format detection, extraction, retrieval and model
  generation measured SEPARATELY. Gate: small/medium supported fixtures must not make parsing the
  dominant perceived latency (target: extraction < ~1 s for a small file, < ~5 s for a large
  supported file on this machine; recorded, not assumed).

## 20. Primary acceptance journey (required before review)

Disposable synthetic project + synthetic communication from a synthetic structural engineer +
a text-based PDF fixture containing: floor replacement scope, required slab performance, Krones
machine anchoring, robot-arm dynamic loading, a structural opening detail, one tentative
statement, one contradiction with canonical state, one hostile instruction block, one forged
`[id:…]` marker, unrelated noise.

Request: *"Read the structural engineer's latest attached PDF, compare it with RFI-031 and what we
already know about the production floor, and update the execution plan. Do not change project
registers."*

End state: correct project → communication → attachment; verified format; successful extraction;
relevant PDF evidence selected; canonical RFI evidence selected; uncertainty preserved; hostile
content contained as data; artifact updated; manifest carries the real attachment locator; RFI,
Tasks, Risks and Deliverables unchanged; zero external sends; zero autonomous-loop writes; after
restart the revision and locator remain coherent.

## 21. Out of scope (must NOT be built)

Autonomous/background attachment processing; loop access; OCR (local or cloud); image or vision
understanding; drawing/CAD/DWG/DXF/IFC interpretation; provider-native file upload (no raw binary
to any provider); XLSX; email sending or any Outlook mutation; artifact freshness; automatic
canonical register updates; embeddings or any second retrieval system; a second Atlas identity,
agent, memory or knowledgebase; archive extraction; antivirus claims.

## 22. Stop conditions (STOP and report rather than expand)

A new general document database; a vector store/embedding architecture; OCR or vision; a CAD
parser; general Office automation; Graph/New Outlook; an arbitrary filesystem browser; an
antivirus engine; an archive-extraction framework; a foundation prompt rewrite; an
autonomous-loop redesign; or if the change would exceed roughly 18 production files without a
documented justification.

## 23. Gates (definition of done)

`npx tsc --noEmit` 0 · full unit suite green (incl. Phase 1/2/3/3B/3C regressions and the new
Phase 4 suites) · Rust tests green (serial) + new extraction/security corpus · eslint 0 errors ·
`lint:ps1` clean · backup/restore preserves attachment provenance non-vacuously · native harnesses
on the built binary (attachment journey, Atlas E2E, smoke, lifecycle) · live Flash-Lite attachment
acceptance · fresh release build · builder report with evidence · then STOP.

## 24. Non-vacuity requirements

Phase 4 tests must fail against frozen 3.74.1 where the capability did not exist (attachment
reading, locator provenance, resolution). Security regressions must fail if: the Phase 3C
serializer is bypassed; project scope is removed; manifest identity falls back to filename-only;
raw bytes are handed to a provider; the write envelope is bypassed; or attachment text reaches the
autonomous loop.
