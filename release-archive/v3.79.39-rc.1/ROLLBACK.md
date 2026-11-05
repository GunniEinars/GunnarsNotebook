# Rollback — 3.79.39-rc.1 back to 3.79.38-rc.1

Verified backup: C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.39-rc.1-20261105-172824

1. Close Gunnars Notebook (the app has a single-instance guard).
2. Restore the previous installation:
   robocopy "<backup>\install\Gunnars Notebook" "C:\Users\goe\AppData\Local\Gunnars Notebook" /E /COPY:DAT
   (or run "<backup>\installers\Gunnars Notebook_3.79.38-rc.1_x64-setup.exe" /S)
3. Restore production data:
   robocopy "<backup>\appdata\com.gunnar.notebook" "C:\Users\goe\AppData\Roaming\com.gunnar.notebook" /E /COPY:DAT
4. Restore the Start Menu launcher:
   copy "<backup>\shortcuts\Gunnars Notebook.lnk" "C:\Users\goe\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Gunnars Notebook.lnk"
5. Optionally restore the WebView2 profile:
   robocopy "<backup>\localappdata\com.gunnar.notebook" "C:\Users\goe\AppData\Local\com.gunnar.notebook" /E /COPY:DAT
6. Launch and verify: exe VersionInfo = 3.79.38-rc.1, SQLite schema 44, integrity ok,
   provider ai_provider=openrouter / cloud_provider=deepseek / deepseek_model=deepseek-flash.

The backup database hash before upgrade:
BE432DF4DD69F8509B9323AB74A10CC55FFEDF16501DAC0A03235B33B3A0A05F
