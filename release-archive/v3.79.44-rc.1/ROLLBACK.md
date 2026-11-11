# Rollback — 3.79.44-rc.1

No rollback has been performed. Installed production is still **3.79.42-rc.1**.

## If the owner later installs 3.79.44-rc.1 and needs to roll back

1. Close ONE ATLAS.
2. Keep the verified pre-install backup:
   `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.42-rc.1-20261110-191246`.
3. Reinstall the existing `3.79.42-rc.1` installer from
   `release-archive/v3.79.42-rc.1/` (or the owner's preserved copy).
4. The schema is **45** in both versions; 3.79.44-rc.1 adds **no migration**, so the database is
   compatible with a 3.79.42-rc.1 rollback. Application data is not downgraded by the file
   toolset; generated files remain ordinary Notebook documents and Work Products.
5. Launch 3.79.42-rc.1 and verify projects and documents. If the database is ever in doubt,
   restore from the verified backup with the application's restore path, not by copying a live
   database over a running instance.

## What this release changes in storage

- No schema migration.
- Generated files are written through the existing `library/<kbId>/` path and existing
  `knowledge_base_documents` / artifact revision rows. A 3.79.42-rc.1 install can read them as
  ordinary documents; it simply cannot regenerate or edit them with the new file tools.
