# Offline JARVIS - isolated llama.cpp b11059 runtime preparation

**Status (2026-10-24): runtime archive verified and extracted; isolated runtime dependency closure
verified; no model weights downloaded; no model loaded; no inference; no production change.**

This record covers only the controlled preparation and verification of an isolated llama.cpp
**b11059** Windows CPU runtime. It does not authorize Gemma weights, a model benchmark, production
Settings changes, or Offline JARVIS worker implementation.

## 1. Production versus isolated runtime

| Role | Build | Commit | Location | Used by Gunnars Notebook |
|---|---|---|---|---|
| **Production** (unchanged) | **10453** | `3cb7ffb1a` | `C:\Users\goe\Llama.cpp\` | **Yes** |
| **Isolated benchmark** (prepared) | **11059** | `9a9f939b8` (`9a9f939b8060426c68342fd802ccb515d0f94c1a`) | `C:\Users\goe\Llama.cpp\runtimes\b11059\` | **No** |

The isolated runtime lives under `C:\Users\goe\Llama.cpp\runtimes\`, but it is a separate directory
and was extracted from the complete official archive; no production executable or DLL was copied,
replaced or used as a source of individual files. In this record, **"production directory" means the
production top-level files outside `runtimes\b11059`**. The application still resolves its production
runtime from `C:\Users\goe\Llama.cpp`; no `GNN_LLAMA_SERVER_EXE` value, Settings value, service
configuration or application file was changed.

## 2. Archive identity and verification

| Field | Value |
|---|---|
| Official release | `ggml-org/llama.cpp`, tag `b11059` |
| Release published | `2026-09-20T05:39:58Z` |
| Release target commit | `9a9f939b8060426c68342fd802ccb515d0f94c1a` |
| Asset | `llama-b11059-bin-win-cpu-x64.zip` |
| Expected size | **18,462,729 bytes** |
| Downloaded size | **18,462,729 bytes** |
| Required SHA-256 | `e8b4c50125e9f51d4a27eefbe74c89aca2ddee221fb42e421ec5bd4d4b4fbaa8` |
| Recomputed SHA-256 | `e8b4c50125e9f51d4a27eefbe74c89aca2ddee221fb42e421ec5bd4d4b4fbaa8` |
| Size match | **Yes** |
| Hash match | **Yes** |

The SHA-256 was recomputed locally over the complete archive **before extraction**. The publisher's
release metadata was also read from the GitHub release API on 2026-10-24 and agreed on the asset
name, size, digest and target commit. The verified archive is retained at
`C:\Users\goe\Llama.cpp\runtimes\archives\llama-b11059-bin-win-cpu-x64.zip` with the same size and
hash. No other artifact was downloaded.

## 3. Extraction manifest

- Target: `C:\Users\goe\Llama.cpp\runtimes\b11059\`
- Archive entries: **51**
- Extracted files: **51**
- Extracted bytes: **46,833,437**
- Missing files: **0**
- Extra files: **0**
- Size mismatches: **0**
- Archive-entry SHA-256 mismatches after extraction: **0**
- CPU backend variants: **14** (`ggml-cpu-*.dll`)

Every extracted file's SHA-256 was recomputed and compared with a fresh hash of the corresponding
archive entry. All 51 matched. The full 51-file manifest with sizes and SHA-256 values is in
[`runtime-manifest.json`](../scripts/benchmarks/offline-jarvis/results/runtime-b11059/runtime-manifest.json).

Key files:

| File | Bytes | SHA-256 |
|---|---:|---|
| `llama-server.exe` (launcher) | 9,216 | `4E8AEBAE64213BF0B7E2EA1F87E5973459EFF1521179B804C248896287C889AB` |
| `llama-server-impl.dll` | 8,904,192 | `E906CAF1EB40FCBA15B76D694205C74C9D841AE6E224B7732EFF9A0F128F4573` |
| `llama-common.dll` | 7,815,168 | `1F74D5EB2C052A603736DED48E8C4A3C06EC2433FE5111D1DE88BCF78A7504B6` |
| `llama.dll` | 3,167,744 | `BCD2AF48A5198AD8EFBD50C7AF95CD3EEE271003DB132B2D3C9F637C5B54A58C` |
| `mtmd.dll` | 1,770,496 | `DBA54EFD94DC2F26C694B6C819D4F0C11A05D16EE184D3C6848571CF3B7B28E0` |
| `ggml.dll` | 79,872 | `2B9055E3909983732D41F862235A91015834A532603E8D0A53E938C78B7D66DE` |
| `ggml-base.dll` | 796,672 | `01927200FE4C8CDE8811D62A3A76A7016E431000D0F49CB22425234A2E7DB7EE` |
| `libomp.dll` | 768,000 | `A12116BA72D1D6820407CF30BE23DA04CE79D6BB8A71A5EE71759C5A1FAA6F1C` |

The archive uses **`libomp.dll`**, not the production installation's
`libomp140.x86_64.dll`. No production DLL was selected or copied.

## 4. Isolated `--version` result

Command, from the isolated working directory with an absolute executable path:

```text
C:\Users\goe\Llama.cpp\runtimes\b11059\llama-server.exe --version
```

Result:

```text
0.00.002.884 I srv  llama_server: initializing ...
version: 0.4.1-dev (build 11059, commit 9a9f939b8)
built with Clang 20.1.8 for Windows x86_64
```

- Exit code: **0**
- Build: **11059**
- Reported commit: **`9a9f939b8`**
- Full source commit: **`9a9f939b8060426c68342fd802ccb515d0f94c1a`**
- Compiler: Clang 20.1.8
- Target: Windows x86_64
- Model loaded: **No**
- Model server listening: **No** (`--version` exits; no model path was supplied)
- AI inference: **No**

The version text is written to stderr by this build; stdout was empty. The process exited normally.

## 5. Dependency and isolation verification

### 5.1 PE import closure

All 50 PE executables and DLLs in the isolated directory were inspected with `objdump -p`.
Imports from the llama.cpp runtime family were all present in the isolated directory; **0**
`llama*`, `ggml*`, `mtmd*` or `libomp*` imports were missing. The remaining imports are Windows
system/API-set DLLs.

Key closure:

| PE file | Isolated runtime imports | System imports |
|---|---|---|
| `llama-server.exe` | `llama-server-impl.dll` | `KERNEL32.dll`, `VCRUNTIME140.dll`, API-set CRT DLLs |
| `llama-server-impl.dll` | `llama-common.dll`, `mtmd.dll`, `llama.dll`, `ggml-base.dll`, `ggml.dll` | `WS2_32.dll`, `KERNEL32.dll`, `MSVCP140.dll`, `CRYPT32.dll`, etc. |
| `llama.dll` | `ggml.dll`, `ggml-base.dll` | Windows CRT/system DLLs |
| `llama-common.dll` | `llama.dll`, `ggml.dll`, `ggml-base.dll` | `SHELL32.dll`, `WS2_32.dll`, `CRYPT32.dll`, Windows CRT/system DLLs |
| `mtmd.dll` | `llama.dll`, `ggml.dll`, `ggml-base.dll` | Windows CRT/system DLLs |
| `ggml.dll` | `ggml-base.dll` | Windows CRT/system DLLs |
| `ggml-base.dll` | `libomp.dll` | Windows CRT/system DLLs |
| `ggml-cpu-*.dll` | `ggml-base.dll`, `libomp.dll` | `ADVAPI32.dll`, Windows CRT/system DLLs |

Full import data: [`pe-imports.json`](../scripts/benchmarks/offline-jarvis/results/runtime-b11059/pe-imports.json).

### 5.2 Loader trace and sanitized PATH

The isolated `--version` process was launched under a process-local PATH:

```text
C:\Users\goe\Llama.cpp\runtimes\b11059;C:\Windows\System32;C:\Windows;C:\Windows\System32\Wbem
```

The production `C:\Users\goe\Llama.cpp` directory was **not** in PATH. `Get-Command
llama-server.exe` resolved to the isolated path. Machine and user PATH were not modified.

A debug-event loader trace recorded **117 loader events** (the process image plus DLL loads; repeated
loads of the same path are counted as events). The deduplicated result is:

| Class | Unique paths |
|---|---:|
| Isolated runtime directory | **23** |
| Windows system directory | **23** |
| Production `C:\Users\goe\Llama.cpp` (excluding the isolated runtime) | **0** |
| Any other location | **0** |

The 23 isolated modules were:

```text
llama-server.exe
llama-server-impl.dll
llama-common.dll
llama.dll
mtmd.dll
ggml.dll
ggml-base.dll
libomp.dll
ggml-rpc.dll
ggml-cpu-alderlake.dll
ggml-cpu-cannonlake.dll
ggml-cpu-cascadelake.dll
ggml-cpu-cooperlake.dll
ggml-cpu-haswell.dll
ggml-cpu-icelake.dll
ggml-cpu-ivybridge.dll
ggml-cpu-piledriver.dll
ggml-cpu-sandybridge.dll
ggml-cpu-sapphirerapids.dll
ggml-cpu-skylakex.dll
ggml-cpu-sse42.dll
ggml-cpu-x64.dll
ggml-cpu-zen4.dll
```

All 14 CPU backend variants, `llama-server-impl.dll`, `llama-common.dll`, `llama.dll`, `mtmd.dll`,
`ggml.dll`, `ggml-base.dll` and `libomp.dll` were loaded from the isolated directory. **No module
resolved from the production llama.cpp directory.** Raw trace and deduplicated summary:
[`module-trace.json`](../scripts/benchmarks/offline-jarvis/results/runtime-b11059/module-trace.json).

The 23 system modules were Windows system DLLs such as `ntdll.dll`, `kernel32.dll`,
`KernelBase.dll`, `ucrtbase.dll`, `vcruntime140.dll`, `msvcp140.dll`, `ws2_32.dll`, `crypt32.dll`,
`shell32.dll`, `advapi32.dll` and API-set forwarders. They are allowed.

## 6. Read-only resource assessment

Measured after extraction on 2026-10-24. No process was closed, killed or suspended; no pagefile
change was made.

| Measurement | Value |
|---|---:|
| Total visible physical RAM | **31.43 GiB** |
| Available physical RAM (5 samples) | **13,164-13,176 MiB (12.86-12.87 GiB)** |
| Free physical (OS counter at same time) | **12.84 GiB** |
| Commit limit | **65.43 GiB** |
| Committed | **35.82 GiB** |
| Commit headroom (minimum of 5 samples) | **29.60 GiB** |
| Pages/sec (5 samples, max) | **56.70** (idle samples; no sustained paging) |
| Background working set (all processes) | **14.62 GiB** |
| Background private bytes (all processes) | **27.52 GiB** |
| Process count | **364** |
| Free disk on C: | **512.63 GiB** |
| Disk used on C: | **439.76 GiB** |

Largest background processes by working set at the sample: Trae (1,450.5 MB), Memory Compression
(1,261.3 MB), Trae (967.0 MB), kilo (766.7 MB), kilo (764.6 MB), Chrome (617.0 MB). Full sample:
[`resource-snapshot.json`](../scripts/benchmarks/offline-jarvis/results/runtime-b11059/resource-snapshot.json).

### 6.1 Sixteen-thousand-context gate (not met)

The corrected conservative precondition for a future 16k Gemma trial remains:

```text
measured available RAM >= measured/conservative peak + 4 GiB reserve
```

For the current upper estimate of **15.5 GiB peak**, the pre-load gate is **19.5 GiB available**.
Measured available is **12.86-12.87 GiB**, so the gate is **not met**. The lower estimate (12.5 GiB)
would require 16.5 GiB and also fails.

**No Gemma loading was initiated.** The gate must be re-measured and satisfied before any future
authorized Gemma smoke. Do not close unrelated applications or change the pagefile to manufacture
headroom; report the failed precondition instead.

## 7. Production integrity

| Item | Result |
|---|---|
| Production llama.cpp files | **52 before, 52 after, 0 changed/missing, 0 extra** |
| Production `llama-server.exe` | byte-identical (`C932A2AC50DBDC5768399723E2E6E6295F7ABCDF5243220729022C38AE2C415A`) |
| Production `llama-server-impl.dll` | byte-identical (`167A1A8890390FB47B5056123879C0C1116C39E62A92398C77DBAEB1D3BF806D`) |
| Production `llama.dll` | byte-identical (`A96F1296B0DEF822306CA80E8D1EE71BF450D609D2B5FDE2733A7D8AB5549CAB`) |
| Production `llama-common.dll` | byte-identical (`E616788EAFBFAD9C15A8C3ADFAB8107F232457EF0B5C70F963EE827DFACA2AEE`) |
| Production `mtmd.dll` | byte-identical (`958C1DF28E095D837231AFD0C53644761ACCEA484011E66DB0B60C780F95B0B6`) |
| Production `ggml.dll` | byte-identical (`1DEFC07C048A19D5EDC8243F79EB120B1864DD6AE4CD816577DEE2E47DB1ACA5`) |
| Production `ggml-base.dll` | byte-identical (`842C3084ED1817C3A0BBC0DA396C0B46E18D0B3F2A87171104A6C12029524988`) |
| Production Qwen3.5-4B Q4_K_M | byte-identical, 2,740,937,888 bytes, SHA-256 `00FE7986FF5F6B463E62455821146049DB6F9313603938A70800D1FB69EF11A4` |
| Installed Gunnars Notebook executable | **v3.79.36**, 27,451,415 bytes, SHA-256 `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F`, byte-identical |
| Running `llama-server` processes after the task | **0** |
| Running Gunnars Notebook processes after the task | **0** |

The production runtime remains **build 10453, commit `3cb7ffb1a`**. Its version was recorded from
the existing verified evidence and its bytes were re-hashed; it was not re-run. The full before/after
binary hash table is in `runtime-manifest.json` under `production.binaries`.

## 8. Safety and retention

- **No Gemma GGUF downloaded.** The only `.gguf` files under `C:\Users\goe\Llama.cpp` are the three
  existing Qwen models; `C:\Users\goe\Llama.cpp\models\candidates` is absent. The two
  `llama-gemma3-cli.exe` files are launchers, not weights.
- **No model loaded and no inference performed.** The isolated process ran `--version` only.
- **No model server started.** The process exited 0; no listening server was left behind.
- **No production application launch.** No Settings, service, database or IPC change was made.
- **No credentials, DPAPI, `.encryption_salt`, encryption or decryption operation.**
- **No GPU driver, Vulkan installation or runtime replacement.**
- **No production `llama-server.exe`, DLL or GGUF overwritten.**
- **Benchmark evidence preserved.** Existing result, score, audit, raw-proposal and paging files were
  not modified or deleted.
- **No Git push.** The documentation and evidence are committed locally only.

## 9. Remaining blockers before any Gemma smoke

1. **Memory gate not met:** 12.86-12.87 GiB available versus the **19.5 GiB** upper-estimate
   pre-load gate at 16k.
2. **Gemma 4 12B QAT Q4_0 weights not downloaded** and not authorized in this task.
3. **Seven-check compatibility smoke not performed:** visible answer, native
   `tool_choice: "required"` call, production action-block protocol, strict JSON, unambiguous tool
   action, ambiguous cross-project refusal, multi-step shape, and resource/responsiveness gates.
4. **Gemma capability and safety not measured.**
5. **Offline JARVIS workers not implemented.** The JARVIS engine still requires a cloud provider and
   workers/synthesis call `CloudService.chat`.
6. **Gunnars Notebook v3.79.36 unchanged.** The isolated runtime is not wired into the app.

The next authorized step, if any, is a separately approved Gemma weight download plus a fresh
memory-headroom measurement. Only after the 19.5 GiB gate is satisfied should the seven-check smoke
be run, using the isolated b11059 runtime, the complete production action-block contract, and the
same corpus/scorer/audit as the prior candidates.

## 10. Evidence files

- [`runtime-manifest.json`](../scripts/benchmarks/offline-jarvis/results/runtime-b11059/runtime-manifest.json) - archive identity, 51-file manifest, dependency closure, loader summary, production before/after hashes, resources, blockers.
- [`module-trace.json`](../scripts/benchmarks/offline-jarvis/results/runtime-b11059/module-trace.json) - deduplicated loader trace and counts.
- [`pe-imports.json`](../scripts/benchmarks/offline-jarvis/results/runtime-b11059/pe-imports.json) - all 50 PE import tables.
- [`resource-snapshot.json`](../scripts/benchmarks/offline-jarvis/results/runtime-b11059/resource-snapshot.json) - five memory samples and background process data.
- [`version-output.txt`](../scripts/benchmarks/offline-jarvis/results/runtime-b11059/version-output.txt) - exact `--version` output.

**OFFLINE JARVIS - ISOLATED LLAMA.CPP B11059 RUNTIME VERIFIED - GEMMA WEIGHTS NOT DOWNLOADED**
