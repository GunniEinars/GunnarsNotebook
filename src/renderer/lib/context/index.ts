/**
 * ATLAS RUNTIME STAGE 6 — THE CONTEXTBUNDLE LIBRARY.
 *
 * A transient, never-persisted context assembly layer. It owns exactly scope,
 * selection, dedupe, budget and rendering, and it is not wired into the live
 * prompt yet (Phase 1 lands the contract; Phase 7 wires the profiles). Importing
 * this barrel grants no runtime behaviour change on its own.
 */

export * from './types';
export * from './profiles';
export * from './scope';
export * from './dedupe';
export * from './budget';
export * from './render';
export * from './assemble';
// Phase 7 — the live production seam (producers + assembly). The async
// gatherers live in `./liveGather`, imported only by the live wiring so this
// barrel stays free of IPC.
export * from './live';
