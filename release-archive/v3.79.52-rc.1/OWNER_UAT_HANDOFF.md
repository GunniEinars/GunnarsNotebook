# ONE ATLAS 3.79.52-rc.1 — owner UAT handoff

**Installed:** 2026-11-12. Previous production: 3.79.49-rc.1.
**Installer:** `Gunnars Notebook_3.79.52-rc.1_x64-setup.exe` (44,460,945 bytes,
SHA-256 `C8E6708B1BE9EA2F05A5B14F4B10C78CA1C29CBB16CC21DD60C2BD574360B499`).
**Backup:** `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.52-rc.1-20261112-192517`
(all checks true).
**Report:** `docs/acceptance-evidence/2026-11-12-one-atlas-3.79.52-rc.1-install/REPORT.md`.

## What to do

1. Open **Gunnars Notebook** from the normal desktop shortcut.
2. Open `G9 - Ölgerðin` and ask the live email → project question in that project's
   conversation. No approval happens automatically.
3. In **Project Intelligence**, review each newly generated proposal:
   - **Approve** applies exactly that change through the existing executor and reads
     it back;
   - **Defer** keeps it pending without applying it (restorable);
   - **Reject** closes it without applying it.
   Group Approve / Defer / Reject are available; group reject asks for confirmation.
4. Decisions apply only to the rows you choose. "Approve all" is not required and is
   not recommended for an unreviewed set.

## What was verified before handoff

- Installed version `3.79.52-rc.1`; packaged file worker present and hash-verified.
- DeepSeek Direct remains configured (`openrouter` / `deepseek` / `deepseek-flash`).
- Production database, Notebook files, conversations, 194-row communications ledger
  (including the 57 historical rows), credentials, salt and Work Products preserved
  byte-for-byte.
- Installed selective review **42/42** on disposable data: per-row approve/defer/reject,
  evidence display, apply only approved rows, read-back, isolation.
- Installed live email workflow **34/34** on a disposable copy with real DeepSeek
  Direct and read-only Outlook: 144/144 analysed, 47 proposals created, model-authored
  synthesis, 57 historical rows preserved, production byte-identical.
- No test proposal was imported and no project register was changed by this handoff.

## Limits

- The installer is unsigned; no disposable Windows environment was available for
  installer-isolation testing.
- The 3.79.52 proposal audit covers the audited 55-proposal set. The live set you
  generate is not individually audited; review it yourself.
- Live model output varies (46 vs 47 proposals across runs). The review controls
  and the executor are the safety boundary.
- Do not copy a disposable test database into production. The backup is the only
  recovery source.
