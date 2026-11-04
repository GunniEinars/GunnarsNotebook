fn main() {
    // Checkpoint 2b-3B0-N1 — development-only acceptance release exclusion.
    //
    // The `acceptance` capability must never be compiled into a release profile.
    // Rust's `cfg(debug_assertions)` is NOT a sufficient sole guard: a custom
    // release profile can enable debug assertions, which would defeat the
    // `compile_error!` defence in `src/acceptance.rs`. This build-time check
    // uses Cargo's own PROFILE contract, which `debug-assertions` cannot
    // override. PROFILE is verified empirically for this repository:
    //   * `cargo build` / `cargo check` / `cargo test` → PROFILE=debug
    //     (cargo test uses the dev profile here; the name "test" is also
    //      accepted defensively if a named test profile is ever introduced);
    //   * `cargo build --release` / `cargo check --release` → PROFILE=release;
    //   * any `--profile <name>` → PROFILE=<name>.
    // Only the approved development/test profile names are permitted.
    if std::env::var_os("CARGO_FEATURE_ACCEPTANCE").is_some() {
        let profile = std::env::var("PROFILE").unwrap_or_default();
        let approved = profile == "debug" || profile == "test";
        if !approved {
            let shown = if profile.is_empty() { "<unknown>" } else { profile.as_str() };
            eprintln!(
                "error: checkpoint 2b-3B0-N1: the `acceptance` Cargo feature is \
                 development-only and must not be built in the `{}` profile. \
                 Acceptance targets may be built only with the dev/test profile \
                 (`cargo build` / `cargo test`, or an explicit `--profile debug`).",
                shown
            );
            std::process::exit(1);
        }
    }

    // Ensure windres is findable on the MSYS2/MinGW64 toolchain.
    // tauri-winres spawns windres as a subprocess and requires it in PATH.
    // When building through dev.ps1, PATH is already set. When building
    // directly (cargo check/build), we inject it here at build-script time.
    #[cfg(target_env = "gnu")]
    {
        let mingw_bin = r"C:\Users\goe\msys64\mingw64\bin";
        if std::path::Path::new(mingw_bin).exists() {
            // Prepend to PATH so windres is found
            let current_path = std::env::var("PATH").unwrap_or_default();
            let new_path = format!("{};{}", mingw_bin, current_path);
            std::env::set_var("PATH", &new_path);
        }
    }

    // The application icon is embedded as a Windows resource by
    // `tauri_build::build()`. Cargo does not watch it unless the build script
    // says so, and without this a replaced `icon.ico` produced a binary that
    // still carried the previous logo. Branding changes must reach the EXE.
    println!("cargo:rerun-if-changed=icons");
    println!("cargo:rerun-if-changed=icons/icon.ico");
    println!("cargo:rerun-if-changed=icons/source");

    tauri_build::build()
}
