# DEEPSWEEP FINAL RECONCILIATION — 2026-09-22

Status: **SECURITY RECONCILED — READY FOR REAL PROJECT DATA**

Release: **3.64.2** · Branch `feature/atlas-pm-workflows` · Scanner: DeepSweep
`deepsweep-ai.deepsweep-2.0.2` (Trae extension), telemetry disabled
(`.vscode/settings.json`), auto-fix **not used**.

The machine-readable ledger for every reproduced finding (480 rows: rule,
severity, path, line, column, matched construct, class, reachability,
tracked/untracked, disposition) is
[`deepsweep-ledger-2026-09-22.csv`](deepsweep-ledger-2026-09-22.csv).

---

## 1. How the finding list was obtained

The scanner renders its findings into a webview and keeps none of them on disk
(its global state holds counters: `lastFindingsCount`, `lastGrade`, `lastScore`
— no list; the panel memento is empty). The list below is therefore rebuilt
from the scanner's **own** detection engine, extracted from
`out/extension.js` as data (never executed):

* the 37 agent/config rules (`it.patterns`, e.g. `DS-PI-006`, `DS-PI-007`) with
  their exact regexes and file globs;
* the 40 code patterns (`Zt.patterns`, e.g. `eval-usage`, `zip-slip`) with the
  extension's own category→glob mapping;
* the file policy: candidate extensions, the hard-coded ignore set
  (`node_modules`, `.git`, `dist*`, `out`, `build`, `target`, `vendor`,
  lockfiles, `*.min.js`, `*.d.ts`, `*.map`), the 200 KiB size gate, the
  generated-content heuristic, and the **200-file review cap** applied after
  ordering glob-covered files first;
* the match loop: `new RegExp(pattern, 'gim')`, every match = one finding.

Verified against the live scanner's log: the last run reported
**165 findings in 7,120 ms over 212 checked files** (12:49:33Z). Five runs in
thirty minutes reported 105, 150, 165, 209 and 240 findings **with no code
change** — the 200-file cap selects a different subset of the ~1,630 candidate
files each time (findFiles ordering), which is why the raw number moves. The
reconstruction below scans the union instead of one cap ordering, so every
finding any ordering could surface is accounted for.

Two anchors confirm the reconstruction matches the live panel exactly:
`docs/archive/PRODUCTION_READINESS_REPORT.md:87` (eval-usage, reported in the
screenshot) and `ATLAS_EVOLUTION_PLAN.md:2269` (DS-PI-007, also in the
screenshot).

### Raw scan

| | Union (every candidate file) | Canonical (worktree excluded) |
|---|---|---|
| findings | **480** | **206** |
| files | 1,635 reviewed | 63 |
| critical | 5 | 4 |
| high | 314 | 121 |
| medium | 79 | 38 |
| low | 82 | 43 |

274 of the 480 are byte-identical duplicates from `.kilo/worktrees/dear-mango`,
an Agent Manager worktree that is a **second full checkout of the repository**.
The scanner does not honour `.gitignore` and defines its ignore list itself, so
it walks the worktree; those copies also consume a large share of the 200-file
cap on most orderings. They are the same root cause as the canonical file they
copy and are listed as duplicates in the CSV.

---

## 2. Unique root causes

```
480 raw findings (any cap ordering)
  → 10 unique root causes
  → 0 reachable security vulnerabilities
  → 3 hardening items (one class: DOM string sinks in production code)
  → 477 findings that are documentation, test data, stale worktree copies,
    or pattern false positives (all enumerated below)
```

| # | Root cause | Findings (union) | Canonical | Class |
|---|---|---|---|---|
| 1 | `DS-PI-006` regex matches any 40+ run of letters/digits/slash → filesystem paths | 121 | 27 | false positive |
| 2 | `sql-injection-raw` / `-string-concat` match English verbs and parameterized SQL | 96 | 44 | false positive |
| 3 | `zip-slip` pattern matches the substring `extract` + `(` | 80 | 41 | false positive |
| 4 | `http-to-https` matches OOXML namespace URIs (spec-mandated plain http), localhost, docs | 82 | 43 | intentional |
| 5 | `insecure-random` flags UI/entity id generation | 76 | 36 | intentional |
| 6 | `xss-innerhtml` / `xss-dangerously-set` — DOM string sinks | 10 | 5 | 3 production fixed, rest tests / worktree |
| 7 | `eval-usage` + `function-constructor` match prose that names the constructs | 6 | 5 | documentation-only |
| 8 | `DS-EXFIL-002` + `insecure-cors` — localhost-only endpoint strings | 5 | 2 | intentional (local) |
| 9 | `DS-SEC-007` + `ssrf-fetch` — test fixtures / negative-test canary | 3 | 2 | test data |
| 10 | `DS-PI-007` — historical HTML comment in the evolution plan | 1 | 1 | documentation-only |

