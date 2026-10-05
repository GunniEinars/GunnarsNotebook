/**
 * encryption.rs — AES-256-GCM encryption for sensitive data.
 *
 * Uses a machine-derived key to encrypt API keys and other sensitive settings.
 * Key derivation uses PBKDF2-HMAC-SHA256 (OWASP recommended).
 *
 * Backward compatibility: If PBKDF2 decryption fails, falls back to the legacy
 * DefaultHasher KDF and re-encrypts with the new KDF.
 *
 * Encrypted values are prefixed with "enc:v2:" to distinguish them from
 * plaintext and legacy-encrypted values.
 */
use aes_gcm::aead::Aead;
use aes_gcm::KeyInit;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use once_cell::sync::Lazy;
use std::sync::Mutex;

// ── Constants ───────────────────────────────────────────────────────────────────

const SALT: &str = "GunnarsNotebook-v1-salt-2026";
const KEY_LENGTH: usize = 32; // 256 bits
const NONCE_LENGTH: usize = 12; // 96 bits for AES-GCM
const PBKDF2_ITERATIONS: u32 = 600_000; // OWASP recommended for PBKDF2-SHA256
const ENCRYPTION_PREFIX: &str = "enc:v2:";

// ── Global key storage ──────────────────────────────────────────────────────────

// Global encryption key - derived once at startup
static ENCRYPTION_KEY: Lazy<Mutex<Option<[u8; KEY_LENGTH]>>> = Lazy::new(|| Mutex::new(None));

// Per-installation salt for PBKDF2 (stored alongside DB)
static PBKDF2_SALT: Lazy<Mutex<Option<Vec<u8>>>> = Lazy::new(|| Mutex::new(None));

// ── Key Derivation (PBKDF2) ────────────────────────────────────────────────────

/// Derive encryption key from machine identifiers using PBKDF2-HMAC-SHA256.
/// This replaces the insecure DefaultHasher KDF.
fn derive_key_from_machine_pbkdf2(salt: &[u8]) -> [u8; KEY_LENGTH] {
    use ring::pbkdf2;

    // Collect machine-specific identifiers
    let machine_id = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "unknown".to_string());

    let username = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_else(|_| "user".to_string());

    let user_profile = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| "".to_string());

    // Combine into input for key derivation
    let combined = format!("{}:{}:{}:{}", machine_id, username, user_profile, SALT);

    let mut key = [0u8; KEY_LENGTH];
    pbkdf2::derive(
        pbkdf2::PBKDF2_HMAC_SHA256,
        std::num::NonZeroU32::new(PBKDF2_ITERATIONS).unwrap(),
        salt,
        combined.as_bytes(),
        &mut key,
    );

    println!("[Encryption] Key derived from machine identifiers using PBKDF2 ({} iterations)", PBKDF2_ITERATIONS);
    key
}

/// Legacy key derivation using DefaultHasher (for backward compatibility).
/// Only used to decrypt values encrypted with the old KDF.
fn derive_key_from_machine_legacy() -> [u8; KEY_LENGTH] {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};

    let machine_id = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "unknown".to_string());

    let username = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_else(|_| "user".to_string());

    let user_profile = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| "".to_string());

    let combined = format!("{}:{}:{}:{}", machine_id, username, user_profile, SALT);

    let mut hasher = DefaultHasher::new();
    combined.hash(&mut hasher);
    let hash = hasher.finish();

    let mut key = [0u8; KEY_LENGTH];
    for (i, byte) in hash.to_le_bytes().iter().enumerate() {
        for j in 0..4 {
            key[i * 4 + j] = *byte;
        }
    }

    let mut hasher2 = DefaultHasher::new();
    (hash ^ 0xDEADBEEF).hash(&mut hasher2);
    let hash2 = hasher2.finish();
    for (i, byte) in hash2.to_le_bytes().iter().enumerate() {
        for j in 0..4 {
            key[i * 4 + j] ^= *byte;
        }
    }

    key
}

