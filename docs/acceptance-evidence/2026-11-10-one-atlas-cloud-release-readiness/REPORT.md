# ONE ATLAS — cloud-first release hardening and owner UAT readiness

Date: 2026-11-10
Scope: close the remaining cloud acceptance gap, verify release-candidate provenance and installation
status, finish the PDF file-tool corrections as a separate increment, and run the final review gates.
This is a **builder acceptance**, not an independent review or a certification.

## Verdicts

- `CLOUD-FIRST CROSS-PAGE ACCEPTANCE PASSED`
- `WINDOWS INSTALLER EXECUTION UNVERIFIED`
- `UNIFIED EXPERIENCE READY FOR OWNER UAT` — **with the explicit caveat that installation itself has
  not been executed; use the backup-first owner runbook in the archive.**
- `PDF FILE TOOL READY FOR SEPARATE REVIEW`

## Gate 1 — cloud-first cross-page acceptance

Both runs used the REAL application, an isolated synthetic database, the configured production
route (`openrouter` / `deepseek` / `deepseek-flash`, DeepSeek Direct) and the real provider. Credentials
were copied as ciphertext only; outbound messaging was neutralised; production data was never
written.

### Release-candidate run (`3.79.42-rc.1` binary, staged with its required WebView2 loader)

`.e2e-tauri/one-atlas-entrypoints-live.mjs` — **43/43 checks, 0 failures.**

| Entry point | Cloud calls | Consent scope | Conversation identity | Result |
|---|---|---|---|---|
| Dashboard | 2 DeepSeek, 2 success | portfolio (no project) | `default-main-chat` | listed the synthetic project among active projects; no write |
| Calendar meeting | 2 DeepSeek, 2 success | project `P` | `default-main-chat::P` | found the synthetic meeting on the project's schedule; no write |
| Notebook dock, two linked folders | 2 + 1 DeepSeek | project `P` | `nb_<kbA>::P` | both documents named; project source scope selected; no write |
| Project Detail | deterministic overview (0) + 1 live analysis + 1 live write | — | `default-main-chat::P` | exactly one canonical task created and read back from SQLite with owner + date; operation log + applied write |

Navigation persistence and a process restart preserved the task and both conversations. The
production database was byte-identical before and after.

### Final-source run (`3.79.43-rc.1` rebuilt binary, final hashes)

The same harness passed **43/43** on the final binary. The only remaining warmup row appeared as
`request_type: 'warmup'` (not `chat`), which is the attribution fix below.

### Genuine DeepSeek Direct calls and outcomes

- Dashboard: 2 requests, 2 success, `stream_chat`, `reportedModel: deepseek-flash`,
  `modelIdentityVerified: true`.
- Calendar: 2/2 success, same identity.
- Notebook: 2/2 + 1/1 success; both linked folders were searched; the first turn returned search
  results instead of synthesising (model-quality finding), the bounded retry produced the two-source
  answer.
- Project Detail: deterministic overview (by design, no model) + 1/1 analysis + 1/1 write, all cloud
  legs on DeepSeek.
- PDF annotation: 4 requests, 4/4 success on the natural request; 29/29 native checks.

### Local / fallback accounting

- The six `local / ingest_worker` rows in earlier ledgers are **not local LLM inference**. They are
  the ingest worker's deterministic document-processing timing rows (`request_type` = the job type,
  e.g. `ingest_pdf`), emitted while chunking/embedding uploaded DOCX. They are background processing.
- The single `llamacpp / qwen3.5:4b` row was the **foreground-model startup warmup**, a real local
  generation but not a chat answer. The `3.79.43-rc.1` runs reproduced it as
  `request_type: 'warmup'` in the same first-use window; the RC predates that label and records it as
  `chat`, which is why it could look like a silent cloud fallback. The fix is `requestTypeOf` in
  `models.ts` plus `requestType: 'warmup'` at the warmup call site, and `localWarmupAttribution.test.ts`
  pins the mapping.
