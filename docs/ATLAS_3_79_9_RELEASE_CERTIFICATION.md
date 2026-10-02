# Gunnars Notebook v3.79.9 — Release Certification

## Version & Commit
- **Version:** 3.79.9 (from 3.79.8)
- **Branch:** `feature/atlas-pm-workflows`
- **Commit:** `fix: restore native vision for notebook images` (see `git log`)

## 1. ROOT CAUSE (proven)

`knowledge_base_documents.type` stores the application's **coarse document kind** —
`"image"` for JPG/PNG uploads — not a MIME string. Verified directly on a copy of the
production database: all 25 image rows (`V02_BRUNAHURDIR_*`, `V01_NIDURRIF_*`,
`Ölgerðin *.jpg/.png`, …) carry `type = "image"`.

Two gates introduced on the native-vision path tested `startsWith('image/')`:

1. `EnhancedChatPanel.tsx` — the selected-document pre-filter excluded every production image.
2. `visionInput.ts` `resolveDocumentsForVision()` — rejected every production image before resolution.

Result: Notebook images were silently dropped from a cloud-native vision turn; the provider
received only the ingested caption/OCR text and answered from derived text rather than the
photograph. `evidenceDiscipline.isVisualSource` already accepted both `'image'` and `'image/…'`,
so classification was inconsistent across subsystems.

## 2. FIX (exact files/functions)

