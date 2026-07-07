# Samræming — Design Coordination Register (Implementation Plan)

> **Goal:** Give the PM a bulletproof, Atlas-managed way to keep multi-discipline design teams
> (Burður / Lagnir / Rafmagn / Loftræsting / Arkitekt …) in sync across milestone gates, so no
> discipline is blindsided by another's progress. **No ACC API** — the data source is the existing
> weekly standup + meeting minutes + email/RFI intelligence. Atlas is the primary operator.
>
> Target schema: **v23**. App: v3.16.5 → **v3.17.0** on ship.

---

## 1. The core idea (one paragraph)

The missing object in the app today is the **cross-discipline interface** — a managed handoff like
*"Burður must give Lagnir the L2 slab-penetration set before the Verkhönnun gate."* We make that a
first-class register (`coordination_interfaces`) hung off **milestone gates** (`coordination_milestones`).
The register drives (a) a **discipline × milestone readiness dashboard**, (b) a **handoff timeline**
showing who is about to block whom, and (c) **Atlas** — which observes overdue/blocked handoffs, scores
urgency, escalates via the now-trustworthy Telegram alert path, and chains blockers into Risks/Tasks.
The PM's weekly standup becomes the update ritual; a printable **A3 Coordination Sheet** is the markup
artifact taken into that meeting.

---

## 2. Domain model

### 2.1 Reused (do NOT duplicate)
- **`project_disciplines`** (v14) — the canonical discipline list per project (`id, name, nr, progress_pct, sort_order`).
  Coordination references disciplines by `project_disciplines.id`. `progress_pct` seeds overall readiness.
- **`project_deliverables`** (`phase` column) — a milestone gate MAY link to deliverables due at that phase (optional, Phase D).
- **`meeting_minutes`** (v21) — standup/samræmingarfundur action items feed interface updates.
- **`rfis` / `email_intel`** — a cross-discipline RFI/email can chain into an interface (Phase D).

### 2.2 New entities

**`coordination_milestones`** (the gate)
| field | type | notes |
|-------|------|-------|
| id | TEXT PK | |
| project_id | TEXT FK→projects ON DELETE CASCADE | |
| name | TEXT | Frumhönnun / Forhönnun / Verkhönnun / Útboðsgögn / custom |
| sequence | INTEGER | gate order |
| target_date | INTEGER (ms) | gate date |
| status | TEXT | `upcoming` \| `active` \| `passed` \| `closed` |
| description | TEXT | |
| data | TEXT JSON | required disciplines, sign-off list, gate checklist |
| created_at / updated_at | INTEGER | |

**`coordination_interfaces`** (the handoff — the heart)
| field | type | notes |
|-------|------|-------|
| id | TEXT PK | |
| project_id | TEXT FK→projects ON DELETE CASCADE | |
| provider_discipline_id | TEXT | who produces (FK→project_disciplines, nullable for free-text) |
| consumer_discipline_id | TEXT | who needs |
| title | TEXT | e.g. "L2 slab penetrations set" |
| milestone_id | TEXT FK→coordination_milestones (nullable) | needed-by gate |
| needed_by | INTEGER (ms, nullable) | explicit date overrides milestone date |
| status | TEXT | `not_started` \| `in_progress` \| `provided` \| `accepted` \| `blocked` |
| criticality | INTEGER 1–5 | for urgency weighting |
| owner | TEXT | responsible person/contact |
| notes | TEXT | |
| data | TEXT JSON | update log, linked rfi/risk/task ids, clash refs |
| created_at / updated_at | INTEGER | |

**`coordination_readiness`** (Phase C — per-discipline per-gate self-report + daily snapshot)
| field | type | notes |
|-------|------|-------|
| id | TEXT PK | |
| project_id, discipline_id, milestone_id | TEXT | |
| percent | REAL 0–100 | self-reported at standup |
| status | TEXT | on_track \| at_risk \| behind |
| blockers | TEXT | free text |
| recorded_date | TEXT (YYYY-MM-DD) | `UNIQUE(discipline_id, milestone_id, recorded_date)` for trend |
| updated_at | INTEGER | |

### 2.3 RAG (traffic-light) — **computed in TS at read time, never stored** (procurement pattern)
`lib/coordination/trafficLight.ts`:
- **Interface RAG:** `blocked` → RED; `accepted`/`provided` → GREEN; else amber/red by `needed_by` vs now
  (overdue → RED, ≤ N days → AMBER, else GREEN). Criticality escalates AMBER→RED near a gate.
