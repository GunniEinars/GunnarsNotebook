fn main() {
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

    tauri_build::build()
}
