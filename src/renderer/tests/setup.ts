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

// ── Browser APIs jsdom does not implement, needed by the Radix primitives and
// cmdk that the real components are built from. Without these, rendering a
// Popover-based component throws "ResizeObserver is not defined" and the test
// fails for a reason that has nothing to do with the component.
if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserverStub, writable: true });
}
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}
if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
}
if (!Element.prototype.releasePointerCapture) {
  Element.prototype.releasePointerCapture = () => {};
}
if (!Element.prototype.setPointerCapture) {
  Element.prototype.setPointerCapture = () => {};
}


