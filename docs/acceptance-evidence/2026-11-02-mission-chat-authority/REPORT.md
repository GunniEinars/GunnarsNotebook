# Mission chat-creation authority - native acceptance evidence

Date: 2026-11-02
Baseline: `feat/atlas-b2-project-intelligence` @ `dca44bc4c771b5ad0c33effc7a3ba232134d06ee`
Tree: `99ec6471d059e4a1de956987ddd23bbaace84e53`

## Artifact

- Binary: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
- Size: 28,319,132 bytes
- SHA-256: `DE11F95AE48A3996423AC8804CFCFA7B9E0351EB06CF616B862CA562C0678288`
- Build: `tauri build --no-bundle --target x86_64-pc-windows-gnu` (no installer)
- Isolation: `.e2e-tauri/lib/tauri-session.mjs` -> `buildVerifiedLaunchEnv` validated a disposable
  temp data root before any process started.
- Provider: localhost OpenAI-compatible scripted stand-in; no cloud key configured.

## Command

```powershell
node .e2e-tauri/mission-chat-authority.mjs
```

## Result

18/18 checks passed, across a process restart:

1. The application reported the isolated data root (`isolated: true`, `GUNNARS_DATA_DIR`).
2. One Mission was created through the real chat tool path.
3. Persisted `projectId` is the bound project.
4. Persisted `missionTargetId` is the canonical RFI id, not the name.
5. Persisted `missionStatus` is `active` (Monitoring).
6. The row is `commitmentKind='mission'` and `triggerKind='mission'`.
7. No RFI was created by the Mission.
8. No task was created by the Mission.
9. No proposal was raised.
10. No Activity was written by creation.
11. The sibling project has no Mission.
12. A read-only Mission question created no row.
13. A model-chosen different target was refused.
14. A model-chosen different project was refused.
15. The Mission survived a process restart with its canonical target and active status.
16. A repeat request after restart was refused by the durable duplicate guard (exactly one row).
17. The surviving Mission still targets the original canonical RFI.
18. Proactive monitoring remained OFF.

Raw report: `native-mission-chat-authority-report.json`.

## Legacy Mission scenarios

Creation assertions pass in all four parts. Later lifecycle steps remain blocked by the separate
RFI/deliverable update-authority gap (a state-report message and/or an unsettled status value), not
by Mission creation:

- Part 19: 5/5 creation assertions pass; completion/notification blocked.
- Part 20: 1/1 creation assertion passes; attention item blocked.
- Part 21: 4/4 creation assertions pass; escalation/completion blocked.
- Part 22: 1/1 creation assertion passes; proposal blocked.

This evidence does not claim Parts 19-22 pass.
