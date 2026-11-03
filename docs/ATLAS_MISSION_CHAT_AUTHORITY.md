# ATLAS MISSION CHAT CREATION AUTHORITY

Status: implemented and accepted on the changed-source unbundled build, and **committed locally** as
`fix(atlas): authorize project-bound mission creation from chat` on
`feat/atlas-b2-project-intelligence` (Phase A of the Mission status-authority increment).
Not installed, not pushed, no installer. Production remains **v3.79.38-rc.1**.

Baseline: branch `feat/atlas-b2-project-intelligence`, HEAD
`dca44bc4c771b5ad0c33effc7a3ba232134d06ee`, tree
`99ec6471d059e4a1de956987ddd23bbaace84e53`.

## 1. Scope

This increment makes **one** thing possible: a genuine user instruction can create **one**
user-described Mission through the existing ONE ATLAS chat authority. It does not add:

- a Mission execution engine, worker, scheduler, Playbook or tool executor;
- autonomous Mission creation or execution;
- a new proposal system, approval card or operation log;
- any change to DeepSeek/Gemini/OpenRouter routing, consent or attribution.

## 2. The defect

`create_mission` was advertised, gated, implemented, and exercised by the legacy native Mission
scenarios. The ONE chat authority returned no grant for it:

- no `mission` register existed;
- no Mission command was recognised as write language, so the message produced no write-basis
  candidate;
- `REGISTER_GRANTS` had no `mission` family;
- `CHAT_SINGLE_RECORD_TOOLS` did not admit the tool.

`authorizeMutation` therefore refused every call with `NO_MATCHING_GRANT`, before the handler ran.
The Mission engine itself was not faulty.

## 3. The contract

### A command, not a noun

`isMissionCommand()` recognises the user's own command in both languages:

- `Fylgdu X eftir`, `Fylgstu með X`, `Fylgist með X`, `Fylgjast með X`;
- `Hafðu eftirlit með X`;
- `keep on X`, `keep an eye on X`, `keep monitoring/tracking/following X`;
- `follow/monitor/track/watch X ... until ...`;
- `take responsibility for X`;
- `create a mission ...`.

It requires command position (start of message/clause, after a clause conjunction) or a polite
request frame (`Geturðu ...?`, `Can you ...?`, `Please ...`), reads the user's own words (quoted
content is content), and skips a negated frame. A question or a statement of intent creates no
grant.

### One grant, one operation

`REGISTER_GRANTS.mission` is **CREATE-ONLY** and `cardinality: 'single'`:

- an applied creation consumes the grant; a replay in the same turn is refused (`REPLAY`);
- a write that did not apply releases the grant for a genuine retry;
- the grant never authorises an update, a delete or an execution.

### Project binding

A Mission is project management. The authority is the app-established project for the turn (the
typed Notebook operation, the project the user named, or the project page). No project context means
**no grant**. A model-supplied different `projectId` is refused (`PROJECT_MISMATCH`), and the handler
re-checks the resolved project's lifecycle before writing.

### Target binding

The app binds the target it can prove:

- an RFI resolved by `entityPreflight` (reference or full title) binds the canonical id, the
  reference and the row's label as accepted aliases;
- with no resolved row, exactly one reference in the clause (`AF-102`) binds the model's
  `entityName`;
- two rows or two references in one clause is ambiguity and produces **no** grant;
- the handler still resolves the name strictly inside the project and refuses an unknown or
  ambiguous row. A deliverable named only by title has no preflight source; the handler resolves it
  (the grant is not target-bound in that one case).

### Kind binding

When the target is known, the Mission kind follows its register: an RFI binds
`rfi_resolution`; a deliverable binds `deliverable_issuance`. A sibling kind is refused by the
field/value constraint.

### Persisted verification

`create_mission` re-lists the project's commitments and requires the created row to exist with the
same id, project, `commitmentKind='mission'`, mission kind, canonical target id and
`missionStatus='active'`. A missing or unreadable row returns `notApplied` and no confirmation.

## 4. Creation is not execution

A creation grant persists **one commitment row**. It cannot start workers, JARVIS runs, shell
commands, emails/messages, Playbooks, tasks, register writes, recurring actions, or another
project's records.

Mission evaluation remains the existing read-only engine: a semantic event or the autonomous sweep
observes the target, records Activity, may raise a **proposal** that needs human approval, and never
executes a write from Mission content. Proactive monitoring stays OFF by default and was not enabled
by this change. The parent-only executor, approval gate, JARVIS worker boundary and Playbook
quarantine are unchanged.

## 5. Evidence

| Layer | Result |
|---|---|
| Full unit suite | 8,967 passed / 25 skipped / 0 failed (541 files) |
| Focused mission suite | 21/21 (`missionChatAuthority.test.ts`) |
| Related authority batch | 42/42; guards 193/193 |
| Rust mission-tagged tests | 9/9 (`cargo test mission -- --test-threads=1 --skip export_bindings`) |
| Native focused harness | 18/18, isolated guarded root, across a process restart |

Native report:
`docs/acceptance-evidence/2026-11-02-mission-chat-authority/native-mission-chat-authority-report.json`.