- **Gate RAG:** worst-of its due interfaces + any discipline readiness `behind`. A gate with any RED interface
  cannot be marked `passed` (soft gate — warns; hard-block optional per project setting).
- **Discipline×Gate cell:** from readiness % + count of that discipline's RED interfaces for the gate.

---

## 3. Backend (Rust) — `src-tauri`

- **Migration `PROCUREMENT`-style:** add `COORDINATION_V23_MIGRATION` const (all `CREATE TABLE IF NOT EXISTS`,
  bump `PRAGMA user_version = 23`), `if schema_version < 23 { … }`. **Unit-tested** like the v19–v22 backfills.
- **Commands** in a new `src-tauri/src/commands/` addition (extend `registers` module or a new `coordination` module):
  - `coordination_milestone_{create,list,get,update,delete}`
  - `coordination_interface_{create,list,get,update,delete}` (list filters by `projectId` and/or `milestoneId`)
  - `coordination_readiness_{upsert,list}` (Phase C)
- Register every fn in `generate_handler![]` (main.rs).
- **ts-rs:** annotate all returned structs `#[derive(ts_rs::TS)] #[ts(export, export_to=".../lib/bindings/")]`.
  Run `npm run gen:bindings` after (NOT `cargo test` alone). Frontend types derive from these wire types.
- Follow the **fetch-first-then-write** mutex pattern and the **`is_some()` clear-nullable** pattern.

---

## 4. Frontend plumbing