- No cloud request silently fell back to local text generation in any acceptance turn. Every
  operator-facing answer carried `route: 'cloud'`, `provider: 'deepseek'`,
  `reportedModel: 'deepseek-flash'`; the local row ran concurrently and was classified, not counted
  as the answer.
- Explicit Local remains available and unchanged.

### Remaining cloud limitations

- Only the configured DeepSeek Direct route was live-exercised in this pass. OpenRouter-hosted
  DeepSeek 1017, Gemini Direct and explicit Local were not re-run live.
- Model quality remains variable: the Notebook first turn can list search results instead of
  synthesising; a bounded retry produced the two-source answer. Some earlier plans omitted owners or
  dependencies (recorded in prior evidence).
- Dashboard and project status questions may take the deterministic app-authored route; that is a
  feature, not a cloud failure. The live cloud read from Project Detail was separately proved.
- The historical unsolicited chat turn remains **origin-unresolved**. No new evidence was found in
  this pass and no root cause is claimed.

Reports:
`docs/acceptance-evidence/2026-11-10-one-atlas-entrypoints/live-deepseek-entrypoints-3.79.42-rc.1.json`
and `.../live-deepseek-entrypoints.json` (final `3.79.43-rc.1`).

## Gate 2 — Windows release readiness

### Exact candidate

| Field | Value |
|---|---|
| Version | `3.79.42-rc.1` |
| Source HEAD | `4dafd5f5b3d2e3b556f6409c684c161e56ce59d9` |
| Source tree | `a618a1d4af6f84c2ca2679027328731eb11f45eb` |
| Build inputs | clean at record |
| Installer | 10,005,754 bytes, SHA-256 `D2A97D4F4002807A881ED13CB07F7B399385EFC255010747EEEFC16966937F5A`, FileVersion/ProductVersion `3.79.42-rc.1` |
| Standalone executable | 28,777,841 bytes, SHA-256 `E4F17F1ED0512CCC43EFB2BFE78F5B8A4109F5DCAE076A0C4029576717470FA0` |
| Required runtime file | `WebView2Loader.dll`, 160,320 bytes, SHA-256 `8427B1FC58EC707813E5C0A51EB5D69397BB333250A7B891BE4D3B123F1E0F1C` |
| Signature | NotSigned |

The standalone is **not self-contained**: it needs the loader beside it. The loader was added to the
archive (the exe/installer hashes did not change); the installer bundles it.

The archived RC files were verified directly by SHA-256 and size against the manifest. Note:
`node scripts/release-provenance.mjs verify release-archive/v3.79.42-rc.1/PROVENANCE.json` now
reports drift because the worktree has moved to the `3.79.43-rc.1` increment and the verifier compares
the **current build-output path**, not the archived copy. The archived RC executable is unchanged
(`E4F17F1E…FA0`); the drift is the next increment's build, not a change to the RC archive.

`git grep "annotate_pdf" 4dafd5f -- src src-tauri scripts` returns **nothing**. The PDF increment is
uncommitted and is not in the RC.

### Installation result

**NOT EXECUTED. No fresh-install or upgrade test is claimed.** Exact blocker:

- Windows Sandbox is not installed (`WindowsSandbox.exe` absent);
- Hyper-V services are absent/stopped and the non-elevated session cannot enable them;
- WSL is not installed;
- no third-party hypervisor, VM image or disposable Windows profile exists;
- the only profile is production.

No 7-Zip or other NSIS extractor is available, so payload extraction was not performed either; the
installer is verified by hash, size and embedded version only.

What **was** exercised at application level: the `3.79.42-rc.1` binary booted against a consistent
copy of the production schema-45 database, read the existing settings row (`openrouter` / `deepseek` /
`deepseek-flash`), decrypted the copied provider credential and ran live turns. That proves
schema/settings/credential compatibility at boot; it does **not** prove installer file replacement,
upgrade-in-place or rollback. Pre-existing conversation survival was not tested because the isolated
copy deliberately clears the conversation tables; new conversations and Notebook associations did
survive navigation and restart.

- **Fresh-install result:** NOT RUN (no disposable environment).
- **Isolated-upgrade result:** NOT RUN (no disposable environment).
- **Backup/rollback verification:** procedure only — the runbook defines the verified snapshot,
  first-launch checks and rollback path; it has not been executed against production, and no
  production data was touched.

