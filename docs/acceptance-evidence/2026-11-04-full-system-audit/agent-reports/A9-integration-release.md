# A9 — Integration, reliability and Windows release (read-only source audit)

**Agent:** A9 · **Method:** source + document reconciliation at frozen HEAD. No
build/launch/install/IPC/cloud call. Findings are submitted for independent Lead
Architect review; none is self-certified.

## Integration matrix

| Subsystem | Depends on | Startup order | Failure mode | Restart | Evidence |
|---|---|---|---|---|---|
| Acceptance gate | `acceptance_mode_status` IPC | renderer → status → `effectsAllowed` | missing/malformed/transient → `FAILED`, app never mounts | re-resolved on restart | `App.tsx:157-158,448-450`; `acceptanceMode.ts:117-136` |
| SQLite/schema | FS, migration chain | Rust setup: encryption → health → DB | `.expect` panic, or partial schema continues | reopens; failed migration retried | `main.rs:350-404`; `database.rs:588-668` |
| Local text model | llama.cpp, GGUF :8080 | Rust setup async, waits ≤60 s | missing/failed logged only; foreign listener accepted | child killed on exit; auto-restart | `main.rs:469-484`; `llama_server_manager.rs:254-319,531-623` |
| Ollama vision/OCR/embeddings | Ollama :11434 | health + renderer warm-up | ingest vision/OCR/embedding fails; retry then fail | jobs re-queued | `main.rs:409-437`; `ingest_worker.rs:109-118` |
| Cloud routing/consent | settings/credentials | `ensureInitialized()` not awaited | local route or consent denial | re-hydrated from DB | `App.tsx:219-221`; `cloudProviderFactory.ts:1201-1311` |
| Renderer tool bridge | WebView + listener + catalogue | Rust starts Telegram/API in setup before renderer effects | early request → 45 s timeout; empty catalogue fallback | listener re-registered | `main.rs:499-557`; `App.tsx:198-210`; `renderer_bridge.rs:51,104-121` |
| Ingest worker | DB, Ollama, assets | after job reset | per-job retry/fail | `running` reset | `main.rs:514-534` |
| Scheduled backup | settings/FS | setup; first check +60 s | recorded in `app_state` | schedule from newest backup | `scheduled_backup.rs:229-241` |
| Proactive autonomy | enabled + permission | renderer 10 s timer | disabled/fail-closed; no model call | persisted; starts only if enabled | `App.tsx:362-382`; `autonomousAgent/index.ts:59-132` |
| Playbooks | engine + quarantine | renderer 12 s timer | automatic refused | quarantine survives | `App.tsx:388-402`; `PlaybookEngine.ts:73` |
| JARVIS | cloud or pinned local | renderer boot | cloud-only unless explicit offline; restore fails closed | paused runs restored | `App.tsx:226-231`; docs §24-26 |
| Durable state/approvals | `app_state`, SQLite, localStorage | hydrate fire-and-forget | failed hydrate keeps cache | DB wins next read | `App.tsx:198,242-253`; `durableState.ts:83-90,168-170` |
| Shutdown | llama child, SQLite | quit event | no UI Quit control found | WAL checkpointed | `main.rs:105-111,1092-1104`; `graceful-quit.mjs` |
| Build/install/upgrade | MSYS2, five owners, NSIS | `build.ps1` | exit code propagated | no candidate artefact for HEAD | `build.ps1:65-84`; `tauri.conf.json:5,40-67` |

## Findings

