/**
 * Shared event constants for the application.
 * Centralizes magic strings used for custom DOM events and Tauri IPC.
 */

/** Dispatched when the user should be navigated to a different page */
export const NAVIGATE_EVENT = 'gunnars:navigate';

/** Dispatched when data changes (CRUD operations, ingest completions, etc.) */
export const DATA_CHANGED_EVENT = 'gunnars:data-changed';