A precise, backup-first owner procedure was written to
`release-archive/v3.79.42-rc.1/OWNER_UPGRADE_RUNBOOK.md`: verified snapshot (DB + salt + managed
files + counts/integrity/FK checks), hash verification, current-user install, first-launch checks
(route, schema, counts, Notebook associations, conversations, a read and one canonical write,
restart) and rollback. **Do not install without explicit owner authorisation.**

The installed `3.79.41-rc.1` (28,719,063 bytes, SHA-256
`92F144EC30E748FAACCBCCC14A38C152FB722B5A88A00168AC7EB91B8547B186`) was not launched, modified or
replaced.

### Can owner UAT safely begin?

Yes, **backup-first and with the installer-execution caveat**. The candidate's application behaviour
is live-accepted on an isolated copy of the real database; the installer itself must be exercised by
the owner following the runbook. If any first-launch check fails, the documented rollback restores
the prior version and the snapshot.

## Gate 3 — PDF file tool (separate increment)

The increment is built as `3.79.43-rc.1` and archived under `release-archive/v3.79.43-rc.1/` with
`PROVENANCE.json` recording a **dirty worktree** (the increment is uncommitted) and
`buildInputsClean: false`. It is **not** the release candidate and is **not installed**.

Final artifacts: exe 28,902,566 bytes SHA-256
`8D0A4BC859D925207E53859440223ADAFCA0BBD8A566FDEAC641E566BE7D61C2`; installer 10,028,256 bytes
SHA-256 `FE7940A015893D347540B60B88C958B101B119E58D78FBB5DD85600B886BEBF5`.

The final binary was rebuilt after every behavioural change and the **29/29 PDF** and **43/43
entry-point** runs were repeated on it. A later line-ending-only normalization of the Rust file (to
pass `git diff --check`) compiles identically and does not change the artifact's behaviour; it is not
a source-behaviour delta.

### A. Authoritative file facts — fixed

`atlasRuntime/verifiedFileFacts.ts` reads the APPLIED `annotate_pdf` metadata and replaces a
model-authored page-size/page-count claim that contradicts the verified facts. Parenthetical
fragments are replaced whole; placement pairs are not touched; the response carries
`verifiedFileFacts`. The final live answer now states **1190 × 842 pt** and does not contain the
wrong `190 × 842` pair. Guard: `verifiedFileFacts.test.ts` (non-vacuous; replays the live text).

### B. Implementation boundary — verified

Quoted task titles do not trigger the deterministic file route; retrieved/pasted document text is
content, not instruction, and derives no annotation grant (`fileRequest.test.ts` exercises
`splitInstructionAndContent` + `resolveChatMutationAuthority`). The final native binary includes the
source-only classification/permission fixes and the verified-facts guard.

### C. Windows execution dependency — bounded plan

The worker script is embedded; the runtime is external. The Rust boundary tries
`GUNNARS_PDF_PYTHON`, `GUNNARS_PYTHON`, the known WindowsApps interpreter and bare
`python`/`python3`, and its refusal names the install command. `scripts/pdf/check_worker.ps1` is a
read-only preflight (`READY` with versions here: Python 3.12, PyMuPDF 1.27.2.3, Pillow). The smallest
practical distribution follow-up is a frozen `annotate_source.exe` resolved first by the same
boundary; no second implementation and no cloud file service. The installed-app dependency is not
bundled and is not claimed to be.

### D. Work Products integration — implemented

The output remains a Notebook document and is now also a revision of the existing Work Product series
`pdf_annotation_v1:<project>:<source>`. The revision manifest names the original source and the
generated file; blocks carry the annotation, page, placement, verified size and check list; the
artifact stays `draft`; a re-run for the same output is idempotent; a link failure is reported
without hiding the filed file. Live evidence: `art_…`, revision 1, both source ids, draft, and the
Work Product named in the answer.

### Native evidence

