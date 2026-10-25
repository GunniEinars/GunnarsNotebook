# v3.79.37 RC — native acceptance evidence

Prepared 2026-10-25. Source commit **`dc0143121f13c27f918917e180a335a55e46c27a`** on
`feat/v3.79.23-atlas-adaptive-reasoning`.

## Candidate binary

| Field | Value |
|---|---|
| Path | `release-archive/v3.79.37-rc/gunnars-notebook.exe` (unbundled) |
| Bytes | 27,610,836 |
| SHA-256 | `AFFF29BEA26AB96EFF298747E08656EE04571073D46A8306E1CCD366B20B35E2` |
| FileVersion / ProductVersion | 3.79.37 / 3.79.37 |
| Build | `npx --no-install tauri build --no-bundle --target x86_64-pc-windows-gnu` |
| Toolchain | Rust/cargo 1.97.1, tauri-cli 2.10.0, Node v24.12.0, Windows 11 25H2 build 26200 |

## Isolation

Every native suite used `GUNNARS_DATA_DIR` + `WEBVIEW2_USER_DATA_FOLDER` on a fresh temp root, an
isolated SQLite database, proactive monitoring OFF, and (for the offline scenarios) the pinned local
llama.cpp server:

- model `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf`
- build `b10453-3cb7ffb1a`, context 16,384, `--parallel 1`, reasoning off

Production DB, WebView2 profile and installed v3.79.36 executable were hashed before and after; see
the pause-delta report (`productionUnchanged`) and the preparation report §10. Disclosed: the
read-only baseline schema inspection created the SQLite WAL sidecars `gunnars.db-wal` (0 bytes) and
`gunnars.db-shm` (32,768 bytes); the DB file itself is byte-identical.

## Suites

| File | Result |
|---|---|
| `authority.txt` + `authority-acceptance-report.json` | **19/19 PASS** — shared write authority, approval card, legitimate write, Gate 1 5.1/5.3 |
| `atlas-master-acceptance.txt` | **36/36 PASS** — bound approval, restart, minutes, readiness |
| `ui-closeout.txt` + `ui-closeout-report.json` | **29/29 PASS** — vision provenance, Extract Tasks A/B, restore UI, dead endpoint |
| `offline-jarvis-acceptance.txt` + `offline-jarvis-acceptance-report.json` | **53/53 PASS** — real Qwen analysis, contradictions, pause/resume, production untouched |
| `pause-delta.txt` + `pause-delta-report.json` | **45/45 PASS** — pause/restart/recovery accounting |
| `smoke.txt` | PASS — baseline native boot → IPC → SQLite → UI |

## Source hashes (candidate layer)

```
47BD322350399169C3BD8B4C24FF09F3326A12D874D286BF89F304407D4B5132  src/renderer/lib/agentController.ts
252061468FB3E21960B438871FEE26A656F4474E5E5588BC1EA04572144860FB  src/renderer/lib/toolExecutor.ts
AF38708E06479B2D3FEC628038CB53A2E6004D91C8826630CEEC4752A243A981  src/renderer/lib/jarvis/index.ts
C37350D641B71B720A7EE8BA651050E18247915332252A902B311DE3AE760E29  src/renderer/lib/jarvis/toolAuthority.ts
65F49A1BEB08511F87CF295B79C052AF61414D75016808CE594B2882ECEEDC28  src/renderer/lib/jarvis/turnAuthority.ts
FC3A3C68DCB0818C04C559926A9D6BAD10D294FCF3CCD3E43B952725DA3CC1EF  src/renderer/lib/jarvis/transport.ts
4120DB2F9551DC2D3BCDB671DBEBCD6E8B3E6B88A00D52D78C899FBA912D535C  src-tauri/src/commands/jarvis_local.rs
3BDB6270C61639A30A5C36E087F724A751B7D3A5FE31625BDD1363E2E605A376  src/renderer/tests/jarvisFullMessageToolAuthority.test.ts
```

## File hashes

```
2280D915535DE102CE8F4C3B2F1222A5D076F606619CC4AA9080DDAE44EB63B7  atlas-master-acceptance.txt
171D2745719346B04C806B95EEBF823943C2B4CA246CD0ED0EB78B6AEE98CA73  authority-acceptance-report.json
5F658E317A93F08216D5F12AA6A960D03D5DCEE2C604C4ECA42C1F6C7BA40DD8  authority.txt
9352A54F83908FFE5219D9E30490E3CEEBD7E1B349707D02D9F7F3B250E897FA  offline-jarvis-acceptance-report.json
3E6A6B5BEE1D4A68A965E40DEE7D5438AC3404E2DC22461AD34B9084554FC134  offline-jarvis-acceptance.txt
9CFC1AE533FE97C52AA53F581DE4E92EA5BA43805E480B5C61125BCB64722BFD  pause-delta-report.json
155AD6560DC5CCDB37B1741EA40D6846F9FDD9825DC71C2722FE1878CA6D92A1  pause-delta.txt
12B974D20835254A2539F01EC51F1358B92573C08F6CF1B6C5AE180FAA506154  smoke.txt
1861FB7200CFF4EEE080CB51572FBF9B76EB6A6CAAC50D74009B8367099C1FA6  ui-closeout-report.json
7131F364BCB15489044A368026281C75D4EBE2E361233D8BB609AA7E6DBBEBCD  ui-closeout.txt
CB0D628B76706900F3119C820A24EB1DECC2602827083260F5CDC1391B12E485  source-hashes.txt
```

The main preparation report is
[`docs/V3_79_37_RELEASE_CANDIDATE_PREPARATION.md`](../../V3_79_37_RELEASE_CANDIDATE_PREPARATION.md).