| File | Change |
|---|---|
| `src/renderer/lib/visionInput.ts` | New shared predicate `isImageDocument({type})` accepting `type === 'image'` OR `type.startsWith('image/')`; `ResolvedVisionImage` gained bounded diagnostics (`format`, `width`, `height`, `bytes`, `sha256`, `presentationBytes`); `resolveDocumentsForVision` uses the predicate, logs bounded content-free diagnostics, and returns an explicit `skipped` count. |
| `src/renderer/components/notebook/EnhancedChatPanel.tsx` | Pre-filter now uses `isImageDocument(d)`; a partial attachment (`skipped > 0`) raises an `appWarn`; a resolution failure is logged and never swallowed. |
| `src/renderer/tests/nativeVisionImageType.test.ts` | New regression suite (13 cases) using the **production** type `'image'`, following resolved bytes into the real Gemini `inlineData` **and** OpenRouter `image_url` request bodies. |
| `src-tauri/src/commands/knowledge.rs` | Two `#[ignore]` real-data drills: `real_source_presentation_drill` (writes the resolver's presentation derivative) and `real_gemini_vision_drill` (sends it to the configured provider). Test-only; compiled into `cargo test`, never the release binary. |
| `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json` | Version `3.79.8 → 3.79.9`. |
| `.e2e-tauri/atlas-acceptance-vision-image-type.mjs` | New native WebView2 acceptance harness (Phase 8/9). |

## 3. IMAGE CLASSIFICATION AUDIT

Every renderer site that identifies an image document was reviewed:

- **`visionInput.isImageDocument`** — the shared predicate (fixed gate).
- **`vision/evidenceDiscipline.isVisualSource`** — already correct (`startsWith('image/') || === 'image'`) and additionally accepts OCR'd pages (`metadata.needsOcr`); a deliberate **superset**, not changed.
- **Browser `File`/`Blob` MIME checks** (`ChatInterface`, `CatchUp`, `Notebook`, `EmailImportDialog`, `RichTextEditor`, `photoDocumentationService`) — operate on real MIME from the File API; `startsWith('image/')` is correct there and was not changed.
- **Display helpers** (`SourcesPanel.getFileIcon/getFileColor/matchesFilter`, `ProjectLibraryPanel.fileIcon`, `SelectedContextTray.fileIcon`, `ProjectLibraryPanel`) use `.includes('image')`, which matches both `'image'` and `'image/…'`; no change required.
- **Data-URL checks** (`data:image/…`) are real MIME and were not changed.

No other independent predicate on `knowledge_base_documents.type` exists. Residual note: `isImageDocument` and `isVisualSource` agree but are separate expressions; consolidating them was **not done** because `visionInput` imports the cloud runtime while `evidenceDiscipline` is imported by `agentController` (cycle risk), and the latter is intentionally broader (OCR pages).

## 4. TEST RESULTS

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **PASS** — 0 errors |
| `npm run test` (vitest) | **PASS** — 4360 passed / 8 skipped / 0 failed (256 files + 2 skipped) |
| `cargo test -- --skip export_bindings --test-threads=1` | **PASS** — 254 passed / 0 failed / 9 ignored (7 prior + 2 new drills) |
| `npm run lint` | **PASS** — 0 errors / 3106 pre-existing warnings |
| `npm run lint:ps1` | **PASS** — 18 scripts |
| Native smoke (`npm run test:e2e:tauri`) | **PASS** |
| Native project-library journey | **PASS** — 70 assertions / 0 failures |
| Native artifact journey | **PASS** — 93 assertions across a real restart |
| Native vision acceptance (new) | **PASS** — 26 checks / 0 failures |
| `nativeVisionImageType.test.ts` | **PASS** — 13/13 |
| `adversarial_v3_79_8.test.ts` | **PASS** — included in the full suite |

## 5. PIXEL TRANSPORT PROOF

Real, production-derived specimen (DRILL on a **copy** of the real database + real `source_assets`):

| Stage | Value |
|---|---|
| Source document | `567c9c79-9219-4135-a5e3-39b5095cd96f` — `V02_BRUNAHURDIR_SUDUR_01.jpg`, `type="image"` |
| Original | JPEG, 4000×3000, **3,884,953 bytes**, SHA-256 `3cca9861daf32702ab05012329c723ce3c99883954023dab052c5c5a9375d28f` |
| Resolved presentation | JPEG, 1200×1600, **325,033 bytes**, SHA-256 `53EB7EA6E6A39497567196E8BBEF5F313C50D123EC8A0C77FF8164C3A3AC7653` |

The presentation written by the canonical resolver was sent to a real provider. OCR/caption equivalence was not treated as proof; the model's answers reference spatial content only present in the pixels (half-can display; ducts upper-right). Adapters carry the resolver's data URL byte-for-byte: Gemini `contents[].parts[].inlineData.data` and OpenRouter `messages[].content[].image_url.url` are asserted equal to the resolver output in `nativeVisionImageType.test.ts`. Image/OCR text remains additive prompt context only.

## 6. LIVE NATIVE WEBVIEW2 ACCEPTANCE

Harness: `.e2e-tauri/atlas-acceptance-vision-image-type.mjs`, patched release binary, real-DB **copy** (outbound neutralised), real cloud provider, specimen selected through the **actual document selector**.

- Selected source `567c9c79-…`, `type="image"` (production coarse type).
- Diagnostics per turn: `mime:"image/jpeg"`, `width:4000`, `height:3000`, `bytes:3884953`, `presentationBytes:325033`, `sha256:"3cca9861…d28f"`; **`Native vision turn: 1 image(s) attached, 0 skipped`**.
- No raw image bytes or `data:` payload appear in the captured logs.
- **Q1** (*"Hvernig er Pepsi-auglýsingin í laginu og hvað sést efst hægra megin á myndinni?"*) → *"…þrívítt líkan af Pepsi-dós … sívalningslaga … skorin í tvennt langsum og fest við veggflötinn … málmlitaðar loftræstipípur (spíralrör) sem liggja lárétt undir lofti."*
- **Q2** (*"Hvað sjást mörg aðgreinanleg stór loftræstirör …?"*) → *"Þrjú aðgreinanleg, stór, sívalningslaga loftræstirör sjást efst hægra megin … liggja lárétt, hlið við hlið …"*

Observed duct count varies by run/provider (3 in the native run; 5 in the direct drills) — coherent visual counts, not fixed text. **26/26 checks, 0 failures.**

## 7. ARTIFACT WORKFLOW ACCEPTANCE

In the same native run (scratch Work Product, real image still selected):

1. A create request produced **exactly ONE** canonical artifact in the KB's project.
2. The revision's source manifest names the photograph (`source:567c9c79-…`).
3. An explicit `edit_artifact` append applied cleanly: **revision 1 → 2**, exactly one new revision, block order preserved, read-back content 1160–1416 chars.
4. The content is **grounded in the pixels** (e.g. *"Stór sívalur hlutur með Pepsi-merki festur á vegg"*, *"Sýnileg málmrör (spiral ducting) í lofti hægra megin"*; appended *"…sjást þrjú aðgreinanleg, lárétt loftræstirör…"*).
5. The outcome was app-owned (*"Added 1 block(s) (paragraph). Revision 2 saved…"*), not a fabricated claim.

Provenance survives into the current revision; no false success was reported.

## 8. PROVIDER CONFIGURATION

Observed on a copy, and exercised in the patched app:

- `ai_provider = openrouter`, `cloud_provider = gemini`; Gemini Direct primary, OpenRouter secondary; both credentials present.
- **Gemini Direct is OPERATIONAL in this environment.** A forced-Gemini probe on a throwaway copy returned `provider:"gemini"`, `model:"gemini-3.1-flash-lite"`, HTTP 200, with a correct visual answer. The native app's cloud calls likewise recorded `provider:"gemini"`, `fallbackUsed:false`, with **no `[CloudFallback]` warning**.
- **The "API_KEY_INVALID" premise was NOT reproduced.** No credential remediation was performed (out of scope). OpenRouter `google/gemini-3.1-flash-lite` is also configured and answered a standalone drill with HTTP 200.
- The cloud→cloud→local fallback ladder is present and unit-tested (`cloudFallback.test.ts`), but was **not triggered** because the primary succeeded.

## 9. DATABASE SAFETY

All automated and native tests used isolated scratch databases or **copies** of the production database. Every real-copy harness calls `neutralise-outbound.mjs`, which refuses the live path.

| File | SHA-256 before | SHA-256 after |
|---|---|---|
| `gunnars.db` | `173CC9E64189EE2A028B3F1074A40DF631F1834C4181F5173736F5C982A44D8F` | `173CC9E64189EE2A028B3F1074A40DF631F1834C4181F5173736F5C982A44D8F` |
| `gunnars.db-wal` | `A82A34BA19C1A7575C697106EDC605151F76A1C56DD2A61750D97570BB97D238` | `A82A34BA19C1A7575C697106EDC605151F76A1C56DD2A61750D97570BB97D238` |
| `gunnars.db-shm` | `6FA3CB50D2AFD6302F3F69128F80981DFF2355D56D30DCB0FF587165386FE3FD` | `6FA3CB50D2AFD6302F3F69128F80981DFF2355D56D30DCB0FF587165386FE3FD` |

**Byte-identical before and after; no app or driver processes were running at either measurement.** The copy path for the native harness is `%TEMP%\gn_accept_vision_type_<pid>.db`; the production `%APPDATA%\com.gunnar.notebook\database\gunnars.db*` was never opened by test tooling.

## 10. RELEASE

| Artifact | Path | SHA-256 |
|---|---|---|
| Windows executable | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | `F2CD6D208D6DADF7F7F6410E599679419ECD2FA00FECBBEBCAD50DAD49A32A99` |
| NSIS installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.9_x64-setup.exe` | `ADF5F1BCE8AA3D9A1620EF598F49013CE75533305480FB94284BCAD39962D329` |

ProductVersion / FileVersion = `3.79.9` on both. Built fresh from final source; no v3.79.8 artifact reused.

## 11. REMAINING LIMITATIONS

- `isImageDocument` (vision path) and `isVisualSource` (evidence discipline) agree today but remain two expressions; consolidation was deferred to avoid an import cycle.
- The native acceptance asserts the *shape* of a genuine visual reading (can-like Pepsi display; ventilation ducts with a count and position), not fixed text. Exact duct counts differ between runs/providers (model non-determinism).
- `ai_performance` rows record the configured primary label and an unrelated `model` string (`qwen3.5:4b`) — an observability labelling quirk, not touched by this patch.
- The `[VisionInput]` diagnostics are application-log-only (in-app log + console); they are not surfaced in the UI.

## 12. RELEASE VERDICT

**CERTIFIED.** The patched built application (v3.79.9) passed the native WebView2 vision
acceptance: the production `type="image"` photograph was attached as real pixels
(`1 image(s) attached, 0 skipped`), the provider answered from the pixels, and the
Artifact workflow created and appended a source-grounded Work Product. All deterministic
gates and native journeys pass; the production database is byte-identical.
