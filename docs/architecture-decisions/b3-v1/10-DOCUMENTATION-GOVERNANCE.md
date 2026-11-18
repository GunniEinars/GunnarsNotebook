# 10 - Documentation Governance (Revised)

> **STATUS: PROPOSED B3 ARCHITECTURE - AWAITING OWNER APPROVAL.**
> This document defines the target documentation structure, the guard and the migration order. It
> does **not** edit `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md` or any nested instruction
> file. The migration is a separate authorised task.
>
> **APPROVED B2 BASELINE:** `404f418f8ed1e599300df372f5ed923af403be94`.

---

## 1. The problem, measured at the baseline

The three root instruction files are parallel 5,500-6,100-line documents, not adapters:

| File | Lines | What it claims |
|---|---:|---|
| `AGENTS.md` | 5,974 | "Single source of truth"; the same header block as the other two |
| `CLAUDE.md` | 6,037 | "Single source of truth"; the same header block; contains the 15 §0 invariants |
| `GEMINI.md` | 5,514 | "Single source of truth"; the same header block |

Pairwise line differences (measured, `Compare-Object`):

- `AGENTS.md` vs `CLAUDE.md`: **1,501**
- `AGENTS.md` vs `GEMINI.md`: **650**
- `CLAUDE.md` vs `GEMINI.md`: **923**

The claim that two are "mirrors" is false at the line level, and the three disagree on current facts.
The reviewed package measured the same numbers on the working tree; this pass re-measured them at the
same tree. The root cause is structural: each release appended a large release narrative to all
three, while the top-of-file facts (schema, tool counts, tabs, branch, workers, Telegram) were
hand-edited at different times.

### 1.1 Specific contradictions that matter

| # | Claim | Where | Actual (baseline) |
|---|---|---|---|
| DOC-01 | SQLite **schema v39** (and **v29** in §5), **v28** in `CLAUDE.md` | `AGENTS.md:81, 313`; `GEMINI.md:81, 313`; `CLAUDE.md:162` | **42** |
| DOC-02 | **127** chat tools, **104** local, **23** cloud-only; "26 cloud-only" five lines later | all three | **128 / 105 / 23** |
| DOC-03 | "**No workers**" / "there is no worker pool" | `CLAUDE.md` §0; `AGENTS.md` | JARVIS Phase B has **three read-only workers**; `maxWorkers: 3` |
| DOC-04 | Telegram's chat turn does not run `checkTurnClaim` (stated without the Rust-side check) | all three | `api_server.rs:842` calls `renderer_bridge::verify_execution_claim` in the action path; the chat turn is local-backend |
| DOC-05 | **19** project tabs | all three | **23** `TabsTrigger` values in `ProjectDetail.tsx` |
| DOC-06 | `feature/atlas-pm-workflows` is the next branch | all three | Historical; the B2/B3 line is current |
| DOC-07 | `AiAuditPanel` is the audit surface | root key-files sections | `AiActionsPanel.tsx` exists; `AiAuditPanel.tsx` does not |
| DOC-08 | `src-tauri/src/commands.rs` | `.claude/settings.json` | The file does not exist; commands are in `src-tauri/src/commands/` |
| DOC-09 | The precedence chain is split across files | `docs/AGENTS.md:5-10` (root `AGENTS.md` > `PROJECT_RULES.md` > `PROJECT_CONTEXT.md`); `docs/PROJECT_RULES.md:6` (its rules take precedence over a conflicting request); the root files claim to be the source | Three different precedence statements; no single hierarchy |
| DOC-10 | `docs/PROJECT_CONTEXT.md` is "up-to-date" | `docs/PROJECT_CONTEXT.md:4-8` | It says it predates Atlas; it is not current |

The most dangerous are DOC-03 and DOC-04: an agent that trusts them either removes the JARVIS worker
pool as "forbidden architecture" or fails to add a claim check because it believes one exists. DOC-01
and DOC-05 make a B3 design review reason about the wrong system. DOC-09 means there is no single
precedence answer.

---

