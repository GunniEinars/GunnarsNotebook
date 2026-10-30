/**
 * The Notebook ATLAS dock's view preference: open/collapsed and its width.
 *
 * This is a UI PREFERENCE, not a record — losing it costs one drag or one
 * click, and carrying one machine's window habit onto another through a backup
 * would be wrong. It therefore persists in the browser exactly like
 * `useProjectVisibilityStore` and `useLocaleStore`, and it holds no
 * conversation, document or agent state. The transcript lives in
 * `useNotebookChatStore`; the conversation identity lives in
 * `atlasSurfaceContext`.
 *
 * The width range is deliberately narrow. Below 320 px the composer, approval
 * cards and document references stop being readable; above 520 px the dock
 * starts taking the document workspace this page exists for. The default sits
 * inside the range the product brief asks for.
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const ATLAS_DOCK_MIN_WIDTH = 320;
export const ATLAS_DOCK_MAX_WIDTH = 520;
export const ATLAS_DOCK_DEFAULT_WIDTH = 384;
/** The rail occupies this width while the dock is collapsed. */
export const ATLAS_DOCK_RAIL_WIDTH = 44;

export function clampAtlasDockWidth(value: number): number {
  if (!Number.isFinite(value)) return ATLAS_DOCK_DEFAULT_WIDTH;
  return Math.min(ATLAS_DOCK_MAX_WIDTH, Math.max(ATLAS_DOCK_MIN_WIDTH, Math.round(value)));
}

interface AtlasDockState {
  open: boolean;
  width: number;
  setOpen: (open: boolean) => void;
  toggleOpen: () => void;
  setWidth: (width: number) => void;
}

export const useAtlasDockStore = create<AtlasDockState>()(
  persist(
    (set) => ({
      open: true,
      width: ATLAS_DOCK_DEFAULT_WIDTH,
      setOpen: (open) => set({ open }),
      toggleOpen: () => set((state) => ({ open: !state.open })),
      setWidth: (width) => set({ width: clampAtlasDockWidth(width) }),
    }),
    {
      name: 'gunnars-atlas-dock',
      version: 1,
      partialize: (state) => ({ open: state.open, width: state.width }),
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<AtlasDockState>;
        return {
          ...current,
          open: typeof stored.open === 'boolean' ? stored.open : current.open,
          width: clampAtlasDockWidth(
            typeof stored.width === 'number' ? stored.width : current.width
          ),
        };
      },
    }
  )
);