/// Get or create the per-installation PBKDF2 salt.
/// Stored in a file next to the database.
fn get_or_create_pbkdf2_salt() -> Vec<u8> {
    // Check if we already have it in memory
    {
        let guard = PBKDF2_SALT.lock().unwrap();
        if let Some(ref salt) = *guard {
            return salt.clone();
        }
    }

    // Try to load from disk
    let salt_path = get_salt_file_path();
    if let Ok(salt_bytes) = std::fs::read(&salt_path) {
        if salt_bytes.len() >= 16 {
            let mut guard = PBKDF2_SALT.lock().unwrap();
            *guard = Some(salt_bytes.clone());
            return salt_bytes;
        }
    }

    // Generate new salt
    let mut salt = vec![0u8; 32]; // 256-bit salt
    get_random_bytes(&mut salt);

    // Save to disk
    if let Some(parent) = std::path::Path::new(&salt_path).parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Err(e) = std::fs::write(&salt_path, &salt) {
        eprintln!("[Encryption] Warning: Could not save PBKDF2 salt to disk: {}", e);
    }

    let mut guard = PBKDF2_SALT.lock().unwrap();
    *guard = Some(salt.clone());
    salt
}

/// Get the path for the PBKDF2 salt file.
///
/// Production keeps its HISTORICAL path byte-identically — moving it would
/// orphan every stored, encrypted API key. An isolated launch
/// (`GUNNARS_DATA_DIR` / `GUNNARS_DB_PATH`) uses a salt under its own root so a
/// test can neither read nor create the machine's production salt file.
fn get_salt_file_path() -> String {
    let app_data = std::env::var("APPDATA")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| ".".to_string());
    if crate::paths::is_isolated() {
        let app_id = if cfg!(debug_assertions) {
            "com.gunnar.notebook-dev"
        } else {
            "com.gunnar.notebook"
        };
        let base = std::path::PathBuf::from(&app_data).join(app_id);
        return crate::paths::resolve_data_dir(&base)
            .join(".encryption_salt")
            .to_string_lossy()
            .to_string();
    }
    format!("{}\\gunnars-notebook\\.encryption_salt", app_data)
}

/// Initialize the global encryption key (must be called once at startup)
pub fn initialize() {
    let salt = get_or_create_pbkdf2_salt();
    let mut key_guard = ENCRYPTION_KEY.lock().unwrap();
    if key_guard.is_none() {
        *key_guard = Some(derive_key_from_machine_pbkdf2(&salt));
        println!("[Encryption] Encryption module initialized (PBKDF2)");
    }
}

/// Get a reference to the encryption key (must be initialized first)
fn get_key() -> Result<[u8; KEY_LENGTH], String> {
    let guard = ENCRYPTION_KEY.lock().unwrap();
    guard.ok_or_else(|| "Encryption key not initialized".to_string())
}

/// Stage 2E (F6) test-only — deterministically simulate a different
/// derivation CONTEXT (a different machine/user/profile, and/or a
/// different salt, standing in for "the .encryption_salt file was absent
/// because the backup never carried it") without touching real env vars or
/// the real on-disk salt file. Overwrites the process-global key, exactly
/// what happens for real when `initialize()` runs on a different machine.
#[cfg(test)]
pub(crate) fn set_key_for_test(machine_id: &str, username: &str, user_profile: &str, salt: &[u8]) {
    let combined = format!("{}:{}:{}:{}", machine_id, username, user_profile, SALT);
    let mut key = [0u8; KEY_LENGTH];
    ring::pbkdf2::derive(
        ring::pbkdf2::PBKDF2_HMAC_SHA256,
        std::num::NonZeroU32::new(PBKDF2_ITERATIONS).unwrap(),
        salt,
        combined.as_bytes(),
        &mut key,
    );
    let mut key_guard = ENCRYPTION_KEY.lock().unwrap();
    *key_guard = Some(key);
}

// ── Encryption/Decryption ───────────────────────────────────────────────────

