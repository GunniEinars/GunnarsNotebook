/**
 * The ONE gate for the Notebook surface's unified ATLAS dock.
 *
 * Phase A proved the unified surface in development; Phase B makes it the
 * layout's single ATLAS dock. The production default stays OFF until native
 * WebView2 acceptance has run and the owner explicitly authorises activation —
 * the same "the code exists is not the feature is live" rule that governs the
 * autonomous and watcher defaults.
 *
 * Two explicit signals can enable it, and neither is a stored preference:
 *
 *   - `import.meta.env.DEV` — the Vite dev build, where development and the
 *     ordinary native DEV harness run;
 *   - `VITE_ATLAS_UNIFIED_NOTEBOOK_ACCEPTANCE=1` — an ACCEPTANCE-ONLY build
 *     switch used to produce a debug binary that contains the unified surface.
 *     It is set by the Phase B native harness build command and is never set by
 *     the release build.
 *
 * A production build with neither signal renders the legacy rollback panel.
 * Flipping `ATLAS_UNIFIED_NOTEBOOK_PRODUCTION_DEFAULT` is the reviewed code
 * change that activates the new default; no localStorage or settings value can.
 */
export const ATLAS_UNIFIED_NOTEBOOK_PRODUCTION_DEFAULT = false;

export interface UnifiedNotebookAtlasSignals {
  dev: boolean;
  acceptancePreview: boolean;
  productionDefault: boolean;
}

/** Pure decision, so the gate itself is testable without a build mode. */
export function resolveUnifiedNotebookAtlas(
  signals: UnifiedNotebookAtlasSignals
): boolean {
  return signals.dev || signals.acceptancePreview || signals.productionDefault;
}

/** True when the Notebook page renders the unified ATLAS dock by default. */
export function unifiedNotebookAtlasEnabled(): boolean {
  return resolveUnifiedNotebookAtlas({
    dev: import.meta.env.DEV,
    acceptancePreview:
      import.meta.env.VITE_ATLAS_UNIFIED_NOTEBOOK_ACCEPTANCE === '1',
    productionDefault: ATLAS_UNIFIED_NOTEBOOK_PRODUCTION_DEFAULT,
  });
}
