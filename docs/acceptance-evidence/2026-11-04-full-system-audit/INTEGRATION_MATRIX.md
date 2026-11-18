# Integration matrix — ONE ATLAS full-system audit

**Source:** frozen HEAD `37112cb` / tree `ee3db8c`. **Audit binary:** unbundled
`AE564D01…C633`. **Installed:** v3.79.38-rc.1 (unchanged).

Legend: **S** = source-inspected, **U** = unit-tested this audit, **N** = native
this audit, **L** = live provider this audit, **—** = not exercised.

---

## 1. Subsystem dependency map

| Subsystem | Depends on | Startup order | Failure mode | Restart behaviour |
|---|---|---|---|---|
| Acceptance gate | `acceptance_mode_status` IPC | renderer → status → mount | missing/transient → terminal `FAILED`, no UI | re-resolved on restart |
| SQLite / schema v44 | filesystem, migration chain | Rust setup (encryption → health → DB) | `.expect` panic, or partial schema continues | reopens; failed migration retried |
| Local text model | llama.cpp, GGUF, :8080 | async setup, ≤60 s wait | logged only; foreign listener accepted | child killed on exit; auto-restart |
| Ollama vision/OCR/embeddings | Ollama :11434 | health + warm-up | ingest vision/OCR/embedding fails | jobs reset/re-queued |
| Cloud routing / consent | settings, credentials | `ensureInitialized()` not awaited | local route or consent denial | re-hydrated from DB |
| Renderer tool bridge | WebView, listener, catalogue | Rust starts Telegram/API before renderer effects | early request → 45 s timeout | listener re-registered |
| Ingest worker | DB, Ollama, assets | after job reset | per-job retry/fail | `running` reset |
| Scheduled backup | settings, FS | setup; first check +60 s | recorded in `app_state` | schedule from newest |
| Proactive autonomy | `autonomousAgentEnabled`, permission | renderer 10 s timer | disabled/fail-closed; no model call | persisted; starts only if enabled |
| Playbooks | engine, quarantine | renderer 12 s timer | automatic refused | quarantine survives |
| JARVIS | cloud or pinned local | renderer boot | cloud-only unless explicit offline; restore fails closed | paused runs restored |
| Durable state / approvals | `app_state`, SQLite, localStorage | hydrate fire-and-forget | failed hydrate keeps cache | DB wins next read |
| Shutdown | llama child, SQLite | quit event | no UI Quit control found | WAL checkpointed |

---

## 2. Twelve required integration questions

1. **Does every critical source of truth have a defined owner?**
   **Mostly.** SQLite owns records; renderer owns UI state; `app_state` owns
   durable run/focus/watermark; communications ledger owns mail identity.
   Exceptions: `history_summary` is a dead column (A1-F8/A3-F3); two owners
   define interrupted-ingest policy (A9-F3); `ai_operations_log` is unbounded
   (A1-F9).

2. **Are SQLite and the renderer consistent after writes?**
   **Mostly, with gaps.** Register writes emit `DATA_CHANGED_EVENT`; note and
   time-entry writes do not (A7-F7); the 30 s context snapshot can present
   pre-write state (A3-F8); a failed register read renders as empty (A7-F1/F2).

3. **Does RAG retrieve the correct indexed content?**
   **For PDF/image, yes by design; for office text formats, only keyword.**
   DOCX/XLSX/MD/TXT are never chunked/embedded (A2-F1, documented for XLSX only).
   Restoration drops vectors with no re-embed path (A2-F3). Citation support is
   supplied, not app-verified (A2-F9). Live retrieval quality **NOT TESTED**.

4. **Is memory separated from current authoritative state?**
   **Largely.** State grounding reads authoritative records; open loops and
   assertions carry provenance. But focus is shared across projects (A3-F2), and
   a 30 s snapshot cache can be treated as current (A3-F8). No semantic/vector
   memory exists.

5. **Does Atlas use the expected model/provider?**
   **For chat, yes by design** (pinned default only when OpenRouter+no model;
   explicit selection wins; fallback never appends DeepSeek). **JARVIS prefers
   DeepSeek Direct whenever configured** regardless of selection (A4-F3), and
   artifact repair may use a fallback provider with no recipient binding
   (A4-F2). Live routing **NOT TESTED** this audit.

