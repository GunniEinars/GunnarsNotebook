# B3 — Minimal Dependency Graph

> **STATUS: PROPOSED — NOT APPROVED.**
> This graph describes the smallest dependency chain implied by ADR-01/02/03. It is not a schedule
> commitment and it does not authorise implementation.
>
> Baseline: `404f418f8ed1e599300df372f5ed923af403be94`

---

## 1. Graph

```mermaid
flowchart TD
    A["A. Owner decisions<br/>scope • ADR-01/02/03 • schema v43"]
    B["B. Current-state docs<br/>(docs/ARCHITECTURE.md + adapters)"]
    C["C. B3 contract corrections<br/>V-01 dedupe • V-02 evidence • G-04/V-03 item locator"]
    D["D. ADR-02 schema + Rust<br/>meeting source columns • create/list validation"]
    E["E. ADR-01 decision owner<br/>project_decisions • import • create_decision"]:::conditional
    F["F. Extraction pipeline<br/>raw meeting read • candidates • proposals only"]
    G["G. Apply contract<br/>meeting revalidation • claim • executor • source marker"]
    H["H. Review + decisions UI<br/>per-item cards • receipts • list_decisions"]
    I["I. One path<br/>redirect/retire D-06 • fix D-04 • retire/redirect D-07 • gate V-10"]
    J["J. Acceptance<br/>unit • Rust • real SQLite • native • live provider"]
    K["K. Separate reliability<br/>D-01/D-01b • D-05 • V-04 • D-02/D-03 docs"]:::separate

    A --> C
    A --> D
    A --> E
    A --> B
    C --> F
    D --> F
    D --> G
    E --> G
    F --> G
    G --> H
    H --> I
    I --> J
    B --> J
    K -.-> J
    E -.-> H

    classDef conditional fill:#fff7d6,stroke:#b58900,color:#111;
    classDef separate fill:#eef4ff,stroke:#4c6ef5,color:#111;
```

**Conditional node E:** if the owner scopes B3 to tasks only, ADR-01 Option A applies; E disappears
and H loses the decisions surface. **D and E can share one schema migration (v43)** if both are in
scope.

**Separate node K:** runs on its own track. It is not a B3 dependency unless the owner makes it one
(the exception is V-10, which belongs in I because it is the existing decision writer).

---

## 2. Node definitions and close conditions

| Node | Work | Depends on | Close condition |
|---|---|---|---|
| **A** | Owner answers the scope + the three ADRs + schema acceptance | — | A written decision per ADR; no implementation before it |
| **B** | One current-state architecture index; root docs become thin adapters (doc 9) | — (can run in parallel) | Schema/tool/route counts match source; contradictions removed; guard passes |
| **C** | Correct the B3 contract: meeting/item dedupe, field evidence, raw-item locator | A | Unit tests assert two meetings ≠ duplicate; a create with owner/date without evidence is rejected; a legacy row resolves by `no:`/`ord:`; the old key/test fail |
| **D** | Add meeting source columns + Rust validation + binding + list filter | A, C | Migration v43 additive/re-runnable; a meeting proposal is created/listed; mission/communication tests unchanged; backup drill |
| **E** | Decision owner: table/import/create tool **or** Option A | A | If C: table + indexes + import idempotency + no writer left; if A: no store, report-only contract |
| **F** | Extraction: raw read, candidate validation, dedupe, proposals only | C, D | Real-SQLite test: extraction writes proposals and zero canonical rows; re-run is idempotent; meeting/project isolation |
| **G** | Apply: revalidate meeting/item/quote/target/project; claim; execute; source marker; receipt | D, E, F | Idempotent apply test; frozen/edited/deleted meeting expires; no second row; `wasApplied` read-back; V-05 recovery |
| **H** | Review panel + decisions surface + receipts + `list_decisions` | G (and E) | Per-item approve/decline; bulk = same path; receipt shows read-back row; restart persists |
| **I** | One path: redirect/retire D-06; fix D-04; retire/redirect D-07; gate/retire V-10 | G, H | No direct `task:create` from meeting UI; owner persists; decisions persist or are removed; no unapproved decision writer |
| **J** | Acceptance | all | Gates 1–7 below green; no mock counted as production proof |
| **K** | Conversation durability, Playbook, dialog CAS, store ownership docs | — | Separate evidence; not bundled |

---

## 3. Critical path

```text
A → C → D → F → G → H → I → J
```

- **A** is the only hard stop.
- **C** is the cheapest de-risking step and must precede **F**. Building extraction before the
  dedupe/evidence/item-locator corrections would encode the wrong identity and require a second
  contract migration.