- **`lib/ipc.ts`:** add `ipc.coordination.{milestone,interface,readiness}` facade (encodes correct arg shapes;
  never rely on the adapter's `_create`/`_update` string-match heuristic).
- **`lib/coordination/`:**
  - `types.ts` — derive from `bindings/CoordinationInterface` etc. (`extends Omit<…,'status'>`).
  - `trafficLight.ts` — RAG functions above + unit tests.
  - `interfaceTemplates.ts` — **pre-seeded default interface matrix** for a typical building project
    (Arkitekt→all grids; Burður→Lagnir/Rafmagn penetrations & loads; Lagnir↔Rafmagn ceiling routing;
    Loftræsting↔Burður/Rafmagn). "Seed standard interfaces" button → the markup starts populated, not blank.
- **`DataChangedDetail`** union: add `'coordination'`. Register pages emit `{type:'coordination', …}`.

---

## 5. Atlas integration (the centerpiece — this is why we build it)

- **`observationLayer.ts` → `coordinationSummary`:** overdue handoffs, blocked interfaces, disciplines
  `behind` vs the nearest gate, gate-at-risk (RED interfaces within X days of `target_date`).
  Urgency: blocked/overdue handoff ×4, RED-near-gate ×3, discipline behind ×2.
- **`planningLayer.ts`:** inject a **COORDINATION** section (nearest gate, its RED/AMBER interfaces with
  provider→consumer + days remaining). Add tool docs.
- **Tools (`toolSchemas.ts` + `toolExecutor.ts` + `isValidToolName` gate + `agentController` ROUTE_REGISTRY):**
  - `list_coordination(projectId)` — read
  - `create_interface` / `update_interface` — Atlas records/advances handoffs from standup notes
  - `create_coordination_milestone` — **approval-gated** (like create_rfi/create_risk)
  - `flag_coordination_blocker` — sets status=blocked + reason (drives escalation)
- **`executionLayer.ts`:** add `create_coordination_milestone` to the approval gate set.
- **Telegram:** coordination escalations ride the **v3.16.5 alertQuality gate** — a blocked critical handoff
  near a gate → `send_telegram_message({project, reason, message})`. (Now safe: validated + de-duped.)
- **Chains (`registerChainService.ts`):**
  - interface `blocked` → suggest **Risk** ("Cross-discipline dependency blocked — schedule impact")
  - interface overdue → suggest **Task** (chase provider) / escalate
  - milestone slipping → **Risk**
  - **Meeting minutes action item mentioning two disciplines → suggest create/update interface** (closes the loop with the standup)
  - **RFI/email flagging a discipline dependency → suggest interface** (reuses existing email→RFI intelligence)
- **Atlas memory:** coordination decisions extracted via the existing `MEMORY_WORTHY_TOOLS` path (add the create_* tools).
- **Reactive subscription (`AutonomousAgent.subscribeToDataChanges`):** react to `'coordination'` DATA_CHANGED (debounced/rate-limited).

---

## 6. UI

- **New page `/coordination` (`CoordinationRegister.tsx`):**
  1. **Discipline × Milestone readiness heatmap** (reuse the `/capacity` Team Capacity Heat Map pattern) — RAG cells.
  2. **Handoff timeline / list** — upcoming gate's interfaces sorted by most-overdue/most-blocking, RAG chips,
     provider→consumer, days-left. This is the "who's about to be blindsided" panel.
  3. Create/edit **interface** + **milestone** dialogs (Radix/shadcn primitives; ConfirmDialog `onOpenChange`; toasts).
- **ProjectDetail tab:** add a **"Samræming"** tab (embed the register scoped to the project).
- **Dashboard:** `RegisterSummaryRow` coordination pill (open blockers / next gate countdown) + AtlasBriefingCard line.
- **Nav:** add ONE entry to `components/layout/navItems.ts` `NAV_ITEMS` (drives desktop rail + mobile drawer) +
  matching route in `App.tsx`. (Single source of truth — never edit Header/Layout arrays directly.)

---

## 7. Print / export — the markup artifact

- **A3 Coordination Sheet per milestone** via `printHtmlReport()` from `exportUtils.ts`:
  interfaces grouped by provider→consumer, RAG column, blank "% / blockers" cells for pen markup at the standup.
  `@page{margin:0mm}` + `body{margin:16mm}`; totals in a `no-break` div (never `<tfoot>`).
- **CSV export** via `downloadCSV` (BOM + `\r\n`). Toast on success/failure. Iframe, never `window.open`.

---

## 8. Connections & sync with existing features (the "aligned futures")

| Existing feature | How coordination plugs in |
|---|---|
| **Weekly standup / Meeting Minutes (FS-013-05)** | Standup is the update ritual; action items chain → interface create/update. |
| **Email→Task/RFI intelligence** | An email/RFI exposing a discipline dependency chains → interface suggestion. |
| **Tasks / Risks** | Blocked/overdue interfaces chain → Task (chase) / Risk (schedule impact). |
| **project_disciplines (Finance/Tímayfirlit)** | Same discipline master list; readiness sits beside hours progress. |
| **project_deliverables (phase)** | Gate optionally links deliverables due at that phase (Phase D). |
| **Atlas + Telegram (v3.16.5 alert gate)** | Atlas owns escalation; alerts are validated + de-duped. |
| **Dashboard / AtlasBriefingCard / morning brief** | Coordination health surfaces in the daily brief. |

---

## 9. Testing & mandatory gates

- Unit tests: `COORDINATION_V23_MIGRATION` SQL (idempotent), `trafficLight.ts` (RAG boundaries), `interfaceTemplates.ts` seed.
- `npm run gen:bindings` after any Rust struct change (re-applies bigint→number post-processing).
- **`npx tsc --noEmit` → 0 errors** before every build.
- Pattern-propagation audit across register pages; export triad (iframe / downloadCSV / toast) verified.
- Build via `build.ps1` (MSYS2 GNU); bump `Cargo.toml` + `tauri.conf.json` together; never `cargo clean`.

---

## 10. Phased rollout (each phase independently buildable & verifiable)

**Phase A — Foundation (register works end-to-end, manual): ✅ DONE (v3.17.0, 2026-07-06)**
schema v23 (`coordination_milestones` + `coordination_interfaces`, unit-tested + idempotent), 10 Rust commands +
handler registration + ts-rs bindings (`CoordinationMilestone`/`CoordinationInterface`), `ipc.coordination` facade +
channel map, `lib/coordination/` (`trafficLight.ts` RAG + `canCloseGate` soft/strict, `interfaceTemplates.ts` Verkís
gates + húsbygging matrix, `types.ts`), `/coordination` page (`CoordinationRegister.tsx`: gates row + interface table +
create/edit dialogs + one-click "Staðlað net" seeder), ProjectDetail "Samræming" tab, nav entry + App route, A3
print sheet (with blank %/blockers markup columns) + CSV. Tests: 12 RAG + 1 migration, all green; `tsc` 0 errors.
Built + installer produced. **NOT yet committed.**

**Phase B — Atlas ownership: ✅ DONE (v3.17.1, 2026-07-06)**
observationLayer `coordinationSummary` (blocked/overdue/dueSoon/gateAtRisk/nextGate) + urgency (blocked ×4, overdue ×4,
gate-at-risk ×3, due-soon ×1); planningLayer COORDINATION section + tool arg-hints + whitelist; 4 tools
(`list_coordination`, `update_interface`, `create_interface`, `create_coordination_milestone` [approval-gated]) across
toolSchemas + toolExecutor + agentController ROUTE_REGISTRY + isValidToolName + APPROVAL_REQUIRED_TOOLS; chains
(`getCoordinationChainSuggestions`: blocked→Risk, overdue→Task) wired into the register row as an inline "→ Risk/Task"
action; reactive subscription (`'coordination'` in reactiveTypes); dashboard `RegisterSummaryRow` Samræming pill.
Telegram escalation rides the existing v3.16.5 alert-quality gate. 5 chain tests + tsc 0 errors. Built. **NOT yet committed.**

**Phase C — Readiness dashboard: ✅ DONE (v3.17.2, 2026-07-06)**
schema **v24** `coordination_readiness` (per-discipline per-gate self-report; `UNIQUE(project,discipline,gate,date)` →
idempotent upsert within a day, one row/day for trend; gate-delete cascades; migration const + unit test); Rust
`coordination_readiness_upsert` (ON CONFLICT) + `_list` + ts-rs `CoordinationReadiness`; `ipc.coordination.readiness`
facade + channel map; `lib/coordination/heatmap.ts` (`distinctDisciplines`, `latestReadiness`, `readinessCell` —
reported readiness wins, else derives RAG from the discipline's outgoing handoffs); `CoordinationHeatmap.tsx`
(discipline×gate grid, click-a-cell editor → upsert) embedded in the register for a single project; morning-brief
(reportingLayer) coordination priority line (blocked/overdue handoff per project). 5 heatmap tests + tsc 0 errors.
Built. **NOT yet committed.** (Handoff-timeline treated as satisfied by the criticality-sorted interface table + next-gate KPI.)

**Phase D — Deep sync & polish: ✅ DONE (v3.17.3, 2026-07-07)**
`suggestInterfacesFromMeetings` (`lib/coordination/meetingSync.ts`) scans standup action items (v21
`meeting_minutes.data.items[]`) for text mentioning two known disciplines → proposes a cross-discipline interface,
surfaced as the "Tillögur úr fundargerðum" panel in `CoordinationRegister` (one-click create → next gate) + a
planning-prompt hint so Atlas does the same. Full docs sweep: CLAUDE.md / AGENTS.md / GEMINI.md (schema v22→v24,
coordination register + migrations v23/v24 + key files + chains + Atlas tools/approval/alert-gate), APP_STATUS.md,
BUILD_STATUS.md. 5 meeting-sync tests; tsc 0 errors; built.
**Deferred (intentional):** RFI/email→interface chain and deliverable/phase linking — speculative direction-detection
that risks noise; the meeting-sync path already covers "standup is the data source." Handoff-timeline = interface table + next-gate KPI.

**FEATURE COMPLETE (v3.17.3).** All four phases shipped, built, committed to `release/v3.16.0`. 40 coordination unit tests.

---

## 11. Locked decisions (confirmed by PM 2026-07-06)

1. **Gate set — Verkís design phases.** Seed each new project's gates as, in order:
   **Frumhönnun → Forhönnun → Verkhönnun → Útboðsgögn** (fully editable per project). `interfaceTemplates.ts`
   + the gate seeder both key off these four.
2. **Gate enforcement — Soft + per-project strict toggle.** Default: Atlas warns and Telegram-escalates on a
   RED interface at a gate, but the PM can still mark the gate `passed`. A `strictGate: boolean` in
   `coordination_milestones.data` (or a project setting) hard-blocks closure when the PM opts in. Ship soft as default.
3. **Interface template — Standard building design.** Seed the húsbygging matrix: Arkitekt→all (grids/layout);
   Burður→Lagnir/Rafmagn (penetrations, sleeves, hanger loads); Lagnir↔Rafmagn (ceiling/shaft routing);
   Loftræsting↔Burður/Rafmagn (duct penetrations, plant power). Infra/road variant deferred to a later template pack.
4. **Discipline source — reuse `project_disciplines`** (technical default). Add a lightweight "add discipline"
   shortcut on the coordination page so a project with no disciplines defined isn't a dead end.

---

## 12. Risks & mitigations

- **Self-report staleness** (no ACC API): mitigated by Atlas nagging on the standup cadence + `needed_by`
  countdowns + daily readiness snapshots that expose a flat-lining discipline. Objective ACC signals remain a *future* option, not a dependency.
- **Register fatigue:** the pre-seeded template + one-click meeting-minutes→interface chain keep data entry near-zero;
  the PM mostly *marks* status at the standup, doesn't author rows.
- **Scope creep vs finance disciplines:** strictly separate concerns — coordination tracks *handoffs & gate readiness*,
  finance tracks *hours*; they share only the discipline master list.
```
