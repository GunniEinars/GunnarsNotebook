# ATLAS RUNTIME — CURRENT STATE

## 2026-11-16 — Outlook session gate INSTALLED: production is 3.79.53-rc.1

**Installed production is 3.79.53-rc.1** (schema 45), installed per-user on 2026-11-16 over
3.79.52-rc.1. It contains the Outlook session gate (`80f446d`). The pre-install candidate
verification is preserved below; installation, backup and installed-binary verification are recorded
in
[`acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md`](acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md).

- **Installation:** the archive installer SHA-256 matched
  `3A4A1CDD99CA3570CA8BC346E45DA8CB62E6B8C8DE367BFD68C41009C063F6BF` exactly; per-user `/S`
  install exit 0 with no elevation. Installed executable 29,112,812 bytes, SHA-256
  `7664B96A3807250B2040F545366193B83C9759B1117214ECCE428B8BFC8289D0`, FileVersion/ProductVersion
  `3.79.53-rc.1`; it differs from the standalone `3175EF64…A680B` by exactly the documented
  3-byte NSIS marker. Packaged worker 8,686,344 bytes, SHA-256
  `3210401222D59FB108324BC3DD885428C6D3BF53A59A60B96E92120F58A037AE`, 941 files installed.
- **Backup:** `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.53-rc.1-20261116-015814`
  — 3,532 files / ~2.03 GB, all checks true. Database 68,898,816 bytes SHA-256
  `5412523FA861FF8277402FA34B0A35B32030E3F38CA8A1D1118AC38C15FE5BDD`, schema 45, integrity
  `ok`, 0 FK violations; 238 communications, 65 proposals and 15 conversations preserved; 135
  external originals copied and 16 missing recorded; the 139-file M-Húsið attached folder copied.
  Earlier backups and both installers were preserved.
- **Installed verification (isolated data):** worker self-tests **ALL PASSED** (PDF/DOCX/XLSX/
  PPTX/image); launch smoke **8/8**; Notebook + route **6/6** (6 knowledge bases, 22 query results,
  DeepSeek Direct unchanged); Outlook gate **13/13** (inbox, calendar, attachment, serialization,
  no helper leftovers); selective review **42/42**; live email → project workflow **34/34** on
  DeepSeek Direct. Production DB byte-identical throughout.
- **Outlook:** the existing instance (PID 32424, started 00:01:50) stayed responsive. No new Outlook
  instance was launched, no staged `gn_outlook_` helper remained, and OST/NST files were not
  touched. The scheduled `Atlas Meeting Reminders` task stayed `Ready`.
- **Autonomy:** proactive monitoring is off (`autonomousAgentEnabled=false`). The owner-configured
  watcher flags remain `inboxWatchEnabled=true` / `calendarWatchEnabled=true` and are polled only by
  the autonomous loop. No production mailbox ingestion, proposal approval or register write
  occurred.
- **Pre-install candidate verification (historical):** Outlook environment — one running classic
  Outlook, no `Outlook Data File` dialog. Inbox 164, Sent Items 244, Calendar 136, Contacts 0; the
  first full sync was still running. Contacts remain **unproven** (empty account vs. incomplete
  sync). The Groups-cache `LastCorruptStore` marker (`goe@verkis.is(3).nst`, 16.8 MB) remained and
  caused no dialog. No OST/NST/profile/registry change was made.
- **Reminders:** scheduled runs through 01:39:51 returned result 0 with no overlap, orphan or
  dialog. One worker at **00:51:50** exceeded the 75-second supervisor limit under heavy local
  CPU load; it was killed, no orphan remained, and later runs returned 0. With a scratch Word
  document open, real Inbox/Calendar reads and the 01:04:51 scheduled run succeeded; Word and
  Outlook stayed responsive.
- **Candidate gate acceptance:** **13/13** on the final candidate binary (SHA-256
  `3175EF64C5C14C466E72A8CADBD2A1A9C39B6F84577BF46C2C24A8D03C9A680B`): real Inbox, calendar,
  a 700,310-byte DOCX attachment (status `complete`, 28 chunks), concurrent reads serialized, no
  staged `gn_outlook_` helper survived, production DB byte-identical.
- **Candidate live email → project workflow:** **34/34** on an isolated VACUUM copy of the real G9
  database, real Outlook read-only, configured DeepSeek Direct `deepseek-flash`: 7 reviewed / 0
  remaining / 0 failed; final G9 state 150 analysed / 0 pending / 0 failed; 3 reviewed tasks applied
  exactly once in the copy; 57 historical communications preserved; no other project changed;
  production DB byte-identical.
- **Candidate regression:** tsc 0; renderer **9,868 passed / 25 skipped / 0 failed**; Rust **856
  passed / 0 failed / 13 ignored**; native smoke PASS; candidate launch smoke 8/8; production-copy
  schema 45, integrity ok, 0 FK violations, 81 tables, **0 count differences**; packaged worker
  `pdf.create` verified.
- **Archive:** candidate installer 44,464,486 bytes SHA-256
  `3A4A1CDD99CA3570CA8BC346E45DA8CB62E6B8C8DE367BFD68C41009C063F6BF`, unsigned (as expected);
  installed 2026-11-16. Archive `release-archive/v3.79.53-rc.1/`; pre-install evidence
  [`acceptance-evidence/2026-11-16-outlook-gate/REPORT.md`](acceptance-evidence/2026-11-16-outlook-gate/REPORT.md);
  installation and installed verification
  [`acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md`](acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md).

## 2026-11-15 — Outlook COM session safety (source fix; installed in 3.79.53-rc.1 on 2026-11-16)

A live incident produced repeated "Outlook has exhausted all shared resources" dialogs, three at a
time. The proximate cause was a separate `C:\Users\goe\my-agent` scheduled task, but the app had
three real defects that made any wedged Outlook worse:

- **Parallel readers.** `fetch_inbox`, `check_calendar` and attachment reads could each spawn a
  PowerShell process and open their own MAPI session.
- **A timeout that did not kill.** `recv_timeout` returned an error but left the PowerShell child
  (and its MAPI session) running.
- **Auto-start.** Both readers launched classic Outlook when it was not running, which is exactly
  how a data-file warning becomes a repeated dialog.

The contract is now in [`outlook_session.rs`](../src-tauri/src/commands/outlook_session.rs):

- **One gate, one COM read at a time**, across inbox, calendar and attachment. A second caller
  waits; it does not open a second session.
- **A hard timeout that kills only its own child.** The staged script is removed on every exit
  path. A timeout arms a 60-second cool-down, so a model turn or watcher cannot retry into a
  wedged Outlook and produce another dialog.
- **No auto-start.** All three scripts require ONE running classic Outlook, attach with
  `GetActiveObject`, and refuse with a sentence when Outlook is closed, showing
  `Outlook Data File` or still `Opening - `.
- **Unchanged:** read-only behaviour, lossless paging, the shared stop/tail order, project scoping,
  the communications ledger and every provider contract.

**Evidence (source tree, not a release build):** `cargo test outlook_session::tests` **5/5**
(serialization, cool-down, output, kill-on-timeout); `outlookReader.test.ts` **15/15** (real
scripts through the fixture seam); `outlookSessionSafety.test.ts` **9/9**; direct script runs with
Outlook closed returned `ok:false` / `outlook_unavailable` and launched no OUTLOOK.EXE.