## 2. Target structure (PROPOSED)

```text
docs/PROJECT_DOCTRINE.md      ONE hand-edited normative source:
                              invariants, safety, authority, coding patterns,
                              build rules, definition of done.
                              It contains marked mandatory sections.

docs/ARCHITECTURE.md          Current FACTS only, derived and date-stamped:
                              schema, tool counts, page/tab counts, runtime matrix,
                              store ownership, current phase, release identity,
                              "last verified" + the command that produced each fact.

AGENTS.md                     <=120-line adapter. Contains:
CLAUDE.md                       - a generated MANDATORY RULES block copied verbatim
GEMINI.md                         from the doctrine's marked sections
                                - tool-specific mechanics (how this tool loads files)
                                - an explicit pointer to the doctrine + facts
                                - the precedence order

README.md                     Release identity: installed version, hashes, what this is, links.
docs/releases/                Historical "## vX.Y.Z - ..." narratives, clearly historical.
docs/AGENTS.md                One-line pointer or deleted; no precedence claim.
docs/PROJECT_RULES.md         Merged into the doctrine or marked historical; no precedence claim.
docs/PROJECT_CONTEXT.md       Historical appendix; no "up-to-date" claim.
```

### 2.1 Why a tool-neutral canonical file

`CLAUDE.md` is auto-loaded by Claude Code but not necessarily by Cursor, Gemini, Kilo or a future
agent. Making a model-specific filename authoritative means every other agent depends on an adapter
being read; if the adapter is skipped, the safety rules are missed. `docs/PROJECT_DOCTRINE.md` is a
neutral path that any adapter can name, and it does not pretend a vendor filename is the source of
truth. `AGENTS.md` remains the de-facto cross-tool entry point, but it is an **adapter**, not the
hand-edited canon.

### 2.2 How all three load the same mandatory rules

The requirement is: **an agent that reads only its native filename must still receive the mandatory
safety and development rules.** A five-line pointer fails that requirement. A hand-maintained copy in
three files drifts. The proposed answer is a **generated mandatory block**:

1. The doctrine marks its mandatory sections:

   ```markdown
   <!-- mandatory:begin -->
   ...the non-negotiable rules...
   <!-- mandatory:end -->
   ```

2. `scripts/sync-docs.mjs` extracts the block and writes it, byte-identical, into a marked region of
   each adapter:

   ```markdown
   <!-- generated:begin source=docs/PROJECT_DOCTRINE.md -->
   ...the same block...
   <!-- generated:end -->
   ```

3. Each adapter also contains its tool-specific mechanics and a pointer to
   `docs/PROJECT_DOCTRINE.md` + `docs/ARCHITECTURE.md`.
4. The guard asserts the three generated blocks are byte-identical to the doctrine's block and that
   no adapter contains doctrine prose outside it.
5. The block is bounded (target <= 100 lines): invariants, authority, write classification, safety
   boundaries, build/test gates. The full coding patterns live in the doctrine; the block is the
   minimum an agent must not miss.

This gives one hand-edited source, no drift, and each tool loads the same mandatory rules even if it
never follows a pointer. It is not "three copies" in the drift sense because the copies are
generated and guarded.

### 2.3 Facts are not instructions

`docs/ARCHITECTURE.md` contains **no normative rules**. It states what is true now and how it was
derived. The doctrine contains **no counts that change every release**. When a fact changes, only the
facts document changes; when a rule changes, only the doctrine changes.

---

## 3. The guard (defined before any migration)

**The guard must exist and fail on today's documents before the migration starts.** Otherwise the
migration can ship a stale fact and no test notices. The reviewed package put the guard at step 8,
after the trim; this revision moves it to step 1.

### 3.1 Recommended implementation

One Vitest test, `src/renderer/tests/docsConsistency.test.ts` (runs in the existing unit suite; it can
import the TypeScript source directly). An optional `scripts/verify-docs.mjs` wrapper can run it in
CI later; it must use the same derivation functions, not a second hand-list.

### 3.2 What it derives