6. **Are permissions enforced before execution?**
   **Yes for the executor path.** Sandbox → project scope → mutation authority →
   envelope → lifecycle (fresh read) → human approval → handler. **But the
   Telegram approval callback is not identity-bound** (P1-01), and direct
   `/v1/*` routes bypass lifecycle (P2-01).

7. **Are writes confirmed only after persistence?**
   **Mostly.** Handlers read back; `wasApplied()` gates confirmations; no-op
   refusal exists. Exceptions: Mission/watch creation can return `notApplied`
   after a row may exist (P2-03); `wasApplied` is fail-open on unknown shapes
   (A4-F7).

8. **Do Missions and Watches respect their runtime boundaries?**
   **Architecturally yes** (CREATE-ONLY, target/event-bound, notification-only,
   deterministic evaluation, dedup, re-arm). **Operationally no**: they are
   created and reported as armed while proactive monitoring is off (P1-03).

9. **Do notifications and proposals reach the correct surface?**
   Proposed changes reach the proposal cards; notifications route by presence.
   A toast is reported `sent` without awaiting (P2-02); a failed Telegram push
   loses the in-app continuity record (P2-02).

10. **Does Telegram behave according to its documented contract?**
    **Writes:** fail-closed, read-only, claim-verified — as documented.
    **Approvals:** the callback is not identity-bound (P1-01). **Chat turn:**
    local backend only, no `claimCheck` generation path (documented limitation).
    **API key:** Telegram sends no auth header (latent 401, A6-F3).

11. **Does the UI accurately reflect database state?**
    Generally yes. Failure-as-empty on Email/CO/Transmittal/Notebook/Risk
    (A7-F1/F2) and project "not found" on a failed read (A7-F3) are inaccurate.
    Several components are not localized (A7-F5).

12. **Does the application recover after restart and failure?**
    **Partly proven.** Native smoke exercised reload/lifecycle/commitment
    persistence and passed. Hard crash, mid-ingest kill, migration failure,
    provider outage and approval-replay restart are **NOT TESTED**.

13. **Do backups preserve the supported current schema?**
    **By design yes** (coverage derived from `sqlite_master`; additive restore;
    FK retry until stable; artifact chain test). **Drill NOT RE-RUN** this audit.
    Embeddings are excluded with no re-embed job (A2-F3); scheduled writer lacks
    fsync and records file-copy failure poorly (A1-F5); dangling FK count is not
    surfaced (P2-12).

14. **Are installed and source versions distinguished correctly?**
    **No.** The installed commit is recorded inconsistently (P1-04); the current
    source still declares the installed version. The audit binary is separate and
    identified by hash.

15. **Are security and isolation tests fail-closed?**
    **Mostly.** Mutation authority, project authority, consent, path validation,
    export sanitisation and native-test isolation are fail-closed by source.
    Exceptions: Telegram approval identity (P1-01); custom-endpoint key at rest
    (P2-05); approval replay after restart (P2-07); consent is not cryptographic
    (A8-F10).

16. **Are missing capabilities described as missing rather than working?**
    **Inconsistently.** Proactive commitments are described as armed while off
    (P1-03); the archive's source identity is wrong (P1-04); encryption is
    described as DPAPI (P2-06); `history_summary` and `buildAssistantContext` are
    documented as active but dead/unused (A3); `AiAuditPanel` is documented as
    mounted but does not exist (A7-F9).

---

## 3. Interactions explicitly NOT exercised

1. NSIS install → upgrade over installed rc.1 → rollback → reinstall.
2. Production launch with `__TAURI__` absent/slow.
3. Telegram/API request during startup before the renderer bridge registers.
4. Port 8080/9001 occupied at boot (foreign-model identity).
5. DB migration failure at boot (partial schema and panic).
6. Unsaved note draft flushed by quit/window close.
7. App killed mid-ingest, then restarted.
8. Hard crash/power loss, WAL recovery, JARVIS/approval reconciliation.
9. Backup restore → first boot provider/model/permission consistency.
10. Native wall-clock 30-minute cloud-consent expiry.
11. llama-server killed mid-generation / auto-restart under a live turn.
12. Full cross-system E2E at current HEAD.

These are **NOT TESTED**, not passed. They are the highest-value targets for the
next acceptance increment.
