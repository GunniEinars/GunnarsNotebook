# 12 — Open Questions and Recommended Decision Sequence

> Evidence labels: **PROVEN** (read in source), **INFERRED** (reasoned), **NOT VERIFIED** (needs runtime/live).

> Questions here cannot be answered from source alone. They require an owner/product decision or a runtime test that this discovery was forbidden to perform.
> No implementation is proposed.

---

## 1. Baseline and acceptance questions

| # | Question | Why source cannot answer | Current evidence |
|---|---|---|---|
| Q-01 | Is the installed target for the next phase **v3.79.36** (production) or the **B2/B3 working tree**? | Only the operator can authorise an install/upgrade. | Installed v3.79.36 hash verified; v3.79.37 RC archived; B2 not installed. |
| Q-02 | Is the B2 closeout **independently accepted**, or only "GO for staging/commit"? | The acceptance record explicitly says it does not claim a new independent review. | `docs/ATLAS_B2_FINAL_ACCEPTANCE_RECORD.md` status: GO for staging/commit only. |
| Q-03 | Will the v3.79.37 installer ever be executed on this machine, or is the upgrade path permanently UNVERIFIED? | No disposable Windows environment; installer acceptance BLOCKED. | `docs/V3_79_37_ISOLATED_INSTALLER_ACCEPTANCE_BLOCKED.md`. |
| Q-04 | Is native acceptance required before B3 design, or is source-level discovery sufficient? | Policy decision. | B2 native acceptance reported PASS, not re-run here. |

---

## 2. B3 product questions

| # | Question | Options | Why it matters |
|---|---|---|---|
| Q-05 | What is the B3 scope: **tasks only**, or **tasks + decisions + milestone impacts**? | tasks / tasks+decisions / full contract (`b3Proposals`) | determines whether a decision entity is required at all |
| Q-06 | What is a **decision**? | no entity (report-only) / assertion / artifact / new canonical table | the decisive architecture choice |
| Q-07 | If decisions are canonical, what fields and lifecycle are required? (owner, status, date, supersedes, source quote) | product decision | drives schema, backup, handover, Atlas tools |
| Q-08 | Should a meeting-originated proposal be **durable** like `atlas_action_proposals`, or a transient review set? | durable / transient | determines approval across restart and audit |
| Q-09 | How is a meeting proposal's source identified? | new `source_kind='meeting'` + `source_meeting_id` / reuse `source_communication_id` / a separate table | avoid a second proposal subsystem |
| Q-10 | Is extraction **manual** (a button on a meeting) or **automatic** on save? | manual / automatic | automatic needs a quarantine/approval model like Playbooks |
| Q-11 | Is the extractor **cloud-only**, local-capable, or hybrid? | cloud / local / hybrid | local 4B is weak at multi-step extraction; communications analysis is cloud-only |
| Q-12 | Is the review **per item**, **per kind**, or **whole meeting**? | three options | determines approval card granularity and `ApprovalCard` reuse |
| Q-13 | May the user **edit** a proposal before approval? | yes / no | the current high-impact `ApprovalCard` is deliberately non-editable; editing would need a different, still-bound contract |
| Q-14 | Must every created task carry a meeting→task provenance edge? | mandatory / optional | `entity_links` exists; mandatory makes re-runs traceable |
| Q-15 | What is the duplicate identity across repeated runs? | meeting+item+kind+field+value / occurrence-scoped / content hash | `b3Proposals` dedupe and `create_task` dedupe already suggest the key |
| Q-16 | Should the two existing meeting task-creation UI paths be retired or redirected? | retire / redirect to executor | they bypass dedupe/authority today (D-06) |
| Q-17 | Should meeting analysis (decisions/risks/actions) be persisted in the minutes record or regenerated? | persist / regenerate / artifact | today it is ephemeral (D-07) |

---

## 3. Data-truth questions

| # | Question | Why it matters |
|---|---|---|
| Q-18 | Which is canonical for correspondence: `email_intel`, `communications`, or a defined relationship between them? | Atlas chat and the loop currently read different stores (D-02) |
| Q-19 | Which is canonical for "what Atlas did": `agent_action_log`, `atlas_activity`, or both with a stated distinction? | `/activity` and `list_atlas_activity` differ (D-03) |
| Q-20 | Is `project_briefs` a supported legacy store, a migration source, or dead? | docs deny it; code uses it (D-08) |
| Q-21 | Should `ai_conversations.history_summary` be implemented at the Rust boundary or removed from the contract? | D-01 is a durable continuity defect |
| Q-22 | Are localStorage AI settings and SQLite settings intended to be two authorities, or should one hydrate the other? | a crash between the two writes can diverge them (R-02) |
| Q-23 | Are 14 dead handlers and `doc_notes` commands to be removed, or are they reserved? | reduces misleading surface area (D-09) |
| Q-24 | Should Telegram remain read/chat-only, or is write capability planned? | current bridge authority refuses writes (D-11); enabling is an architecture change |

