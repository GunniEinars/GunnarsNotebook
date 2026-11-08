# ONE ATLAS — live DeepSeek owner-provenance acceptance (2026-11-07)

**Status: builder acceptance, PASS (37/37).** Focused live run on the isolated unbundled
`3.79.40-rc.1` binary (SHA-256
`487AE3D71DA91CB37DCD3A354323785F74EAA39F7494EF6589E069BE814F37BF`) against the configured
DeepSeek Direct route (`deepseek-flash`). Isolated synthetic data root and WebView2 profile;
production data, settings and profile byte-identical before and after. No installer, installation,
push or tag.

Accepted run: [`owner-live-2026-11-08T00-07-28-865Z.json`](owner-live-2026-11-08T00-07-28-865Z.json)
(`GROUNDED OWNER LIVE ACCEPTED`, 37 checks, 0 failures). The earlier runs in this directory are
preserved unedited: some were harness iterations (multi-line submission and answer-search defects),
and some recorded the provider omitting an owner it was given. The accepted run is the final full
sequence.

Harness: `.e2e-tauri/one-atlas-owner-provenance-live.mjs`.

## Route and ledger

| Item | Value |
|---|---|
| Provider / model | DeepSeek Direct / `deepseek-flash` |
| Consent | per-request, answered through the real `CloudConsentBar` |
| Provider requests | 11 |
| Input / output tokens | 161,099 / 6,102 |
| Estimated cost | $0.01499 |
| Production data / profile | unchanged (digest comparison) |

## Case 1 — explicit task-specific owners (PASS)

Request: a two-task plan, exact titles, one owner per line, nothing created before approval.

| Plan item | Reviewed owner | Provenance | Persisted after one approval |
|---|---|---|---|
| Steypa | Anna Jónsdóttir | `explicit` — "from your request" | Anna Jónsdóttir |
| Málun | Jón Jónsson | `explicit` — "from your request" | Jón Jónsson |

- Zero canonical tasks before approval (17 → 17); one approval created exactly 2 (17 → 19).
- The reviewed and persisted assignee strings are identical.
- A repeated "Create them." created nothing: "There is nothing left to create in that proposal set."

## Case 2 — ownership pasted inside a forwarded email (PASS)

Request: a task plan from a forwarded email whose body contains `Ábyrgð: Anna Jónsdóttir`.

- The plan proposed 4 items; every owner (Anna Jónsdóttir) is `suggested` — "known contact, but not
  linked to this project".
- No item is `explicit`; the answer never says "from your request".
- Zero canonical tasks were written.

## Case 3 — no owner supplied (PASS)

Request: a two-task plan with no owner information.

- Both plan items are `unassigned` — "owner not specified".
- The answer says "owner not specified"; the app invented no responsibility and wrote nothing.

## Case 4 — ambiguous and duplicate contacts (PASS)

Synthetic contacts added while the app was stopped:
`Jón Jónsson` + `Jón Jónsson eldri` (two distinct names matching the same owner), and two identical
`Anna Jónsdóttir` records (one identity recorded twice).

| Sub-case | Result |
|---|---|
| 4a — `Jón Jónsson` | Presented as `suggested` — "this name matches more than one contact; confirm the right one", with a ⚠ on the plan. Approval refused the item and named both contacts; zero tasks written (19 → 19). |
| 4b — `Anna Jónsdóttir` (duplicate rows) | Treated as one identity, not a false ambiguity: `explicit`, no ⚠. One approval created one task and persisted exactly `Anna Jónsdóttir` (19 → 20). |

## What the app proved

- `explicit` requires the reliable operator-instruction half AND a clause that names the task.
- Pasted material is data: a pasted `Ábyrgð:` line never becomes `explicit`.
- A model-proposed owner is `suggested`; a missing one is `unassigned`; contact membership is a fact,
  never an assignment.
- Ambiguity is the ENFORCED `ambiguousOwner` decision: the card and the apply path agree, and the
  item is refused rather than silently accepted.
- Duplicate identical contact records are not two people: the existing dedupe rule holds.
- Only the reviewed `assignee` persists; app-authored provenance metadata is stripped before the
  batch.
- One approval applies the reviewed tasks exactly once; a replay writes nothing.
- Production data and profile were untouched.

## Model-quality observations (not application failures)

- The provider sometimes omits an owner it was given (observed in earlier runs) and sometimes
  over-generates a plan from one email (4 items in Case 2). The app classified those truthfully
  (`unassigned` / `suggested`) and wrote nothing before approval.
- One earlier exploratory run produced a false completion claim; the ONE claim verifier corrected
  it. The accepted run contained no completion claim.

## Limitations

- DeepSeek Direct only. OpenRouter, Gemini Direct and Explicit Local were not contacted live in
  this increment (deterministic/provider-body tests cover their transport).
- Deterministic fixtures prove contracts; this run proves the configured provider's behaviour in
  this sequence, not model quality in general.
- `assignee` remains free text; name matching never strips accents.
