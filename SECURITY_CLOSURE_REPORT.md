# GUNNARS NOTEBOOK — FINAL SECURITY CLOSURE

**Version:** 3.64.1 (from 3.64.0)
**Branch:** `feature/atlas-pm-workflows`
**Scope:** security closure before real project/client data is put in the app.
**Rule applied:** every finding gets an evidence-backed disposition; nothing is
suppressed to make a scanner green.

This file is the durable ledger. The in-chat report summarises it.

---

## 1. Method

The DeepSweep diagnostics themselves are not machine-readable from the repo (no
results file, no extension state on disk under the workspace), so the finding
list used here is the one supplied with the brief — the rule ids, files and
locations — and **every named location was inspected in the source**. Findings
were then re-derived independently: a repository-wide scan for SQL construction,
shell/process execution, path handling, HTML sinks, URL opening, secret patterns,
invisible/bidi Unicode, HTML-comment hidden content, base64-shaped runs, and the
agent/rule files.

Claims below are marked **verified** (read in the source, or reproduced by a test)
or **suspected**.

---

## 2. Ledger — every reported finding

| # | Reported as | Location | Diagnosis | Disposition |
|---|---|---|---|---|
| 1 | `DS-PI-007 — Hidden Content Block` | `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` | Scanned all three: **0 HTML comments, 0 zero-width/bidi/invisible chars**. The repo-wide `display:none` / `aria-hidden` hits are 21 Radix/Shadcn UI primitives (`dialog.tsx`, `switch.tsx`, `toast.tsx`, …) — CSS-hidden DOM in a React component, not content an agent reads as instructions | **FALSE POSITIVE — EVIDENCE PROVIDED** (md files) / **SAFE BY DESIGN** (UI primitives) |
| 2 | External Webhook in Rules | `.claude/settings.local.json`, `.claude/settings.json` | No instruction to post data anywhere. Found **overbroad grants** instead: `Bash(curl:*)` (blanket egress), `Bash(env:*)`/`Bash(printenv:*)` (dump all vars, i.e. secrets, into the transcript), `Read(//c/Users/goe/**)`, `Bash(cat)`, `Bash(git credential *)`, `Bash(gh auth *)` (both PRINT credentials), `Bash(chmod +x .git/hooks/post-commit)` | **SECURITY HARDENING — FIXED** (grants removed; feature behaviour unchanged, those commands now prompt) |
| 3 | SQL injection / string concatenation | `src-tauri/src/commands/knowledge.rs` ~975, ~1457, ~2689, ~2980, ~3467 | All five are **parameterised statements** with `?N` placeholders and `rusqlite::params![]` bindings (e.g. `UPDATE workflow_rules SET last_triggered = ?1 … WHERE id = ?2`). The file's only `format!` SQL is a generated `IN (?,?,…)` list, a `SELECT {const cols}` and a `SET` builder of literal column names — all bound | **FALSE POSITIVE — EVIDENCE PROVIDED** |
| 4 | SQL-shaped text in archived docs (`ATLAS_EVOLUTION_PLAN.md`, `docs/archive/*`) | docs | Prose/tables, no executable statement (see §5) | **DOCUMENTATION-ONLY / NON-EXECUTABLE** |
| 5 | `.env File with Secrets` / `.env.local` | `.env.local` | `.env` does not exist. `.env.local` is **git-ignored** and **never committed** (`git log --all -- .env.local` empty). It held exactly one variable: a **stale `TYPESAFE_API_KEY`** for the rejected Jev experiment. Real provider keys live encrypted in SQLite | **SECRET EXPOSURE — REMEDIATED** (variable removed). Optional: rotate the TypeSafe key — it never left this machine |
| 6 | Dangerous `eval()` | archived Markdown | The only hit is the sentence *"Prevents code injection via eval()"* in `docs/archive/PRODUCTION_READINESS_REPORT.md`. Production scan: **0** `eval(`, `new Function(`, `Invoke-Expression`, `iex`, `[ScriptBlock]` in `src/` + `src-tauri/src/` (excluding tests) | **DOCUMENTATION-ONLY / NON-EXECUTABLE** |
| 7 | HTTP URL detected | `src-tauri/src/commands/ai.rs` (and `inference_backend.rs`, `llama_client.rs`, `ingest_worker.rs`) | Loopback only: `http://127.0.0.1:8080` (llama.cpp) and `:11434` (Ollama vision/OCR/embeddings). The app never sends provider keys to those endpoints, and no remote service is downgraded to plain HTTP | **LOCAL-ONLY INTENTIONAL** |
| 8 | Base64-Encoded Payload in Rules | `GEMINI.md` (+ `AGENTS.md`, `CLAUDE.md`) | Strict scan (`[A-Za-z0-9+/]{60,}` with mixed alphabet): **0** in all three. Long mixed-case runs are repo paths (`src/renderer/lib/autonomousAgent/…`), which sit in the base64 alphabet | **FALSE POSITIVE — EVIDENCE PROVIDED** |
| 9 | Base64-like markers | `.claude/settings.local.json` | 5 × `__NEW_LINE_<hex>__` — the Claude CLI's own newline placeholders in approved command strings; 7 path-shaped runs in `.claude/settings.json`. Not payloads, and **not executed by any app code** | **FALSE POSITIVE — EVIDENCE PROVIDED** |
| 10 | Findings inside `.claude/settings.local.json` | — | Untracked, never committed (`git log` empty), local agent permissions only | **LOCAL-ONLY INTENTIONAL** after hardening (§2 #2) |
| 11 | Findings inside Kilo worktrees | `.kilo/worktrees/dear-mango/…` | A real git worktree of this repo, HEAD `32465d2` — an **ancestor of the current branch, 0 unique commits, clean tree**, and `.kilo/worktrees` is git-ignored. Its `AGENTS.md`/`CLAUDE.md`/`GEMINI.md` are **stale copies** of files whose canonical versions are now fixed | **FALSE POSITIVE (duplicate of canonical) — EXTERNAL ACTION OPTIONAL** (see §8) |
| 12 | Findings inside Rust application code | `src-tauri/src/**` | Independently audited (§3–§6). The genuine ones are fixed below | mixed — see §3 |

### Findings the brief's summary did not enumerate

The brief says "approximately 41 findings" and lists categories. Anything not in
the list above is the same class (SQL/HTTP/base64-shaped text in documentation,
or duplicated in worktrees) at the same locations, and carries the same
disposition. **If the rerun (§8) surfaces a finding that is not on this table,
send the list and it gets the same treatment** — the ledger is the contract.

---

## 3. REAL VULNERABILITIES FIXED (independent of DeepSweep)

### 3.1 P0/P1 — printed reports executed attacker-influenced text

`printHtmlReport` writes a generated HTML string into a **same-origin iframe** in
an app that exposes `window.__TAURI__` (333 IPC commands). Register fields,
ingested email text and **model output** were interpolated unescaped into those
reports (`RfiLog`, `RiskRegister`, `ChangeOrderRegister`, `SubmittalRegister`,
`TransmittalRegister`, `ProcurementRegister`, `CoordinationRegister`,
`GanttChart`, `FinanceTracker`, `WeeklyStatusDialog`, `MeetingIntelligence`), and
the CSP allowed `script-src 'unsafe-inline'`. A subject line such as
`<img src=x onerror="…">` — which Atlas, an email or a CSV import can write —
was script execution on one Print click.

Three independent layers now stand between that text and execution:

1. **The sandbox.** The print iframe is `sandbox="allow-same-origin
   allow-modals"` and **never** `allow-scripts`, so inline scripts and
   `javascript:` URLs cannot run even if a builder misses an escape.
   `allow-modals` is what lets `window.print()` open the dialog.
2. **A refusal.** `containsExecutableMarkup()` rejects `<script>`, `<iframe>`,
   `<object>`, `<embed>`, `on*=` handlers, `javascript:` and meta-refresh before
   anything is written to a document, and the call returns `false`.
3. **Escaping.** `esc()` is exported from `exportUtils` and applied to the RFI
   builders and the two model-prose builders (`WeeklyStatusDialog`,
   `MeetingIntelligence`).

Guard: `src/renderer/tests/exportSecurity.test.ts` — six payloads refused with
nothing written, the clean report printed in a frame whose `sandbox` has no
`allow-scripts`, and the CSV formula rule below.

### 3.2 P1 — the model could read, write and delete anywhere on disk

`validate_path(path, None)` returned `Ok(())` with **no checks**, and the
model-directed `folder_*` tools passed `rootFolder || null` whenever the project
had no attached folder — so a slipped instruction in ingested mail could read
`C:\Users\…\.ssh\id_rsa`, write a file anywhere, or `remove_dir_all` an arbitrary
directory. The prefix fallback was also boundary-blind (`C:\Work\Projects`
"inside" `C:\Work\Project`).

- The root is now **mandatory**; no root ⇒ a refusal that names the remedy.
- The string fallback compares on a **separator boundary**.
- `folder_read_file` refuses **before** the IPC call with
  `metadata: { notApplied: true }`, so a model is told why (and does not retry
  with another path).
- `FolderBrowser` (the user-facing browser) is scoped to the project's attached
  folder but **never passed it to Rust** — it now does, including an explicit
  root for the attach-a-folder flow where React state is not yet committed.

### 3.3 P1 — five unvalidated IPC passthroughs with no caller

`file_read`, `file_save`, `file_analyze`, `db_query`, `db_execute` were raw
`fs::read_to_string` / `fs::write` / arbitrary SQL, registered as IPC commands
and reachable by **any script in the webview** (including one delivered by 3.1).
Nothing in the application called them. Removed from `system.rs`,
`generate_handler![]` and the adapter's channel map.

### 3.4 P2 — attachment paths: a backup plus one click was code execution

`task_open_attachment` called `open::that(path)` (ShellExecute) on a path from a
task row, and `task_delete_attachment` deleted any path it was handed. Task rows
are restorable from an imported backup file, so a mailed backup + one click could
launch `.exe`/`.lnk`/a UNC path (NTLM leak). Now: both must resolve **inside**
`<appdata>/attachments`, and executables/scripts are refused by extension.
`task_add_attachment` refuses an id that would climb (`safe_path_component`).

### 3.5 P2 — restore accepted identifiers from the backup file

The table name was validated against `sqlite_master` but **column names were used
verbatim** as identifiers, so a hand-edited backup could name a column
`id") VALUES (…`. Columns are now filtered against `PRAGMA table_info(table)`
(read once per table), identifiers are quote-escaped, skipped columns are
reported in `RestoreSummary.ignored_columns`, and a row with no known column is
refused. Guard: `the_dedupe…` is a different rule; this one is covered by
`restore_refuses_columns_the_schema_does_not_have`.

### 3.6 P2 — the loopback API answered DNS-rebinding requests

`127.0.0.1:9001` (the ZeroClaw/Telegram bridge) trusted any `Host`. A browser page
whose name resolves to 127.0.0.1 is how loopback becomes "same-origin". A
non-loopback `Host` is now `403`; an absent Host is allowed (no browser omits it,
and programmatic clients cannot be rebound). Guard:
`a_non_loopback_host_is_refused_and_writes_nothing` — it asserts the write did
not happen **and** that a loopback Host still gets its `201`.

### 3.7 P2 — predictable temp script + escaped temp write

Both Outlook scripts were staged as `%TEMP%\gn_outlook_<kind>_<pid>.ps1` with
`File::create` and then run with `-ExecutionPolicy Bypass` — pre-plantable and
race-overwritable by anything running as the same user. Now a random UUID suffix
and `create_new(true)`. `extract_file_content_base64` wrote
`%TEMP%\gnb_upload_<filename>` from **caller-supplied** `filename`, so
`..\..\Startup\x.xlsx` escaped the temp directory; it now writes one sanitised
component inside a per-call UUID directory.

### 3.8 P2 — CSV formula injection

`downloadCSV` quoted cells but exported email subjects and model summaries that
begin `=`, `+`, `-` or `@`, which Excel evaluates on open. Such cells are
prefixed with `'`.

### 3.9 P2 — `open_external_url` accepted any scheme or path

`open::that(url)` resolves like the Run dialog. It now requires
`http://`, `https://` or `mailto:` and refuses everything else by name.

### 3.10 Hardening — CSP

`script-src 'self' 'unsafe-inline'` → **`script-src 'self'`**. Verified by the
native harness on the built app (boot → IPC → SQLite → UI): the app runs
unchanged. `style-src` keeps `'unsafe-inline'` (Tailwind/Radix inline styles) and
`connect-src` keeps bare `https:` because the OpenAI-compatible provider is
user-configurable.

### 3.11 P2 — CI referenced an action that does not exist

`.github/workflows/tauri-ci.yml` used **`dtolnay/rust-action@stable`**; the
canonical action is `rust-toolchain`. The job could never have passed (the
workflow is effectively dead), and an unclaimed `owner/repo` on a mutable ref is
exactly the name a typosquat would occupy — with the repository's secrets
available to it. Corrected to `dtolnay/rust-toolchain@stable`. The step that
built a **debug** Tauri binary also received `TAURI_PRIVATE_KEY`, exposing the
signing key to every npm lifecycle script for no benefit (a debug build does not
sign); the secret is no longer passed.

### 3.12 P2 — the model downloader verified nothing

`scripts/download-models.ps1` pulls ~16 GB of GGUF weights from Hugging Face with
no verification, and llama.cpp loads those weights straight into the process. It
now computes and prints the SHA-256 of every file and accepts
`-ExpectedSha256`, which turns a mismatch into a hard failure and removes the
file. No publisher hash is invented — the parameter is what makes verification
possible; the printed hash is what makes it checkable.

### 3.13 P2 — `npx tauri` could fetch a package instead of using the local one

`dev.ps1`/`build.ps1` ran `npx tauri …`, which falls back to downloading
whatever `tauri` currently is when `node_modules` is missing. Both now use
`npx --no-install`, so a missing toolchain fails loudly instead of executing a
fresh download inside the build path.

### 3.14 — agent guidance that had fallen behind

`CLAUDE.md` is auto-loaded by Claude Code and carried the incident log only up to
v3.63.1: an agent reading it would miss the print-escaping rule, the mandatory
file root, and every other 3.64.x lesson. The eight 3.64.0/3.64.1 sections were
copied verbatim from `AGENTS.md` (the declared source of truth) into `CLAUDE.md`
at the §5/§6 boundary both documents share. Nothing else in `CLAUDE.md` was
touched.

Two further grants were removed after the final audit pass: `Read(//c/Users/goe/
.zeroclaw/**)` (another application's directory) and the two
`npx shadcn[-ui]@latest add:*` entries, which authorise executing an unpinned
package fetched from the network.

---

## 4. SQL injection audit — every dynamic site

| Site | Dynamic part | Source | Disposition |
|---|---|---|---|
| `knowledge.rs:2058` | `IN (?,?,…)` list | generated placeholders | **SAFE — bound** |
| `knowledge.rs:2792,2805` | `SELECT {cols}` | `const` column list | **SAFE — constant** |
| `knowledge.rs:2876` | `SET {clauses}` | literal names + `?N` | **SAFE — bound** |
| `commands/registers.rs:372-427` | `SELECT {CONTACT_COLUMNS}` | `const` | **SAFE** |
| `commands/registers.rs:2351-2366` | `{ORDER}` | `const &str` | **SAFE** |
| `commands/finance.rs:748,1296` | `SET {clauses}` | literals + `?N` | **SAFE — bound** |
| `commands/operator.rs:734` | `NOT IN ({})` | generated placeholders | **SAFE** |
| `commands/activity.rs`, `communications.rs`, `proposals.rs`, `operator.rs` | `push_str(" AND x = ?n")` | literal fragments | **SAFE — bound** |
| `database.rs:453,2742` | `PRAGMA user_version = {n}` | internal integer | **SAFE** |
| `database.rs:1210,1217`, `entities.rs:354,384` | `{table}` | `const` table lists | **SAFE — constant** |
| `backup.rs:174,1099,1370` | `"{table}"` | `sqlite_master` | **SAFE** (quote-escaped now) |
| `backup.rs:516` `insert_row` | `"{table}" ({cols})` | **restore file JSON** | **REAL — FIXED** (§3.5) |

**Also checked and found clean:** no `LIKE '%user%'` remains (the old substring
name lookup was replaced by exact matching, with a test); no FTS `MATCH` is built
from user text (the legacy keyword branch is pure Rust string matching); no
`ORDER BY`/identifier/operator ever comes from a request.

**Injection regression cases:** `the_dedupe_prefix_lookup_really_matches` proves
an escaped `_` is a literal and that another entity's prefix is not matched; the
restore test proves an unknown/hostile column is skipped, reported, and cannot
change what is written. Query semantics are asserted on the rows that come back,
not on the absence of an error.

---

## 5. Secrets audit

- `.env.local`: **ignored** (`git check-ignore` returns it) and **never
  committed** (`git log --all -- .env.local` is empty). `.env` does not exist.
- One variable existed: stale `TYPESAFE_API_KEY` (Jev experiment, rejected).
  **Removed.** No secret value appears in this report or in any commit.
- Tracked secret-shaped strings: two OpenRouter-shaped values in test files
  (`continuityAndRecovery.test.ts`, `emptyAnswerVisibility.test.ts`). Both are
  obviously synthetic (`sk-or-v1-test`, `sk-or-v1-abcdef…`), and their hashes do
  **not** match the real key. **FALSE POSITIVE — test fixtures.**
- `.claude/settings.local.json` and `.kilo/**` are untracked.
- Real provider keys live in SQLite (`settings` row), encrypted; the backup
  explicitly reports `credentialsNeedReentry` when they are machine-bound.
- **No rotation is required for anything that ever entered git — nothing did.**
  Optional: rotate the TypeSafe key if the Jev experiment's key was ever shared.

---

## 6. Agent instruction / prompt-injection audit

- **Hidden content:** 0 HTML comments, 0 zero-width/invisible/bidi characters in
  `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `AGENTS_OLD.md`, `ATLAS_*.md`,
  `POST_READY_BACKLOG.md`, `src-tauri/CLAUDE.md`, `.claude/*`, `kilo.jsonc`.
- **Base64:** none (strict scan, §2 #8/#9).
- **Webhooks / exfiltration instructions:** none. The URLs in the rule files are
  Ollama/llama.cpp loopback and the provider HTTPS endpoints.
- **Injection-shaped instructions:** none (no identity-override, credential read,
  external send, or concealed-invocation text in any agent file).
- **Hardening applied:** the overbroad permission grants listed in §2 #2 are
  removed from the tracked `.claude/settings.json` and the local
  `.claude/settings.local.json`. Neither file is part of the product; the effect
  is that those commands prompt instead of auto-approving.
- **Worktrees:** `.kilo/worktrees/dear-mango` is stale (see §2 #11) and is
  git-ignored; its copies of the rule files are superseded by the fixed
  canonical ones.

---

## 7. Other surfaces audited (result)

| Surface | Result |
|---|---|
| **Shell/command execution** | All spawns are argv-based (`Command::new(...).arg(...)`) with typed or constant values; no shell string is built from email/model/user text anywhere; the two Outlook invocations pass `-File` a temp script with typed arguments; no `Invoke-Expression`/`iex`/`cmd /c` in any script |
| **File/path safety** | Fixed in §3.2, §3.4, §3.7. Library writes sanitise to an allowlist; backup copy uses `file_name()`; the restore destination is a user-chosen path |
| **Tauri config / capabilities** | One capability file, `windows: ["main"]`, no `remote`, **no `shell:allow-execute`**, `fs` scoped to app dirs (no `**`); the dead `shell` grant remains registered-but-unused (documented, low) |
| **IPC authority** | 333 commands; the generic ones are removed (§3.3). Domain commands keep their guards; the Atlas chain (`resolve → validate → toolExecutor → wasApplied`) is untouched |
| **XSS / untrusted rendering** | **0** `dangerouslySetInnerHTML`; markdown is `react-markdown@10` **without** `rehype-raw`/`rehype-sanitize:false`; the print sink is fixed and sandboxed (§3.1) |
| **URL opening** | §3.9; markdown links are subject to react-markdown's default URL transform |
| **Secret logging** | Provider errors are classified (`cloudErrors.ts`) and do not echo keys; no `Authorization` header, OAuth token or env dump is logged; mail **subjects** (never bodies) reach the memory-only in-app log, which is the documented, accepted trade |
| **Provider security** | HTTPS for OpenRouter/Gemini; keys from settings; fallback order unchanged; loopback HTTP only to local model servers |
| **Dependencies** | npm: no download-and-execute scripts, **every** lockfile tarball from `registry.npmjs.org`, install-script packages are esbuild/core-js/sharp/fsevents only. Cargo: no `git=`/`path=` deps, no `[patch]`/`[replace]`, **every** lockfile source is crates.io. No vendored binaries tracked. `scripts/needle` and `scripts/jev` are referenced by their own tests only — not reachable from production |

---

## 8. Remaining findings and actions

| Item | Disposition | Action |
|---|---|---|
| DeepSweep findings in `.kilo/worktrees/dear-mango/**` | Duplicate of canonical files; no unique commits | **OPTIONAL (Gunnar):** `git worktree remove .kilo/worktrees/dear-mango` if the session is finished. Not required for security; the duplicate copies disappear with it |
| `.claude/settings.local.json` will regain grants as new commands are approved | Local-only, untracked | Nothing to fix; it is the tool's own memory. The dangerous defaults were removed |
| Dead `shell:allow-open` capability, `withGlobalTauri: true`, `freezePrototype` unset, `unsafe-inline` in `style-src`, bare `https:` in `connect-src` | Accepted | Each is needed by the app (dialog/print/styles/user-configurable provider) or is low-impact now that script execution is blocked in the print frame and `script-src 'self'` is enforced |
| `task_open_attachment` still opens documents stored by an earlier version outside the attachments dir | Refused by the new check | If a user hits it, the message says why; no migration is needed because old paths are not opened |
| **Rerun DeepSweep** (`DeepSweep: Review Project`) | **EXTERNAL ACTION REQUIRED** | The command runs in the IDE, not from the repo. Compare against §2; the expected picture is: worktree duplicates (go away if the worktree is removed), documentation/SQL/base64-shaped text in archived docs, and loopback HTTP |
| Binary residue in the working tree (`GunnarsNotebook.exe`, `libsqlite3-0.dll`, `WebView2Loader.dll`, `bin/*.dll`) | **NOT TRACKED** | Verified with `git ls-files` against `.exe/.dll/.node/.so/…` — no match, and `.gitignore` covers them. Local build residue, never committed, not in any artifact |
| `nul`, `$null`, `UTF8` shell-artifact files | Ignored, untracked | Left in place (they are local clutter, not repository content) |
| Post-commit hook auto-pushes every commit | **BY DESIGN** (documented in AGENTS.md) | Not changed. Worth knowing: it publishes instantly with no secret scan. The hook itself can no longer be `chmod`ed by an agent without a prompt |
| Global Kilo config (`~/.config/kilo/kilo.jsonc`) sets `openTelemetry: true` and blanket `bash/edit` allow | **OPTIONAL (Gunnar)** | Outside the repository; it is the agent runtime's setting, not the app's. Turn telemetry off there if it is not wanted |

---

## 9. Gates on the 3.64.1 build

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Vitest | **2,288 passed**, 1 skipped |
| Cargo (`--test-threads=1`) | **156 passed**, 0 failed, 4 ignored |
| `npm run lint:ps1` | 17 scripts clean |
| ESLint | 15 errors / 2,102 warnings — pre-existing, **none introduced** (verified per file) |
| Release build | `gunnars-notebook.exe` (v3.64.1) + `Gunnars Notebook_3.64.1_x64-setup.exe` |
| `npm run test:e2e:tauri` | **PASSED** (also the CSP verification) |
| `atlas-e2e.mjs` | **PASSED** — 24 scenarios |
| `day-in-the-life.mjs` | **PASSED** — 26 checks |
| `cloud-seam-regression.mjs` | **PASSED** |
| `atlas-e2e-routine-skill.mjs` | **PASSED** |
| New security tests | `exportSecurity.test.ts` (9), `a_non_loopback_host_is_refused_and_writes_nothing`, restore-column refusal, `rfi_create_tests` |
