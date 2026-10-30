/**
 * The Phase B activation gate must fail closed in a production build.
 *
 * The acceptance-only switch exists so a debug binary can exercise the unified
 * dock without changing the production default. These cases pin the three
 * signals apart, including the exact production build (no DEV, no acceptance
 * flag) that must keep rendering the legacy rollback panel.
 */
import { describe, expect, it } from 'vitest';
import {
  ATLAS_UNIFIED_NOTEBOOK_PRODUCTION_DEFAULT,
  resolveUnifiedNotebookAtlas,
} from '../lib/atlasNotebookMode';

describe('unified Notebook ATLAS activation gate', () => {
  it('the production default is OFF', () => {
    expect(ATLAS_UNIFIED_NOTEBOOK_PRODUCTION_DEFAULT).toBe(false);
  });

  it('a production build with no acceptance flag stays on the legacy panel', () => {
    expect(
      resolveUnifiedNotebookAtlas({ dev: false, acceptancePreview: false, productionDefault: false })
    ).toBe(false);
  });

  it('the Vite dev build uses the unified dock', () => {
    expect(
      resolveUnifiedNotebookAtlas({ dev: true, acceptancePreview: false, productionDefault: false })
    ).toBe(true);
  });

  it('an acceptance-only build enables the unified dock without changing the default', () => {
    expect(
      resolveUnifiedNotebookAtlas({ dev: false, acceptancePreview: true, productionDefault: false })
    ).toBe(true);
    expect(ATLAS_UNIFIED_NOTEBOOK_PRODUCTION_DEFAULT).toBe(false);
  });

  it('only an explicit reviewed productionDefault change turns it on for a release', () => {
    expect(
      resolveUnifiedNotebookAtlas({ dev: false, acceptancePreview: false, productionDefault: true })
    ).toBe(true);
  });
});
