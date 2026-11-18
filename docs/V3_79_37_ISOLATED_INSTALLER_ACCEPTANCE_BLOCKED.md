# Gunnars Notebook v3.79.37 - Isolated Installer and Upgrade Acceptance

**Date:** 2026-10-25
**Branch / HEAD:** `feat/v3.79.23-atlas-adaptive-reasoning` / `0f01fe0`
**Requested scope:** Gate 0-9 isolated installer, upgrade, first-launch and rollback acceptance.
**Result:** **BLOCKED at Gate 0.** No disposable Windows environment exists on this machine, and
the only available session is the production user profile. Per the gate's own instruction, the
installer was **not executed** and no production-profile workaround was attempted.

Installed production remains **v3.79.36**, unmodified.

Evidence bundle: [`docs/acceptance-evidence/2026-10-25-v3.79.37-isolated-installer/README.md`](acceptance-evidence/2026-10-25-v3.79.37-isolated-installer/README.md)

---

## 1. Frozen package identity (verified read-only)

| Item | Measured | Expected | Result |
|---|---|---|---|
| Installer file | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.37_x64-setup.exe` | `Gunnars Notebook_3.79.37_x64-setup.exe` | match |
| Installer bytes | 9,446,896 | not stated | recorded |
| Installer SHA-256 | `7B86FDF51F655AC44EB44767DB6BC321C3D95AA9AA26DE635462CE8B4C0D6D6C` | `7B86FDF51F655AC44EB44767DB6BC321C3D95AA9AA26DE635462CE8B4C0D6D6C` | **match** |
| FileVersion / ProductVersion | 3.79.37 / 3.79.37 | 3.79.37 | match |
| Authenticode signature | **NotSigned** | not stated | disclosed risk, see §7 |
| Expected installed payload SHA-256 | not obtainable without installation or extraction | `B9BD44E6C31C6B63F992070ECBCBFF21D98670E1C75A768B5F75159A94DFD1F0` | **NOT VERIFIED** |

The frozen installer hash matches exactly, so the approved package identity is confirmed. The
**installed payload** hash cannot be verified before installation (Gate 3); the installer was not
extracted because no extraction tool is installed and installing one was out of scope.

**Payload-hash discrepancy, recorded honestly.** Neither the current release build output nor the
archived RC binary matches `B9BD44E6...`:

| Binary | Bytes | SHA-256 |
|---|---:|---|
| `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | 27,610,836 | `984D845EBEC013A241B6CD892D4237B064A09A6AE799099DE5DB6B725A80045B` |
| `release-archive/v3.79.37-rc/gunnars-notebook.exe` (unbundled RC) | 27,610,836 | `AFFF29BEA26AB96EFF298747E08656EE04571073D46A8306E1CCD366B20B35E2` |

The same pattern already exists in the accepted v3.79.36 baseline: the archived standalone exe is
`746F257B...` while the installed exe is `49A48593...`. Builds are **not byte-reproducible**, so a
release-build hash is not evidence of the installer payload either way. Only Gate 3 (hash the
installed executable) or a faithful installer extraction can settle it. This is a pre-install
identity risk, not a finding against the frozen installer hash.

Baseline package for the upgrade:

| Item | Value | Result |
|---|---|---|
| Archived v3.79.36 installer | `release-archive/v3.79.36/Gunnars Notebook_3.79.36_x64-setup.exe`, 9,386,190 bytes | present |
| SHA-256 | `4E17569D272E9913B0D8BE0A108DF71F0038DAC1256430FCEBBE798821464DF5` | matches its `SHA256SUMS.txt` |

---

## 2. Gate 0 - isolation assessment

Every requirement was probed read-only. **No requirement passed.**

| Gate 0 requirement | Measured on this machine | Result |
|---|---|---|
| Cannot overwrite the production install directory | The only profile is `C:\Users\goe`; the HKCU uninstall entry's `InstallLocation` is `C:\Users\goe\AppData\Local\Gunnars Notebook` (production v3.79.36). A current-user NSIS install here would target that directory. | **FAIL** |
| Isolated Windows HKCU registry and user profile | Running as `goe`, medium integrity, not a member of Administrators. `net user goe` reports the account is not a local account (cloud/Entra identity), so no second local profile can be created or used; creating one requires elevation. | **FAIL** |
| Isolated AppData / LocalAppData | `%APPDATA%\com.gunnar.notebook` holds the production 57,724,928-byte database, library, photos, attachments, logs and **backups**; `%LOCALAPPDATA%\com.gunnar.notebook\EBWebView` is the production WebView2 profile. | **FAIL** |
| Isolated WebView2 profile | `%LOCALAPPDATA%\com.gunnar.notebook\EBWebView` - production. | **FAIL** |
| Isolated Desktop | Desktop is OneDrive-redirected to `C:\Users\goe\OneDrive - Verkis hf\Desktop`, the exact location Gate 0 item 4 prohibits. | **FAIL** |
| Synthetic schema-42 database and document library | Not created; no isolated data root exists to hold them. | **FAIL** |
| No production credentials, salts or personal documents copied in | Not applicable - no test environment was created; nothing was copied. No encryption salt was read and no DPAPI operation was performed. | N/A (moot) |
| No access to production backup directories | `%APPDATA%\com.gunnar.notebook\backups` exists inside the same writable profile and is reachable from this session. | **FAIL** |
| Protected production path snapshots/hashes | Recorded read-only, see §3. The live SQLite database was **not** opened. | **PASS (recorded)** |
| Disposable VM snapshot/checkpoint | None. No VM or sandbox is available. | **FAIL** |

