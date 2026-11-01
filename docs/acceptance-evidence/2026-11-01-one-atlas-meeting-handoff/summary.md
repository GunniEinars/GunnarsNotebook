# ONE ATLAS Increment 1D — native meeting-handoff acceptance

- App: `C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe`
- Isolated data root: `C:\Users\goe\AppData\Local\Temp\gn_one_atlas_handoff_40084_1793556931625`
- Isolated WebView2 profile: `C:\Users\goe\AppData\Local\Temp\gn_one_atlas_handoff_40084_1793556931625\webview2`
- Fake provider: `http://127.0.0.1:19784` (cloud seam)
- Started: 2026-11-01T18:15:31.625Z
- Finished: 2026-11-01T18:16:20.696Z

## Result: PASS (43/43)

| Check | Result | Detail |
| --- | --- | --- |
| isolated data root is the throwaway root | PASS | C:\Users\goe\AppData\Local\Temp\gn_one_atlas_handoff_40084_1793556931625\data |
| seeded two projects with lookalike meetings and overlapping tasks | PASS |  |
| Alpha starts with exactly the represented task | PASS |  |
| Bravo has its decoy task | PASS |  |
| handoff is visible in the conversation | PASS |  |
| handoff names the resolved project | PASS | Meeting selected for review |
| handoff names the resolved meeting | PASS |  |
| handoff names the meeting date | PASS |  |
| handoff says nothing has run yet | PASS |  |
| the handoff turn issued NO extraction provider request | PASS | 0 extraction request(s) |
| the handoff turn was not sent to a model at all | PASS |  |
| the handoff alone created no task | PASS |  |
| the handoff alone created no proposal | PASS | proposals=0 |
| the handoff opened the existing P-11 review surface | PASS |  |
| opening the review surface issued NO provider request | PASS | 0 extraction request(s) |
| the panel offers the user its own extraction control | PASS |  |
| consent request is the meeting-extraction trigger | PASS | meeting_extraction |
| no extraction request was sent before consent | PASS |  |
| exactly one extraction provider request after consent | PASS | n=1 |
| P-8a persisted the proposals | PASS | n=3 |
| the represented action is not proposed as a new task | PASS |  |
| extraction created no task | PASS | tasks=1 |
| Bravo decoy data never appears in the Alpha review | PASS |  |
| the uncertain candidate is marked as uncertain | PASS |  |
| exactly one task was created by the approved proposal | PASS |  |
| the created task belongs to Alpha | PASS |  |
| the proposal receipt and the task agree | PASS | applied:acdacb64-7f57-4849-b581-f8eb59e92d46 |
| the UI reports the real creation | PASS |  |
| a declined proposal creates no task | PASS | tasks=2 |
| an unapproved proposal stays pending and creates nothing | PASS | pending=1 |
| Bravo tasks were never touched | PASS |  |
| re-extraction used the existing consent gate (prompt or a live identical-payload grant) | PASS | live identical-payload grant |
| re-extraction does not duplicate the applied task | PASS | tasks=2 |
| re-extraction does not duplicate proposals | PASS | 3 → 3 |
| the previously applied proposal is still exactly one applied row | PASS |  |
| the handoff is restored from durable conversation metadata | PASS |  |
| proposal state survives a restart | PASS |  |
| restart does not recreate the task | PASS |  |
| restart does not re-run extraction automatically | PASS |  |
| the acceptance meeting was deleted for the stale check | PASS | 1 |
| an old handoff whose meeting was deleted says so | PASS | Meeting selected for review \| Project: Handoff Alpha \| Meeting: Handoff Alpha design meeting — 05.11.2026 \| No extraction has run, no proposals have been create |
| a stale handoff offers no review control | PASS |  |
| production data and profile are untouched | PASS | {"dataChanged":false,"localChanged":false} |

## Limitations

- Deterministic localhost fixture provider: this proves plumbing, consent, approval, isolation and exactly-once — NOT real-model extraction quality.
- Synthetic local data only; no production project, database, credentials or mailbox was read.
- The review dialog is the existing P-11 surface; this harness does not re-certify P-10 extraction quality.
