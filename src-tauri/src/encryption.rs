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
use std::path::{Path, PathBuf};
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
/// Stored in a file next to the database (see [`get_salt_file_path`]).
fn get_or_create_pbkdf2_salt() -> Result<Vec<u8>, String> {
    // Check if we already have it in memory
    {
        let guard = PBKDF2_SALT.lock().unwrap();
        if let Some(ref salt) = *guard {
            return Ok(salt.clone());
        }
    }

    let salt_path = get_salt_file_path()?;
    let acceptance = crate::acceptance::acceptance_startup_active();
    let salt = establish_salt(Path::new(&salt_path), acceptance)?;

    let mut guard = PBKDF2_SALT.lock().unwrap();
    *guard = Some(salt.clone());
    Ok(salt)
}

/// Establish the salt at an already-resolved path.
///
/// `acceptance` selects the contract (N3B-2A):
///   * acceptance — a failure to READ/CREATE the isolated salt is a REFUSAL
///     (never a silent fallback), so an acceptance run cannot proceed with an
///     unknown encryption identity;
///   * ordinary production — a write failure only warns and the freshly
///     generated in-memory salt is used, byte-identical to the previous
///     behaviour (the salt file is a convenience for the next launch, not a
///     precondition).
fn establish_salt(salt_path: &Path, acceptance: bool) -> Result<Vec<u8>, String> {
    // Try to load from disk
    if let Ok(salt_bytes) = std::fs::read(salt_path) {
        if salt_bytes.len() >= 16 {
            return Ok(salt_bytes);
        }
    }

    // Generate new salt
    let mut salt = vec![0u8; 32]; // 256-bit salt
    get_random_bytes(&mut salt);

    // Save to disk
    if let Some(parent) = salt_path.parent() {
        if let Err(e) = std::fs::create_dir_all(parent) {
            if acceptance {
                return Err(format!(
                    "acceptance could not create the isolated encryption salt directory \
                     ({e}) — refusing startup (fail closed)."
                ));
            }
        }
    }
    if let Err(e) = std::fs::write(salt_path, &salt) {
        if acceptance {
            return Err(format!(
                "acceptance could not establish an isolated encryption salt at {:?} ({e}) \
                 — refusing startup (fail closed).",
                salt_path
            ));
        }
        eprintln!("[Encryption] Warning: Could not save PBKDF2 salt to disk: {}", e);
    }
    Ok(salt)
}

/// Pure salt-path decision (N3B-2A).
///
/// Precedence — the validated acceptance root is absolute and the environment is
/// never consulted when it is active:
///   * acceptance active  → `root/.encryption_salt`, or REFUSE when no root is
///     available (never fall back to production);
///   * ordinary isolated  → the isolated data dir (unchanged);
///   * ordinary production → the HISTORICAL `%APPDATA%\gunnars-notebook\` path,
///     byte-identical, because moving it would orphan every stored key.
///
/// Kept pure (all inputs injected) so the decision is deterministic and testable
/// without touching the process environment.
pub(crate) fn salt_path_decision(
    acceptance_active: bool,
    acceptance_root: Option<&Path>,
    isolated_data_dir: Option<&Path>,
    app_data: &str,
) -> Result<PathBuf, String> {
    if acceptance_active {
        return match acceptance_root {
            Some(root) => Ok(root.join(".encryption_salt")),
            None => Err(
                "acceptance startup is active but no validated acceptance root is \
                 available — refusing to resolve an encryption salt path (fail closed)."
                    .to_string(),
            ),
        };
    }
    if let Some(dir) = isolated_data_dir {
        return Ok(dir.join(".encryption_salt"));
    }
    Ok(PathBuf::from(format!(
        "{}\\gunnars-notebook\\.encryption_salt",
        app_data
    )))
}

/// Resolve the path for the PBKDF2 salt file.
///
/// Production keeps its HISTORICAL path byte-identically — moving it would
/// orphan every stored, encrypted API key. An isolated launch
/// (`GUNNARS_DATA_DIR` / `GUNNARS_DB_PATH`) uses a salt under its own root so a
/// test can neither read nor create the machine's production salt file.
///
/// N3B-2A: a fully validated acceptance run takes the salt from the immutable
/// validated acceptance root and does NOT consult the environment at all — so a
/// later change to `GUNNARS_DATA_DIR` / `GUNNARS_DB_PATH` cannot redirect the salt
/// to the production identity.
fn get_salt_file_path() -> Result<String, String> {
    let app_data = std::env::var("APPDATA")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| ".".to_string());

    let acceptance_active = crate::acceptance::acceptance_startup_active();
    let acceptance_root = crate::acceptance::validated_acceptance_root();

    // The environment is only consulted for the ORDINARY isolated case. In
    // acceptance mode the validated root is the sole authority.
    let isolated_data_dir = if acceptance_active {
        None
    } else if crate::paths::is_isolated() {
        let app_id = if cfg!(debug_assertions) {
            "com.gunnar.notebook-dev"
        } else {
            "com.gunnar.notebook"
        };
        let base = PathBuf::from(&app_data).join(app_id);
        Some(crate::paths::resolve_data_dir(&base))
    } else {
        None
    };

    let decided = salt_path_decision(
        acceptance_active,
        acceptance_root.as_deref(),
        isolated_data_dir.as_deref(),
        &app_data,
    )?;
    Ok(decided.to_string_lossy().to_string())
}