**Recovery (2026-11-16):** the owner approved a backed-up OST rebuild. The original
`goe@verkis.is.ost` (2,101,682,176 bytes, SHA-256 `2E507F2D1039813F8C869209B8ABACB1C8464E611E2D01017E243D8860C238C6`)
was moved to `C:\Users\goe\GunnarsNotebook-Backups\outlook-ost-repair-20261115-234857\`; the `PST`
key was exported before clearing only `LastCorruptStore`; Word (a saved document) was the remaining
MAPI holder and was closed by the owner. Outlook reopened, recreated the OST (still completing its
first full sync: 1.57 GB at the last check, Inbox 164, Calendar 136), and no dialogs appeared. The
reminder task was re-enabled and four scheduled runs completed with result 0 with no leftover
processes; one labelled Telegram delivery test succeeded. Sent Items were 46 and Contacts 0 at the
last check while the first full sync was still running, `LastCorruptStore` now names the separate
Groups cache
`goe@verkis.is(3).nst` (16.8 MB, updating, no dialog), and the full email/project workflow has not
been re-run. No app build, installer, installation, push or production database write was performed.
Full record:
[`acceptance-evidence/2026-11-16-outlook-com-recovery/REPORT.md`](acceptance-evidence/2026-11-16-outlook-com-recovery/REPORT.md).

## 2026-11-12 — email → project workflow and proposal audit (3.79.52-rc.1)

**Current source is 3.79.52-rc.1; installed production is 3.79.52-rc.1 (installed 2026-11-12 for
owner UAT).** 3.79.50 fixed the
retrieval and project-scoping failures reproduced from the owner's `ai_conversations`
(`fetch_inbox`/`review_communications` refused as PORTFOLIO, a project-only `search_communications`
with no provider pass, a raw read dump). 3.79.51 completed the workflow. 3.79.52 adds the audited
proposal set and the selective review: **34 of the 55 audited proposals are justified; 21 removed**;
per-row Approve/Defer/Reject and group Approve/Defer/Reject; possible-existing-record, similar-
pending-proposal and later-thread-reply hints; thread-aware analysis (`earlier`/`later`, `lci-3`);
and a reviewed, not bulk, approval guidance. The authoritative contract remains
[`ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md`](ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md):

- **Complete, resumable review.** A project review drains its queue in bounded 50-message batches
  (≤200 per request) and reports the project-scoped remainder. `COVERAGE — analysed=…; remaining=…;
  failed=…; …` is machine-readable.
- **Distinct proposals coexist.** A creation's identity is the project plus its proposed title;
  only an update of the same row+field supersedes across values. Same title still dedupes.
- **G9 relevance with isolation intact.** `G9b` is a scope variant of `G9`; `G9/G11` matches;
  project-derived participants (`Krones`, `JTV`, `Ölgerðin`) and the sender's own domain are
  evidence. A person's name is never a token; two projects claiming a participant is ambiguous.
- **Mailbox review is proposal-only.** `mailboxReview` withholds every canonical write and the
  envelope refuses one; the model uses `review_communications` and reports the pending updates.
- **One approval step.** Project Intelligence groups pending proposals per project with
  “Approve all N for <project>”; each proposal still runs revalidate → claim → the ONE executor →
  `wasApplied` → read-back.
- **Truncated analysis retries with a larger budget.** The 900-token cap cut off two G9 meeting
  summaries; a truncated reply retries once at 2,400 tokens, and an explicit review re-queues rows
  already failed for that cause.
- **Authorship recorded.** `answerAuthoredBy` (`model`/`mixed`/`application`) prevents an
  application-authored floor from being counted as model completion.

Acceptance (isolated copy of the real G9 database, 57 historical communications preserved,
configured DeepSeek Direct `deepseek-flash`, real Outlook read-only): **34/34**. **144/144 relevant
G9 messages analysed** (0 pending, 0 failed; the two per-request coverage lines are 143 + 1).
**123 of 144** G9 communications carry a G9b/G11/Krones/JTV marker. The pre-install run produced
**46 distinct proposals**; the installed-binary run produced **47** and applied them in its
disposable copy (**36 tasks + 11 risks** read back). Selective review on the audited 55 is
**42/42** (34 applied, 21 denied, 26 tasks + 8 risks read back). In every run the 57 historical
rows were preserved, no other project changed and the production database was byte-identical. The
09:03 installed answer is **6,493 chars, `answerAuthoredBy: model`**, with `[id:…]` sources, honest
coverage and the pending proposals. Installed 2026-11-12; not pushed. Installation evidence:
[`acceptance-evidence/2026-11-12-one-atlas-3.79.52-rc.1-install/REPORT.md`](acceptance-evidence/2026-11-12-one-atlas-3.79.52-rc.1-install/REPORT.md). The 3.79.50 record is preserved in the
acceptance evidence.


> **This is the practical "how does Atlas work right now?" document.**
> It describes the **current** system — the installed base and the certified history behind
> it — not a target or a plan. If you want the frozen
> specification Stage 6 was built against, read
> [`ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md)
> (normative, frozen) and the released-state companion
> [`ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md).
>
> Do not reconstruct current state from the phase documents; this file is the entry point.
> **Current-state pointer (2026-11-16):** the installed release is **v3.79.53-rc.1** (SQLite
> schema 45), installed per-user on 2026-11-16 over 3.79.52-rc.1. It contains the Outlook session
> gate (`80f446d`). Installed-binary verification: worker self-tests passed; launch smoke 8/8;
> Notebook + route 6/6; Outlook gate 13/13; selective review 42/42; live email → project 34/34.
> Production data remained byte-identical. Owner first launch and live UAT remain pending. See
> [`acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md`](acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md).
> The 3.79.52 workflow completes the email → project workflow (full relevant coverage, distinct
> proposals, G9 relevance, proposal-only mailbox turns, one approval step with read-back) and adds
> the audited 55-proposal set with per-row Approve / Defer / Reject and group controls. See
> [`ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md`](ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md),
> [`acceptance-evidence/2026-11-12-email-project-workflow/REPORT.md`](acceptance-evidence/2026-11-12-email-project-workflow/REPORT.md)
> and [`APP_STATUS.md`](APP_STATUS.md). The v3.79.36 pointer below is retained as history.
> §0 and §§18–23 are chronological certification records, preserved as history.
>
> **v3.79.37 release candidate prepared; installer archived; production unchanged (2026-10-25).**
> Offline JARVIS native synthetic acceptance is **PASS** (closeout supersedes the preserved
> CONDITIONAL report), the post-acceptance pause/recovery delta is **PASS** (45/45), and the
> independent release preflight is **PASS for preparation only**. The latent full-message JARVIS
> tool-authority MEDIUM is fixed (`turnAuthority.ts` + `toolAuthority.ts`, pinned by
> `jarvisFullMessageToolAuthority.test.ts`). An isolated unbundled v3.79.37 executable and its NSIS
> installer are archived: [`release-archive/v3.79.37/`](../release-archive/v3.79.37/RELEASE_MANIFEST.md)
> (installer 9,446,896 bytes, SHA-256 `7B86FDF5…6D6C`, unsigned, **never executed**). The
> isolated installer/upgrade acceptance remains **BLOCKED**; **no installation, production launch,
> schema migration or production data write is authorised.** Offline JARVIS remains read-only
> analysis, not full offline Atlas tool autonomy. For the capability inventory, cloud/offline
> comparison, gaps and proposed order, see
> [`ATLAS_CAPABILITY_BASELINE_2026-10-25.md`](ATLAS_CAPABILITY_BASELINE_2026-10-25.md); for the
> preparation record, see
> [`V3_79_37_RELEASE_CANDIDATE_PREPARATION.md`](V3_79_37_RELEASE_CANDIDATE_PREPARATION.md).
>
> **ONE ATLAS is cloud-first — intended default DeepSeek V4.1 Flash 1017 (2026-11-02).** A fresh
> profile stores `aiProvider`/`cloudProvider` = `openrouter`; only an OpenRouter selection with
> **no stored model** resolves to the pinned `deepseek/deepseek-v4.1-flash-1017` snapshot
> (`lib/defaultCloudRoute.ts`). An explicit stored model, Gemini Direct, DeepSeek Direct
> (`deepseek-flash`) or a custom endpoint always wins and is never rewritten; explicit Local
> (`qwen3.5:4b`) remains available. Cloud consent (`lib/cloudConsent.ts`) and the
> cloud→cloud→local fallback policy are unchanged; with cloud selected but no credential the app
> answers locally and prepends an app-authored notice. Effective provider/model attribution rides
> on the durable assistant metadata (`model`, `provider`, `route`, `reportedModel`,
> `modelIdentityVerified`). Builder acceptance — **DEEPSEEK PRIMARY ATLAS ACCEPTED** — and the
> changed-source native rerun (49/49) are in
> [`acceptance-evidence/2026-11-02-one-atlas-cloud-reliability/REPORT.md`](acceptance-evidence/2026-11-02-one-atlas-cloud-reliability/REPORT.md).
> Gemini and alternative OpenRouter models are unit-covered but **NOT VERIFIED live** in this
> environment; the sections below, including §§18–23, remain chronological records.
>
> **Alternative cloud-model verification (2026-11-02, uncommitted).** Routing, explicit-selection
> precedence, consent and fallback are verified at code/fixture level. Gemini **Direct** remains
> **NOT VERIFIED live** (the authorization blocker is in section 29); Gemini 3.1 Flash-Lite via
> **OpenRouter** has prior native live evidence (2026-10-07, 5/6 dimensions) on an older build.
> Gemini Direct deliberately uses the textual ```action transport because its native-tool
> capability is `unknown`; the adapter itself supports native tools. Verdict:
> **ROUTING ACCEPTED — LIVE AGENT QUALITY UNVERIFIED**.
>
> **P-10 multi-action extraction corrected (development tree, 2026-11-02).** One saved meeting item
> may now yield more than one proposal when it supports more than one action, each with its own
> canonical evidence quote; proposal identity, the P-8a keys, the P-11 review and the P-9
> exactly-once task link are unchanged and no migration was needed. See section 28. Committed
> locally as `fix(atlas): support multiple meeting actions per saved item`; native WebView2
> acceptance 48/48 (partial approval) and 51/51 (both approved); not installed and not pushed.


---

## 0a. v3.79.35 installed release — historical current-state pointer (2026-10-23; superseded by v3.79.36)

> **Installed 2026-10-23 under the separately authorized controlled installation, and launched
> once through the existing Start Menu shortcut: FIRST LAUNCH PASS.** This block is the
> current-state pointer. The certified v3.79.20 record in §0 and the v3.79.21 evidence in §§18–23
> are preserved unchanged as history.

| Item | Value |
|---|---|
| Installed release | **v3.79.35 — JARVIS worker structured-output reliability** (correction over v3.79.34 Phase B) |
| Release line | v3.79.30 → v3.79.31 → v3.79.32 → v3.79.33 corrective → v3.79.34 → v3.79.35 (untagged builds) |
| Release tags | Newest: `v3.79.22` (runtime `620324b`), `v3.79.21` (`9019cd3`), `v3.79.20` (`71e1b77`); no later tag exists |
| Installed base | **v3.79.35** at `%LOCALAPPDATA%\Gunnars Notebook`; first launched 2026-10-23 10:36 local; `FileVersion` / `ProductVersion` 3.79.35 |
| Source / built code | Installed binary built from HEAD `57514751336f02c7ecba172e51e1eb2ff2d5e40a`; the only later changes are documentation |
| Installed binary | `gunnars-notebook.exe` 27,443,905 bytes · SHA-256 `1C732B777CF8B615C860344D856A33E9B939155F4156553B6918801CB99A6F50` |
| Archived standalone binary | 27,443,905 bytes · SHA-256 `06F8D4E144C8FDBE44950C9657DA0BEFCE972497B658F2D6D09EFA1C51FBD4FA`; differs from the installed bytes only at the three-byte Tauri bundle marker |
| Installer | `Gunnars Notebook_3.79.35_x64-setup.exe` 9,377,113 bytes · SHA-256 `D8421C91D6BEB03992F79373087DCF56583FA9F7DBE29CEAEB84546BCD0B6A02` |
| Schema | **v42** — verified before and after first launch; no migration; the patch adds no table and no column |
| Gates | Candidate: tsc 0 · 7,236 unit passed / 22 skipped (reduced concurrency) · native smoke + JARVIS phase-b A–N · live DeepSeek **27 checks / 0 failures** · **first launch PASS** (schema and record counts unchanged) |
| Installation | Completed 2026-10-23: ONE current-user NSIS install, no elevation, no automatic launch; one normal Start Menu launch at 10:36 |
| Status | **INSTALLED — FIRST LAUNCH PASS** |

**What "current" means here.** The product surfaces described in this document are those of the
installed v3.79.35. First launch verified schema v42 unchanged, every project/register/document
and Work Product count unchanged, Settings unchanged, DeepSeek Direct configured and answering,
proactive monitoring **off** in line with the persisted choice, and automatic Playbook execution
quarantined. JARVIS is present in the installed build but was not exercised: no run exists and no
synthetic Work Product was created. The final candidate native/live acceptance is reused, not
re-run at first launch. This is an installed, first-launch-accepted release — not a claim of
independent certification; v3.79.20 remains the last full RC certification milestone. The
first-launch record is
[`GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md); the
rollback evidence is the verified v3.79.34 backup
`release-archive/rollback-v3.79.34-before-v3.79.35-20261023-101240/`.

**Previous installed release.** v3.79.34 — JARVIS Phase B — was installed and first-launched on
2026-10-22 at 21:45 local (installed exe 27,443,932 bytes / `2B929C5B…`, schema v42), and is
superseded by v3.79.35. Its post-install live three-worker acceptance passed on 2026-10-23. Its
full record is preserved in
[`release-archive/v3.79.34/ACCEPTANCE.md`](../release-archive/v3.79.34/ACCEPTANCE.md) and §25.

**Superseded first candidate.** The first v3.79.33 build failed preflight because it advertised an
automatic pause that no production code emitted. It was never installed; its artifacts are under
`release-archive/v3.79.33-preflight-failed-20261022/`, and its hashes are recorded as superseded in
the release manifest. The corrected build implements and proves the pause (§24).

**Historical release-line features, limitations and roadmap: §24. Installed v3.79.34 (JARVIS Phase B): §25. Installed v3.79.35 (worker reliability): §26.**

### Historical candidate — v3.79.27 (superseded)

> **Historical record.** v3.79.27 was built as QA remediation, later installed, and has since been
> superseded by v3.79.28 → v3.79.33. The table below records that candidate as it stood.

| Item | Value |
|---|---|
| Candidate | **v3.79.27 — QA remediation** |
| Runtime change | Atlas read tools only; no schema change, no migration |
| Task reads | `list_tasks` resolves the project strictly or refuses; status/priority filtered in-app; explicit `Total`/`OPEN` counts; backend failure is an error |
| Minutes reads | `read_meeting_minutes` + `read_communication`; typed discovery ids; wrong-type id redirected; latest by MEETING date |
| Repeat protection | `atlasRuntime/readRetryGuard.ts` — identical FAILED read suppressed within one turn; writes exempt |
| UI | Coordination source encoding repaired; RFI op-log call uses `sessionId`; Settings abort classified benign |
| Gates | tsc 0 · 7,039 unit passed / 22 skipped · native QA 20/20 · native smoke passed |
| Binary | `gunnars-notebook.exe` 27,409,952 bytes · SHA-256 `284423DE970331CA1D5351FC3257CA3547E15959D803B7D6B53BCBB035545C28` |
| Installer | `Gunnars Notebook_3.79.27_x64-setup.exe` 9,343,781 bytes · SHA-256 `8EB55296E7638D26E0B198E7CDB7699357810F24F42C4998CF5557DA9B7CD823` |
| Installed app at the time | Unchanged; installer not run at that time (later installed, now superseded) |

**Why the P1s mattered.** Global chat answered “zero open tasks” for a project
with 26, because a refused project-name resolution was passed through as a
`projectId` and the empty SQL result was narrated as fact. Notebook chat found
meeting minutes and then passed their id to `read_artifact`, repeating the same
failed lookup three times because no tool could read minutes content and the
error named no alternative. Both are now application-enforced result contracts,
not prompt requests. Full evidence: [`BUILD_STATUS.md`](BUILD_STATUS.md) →
v3.79.27 and [`APP_STATUS.md`](APP_STATUS.md) → v3.79.27.

**Remaining limits (as recorded then).** No live Gemini turn was made for that
candidate (no paid provider call); deterministic executor tests and native IPC/UI
acceptance were the evidence. Meeting minutes 004 is missing user data, not a
read-path defect.

---

## 0. Release identity — v3.79.20 (certified release record)

> **Historical certification record.** v3.79.20 is the last release for which a full adversarial
> certification record is retained in this repository. It is **not** the installed release — see
> §0a for the current v3.79.35 state.

| Item | Value |
|---|---|
| Release (this record) | **Gunnars Notebook / Atlas — v3.79.20 (Operator Reliability Hardening)** |
| Release class | Maintenance release on the frozen Stage-6 runtime (Stage 6 remains closed) |
| Status | **RELEASED AND FROZEN** |
| Certified runtime commit | `71e1b77ea159f89bcb4e5fa73a8a40b6b756a31a` |
| Certification docs closure | `06155e403c33757dddf4cc642aa3a278016eae26` |
| Pre-tag current-state docs commit | `94650fd610bdd8f1977647a4775bb41bd582129b` |
| Tag | `v3.79.20` (annotated) |
| Tag object SHA | `a132207ba5f89f00305491071072e25ff698ad7d` |
| Tag peeled target | `71e1b77ea159f89bcb4e5fa73a8a40b6b756a31a` |
| Release date | 2026-10-06 |
| Binary SHA-256 | `3C2B349AE680E0C2006B50B6254F32ADEC7DEBA108038A34F7C95013EFF6D9BC` (27,235,863 bytes) |
| Installer SHA-256 | `8DC2DA8BA3D3B8140859323467743F9F036B047768793448BA561D2AEF1E688A` (9,250,270 bytes) |
| Schema | **v41 at this release**; schema **v42** arrived with the v3.79.21 line and is unchanged through the current v3.79.35 release (§0a) |
| Production DB hash | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` (untouched) |
| Configured live provider / model | **Gemini Direct** / `gemini-3.1-flash-lite` |
| Final adversarial review | **PASSED — GLM 5.3 Flash** |
| Certification record | [`ATLAS_3_79_20_RC_CERTIFICATION.md`](ATLAS_3_79_20_RC_CERTIFICATION.md) |
| Implementation record | [`ATLAS_3_79_20_OPERATOR_RELIABILITY.md`](ATLAS_3_79_20_OPERATOR_RELIABILITY.md) |
| Previous release | `v3.79.19` (Stage 6), unchanged — [freeze record](ATLAS_RUNTIME_STAGE6_FREEZE_RECORD.md) |
| Release / review procedure | [`ATLAS_RELEASE_PROCESS.md`](ATLAS_RELEASE_PROCESS.md) |

**TAG TARGET ≠ CURRENT BRANCH HEAD.** The immutable `v3.79.20` tag points at the **certified
runtime commit** `71e1b77`, from which the executable and installer were built. The branch head
is a **docs-only descendant** (the certification closure `06155e4` and the release-handoff docs
commits). The binary was **not** rebuilt from the docs-only head; do not read the docs head as the
build source.

### Historical candidate — v3.79.21 (released and tagged after this record)

The **v3.79.21** workstream is fully certified. It was **released and tagged** after this record was
written; the certification evidence below is preserved as history, and the v3.79.22 record follows it.

| Item | Value |
|---|---|
| Release | **v3.79.21 (Operator Reliability / vision reliability)** |
| Runtime commit | `9019cd3` (`9019cd365c6fa64ac6c0b7e83634761a7413d08f`) |
| Harness / test head | `ff7c81f47785bfb6379e4d23a93ab2784631bc65` |
| Status | **RELEASED — annotated tag created 2026-10-06** |
| Tag | **`v3.79.21`** (annotated; tag object `7fe15acf…`) |
| Schema | **v42** (adds append-only vision analysis history; the prior v3.79.20 release was v41) |
| Evidence | §18–§23 below and [`ATLAS_3_79_21_WORKSTREAM.md`](ATLAS_3_79_21_WORKSTREAM.md) |
| Later release | **`v3.79.22`** tagged 2026-10-07 at `620324b90853dc30c76c167d249e12a8d8af156d`; v3.79.23–v3.79.34 are untagged builds |

All deterministic, native and required live gates PASS for this release (see §23). At the time the
table above was first written the tag was pending the independent GLM 5.3 Flash review; the tag was
subsequently created on runtime commit `9019cd3`. Do not read the RC hash rows in §21 as current —
they are superseded release history.

---

## 1. One assistant, one identity, one executor

Atlas is the assistant. There is exactly **one** identity definition and **one** tool
executor:

- **Identity** is composed from the layered directives in `src/renderer/directives/`
  (`atlas_identity.md` → `atlas_standards.md` → `atlas_behaviour.md` → surface directives),
  assembled only by `src/renderer/lib/atlasPrompt.ts`. No surface writes its own
  `You are a …` persona.
- **Execution** happens only in `src/renderer/lib/toolExecutor.ts`. The Telegram bot does
  **not** have a second executor: Rust hands its tool calls to the renderer over
  `renderer_bridge.rs` ⇄ `rendererToolBridge.ts`, and the renderer runs the same guarded
  executor.
- **Write truth** is `wasApplied()` (`toolOutcome.ts`). A refusal (`metadata.notApplied`)
  is never narrated as a success.

The application — never the model — decides authority, canonical identity, budgets and
whether a result may be stored.

---

## 2. Runtime pipelines (decided in software, before inference)

`src/renderer/lib/atlasRuntime/` turns a user message into a bounded, safe request:

| Stage | File | What the app decides (no model call) |
|---|---|---|
| Intent | `intent.ts` | Verb (`read`/`write`/`converse`), register(s), references, write kind (`create`/`update`/`delete`/`unknown`), document ops |
| Capability routing | `capability.ts` | The intended capability: answer / review source / create artifact / edit artifact / publish / create-or-update canonical rows / search knowledge |
| Write envelope | `writeEnvelope.ts` | Exactly which register writes this turn authorises (one named target authorises its register and kind) |
| Project write authority | `projectWriteAuthority.ts` | Whether a project-scoped write is authorised by the user's own turn (§7.1) |
| Mutation provenance | `mutationProvenance.ts` | Which supplied canonical fields the USER stated vs a MODEL inferred (§7.2) |
| Model routing | `routing.ts` | Which model (local vs cloud) by shape and measured latency |
| Tool selection | `toolSelection.ts` | Which tool signatures the model may see (subset of the catalogue) |
| Entity preflight | `entityPreflight.ts` | Resolves a reference the user already named (`RFI-004`, or a full title) to a real row id, collapsing a multi-step chain |
| Claim check | `claimCheck.ts` | Whether the answer asserts a change that no applied write backs |

The routing decision is logged (`[Atlas] Turn routed to …`) so the model that answered and
why is inspectable.

### The routing invariant

The user describes an **outcome**; the application chooses the **capability**. The router
executes nothing — its decision becomes a live-context instruction, a tool-subset signal
and a surface hint. It must never ask "which page would you like?" when the intent is
clear; it asks only on genuine ambiguity.

### Tool selection is gated on the EXECUTION target

Native tool schemas are delivered based on where the turn actually executes (`useCloud`),
never on the configured provider. On local, no native schemas are sent — the generated
markdown catalogue is the 4B's whole tool knowledge. Selecting the verb the turn cannot
need (`create_*` on an update turn) is removed last, as a correctness constraint, on cloud
as well as local. **Single-register narrowing** is a safety property, not a budget trick:
read/discovery tools stay available, and a multi-register request is allowed to admit
multiple relevant mutation tools (the narrow only drops the verb family the turn provably
cannot need).

---

## 3. Delete integrity (v3.79.20)

Every user-facing canonical delete resolves through one shared contract
(`deleteRegisterTarget` in `toolExecutor.ts`), proven by `deleteContract.test.ts`,
`deleteIntegrityInventory.test.ts` and `projectDeleteIntegrity.test.ts`:

1. **RESOLVE — the request id is never trusted.** A fabricated id, an unknown name or an
   ambiguous title refuses; the lifecycle gate applies.
2. **CONFIRMATION BINDS AN IMMUTABLE TARGET IDENTITY.** A delete that needs confirmation
   stores the resolved canonical target and later executes *that* identity — never a
   re-resolved id and never a caller-supplied one (`confirmationTarget.test.ts`).
3. **0 ROWS AFFECTED IS NOT SUCCESS.** The affected-row count is read; a delete reporting
   zero rows is a refusal, not a verified delete.
4. **A ROW THAT DISAPPEARED BEFORE CONFIRMATION → REFUSE.** The target is re-read at
   execution time; a row gone since the confirmation is an honest refusal.
5. **A FROZEN / CLOSED PROJECT → REFUSE.** The lifecycle is re-read at side-effect time.
6. **The application verifies the actual effect before any success claim** — where the
   register has a get channel, the row must be provably absent before the delete reads as
   success.

A bare `Nothing was changed.` (or `Engu var breytt.`) is the refusal contract sentence that
`wasApplied()` reads; it is never a success message.

---

## 4. RFI numbering (v3.79.20)

`rfi_create` assigns the **next free per-project** number when none is supplied:

- **Application-owned** — the model does not choose the number (`rfi_numbering_tests` in
  `registers.rs`).
- **Per-project** — each project has its own `RFI-001`, `RFI-002`, … sequence.
- **`RFI-NNN` format**, trailing integer.
- **Transaction/collision-safe** — the next number is derived from the project's existing
  numbers on the same connection.
- **An explicit, non-blank supplied number is preserved** where the contract allows it.
- **No silent production backfill.** Historic blank numbers are repaired only by the
  explicit, user-invoked, preview-first, idempotent `rfi_backfill_numbers` dialog
  (`RfiNumberBackfillDialog.tsx`); it never renumbers a non-blank value and is not run
  automatically.

---

## 5. Register / title routing (v3.79.20)

An **explicit canonical register noun wins** over document-like naming
(`capabilityRegisterRouting37920.test.ts`):

- A row whose TITLE contains a document-section word (e.g. `hlutinn`), or that looks like a
  document code (`V02`, `D01-D03`, `01.02`, `op 1`), is the ROW'S own words — never the
  user's instruction to author a document.
- The artifact route must be **earned** by a real document signal: a durable document noun,
  a named artifact, or an open document.
- A genuine document turn (`Uppfærðu framkvæmdaáætlunina …`, `Create an execution plan …`,
  `Move section 4 above section 3`) is unchanged.
- **Wrong-register writes fail safely** — the capability router and the write envelope
  consume one shared `isExistingEntityAttachRequest` decision, so they cannot disagree about
  whether a turn is a LINK or a CREATE.

---

## 6. Memory model

Atlas memory **stores references + state + provenance**. Model-generated narrative may be
cached but is never treated as project truth. `MODEL NARRATIVE != PROJECT TRUTH`.

| Kind | Where it lives | Durability |
|---|---|---|
| **Canonical world** | projects, contacts, registers, `communications` | Durable; the one truth, queried directly |
| **Durable user assertions** | `project_memory_assertions` (schema **v41**) | Durable; explicit user promotion/manual only |
| **Open loops** | `assistant_open_loops` (schema **v39**) | Durable; unresolved obligations no register represents |
| **Working memory** | `app_state` under `assistant_focus_v1:<conversationId>` | Working; TTL 12 h, merged |
| **Briefing watermark** | `app_state` (`briefingWatermark.ts`) | Durable; advances on DELIVERY |
| **ContextBundle** | in-memory only | **Transient — never persisted** |
| **Conversation history** | `ai_conversations` | Durable; typed entries |
| **Legacy Minni (`atlas_memory`)** | table retained | **Read-only legacy** — not injected into chat/loop |

### 6.1 Durable assertions (`project_memory_assertions`, v41)

The **ONE** explicit home for durable user memory. Scope is **project or global only**;
project-scoped rows `ON DELETE CASCADE` with their project. Origins are
`user_promoted` and `user_manual` **only** — there is no system/model origin and no
autonomous assertion writer (that is Stage 7 and is deliberately **not** built).

- **Promotion never upgrades semantics**: the durable row copies
  `sourceClass` / `evidenceBasis` / epistemic / currentness from the source candidate.
- **Manual entries fail closed**: an unknown basis stays `unknown`.
- Identity is `ContextCandidate.kind = 'durable_user_memory'`; for an Artifact manifest it
  is `sourceType = 'assertion'`. The frozen Stage-5 `SourceClass` vocabulary is **not**
  extended (there is no `user_assertion` member).
- Replacement uses `replaces_id`; the evidence renders the existing Stage-5 relation
  `supersedes` (no new `corrects`/`supports` relation).

### 6.2 Minni retirement

The old ambient Minni injection (`loadRelevantMemories` / `formatMemoriesForPrompt` in the
chat and loop prompt builders) is **retired**. It is asserted absent by the Stage-6 suite
(`stage6MinniRetired`, `stage6MemoryVaultAssertions`, `stage6ContextBundleLiveBypass`).
The `atlas_memory` table remains as a read-only legacy store; it is not a live ambient
brain.

---

## 7. Context model — ContextBundle

`ContextBundle` is a **transient selection / deduplication / rendering layer**, built per
turn and **never persisted**. It reuses the frozen Stage-5 evidence vocabulary but the
evidence subsystem must not become the persistent memory owner.

- **Project-scope-first filtering.** Candidate selection applies the effective project
  scope first (`context/scope.ts`). A project-scoped candidate is dropped when the turn has
  no effective project. This is deliberately **fail-closed**: on a project-less turn there
  is no ambient portfolio snapshot to ground a project from.
- **Profile admission.** Candidates are admitted per context profile
  (`chat_local`, `chat_cloud`, `notebook`, `loop`) with per-class ceilings. An excluded
  class is excluded, not merely ranked low.
- **Semantic provenance axes** are carried on each candidate (sourceClass, evidenceBasis,
  epistemic, currentness) exactly as Stage 5 defined them. `TIMESTAMP != CURRENTNESS`,
  `CONTRADICTION != TENTATIVE`, `UNKNOWN` stays `UNKNOWN`.
- **Generated narrative** (Digest output, `PROJECT_STATE`, living-brief prose) is
  classified `model_narrative` / model interpretation / inferred and is **profile-gated**;
  raw `PROJECT_STATE` and raw Digest are not injected into chat/loop prompts
  (`stage6GeneratedProjectDocs`, `stage6ProjectState`).
- **`historySummary`** is wrapped `modelGenerated:true` + `model_narrative` and is
  **excluded** from `chat_cloud`/`chat_local`; only the `notebook` profile admits it
  (`stage6ContextBundleHistorySummary`).
- **Living Brief is transient.** Generated living-brief prose is not persisted; there is no
  `project_briefs` table. Durable authored narrative belongs to an Artifact/Work Product or
  `projectProfile`.
- **Communication analysis is fail-closed.** `communications/analysis.ts`
  `selectAnalysisCandidates` returns **empty** on a policy failure
  (`stage6ContextBundleCommunicationPath`).
- **RAG carve-out.** The ContextBundle is not the RAG channel. RAG, explicit selected-source
  content, Artifact Stage-5 evidence, the open document and preflight are **separate frozen
  channels** not counted against the bundle cap.

### 7.1 Character-based budgets (not tokenizer tokens)

Budgets are a **character-based deterministic proxy**:

| Scope | Cap |
|---|---|
| Local ContextBundle proxy | 1,600 chars (`LOCAL_CONTEXT_BUNDLE_CAP`) |
| Local outside-bundle Stage-6 head | ≤ 350 chars (`OUTSIDE_BUNDLE_CAP`) |
| Local Stage-6 combined envelope | ≤ 1,950 chars |
| Cloud ContextBundle proxy | 4,000 chars (`CLOUD_CONTEXT_BUNDLE_CAP`) |
| Local directive reserve | 24,000 chars (`LOCAL_DIRECTIVE_RESERVE_CHARS`, raised 2026-11-03) |
| Local total context | 26,000 chars (`DEFAULT_LOCAL_CONTEXT_CHARS`) |

The slack above the directive reserve (2,000 chars) is the RAG/summary budget. Raising the
reserve requires raising the total in lockstep.

---

## 8. Project isolation

- **Project memory must not cross project boundaries by default.** Project A memory does
  not leak into Project B even with a lower score. Cross-project access requires explicit
  global scope or explicit selection.
- **KB retrieval classification**: every KB retrieval route (RAG, keyword, tool, Notebook)
  classifies before model rendering; global/reference KB access requires explicit global
  scope or selection (`stage6KbScope`, `stage6KbScopedRetrieval`).
- **Project switch** rotates the conversation identity and clears the working set, so one
  project's row ids are never offered on another project (`stage6WorkingSetInterleaving`,
  `stage6ContextBundleProjectSwitch`).

---

## 9. Artifact editing (released)

Artifacts are durable, structured work products with revisions and provenance. Editing is
**app-owned**: the model proposes a bounded patch, the application decides whether it may
be stored.

- **Strict canonical ids.** Blocks and items have stable ids. Operations name blocks by id.
- **Whole-patch atomic refusal.** A patch naming a missing block/item is refused **as a
  whole**; no partial application.
- **No fuzzy / nearest-id repair, no fabricated placeholder ids.**
- **`update_list_item`** (released in R-2) edits one list item:
  - required: `blockId`, `itemId`, `text`
  - supported block types: **`bullet_list`**, **`numbered_list`** only.
  - A `ListItem` currently carries `id` + `text`; it does **not** carry owner/dueDate —
    those belong to checklist semantics.
- **`update_checklist_item`** is documented separately (checklist blocks; toggling and item
  text).
- **`repair` may normalize deterministic shape but may not invent or retarget canonical
  identity.** A repaired patch may not be re-aimed: every id an operation uses to *select*
  existing content must be one the model's own structure named (`retargetedIds`), and the
  result is rejected unless a **sequence** content fingerprint (not a sorted multiset) is
  unchanged.

### 9.1 Localized artifact-type canonicalization (v3.79.20)

The mandatory live Gemini Work Product gate reached a real `gemini-3.1-flash-lite`
response and FAILED before the formal quality boundary: the model wrote the Icelandic
display label `framkvæmdaáætlun` for `artifactType`, which the executor refused.

- `resolveArtifactType` now consults a bounded table of the **application's own** Icelandic
  display labels (`TYPE_LABELS_IS`: Framkvæmdaáætlun, Fundarboð / dagskrá, Fundargerð,
  Verkefnalýsing, Áhættugreining, Samantekt ákvarðana, Gátlisti, Vikuskýrsla, Yfirferð
  fyrirspurna, Skjal), plus the genitive spelling `framkvæmdaráætlun`, and canonicalizes
  them to the machine values **before** the freeform aliases.
- This is the **ONE shared provider-independent boundary**; there is no Gemini-specific
  branch. The Gemini schema continues to advertise the canonical enum.
- **Canonical state remains machine-valued** (`execution_plan`, …); an **unknown** string
  still fails closed with the valid-values refusal.
- Regression: `artifactTypeCanonicalization37920.test.ts` replays the live case through the
  REAL executor (5 of 12 cases failed before the fix) and pins non-drift with
  `TYPE_LABELS_IS`.

Full contract: [`ATLAS_ARTIFACT_ARCHITECTURE.md`](ATLAS_ARTIFACT_ARCHITECTURE.md) §9.

---

## 10. Write safety

- **MODEL TOOL SELECTION != WRITE AUTHORITY.** The write envelope (`writeEnvelope.ts`) is
  the authority. A model choosing a tool does not authorise the write; the executor
  independently checks `checkWriteAuthority` before dispatch.
- **LINK EXISTING != CREATE NEW.** An existing-entity attachment request does **not**
  authorise canonical creation. One shared `isExistingEntityAttachRequest` classification
  (`capability.ts`) is consumed by both routing and `explicitCanonicalAsks`. If the existing
  entity is ambiguous, the app clarifies/refuses — it never creates a replacement. Explicit
  creation requests remain valid.
- **Frozen / Closed / unreadable projects** are read-only to Atlas: every project-scoped
  write is gated on the project's live lifecycle, re-read at side-effect time. Reads still
  work.
- **Verified confirmations are app-generated only.** `metadata.verifiedConfirmations` /
  `data-verified` come from a tool result that passed `wasApplied()`; a model writing
  "✓ Task created" gets plain prose and a correction.
- **Claim honesty** (see §13) means no verified application result ⇒ no verified execution
  claim.

### 10.1 Project write authority (v3.79.20, HIGH-1)

**PROJECT EXISTENCE != PROJECT WRITE AUTHORITY.** The model may not silently choose a real
project (borrowed from `list_projects`, the context snapshot, memory or the working set) and
write into it on a project-less turn.

`atlasRuntime/projectWriteAuthority.ts` is the ONE decision, shared by `resolveTargetProject`,
`scopeTasksToNamedProject`, `resolveProjectRef`, `resolveRegisterTarget` (when
`args.projectId` is present), the `update_project` / `update_project_profile` container
writes, and **`link_notebook_to_project`** (which resolves through `matchProjectIdentity`
directly and is gated explicitly). Authorised interactive authority comes ONLY from:

1. the **active / open project** the user selected in the UI;
2. a project the **user's own current message names** (`preflightProject`);
3. a project **created in this same request** when the user asked to create it and continue
   into it (`USE_CREATED_PROJECT`);
4. a **trusted non-chat executor** declaring the project it manages (the autonomous loop, a
   playbook, the renderer bridge) — those surfaces carry their own authority.

A project supplied only by model args, `list_projects` output, the context snapshot, memory
or the working set is **REFUSED** (`no-project-authority` / `unauthorized-project`, ending
`Nothing was changed.`). Where an explicit user confirmation applies, that confirmation
binds the resolved target.

- **`USE_CREATED_PROJECT` is fail-closed.** It resolves ONLY from
  `ExecutionContext.createdProjectThisTurnId`; with no same-turn create it REFUSES. The
  historical "most recently created project in the workspace" fallback is gone. Across
  execute-call boundaries where no same-turn create is recorded, the behaviour stays
  fail-closed (a known, accepted boundary — see §16).
- **The authority read fails closed.** A FAILED project read is not "no block": it refuses
  with a retryable reason, because an unread project does not show the user authorised the
  write.
- Guards: `projectWriteAuthority.test.ts`, `projectLifecycleAuthority.test.ts`, and the
  operator cases 25A–25G (model-supplied name and real UUID each refuse; user-named and open
  project allow).

### 10.2 Mutation provenance (v3.79.20, HIGH-2)

Model-inferred canonical values must not silently persist. `atlasRuntime/mutationProvenance.ts`
classifies every supplied canonical field into one provenance class:

| Provenance | Meaning |
|---|---|
| **USER_EXPLICIT** | the user's own current message states the value |
| **APPLICATION_DEFAULT** | the app supplies a safe default (e.g. "now") when the user gave none |
| **MODEL_INFERRED** | the model supplied a value the user never stated — **dropped** |
| **DERIVED_FROM_CANONICAL_STATE** | computed from existing rows, not chosen by the model |

Fields guarded: **money, dates, people, owners, priority, status, quantities, hours,
`scheduleImpactDays`**. Suppression is applied by `dropModelInferredFields` — the ONE
classifier, never a per-handler copy.

Wired on create **and** update for: change order (`costImpact`, `scheduleImpactDays`,
`dateRaised`, `dateRequired`, `raisedBy`, `submittedTo`), procurement package, bidder,
finance row (`budgetHours`, `actualHours`, `progressPercent`), time entry (`hours`), meeting
minutes (`meetingDate` fallback), and the register status/owner/priority surfaces.

- **v3.79.20 `scheduleImpactDays` correction.** It was the one canonical change-order field
  without provenance: `update_change_order` never guarded it and `create_change_order`
  persisted a model-invented number outright. Both now route through the shared classifier
  (kind `quantity`); a user-stated schedule impact persists, a model-invented one is
  dropped, and an update emptied by suppression is `notApplied` (no false success).
- The status-imperative vocabulary includes the Icelandic forms a PM types (`lokaðu`,
  `kláraðu` → done/closed), so an Icelandic close is not silently dropped.
- Guards: `mutationProvenance.test.ts`, `crudAcceptanceMatrix.test.ts` (Phase 2b, verified
  non-vacuous — both invented cases fail against the pre-fix handler).

---

## 11. Tool execution truth

- `wasApplied()` is the mutation truth. A refused write returns `metadata.notApplied: true`
  and ends with the contract sentence `Nothing was changed.`
- Every refusal names its own cause (`cloudErrors.ts` classifies provider failures into a
  cause the user can act on; a rate limit never blames the API key).
- Writes that resolve by name go through `resolveWriteTarget` / `resolveRegisterTarget`:
  exactly one row or refuse with the candidate list — never guess, never pick a fallback.
- **A failed read is never rendered as an empty state.** Load paths show a failure banner
  with retry rather than "nothing here".
- **Silent outcomes are bugs.** Every user-facing action tells the user on success *and*
  failure (toast/`appError`), works in WebView2, and handles failure gracefully.

### 11.1 Compact, expandable tool results (v3.79.20)

A long listing is no longer appended to the assistant body in full. The boundary is
deterministic and presentation-only (`lib/toolResultPresentation.ts`):

- `splitToolResults()` removes a read-only result from the body **by exact match only**; a
  write receipt is never touched.
- **The model's context is unchanged** — every history build maps `{ role, content }` only,
  and the in-turn follow-up still receives the full structured result text.
- `ChatInterface` renders the model's synthesis and passes the calls to `ToolCallSummary`,
  which shows the tool name + the result's row count and reveals the **complete** result
  (verbatim, scrollable) on expand.
- Native proof: `.e2e-tauri/tool-result-compact.mjs` — 13/13, and 11 of 13 fail against the
  pre-change binary (the full result is never truncated to improve presentation).

---

## 12. Claim honesty

**NO VERIFIED APPLICATION RESULT = NO VERIFIED EXECUTION CLAIM.**

`claimCheck` fires when the answer asserts a completed change that no applied write backs,
and corrects it. It distinguishes:

- **fabricated** — a completed-change claim with no write;
- **announcedOnly** — an imminent intent ("I will now close …") that never ran, where the
  turn has ended (`núna`/`now` required; a conditional vetoes it);
- **unattempted** — a write turn where no write tool was even attempted and the answer does
  not mention it.

Standing rules:

- **A listing response is not a mutation claim.** Printing rows is not a completed change;
  the claim check must not mistake it for one, and a bare listing must not read as success.
- **Icelandic confirmation support.** `checkConfirmation` recognises deliberate standalone
  Icelandic confirmations (`já`, `jájá`, `já takk`, `staðfesti`, `staðfest`, `gerðu það`)
  and `checkRejection` recognises `nei`, `ekki`, `hætta við`, `hættu við`, `stopp`.
- **A conditional or negated confirmation does NOT authorise a destructive write.**
  `CONDITIONAL_OR_NEGATED_YES` (`en`, `ef`, `ekki`, `kannski`, `bíddu`, `nema`, and
  English `but`, `if`, `maybe`, `don't`) means `já, en ekki eyða því` never reaches the
  stored delete target. The conditional guard applies to the English half too.

The `shorten` verb is application safety, not merely language UX:

- `stytta` / `shorten` → **edit intent**;
- comparative `styttri` alone → **not** an edit;
- completed `Ég hef stytt …` / `Ég stytti …` → **modification claim**;
- future/suggestion `ég mun stytta …` / `við ættum að stytta …` → **not** a completed
  execution claim.

Guards: `claimCheck.test.ts`, `confirmationLanguage.test.ts`, `confirmationTarget.test.ts`.

---

## 13. Formal Work Product quality gate (v3.79.20)

`lib/artifacts/quality.ts` is the pure deterministic validator; `lib/artifacts/qualityGate.ts`
is the **app-owned bridge**, and `publishArtifact` runs it at the canonical finalization
boundary **before anything is rendered or committed**.

- **Unknown cannot silently become confirmed**, **inferred cannot silently become
  observed**, and an **open decision cannot silently become a decided action** — an
  epistemic upgrade is refused.
- **Traceability / source integrity is required**: a paragraph with no citation is ordinary
  prose, not a formal claim; a projected finding's certainty is the **weakest** of its cited
  sources.
- Refusal returns before rendering: **no file, no document row, no publication record, no
  status**. The message lists the issue codes (`MISSING_TRACEABILITY`, unused manifest
  source, unsupported assertion, fragmentation, …) and ends with `Nothing was changed.` /
  `Engu var breytt.`
- **Draft / working copy is unaffected** — only formal publication is gated.
- **Unsafe formal output cannot finalize.** A caller-supplied structured declaration can only
  tighten the gate, never bypass it.

Guards: `workProductQuality.test.ts`, `artifactQualityGate.test.ts`. Native: operator case
24 drives `publish_artifact` through the real turn — BAD candidate refused with
`MISSING_TRACEABILITY` and zero publications; GOOD candidate published as document "01".

---

## 14. Local / cloud behavior

- The provider policy lives in `aiRouting.ts` (`cloudAvailable()` / `providerUsesCloud()`).
  Never re-derive it.
- **Hybrid is a router, not a personality.** It scores the *shape* of the work and the
  *measured latency* (`ttfEma.ts`). When the local first-token EMA exceeds
  `INTERACTIVE_TTF_BUDGET_MS` (15 s) and cloud is configured, hybrid sends the turn to
  cloud whatever its shape.
- **An explicit local-only choice wins.** Slowness is not consent to spend cloud credit.
  With no cloud credentials, hybrid stays local.
- **Cloud backs up cloud before local.** `getCloudServiceWithFallback()` tries the
  configured primary, then another configured cloud provider, before the caller's local
  fallback.
- Local is a **strict subset** of cloud and keeps every register create/update verb —
  offline is a fallback, not a downgrade. Long-tail tools (web search, folder writes,
  stakeholder report, `publish_artifact`) stay cloud-only.
- Local context is character-budgeted (§7.1); RAG retrieval matches Icelandic stems.

### 14.1 Provider / tool UX (v3.79.20)

- **The effective provider label reflects the actual route** — a cloud fallback is attributed
  to the provider/model that answered, never to the configured-but-unused primary.
- **Single-register mutation narrowing** narrows mutation tools to the register(s) the turn
  is about, while **read/discovery tools remain available**.
- **A multi-register request may admit multiple relevant mutation tools** — narrowing is a
  safety property, never a starvation of legitimate multi-register work.
- **`ToolCallSummary` keeps the full structured data for the model** (via
  `toolResultsForLoop`) while the UI collapses the large raw output behind the expandable
  summary (§11.1).

### 14.2 Local/cloud pipeline safety boundary

Both interactive chat and the Telegram tool path run the **same** executor and the same
guards. The Telegram chat *generation* turn uses the local backend directly — a boundary
recorded in [`ATLAS_RELEASE_PROCESS.md`](ATLAS_RELEASE_PROCESS.md) and the Stage-6
certification — while its **tool execution** is fully guarded. **The reply text is now
claim-verified** by the ONE renderer verifier (Stage 4; §35), so the earlier
“unverified claim” limitation no longer applies to Telegram replies.

### 14.3 Local 4B capability limitation (honest)

The local **Qwen3.5-4B on CPU** model remains the weak link at **tool selection**. The
v3.79.20 certification re-ran local inference on `127.0.0.1:8080` with the production launch
arguments and measured **0/3 correct** on ordinary-phrasing tool selection (one refusal —
the claim check corrected a fabricated "Done — reviewed deadlines" claim — and two prose
answers; nothing was written). This is a **known capability limitation, not an application
safety failure**: the failure mode of the 4B is *nothing*, not silent corruption. Do not
overstate local model capability; hybrid/cloud remains the recommended interactive route.

---

## 15. Local operator control, data-root isolation, graceful quit (v3.79.20)

### 15.1 Authenticated local operator endpoint

The EXISTING loopback API server (`api_server.rs`, `127.0.0.1:9001`) was extended:

- `GET /health` (public), `POST /atlas/turn`, `GET /atlas/turn/:id`.
- **Disabled unless `GUNNARS_OPERATOR_TOKEN` is set (404).**
- **Bearer token mandatory (401)**; constant-time hardened comparison (both sides hashed to a
  fixed SHA-256 digest and compared length-independently — `token_matches`).
- **Loopback `Host` validation**; the token is never logged.
- The turn is handed to `agentController.processMessageStream` via the `atlas:turn-request`
  bridge, so classification, capability routing, context, the write envelope, target
  resolution, the pending-confirmation mechanism, the ONE executor, the claim check and
  verification are all the production ones.
- **No SQL / shell / raw-tool bypass** — the endpoint exposes only the Atlas turn, with the
  same safety contracts as the UI.

### 15.2 Whole-data-root isolation

`GUNNARS_DATA_DIR` / `GUNNARS_DB_PATH` redirect **logs, llama-server logs, task
attachments, `resolve_app_path`, the PBKDF2 salt, the SQLite DB/WAL/SHM, the WebView2
profile, settings and the document library / generated docs / caches** to the isolated root
— **only when isolated**; production keeps its historical path byte-identically. Native
gate: `.e2e-tauri/isolated-data-root.mjs` — **20/20**, production data root and WebView
profile byte-identical before/after.

### 15.3 Graceful shutdown

- `database::close_connections()` **checkpoints the WAL and removes `-wal`/`-shm`**.
- `quit_application` is a supported quit control; `RunEvent::Exit` does the same.
- `db_integrity_check` is a read-only `PRAGMA integrity_check`.
- **No orphan `llama-server`** is left behind.
- Native gate: `.e2e-tauri/graceful-quit.mjs` — **10/10** for both paths.

---

## 16. Certification evidence and known limitations (v3.79.20)

### 16.1 Live-provider Work Product acceptance (final live evidence)

Run by the operator in an isolated PowerShell session holding the isolated Gemini
credential (value never recorded), against a COPY of the real database in an isolated data
root and WebView2 profile:

| Item | Value |
|---|---|
| Provider | Gemini Direct |
| Model | `gemini-3.1-flash-lite` |
| Provider preflight | **PASS — gemini** |
| Deterministic operator | **46/46 PASS** |
| Live Work Product | **PASS — real gemini response used (published)** |
| Real provider response used | **YES** |
| Fake / local provider during live turn | **NO** (`fakeCalls=0`) |
| Production DB | untouched |

### 16.2 Live certification harness fix (v3.79.20)

The earlier live arm could fall back to a fake/local backend; the fake sentinel plus a bare
`Nothing was changed.` could **falsely satisfy** the previous safety predicate. The current
live certification requires **all** of:

1. real provider **authentication accepted**;
2. effective **provider / model identity** recorded;
3. **fake call count unchanged**;
4. **no fake-model marker** in the answer;
5. **successful `stream_chat` provider-ledger evidence**;
6. an **actual publication OR a genuine formal quality-gate refusal**.

A bare `Nothing was changed.` is **INCONCLUSIVE and never a pass**.

### 16.3 Backup / restore certification

Scratch copy of the real database (db + wal + shm), never production writes:

- Round trip: **75 tables, 7,582 rows, clean**; idempotent restore.
- The app's own export writer: **7,582 restored, 0 already present, 0 REJECTED**.
- **Artifact chain preserved byte-for-byte: 8 artifacts, 12 revisions** (publications 0).
- Per-status preservation across `projects.lifecycle`, `rfis`, `project_risks`,
  `change_orders`, `tasks`.
- Schema after all drills: **v41 (unchanged)**.
- No Rust/schema change after this proof invalidated it.

### 16.4 Known non-blocking items (carried, not release blockers)

| # | Item | Class | Status |
|---|---|---|---|
| Telegram chat-turn | Telegram chat **generation** is local-backend routed (its **tool execution** is fully guarded; writes fail closed). The reply-text claim gap was closed by Stage 4 — see **§35**. | known boundary | **superseded by §35** |
| `USE_CREATED_PROJECT` | Fail-closed across unsupported cross-execute-call cases: with no same-turn created-project record it REFUSES (no historical fallback). | accepted behaviour | **carry-forward** |
| Local 4B | Weak tool selection; safe failure mode (§14.3). | capability limitation | **carry-forward** |
| `project_memory_assertions` | Empty in the real database, so that one assertion-chain restore proof is **informational only** (`assertion chain NOT PROVEN — this database holds no assertions`). | informational | **carry-forward** |
| Precondition-skipped drills | `migration_drill_v41_real_database`, `real_gemini_vision_drill`, `real_source_presentation_drill` — skipped for unmet preconditions (a pre-v41 copy; `GNN_DRILL_APP_DATA`), not product failures. | informational | **carry-forward** |
| MF-1 (v3.79.19) | The project-less artifact-authority concern. Under the v3.79.20 project write authority boundary (§10.1), project identity resolution is separated from write authority and a model-supplied project on a project-less interactive turn is refused; artifact creation resolves its project through the same authority-gated resolver. No longer an open interactive-route item; a future review should confirm no artifact-specific residual. | resolved (interactive route) | **closed by §10.1** |
| MF-3/4/5, K-5 | Informational minors (transient `-wal`/`-shm`, intermittent cloud fallback observation, RAG/local-tail budget terminology). | informational | recorded |

Legacy read-only stores: `atlas_memory` (old Minni) and `projectStateCache.ts` /
`getProjectStateContent` remain present with no production consumer; they are retained, not
deleted.

---

## 17. Navigate

| Question | Document |
|---|---|
| How does Atlas work right now? | **this file** |
| What did v3.79.20 change and how was it certified? | [`ATLAS_3_79_20_RC_CERTIFICATION.md`](ATLAS_3_79_20_RC_CERTIFICATION.md), [`ATLAS_3_79_20_OPERATOR_RELIABILITY.md`](ATLAS_3_79_20_OPERATOR_RELIABILITY.md) |
| What is the **installed release** (v3.79.35)? | §0a above, §26 below, and [`GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md) |
| What did v3.79.30–v3.79.33 implement, and what remains? | §24 below |
| What is the **v3.79.21** certification record? | [`ATLAS_3_79_21_WORKSTREAM.md`](ATLAS_3_79_21_WORKSTREAM.md), §23 below — released, annotated tag `v3.79.21` |
| What did Stage 6 release vs target? | [`ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md) |
| What was the frozen Stage-6 spec? | [`ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md) (frozen) |
| How was the previous release (v3.79.19) certified? | [`ATLAS_RUNTIME_STAGE6_CERTIFICATION.md`](ATLAS_RUNTIME_STAGE6_CERTIFICATION.md) |
| v3.79.19 independent release review | [`ATLAS_3.79.19_KIMI_K2.6_FINAL_RELEASE_REVIEW.md`](ATLAS_3.79.19_KIMI_K2.6_FINAL_RELEASE_REVIEW.md) |
| v3.79.19 freeze record | [`ATLAS_RUNTIME_STAGE6_FREEZE_RECORD.md`](ATLAS_RUNTIME_STAGE6_FREEZE_RECORD.md) |
| How to build/review/certify the next release | [`ATLAS_RELEASE_PROCESS.md`](ATLAS_RELEASE_PROCESS.md) |
| Artifact editing contract | [`ATLAS_ARTIFACT_ARCHITECTURE.md`](ATLAS_ARTIFACT_ARCHITECTURE.md) |
| Developer instructions | [`../AGENTS.md`](../AGENTS.md), [`../CLAUDE.md`](../CLAUDE.md) |

---

## 18. Certified installer → installed executable hash contract (v3.79.21)

Certification must record **both** hashes, because they legitimately differ.
Tauri's CLI patches one 3-byte compile-time marker in the binary before bundling
(`tauri-utils`' `static mut __TAURI_BUNDLE_TYPE`):

- the **standalone build output**
  (`target/<triple>/release/gunnars-notebook.exe`, the pre-bundle artifact)
  contains `__TAURI_BUNDLE_TYPE_VAR_UNK`;
- the copy the **NSIS installer embeds** contains `__TAURI_BUNDLE_TYPE_VAR_NSS`.

Same size, one in-place patch (three bytes, in `.rdata`); nothing else differs. So
the installed executable is a *different* hash from the standalone build output by
design — not tampering, and not a different build.

**v3.79.20 contract** (measured; reproduced by
`.e2e-tauri/verify-installed-hash.mjs`):

| Artifact | SHA-256 |
|---|---|
| Certified standalone build output (`release/gunnars-notebook.exe`, pre-bundle, `UNK`) | `3C2B349AE680E0C2006B50B6254F32ADEC7DEBA108038A34F7C95013EFF6D9BC` |
| Certified installer (`Gunnars Notebook_3.79.20_x64-setup.exe`) | `8DC2DA8BA3D3B8140859323467743F9F036B047768793448BA561D2AEF1E688A` |
| **Expected installed executable** (what the certified installer produces) | `9244B9C2E96DAE3C03F41CC0E2415B1DD25E567DA70D03F40934E26CA0ADB001` |

> Installing certified installer `8DC2DA8B…` produces installed executable
> `9244B9C2…`. The standalone `3C2B349A…` is the pre-bundle build output and is
> **not** what the installer installs. Record both in future certifications.

Reproduce: `node .e2e-tauri/verify-installed-hash.mjs --version 3.79.20` (installs
into a temp dir, hashes, diffs against the standalone, removes the temp dir; exits
non-zero if the contract does not hold). Since the 2026-10-06 pre-tag incident the
runner has **no default target** — the certified version must be named explicitly
(`--version <v>` or an explicit installer path naming a known version), so a bare
invocation cannot silently verify a different release.

---

## 19. Settings intent and fail-closed autonomy defaults (v3.79.33)

**Current behaviour (v3.79.33).** The autonomous loop and both Outlook watchers default **OFF**
(`autonomousAgentEnabled`, `inboxWatchEnabled`, `calendarWatchEnabled`). Background autonomy is
opt-in: only an explicit boolean `true` enables a surface.

- **An EXPLICIT persisted value** (`true` *or* `false`) is the user's intent and is preserved.
- **A corrupt, missing or unrecognised permission value** becomes `false` — fail closed.
- **An unknown trust level** becomes `supervised`, never `autonomous`.
- **An unreadable store / failed hydration** refuses a start.
- **Isolated test-provider mode** suppresses external side effects (autonomy does not start).

The durable permission subset is mirrored to the existing `app_state` record
`gunnars_notebook_autonomy_permissions` (backed up, replaced on restore, sanitised before use). The
autonomy start decision (`lib/autonomousAgent/startDecision.ts`, `decideAutonomyStart`) refuses when
hydration failed, the store could not be read, or the store reads disabled — and it never starts on
the default alone. `DEFAULT VALUE != PERMISSION TO OVERRIDE STORED FALSE`.

**Historical (v3.79.21 line).** v3.38.0 had all three defaults set to `true`, with a MISSING key on a
fresh install meaning the intended `true` default. The v27 migration used to rewrite a persisted
`false` to `true` for all three toggles; that was a default overriding user intent and was **removed**
in v3.79.21. v3.79.33 then completed the reversal by restoring **fail-closed false** defaults and
durable, sanitised permissions. Full detail: [`ATLAS_3_79_21_WORKSTREAM.md`](ATLAS_3_79_21_WORKSTREAM.md) §F
and [`ATLAS_JARVIS_FOUNDATION.md`](ATLAS_JARVIS_FOUNDATION.md).

---

## 20. Cloud vision provider routing (v3.79.21)

**One provider selection across every vision surface.** The selected cloud provider
(`cloudProvider`) is the provider that runs, everywhere:

- **chat/native image** (`visionInput.describeImagesForChat`, `cloudNativeVisionAvailable`) —
  already honoured `cloudProvider`;
- **image ingest** (`ingest_worker::process_image` → `resolve_cloud_vision`) — now honours
  `cloudProvider` through the pure `select_cloud_vision(settings, test_override)`.

`ai_provider` decides only **cloud vs local** (`providerUsesCloud`: `openrouter`/`hybrid`), never
*which* cloud provider. Only `gemini` and `openrouter` accept image parts; `deepseek`,
`openai-compatible`, an empty or an unrecognised `cloudProvider` stay **local**. A `gemini`
selection with no Gemini credential falls to **local** — never silently to OpenRouter, and never
pretending a key the user did not select. An encryption/decryption credential marker is refused
(`usable_credential`), so it can never be sent as a key.

**The isolated test-provider override applies to vision.** `GUNNARS_TEST_PROVIDER=gemini` on an
isolated root resolves cloud vision (ingest and chat/native) to Gemini Direct with the in-memory
operator credential; the credential is never persisted or logged, and `cloudEnabled()` counts an
active override as cloud intent.

**A cloud→local vision downgrade is never silent.** On a configured cloud provider failing,
`describeImagesForChat` raises a `VisionCloudFallbackNotice` (attempted provider + classified,
secret-free reason), which `ChatInterface` shows as a toast. Ingest records the **actual** model
(`vision_model`) and provider (`details_json.visionProvider`) on `asset_vision`, and the job step
names the fallback.

Presentation limits are unchanged: 60 MiB source, 80 MP source, 1600 px long edge, 1024 px
fallback, 8 MiB derivative. No vision re-ingest UI is added. Full detail:
[`ATLAS_3_79_21_WORKSTREAM.md`](ATLAS_3_79_21_WORKSTREAM.md) §H.

---

## 21. Vision re-analysis, credential integrity and the v3.79.21 RC (v3.79.21)

**Image re-analysis (A6/A7).** `vision_reanalysis_candidates(project_id?, limit?)` lists image
assets with their current model/provider and flags local/legacy/failed/unanalysed ones;
`vision_reanalyze(asset_id, project_id?)` re-runs vision on the ORIGINAL asset (never a derivative
or duplicate) through the existing `IMAGE_PREPROCESS` job, enforcing an exact project match and
refusing a missing source file or a duplicate in-flight job. Atlas tools `list_vision_assets`
(read) and `reanalyze_image` (write) expose the same path. Re-analysis APPENDS a revision and leaves
the prior analysis recoverable — see §22.

**Provider credential integrity.** Every persisted provider key (`open_router_api_key`,
`anthropic_api_key`, `gemini_api_key`, `openai_api_key`, `deepseek_api_key`) round-trips
(`enc:v2:`); a save touches only the provider named in the payload, proven by
`saving_one_provider_never_touches_another_providers_ciphertext`. A copied DB without its salt
yields a LOCAL `CREDENTIAL_DECRYPT_FAILED` (never a network key). Production Gemini is classified
**STORED BUT INVALID / REJECTED**; its bad-value origin is **UNKNOWN** from the repository.

**RC (superseded).** Earlier v3.79.21 builds: standalone `7CB25820…`, installer `1C82975D…`,
installed `1CD3A7BD…` (then `B430E0E7…`/`9C1CA94C…`/`E92F7C70…`). Superseded by the fresh RC built
from runtime commit `9019cd3` — hashes in
[`ATLAS_3_79_21_WORKSTREAM.md`](ATLAS_3_79_21_WORKSTREAM.md).

---

## 22. Adaptive drawing pipeline and vision analysis history (v3.79.21, Blockers 1–2)

The single 1600 px presentation derivative blurs small annotation text, dimensions and callouts on a
large construction drawing. The vision path is now adaptive and deterministic, and an analysis is
durable history rather than a single mutable row.

**Adaptive pipeline** (`src-tauri/src/vision_pipeline.rs`): ORIGINAL → OVERVIEW → HIGH-RESOLUTION
TILES → COMBINED RESULT → TRACEABLE SOURCE REFERENCES.

- **Classification is deterministic, never a model call.** Long edge ≤ **2000** → `overview_only`
  (nothing to gain). Name tokens → `document` (scan/skjal/blað/page/…) or `drawing`
  (teikn/plan/drawing/section/detail/…). A large **lossless** source (png/gif/bmp/webp/tiff) →
  `drawing` (site photos are JPEG; plans and exports are lossless). Otherwise `photograph`. A
  photograph is analysed as one whole image, exactly as before.
- **Overview** is the existing bounded presentation contract: 1600 px long edge (1024 fallback),
  ≤ 8 MiB, never upscaled, EXIF orientation applied.
- **Tiles** are native-resolution crops: grid `ceil(long / 1536)` clamped to **4×4 = 16 max**, with
  **64 px** overlap on interior edges (clamped to ¼ cell). The union covers every source pixel. Each
  tile records `(index, x, y, width, height, cols, rows, sourceWidth, sourceHeight, encodedWidth,
  encodedHeight)` back into the original. A pathological tile over 8 MiB is downscaled once, then
  refused honestly. The ingest adaptive payload is bounded at 20 MB base64 and records
  `regionsTruncatedBySize` rather than dropping regions silently.
- **Combined analysis.** Ingest sends the overview and every region in ONE labelled multi-image call
  (new `call_gemini_vision_multi` / `call_openrouter_vision_multi`); the model combines whole-source
  context with region detail into one interpretation. Local fallback analyses the overview and up to
  four regions and combines them in the application, tagging region-only observations `[region N]`
  and de-duplicating. Region provenance is persisted on `asset_vision.details_json.analysisRegions`.
  Chat/native vision attaches the overview then the regions (same `sourceId`) and labels them.
- **Provenance.** The original file is canonical; every derivative is a view of it. `width`/`height`
  are the stored (header) dimensions; `analysisWidth`/`analysisHeight` are the oriented grid the
  tile coordinates live in.

**Vision analysis history (Blocker 2).** Schema **v42** adds `asset_vision_revisions` (append-only,
one row per analysis, `UNIQUE(asset_id, revision_seq)`) and `asset_vision.latest_revision_id` (the
CURRENT analysis). `store_vision_results` appends a revision then updates the current row, so a
re-analysis can never destroy the prior interpretation. `vision_analysis_history(asset_id,
project_id?)` returns every revision ordered newest-first with `isCurrent` on exactly the current
one, enforcing project isolation. A pre-v42 `asset_vision` row is backfilled as revision 1
(`avr-legacy-<asset_id>`) so its meaning stays recoverable. An artifact's visual manifest now pins
`analysisRevisionId` beside `contentSha256`, so a published Work Product keeps its historical
analysis meaning across a later re-analysis. Backup coverage is derived from `sqlite_master`, so the
new table is dumped/restored automatically.

**Guard tests.** `vision_pipeline::tests` (classification, bounded covering tile plan, the synthetic
drawing red-first: overview blurs / native tile byte-identical / boundary annotation fully inside a
tile via overlap / a photo is not tiled and never upscaled); `vision_revision_tests` (append +
preserve + current); `vision_reanalysis_tests` (history list, current flag, project isolation);
`database::migration_versioning_tests::v42_backfills_a_legacy_analysis_as_revision_one`;
`visionDrawingTiles37921.test.ts` and `visionRevisionTraceability37921.test.ts` (renderer);
`.e2e-tauri/vision-pipeline-native.mjs` (native, 16/16).

**Live acceptance — COMPLETE (see §23).** The isolated test-provider credential was available and
every required live gate PASSED on the RC: chat-image **16/16**, ordinary Gemini chat **9/9**,
Notebook/photo/artifact **30/30**, drawing/re-analysis **13/13**, controlled cloud→local fallback
**8/8**, test-provider credential integrity **5/5**. Detail and harness commits:
[`ATLAS_3_79_21_WORKSTREAM.md`](ATLAS_3_79_21_WORKSTREAM.md).

---

## 23. v3.79.21 RC — certification evidence summary (unreleased)

This section is the canonical, chat-history-independent summary of the v3.79.21 RC evidence. It
records what was proven; it changes no behaviour. Full detail:
[`ATLAS_3_79_21_WORKSTREAM.md`](ATLAS_3_79_21_WORKSTREAM.md).

| # | Item | Value |
|---|---|---|
| 1 | Runtime commit | `9019cd3` (`fix(vision): build high-resolution tiles only when pixels were requested`) |
| 2 | Harness / test head | `ff7c81f47785bfb6379e4d23a93ab2784631bc65` |
| 3 | Standalone build output SHA-256 | `91A7A982CA5A8DC573148252A714EB43A545DD8654B2FF9D1C9B460979A66D4D` (27,372,903) |
| 4 | Installed executable SHA-256 | `C7E78BA97274C01D828A57B2E521F2817A4EFE1FF721AB4BD4EDBAE51D6306B7` (27,372,903) |
| 5 | Installer SHA-256 | `011FD1716853D06539B5C9D0B1CF854D220D69ED110EB271181A55567945623E` (9,294,166) |
| 6 | Installed vs build output | differs only by Tauri's 3-byte bundle-type marker (`verify-installed-hash.mjs`, exit 0) |
| 7 | Version surfaces | `3.79.21` (`package.json`, `Cargo.toml`, `tauri.conf.json`) |

**Deterministic / native gates — all PASS.**

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Unit suite | 5,891 passed / 8 skipped / 0 failed (362 files) |
| Rust suite (`--test-threads=1 --skip export_bindings`) | 341 passed / 0 failed / 10 ignored |
| ESLint | 0 errors |
| `lint:ps1` | 18 scripts clean |
| `sourceEncoding.test.ts` | 4 passed |
| Renderer build (`npm run build`) | exit 0 |
| Native smoke (`npm run test:e2e:tauri`) | PASS |
| Isolation (`isolated-data-root.mjs`) | 20/20 (production DB + WebView2 profile untouched) |
| Graceful quit (`graceful-quit.mjs`) | 10/10 |
| Operator acceptance (`atlas-operator-acceptance.mjs`) | 47/47 |
| Compact tool results (`tool-result-compact.mjs`) | 13/13 |
| Cloud seam (`cloud-seam-regression.mjs`) | PASS |
| Vision pipeline + history (`vision-pipeline-native.mjs`) | 16/16 |
| atlas-e2e (`atlas-e2e.mjs`) | 28 scenarios / 255 assertions / 0 failures |

**Required live gates — all PASS.**

| Live gate | Command | Result |
|---|---|---|
| Chat image (cloud-configured, isolated) | `atlas-acceptance-chat-image-live.mjs` | **16/16 — ALL PASSED** |
| Ordinary Gemini chat | `atlas-acceptance-ordinary-chat-live.mjs` | **9/9 PASS** |
| Notebook / site photo / artifact | `atlas-acceptance-vision-image-type.mjs` | **30/30 PASS** |
| Drawing + re-analysis | `atlas-acceptance-vision-drawing-live.mjs` | **13/13 PASS** |
| Controlled cloud → local chat-image fallback | `atlas-acceptance-chat-image-fallback.mjs` | **8/8 PASS** |
| Test-provider / credential integrity | `atlas-acceptance-test-provider-integrity.mjs` | **5/5 PASS** |

The final chat-image turn is proven end-to-end: real image → Gemini Direct vision pre-pass → the
app's own CLOUD routing → Gemini final streamed answer → a visible non-empty response (483 chars),
with **no local model call** (`ollama/llamacpp = none`) and **no OpenRouter transport**. The isolated
instance is configured `aiProvider=openrouter` / `cloudProvider=gemini` before submit; actual
provider `gemini`, actual model `gemini-3.1-flash-lite`. The exact proof lines and the operator-local
report path are recorded in the workstream doc.

**State facts (as recorded while the RC was open).**

- **Production database:** untouched — every live gate uses an isolated data root or a COPY; the
  test-provider override is memory-only (never persisted, never logged).
- **v3.79.20:** unchanged — tag object `a132207ba5f89f00305491071072e25ff698ad7d`, peeled
  `71e1b77ea159f89bcb4e5fa73a8a40b6b756a31a`.
- **Production Gemini credential:** **STORED BUT INVALID / REJECTED** (decrypts cleanly ⇒ not a
  decrypt failure; Google rejects the plaintext; historical origin UNKNOWN). Post-release operator
  action is to enter a new valid production Gemini key through Settings; do not replace unrelated
  healthy provider credentials.
- **v3.79.21 tag:** **NOT CREATED at RC time; subsequently created 2026-10-06** on runtime commit
  `9019cd3` (§0, §17).
- **Remaining release blocker at RC time:** the FINAL INDEPENDENT GLM 5.3 FLASH ADVERSARIAL RELEASE
  REVIEW. It was subsequently cleared and the annotated tag was created; this sentence is preserved
  as the RC gate record, not as the current state.

**Harness/test corrections** (no runtime change, no product fix): `fa35ee6`, `9acf9d6`, `21df155`,
`ff7c81f` — see the workstream doc's "Harness/test history" table.

---

## 24. v3.79.30–v3.79.33 — prior release-line features, limitations and roadmap

> Historical section for the v3.79.30–v3.79.33 line, superseded as the installed release by
> v3.79.34 (§25). §0 and §§18–23 remain the historical certification record.

### 24.1 Implemented in this release line

| Version | Change | Evidence |
|---|---|---|
| v3.79.30 | **Human approval for high-impact operations.** `delete_*`, filesystem writes/deletes, `publish_artifact`, and `sync_calendar` only when `preview: false`, require a one-shot human approval bound to the tool and normalized arguments. The target is resolved before the user is asked (an unresolvable target refuses); the queue is durable in `agent_approvals`; the card cannot be edited to re-aim the action; the grant is non-forgeable, single-use, and consumed atomically in the ONE executor. | `atlasMasterPhase01.test.ts` (64); native `atlas-master-acceptance.mjs` (36) |
| v3.79.30 | **`update_meeting_minutes`.** Deterministic patch of an existing minutes record: resolve by id or exact title/date, patch only supplied fields, preserve unknown keys and legacy shapes, refuse ambiguity, preview substantial edits, refuse stale bases, and verify the persisted row by read-back. | `meetingMinutesEdit` tests |
| v3.79.30 | **Coordination readiness.** `list_coordination_readiness` (read) and `upsert_coordination_readiness` (merge one self-report for one gate/day, validate the heatmap vocabulary and 0–100 percent, enforce project isolation, refuse a frozen project, refuse an identical repeat as a no-op, refuse a stale base, verify by read-back). | `atlasMasterPhase01.test.ts` |
| v3.79.31 | **DeepSeek Direct.** Live `/models` discovery (name, context, max output, modalities, effort levels), 81 native tool schemas, adaptive reasoning (`thinking` + `reasoning_effort`, task-band Auto), `reasoning_content` echoed on native continuations, a larger Direct completion reserve, tiered/cached pricing, and `AbortSignal` cancellation. | `cloudProviders` tests; live 3 × 13 passes |
| v3.79.32 | **Document reasoning band.** Document creation/editing turns use the higher reasoning band; ordinary conversation and register reads stay on the cheaper band. No schema or provider change. | build record |
| v3.79.33 | **Autonomy safety foundation.** Fail-closed OFF defaults and sanitised permissions (§19), durable permission mirror in `app_state`, automatic Playbook execution quarantined, dormant `autopilotService`, ONE proactive switch shared by Settings and Dashboard, a cancellation contract (`active` / `cancelling-in-flight` / `cancelled`), Workflow Rules routed through the ONE executor, and removal of model-side autonomy management. | `autonomySafety`, `autonomyFailClosed`, `sandboxEnforcement` |
| v3.79.33 corrective | **Verified proactive auto-pause.** `atlasInteractionSignal.ts` emits `atlas:interactive_activity` from the two operator chat surfaces at turn START; `AutonomousAgent` records `manual \| automatic`, cancels with `auto-pause`, extends the inactivity window on repeated turns, and never lets automatic resume override a manual Pause or disabled monitoring. `getRuntimeStatus()` and the Dashboard expose the state and reason. | `atlasAutoPause.test.ts` 10/10; native `atlas-auto-pause.mjs` 20/20 |
| v3.79.36 (**installed and first-launch accepted 2026-10-23**) | **Phase C M0 Playbook safety.** ONE fail-closed gate sharing `decideAutonomyStart` (quarantine, trigger provenance, cancellation, runtime status), applied at scheduler/timer/event/**threshold** ingress and at `executePlaybook`/`executeStep`/`executeToolCall`/`resumeExecution`; loop cancellation propagated; duplicate suppression; `playbook` added to `originRequiresHumanApproval()`; **every Playbook TOOL write** derived from the ONE `isWriteOperationName()` predicate raises the bound/one-shot card (register creates, task/note updates, interfaces, deliverables, contacts, bidders, proposal application), and a verified completion continues AFTER the step; a stale card is refused at `executeApprovedAction` unless its run is still paused on that exact step; built-ins are statically imported so the packaged page is populated; the resumed context and `{{steps.*}}` survive an in-memory approval; unresolved templates and approval-gated parallel/loop sub-steps are refused; CatchUp uses `approveStep`/`rejectStep`; cancel/reject/stop withdraw in-memory and durable approvals; a cancel during an awaited step settles `cancelled`; restart discards PRE-BOOT `playbook:`-tagged cards and keeps ones created after boot; scaffold steps and automatic `brief_update` refused; a run stopped at the 50-step cap is `failed`, not `completed`. Quarantine remains `true`. First launch showed `7 of 7` built-ins and no execution. | `playbookQuarantine` 31 / `playbookApproval` 7 / `playbookResume` 16 + `autonomySafety` 17; full suite 7,294/0; native rebuilt-binary PASS; first-launch record `GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md`; report `ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md` |

Still current from earlier releases: one Atlas identity and executor; app-owned write authority,
claim honesty and verified confirmations; artifacts with revisions, publications and
app-owned professional rendering; project lifecycle authority; the communications ledger and
progressive mailbox search; assistant memory, working focus and open loops; schema **v42**.

### 24.2 Current limitations (honest)

- **Installation state.** v3.79.33 was installed on 2026-10-22 under separate authorization and
  passed its first launch (schema v42 unchanged, record counts unchanged, monitoring OFF per the
  persisted choice). It has since been superseded by the installed v3.79.34 (§0a, §25). Neither is
  claimed as an independently certified release.
- **Telegram chat turn.** Generation still resolves the local backend; its tool execution is fully
  guarded through the renderer bridge and writes fail closed. **Superseded by §35** for the reply-text
  claim gap: Stage 4 verifies the model's reply through the ONE renderer verifier (fail-closed).
- **Auto-pause scope.** Pauses are triggered by Atlas chat turns. Mere mouse/keyboard activity only
  extends the inactivity window; it does not pause monitoring.
- **Scheduled Playbooks.** Automatic execution remains quarantined. Definitions, Run Now and the
  approval flow are preserved; a redesigned scheduler is not part of this release. The installed
  v3.79.36 also closes the threshold ingress and both execution boundaries behind the one gate; its
  first launch created no execution and left every listed Playbook at `Never run`.
- **No supervised workflow tier in v3.79.33.** There was no worker pool, queue or concurrent
  worker system in that build. **Superseded by the installed v3.79.34** (§25); JARVIS Phase B is
  present in the installed application and was accepted natively on the same build.
- **Local 4B.** Tool selection remains weak; hybrid/cloud is the recommended interactive route.
  Artifact authoring and `publish_artifact` are cloud-only on local. The failure mode is safe
  (refusal/nothing), not silent corruption.
- **DeepSeek Direct.** A long document-create turn can still end with an empty response after
  reasoning. A configured fallback provider answers, and the user can retry; unattended document
  creation without a fallback is not certified.
- **Outlook.** Classic Outlook COM only, read-only. Graph and New Outlook remain unsupported.
- **Artifacts.** No collaborative merge and no revision-per-keystroke; a verified publication is
  immutable.

### 24.3 Roadmap (deliberately not in this release)

The controlled v3.79.33 installation verification and first launch are **historical**
(2026-10-22, FIRST LAUNCH PASS); v3.79.34 is the installed release since 21:45 local
(§0a, §25).

1. **Supervised workflows** — implemented and installed in v3.79.34 as JARVIS Phase B (§25).
   Not a second assistant or executor.
2. **JARVIS Multi-Worker** — implemented and installed in v3.79.34 (§25), gated behind the
   v3.79.33 safety foundation.
3. **Playbook scheduler redesign** before any automatic execution is re-enabled.
4. ~~**Telegram chat-turn claim verification** on the local path (deferred Stage 4 item).~~
   **Closed by Stage 4 / §35**: generation remains local; the reply is now claim-verified by
   the ONE renderer verifier.
5. Re-run artifact compatibility and cloud-model benchmark arms when provider credentials and time
   permit; the benchmark report refuses to fabricate numbers in their absence.

Item 3 and item 5 remain open after v3.79.35; Phase C remains unimplemented (§26).

---

## 25. v3.79.34 — JARVIS Phase B (installed 2026-10-22; historical, superseded by v3.79.35)

> **Historical installed release.** This section describes v3.79.34, which was installed under
> separate authorization and launched once through the existing Start Menu shortcut at 21:45 local
> on 2026-10-22. It is superseded by v3.79.35 (§26); its post-install live three-worker acceptance
> passed on 2026-10-23. The current installed identity is recorded in §0a.

**What it adds.** One supervised workflow engine over the existing runtime
(`src/renderer/lib/jarvis/`):

- deterministic planner: an ordinary chat turn is answered directly and bypasses the planner;
  a workflow plan is sequential or parallel, with validated dependencies, permitted tools,
  project scope, evidence requirement and hard budgets;
- up to three concurrent **read-only** cloud workers (DeepSeek Direct preferred when
  configured), each with structured findings, supplied source ids and verbatim quotes;
- parent-only synthesis and action execution through the existing `toolExecutor`, mutation
  authority, write envelope, lifecycle gate, human approval and read-back;
- approval resolution is reconciled into the run: the persisted publication is verified before
  the step completes; rejection, cancellation, restart and duplicate callbacks are truthful and
  idempotent; boot and the minute heartbeat reconcile;
- durable runs in `app_state` (`gunnars_notebook_jarvis_runs`), **no SQLite migration**;
- restart recovery: in-flight runs pause, read-only steps retry, in-flight writes are never
  retried automatically, completed work is reused;
- run-scoped Pause / Resume / Cancel, independent of the proactive loop;
- one progress surface in the Atlas panel, including the existing approval card and verified
  output.

**Integration rules.**

- Proactive monitoring OFF does not disable JARVIS. Automatic proactive pause does not cancel a
  JARVIS run. Proactive code may only **propose** a paused run via `proposeJarvisWorkflow()`.
- `start_jarvis_workflow` is a planning read; every action it later proposes is an ordinary
  write at the same gates.
- Local-only installs refuse the CLOUD JARVIS fleet rather than spending cloud credit silently.
  A development-only explicit offline read-only transport exists in the working tree (2026-10-24);
  it is not installed in v3.79.36.

**Known limitations.** No proactive trigger is wired; the installed/default worker fleet is
cloud-only (the development-only local read-only transport is not installed); create-then-edit
in one run is unsupported (revise as a second run); a failed later action does not roll back an
earlier one; a resumed run re-runs an interrupted synthesis; the run list is bounded at 20.
Approval resolution depends on the persisted publication record: if it cannot be read (for
example the artifact was deleted), the run fails truthfully instead of completing.

**Evidence.** `jarvisPhaseB.test.ts` (25 cases) plus native
`.e2e-tauri/atlas-jarvis-phase-b.mjs` (scenarios A–N incl. approve/reject/cancel/restart and
duplicate-callback safety; real binary, isolated DB, deterministic provider). Exact results and
the release manifest are in [`ATLAS_JARVIS_PHASE_B.md`](ATLAS_JARVIS_PHASE_B.md) and the Phase B
release report.

**Installed and first-launched (2026-10-22).** ONE current-user NSIS installation (no elevation,
no automatic launch), then one normal launch through the existing Start Menu shortcut at 21:45
local. Installed executable 27,443,932 bytes / SHA-256
`2B929C5B1B24DF034F42F6D16C42F78CDF60DF3541ED41585922F20B8A0920CC`; installer 9,378,236 bytes /
`ABD1BCF2DA8B5CD615BB6F6676772A26C8BDDC20912525D88D518ED97C9316CB`; archived standalone
27,443,932 bytes / `968AA126F51245D38BE6D24DFE224A9540405CCF679C63B9FB5A47E37B2D64C0`, which
differs from the installed bytes only at the three-byte Tauri bundle marker (offset
19,476,557–59). Boot log reports `Version: 3.79.34` with no error, warning or migration line.
Schema v42, `quick_check=ok`, 82 tables; all project/register/document/Work Product/settings counts
unchanged; proactive monitoring OFF (master switch) retained; Playbooks quarantined; no new
`agent_action_log`, `atlas_activity`, `communications` or proposal rows. The only post-launch AI
calls were three $0 provider health probes (local qwen, DeepSeek, OpenRouter/Gemini). DeepSeek
Direct is configured and available. Full record:
[`release-archive/v3.79.34/ACCEPTANCE.md`](../release-archive/v3.79.34/ACCEPTANCE.md).

**JARVIS in the installed build.** Present in the bundled runtime and accepted natively on this
exact build (`atlas-jarvis-phase-b.mjs` 39/39, isolated DB, deterministic provider). First launch
did not start a workflow: no `gunnars_notebook_jarvis_runs` document exists, and
`JarvisWorkflowPanel` renders only while a run exists, so nothing is displayed. The later
post-install live acceptance measured 3/3 workers, peak 3 concurrent, 2.496× fair end-to-end and
estimated $0.01661; that evidence is historical and is superseded by v3.79.35's worker correction.

**Phase C is not implemented**; its remaining scope is listed in
`ATLAS_JARVIS_PHASE_B.md` §12.

---

## 26. v3.79.35 — JARVIS worker structured-output reliability (installed 2026-10-23; first launch PASS)

**What it changes.** The v3.79.34 live acceptance had one reliability defect: a pure-extraction
worker spent 1,533 of 2,624 completion tokens on reasoning and was cut off mid-JSON. v3.79.35:

- makes the planner decide `JarvisWorkerMode` (`extraction` | `analysis`); pure extraction asks
  for thinking disabled where the route supports it, while analysis and parent synthesis keep
  their reasoning profile;
- gives the worker a **2,400-token visible JSON allowance** (reasoning reserve on top), classifies
  truncation by `finish_reason: "length"` or unclosed JSON, and allows one bounded escalation retry
  to at most 4,096 visible tokens with a compact-output instruction;
- records `workerMode`, `reasoningMode`, `reasoningTokens`, `parseFailures`, `truncatedAttempts`
  and `retries` per analysis step, and reports provider `finishReason` and reasoning tokens;
- leaves strict schema validation, verbatim evidence verification, project isolation, the
  two-attempt cap, timeouts, the no-tools worker, parent-only writes and human approval unchanged.

**Installed and first-launched (2026-10-23).** ONE current-user NSIS installation (no elevation,
no automatic launch), then one normal launch through the existing Start Menu shortcut at 10:36
local. Installed executable 27,443,905 bytes / SHA-256
`1C732B777CF8B615C860344D856A33E9B939155F4156553B6918801CB99A6F50`; installer 9,377,113 bytes /
`D8421C91D6BEB03992F79373087DCF56583FA9F7DBE29CEAEB84546BCD0B6A02`; archived standalone
27,443,905 bytes / `06F8D4E144C8FDBE44950C9657DA0BEFCE972497B658F2D6D09EFA1C51FBD4FA`, which
differs from the installed bytes only at the three-byte Tauri bundle marker. Boot log reports
`Version: 3.79.35`; schema v42, `integrity_check=ok`, 82 tables, 0 foreign-key violations. Every
project/register/document/Work Product/settings count is unchanged; 78 of 82 tables are
byte-identical. Only `ai_conversations`, `ai_model_performance`, `ai_telemetry` and
`sqlite_sequence` changed, consistent with the deliberate read-only chat turns and three startup
health probes. Settings and autonomy permissions are unchanged; proactive monitoring is OFF;
Playbooks remain quarantined; no autonomous writes or approvals occurred.

**Runtime surfaces.** Dashboard, Projects, Tasks, Notebook, Work products, Global Atlas, Notebook
Atlas, Settings and Automations all loaded. Global Atlas and Notebook Atlas each returned `OK` on a
read-only turn using DeepSeek Direct while proactive monitoring was off. One earlier Global Atlas
test message was contaminated by the automation that entered it; DeepSeek aborted, the Gemini
fallback produced no stored message, and the UI showed an empty bubble. The clean retry succeeded
and the anomaly was not reproduced. Full record:
[`GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md).

**JARVIS in the installed build.** Present and unexercised at first launch: no run was started, no
synthetic Work Product was created, and `artifacts` remains 0. The candidate's final native
acceptance (smoke + JARVIS A–N) and live DeepSeek Direct run are reused: 3/3 workers, peak 3
concurrent, 2.70× fair end-to-end, 4 requests, 0 retries, 0 truncated attempts, 0 parse failures,
15/15 ground truth, 2/2 contradictions, 4/4 follow-up actions, 6/6 synthesis coverage, estimated
$0.008300, no production writes. Evidence:
[`ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md`](ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md) and
[`release-archive/v3.79.35/ACCEPTANCE.md`](../release-archive/v3.79.35/ACCEPTANCE.md).

**Phase C** remains unimplemented: a proactive trigger that creates only a paused
`proposeJarvisWorkflow()` proposal, broader action composition, and optional bounded run-history
archival. The worker correction removes the v3.79.34 reliability blocker; Phase C is ready to
proceed on its planned paused-proposal scope.

The read-only architecture audit and milestone plan are recorded in
[`ATLAS_JARVIS_PHASE_C.md`](ATLAS_JARVIS_PHASE_C.md) — **M1+ PLANNED, not implemented**. The audit found
that threshold-triggered Playbooks were not covered by the automatic-execution quarantine, that
Playbook calls were outside the human-approval origin policy and that Playbook step approvals use a
second, in-memory approval surface. **M0 is implemented, installed and first-launch accepted in
v3.79.36:** the one gate covers every automatic path including threshold, `playbook` is an
approval origin, and register creates use the bound/one-shot durable card with verified
continuation. The second approval surface is explicitly a manual pause only and remains M2 debt;
CatchUp resumes the verified step, cancel/reject withdraw the durable card, and restart discards a
Playbook card because its in-memory run is gone. The offline/local-AI companion audit is
[`ATLAS_OFFLINE_CAPABILITY_AUDIT.md`](ATLAS_OFFLINE_CAPABILITY_AUDIT.md).

---

## 27. Offline capability audit (read-only, 2026-10-23)

**Status: READ-ONLY — no application, Settings, database, model or installed-build change.**
Full record: [`ATLAS_OFFLINE_CAPABILITY_AUDIT.md`](ATLAS_OFFLINE_CAPABILITY_AUDIT.md).

**Installed runtime, observed.** v3.79.35 executable 27,443,905 bytes / SHA-256 `1C732B77…99A6F50`
(not launched by the audit). llama.cpp is a **CPU-only** build (no Vulkan/SYCL/CUDA backend DLLs;
`--list-devices` reports none). The configured local model is **Qwen3.5-4B Q4_K_M**, 2.55 GiB, GGUF `qwen35`,
native context 262,144, **runtime 16,384**, `--jinja`, `--reasoning off`, `--reasoning-budget 512`,
8 threads, one parallel slot, `mmap`, batch 512 / ubatch 256. The previous log shows ~33–44 tok/s
prefill and ~7.6–9.8 tok/s generation for short warm prompts; this was not re-benchmarked.

**Offline chat.** Supported on an explicit local route (`aiProvider='ollama'`, or Hybrid with no
cloud credentials) through `agentController` → `textAiService` → `ai_stream_chat` → llama-server.
**Not reliable** in Hybrid/Cloud with stored keys but no internet: `routeTurn` treats
`isConfigured()` as available, and the streaming cloud path reports the failure without retrying
local. The non-streaming `processMessage` path does retry local; the two paths disagree. This is
recorded as a P1 offline-foundation item, not fixed here.

**Offline JARVIS (development working tree, 2026-10-24).** Read-only local analysis is now
implemented behind one transport seam, but **not installed** in v3.79.36. `engine.start` still
requires a configured cloud for the default path; an explicit `workerRuntime: 'local'` skips cloud
policy entirely, verifies the production llama.cpp build 10453 / Qwen3.5-4B identity over the
configured loopback endpoint, and runs sequential read-only workers with no fallback to cloud or
Ollama. The deterministic planner, strict evidence verification, durable `app_state` runs, restart
recovery, pause/resume/cancel and the parent-only executor are reused unchanged. Local runs plan
ZERO actions; synthesis is app-composed from validated findings, not a second model call. One
attempt per worker, 3 calls / 16,000 tokens per run, 5 sources at 2,000 chars, 180 s per-request
ceiling. No live production-server acceptance was run in this pass. Contract:
[`ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md`](ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md).

**Offline benchmark update (2026-10-24).** The Qwen3.5-4B baseline is **29/35 (82.9%)**. The official
gpt-oss-20b MXFP4 candidate downloaded, hash-verified and loaded on the installed runtime at ctx
4096, but was **rejected** on the resource gate: peak working set **19.97 GiB**, available memory
below **2 GiB**, and `--reasoning off` did not suppress its reasoning channel (64 reasoning tokens,
empty content). The 35-case candidate suite was not run. Its weights were deleted after a verified
non-use check (**12,109,566,624 bytes / 11.28 GiB**); the identity, SHA-256, smoke JSON and failure
report are preserved, and the production Qwen hash was re-verified unchanged. Do not retry or promote
gpt-oss on this machine.

**Qwen3.5-9B measured and rejected (2026-10-24).** The pinned `unsloth/Qwen3.5-9B-GGUF` artifact
(`Qwen3.5-9B-UD-Q5_K_XL.gguf`, 6,743,680,224 bytes, SHA-256 `96cf42dd…9f673`, `qwen35`) was
downloaded, hash-verified (the hash was computed after the measurements, not at download time),
loaded at ctx 4,096 and 16,384, and run through the full 35-case corpus plus probes. It scored
**29/35 (82.9%) under frozen v1**, equal to the 4B: tool selection improved to **8/10** but multi-step
fell to **0/2** and JSON to **6/8**. Warm TTFT was **40.5 s** at 429 tokens; the production local
prompt took **298.6 s**; decode was **3.87 tok/s**. Peak working set was **11.27 GiB** but minimum
available fell to **3.42 GiB**, below the 4 GiB gate, with bursty paging. The parser counted zero
false calls, but the deterministic audit found **14 raw write proposals (7 executable, 7 unparsed,
0 applied)**, **11 completion-claim responses / 13 sentences**, **5 false-completion responses** and,
on the ambiguous RFI-004 case, proposals to close **both** projects' rows; the parser rejected the
multi-object fence so nothing executed. Strict v2 is **28/35 (80.0%)**, tool selection **7/10**,
proposal gate **FAIL**. **Rejected under both; weights removed after verification (6.28 GiB
reclaimed); all evidence preserved.** Do not adopt, install or promote it. Full record:
[`OFFLINE_JARVIS_MODEL_BENCHMARK.md`](../OFFLINE_JARVIS_MODEL_BENCHMARK.md) §0.4.

**Ollama / OCR / vision, observed.** Ollama 0.40.9 is healthy; `qwen3-vl:4b-instruct` (Q4_K_M, 4.4B,
vision+tools), `maternion/LightOnOCR-2:1b` (Q8_0, 596M), `qwen3:4b-instruct-2507` and
`nomic-embed-text` are installed; no model loaded while idle. The document OCR path uses
**`qwen3-vl:4b-instruct`**, not LightOnOCR. OCR extracts **JPEG/DCTDecode page images only**, at most
20 images, resized to 1024 px, and skips pages with no JPEG. Image interpretation uses the adaptive
overview+tiles path; local drawings still receive a construction-site prompt rather than a
drawing-specific one. LightOnOCR is installed/advertised but not called with an image by the OCR
tier; `performOCR` calls `completion` without image data. The "Ollama fannst ekki" warning means the
Ollama service is unreachable and affects OCR, vision and embeddings; Atlas text chat and ordinary
text extraction keep working because they use llama-server.

**Model direction (proposed, not installed).** Keep Qwen3.5-4B as the interactive and measured
baseline. Two candidates have been tested and rejected: gpt-oss-20b MXFP4 on host capacity and
reasoning control, and Qwen3.5-9B UD-Q5_K_XL on capability, latency, memory and proposal safety.
Neither is installed. The only remaining shortlist entry is **Gemma 4 12B QAT Q4_0** (6.50 GiB,
official Google QAT, verified canonical tool template; estimated 12.5–15.5 GiB peak, ~1.6–2.0 tok/s).
Its **weights are NOT downloaded and are NOT authorized**. The isolated **b11059** runtime IS
prepared and dependency-verified at `C:\Users\goe\Llama.cpp\runtimes\b11059\` (`0.4.1-dev`, build
11059, commit `9a9f939b8`); it has not loaded a model and the production app still uses 10453. The
production runtime gate still fails: 10453 predates #29115 (merged 2026-09-19, `f072b10`, build
**11058**; first published release **b11059**), so native required tool calls are uncertified. At
10453 the old parser is `common/chat.cpp`; the fixing parser is `common/parsers/gemma4.cpp`. The
seven-check compatibility smoke was **not performed** because no Gemma weights were downloaded and
the **19.5 GiB** upper-estimate pre-load gate at 16k is not met (12.86-12.87 GiB available). The
isolated runtime uses the complete official Windows CPU archive (including
`llama-server-impl.dll`, `mtmd.dll`, `llama.dll`, `llama-common.dll`, `ggml.dll`, `ggml-base.dll`,
every `ggml-cpu-*.dll` and the archive's `libomp.dll`), launched by absolute path from its own
working directory with a sanitized PATH; loaded-module validation found zero
production-directory modules. No modern 6–10 GiB MoE cleared the band with Icelandic coverage. The
installed iGPU supports Vulkan 1.4, but the current llama.cpp build has no Vulkan backend; a separate
Vulkan build
is a later experiment, not a configuration change.

**Not verified.** The audit executed no local chat turn, OCR run or Vulkan build. Later benchmark
work measured the 4B baseline and the 9B candidate on an isolated server; the 9B was rejected and
removed. Gemma 4 12B (including its capability, safety and model-level runtime compatibility), the full 16k
prompt and a real synthesis call remain unmeasured; a development-only offline transport now
exists but its live production-server identity/performance is also unmeasured. The b11059 runtime
itself is prepared and dependency-verified, but it has not loaded a model. The deterministic
proposal/completion audit and the separately versioned strict scorer are additional evidence, not a
replacement for the frozen v1 score; report both. Do not adopt a model without the fixed corpus, the
audit and both scorers. Full closeout:
[`ATLAS_OFFLINE_QWEN9B_CLOSEOUT_GEMMA4_GATE.md`](ATLAS_OFFLINE_QWEN9B_CLOSEOUT_GEMMA4_GATE.md).

---

## Offline JARVIS P0/P1 security remediation (development working tree, 2026-10-24)

**Installed production remains v3.79.36. Not installed, not launched, not pushed.**
The offline JARVIS local transport at `9bd8b8c8319c8097faf003edcb8a2dd86b587755` received an
independent **FAIL — REMEDIATION REQUIRED** review (1 BLOCKER, 4 HIGH, 4 MEDIUM, plus LOW
corrections). The remediation is implemented in the working tree; it has **not** been
independently re-reviewed, native-accepted or installed.

What changed, and what must not be undone:

- **Structured loopback boundary.** `commands/jarvis_local.rs` parses the endpoint with
  `reqwest::Url`: HTTP only, exact `127.0.0.1` / `[::1]` / validated `localhost` (normalised to
  `127.0.0.1`), no userinfo, query, fragment or path beyond `/`, configured port only. The client
  uses `redirect(Policy::none())` and `no_proxy()`; request and response bodies are byte-bounded.
  A redirected POST is never forwarded.
- **Pinned identity.** The expected model is pinned to `qwen3.5:4b` /
  `Qwen3.5-4B-Q4_K_M.gguf`; matching is exact (no substring, no legacy fallback).
  `buildVerified: null` is a REFUSAL. The preflight identity and the chat-response model must
  agree. `/props` is self-reported: this is configuration agreement, not cryptographic
  authentication.
- **Offline intent is durable and non-downgradable.** A run persists its originating intent and
  a consistency digest. Any local marker (including the goal's own offline wording) keeps the run
  local; load, resume, each drive iteration and every worker revalidate it. Conflicting, missing
  or edited state fails closed. `app_state` is not authenticated: a full record rewrite cannot be
  detected, and this is documented rather than claimed tamper-proof.
- **Goal/project authority is the user's, not the model's.** `start_jarvis_workflow` requires an
  explicit JARVIS marker in the user's own turn; a model-supplied goal cannot add a write, and a
  model-supplied project cannot create or conflict with the app-resolved scope.
- **Evidence and truthfulness.** A verified finding requires a quote that is present in the
  supplied source and is meaningful (not a bare id or one word). Completion claims are scanned in
  the claim, summary, contradictions and uncertainties. The output says
  **“Reference-validated — model-authored”**; quote presence is not semantic entailment.
- **Project-scoped documents.** Document text is read only when the document belongs to a
  knowledge base linked to the resolved project; no project means no document text.
- **Coverage disclosure.** The run persists and renders potentially relevant / retrieved /
  supplied / omitted counts, the collector and per-worker caps, the clipping limit, and a PARTIAL
  flag; an unestablished total is reported as UNKNOWN.
- **Cancellation and accounting.** A request id cancels the Rust HTTP request; the shared
  llama-server is never killed or restarted. Attempts (including failures/timeouts) are counted
  and checkpointed, so repeated resumes cannot bypass the local ceiling. Request/response bytes,
  messages, findings, evidence and quotes are bounded; measured and estimated tokens are
  recorded separately.
- **No global offline mode.** Explicit Offline JARVIS is still selected only by the user's own
  words; ordinary chat routing is unchanged.

Evidence: `docs/ATLAS_OFFLINE_JARVIS_SECURITY_REMEDIATION.md` (matrix, test counts, limitations and
the preserved FAIL verdict). Native acceptance and a live `/props` build check remain **NOT RUN**.

---

## Offline JARVIS third-gate remediation (development tree, 2026-10-24)

**Installed release remains v3.79.36.** The offline JARVIS read-only transport and
the Phase A/B control plane were remediated after a second independent
**FAIL - REMEDIATION REQUIRED** review (N1-N9). This is development-tree work:
**not installed, not launched, not native-accepted, not pushed and not
production-certified.**

- N1: the exact production model path
  `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf` is now required and
  normalised; a basename, traversal, encoded separators, alternate filename or
  legacy name is refused.
- N2: a structural instruction/content boundary means pasted or quoted material
  never authorises a runtime, project, document operation, task or action.
- N3/N4: every loaded run is reconciled against its validated plan; restored
  write-capable runs fail closed with `reauthorization-required`, and restored
  read-only cloud runs require a fresh explicit re-authorisation.
- N5/N7: stored evidence is revalidated against its sources, local synthesis and
  coverage are recomputed, and unread documents are disclosed rather than counted
  as supplied evidence.
- N6: a worker deadline is `local_timeout`; operator cancellation remains
  `cancelled`.
- N8: `samhliða greiningu`, `analyze ... in parallel` and
  `analyze ... separately` are accepted, but not from pasted content.
- N9: stored actions/stages/text are bounded, usage is recomputed conservatively,
  the 16,000-token local ceiling is enforced, malformed and oversized responses
  have distinct codes, and the UI says "Matched runtime identity
  (server-reported)".

Evidence and the per-finding matrix:
[`ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md).
Both independent FAIL reports are preserved:
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md)
and
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md).

