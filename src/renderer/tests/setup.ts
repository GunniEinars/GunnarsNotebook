/**
 * Vitest global test setup
 * Mocks (window as any).electron (Tauri IPC shim) for unit tests running in jsdom.
 */
import { vi } from 'vitest';

// Mock Tauri/electron IPC so services don't crash in test environment
Object.defineProperty(window, 'electron', {
  value: {
    invoke: vi.fn().mockResolvedValue(null),
    listen: vi.fn().mockResolvedValue(() => {}),
    on: vi.fn(),
    off: vi.fn(),
    platform: 'tauri',
  },
  writable: true,
});

// Stub (window as any).__TAURI__ so tauriAdapter doesn't warn
Object.defineProperty(window, '__TAURI__', {
  value: {
    core: {
      invoke: vi.fn().mockResolvedValue(null),
    },
    event: {
      listen: vi.fn().mockResolvedValue(() => {}),
      emit: vi.fn().mockResolvedValue(undefined),
    },
  },
  writable: true,
});


