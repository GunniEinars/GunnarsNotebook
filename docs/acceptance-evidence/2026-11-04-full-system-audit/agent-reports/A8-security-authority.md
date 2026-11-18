# A8 — Security, authority and operational boundaries (read-only source audit)

**Agent:** A8 · **Method:** source inspection at frozen HEAD. No command,
decryption, destructive test or external probe. **Lead-Architect spot-checks:**
A8-F1 (custom-endpoint key re-hydrated into persisted store) re-read and
confirmed in `cloudProviderFactory.ts:1285-1293` + `useAiSettingsStore.ts:401-408`
(no `partialize`).

## Verified contract violations

| ID | Severity | Status | Summary | Key evidence |
|---|---|---|---|---|
| A8-F1 | P2 | **VERIFIED (source, Lead spot-check)** | The custom-endpoint API key is written back into the persisted zustand store at every boot: `updateSettings({ customEndpointApiKey: String(settings.openaiApiKey) })` after the v31 migration cleared it. `persist` has no `partialize`, so the decrypted key is stored in WebView2 localStorage (`gunnars-ai-settings`). | `cloudProviderFactory.ts:1285-1293`; `useAiSettingsStore.ts:401-408,534,658-660` |
| A8-F2 | P2 | VERIFIED (source) | Credential encryption is **not DPAPI**: AES-256-GCM under a PBKDF2 key derived from `COMPUTERNAME:USERNAME:USERPROFILE` plus a user-readable random `.encryption_salt` file beside the DB. A value stored in plaintext (legacy) is returned as-is and never re-encrypted. Documentation says DPAPI. | `encryption.rs:22,40-70,145-179,193-216,474-515`; `commands/settings.rs:18-28,111-217` |
| A8-F3 | P2 | VERIFIED (source) | Human approval is one-shot only in memory; the durable `agent_approval_delete` is fire-and-forget (`void … .catch(console.warn)`). If the delete fails and the process restarts, the card reloads and a second click can execute the same write under a fresh grant. JARVIS/Playbook cards have live-run checks; chat/loop approvals do not. | `executionLayer.ts:250,324-345`; `useAutonomousAgentStore.ts:204-211`; `knowledge.rs:4074-4138` |

## Verified controls (no violation)

- **Project authority:** fresh `project:get` every check, no cache; read failure
  refuses; `unknown` lifecycle grouped with frozen/closed; `canRead` always true;
  refusal ends "Nothing was changed." (`projectAuthority.ts:119-188,219-232`;
  `projectLifecycle.ts:111-124,177-187,223-287`).
- **Chat mutation authority:** private WeakSet/WeakMap, forged/clone/JSON refused,
  single-use reservation, field/value binding, project binding both ways
  (`mutationAuthority.ts:209-291,625-692,812-856,938-1013,1097-1112`).
- **Cloud consent:** `matchesScope` binds provider/cloudProvider/model/recipient
  set/conversation/project; request grants bind content fingerprint + payload
  digest; after-answer re-check; denial revokes broader grant; headless fails
  closed (`cloudConsent.ts:396-431,664-679,800-807,843-854`). Hash is explicitly
  non-cryptographic (64-bit FNV-class) — see A8 residual.
- **Human approval:** gated set, bound args, consumed synchronously before the
  handler, after sandbox/scope/mutation/envelope/lifecycle
  (`humanApproval.ts:65-127,180-195,421-462`; `toolExecutor.ts:4892-4906`).
- **Path/file:** mandatory root, canonicalise + separator-boundary fallback;
  `file_read/file_save/file_analyze/db_query/db_execute` removed and
  unregistered; task attachments confined + executable extensions refused;
  `resolve_app_path` rejects absolute/root/parent
  (`commands/system.rs:390-440,162-210`; `entities.rs:2594-2665`).
- **Export/import:** print iframe sandbox without scripts, markup refusal, CSP
  `script-src 'self'`, CSV formula neutralisation, URL scheme allowlist, restore
  column filtering/quoting, `REPLACE_ON_RESTORE` limited to
  `settings`/`app_state` (`exportUtils.ts:17-50,113-116`; `tauri.conf.json:34`;
  `entities.rs:2696-2708`; `backup.rs:633-710,104`).
- **Native isolation:** `test-launch-guard.mjs` requires an explicit disposable
  root, refuses production/ancestors; `neutralise-outbound.mjs` refuses the
  production DB and strips Telegram keys.
- **API:** write routes behind content-type + optional Bearer; loopback Host on
  both middlewares; constant-time operator token; auth off when no key
  (documented residual).
- **Fail-closed settings:** only explicit `true` enables; unknown trust →
  `supervised` (`useAiSettingsStore.ts:249-275`).

## Suspected / residual

| ID | Severity | Summary |
|---|---|---|
| A8-F4 | P3 | Human-approval exemption keys on `origin`; a future caller minting `approved-proposal`/`deterministic`/`scaffold` for a `delete_*` bypasses the card. All current call sites are app-only. |
| A8-F5 | P3 | `validate_path` fallback for a not-yet-existing path is a string prefix only; a junction inside the attached folder could escape. Not demonstrated. |
| A8-F6 | P3 | Provider error text is surfaced raw by `openRouterService`; `redactForDisplay` is not called on that path. |
| A8-F7 | P3 | `openRouterService` logs key presence **and length**; `settings.rs` logs key presence/model. |
| A8-F8 | P3 | A rejected `resolve_app_path` returns `base/"rejected_path"` (confined but misleading); doc/code drift in `system.rs`. |
| A8-F9 | P3 | `test-launch-guard` compares `resolve()`d paths without realpath; a junction under `%TEMP%` could alias production. |
| A8-F10 | P3 | Cloud-consent grant binding uses a non-cryptographic hash; a collision defeats re-binding detection within the 30-min TTL. |

## Not verified

No commands run by the subagent: no runtime reproduction, no `cargo test`, no
native/system launch, no decryption, no key inspection. All "VERIFIED" above is
source-proven; runtime is NOT TESTED here.

## Classification

A8 is **PARTIAL**: authority, path, export and consent *enforcement* are strong;
two documented security claims (DPAPI-grade encryption, no secrets in
localStorage) do **not** match the implementation, and one one-shot guarantee is
process-scoped.
