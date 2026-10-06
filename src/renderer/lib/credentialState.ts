/**
 * Credential state — is a stored provider credential actually usable?
 *
 * A stored key can be in four states, and the app must never treat them the
 * same. The one that caused a live defect is `decrypt_failed`: when the
 * per-installation PBKDF2 salt is absent (an isolated data root, a fresh
 * machine, a restore), `src-tauri/src/encryption.rs::decrypt_field` returns the
 * marker string `__DECRYPTION_FAILED__:<reason>` in place of the secret. That
 * marker is non-empty, so `geminiService.isConfigured()` returned true and the
 * marker was sent to Google as the API key — a 401/403 with no hint that the
 * real problem was local decryption.
 *
 * The renderer must therefore (a) never install a marker as a live key and
 * (b) classify the marker distinctly from a genuinely unset credential.
 *
 * This mirrors `is_encryption_sentinel` in Rust exactly; the prefixes are a
 * cross-boundary contract and must stay byte-identical.
 */

export const DECRYPTION_FAILED_PREFIX = '__DECRYPTION_FAILED__:';
export const ENCRYPTION_FAILED_PREFIX = '__ENCRYPTION_FAILED__:';

export type CredentialState = 'unset' | 'usable' | 'decrypt_failed' | 'encrypt_failed';

/** Classify a stored provider credential without ever logging its value. */
export function credentialStateOf(value: string | null | undefined): CredentialState {
  if (value == null || value.trim() === '') return 'unset';
  if (value.startsWith(DECRYPTION_FAILED_PREFIX)) return 'decrypt_failed';
  if (value.startsWith(ENCRYPTION_FAILED_PREFIX)) return 'encrypt_failed';
  return 'usable';
}

/** True only for a real, non-empty, non-marker credential. */
export function isUsableCredential(value: string | null | undefined): boolean {
  return credentialStateOf(value) === 'usable';
}

/**
 * Does this text (an error message, or a raw stored value) carry an
 * encryption/decryption failure marker anywhere in it? Unlike
 * `credentialStateOf`, which classifies a whole stored value by its prefix,
 * this is used on free-form error strings where the marker may be embedded.
 */
export function isEncryptionFailureMarker(value: string | null | undefined): boolean {
  if (!value) return false;
  return value.includes(DECRYPTION_FAILED_PREFIX) || value.includes(ENCRYPTION_FAILED_PREFIX);
}

/**
 * A safe, non-secret label for a credential state, for diagnostics and status
 * UI. Never returns the credential itself.
 */
export function credentialStateLabel(state: CredentialState): string {
  switch (state) {
    case 'usable':
      return 'configured';
    case 'decrypt_failed':
      return 'stored but could not be decrypted';
    case 'encrypt_failed':
      return 'stored in an unreadable form';
    case 'unset':
    default:
      return 'not configured';
  }
}