### Why no equivalent isolation is available

| Capability | State |
|---|---|
| Hyper-V | Feature `Microsoft-Hyper-V-All` is **Disabled**; the `vmms` service and `vmms.exe` are absent. Enabling requires elevation and a reboot. |
| Windows Sandbox | Feature `Containers-DisposableClientVM` is **Disabled**; `WindowsSandbox.exe` is absent. Enabling requires elevation and a reboot. |
| Third-party hypervisor | No `VBoxManage`, `vmrun`, `qemu-system-x86_64` or VMware binaries; no `.vhdx`, `.vhd`, `.vmx`, `.vbox`, `.qcow2` or `.iso` images found. |
| WSL | Installed as an entry point, but **Windows Subsystem for Linux is not installed**; it could not host a Windows NSIS install in an isolated Windows profile in any case. |
| Alternate local Windows user | No usable local account. `Administrator` is enabled but has no available credential; `Guest`, `DefaultAccount`, `WDAGUtilityAccount` and `WsiAccount` are disabled. Account creation requires elevation. |
| Current session privilege | Medium integrity, **not** an administrator; no elevation path is available without user interaction. |

`HypervisorPresent` is `True`, but this is **host Virtualization-Based Security, not a guest VM**:
`VirtualizationBasedSecurityStatus = 2` with security services 1,2,3,4 running. It provides no
disposable guest environment.

Volumes present are `C:` (NTFS, physical system volume) and `M:` (M-Files virtual drive). There is
no VM disk.

**Conclusion:** Gate 0 cannot be demonstrated, so Gates 1-7 were not started. The production
session was not used as a substitute.

---

## 3. Protected production state (read-only snapshot)

Recorded with read-only operations only. The live SQLite database was hashed as a file and was not
opened.

| Item | Value |
|---|---|
| Installed executable | `C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe` |
| Installed bytes | 27,451,415 |
| Installed SHA-256 | `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F` |
| Installed FileVersion / ProductVersion | 3.79.36 / 3.79.36 |
| HKCU uninstall entry | `DisplayName=Gunnars Notebook`, `DisplayVersion=3.79.36`, `Publisher=gunnar` |
| HKCU `InstallLocation` | `C:\Users\goe\AppData\Local\Gunnars Notebook` |
| HKCU `UninstallString` | `C:\Users\goe\AppData\Local\Gunnars Notebook\uninstall.exe` |
| Production database | `%APPDATA%\com.gunnar.notebook\database\gunnars.db`, 57,724,928 bytes, mtime 2026-10-23 23:19:33 |
| Production DB SHA-256 | `17E03585CC26EAC68334D91F7A7583057D1163E58011ED8DD0165DDC9AA5FAF0` (unchanged from the preparation baseline) |
| SQLite sidecars | `gunnars.db-wal` 0 bytes, `gunnars.db-shm` 32,768 bytes, mtime 2026-10-25 15:52:14 (pre-existing, as disclosed in the preparation report §10) |
| Running application | none (`Get-Process gunnars-notebook` empty) |
| Running local model | none (`llama-server` / `llama-cli` empty) |
| Backup directory | `%APPDATA%\com.gunnar.notebook\backups` present (not opened) |
| Encryption salt | not read, not copied, not modified; no DPAPI operation performed |

---

## 4. What was NOT done

- The installer was **never launched**, not in GUI mode, not with `/S`, `/NS`, `/D`, `/?` or any
  other switch. It was hashed and signature-checked only.
- No files were extracted, installed or replaced.
- No HKCU/HKLM registry value was written.
- No application was launched.
- No synthetic database, document library, profile or VM snapshot was created.
- The live SQLite database was not opened for reading or writing; no Settings were read from it.
- No encryption-salt or DPAPI operation was performed.
- No backup was created, opened, restored or deleted.
- No local llama.cpp instance was started; no cloud inference was made.
- No Git commit, tag or push was made.

---

## 5. Gate disposition

