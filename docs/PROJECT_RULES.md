# PROJECT RULES (historical)

> **Historical context, not instruction — superseded 2026-11-17.** The rules for every agent are in the
> root [`AGENTS.md`](../AGENTS.md), which states the precedence order. Its §1 carries this file's still-valid
> change discipline. Section 8 below is **wrong** for the current app: the local text model runs on
> llama-server :8080, not Ollama, and the renderer must never call AI endpoints with `fetch`/`axios`
> (all backend access goes through Tauri IPC).

This document originally defined rules governing how this project is designed, modified, and extended.

---

## 1. CORE PRINCIPLES

1. Favor clarity over cleverness.
2. Prefer explicit behavior over implicit assumptions.
3. Make the smallest correct change.
4. Do not trade long-term maintainability for short-term speed.

---

## 2. CHANGE DISCIPLINE

1. Do not refactor, rename, or reorganize code unless explicitly requested.
2. Do not introduce new abstractions, patterns, or dependencies without justification and approval.
3. Changes must be:
   - Minimal
   - Targeted
   - Easy to review
4. Preserve existing behavior unless a change is explicitly requested.

---

## 3. ARCHITECTURE INTEGRITY

1. Follow the existing architecture and folder structure.
2. Do not “improve” architecture opportunistically.
3. If architectural issues are identified:
   - Describe the issue clearly
   - Propose options
   - Do not implement without approval

---

## 4. CODE QUALITY STANDARDS

1. Code must be readable, explicit, and predictable.
2. Avoid over-abstraction and premature optimization.
3. Prefer clear naming over short naming.
4. Avoid hidden side effects.
5. No dead, commented-out, or speculative code.

---

## 5. AI-SPECIFIC CONSTRAINTS

1. Do not hallucinate files, APIs, or functionality.
2. Verify existence before referencing code or configuration.
3. If uncertainty exists, state it explicitly.
4. Do not repeat unchanged code unnecessarily.

---

## 6. DOCUMENTATION RULES

1. Documentation reflects reality, not intention.
2. Update documentation only when behavior or structure changes.
3. Rules belong in `PROJECT_RULES.md`.
4. Project facts belong in `PROJECT_CONTEXT.md`.

---

## 7. SAFETY & RELIABILITY

1. Fail loudly rather than silently.
2. Handle edge cases deliberately.
3. Data integrity and security take priority over convenience.

---

## 8. BUILD & ENVIRONMENT CONSTRAINTS

1. **Native Tauri Desktop Application**: The application runs as a native desktop app via Tauri. 
2. **No Electron**: Do not use Electron-specific APIs.
3. **Local AI Management**: The application communicates with a local Ollama instance. Models are managed via the Ollama CLI, not by the application itself.
4. **Localhost HTTP Only**: All AI interactions must happen via standard `fetch` or `axios` calls to `localhost:11434` (Ollama).
5. **No C++ Compilation**: Do not introduce dependencies that require a local C++ compiler for runtime (standard Rust/Tauri build tools are fine).
6. **Node.js Path**: Node.js is located at `C:\Users\goe\nodejs`. Use this path for all environment operations.
7. **GNU Toolchain**: Use `x86_64-pc-windows-gnu` for Windows builds.

---

## 9. OVERRIDES

These rules may only be overridden if explicitly stated using the phrase:

> "Override project rules"