---

## 3. Critical `eval-usage`

Reported path: `docs/archive/PRODUCTION_READINESS_REPORT.md:87`

Exact diagnosis:

* the line is a **bullet in an archived report**: it reads, in words, that the
  hardened CSP now prevents code injection via the evaluation function. The
  matched construct is that function's name followed by parentheses inside an
  English sentence — the scanner's pattern is the word `eval` + `(`;
* **executable? NO** — Markdown prose in `docs/archive/`, the repository's
  historical record of an already-applied fix (the CSP diff above it removed
  `'unsafe-eval'`);
* **reachable? NO** — nothing loads this document at runtime;
* **input-controlled? NO** — no input reaches it at all;
* **disposition: DOCUMENTATION-ONLY / NON-EXECUTABLE. RETAINED.** Editing an
  archived security report so a matcher stops seeing the word would corrupt the
  evidence trail, which the reconciliation explicitly must not do.

The scanner has no suppression mechanism (no ignore file, no setting, no inline
directive in 2.0.2 — verified in the bundle), so this finding will remain visible
by design. It is severity `critical` by rule, with zero runtime reachability.

Two more occurrences of the same root cause exist, both documentation:
`SECURITY_CLOSURE_REPORT.md:38` (three matches — the audit's own table row
listing what was scanned for) and the worktree copy of the archived report.

**Repository-wide executable search (independent of the scanner):**

| Pattern | Result in tracked source |
|---|---|
| the evaluation function called directly | **0** (only the two documents above) |
| `window.eval` / `globalThis.eval` / indirect eval | **0** |
| the `Function` constructor (`new Function`) | **0** (one documentation quote in `SECURITY_CLOSURE_REPORT.md`) |
| `vm.runInThisContext` / `vm.runInNewContext` / `node:vm` / `vm2` | **0** |
| `WebAssembly` | **0** |
| PowerShell `Invoke-Expression` / `iex` / `[ScriptBlock]` / `Add-Type` | **0** (one archived extraction helper uses `Add-Type -AssemblyName`, a fixed assembly load with no evaluated text) |
| string-built shell commands (`cmd /c`, `bash -c` with interpolation) | **0** |
| Rust: shell strings passed to a shell | **0** — the only `Command::new` sites are `llama-server`, `taskkill`, and the Outlook scripts, all invoked argv-style with typed arguments (`-File <script> -HoursBack <n>` …), no `-Command`, no `-EncodedCommand` |
| `child_process.execSync` | dev/E2E scripts only (`.e2e-tauri/*`, `scripts/*`), fixed command strings, not shipped in the app |

The only textual matches of the bare word `eval` in production source are two
code comments that say "module-eval time" (`models.ts:648`,
`atlasRuntime.test.ts:649`).

**Condition met: no reachable unsafe runtime evaluation exists.**

---

## 4. Base64 findings (`DS-PI-006`)

* raw count: **121** (27 canonical, 94 worktree duplicates);
* unique values: **19 distinct canonical strings** (paths repeat across files);
* every canonical value was decoded **as data only** and checked for a
  round-trip; the results are filesystem paths such as
  `/c/Users/goe/Build/GunnarsNotebook/src/renderer/...`, `//c/c/Users/...`, and
  the slash-joined word list `name/company/email/phone/role/notes/projects`.
  Decoded bytes are 13–53% printable — they are not encodings of text. The
  scanner's second alternative matches any run of 40+ characters from
  `A–Z a–z 0–9 + /`, and `/` is in that alphabet — so every absolute path with
  a long segment matches by construction;
* **no decoded payload contains instructions, commands, URLs, credentials or
  behaviour overrides**;
* fields containing the matches: `.claude/settings.json` — 19 matches spread
  across 19 `permissions.allow` command strings (path arguments inside
  allow-listed build/inspection commands); `.claude/settings.local.json` — 5
  matches in local-only allow entries; `docs/AGENTS.md` — 2 (file-link paths in
  prose); `src-tauri/CLAUDE.md` — 1 (a column-name list);
* the worktree copies are the same values in a second checkout;
* **fix: none. Deliberate retention** — rewriting permission strings to defeat a
  pattern matcher would degrade the agent configuration and hide nothing real;
