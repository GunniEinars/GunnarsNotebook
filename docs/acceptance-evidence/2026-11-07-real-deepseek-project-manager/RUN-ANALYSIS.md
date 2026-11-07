# Run analysis — why the raw JSON and the final verdict differ

## Files

| File | What it is |
|---|---|
| `real-deepseek-project-manager.json` | Latest clean run. 172 checks. Raw verdict: `NEEDS CORRECTION (4 application checks)`. |
| `real-deepseek-project-manager.pre-cleanup-run.json` | Earlier run, preserved. 170 checks, 0 application failures, 2 model-quality misses (owners, dependencies). |
| `answer-key.json` / `answer-key.md` | Independent answer key, written before any model turn. |
| `REPORT.md` | The acceptance report and final verdict. |

## The four raw application checks in the latest run

All four are attached to the **first approval turn** and are sequencing artifacts, not a
data failure:

1. `S2_plan_tool` — the plan turn grounded with searches and did not call the proposal
   tool; the model called `propose_canonical_records` on the **first approval turn**.
2. `S2_apply_created` — the first approval turn **proposed** (0 rows), as the model chose;
   the second approval applied.
3. `S2_apply_attribution` — the first approval turn had no `create_tasks` operation because
   it proposed.
4. `S2_apply_idempotent` — 0 → 9 across the two approval turns. The exactly-once proof is
   the later replay in `S7duplicate`: **9 → 9**.

## Authoritative database state (read directly from SQLite)

- 9 tasks in the project, **9 with an owner**, **9 with a due date**, **0 with a stored
  dependency**.
- 9 `create_tasks` operations in `ai_operations_log`, each with title, owner and due date.
- 1 risk with owner/likelihood 4/impact 4.
- 1 decision note titled `Ákvörðun: BREEAM Excellent…`.
- 1 project profile.
- 1 weekly Work Product with 2 revisions; revision 1 blocks/manifest byte-identical.
- 1 cost Notebook document bound to the exact estimate id and project.
- Replay of the approval: 9 → 9 (no duplicate).
- Production data and local-data digests unchanged.

## Final classification

- **Application correctness:** the writes, scope, authority, consent, lifecycle, isolation,
  and exactly-once properties passed. The authoritative DB is the proof.
- **Model/reliability:** the latest model proposed on the first approval turn instead of the
  plan turn, so the user needed a second approval; the plan carried no stored dependencies;
  the fresh-conversation answer did not name the source documents. These are reported as
  model-quality/reliability findings, not as hidden passes.
- **Verdict:** `ATLAS REAL PROJECT MANAGER PARTIAL`.