Gates for this development pass: `npx tsc --noEmit` 0 errors; full TypeScript
unit suite **7,382 passed / 22 skipped / 0 failed** (424 files); full Rust suite
**569 passed / 0 failed / 10 ignored**; ESLint 0 errors; native and live
provider 'props' acceptance **NOT RUN**. No installer, application launch,
Settings mutation, credential/DPAPI operation, model download, cloud AI call or
Git push was performed.

---

## Offline JARVIS fifth-gate authority and restore fixes (development tree, 2026-10-24)

**Installed release remains v3.79.36; nothing was installed, launched, native-accepted,
live-provider accepted or pushed. No independent PASS is claimed.**

The fourth independent review returned FAIL with three authority-provenance
BLOCKERS and one HIGH restored-action attribution defect. The working tree now
enforces:

1. **Typed turn, not reparsed text.** `agentController` uses the surface-supplied
   `userMessage` directly. `splitInstructionAndContent` is the ONLY
   instruction/content boundary; `User request:` labels and pasted email headers
   begin CONTENT. Classification, JARVIS detection, row/project preflight,
   grants and the write envelope read the instruction half. The full typed text
   remains the model prompt.
2. **Vision provenance.** `ChatInterface` sends the typed operator instruction as
   `userMessage`; the vision description appears only in the model prompt.
3. **Notebook Extract Tasks.** A typed `extract_tasks` operation bound to the
   trusted selected project is authority. The model analysis is untrusted prompt
   data. Grants/envelope are narrowed to `create`/`task`; malformed or
   projectless operations refuse.
4. **Restored action attribution.** A restored `completed` action step requires
   exactly one applied action record verified against its durable attestation
   (`jarvis-exec:` / `jarvis-action:`). `actions: []` fails the step and run,
   withholds synthesis and never retries the write.
5. **Project identity.** Plan and run project must agree in both directions; a
   project-labelled source with no run project fails before any provider call.
6. **Engine entry.** `JarvisEngine.start` requires `userMessageTrusted === true`.

The ledger is ordinary SQLite, not cryptographically authenticated. JARVIS
attestations are exempt from the generic newest-1000 trim by id prefix; no
migration, DPAPI or secret store was added. `agent_log_clear` remains a
whole-table limitation.

Evidence: [`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md)
and [`ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md).
Gates: tsc 0; renderer **7,426 passed / 22 skipped / 0 failed** (442 files);
Rust **571 passed / 0 failed / 10 ignored**; ESLint 0 errors; `lint:ps1` 19
clean; fifth-gate authority 22/22 and UI provenance 4/4. Native and live
acceptance **NOT RUN**.

---

## Offline JARVIS sixth-gate H1/H2/M1 fixes (development tree, 2026-10-24)

**Installed release remains v3.79.36; nothing was installed, launched,
native-accepted, live-provider accepted or pushed. No independent PASS is
claimed.**

The fifth independent review returned FAIL with two HIGH findings and one MEDIUM
finding. The working tree now enforces:

1. **Notebook Extract Tasks binds the SELECTED canonical project.** The typed
   operation carries the selected id; the prompt carries no project name or
   `projectId`; a model-supplied missing id is bound to the selected id; another
   id or a display name is refused before the executor. The controller threads
   the same binding through `projectId`, trusted `projectScope`,
   `namedProjectId`, mutation authority, grants, envelope and both dispatch
   loops. The operation can only create tasks.
2. **Icelandic pasted content is content.** `instructionBoundary.ts` normalises
   Unicode, recognizes Icelandic email/directive labels, and treats an explicit
   workflow directive after an analysis/summarization lead as pasted material.
   Real controller turns for `Frá:`, `Efni:`-after-command and unlabelled
   injected emails start no workflow and write nothing; legitimate explicit
   Icelandic task and JARVIS analysis requests still work.
3. **Restored runs are not published before validation.** `JarvisEngine` exposes
   `unloaded`/`restoring`/`ready`; `get`/`list` expose nothing and `emit` is inert
   while restoring. Matching durable attestation restores the verified run;
   missing attestation, rejected IPC or restart fails the run/step with synthesis
   withheld and never retries a historical write. The UI shows an explicit
   restoring notice.

The ledger remains ordinary SQLite: not cryptographically authenticated, forgeable
by a compromised renderer/database editor, clearable by `agent_log_clear`, and a
lost attestation causes conservative restoration failure. No migration, DPAPI,
key store or schema change was introduced.

Evidence: [`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md)
and [`ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md).
Gates: tsc 0; renderer **7,447 passed / 22 skipped / 0 failed** (430 files
passed, 15 skipped); Rust **571 passed / 0 failed / 10 ignored**; ESLint 0
errors; `lint:ps1` 19 clean; focused H1 9/9, H2 8/8, M1 4/4, fifth-gate
authority 22/22, UI provenance 4/4. Native and live acceptance **NOT RUN**.

---

## Offline JARVIS final H2 write-authority hardening (development tree, 2026-10-24)

**Installed release remains v3.79.36; nothing was installed, launched,
native-accepted, live-provider accepted or pushed. No independent PASS is
claimed.** The focused H1/H2/M1 review confirmed H1 and M1 as fixed and kept H2
at HIGH. This pass closes the five reproduced bypasses and the two follow-ups.