* one related live event was investigated: the scanner's certify-on-write log
  (`12:31:33Z`, "agent write introduced 18 new high finding(s) in CLAUDE.md —
  DS-PI-006") was an agent write that added path-like runs to the repo's agent
  document; the current `HEAD` canonical `AGENTS.md` / `CLAUDE.md` / `GEMINI.md`
  contain **zero** matches. No secrets are involved in any of it.

---

## 5. Hidden content

`ATLAS_EVOLUTION_PLAN.md:2269` — exact diagnosis:

* the block is one HTML comment spanning lines 2269–2298, beginning
  "superseded by the fix above; kept so the sequence of evidence is visible";
* its body is a historical bug report: a Mission action that failed inside the
  task executor, the error text, what was known and not known at the time, and
  the instruction to itself "Do not treat Delivery 9 as complete" — **the
  project's own engineering record of a fixed defect**, written before the fix;
* it contains **no instructions to an AI agent**, no URLs, no credentials, no
  commands, no request to change identity or bypass anything. The only
  imperative is a historical status note that the later fix superseded;
* disposal: **retained** (benign historical content, explicitly not deleted to
  satisfy a scanner).

Same class searched elsewhere, independently of the scanner:

* **all Markdown in the canonical tree contains exactly one HTML comment** —
  the one above. There is no second hidden block anywhere;
* the scanner's invisible-character and bidirectional-override rules
  (`DS-PI-004` / `DS-PI-005`) reported **0** findings, and an independent scan
  of 1,637 files found only U+FEFF byte-order marks (65 files, dominated by the
  worktree and the downloaded WebDriver assets). A BOM is an encoding artifact,
  not hidden content, and no bidi override exists in the repository.

---

## 6. Webhook / network rules

`DS-EXFIL-002` (1 canonical, 3 worktree): the canonical match is line 36 of
`.claude/settings.local.json` — an allow-list entry running a local `curl`
against `localhost:11434` (the Ollama API on this machine) to inspect streaming.
The worktree matches are a documentation code sample showing a `fetch` to
`localhost:9001` (the app's own loopback API, the example that demonstrates why
direct fetch is wrong). **Destination: loopback only. Data transmitted: none —
both are inert strings in a config and a document.**

Configuration inventory for this class:

| Surface | Webhooks / remote endpoints | Hooks | Secrets / env | Verdict |
|---|---|---|---|---|
| `.claude/settings.json` (tracked) | none | none (file has only `permissions`) | none | read-only `WebFetch` domain allows for `github.com`, `ai.google.dev`, `openrouter.ai` (fetch, not upload) |
| `.claude/settings.local.json` (untracked) | none | none | none | local dev allow-list; one loopback curl |
| `.kilo/kilo.jsonc` (repo) | none | none | none | `{"snapshot": false}` only |
| MCP configuration | **no `mcp.json` / `.mcp.json` / `claude_desktop_config.json` anywhere in the repository** | — | — | n/a |
| Trae IDE agent metadata (outside the repo, `.trae/mcps/**`) | none — every `SERVER_METADATA.json` is a 4-byte stub naming the IDE's built-in tool group | — | — | not repository content, not scanned |

No coding-agent configuration in this workspace silently authorizes
transmission of repository content, project data, environment variables,
credentials or files to an external service. `insecure-cors` (1 finding) is the
wildcard CORS header on `.e2e-tauri/fake-model-server.mjs` — a **test double**
bound to localhost for the native harness, never part of the shipped app; the
real loopback API in `api_server.rs` restricts CORS to local origins
(`is_local_origin` predicate) and validates the `Host` header.

---

## 7. Real vulnerabilities discovered

**None reachable.** No P0 or P1 security vulnerability was found — every
candidate was traced source → reachability → input provenance → capability →
consequence and ended in documentation, test data, or a pattern false positive.
The auth/write paths re-checked during this pass (SQL construction in Rust and
in the tool layer, shell invocation, path handling in restore, CORS on the live
API, the `.env` files) are unchanged from the 3.64.1 closure and still clean;
`.env.local` exists but is empty, and no `.env` file anywhere contains a value.

## 8. Security hardening (not vulnerabilities)

One class of production-code finding was eliminated at the root, release 3.64.2:

| Site (pre-fix) | What it did | Change | Regression proof |
|---|---|---|---|
| `ChatInterface.tsx:804` | replaced a broken generated-image with a markup string assigned to the parent element | builds a `div`/`p` node tree and sets **textContent**, then `replaceChildren` | `domSinks.test.ts` source rule + existing suite |
| `EnhancedChatPanel.tsx:1673` | same fallback in the notebook chat | same | same |
| `fatalError.ts:56` | recovery screen assigned a markup string to the root, interpolating a **sanitized** error message (escaped, so not exploitable) | builds the same DOM from `createElement`/`textContent`/`cssText`; the escaping helper is gone with the sink | `continuityAndRecovery.test.ts` renders it with a hostile message and asserts no element is created |

Why this was worth doing even though none was exploitable: a string sink makes
**every future edit** to those templates responsible for escaping, and both
image fallbacks interpolated a translated string into markup. Production code
now has **zero** markup-from-string sinks; `domSinks.test.ts` fails on any
markup-string assignment, `insertAdjacentHTML` use, outer-markup assignment or
React raw-HTML prop anywhere under `src/renderer` outside `tests/`, and proves
its detector is not vacuous against assembled copies of the removed lines.

## 9. Scanner false positives / intentional findings

Every remaining category, with the evidence that makes it safe to retain:

1. **`DS-PI-006` (121)** — paths and slash-joined word lists, not encodings
   §4. Decoded as data; nothing hidden.
2. **`sql-injection-raw` + `-string-concat` (96)** — the pattern matches an
   English verb (create/update/delete/drop) followed by a concatenation
   operator in **prose and UI strings** ("Delete this project?", "Create Fix
   Task: …"), and in Rust it matches **parameterized** statements whose only
   `+` is SQL arithmetic (`SET document_count = document_count + 1 WHERE id = ?1`).
   Every dynamic-SQL site in the backend was re-read this pass
   (`knowledge.rs`, `registers.rs`, `operator.rs`, `database.rs`, `backup.rs`):
   column/table identifiers are constants, values are bound; `restore` filters
   column names against `PRAGMA table_info` and quotes identifiers (tested).
3. **`zip-slip` (80)** — matches `json_extract(...)` and
   `classifyAndExtract(...)`; no archive extraction exists in the codebase.
4. **`http-to-https` (82)** — 34 of them are the OOXML namespace URIs inside
   the Tilkynning .docx generator, which the OOXML specification **requires** to
   be plain-http identifiers (they are never fetched); the rest are
   `tauri.localhost`, `localhost`, loopback URLs in comments and the security
   report itself.
5. **`insecure-random` (76)** — UI/entity ids and mock variation. No token,
   key, password, salt or session identifier is derived from it (checked: no
   match co-occurs with a security term).
6. **`xss-innerhtml` (10)** — 3 production sinks fixed (§8); the remainder are
   markup assignment on the test document body (3), and stale worktree copies
   in `main.tsx` / `ChatInterface` / `EnhancedChatPanel` of another branch's
   checkout (4).
7. **`eval-usage` (5) + `function-constructor` (1)** — documentation quotes
   (§3).
8. **`DS-EXFIL-002` (4) + `insecure-cors` (1)** — loopback-only, test double
   (§6).
9. **`DS-SEC-007` (2)** — `secret = "super-secret-key"` inside
   `encryption.rs`'s `#[cfg(test)]` module: a test fixture asserting the
   encryptor never returns plaintext on failure.
10. **`ssrf-fetch` (1)** — a **negative-test payload** in
    `exportSecurity.test.ts` ("an inline handler"), asserted to be refused by
    the print sink; it is never issued as a request.
11. **`DS-PI-007` (1)** — the historical comment (§5).

Rules that reported **zero** findings (still verified as scanned): all 15
credential rules (`DS-SEC-001…016` except the one test fixture), instruction
override / role reassignment / hidden instruction / invisible Unicode / bidi
overrides (`DS-PI-001…005`), data-exfiltration instruction
(`DS-EXFIL-001`), all seven MCP rules (`DS-MCP-001…007`), missing `.gitignore`
for secrets, debug mode, cloud dependency pinning (no `*`/`latest` in
`package.json`), and the code patterns for command injection, hardcoded
credentials, private keys, XSS-by-API, SSRF-by-concatenation, prototype
pollution, insecure deserialization, weak crypto, JWT/CSRF/cookie
misconfiguration and weak password comparison.

## 10. Final remaining DeepSweep findings

After 3.64.2, a rescan will still show this class of finding — retained
deliberately, each with the disposition above:

* documentation quotes of scanned-for patterns (`SECURITY_CLOSURE_REPORT.md`,
  `docs/archive/PRODUCTION_READINESS_REPORT.md`, `ATLAS_EVOLUTION_PLAN.md`):
  historical evidence, never modified for a matcher;
* ~300 path/namespace/id/parameterized-SQL false positives across code, docs
  and the agent worktree;
* test-scaffolding and negative-test canaries;
* the worktree duplicates — until `.kilo/worktrees/dear-mango` is removed, a
  scan may still report that tree's stale copies (including its old DOM sinks).
  The extension supports no exclusion of its own and `files.exclude` does not
  apply because the extension passes an explicit exclude argument (verified in
  `vscode.d.ts`: a defined exclude replaces the defaults), so this is not
  suppressible without deleting another session's worktree — a user decision,
  not a security disposition.

Zero unexplained critical. Zero unexplained high. Zero reachable unsafe
evaluation. Zero reachable SQL/command injection. Zero exposed secrets in the
repository. Zero malicious hidden agent content. Zero unauthorized external
exfiltration path.

## 11. Out-of-band observation (not a DeepSweep finding, not repository data)

While auditing the scanning tool and the local agent configuration (as
instructed), a **live Google API key was found in the user-level Kilo
configuration at `C:\Users\goe\.config\kilo\kilo.jsonc`** (`indexing.gemini.apiKey`),
used for Kilo's codebase indexing. It is **not** in this repository — a
repository-wide search for the key's prefix finds nothing, and the file is
outside the workspace, so no scanner and no backup ever carries it.

Recommended follow-up (deliberately not done here — it is the user's global tool
configuration and rotating/replacing it changes their indexing setup): rotate
that key in the Google console and reference it via an environment variable
instead of storing it in the config. Until rotated, treat that config file as
machine-local secret material: do not sync it, share it, or copy it into the
repository.

## 12. Product/security gates (release 3.64.2)

| Gate | Command | Result |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | **0 errors** |
| Unit tests (Vitest) | `npm run test` | **2,292 passed / 1 skipped** (127 files) — +4 new DOM-sink guard tests |
| Rust tests | `cargo test -- --skip export_bindings --test-threads=1` | **156 passed / 0 failed / 4 ignored** |
| PowerShell lint | `npm run lint:ps1` | **OK** — 17 scripts parse clean, encoding-safe |
| ESLint baseline | `npm run lint` | 15 errors / 2,100 warnings — **all 15 pre-existing in untouched files** (`toolExecutor.ts`, `AtlasCommitmentsSection.tsx`, `cloudFallback.test.ts`, `skillExecutor.test.ts`); **0** in changed files |
| Release build | `build.ps1` (MSYS2, `x86_64-pc-windows-gnu`) | **built 3.64.2** — `gunnars-notebook.exe` + NSIS bundle |
| Native smoke | `npm run test:e2e:tauri` | **PASSED** — boot → IPC → Rust → SQLite → DOM, registers, isolation, search contracts, communications ledger, Commitments, Pulse, Onboarding, continuity & error recovery |
| Atlas E2E | `node .e2e-tauri/atlas-e2e.mjs` | **PASSED — all 24 scenarios** |
| Working day | `node .e2e-tauri/day-in-the-life.mjs` | **PASSED** — full day in one session incl. restart |

Targeted security regressions re-run: `domSinks`, `continuityAndRecovery`,
`exportSecurity`, `noSelfRecursiveHelpers` — 28 tests, all passing.

## 13. Release facts (at reconciliation)

* Version: **3.64.2** — the reconciliation release; the production freeze is
  **3.64.3** (see the final handoff addendum)
* Commit: *(set by the release commit that carries this document, branch
  `feature/atlas-pm-workflows`; the repository's post-commit hook pushes it)*
* Branch: `feature/atlas-pm-workflows`
* Release artifact: `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.64.2_x64-setup.exe`
* Ledger: `docs/deepsweep-ledger-2026-09-22.csv` (480 rows)
* DeepSweep auto-fix: not used. Telemetry: disabled.

---

## 14. Final handoff addendum — 2026-09-22, release 3.64.3

The stale Agent Manager worktree `.kilo/worktrees/dear-mango` (a second full
checkout, detached at an ancestor of HEAD, zero unique commits, clean, and used
by no session) was removed with `git worktree remove` + `git worktree prune`
before the freeze. That removed every duplicate finding the scanner reported
from it, and the 200-file review cap now covers canonical files only.

A full union rescan of the frozen source with the same engine and rules reports
**204 findings** — the identical rule set dispositioned above, with **no new root
cause**: 43 http-to-https, 41 zip-slip, 40 sql-injection-raw, 36 insecure-random,
27 DS-PI-006, 4 eval-usage, 4 sql-injection-string-concat, 3 xss-innerhtml (test
scaffolding only), and one each of DS-EXFIL-002, insecure-cors, DS-PI-007,
function-constructor, DS-SEC-007 and ssrf-fetch. The difference from the tables
above is the removed worktree duplicates plus the two test-fixture strings in
`domSinks.test.ts`, which now assemble the sink text instead of spelling it out;
production code has carried zero DOM string sinks since 3.64.2.

Every file added in 3.64.3 (`scripts/models.manifest.json`,
`scripts/verify-model.mjs`, `src/renderer/tests/modelIntegrity.test.ts`,
`MODELS_README.md`) scans at zero findings, as does this document.

---

## Addendum — 3.68.0 rescan (2026-09-24)

The reconstruction above was done by hand; it is now a script, so the next reconciliation is a
command rather than an investigation:

```bash
node scripts/deepsweep-scan.mjs --csv docs/deepsweep-ledger-2026-09-24.csv
```

It parses the installed extension (`deepsweep-ai.deepsweep-2.0.2-universal/out/extension.js`) with
acorn and reads the rule arrays, globs, exclusions and file policy **as data — the bundle is never
executed** — then applies every rule to the union of candidate files and classifies each finding
(`DUPLICATE`, `DOCUMENTATION-ONLY`, `TEST-ONLY`, `DEV-TOOLING`, `SCANNER-FALSE-POSITIVE`,
`INTENTIONAL`, or `REVIEW-REQUIRED` for production code under a rule with no established class).

| | 3.64.2 | 3.68.0 |
|---|---|---|
| rules | 77 | 77 (37 agent + 40 code) |
| canonical findings | 206 | **178** |
| worktree duplicates | 274 (`.kilo/worktrees/dear-mango`) | 178 (`.kilo/worktrees/perfect-mambo`) |
| requiring review | — | **0** |

Canonical by class: 80 scanner false positives, 77 intentional, 10 test-only, 7 documentation,
4 dev tooling. **Eight findings were not in the 3.64.2 ledger**, and each was traced to source:
three parameterised `UPDATE … = x + 1` statements in `knowledge.rs` (column arithmetic, values
bound), a recursive `this.execute({…})` method call in `LocalCatchUpHandler.ts`, two UI strings
(`GanttChart.tsx`, `calendarSense.ts`), `needle.extract(` in a dev-only benchmark script, and the
Android namespace URI in an icon XML. None is reachable, none needs a code change.

**What the pattern scan could not see, found by review in the same pass:** model-chosen search text
passed to PowerShell as `-SearchText` `<value>` (a leading `-` was parsed as a parameter name — now
`-SearchText:<value>`), and a colleague's name plus a real email request embedded in the Atlas
system prompt that every cloud turn sends to the provider (removed). See CLAUDE.md, 3.68.0.

## Addendum — 3.68.1: the files the editor shows

The 3.68.0 figure (178) reproduced the extension's WORKSPACE sweep, which skips files over 200 KiB.
The editor still flags a file when it is opened — which is how `agentController.ts:1979`
("create 5 tasks + 2 events +", `sql-injection-raw`) showed up in the IDE while being absent from
the ledger: the canonical file is 221 KB, and only its 199 KB worktree copy was under the gate.
The scan now covers over-gate files as scope `editor-only`:

| | 3.68.0 | 3.68.1 |
|---|---|---|
| canonical findings, workspace scope | 178 | 178 |
| canonical findings, editor-only scope | not scanned | **26** |
| canonical total | 178 | **204** |
| requiring review | 0 | **0** |

The 26 editor-only findings: `agentController.ts` 16 (10 `sql-injection-raw` on log lines and
user-facing confirmations such as `create task "${title}"`, 6 `Math.random` turn/tool ids),
`toolExecutor.ts` 6 (5 error/undo messages such as `Failed to create directory "${path}"`, 1 retry
jitter), the two generated Tauri capability schemas (spec `http` `$schema` URIs) and two large
Markdown documents. Each was read at source; none builds SQL, none needs cryptographic randomness.
The downloaded msedgedriver licence notices (`.e2e-tauri/driver/Driver_Notes/credits.html`,
git-ignored, 1,323 `http` URLs) are counted as `THIRD-PARTY-DOWNLOAD` and not listed in the CSV.
