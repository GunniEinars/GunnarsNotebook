# Gunnars Notebook — personal, single-user, single-machine development policy

**Status:** adopted 2026-10-25.
**Applies to:** all development, testing, release and documentation work in this repository.
**Supersedes:** any earlier wording that implies general distribution, multi-user support,
multi-machine portability or a mandatory external Windows installation test.

---

## 1. What this product is

Gunnars Notebook is a private, single-user application built exclusively for its owner and the
owner's existing Windows workstation.

- It is **not a commercial product**.
- It is **not intended for public distribution**.
- It does **not** need to support arbitrary Windows PCs, usernames, hardware configurations or
  external customers.
- It is designed for **dependable management of complex, real projects** by one person, using the
  application's documents, records, planning tools, AI workers and permissioned actions.

Every development and testing decision must reflect this. Features that exist only to serve
multi-user operation, enterprise deployment, tenant isolation, portability to unknown hardware or
public distribution are out of scope unless the owner explicitly requests them.

## 2. The current machine is the target environment

Optimise for the existing, verified environment:

| Item | Value |
|---|---|
| Platform | Windows 11 Enterprise 25H2, x64 |
| CPU | Intel Core Ultra 7 255U (12 cores / 14 threads) |
| RAM | 32 GB DDR5-5600 |
| GPU | Integrated Intel Graphics; llama.cpp is CPU-only on this installation |
| Installation | Existing Gunnars Notebook installation under `%LOCALAPPDATA%\Gunnars Notebook` |
| Installed release | Not pinned here: read `docs/APP_STATUS.md` (it was v3.79.36 when this policy was adopted) |
| Production database | SQLite at `%APPDATA%\com.gunnar.notebook\database\gunnars.db`; schema version per `docs/APP_STATUS.md` (it was 42 at adoption) |
| Local text model | Validated **Qwen3.5-4B Q4_K_M** GGUF |
| Local runtime | Validated **llama.cpp build 10453** |
| Local port | `127.0.0.1:8080`, one parallel slot, 16,384 context |
| Vision / OCR / embeddings | Ollama `127.0.0.1:11434` with the existing models |

Machine-specific paths and configuration are acceptable when verified and documented. Do not
require portability to another computer as a release condition. Do not download alternative models,
replace runtime files, or modify Windows security/virtualization settings as part of normal work.

## 3. Stop requiring an external Windows installation test

The isolated installer/upgrade acceptance was **BLOCKED** because no disposable Windows environment
exists on this machine. That is an environmental limitation, not a demonstrated installer defect.
The **BLOCKED** result is preserved and must not be rewritten as **PASS**.

Do not:

- require a second computer;
- enable Hyper-V or Windows Sandbox;
- create Windows accounts;
- request elevated privileges;
- modify VBS or endpoint-security settings;
- execute the NSIS installer in the production profile merely to clear an acceptance gate.

Preserve the existing static installer review and native acceptance results. Mark the actual
installer-upgrade path as **UNVERIFIED** until the owner explicitly authorises it.

> **Update 2026-11-18 — Track A is closed; sections 4 and 5 (Track A) are history.** v3.79.37 was
> never installed and was superseded: the app was upgraded on this machine from a verified backup to
> 3.79.39-rc.1 (2026-11-05) and later to 3.79.53-rc.1 (2026-11-16), per `docs/APP_STATUS.md`. The
> isolated second-profile install remains BLOCKED/UNVERIFIED (no disposable Windows environment).
> Sections 1-3 and 6-9 remain in force.

## 4. Preserve v3.79.37 (historical)

The verified v3.79.37 installer is archived at
[`release-archive/v3.79.37/`](../release-archive/v3.79.37/):

| Item | Value |
|---|---|
| Installer | `Gunnars Notebook_3.79.37_x64-setup.exe` |
| Bytes | 9,446,896 |
| SHA-256 | `7B86FDF51F655AC44EB44767DB6BC321C3D95AA9AA26DE635462CE8B4C0D6D6C` |
| Signature | **NotSigned** |
| Unbundled RC binary | `release-archive/v3.79.37-rc/gunnars-notebook.exe`, 27,610,836 bytes, SHA-256 `AFFF29BEA26AB96EFF298747E08656EE04571073D46A8306E1CCD366B20B35E2` |
| Source commit | `dc0143121f13c27f918917e180a335a55e46c27a` |
| Expected installed payload | `B9BD44E6C31C6B63F992070ECBCBFF21D98670E1C75A768B5F75159A94DFD1F0` — **UNVERIFIED** |
| v3.79.36 rollback identity | Installer `4E17569D...64DF5`; installed executable `49A48593...410F`; see the release manifest |