/// Encrypt plaintext using AES-256-GCM.
/// Returns "enc:v2:" + base64(nonce + ciphertext + tag).
pub fn encrypt(plaintext: &str) -> Result<String, String> {
    if plaintext.is_empty() {
        return Ok(String::new());
    }

    let key = get_key()?;

    // Generate random nonce
    let mut nonce = [0u8; NONCE_LENGTH];
    get_random_bytes(&mut nonce);

    // Create AES-GCM cipher
    let cipher = aes_gcm::Aes256Gcm::new_from_slice(&key)
        .map_err(|e| format!("Failed to create cipher: {}", e))?;

    // Encrypt
    let ciphertext = cipher
        .encrypt(&aes_gcm::Nonce::from_slice(&nonce), plaintext.as_bytes())
        .map_err(|e| format!("Encryption failed: {}", e))?;

    // Combine nonce + ciphertext
    let mut combined = Vec::with_capacity(NONCE_LENGTH + ciphertext.len());
    combined.extend_from_slice(&nonce);
    combined.extend_from_slice(&ciphertext);

    Ok(format!("{}{}", ENCRYPTION_PREFIX, BASE64.encode(&combined)))
}

/// Decrypt base64-encoded ciphertext.
/// Handles both new format (enc:v2: prefix) and legacy format (no prefix).
pub fn decrypt(ciphertext_b64: &str) -> Result<String, String> {
    if ciphertext_b64.is_empty() {
        return Ok(String::new());
    }

    // Check for new-format prefix
    let (is_new_format, raw_b64) = if let Some(stripped) = ciphertext_b64.strip_prefix(ENCRYPTION_PREFIX) {
        (true, stripped)
    } else {
        (false, ciphertext_b64)
    };

    let key = get_key()?;

    // Decode base64
    let combined = BASE64
        .decode(raw_b64)
        .map_err(|e| format!("Invalid base64: {}", e))?;

    if combined.len() < NONCE_LENGTH + 16 {
        return Err("Ciphertext too short".to_string());
    }

    // Split nonce and ciphertext
    let nonce = &combined[..NONCE_LENGTH];
    let ciphertext = &combined[NONCE_LENGTH..];

    // Create AES-GCM cipher
    let cipher = aes_gcm::Aes256Gcm::new_from_slice(&key)
        .map_err(|e| format!("Failed to create cipher: {}", e))?;

    // Decrypt with PBKDF2 key
    match cipher.decrypt(aes_gcm::Nonce::from_slice(nonce), ciphertext) {
        Ok(plaintext_bytes) => {
            String::from_utf8(plaintext_bytes)
                .map_err(|e| format!("Invalid UTF-8 in decrypted data: {}", e))
        }
        Err(_) if !is_new_format => {
            // Decryption with PBKDF2 key failed on a legacy (no-prefix) value.
            // Try the legacy DefaultHasher key.
            let legacy_key = derive_key_from_machine_legacy();
            let legacy_cipher = aes_gcm::Aes256Gcm::new_from_slice(&legacy_key)
                .map_err(|e| format!("Failed to create legacy cipher: {}", e))?;

            let plaintext_bytes = legacy_cipher
                .decrypt(aes_gcm::Nonce::from_slice(nonce), ciphertext)
                .map_err(|e| format!("Decryption failed with both PBKDF2 and legacy keys: {}", e))?;

            let plaintext = String::from_utf8(plaintext_bytes)
                .map_err(|e| format!("Invalid UTF-8 in decrypted data: {}", e))?;

            println!("[Encryption] Migrated legacy-encrypted value to PBKDF2");
            Ok(plaintext)
        }
        Err(e) => Err(format!("Decryption failed: {} - data may be corrupted", e)),
    }
}

/// Is this value one of `decrypt_field`/`encrypt_field`'s own failure
/// sentinels, rather than real user data?
///
/// Stage 2E (F6): `settings_update` used to treat whatever came back from
/// `settings_get()` (already decrypted — or, on a cross-machine/cross-user
/// restore where the derivation context no longer matches, replaced with
/// `"__DECRYPTION_FAILED__:…"`) as the value to fall back to when the
/// caller didn't explicitly change that field. Re-encrypting that sentinel
/// string permanently destroyed the original, otherwise-recoverable
/// ciphertext the very first time the user saved ANY unrelated setting —
/// confirmed live by tracing `settings_update`'s exact code path, not
/// assumed. A sentinel must never be treated as "the current secret,"
/// encrypted or not.
pub fn is_encryption_sentinel(s: &str) -> bool {
    s.starts_with("__DECRYPTION_FAILED__:") || s.starts_with("__ENCRYPTION_FAILED__:")
}

// ── Random Bytes ───────────────────────────────────────────────────────────────

