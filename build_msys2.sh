#!/bin/bash
# Build script run through MSYS2
export MSYSTEM=MINGW64
export CHERE_INVOKING=1
export PATH="/c/Users/goe/msys64/mingw64/bin:/c/Users/goe/msys64/usr/bin:/c/Users/goe/nodejs:$PATH"
export LIBRARY_PATH="/c/Users/goe/msys64/mingw64/lib"
export CPATH="/c/Users/goe/msys64/mingw64/include"
export CARGO_BUILD_TARGET="x86_64-pc-windows-gnu"
export RUSTFLAGS="-C linker=gcc"
export TMP="/c/Users/goe/Build/GunnarsNotebook/tmp"
export TEMP="/c/Users/goe/Build/GunnarsNotebook/tmp"

cd /c/Users/goe/Build/GunnarsNotebook

# Create temp directory
mkdir -p tmp

# Copy WebView2Loader.dll first
mkdir -p src-tauri/target/x86_64-pc-windows-gnu/release
cp src-tauri/WebView2Loader.dll src-tauri/target/x86_64-pc-windows-gnu/release/

# Run the build
npm run build:tauri -- --target x86_64-pc-windows-gnu
