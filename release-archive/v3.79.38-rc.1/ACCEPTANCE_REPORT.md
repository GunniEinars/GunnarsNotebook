# v3.79.38-rc.1 — acceptance report

Date: 2026-11-02 (local)
Binary under test: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
SHA-256: `D51B1B2566F4E8630AF6F1D09BCF35F65853E12990BB00ECD8720EF628D963A0`
Source: `98c9958f4aa3a10ded3128bf8e7e97d1ed97f6a2` / tree
`ba155c665adaae7b1f71653f9bd100583de0cd89`

All native runs used an isolated `GUNNARS_DATA_DIR`, an isolated SQLite database, an isolated
WebView2 profile where the driver honoured it, synthetic records and localhost fixture providers.
No live Outlook mailbox, production credential or production database was used. The isolation gate
measured the production data root and WebView2 profile as unchanged before and after.

## Gate results

| Gate | Result |
|---|---|
| Whole-data-root isolation | **PASS — 18/18** |
| Native smoke (boot → IPC → Rust → SQLite → UI) | **PASS** |
| ONE ATLAS language startup | **PASS — 29/29** |
| ONE ATLAS deterministic briefing | **FAIL — 28/30 (2 stale harness assertions)** |
| ONE ATLAS evidence-grounded project review | **FAIL — 31/32 (1 stale harness assertion)** |
| ONE ATLAS meeting → task handoff | **PASS — 43/43** |
| ONE ATLAS durable retention | **PASS — 13/13** |
| ONE ATLAS full-answer preservation | **PASS — 18/18** |
| Conversation history integrity | **PASS — 21/21** |
| ONE ATLAS daily use | **FAIL — 56/57 (1 stale harness assertion)** |
| Actions log and Undo | **PASS — 30/30** |
| TypeScript | **PASS — 0 errors** |
| Unit suite | **PASS — 8,819 passed / 24 skipped / 0 failed (515 files passed, 16 skipped)** |
| Rust suite | **PASS — 701 passed / 0 failed / 11 ignored** (`--test-threads=1`, `export_bindings` skipped) |
| Installer static checks | **PASS** |
| Actual install / upgrade / uninstall | **NOT VERIFIED** |
| Real-model semantic quality | **NOT VERIFIED** (no paid benchmark run) |

## The four stale assertions (not a product regression)

The failing checks expect **English** headings inside **Icelandic** deterministic replies:

- `one-atlas-briefing-acceptance.mjs`: `COMMITMENTS — RECORDED RESPONSIBILITIES`,
  `RECENT CORRESPONDENCE — RECORDED FACTS`, and `FACTS — from project records` in the Icelandic
  briefing/status turn.
- `one-atlas-project-review-acceptance.mjs`: `FACTS — from project records` in the Icelandic
  status turn.
- `one-atlas-daily-use-acceptance.mjs`: `Project: "…"` and `Tasks:` in the Icelandic briefing.

The P1 localization change (commit `a10b440`, "initialize language and localize deterministic
replies") intentionally emits:

- `STAÐREYNDIR — úr verkefnaskrám`
- `SKULDBINDINGAR — SKRÁÐAR ÁBYRGÐIR`
- `NÝLEG SAMSKIPTI — SKRÁÐAR STAÐREYNDIR`
- `Verkefni:` / `Verkþættir:`

Those are asserted by `src/renderer/tests/deterministicLocalization.test.ts` and
`src/renderer/tests/projectOverviewController.test.ts`, and the native language suite passed
**29/29**, including Icelandic briefing headings, Icelandic review sections and Icelandic handoff
labels. The three legacy harnesses were not updated by the P1 commit and still assert the pre-P1
English strings. Every substantive check in those runs passed: project identity, counts, commitments,
correspondence, no decoy data, zero provider requests, no register writes, review evidence, restart
persistence and isolation. This is recorded as a harness-fixture staleness, not as a product failure;
the harnesses were deliberately **not** modified in this release task.

## Retention-specific evidence

`src/renderer/tests/oneAtlasReleaseRetention.test.ts` (10 cases) drives the real controller
persistence boundary against a real on-disk SQLite file and proves:

1. the internal-release configuration is false and calls no list/remove;
2. an ordinary turn issues no `ai:listConversations` and no `ai:clearConversation`;
3. a 100-day-old conversation survives a turn, while the pure policy would have dropped it;
4. 25 conversations in one project all survive, while the pure policy would have dropped five;
5. turns append without duplication;
6. Clear Chat remains effective;
7. a stale turn cannot resurrect cleared data;
8. portfolio / project histories remain isolated;
9. a full assistant answer is byte-identical;
10. model context remains independently bounded while the durable row is not.

Existing retention suites (`stage6Retention`, `stage6DurableRetentionSqlite`,
`stage6DurableRetentionIntegration`, `conversationDurableRetention`) pass; the integration test was
updated to assert the new non-pruning production contract and to prove non-vacuously that the pure
policy would still prune if invoked explicitly.

Native durable-retention evidence (13/13) additionally proves a 201-message / 218,198-character
conversation survives a turn, a foreign project is untouched, exact IDs and content survive a full
process restart, and Clear Chat removes only that conversation.

## Evidence locations

The authoritative record for this release run is **this report** plus the console output of the
harnesses listed above. The native harnesses write JSON reports into untracked/tracked paths under
`docs/acceptance-evidence/`; **tracked prior evidence files were restored to their baseline state
after the runs to preserve them**, so a cited tracked path may contain the earlier acceptance run
rather than this one. Untracked evidence produced or refreshed by this run remains in:

- `docs/acceptance-evidence/2026-11-01-one-atlas-daily-use/`
- `docs/acceptance-evidence/2026-11-01-one-atlas-conversation-history/conversation-history-integrity.json`

The unit and Rust suite results are recorded above from this run. No evidence directory was added to
this release archive.
