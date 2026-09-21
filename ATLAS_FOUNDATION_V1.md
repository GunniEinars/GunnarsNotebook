# Atlas Agentic Foundation v1

> **Read this first.** One page for a new engineer: what Atlas is, what is
> certified, and which decisions are deliberate. The engineering invariants a
> coding agent must not undo live in [`CLAUDE.md`](CLAUDE.md); the delivery
> history lives in [`ATLAS_EVOLUTION_PLAN.md`](ATLAS_EVOLUTION_PLAN.md).

| | |
|---|---|
| **Status** | **Certified and frozen.** Architecture development for v1 is closed. |
| **Application version** | `3.58.5` |
| **Certified** | 2026-09-21 |
| **Baseline name** | `Atlas Agentic Foundation v1` (an architectural baseline, **not** a semantic version) |
| **Branch** | `feature/atlas-evolution` — complete/frozen |
| **Next phase** | PM workflow / product development on `feature/atlas-pm-workflows` |

---

## 1. What Atlas is

Atlas is the one assistant in Gunnars Notebook. It observes the project registers,
answers questions, and — under explicit authorisation — changes records. It is not a
chatbot bolted onto a PM app: the app resolves identity, scope and authority
deterministically, and the model supplies language and judgement on top.

**There is one Atlas identity across every surface.** Global chat, notebook chat,
the autonomous loop, background agents, playbooks, Routines, Missions and the
Telegram/API endpoint all compose from the same layered directives in
`src/renderer/directives/` (`who`, `how well`, `how`, `what now`) via
`buildAtlasChatPrompt` / `buildAtlasLoopPrompt` / `buildAtlasAgentPrompt`.

## 2. Model modes

| Mode | Behaviour |
|---|---|
| **Local** | The app runs entirely offline. Text generation on `qwen3.5:4b` via **llama.cpp**; vision, OCR and embeddings via Ollama. Certified, with documented limitations (§7). |
| **Cloud** | Both the turn and the tool-follow-up run on the cloud model. This is the recommended interactive configuration. |
| **Hybrid** | A router decides per interactive turn whether cloud intelligence is needed. **Not a third personality** — there is no `surface_hybrid.md`; the mode resolves to local or cloud per turn. |

## 3. Cloud model and providers

```text
Cloud model:
    Gemini 3.1 Flash-Lite

Primary provider:
    OpenRouter            google/gemini-3.1-flash-lite

Fallback:
    Gemini Direct         gemini-3.1-flash-lite
```

- **One selected cloud model.** There is no intelligence-tier split between
  Flash-Lite and 3.8: one model, chosen once, for both the primary and the fallback.
- **Provider order is `OpenRouter → Gemini Direct`.** Both serve the *same logical
  model*, which is what makes the fallback safe to reason about.
- The fallback covers **provider-level** failure (quota, auth, transport, a
  provider-side model error). It is not a second opinion — a model-level fault that
  both providers share will fail both.
- Gemini 3.8 Flash was evaluated and **not selected**: same pass profile, 2.5–5×
  slower on action turns, ~2.9× the cost, and it produced a Gemini Direct `503`
  availability failure that Flash-Lite did not.

## 4. Local limitations (certified, documented)

Local is a genuine offline fallback, **not** a downgrade in safety:

- **Slow.** Interactive first token measured at ~100–140 s on the certified CPU.
  Hybrid routes interactive turns to cloud for exactly this reason.
- **Not trusted for conversational Skill selection.** On local, `run_skill` is
  deliberately **not advertised**; the deterministic "Atlas Reviews" surface reaches
  the same `runSkill()` executor with no model call at all.
- **Professional analytical judgement is limited.** Single-step work (log a task,
  update an RFI, record minutes) is realistic; multi-step chains degrade.
- **This is survivable because the failure mode is safe.** The deterministic app
  layers are authoritative: an unresolved write refuses rather than guesses
  (`targetResolution`), a refusal is never announced as success (`wasApplied`), and a
  dependency cycle is refused rather than broken (`scheduling`). A struggling local
  model produces *nothing*, not silent corruption.

## 5. Hybrid cold start

With no local first-token history, routing used to fall through to shape-only
scoring — so a one-line turn scored 0, went to the CPU model, and took **128
seconds**. Absence of latency evidence is not evidence that local is fast, so an
interactive Hybrid turn now uses **cloud until the local model has been measured**
(≥3 samples). Measured after: **1,139 ms**.

Steady state is unchanged: with enough samples, measured latency then shape decides.
Explicit Local mode is never overridden, and deterministic/background work never
reaches this decision.

## 6. Authority model

```text
model proposes
application resolves
application authorizes
toolExecutor executes
wasApplied verifies
Activity records truth
```

- **`ProjectScopeState`** is the turn's message-derived project scope:
  `trusted` · `ambiguous` · `explicit_unresolved` · `none`.
- An **ambiguous or unresolved explicit project reference vetoes project-scoped
  writes** for the whole turn. The active project is a legitimate scope only when the
  message contains **no conflicting explicit reference** — that is the load-bearing
  distinction.
