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
 * PROJECT-SWITCH AND SURFACE-CLOSE SAFETY is enforced at BOTH ends:
 *   • at READ time, `scopeTurnContext` discards a project-owned object unless the
 *     active project is known and matches (fail closed); and
 *   • at WRITE time, a page CLEARS its kind when its open row closes or the page
 *     unmounts (`clearKind`), so a deselected/deleted row cannot linger as a
 *     target. Clearing is KIND-SCOPED, so one register's unmount never wipes
 *     another register's selection.
 */

import { create } from 'zustand';
import type { RawTurnContextState, TurnEntityKind, TurnObject } from '../lib/atlasRuntime/turnContext';
import { EMPTY_RAW_TURN_CONTEXT } from '../lib/atlasRuntime/turnContext';

export interface AtlasContextStore extends RawTurnContextState {
  /**
   * The project the CURRENT surface is scoped to, when the route does not carry
   * one (a standalone `/risks`, `/rfis`, `/tasks` page has no `/projects/:id`).
   * A register page sets this to the project of the row it has open, so the
   * Atlas drawer on that page grounds the row instead of failing closed. It is
   * cleared with the row, so it can never outlive the surface that set it.
   * `null` means "no known project" — grounding then fails closed.
   */
  surfaceProjectId: string | null;
  setSurfaceProject: (projectId: string | null) => void;
  /**
   * Announce the object the user currently has open of this kind. Replaces the
   * previous object of the SAME kind; other kinds are untouched (so an open Risk
   * and an open Work Product can both be current).
   */
  publishCurrentObject: (object: TurnObject) => void;
  /** Remove the current object of one kind (e.g. a detail dialog closed). */
  clearCurrentObject: (kind: TurnEntityKind) => void;
  /** Replace the explicitly selected rows of ONE kind (other kinds untouched). */
  setSelectedObjectsForKind: (kind: TurnEntityKind, objects: TurnObject[]) => void;
  /**
   * Forget everything published for one kind — its current object AND its
   * selected rows. Call when the owning surface closes or unmounts.
   */
  clearKind: (kind: TurnEntityKind) => void;
}

function replaceByKind(objects: TurnObject[], next: TurnObject): TurnObject[] {
  return [...objects.filter((o) => o.kind !== next.kind), next];
}

export const useAtlasContextStore = create<AtlasContextStore>((set) => ({
  ...EMPTY_RAW_TURN_CONTEXT,
  surfaceProjectId: null,

  setSurfaceProject: (projectId) =>
    set(() => ({ surfaceProjectId: projectId ?? null })),

  publishCurrentObject: (object) =>
    set((state) => {
      if (!object?.id) return state;
      return { currentObjects: replaceByKind(state.currentObjects, object) };
    }),

  clearCurrentObject: (kind) =>
    set((state) => ({ currentObjects: state.currentObjects.filter((o) => o.kind !== kind) })),

  setSelectedObjectsForKind: (kind, objects) =>
    set((state) => ({
      selectedObjects: [
        ...state.selectedObjects.filter((o) => o.kind !== kind),
        ...(objects ?? []).filter((o) => o?.id),
      ],
    })),

  clearKind: (kind) =>
    set((state) => ({
      currentObjects: state.currentObjects.filter((o) => o.kind !== kind),
      selectedObjects: state.selectedObjects.filter((o) => o.kind !== kind),
    })),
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