Native binary used for the Phase A acceptance: `gunnars-notebook.exe`, 28,319,132 bytes, SHA-256
`DE11F95AE48A3996423AC8804CFCFA7B9E0351EB06CF616B862CA562C0678288` (unbundled, not installed).
The status-authority (§7) rebuild is 28,320,156 bytes, SHA-256
`2B5E930961F9353F99AEFCA4E4FB9CB8F6AD82AC719E6747B2D845F312ABF8E7`; the 18/18 harness was re-run
on it unchanged.

Legacy Mission E2E creation assertions pass in all four parts: Part 19 5/5, Part 20 1/1, Part 21
4/4, Part 22 1/1. The later lifecycle steps are now covered by the companion status-update authority
(§7) and pass when the parts run with `GNN_E2E_AUTONOMY=1`: Part 19 12/12, Part 20 16/16, Part 21
16/16, Part 22 17/17. The opt-in flag exists because proactive monitoring is OFF by default and owns
the semantic-event triggers and the Mission evaluator. Part 18 now passes in the separate,
committed event-watch increment (§6; current-state §34); the full legacy suite is still partial.

## 6. Remaining gaps

- `watch_for_event` chat authority is **implemented and committed** as
  `fix(atlas): authorize notification-only event watches from chat`: CREATE-ONLY, target/event-bound,
  notification-only, with duplicate and restart coverage. Part 18 passes 10/10 and
  `.e2e-tauri/event-watch-authority.mjs` passes 38/38. The full legacy suite is **not** green
  (Parts 12/13 and the stale Part 23 fixture); see
  [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md) §34.
- The HTTP bridge still fails writes closed. Telegram's chat-turn **generation** remains local and
  has no write authority; its **reply text is claim-verified** by the ONE renderer verifier
  (Stage 4). This supersedes the older “does not run the renderer claim check” wording; see
  [`architecture-decisions/ADR-04-external-chat-authority-boundary.md`](architecture-decisions/ADR-04-external-chat-authority-boundary.md)
  and current-state §35.
- Mission **execution** is not enabled or authorised here.
- Deliverable missions named ONLY by title are resolved by the handler; a reference-coded
  deliverable (`AF-…`) is preflight-resolved and bound (§7).
- No operation-log/undo entry was invented for Missions; they are commitments, not canonical
  register rows.
- Live-model Mission quality was not run; the native provider is a localhost scripted stand-in.
  DeepSeek V4.1 Flash 1017 remains the intended production primary; provider selection, consent and
  attribution are unchanged.

## 7. Companion increment — canonical RFI / deliverable status updates (committed in this closeout)

Mission **creation** is closed. The legacy lifecycle steps needed a separate, bounded capability:
a genuinely user-authorised `update_rfi` / `update_deliverable` status change. That is now
implemented and native-tested; full contract and evidence live in
[`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md) §33.

- **Creation, evaluation, execution and Undo are four different things.** Mission creation persists
  one commitment row (this document). Mission evaluation is the existing read-only engine. Mission
  execution is **not enabled**. Mission Undo is **not implemented** — no operation-log entry is
  written for a commitment, and none is claimed.
- A user-authorised register update may cause the evaluator to observe a new state and complete,
  defer, or escalate the Mission later. The Mission gains **no** write authority from that: there is
  no new Mission grant, tool, executor, worker, Playbook, proposal application or background
  dispatch.
- The status authority is ONE row, ONE `status` field, ONE canonical value the user's words settle,
  project/conversation scoped, single-use, with the persisted row read back. Non-status fields are
  refused whole; a create-shaped clause naming an existing reference is refused rather than
  converted into a duplicate row.
- Legacy fixtures now ask with an explicit command (`Settu/Merktu …`) and send only `status`; a state
  report is a negative case. The authority does not interpret a description of the world as an
  instruction to change it.

### Git and installed state

- Phase A (this document's creation authority): committed locally as
  `5bb4d353ef75bc8d789b16caa98ae113d2b4064e`, tree `e6ab881e5c6cc7c1f902147c7c618eb76d609319`.
- Status authority (this companion increment): committed locally in this closeout as
  `fix(atlas): authorize canonical rfi and deliverable status updates`; its evidence is
  [`acceptance-evidence/2026-11-02-mission-status-authority/`](acceptance-evidence/2026-11-02-mission-status-authority/).
- `watch_for_event` chat creation: **implemented and committed** as
  `fix(atlas): authorize notification-only event watches from chat` (CREATE-ONLY,
  target/event-bound, notify-only). Legacy Part 18 passes 10/10; the dedicated watch harness passes
  38/38. The **full legacy suite is not green** (Parts 12/13 remain the documented HTTP-bridge gap;
  Part 23 stops on a stale state-report fixture). See current-state §34.
- Mission evaluation remains the existing conditional/read-only engine; Mission **execution** is
  not enabled. No Undo entry is written for a status update. Live-model quality was not verified
  (the native provider is a scripted localhost stand-in).
- Installed production: **v3.79.38-rc.1**, untouched. No installer, installation, push or tag.