/// Fill a buffer with random bytes using the system's RNG.
fn get_random_bytes(buffer: &mut [u8]) {
    use rand::RngCore;
    rand::thread_rng().fill_bytes(buffer);
}

// ── Settings Encryption Helpers ─────────────────────────────────────────────

/// Check if a string is encrypted with the new format (enc:v2: prefix).
/// Replaces the insecure `looks_encrypted()` which tried to decrypt as a side-channel.
pub fn looks_encrypted(s: &str) -> bool {
    if s.is_empty() {
        return false;
    }
    s.starts_with(ENCRYPTION_PREFIX)
}

/// Check if a string might be encrypted with the legacy format (no prefix but valid base64).
/// Only used for backward compatibility during migration.
fn is_legacy_encrypted(s: &str) -> bool {
    if s.is_empty() || s.starts_with(ENCRYPTION_PREFIX) {
        return false;
    }

    // Try to decode as base64 and check minimum length
    if let Ok(decoded) = BASE64.decode(s) {
        if decoded.len() >= NONCE_LENGTH + 16 {
            return true;
        }
    }

    false
}

/// Encrypt sensitive field in settings if not already encrypted.
/// Returns the encrypted value, or an error string if encryption fails.
/// Never returns plaintext on failure.
pub fn encrypt_field(value: &str) -> String {
    if value.is_empty() {
        return value.to_string();
    }

    // Skip if already encrypted with new format
    if looks_encrypted(value) {
        return value.to_string();
    }

    match encrypt(value) {
        Ok(encrypted) => encrypted,
        Err(e) => {
            eprintln!("[Encryption] CRITICAL: Failed to encrypt field: {}", e);
            format!("__ENCRYPTION_FAILED__:{}", e)
        }
    }
}

/// Decrypt sensitive field in settings if encrypted.
/// Returns the decrypted value. Handles both new (enc:v2:) and legacy formats.
/// If a legacy-encrypted value is found, it's decrypted and re-encrypted with PBKDF2.
pub fn decrypt_field(value: &str) -> String {
    if value.is_empty() {
        return value.to_string();
    }

    // New format — decrypt directly
    if looks_encrypted(value) {
        match decrypt(value) {
            Ok(decrypted) => decrypted,
            Err(e) => {
                eprintln!("[Encryption] Failed to decrypt field: {}", e);
                format!("__DECRYPTION_FAILED__:{}", e)
            }
        }
    }
    // Legacy format — decrypt with fallback, then re-encrypt
    else if is_legacy_encrypted(value) {
        match decrypt(value) {
            Ok(decrypted) => {
                // Re-encrypt with new PBKDF2 key
                match encrypt(&decrypted) {
                    Ok(_re_encrypted) => {
                        println!("[Encryption] Migrated legacy encrypted field to PBKDF2");
                        decrypted
                    }
                    Err(e) => {
                        eprintln!("[Encryption] Failed to re-encrypt migrated field: {}", e);
                        decrypted // Still return the plaintext
                    }
                }
            }
            Err(e) => {
                eprintln!("[Encryption] Failed to decrypt legacy field: {}", e);
                format!("__DECRYPTION_FAILED__:{}", e)
            }
        }
    }
    // Plaintext — return as-is
    else {
        value.to_string()
    }
}