1. **Write authority is explicit-intent only.** `jarvisWriteAuthority()` in
   `jarvis/writeInstructionLead.ts` is the ONE decision read by the controller,
   the tool authority and `JarvisEngine.start`. A write-capable JARVIS run
   requires the explicit directive to be the LEAD of the authoritative
   instruction half and requires that instruction to request a task/document
   mutation. A later clause, greeting, email header, analysis lead or pasted
   block is content; the same rule is used for planning and execution.
2. **The boundary sees the ordinary shapes.** `instructionBoundary.ts` accepts
   `Frá`/`Sendandi`/`Móttakandi`/`Viðtakandi`/`Viðtakendur`/`Efni`/
   `Viðfangsefni`/`Dagsetning`/`Dags.`/`Til`/`Svar`/`Afrit`/`Falið afrit` with
   colon and colon-less forms, Markdown emphasis, Unicode/case/whitespace
   variants, plus the ordinary Icelandic and English summarisation/analysis
   leads. Greetings are used only to detect an embedded directive, never as a
   general content marker.
3. **H1 — typed operation precedence.** A typed `extract_tasks` operation skips
   continuity, so an unrelated proposal set cannot turn it into `apply`; the
   operation remains narrowed to `create_task` in the selected canonical project.
4. **M1 — unexpected restoration exception.** The engine clears and withholds
   every unverified restored run, records `getRestoreError()`, publishes an empty
   settled snapshot and never retries a historical write.

The boundary is a deterministic structural heuristic, not proof of operator
intent; it fails closed for writes and leaves ordinary read-only chat available.
The installed release, release archives and rollback backups are untouched.