| Check | Source of truth | Assertion |
|---|---|---|
| Schema version | `src-tauri/src/database.rs`, the `run_migrations` body (not the test module) | `docs/ARCHITECTURE.md` states the same `schema N` |
| Tool total | `getChatTools().length` | architecture doc states the same total |
| Local tools | `getLocalChatTools().length` | architecture doc states the same local count |
| Cloud-only | total - local | architecture doc states the same cloud-only count and `local + cloud = total` |
| Project tabs | count `<TabsTrigger` in `ProjectDetail.tsx` | architecture doc states the same count |
| Pages | `src/renderer/pages/*.tsx` count | architecture doc states the same count |
| Release identity | `README.md` installed version + `release-archive/<version>/RELEASE_MANIFEST.md` | the version resolves to a manifest; do **not** compare to `package.json` (an RC can be ahead) |
| Adapters | `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` | <= 120 lines; only the allowed headings; no release heading; no hand-typed counts |
| Generated block | doctrine marked section | byte-identical in all three adapters |
| Banned stale claims | current docs | fail on `schema v28`, `schema v39`, `127` tools, `104` local, `19 project tabs`, `no worker pool`, and `Telegram has no execution-claim check` unless inside `docs/releases/` with a historical banner (the narrower "chat turn does not run `checkTurnClaim`" is true and is not banned) |
| Links | relative links in the doctrine/facts/adapters | every target exists |
| Two authorities | root + nested docs | no file other than the doctrine claims to be the canonical instruction source |

### 3.3 What it must not do

- It must not assert a count it cannot derive. If a fact cannot be derived, it does not go in the
  guard; a wrong guard is worse than no guard.
- It must not compare the RC `package.json` version to the installed release.
- It must not scan `src-tauri/target/`, `node_modules/` or `.kilo/node_modules/`.
- It must not treat a historical release note as a current instruction.

---

## 4. Migration order (PROPOSED, not executed)

1. **Guard first.** Add the guard against the current docs and show it failing on the stale facts
   (schema, tools, tabs, workers, Telegram). Do not change the root files yet.
2. **Facts.** Create `docs/ARCHITECTURE.md` from source, with a "last verified" baseline and the
   command for each fact. Re-run the guard until the facts checks pass.
3. **Doctrine.** Create `docs/PROJECT_DOCTRINE.md` by **moving** the normative rules verbatim from
   the root files. Mark the mandatory section. Do not rewrite a safety rule.
4. **Adapters.** Generate the mandatory block into `AGENTS.md` / `CLAUDE.md` / `GEMINI.md`; keep their
   tool-specific mechanics and pointers; trim release narratives and stale counts. Target <= 120
   lines each.
5. **Release history.** Move the `## vX.Y.Z` narratives to `docs/releases/` with a historical banner.
   Do not delete them.
6. **Nested docs.** `docs/AGENTS.md` becomes a pointer or is deleted; `docs/PROJECT_RULES.md` merges
   any unique rule into the doctrine and loses its precedence claim; `docs/PROJECT_CONTEXT.md` is
   marked historical.
7. **`README.md`.** Link the doctrine and facts; keep the release identity and hashes; do not
   duplicate the architecture table.
8. **`src-tauri/CLAUDE.md`.** Correct the module table and line counts, or make it an adapter to the
   doctrine/facts.
9. **`.claude/settings.json`.** Remove dead paths (`src-tauri/src/commands.rs`).
10. **Re-run the guard and the documentation tests.** A green guard is the completion condition.

---

## 5. What must be preserved verbatim (or near-verbatim)

A moved rule is not a rewrite. The migration must preserve:

- the §0 Atlas invariants, **except** the "no workers" correction to "one JARVIS worker pool,
  read-only workers, parent-only writes";
- one assistant / one executor / one Skill executor / one Mission evaluator / one Activity writer;
- **one proposal subsystem** (no second proposal store or approval engine);
- **one identity** and the directive assembly rules;
- project lifecycle authority (Active / Frozen / Closed / unknown; fail closed);
- **write classification** (`writePredicate` is the one answer; prefixless writes are named);
- **proposal apply** (claim CAS, `wasApplied`, no second card, `approved-proposal` is exempt from the
  high-impact card);
