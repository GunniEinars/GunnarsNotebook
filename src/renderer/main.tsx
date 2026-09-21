import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/globals.css';
import './i18n';
import { ToastProvider } from './components/ui/toast';

console.log('[Main] Starting application...');

// Global error handler for unhandled errors.
//
// A ResizeObserver loop notification is a browser LAYOUT warning, not an
// application error: the browser emits it on `window` when an observer's own
// callback resizes something in the same frame, and Radix poppers, dialogs and
// animated panels all do that legitimately. Because this handler replaces the
// whole `#root` with a dead error page (there is no retry, and React's tree is
// gone), treating it as fatal blanked the entire application — reproduced by the
// native harness simply closing an ordinary dialog: "Application Error /
// ResizeObserver loop completed with undelivered notifications", zero tabs, zero
// rows, hash intact. Real render errors are already caught by App's
// <ErrorBoundary>; this last resort must not fire on a layout warning.
const isBenignBrowserWarning = (message?: string) => /ResizeObserver loop/i.test(message ?? '');

window.addEventListener('error', (event) => {
  if (isBenignBrowserWarning(event.message)) {
    console.warn('[Main] Ignored benign browser warning:', event.message);
    return;
  }
  console.error('[Main] Unhandled error:', event.error);
  const rootElement = document.getElementById('root');
  if (rootElement) {
    rootElement.innerHTML = `
      <div style="color: red; padding: 20px; font-family: monospace; background: white; height: 100vh;">
        <h1>Application Error</h1>
        <p>${event.message}</p>
        <pre>${event.error?.stack || ''}</pre>
      </div>
    `;
  }
});

// Render function
const renderApp = () => {
  console.log('[Main] Rendering app...');
  try {
    const rootElement = document.getElementById('root');
    if (!rootElement) {
      throw new Error('Root element not found');
    }

    ReactDOM.createRoot(rootElement).render(
      <React.StrictMode>
        <ToastProvider>
          <App />
        </ToastProvider>
      </React.StrictMode>
    );
    console.log('[Main] App rendered successfully');
  } catch (error) {
    console.error('[Main] Render failed:', error);
    // Show error in the root element
    const rootElement = document.getElementById('root');
    if (rootElement) {
      rootElement.innerHTML = `
        <div style="color: red; padding: 20px; font-family: monospace;">
          <h1>Render Failed</h1>
          <pre>${error instanceof Error ? error.stack : String(error)}</pre>
        </div>
      `;
    }
  }
};

// Main initialization function
const initializeApp = async () => {
  console.log('[Main] Initializing application...');

  try {
    // 1. Ensure the Tauri adapter is ready (waits for global Tauri API)
    const { ensureTauriAdapter } = await import('./lib/tauriAdapter');
    const isTauri = await ensureTauriAdapter(5000); // Increased timeout for robustness
    console.log(`[Main] Tauri adapter ready (isTauri: ${isTauri})`);

    if (!isTauri) {
      console.warn(
        '[Main] Tauri adapter initialization failed - app will run in limited browser mode'
      );
      // Could show a user notification here if needed
    }

    // 2. Listen for data-changed events from Rust backend (Telegram bot etc.)
    if (isTauri && ((window as any).electron as any)?.listen) {
      try {
        await ((window as any).electron as any).listen('gunnars:data-changed', (event: any) => {
          console.log('[Main] Received data-changed event from Tauri:', event);
          // Dispatch DOM event so existing React listeners can handle it
          window.dispatchEvent(new CustomEvent('gunnars:data-changed', { detail: event.payload }));
        });
        console.log('[Main] Registered listener for gunnars:data-changed events from Rust');
      } catch (e) {
        console.warn('[Main] Could not register Tauri event listener:', e);
      }
    }

    // 3. Initialize mock electron for browser mode if not in Tauri.
    // Gated on DEV so Rollup tree-shakes the (large) mock out of production
    // Tauri builds entirely — the desktop app never runs in browser mode.
    if (!isTauri && import.meta.env.DEV) {
      const { initMockElectron } = await import('./lib/mockElectron');
      initMockElectron();
      console.log('[Main] Mock electron initialized for browser mode');
    }

    // 3. Render the application
    renderApp();
  } catch (error) {
    console.error('[Main] Critical initialization failure:', error);
    const rootElement = document.getElementById('root');
    if (rootElement) {
      rootElement.innerHTML = `
        <div style="color: red; padding: 20px; font-family: monospace; background: white; height: 100vh;">
          <h1>Critical Initialization Error</h1>
          <pre>${error instanceof Error ? error.stack : String(error)}</pre>
          <button onclick="window.location.reload()" style="margin-top: 20px; padding: 8px 16px;">Retry</button>
        </div>
      `;
    }
  }
};

// Start initialization
initializeApp();
