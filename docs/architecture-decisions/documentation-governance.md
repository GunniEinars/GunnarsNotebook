# Documentation Governance — One Source of Truth

> **STATUS: PROPOSED — NOT APPROVED.**
> This file recommends a documentation architecture. It does **not** edit `AGENTS.md`,
> `CLAUDE.md`, `GEMINI.md`, `README.md` or any nested instruction file.
>
> Baseline: `404f418f8ed1e599300df372f5ed923af403be94`

---

## 1. The problem, measured

The three root instruction files are parallel copies, not adapters. The measurements below are from
the **working-tree** versions at the time of this pass (the seven pre-existing documentation edits
are present and uncommitted; the baseline commit's versions may differ by those edits):

| File | Lines | SHA-256 (first 16) | Role claimed by the file |
|---|---:|---|---|
| `AGENTS.md` | 5,974 | `941201DB34EAB377` | “Single source of truth”; “AGENTS/GEMINI mirror this file” |
| `CLAUDE.md` | 6,037 | `FD1CE4E7E250D90B` | Contains the 15 §0 invariants; the AGENTS header says the shorter §0 defers to this file |
| `GEMINI.md` | 5,514 | `B6D06D119546891E` | Mirror |

Pairwise line differences (this pass, `Compare-Object`):

- `AGENTS.md` vs `CLAUDE.md`: **1,501** differing lines.
- `AGENTS.md` vs `GEMINI.md`: **650**.
- `CLAUDE.md` vs `GEMINI.md`: **923**.

So the claim that two are “mirrors” is false at the line level, and the three disagree on current
architecture facts. `README.md` is current (installed v3.79.36, schema 42) but is a fourth narrative
copy rather than a pointer.

The root cause is not carelessness. Each release added a large “## vX.Y.Z — …” section to all three
files, while the top-of-file facts (schema, tool counts, tab counts, branch, worker status) were
hand-edited at different times. A file that is both a **doctrine** and a **release log** cannot stay
current in three copies.

---

## 2. Specific conflicts at the baseline

| # | Claim | Where | Actual | Type |
|---|---|---|---|---|
| DOC-01 | SQLite **schema v39** | `AGENTS.md:81`, `GEMINI.md:81` | Schema **42** (`database.rs`; README) | Stale fact |
| DOC-02 | SQLite **schema v28** | `CLAUDE.md:162` | Schema **42** | Stale fact |
| DOC-03 | **127** chat tools, **104** local, **23** cloud-only | `AGENTS.md:1483-1484`, `CLAUDE.md:2027-2028`, `GEMINI.md:1483-1484` | **128** advertised (`toolSchemas.ts` count); local ~105, cloud ~23 (measure before publishing) | Stale count |
| DOC-04 | “What is deliberately **cloud-only** (26)” | `AGENTS.md:1496`, `CLAUDE.md:2040`, `GEMINI.md:1496` | Contradicts the “23” five lines above in the same section | Internal contradiction |
| DOC-05 | “**No workers**. No blanket Mission permissions.” | `CLAUDE.md:55` (and the §0 list) | JARVIS Phase B has **three read-only cloud workers**; `jarvis/types.ts:715` `maxWorkers: 3`; installed v3.79.34 | Direct contradiction |
| DOC-06 | “there is no worker pool, queue or Mission executor” | `AGENTS.md:5134-5135` | The same file later says “JARVIS Multi-Worker is installed” (`:5170`) and documents the Phase B engine | Internal contradiction |
| DOC-07 | Telegram chat **never runs** `checkTurnClaim` | `AGENTS.md:1086, 2398`; `CLAUDE.md:1167, 2942`; `GEMINI.md:1086, 2398` | `api_server.rs:842` calls `renderer_bridge::verify_execution_claim` | Stale fact |
| DOC-08 | “19 project tabs” | `AGENTS.md:3371`, `CLAUDE.md:3740`, `GEMINI.md:3371` | **23** `TabsTrigger` values in `ProjectDetail.tsx` | Stale count |
| DOC-09 | `feature/atlas-pm-workflows` is the next branch | `AGENTS.md:18-19`, `CLAUDE.md:19`, `GEMINI.md:18-19` | The B2/B3 line is the current work; the branch is historical/superseded | Stale roadmap |
| DOC-10 | `project_briefs` is used by the dashboard/observation | discovery D-08; root files describe the brief as current | `livingProjectBrief.ts` says the brief is a **transient projection**; `project_briefs` is legacy read-only | Ambiguous ownership |
| DOC-11 | `AiAuditPanel` is the audit surface | `AGENTS.md` / `CLAUDE.md` key-files sections | The mounted component is `AiActionsPanel.tsx`; `AiAuditPanel.tsx` does not exist | Stale path |
| DOC-12 | `src-tauri/src/commands.rs` | `.claude/settings.json` allowlist | The file does not exist; commands are in `src-tauri/src/commands/` | Stale path |
| DOC-13 | Root `AGENTS.md` is the master, while `docs/AGENTS.md` says “refer to the master AGENT file” | `docs/AGENTS.md:5-6` | Two precedence claims; `docs/PROJECT_RULES.md:6` also says it takes precedence | Nested authority conflict |
| DOC-14 | The three root files are “single source of truth” / mirrors | headers | They differ by 650–1,501 lines | False invariant |
| DOC-15 | B2/B3 status is absent from the root files | all three | The discovery/decision work exists only under `docs/` | Missing current phase |
| DOC-16 | The offline JARVIS / v3.79.37 preparation status is scattered across long sections | all three | README has the clearest status; the root files are release narratives | Duplication |
| DOC-17 | The date/money/encoding rules are repeated with slightly different wording | all three | The rules are real and important; the copies drift | Duplication |
| DOC-18 | “No workers” is a §0 invariant, so a reader who stops at §0 gets a false architecture | `CLAUDE.md:55` | JARVIS workers exist | Safety-relevant contradiction |
| DOC-19 | Root files mix **current facts**, **historical release notes**, **rules**, and **roadmap** | all three | A reader cannot tell which section is authoritative for today | Structural |

**The most dangerous conflicts are DOC-05/DOC-18 and DOC-07**, because an agent that trusts them
will either remove the JARVIS worker pool as “forbidden architecture” or fail to add a claim check
to Telegram because it believes one already exists.

---

## 3. Options

### Option 1 — Keep three copies, generate them

A script renders all three from one source, with tool-specific preambles.

**Pros:** each tool gets its native filename; no missing include.
**Cons:** tool-specific preambles differ; generation adds a build step and a stale-generated-file
failure; the release-note accretion remains; three files still load into three contexts.
**Verdict:** rejected as the primary model. A generator is a possible transition aid, not the end
state.

### Option 2 — One canonical instruction file + thin adapters

Choose one file as the **only** hand-edited doctrine/safety/coding source. The other two become
short adapters (≤100 lines) that name the canonical file and contain only tool-specific mechanics
(e.g. how Claude Code loads files, how Gemini reads the repo).

**Pros:** one doctrine; no drift; each tool still has its expected filename; easy to review.
**Cons:** a tool that does not follow a pointer may miss the detail; the adapter must be clear.
**Verdict:** recommended.

### Option 3 — Current-state architecture index + thin adapters

Separate **current facts** (schema, tools, routes, stores, runtime matrix, release identity) from
**rules** (invariants, safety, coding). The facts are a small, generated/checked document; the rules
stay in the canonical instruction file.

**Pros:** facts are checkable and date-stamped; rules are stable; release notes move out; the
“which section is current?” problem disappears.
**Cons:** two documents to link, not one; a guard is needed.
**Verdict:** recommended **together with Option 2**. This is the smallest structure that makes
staleness detectable.

### Option 4 — Delete two files

**Pros:** zero duplication.
**Cons:** Claude Code auto-loads `CLAUDE.md`; Gemini/Cursor use `GEMINI.md`/`AGENTS.md`; a missing
file means the agent runs without the safety rules. **Verdict:** rejected.

---

## 4. Recommended governance (PROPOSED)

> **One instruction source: `CLAUDE.md`. One current-state architecture source:
> `docs/ARCHITECTURE.md`. `AGENTS.md` and `GEMINI.md` become thin adapters. `README.md` remains the
> release-identity page. Historical release narratives move to `docs/releases/`.**

Why `CLAUDE.md` as the instruction source:

- it already contains the 15 §0 invariants and the safety/coding rules;
- Claude Code auto-loads it, so the most detail-rich agent path gets the rules;
- the other tools can follow an explicit pointer;
- choosing `AGENTS.md` instead is defensible (it is the vendor-neutral name and the file this
  environment loads), but it currently has the same stale facts and a shorter §0. **The owner may
  choose `AGENTS.md` as canonical instead; the adapter structure is the same.** The important
  property is **one** hand-edited doctrine file, not which filename wins.

Why a separate `docs/ARCHITECTURE.md`:

- schema/tool/route/store counts are **facts**, not doctrine; they change every release;
- a small, checked file can be updated in one place and referenced by all three;
- it can carry a date and a “generated/verified against baseline” line;
- it stops the root files from becoming a 6,000-line release log.

### 4.1 What goes where

| Document | Contents | Who edits |
|---|---|---|
| `CLAUDE.md` | §0 invariants, safety/authority rules, coding patterns, build rules, definition of done, pointers | Human, rarely |
| `docs/ARCHITECTURE.md` | Current schema version, tool counts, route/page/tab counts, runtime matrix, store ownership, B2/B3 status, release identity, “last verified” | Human/script, every release |
| `AGENTS.md` | ≤100-line adapter: tool preamble, “read CLAUDE.md + docs/ARCHITECTURE.md”, precedence order | Human, rarely |
| `GEMINI.md` | Same adapter, Gemini-specific preamble | Human, rarely |
| `README.md` | Installed release, hashes, what this is, links | Human, every release |
| `docs/releases/` | Historical “## vX.Y.Z — …” narratives, clearly labelled historical | Human, append-only |
| `docs/AGENTS.md`, `docs/PROJECT_RULES.md`, `docs/PROJECT_CONTEXT.md` | Appendices/historical; **no precedence claim** | Human, rarely |

**Precedence (proposed):**

1. The user's current instruction.
2. `CLAUDE.md` (or the owner-chosen canonical instruction file).
3. `docs/ARCHITECTURE.md` for current facts.
4. `README.md` for release identity.
5. Everything under `docs/` marked historical is context, not instruction.

`docs/PROJECT_RULES.md` must lose “the rules take precedence” unless it is merged into the
canonical file. Two files cannot both take precedence.

---

## 5. Migration strategy (PROPOSED, not executed)

1. **Freeze the current files** by hash in the migration PR description. Do not edit them in the
   same change as the first architecture index.
2. **Create `docs/ARCHITECTURE.md`** with:
   - baseline commit and date;
   - schema version (42) and the migration mechanism;
   - advertised tool count (128), local/cloud split (measure, do not copy 104/23);
   - page count (23) and `ProjectDetail` tab count (23);
   - runtime matrix (chat, loop, JARVIS workers, Telegram, Outlook);
   - store ownership table (which store owns what: projects, tasks, registers, decisions,
     communications, email_intel, activity, proposals, artifact, app_state);
   - B2/B3 status and the decision-package links;
   - “last verified” line with the command that produced each fact.
3. **Move the release narratives** from the three root files to `docs/releases/ATLAS_RELEASES.md`
   (or one file per major line). Add a top banner: “Historical record. Not current architecture.
   Current facts: docs/ARCHITECTURE.md.” Do not delete the historical content; move it with a
   pointer.
4. **Trim `CLAUDE.md`** to doctrine + safety + coding + pointers. Keep every rule that changes
   behaviour; drop only duplicated release narrative and duplicated counts. Amend §0 invariant 13:
   - from “**No workers.**”
   - to “**One worker pool (JARVIS), read-only workers, parent-only writes.** No second worker
     pool, queue or Mission executor.”
   This is the minimum truthful correction; it preserves the original intent (no second agent
   system) while matching the installed Phase B.
5. **Correct the stale facts** listed in §2 (schema, tools, tabs, branch, Telegram claim,
   `project_briefs`, `AiActionsPanel`, `.claude/settings.json` path).
6. **Replace `AGENTS.md` and `GEMINI.md`** with adapters:
   - allowed headings only: “Read this first”, “Tool-specific mechanics”, “Precedence”;
   - no doctrine, no release notes, no counts that can drift;
   - ≤100 lines each;
   - explicit links to `CLAUDE.md` and `docs/ARCHITECTURE.md`.
7. **Demote nested instruction docs**:
   - `docs/AGENTS.md` → delete or make a one-line pointer (it currently claims a master);
   - `docs/PROJECT_RULES.md` → merge any unique rule into `CLAUDE.md`, then mark historical; remove
     the precedence claim;
   - `docs/PROJECT_CONTEXT.md` → mark historical/current-phase appendix; remove “up-to-date”
     claims.
8. **Add the guard** (§6) in the same PR as the adapters; a stale fact then fails a test instead of
   relying on review.
9. **Update `README.md`** only to link the two sources; keep the installed-release identity and
   hashes. Do not duplicate the architecture table.

### 5.1 What must be preserved verbatim (or near-verbatim)

- §0's 15 Atlas invariants, except the “no workers” correction.
- One assistant / one executor / one Skill executor / one Mission evaluator / one Activity writer.
- Cloud consent; local directive reserve and RAG slack; reasoning bounds.
- IPC arg shapes, `lib/ipc.ts`, bindings, `generate_handler![]`.
- Date/money/encoding rules (`dateFormat.ts`, `currencyFormat.ts`, `sourceEncoding`, `text.rs`).
- Writes resolve positively; `wasApplied`; refusal contract sentence.
- Backup/restore coverage, restore drill, migration retry.
- Security closure rules: print escaping, path validation, removed passthroughs, loopback Host.
- Build rules: `build.ps1`, never `cargo clean`, version pair, ASCII `.ps1`, `--test-threads=1`.
- “UI primitives from Shadcn/Radix”; “records in the database; preferences in the browser”.
- The Atlas identity/directive assembly rule.
- B2/B3-specific invariants from the current phase.

The migration is a **move + correct**, not a rewrite. A rule that is deleted without a replacement is
a behaviour change and must be reviewed as one.

---

## 6. The guard (PROPOSED)

Add one read-only check, run in the Definition of Done and CI:

`scripts/verify-docs.mjs` (or `src/renderer/tests/docsConsistency.test.ts`)

It should:

1. **Schema**: read the highest `PRAGMA user_version = N` in `src-tauri/src/database.rs`; assert
   `docs/ARCHITECTURE.md` states `schema N`.
2. **Tools**: count `name:` entries in `toolSchemas.ts`; count `LOCAL_TOOL_NAMES`; assert the
   architecture doc states both, and that local + cloud = total.
3. **Surfaces**: count `pages/*.tsx` and `ProjectDetail` `TabsTrigger`; assert the architecture doc
   states both.
4. **Adapters**: assert `AGENTS.md`/`GEMINI.md` are ≤120 lines and contain only the allowed
   headings; fail on a “## v” release heading or a schema/tool count in an adapter.
5. **Banned stale claims** in the canonical files: `schema v28`, `schema v39`, `127` tools,
   `104` local, `19 project tabs`, `no worker pool`, `never runs \`checkTurnClaim\`` (unless the
   sentence is explicitly historical and inside `docs/releases/`).
6. **Release identity**: assert `README.md`'s installed release is a string that appears in
   `release-archive/<version>/RELEASE_MANIFEST.md`; do not compare it to `package.json` (the RC
   version can legitimately be ahead of the installed release).
7. **Links**: assert every `docs/` link in the canonical files resolves to a file.

The guard must be **source-derived**, not a second hand-maintained list. If it cannot derive a count,
it should not assert it; a wrong guard is worse than no guard.

---

## 7. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Trimming loses a safety rule | Medium | High | Move, don't delete; diff review; preserve §7 key-files table; guard links |
| A tool ignores the adapter pointer | Medium | Medium | Adapter is short and explicit; the canonical file is auto-loaded by the primary tool; the adapter names the precedence |
| The architecture doc becomes a fourth stale copy | Medium | High | Guard derives facts; date-stamped; release checklist item |
| The owner prefers `AGENTS.md` as canonical | Medium | Low | Same structure; swap the names; adapters follow |
| Release notes are lost | Low | Medium | Move to `docs/releases/`; append-only; link from README |
| Two instruction sources remain (`docs/PROJECT_RULES`) | Medium | High | Merge unique rules; remove precedence; mark historical |
| A generated count flakes on a refactor | Low | Low | Derive from source; a failure is a prompt to update the doc, not to weaken the guard |

---

## 8. Acceptance criteria

1. Exactly one hand-edited instruction file contains doctrine/safety/coding rules; the other two
   root files are ≤100-line adapters with no release notes and no counts.
2. One current-state architecture document states schema, tool counts, page/tab counts, runtime
   matrix and store ownership, with a “last verified” baseline.
3. No root file claims two sources are mirrors or both take precedence.
4. The §0 “no workers” invariant is corrected to the JARVIS-safe wording; the rest of §0 is
   preserved.
5. Release narratives are in `docs/releases/` and labelled historical.
6. The guard passes on the baseline and fails when a count is changed in source without updating the
   architecture doc.
7. A reader can answer “what is the schema, how many tools, who writes decisions, what is the
   current phase?” from `docs/ARCHITECTURE.md` without reading a 6,000-line file.
8. No safety/coding rule was deleted; a diff review confirms every removed rule has a replacement or
   is historical release narrative.

---

## 9. Owner decisions required

1. **Canonical instruction file:** `CLAUDE.md` (recommended) or `AGENTS.md`? Both work; choose one.
2. **Architecture index:** accept `docs/ARCHITECTURE.md` as the single current-facts source?
3. **Release history:** move to `docs/releases/` (recommended) or keep in place under a historical
   banner?
4. **Nested docs:** delete `docs/AGENTS.md` or turn it into a pointer? Merge
   `docs/PROJECT_RULES.md` into the canonical file?
5. **Guard:** Vitest or a standalone `scripts/verify-docs.mjs`? Recommended a script so it can run
   outside the renderer test suite and in CI.
