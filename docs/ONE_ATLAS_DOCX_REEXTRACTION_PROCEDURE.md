# ONE ATLAS — production DOCX re-extraction procedure (PREPARED, NOT EXECUTED)

Status: **prepared 2026-11-09. NOT run against production. Requires its own explicit owner
authorization.** The installed application remains `3.79.41-rc.1` and its database is untouched.

## Why this exists

The old DOCX extractor stored raw OOXML (`<w:tblPr>…`, rsid strings) as the document text for
about 20 of 21 inspected Word documents. The extractor is fixed (`extract_docx_text` →
`docx_lines`), and retrieval now repairs legacy markup for evidence and says
`legacyMarkupRepaired`. **Retrieval repair is not re-extraction**: the stored row is still polluted
and must be re-extracted separately. This procedure is that separate, idempotent repair.

## Preconditions (all mandatory)

1. **Explicit owner authorization** for production repair. Do not run it during an acceptance or
   development pass.
2. A **verified full backup** (the app's `export_backup`, or a byte copy taken with the app closed)
   and a **consistent copy of the database** for a dry run.
3. The app is **not writing** during the repair (close it, or run against a copy and restore under a
   controlled stop). SQLite WAL readers are safe; a concurrent ingest of the same document is not.
4. The known-good extractor is the one in this source tree (`extract_docx_text`/`docx_lines`), and
   the build under test is the one you intend to install.
5. The repair is **scoped to the project/document ids** approved by the owner. A portfolio-wide
   sweep requires a separate decision.

## Identify the affected rows (read-only)

```sql
-- Polluted rows: stored text contains tag-shaped OOXML.
SELECT d.id, d.knowledge_base_id, d.name, length(d.content) AS bytes,
       json_extract(d.metadata, '$.assetId') AS asset_id,
       substr(d.content, 1, 120) AS sample
FROM knowledge_base_documents d
WHERE d.content LIKE '%<w:%'
   OR d.content LIKE '%<w:t%'
   OR d.content LIKE '%<w:tbl%'
ORDER BY d.id;
```

For each row, resolve the app-owned source copy:

- `%APPDATA%/com.gunnar.notebook/source_assets/<assetId>/<sha>` (or the isolated data root's
  `source_assets/<assetId>/`), as recorded by the upload.
- If `assetId` is empty or the source copy is missing, the row **cannot** be re-extracted from the
  app's own storage. Mark it `needs_reupload` and report it. **Never guess a path** and never
  reconstruct a DOCX from polluted text.

## Dry run (required)

Run the procedure against a **copy** of the database and a **disposable** data root:

1. For every affected row above, run the current `extract_docx_text` on the resolved source file.
2. Compare:
   - the new text MUST NOT contain `<w:` / `<w:t`;
   - the new text MUST contain the document's real content (at least one non-trivial paragraph);
   - Icelandic characters round-trip (`á é í ó ú ý þ æ ö ð` in a fixture and in a real sample);
   - table rows and dates are present where the source has them.
3. Record a per-row before/after SHA-256 of `content`, the row id, the asset id, the source path and
   the result. A row whose new text is empty or still markup is **REFUSED**, not written.
4. Re-run the same dry run: a second pass must report **0 rows to repair** (idempotent).

## Apply (production, only after authorization)

Do it in ONE transaction per row, with a durable audit:

1. Re-read the row inside the write transaction. If `content` no longer matches the dry-run before
   hash, **abort that row** (somebody changed it) and report it.
2. `UPDATE knowledge_base_documents SET content = ? WHERE id = ? AND content = ?` (the before hash
   is the optimistic lock). Then:
   - replace that document's `document` asset text (the ingest worker's stored `asset_text`);
   - re-chunk and re-embed through the EXISTING ingest pipeline (do not create a second index);
   - verify the new text, the document row, at least one chunk and one embedding;
   - if any step fails, **roll back that document** and report; a partially repaired row is not
     success.
3. Record an audit row (document id, asset id, source path, before/after hashes, chunk count,
   embedding count, timestamp, operator).

## Verification (after the run)

```sql
-- No affected row may still hold markup.
SELECT COUNT(*) FROM knowledge_base_documents
WHERE content LIKE '%<w:%' OR content LIKE '%<w:t%' OR content LIKE '%<w:tbl%';
-- Expect 0 for the authorized scope.

-- Each repaired document has a chunk (or a documented keyword-only reason).
SELECT d.id, d.name, COUNT(c.id) AS chunks
FROM knowledge_base_documents d
LEFT JOIN chunks c ON c.asset_id = json_extract(d.metadata, '$.assetId')
WHERE d.id IN (<authorized ids>)
GROUP BY d.id;
```

Then a live retrieval check (READ ONLY): search a distinctive phrase from each repaired document
through `search_knowledge_base` and confirm the named document and a clean excerpt are returned, with
no `legacyMarkupRepaired` flag for the repaired row.

## Rollback

- Keep the verified backup and the per-row before hash. A row can be restored with
  `UPDATE … SET content = <before> WHERE id = ? AND content = <after>` if the repair is rejected.
- Re-ingest the restored text through the same pipeline; derived vectors are excluded from backups,
  so a rollback may require re-embedding.

## Explicitly out of scope

- Do not re-upload customer documents to a cloud provider.
- Do not change credentials, the installed build, or any non-DOCX document.
- Do not run this procedure as part of the 2026-11-09 acceptance increment. It is a separate,
  owner-authorized maintenance action.
