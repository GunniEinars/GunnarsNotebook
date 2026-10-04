/**
 * STAGE 6 — THE ASSERTION LIBRARY.
 *
 * One durable user-memory subsystem: the repository (write/read + promotion
 * source resolution), the deterministic dedupe key, the application validation,
 * and the two mapping views (context candidate, artifact manifest source).
 *
 * It is NOT a generic memory framework, not a second truth and not a prompt
 * change: wiring assertions into the live ContextBundle is Phase 7.
 */

export * from './types';
export * from './vocabulary';
export * from './dedupe';
export * from './validate';
export * from './artifactSource';
export * from './contextCandidate';
export * from './repository';