- **Target identity is canonical** (an id, resolved by the app), never a name the
  model chose.
- **Provider choice never changes authority.** Cloud, Hybrid and Local execute
  through the same executor with the same guards.
- **A review/analysis turn cannot mutate the project.** The policy is derived from
  the user's own message, carried on the turn, and enforced *below* the model; the
  project-write tools are not even offered. An explicit write request always wins.

Full detail: `CLAUDE.md` → "The authority model".

## 7. Core primitives

| Primitive | Contract |
|---|---|
| **Skills** | Code-defined professional procedures — `deadline_review` (deterministic) and `rfi_impact_review` (bounded inference). One registry, one executor, one renderer. Routing hints are declared on the Skill definitions and rendered into the prompt from the registry. No user-authored Skills, no worker infrastructure. |
| **Routines** | Persistent recurrence on `scheduled_intents`. |
| **Semantic events** | Event-triggered commitments. **Deliberately ephemeral**: an event while the app is closed does not fire later; the Routine/Mission fallback sweep recovers from current database state. |
| **Missions** | Two types — `rfi_resolution`, `deliverable_issuance`. States: `active`, `needs_attention`, `completed`, `blocked`. **Completion is deterministic from domain state — the model never decides it.** |
| **Activity** | The durable ledger of what Atlas did and noticed. The only writer is the activity writer. |
| **Inbox** | A query over Activity: unresolved attention. Acknowledgment is **not** resolution. |
| **Approval-gated actions** | Mission write capability is `create_follow_up_task` **only**. Proposal persisted, exact arguments frozen, user approval required, stale-state revalidation, canonical project binding, `toolExecutor` execution, `wasApplied()` truth, exactly-once. **Action success ≠ Mission completion.** |

Explicitly **not** supported, deliberately: blanket delegation, auto-approval,
external communication from Missions, target-status mutation by a Mission, and
delete actions.

The three-way distinction worth memorising:

```text
Commitments = what Atlas owns
Activity    = what Atlas did or noticed
Inbox       = the unresolved-attention projection over Activity
```

## 8. Safety invariants

1. **One Atlas identity** — no surface may write a fresh `You are a …` system prompt.
2. **One tool executor** — `toolExecutor.ts`. Everything routes through it.
3. **One Skill executor** — `runSkill()`.
4. **One Mission evaluator.**
5. **One Activity writer.**
6. **Canonical project/entity identity** — resolved by the app, never by the model.
7. **Explicit ambiguous/unresolved scope veto** on project-scoped writes.
8. **Review-turn write restriction** derived from the user's message.
9. **No provider-owned authority** — the provider is a transport, never a decider.
10. **`wasApplied()` is mutation truth.**
11. **No model-derived Mission completion.**
12. **`OpenRouter → Gemini Direct`**, `Gemini 3.1 Flash-Lite`.
13. **Local `run_skill` is not advertised** (the deterministic surface reaches it).
14. **No workers.**
15. **No blanket Mission permissions.**
16. **Semantic events are intentionally ephemeral.**

## 9. Cost accounting

The pricing owner is `src/renderer/lib/pricingConfig.ts` — **do not duplicate a price
table in documentation**; this section states only the measured reference points.

Provider usage is captured where the provider reports it (OpenRouter
`stream_options.include_usage`, Gemini `usageMetadata`) and priced with **separate
input and output rates**. Input tokens are persisted in the pre-existing
`token_count` column.

Measured on the certified build (Flash-Lite, real provider usage):

| Turn | Input | Output | Cost |
|---|---:|---:|---:|
| simple chat | 5,887 | 29 | **$0.0015** |
| tool-use turn | 6,941 | 125 | **$0.0019** |
| RFI Skill | 7,048 | 395 | **$0.00235** |
| heavier PM turn | 13,232 | 605 | **$0.0042** |

These are **measured examples, not guaranteed future pricing** — provider prices
change, and the earlier certification report was materially wrong because it priced
Gemini with a stale fallback row.

## 10. Known limitations (non-blocking)

Both are measured, safe, and product polish — **not** Foundation work:

1. An **implicitly phrased review** does not always choose a deterministic Skill (the
   analysis is still delivered, and no wrong write occurs).
2. **Immediately after an ambiguity refusal**, the model can be over-cautious on the
   next turn in the same conversation and ask for a project where the active project
   would be correct. Zero mutation; the default is proven intact in isolation.

Plus the standing product limitation: **local interactive latency** (~100–140 s
first token) — mitigated by Hybrid, not eliminated.

## 11. Where to continue

- **Do not reopen architecture.** The router, the Skills, the Mission engine and the
  authority model are certified as they stand.
- **Next work is PM workflow / product** — new registers, new Skills, new Mission
  types and new UI belong on `feature/atlas-pm-workflows`, and each must respect the
  invariants in §8.
- A new Skill declares its own `routingHints`; a new Mission type registers in the
  Mission registry; a new tool goes in `toolSchemas.ts` **and** the gate **and** is
  advertised — implemented is not the same as reachable.
