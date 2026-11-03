# Mission status-update authority — native acceptance evidence

Date: 2026-11-02
Branch: `feat/atlas-b2-project-intelligence`
Phase A commit (Mission creation): `5bb4d353ef75bc8d789b16caa98ae113d2b4064e` (tree
`e6ab881e5c6cc7c1f902147c7c618eb76d609319`)
Status-authority increment (this evidence): committed locally in its closeout as
`fix(atlas): authorize canonical rfi and deliverable status updates`. `watch_for_event` chat
creation remains **not authorised** in this increment; legacy Part 18 is still blocked pending the
separate event-watch increment.

## Artifact

- Binary: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
- Size: 28,320,156 bytes
- SHA-256: `2B5E930961F9353F99AEFCA4E4FB9CB8F6AD82AC719E6747B2D845F312ABF8E7`
- Build: `npx tauri build --no-bundle --target x86_64-pc-windows-gnu` (no installer)
- Isolation: `.e2e-tauri/lib/tauri-session.mjs` → `buildVerifiedLaunchEnv` validated a disposable
  temp data root before any process started; the app reported
  `{"isolated":true,"root":"C:\\Users\\goe\\AppData\\Local\\Temp\\gn_mission_status_…"}`.
- Provider: localhost OpenAI-compatible scripted stand-in; no cloud key, no external call.

## Command

```powershell
node .e2e-tauri/mission-status-authority.mjs
```

## Result

28/28 checks passed, across a process restart:

1. The application reported the isolated data root (`isolated: true`).
2. `Lokaðu RFI-701` closed the ONE app-resolved row; the sibling RFI was untouched.
3. `Settu AF-101 í vinnslu` moved the ONE app-resolved deliverable to `in_progress`.
4. A read-only question (`Hvað er staða RFI-701?`) wrote nothing.
5. A state report (`AF-101 er í vinnslu`) wrote nothing.
6. A negated instruction (`Ekki loka RFI-702`) wrote nothing.
7. A model-selected different id closed nothing.
8. An unrelated sibling field (`priority`) refused the whole call.
9. A model-selected different status refused the whole call.
10. A model-named different project wrote nothing, in either project.
11. A same-reference row in ANOTHER project was untouched; this project's was closed.
12. No status write created a task or raised a proposal.
13. A Mission was created through chat with the canonical deliverable/RFI target.
14. The user-authorised answer landed on the canonical RFI.
15. The EXISTING read-only Mission evaluator completed the Mission (`mission.completed` Activity).
16. No proposal was applied without approval.
17. No task was created by any status change; the proposal count was unchanged.
18. The Mission row survived a restart as `completed`, and every status persisted.
19. No proposal was applied across the restart.

Raw report: `native-mission-status-authority-report.json`.

Mission evaluation in step 15 runs on the EXISTING autonomous runtime. The harness enables that
mechanism for its own isolated profile (the durable permission record the Settings toggle writes)
after the status-authority cases, and disables it before the restart; it adds no trigger, evaluator
or authority.

## Legacy Mission lifecycle (Parts 19–22)

Run with `GNN_E2E_ONLY` and `GNN_E2E_AUTONOMY=1` on the same binary:

| Part | Result |
|---|---|
| Part 19 — RFI Mission: creation → evaluation → completion | 12/12 |
| Part 20 — Activity / Inbox: attention, ack, auto-resolution | 16/16 |
| Part 21 — deliverable issuance Mission | 16/16 |
| Part 22 — Mission action proposal: approve the exact frozen action | 17/17 |

The fixtures now ask with an explicit command (`Settu/Merktu …`) and queue only the authorised
`status` field; a state report is covered as a negative in the unit and native suites. The
`GNN_E2E_AUTONOMY=1` prerequisite enables the EXISTING runtime that owns the semantic-event triggers
and the Mission evaluator; proactive monitoring is OFF by default (v3.79.33).

**Part 18 (`watch_for_event`) still fails** with "not covered by the request's authority": that
register has no chat grant family. It is unchanged by this work and the full suite is not claimed
green.

## Other regressions on the same binary

- `one-atlas-cloud-fixture-acceptance.mjs` — 34/34.
- `cloud-seam-regression.mjs` — passed.
- `one-atlas-meeting-handoff-acceptance.mjs` — 48/48.
- `mission-chat-authority.mjs` — 18/18 (Mission creation unchanged).

Fixture results are not model-quality measurements. No live provider was called.

## Scope

- No schema migration, no Rust source change (mission-tagged Rust tests 9/9).
- No installer, installation, push or tag. Installed production remains v3.79.38-rc.1.
- Mission execution, workers, Playbooks, proposals, background dispatch and non-status field
  writes are not authorised by this evidence.
