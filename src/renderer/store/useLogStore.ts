/**
 * In-App Log Store — Production Observability
 *
 * Keeps a ring buffer of the last MAX_ENTRIES log entries in memory.
 * Survives page navigation (Zustand global store) but not app restarts.
 *
 * Use appLog() as a drop-in replacement for console.log/warn/error anywhere
 * you need the entry to be visible inside the app (Settings → Logs panel).
 *
 * All entries are ALSO forwarded to console.* so DevTools still work in dev.
 */

import { create } from 'zustand';

// ── Types ────────────────────────────────────────────────────────────────────

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  id: number;
  ts: number;          // epoch ms
  level: LogLevel;
  tag: string;         // e.g. '[OllamaService]', '[CatchUp]'
  message: string;
  data?: unknown;      // serialisable extra context
}

interface LogStore {
  entries: LogEntry[];
  push: (level: LogLevel, tag: string, message: string, data?: unknown) => void;
  clear: () => void;
}

// ── Constants ────────────────────────────────────────────────────────────────

const MAX_ENTRIES = 300;
let _seq = 0; // monotonic ID — avoids React key collisions

// ── Store ────────────────────────────────────────────────────────────────────

export const useLogStore = create<LogStore>((set) => ({
  entries: [],

  push(level, tag, message, data) {
    const entry: LogEntry = {
      id: ++_seq,
      ts: Date.now(),
      level,
      tag,
      message,
      data,
    };

    // Mirror to native console so DevTools still work
    const consoleArgs: unknown[] = [`${tag} ${message}`, ...(data !== undefined ? [data] : [])];
    if (level === 'error') console.error(...consoleArgs);
    else if (level === 'warn') console.warn(...consoleArgs);
    else console.log(...consoleArgs);

    set((state) => ({
      entries: state.entries.length >= MAX_ENTRIES
        ? [...state.entries.slice(state.entries.length - MAX_ENTRIES + 1), entry]
        : [...state.entries, entry],
    }));
  },

  clear: () => set({ entries: [] }),
}));

// ── Convenience helpers ───────────────────────────────────────────────────────

/** Log at debug level (verbose; filtered out of Settings panel by default) */
export function appDebug(tag: string, message: string, data?: unknown): void {
  useLogStore.getState().push('debug', tag, message, data);
}

/** Log at info level */
export function appLog(tag: string, message: string, data?: unknown): void {
  useLogStore.getState().push('info', tag, message, data);
}

/** Log a warning */
export function appWarn(tag: string, message: string, data?: unknown): void {
  useLogStore.getState().push('warn', tag, message, data);
}

/** Log an error */
export function appError(tag: string, message: string, data?: unknown): void {
  useLogStore.getState().push('error', tag, message, data);
}