---

## 4. Documentation questions

| # | Question | Recommended resolution |
|---|---|---|
| Q-25 | Which root instruction file is canonical: `CLAUDE.md`, or a new generated file? | choose one; make the other two thin adapters |
| Q-26 | Should §0's "no workers" be amended to permit the installed JARVIS pool, or should JARVIS be documented as an explicit exception? | must be explicit; silence is unsafe |
| Q-27 | Should the scale tables be generated rather than hand-maintained? | yes; the current numbers are 2–3× stale |
| Q-28 | Should `ATLAS_RUNTIME_CURRENT_STATE.md` be split into "current" and "historical certification"? | yes; it mixes both and contains one false statement |
| Q-29 | When will the B2 architecture be added to the root docs? | before B3, so B3 is designed against current facts |

---

## 5. Runtime questions

| # | Question | Why not answerable from source |
|---|---|---|
| Q-30 | Does the installed v3.79.36 behave the same as the B2 HEAD on the covered paths? | requires a built B2 binary and native harness |
| Q-31 | Does the real mailbox/Outlook path still pass with the current provider configuration? | requires live provider + mailbox |
| Q-32 | What is the actual latency/cost of the configured cloud model on the B3 extraction shape? | requires a live call |
| Q-33 | Does the local Qwen model produce usable structured meeting extraction? | requires live local inference |
| Q-34 | Does the notebook KB-switch race (R-01) reproduce? | requires UI interaction under load |
| Q-35 | Does the installer upgrade preserve all data and settings? | requires a disposable environment |

---

## 6. Recommended sequence for subsequent architecture decisions

This is a decision order, not an implementation plan.

### Step 1 — Reconcile the record

- Decide the accepted baseline (Q-01/Q-02).
- Record the 7 D-class docs and 35 X-class files as they are; do not let a later commit silently absorb evidence.
- Resolve D-01…D-04 as **known defects** in the B3 dependency set (conversation summary, correspondence truth, activity truth, meeting assignee).

### Step 2 — Fix the architecture description before designing B3

- Choose the canonical instruction file (Q-25).
- Correct schema/tool/line facts and the workers/Telegram contradictions (Q-26, DOC-01…DOC-19).
- Add a current B2 architecture section and a B3-contract pointer.
- Without this, B3 will be designed against a false picture.

### Step 3 — Decide B3 scope

- Tasks only, or tasks + decisions (Q-05).
- If decisions are in scope, choose the decision model (Q-06/Q-07) before any schema or tool work.

### Step 4 — Decide proposal identity and durability

- Extend `atlas_action_proposals` with a meeting source, or design the alternative (Q-08/Q-09).
- Decide the duplicate identity (Q-15).
- Decide whether provenance is mandatory (Q-14).

### Step 5 — Decide extraction and review

- Manual vs automatic (Q-10).
- Cloud vs local (Q-11).
- Per-item vs per-kind vs batch approval (Q-12).
- Edit-before-approval (Q-13).
- Persist analysis vs regenerate (Q-17).

### Step 6 — Decide the retirement path for the existing meeting write paths

- D-05 (`store_meeting_data` Playbook), D-06 (direct `task:create`), D-07 (ephemeral analysis).
- B3 must not sit beside them as a fourth meeting→task path.

### Step 7 — Decide acceptance

- Which tests prove B3: contract, real executor, real SQLite, native UI, live provider?
- Which layer is the gate, and what is explicitly NOT VERIFIED?
- Do not accept a mocked summary/mocked provider as end-to-end proof (the D-01 lesson).

### Step 8 — Only then authorise implementation

B3 implementation, schema changes, UI and tools remain out of scope for this discovery.

---

## 7. Evidence gaps that would change conclusions

1. A runtime reproduction of D-01 (restart after compression) would confirm the continuity loss.
2. A live call on the configured model for a meeting-minute extraction would show whether the shape is feasible; no such evidence exists in this pass.
3. A native B2 re-run would confirm the reported PASS and the current Clear/consent behaviour.
4. A check of the real installed v3.79.36 on the B2 paths would confirm whether production and HEAD differ in behaviour.
5. A real mailbox re-run would confirm the communications path after B2.
6. An installer run in a disposable environment would settle the upgrade path.

Until then, the honest state is: **source-grounded architecture discovery complete; runtime and installer behaviour partly UNVERIFIED.**