No installer execution, production upgrade or first launch is authorised by this policy. The
release manifest records the full identity, rollback prerequisites and outstanding risks:
[`release-archive/v3.79.37/RELEASE_MANIFEST.md`](../release-archive/v3.79.37/RELEASE_MANIFEST.md).

No unnecessary build, installer or compatibility work may be created solely to support other
machines.

## 5. Two tracks

### TRACK A — frozen v3.79.37 (closed, historical)

- Archive the installer and build evidence.
- Preserve production v3.79.36, byte-identical except for ordinary read-only access.
- Maintain explicit upgrade, backup and rollback controls.
- No further feature creep in this track.
- The installation/upgrade/first-launch/rollback path stays **UNVERIFIED** until a separate
  authorisation. Before that authorisation, a fresh backup, restore drill against a copy and a
  `rollback-v3.79.36-before-v3.79.37-<stamp>` archive are prerequisites (preparation report §12–§13).

### TRACK B — Atlas capability development

- Determine precisely what Atlas can do now (the capability baseline is the entry point).
- Identify gaps relative to the intended personal project manager.
- Prioritise high-value functionality for this single user.
- Develop and benchmark improved workflows on isolated synthetic data.
- Keep cloud and offline permissions separate.
- Avoid unnecessary multi-user, enterprise, deployment and portability infrastructure.
- Do not start a new development phase until the owner authorises it after reviewing the inventory
  and proposed order.

The capability inventory, cloud/offline comparison, gap ranking and proposed development order live
in [`docs/ATLAS_CAPABILITY_BASELINE_2026-10-25.md`](ATLAS_CAPABILITY_BASELINE_2026-10-25.md).

## 6. Reliability contract for major projects

Atlas may eventually assist with substantial project-management responsibilities. The following are
requirements, not aspirations:

- no silent data loss;
- correct project identity and scope;
- durable task and decision history;
- reliable retrieval of project information;
- accurate status reporting;
- human authorisation for consequential changes;
- traceable action results;
- pause/resume and crash recovery;
- no duplicate writes;
- correct rollback and backup behaviour;
- explicit uncertainty and evidence;
- truthful user-visible completion states.

The system must never falsely report that it completed an action. A refusal, a deferred action, a
failed read and an empty result are all legitimate outcomes and must be shown as what they are.

## 7. Testing philosophy

- Use isolated synthetic data and controlled native development builds on this workstation whenever
  the isolation can be demonstrated.
- Do not confuse isolation through environment variables (`GUNNARS_DATA_DIR`,
  `WEBVIEW2_USER_DATA_FOLDER`, `GUNNARS_DB_PATH`) with isolation of Windows installer effects.
- If a test requires an unavailable disposable Windows installation environment, mark that specific
  test **UNVERIFIED**. Do not block unrelated Atlas capability development because of it.
- Never test destructive installation behaviour against the owner's production profile.
- A green unit test proves a function, not an interaction. Use the built application for UI/runtime
  claims where the capability depends on WebView2, IPC, Rust or SQLite.
- A test built on an invented value proves nothing. Fixtures must use values the production code
  can actually produce.

## 8. Restrictions in force

The following remain prohibited unless the owner explicitly authorises them in a later task:

- production app launch;
- production database or Settings writes;
- installer execution;
- Windows security or virtualization changes;
- DPAPI, credential or encryption-salt operations;
- model or runtime replacement;
- cloud inference;
- Git push;
- unrelated process termination.

## 9. Documentation governance

- The capability baseline is the status document for "what Atlas can do now". Historical audits,
  release records and independent reviews are preserved; their verdicts are never rewritten.
- When source and documentation disagree, source is authoritative. Record the conflict rather than
  silently trusting the older prose.
- New claims must state their evidence class: **PROVEN**, **IMPLEMENTED**, **VERIFIED**,
  **NOT VERIFIED** or **LIMITATIONS**.
- This policy does not authorise implementation. It defines the environment and the rules under
  which a future authorised Track B phase may proceed.
