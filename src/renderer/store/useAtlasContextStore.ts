/**
 * The ONE place a page announces "this is the object I have open / selected
 * right now", for Atlas's Stage-2 deixis.
 *
 * Deliberately tiny, session-only and NON-durable: this is UI context, not
 * project truth. It is read once per turn by `agentController`, filtered to the
 * active project by `scopeTurnContext`, and never persisted — so it cannot
 * become a second source of truth or survive into a stale session.
 *
 * It does NOT replace any existing context producer; it collects the object
 * signals the UI already holds (a register's open detail row, a selected row,
 * the open Work Product) into the shape `atlasRuntime/turnContext.ts` resolves.
 *
 * Project-switch safety is enforced at READ time by the pure scoping function:
 * an object owned by Project A is ineligible while Project B is active, so
 * nothing here has to clear on navigation (a clear is a race; a filter is not).
 */

import { create } from 'zustand';
import type { RawTurnContextState, TurnEvidence, TurnEntityKind, TurnObject } from '../lib/atlasRuntime/turnContext';
import { EMPTY_RAW_TURN_CONTEXT } from '../lib/atlasRuntime/turnContext';

export interface AtlasContextStore extends RawTurnContextState {
  /**
   * Announce the object the user currently has open of this kind. Replaces the
   * previous object of the SAME kind; other kinds are untouched (so an open Risk
   * and an open Work Product can both be current).
   */
  publishCurrentObject: (object: TurnObject) => void;
  /** Remove the current object of one kind (e.g. a detail dialog closed). */
  clearCurrentObject: (kind: TurnEntityKind) => void;
  /** Replace the explicitly selected rows offered as targets. */
  setSelectedObjects: (objects: TurnObject[]) => void;
  /** Replace the selected source material ("these" / "those"). */
  setSelectedEvidence: (evidence: TurnEvidence[]) => void;
  clearAll: () => void;
}

function replaceByKind(objects: TurnObject[], next: TurnObject): TurnObject[] {
  return [...objects.filter((o) => o.kind !== next.kind), next];
}

export const useAtlasContextStore = create<AtlasContextStore>((set) => ({
  ...EMPTY_RAW_TURN_CONTEXT,

  publishCurrentObject: (object) =>
    set((state) => {
      if (!object?.id) return state;
      return { currentObjects: replaceByKind(state.currentObjects, object) };
    }),

  clearCurrentObject: (kind) =>
    set((state) => ({ currentObjects: state.currentObjects.filter((o) => o.kind !== kind) })),

  setSelectedObjects: (objects) =>
    set(() => ({ selectedObjects: (objects ?? []).filter((o) => o?.id) })),

  setSelectedEvidence: (evidence) =>
    set(() => ({ selectedEvidence: (evidence ?? []).filter((e) => e?.id) })),

  clearAll: () =>
    set(() => ({ currentObjects: [], selectedObjects: [], selectedEvidence: [] })),
}));

/** Read the raw, project-unfiltered state — used by the runtime per turn. */
export function readAtlasContextState(): RawTurnContextState {
  const s = useAtlasContextStore.getState();
  return {
    currentObjects: s.currentObjects,
    selectedObjects: s.selectedObjects,
    selectedEvidence: s.selectedEvidence,
  };
}
