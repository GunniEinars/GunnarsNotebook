import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/globals.css';
import './i18n';
import { applyPersistedUiLanguage } from './store/useLocaleStore';
import { ToastProvider } from './components/ui/toast';
import { renderFatalErrorScreen } from './lib/fatalError';

console.log('[Main] Starting application...');

/**
 * Global handler for errors that reached `window`.
 *
 * A ResizeObserver loop notification is a browser LAYOUT warning, not an
 * application error: the browser emits it on `window` when an observer's own
 * callback resizes something in the same frame, and Radix poppers, dialogs and
 * animated panels all do that legitimately. Treating it as fatal blanked the
 * application — reproduced by the native harness closing an ordinary dialog.
 *
 * It ALSO no longer destroys a live tree. An error thrown from a click handler or
 * a timer reaches `window` without touching React, so the app was still perfectly
 * usable — and the old handler replaced it with a dead page anyway, forcing a
 * restart and losing the user's place. React's own render errors are caught by
 * App's `<ErrorBoundary>`, which offers Reload and Try again; this last resort is
 * for the case where nothing is mounted at all, and only then does it take over
 * the root.
 */
const isBenignBrowserWarning = (message?: string) => /ResizeObserver loop/i.test(message ?? '');

window.addEventListener('error', (event) => {
  if (isBenignBrowserWarning(event.message)) {
    console.warn('[Main] Ignored benign browser warning:', event.message);
    return;
  }
  // Full diagnostics stay in the console and the log viewer; the user-facing
  // screen is sanitized.
  console.error('[Main] Unhandled error:', event.error || event.message);
  const rootElement = document.getElementById('root');
  if (rootElement && rootElement.childElementCount > 0) {
    console.warn('[Main] App is still mounted — keeping the user where they were.');
    return;
  }
  renderFatalErrorScreen({ message: event.message, error: event.error });
});

// An unhandled promise rejection used to leave NO trace anywhere: no screen, no
// log. Recorded rather than shown — the app is intact and the user has nothing to
// act on, but a silent failure is the thing that makes the next report unusable.
window.addEventListener('unhandledrejection', (event) => {
  const reason = (event as PromiseRejectionEvent).reason;
  if (isBenignBrowserWarning(reason instanceof Error ? reason.message : String(reason))) return;
  console.error('[Main] Unhandled promise rejection:', reason);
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
    // The root is empty here (render never produced a tree), so the recovery
    // screen is the right surface — not a raw stack dump.
    renderFatalErrorScreen({ error });
  }
};

// Main initialization function
const initializeApp = async () => {
  console.log('[Main] Initializing application...');

  // 0. The persisted interface language must be active BEFORE the first render.
  //    The locale store used to be imported only by the lazy Settings route, so
  //    a stored language reached i18next only once Settings was opened. This is
  //    the existing store and the existing i18next instance — no second source
  //    of truth — applied at the bootstrap boundary.
  try {
    applyPersistedUiLanguage();
  } catch (error) {
    // An unreadable preference must never stop the application from starting.
    console.warn('[Main] Could not apply the stored interface language:', error);
  }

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
    // Boot failed: nothing is mounted, so this is exactly the case the recovery
    // screen exists for. It sanitizes the message and offers a reload.
    renderFatalErrorScreen({ error });
  }
};

// Start initialization
initializeApp();
