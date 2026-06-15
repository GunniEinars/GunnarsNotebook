/**
 * Global type extensions for window object
 */

// Tauri v1/v2 global
interface TauriV1Global {
    invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
    event: {
        listen: <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;
        emit: (event: string, payload?: unknown) => Promise<void>;
    };
}

interface TauriV2Global {
    core: {
        invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
    };
    event: {
        listen: <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;
        emit: (event: string, payload?: unknown) => Promise<void>;
    };
}

// Electron IPC bridge
interface ElectronBridge {
    invoke: <T = unknown>(channel: string, args?: unknown) => Promise<T>;
    on: (channel: string, callback: (...args: unknown[]) => void) => void;
    off: (channel: string, callback: (...args: unknown[]) => void) => void;
    listen: <T>(channel: string, handler: (event: { payload: T }) => void) => Promise<() => void>;
    emit: (channel: string, payload?: unknown) => void;
    // Additional properties that may be present
    platform?: string;
    versions?: { node?: string; chrome?: string; electron?: string };
}

// Extended Window interface
declare global {
    interface Window {
        // Tauri
        __TAURI__?: {
            __?: TauriV1Global;
        } & TauriV2Global;

        // Electron (when running in Electron)
        electron?: ElectronBridge;

        // Development helpers
        seedGunnarsNotebook?: () => Promise<void>;
    }
}

export { };