- the **JARVIS** exception to "no workers" and the parent-only write rule;
- the **Telegram** current state (generation local, tool execution through the bridge, claim
  verification in Rust);
- the **B3 proposal contract** (`b3Proposals.ts` is a pure contract; when B3 is implemented it must
  still never become a second executor or a second write path);
- cloud consent, local directive reserve/RAG slack, reasoning bounds;
- IPC arg shapes, `lib/ipc.ts`, bindings, `generate_handler![]`;
- dates/money/encoding (`dateFormat.ts`, `currencyFormat.ts`, `sourceEncoding`, `text.rs`);
- writes resolve positively, `wasApplied`, the refusal sentence;
- backup/restore coverage, restore drill, migration retry;
- security closure rules (print escaping, path validation, removed passthroughs, loopback Host);
- build rules (`build.ps1`, never `cargo clean`, version pair, ASCII `.ps1`,
  `--test-threads=1`);
- Shadcn/Radix primitives; records in the database, preferences in the browser;
- the B2/B3 phase facts.

A rule that is deleted without a replacement is a behaviour change and must be reviewed as one.

---

## 6. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The trim loses a safety rule | Medium | High | Move, don't delete; diff review; the guard's banned/stale checks; the mandatory block is a true subset |
| An agent ignores the adapter pointer | Medium | Medium | Each adapter carries the generated mandatory block inline, so a pointer is not required for safety |
| The architecture doc becomes a fourth stale copy | Medium | High | The guard derives the facts; date-stamped; a release checklist item |
| The generated block drifts | Low | High | `sync-docs.mjs` + byte-equality guard |
| Two authorities remain (`docs/PROJECT_RULES.md`) | Medium | High | Merge unique rules; remove the precedence claim; mark historical |
| The guard asserts a count it cannot derive | Medium | Medium | Derive or omit; never hand-list |
| The owner prefers `AGENTS.md` as canonical | Medium | Low | Same structure; swap the names; the adapters are the same |
| Release notes are lost | Low | Medium | Move to `docs/releases/`; append-only; link from README |

---

## 7. Acceptance criteria

1. Exactly one hand-edited normative source (`docs/PROJECT_DOCTRINE.md`) contains doctrine, safety and
   coding rules.
2. Exactly one current-facts source (`docs/ARCHITECTURE.md`) states schema, tool counts, page/tab
   counts, runtime matrix and store ownership, with a "last verified" baseline.
3. `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` are <= 120-line adapters, each carrying the **same generated
   mandatory block** and no hand-typed counts or release narratives.
4. No file other than the doctrine claims to be "the single source of truth"; no nested file claims
   precedence.
5. The guard fails on the current stale facts before the migration and passes after it.
6. The guard fails when a derived count changes in source without the facts document changing.
7. Release narratives are in `docs/releases/`, labelled historical.
8. A reader can answer "what is the schema, how many tools, who writes decisions, what is the current
   phase?" from `docs/ARCHITECTURE.md` without reading a 6,000-line file.
9. A diff review confirms every removed rule has a replacement or is moved historical narrative.
10. The root instruction files are **not** edited by this task; the migration is separately
    authorised.

---

## 8. Owner decisions required

1. **Canonical doctrine:** `docs/PROJECT_DOCTRINE.md` (recommended, tool-neutral) or `AGENTS.md`?
2. **Facts:** accept `docs/ARCHITECTURE.md` as the one current-facts source?
3. **Adapters:** accept the generated mandatory block (not a bare pointer)?
4. **Guard:** accept a Vitest source-derived guard as the first step?
5. **Release history:** move to `docs/releases/` or keep under a historical banner?
6. **Nested docs:** delete `docs/AGENTS.md` or make it a pointer? Merge
   `docs/PROJECT_RULES.md` into the doctrine?
7. **Migration timing:** separate authorised task, not bundled with B3.