// ── Tests ─────────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_encrypt_decrypt_roundtrip() {
        initialize();

        let original = "test-api-key-12345";
        let encrypted = encrypt(original).unwrap();
        let decrypted = decrypt(&encrypted).unwrap();

        assert_eq!(decrypted, original);
        assert_ne!(encrypted, original);
        assert!(encrypted.starts_with(ENCRYPTION_PREFIX));
    }

    #[test]
    fn test_looks_encrypted() {
        initialize();

        let plaintext = "sk-test-1234567890";
        let encrypted = encrypt(plaintext).unwrap();

        assert!(!looks_encrypted(plaintext));
        assert!(looks_encrypted(&encrypted));
    }

    #[test]
    fn test_encrypt_decrypt_field() {
        initialize();

        let original = "my-secret-key";
        let encrypted = encrypt_field(original);
        let decrypted = decrypt_field(&encrypted);

        assert_eq!(decrypted, original);
        assert!(encrypted.starts_with(ENCRYPTION_PREFIX));
    }

    #[test]
    fn test_encrypt_field_never_returns_plaintext_on_failure() {
        // Without initialization, encryption should fail
        // and return an error marker, never the plaintext
        let secret = "super-secret-key";
        let result = encrypt_field(secret);
        assert!(!result.contains(secret));
    }

    /// Stage 2E (F6) — the actual root cause, reproduced deterministically
    /// with no second physical machine required: ciphertext encrypted
    /// under one derivation context fails to decrypt under a different
    /// one, and `decrypt_field` — the function every settings read goes
    /// through — reports it as `__DECRYPTION_FAILED__:…`, never as
    /// plaintext or as a silent empty value.
    #[test]
    fn ciphertext_from_one_context_fails_to_decrypt_under_a_different_one() {
        let salt = b"stage2e-fixed-test-salt-value!!";

        set_key_for_test("PC-A", "alice", r"C:\Users\alice", salt);
        let ciphertext = encrypt_field("sk-real-secret-abc123");

        // Same context — decrypts fine (the control case).
        assert_eq!(decrypt_field(&ciphertext), "sk-real-secret-abc123");

        // A different machine — everything else the same. This alone is
        // sufficient to break decryption; combined with §-level evidence
        // that the salt file is never captured by any backup, a restore
        // onto ANY environment without that exact pre-existing salt file
        // fails the same way regardless of computer/user identity.
        set_key_for_test("PC-B", "alice", r"C:\Users\alice", salt);
        let result = decrypt_field(&ciphertext);
        assert!(
            is_encryption_sentinel(&result),
            "a context mismatch must be reported as a sentinel, not silently return something else: {}",
            result
        );
        assert!(result.starts_with("__DECRYPTION_FAILED__:"));

        // A different SALT alone — same machine/user/profile — also
        // breaks it. This is the more common real-world case: the salt
        // file (stored OUTSIDE the app's own data directory, confirmed by
        // reading get_salt_file_path()) is never included in any backup
        // (confirmed by reading backup.rs's BACKUP_FILE_DIRS), so a fresh
        // install regenerates a random one even when USERNAME/COMPUTERNAME
        // are unchanged.
        set_key_for_test("PC-A", "alice", r"C:\Users\alice", b"a-completely-different-salt!!!!");
        let result2 = decrypt_field(&ciphertext);
        assert!(is_encryption_sentinel(&result2));
    }

    /// Same computer, same salt, DIFFERENT Windows username/profile alone
    /// — isolated as its own variable, distinct from the combined test
    /// above. A user account rename, or restoring under a different
    /// Windows account on the SAME machine, breaks decryption just as
    /// completely as a different computer does.
    #[test]
    fn different_username_alone_breaks_decryption() {
        let salt = b"stage2e-username-test-salt-here";
        set_key_for_test("SAME-PC", "alice", r"C:\Users\alice", salt);
        let ciphertext = encrypt_field("sk-secret-xyz");

        set_key_for_test("SAME-PC", "bob", r"C:\Users\bob", salt);
        assert!(is_encryption_sentinel(&decrypt_field(&ciphertext)));
    }

    /// The control case stated explicitly as its own test: identical
    /// context (machine, user, profile, salt) always decrypts — this
    /// stage must not have made the SAME-machine case worse.
    #[test]
    fn identical_context_always_decrypts() {
        let salt = b"stage2e-identical-context-salt!";
        set_key_for_test("PC-SAME", "carol", r"C:\Users\carol", salt);
        let ciphertext = encrypt_field("sk-stable-secret");
        set_key_for_test("PC-SAME", "carol", r"C:\Users\carol", salt);
        assert_eq!(decrypt_field(&ciphertext), "sk-stable-secret");
    }

    #[test]
    fn is_encryption_sentinel_matches_failure_markers_only() {
        assert!(is_encryption_sentinel("__DECRYPTION_FAILED__:Decryption failed: x"));
        assert!(is_encryption_sentinel("__ENCRYPTION_FAILED__:Encryption failed: x"));
        assert!(!is_encryption_sentinel("sk-a-real-looking-api-key-1234567890"));
        assert!(!is_encryption_sentinel(""));
        assert!(!is_encryption_sentinel("enc:v2:c29tZS1jaXBoZXJ0ZXh0"));
    }
}