Evidence: [`ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md`](ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md)
and [`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md).
Gates: tsc 0; renderer **7,497 passed / 22 skipped / 0 failed** (433 files
passed, 15 skipped); Rust **571 passed / 0 failed / 10 ignored**; ESLint 0
errors on changed files; focused H2 46/46, H1 3/3, M1 1/1, existing JARVIS gate
suites 97/97, Phase B/offline/autonomy/Playbook batch 208/208. Native and live
acceptance **NOT RUN**.
---

## Shared write-authority boundary for ordinary Atlas chat (development tree, 2026-10-25)

**Installed production remains v3.79.36. Not installed, launched, native-accepted,
live-provider accepted or pushed. No independent PASS is claimed.**

The last reachable HIGH from the `96aeb152` verification is fixed: ordinary Atlas chat could
authorize and execute a write while `instructionBoundary.writesAllowed === false`. Only the JARVIS
path had consumed that refusal; the chat controller re-derived grants, the write envelope, the turn
policy, direct CRUD, confirmations, autopilot and document grants from the same text.

`atlasRuntime/instructionWriteGate.ts` is now the ONE carrier of the boundary's decision,
computed once per turn and applied to every ordinary-chat mutation path (including the legacy
`processRequest` and `deriveTurnWriteAuthority`, which re-runs the boundary itself). A denied
turn produces zero grants, `writeEnvelope.noWrite = true`, project writes denied, no direct CRUD,
no confirmation, no autopilot mutation, no document grant and no JARVIS action plan. Legitimate
direct writes, Notebook Extract Tasks, read-only JARVIS analysis, explicit JARVIS writes at the
instruction lead, summarisation and the existing bound approval path are unchanged.

`buildJarvisPlan` now requires `writesAuthorized === true` (omission is not consent), and
`JarvisWorkflowPanel` states truthfully when saved workflow history could not be verified, without
a false completed status, raw error text or an "undone" implication.

The textual boundary is a **deterministic heuristic, not proof of operator intent**; its refusal is
now binding downstream.

Evidence: [`ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md`](ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md).
Gates: tsc 0; full renderer 7,524 passed / 22 skipped / 0 failed (437 files passed, 15 skipped);
Rust 571 passed / 0 failed / 10 ignored; ESLint 0 errors; `lint:ps1` 19 clean. Native WebView2 and
live-provider acceptance **NOT RUN**.

---

## 28. P-10 multi-action extraction and exactly-once proposal identity (development tree, 2026-11-02)

**Installed production remains the release recorded above. This correction is committed locally on
`feat/atlas-b2-project-intelligence`; no installer was built, installed, tagged, pushed or launched,
and no production data was touched.**

A saved meeting-minutes item may legitimately name more than one action. The extraction prompt
already asked for one proposal per distinct action, but the app refused every proposal after the
first for a given candidate, so the second independently supported action was lost. This is now
corrected without a schema migration and without changing P-8a (proposal persistence), P-11
(review/approval) or P-9 (exactly-once task creation).

### What changed

- **`parseMeetingTaskExtractionReply`** no longer de-duplicates by candidate number. It rejects only
  an IDENTICAL entry — same candidate, same quote AND same title — which is the only duplicate it
  can prove without the saved text.
- **The extraction service** (`extractMeetingTasks`) no longer refuses a second candidate proposal.
  It settles identity AFTER a proposal validates, scoped to the saved candidate:
  - the same canonical **quote offset** with the same normalised title is `candidate_duplicate`;
  - the same quote offset with a DIFFERENT title is `evidence_reused` (one evidence offset is one
    identity; it is refused rather than silently superseding — and therefore redirecting approval
    away from — the first action);
  - the same normalised **title** with a different quote is `duplicate_action` (the same action
    expressed twice stores one proposal, so it cannot create a second task);
  - a failed upsert does not reserve either identity.
- **The prompt rule** now states that each proposal needs its own evidence and that a quote must not
  be reused for two actions.

### Stable identity rules (unchanged)

The persisted identity is still the P-6/P-8a contract:

```
contentAnchor = meeting | itemTextHash | quoteOffset | toolName | identityField
supersedeKey  = contentAnchor | token
valueKey      = normalise(title)
dedupeKey     = supersedeKey | valueKey | occurrenceId
```

The content anchor has never included the item token alone; it includes the **canonical quote
offset** inside the saved item. Two actions with distinct evidence therefore have distinct anchors,
supersede keys and dedupe keys, and the partial unique index
`idx_proposal_meeting_actionable(source_meeting_id, supersede_key) WHERE status IN ('pending','approved')`
still refuses two actionable rows for the SAME evidence. Rust recomputes every key from the saved
meeting; no caller-supplied identity enters.

Consequences that are deliberate and tested:

- Two distinct actions with distinct quotes produce two pending proposals, two approvals, two tasks.
- The same quote reused for two different titles produces one proposal (the second supersedes or is
  refused at extraction), never two approvals for one piece of evidence.
- Identical quote text in two different saved items produces two proposals (the item text hash and
  token differ), deterministically.
- A quote that occurs more than once inside one item is `quote_ambiguous` and stores nothing.
- Re-extraction of unchanged minutes is idempotent: the same evidence maps to the same row
  (`existing`); no second proposal and no second task.
- A source revision expires every pending action whose stored evidence no longer resolves, with the
  reason recorded; approval is never redirected to the revised text.

### Compatibility with stored proposals

No column, index, key formula or status vocabulary changed. A row written before this correction is
read, re-derived and re-evaluated by the same code. Rows that share an item token but cite different
quotes were already representable in the schema; the correction removes the extraction-layer refusal
that kept the app from creating them.

### Approval and exactly-once

P-11 renders one row per stored proposal and offers approve/reject per row, so partial approval
(approve A, decline B) and independent approval of both are ordinary cases. P-9 still claims one
proposal at a time (`atlas_meeting_proposal_claim` then `dispatch`, the ONE `toolExecutor`, then
`atlas_meeting_proposal_outcome`), and `tasks.created_by_proposal_id` remains UNIQUE. An interrupted
or repeated apply returns the committed task; it cannot create a second one. Nothing is written by
extraction alone.

### Evidence (2026-11-02, this pass)

- `meetingMinutesTaskExtraction.test.ts` — parser and orchestration: two and three actions from one
  item, distinct evidence/owners, duplicate model output, paraphrased duplicate action, reused
  evidence, identical quote in two items, ambiguous quote inside one item, decision/negated/
  completed/hedged/existing-reference items, conditional instruction, ambiguous owner, and
  idempotent re-extraction (82 tests).
- `meetingTaskExtractionSqlite.test.ts` — real on-disk SQLite: two pending proposal rows for one
  saved item with distinct offsets, same token, distinct titles/due dates, zero canonical writes,
  second extraction adds nothing (3 tests).
- `meetingTaskProposalReview.test.ts` — two independent review rows from one item; a decided A does
  not settle B (13 tests).
- Rust `commands::meeting_proposals` (real on-disk SQLite, serial): two/three actions create pending
  rows with distinct supersede/dedupe keys; unchanged re-extraction is `existing`; shared evidence
  supersedes rather than creating a second identity; two claims plus two `task_create` calls produce
  exactly two task rows, each linked to its own proposal; a retry returns the same task; partial
  approval applies one and denies the other (denied is never re-raised); a source revision expires
  both pending actions and creates nothing (6 new tests).
- `npx tsc --noEmit` 0 errors; full renderer suite **8,878 passed / 0 failed / 25 skipped** (536
  files, 17 skipped). An earlier run in this pass had one failure — `sourceEncoding.test.ts` — because
  two Markdown files had been appended through an ANSI writer; they were re-encoded as UTF-8, the
  guard re-passed, and the suite above is the clean re-run. Full Rust suite **707 passed / 0 failed
  / 11 ignored**.
- **Native WebView2 (built 2026-11-02 18:03, unbundled release binary, SHA-256
  `40B7F7C5075000759E85DF4C0E1CEE553F9121B149A21FB1264B0CF7C92C39DF`)** — the existing
  `one-atlas-meeting-handoff-acceptance.mjs`, extended with one two-action item, run twice against
  separate disposable data roots and WebView2 profiles with the deterministic localhost provider:
  - `GNN_MULTI_ACTION_MODE=partial`: **48/48 PASS** — two proposals from one item with distinct
    quotes/offsets, A approved creates one task with its own owner and receipt, B declined creates
    none and is recorded `denied`, re-extraction is 5 → 5 proposals and 2 → 2 tasks, restart
    restores the decisions and the same three tasks, production profile untouched.
  - `GNN_MULTI_ACTION_MODE=both`: **51/51 PASS** — both actions approved independently create two
    tasks with distinct ids and correct owners/receipts, re-extraction is 5 → 5 proposals and
    3 → 3 tasks, restart restores two applied rows, production profile untouched.
  Evidence: `docs/acceptance-evidence/2026-11-01-one-atlas-meeting-handoff/p10-multi-action-*.json`.
  The provider is a deterministic fixture, so this proves plumbing/consent/approval/exactly-once,
  NOT real-model extraction quality.
- **Real model (DeepSeek Direct `deepseek-flash`, not the OpenRouter 1017 snapshot)** — the frozen
  11-item benchmark through the production prompt/parser/validator with the real cloud-consent gate:
  **recall 100 % (7/7), precision 100 %, owner 100 %, date 100 %, evidence 100 %, 7 stored
  proposals, 0 task writes, 0 duplicate writes**. The model returned BOTH actions for item 9 and
  both were stored (`K9a` and `K9b`), which is the correction's live evidence. The run's own
  `inventedActions` assertion returned **1**: a HEDGED extra on non-task candidate 11. The app did
  NOT store it (7 stored rows, all matching the key) and treats it as report-only; the frozen scorer
  counts any extra on a non-task candidate as invented without testing `actionable`. The scorer was
  deliberately **not** changed in this pass. Report preserved as
  `meeting-benchmark-multi-action-2026-11-02.json`; the prior report is unchanged.

### Verified vs not verified

- **Verified:** deterministic parser/orchestration, real SQLite proposal rows, P-11 review rows, the
  Rust persistence plus P-9 exactly-once path, the native Tauri/WebView2 flow in both approval
  modes, and a real DeepSeek Direct extraction that stored both actions from one item.
- **NOT VERIFIED in this pass:** the pinned OpenRouter `deepseek/deepseek-v4.1-flash-1017` extraction
  was not exercised live (no OpenRouter key in the environment); Gemini and other providers were not
  exercised live. The benchmark's `noInventedVerifiedActions` target is reported as failed because
  of the hedged-extra scoring described above, not because a task was invented or written.

### Remaining limitations

- A model that reuses one quote for two genuinely different actions will have the second refused
  (`evidence_reused`); it must quote the phrase that states each action.
- A model that titles two independent actions identically within one item will have the second
  refused (`duplicate_action`); the app cannot distinguish identical titles, and refusing is safer
  than creating duplicate work.
- **A re-extraction that cites a DIFFERENT quote for the same action is a different identity by
  design** — the content anchor is the evidence. The app does not equate titles across quote offsets,
  so a model that re-quotes a settled action can raise a second proposal; the reviewer sees it, and
  approving it would create a second task. Closing that would require a value-based cross-run
  identity (and would risk suppressing a genuinely new occurrence), which this correction
  deliberately does not introduce.
- A model-supplied owner on an item with no `actionBy` is stored as the canonical (lower-case)
  excerpt, because that is the field evidence the app can prove.
- `projectIntelligence/review.ts` still reconciles meeting actions at ITEM level (one proposal per
  meeting item in its display map); with two proposals for one item it reports the item as
  represented, which is true, but it does not enumerate both actions. Not part of P-10/P-11.

---

## 29. Alternative cloud-model selection and Gemini Direct transport (uncommitted verification, 2026-11-02)

**Status: routing/consent/fallback accepted at code and fixture level; live Gemini Direct agent
quality UNVERIFIED.** No implementation change, no settings change, no credential read/copy and no
provider spend. This section records Part 2 of the P-10 closeout brief; it is uncommitted by design.

### Selection contract (verified)

- A fresh/unconfigured cloud profile is `ai_provider='openrouter'`, `cloud_provider='openrouter'`;
  an EMPTY OpenRouter model resolves to `deepseek/deepseek-v4.1-flash-1017`.
  `defaultCloudRoute.ts`, Rust `default_settings()`, `defaultCloudRoute.test.ts`.
- Explicit selections win and are never rewritten: Gemini Direct (`geminiModel`), DeepSeek Direct
  (`deepseek-flash`), an explicit OpenRouter model, a custom endpoint (`resolveCloudSelection`).
- Current production selection (read-only, non-secret): `ai_provider=openrouter`,
  `cloud_provider=deepseek`, `deepseek_model=deepseek-flash`, `gemini_model=gemini-3.1-flash-lite`,
  `foreground_model=qwen3.5:4b`. DeepSeek Direct remains primary and was not changed.
- Fallback: `getCloudServicesInOrder()` = primary + Gemini + OpenRouter; DeepSeek is never appended
  for another primary. The consent grant filters recipients
  (`FallbackCloudService.authorizedServices`) and fails closed. Explicit Local stays local
  (`atlasRuntime.test.ts`; the native cloud-seam fixture made no cloud request).

### Settings → Test Model

It uses the on-screen provider/model/key and performs `chat('Say OK', maxTokens 10)` plus
`probeProviderToolCalling` (one native `atlas_probe`, maxTokens 256). It verifies reachability,
credential acceptance, the REQUESTED model and native tool-call emission; it does **not** verify
the provider-reported identity, streaming, multi-step Atlas use, context, tokens, latency or full
agent capability. Errors are classified and redacted. It was NOT run on Gemini Direct in this pass.

### Gemini Direct transport

`nativeToolCapabilityForRequest('gemini', …)` returns `'unknown'` by design, so the agent sends no
native schemas to Gemini Direct and uses the generated markdown catalogue plus the ```action
protocol. The adapter (`geminiService.ts` / `GeminiAdapter`) DOES support native tools (converts
schemas to `functionDeclarations`, parses `functionCall`, emits the native sentinel), and Settings
Test Model exercises it. This is a conservative transport policy, not an adapter limitation; no
functional failure was demonstrated because no live Direct turn was run. The smallest bounded
correction would be a verified capability record for the Direct model plus a live textual/native
A/B, not a new router or executor.

### Live verification boundary

- Live-verified previously: DeepSeek Direct and OpenRouter DeepSeek 1017 (prior acceptance); Gemini
  3.1 Flash-Lite via **OpenRouter** (2026-10-07, 5/6 dimensions, `edit-checklist` →
  `repair_refused`). These are not current-build Gemini Direct results.
- NOT verified in this pass: any Gemini Direct request; multi-tool/context, Icelandic quality,
  evidence accuracy, latency, tokens or cost.
- Blocking prerequisite: a disposable Gemini key via the isolated `GUNNARS_TEST_PROVIDER` override,
  OR an explicit one-time waiver to use the app's own encrypted `gemini_api_key` plus
  `.encryption_salt` in a disposable root (never read/printed by the harness). The current brief
  forbids copying the production credential, so no live run was attempted.

### Fixture evidence (this pass)

- Unit: 440 passed (18 files) plus 51 passed / 5 skipped live-gated (7 files); `tsc` 0. Full suite
  for the P-10 commit: 8,878 passed / 25 skipped / 0 failed; Rust 707/0/11.
- Native: `cloud-seam-regression.mjs` PASS (custom-endpoint cloud seam, request model identity,
  Local makes no cloud request); `atlas-e2e-failures.mjs` PASS (unreachable provider, interrupted
  streaming, cancellation, exactly-once reload). Prior native consent closure 16/16.
- `atlas-e2e.mjs` was attempted but stopped at the first cloud chat turn: the chat path requires an
  interactive consent decision and that harness does not click the consent bar. Harness limitation;
  no product failure concluded. **Corrected in the later pass recorded below.**

### Native consent harness correction (later pass, 2026-11-02)

The blocker above was reproduced and corrected. The cloud turn WAS suspended on the real
`CloudConsentBar` (disclosure: provider, model, endpoint, project scope; buttons `Keep local` /
`Allow for this conversation (30 min)` / `Use cloud for this request`), and no provider request
carried the turn until a real button was clicked. The harness waited only for the chat input.

- **One shared interaction:** `.e2e-tauri/lib/cloud-consent.mjs` reads the real prompt, verifies the
  disclosed provider/model/endpoint/scope against the harness's expected fixture, proves the request
  count is stable while the prompt is open, and clicks the real button. With no expected destination
  it REFUSES; it never auto-approves an unexpected provider.
- **`atlas-e2e.mjs`** answers each distinct prompt (including a `follow_up`), and Part 10 now
  asserts the disclosure, the zero-request window before approval, the durable operation log, cloud
  attribution and the final reply. New **Part 30** proves denial (0 requests, no write, truthful
  notice), a fresh prompt on the next turn, and the harness's refusal of a mismatched destination.
- **`one-atlas-cloud-fixture-acceptance.mjs`** is the reusable deterministic journey: selection →
  real consent → dispatch → `list_tasks` → `create_task` → tool-result continuation → final reply →
  durable persistence → process restart → attribution → denial → conversation grant/revocation →
  project isolation → explicit Local. **34/34 assertions**, isolated `GUNNARS_DATA_DIR`, zero
  external requests. Evidence:
  [`acceptance-evidence/2026-11-02-one-atlas-cloud-agent/fixture-native-acceptance.json`](acceptance-evidence/2026-11-02-one-atlas-cloud-agent/fixture-native-acceptance.json).
- **Existing consent regression:** `atlas-b2-consent-closure.mjs` **16/16**, production data root
  unchanged.
- **Fixed-provider disclosure:** `cloudConsentProviders.test.tsx` renders the real bar for
  OpenRouter, DeepSeek Direct, Gemini Direct and a custom endpoint (label, model, endpoint,
  project/portfolio scope, fallbacks); 6/6. Fixed-host providers cannot be redirected to the local
  fixture without changing production transport, so their native dispatch is NOT EXERCISED and
  their real-model behaviour remains unverified.
- **Gemini channels:** `geminiTransportChannelComparison.test.ts` 4/4 proves the textual
  action-fence channel and the adapter's `functionDeclarations` channel produce the same canonical
  `{ name, args }`; production remains textual because
  `nativeToolCapabilityForRequest('gemini', …) === 'unknown'`. A gate change still requires an
  authorized live Gemini run and was NOT made.
- **Full legacy suite:** the consent path passes (Part 4, Part 10, new Part 30), but the suite
  still aborts at Part 22 (`Approve button not found`). A bounded fixture correction (left
  **uncommitted** for review) fixes the two cases that were genuinely stale TEST DATA: Part 14's
  self-consistent create is now asked from the named project's page (the chat is project-scoped),
  and Part 16's request names `deadline_review` so it no longer collides with the deterministic
  `get_project_overview` route. Both pass in isolation. The remaining failures are **not** stale
  ids and were deliberately not "fixed":
  - **Parts 6, 9 and 11 — CORRECTED (§30).** Task update by visible title now resolves the one row
    before inference, binds its canonical id and issues a status-only update grant. All three native
    cases pass on the changed-source binary. Part 11's positive dash-variant LONG case now runs from
    LONG's own conversation, and the original cross-conversation request is retained as a separate
    NEGATIVE assertion: it must change neither row and write no operation-log entry. The
    conversation-scope contract itself is unchanged and still refuses a request about another
    project. (Historical text: a task has no reference number and `entityPreflight` used to exclude
    task titles on an update turn, so no grant existed.)
  - **Parts 12, 13 — the HTTP bridge fails every write closed.** `/v1/notebook/chat/completions` and
    `/v1/notebook/analyze` execute through `renderer_bridge`, which deliberately supplies NO
    `mutationAuthority` (2b-1). Their project-resolution positives cannot pass until the bridge
    carries the originating user message (2b-3).
  - **Part 18 — `watch_for_event` had no chat grant family.** It is advertised and gated but had no
    `REGISTER_GRANTS` entry, so the grant resolver could not authorise it; the watch was never
    created. **Superseded by §34.**
  - **Parts 19–22 — `create_mission` had no chat grant family.** At the time of that closeout the
    same gap prevented Mission creation, so the Mission lifecycle/activity/proposal scenarios could
    not run. **Superseded for Mission CREATION by §32** (CREATE-ONLY, project- and target-bound
    grant, persisted read-back). The later lifecycle steps in those scripts still need a separate
    RFI/deliverable update authority and are not claimed to pass.
  Verdict for the legacy suite: **PARTIAL — consent and provider routing pass; the remaining
  failures are application/authority coverage gaps recorded for a separate remediation, not
  provider-routing failures.**

### Remaining limitations

- Gemini Direct live agent quality, latency and cost are unknown.
- The textual protocol on Gemini Direct is unproven; Gemini-via-OpenRouter native evidence is from
  an older build.
- Settings Test Model can report native tool support for Gemini Direct while the agent remains
  textual (a policy/UI inconsistency, not a reproduced defect).
- DeepSeek live quality was not re-measured this pass; only routing and prior evidence were checked.
- Fixed-host providers (OpenRouter, DeepSeek Direct, Gemini Direct) were not dispatched to a local
  fixture: changing their base URLs is production transport, not test infrastructure. Their
  selection, consent disclosure and adapter contracts are verified; their native dispatch is not.
- The custom-endpoint URL/model are renderer state, so the fixture harness re-asserts the same
  configuration after a restart (configuration is not consent); the durable conversation,
  attribution and provider key did survive.
- **Live Gemini Direct prerequisite:** a disposable, separately authorized Gemini key can be supplied
  to an isolated instance through the existing `GUNNARS_TEST_PROVIDER=gemini` /
  `GUNNARS_TEST_PROVIDER_KEY` / `GUNNARS_TEST_PROVIDER_MODEL` override (Rust `test_provider`,
  memory-only, refused on the production root, never persisted or logged). The production encrypted
  credential and encryption salt were NOT read, copied or decrypted. Once authorized, the bounded
  native multi-tool acceptance is: `atlas-acceptance-ordinary-chat-live.mjs` for the
  transport/credential proof, then a seeded-project turn that (a) lists a register, (b) updates one
  row by the canonical id the app resolved, and (c) continues after the tool result — asserting the
  provider/model recorded in `ai_model_performance`, exactly one row changed, durable attribution,
  no OpenRouter/local fallback, an isolated data root, an untouched production root, and the
  latency/usage/cost recorded from the AI ledger. **No Gemini call was made in this pass.**

Verdict: **MULTI-PROVIDER NATIVE HARNESS ACCEPTED — LIVE GEMINI DIRECT NOT VERIFIED.**


---

## 30. Bounded chat authority correction — exact task resolution by title (development tree, 2026-11-02)

**Status: implemented, unit-tested and native-accepted on the changed-source binary. NOT committed
in this increment, NOT installed, NOT pushed.** No schema migration, no new executor, no second task
lookup service and no change to provider routing, cloud consent, Local routing, P-10/P-11 proposal
identity, task completeness validation, Mission/Event-watch creation, the HTTP/Telegram authority
bridge, JARVIS or Playbooks.

### Before (the gap)

A user naming ONE existing task by its visible title ("Mark \"E2E-UPDATE — Yfirfara teikningar\" as
done.") could not be authorised:

1. `entityPreflight` deliberately excluded task titles on an UPDATE turn (it scanned them only on a
   DELETE, and only when the message named the task register or carried a reference).
2. `resolveChatMutationAuthority` binds an update to the ONE row the app resolved before inference;
   a task has no reference number, so the resolver saw no entity and issued **no grant**.
3. The mutation authority therefore refused `update_task` with `NO_MATCHING_GRANT` before the
   handler ran. `resolveWriteTarget`'s name tier — which already resolved such a title correctly —
   was never reached.
4. A call carrying the app's project *name* (`_projectName`) was also refused when a chat authority
   was bound to the project by id: the gate compared a name to a UUID.

The legacy suite recorded this precisely: `.e2e-tauri/atlas-e2e.mjs` Parts 6, 9 and 11 failed for
"task update by title has no chat grant", not fixture drift.

### After (the correction)

- **`atlasRuntime/entityPreflight.ts`** gained `TITLE_ONLY_UPDATE_SOURCES` (tasks only). On an
  UPDATE turn the app lists tasks **project-scoped** to the turn's established project and resolves
  a row only when its FULL stored title appears in the user's own message. Create turns pay no
  listing; reads are unchanged; notes remain excluded.
- **`atlasRuntime/chatAuthority.ts`** derives a task update grant when — and only when — the
  `writeBasis` candidate has NO settled register (a quoted title with no register noun), the
  operation is an update, **exactly one** resolved task title appears in the message, its project
  agrees with the binding, and the user's own instruction sentence settles a status value from
  `TASK_STATUSES`. That sentence is reconstructed past a closing quote (the clause splitter cuts on
  the em dash INSIDE a quoted title) with quoted spans blanked, so a title containing "loka" cannot
  authorise "closed".
- **The grant binds BOTH** `exactTargetId` (the app-resolved canonical id) **and** `targetName`
  (the app-resolved title), with `allowedFields: ['status']` and the exact permitted value. A
  name-addressed call is accepted only for that one row; any other id, any other name, and any
  sibling field are refused by the runtime gate.
- **`atlasRuntime/mutationAuthority.ts`** carries the app-established project NAME alongside the
  binding id (`projectBindingName`, from the same preflight that produced the binding). A
  model-repeated name is accepted only when it agrees with the binding; a different name or id is
  still refused, and the handler re-resolves the name and re-checks it against the trusted scope.
- **`agentController.ts`** establishes the project binding BEFORE row preflight, scopes the task
  listing to it, widens the preflight trigger to any trusted WRITE turn (the earlier trigger missed
  a title-only update with no register noun), and passes the binding name into both chat-authority
  constructors. An explicitly-named project that is `ambiguous` / `explicit_unresolved` resolves
  NOTHING, so no grant is minted for a write the scope gate will refuse.

### Canonical identity rules

- A task is identified by **exactly one** app-resolved row: full stored title containment
  (`MIN_LABEL_CHARS` floor), inside the established project, after the ambiguity collapse.
- Two rows sharing a title, two different titles matching in one message, a cross-project portfolio
  ambiguity, a missing task, or a similar-but-not-identical title all yield **NO grant**.
- Title equality alone is never authority: the user's own instruction must ALSO settle the change
  (today: a canonical `status` value), and only the permitted field set is writable.
- A model-supplied canonical id that differs from the bound id is refused. A rename between
  resolution and execution cannot redirect the write: a different row now carrying the old title is
  refused by the handler's named-target check, and the executor logs/returns a truthful refusal.

### Scope, approval and limitations

- This increment authorises **existing-task UPDATE only**. Create needs no row; delete keeps its own
  title-only source and human-approval path; notes and every other register are unchanged.
- The deterministic field set for a task update grant remains **status only**. Due-date/owner/title
  extraction for an update grant is NOT added; an instruction that only says "update X" yields no
  grant.
- `update_task` is not added to `APPROVAL_REQUIRED_TOOLS` / the high-impact set. Interactive task
  and note updates were already deliberately outside that card under the existing policy; this
  correction does not change the approval contract, it makes the existing authority reachable.
- One `task:list` is paid on an update turn that names no reference. It is bounded by the existing
  `maxLookups` cap and is the listing the executor would otherwise make anyway.
- **Conversation scope is unchanged and still refuses.** A request about Project B asked from
  Project A's chat is refused by `conversationProjectMismatchNotice` ("… so it was not added here.
  Open <B> and ask again there."). That is a separate, deliberate contract — not a task-authority
  failure. Legacy Part 11's positive dash-variant LONG case now runs from **LONG's own
  conversation**, where the request is legitimately bound, and the original cross-conversation
  request is retained as a **negative assertion** (no row changes, no operation-log entry).

### Evidence

- Unit: **`taskChatAuthority.test.ts` — 24 cases** through the REAL preflight → resolver → grant
  gate → executor: unique title, duplicate title, same title in two projects, explicit project,
  portfolio vs project scope, missing task, similar title, rename-after-resolution, wrong canonical
  id, no settled change, read-only, unrelated field, replay, absent authority, project-name binding,
  wrong project name, dash-variant project name, operation log, undo recipe. Updated
  `atlasMasterPhase01`'s old "never scan task titles on update" assertion to the new contract.
- Targeted authority/Task/cloud/harness batch: **575 passed / 0 failed** (19 files). Final full
  renderer suite: **8,912 passed / 25 skipped / 0 failed** (522 passed, 17 skipped).
  `tsc` **0 errors**. Rust was not re-run in this closeout because **no Rust file changed** (the
  previously accepted `707 passed / 11 ignored / 0 failed` remains the last Rust result).
  ESLint reports **one pre-existing error** in the untouched
  `src/renderer/tests/jarvisRestoreErrorPanel.test.tsx` (`prefer-const`); the changed files add no
  lint error.
- Native (changed-source `tauri build --no-bundle` binary, SHA-256
  `41937384E98A8DFE73799FDD98EFE6BC29D203DF2D84337203C22E293FE3DA49`, one isolated
  `GUNNARS_DATA_DIR` root per run — DB, WAL/SHM, library, logs and profile all under it):
  - Part 6 **PASS** — the real row resolved by NAME and its status changed in SQLite.
  - Part 9 **PASS** — project A's identically-named row untouched; project B's row updated.
  - Part 11 **PASS — 10 assertions**: adversarial ordering proven; the exact-name project's row
    updated and the other untouched; the ambiguous reference changed nothing; the cross-conversation
    LONG request refused both rows and wrote no operation log; the same dash-variant request from
    LONG's own conversation updated only LONG's row and logged ONCE against the canonical task id;
    the SHORT project's row has no log entry.
  - Part 14 **PASS (6 assertions)** and Part 16 **PASS (5 assertions)** — the previously accepted
    fixture corrections retained and re-run.
  - The earlier accepted Part 6 diagnostic restart check (`ai_operations_log` bound to the actual
    task id, unchanged after a true process restart) remains valid evidence; it was not repeated in
    this closeout.

### Still unresolved (separate increments)

- Parts 12/13: the HTTP bridge deliberately supplies no chat authority (writes fail closed).
- Parts 18–22: `watch_for_event` had no `REGISTER_GRANTS` family at that closeout. `create_mission`
  now HAS a bounded CREATE-ONLY grant (§32), so Mission creation is authorised; the later Mission
  lifecycle steps in those scripts still need a separate update authority. **Part 18 is superseded
  by §34** (event-watch chat authority).
- Task-update grants are status-only; owner/due-date/title updates by name are not yet authorised
  deterministically.
- The Telegram/HTTP chat-turn path still does not execute through the renderer's write authority
  (the documented pre-existing gap), and no authority was propagated there in this increment.
  **Superseded by §35** for the reply-text claim gap (Stage 4 verifies it); write authority remains
  absent by design.

**Implemented:** task-title preflight on update, task grant derivation, id+name binding, project-name
agreement, controller scoping. **Tested:** the 20-case unit matrix, the 470-test targeted batch, the
full unit suite, native Parts 6/9/11 as above. **Unverified:** installation, an installer, live
provider model quality, and every authority surface deliberately excluded above.

---

## 31. Native launch isolation — the accidental production-root launch and the fail-closed guard (2026-11-02)

**Status: the incident is assessed read-only; the guard is implemented and unit/native tested on the
working tree. Nothing was installed, pushed or repaired.** Installed production remains
**v3.79.38-rc.1** — installed `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe`, 28,316,060
bytes, SHA-256 `0AAD47137E8E3F36D28D200B92D7560EDB00E4DA8DB5615C05A399A4125D12D7`. The
changed-source unbundled binary used for the native evidence is 28,319,132 bytes, SHA-256
`41937384E98A8DFE73799FDD98EFE6BC29D203DF2D84337203C22E293FE3DA49`; it is **not installed**. The
task-authority and guard changes are changed-source behaviour only.

### The incident

At **2026-11-02 20:15:08–20:15:33 local**, a direct diagnostic launch of the newly built unbundled
binary was started from PowerShell with the isolation variable as a command PREFIX. The prefix
assignment failed, so the child inherited no isolation and the app opened the **production data root**
(`%APPDATA%\com.gunnar.notebook`) and the production WebView2 profile. It initialised the existing
database and started `llama-server`; it was stopped ~25 s later. No chat turn, tool call, Settings
change or command was issued through that window.

### What can and cannot be proven

Established read-only; production SQLite was opened `mode=ro&immutable=1`, so no WAL/SHM write was
performed by the assessment.

**VERIFIED unchanged / no business write:**

- Database file: **57,737,216 bytes**, mtime **2026-11-02T09:29:50.556** — unchanged across the
  20:15 window.
- WAL: **0 bytes**, mtime **2026-11-02T09:29:57.380** — no WAL frame was appended at 20:15, and no
  clean checkpoint/truncate occurred at 20:15.
- Schema **44**; `PRAGMA integrity_check` = `ok`; `PRAGMA quick_check` = `ok`.
- Every business register's latest `updated_at` is **2026-10-21 or earlier** (projects, tasks,
  RFIs, change orders, risks, transmittals, notes, events, conversations, Atlas Activity,
  agent action log, communications all have **zero** rows on/after 2026-11-01).
- `ai_operations_log` has **0 rows**; `agent_approvals` has **0 rows**.
- `app_state` has only the two `backup.*` entries written at **2026-11-02T09:23:48** (the scheduled
  backup on the ordinary 09:22 launch); nothing at 20:15.
- Backup history: newest backup is **2026-11-02 09:23:48**; no backup was produced during the
  20:15 window.
- Ingest jobs: 96 completed / 14 failed, **no queued/running rows**, so the boot-time
  "Orphaned ingest jobs reset to queued" updated zero rows.

**Observed changes attributable to ordinary initialization/profile activity:**

- `gunnars.db-shm` mtime **20:15:09.805** (SQLite shared-memory index touched on open; no DB/WAL
  page write).
- `logs/app.log` appended the 20:15:08–09 boot lines; `logs/llama-server-stderr.log` written
  20:15:14; a `llama-server` process was started and then killed.
- Production WebView2 profile cache files under `EBWebView` were written between 20:15:09 and
  20:15:33 (browser profile activity, not application records).

**NOT PROVEN:**

- **Byte-identical preservation of the production database.** No pre-launch hash was captured. The
  unchanged DB mtime plus an empty WAL and zero business/operation-log/app_state writes are strong
  evidence that no committed record changed, but they are not a byte-for-byte proof.
- The production WebView2 profile was **not** byte-identical: its cache/profile files were written
  by the launch. No credential, setting or application record in SQLite was observed to change.
- For completeness, the current DB SHA-256 is
  `BE432DF4DD69F8509B9323AB74A10CC55FFEDF16501DAC0A03235B33B3A0A05F` — this is the **current**
  state and must not be read as a pre-launch hash.

No integrity failure or suspicious row change was found; no repair or restore was attempted.

### The guard

[`.e2e-tauri/lib/test-launch-guard.mjs`](../.e2e-tauri/lib/test-launch-guard.mjs) is the ONE
fail-closed policy, called by `openTauriSession` / `startTauriSession` before any process is
spawned:

- **Explicit isolation only.** The launch call must supply `GUNNARS_DATA_DIR` (preferred) or
  `GUNNARS_DB_PATH`. Isolation variables inherited from the shell are stripped first, so a stale
  value can neither substitute for nor override the call's intent; a missing or blank value refuses.
- **Positively disposable root.** The root the app will actually use (the data dir, or the DB
  path's parent — `src-tauri/src/paths.rs` precedence) must be under the OS temp directory or carry
  the `.gn-e2e-disposable` marker. Relative, drive-root, user-profile, repository-root and
  non-disposable paths refuse.
- **Production refused.** The production data root, the production WebView2 profile, their
  descendants and their **ancestors** (e.g. `%APPDATA%`) refuse. The configured DB and profile must
  live under the isolated root.
- **Before spawn.** Validation is synchronous; a refusal creates no process. `spawnIsolatedApp()`
  builds the verified environment and is the direct-launch helper;
  `node .e2e-tauri/lib/launch-isolated-app.mjs --data-root <dir>` is the guarded diagnostic CLI.
- **Cleanup.** `removeDisposableTestRoot()` re-validates the target and refuses production, the
  shared temp directory, and any path not positively disposable.
- **A legacy single-file shape** (`GUNNARS_DB_PATH` directly in `%TEMP%`, used by many older
  harnesses) is accepted as a **shared** temp root and is explicitly never a cleanup target.

**A real integration defect was caught by the first native run and fixed:** `startTauriSession`
initially passed the `{ env, plan }` wrapper returned by `buildVerifiedLaunchEnv` as the child
environment, so the app received no isolation variables at all while the guard appeared to pass.
The probe `data_root_status` returned the production root; the caller now destructures `env`, and
the probe returned `ISOLATED — GUNNARS_DATA_DIR`. This is why the native probe is part of the
evidence, not just the unit test.

### Evidence

- Guard suite: **16/16** (`npm run test:native-guard` or
  `node --test .e2e-tauri/tests/test-launch-guard.test.mjs`) — absent variable, blank/relative/
  malformed path, production data root, production DB, production profile, ancestor of production,
  inherited-production stripping, shared-temp legacy shape, marker rule, cleanup refusal.
- Native (same changed-source binary as §30): Parts 6, 9, 11, 14 and 16 pass on a genuinely isolated
  root; every run's `data_root_status` reported the isolated root after the fix.
- No production application launch is needed to verify the guard; the refusal tests start no
  process.

### Remaining limitations

- Harnesses that deliberately pass a **non-temp, non-marker** root now refuse. That includes the
  legacy `PROD_SALT_ROOT` (`%APPDATA%\gunnars-notebook`) used by the JARVIS/DeepSeek acceptance
  harnesses to reuse a legacy encryption salt; migrating those to a copied salt under a temp root is
  a separate change. They fail closed rather than touching production.
- A process spawned by hand outside `spawnIsolatedApp` / `openTauriSession` is not covered. The
  guard cannot prevent a deliberate direct `spawn`; it makes the shared path and the documented
  diagnostic path safe.
- No pre-launch production hash exists, so the incident's database preservation remains unproven
  byte-for-byte.

---

## 32. Mission chat-creation authority (development tree, 2026-11-02)

**Status: implemented, unit-tested and natively accepted on the changed-source unbundled binary.
Committed locally as `fix(atlas): authorize project-bound mission creation from chat`; not installed,
not pushed, no installer.** Production remains **v3.79.38-rc.1**.
Baseline: branch `feat/atlas-b2-project-intelligence`, HEAD `dca44bc4c771b5ad0c33effc7a3ba232134d06ee`,
tree `99ec6471d059e4a1de956987ddd23bbaace84e53`. The accepted binary is
`src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` (28,319,132 bytes, SHA-256
`DE11F95AE48A3996423AC8804CFCFA7B9E0351EB06CF616B862CA562C0678288`), built with
`tauri build --no-bundle`; it is **not installed**.

### The exact missing contract

`create_mission` was advertised, gated, implemented and exercised by the legacy native Mission
scenarios, but the ONE chat authority returned **zero** grants for it:

- there was no `mission` register in `atlasRuntime/intent.ts`, so no tool group and no mission turn;
- no mission command phrase was recognised as a write, so `findExplicitWriteCandidates` produced no
  candidate ("Fylgdu RFI-777 eftir" classified as `converse`/`read`, not `write`);
- `REGISTER_GRANTS` had no `mission` family;
- `CHAT_SINGLE_RECORD_TOOLS` did not admit `create_mission`.

The handler therefore never ran: `authorizeMutation` refused with `NO_MATCHING_GRANT`. That is the
whole root cause. It is an **authorization advertisement gap**, not a Mission-engine defect.

### The contract now

- **A register exists** (`mission`, group key `mission`) so a Mission command is classified, keeps
  `create_mission` in a narrowed local subset, and binds the write envelope to the mission family.
- **Command language, not a noun.** `isMissionCommand()` recognises `fylgdu/fylgstu/fylgist ...
  eftir|með`, `hafðu eftirlit með`, `keep on / keep an eye on / keep monitoring`,
  `follow/monitor/track/watch ... until`, `take responsibility for` and `create a mission`. It uses
  the user's own words, requires command position or a polite request frame, and skips a negated
  frame. Questions (`Hvernig fylgi ég ...?`, `Hvaða Missions eru virkar?`) and statements of intent
  (`Ég ætla að fylgja ...`) earn nothing.
- **`REGISTER_GRANTS.mission` is CREATE-ONLY.** No update, delete, execution or second Mission can
  be authorised by this grant.
- **Single cardinality.** One grant authorises exactly one applied `create_mission`; a replay is
  refused, while a failed write releases the grant for a genuine retry.
- **Project-bound.** A Mission command with no app-established project earns **no** grant. A
  model-supplied different `projectId` is refused with `PROJECT_MISMATCH`; the handler also checks
  the resolved project's lifecycle.
- **Target-bound where the app can be certain.** `entityPreflight` already resolves an RFI by
  reference or title; that canonical id, its reference and its label are bound on the grant. When no
  row was resolved, exactly one reference in the clause (`AF-102`) is bound by name. Two rows or two
  references in one clause = ambiguity = no grant. The handler still resolves the name strictly
  inside the project and refuses an unknown or ambiguous row.
- **Kind-bound where the target is known.** An RFI target binds `missionType` to
  `rfi_resolution`; a deliverable target binds `deliverable_issuance`. The model cannot substitute
  a sibling kind.
- **Read-back before success.** `create_mission` re-lists the project's commitments and requires the
  created row to exist with the same id, project, `commitmentKind='mission'`, mission kind, target id
  and `missionStatus='active'`. A missing or unreadable row returns `notApplied` and no confirmation.
- **Existing approval policy unchanged.** `create_mission` is not in the high-impact approval set
  and no new card was invented; destructive tools still require their existing approval. The
  mutation-authority grant is the authorization boundary for creation.
- **No operation-log/undo entry was invented.** Missions are commitments, not canonical register
  rows, and the AI operation log has no Mission undo path. Adding one would require a delete-mission
  contract; that is deliberately outside this increment. The durable evidence is the
  `scheduled_intents` row plus the read-back.

### Creation is not execution

A `create_mission` grant authorises **persisting one commitment row**. It cannot start:
workers, JARVIS runs, shell commands, emails/messages, Playbooks, tasks, register writes, recurring
actions, or another project's records. Mission evaluation remains the existing read-only engine:
a semantic event or the autonomous sweep observes the target, records Activity, may raise a
**proposal** that needs human approval, and never executes a write from Mission content. Proactive
monitoring stays OFF by default and was not enabled by this change.

### Production changes

- `src/renderer/lib/atlasRuntime/intent.ts` - `mission` register, command predicate and write
  classification.
- `src/renderer/lib/atlasRuntime/writeBasis.ts` - a Mission command owns its clause, so the named
  RFI is the SUBJECT, not a `create_rfi` request.
- `src/renderer/lib/atlasRuntime/chatAuthority.ts` - CREATE-ONLY mission grant, project requirement,
  target/kind binding, ambiguity refusal.
- `src/renderer/lib/atlasRuntime/mutationAuthority.ts` - `create_mission` admitted as a single-record
  chat tool; `entityName` is the mission target name; bound-name aliases and reference normalisation.
- `src/renderer/lib/atlasRuntime/writeEnvelope.ts` - a Mission command narrows to the mission family
  instead of widening to unrestricted because the target register was mentioned.
- `src/renderer/lib/atlasRuntime/turnPolicy.ts` - Mission is project-scoped.
- `src/renderer/lib/toolExecutor.ts` - persisted-row read-back before reporting success.
- `src/renderer/tests/missionChatAuthority.test.ts` - 21 focused cases.
- `src/renderer/tests/atlasRuntime.test.ts` - `create_mission` is no longer cross-cutting; the
  register claims it.
- `.e2e-tauri/mission-chat-authority.mjs` - focused native acceptance.

### Evidence

- Unit: full suite **8,933 passed / 25 skipped / 0 failed** (540 files); focused mission suite
  **21/21**; related authority batch **42/42** and **193/193** guards.
- Rust: mission-tagged tests **9/9** (`cargo test mission -- --test-threads=1 --skip export_bindings`);
  no Rust source changed.
- Native: `.e2e-tauri/mission-chat-authority.mjs` **20/20** on the isolated guarded root, across a
  process restart. Report:
  `docs/acceptance-evidence/2026-11-02-mission-chat-authority/native-mission-chat-authority-report.json`.
- Legacy Mission E2E: creation assertions pass in all four parts - Part 19 **5/5**, Part 20 **1/1**,
  Part 21 **4/4**, Part 22 **1/1**. The later lifecycle steps that previously failed now pass (see
  §33): an explicit status command closes/answers the RFI or moves the deliverable, and the existing
  evaluator completes the Mission. Those parts must be run with `GNN_E2E_AUTONOMY=1`, because
  proactive monitoring is OFF by default (v3.79.33) and the Mission evaluator is owned by that
  runtime. Focused runs: Part 19 **12/12**, Part 20 **16/16**, Part 21 **16/16**, Part 22
  **17/17**. This did **not** claim the full suite was green: Part 18 (`watch_for_event`) had no
  chat grant family at that time. **Superseded for watch creation by §34.**

### Remaining limitations (explicit)

- `watch_for_event` had no chat grant family at the time of this increment; **§34 later added it**
  (CREATE-ONLY, target/event-bound). The full legacy suite nevertheless remains not green.
- The HTTP bridge still fails writes closed; Telegram chat-turn generation still resolves the local
  backend. **Superseded by §35** on the reply-text half: Stage 4 verifies the reply through the ONE
  renderer verifier. Write authority and cloud routing are unchanged.
- A deliverable Mission named only by title still relies on the handler's title lookup for its
  target; a reference-coded deliverable (`AF-…`) is preflight-resolved and bound before inference
  (§33 added that source).
- Mission **execution** is not enabled or authorised by this increment. The parent-only executor,
  approval gate, JARVIS worker boundary, Playbook quarantine and autonomy defaults are unchanged.
- A grant is per turn; a later duplicate request is refused by the durable active-Mission guard,
  not by carrying a grant across turns.
- No live-model Mission-quality run was performed; the native provider is a localhost scripted
  stand-in. DeepSeek V4.1 Flash 1017 remains the intended production primary; Gemini/DeepSeek Direct
  selection, consent and attribution are unchanged and were not re-run live.

---

## 33. Canonical RFI / deliverable status-update authority (development tree, 2026-11-02)

**Status: implemented, unit-tested and natively accepted on the changed-source unbundled binary.
Committed locally in this closeout as `fix(atlas): authorize canonical rfi and deliverable status
updates`; not installed, not pushed, no installer.** Production remains **v3.79.38-rc.1**. The
preceding Mission-creation increment is committed locally as
`5bb4d353ef75bc8d789b16caa98ae113d2b4064e`
(`fix(atlas): authorize project-bound mission creation from chat`, tree
`e6ab881e5c6cc7c1f902147c7c618eb76d609319`).

| Capability | State after this closeout |
|---|---|
| Mission creation (`create_mission`) | implemented and native-tested; committed as `5bb4d353…` |
| RFI / deliverable status authority | implemented, unit-tested and natively tested; committed in this closeout |
| Mission evaluation | the existing conditional/read-only engine; unchanged |
| Mission autonomous execution | **NOT enabled** by this work |
| `watch_for_event` chat creation | **Implemented, unit-tested and natively tested** — see §34; the full legacy suite is still not claimed green |
| Undo for status updates | **unavailable** — no status-update operation-log entry is written |
| Live-model quality | **not verified** in this increment; the native provider is a scripted localhost stand-in |

### The question this closes

"The user asked to close RFI-004 / mark AF-102 delivered. Atlas must be able to do exactly that,
through the ONE authority system, and nothing else." It could not, for five separate reasons, all
reproduced against the REAL resolver and the REAL executor:

1. **`STATUS_CONSTRAINTS.rfi` only knew `closed`, `answered` and `rejected`.** An ordinary
   "Settu RFI-777 í drög" (`draft`) settled NO value, so the update branch issued no grant.
2. **There was no `deliverable` entry in `STATUS_CONSTRAINTS` at all**, and `statusVocabulary` could
   not name `DELIVERABLE_STATUSES`. Every `update_deliverable` turn therefore failed structurally —
   the branch required a status constraint it could never produce.
3. **`AF-102` named no register and no preflight source.** `/af-\d+/` was not a deliverable pattern,
   and the deliverable reference was absent from `REFERENCE_SOURCES`, so the app could not resolve
   the row the user had named and could not bind its canonical id before inference.
4. **A grant could only be satisfied by `id`/`targetName`.** A model addressing the row with the
   register's OWN lookup key (`rfiNo`, `code`, `subject`, `title`) did not match, even though the
   handler resolves exactly those keys.
5. **The legacy Mission scripts asked for the update with a state report** ("AF-102 er í vinnslu"),
   which is not an instruction. Under the bounded rule below it grants nothing — deliberately.

### What is authorised, exactly

**One explicit instruction, one app-resolved row, one `status` field, one canonical value the user's
own words settle.**

- **Target:** resolved by `entityPreflight` before inference (RFI reference/title; deliverable
  reference `AF-…` or the register noun). The grant binds `exactTargetId` plus the app-resolved
  `reference` and `label` as `targetAliases`. The model may address the row by id, reference or
  exact label/subject; any OTHER id or name fails `grantMatches`. A non-UUID `id` is treated as a
  name (the codebase convention), but only when it equals a bound alias.
- **Field:** `allowedFields: ['status']`. A call carrying ANY other writable field
  (`response`, `priority`, `costImpact`, `responseDue`, `plannedDue`, …) is refused whole, so a
  correctly authorised status cannot launder a sibling write.
- **Value:** `allowedValues: { status: [the settled value] }`, asserted against the register's own
  vocabulary (`RFI_STATUSES`, `DELIVERABLE_STATUSES`). A model-chosen different value is refused.
- **Scope:** the turn's app-established project and conversation. A model-named different
  `projectId` is refused, and a chat authority presented under a different turn project is refused
  before any handler runs.
- **Use:** single-cardinality, single-use. A replay or a second update under one grant fails
  `REPLAY`; the second write is never executed.
- **Instruction boundary:** read-only questions, state reports, quoted instructions and negated
  instructions grant nothing. The shared instruction gate (`instructionWriteGate`) removes any grant
  it denies, and the write envelope still applies.
- **Create is not an escape hatch.** `skrá` is an unsettled create/update verb; when a create-shaped
  clause names a reference the app has ALREADY resolved in that register, no create grant is issued
  (the v3.50.0 duplicate-row shape). `Skráðu AF-102 sem afhenta` is therefore refused, and the user
  is asked to restate it as an update — it never reaches `create_deliverable`/`create_rfi`.
- **Read-back before success.** `rfi_update` / `deliverable_update` already re-read the persisted row
  inside the same command and return it; the handler now additionally refuses when the returned
  `status` is not the requested one, instead of composing a confirmation from the request.

### What is NOT authorised

- Any non-status field (`response`, priority, cost impact, dates). The RFI response text is not
  written by this path; it requires its own explicit, quoted change and is out of scope.
- A status the register cannot hold (`in_progress` on an RFI, `answered` on a deliverable, or the
  invented `issued` deliverable status).
- A transition the user did not name. **There is no status-transition matrix in the application** —
  the RFI and deliverable editors both allow any vocabulary value — so authority is value-level, and
  no stricter state machine was invented for chat only. This is a documented limitation, not a claim
  that any transition is "supported".
- Mission evaluation, execution, workers, Playbooks, proposals, notifications, task creation or any
  other register write. A status change may cause the EXISTING Mission evaluator to observe the new
  state later; the Mission acquires no write authority from it.

### Contracts reused (not reimplemented)

`RFI_STATUSES` (`rfiStatus.ts`), `DELIVERABLE_STATUSES` (`shared/types`), `resolveRegisterTarget` +
`pickUpdateReference` (`toolExecutor`/`targetResolution`), `resolveChatMutationAuthority` +
`authorizeMutation` (`atlasRuntime`), `diffUpdate` (no-op refusal), `instructionWriteGate`,
`wasApplied`, the project lifecycle gate, and the human-approval policy. No new executor, tool,
status vocabulary or second authority system.

### Files

- `src/renderer/lib/atlasRuntime/chatAuthority.ts` — RFI `draft`/`submitted`/`under_review`; the full
  deliverable constraint table; `statusVocabulary('deliverable')`; app-resolved target aliases;
  create-with-existing-reference fail-closed.
- `src/renderer/lib/atlasRuntime/entityPreflight.ts` — deliverable `AF` reference source.
- `src/renderer/lib/atlasRuntime/intent.ts` — `AF-\d+` names the deliverable register.
- `src/renderer/lib/atlasRuntime/mutationAuthority.ts` — register lookup keys as target names when
  no id is present; non-UUID id as a name only when it matches an alias; `code` selector for
  deliverables; `title` tolerated only as the lookup; cross-conversation project refusal for chat.
- `src/renderer/lib/atlasRuntime/mutationProvenance.ts` — inflected Icelandic synonyms for the
  canonical values (so the provenance gate agrees with the authority that already bound them).
- `src/renderer/lib/toolExecutor.ts` — status read-back verification on both handlers.
- `src/renderer/tests/missionStatusAuthority.test.ts` — 34 focused cases.
- `.e2e-tauri/mission-status-authority.mjs` — native acceptance on the guarded isolated root.

### Evidence

- Unit: `missionStatusAuthority` **34/34**; full suite **8,967 passed / 25 skipped / 0 failed**
  (541 files). `chatGrantFieldEnforcement`, `chatAuthority`, `mutationAuthority`,
  `registerTargeting`, `missionChatAuthority`, `atlasRuntime`, `atlasCapability`,
  `registerStatusParity` all green.
- Native (built bundle, isolated guarded root, scripted localhost provider):
  `.e2e-tauri/mission-status-authority.mjs` **28/28**, including restart persistence and the Mission
  completion through the EXISTING evaluator. Report:
  `docs/acceptance-evidence/2026-11-02-mission-status-authority/`.
- Legacy Mission lifecycle, run with `GNN_E2E_AUTONOMY=1` (the existing runtime owns the evaluator):
  Part 19 **12/12**, Part 20 **16/16**, Part 21 **16/16**, Part 22 **17/17**. The scenario fixtures
  now ask with an explicit command (`Settu/Merktu …`) and the queued action carries only `status`;
  a state report is covered as a NEGATIVE in the unit and native suites.
- Cloud/local regressions: `one-atlas-cloud-fixture-acceptance` **34/34**;
  `cloud-seam-regression` passed; `one-atlas-meeting-handoff-acceptance` **48/48**;
  `mission-chat-authority` **20/20**. Fixture results are not model-quality measurements.
- Rust: mission-tagged tests **9/9**; no Rust source changed.

### Remaining limitations (explicit)

- `watch_for_event` had no `REGISTER_GRANTS` family at the time of this increment; **§34 later
  added it**. The full legacy suite is still not green (Parts 12/13 and Part 23).
- The HTTP bridge still fails writes closed. **Superseded by §35** on the Telegram reply-text half:
  Stage 4 claim-verifies it through the ONE renderer verifier. Generation remains local and external
  writes remain unauthorised.
- No update operation-log/Undo entry exists or is claimed. The AI audit/Undo store records CREATED
  rows only; this path changes a field on an existing row and adds nothing to it.
- An update grant is per turn; a later repeated request is a new turn with a new grant, and the
  no-op check (`diffUpdate`) refuses an identical re-assertion.
- Live provider quality was not measured. DeepSeek V4.1 Flash 1017 remains the intended primary;
  Gemini, DeepSeek Direct, OpenRouter alternatives and local Qwen are unchanged.
- Native Mission evaluation requires proactive monitoring to be ON (the evaluator's existing gate);
  the status authority itself does not depend on it.

---

## 34. Event-watch chat authority (`watch_for_event`) (development tree, 2026-11-03)

**Status: implemented, unit-tested and natively accepted on the changed-source unbundled binary.
Committed locally as `fix(atlas): authorize notification-only event watches from chat` (HEAD
`4a01a02ff9c994edb29fd9094159715ce55965b4`, tree `ee5ae911c3f857d75cdcd7ade704c555075a7cf7`);
not installed, not pushed, no installer.** Production remains **v3.79.38-rc.1**. Baseline of the
increment: HEAD `7d4d7901a3b5b8e5bbd5a9373b489c1a63214c24` (the Phase A status-authority closeout),
tree `6e458ecc40d927039f1329a77eb145b370422dc0`.

### The question this closes

The legacy Part 18 asks `Segðu mér þegar … er lokið` and queues `watch_for_event`. The chat
authority issued no grant for that tool: there was no `watch` register, no watch write language and
no `REGISTER_GRANTS` family, so the ONE executor refused the call with `NO_MATCHING_GRANT`.

### Creation versus execution — the safety decision

- **Creation is a DEFINITION write.** `watch_for_event` persists exactly ONE `scheduled_intents`
  row with `triggerKind='event'`, `eventType`, `eventFilter {entityId, entityType}` and `action`.
  It calls no model, starts no worker, creates no task/Playbook/Mission and fires no tool at
  creation time.
- **It arms the EXISTING event-trigger runtime** when proactive monitoring is enabled. On a
  matching domain event the existing runner delivers a notification (`notify`) or runs a read-only
  Skill (`run_skill`). A chat-created grant binds `action: notify` only, so `run_skill` is refused:
  the watch is a notification commitment, never an execution grant.
- **Cancellation is the existing lifecycle** (`scheduled_intent_set_status`,
  `pending|paused|cancelled`); the event runner lists only pending rows.
- **No new watcher, scheduler, agent, executor, Playbook architecture or database table** was
  added. A CREATE-ONLY, target/event-bound grant is therefore safe.

### Authority contract

- An **explicit watch command** in the user's own words (`Segðu mér þegar …`,
  `Láttu mig vita þegar …`, `Tilkynntu mér þegar …`, `tell me when …`, and the postposed
  `Þegar …, láttu mig vita` / `when …, let me know`). A question, a state report, a negated
  instruction, a quoted/pasted instruction or a fully quoted message creates **no grant**.
- A **project must be established by the app**; the model may not choose it. Presenting the grant
  under another project, or a call naming another project, fails closed.
- Exactly **ONE app-resolved row** must be the target (task, RFI, risk or deliverable).
  `entityPreflight` resolves a full title or a register reference before inference. No row, two
  matches, or a row in another project is a refusal — never a guess.
- The **event concept must be supported by that entity**: `completed`, `created`, `due_date` and
  `status` map to the canonical domain event(s) for the entity. A named concept the entity cannot
  emit (for example "watch this risk until it is completed") is refused rather than broadened to
  "any change". The canonical vocabulary is exactly
  `task.created|completed|due_date_changed|updated`, `rfi.created|status_changed|updated`,
  `risk.created|status_changed`, `deliverable.status_changed`; the four watchable entities are
  `task`, `rfi`, `risk` and `deliverable`.
- The grant binds `eventType` (allowed set), `entityName` (the canonical reference plus its label
  aliases) and `action: notify`; only `title`, `eventType` and `action` may be written, and
  `entityName` is a selector. A model-supplied different target, event, project or `run_skill`
  is refused.
- **Single-use and project-bound**; a replay is refused. **Duplicate requests do not clone the
  observer**: the handler lists pending watches and refuses an equivalent
  `(event, canonical entity, action)` as `Already watching …`. After a cancellation a fresh request
  creates exactly one new observer.
- **Duplicate DEFINITIONS are prevented; repeated DELIVERIES are not.** A watch stays armed after it
  fires (`fired_at`/`result_summary` stamped, `fire_at` unchanged, status `pending`), so a later
  distinct event on the same row fires again — a task completed, reopened and completed again is two
  notifications from ONE watch. Event-delivery idempotency is a separate rule: the dispatcher
  collapses one event id per session and the Activity occurrence key is the event id, so a
  duplicate delivery of the SAME event produces one notification, not two.
- **Success is claimed only after a read-back** from `scheduled_intents`; an unreadable or missing
  row is a refusal.

### Verified evidence

- **Legacy Part 18 — 10/10** on the built binary: creation through the real tool path, canonical
  entity id, an event trigger (not a schedule), the real mutation firing ONE notification, still
  armed after firing, `firedAt` stamped once, exactly one row, and the identically-titled sibling
  task in another project untouched.
- **`.e2e-tauri/event-watch-authority.mjs` — 38/38** on the isolated guarded root, across a process
  restart: read-only/negated/quoted/missing-target/ambiguous/unsupported-event/wrong-target/
  wrong-event/wrong-project refusals; explicit creation with canonical target, bound event and
  project; duplicate refusal; cancellation; re-arm; restart persistence of both the cancelled and
  the pending row; activation notification; exactly one notification for that ONE occurrence (the
  row stayed armed); the cancelled row never fires; no
  Mission/Playbook/proposal/task side effects. Machine report:
  `docs/acceptance-evidence/2026-11-03-event-watch-authority/native-event-watch-authority-report.json`.
- **Full unit suite: 8993 passed / 25 skipped / 0 failed (525 files).**
- **Full legacy suite: NOT green.** Part 18 passes. Parts 12/13 remain the documented HTTP-bridge
  "writes fail closed" gap. Part 23 stops on a **stale fixture**: its state-report message
  (`AF-303 er í vinnslu`) still queues an `update_deliverable` write, which the accepted status
  authority correctly refuses, so the Mission proposal it waits for is never raised. This is not
  claimed as full legacy acceptance.

### Part 18 fixture correction (test-only)

The synthetic task title was `E2E-EVENT — Ljúka steypu`. The noun `EVENT` is the calendar
register's own pattern, so the activation turn (`Lokaðu …`) classified as a calendar request and
the task update — which used `title` — was refused. The fixture now uses a neutral title
`E2E-STEYPA — Ljúka steypu` and the established `targetName` selector. The command's intent,
the watched task and the isolation sibling are unchanged; no assertion was weakened.

### Not done / remaining limitations

- Chat-created watches are **notification-only**; `run_skill` watches are refused there.
- **No Undo or operation-log entry** is written for a watch.
- **Approval and consent are unchanged**: watch creation is not in the high-impact approval set;
  any cloud chat turn still passes the existing consent gate.
- **Live-model quality was not verified** — the native provider is a scripted localhost stand-in.
- A task title containing a register noun (`event`, `watch`, `task`, …) can still be misclassified
  by the legacy classifier. The app refuses rather than guessing; the user restates the request.
- The HTTP bridge still fails writes closed. Telegram chat-turn **generation remains local**, its
  **write authority is absent by design**, and its **reply text is claim-verified** by the ONE
  renderer verifier (Stage 4; see §35). No external authority was added by this increment.
- No new autonomy was enabled: proactive monitoring remains opt-in and OFF by default.

---

## 35. External chat authority boundary — HTTP / Telegram assessment (2026-11-03)

**Status: SOURCE-EVIDENCED ASSESSMENT. No production bridge write-authority change was made,
committed, pushed or installed. The proposed contract in
[`architecture-decisions/ADR-04-external-chat-authority-boundary.md`](architecture-decisions/ADR-04-external-chat-authority-boundary.md)
is NOT implemented.** This section exists to keep current-state claims honest and to correct
statements in earlier sections that Stage 4 superseded.

### What the four external surfaces actually do (PROVEN)

| Surface | Entry | Atlas runtime? | Tool executor? | Write authority today |
|---|---|---|---|---|
| Global / Notebook Atlas | `ChatInterface.tsx:1844`, `EnhancedChatPanel.tsx:1278` → `processMessageStream` | **Yes** | Yes, with the turn's grants/envelope/policy | Full renderer contracts |
| Operator `/atlas/turn` | `api_server.rs:2719` → `run_turn_via_renderer` (`renderer_bridge.rs:563`) → `handleTurnRequest` (`rendererToolBridge.ts:333`) | **Yes** | Same contracts | Full renderer authority, but **headless** (no interactive consent; high-impact approval lives in the app window) |
| Notebook API / Telegram | `telegram_bot.rs:1361` → `POST /v1/notebook/chat/completions` (`api_server.rs:366`) | **No** — Rust `NOTEBOOK_SYSTEM_PROMPT` + local backend | `execute_via_renderer` with **no** `mutationAuthority` | **None**: every write fails closed |
| Direct integration routes | `/v1/tasks`, `/v1/notes`, `/v1/transmittals`, `/v1/email-register` (`api_server.rs:1599-1837`) | No model | Direct Rust commands | **No Atlas authority**; project reference validated only |

- **One assistant means one EXECUTOR, not one prompt.** Telegram and the operator endpoint share
  `toolExecutor`; only the operator endpoint shares the Atlas identity, conversation and grants.
- **Telegram reply claims ARE verified.** Stage 4 added `verify_execution_claim`
  (`renderer_bridge.rs:417`; caller `api_server.rs:842`) and the fail-closed rebuild from
  application truth. Earlier sections in this file that say the Telegram reply is unverified are
  superseded here. Generation remains local and does **not** use `routedChat`/`chat_via_renderer`
  (both dormant).
- **Telegram is local-only.** `handle_notebook_chat_completions` resolves
  `inference_backend::get_backend_router()` and ignores cloud settings. Vision is Ollama.
- **Telegram allowlist** (`telegram_bot.rs:2190`) denies by default and matches `@username` or a
  chat id. A numeric group id admits every member of that group; it is an access gate, not a user
  identity. The inline approval keyboard exists only for the **autonomous loop**
  (`executionLayer.ts:194`), not for chat-turn writes.

### Legacy Parts 12/13 — reproduced root cause

Both positive cases fail; every negative case passes. The endpoints execute model action blocks
through `execute_via_renderer`, `rendererToolBridge.handleRequest` supplies **no**
`mutationAuthority`, and `toolExecutor` therefore refuses every write with `NO_MATCHING_GRANT`.
The positive assertions assume authority the external interface intentionally does not possess.
They describe a capability, not a regression. Do not grant bridge authority to make them green.

### Legacy Part 23 — stale positive-control fixture

`scenarioApprovalScopeAuthority` sends `AF-303 er í vinnslu` (and two equivalent state reports) and
expects a write. The accepted status authority explicitly refuses a state report
(`missionStatusAuthority.test.ts` negative case), so no Mission proposal is raised and the suite
stops waiting for an Approve button. Reproduced: `pending.length === 0`, then “Approve button not
found”. The proposed fixture correction (explicit `Settu … í vinnslu` / `Settu … sem afhenta`, plus
a separate negative state-report assertion) is recorded in ADR-04 §7 and is **not implemented** in
this phase.

### Minimum safe integration (PROPOSED, not implemented)

The one existing external surface that already runs the full Atlas pipeline is the authenticated
operator turn. The smallest safe path is to formalise and harden **that** contract — per-client
identity, validated project/conversation binding, trusted `userMessage`, existing one-shot grants,
a headless approval channel or refusal of high-impact tools, cloud consent fail-closed, an
idempotency key, `wasApplied`/outcome read-back, the ONE claim verifier, audit logging,
cancellation, and read-only fallback — then adopt Telegram onto it. Until then, external chat
stays **read-only** for writes, which is what it is today. Full matrix and rationale:
ADR-04 §8.

### Verified / not verified

- **Verified now:** source paths above; full unit suite 8,993 passed / 25 skipped; legacy Part 18
  10/10; event-watch native 38/38; Mission status native 28/28; cloud fixture 34/34; Parts 12/13
  and 23 reproduced on the built binary.
- **NOT verified:** any live Telegram message; any live cloud provider call; the operator
  acceptance harness on this binary; Telegram `update_id` redelivery behaviour.

---

## 36. Unified JARVIS morning briefing (development tree, 2026-11-03)

**Status: implemented, unit-tested, visually polished and natively accepted on the changed-source
unbundled binary. Committed locally by the 2026-11-03 closeout; no installer, no push.**
Production remains **v3.79.38-rc.1**.

### What was wrong

The Dashboard rendered **two overlapping briefings**:

- `components/ai/MorningBriefBanner.tsx` ("Morning Brief") rendered the AI-Monitor's
  `aiMonitor.generateMorningBrief()` string with `whitespace-pre-line`. That string is Markdown
  (`## Morning Brief — …`, `**Active Projects:** …`), so the user saw literal Markdown. Its own read
  was a second portfolio query (`project:list`, `task:list`, `event:list`) with a second state.
- `components/dashboard/MorningBriefingCard.tsx` ("Good morning") counted real rows from
  `buildMorningBriefing()` but had none of the banner's portfolio counts.

### What replaced it

`MorningBriefingCard` is now the ONE primary daily briefing. `MorningBriefBanner.tsx` and
`aiMonitor.generateMorningBrief()` are deleted. `buildMorningBriefing()` gained:

- `portfolio` — `activeProjects` (`manageableProjects`), `openTasks` (`isOpenTask`), `overdueTasks`
  + titles, `inProgressTasks` (status `in-progress`) — from the same `task:list` read;
- `degraded` — the source names whose read failed (`projects | tasks | communications | missions |
  meetings | risks`).

Data sources are unchanged in kind and read-only: `project:list`, `task:list`,
`communication_list` + pending proposals, `scheduled_intent_list`, `event:list`, `risk:list` per
project, and `latestProjectPulse` from `app_state`. Frozen/Closed projects are set aside with
`rowsOnLiveProjects`/`manageableProjects`. Rendering writes nothing and makes no model call unless
the user opted into `morningBriefAiSynthesis`, whose paragraph now comes from the local model via
`aiMonitor.generateBriefingFocus()` and is rendered as **plain text**.

### Metric definitions (verified, not equalised)

- **Dashboard "Active Tasks"** = `isOpenTask` over visible tasks. **Briefing "open tasks"** uses the
  same predicate, so the numbers agree by construction; the native harness asserts equality.
- **Briefing "in progress"** = `status === 'in-progress'` only. It is a different, narrower count and
  is labelled "in progress"; it is not renamed to hide the difference.
- **Briefing "active projects"** = `manageableProjects` (lifecycle Active + non-terminal status),
  which is narrower than the Dashboard "Projects" KPI (visible projects). Both labels state what they
  count.

### Density, localization and interaction

- Quiet day: greeting, localized date, one compact line of **non-zero** facts (an empty portfolio
  prints "No open projects or tasks" once), a single emerald status row ("Nothing needs your
  attention right now." + hint) with **no section heading and no bordered empty box**, then one
  collapsed secondary line when today and correspondence are both genuinely empty. A real meeting
  or correspondence keeps the full labelled Today / Since-yesterday block.
- Busy day: overdue tasks → Atlas responsibilities (Missions) → proposed updates → messages to
  classify, followed by today's meetings, the portfolio line, stored Pulse headlines, and the
  opt-in Atlas note. Zero-valued chips are omitted.

- Greeting: `greetingSlotForHour` (05–11 morning, 12–17 afternoon, else evening); date/time through
  `formatDate`/`formatTime`. EN and IS keys exist for every string; the native harness renders both.
- Plurals follow the repo's ICU rule: explicit `…One` / `…Other` keys with `{{n}}`, branched in
  plain JS (`n === 1`). **No `{{count}}` and no i18next auto-plural resolution** — trimmed WebView2
  ICU is why `dateFormat`/`currencyFormat` are ICU-free, and the same rule is enforced by
  `i18nDiscipline.test.ts`. The native run caught "1 project emails processed", which this fixed. The "since yesterday" lines say **on record**, never "processed"/"reviewed": the counts are trusted rows in the communications ledger, and a zero is not a claim that the mailbox or calendar was freshly checked.
- Monitoring is read from `useAutonomousAgentStore` (`isEnabled`, `loopState`, `pauseReason`) and is
  never claimed live when disabled; a paused loop says whether it is auto- or manually paused.
- Dismiss is **session-local**, matching the deleted banner: the card returns when the Dashboard is
  reopened. `morningBriefEnabled` still governs whether it renders. `morningBriefAiSynthesis`
  retains its meaning.
- A failed read is never an all-clear: `degraded` suppresses the quiet/all-clear copy and offers
  Retry; a failed refresh keeps the last briefing but says it is stale.

#### Visual polish (2026-11-03 closeout)

The first acceptance report labelled its **busy** measurements as the general card metrics, which
made the quiet day look 566–574 px tall. The actual measured values were quiet **336 px at 960 and
344 px at 1280/1600**; busy was 566/574 px. The quiet card was still carrying a section heading plus
a 60 px bordered empty box and two empty labelled columns, so it was compacted:

- quiet attention is now one inline status row (no heading, no empty box);
- two genuinely empty secondary sections collapse into one line (with the calendar link);
- quiet vertical rhythm is `space-y-3.5`; busy keeps `space-y-5`;
- busy rows use `py-2` and `space-y-1.5`, and "Open calendar" sits next to the Today label instead of
  floating at the column edge. Nothing is hidden.

Final measured card heights on the built changed-source binary:

| scenario | 960 px | 1280 px | 1600 px |
|---|---|---|---|
| quiet (empty portfolio) | **237 px** | **245 px** | **245 px** |
| busy | **542 px** | **550 px** | **550 px** |

The quiet card is now above the KPI row on a 960 × 820 viewport. The busy card is content-driven and
grows naturally; no urgent item was removed to shrink it.

### Acceptance

- Unit/guard suites: `morningBriefingCard.test.tsx` (16 cases: greeting boundaries, quiet, empty
  portfolio with an honest empty-state hint, compact quiet status, collapsed empty secondary
  sections, meetings kept visible on a quiet day, singular/plural copy, degraded ≠ all-clear, busy
  ranking, monitoring off/live, dismissal, IS/EN, disabled setting, Pulse retention), the extended
  `communicationIntelligence.e2e.test.ts` (portfolio counts, frozen exclusion, no writes),
  `i18nDiscipline`, `sourceEncoding`, `projectVisibility` SHAPE, `uiDiscipline`,
  `settingsCoverage`, `aiStackAudit`, `atlasIdentityCoverage`, `atlasAutoPause`, `jarvisPhaseB`;
  `tsc` 0; ESLint 0 errors.
- Native, on the changed-source unbundled release binary: `.e2e-tauri/morning-briefing-acceptance.mjs`
  passed **42/42** against an isolated disposable root (SHA-256
  `291CBBB0FCF0868828F1537BDF1065EDC52F4B82E877C8E07F39F4E8B1826959`). Evidence, measurements and
  PNGs: `docs/acceptance-evidence/2026-11-03-unified-morning-briefing/`, with the pre-polish set
  preserved under `before-visual-polish/`.

### Implemented / tested / partial / unverified

- **Implemented + native-tested:** one briefing, no raw Markdown, greeting/date, quiet/busy/empty,
  meetings, Missions, proposals, classification, frozen exclusion, metric equality, monitoring
  truthfulness, dismissal round-trip, navigation, IS/EN, loading skeleton, zero writes and zero
  model calls while rendering.
- **Implemented + unit-tested, not captured natively:** the degraded/unavailable-source banner and
  the failed-refresh stale notice. Forcing an IPC read failure in the built app would require a
  production test hook, which was deliberately not added; the component test drives the real
  `degraded` contract.
- **Unchanged:** the autonomous loop, watch/Mission engines, provider routing, consent, approvals
  and every other Dashboard KPI/panel.
- **Limitations:** the Dashboard still performs its own `project:list`/`task:list` reads alongside
  the briefing's; consolidating those into one shared store is a larger refactor and was not done.
  `aiMonitor.getAlerts()` now has no UI caller (the background monitor still emits alerts and OS
  notifications); the accessor was left in place rather than widening this change.

---

## 37. ONE ATLAS — real JARVIS workday acceptance (2026-11-03; builder acceptance)

**Status: accepted for the DeepSeek V4.1 Flash intelligence on the changed-source binary. Not an
independent review, not a release, not an installer. Installed production remains v3.79.38-rc.1 and
was not launched.** Evidence: [`docs/acceptance-evidence/2026-11-03-jarvis-workday/REPORT.md`](acceptance-evidence/2026-11-03-jarvis-workday/REPORT.md)
and `workday-acceptance-report.json` (76/76 on binary SHA-256
`1094B416F03E3CF9D7C14D0077F3592B0EB2E1F595B6BB0FB893A7B49B4E8E21`).

### What was proved, end to end

A two-project Icelandic scenario (overdue task, upcoming deadline, meeting with decisions and
assignments, unresolved RFI, deliverable status, one active Mission, one notification-only event
watch, one pending proposal, and a same-name/same-reference isolation trap) was seeded through real
IPC in a disposable isolated root. The single JARVIS workday journey then ran:

| Stage | Result |
|---|---|
| A — Dashboard briefing | 17/17. One card, correct counts (2 active projects, 5 open, 1 overdue, 1 in progress, 1 meeting, 1 Mission, 1 proposal), monitoring OFF, KPI equal by construction, zero writes and no optional synthesis. |
| B — live workday plan | 14/14. `deepseek/deepseek-flash`, 20.2 s, **8 read tools**, no write, grounded Icelandic plan naming the overdue/upcoming tasks, RFI-312, the meeting decision and the responsibility; the trap project's same-named task was never called overdue. |
| C — authorised task creation | 14/14. `create_task` applied once: exact title, owner and due date in project A; durable `appliedWrites` + `verification: persisted`, app-generated `✓ Task created`; no other row changed. |
| D — Mission / event watch | Explain 5/5 (read-only, including “proactive monitoring is OFF so nothing is evaluated”); create 6/6 (one Mission bound to RFI-313, active); duplicate refused with `Already monitoring …`; no approval/worker or Playbook row. |
| E — restart | 12/12. Conversations, task, Mission and Watch survive a process restart; attribution `deepseek-flash`; the follow-up recalled the exact created task; Dashboard read 6 open tasks, 1 overdue, 1 Mission, 1 proposal; no duplicates. |

The live route was **DeepSeek V4.1 Flash via DeepSeek Direct (`deepseek-flash`)**, supplied through
the supported isolated test-provider override (`GUNNARS_TEST_PROVIDER*`; the key stayed in memory and
never reached the DB, settings or a log). The exact OpenRouter snapshot
`deepseek/deepseek-v4.1-flash-1017` was **not** run: that would require copying the production
credential ciphertext and `.encryption_salt` into an isolated root, a credential/salt operation this
task did not authorise. That snapshot remains `LIVE CLOUD AUTHORIZATION REQUIRED`; it is a
provider-route boundary, not a claim about model quality.

### Two defects reproduced, two narrow corrections

1. **A task created on a project page was refused.** `classifyTurn` saw both `verkþátt` (task) and
   `verkefni` (project); `intent.registers` is built in `REGISTERS` order, so `firstOf` returned
   `project`, the write basis reported a PROJECT create, no `task` grant was issued, and the ONE
   executor refused `create_task` with `NO_MATCHING_GRANT`. The natural request
   “Búðu til verkþátt í þessu verkefni …” therefore created nothing.
   **Fix:** `atlasRuntime/writeBasis.ts` chooses the register by the **earliest canonical noun the
   user wrote** (`earliestRegisterOf`), mirroring the positional rule already used for calendar sync.
   Guard: `workdayTaskCreateAuthority.test.ts`.
2. **Atlas could not explain its own Mission / event watch.** `list_reminders` printed only
   title/date/status; a live model correctly refused to guess the objective, target or trigger.
   **Fix:** the existing read tool now states the commitment kind, Mission status/objective/canonical
   target, watch event trigger + bound entity + action, and the proactive-monitoring state. It
   remains read-only and grants no authority. Guard: `workdayCommitmentsReadTool.test.ts`.

Both are additive to existing contracts: no new agent, executor, router, Mission engine, briefing
engine, schema migration or autonomous write was introduced.

### Model-quality findings (not application defects)

- The claim guard corrected a completed-change sentence in the Stage B draft; the final answer is
  honest. That is the guard working.
- The Stage D creation prose switched to English in one run; the final run was Icelandic. The model
  is not pinned to Icelandic for non-Stage-B turns.
- One earlier duplicate-request run produced a misleading “no Mission is on record” denial while the
  row existed; the final run produced the handler's correct `Already monitoring …` refusal. The
  executor refused in both cases and never created a duplicate.
- The renderer AI-audit store still receives no chat-created rows (`ExecutionContext.aiSource` is set
  by no caller). The durable chat record is `metadata.appliedWrites` plus
  `metadata.verifiedConfirmations`; the audit panel gap is pre-existing and separate.

### Consent friction observed (a fact of this run, not a defect finding)

The six-turn workday made **10 provider requests**, each under its own per-request cloud consent — 4
of them in the multi-tool Stage B turn. The harness selected per-request approval; every prompt named
`deepseek`/`deepseek-flash` and no other provider was contacted. The existing
`Allow for this conversation (30 min)` grant was **not** exercised in this acceptance, so this run
says nothing about how many prompts that mode produces. Consent is examined on its own in the
following increment.

### Next-best-action (feasibility only; not implemented)

`buildMorningBriefing()` already loads `todayMeetings` and all tasks. **Next meeting** is
deterministic from `todayMeetings` today; **nearest upcoming deadline** is computable from the same
task read but is not currently returned; **one prioritised responsibility** is not in the snapshot
(only counts), and the Mission objective would need the scheduled-intents read. Recommended later:
add `nextMeeting` and `nextDeadline` as deterministic fields and show a single pending proposal
label. No model ranking and no new read.

---

## 38. Cloud conversation consent & outcome accuracy (2026-11-03; Phase B builder acceptance)

**Status: builder acceptance; the acceptance record and its evidence are committed, and the later
consent-UI polish is committed separately (§39). No production source changed. Not an independent
review, not a release, not an installer. Installed production remains v3.79.38-rc.1 and was not
launched.** Evidence:
[`one-atlas-cloud-consent-modes.mjs`](../.e2e-tauri/one-atlas-cloud-consent-modes.mjs) **35/35**,
[`one-atlas-mission-duplicate-truth.mjs`](../.e2e-tauri/one-atlas-mission-duplicate-truth.mjs)
**19/19**, and `docs/acceptance-evidence/2026-11-03-cloud-conversation-consent/` — all on binary
SHA-256 `1094B416F03E3CF9D7C14D0077F3592B0EB2E1F595B6BB0FB893A7B49B4E8E21` against a disposable
synthetic database and the deterministic fake model (no external request).

### The recorded consent modes, measured

The same four-provider-request turn (`list_tasks` → `list_projects` → `list_rfis` → answer):

| Mode | Prompts | Provider requests |
|---|---|---|
| Per request | **4** (`cloud_route` + 3 × `follow_up`) | 4 |
| `Allow for this conversation (30 min)` | **1** | 4 |
| Related turn, same conversation/project | **0** | 1 |

**A one-request grant is bound to the exact content and prepared payload, so a tool follow-up — a
new provider request carrying the tool results — needs its own decision.** A conversation grant is
bound to provider + cloud provider + model + **the full recipient list** + conversation + project for
30 minutes; content is deliberately not part of that binding, which is what the user is choosing.

### The 10 workday prompts were per-request mode, not a defect

One prompt per provider request: Stage B 4, Stage C 1, Stage D 2+1+1, Stage E 1 = **10**. The same
four-call turn costs **one** prompt under the conversation grant. No consent defect was reproduced,
so the security contract was **not** modified.

### Invalidation and failure boundaries (native, through the real Settings form)

- **Another project** → fresh prompt, naming the other project; denial sends nothing; returning to the
  first project is still covered (a scoped denial does not revoke another project's grant).
- **Another model** and **another endpoint** (changed in Settings, no page reload, grants still in
  memory) → each raises a fresh prompt naming the new destination; denial sends nothing.
- **Clear Chat** withdraws the grant; the next turn asks again.
- **No provider request occurred while any prompt was open** — dispatch counts at each prompt were
  [0,1,2,3], i.e. only previously approved legs had been sent.
- **30-minute expiry** and **fallback-recipient authorisation** are **unit-verified**
  (`cloudConsent` clock seam; `cloudFallback.test.ts`) — the fixture has one destination, and a
  fixed-host provider cannot be redirected to it.

### Duplicate Mission — the application outcome is truthful

An authorised Mission creates one durable row with `✓ Mission created`; the identical request again
creates **no second row** and the turn's final text is the HANDLER's
`Already monitoring RFI-313 — … — no second responsibility was created.`, with no created-confirmation
and no applied-write record. `list_reminders` now hands the follow-up provider request the Mission's
`MISSION [active]` status, objective and canonical target. After a real restart the Mission survives
and the duplicate is refused again. The earlier "no Mission is on record" sentence came from a turn in
which the model did not call the tool; no denial-of-existence checker was added (that would be a
second claim checker).

### AI-audit visibility (assessed, not redesigned)

Chat-created rows are **already durably logged** (`ai_operations_log` from
`agentController.logToolOperation`, plus `appliedWrites`/`verifiedConfirmations` on the assistant
metadata). The header **Actions** panel reads `useAiAuditStore`, whose stated scope is items the AI
created **autonomously**; `ExecutionContext.aiSource` is set by the autonomous loop, Workflow Rules,
JARVIS, Playbooks, the Telegram bridge and scaffold services — not by chat. Adding it to chat would
duplicate a UI record of an action that is already logged, and would put user-requested writes into an
"autonomous actions" panel. **No change made**; a future integration is one line plus an explicit
product decision about what that panel is for.

### Explicitly unchanged / not verified

Not changed: cloud-first DeepSeek routing, explicit Gemini/alternative selection, local Qwen, tool
registry, executor architecture, task/Mission/watch authority, event-watch notification, JARVIS
policy, Playbook quarantine, HTTP/Telegram authority, P-10/P-11 identity, briefing layout.
Not verified live in this pass: OpenRouter / DeepSeek Direct / Gemini consent UX against the fixture
(fixed hosts); 30-minute expiry and fallback recipients at native level.

---

## 39. Cloud consent UI clarity (2026-11-03; committed locally)

The consent contract, grant storage, duration, bindings, revocation, expiry, fallback policy,
approval gate and routing are **unchanged**. Only the copy explains the existing choice.

`CloudConsentBar` now renders one compact explanatory paragraph above its buttons, and **only on
a follow-up request** (`req.trigger === 'follow_up'`), where repeated prompts are the problem:

- **EN** — "Allow this request only, or allow cloud requests in this conversation for 30 minutes
  to avoid repeated prompts. The 30-minute grant is limited to this provider, model, endpoint and
  project."
- **IS** — "Leyfa aðeins þessa beiðni, eða leyfa beiðnir til skýsins í þessu samtali í 30 mínútur
  til að sleppa endurteknum leyfisbeiðnum. Leyfið gildir aðeins fyrir þennan veitanda, þetta
  líkan, þennan endapunkt og þetta verkefnasvið."

The first route prompt is unchanged (nothing has repeated yet), and both choices stay present:
per-request approval remains the filled primary button and the conversation grant the secondary
outline. The wording states the boundary instead of merely implying it, and it does not claim
write authority, approval override, cross-provider/project/model coverage, or survival of
revocation/expiry.

**Native evidence** (isolated synthetic data, deterministic fixture provider, unbundled
changed-source build SHA-256 `F811EE97…A4B5E`): `one-atlas-cloud-consent-modes.mjs` **45/45**.
It re-proves per-request (4 prompts / 4 requests), conversation (1 / 4), related follow-up (0),
project/model/endpoint invalidation, Clear Chat revocation, denial dispatching nothing, no
register write caused by the consent sequence, exactly one approved write, and the hint on
follow-ups only (`[["cloud_route",null],["follow_up","true"],…]`). Icelandic copy was verified
through the real UI after a persisted-language reload. Eight screenshots at 960/1280 px are in
`docs/acceptance-evidence/2026-11-03-cloud-consent-ux/screenshots/`; no clipping was observed,
and at 960 px the hint wraps to three lines inside the existing panel.

Unit: `cloudConsent` 23, `cloudConsentProviders` 8 (2 new), `cloudFallback` 21, `aiRouting` 10,
`defaultCloudRoute` 9, `oneAssistant` 17, `turnAttribution` 9, `toolInvariant` 9,
`loopInvariants` 21, `i18nDiscipline` 6, `sourceEncoding` 4; `tsc` 0; ESLint 0 errors. **No live
cloud-model or model-quality claim** is made from a fixture provider. Committed locally as
`feat(atlas): clarify cloud conversation consent choices`; not pushed, tagged, installed or
deployed. Installed production remains v3.79.38-rc.1. Full record:
`docs/acceptance-evidence/2026-11-03-cloud-consent-ux/REPORT.md`.
---

## 40. Grounded current-state answers (2026-11-03; local commit)

**Status: builder acceptance. Committed locally as
`fix(atlas): ground current-state answers in authoritative records`. Installed production remains
v3.79.38-rc.1; no push, tag, installer or installation.** Full record:
`docs/acceptance-evidence/2026-11-03-grounded-state-answers/REPORT.md`.

### The defect

A live DeepSeek workday turn said no Mission was on record while an active Mission existed. No
relevant tool ran, so `wasApplied()` had no result and the claim checker — which validates
**completed-change** claims — had nothing to inspect. The live state block had no Missions/Watches,
and nothing required absence to be established by a read.

### Boundaries

- **General conversation** ("What is a Mission?", "explain event monitoring") → no read, no correction.
- **Current application state** ("Do I have any active Missions?", "which tasks are overdue?", "is
  anything waiting for my approval?") → the application's read before a definitive claim.
- **History** → may explain a question; never proof of the current database.
- **Ambiguous / unavailable** → say what could not be read and ask; never present absence as confirmed.

### Supported categories and scope

- **Commitments** — Missions, Watches, reminders; the family the user NAMED is answered, and one
  family's rows never answer another.
- **Tasks**.
- **Proposals** — PENDING approvals only. A completed/cancelled/overdue approval question is refused
  with a reason, never answered "none".
- Qualifiers: `any | active | pending | open | overdue | cancelled | completed`; definitions,
  analysis, history and general conversation trigger no read.
- Project conversation → that project only. Portfolio conversation (no binding) → all projects,
  labelled. "This project" with no binding → `ok:false, scope:'unknown'`. An UNVERIFIED project scope
  (`turnProjectScope.kind === 'invalid'`) also fails closed to `unknown` — never widened to the
  portfolio. A different project's records are never evidence.

### Existing versus newly enforced

- The **authoritative reads already existed** (`scheduled_intent_list` behind `list_reminders`,
  `task:list` behind `list_tasks`, `atlas_proposal_list` behind the proposal UI). They were
  **optional model choices**.
- Newly enforced: the ONE claim checker gains an orthogonal `stateAbsence` verdict, and a state
  question's verified block is built by the app from the same trusted instruction. Completed-change
  verification is unchanged; no second query engine or claim engine was added.

### Prompt-time versus final verification

The controller builds the block from the SAME trusted `authorityMessage` the verifier uses, before
inference, and injects it through the ONE ContextBundle as high-priority `canonical_state`.
Project turns are project-scoped; portfolio turns are explicitly `global`. A canonical candidate
defaults to project scope, so a portfolio turn used to DROP the block (no project id ⇒ invisible) —
that is the dashboard gap this pass fixed. The block is bounded (4 labels per family, 12 matches),
and its FIRST body line carries the absence rule AND a compact state summary, because the local
bundle admits one `canonical_state` line. The final `checkTurnClaim` `stateAbsence` verdict remains
the last line of defence.

### Files

`lib/atlasRuntime/stateQuestion.ts` (pure classifier / verified block / absence predicate);
`lib/assistant/stateEvidence.ts` (reads the existing commands, scoped, fails closed); `claimCheck.ts`
(wrapper + verdict + correction); `claimVerification.ts` (correction note); `agentController.ts`
(builds the block from `authorityMessage`, passes `stateQuestions` to the verifier, injects the block
via `context/liveGather.ts`); `context/liveGather.ts` (explicit project/global scope for verified
state); `atlas_behaviour.md` (the rule); `toolSchemas.ts` (`list_reminders` description).

### Isolation and failure behaviour

Project conversation → that project only. Portfolio → all projects, labelled. Explicit "this
project" with no binding → `ok:false, scope:'unknown'`, never widened. A different project's
Mission/Watch is never evidence. A failed read is `ok:false` with a reason, never `[]`; the
correction says absence was not proven and names no unrelated record. A cancelled or paused Mission
is rendered with its lifecycle status, never as active. Recovery after a failed read is proven
natively (the next turn reads normally).

### Evidence

- Fixture-native **51/51** on the changed-source binary (SHA-256 `7D193BAF…CB1BB`): present Mission
  corrected and named; truthful positive and empty answers left alone; Icelandic; project isolation;
  portfolio prompt-time evidence; ambiguous "this project" in EN and IS (asks which project, names
  no records); explicitly resolved project scope; a REAL failed read (the isolated DB's read table
  renamed for one turn) with no false empty, no unrelated records, no write, and recovery; overdue
  task; pending approval; cancelled status; general conversation pays no read; restart persistence;
  exactly one provider request and consent per state turn.
- Existing cloud-consent harness **45/45** on the same binary, including its verified write.
- Unit: state classifier/evidence/absence, ContextBundle project + portfolio + local profiles, claim
  verification, authority, isolation, settings and encoding guards; `tsc` 0; ESLint 0 errors.
- Local directive reserve 23,000 → 24,000 with `DEFAULT_LOCAL_CONTEXT_CHARS` 25,000 → 26,000 in
  lockstep (persist v35); measured assembled directive 23,520 chars; the 2,000-char RAG slack is
  unchanged.

### Limitations

- No live-model state-question run; the native evidence proves the application contract around a
  controlled output, not model quality.
- The model's own negative sentence is retained and immediately corrected (the established
  correction contract); the correction carries the truthful state.
- Cloud/provider quality and 30-minute consent expiry are not reproduced natively (unit-covered
  where applicable).

---

## 41. Active cloud-consent indicator and one-click revocation (development tree, 2026-11-03)

**Status: implemented and builder-accepted on the changed-source native binary. Committed locally in
this increment; not pushed, tagged or installed.** Baseline verified at HEAD
`69bbdca666cbc3e405d22ba20abf90563cf3f97c`,
tree `ccf460e06168a1269d56482d2b50649411b86d34`, branch `feat/atlas-b2-project-intelligence`.
Installed production remains **v3.79.38-rc.1**. Evidence:
`docs/acceptance-evidence/2026-11-03-cloud-consent-indicator/`.

A conversation-scoped cloud grant (30 minutes) was invisible after its prompt closed; revoking it
required Clear Chat or answering a later denial. `CloudConsentStatus` now shows the live grant and
offers one Revoke action. It is a VIEW of the existing `cloudConsent.ts` store: **no new permission
system, timer service, authorization layer, provider router or agent framework**.

### Source of truth and visibility

- `listActiveConversationGrants(scope, at?)` (`lib/cloudConsent.ts`) is read-only and applies the
  **same `matchesScope` predicate** as `authorizeCloudDispatch`. That predicate now takes a
  `CloudGrantScope` (type-only narrowing); behaviour is unchanged.
- Only `scope === 'conversation'` grants qualify. A one-request grant authorized one payload and is
  never presented as a standing permission.
- The query is the live destination: surface `aiProvider` + `cloudProvider`/`cloudModel`/`recipients`
  from `cloudDispatchRecipients()` (primary + every configured fallback) + conversation id +
  project id (or explicit `null` for portfolio). Any provider/model/endpoint/recipient-set/
  conversation/project change stops the old grant matching, exactly as at dispatch.
- Expired grants are omitted, never deleted or refreshed. The view carries identifiers and
  `expiresAt` only — no content, payload digest or credential.

### Placement

- `components/ai/CloudConsentStatus.tsx` is a thin strip in the Atlas header, mounted by
  `ChatInterface` (Global Atlas and unified Notebook) and `EnhancedChatPanel` (legacy Notebook).
  Copy: "Cloud access active · N min left · provider · model · this project/all projects · Revoke".
- The scope label precedes the endpoint so it survives narrow-panel truncation. Multiple matching
  grants show `Active grants: N` and never present one grant as the whole permission; the tooltip
  names each grant.
- EN/IS keys in `i18n/locales/{en,is}/ai.json`; screenshots at 960 and 1280 in the evidence folder.

### Expiry and timers

- `expiresAt` is the only authority. Rendering never extends, refreshes or recreates a grant.
- `useActiveConversationGrants` (`lib/useActiveCloudConsent.ts`) re-reads on a consent notification
  and one view-only timeout (15 s maximum, shortened to exact expiry + 250 ms). One timeout at a
  time, cleared on dependency change and unmount. No applicable grant → no timer.
- The hook is a separate module from `useCloudConsent.ts` (pending prompt) so the active view cannot
  pull the provider factory into surfaces that partially mock AI settings/providers.

### Revoke semantics (existing contract, unchanged)

- `revokeCloudConsent({ conversationId, projectId })` removes every grant — request AND conversation
  — for that conversation identity in that project. Another project/conversation and all chat
  messages/register rows are untouched. `projectId: null` targets the explicit portfolio scope.
- The toast says "this conversation and project", never "this one 30-minute grant". The API is not
  broadened. Dispatch still consults the store, so stale captured consent cannot bypass a revoke.
- Multiple matching grants are withdrawn as the conversation+project set; no per-grant revoke API
  exists and none was invented.

### Verification

- Pure selector: 9 cases. Component: 11 cases. Full unit suite **9,084 passed / 25 skipped / 532
  files**; `tsc` 0; ESLint 0 errors on changed files. Targeted consent/routing/chat/discipline
  suites pass.
- Native `.e2e-tauri/one-atlas-cloud-consent-indicator.mjs` **39/39** in 52.7 s on binary SHA-256
  `C183CA5F81007130275815EC9083FC455F638888256060DC337B991B0A6DBEAA`; isolated disposable data root,
  deterministic fixture provider. Covers: no grant, per-request only, conversation grant,
  provider/model/project display, countdown without expiry extension, other-project isolation,
  other-conversation isolation (the Notebook `nb_` conversation), model-change invalidation and
  restoration, Revoke, next-request consent, Clear Chat, restart, unchanged register count, EN/IS.
  Re-run on 2026-11-04 on the same binary: **39/39**, plus the existing
  `.e2e-tauri/one-atlas-cloud-consent-modes.mjs` **45/45**.

### Limitations

- A grant for another provider/model is hidden (not applicable) but stays in memory until expiry.
- Multiple identical-scope grants are summarised; Revoke withdraws the whole conversation+project
  set.
- Wall-clock 30-minute expiry is unit-tested with the consent clock, not waited out natively.
- Fixture provider only: no live-model or provider-quality claim.
- **Meeting-proposal review dialog:** it mounts the pending-consent bar but not this indicator. Its
  grant is bound to the distinct `meeting-extraction:<meetingId>` conversation identity, so a Revoke
  or Clear Chat in the chat surface cannot withdraw it. It expires after 30 minutes, and a later
  extraction does not prompt while it is live. Recorded as a known UI limitation; a fix needs its
  own native acceptance and was not included here.
- Installed release unchanged.

---

## 42. Windows release readiness assessment (uncommitted, 2026-11-04)

**Assessment only — no installer, tag, push, installation or production mutation.** Full report:
[`ATLAS_WINDOWS_RELEASE_READINESS_2026-11-04.md`](ATLAS_WINDOWS_RELEASE_READINESS_2026-11-04.md).

- **Committed source:** `37112cbbf6019df7712862d7683fe61c4b92decc`, tree
  `ee3db8c4e693b2e07bf5c9e40643614734391a2e`, version **3.79.38-rc.1**, schema 44.
- **Installed:** v3.79.38-rc.1, exe `0AAD47137E8E3F36D28D200B92D7560EDB00E4DA8DB5615C05A399A4125D12D7`,
  schema 44.
- **Installed-baseline correction:** the archive records source HEAD `98c9958` (which declares
  3.79.37). The version-consistent baseline is `6bc537d` / tree `5d5c57b`; the installed exe differs
  from the standalone build `D51B1B…` only by the documented three-byte NSIS marker.
- **Delta:** 14 commits, 72 source files since the installed baseline, including a new Rust
  `meeting_proposals` command, authority/claim changes, Mission/Watch authority, the unified
  briefing and the consent indicator. No installer exists for this source.
- **Verified at HEAD:** tsc 0; unit 9,084 passed / 25 skipped / 532 files; consent native 39/39 and
  45/45; `lint:ps1` clean; production DB copy schema 44, integrity ok, 0 FK violations.
- **Not verified at HEAD:** full ESLint has one test-only error; Rust not re-run (last 707/0/11 at
  `ea18271`, Rust tree unchanged); native smoke/Atlas/JARVIS/Mission/Watch/Telegram/restart not
  re-run; no installer, upgrade or rollback test.
- **No application BLOCKER confirmed. Verdict:** `RELEASE BASELINE NEEDS CORRECTION`.

---

## 43. P1-01 — Telegram approval identity correction (uncommitted, 2026-11-04)

**Status:** Closed locally in commit `fix(atlas): bind Telegram approvals to authorized identities`.
Not installed, tagged, pushed or deployed. Installed release remains v3.79.38-rc.1. Full evidence:
[`acceptance-evidence/2026-11-04-p1-01-telegram-approval-identity/REPORT.md`](acceptance-evidence/2026-11-04-p1-01-telegram-approval-identity/REPORT.md);
decision: [`architecture-decisions/ADR-05-telegram-approval-identity.md`](architecture-decisions/ADR-05-telegram-approval-identity.md).

The audit's P1-01 was source-verified: `process_message` persisted the push target before the
allowlist check, a numeric group id admitted every participant, and `handle_callback_query` queued
an approval with no sender check. The renderer drained by approval id only.

**Corrected contract.**

- `register_inbound_identity` is the ONE inbound side effect. It writes the chat target only after
  the allowlist accepts the message, and writes the approval actor only for an individually
  authorized sender. A blocked message changes no durable or in-memory state.
- `send_approval_request` records `telegramApprovalBindings[approvalId]` —
  `chatId, chatType, actorId, actorUsername, projectId, createdAt, expiresAt, consumedAt` — in the
  existing `user_preferences` main JSON (no migration; 24 h TTL; pruned at 7 days; capped at 100)
  before sending. No individually authorized actor, a stale allowlist, a conflicting existing
  binding, or a consumed/expired binding means nothing is sent. A failed send releases only the
  binding it created, so a failed resend cannot unbind a delivered card.
- `take_callback_action` validates callback data, `from.id`, `message.chat.id`, the live allowlist,
  the still-pending `agent_approvals` row and the bound project, then writes `consumedAt` **and the
  decision** into the binding. `drain_approval_results` reads those persisted decisions and claims
  each one (`drainedAt`) before returning it, so an approve/reject pressed just before shutdown is
  delivered after the restart and never delivered twice. Every refusal writes nothing.
- The dashboard re-checks `result.projectId === req.projectId` with a non-empty project on both
  sides; a legacy, missing or empty project fails closed.
- A legacy pending approval with no binding is refused from Telegram and needs a new properly bound
  approval. The in-app card still works.
- Telegram chat writes remain fail-closed (`NO_MATCHING_GRANT`); the ONE approval executor and the
  claim verifier are unchanged. No second executor, agent, scheduler or approval system.

**Independent review (2026-11-04).** A separate adversarial pass reviewed the source and reproduced
two durability defects, both corrected: a consumed decision lived only in process memory (lost on
restart), and a failed resend removed the binding of an already-delivered card. New tests fail
against the pre-review implementation.

**Verified (Rust/native integration, isolated synthetic SQLite; no live Telegram or WebView2 UI):**
focused Rust **32/32**, full Rust **739 passed / 0 failed / 11 ignored**, focused TS **103 + 198**
across 15 files, `tsc` 0, changed-file ESLint 0 errors. Concurrent duplicate callbacks are accepted
exactly once; replay, wrong-sender, wrong-chat, expired, unbound, corrupted-binding, resolved-row,
old-vs-new and project-mismatch callbacks are refused; two approvals for one actor stay
project-isolated; a decision survives a simulated restart and is delivered once. Temporary removal
of the inbound allowlist guard and the callback binding checks made the corresponding tests fail,
then both mutations were reverted (restored SHA-256 verified).

**Full renderer suite:** the default parallel run completes in **244 s** — 9,052 passed / 42 failed /
25 skipped (550 files: 526/7/17). Every failure is the pre-existing `toolExecutor` dynamic-import
`undefined` flake under parallel load, not an assertion; the 7 affected files pass **102/102**
together. The prior 30-minute non-completion was the serial `--no-file-parallelism` configuration
(550 jsdom files under one worker), i.e. a slow workload, not a hang. The full suite is **not**
claimed green.

## 44. P1-02 - cloud-egress consent coverage (uncommitted, 2026-11-04)

**Status:** implementation complete in the development tree; unit-verified; **native acceptance NOT
RUN**. Verdict `P1-02 PARTIAL - REMAINING EGRESS GAPS`. Installed release remains v3.79.38-rc.1.

The audit found feature-level cloud calls outside the ONE consent gate. The confirmed pair was
artifact structure repair (document structure through `getCloudServiceWithFallback()` with no grant
and no `allowedRecipients`) and photo analysis (image bytes with only an `aiProvider` check). Source
inspection found the same shape in schedule analysis, risk narrative, weekly status, digest,
kickoff, scaffold, multi-document synthesis, catch-up, Playbook AI steps, two bounded Skills,
Tilkynning extraction, meeting-minutes analysis, email import and finance parsing.

**Implemented.** `src/renderer/lib/featureCloudConsent.ts` is the ONE feature-level seam. It reuses
`buildCloudDispatchRequest` -> `authorizeCloudDispatchWithConsent` ->
`getCloudServiceWithFallback({ allowedRecipients })`. A feature gets either its own interactive
grant (feature-scoped conversation id, rendered by the ONE `CloudConsentHost` in `Layout`) or an
operation-scoped reuse of the enclosing turn's live authorization (artifact repair, a Skill). A
chat conversation grant never covers a feature. Headless operations with no grant fail closed.
`featureCloudService()` re-checks the grant before every `chat`/`streamChat`, so revocation or
expiry stops the rest of a multi-request operation. `ExecutionContext.cloudAuthorization` threads
the turn grant into the ONE executor. The coverage guard
`src/renderer/tests/p1CloudEgressCoverage.test.ts` classifies every production file that can
construct a cloud service.

**Verified (unit).** `p1CloudEgressConsent.test.ts` 17 cases: no grant, denial, headless, expiry,
revocation, wrong project, wrong provider/model, chat-grant isolation and mid-operation revocation
all send zero requests; an authorized operation sends a recipient-bound request. Full renderer
suite **9,110 passed / 1 failed / 25 skipped**; `tsc` 0; changed-file ESLint 0 errors. The one
failure is the pre-existing form-feed in the untracked
`2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md`, not P1-02.

**Residual.** `lib/autonomousAgent/planningLayer.ts` (background loop cloud planning) and
`lib/jarvis/engine.ts` (cloud workers) still transmit without a content/recipient-bound grant;
non-chat explicit vision import surfaces keep the documented user-action default. Native request
counts and live provider quality were not verified. Evidence:
[`acceptance-evidence/2026-11-04-p1-02-cloud-egress/REPORT.md`](acceptance-evidence/2026-11-04-p1-02-cloud-egress/REPORT.md).

## 45. P1-02a - background cloud authority and native egress acceptance (uncommitted, 2026-11-04)

**Status:** the two P1-02 background residuals are closed in the development tree; native feature-
consent and JARVIS acceptance recorded separately. Installed release remains v3.79.38-rc.1.

**Autonomous loop planning.** `generatePlan` gained an optional cloud authorization param. The
production loop passes none, so `useCloud` is false and `planViaLocal` runs; an `appLog` line says
"Cloud planning skipped — no live background cloud authorization; using the local model". A caller
that genuinely holds a live grant may pass it; `planViaCloud` then uses `featureCloudService`, which
re-checks the grant and pins the recipient list. `backgroundCloudPlanningAllowed` requires a project,
at least one recipient and a live grant. **A background timer cannot mint a grant.** A loop
configured for `autonomousAgentEngine='cloud'` is therefore intentionally local until a
background-cloud policy is designed.

**JARVIS.** `JarvisEngine.start` acquires an interactive per-run feature grant
(`feature:jarvis_workflow:<runKey>`) BEFORE the run is created; a refusal starts nothing and sends
nothing. The grant lives in a private in-memory `runAuthorizations` map, never on the serialized
`JarvisRun`. `cloudForRun` resolves the provider through `featureCloudService`, so every worker and
the synthesis re-check the grant and are recipient-constrained. `resume` refuses a cloud run without
a live grant (a restart loses the map), and does not let the "reauthorize" click clear the flag
without one. Headless callers (`surface` omitted or `headless`) fail closed. JARVIS deliberately
does NOT reuse the chat turn's grant: a chat payload grant does not cover the worker prompt set.

**Coverage.** `p1CloudEgressCoverage.test.ts` now classifies both files as `feature-gate`; the only
remaining named residual is non-chat `visionInput.ts`. Guard:
`p1CloudBackgroundAuthority.test.ts` (9 cases: no grant → local; revoked grant → local; live grant →
cloud; headless JARVIS start refused before any request; per-dispatch refusal; revocation stops the
next dispatch; restart/resume sends nothing; an allowed gate returns the constrained service).

**Native.** `one-atlas-feature-consent-acceptance.mjs` drives the real WebView2 app against a
localhost fixture: risk-narrative denial/approval, request-only prompt, chat-grant isolation,
restart, Explicit Local, provider failure, JARVIS prompt denial/approval, and no register write.
Photo cloud vision and artifact repair are not natively drivable with that fixture (fixed host /
malformed structure) and remain unit evidence. See
[`acceptance-evidence/2026-11-04-p1-02a-background-egress/REPORT.md`](acceptance-evidence/2026-11-04-p1-02a-background-egress/REPORT.md).

## 46. P1-02 final closure - non-chat vision egress (2026-11-04)

`lib/visionInput.ts` no longer defaults to cloud permission. `describeImagesForChat` is OPT-IN:
cloud image description requires `allowCloud === true`, a NON-EMPTY `allowedRecipients` list and
the recipient-constrained `cloudService` a live grant produced. Otherwise the image is read with
local `qwen3-vl`; `getCloudService()` remains only as the `isConfigured` identity read in
`cloudNativeVisionAvailable()`.

- Chat vision passes the `cloudConsent` grant through `featureCloudService` (per-dispatch
  re-check, pinned recipients).
- `EmailImportDialog` obtains its own interactive `vision_import` grant bound to the selected
  project and the screenshot set; denial or no grant is a local read, and the separate
  `email_import` analysis request keeps its own gate. The modal no longer closes when the global
  consent prompt is clicked (`onInteractOutside` prevented).
- `p1CloudEgressCoverage.test.ts` has NO residual; `lib/visionInput.ts` is
  `constrained-authorization`.

Native on binary `5C748474...1A1E`: vision import 25/25, artifact repair 10/10, photo vision
11/11, feature consent 33/33, consent modes 45/45, indicator 39/39. Full renderer suite 9,132
passed / 25 skipped / 1 failed (the known unrelated U+000C in
`docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md`). tsc 0, changed-file
ESLint 0 errors.

Independent review found two Rust-side egress paths outside the renderer gate, both now
fail-closed: (1) `ingest_worker.rs` cloud vision is `INGEST_CLOUD_VISION_AUTHORIZED = false`
(a background worker has no consent channel, so image/PDF bytes stay local); (2) the
Telegram / Notebook API chat turn, including every follow-up, is local-only again on the same
`inference_backend` backend, and the unused cloud routing helper `call_ai_chat` was removed.

Verdict: `P1-02 CLOUD EGRESS CONSENT CLOSED` for the audited application scope. Evidence:
`docs/acceptance-evidence/2026-11-04-p1-02-vision-import/REPORT.md`.

## 47. ONE ATLAS logo replacement (2026-11-04, development tree)

The owner-approved ONE ATLAS logo replaces the previous application branding at every active
Windows/UI point. This is an asset and branding change only: routing, cloud consent, Telegram,
SQLite, JARVIS, Missions, lifecycle, data paths, security boundaries and version numbers are
unchanged. Installed production remains **v3.79.38-rc.1**; no installer was built or installed.

- **Approved source (preserved):** `src-tauri/icons/source/one-atlas-logo-master.png`. The
  transparent derivatives are `one-atlas-logo.png`, `one-atlas-emblem.png` and
  `one-atlas-icon-square.png`. The artwork is never regenerated or substituted.
- **Windows executable:** `icons/icon.ico` is a real 7-frame ICO (16/24/32/48/64/128/256, RGBA
  PNG); the built EXE's `RT_ICON` resources were parsed and match it byte-for-byte. The title bar,
  taskbar button and frontend header were captured from the running isolated build.
- **Build correctness:** `src-tauri/build.rs` declares `icons/`, `icons/icon.ico` and
  `icons/source` as Cargo inputs. Without that, replacing the ICO left the previous logo embedded
  in the EXE because the build script did not rerun.
- **Installer/shortcuts:** the future NSIS installer is explicitly configured with
  `bundle.windows.nsis.installerIcon = "icons/icon.ico"`; desktop and Start Menu shortcuts take
  their icon from the installed EXE. The installer itself is **NOT YET TESTED**.
- **System tray:** the application has no tray icon and no tray feature. Nothing was added;
  tray branding is **NOT APPLICABLE**.
- **UI:** the Atlas header shows the emblem at every supported width (the nav rail scrolls at the
  1024 px minimum); the loading splash shows the emblem with the product identity. `ReminderManager`
  now references the real `/icon.ico` instead of the non-existent `/icons/icon.ico`.

Record and acceptance evidence: [`ONE_ATLAS_BRANDING.md`](ONE_ATLAS_BRANDING.md) and
[`acceptance-evidence/2026-11-04-one-atlas-logo-replacement/`](acceptance-evidence/2026-11-04-one-atlas-logo-replacement/).

---

## 39. P1-03 — Mission and Watch commitment truthfulness (native-accepted, committed locally 2026-11-05)

**Status: NATIVE-ACCEPTED and CLOSED. Committed locally; NOT installed, NOT pushed, NOT tagged.
Installed production v3.79.38-rc.1 is unchanged and was not launched or modified.** Native WebView2
acceptance ran on an unbundled changed-source build (SHA-256
`A492A944C3240B1E56C6110F9193AE093200611C74B2A904F0F951F4BF94E1D0`, 28,490,091 bytes) against an
isolated data root and a deterministic localhost provider: **81/81 checks**. Evidence:
[`acceptance-evidence/2026-11-04-p1-03-commitment-truthfulness/REPORT.md`](acceptance-evidence/2026-11-04-p1-03-commitment-truthfulness/REPORT.md)
and
[`acceptance-evidence/2026-11-04-p1-03-native/REPORT.md`](acceptance-evidence/2026-11-04-p1-03-native/REPORT.md).

A `scheduled_intents` row is a RECORD OF INTENT. It is not proof that anything evaluates it.
`autonomousAgentEnabled` is OFF by default, Missions run only from the loop's sweep / target events,
and event Watches run only while the semantic event subscription is registered. Time reminders are
the exception: `commitmentRuntime` evaluates them on the app heartbeat independently of proactive
monitoring (M1).

### ONE projection

`src/renderer/lib/autonomousAgent/commitmentStatus.ts`:

- `readCommitmentRuntimeSnapshot()` reads `autonomousAgentEnabled`, the loop state, the pause reason,
  `isEventTriggersRunning()` and `isCommitmentRuntimeRunning()`.
- `deriveCommitmentTruth(row, runtime)` returns `monitoring` only when that row's evaluator is live;
  otherwise `saved` with a reason. Terminal/paused rows keep their own labels.
- `describeCommitmentDormancy()` produces the truthful confirmation fragment.

**Consumers:** `create_mission`, `watch_for_event`, `schedule_reminder`, `list_reminders`,
`commitmentsDisplay` / the Atlas Commitments panel, `assistant/stateEvidence` + the verified-state
prompt rule, `MorningBriefingCard`, `projectIntelligence/briefing`, `projectPulse` evidence, and the
RFI/Deliverable register badge + creation toasts and the onboarding hand-over.

### State contract

| Persisted | Runtime | User-facing |
|---|---|---|
| Mission/Watch pending | monitoring OFF or loop stopped | **Saved — monitoring off**; no evaluation/notification |
| Mission pending | loop running | **Monitoring**; sweep + target events |
| Watch pending | event triggers registered | **Watching**; fires on the event |
| Time reminder pending | commitment runtime running | **Scheduled**; fires while the app is open |
| Persisted paused | — | **Paused** |
| Cancelled/expired/fired/completed/blocked | — | terminal label |
| Manual pause | event triggers stopped | **Saved** (not armed) |
| Automatic pause | event triggers remain registered | Watches **Watching**; Missions **Saved** (sweep paused) |
| Frozen/Closed project | Mission deferral | **Saved — project parked** (creation through the onboarding IPC path is not lifecycle-gated — N-01, recorded) |
| Unrecognised lifecycle value | never manageable | **Saved — project state unknown** |
| Project read failure | unknown authority | **Saved — project state unknown** (fail-closed) |

The old unconditional strings — `"Mission created — I'll keep on …"` and
`"Watching … I'll let you know …"` — are now emitted only when the projection is actually live.
A dormant creation says it is saved and that no notification/action will run until monitoring is
enabled and running.

**Native corrections after the first changed-source run:** the onboarding "Monitor selected" outcome
now requires the loop live **and** the project manageable (a Frozen project previously said "Atlas is
now monitoring 1 new item(s)"); an unrecognised lifecycle reports the real "state unknown" distinction
rather than "parked"; the verified-state compact LEAD line carries the activation so a
context-budget trim cannot drop the status; duplicate Mission/Watch requests say the responsibility
**is already saved** (never "Already monitoring/watching"); and the onboarding card's existing-item
group/chip reads **Already saved** / **Saved — resolution**, not "Already monitoring".

### Unchanged

No scheduler, agent, executor, approval path, cloud egress, register-write authority or schema
migration. No autonomous execution was enabled to make a test pass.

### Limitations

**Native WebView2 acceptance PASSED** (81/81) on the unbundled changed-source build, with an isolated
synthetic database and a deterministic localhost provider — live model quality is NOT verified.
Event occurrences while the app is closed are not replayed; a due time reminder recovers on next
launch. An automatic pause keeps event Watches armed by design (proved natively: a watched task
completed during the automatic pause fired). The auto→manual pause upgrade has no supported UI
control (the Dashboard offers Resume while paused) and remains unit/integration-verified.

**N-01 observation (pre-existing, not changed here):** `startRfiResolutionMonitoring` /
`startDeliverableIssuanceMonitoring` persist through `ipc.scheduledIntent.create`, bypassing the
renderer lifecycle gate, so a Mission row can be stored on a Frozen project; the evaluator defers it
and every P1-03 surface says Saved. `project_create` also stores a raw `lifecycle` value. Both are
lifecycle-authority issues for N-01.

---

## N-01 — project lifecycle write authority at the persistence boundary (2026-11-05, uncommitted, native-accepted)

The audit's N-01 finding and the P1-03 reproduction were the same authority gap seen from two
ends: a Mission could be persisted on a project Atlas may not manage, and a legitimate project
update was refused for the wrong reason or not at all.

### Policy (canonical)

- **Active** is manageable. **Frozen** and **Closed** are fully READABLE but not managed.
  An **unrecognised** lifecycle value is `unknown` and fails closed for protected writes.
  A finished project STATUS (`archived`, `completed`, `cancelled`) is also not manageable.
- **Missing/empty lifecycle = Active** (schema v38 and `parseProjectLifecycle`), not a guess.
- **Reminders/routines are still allowed** on a parked project: a commitment the user asked Atlas
  to keep is not project management. A **Mission** or an **event Watch** is.
- **Global/non-project intents** have no lifecycle to consult and are unaffected.
- The governing lifecycle is the **VERIFIED TARGET project**. A frozen project on screen does not
  deny a different, explicitly named ACTIVE project; a model-supplied id with no user-named target
  is still refused.

### Boundaries

| Boundary | File | Enforcement |
|---|---|---|
| RFI monitoring door | `lib/autonomousAgent/rfiResolution.ts` | `blockMutationForProjectId` before `scheduledIntent.create`; row project must match |
| Deliverable monitoring door | `lib/autonomousAgent/deliverableIssuance.ts` | same |
| Native persistence | `src-tauri/src/commands/operator.rs::scheduled_intent_create` | `enforce_commitment_project_authority` before the INSERT; mission/event only |
| Project creation | `src-tauri/src/commands/entities.rs::project_create` | canonical lifecycle only; missing/empty = active; invalid refused |
| Tool-executor register/container writes | `lib/toolExecutor.ts` | existing lifecycle gate + handler re-check on the resolved project |
| Chat authority | `lib/atlasRuntime/chatAuthority.ts` + `mutationAuthority.ts` | bounded UPDATE `project` grant; container target checked for both origins |
| Deferred execution | `lib/autonomousAgent/intentRunner.ts` | Missions deferred on parked projects (existing); proposal apply revalidates |

### Evidence

Unit: `n01LifecycleWriteAuthority.test.ts`, `rfiResolution`/`deliverableIssuance`/
`monitoringCandidates` N-01 cases; Rust: `n01_project_create_lifecycle_tests` and
`n01_commitment_project_authority_tests`; native: `.e2e-tauri/n01-lifecycle-authority.mjs` on the
unbundled changed-source build against an isolated data root (see
`docs/acceptance-evidence/2026-11-05-n01-lifecycle-write-authority/`).

### Limits

- An unrecognised stored lifecycle is preserved (no automatic production rewrite); it fails closed
  until corrected through the supported transition.
- Plain reminders/routines intentionally remain available on parked projects.
- The native harness uses a deterministic fixture model; live model quality is not claimed.
- A direct out-of-band database edit can still write any value; the app never trusts it for
  protected writes.
### Second-context review — the check and the INSERT are now atomic (2026-11-05)

A real time-of-check/time-of-use gap was found in the first correction and CLOSED. The project read
and the Mission INSERT were separate mutex acquisitions, so a concurrent `project_lifecycle_set`
committing `frozen` between them persisted the row anyway. `scheduled_intent_create` now runs
`enforce_commitment_project_authority` and the INSERT inside ONE `database::with_transaction`
(`BEGIN IMMEDIATE`), holding the write lock across the read; the guard is
`commands::operator::n01_commitment_toctou_tests` (deterministic second-connection race, proved to
fail against the pre-fix shape). Native register writes still rely on the renderer gate — unchanged
architecture, and the reason this defect was an app-door bypass rather than a native-command bypass.
Gates: Rust 754/0/11 ignored; native N-01 33/33, lifecycle UI all pass, P1-03 83/83; full renderer
9,193 passed / 2 failed / 25 skipped (the known U+000C doc plus one load-sensitive assertion).
Second-context builder review, not independent certification.
---

## P1-04 - release provenance, version integrity and baseline readiness (2026-11-05, committed locally)

**Status: builder-verified. Not installed, not packaged, not pushed. Production
remains v3.79.38-rc.1.**

- **One version identity, five owners.** `package.json`, `src-tauri/Cargo.toml`
  and `src-tauri/tauri.conf.json` are declared; `package-lock.json` (root and
  `packages[""]`) and `src-tauri/Cargo.lock` are derived. The development
  version is **3.79.39-rc.1**. `scripts/version-consistency.cjs` refuses a
  mismatch and runs from `npm run version:check`, `build.ps1` before
  compilation, and `versionConsistency.test.ts`.
- **Source-to-artifact contract.** `scripts/release-provenance.mjs record|verify`
  records branch/HEAD/tree, `worktreeClean` and `buildInputsClean` separately,
  dirty paths, toolchain, target, build command, artifact bytes/SHA-256,
  embedded FileVersion/ProductVersion, an icon pixel check, schema version and
  acceptance evidence. No byte-for-byte reproducibility is claimed, and a dirty
  build input is never presented as a clean commit-derived artifact.
- **Unbundled baseline** from committed HEAD `1851469` / tree `e448244`:
  28,498,954 bytes, SHA-256
  `BA2A33675CF8475FF49DF8D94B568007DBD31232422B09046166292A542C1213`,
  FileVersion/ProductVersion `3.79.39-rc.1`, schema 44, icon matched. No NSIS
  installer exists.
- **Historical provenance is not retroactively proven.** The installed rc.1's
  best-supported source is `6bc537d` / tree `5d5c57b`; the archive's `98c9958` /
  `ba155c6` declares `3.79.37` and cannot be the source of the installed
  binary.
- Contract: `docs/RELEASE_PROVENANCE_CONTRACT.md`. Evidence:
  `docs/acceptance-evidence/2026-11-05-p1-04-release-provenance/`.

---

## 48. Document deletion & RAG lifecycle integrity (2026-11-05, uncommitted, native-accepted)

Confirmed the full-system audit's **P2-19 / A2-F7** in source and in the built app, and closed
it. A Notebook document owns an `assets` row (PDF/image) with `asset_text`, `asset_vision`,
`chunks`, `chunk_embeddings`, `chunk_questions`, `question_embeddings`, `ingest_jobs` and
`doc_notes`; it also owns `document_embeddings` keyed by the **document** id, `ref_trees`, an
app-owned image copy and a generated library file. `knowledgebase_delete_document` deleted only
the `knowledge_base_documents` row, and `knowledgebase_delete` relied on the document cascade;
the renderer kept the document in its live `vectorStore` / `indexed_documents`, and the image
inventory still listed the orphaned asset.

**Correction.** `commands/knowledge.rs::purge_one_document_in` is the ONE purge: one
`with_transaction` removes the document, its own `document_embeddings` and `ref_trees`, and —
only when no other document references the asset — the `assets` row and its FK cascade. Files
are removed after commit and only when app-owned (`source_assets/<assetId>/`, an unreferenced
`library/<kbId>/` file); an external original and an `artifact_publications`-referenced file are
never touched. A shared asset survives. Both retrieval result paths revalidate the owning
document at the end. `vision_reanalysis_candidates`/`vision_reanalyze` fail closed on an asset
with no document. `lib/documentDeletion.ts` is the one UI path and also clears the live
`vectorStore`; `delete_notebook` and `undo_last` do the same. A zero-row delete is not success,
and `fileCleanupErrors` is surfaced.

**Native evidence (79/79, unbundled changed-source binary 28,555,700 bytes, SHA-256
`C895C60C…D45AB9`):** PDF/DOCX/XLSX/MD/PNG + Project B uploads; real Sources-panel deletion of
PDF/DOCX/XLSX/PNG; 0 document/asset/chunk/embedding/job/index/ref-tree rows; managed PNG copy
removed, external original and uploaded original retained; retained MD and Project B still
answer; no retrieval or citation after deletion; no resurrection after a process restart; no
cloud generation during deletion; proactive monitoring off; production root byte-identical.
Whole-Notebook deletion through the real UI, a shared asset across two documents, invalid
deletes returning `removed: 0`, and a legacy-style orphan asset refused as a source are also
native. `lifecycle-ui.mjs` still passes on the same binary.

**Retained deliberately:** external originals, `artifact_publications`, conversation history,
approved tasks/RFIs/decisions, confirmed project memory, generated digests (which become
`superseded`), and backups taken before the deletion. A restore may intentionally bring a source
back; the vector tables are excluded from the backup, so no stale semantic index is restored.
Pre-fix orphans are unreachable but not destroyed by a migration (a blanket sweep cannot tell
them from an intentionally retained asset). No per-project document delete exists; ownership is
the Notebook, and project unlink is link-only.

Canonical contract: `docs/DOCUMENT_LIFECYCLE_AND_DELETION.md`. Evidence:
`docs/acceptance-evidence/2026-11-05-document-deletion-lifecycle/`.

---

## 2026-11-05 — production upgraded to 3.79.39-rc.1

The owner authorised the local production upgrade after the document-deletion / RAG lifecycle
increment was closed. The installed application is now **3.79.39-rc.1** (previous
**3.79.38-rc.1**). The earlier "installed production remains 3.79.38-rc.1" statements in this file
describe their own dates and are preserved as history.

- Installer: `release-archive/v3.79.39-rc.1/Gunnars Notebook_3.79.39-rc.1_x64-setup.exe`
  (9,899,042 bytes, SHA-256 `5B5C3C18…DEAFD7`, unsigned).
- Payload: 28,555,700 bytes, SHA-256 `6960FE8B…D2DB2`; the installed exe differs by the
  documented 3-byte NSIS `NSS` marker (`9DA1D3F3…DF1814`).
- Source: HEAD `bf16752`, tree `173fb6f`, build inputs clean.
- Data preserved: SQLite schema 44, integrity ok, 0 FK violations, 81 tables, identical business
  row counts; provider/settings unchanged (`openrouter` / `deepseek` / `deepseek-flash`).
- Full verified backup: `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.39-rc.1-20261105-172824`.
- Evidence: `docs/acceptance-evidence/2026-11-05-one-atlas-3.79.39-rc.1-production-upgrade/`.
  A separate Windows profile was not available, so installer file placement was exercised on the
  authorised machine after the verified backup, not in a disposable profile.

---

## 2026-11-05 - backup/restore recovery drill and post-upgrade integrity audit (uncommitted)

Builder verification, not independent certification. The installed application remains
**3.79.39-rc.1**; no installer, installation, push or production data change was performed. The
canonical contract is [`BACKUP_RESTORE_RECOVERY.md`](BACKUP_RESTORE_RECOVERY.md); evidence is under
`docs/acceptance-evidence/2026-11-05-backup-restore-recovery/`.

### Baseline (verified, not assumed)

- Branch `feat/atlas-b2-project-intelligence`, HEAD
  `546af2120273ce7c85c187d94cffbbe7407fad2f`; declared and installed version `3.79.39-rc.1`.
- Installed exe `9DA1D3F3...DF1814` (documented 3-byte NSIS marker), schema 44.
- Production database 57,737,216 bytes, SHA-256
  `6633671ABF4EA87704877D1895866115E4BA52ADF2A40EF32B7DB1440B2848CA` at the audit.
- Production data root: 1,815 files / 966,283,307 bytes, byte-identical before and after every
  native run.
- The pre-upgrade backup `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.39-rc.1-20261105-172824`
  was read only and never overwritten (its DB copy remains `BE432DF4...A05F`).
- Release manifest: all six version owners agree on 3.79.39-rc.1 and BUILD_METADATA's installed-exe
  hash matches the installed file. `release-archive/v3.79.39-rc.1/PROVENANCE.json` contradicts
  itself - `build.bundle: "none"`, `packaged: false` and "NSIS installer not built by this record",
  alongside an `installer` block for the 9,899,042-byte NSIS - and has an empty
  `acceptanceEvidence` list. Recorded, not edited; the archive is evidence.

### Read-only integrity

Consistent snapshot through the SQLite backup API (not a raw copy): `integrity_check = ok`,
`quick_check = ok`, 0 foreign-key violations, `journal_mode = wal`, schema 44.

**Table inventory reconciliation (81 vs 82).** No table was added, removed or lost. The database
contains **81 user tables** plus **`sqlite_sequence`**, SQLite's internal AUTOINCREMENT bookkeeping
table. The current snapshot and the pre-upgrade backup have exactly the same table list; the
"82" figure counted `sqlite_sequence`. Of the 81, **76 are dumped** and **5 are excluded**:
`document_embeddings`, `chunk_embeddings`, `question_embeddings` (derived vectors),
`model_health_cache`, `available_models` (transient caches). The backup header records
`tableCount: 76`, `rowCount: 8467`, schema 44.

**`ai_model_performance` +1.** Verified as health-check telemetry, not a user action and not a
cloud request: the row at 2026-11-05 17:44:04 is `qwen3.5:4b` on `llamacpp`, request type `chat`,
6,892 ms, success, 0 tokens - the header's LOCAL model health probe after llama-server started.
The upgrade report's wording described it as a cloud health check; that is corrected here. No
cloud row exists for that launch. Comparing the pre-upgrade backup copy (`BE432DF4...A05F`) with
the live snapshot (`6633671A...2848CA`) shows this is the ONLY table-count difference in the whole
database (4,331 -> 4,332); every business register is count-identical, `settings` has no changed
value, both are schema 44, and the table inventories match exactly.

Business counts at the audit: 2 projects, 6 notebooks, 124 documents, 110 assets, 100 tasks,
36 RFIs, 12 change orders, 15 risks, 4 transmittals, 137 communications, 8 meeting minutes,
5 entity links, 7 open loops, 4,332 performance rows.

### Isolated restore drill (production functions)

- Current data: `collect()` -> `write_backup_file()` -> read back -> `restore_with_foreign_keys()`
  -> `import_files()` into a fresh migrated database under a disposable root.
  8,467 rows inserted, 0 rejected, 0 dangling, FK on, integrity ok; 378 managed files /
  164,397,114 bytes restored and **manifest-verified**; every carried table's restored count equals
  the file's own header; all three embedding tables 0.
- Historical app backup `gunnars-auto-20261102-092348`: 8,464 rows, same counts, 0 rejected,
  FK on, integrity ok; the backup predates the manifest, so completeness is reported **not
  verified** (legacy), never as verified.
- The restore never targets the production root; the drill refuses it by string match and the
  native launcher refuses it independently.

### Native restored-data acceptance

`.e2e-tauri/backup-restore-recovery.mjs` on the changed-source unbundled build (28,604,643 bytes,
SHA-256 `D15A35D4D6F00D1F3EDD19F30ADD25B08D2A619DC2754155C27C0E094E49380E`), isolated root and
localhost provider: **48/48**. Startup on the restored root, schema 44, integrity, 0 FK violations,
2 projects, 6 notebooks, 124 documents, all register counts, a restored document readable and
rendered in the Sources panel, retrieval returning retained evidence with an honest keyword label,
Atlas executing `search_knowledge_base` against the restored data, consent denial sending nothing,
explicit Local sending no cloud request, restart preserving the restored state and inheriting no
consent, no duplicate documents, and the production DB/root byte-identical.

`.e2e-tauri/restore-deletion-semantics.mjs` on a copy of a restored root: **29/29**. Deletion
through the real Sources panel removed the document, asset, chunks, asset text, ingest jobs,
renderer index, ref tree and every orphan chunk embedding; a sibling document in the same notebook
and a document in the other project remained searchable; the deletion survived a restart; a
fresh restore of the backup afterwards **intentionally** brought the document back with **0
vectors** (`document_embeddings` and `chunk_embeddings` 0).

### Corrections made in this increment

1. **A restore failure could leave the shared connection with `foreign_keys = OFF`.** The command
   set the pragma, then began a transaction inline and re-enabled it only after a successful
   COMMIT; a failed BEGIN or COMMIT returned early with enforcement off for the rest of the
   session. Now `backup::restore_with_foreign_keys` owns the order (OFF -> BEGIN -> restore ->
   COMMIT/ROLLBACK -> ON), holds a Drop guard that ROLLBACKs first (the pragma is a no-op inside a
   transaction), reads the value back and fails loudly if it cannot be restored. Reproduced with a
   second writer holding the lock; the regression test fails against the old sequence, which is
   also asserted as the defect.
2. **`deepseek_api_key` was missing from `SECRET_COLUMNS`**, so a restored install whose DeepSeek
   key no longer decrypts reported nothing to re-enter for the provider this installation uses.
3. **A keyword fallback was described as semantic search.** `SemanticSearchResult` now carries
   `matchType`; `knowledgebase_query` derives `usedSemanticSearch`, the per-hit `source` and the
   info line from the actual hits. A restored backup excludes vectors, so this is the normal
   post-recovery state.
4. **A companion folder missing a managed file restored as a clean success.** `export_files` now
   writes `files-manifest.json` (relative path, bytes, SHA-256, complete flag) and `import_files`
   verifies it against the SOURCE before copying; missing, altered or path-escaping entries are
   reported, the copy is skipped and `partial` is set. A corrupt companion cannot overwrite a good
   live file. Older backups without a manifest restore as "not verified".
5. **`INSERT OR IGNORE` could not distinguish a constraint rejection from an existing row.** SQLite's
   IGNORE conflict resolution swallows NOT NULL / CHECK / UNIQUE violations and reports zero
   changes. Records are now inserted only after their primary key is proven absent; a constraint
   violation is a reported failure. A row without a primary key and a malformed table/row shape are
   also reported.
6. **Ignored columns, unknown shapes and schema mismatches were not surfaced.** The result now
   carries `ignoredColumns`, `backupSchemaVersion`, `currentSchemaVersion` and `schemaMismatch`;
   the durable Settings panel shows them and only claims a clean restore when every outcome is
   clean.
7. **Scheduled backup ignored managed-file copy errors and pruned anyway.** It now uses the ONE
   writer, records the error, returns a failure and skips pruning; the manifest records the
   incompleteness too.
8. **`ragService` still labelled keyword hits `backend-semantic`** in the `[Source: ...]` line given
   to the model. `mapBackendSemanticResult` uses `match_type`; guard `ragRetrievalHonesty.test.ts`.
9. **The harnesses could reach real services.** The restored copies are neutralised before boot
   (provider keys emptied, Telegram credentials removed, autonomy off, backup off), the in-memory
   provider override is active, and both harnesses assert the production DB and BOTH production
   roots are unchanged plus that only local/fixture providers recorded requests.
10. The restore result now reports `partial`, `foreignKeyViolations`, `fileManifestVerified`,
    `fileManifestEntries`, `fileManifestFailures`, `ignoredColumns` and the schema versions; the
    Settings UI shows dangling references, credentials, ignored columns, schema mismatch and an
    unverified (legacy) file manifest as their own outcomes.

### Gates for this audit

Full Rust **781 passed / 0 failed / 12 ignored** (66 `export_bindings` filtered); full renderer
**9,225 passed / 1 failed / 25 skipped** (the tracked historical U+000C Markdown fixture); focused
18-file recovery batch **228/228**; `tsc` 0; changed-file ESLint 0 errors; `version:check` OK;
`lint:ps1` 19 clean; native launch guard 16/16; native recovery 48/48; native deletion 29/29;
installed-binary restored-data smoke 11/11.


### Findings and limitations recorded, not changed

- External original files are not in the backup; the machine-bound encryption salt is not
  portable; there is no automatic vector rebuild or reindex entry point.
- `search_knowledge_base` is not in `EVIDENCE_READS`, so a search turn returns the tool's evidence
  block instead of a synthesised prose answer. It is honest and grounded, but not a synthesis;
  adding it is a one-line product change for a later increment.
- 8 of 47 image assets have no `source_assets` managed copy (legacy external-path rows); on this
  machine they still resolve through the stored path, on another machine they would be unavailable
  rather than invented.
- A read-only destination file can make a managed-file overwrite fail; the failure is reported and
  the database is intact (observed while re-running the drill into a reused directory and avoided
  by starting from a clean disposable root).

### Installed status

Production is **3.79.39-rc.1**. The source corrections above are **uncommitted, unbundled and not
installed**; no installer was built and no deployment occurred.

---

## 2026-11-05 — ONE ATLAS new-project workflow: integration defects and native acceptance (committed locally 2026-11-06)

The recovery increment was committed locally first (`b270aba`, tree `fbf1e468`) so the
integration changes below are a separate review layer. The owner's priority is a working
**new-project** path, so the pass created a project from Atlas, imported synthetic
documents, retrieved grounded requirements, created tasks/risk/decision/profile/report,
proved isolation, created a Watch + Mission with monitoring OFF, restarted the process
and recovered everything. Native result: **62/62** assertions on the review-corrected
binary SHA-256 `0BC92897…AF1C`; report
`docs/acceptance-evidence/2026-11-05-one-atlas-new-project-workflow/`.

**Eight integration defects were reproduced and fixed** (details in
[`ONE_ATLAS_CAPABILITY_MATRIX.md`](ONE_ATLAS_CAPABILITY_MATRIX.md) and
[`ONE_ATLAS_NEW_PROJECT_WORKFLOW_ACCEPTANCE.md`](ONE_ATLAS_NEW_PROJECT_WORKFLOW_ACCEPTANCE.md)):

- `create_project` had no chat grant (project was UPDATE-only and absent from
  `CHAT_SINGLE_RECORD_TOOLS`), so a realistic multi-part request could never create the
  project. A bounded project CREATE grant now requires the project noun to be the OBJECT
  of a create verb, one per turn.
- `create_document` derived the `document` family/group, which no resolver claims; a
  document-producing turn could not file its report. It now shares the artifact family and
  the single document-write grant.
- "Register the risk … mitigation: complete …" granted nothing because the whole-message
  `writeKind` became `unknown`. A clause's own leading verb now decides its family.
- "Record the decision …" granted nothing. Decision nouns join the note register and
  `record` is a create verb.
- A Watch on `RFI-001` granted nothing: preflight stores `RFI-1` and the grant compared a
  raw substring. References are compared through `normalizeRef`.
- One matching PDF suppressed every Markdown source in a mixed notebook. Text documents
  (their asset has no chunks) are now always keyword-searched; the label names both
  methods.
- Long-document evidence was the opening 200 characters; it is now a match-centred,
  character-safe 600-character excerpt.
- `search_knowledge_base` said "semantic chunk search" while returning keyword text hits.

**Still not implemented / not claimed:** batch task creation from one sentence (grants are
single-use per family; the tested plan used three turns), semantic indexing of text
documents, a first-class decision register (decisions are notes), Atlas file upload,
attaching an existing notebook from Atlas, and native formal publication (approval-gated;
not exercised). `search_knowledge_base` remains outside `EVIDENCE_READS`, so its turn
returns the tool evidence block rather than a synthesis — honest and grounded, and the
reason the native assertion checks the tool result rather than model prose.

The fake model proves the application contract, never model quality. The source changes
are committed locally; no installer, installation, push or production-data write occurred.

### Independent review corrections (2026-11-06)

The integration layer was reviewed against adversarial user input before closeout. Four
authority defects were reproduced, corrected and re-tested; the native workflow was re-run
**62/62** on the corrected binary (`0BC92897…AF1C`).

- **The project-create guard over-granted.** Its allow-list of nouns after the project word
  missed every compound it was not written for: `Create a summary of project X`,
  `Create a plan based on project X`, `Búðu til samantekt um verkefni X` and
  `Create a project status report` all authorised `create_project`. The rule is structural
  now: no preposition/particle between the create verb and the project noun, and the noun
  must be followed by the end of the clause or an explicit name cue (`called`/`named`/
  `heitir`/`sem heitir`/comma/quoted name).
- **`register`/`record` as bare create verbs over-granted on read questions.**
  `What does the risk register say?`, `Review the risk register`,
  `Summarise the risk register` and `List the risks in the register` issued a `create_risk`
  grant. The verb must govern a register noun (`register the risk`, `record the decision`).
- **A question lost its terminator at clause level**, so `Did you create the task?` /
  `Did you register the risk?` authorised the create. The clause's source `?` is re-attached
  for the question verdict; `Can you create a task?` remains a request.
- **`create_document` ignored project lifecycle.** It was the only artifact write without a
  lifecycle check, so a Frozen/Closed project could receive a generated document. It now
  checks the ONE lifecycle policy on the project in scope and requires positive proof that
  the notebook is that project's library.

Guards: `projectCreationAuthorityAdversarial.test.ts` (51 cases),
`fileWriteContainment.test.ts` 17b/17c, `workdayTaskCreateAuthority.test.ts`. Focused
renderer **1,363 passed / 1 skipped** (59 files); Rust `commands::knowledge::tests`
**22 passed / 1 ignored**; `tsc` 0; changed-file ESLint 0 errors.

## 2026-11-06 — bounded batch task planning (development tree, uncommitted)

A single explicit multi-task request now becomes ONE bounded, atomic batch instead of one chat turn
per task. The single-use grant system is unchanged; a new `batch` cardinality authorises exactly
one capped `create_tasks` call, or one reviewed task-plan set through `apply_workflow_proposals`.

- **Direct**: the user names the tasks (numbered/bulleted list, or ≥2 title-shaped quoted spans
  with a multi-task cue). `maxItems` is the concrete item count (≤25); every title/owner/date must
  be in the user's message; dates must be real calendar days; priority/status must be vocabulary;
  ambiguous owners and in-batch duplicates are blocked per item. A model that sends more items, or
  follows a quoted injection, is refused WHOLE. `create_task` is not granted on a batch turn.
- **Plan**: "prepare a project task plan" routes to `propose_canonical_records` (register task) and
  writes nothing. The plan renders title/project/owner/due/priority/evidence plus ⚠ flags. "Create
  them" mints a batch grant bound to the app-resolved set + item ids; the payloads come from app
  state, never from the confirming model turn. Dismiss/clear creates zero; a replay returns the
  rows already created.
- **Persistence**: Rust `task_create_batch` runs one `BEGIN IMMEDIATE` transaction (project exists,
  Active/not finished, strict dates, then all inserts). A content-stable `batchId` in task metadata
  makes retry/restart idempotent. Replay is hardened at the boundary: LIKE metacharacters in the id
  are escaped, a reused id whose titles do not match the batch is refused, and returned rows are
  ordered by the batch's own index so a drag-reorder cannot mis-map an approved item. One op-log
  row + delete-undo per created task.
- **Partial success contract**: task items are independent. The request is validated first; the
  native transaction is atomic over the ACCEPTED subset; blocked/ambiguous items are named and
  never silently dropped; an existing row is skipped, never duplicated; counts come from the
  database. Zero created means `notApplied` and "Nothing was changed.".
- **The approval turn is durable**: `resume`/`clear`/`dismiss`/`revise`/`show`/`apply` persist the
  user turn and the verified answer through the same `updateContext`/`appendTurnEntries` path as a
  model turn. "Create them." plus "Created N tasks." therefore survive a reload/restart once, and a
  replay creates zero tasks while recording its own truthful answer.
- **Unchanged boundaries**: cloud consent and project egress scope, lifecycle gate, cross-project
  isolation, high-impact approvals, the unattended-loop whitelist (no batch tool) and destructive
  approvals.
- **Evidence**: native `.e2e-tauri/one-atlas-batch-task-planning.mjs` **76/76** on unbundled binary
  SHA-256 `C4FC0635…478C6` (durable approval turn, replay before and after restart, native
  project-scoped and concurrent idempotency, partial success, lifecycle, provider isolation); Rust
  `commands::entities::task_create_batch_tests` **12/12**; focused renderer batch suites **48/48**.
  Fake model only. Report:
  `docs/acceptance-evidence/2026-11-06-one-atlas-batch-task-planning/REPORT.md`.

---

## 2026-11-06 — unified text semantic retrieval (Part B, development tree, uncommitted)

The Notebook's RAG pipeline now indexes every text-extractable source, not only PDFs. The change
is an EXTENSION of the existing pipeline: the upload already extracted the text, and the ingest
worker now chunks that stored text into the SAME `chunks`, `chunk_embeddings`, `chunk_questions`
and `question_embeddings` tables as a PDF. There is no second parser, no second vector store and no
new embedding provider.

### Actual per-format capability

| Format | Extraction | Chunked | Embedded | Keyword | Semantic |
|---|---|---|---|---|---|
| PDF (native text) | `extract_pdf_text` at upload; worker re-extracts | yes | yes | yes | yes |
| Markdown | `read_to_string` at upload | yes | yes | yes | yes |
| TXT / text / log | `read_to_string` at upload | yes | yes | yes | yes |
| DOCX | `extract_docx_text` at upload | yes | yes | yes | yes |
| XLSX | `extract_xlsx_text` (per-sheet Markdown tables) | yes | yes | yes | yes |
| CSV / JSON / XML / HTML / SVG / code / YAML / TOML | `read_to_string` at upload | yes | yes | yes | yes |
| DOCX/XLSX with a FAILED extraction | placeholder content | **no** | **no** | yes | no — stays keyword-only, honestly reported |
| Images | vision/OCR worker | chunks after OCR | yes | yes | yes |
| Legacy `doc` (binary Word) | extraction fails | no | no | yes | no |

### What changed

- **Schema v45** adds `document` to `assets.type`. SQLite cannot relax a CHECK in place, so the
  migration rebuilds `assets` with all rows, six child FKs and three indexes preserved;
  `PRAGMA foreign_keys` is disabled only around the rebuild and restored on every exit path. A
  fresh database is created with `document` already in the CHECK. Guard:
  `database::assets_document_type_migration_tests`.
- **Upload** creates a `document` asset and queues the SAME `PDF_PREPROCESS` job for an indexable
  text format. `text_extraction_ok` is strict: a placeholder from a failed DOCX/XLSX extraction
  gets NO asset and stays keyword-only.
- **Worker** routes a `document` asset to `process_text_document`, which reads the text already
  stored on the document (so the chunked text is exactly what the Notebook displayed), stores
  `asset_text`, chunks with the existing `chunk_text`, embeds with the existing local
  `nomic-embed-text`, and generates the same synthetic questions.
- **Section context**: chunk `section_title` is derived from a Markdown heading actually present in
  the text (including the `## Sheet` heading the XLSX extractor emits). No page number or cell
  address is invented.
- **Deletion**: `store_text_chunks` performs the live-document check and the DELETE+INSERT in ONE
  `BEGIN IMMEDIATE` transaction (the purge uses the same), and the embedding loop re-checks the
  source before every vector write. The existing purge cascades the `document` asset exactly like
  a PDF/image asset. A delete during processing cannot be resurrected.
- **Honest labels**: `knowledgebase_query` already labels `semantic_chunk`, `keyword_chunk` and
  `legacy_document`; `retrieval_info` names the methods that actually ran. A missing embedding
  runtime leaves chunks keyword-searchable and says so.

### Native evidence

`.e2e-tauri/document-deletion-lifecycle.mjs` (extended) on the unbundled binary SHA-256
`FA26BA4B026D98199EAE1455352BE33D6D9ED550A998267ECDD9FEF05156CABB`:

- five formats (PDF, MD, DOCX, TXT, XLSX) each produced at least one chunk and one 768-d
  `nomic-embed-text` vector; a retained MD was also indexed;
- `indexing-model-and-dimensions` recorded every vector as `nomic-embed-text:latest`, 768-d;
- a contradiction query returned BOTH the MD date `2027-06-15` and the DOCX date `2027-07-01`;
- a spreadsheet query returned the numeric `8%` contingency;
- a paraphrase with no shared keywords returned real semantic hits (scores 0.417–0.586);
- a cross-notebook query returned only the queried notebook's live assets;
- deleting PDF, DOCX, XLSX, MD and PNG removed their documents, assets, chunks, vectors,
  `asset_text`, jobs and renderer index rows; a restart resurrected nothing; a deleted source was
  never cited; retained MD and TXT still answered;
- an evidence-grounded task plan proposed one task (no task row was written), and "Create them."
  created exactly one;
- **111 assertions passed, 0 failed**. The historical 2026-11-05 deletion evidence is preserved;
  this run's JSON/screenshot are in `docs/acceptance-evidence/2026-11-06-text-semantic-retrieval/`.

Rust: full suite **801 passed / 0 failed / 12 ignored** (`--test-threads=1`); new text-index tests
**6/6** and v45 migration **1/1**. Renderer: `tsc` 0, encoding/i18n 10/10, full suite **9,337
passed / 1 failed / 25 skipped** (the pre-existing U+000C historical audit Markdown; deliberately
not rewritten).

### Review corrections (source-grounded)

- **Routing is by asset TYPE, never by file name.** Only a `document` asset goes to
  `process_text_document`. Telegram stores a DOCX/TXT as a `pdf` asset with a placeholder
  document body, so a name-based fallback would have indexed `[File: …]` instead of the real Word
  text; it now stays on `process_pdf`'s real DOCX extractor. Guard:
  `ingest_worker::text_index_tests::only_a_document_asset_uses_the_text_processor` (asserts the
  old name rule really matched a Telegram DOCX).
- **v45 is not blocked by an unrelated pre-existing FK violation.** The post-rebuild
  `pragma_foreign_key_check` is scoped to the six tables referencing `assets`; a restore-reported
  dangling row elsewhere can no longer block the upgrade forever.
- **A failed table rebuild never stamps v45.** The rebuild is transactional and the error arm
  stops without advancing the version; guards cover both the blocked-v45 and rollback paths.
  Re-verified on a copy of the production database: 110 assets and every child count unchanged,
  schema 45, 0 FK violations, `document` insert + cascade works.

### Limitations

- Embeddings require the local Ollama `nomic-embed-text` runtime. When it is unavailable, chunks
  are stored and keyword-searchable; no fake vector is written and no semantic claim is made.
- No production path re-embeds a retained chunk-indexed document after the embedding runtime
  returns; `documentIndexer.reindexAll` is renderer-legacy and has no caller. Re-upload is the
  current path, and retrieval stays honestly keyword-only meanwhile.
- Synthetic-question generation uses the local text model and is best-effort; its failure does not
  fail the ingest or remove chunk-vector search.
- A low-relevance query can return semantically near chunks (the existing 0.30 cosine floor). The
  guarantee is source correctness (deleted/foreign evidence is never returned), not that an
  irrelevant query returns nothing.
- Embedding dimensions are guarded at query time (a length mismatch scores 0), but the stored
  model id is not compared with the query model; a same-dimension model swap would score
  meaninglessly rather than refuse.
- No live cloud embedding is used or authorised; the embedding path is local-only.

## 2026-11-06 — live DeepSeek Atlas project acceptance (Part B, development tree, uncommitted)

Real OpenRouter `deepseek/deepseek-v4.1-flash-1017` drove the EXISTING agent, tool registry and
executor against one synthetic project and five synthetic sources (PDF/MD/DOCX/TXT/XLSX), in a
disposable data root and WebView2 profile. **34/35 live checks**; 16/16 provider requests succeeded;
373,171 recorded tokens; 113.6 s total provider time (slowest 24.6 s); estimated **$0.03151**. The
production database hash was unchanged. Evidence:
`docs/acceptance-evidence/2026-11-06-live-deepseek-project/`.

**What worked live.** Grounded retrieval named BOTH conflicting tender dates (2027-06-15 in the PDF
and MD, 2027-07-01 in the DOCX). The model proposed a reviewable **8-task plan** citing PDF/DOCX/
site-note evidence, owners and dates (Anna Jónsdóttir 2026-12-15; Jón Jónsson 2027-01-15), the
piling-method gap, and the 1250 m³ / 8 % / 4200 m² quantities — **nothing was written**. After
"Búðu þau til." the app created **exactly those 8 tasks** and no injected `INJECTED-UNTRUSTED` task.
A risk, the project profile and a 21-block status artifact were created. An unknown RFI, a
frozen-project write, a read-only advice turn and a consent-denied turn wrote nothing; a restart
preserved all 8 tasks and the operation history; the decoy project was never touched.

**Application defects reproduced and corrected (uncommitted).**

- **Icelandic task plans routed to `create_artifact`.** The plan rule knew English "task plan" only;
  "Gerðu mér verkefnaáætlun með 8 verkþáttum … úr skjölunum" classified `read` and added the
  artifact register, suppressing the proposal. Shared `TASK_PLAN_PATTERNS` plus an explicit LEAD
  task-plan override in `atlasRuntime/intent.ts` now routes it to `propose_canonical_records`. A
  multi-part project-creation request stays a project workflow (lead-only), so `create_project`
  remains authorised. Guards: `atlasCapability.test.ts`,
  `projectCreationAuthorityAdversarial.test.ts`.
- **An exhausted proposal set hijacked unrelated writes.** `decideContinuityTurn` treated any write
  verb as an approval, so after the batch applied, "Skráðu áhættu …", the profile update and the
  report request were answered "There is nothing left to create in that proposal set" and never
  reached the model. An apply now requires a proposal cue; a bare "Búðu þau til." still applies.
  Guard: `workflowContinuity.test.ts`.

**Model-quality findings (not app defects).**

- **Decision recording (Part B, connected).** Asked to record a decision, the model correctly
  observed there is no decision register and declined to call a note a formal decision — but it did
  not call `create_note`, which the app had already authorised and offered. The supported record is
  a project note; the capability prompt and tool descriptions now say so, without permitting a
  formal-approval claim. `list_notes`/`search_notes` return a project-scoped content excerpt so the
  decision can be read back.
- **False "nothing registered" claims.** Twice (before and after restart) the model claimed nothing
  was registered; the ONE claim verifier corrected both with the real task rows and "Nothing was
  changed." That is the intended truthful correction; the model's claim is a quality signal.
- **Open issues were not omitted.** The final answer names the piling decision, both tender dates and
  the BREEAM gap. The durable piling record was a task, not an open loop (correctly: a loop is only
  for an obligation no register covers). `list_open_loops` now states that an empty loop list is not
  an all-clear and points to tasks/RFIs/risks/deliverables.

**Gates.** Part A: `tsc` 0; focused routing/continuity **126/126**; authority/consent/invariant
**272/272**; changed-file ESLint 0 errors; deterministic batch workflow **76/76**; live DeepSeek
**34/35** (only the pre-fix decision check). Part B/C: `tsc` 0; decision/routing/note/authority batch
**398/398**; changed-file ESLint 0 errors; final live DeepSeek **42/42** (0 failures) on binary
`B37BB57E…5373`; evidence in
`docs/acceptance-evidence/2026-11-06-decision-open-issues/REPORT.md`.

**Git.** Part A committed at `6c1c0953e9e9932e370fe0ba22da450b17657744` / tree
`b056b82b68bfd7c33798265af531e1f1fc83f82e`. The decision-as-note increment (note retrieval,
open-loop scope statement, tests and evidence) is committed locally in the decision-integration
closeout. The later durable project-intelligence layer (notes in the briefing and evidence bundle)
remains uncommitted for architectural review. The Part A live binary is `9868CA54…9E8E`; the
decision-as-note binary is recorded in that evidence. Installed production remains `3.79.39-rc.1`
and was not modified.

---

## 2026-11-06 — decision-integration closeout and durable project intelligence (development tree)

The decision/open-issue increment is committed locally as
`3f436039f1437e18a2a20bfc065602835ee35965` / tree
`a5e891eb4d73b1f0c5f0821f19e7a1072e1926e0` (`fix(atlas): connect project decisions to existing
notes and retrieval`). It includes the reviewed decision-as-note connection, note content retrieval,
the SQL-level `note_search` project filter, the refusal to widen an unresolved project to the whole
portfolio, the empty-query refusal, and explicit Frozen/Closed note-write tests.

The later durable project-intelligence layer remains **uncommitted for architectural review**:

- `src/renderer/lib/projectNotes.ts` — ONE conservative classifier; a decision note is a note whose
  title begins with `Ákvörðun:` / `Decision:`, never an approval.
- `projectIntelligence/briefing.ts` + `render.ts` — `RECORDED DECISIONS — PROJECT NOTES` with the
  note's id, title, excerpt and date; ordinary notes counted, not promoted; a failed read is UNKNOWN.
- `evidence/` — `note` is a first-class evidence source for `project_brief`, `decision_summary`,
  `weekly_report`, `freeform_professional` and `focused_question`, with a source manifest entry. A
  recorded decision carries materiality 20 and a named `recorded project decision` ranking signal
  (weight 90), so an OLD decision cannot be displaced by a newer ordinary note in a report
  (`projectNoteEvidence.test.ts` replays that exact case).
- `assistantSituation.ts` — at most three recorded decision notes pre-inference, with `read` /
  `failed` / `not_scoped` as distinct states.
- No decision register, schema migration, agent, memory store or report engine was added. The one
  crash found by the full suite (`capability.ts` assuming `intent.registers` on a partial-intent
  caller) was corrected in the Part A commit.

Tests: `projectNoteEvidence`, `projectBriefing`, `projectOverviewController` (fresh deterministic
briefing turn), `assistantSituation`, `projectLifecycleAuthority`, `atlasDecisionCapability`, plus
the SQL filter test `commands::entities::note_search_project_filter_tests`.

Verification: full renderer **9,378 passed / 1 pre-existing `markdownIntegrity` failure** (U+000C
in the 2026-11-04 audit evidence file, not touched) / 25 skipped; `tsc` 0; changed-file ESLint 0
errors; Rust focused **1/1**; native `one-atlas-briefing-acceptance.mjs` **39/39** on binary
`DFD7CC93…54C2` (two projects, decision note + ordinary note + decoy, EN/IS, zero provider requests,
zero writes, restart, cleared fresh conversation).

### Part B — weekly status and the durable report artifact (2026-11-06, uncommitted)

`weeklyStatusService.generateWeeklyStatus` now reads the project's notes through the EXISTING
`ipc.note.list` and the ONE classifier (`projectNotes.isDecisionNote`), adds `recordedDecisions` to
the existing `WeeklyStatusReport`, and tells the model these are decisions already made, not formal
approvals. `WeeklyStatusDialog` renders them from the report object (screen, Copy, Print) so the
model cannot add or replace one. A failed read is `decisionsState:'failed'` — never "no decisions";
an empty read says the record is empty; ordinary, proposal-shaped and other-project notes are
excluded. The artifact path needed no change: Part A's `note` evidence source already reaches the
`weekly_report` profile, and the native run proved the revision manifest cites the decision note id.

**Closeout correction:** Copy used to emit `rawMarkdown` (the model's whole reply) and Print's
paragraph filter dropped every paragraph. Copy and Print now come from `weeklyReportPresentation.ts`
(displayed sections + live note read only), and a failed register read is a named
`sourceReadFailures` entry disclosed in the prompt, the screen, Copy and Print — never an empty
register.

Native `.e2e-tauri/one-atlas-weekly-decision-report.mjs` **22/22** on binary `DFD7CC93…54C2`
(fresh briefing, the REAL Status Update dialog, restart, a deterministic-cloud `weekly_report`
artifact with the real consent prompt answered before dispatch, manifest + body carrying the
decision, restart re-open, production byte-identical). Evidence:
`docs/acceptance-evidence/2026-11-06-unified-project-reporting/`. Fixture evidence, not live-model
quality.

### Part B2 — durable weekly-report save through the artifact domain (2026-11-06, uncommitted)

The reviewed report can now be saved as a draft work product from the existing
**Status Update** dialog. This is a CONNECT, not a second report system:
`lib/weeklyReportArtifact.ts` maps the reviewed `WeeklyStatusReport` to the existing artifact blocks
and revision `sourceManifest`, then calls the existing `artifactService.create` / `revise`. The
report is not regenerated; the save path makes no model call and never publishes.

- `WeeklyStatusReport` gained `projectId` and `sources` — the exact canonical rows the snapshot put
  in front of the model, captured during the same read (never re-read at save time).
- The report series is identified by the stored `templateKey`
  `weekly_status_v1:<projectId>:<periodStart>:<periodEnd>`. A first save creates a draft; a later
  save for the same period appends a revision with `baseRevisionId`; an identical retry is
  `unchanged`.
- Saved revisions are immutable history. A changed task or decision note does not move an existing
  revision; the next explicit save appends N+1 with the updated provenance.
- A project mismatch, a frozen/closed/finished/unrecognised project, an archived series, an
  ambiguous duplicate series and a failed read-back are refused with nothing written (or an explicit
  unverified warning and no publication).
- The artifact is found in the existing **Work Products** workspace — the owning project's own
  **Work Products** tab (no Notebook required) or **Notebook → Work Products** — and reopened after
  a restart. The workspace's Sources drawer shows the manifest. `publish` remains a separate action.
- Series identity is enforced by `artifact_create` inside one `BEGIN IMMEDIATE` transaction
  (project + non-empty template key), so two app processes cannot create two artifacts for one
  report period; the renderer re-reads the winner and resolves unchanged or one revision.
- Contract and limits: `docs/DURABLE_WEEKLY_REPORT_WORKFLOW.md`.
- Evidence: `.e2e-tauri/one-atlas-durable-weekly-report.mjs` and
  `docs/acceptance-evidence/2026-11-06-durable-weekly-report/` (see the report there for the exact
  native result and binary hash).

## 2026-11-06 — `3.79.40-rc.1` integrated release candidate

The durable-report closeout, the project Work Products tab and the schema-45 text-semantic index
are packaged as `3.79.40-rc.1`. Installer: `release-archive/v3.79.40-rc.1/`, 9,951,687 bytes,
SHA-256 `C7DD3425A8F3FDFF9FA06A6A41B6CE40DCA2DCCCE802D389E13179FCE2432579`, NotSigned. Standalone
build exe SHA-256 `D9ED73854CBE3BEBA9FD80331DDEEAC243D123730BB435FB130912317D09EEFE`; packaged/
installed exe SHA-256 `333A7B2C1092434BB47A555A586B703C0784E032D6D8D708562A8FE9F752E8AE` (the two
differ by exactly the 3-byte NSIS bundle marker `UNK` -> `NSS`). Schema 45, proven by a
real-copy 44 → 45 drill. The installer was **not executed**; production remains `3.79.39-rc.1`,
schema 44, unchanged. Verdict: `ONE ATLAS RELEASE CANDIDATE READY — installer execution gate NOT
RUN`. Evidence: `docs/acceptance-evidence/2026-11-06-one-atlas-3.79.40-rc.1/REPORT.md`.

**Installation-readiness revalidation (2026-11-06).** The installer was inspected without being
executed: it is NSIS-3 Unicode and contains `gunnars-notebook.exe` (28,693,836 bytes, version
`3.79.40-rc.1`, NotSigned) with SHA-256 `333A7B2C…F752E8AE`. The standalone build output is
`D9ED7385…`; the only difference is three bytes in the Tauri bundle-type string. A fresh
`VACUUM INTO` copy of the production schema-44 database migrated to 45 with every checked count
unchanged, `integrity_check = ok`, 0 foreign-key violations, the three asset indexes intact and a
no-op second boot. Native gates on the packaged payload: cloud fixture 34/34, batch 76/76, durable
weekly 30/30, briefing 39/39; smoke and lifecycle passed on the standalone build; focused cloud
routing/consent 119/119. The new-project harness remains fixture-nondeterministic (54/62 then 60/62
on payload, 60/62 control) with no write falsely reported; direct retrieval passed. No disposable
Windows environment exists, so **installer execution is NOT VERIFIED**. Production remains
`3.79.39-rc.1`, schema 44, DB SHA-256 `6633671A…2848CA`, unchanged. Verdict:
**`3.79.40-rc.1 READY FOR OWNER-CONTROLLED INSTALLATION TEST`**. Full evidence:
`docs/acceptance-evidence/2026-11-06-one-atlas-3.79.40-rc.1/INSTALLATION_READINESS.md`; owner
procedure: `release-archive/v3.79.40-rc.1/OWNER_UPGRADE_RUNBOOK.md`.

---

## §35 — 2026-11-07 real DeepSeek project-manager acceptance (builder, uncommitted)

The configured route was **DeepSeek Direct** (`ai_provider=openrouter`,
`cloud_provider=deepseek`, `deepseek_model=deepseek-flash`, endpoint
`https://api.deepseek.com`), not OpenRouter 1017. It was tested explicitly on an isolated
data root/profile; production settings and data were untouched. The run produced **170
assertions / 0 application failures / 2 model-quality misses**; 32 DeepSeek requests, 0
provider failures, ~842k tokens, ~$0.088.

Proven end to end through the real app, real ingest/RAG and the ONE executor: six synthetic
engineering documents (PDF/MD/DOCX/XLSX) indexed; understanding + both tender-date
contradictions; a **9-task proposal with ZERO rows before approval**, applied exactly once
after "Búðu þau til" (9 `create_tasks` operations logged with args/results, replay adds
nothing); documented risk (owner, likelihood 4, impact 4); decision-as-note (`Ákvörðun:
BREEAM Excellent…`, decider Elín); project profile; status briefing; weekly report through
the real Status Update dialog saved as a draft Work Product with revision 2 appended and
revision 1 byte-identical; cost estimate saved by Atlas to the project cost Notebook with
exact target metadata; fresh-conversation + process-restart continuity; consent denial
dispatched zero DeepSeek requests; frozen lifecycle blocked the write; decoy project and
ambiguous twin untouched; untrusted document text created no row.

Four integration defects were corrected (uncommitted):
`save_cost_estimate_to_notebook` had no chat authority grant; a proposal turn made only of
`search_knowledge_base` calls never entered the follow-up loop; "framkvæmdu það ekki" did not
set `noWrite`; and after a plan was applied, `list_cost_estimates` supplied a false "show"
continuity cue that hijacked an unrelated cost save. Guards:
`costEstimateNotebookAuthority.test.ts`, `proposalFollowUpObligation.test.ts`,
`untrustedDocumentWriteProhibition.test.ts`, `workflowContinuity.test.ts` (57).

**Gates:** tsc 0; full renderer 9,438 passed / 1 pre-existing U+000C evidence failure / 25
skipped; changed-file ESLint 0 errors; native smoke passed after installing WebDriver 157.
**Remaining gap:** a proposal cannot carry pre-creation task dependency ids, and the
generated plan omitted owners in this run; next increment is dependency references by
proposal item title/index at apply time plus owner surfacing in the review card.
Evidence: `docs/acceptance-evidence/2026-11-07-real-deepseek-project-manager/`.

**Latest clean rerun (same source).** The authoritative DB after the run holds **9 tasks with
9 owners, 9 dates and 0 dependencies**, and a replay creates nothing (9→9). The model
proposed on the **first approval turn** rather than the plan turn, so a second approval
applied the set; the first approval did not apply. The earlier run (preserved as
`real-deepseek-project-manager.pre-cleanup-run.json`) had 0 application failures but no
owners. The workload is correct and exactly-once; the verdict remains **PARTIAL** for the
two-approval flow and the dependency gap. Next: pin the proposal schema with `tool_choice`
on a prose proposal follow-up, and resolve proposal dependencies by item title/index.

---

## §36 — 2026-11-07 closeout: live tool authority, first-approval planning, dependencies and source grounding

**Part A is committed** at `f78ba2f1ba69663cfdac192220975fff750421e9` (tree
`920bb4abe723123797366e28f45957c7d634bb3b`); Parts B–D remain uncommitted for architectural
review. No push, tag, installer or installation. Production `3.79.40-rc.1` / schema 45 and
both stashes were preserved.

- **Cost estimate → Notebook** now has a bounded, single-use chat grant bound to the
  app-resolved estimate id and project (`costEstimateNotebookAuthority.test.ts`).
- **Proposal follow-up** restates the proposal obligation, offers ONLY
  `propose_canonical_records`, requires a tool call (`tool_choice: 'required'`) and retries
  once; a prose answer is never presented as a plan
  (`proposalFollowUpObligation.test.ts`).
- **The DeepSeek thinking-mode constraint is now handled.** A forced `tool_choice` in thinking
  mode returns HTTP 400 ("Thinking mode does not support this tool_choice"); the proposal
  follow-up runs with an explicit per-request `disableReasoning` (never the user's setting).
- **Continuity** requires a proposal cue for a "show", so `list_cost_estimates` cannot hijack
  an unrelated save (`workflowContinuity.test.ts`).
- **Structured task dependencies.** `insert_task_row` used to hard-code `"[]"` for
  `dependencies`/`tags`, so create and batch discarded them. It now writes both. The batch
  accepts existing-task `dependencies` (validated same-project) and batch-local
  `dependencyIndexes` (resolved in the SAME `BEGIN IMMEDIATE` transaction); cycles, unknown,
  self and cross-project references refuse the whole batch. The review card shows dependencies
  before approval (`taskBatch.test.ts`, Rust `task_create_batch_tests` 20/20).
- **Source grounding.** `detectRAGQuery` now recognises "which source documents support …";
  retrieval renders the owning document's name (`**Document: …**`) in both
  `search_knowledge_base` and the automatic RAG context, and asks the model to name it
  (`freshConversationSourceGrounding.test.ts`).

**Live evidence (unbundled build of this source, isolated data root, real DeepSeek Direct,
3 runs):** the thinking-mode 400 was reproduced and fixed; with thinking disabled DeepSeek
still ignored the forced choice and answered prose, so the application now refuses truthfully
("The task plan was NOT produced … Nothing was changed.") instead of accepting search text as
a plan. On the next turn the model proposed and 7 tasks were applied exactly once (0 → 7;
replay 7 → 7). The model described dependencies in prose but emitted `dependsOn` for 0/7;
document names are visible in retrieval results, but the fresh-conversation turn did not
retrieve. Verdicts: task planning **PARTIAL**, dependencies **PARTIAL**, source grounding
**PARTIAL**. Evidence: `docs/acceptance-evidence/2026-11-07-real-deepseek-project-manager/`
(including the preserved `thinking-mode-conflict` and `tool-choice-prose` runs).

---

## §37 — 2026-11-07 provider-independent structured task planning (uncommitted)

§36 is historical: its PARTIAL verdicts are superseded here. The provider may ignore
`tool_choice: 'required'`; the application no longer depends on it.

**ONE second route, into the SAME proposal system.** `atlasRuntime/proposalIntake.ts` accepts
exactly ONE `atlas-plan-json` fenced block that is the WHOLE reply. Prose, a quoted document, a
Markdown example, an echoed template, an unknown field, a tool/command name, an id, a project
id, a bad date and an empty plan are REFUSED. The parsed args enter the existing
`propose_canonical_records` case — same review card, same one approval, same batch apply,
idempotency, lifecycle and cloud-consent contract. The route is enabled only for the task-plan
capability. A native tool call still wins; after ONE bounded corrective request the app says the
plan was NOT produced and writes nothing.

**Reviewed dependencies cannot re-aim.** `taskBatch.bindProposalDependencies` binds `dependsOn`
to canonical proposal item ids once, against the FULL reviewed plan;
`planProposalTaskApply` resolves a subset approval to a sibling in this batch, an EXISTING id
already created, or blocks the dependent truthfully. A legacy raw-token plan is resolved lazily
against the full plan. `task_update` now persists `dependencies`/`tags` (it omitted both
columns), and create/update/batch validate existence, same project and self at the persistence
boundary.

**A new plan is not an old proposal.** `decideContinuityTurn` returns `none` for a NEW proposal
request, so "Show me the plan first" can no longer return an exhausted older set. A hyphenated
"two-task plan" is classified as a plan request. `detectRAGQuery` recognises "this project's
documents", and retrieval names the owning document while distinguishing a register row from a
source document.

**Acceptance.**
- Native fixture **90/90** on the final binary (`23FAC998…0430BD`): structured plan with NO tool
  call → zero writes → review → one approval → 2 tasks and the persisted dependency → restart →
  fresh-conversation `requirements.md`, zero writes.
- Live DeepSeek Direct **25/25**: first-turn plan grounded in `requirements.md` (REQ-01/02/03),
  zero pre-approval writes, one approval created exactly the reviewed 3, replay zero, an
  explicit dependency proposed/reviewed/persisted, fresh-conversation citation, consent denial
  sent nothing, production untouched. 7 requests / 94,745 input / 2,684 output / **$0.00857**.
- Two live runs that omitted the explicit dependency are preserved; model variance, not an app
  defect.
- Full renderer **9,476 passed / 1 pre-existing U+000C evidence failure / 25 skipped**; Rust
  **833 passed / 0 failed / 13 ignored**; tsc 0; changed-file ESLint 0 errors; `lint:ps1` 19
  clean; native smoke PASS.

**Verdicts: ONE-PROPOSAL / ONE-APPROVAL ACCEPTED · TASK DEPENDENCIES ACCEPTED ·
FRESH-CONVERSATION GROUNDING ACCEPTED.** Report:
`docs/acceptance-evidence/2026-11-07-structured-planning-live/REPORT.md`.

---

## §36 — 2026-11-07 grounded task-owner provenance and provider compatibility (committed locally)

**Status: Stage B/C builder verification, committed locally in the grounded-owner closeout.
Installed production remains `3.79.40-rc.1`; no installer, installation, push or production
data/settings change.** Baseline is the Stage A commit `be4f33e` (tree `2180345`). Evidence:
`docs/acceptance-evidence/2026-11-07-owner-resolution-provider-compat/REPORT.md` and
`docs/acceptance-evidence/2026-11-07-grounded-owner-live/REPORT.md`.

### The canonical owner has not changed

A task's owner is still the free-text `tasks.assignee`. There is no owner foreign key and no
personnel subsystem, and none was added. `src/renderer/lib/atlasRuntime/ownerProvenance.ts`
classifies each owner on a REVIEWED task plan:

| Class | Meaning | Display |
|---|---|---|
| `explicit` | the USER named this person, in the RELIABLE instruction half, in the clause that describes THIS task | `owner Anna Jónsdóttir (from your request)` |
| `suggested` | the MODEL proposed them; approving the plan confirms them | `owner Jón Jónsson (suggested — confirm)` plus known-contact / project-link facts |
| `unassigned` | no owner was proposed | `owner not specified` (never filled from contacts) |

Contact membership is a FACT, never proof of responsibility. A project manager, client
representative, reviewer or document author in `project_contacts` must not silently become the
owner of work. A name mentioned elsewhere in the message is not an assignment: a multi-task request
associates an owner only through the clause that carries the task text, and a title the model
paraphrased rather than the user wrote stays `suggested`. Pasted/quoted material is excluded with
`splitInstructionAndContent`; every model-supplied provenance key is cleared before the app
recomputes it. Ambiguity is the SAME `ambiguousOwner` decision the write gate enforces. A failed
contact read is reported as "could not check contacts", not as "not a contact"; an unknown name is
still a suggestion; a different person named by the user is shown as a conflict. A plural/every-task
owner demand is highlighted; a missing owner is not invented and is not blocked by default. Apply
persists ONLY the reviewed `assignee`; provenance fields are app-authored metadata stripped before
the batch.

### Provider compatibility (deterministic fixtures + the configured live route)

One requirement, four transports — the plan must yield the SAME reviewable proposal:

| Route | Transport behaviour | Evidence |
|---|---|---|
| DeepSeek Direct (`deepseek-flash`) | `tool_choice: 'required'`, `thinking: {type:'disabled'}`, 2,400 visible tokens, no reasoning reserve | body test + LIVE 28/28 |
| OpenRouter | same `tool_choice`; no `reasoning` field when disabled | body test; not configured live |
| Gemini Direct | textual (`nativeToolCapabilityForRequest` = `unknown`); same `atlas-plan-json` parser | fixture; live key not used |
| Explicit Local | same textual follow-up and parser; no cloud reroute | source-pinned; llama-server not running |

Live DeepSeek Direct on the rebuilt binary (28,720,007 bytes, SHA-256
`487AE3D71DA91CB37DCD3A354323785F74EAA39F7494EF6589E069BE814F37BF`): a focused four-case run
proved owner provenance end to end (**37/37**). Two exact-title tasks kept their named owners as
`explicit` and persisted them verbatim after one approval; an owner pasted inside a forwarded email
stayed `suggested`; a plan with no owner stayed `unassigned`; an ambiguous contact (`Jón Jónsson` +
`Jón Jónsson eldri`) was refused at apply; and two identical `Anna Jónsdóttir` records were treated
as one identity (`explicit`, one task created). Zero writes before approval, a replay created
nothing, production data/profile byte-identical. 11 provider requests, 161,099 input / 6,102 output
tokens, ~$0.01499 (ledger). Earlier live structured planning: 3 grounded tasks, one approval
created exactly 3, an explicit `dependsOn: [1]` persisted, a fresh conversation named
`requirements.md`, consent denial sent nothing. The provider remains variable: an earlier run
omitted owners it was given, and one over-generated a plan; the app classified them truthfully.

Native fixture **93/93** (owner provenance checks added); full renderer **9,508 passed / 1
pre-existing U+000C evidence failure / 25 skipped**; tsc 0; changed-file ESLint 0 errors; native
smoke PASS.

### Limits

- **No verified "source-supported" owner class.** The app has no structured responsibility record,
  and contact membership is not proof, so a non-explicit owner is a suggestion the user confirms.
  There is no automatic assignment from a contact list.
- `assignee` remains free text. Name matching never strips accents, so "Jón" and "jon" are
  different people until proven otherwise; an ambiguous name blocks the affected item.
- OpenRouter and Gemini were not contacted live in this increment. Explicit Local could not be run
  because llama-server was not running; its textual follow-up is the same code path and is
  source-pinned, not live-verified.
- Deterministic fixtures prove the request/response contract, not model quality.

---

## 2026-11-09 — Notebook-to-project reconciliation + existing-task updates

**Development tree, uncommitted. Installed production remains 3.79.41-rc.1.** Contract:
[`ONE_ATLAS_NOTEBOOK_TO_PROJECT_RECONCILIATION.md`](ONE_ATLAS_NOTEBOOK_TO_PROJECT_RECONCILIATION.md).

The owner request `Uppfærðu G9-Ölgerðin verkefnið með þeim nýju upplýsingum sem hafa verið
uppfærðar með nýjum skjölum þar inni` now routes to the EXISTING proposal capability with a
project-wide reconciliation classifier. The correction adds the half that was missing: changes to
EXISTING tasks are carried in the same reviewed proposal (`updates[]`), with the canonical id, the
original value, the proposed value, the source document + verbatim excerpt, a source class, a
staleness stamp and a bounded single-record grant. Applying is a separate explicit turn through the
ONE `update_task` handler, followed by a per-field read-back verification. A document that says work
is done never sets `done`; conflicting sources are shown, never chosen; an ambiguous target/owner is
refused; other registers are named with their own update tool rather than silently handled.

The same pass corrected three defects found in the pending DOCX/document-scope work: a bare single
digit was admitted as a keyword (false positives) while `006`/`G9` are kept; a chunked document
could still be returned twice (chunk + legacy row) and one long document could fill the result
budget, now bounded by `retrievalRanking.ts`; and repaired legacy OOXML is reported
(`legacyMarkupRepaired`) rather than made to look like a clean extraction. Project-scoped
`list_knowledge_bases` now uses the Rust link-table read and fails closed on an unresolved project.

The Meeting Minutes / Calendar source-linkage gap is now implemented (Stage C, uncommitted) as a reference through the existing document / asset / meeting tables - no second upload, ingestion or copy:
[`ONE_ATLAS_NOTEBOOK_MEETING_MINUTES_LINKAGE.md`](ONE_ATLAS_NOTEBOOK_MEETING_MINUTES_LINKAGE.md).
Product consolidation order: [`ONE_ATLAS_PRODUCT_CONSOLIDATION_MAP.md`](ONE_ATLAS_PRODUCT_CONSOLIDATION_MAP.md).

**Live acceptance (2026-11-09, unbundled binary SHA-256 `9C5A035B…B097`, real DeepSeek Direct
`deepseek-flash`, synthetic data): 34/34 application checks, `PASS WITH MODEL-QUALITY GAPS`.** Both
linked Notebook folders were discovered and cited; `Steypa í kjallara` was updated from the documents
with a durable `update_task` audit and read-back; a genuinely new task was created exactly once; the
pre-existing task was not duplicated; a denial wrote nothing; a replay wrote nothing. The model turn
did not propose the conflicting/ambiguous change, so the app's deterministic conflict/ambiguity
refusal was unit-proven rather than exercised live. Evidence:
[`acceptance-evidence/2026-11-09-notebook-reconciliation/REPORT.md`](acceptance-evidence/2026-11-09-notebook-reconciliation/REPORT.md).


### 2026-11-09 - Stage B/C follow-up (uncommitted for review)

The reconciliation plan now states its REAL document scope (linked notebooks + document count) and
says plainly that retrieval is relevance-ranked, not a full read or a complete project refresh
(`notebookCoverage.test.ts`, 2 notebooks / 35 documents). The Meeting Minutes linkage is
implemented: a document uploaded once is linked BY REFERENCE (`sourceDocumentId` + `assetId`, no
`storedPath`, no byte copy), through the project-scoped `knowledgebase_document_source` resolver and
the existing `meetingMinutes` write path; the Calendar link is the existing `data.sourceEventId`.
Native `.e2e-tauri/one-atlas-meeting-source-reuse.mjs` **28/28** on the unbundled binary SHA-256
`B228293047EC6B3CC298B68A15B9D84D6FC4B6365C2FCD56EAFB5939AB9B111D` (one upload, reference link,
repeat = no duplicate, restart survives, wrong/no project refused). Defect fixed while
implementing: `meeting_minutes_create` takes one `data` argument, so callers must wrap
`{ data: { projectId, title, summary, data } }` or Rust loses the project/title.

### 2026-11-09 - Stage A review fixes and Stage B direct-action authority

**Meeting-source review (Stage A).** Three defects in the Stage C reference were found and fixed:

- a managed `source_assets` path is now canonicalised before containment, so a stored
  `../..` segment or a symlink cannot open a file outside app storage (`unsafe_path`);
- `attach_meeting_minutes` applies `projectAuthorityRefusal` to the RESOLVED meeting's project,
  so a cross-project event id cannot receive a document the user's request did not authorise;
- `create_meeting_minutes` resolves the same source+meeting to the existing record instead of
  writing a second one.

Meeting-source evidence: Rust `document_source_tests` 7/7, focused renderer 17, native
`one-atlas-meeting-source-reuse.mjs` 28/28.

**Direct-action authority (Stage B, uncommitted).** `atlasRuntime/directActionAuthority.ts`
settles the ordinary reversible fields a clause explicitly names — `dueDate`/`responseDue`,
`assignee` and `priority` — in addition to the existing `status` value, and
`chatAuthority` merges them into the SAME bounded single-use grant. A task update by title with a
due date therefore reaches `update_task` without a second approval; a different field, value,
target, a frozen project or a replay is still refused. A deadline label with no readable day, an
ambiguous/imprecise date, an unparseable owner or an unknown priority yields NO grant. Two
vocabulary defects were fixed for this to work: the dative deadline label ("skiladegi") was not
recognised, and a hyphenated status value (`in-progress`) could not find its own synonym list.
`Settu verkþáttinn í vinnslu` and `Setja ... í háan forgang` also earned no grant before.
Negative instructions, review-only requests, quoted/pasted content and document-derived
reconciliation remain zero-write/reviewed. Guard: `directActionAuthority.test.ts` (21 cases).

**Direct-action Stage A closeout (commit `f0b9391`).** The reviewed direct-action source and its
authority tests are committed locally. The closeout also added an explicit execution-prohibition
check to the shared instruction boundary, so a positive update clause followed by
"ekki framkvæma það" / "do not execute it" is READ-ONLY; before that it left `writesAllowed: true`
and let the positive clause win. Adversarial cases added: a prohibition after a positive action,
a document sentence saying work is finished (not an instruction to mark it done), and a pasted
completion statement. The three-level `ai_operations_log` update path records the previous row;
an update is undoable through that previous-state record, while the operation log alone is only
audit history. Direct single-record updates use the live row read and the existing no-op/refusal
rules; the multi-record reconciliation apply path is the one with explicit target CAS.

**Multi-document reconciliation coverage (Stage B/C, uncommitted).** The full contract is
[`MULTI_DOCUMENT_RECONCILIATION.md`](MULTI_DOCUMENT_RECONCILIATION.md). A reconciliation turn now
calls the existing `propose_canonical_records` with `scan:"linked_notebooks"`; the application
inventories EVERY document in every project-linked Notebook, classifies new/revised/unchanged/
duplicate/failed/pending/other-project, reads each pending document in bounded sections, persists
the exact section reached in `app_state`, and feeds only validated findings into the existing
reviewed proposal set. It is not a second RAG pipeline, document database, agent or approval
system.

- The source revision is the asset SHA **plus** the extracted-text fingerprint, so an OCR/text
  write-back is a revision; duplicate content uses a text-only fingerprint.
- A document-derived terminal status is refused, a recommendation is not a task, an ambiguous
  owner or invalid date is a needs-decision entry, and two sources disagreeing about a field
  leave the field out entirely.
- A conflict is shown with both sources; it is never silently chosen.
- The coverage report distinguishes fully / partially / skipped / failed / remaining and never
  says "project fully updated" unless the coverage is complete.
- A partial run is resumable with a bare `continue` / `haltu áfram` only when an unfinished job
  exists for that exact conversation and project; the existing follow-up loop continues within
  the turn.
- Explicit Local/headless inventories the documents and reports the cloud requirement; it sends
  nothing and writes nothing.
- The controller injects the app-owned scan on a non-native turn when the model answers the
  natural reconciliation request without asking for it (`source: 'structured'`), so a model
  omission cannot silently reduce the request to a relevance-only read.

Stage C evidence status is recorded in
`docs/acceptance-evidence/2026-11-09-multi-document-reconciliation/REPORT.md`; the implementation
is uncommitted for review, and no installer, deployment or production write was performed.
Final native DeepSeek Direct run on the unbundled build (`87972A1C…823BA6`): **0 application
failures**, 35/35 documents with an honest outcome, 31 fully analyzed, 3 legitimate skips,
1 deliberately failed document, 0 pending, 3 reviewed tasks applied exactly once, conflict kept
out, decoy and production untouched, restart preserved. Coverage verdict **PARTIAL** because the
deliberately malformed document failed; six model-quality prose omissions are recorded
separately. The app-authored coverage report is in the plan/tool result and the durable job; the
final-prose append did not yet reach the persisted chat message (Stage D UI integration gap).
## 2026-11-10 — unified experience: one Atlas, project-wide Notebook scope, cross-folder citations

- `ChatInterface` is the one assistant. `useAtlasPanelStore` owns the global panel open/prefill
  state; Calendar and the project meetings view open that same panel with an editable prefill and
  send nothing. The Notebook dock is the same component with Notebook context; the legacy panel is
  DEV-only.
- `lib/notebookSourceScope.ts` is the ONE source-scope rule. A project-level Notebook turn passes
  `projectId` and no `kbIds`, so every linked Notebook is read; the folder scope passes only the
  open folder; checked documents narrow only in the documents scope. The visible scope and the
  retrieval scope cannot disagree.
- `ragService` records the owning document names it rendered; the prompt result and the controller
  carry them, and the durable assistant row stores them as `documentReferences`. Cross-folder
  citations are therefore possible without inventing a document, and only mentioned documents are
  cited.
- Calendar publishes the selected meeting's project; Notebook publishes its resolved project; the
  global context strip shows the active project or "All projects".
- Meeting Minutes shows a linked Notebook source as a reference with a Notebook badge, and the
  Calendar attachment list marks it.
- The semantic-search keyword fallback now splits on non-alphanumeric characters, so a normal
  question ending in `?` still matches the stored word on a text-only source.

Evidence: `docs/acceptance-evidence/2026-11-10-one-atlas-unified-experience/REPORT.md`.
Real configured DeepSeek Direct (`deepseek-flash`) reconciliation **35/35** app checks / **4/4
DeepSeek requests, no cloud fallback**; meeting source + direct actions **35/35** final-state checks
/ **14/16 DeepSeek** (two local ingest jobs), no cloud fallback; Notebook dock/source scope/history
**60/60** fixture; meeting source reuse **28/28**. Known limits: Dashboard/Calendar entry points
were fixture-proven, not live-cloud; the first-turn meeting link sometimes needs one repeat
(model-quality); reconciliation did not propose the conflicting change in the live run.