- PDF live on the final `3.79.43-rc.1` binary: **29/29** — real file/worker, source byte-identical,
  geometry/text/render checks, Notebook filing, Work Product revision, restart persistence,
  production DB byte-identical, no contradictory measurement.
- Cross-entry-point live on the same binary: **43/43**.

### Remaining file-tool gaps

Text callout only (no redline/batch/layers); the Work Product points at the Notebook document (no
formal publication of the annotated PDF); Python + PyMuPDF + Pillow remain external; DOCX/XLSX/PPT
not started. Ready for a **separate review**, not for merging into the RC.

## Gate 4 — final source and test review

- **TypeScript:** `npx tsc --noEmit` **0 errors**.
- **Full renderer suite:** **9,716 passed / 1 failed / 25 skipped** (608 files: 590 passed, 1 failed,
  17 skipped). The single failure is the pre-existing `markdownIntegrity` U+000C control character in
  `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md:122:52`; it is untouched
  and unrelated. The suite was re-run after the final lint-only edits and reproduced the same single
  failure (590 files passed). No load-sensitive failure occurred in either run.
- **Focused suites after the final edits:** 164/164 across `verifiedFileFacts`,
  `localWarmupAttribution`, `annotatePdf`, `fileRequest`, `pdfAnnotationController`,
  `pdfAnnotationRequest`, `claimCheck`, `sourceEncoding`.
- **Rust:** focused `commands::knowledge` tests **84 passed / 0 failed / 3 ignored**, including the
  keyword/retrieval and visual-source boundaries. The full Rust suite was not re-run; the Rust change
  is the interpreter-candidate helper plus the dependency message, covered by the focused run.
- **ESLint:** changed TS files **0 errors** (standing `no-explicit-any` warnings only).
- **PowerShell:** `npm run lint:ps1` **20 clean** (the new preflight is now in the gate).
- **Version identity:** `node scripts/version-consistency.cjs` OK for `3.79.43-rc.1`; the archived
  `3.79.42-rc.1` remains `3.79.42-rc.1`.
- **Cross-page context / consent / conversation identity / project isolation / meeting first turn /
  task persistence / native startup+restart:** the entry-point harness exercised Dashboard, Calendar,
  Notebook and Project surfaces, project-bound and portfolio consent, distinct conversation identities,
  navigation and restart persistence, and exactly-once task creation. The Notebook two-folder turn
  used both linked folders. Source-document project isolation is covered by the Rust
  `document_source_in` refusal tests (unlinked notebook → `not_authorized`) in the focused run.
  **Not re-run in this pass:** Clear Chat revocation/30-minute expiry (previously accepted 45/45 in
  the cloud-consent harness), the meeting-source deterministic first-turn link (previously accepted
  4/4 live runs and unchanged by this increment), and cross-project live retrieval isolation
  (previously accepted in the document-lifecycle harness). They are cited, not claimed as re-proven
  here.
- **Historical unsolicited chat turn:** still unresolved; no new evidence, no root-cause claim. It is
  not counted as fixed or explained.

## Final deliverables (summary)

### A. Cloud-first closeout

Genuine DeepSeek Direct calls and successful outcomes: Dashboard 2/2, Calendar 2/2, Notebook 2/2 +
1/1, Project Detail 1/1 analysis + 1/1 write, PDF 4/4. All answers attributed cloud with
`reportedModel: deepseek-flash`. Dashboard, Calendar, Notebook-two-folder and Project Detail are
accepted. Remaining cloud limitations are above.

### B. Windows release readiness

RC `3.79.42-rc.1`, HEAD `4dafd5f`, tree `a618a1d`, installer and executable hashes recorded; fresh
install and upgrade **not executed** (no disposable environment); backup-first runbook supplied;
installed `3.79.41-rc.1` untouched. Owner UAT can begin with the backup-first procedure and the
explicit installer-execution caveat.

### C. PDF tool next increment

Authoritative numeric output fixed and re-proven 29/29; final source in a separate dirty
`3.79.43-rc.1` build with provenance; Work Product linkage implemented; Python/PyMuPDF packaging plan
documented; remaining gaps recorded. Ready for separate review, not the RC.
