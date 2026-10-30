/**
 * The Notebook ATLAS dock's geometry preference.
 *
 * The brief fixes the practical range (320–520 px) and a default around
 * 380–400 px. The store is also the ONLY place that range is enforced, so a
 * corrupted localStorage value cannot render an unreadable composer or a dock
 * that eats the workspace.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ATLAS_DOCK_DEFAULT_WIDTH,
  ATLAS_DOCK_MAX_WIDTH,
  ATLAS_DOCK_MIN_WIDTH,
  clampAtlasDockWidth,
  useAtlasDockStore,
} from '../store/useAtlasDockStore';

beforeEach(() => {
  try {
    localStorage.clear();
  } catch {
    /* non-browser test environment */
  }
  useAtlasDockStore.setState({ open: true, width: ATLAS_DOCK_DEFAULT_WIDTH });
});

describe('ATLAS dock geometry', () => {
  it('opens at a laptop-friendly default', () => {
    expect(ATLAS_DOCK_DEFAULT_WIDTH).toBeGreaterThanOrEqual(380);
    expect(ATLAS_DOCK_DEFAULT_WIDTH).toBeLessThanOrEqual(400);
  });

  it('keeps the practical range', () => {
    expect(ATLAS_DOCK_MIN_WIDTH).toBe(320);
    expect(ATLAS_DOCK_MAX_WIDTH).toBe(520);
  });

  it('clamps a too-narrow width instead of rendering a clipped composer', () => {
    useAtlasDockStore.getState().setWidth(200);
    expect(useAtlasDockStore.getState().width).toBe(ATLAS_DOCK_MIN_WIDTH);
    expect(clampAtlasDockWidth(0)).toBe(ATLAS_DOCK_MIN_WIDTH);
  });

  it('clamps a too-wide width instead of eating the workspace', () => {
    useAtlasDockStore.getState().setWidth(900);
    expect(useAtlasDockStore.getState().width).toBe(ATLAS_DOCK_MAX_WIDTH);
  });

  it('accepts a value inside the range', () => {
    useAtlasDockStore.getState().setWidth(412);
    expect(useAtlasDockStore.getState().width).toBe(412);
  });

  it('falls back to the default for a non-numeric stored value', () => {
    expect(clampAtlasDockWidth(Number.NaN)).toBe(ATLAS_DOCK_DEFAULT_WIDTH);
  });

  it('toggles and explicitly sets the open preference', () => {
    expect(useAtlasDockStore.getState().open).toBe(true);
    useAtlasDockStore.getState().toggleOpen();
    expect(useAtlasDockStore.getState().open).toBe(false);
    useAtlasDockStore.getState().setOpen(true);
    expect(useAtlasDockStore.getState().open).toBe(true);
  });
});
