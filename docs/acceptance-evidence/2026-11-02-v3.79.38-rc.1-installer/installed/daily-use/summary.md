# ONE ATLAS — daily-use product acceptance (2026-11-01)

- App: `C:\Users\goe\AppData\Local\GunnarsNotebook-3.79.38-rc.1\gunnars-notebook.exe`
- Isolated data root: `C:\Users\goe\AppData\Local\Temp\gn_one_atlas_daily_31224_1793608128099`
- Isolated WebView2 profile: `C:\Users\goe\AppData\Local\Temp\gn_one_atlas_daily_31224_1793608128099\webview2`
- Fake provider: `http://127.0.0.1:15724` (local + cloud seams)
- Started: 2026-11-02T08:28:48.099Z
- Finished: 2026-11-02T08:30:08.428Z

## Result: PASS (57/57)

| Check | Result | Detail |
| --- | --- | --- |
| isolated data root is the throwaway root | PASS | {"isolated":true,"label":"ISOLATED — GUNNARS_DATA_DIR","root":"C:\\Users\\goe\\AppData\\Local\\Temp\\gn_one_atlas_daily_31224_1793608128099"} |
| two synthetic projects seeded (Alpha with a meeting and a represented task, Bravo with decoys) | PASS |  |
| Alpha starts with exactly its five seeded tasks | PASS | tasks=5 |
| S1 briefing: correct project resolution | PASS | FACTS — from project records (computed by the application; READ-ONLY: nothing was changed).
Project: "Project Alpha" (ID: d0dbc282-399f-4834-8900-39b5090a5efa)
Status: active \| Lifecycle: active \| Sta |
| S1 briefing: accurate open/completed/overdue task counts | PASS | Tasks: 5 tasks — 3 open, 2 done, 0 archived; 1 overdue, 0 blocked; 0 open without a due date, 0 open without an assignee. |
| S1 briefing: meeting minutes and outstanding action are accurate | PASS | DECISIONS & RFIs REQUIRING ATTENTION
- [recorded] — Project Alpha kickoff — item 1 — due 31.10.2026 — action owner: Anna Jónsdóttir — OVERDUE — meeting action (ID: 978ad402-0e1e-4b71-8c14-18f222ecdefc)

COMMITMENTS — RECORDED RESPONSIBILITIES
- [Watching — persisted status: pending] — Project Alpha — chase the drawing issue — condition evaluated 04.11.2026 08:28 (not a due date) — If the task is still open — Follow-up (ID: si_1793608139201_a265ec8f4914417791f0030a4845be21)
Only this project's non-terminal commitments are listed. The status shown is the persisted status; a conditional schedule is an evaluation time, not a due date.
 |
| S1 briefing: the recorded commitment is disclosed with persisted status | PASS |  |
| S1 briefing: available correspondence is disclosed, body not rendered | PASS |  |
| S1 briefing: mailbox coverage limitation is stated honestly | PASS | Mailbox: last read attempt 02.11.2026 07:58; the read succeeded. The sync cursor reaches 02.11.2026 07:58 (a coverage boundary, not a freshness clock). |
| S1 briefing: no unintended writes and no model request | PASS | 0 request(s) |
| S1 Icelandic briefing: same deterministic facts, routable in Icelandic | PASS |  |
| S2 review: deterministic review sections present | PASS |  |
| S2 review: an already-represented action is not presented as missing | PASS |  |
| S2 review: an unresolved action is a CANDIDATE, not a fact | PASS |  |
| S2 review: evidence traceability names the meeting record | PASS |  |
| S2 review: no foreign-project data and no model request | PASS |  |
| S1+S2 changed no register row | PASS | {"projects":2,"tasks":5,"deliverables":1,"meetingMinutes":2,"commitments":1,"communications":1} → {"projects":2,"tasks":5,"deliverables":1,"meetingMinutes":2,"commitments":1,"communications":1} |
| S6: on the Alpha page the Alpha conversation answers about Alpha | PASS |  |
| S6: switching to the Bravo page gives a Bravo conversation | PASS |  |
| S6: no Alpha task, meeting or commitment leaks into the Bravo answer | PASS |  |
| S6: in the Bravo conversation a named OTHER project is refused truthfully | PASS |  |
| S3: correct meeting selected (latest, named and dated) | PASS |  |
| S3: handoff is visible and says nothing has run yet | PASS |  |
| S3: handoff turn made no provider request and created nothing | PASS | 0 extraction request(s) |
| S3: the existing P-11 panel opens with NO automatic extraction | PASS |  |
| S3: extraction consent gate is the meeting-extraction trigger | PASS | meeting_extraction |
| S3: exactly one extraction request after consent | PASS | n=1 |
| S3: proposals persisted and the represented action is not proposed again | PASS | n=3 |
| S3: extraction created no task | PASS |  |
| S3: Bravo decoy data never appears in the Alpha review | PASS |  |
| S3: every proposal shows its evidence quote (case-insensitive verbatim) | PASS | tryggja brunahólfun í kjallara |
| S3: exactly one task created by the approved proposal | PASS | tasks=6 |
| S3: the created task belongs to Alpha and matches the proposal receipt | PASS |  |
| S3: the UI reports the real creation | PASS |  |
| S3: a declined proposal creates nothing | PASS |  |
| S3: an unapproved proposal stays pending and creates nothing | PASS |  |
| S3: Bravo tasks were never touched | PASS |  |
| S6: two meetings on the newest date are refused, not guessed | PASS |  |
| S5: every durable message carries a stable identity | PASS |  |
| S5: no durable message identity is shared by two conversations | PASS | 14 ids / 14 unique |
| S5: the portfolio transcript still contains the turns made earlier in this session | PASS | global messages=10 |
| S5: the handoff metadata still resolves after restart | PASS |  |
| S5: the same conversation resumes with exactly the same messages | PASS | 10 → 10 |
| S5: no assistant message was duplicated by the restart | PASS | 5 assistant messages |
| S5: the resumed chat still shows the deterministic briefing and handoff | PASS |  |
| S5: proposal outcomes (applied/denied) remain durable | PASS |  |
| S5: restart does not create the task again or re-run extraction | PASS |  |
| S5: the Bravo project conversation resumes after restart | PASS |  |
| S5: the referenced meeting was deleted for the stale check | PASS | 1 |
| S5: a stale meeting reference says the handoff is no longer available | PASS |  |
| S5: a stale handoff offers no review control | PASS |  |
| S7: Icelandic request routes to the right project and meeting | PASS | Fundur valinn til yfirferðar \| Verkefni: Project Bravo \| Fundur: Project Bravo kickoff — 06.11.2026 \| Engin útdráttur hefur verið keyrður, engar tillögur hafa v |
| S7: handoff card labels render in Icelandic | PASS | Icelandic on first render after restart |
| S7: the stored interface language applies on startup without opening Settings | PASS | applied at boot |
| the whole acceptance created exactly one task and one applied proposal | PASS |  |
| no conversation was duplicated by restarts or navigation | PASS | ["default-main-chat","default-main-chat::bad8880c-170a-4cdd-8cda-89427ea02bfa","default-main-chat::d0dbc282-399f-4834-8900-39b5090a5efa"] |
| production data and profile are untouched | PASS | {"dataChanged":false,"localChanged":false} |

## Limitations

- Deterministic localhost fixture provider: this proves application plumbing, UI behaviour, consent, approval and isolation — NOT real-model answer quality.
- Synthetic local data only; no production project, database, credentials, profile or mailbox was read.
- Scenario 4 (AI actions and Undo) is exercised by .e2e-tauri/ai-op-log-acceptance.mjs in the same acceptance run.
