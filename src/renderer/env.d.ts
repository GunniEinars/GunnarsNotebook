export { };

declare global {
  interface Window {
    /**
     * Electron/Tauri IPC bridge
     * In Electron: provided by preload.ts
     * In Tauri: provided by tauriAdapter.ts
     */
    electron?: {
      invoke: <T = any>(channel: string, data?: any) => Promise<T>;
      on: (channel: string, func: (...args: any[]) => void) => void;
      off: (channel: string, func: (...args: any[]) => void) => void;
      platform?: string;
      versions?: {
        node?: string;
        chrome?: string;
        electron?: string;
        tauri?: string;
      };
    };
    /**
     * Tauri-specific globals (available when running in Tauri)
     * 
     * Tauri v2 structure (withGlobalTauri: true):
     *   - (window as any).__TAURI__.core.invoke() - for IPC commands
     *   - (window as any).__TAURI__.event.listen() - for event listeners
     * 
     * Tauri v1 structure (for backward compatibility):
     *   - (window as any).__TAURI__.invoke()
     */
    __TAURI__?: {
      // Tauri v2 structure
      core?: {
        invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
      };
      event?: {
        listen: <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;
      };
      // Tauri v1 structure (fallback)
      invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
    };
  }
}

declare module '*.md?raw' {
  const content: string;
  export default content;
}


