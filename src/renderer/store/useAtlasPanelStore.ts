/**
 * The ONE open/close + prefill control for the global Atlas panel.
 *
 * The header already mounts one global `ChatInterface`. Pages that own project
 * context (Calendar, a project's meeting view, …) must be able to OPEN that
 * same assistant without mounting a second chat surface or inventing another
 * conversation. This store carries presentation only:
 *
 *   - `open`       — whether the global panel is visible;
 *   - `prefill`    — text placed in the composer, never sent automatically;
 *   - `prefillNonce` — makes an identical prefill fire again.
 *
 * It carries no authority and no conversation identity. The mounted surface
 * still resolves the project scope, consent, grants and tools.
 */

import { create } from 'zustand';

interface AtlasPanelStore {
  open: boolean;
  /** Text placed in the composer without sending. */
  prefill: string;
  /** Monotonic request id, so the same prefill can be delivered twice. */
  prefillNonce: number;
  openPanel: (prefill?: string) => void;
  closePanel: () => void;
  togglePanel: () => void;
  /** Only the surface that consumed this request may clear it. */
  clearPrefill: (nonce: number) => void;
}

export const useAtlasPanelStore = create<AtlasPanelStore>((set) => ({
  open: false,
  prefill: '',
  prefillNonce: 0,
  openPanel: (prefill = '') =>
    set((state) => ({
      open: true,
      prefill,
      prefillNonce: state.prefillNonce + 1,
    })),
  closePanel: () => set({ open: false }),
  togglePanel: () => set((state) => ({ open: !state.open })),
  clearPrefill: (nonce) =>
    set((state) =>
      state.prefillNonce === nonce ? { prefill: '' } : state
    ),
}));
