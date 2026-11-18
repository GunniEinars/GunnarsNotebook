# v3.79.37 isolated installer acceptance - Gate 0 evidence

Prepared 2026-10-25. Result: **BLOCKED at Gate 0** - no disposable Windows environment.
Main record: [`docs/V3_79_37_ISOLATED_INSTALLER_ACCEPTANCE_BLOCKED.md`](../../V3_79_37_ISOLATED_INSTALLER_ACCEPTANCE_BLOCKED.md).

All commands were read-only. The installer was hashed and signature-checked, never launched.

## Frozen installer

```
Path      : C:\Users\goe\Build\GunnarsNotebook\src-tauri\target\x86_64-pc-windows-gnu\release\bundle\nsis\Gunnars Notebook_3.79.37_x64-setup.exe
Bytes     : 9446896
SHA256    : 7B86FDF51F655AC44EB44767DB6BC321C3D95AA9AA26DE635462CE8B4C0D6D6C
FileVersion / ProductVersion : 3.79.37 / 3.79.37
Signature : NotSigned
```

Expected installed payload `B9BD44E6...` - not verified (no installation).

## Host and privilege

```
USER: goe
COMPUTER: W1591
SESSIONNAME: Console
OS: Microsoft Windows 11 Enterprise build 26200
Model: HP EliteBook 6 G1i 14 inch Notebook AI PC
IsAdmin: False
Mandatory Label: Medium Mandatory Level
net user goe: "The user name could not be found." (not a local account)
```

## Virtualization and sandbox probes

```
Hyper-V:
  vmms service            : absent
  vmms.exe                : absent
  Microsoft-Hyper-V-All   : InstallState=2 (Disabled)
  Microsoft-Hyper-V-Hypervisor : InstallState=2 (Disabled)
Windows Sandbox:
  Containers-DisposableClientVM : InstallState=2 (Disabled)
  WindowsSandbox.exe            : absent
  WindowsSandboxClient.exe      : absent
Third-party:
  VBoxManage.exe, vmrun.exe, qemu-system-x86_64.exe, vmware.exe, virt-viewer.exe : absent
  docker.exe, podman.exe : absent
  VM images (*.vhdx, *.vhd, *.vmx, *.vbox, *.iso, *.qcow2) : none found
WSL:
  Microsoft-Windows-Subsystem-Linux : InstallState=2 (Disabled)
  wsl --status : "The Windows Subsystem for Linux is not installed."
VirtualizationBasedSecurity:
  HypervisorPresent        : True (host VBS, not a guest)
  VBS status               : 2 (running)
  Security services running: 1,2,3,4
Volumes:
  C: NTFS (system), M: MFilesFS (M-Files virtual drive); no VM volume
```

## Profile, registry and filesystem

```
User profile            : C:\Users\goe
LocalAppData            : C:\Users\goe\AppData\Local
AppData                 : C:\Users\goe\AppData\Roaming
Desktop (User Shell Folders) : C:\Users\goe\OneDrive - Verkis hf\Desktop  (OneDrive-redirected)
Profiles on disk        : goe, local.jgk, Public, WsiAccount
Local users             : Administrator (enabled), DefaultAccount, Guest, WDAGUtilityAccount,
                          WsiAccount (disabled)
HKCU uninstall entry    : Gunnars Notebook / 3.79.36 / "C:\Users\goe\AppData\Local\Gunnars Notebook"
Production app data     : %APPDATA%\com.gunnar.notebook
  backups/, database/, library/, logs/, photos/, source_assets/, task_attachments/,
  telegram_downloads/
Production WebView2     : %LOCALAPPDATA%\com.gunnar.notebook\EBWebView
```

## Production protected state (read-only)

```
Installed exe   : C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe
Bytes           : 27451415
SHA256          : 49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F
FileVersion     : 3.79.36
uninstall.exe   : 79113 bytes
WebView2Loader.dll : 160320 bytes

Database        : %APPDATA%\com.gunnar.notebook\database\gunnars.db
Bytes           : 57724928
mtime           : 2026-10-23 23:19:33
SHA256          : 17E03585CC26EAC68334D91F7A7583057D1163E58011ED8DD0165DDC9AA5FAF0
Sidecars        : gunnars.db-wal (0 bytes), gunnars.db-shm (32768 bytes), mtime 2026-10-25 15:52:14

Running processes : gunnars-notebook none; llama-server/llama-cli none
Encryption salt   : not read, not copied, not modified
DPAPI             : no operation performed
```

## v3.79.36 baseline package

```
Installer : release-archive/v3.79.36/Gunnars Notebook_3.79.36_x64-setup.exe
Bytes     : 9386190
SHA256    : 4E17569D272E9913B0D8BE0A108DF71F0038DAC1256430FCEBBE798821464DF5
Recorded  : matches release-archive/v3.79.36/SHA256SUMS.txt
```

## Build-output hashes (payload identity context)

```
target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe
  27610836 bytes, 3.79.37, SHA256 984D845EBEC013A241B6CD892D4237B064A09A6AE799099DE5DB6B725A80045B

release-archive/v3.79.37-rc/gunnars-notebook.exe
  27610836 bytes, SHA256 AFFF29BEA26AB96EFF298747E08656EE04571073D46A8306E1CCD366B20B35E2
```

Neither matches the expected installed payload `B9BD44E6...`; builds are not byte-reproducible
(the same pattern exists for v3.79.36). Gate 3 remains the only authority on the installed hash.

## Gates not run

Gates 1-7: not run (Gate 0 blocked). Gate 8: withheld pending a PASS. Gate 9: this partial record.

No installer execution, no installation, no application launch, no registry write, no database
write, no DPAPI/encryption operation, no backup operation, no llama.cpp start, no cloud inference,
no Git commit or push.