- **D** and **E** may run in parallel after **C** (or **E** may be deferred if B3 is tasks-only).
- **F** cannot start without **C** and **D**.
- **G** cannot start without **D** and **F**; it needs **E** only for the decision kind.
- **H** is UI; it should not precede **G**'s receipt shape.
- **I** is the one-path cleanup; it can begin in parallel with **H** for D-04/D-06, but must finish
  before **J** so the acceptance does not test a fourth path.
- **J** is the only place a claim of "done" is allowed.

---

## 4. Parallelisable work

| Track | Can run beside | Why |
|---|---|---|
| **B** documentation | A/C/D | No code dependency; prevents designing against stale facts |
| **K** D-01/D-01b conversation | any | Independent Rust/renderer boundary |
| **K** D-05 Playbook | any | Quarantined; not B3 |
| **K** V-04 dialog CAS | C–H | Independent data-loss fix; apply-time revalidation reduces B3 exposure |
| **K** D-02/D-03 store ownership docs | B | Documentation-only |
| **E** decision table | D/F | If C; shares migration v43 but no runtime dependency |

**Do not parallelise F and G** in a way that makes G test a contract F has not finalised. The apply
revalidation depends on the source identity shape.

---

## 5. Gates

### Gate 0 — Design approval
- Scope answered.
- ADR-01/02/03 approved/rejected with a written decision.
- Schema v43 accepted (or B3 narrowed to tasks-only).

### Gate 1 — Contract green
- V-01, V-02, G-04/V-03 corrected.
- New tests fail against the old key/validator/locator.
- No production import of the B3 contract before extraction exists (the contract is standalone).

### Gate 2 — Persistence green
- v43 migration additive and re-runnable.
- Real-database migration drill on a **copy** passes.
- Backup/restore drill includes the decision table (if C) and the proposal meeting columns;
  content/pointers preserved; zero rejected rows.

### Gate 3 — Extraction green
- Real SQLite: extraction writes only proposals (+ optional activity).
- Task/decision/risk/RFI/link/meeting counts unchanged.
- Idempotent re-run; two meetings/two items are distinct; a legacy row resolves.
- Frozen/closed project refuses.

### Gate 4 — Apply green
- Per-item claim/execute/receipt; no batch.
- Stale/frozen/deleted/edited meeting expires.
- Same proposal twice → one row; no duplicate; source marker verified.
- `wasApplied` + read-back; a refusal is not success.
- V-05 recovery proven.
- V-11 classification proven.

### Gate 5 — Native green
- Built binary: create task + decision from a meeting; review cards; approve/decline; receipt;
  restart; frozen refusal; no direct `task:create`.
- The native harness uses an isolated data root and a copy; outbound neutralised if a real copy is
  used.

### Gate 6 — One path
- D-04 owner persists.
- D-06 direct paths gone/redirected.
- D-07 decisions persisted or removed.
- V-10 writer gone/gated.
- A grep/test fails if a direct `task:create` returns to the meeting UI.

### Gate 7 — Full acceptance
- `tsc` 0; unit suite; Rust suite with `--test-threads=1`; ESLint; `lint:ps1`; native; live provider
  if extraction quality is claimed; documentation guard.
- No "green" claim from mocks alone.

---

## 6. Scope boundaries (what this graph deliberately excludes)

- No autonomous extraction loop; manual trigger only in v1 (owner decision).
- No whole-meeting or per-kind batch approval.
- No new agent, worker pool, memory store or router.
- No decision reminders, dependencies or automation.
- No action-item store beside `tasks`.
- No migration of `TrackedAction` into tasks.
- No Playbook repair unless separately authorised.
- No D-02/D-03 store merge.
- No history/activity log merge.
- No production launch/install/migration in this design pass.

---

## 7. Minimal path if the owner narrows scope

If the owner says **"tasks only, decisions report-only"**:

- ADR-01 → A; drop E and the decision columns/table.
- ADR-02 and ADR-03 still apply (proposals for tasks; decisions remain report-only rows with
  `applyPath='none'`).
- The dependency chain becomes `A → C → D → F → G → H → I → J`, with H only tasks.
- The smallest shippable B3 is: extraction of tasks (with evidence) → per-item review → apply
  through the executor → source link. That is still a meaningful B3 and avoids the decision-model
  schema.

If the owner says **"no schema change"**:

- ADR-01 → B (tracker, with the full hardening list) or A.
- ADR-02 has no table change; it needs a meeting-source side table (the rejected option) or a
  different durable identity. This is **not recommended** — it re-creates the two-identity problem.
- ADR-03 can still use proposals but the meeting source must be stored somewhere durable; the
  `commitment_id` overloading is not acceptable.
