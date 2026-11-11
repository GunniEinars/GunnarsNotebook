# PyInstaller specification for the ONE ATLAS professional file worker.
#
# Produces a self-contained onedir bundle:
#   src-tauri/resources/file-tools/file-tools.exe
#   src-tauri/resources/file-tools/_internal/...
#
# The app resolves that executable first; Python is only a development fallback.
# The worker is a bounded stdin/stdout JSON tool, never a shell.

from PyInstaller.utils.hooks import collect_all, collect_submodules

datas = []
binaries = []
hiddenimports = []

for package in [
    "fitz",
    "PIL",
    "docx",
    "openpyxl",
    "pptx",
    "lxml",
    "win32com",
    "pythoncom",
    "pywintypes",
    "pydantic",
]:
    try:
        package_datas, package_binaries, package_hidden = collect_all(package)
        datas += package_datas
        binaries += package_binaries
        hiddenimports += package_hidden
    except Exception:
        pass

try:
    hiddenimports += collect_submodules("win32com")
except Exception:
    pass

a = Analysis(
    ["file_tools.py"],
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["tkinter", "matplotlib", "numpy", "scipy", "pandas"],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="file-tools",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="file-tools",
)
