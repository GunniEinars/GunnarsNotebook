/**
 * Isolated test-provider override — renderer half (v3.79.21, A11).
 *
 * A supported test instance boots the real application on a copied database and
 * a real provider credential supplied through the process environment. Rust
 * (`src-tauri/src/test_provider.rs`) refuses the override on a production root and
 * suppresses external side effects (Telegram, backups); this applies the
 * credential IN MEMORY only and reports whether the override is active so the
 * autonomous loop is held back and the UI can say so.
 *
 * The credential is never written to the store, the database or a log.
 */
import { tauriAdapter } from './tauriAdapter';
import {
  applyTestProviderOverride,
  isTestProviderOverrideActive,
} from './cloudProviderFactory';

let _checked = false;

/** True once the isolated test-provider override has been applied this session. */
export function isTestProviderActive(): boolean {
  return isTestProviderOverrideActive();
}

/**
 * Ask Rust for the override (served only on an isolated root) and install it in
 * memory. Idempotent; safe to call from boot paths. Never throws.
 */
export async function initTestProviderOverride(): Promise<void> {
  if (_checked) return;
  _checked = true;
  try {
    const cfg = await tauriAdapter.invoke<any>('system_test_provider_config', undefined);
    if (cfg?.active && cfg?.apiKey) {
      applyTestProviderOverride({
        provider: cfg.provider,
        key: cfg.apiKey,
        model: cfg.model ?? undefined,
      });
      console.log('[TestProvider] Isolated test-provider override active');
    }
  } catch {
    // No backend command (older build), a production root refusal, or no
    // override configured — all mean "not active". The app continues normally.
  }
}