| ID | Severity | Status | Summary | Key evidence |
|---|---|---|---|---|
| A9-F1 | P2 | VERIFIED (source) | Production renders a full UI with no backend if `__TAURI__` is absent; `ensureTauriAdapter(5000)` gives up after ~300 ms (3 × 100 ms). Every IPC call then fails in a working-looking app. | `main.tsx:99-131`; `tauriAdapter.ts:615-637` |
| A9-F2 | P2 | SUSPECTED | Telegram/API can issue a tool request before the renderer bridge listener exists; the request waits the full 45 s. | `main.rs:499-557`; `App.tsx:210`; `renderer_bridge.rs:51,104-121` |
| A9-F3 | P3 | VERIFIED (source) | Two owners define interrupted-ingest policy (`main.rs` resets `running→queued`; worker resets `running→failed`). Main runs first, so the worker branch is normally unreachable; chunk writes are idempotent. | `main.rs:514-523`; `ingest_worker.rs:109-118` |
| A9-F4 | P2 | VERIFIED (source) | A migration failure is not a user-visible startup outcome: `run_migrations` can return `Ok` on a partial schema, or `.expect` panics with no UI. | `database.rs:661-668`; `main.rs:401-402` |
| A9-F5 | P3 | VERIFIED (source) | `ipc.system.quit` exists and the harness invokes it, but no `.tsx` calls it; docs call it a supported control. | `ipc.ts:140-141`; `graceful-quit.mjs:95` |
| A9-F6 | P3 | VERIFIED (source) | API-server bind failure after 30 retries is logged only; Telegram/operator/local API silently unavailable for the session. | `api_server.rs:2909-2945`; `main.rs:499-504` |
| A9-F7 | P3 | VERIFIED (source) | A foreign listener on :8080 is accepted as the local backend without identity verification (general chat); only Offline JARVIS pins model/build. | `llama_server_manager.rs:254-267` |
| A9-F8 | P3 | SUSPECTED | `hydrateAllDurableState()` is fire-and-forget while some legacy readers are synchronous; a stale cache can be read before the DB value arrives. | `App.tsx:198`; `durableState.ts:83-90`; `decisionActionTracker.ts:458-461` |
| A9-F9 | P1 (release process) | VERIFIED (Lead) | Version owners still declare `3.79.38-rc.1`; installed provenance records `98c9958` (which declares `3.79.37`); version-consistent baseline is `6bc537d`/`5d5c57b`. No installer exists for HEAD; upgrade/rollback unverified. | `package.json`; `Cargo.toml`; `tauri.conf.json`; readiness report §2 |
| A9-F10 | P3 | VERIFIED (source) | No systematic IPC registration/parity guard; adapter string heuristics can mis-wrap flat payloads. | `tauriAdapter.ts:472-517` |
| A9-F11 | P3 | VERIFIED (source) | The acceptance gate bricks production on a transient IPC failure (3 × 250 ms, terminal `FAILED`), with no in-process retry. | `acceptanceMode.ts:117-136`; `App.tsx:448-450` |
| A9-F12 | P3 | VERIFIED (source) | Release CSP allows `connect-src https:` (any host) and capabilities grant broad fs/shell. Security-boundary breadth, not proven exploitable. | `tauri.conf.json:34`; `capabilities/default.json:24-41` |

## Interactions NOT exercised by any harness found

1. NSIS install → upgrade over installed rc.1 → rollback → reinstall.
2. Production launch with `__TAURI__` absent/slow.
3. Telegram/API request during startup before the renderer bridge registers.
4. Port 8080/9001 occupied at boot (including foreign-model identity).
5. DB migration failure at boot (partial schema and panic paths).
6. Unsaved note draft flushed by `quit_application`/window close.
7. App killed mid-ingest, then restarted.
8. Hard crash/power loss (`kill -9`), WAL recovery, JARVIS/approval reconciliation.
9. Backup restore → first boot provider/model/permission consistency.
10. Native wall-clock 30-minute cloud-consent expiry.
11. llama-server killed mid-generation / auto-restart under a live turn.
12. Full cross-system E2E at current HEAD.

## Classification

Integration is **PARTIAL**: the dependency graph is coherent and most failure
modes are fail-closed, but release provenance (A9-F9), startup observability
(A9-F1/F4/F6) and several restart/recovery interactions are unproven.
