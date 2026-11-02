# ONE ATLAS — native P-10 multi-action acceptance

- Mode: **both** (both actions approved)
- App: `C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe`
- Isolated data root: `C:\Users\goe\AppData\Local\Temp\gn_one_atlas_handoff_36476_1793642669475`
- Isolated WebView2 profile: `C:\Users\goe\AppData\Local\Temp\gn_one_atlas_handoff_36476_1793642669475\webview2`
- Fake provider: `http://127.0.0.1:19776` (cloud seam)
- Started: 2026-11-02T18:04:29.475Z
- Finished: 2026-11-02T18:05:15.645Z

## Result: PASS (51/51)

| Check | Result | Detail |
| --- | --- | --- |
| isolated data root is the throwaway root | PASS | C:\Users\goe\AppData\Local\Temp\gn_one_atlas_handoff_36476_1793642669475\data |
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
| P-8a persisted the proposals | PASS | n=5 |
| the represented action is not proposed as a new task | PASS |  |
| TWO proposals are stored from ONE saved item | PASS | rows=2 |
| each of the two actions cites its OWN evidence | PASS | 54,15 |
| both proposals keep the same saved provenance | PASS |  |
| extraction created no task | PASS | tasks=1 |
| Bravo decoy data never appears in the Alpha review | PASS |  |
| the uncertain candidate is marked as uncertain | PASS |  |
| approving action A creates exactly one task | PASS | tasks=2 |
| task A carries the approved title | PASS |  |
| task A carries its own owner | PASS | björn sveinsson |
| action A receipt and task agree | PASS | applied:b42eabcd-2f65-4f0a-859f-d97b6d73a77d |
| independently approving action B creates a SECOND task | PASS | tasks=3 |
| task B carries the approved title | PASS |  |
| task B carries its own owner | PASS | anna jónsdóttir |
| the two independently approved tasks have distinct ids | PASS |  |
| action B receipt and task agree | PASS | applied:14348d0d-cf99-4395-a057-deefbe00ae3a |
| unapproved proposals stay pending and create nothing | PASS | pending=3 |
| Bravo tasks were never touched | PASS |  |
| re-extraction used the existing consent gate (prompt or a live identical-payload grant) | PASS | live identical-payload grant |
| re-extraction does not duplicate the applied task | PASS | tasks=3 |
| re-extraction does not duplicate proposals | PASS | 5 → 5 |
| the previously applied proposal(s) are still exactly the approved rows | PASS | applied=2 |
| the two actions from one item are still exactly two rows | PASS |  |
| the handoff is restored from durable conversation metadata | PASS |  |
| proposal state survives a restart | PASS |  |
| restart does not recreate the task(s) | PASS | tasks=3 |
| restart does not re-run extraction automatically | PASS |  |
| the acceptance meeting was deleted for the stale check | PASS | 1 |
| an old handoff whose meeting was deleted says so | PASS | Meeting selected for review \| Project: Handoff Alpha \| Meeting: Handoff Alpha design meeting — 05.11.2026 \| No extraction has run, no proposals have been create |
| a stale handoff offers no review control | PASS |  |
| production data and profile are untouched | PASS | {"dataChanged":false,"localChanged":false} |

## Limitations

- Deterministic localhost fixture provider: this proves plumbing, consent, approval, isolation and exactly-once — NOT real-model extraction quality.
- Synthetic local data only; no production project, database, credentials or mailbox was read.
- The review dialog is the existing P-11 surface; this harness does not re-certify P-10 extraction quality.