| Gate | State | Reason |
|---|---|---|
| 0 - Isolation | **BLOCKED / FAIL** | No disposable Windows VM or equivalent isolated profile (§2). |
| 1 - v3.79.36 synthetic baseline | NOT RUN | Depends on Gate 0. |
| 2 - Interactive v3.79.37 upgrade | NOT RUN | Depends on Gate 0; installer not executed. |
| 3 - Installed-binary identity | NOT RUN | No installation exists to hash. Payload hash remains unverified. |
| 4 - First-launch acceptance | NOT RUN | No installed v3.79.37. |
| 5 - Installed Offline JARVIS smoke | NOT RUN | No isolated runtime or installation. |
| 6 - Installer safety A-F | NOT RUN | Cannot observe installer behaviour without executing it. |
| 7 - Rollback drill | NOT RUN | Depends on a completed upgrade. |
| 8 - Production runbook | **WITHHELD** | A PASS is the prerequisite for proposing a controlled production plan. Producing an executable runbook now could be mistaken for authorisation. The preparation report §12-§13 remains the plan for a future gate, not an approved runbook. |
| 9 - Evidence | **PARTIAL** | Gate 0 probes, frozen package identity and the production snapshot are recorded; all installer, upgrade, first-launch and rollback evidence is absent because none of those actions occurred. |

---

## 6. Conditions that would unblock the gate

Any one of the following, verified before use:

1. A disposable Windows VM (Hyper-V, VMware or VirtualBox) with a checkpoint taken before testing,
   isolated installation paths, HKCU, AppData, LocalAppData and Desktop, and no mapped production
   backup directory; or
2. Windows Sandbox with an isolated profile (requires the optional feature to be enabled by an
   administrator and a reboot); or
3. A dedicated test Windows account on a separate machine or a separately provisioned profile with
   its own HKCU, AppData, LocalAppData, WebView2 profile and non-OneDrive Desktop.

The archived v3.79.36 installer is verified and available for the baseline. The frozen v3.79.37
installer is verified by hash but is currently present only in the git-ignored build directory.

---

## 7. Risks and limitations

- **The installer is unsigned.** Authenticode reports `NotSigned`, so integrity rests entirely on
  the recorded SHA-256 and on the operator verifying it immediately before use.
- **Installed payload hash is unverified.** `B9BD44E6...` cannot be confirmed until Gate 3. The
  current release build output and the archived RC binary hash differently, consistent with the
  project's non-reproducible builds (the same situation exists for v3.79.36).
- **No installer behaviour was observed.** Upgrade recognition, current-user mode, elevation
  prompts, the "do not uninstall" choice, WebView2 bootstrap behaviour, shortcut and registry
  changes, automatic-launch suppression, running-process handling, silent-mode termination and
  downgrade handling all remain unproven.
- **No first-launch acceptance.** Schema 42 continuity, settings preservation, proactive-OFF,
  Playbook quarantine, no unintended cloud inference, JARVIS idle state, local runtime identity,
  immutable approval cards, a legitimate task write and refusal of unauthorised mutation are all
  unverified on the installed v3.79.37.
- **No rollback proof.** Whether v3.79.36 can be reinstalled over v3.79.37 without data loss is
  untested.
- **Frozen artifact location.** The approved installer exists only under
  `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/`, which is build output and can be
  removed by a clean. It is not in `release-archive/`, and
  `release-archive/v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md` still says "No NSIS installer was
  built". The task brief's frozen hashes are not recorded in any repository document.
- **No repository record of the installer-preparation PASS.** No document in `docs/` records the
  installer construction or the `B9BD44E6...` payload hash; both are known only from the task
  brief. This should be reconciled before a production proposal.
- **Production installation readiness is not established.** The preparation PASS covered build and
  native acceptance, not installer execution.

---

## 8. Preservation of earlier reports

No previous PASS, CONDITIONAL or FAIL report was modified. In particular:

- `docs/V3_79_37_RELEASE_CANDIDATE_PREPARATION.md` remains **PASS** for its own scope
  (build preparation and native acceptance), including its statement that no installer was produced
  at that time.
- `docs/ATLAS_OFFLINE_JARVIS_NATIVE_SYNTHETIC_ACCEPTANCE.md` (CONDITIONAL) and the closeout that
  supersedes it remain unchanged.
- This document is a new, separate BLOCKED record.

---

## 9. Final verdict

`GUNNARS NOTEBOOK v3.79.37 - ISOLATED INSTALLER ACCEPTANCE - BLOCKED`

No disposable Windows environment is available. The installer was not executed, production remains
v3.79.36 and byte-identical, and no production installation or rollback is authorised by this
record.

---

## 10. Post-record addendum — installer archived (2026-10-25)

§7 correctly recorded that the frozen installer existed only under the git-ignored build directory
at the time of this record. It has since been copied into the release archive:

| Item | Value |
|---|---|
| Archive | [`release-archive/v3.79.37/`](../release-archive/v3.79.37/) |
| Installer | `Gunnars Notebook_3.79.37_x64-setup.exe` |
| Bytes | 9,446,896 |
| SHA-256 | `7B86FDF51F655AC44EB44767DB6BC321C3D95AA9AA26DE635462CE8B4C0D6D6C` (matches §1) |
| Signature | **NotSigned** |
| Execution status | **Never executed** |

This is an archival correction only. **The verdict remains BLOCKED**, Gates 1–7 remain NOT RUN,
Gate 8 remains WITHHELD, the installed payload hash remains UNVERIFIED, and no installation,
upgrade, first launch or rollback is authorised. See
[`release-archive/v3.79.37/RELEASE_MANIFEST.md`](../release-archive/v3.79.37/RELEASE_MANIFEST.md).
