# Agent instructions archive — 2026-11-17

Historical record. **Not current instruction.** Current rules: the root `AGENTS.md` and the area files
in `.claude/rules/`. Current release state: `docs/APP_STATUS.md`.

Until 2026-11-17 the repository carried three hand-edited instruction files that were meant to mirror
each other but had drifted (each held sections the others lacked). They were archived here
byte-for-byte at commit `2d631ce801fcfefc21cb0d1997d3d87204cab09b`, then replaced by one canonical
`AGENTS.md`, two one-line import adapters (`CLAUDE.md`, `GEMINI.md`) and fifteen path-scoped area rule
files. Five independent verifiers then re-read every source range against the new files; their
findings were applied before the change was committed.

| Archived file | Former path | Bytes | SHA-256 |
|---|---|---:|---|
| `CLAUDE.archive.md` | `CLAUDE.md` | 619,058 | `072EFB98F36074647731AA30FE2CC36BE1408EB5D1150267C540242422CEBE0C` |
| `AGENTS.archive.md` | `AGENTS.md` | 608,507 | `DADF1EA7E6E00ED3B73568BDB2DFDABB71980906D33298074A481404FBE06987` |
| `GEMINI.archive.md` | `GEMINI.md` | 576,562 | `BF772F625CC24B39592E6B1ED40314FC12393591838AD55D42D419010C92DD85` |

The files are deliberately not named `CLAUDE.md` / `AGENTS.md` / `GEMINI.md`: agent tools auto-load
files with those names from subdirectories.

## How to use it

Every rule in the new files ends with an origin tag such as `(§ Writes must resolve positively)`.
Search the archive for that section title to read the incident, investigation and evidence behind the
rule. `AGENTS.archive.md` holds sections the other two lack (for example 3.79.30 high-impact approval,
3.79.33 corrective autonomy defaults, 3.79.34 JARVIS Phase B, 3.65.x provider sections), so search it
too.

## Corrections made during the move

- Foundation invariant 13 "No workers" was false since JARVIS Phase B shipped read-only workers; it now
  reads "One worker pool (JARVIS): read-only workers, parent-only writes".
- Facts that drifted (schema version, document sizes, tool counts, installed versions, an auto-push hook
  that no longer exists, the `dev:tauri:rust` script) were removed or corrected rather than carried over.
- Sections the text itself marked superseded (for example the v3.38.0 "defaults to live" section, the
  P1-02 PARTIAL status, the pre-N-01 lifecycle gap) were not carried into the rules.