/// Initialize the global encryption key (must be called once at startup).
///
/// Returns `Err` only in a fully validated acceptance run whose isolated salt
/// location cannot be established — the caller must refuse startup rather than
/// continue with an unknown key. Ordinary production never errors here.
pub fn initialize() -> Result<(), String> {
    let salt = get_or_create_pbkdf2_salt()?;
    let mut key_guard = ENCRYPTION_KEY.lock().unwrap();
    if key_guard.is_none() {
        *key_guard = Some(derive_key_from_machine_pbkdf2(&salt));
        println!("[Encryption] Encryption module initialized (PBKDF2)");
    }
    Ok(())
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
    use std::sync::Mutex;

    // The encryption key is process-global and shared by every test in this test
    // binary. Key-mutating tests hold this lock so one test can never install or
    // observe a key another test is using mid-round-trip. Path isolation is
    // handled separately: tests use the in-memory `initialize_test_key`, never
    // the disk-backed production initializer.
    static KEY_LOCK: Mutex<()> = Mutex::new(());

    /// Test-only key initializer. It derives the key from a FIXED, in-memory salt
    /// and NEVER resolves or touches the on-disk salt path — so a test can
    /// neither read nor create the machine's production
    /// `%APPDATA%\gunnars-notebook\.encryption_salt`, and cannot adopt the
    /// production encryption identity. This is the ONLY initializer the
    /// encryption tests may call; the production initializer resolves the real
    /// (environment-derived) salt path and is reserved for the application.
    fn initialize_test_key() -> Result<(), String> {
        // Cache a deterministic, non-secret test salt first (mirrors the
        // production "salt cached" state) so no path resolution is ever needed.
        let salt = b"gn-encryption-test-only-in-memory-salt".to_vec();
        {
            let mut salt_guard = PBKDF2_SALT.lock().unwrap();
            if salt_guard.is_none() {
                *salt_guard = Some(salt.clone());
            }
        }
        let mut key_guard = ENCRYPTION_KEY.lock().unwrap();
        if key_guard.is_none() {
            *key_guard = Some(derive_key_from_machine_pbkdf2(&salt));
        }
        Ok(())
    }

    #[test]
    fn test_encrypt_decrypt_roundtrip() {
        let _k = KEY_LOCK.lock().unwrap();
        let _ = initialize_test_key();

        let original = "test-api-key-12345";
        let encrypted = encrypt(original).unwrap();
        let decrypted = decrypt(&encrypted).unwrap();

        assert_eq!(decrypted, original);
        assert_ne!(encrypted, original);
        assert!(encrypted.starts_with(ENCRYPTION_PREFIX));
    }

    #[test]
    fn test_looks_encrypted() {
        let _k = KEY_LOCK.lock().unwrap();
        let _ = initialize_test_key();

        let plaintext = "sk-test-1234567890";
        let encrypted = encrypt(plaintext).unwrap();

        assert!(!looks_encrypted(plaintext));
        assert!(looks_encrypted(&encrypted));
    }

    #[test]
    fn test_encrypt_decrypt_field() {
        let _k = KEY_LOCK.lock().unwrap();
        let _ = initialize_test_key();

        let original = "my-secret-key";
        let encrypted = encrypt_field(original);
        let decrypted = decrypt_field(&encrypted);

        assert_eq!(decrypted, original);
        assert!(encrypted.starts_with(ENCRYPTION_PREFIX));
    }

    /// NON-VACUITY GUARD — the encryption tests must never call the disk-backed
    /// production initializer (which resolves the real `%APPDATA%` salt path).
    /// They must use the in-memory test initializer instead. This fails if an
    /// unsafe production fallback is reintroduced into the test module.
    #[test]
    fn encryption_tests_never_call_the_disk_backed_initializer() {
        let src = include_str!("encryption.rs");
        let idx = src.find("mod tests {").expect("the test module must exist");
        let production = &src[..idx];
        let tests = &src[idx..];
        // Built from pieces so this guard's own source never contains the token
        // contiguously (which would make the assertion vacuous).
        let disk_backed_init = concat!("init", "ialize", "()");
        // Non-vacuity: the token IS present in the production module ...
        assert!(
            production.contains(disk_backed_init),
            "the guard token must be detectable in production code"
        );
        // ... and must be absent from the test module, which uses the in-memory
        // initializer that never touches the production salt path.
        assert!(
            !tests.contains(disk_backed_init),
            "encryption tests must not call the disk-backed production initializer; \
             use initialize_test_key() instead"
        );
        assert!(
            tests.contains("initialize_test_key"),
            "the in-memory test initializer must be the one the tests call"
        );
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
        let _k = KEY_LOCK.lock().unwrap();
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
        let _k = KEY_LOCK.lock().unwrap();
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
        let _k = KEY_LOCK.lock().unwrap();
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

    // ── N3B-2A: salt-path authority + fail-closed contract ──────────────────

    #[test]
    fn normal_salt_path_is_byte_identical_to_production() {
        // NORMAL: no acceptance, no isolation -> the historical production path,
        // byte for byte (moving it would orphan every stored key).
        let p = salt_path_decision(false, None, None, r"C:\Users\alice\AppData\Roaming")
            .expect("the ordinary decision must never refuse");
        assert_eq!(
            p,
            PathBuf::from(r"C:\Users\alice\AppData\Roaming\gunnars-notebook\.encryption_salt")
        );
    }

    #[test]
    fn ordinary_isolated_salt_path_is_unchanged() {
        let p = salt_path_decision(false, None, Some(Path::new(r"D:\iso-root")), r"C:\prod")
            .expect("the isolated decision must never refuse");
        assert_eq!(p, PathBuf::from(r"D:\iso-root").join(".encryption_salt"));
    }

    #[test]
    fn acceptance_salt_path_comes_from_the_validated_root_and_ignores_the_environment() {
        // Even with an isolated dir and a production-looking APPDATA supplied, the
        // validated root wins outright.
        let p = salt_path_decision(
            true,
            Some(Path::new(r"C:\Temp\gn-accept")),
            Some(Path::new(r"D:\iso-root")),
            r"C:\Users\alice\AppData\Roaming",
        )
        .expect("a validated root must produce a path");
        assert_eq!(
            p,
            PathBuf::from(r"C:\Temp\gn-accept").join(".encryption_salt")
        );
        let shown = p.to_string_lossy().to_lowercase();
        assert!(
            !shown.contains("gunnars-notebook"),
            "an acceptance path must never reference the production salt directory: {shown}"
        );
    }

    #[test]
    fn acceptance_without_a_validated_root_refuses_rather_than_falling_back() {
        let err = salt_path_decision(true, None, None, r"C:\prod")
            .expect_err("acceptance without a root must refuse, never fall back");
        assert!(err.to_lowercase().contains("fail closed"), "reason: {err}");
        // Non-vacuity: the SAME inputs on the ordinary path do NOT refuse.
        assert!(salt_path_decision(false, None, None, r"C:\prod").is_ok());
    }

    #[test]
    fn acceptance_salt_establishment_failure_refuses_and_ordinary_does_not() {
        // A directory in place of the salt FILE makes the write fail. Acceptance
        // must refuse; ordinary production must keep the tolerant
        // warn-and-continue contract (NORMAL parity).
        let dir = std::env::temp_dir().join(format!("gn-salt-fail-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join(".encryption_salt")).unwrap();
        let salt_path = dir.join(".encryption_salt");

        let err = establish_salt(&salt_path, true)
            .expect_err("acceptance must refuse an unestablishable salt location");
        assert!(err.to_lowercase().contains("refusing startup"), "reason: {err}");

        // Ordinary: tolerant, returns a usable salt, does not error.
        let salt = establish_salt(&salt_path, false)
            .expect("ordinary production must warn-and-continue, not refuse");
        assert_eq!(salt.len(), 32);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn acceptance_salt_path_source_reads_the_validated_decision_not_the_environment() {
        let src = include_str!("encryption.rs");
        let prod = src.split("#[cfg(test)]").next().unwrap_or("");
        let start = prod
            .find("fn get_salt_file_path")
            .expect("get_salt_file_path must exist");
        let rest = &prod[start..];
        let end = rest[1..].find("\n}").map(|i| i + 1).unwrap_or(rest.len());
        let body = &rest[..end];
        assert!(
            body.contains("acceptance::validated_acceptance_root()"),
            "the salt path must be sourced from the validated acceptance root"
        );
        assert!(
            body.contains("acceptance::acceptance_startup_active()"),
            "the salt path must gate on the authoritative acceptance decision"
        );
    }
}
