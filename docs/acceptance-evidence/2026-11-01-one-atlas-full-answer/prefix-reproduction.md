# P2 pre-fix reproduction (probe)

Purpose: prove the new regression suite FAILS against the pre-P2 truncation rule,
so the fix cannot be vacuous.

Procedure (no commit, no build):

1. Reintroduced, temporarily and only in the working tree, the removed
   `MAX_RESPONSE_CHARS` slice in `AgentController.updateContext`
   (`local 1,200 / cloud 2,000`, sliced `historyContent` used as the durable
   assistant entry).
2. Ran `npx vitest run src/renderer/tests/conversationFullAnswerPreservation.test.ts`.
3. Reverted the probe immediately and re-ran the same file.

Result:

| state | outcome |
|---|---|
| pre-fix rule reinstated | **7 failed / 7 passed (14)** |
| probe reverted (production code) | **14 passed (14)** |

Raw output: `prefix-reproduction.txt` (ANSI-coloured Vitest output, untracked).

The failing assertions in the probe are exactly the durable-identity checks:
the displayed deterministic briefing passes `> 6,000 chars` while the stored
assistant entry is the truncated string, so `persisted === displayed` fails, the
reload check fails, and the later-turn preservation check fails. Under the
pre-fix rule the stored local answer is `1,200 + "…"` = 1,201 characters; the
cloud bound is the same code path with 2,000, i.e. the reported **2,001**
characters.

No production file retained the probe: `TEMPORARY PRE-FIX` and
`MAX_RESPONSE_CHARS` do not exist in the working tree's code (only in the
explanatory comment in `updateContext`).
