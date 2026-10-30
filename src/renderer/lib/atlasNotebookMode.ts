/**
 * The ONE gate for the Notebook surface's unified ATLAS dock.
 *
 * Phase A proved the unified surface in development; Phase B makes it the
 * layout's single ATLAS dock. Native WebView2 acceptance has now passed twice
 * on the corrected A1/A2 identity source, and
 * `ATLAS_UNIFIED_NOTEBOOK_PRODUCTION_DEFAULT` is the reviewed code change that
 * activates the new default — the same "the code exists is not the feature is
 * live" rule that governs the autonomous and watcher defaults.
 *
 * Three explicit signals can enable it, and none is a stored preference:
 *
 *   - `ATLAS_UNIFIED_NOTEBOOK_PRODUCTION_DEFAULT` — the reviewed production
 *     default. Setting it back to `false` restores the legacy rollback panel;
 *   - `import.meta.env.DEV` — the Vite dev build, where development and the
 *     ordinary native DEV harness run;
 *   - `VITE_ATLAS_UNIFIED_NOTEBOOK_ACCEPTANCE=1` — an ACCEPTANCE-ONLY build
 *     switch used to produce a debug binary that contains the unified surface.
 *     It is set by the Phase B native harness build command and is never set by
 *     the release build.
 *
 * No localStorage or settings value can change this decision.
 */
export const ATLAS_UNIFIED_NOTEBOOK_PRODUCTION_DEFAULT = true;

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
