#![allow(unused_imports)]
use super::*;
use crate::database;
use chrono::{Datelike, Timelike};
use rusqlite::types::Null;
use rusqlite::params;
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use tauri::{command, Manager};
use uuid::Uuid;
use std::collections::VecDeque;

// ============================================================================
// KNOWLEDGE BASE COMMANDS
// ============================================================================

// ── Managed Notebook source assets (3.79.0) ─────────────────────────────────
//
// `assets.path` used to be the USER'S ORIGINAL file. If that file moved, the
// Notebook document and its vision caption survived while the actual pixels did
// not — no basis for professional visual evidence. Uploaded Notebook IMAGE
// sources therefore get an app-owned, immutable canonical copy here:
//
//   {app_data_dir}/source_assets/{assetId}/{sha256}.{ext}
//
// Deliberately NOT `library/`: that folder is the generated/publication library
// (`knowledgebase_list_library_files` lists it as documents), and a source image
// must never be confused with, or filed as, a publication. The original user
// path stays descriptive metadata only. The filename carries the content hash,
// so a conflicting hash is a different file — a resolution never rewrites one.
//
// `BACKUP_FILE_DIRS` in `backup.rs` carries this directory beside the JSON, so
// the bytes survive backup/restore exactly like `photos/` and `library/`.

pub const SOURCE_ASSETS_DIR: &str = "source_assets";

/// The app-owned root for canonical source bytes. Pure path math so the resolver
/// core and its tests can share it without an `AppHandle`.
pub fn source_assets_root(app_data: &std::path::Path) -> std::path::PathBuf {
    app_data.join(SOURCE_ASSETS_DIR)
}

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

/// A file extension safe to join onto a path: lowercase alphanumerics only.
fn sanitize_extension(ext: &str) -> String {
    let cleaned: String = ext
        .trim()
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect();
    if cleaned.is_empty() {
        "bin".to_string()
    } else {
        cleaned
    }
}

/// One asset id, one directory.
///
/// The app mints asset ids as UUIDs, but the id that reaches this function can
/// also come out of a restored database row — and a path separator, `..` or a
/// drive prefix in it would make `root.join(id)` escape app-owned storage. The
/// guard is lexical and total: an id that is not a single plain folder name is
/// refused, and a refused id can never be written to or read from.
fn managed_asset_dir(root: &std::path::Path, asset_id: &str) -> Result<std::path::PathBuf, String> {
    let id = asset_id.trim();
    if id.is_empty() {
        return Err("A managed source copy needs its asset id.".to_string());
    }
    let single_component = id != "."
        && id != ".."
        && !id.contains(['/', '\\', ':'])
        && !id.contains('\0');
    if !single_component {
        return Err(format!(
            "The asset id {:?} is not a single safe folder name, so no managed copy is written or read.",
            asset_id
        ));
    }
    Ok(root.join(id))
}

/// The canonical managed copy for an asset under THIS root, if one exists — the
/// file whose stem is the stored hash (the upload chose its extension).
///
/// `assets.path` records where the bytes were when the row was written, which
/// is the wrong absolute path after a restore onto a different machine or app
/// data root — and it can be stale for a legacy asset whose managed copy a
/// previous resolution already made. The bytes are still the asset's own: the
/// directory is keyed by the asset id from the row, and the caller re-hashes the
/// file against the stored SHA-256 before anything is served, so a filename is
/// never accepted as proof.
fn find_managed_copy(
    root: &std::path::Path,
    asset_id: &str,
    stored_sha: &str,
) -> Option<std::path::PathBuf> {
    if stored_sha.trim().is_empty() {
        return None;
    }
    let dir = managed_asset_dir(root, asset_id).ok()?;
    let entries = std::fs::read_dir(&dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
        if stem.eq_ignore_ascii_case(stored_sha.trim()) {
            return Some(path);
        }
    }
    None
}

/// Write the immutable managed copy for one uploaded source.
///
/// Written to a `.part` file and renamed, so an interrupted upload can never
/// leave a truncated file at a name that claims a hash. If the destination
/// already exists it is by definition the same asset+hash from an earlier
/// upload; it is kept as-is (immutable).
pub fn write_managed_source_copy(
    root: &std::path::Path,
    asset_id: &str,
    sha256: &str,
    extension: &str,
    bytes: &[u8],
) -> Result<std::path::PathBuf, String> {
    let dir = managed_asset_dir(root, asset_id)?;
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create the source storage folder: {}", e))?;
    let path = dir.join(format!("{}.{}", sha256, sanitize_extension(extension)));
    if path.exists() {
        return Ok(path);
    }
    let tmp = dir.join(format!(".{}.part", sha256));
    std::fs::write(&tmp, bytes)
        .map_err(|e| format!("Failed to write the managed source copy: {}", e))?;
    // Rename is atomic on the same volume; on failure the .part file is removed
    // so the next attempt is not confused by a half-written temp.
    if let Err(e) = std::fs::rename(&tmp, &path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("Failed to finalise the managed source copy: {}", e));
    }
    Ok(path)
}

#[command]
pub fn knowledgebase_create(data: serde_json::Value) -> Result<KnowledgeBase, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = Uuid::new_v4().to_string();

    let kb = KnowledgeBase {
        id: id.clone(),
        name: data
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("Untitled Library")
            .to_string(),
        description: data
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        document_count: 0,
        created_at: now,
        updated_at: now,
    };

    database::execute(
        "INSERT INTO knowledge_bases (id, name, description, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        &[&kb.id, &kb.name, &kb.description, &kb.created_at, &kb.updated_at]
    ).map_err(|e| e.to_string())?;

    Ok(kb)
}

#[command]
pub fn knowledgebase_list() -> Result<Vec<KnowledgeBase>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn.prepare("SELECT kb.*, COUNT(kbd.id) as doc_count FROM knowledge_bases kb LEFT JOIN knowledge_base_documents kbd ON kb.id = kbd.knowledge_base_id GROUP BY kb.id ORDER BY kb.updated_at DESC")
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            Ok(KnowledgeBase {
                id: row.get(0)?,
                name: row.get(1)?,
                description: row.get(2)?,
                created_at: row.get(3)?,
                updated_at: row.get(4)?,
                document_count: row.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

#[command]
pub fn knowledgebase_list_documents(id: String) -> Result<Vec<KnowledgeBaseDocument>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn.prepare("SELECT * FROM knowledge_base_documents WHERE knowledge_base_id = ?1 ORDER BY created_at DESC")
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([&id], |row| {
            Ok(KnowledgeBaseDocument {
                id: row.get(0)?,
                knowledge_base_id: row.get(1)?,
                name: row.get(2)?,
                content: row.get(3)?,
                doc_type: row.get(4)?,
                metadata: row
                    .get::<_, Option<String>>(5)
                    .ok()
                    .flatten()
                    .and_then(|raw| serde_json::from_str(&raw).ok()),
                created_at: row.get(6)?,
                updated_at: row.get(7)?,
            })
        })
        .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

#[command]
pub fn knowledgebase_add_document(
    data: serde_json::Value,
) -> Result<KnowledgeBaseDocument, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let id = Uuid::new_v4().to_string();

    let kb_id = data
        .get("knowledgeBaseId")
        .or(data.get("knowledge_base_id"))
        .and_then(|v| v.as_str())
        .ok_or("Missing knowledgeBaseId")?;

    let doc = KnowledgeBaseDocument {
        id: id.clone(),
        knowledge_base_id: kb_id.to_string(),
        name: data
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("Untitled")
            .to_string(),
        content: data
            .get("content")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        doc_type: data
            .get("type")
            .and_then(|v| v.as_str())
            .unwrap_or("text")
            .to_string(),
        metadata: data.get("metadata").cloned(),
        created_at: now,
        updated_at: now,
    };

    database::execute(
        "INSERT INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        &[&doc.id, &doc.knowledge_base_id, &doc.name, &doc.content, &doc.doc_type, &serde_json::to_string(&doc.metadata).unwrap(), &doc.created_at, &doc.updated_at]
    ).map_err(|e| e.to_string())?;

    Ok(doc)
}

/// The DOCUMENT → SOURCE link and the generated-file link.
///
/// `knowledgebase_update_document` replaces `metadata` wholesale (the Stage-5
/// writer exists because of it). If a caller omits these keys, the only
/// provenance a later delete has is severed and the asset/chunks/bytes become
/// unreachable orphans. Preserve exactly these two when the incoming blob does
/// not set them; every other key keeps its existing update semantics.
const PRESERVED_DOCUMENT_PROVENANCE_KEYS: [&str; 2] = ["assetId", "libraryPath"];

#[command]
pub fn knowledgebase_update_document(id: String, data: serde_json::Value) -> Result<bool, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let content = data
        .get("content")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let mut merged = match data.get("metadata") {
        Some(serde_json::Value::Object(map)) => map.clone(),
        Some(serde_json::Value::Null) | None => serde_json::Map::new(),
        Some(_) => return Err("metadata must be a JSON object".to_string()),
    };
    let existing: Option<String> = database::query(
        "SELECT metadata FROM knowledge_base_documents WHERE id = ?1",
        &[&id],
        |r| r.get::<_, Option<String>>(0),
    )
    .map_err(|e| e.to_string())?
    .into_iter()
    .next()
    .flatten();
    if let Some(existing) = existing {
        if let Ok(serde_json::Value::Object(existing_map)) =
            serde_json::from_str::<serde_json::Value>(&existing)
        {
            for key in PRESERVED_DOCUMENT_PROVENANCE_KEYS {
                if !merged.contains_key(key) {
                    if let Some(value) = existing_map.get(key) {
                        if !value.is_null() {
                            merged.insert(key.to_string(), value.clone());
                        }
                    }
                }
            }
        }
    }
    let metadata_str =
        serde_json::to_string(&serde_json::Value::Object(merged)).unwrap_or_else(|_| "{}".to_string());
    let name_opt = data
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    if let Some(name) = name_opt {
        database::execute(
            "UPDATE knowledge_base_documents SET name = ?1, content = ?2, metadata = ?3, updated_at = ?4 WHERE id = ?5",
            &[&name, &content, &metadata_str, &now, &id]
        ).map_err(|e| e.to_string())?;
    } else {
        database::execute(
            "UPDATE knowledge_base_documents SET content = ?1, metadata = ?2, updated_at = ?3 WHERE id = ?4",
            &[&content, &metadata_str, &now, &id]
        ).map_err(|e| e.to_string())?;
    }

    Ok(true)
}

// Helper function to create ingest job (safe to call outside transaction)
fn create_ingest_job(asset_id: &str, asset_type: &str) -> Result<String, String> {
    use crate::ingest_worker::JobType;
    let job_type = match asset_type {
        "pdf" => JobType::PdfPreprocess,
        "image" => JobType::ImagePreprocess,
        _ => JobType::PdfPreprocess,
    };

    let job_id = uuid::Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp_millis();

    let job_type_str = match job_type {
        JobType::PdfPreprocess => "PDF_PREPROCESS",
        JobType::ImagePreprocess => "IMAGE_PREPROCESS",
        JobType::LiveImageAnalysis => "LIVE_IMAGE_ANALYSIS",
    };

    database::execute(
        r#"INSERT INTO ingest_jobs 
           (id, asset_id, job_type, status, progress, retry_count, created_at, updated_at)
           VALUES (?1, ?2, ?3, 'queued', 0, 0, ?4, ?4)"#,
        &[&job_id.as_str(), &asset_id, &job_type_str, &now],
    )
    .map_err(|e| format!("Failed to create job: {}", e))?;

    Ok(job_id)
}

/// Formats whose extracted text can be chunked by the EXISTING ingest
/// pipeline (same `chunk_text`, `chunks`, `chunk_embeddings` and
/// `chunk_questions` as PDF/image ingestion).
///
/// This is the one list. `knowledgebase_upload_file` uses it to decide whether a
/// text source gets an asset row + ingest job, and `ingest_worker` uses the same
/// predicate to route the job to the text processor instead of the PDF/OCR
/// branch. Adding a format here is the only edit needed; it is deliberately not
/// duplicated in a second catalogue.
pub const TEXT_INDEXABLE_EXTENSIONS: &[&str] = &[
    // Markdown / plain text
    "md", "markdown", "txt", "text", "log",
    // Office text formats with native extraction
    "docx", "xlsx",
    // Structured text the app already reads directly
    "json", "csv", "xml", "html", "htm", "svg",
    "css", "js", "ts", "jsx", "tsx", "py", "rs", "go", "java", "c", "cpp",
    "h", "sql", "yaml", "yml", "toml",
];

pub fn is_text_indexable_extension(extension: &str) -> bool {
    TEXT_INDEXABLE_EXTENSIONS
        .iter()
        .any(|candidate| candidate.eq_ignore_ascii_case(extension))
}

/// The `assets.type` used for text-indexed sources.
///
/// Schema v45 adds `document` to the assets CHECK. A text source is stored in
/// the SAME asset pipeline as a PDF (one `chunks`/`chunk_embeddings`/
/// `chunk_questions` store, cascade deletion, backup/restore), so it needs an
/// asset identity; the asset carries the real file name/mime and the document
/// row carries the real format. `ingest_worker` routes a `document` asset to
/// the text processor, never to the PDF parser.
pub const TEXT_ASSET_STORAGE_TYPE: &str = "document";

/// Extract plain text from a DOCX file (Office Open XML = ZIP + XML).
/// Module-level so ingest_worker can reuse it for DOCX ingestion.
pub fn extract_docx_text(path: &std::path::Path) -> Result<String, String> {
    use std::io::Read;

    let file = std::fs::File::open(path).map_err(|e| format!("Cannot open DOCX: {}", e))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|_| "Not a valid DOCX file (cannot open ZIP)".to_string())?;

    let mut xml = String::new();
    archive
        .by_name("word/document.xml")
        .map_err(|_| "No word/document.xml found — may not be a valid DOCX".to_string())?
        .read_to_string(&mut xml)
        .map_err(|e| format!("Failed to read document.xml: {}", e))?;

    // ONE DOCX walker for the whole application. This used to scan for
    // `"<w:t"`, which also matches `<w:tblPr>`, `<w:tblStyle>`, `<w:tcPr>` and
    // `<w:rPr>`; on a table-bearing document it swallowed raw OOXML between the
    // tag and the next real `</w:t>` and stored it as the document's text. The
    // attachment extractor already had the correct walker (`docx_lines`), which
    // knows a table row is one line, that `<w:tab/>` is whitespace and that only
    // a REAL `<w:t>` run is text. Reuse it rather than keeping two parsers.
    let result = super::attachment::docx_plain_text(&xml);

    let trimmed = result.trim().to_string();
    if trimmed.is_empty() {
        Err("DOCX contains no readable text".to_string())
    } else {
        Ok(trimmed)
    }
}

/// Module-level so it can be reused by extract_file_content_base64 and the upload command.
///
/// Reads EVERY sheet, in workbook order, under its real name.
///
/// The previous version opened `xl/worksheets/sheet1.xml` and nothing else, so a
/// multi-sheet workbook silently contributed one sheet and the rest vanished
/// without a word. On the real Menningarhúsið files that is most of the content:
/// the Verklýsinga- og verðskrá has four sheets (Stofnkostnaður, Safnblað,
/// Verðskrá, SAk Tillaga) and only the first was indexed, and the Rafkerfi
/// kostnaðaráætlun carries its per-building split on a second sheet ("Deilt á
/// hús") that was dropped entirely. A user who searched the notebook for a rate
/// that sits on sheet 2 got nothing back and no indication why.
///
/// It also emits the sheet NAME as a heading. Without it a retrieved chunk reads
/// as a bare table with no clue whether it is a summary or a price book, which
/// is exactly the grounding an answer needs to be checkable.
pub fn extract_xlsx_text(path: &std::path::Path) -> Result<String, String> {
    use std::io::Read;

    /// Hard cap so one 3,448-row workbook cannot dominate a notebook's index.
    /// Cut on a CHARACTER boundary — every one of á é í ó ú ý þ æ ö ð is two
    /// bytes in UTF-8 and a byte slice here panics on Icelandic content.
    const MAX_CHARS: usize = 200_000;

    let file = std::fs::File::open(path).map_err(|e| format!("Cannot open XLSX: {}", e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|_| "Not a valid XLSX file".to_string())?;

    // ── Shared strings ───────────────────────────────────────────────────────
    let mut shared: Vec<String> = Vec::new();
    if let Ok(mut ss) = archive.by_name("xl/sharedStrings.xml") {
        let mut xml = String::new();
        ss.read_to_string(&mut xml).ok();
        // Each <si> is ONE string; rich text splits it across several <t> runs,
        // so the runs are joined rather than pushed as separate entries — which
        // would shift every later index and mislabel every cell after it.
        for si in xml.split("<si>").skip(1) {
            let end = si.find("</si>").unwrap_or(si.len());
            let body = &si[..end];
            let mut s = String::new();
            let mut pos = 0;
            while let Some(rel) = body[pos..].find("<t") {
                let t_start = pos + rel;
                let Some(gt) = body[t_start..].find('>') else { break };
                let cs = t_start + gt + 1;
                let Some(te) = body[cs..].find("</t>") else { break };
                s.push_str(&body[cs..cs + te]);
                pos = cs + te + 4;
            }
            shared.push(decode_xml_entities(&s));
        }
    }

    // ── Sheet order and names, from the workbook and its rels ────────────────
    let mut sheets: Vec<(String, String)> = Vec::new(); // (name, zip path)
    let mut rels: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    if let Ok(mut r) = archive.by_name("xl/_rels/workbook.xml.rels") {
        let mut xml = String::new();
        r.read_to_string(&mut xml).ok();
        for rel in xml.split("<Relationship").skip(1) {
            let id = attr(rel, "Id");
            let target = attr(rel, "Target");
            if let (Some(id), Some(target)) = (id, target) {
                rels.insert(id, target);
            }
        }
    }
    if let Ok(mut wb) = archive.by_name("xl/workbook.xml") {
        let mut xml = String::new();
        wb.read_to_string(&mut xml).ok();
        for sh in xml.split("<sheet ").skip(1) {
            let head = &sh[..sh.find('>').unwrap_or(sh.len())];
            let name = attr(head, "name").unwrap_or_else(|| "Sheet".to_string());
            // The r:id attribute is namespaced; match on the suffix.
            let rid = attr(head, "r:id").or_else(|| attr(head, "id"));
            let target = rid.and_then(|id| rels.get(&id).cloned());
            let zip_path = match target {
                Some(t) if t.starts_with("/xl/") => t.trim_start_matches('/').to_string(),
                Some(t) if t.starts_with("xl/") => t,
                Some(t) => format!("xl/{}", t),
                None => continue,
            };
            sheets.push((decode_xml_entities(&name), zip_path));
        }
    }
    // A workbook whose rels we could not read still has its sheets on disk.
    if sheets.is_empty() {
        for i in 1..=32 {
            let p = format!("xl/worksheets/sheet{}.xml", i);
            if archive.by_name(&p).is_ok() {
                sheets.push((format!("Sheet{}", i), p));
            }
        }
    }

    // ── Each sheet as a markdown table ───────────────────────────────────────
    let mut out = String::new();
    let mut any_rows = false;
    let mut truncated = false;

    for (name, zip_path) in &sheets {
        let mut xml = String::new();
        match archive.by_name(zip_path) {
            Ok(mut s) => {
                if s.read_to_string(&mut xml).is_err() {
                    continue;
                }
            }
            Err(_) => continue,
        }

        let rows = parse_sheet_rows(&xml, &shared);
        if rows.is_empty() {
            continue;
        }
        any_rows = true;

        let num_cols = rows.iter().map(|r| r.len()).max().unwrap_or(1).max(1);
        out.push_str(&format!("\n## {}\n\n", name));

        fn cell(r: &[String], i: usize) -> &str {
            r.get(i).map(|s| s.as_str()).unwrap_or("")
        }
        out.push_str("| ");
        for i in 0..num_cols {
            if i > 0 {
                out.push_str(" | ");
            }
            out.push_str(cell(&rows[0], i));
        }
        out.push_str(" |\n|");
        for _ in 0..num_cols {
            out.push_str(" --- |");
        }
        out.push('\n');

        for row in rows.iter().skip(1) {
            out.push_str("| ");
            for i in 0..num_cols {
                if i > 0 {
                    out.push_str(" | ");
                }
                out.push_str(cell(row, i));
            }
            out.push_str(" |\n");
            if out.chars().count() > MAX_CHARS {
                truncated = true;
                break;
            }
        }
        if truncated {
            break;
        }
    }

    if truncated {
        out = crate::text::truncate_chars(&out, MAX_CHARS).to_string();
        out.push_str(
            "\n\n[Spreadsheet truncated — it is larger than the notebook indexes in one document. \
             Split it by sheet, or export the sheet you need as CSV.]\n",
        );
    }

    if !any_rows {
        // Falling back to the shared-string pool is better than nothing: the
        // labels are still searchable even when the cell grid could not be read.
        if shared.is_empty() {
            return Err("No text content found in XLSX".to_string());
        }
        return Ok(shared.join("\t"));
    }

    Ok(out.trim().to_string())
}

/// Value of `name="..."` in an XML fragment.
fn attr(fragment: &str, name: &str) -> Option<String> {
    let needle = format!("{}=\"", name);
    let start = fragment.find(&needle)? + needle.len();
    let end = fragment[start..].find('"')?;
    Some(fragment[start..start + end].to_string())
}

/// The five XML predefined entities. Without this an ampersand in a Verkís
/// project name reaches the index as `&amp;`.
pub(crate) fn decode_xml_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        // Last, or an escaped entity is decoded twice.
        .replace("&amp;", "&")
}

/// Rows of one worksheet, cells placed at their real column index.
fn parse_sheet_rows(xml: &str, shared: &[String]) -> Vec<Vec<String>> {
    let Some(sd_start) = xml.find("<sheetData>") else {
        return Vec::new();
    };
    let sd_end = xml.find("</sheetData>").unwrap_or(xml.len());
    if sd_end <= sd_start {
        return Vec::new();
    }
    let sheet_data = &xml[sd_start..sd_end];

    let mut rows: Vec<Vec<String>> = Vec::new();
    for row_xml in sheet_data.split("<row ").skip(1) {
        let row_end = row_xml.find("</row>").unwrap_or(row_xml.len());
        let row_xml = &row_xml[..row_end];

        let mut cells: Vec<(usize, String)> = Vec::new();
        for cell_xml in row_xml.split("<c ").skip(1) {
            let c_end = cell_xml.find("</c>").unwrap_or(cell_xml.len());
            let cell_xml = &cell_xml[..c_end];

            let col_index = attr(cell_xml, "r")
                .map(|r| {
                    let letters: String = r.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
                    let mut col = 0usize;
                    for ch in letters.chars() {
                        col = col * 26 + (ch.to_ascii_uppercase() as usize - 'A' as usize + 1);
                    }
                    col.saturating_sub(1)
                })
                .unwrap_or(cells.len());

            let cell_type = attr(cell_xml, "t").unwrap_or_default();

            // `<is><t>` inline strings are as common as shared ones in files
            // written by non-Excel tools; reading only `<v>` dropped them.
            let value = if cell_type == "inlineStr" {
                cell_xml
                    .find("<is>")
                    .and_then(|i| cell_xml[i..].find("<t"))
                    .and_then(|_| {
                        let s = cell_xml.find("<t")?;
                        let gt = cell_xml[s..].find('>')? + s + 1;
                        let e = cell_xml[gt..].find("</t>")? + gt;
                        Some(cell_xml[gt..e].to_string())
                    })
                    .unwrap_or_default()
            } else if let Some(v) = cell_xml.find("<v>") {
                let s = v + 3;
                match cell_xml[s..].find("</v>") {
                    Some(e) => {
                        let raw = &cell_xml[s..s + e];
                        if cell_type == "s" {
                            raw.parse::<usize>()
                                .ok()
                                .and_then(|i| shared.get(i).cloned())
                                .unwrap_or_else(|| raw.to_string())
                        } else {
                            raw.to_string()
                        }
                    }
                    None => String::new(),
                }
            } else {
                String::new()
            };

            let value = decode_xml_entities(&value);
            if !value.is_empty() {
                cells.push((col_index, value));
            }
        }

        if !cells.is_empty() {
            let width = cells.iter().map(|(c, _)| *c + 1).max().unwrap_or(0);
            let mut row = vec![String::new(); width];
            for (col, val) in cells {
                if col < width {
                    row[col] = val;
                }
            }
            rows.push(row);
        }
    }
    rows
}

#[command]
pub async fn knowledgebase_upload_file(
    app: tauri::AppHandle,
    data: serde_json::Value,
) -> Result<KnowledgeBaseDocument, String> {
    use lopdf::Document;
    use std::path::Path;

    // Helper function to extract text from PDF using lopdf
    fn extract_pdf_text(path: &Path) -> Result<String, String> {
        let doc = Document::load(path).map_err(|e| format!("Failed to load PDF: {}", e))?;
        let mut text = String::new();

        for page_num in 1..=doc.get_pages().len() as u32 {
            if let Ok(page_text) = doc.extract_text(&[page_num]) {
                text.push_str(&format!("[Page {}]\n", page_num));
                text.push_str(&page_text);
                text.push_str("\n\n");
            }
        }

        if text.trim().is_empty() {
            return Err("PDF appears to be empty or contains no extractable text".to_string());
        }

        Ok(text)
    }

    // Helper: extract plain text from a DOCX file (Office Open XML = ZIP + XML)
    /// Delegates to module-level extract_docx_text for reuse by ingest_worker.
    fn extract_docx_text_local(path: &Path) -> Result<String, String> {
        extract_docx_text(path)
    }

    #[allow(dead_code)]
    fn _extract_xlsx_text_local(path: &Path) -> Result<String, String> {
        use std::io::Read;

        let file = std::fs::File::open(path).map_err(|e| format!("Cannot open XLSX: {}", e))?;
        let mut archive =
            zip::ZipArchive::new(file).map_err(|_| "Not a valid XLSX file".to_string())?;

        // Extract shared strings (text cell values are stored here by index)
        let mut shared: Vec<String> = Vec::new();
        if let Ok(mut ss) = archive.by_name("xl/sharedStrings.xml") {
            let mut xml = String::new();
            ss.read_to_string(&mut xml).ok();
            let mut pos = 0;
            while let Some(rel) = xml[pos..].find("<t") {
                let t_start = pos + rel;
                if let Some(gt) = xml[t_start..].find('>') {
                    let cs = t_start + gt + 1;
                    if let Some(te) = xml[cs..].find("</t>") {
                        let val = &xml[cs..cs + te];
                        shared.push(val.to_string());
                        pos = cs + te + 4;
                    } else {
                        break;
                    }
                } else {
                    break;
                }
            }
        }

        // Parse sheet1.xml to build structured rows
        let mut rows: Vec<Vec<String>> = Vec::new();
        let mut max_col = 0usize;

        if let Ok(mut sheet) = archive.by_name("xl/worksheets/sheet1.xml") {
            let mut xml = String::new();
            sheet.read_to_string(&mut xml).ok();

            // Find <sheetData> block
            if let Some(sd_start) = xml.find("<sheetData>") {
                let sd_end = xml.find("</sheetData>").unwrap_or(xml.len());
                let sheet_data = &xml[sd_start..sd_end];

                // Parse each <row>
                let mut row_pos = 0;
                while let Some(rel) = sheet_data[row_pos..].find("<row ") {
                    let row_start = row_pos + rel;
                    let row_end = sheet_data[row_start..].find("</row>")
                        .map(|r| row_start + r + 6)
                        .unwrap_or(sheet_data.len());
                    let row_xml = &sheet_data[row_start..row_end];

                    let mut cells: Vec<(usize, String)> = Vec::new(); // (col_index, value)

                    // Parse each <c> cell in this row
                    let mut cell_pos = 0;
                    while let Some(crel) = row_xml[cell_pos..].find("<c ") {
                        let c_start = cell_pos + crel;
                        let c_end = row_xml[c_start..].find("</c>")
                            .map(|r| c_start + r + 5)
                            .unwrap_or(row_xml.len());
                        let cell_xml = &row_xml[c_start..c_end];

                        // Extract cell reference (e.g., "A1", "B2") to determine column
                        let col_index = if let Some(r_start) = cell_xml.find("r=\"") {
                            let r_val_start = r_start + 3;
                            if let Some(r_val_end) = cell_xml[r_val_start..].find('"') {
                                let ref_str = &cell_xml[r_val_start..r_val_start + r_val_end];
                                // Parse column letters (A=0, B=1, ..., Z=25, AA=26, etc.)
                                let col_str: String = ref_str.chars().take_while(|c| c.is_alphabetic()).collect();
                                let mut col = 0usize;
                                for ch in col_str.chars() {
                                    col = col * 26 + (ch as usize - 'A' as usize + 1);
                                }
                                col - 1 // 0-indexed
                            } else {
                                cells.len()
                            }
                        } else {
                            cells.len()
                        };

                        // Determine cell type: 's' = shared string index, 'n' or absent = inline value
                        let cell_type = if let Some(t_start) = cell_xml.find("t=\"") {
                            let t_val_start = t_start + 3;
                            if let Some(t_val_end) = cell_xml[t_val_start..].find('"') {
                                &cell_xml[t_val_start..t_val_start + t_val_end]
                            } else {
                                ""
                            }
                        } else {
                            ""
                        };

                        // Extract value from <v> tag
                        let value = if let Some(v_start) = cell_xml.find("<v>") {
                            let v_content_start = v_start + 3;
                            if let Some(v_end) = cell_xml[v_content_start..].find("</v>") {
                                let v_str = &cell_xml[v_content_start..v_content_start + v_end];
                                if cell_type == "s" {
                                    // Shared string index
                                    if let Ok(idx) = v_str.parse::<usize>() {
                                        shared.get(idx).cloned().unwrap_or_else(|| v_str.to_string())
                                    } else {
                                        v_str.to_string()
                                    }
                                } else {
                                    v_str.to_string()
                                }
                            } else {
                                String::new()
                            }
                        } else {
                            String::new()
                        };

                        if !value.is_empty() {
                            cells.push((col_index, value));
                            if col_index + 1 > max_col {
                                max_col = col_index + 1;
                            }
                        }

                        cell_pos = c_end;
                    }

                    if !cells.is_empty() {
                        // Build a row with proper column positions
                        let mut row = vec![String::new(); max_col];
                        for (col, val) in cells {
                            if col < max_col {
                                row[col] = val;
                            }
                        }
                        rows.push(row);
                    }

                    row_pos = row_end;
                }
            }
        }

        if rows.is_empty() && shared.is_empty() {
            return Err("No text content found in XLSX".to_string());
        }

        // Format as markdown table
        if !rows.is_empty() {
            let num_cols = max_col.max(1);
            let mut result = String::new();

            // Header row
            result.push_str("| ");
            for i in 0..num_cols {
                if i > 0 { result.push_str(" | "); }
                // Use first row as header if it has values
                result.push_str(rows.get(0).and_then(|r| r.get(i)).map(|s| s.as_str()).unwrap_or(""));
            }
            result.push_str(" |\n");

            // Separator
            result.push_str("|");
            for _ in 0..num_cols {
                result.push_str(" --- |");
            }
            result.push('\n');

            // Data rows
            for row in rows.iter().skip(1) {
                result.push_str("| ");
                for i in 0..num_cols {
                    if i > 0 { result.push_str(" | "); }
                    result.push_str(row.get(i).map(|s| s.as_str()).unwrap_or(""));
                }
                result.push_str(" |\n");
            }

            Ok(result)
        } else {
            // Fallback: just join shared strings with tabs
            Ok(shared.join("\t"))
        }
    }

    let kb_id = data
        .get("knowledgeBaseId")
        .or(data.get("knowledge_base_id"))
        .and_then(|v| v.as_str())
        .ok_or("Missing knowledgeBaseId")?;
    let file_path_str = data
        .get("filePath")
        .or(data.get("path"))
        .and_then(|v| v.as_str())
        .ok_or("Missing filePath")?;
    let file_path = Path::new(file_path_str);

    if !file_path.exists() {
        return Err(format!("File does not exist: {}", file_path_str));
    }

    let file_name = file_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Unknown File")
        .to_string();
    let extension = file_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let file_size = std::fs::metadata(file_path).map(|m| m.len()).unwrap_or(0);

    // Reject files larger than 200MB to prevent database bloat
    const MAX_FILE_SIZE: u64 = 200 * 1024 * 1024;
    if file_size > MAX_FILE_SIZE {
        return Err(format!(
            "File too large ({:.1} MB). Maximum allowed size is 200 MB.",
            file_size as f64 / (1024.0 * 1024.0)
        ));
    }

    // Categorize file type and determine processing needs
    let (doc_type, needs_ocr, _needs_text_extraction) = match extension.as_str() {
        // Text files - can be read directly
        "md" | "markdown" => ("markdown", false, false),
        "txt" | "text" => ("text", false, false),
        "json" => ("json", false, false),
        "csv" => ("csv", false, false),
        "xml" => ("xml", false, false),
        "html" | "htm" => ("html", false, false),
        "css" => ("css", false, false),
        "js" | "ts" | "jsx" | "tsx" => ("code", false, false),
        "py" | "rs" | "go" | "java" | "c" | "cpp" | "h" => ("code", false, false),
        "sql" => ("code", false, false),
        "yaml" | "yml" => ("yaml", false, false),
        "toml" => ("toml", false, false),
        "log" => ("log", false, false),

        // Documents - need text extraction or OCR
        "pdf" => ("pdf", true, true),
        "doc" => ("word", true, true),
        "docx" => ("word", true, true),
        "odt" => ("opendocument", true, true),
        "rtf" => ("rtf", true, true),

        // Spreadsheets
        "xls" => ("excel", true, true),
        "xlsx" => ("excel", true, true),
        "ods" => ("opendocument-spreadsheet", true, true),

        // Presentations
        "ppt" => ("powerpoint", true, true),
        "pptx" => ("powerpoint", true, true),
        "odp" => ("opendocument-presentation", true, true),

        // Images - need OCR
        "png" => ("image", true, false),
        "jpg" | "jpeg" => ("image", true, false),
        "gif" => ("image", true, false),
        "bmp" => ("image", true, false),
        "tiff" | "tif" => ("image", true, false),
        "webp" => ("image", true, false),
        "svg" => ("svg", false, false), // SVG is text-based

        // Drawings and diagrams
        "dwg" => ("autocad", true, true),
        "dxf" => ("autocad", true, true),
        "vsd" | "vsdx" => ("visio", true, true),

        // Archives
        "zip" => ("archive", false, true),
        "rar" => ("archive", false, true),
        "7z" => ("archive", false, true),
        "tar" => ("archive", false, true),
        "gz" => ("archive", false, true),

        // Audio/Video (metadata only)
        "mp3" | "wav" | "ogg" | "flac" => ("audio", false, true),
        "mp4" | "avi" | "mkv" | "mov" => ("video", false, true),

        // Other
        _ => ("binary", true, true),
    };

    // Read file content — attempt real text extraction per format.
    //
    // `text_extraction_ok` is deliberately narrow: it is true ONLY when a
    // text-extractable format produced real content. A DOCX/XLSX failure stores
    // a bracketed placeholder and must stay keyword-only; indexing a
    // placeholder would put a fabricated sentence into the semantic index.
    let mut text_extraction_ok = false;
    let content = if extension == "pdf" {
        // Use lopdf for PDF text extraction
        match extract_pdf_text(file_path) {
            Ok(text) => text,
            Err(e) => {
                println!(
                    "[KnowledgeBase] PDF text extraction failed (likely scanned/image PDF): {}",
                    e
                );
                format!(
                    "[This PDF appears to be image-based or encrypted and could not be read as text. \
                    For best results, use a text-based PDF or export the content as plain text first. \
                    File: {}]",
                    file_name
                )
            }
        }
    } else if extension == "docx" || extension == "doc" {
        // Extract text from Word documents (Office Open XML)
        match extract_docx_text_local(file_path) {
            Ok(text) => {
                text_extraction_ok = true;
                text
            }
            Err(e) => {
                println!("[KnowledgeBase] DOCX extraction failed: {}", e);
                format!(
                    "[Word document '{}' could not be read ({}). \
                    For best results, copy the content and paste as plain text, or save as PDF first.]",
                    file_name, e
                )
            }
        }
    } else if extension == "xlsx" || extension == "xls" {
        // Extract text strings from Excel spreadsheets
        match extract_xlsx_text(file_path) {
            Ok(text) => {
                text_extraction_ok = true;
                text
            }
            Err(e) => {
                println!("[KnowledgeBase] XLSX extraction failed: {}", e);
                format!(
                    "[Excel spreadsheet '{}' could not be read as text ({}). \
                    For best results, export as CSV: File → Save As → CSV.]",
                    file_name, e
                )
            }
        }
    } else if !needs_ocr {
        // Plain text files — read directly
        match std::fs::read_to_string(file_path) {
            Ok(text) => {
                text_extraction_ok = true;
                text
            }
            Err(_) => {
                let bytes =
                    std::fs::read(file_path).map_err(|e| format!("Failed to read file: {}", e))?;
                base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &bytes)
            }
        }
    } else {
        // Images and other binary files needing OCR — store placeholder
        format!(
            "[Image uploaded: '{}'. Text extraction will be processed automatically during ingestion. \
            If the image contains text, it will become searchable once processing completes.]",
            file_name
        )
    };

    let now = chrono::Utc::now().timestamp_millis();
    let id = Uuid::new_v4().to_string();

    // Create an asset record for the new ingestion pipeline
    let asset_id = Uuid::new_v4().to_string();
    let asset_type = match extension.as_str() {
        "pdf" => "pdf",
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "tiff" | "tif" => "image",
        _ => "document",
    };

    // Text-extractable formats now enter the SAME asset/chunk/embedding
    // pipeline as PDFs, from the text already extracted above. The guard is
    // strict: a failed DOCX/XLSX extraction stored a placeholder and must stay
    // keyword-only rather than index a fabricated sentence.
    let text_indexable = text_extraction_ok
        && is_text_indexable_extension(&extension)
        && content.trim().len() >= 20;
    let stored_asset_type = if text_indexable {
        TEXT_ASSET_STORAGE_TYPE
    } else {
        asset_type
    };

    // Read the file ONCE: the SHA-256 below and — for images — the managed
    // canonical copy both come from these same bytes.
    let file_bytes: Option<Vec<u8>> = std::fs::read(&file_path).ok();

    // Compute SHA-256 hash from actual file content for deduplication
    let sha256 = match &file_bytes {
        Some(bytes) => sha256_hex(bytes),
        None => {
            // Fallback: hash file path + size if file is unreadable
            // (e.g., file deleted between selection and upload)
            use sha2::Digest;
            let mut hasher = sha2::Sha256::new();
            hasher.update(file_path_str.as_bytes());
            hasher.update(file_size.to_le_bytes());
            format!("{:x}", hasher.finalize())
        }
    };

    // 3.79.0 — a Notebook IMAGE source must survive its original file: the
    // canonical bytes are copied into app-owned storage, and `assets.path` is
    // the managed copy. An image we cannot read cannot be verified or stored,
    // so the upload refuses instead of registering a lookup into a file we do
    // not control. Non-image sources keep their existing path behaviour.
    let asset_path = if asset_type == "image" {
        let bytes = file_bytes.as_deref().ok_or_else(|| {
            format!(
                "The image file could not be read ({}), so no durable copy could be stored. \
                 Nothing was uploaded — check the file and try again.",
                file_path_str
            )
        })?;
        let app_data = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("Failed to resolve app data dir: {}", e))
            .map(|d| crate::paths::resolve_data_dir(&d))?;
        let managed =
            write_managed_source_copy(&source_assets_root(&app_data), &asset_id, &sha256, &extension, bytes)?;
        managed.to_string_lossy().to_string()
    } else {
        file_path_str.to_string()
    };

    // Wrap asset + document inserts in a transaction
    // NOTE: We skip creating ingest_job here to avoid deadlock (create_job tries to acquire db lock)
    let doc = database::with_transaction(|conn| -> Result<KnowledgeBaseDocument, String> {
        // Verify knowledge base exists (prevent FOREIGN KEY error)
        let kb_exists: bool = conn
            .query_row(
                "SELECT 1 FROM knowledge_bases WHERE id = ?1",
                rusqlite::params![kb_id],
                |_| Ok(true),
            )
            .unwrap_or(false);
        if !kb_exists {
            return Err(format!(
                "Knowledge base '{}' does not exist. Please create it first.",
                kb_id
            ));
        }

        // An asset row is the identity the chunk/embedding pipeline is keyed on.
        // PDF/image keep their existing classes; an indexable text source is a
        // `document` asset (schema v45) whose real format lives in the document
        // row's type + metadata.extension. A text format we could not extract
        // gets NO asset and stays keyword-only.
        if asset_type == "pdf" || asset_type == "image" || text_indexable {
            conn.execute(
                r#"INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at)
                   VALUES (?1, NULL, ?2, ?3, ?4, ?5, ?6, ?7, 'upload', 'pending', ?8, ?8)"#,
                rusqlite::params![&asset_id, &stored_asset_type.to_string(), &file_name, &asset_path, &format!("application/{}", extension), &sha256, &(file_size as i64), now]
            ).map_err(|e| format!("Failed to create asset: {}", e))?;
        }

        // STAGE 5 (blocker B3) — the modality this upload actually produced.
        // A native extraction (PDF/DOCX/XLSX/text) is `native_text`; an
        // image/other-binary placeholder carries NO modality, so the raw image
        // identity stays `direct_visual_record` until the vision worker stamps
        // `visual_observation`. The reader fails closed on its absence, so an
        // unstamped document is never silently treated as native text.
        let native_extraction = !(needs_ocr
            && !matches!(extension.as_str(), "pdf" | "doc" | "docx" | "xlsx" | "xls"));

        let mut doc = KnowledgeBaseDocument {
            id: id.clone(),
            knowledge_base_id: kb_id.to_string(),
            name: file_name.clone(),
            content: content.clone(),
            doc_type: doc_type.to_string(),
            metadata: Some(serde_json::json!({
                "originalPath": file_path_str,
                "extension": extension,
                "size": file_size,
                "needsOcr": needs_ocr && (extension == "png" || extension == "jpg" || extension == "jpeg" || extension == "gif" || extension == "webp" || extension == "bmp"),
                "needsTextExtraction": false,
                "uploadedAt": now,
                "processingStatus": "completed",
                "assetId": asset_id.clone()
            })),
            created_at: now,
            updated_at: now,
        };

        if native_extraction {
            if let Some(meta) = doc.metadata.as_mut() {
                meta["modality"] = serde_json::json!("native_text");
            }
        }

        conn.execute(
            "INSERT INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            rusqlite::params![&doc.id, &doc.knowledge_base_id, &doc.name, &doc.content, &doc.doc_type, &serde_json::to_string(&doc.metadata).unwrap(), &doc.created_at, &doc.updated_at]
        ).map_err(|e| format!("Failed to insert document: {}", e))?;

        Ok(doc)
    })?;

    // Try to create ingest job AFTER transaction commits (to avoid deadlock).
    // PDFs/images need OCR/vision; an indexable text source is already extracted
    // but still needs the SAME background chunk + embedding pass, so it queues
    // too. A text format that could not be extracted stays keyword-only.
    if asset_type != "pdf" && asset_type != "image" && !text_indexable {
        println!(
            "[KnowledgeBase] No semantic index for '{}' ({}): extraction not available or not text-extractable; keyword search only",
            file_name, extension
        );
        return Ok(doc);
    }
    match create_ingest_job(&asset_id, stored_asset_type) {
        Ok(job_id) => {
            println!("[KnowledgeBase] Created ingest job: {}", job_id);
        }
        Err(e) => {
            println!(
                "[KnowledgeBase] Warning: Failed to create ingest job: {}",
                e
            );
        }
    }

    println!(
        "[KnowledgeBase] Uploaded document: {} (type: {}, size: {} bytes, asset: {})",
        doc.name, doc.doc_type, file_size, asset_id
    );

    Ok(doc)
}

// ── Source-document purge (deletion integrity) ─────────────────────────────
//
// A Notebook document owns more than its `knowledge_base_documents` row. The
// upload pipeline also creates an `assets` row (pdf/image) whose children are
// the extracted text, vision analysis, chunks, chunk + question embeddings,
// synthetic questions, ingest jobs and doc-notes; the renderer index keeps
// embeddings in `document_embeddings` keyed by the DOCUMENT id; the ref-tree
// cache is keyed by the document id; and generated documents have a library
// file. Deleting only the document row left all of that behind: unreachable
// from the KB-scoped retrieval routes (they enumerate documents) but still on
// disk, still listable by the image inventory, and still regenerable by a job
// that was queued before the delete.
//
// This is the ONE purge. It runs in one transaction (so a crash cannot leave
// half the derived rows), then removes app-owned files — never an external
// original the user still owns. `assets` is only removed when no OTHER
// document references it, which is the shared-source rule.

/// What a single-document purge actually removed. `removed == 0` means the
/// document was already gone and must never be reported as a deletion.
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DocumentPurgeReport {
    pub removed: usize,
    pub assets_removed: usize,
    pub embeddings_removed: usize,
    pub cached_trees_removed: usize,
    pub files_removed: usize,
    /// Safe, relative labels + OS error. A non-empty list means the source is
    /// no longer retrievable but an app-owned file could not be unlinked.
    pub file_cleanup_errors: Vec<String>,
}

/// What a whole-Notebook purge removed. `removed` counts the Notebook rows.
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeBasePurgeReport {
    pub removed: usize,
    pub documents_removed: usize,
    pub assets_removed: usize,
    pub embeddings_removed: usize,
    pub cached_trees_removed: usize,
    pub files_removed: usize,
    pub file_cleanup_errors: Vec<String>,
}

#[derive(Debug, Default)]
struct PurgeTotals {
    documents: usize,
    assets: usize,
    embeddings: usize,
    trees: usize,
}

impl PurgeTotals {
    fn absorb(&mut self, other: PurgeTotals) {
        self.documents += other.documents;
        self.assets += other.assets;
        self.embeddings += other.embeddings;
        self.trees += other.trees;
    }
}

#[derive(Debug)]
struct PendingFile {
    path: std::path::PathBuf,
    label: String,
    /// The app-owned root this file was proven to live under. Re-checked
    /// immediately before the unlink, so a directory swapped for a junction
    /// between staging and cleanup cannot redirect the removal.
    root: std::path::PathBuf,
    /// The managed `source_assets/<assetId>/` folder, removed only if empty.
    prune_dir: Option<std::path::PathBuf>,
}

#[derive(Debug, Default)]
struct PurgePlan {
    totals: PurgeTotals,
    files: Vec<PendingFile>,
    /// Non-file cleanup that could not be evaluated or completed. Never silent.
    cleanup_errors: Vec<String>,
}

/// Canonical containment: the file must really live under the app-owned root.
///
/// A lexical `parent() == dir` check is not enough on Windows: a directory
/// junction or symlink planted at `source_assets/<assetId>/` or
/// `library/<kbId>/` would make `remove_file` target a file outside our storage.
/// `canonicalize` resolves the link, and the canonical path must still start
/// with the canonical root. A missing path is not ours to delete.
fn file_is_inside_root(file: &std::path::Path, root: &std::path::Path) -> bool {
    match (std::fs::canonicalize(file), std::fs::canonicalize(root)) {
        (Ok(canonical_file), Ok(canonical_root)) => canonical_file.starts_with(&canonical_root),
        _ => false,
    }
}

/// The app-owned managed copy of a source, if one exists.
///
/// External originals (a PDF the user keeps elsewhere) are NEVER returned: the
/// recorded path must sit directly inside `source_assets/<assetId>/`, or a
/// managed copy must be found by its stored hash. A path outside that root is
/// not ours to delete.
fn managed_source_file_to_remove(
    app_data: &std::path::Path,
    asset_id: &str,
    recorded_path: &str,
    stored_sha: &str,
) -> Option<std::path::PathBuf> {
    let root = source_assets_root(app_data);
    let dir = managed_asset_dir(&root, asset_id).ok()?;
    let recorded = std::path::PathBuf::from(recorded_path);
    if recorded.parent() == Some(dir.as_path())
        && recorded.is_file()
        && file_is_inside_root(&recorded, &root)
    {
        return Some(recorded);
    }
    // A legacy external path that a previous resolution migrated, or a stale
    // absolute path after a restore onto another machine. The hash is the
    // identity, never the filename.
    find_managed_copy(&root, asset_id, stored_sha)
        .filter(|candidate| file_is_inside_root(candidate, &root))
}

/// A generated document's library file, but only when this Notebook/lib path
/// proves it is ours and no formal publication or other document still owns it.
///
/// `artifact_publications.library_path` records a document that is kept as an
/// independently owned publication; deleting the Notebook source must not
/// destroy it. A recorded path that does not match the current app-data root
/// (for example after a restore elsewhere) is retained rather than guessed at.
/// A failed ownership read is a REFUSAL, never "not shared".
fn library_file_to_remove(
    conn: &rusqlite::Connection,
    app_data: &std::path::Path,
    knowledge_base_id: &str,
    recorded_path: &str,
    doc_id: &str,
) -> Result<Option<(std::path::PathBuf, std::path::PathBuf)>, String> {
    let library_root = crate::paths::resolve_data_dir(app_data).join("library");
    let dir = library_root.join(sanitize_library_file_name(knowledge_base_id));
    let path = std::path::PathBuf::from(recorded_path);
    if path.parent() != Some(dir.as_path()) || path.file_name().is_none() || !path.is_file() {
        return Ok(None);
    }
    if !file_is_inside_root(&path, &library_root) {
        return Ok(None);
    }
    let published: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM artifact_publications WHERE library_path = ?1",
            rusqlite::params![recorded_path],
            |r| r.get(0),
        )
        .map_err(|e| format!("Failed to check the published-file reference: {}", e))?;
    if published > 0 {
        return Ok(None);
    }
    // A generated file is also shared when another document row records the
    // same path (two documents with one title overwrite the same file). The
    // surviving document keeps it; the last one to be deleted removes it.
    let shared: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM knowledge_base_documents \
             WHERE id <> ?1 AND json_extract(metadata, '$.libraryPath') = ?2",
            rusqlite::params![doc_id, recorded_path],
            |r| r.get(0),
        )
        .map_err(|e| format!("Failed to check the shared-file reference: {}", e))?;
    if shared > 0 {
        return Ok(None);
    }
    Ok(Some((path, library_root)))
}

fn purge_one_document_in(
    conn: &rusqlite::Connection,
    app_data: &std::path::Path,
    doc_id: &str,
) -> Result<PurgePlan, String> {
    use rusqlite::OptionalExtension;

    let row: Option<(String, Option<String>)> = conn
        .query_row(
            "SELECT knowledge_base_id, metadata FROM knowledge_base_documents WHERE id = ?1",
            rusqlite::params![doc_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| format!("Failed to read the document before deleting it: {}", e))?;
    let Some((knowledge_base_id, metadata_json)) = row else {
        return Ok(PurgePlan::default());
    };

    let mut plan = PurgePlan::default();

    // A NULL metadata column is a document with no source links, not an error.
    // Unparseable metadata is different: the document still goes, but its asset
    // and generated file cannot be identified, and that must be reported rather
    // than silently leaving them behind.
    let metadata: serde_json::Value = match metadata_json {
        None => serde_json::Value::Null,
        Some(raw) => match serde_json::from_str(&raw) {
            Ok(value) => value,
            Err(e) => {
                plan.cleanup_errors.push(format!(
                    "document {} metadata could not be parsed, so its source asset and \
                     generated file could not be identified: {}",
                    doc_id, e
                ));
                serde_json::Value::Null
            }
        },
    };
    let asset_id = metadata
        .get("assetId")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let library_path = metadata
        .get("libraryPath")
        .and_then(|v| v.as_str())
        .map(str::to_string);


    // The renderer's document index is keyed by the DOCUMENT id, not the asset.
    plan.totals.embeddings += conn
        .execute(
            "DELETE FROM document_embeddings WHERE source = ?1",
            rusqlite::params![doc_id],
        )
        .map_err(|e| format!("Failed to delete the document index: {}", e))?;

    // Derived structure cache, keyed by document id and NOT covered by a FK.
    plan.totals.trees += conn
        .execute(
            "DELETE FROM ref_trees WHERE doc_id = ?1",
            rusqlite::params![doc_id],
        )
        .map_err(|e| format!("Failed to delete the document structure cache: {}", e))?;

    if let Some(asset_id) = asset_id {
        // A shared asset (two documents pointing at one source) must survive:
        // only the document that is being deleted loses its derived index.
        let shared: i64 = match conn.query_row(
            "SELECT COUNT(*) FROM knowledge_base_documents \
             WHERE id <> ?1 AND json_extract(metadata, '$.assetId') = ?2",
            rusqlite::params![doc_id, &asset_id],
            |r| r.get(0),
        ) {
            Ok(n) => n,
            Err(e) => {
                // A shared-source read that cannot be evaluated is NOT "not
                // shared": keep the asset (and its bytes) and report it. The
                // document row still goes, so the source is not retrievable.
                plan.cleanup_errors.push(format!(
                    "shared-source check failed for asset {}: {}",
                    asset_id, e
                ));
                -1
            }
        };

        if shared == 0 {
            let asset: Option<(String, String)> = conn
                .query_row(
                    "SELECT path, sha256 FROM assets WHERE id = ?1",
                    rusqlite::params![&asset_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| format!("Failed to read the source asset: {}", e))?;
            if let Some((path, sha256)) = asset {
                if let Some(file) = managed_source_file_to_remove(app_data, &asset_id, &path, &sha256)
                {
                    let prune_dir = file.parent().map(|p| p.to_path_buf());
                    plan.files.push(PendingFile {
                        label: format!("stored source {}", asset_id),
                        path: file,
                        root: source_assets_root(app_data),
                        prune_dir,
                    });
                }
            }
            // Cascades: asset_text, asset_vision, asset_vision_revisions,
            // chunks → chunk_embeddings / chunk_questions → question_embeddings,
            // ingest_jobs, doc_notes.
            plan.totals.assets += conn
                .execute("DELETE FROM assets WHERE id = ?1", rusqlite::params![&asset_id])
                .map_err(|e| format!("Failed to delete the source asset: {}", e))?;
        }
    }

    if let Some(library_path) = library_path {
        match library_file_to_remove(conn, app_data, &knowledge_base_id, &library_path, doc_id) {
            Ok(Some((file, root))) => plan.files.push(PendingFile {
                label: format!("generated document {}", doc_id),
                path: file,
                root,
                prune_dir: None,
            }),
            Ok(None) => {}
            Err(e) => {
                // Keep a possibly shared/published file rather than guess.
                plan.cleanup_errors.push(format!(
                    "library-file check failed for document {}: {}",
                    doc_id, e
                ));
            }
        }
    }

    plan.totals.documents += conn
        .execute(
            "DELETE FROM knowledge_base_documents WHERE id = ?1",
            rusqlite::params![doc_id],
        )
        .map_err(|e| format!("Failed to delete the document: {}", e))?;

    Ok(plan)
}

/// Remove staged files AFTER the database commit. The database is authoritative:
/// a file that cannot be unlinked is reported, but it can never make the
/// document retrievable again because every derived index row is already gone.
fn apply_pending_files(files: Vec<PendingFile>) -> (usize, Vec<String>) {
    let mut removed = 0usize;
    let mut errors = Vec::new();
    for file in files {
        // Already gone is the desired state, not a failure.
        if !file.path.exists() {
            continue;
        }
        // Re-prove containment IMMEDIATELY before the unlink. The check at
        // staging time and this call are two instants; a directory replaced by
        // a junction in between must not redirect the removal outside the
        // app-owned root. A miss is a REFUSAL (the file is kept and reported).
        if !file_is_inside_root(&file.path, &file.root) {
            errors.push(format!(
                "{}: refused, the file no longer resolves inside the app-owned root",
                file.label
            ));
            continue;
        }
        match std::fs::remove_file(&file.path) {
            Ok(()) => {
                removed += 1;
                if let Some(dir) = file.prune_dir {
                    // Only removes an EMPTY directory; a shared/extra file keeps it.
                    if file_is_inside_root(&dir, &file.root) {
                        let _ = std::fs::remove_dir(&dir);
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                // Already gone — the desired state, not a failure.
            }
            Err(e) => errors.push(format!("{}: {}", file.label, e)),
        }
    }
    (removed, errors)
}

/// The reusable body of a whole-Notebook purge. Kept outside the command so the
/// test calls the SAME loop the app calls, not a re-implementation.
fn purge_knowledge_base_in(
    conn: &rusqlite::Connection,
    app_data: &std::path::Path,
    knowledge_base_id: &str,
) -> Result<(PurgePlan, usize), String> {
    let doc_ids = {
        let mut stmt = conn
            .prepare("SELECT id FROM knowledge_base_documents WHERE knowledge_base_id = ?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(rusqlite::params![knowledge_base_id], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };

    let mut plan = PurgePlan::default();
    for doc_id in doc_ids {
        let child = purge_one_document_in(conn, app_data, &doc_id)?;
        plan.totals.absorb(child.totals);
        plan.files.extend(child.files);
        plan.cleanup_errors.extend(child.cleanup_errors);
    }

    let removed = conn
        .execute(
            "DELETE FROM knowledge_bases WHERE id = ?1",
            rusqlite::params![knowledge_base_id],
        )
        .map_err(|e| format!("Failed to delete the Notebook: {}", e))?;
    Ok((plan, removed))
}

#[command]
pub fn knowledgebase_delete(
    app: tauri::AppHandle,
    id: String,
) -> Result<KnowledgeBasePurgeReport, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))
        .map(|d| crate::paths::resolve_data_dir(&d))?;

    let (plan, removed) =
        database::with_transaction(|conn| purge_knowledge_base_in(conn, &app_data, &id))?;

    let (files_removed, mut file_cleanup_errors) = apply_pending_files(plan.files);
    file_cleanup_errors.extend(plan.cleanup_errors);

    Ok(KnowledgeBasePurgeReport {
        removed,
        documents_removed: plan.totals.documents,
        assets_removed: plan.totals.assets,
        embeddings_removed: plan.totals.embeddings,
        cached_trees_removed: plan.totals.trees,
        files_removed,
        file_cleanup_errors,
    })
}

#[command]
pub fn knowledgebase_update(id: String, data: serde_json::Value) -> Result<bool, String> {
    let name = data
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let description = data
        .get("description")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    if name.is_none() && description.is_none() {
        return Err("No fields to update. Provide 'name' and/or 'description'.".to_string());
    }

    let now = chrono::Utc::now().timestamp_millis();

    if let Some(n) = name {
        database::execute(
            "UPDATE knowledge_bases SET name = ?1, updated_at = ?2 WHERE id = ?3",
            &[&n, &now, &id],
        )
        .map_err(|e| e.to_string())?;
    }
    if let Some(d) = description {
        database::execute(
            "UPDATE knowledge_bases SET description = ?1, updated_at = ?2 WHERE id = ?3",
            &[&d, &now, &id],
        )
        .map_err(|e| e.to_string())?;
    }

    Ok(true)
}

#[command]
pub fn knowledgebase_delete_document(
    app: tauri::AppHandle,
    id: String,
) -> Result<DocumentPurgeReport, String> {
    // The document row is only ONE of the source's owned records. See the
    // "Source-document purge" block above: this removes the asset and every
    // cascading derived row in ONE transaction, then the app-owned files. A
    // zero `removed` means the document was already gone and is not a success.
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))
        .map(|d| crate::paths::resolve_data_dir(&d))?;

    let plan = database::with_transaction(|conn| purge_one_document_in(conn, &app_data, &id))?;
    let (files_removed, mut file_cleanup_errors) = apply_pending_files(plan.files);
    file_cleanup_errors.extend(plan.cleanup_errors);

    Ok(DocumentPurgeReport {
        removed: plan.totals.documents,
        assets_removed: plan.totals.assets,
        embeddings_removed: plan.totals.embeddings,
        cached_trees_removed: plan.totals.trees,
        files_removed,
        file_cleanup_errors,
    })
}

/// The user-facing description of HOW a result set was found.
///
/// Extracted so the one rule that matters is testable without a live Ollama: a
/// keyword fallback is NEVER announced as semantic search. A restored backup
/// deliberately excludes the derived vectors, so this is the normal state after
/// a recovery and the claim must match what actually ran.
fn retrieval_info(
    used_semantic: bool,
    used_chunk_keyword: bool,
    empty: bool,
    mixed_legacy: bool,
) -> &'static str {
    if mixed_legacy {
        if used_semantic {
            "Matches found using semantic chunk search plus keyword search over text documents (these sources have no semantic index)."
        } else {
            "Matches found using keyword search over indexed document chunks plus keyword search over text documents (the text sources have no semantic index)."
        }
    } else if used_semantic {
        "Matches found using semantic chunk search (asset pipeline)"
    } else if empty {
        "No matches found."
    } else if used_chunk_keyword {
        "Matches found using keyword search over indexed document chunks. The semantic index is not available for these sources (re-process the documents to rebuild it)."
    } else {
        "Matches found using legacy keyword search. Process documents for better results."
    }
}

/// A window of the document AROUND the first matching keyword.
///
/// The legacy branch used to return the first 200 characters of the document.
/// On a real brief or specification the word that matched is almost never in
/// that opening paragraph, so the model was handed a passage that did not
/// contain the answer while the hit still counted as evidence. The caller has
/// already scored this document because a keyword matched; show where it
/// matched, bounded and character-safe (Icelandic text is two bytes per letter).
fn keyword_excerpt(content: &str, keywords: &[String], window_chars: usize) -> String {
    let lower = content.to_lowercase();
    let hit = keywords.iter().filter_map(|k| lower.find(k)).min();
    let Some(hit) = hit else {
        return crate::text::truncate_ellipsis(content, window_chars);
    };
    // `find` returns a byte offset in `lower`. When lowercasing changed the
    // byte length (a few non-Icelandic scripts), that offset is not a position
    // in `content`; fall back to the opening text rather than slicing wrongly.
    if lower.len() != content.len() {
        return crate::text::truncate_ellipsis(content, window_chars);
    }
    let half = window_chars / 2;
    let mut start = hit.saturating_sub(half);
    while start > 0 && !content.is_char_boundary(start) {
        start -= 1;
    }
    let mut end = (hit + half).min(content.len());
    while end < content.len() && !content.is_char_boundary(end) {
        end += 1;
    }
    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    out.push_str(&content[start..end]);
    if end < content.len() {
        out.push('…');
    }
    out
}

/// Strip markup tags from legacy document text before keyword scoring or
/// excerpting.
///
/// Documents imported before the DOCX extractor was fixed (`<w:t` matched
/// `<w:tblPr>`, `<w:tcPr>`, `<w:rPr>`) still hold raw OOXML in
/// `knowledge_base_documents.content`. Two live consequences on G9: a query for
/// "Hönnunarfundur 006" scored old table-heavy `.docx` files because their rsid
/// attributes contain "006", and the excerpt shown to Atlas was markup instead
/// of the passage. Re-extraction repairs future uploads; this keeps the existing
/// rows usable and honest now.
///
/// Deliberately conservative: only `<` followed by `/` or an ASCII letter starts
/// a tag, so ordinary prose (`a < b`) is untouched. Text inside a tag is
/// discarded and the tag boundary becomes a space.
pub(crate) fn retrieval_text(content: &str) -> String {
    retrieval_text_with_flag(content).0
}

/// The legacy-markup decision, together with the readable text.
///
/// `retrieval_text` repairs a polluted row so its passage can still be used as
/// evidence. That repair must never CONCEAL the fact that the stored text was
/// raw OOXML: the caller reports `legacyMarkupRepaired`, so a reader knows the
/// row still needs re-extraction rather than believing the extractor produced
/// that text. This returns `(text, had_markup)` from one scan, so the flag can
/// never disagree with what was actually stripped.
pub(crate) fn retrieval_text_with_flag(content: &str) -> (String, bool) {
    let mut out = String::with_capacity(content.len());
    let mut rest = content;
    let mut had_markup = false;
    loop {
        let Some(at) = rest.find('<') else {
            out.push_str(rest);
            break;
        };
        out.push_str(&rest[..at]);
        let after = &rest[at + 1..];
        let starts_tag = after
            .chars()
            .next()
            .map(|c| c == '/' || c.is_ascii_alphabetic())
            .unwrap_or(false);
        if !starts_tag {
            out.push('<');
            rest = after;
            continue;
        }
        match after.find('>') {
            Some(end) => {
                // A tag boundary is whitespace, never a joined word.
                had_markup = true;
                out.push(' ');
                rest = &after[end + 1..];
            }
            None => {
                // An unclosed tag fragment: keep no markup.
                had_markup = true;
                break;
            }
        }
    }
    (out, had_markup)
}

/// Whether the legacy keyword branch may skip a document.
///
/// Two independent reasons, both required to avoid the two live defects:
///
///   1. DEDUPE — this very document is already in the result set through one of
///      its chunks. Returning its whole-document row as well would show the same
///      source twice and spend the caller's result budget on a duplicate.
///      `already_represented` is computed per document, not from "any chunk hit
///      exists", so naming a chunked document still reaches it when its own
///      chunks did not match.
///   2. RELEVANCE — the document has chunks, another branch already returned
///      hits, and the query does not name it. It cannot be shown to be relevant.
pub(crate) fn keyword_branch_may_skip(
    already_represented: bool,
    has_prior_results: bool,
    has_chunks: bool,
    name_matches_query: bool,
) -> bool {
    already_represented || (has_prior_results && has_chunks && !name_matches_query)
}

/// Is this query token useful for legacy keyword scoring?
///
/// The original `len() > 3` dropped every short meeting/document number ("006",
/// "G9"), so a PM naming a document could not boost it. A digit-bearing token of
/// at least TWO characters is therefore kept. A bare single digit is NOT: it
/// would match nearly every document (a date, a measurement, an id fragment)
/// and is the false-positive behaviour the length rule existed to prevent.
/// Tokenize a query for the semantic-search keyword fallback.
///
/// Punctuation is a SEPARATOR, not part of the word. Splitting on whitespace
/// only made the ordinary question `... um kjallara?` search for the literal
/// token `kjallara?`, which never matches the stored `kjallara` — so a
/// punctuation mark silently turned a real hit into "no relevant documents".
/// Unicode `is_alphanumeric` keeps Icelandic letters intact.
pub(crate) fn retrieval_keyword_tokens(query: &str) -> Vec<String> {
    query
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| word.chars().count() > 2)
        .map(|word| word.to_string())
        .collect()
}

pub(crate) fn is_keyword_token(token: &str) -> bool {
    if token.len() > 3 {
        return true;
    }
    token.len() >= 2 && token.chars().any(|c| c.is_ascii_digit())
}

#[command]
pub async fn knowledgebase_query(id: String, query: String) -> Result<serde_json::Value, String> {
    println!("[KnowledgeBase] Query KB {} with: {}", id, query);

    let mut results = vec![];
    let mut used_semantic_search = false;
    let mut used_chunk_keyword = false;

    // First, try semantic search on chunks (new asset pipeline)
    match knowledgebase_semantic_search(id.clone(), query.clone(), Some(20)).await {
        Ok(semantic_results) if !semantic_results.is_empty() => {
            // The chunk search falls back to keyword TF scoring when the
            // embeddings are absent (which is the normal state after restoring
            // a backup, because derived vectors are deliberately excluded).
            // Only a real cosine hit may be announced as semantic search.
            used_semantic_search = semantic_results.iter().any(|r| r.match_type == "semantic");
            used_chunk_keyword = semantic_results.iter().any(|r| r.match_type == "keyword");
            for result in semantic_results {
                let source = if result.match_type == "semantic" {
                    "semantic_chunk"
                } else {
                    "keyword_chunk"
                };
                results.push(serde_json::json!({
                    "id": result.chunk_id,
                    "assetId": result.asset_id,
                    // The ONE source identity this hit belongs to. The renderer
                    // uses it to show one document once when a chunk hit and a
                    // legacy whole-document row describe the same source.
                    "documentKey": result.asset_id,
                    "name": result.section_title.unwrap_or_else(|| "Document Section".to_string()),
                    // `as i64` TRUNCATED a cosine similarity to an integer. Scores
                    // here are f64 in ~0.30..1.0 (the semantic search discards
                    // anything below 0.30), so every single one became 0 — which
                    // silently destroyed BOTH sorts: the one below, and the one the
                    // renderer does when merging several notebooks. Search results
                    // were never ordered by relevance, and the "top 10" the model
                    // was shown was an arbitrary 10. The relevance figure printed
                    // alongside each passage read `0.00` for every hit.
                    "score": result.score,
                    "preview": crate::text::truncate_ellipsis(&result.text, 300),
                    "pageNumber": result.page_number,
                    "tokenEstimate": result.token_estimate,
                    "matchType": result.match_type,
                    "source": source
                }));
            }
        }
        _ => {
            // Fall back to legacy keyword search on document content
            println!(
                "[KnowledgeBase] Semantic search returned no results, using legacy keyword search"
            );
        }
    }

    // Legacy keyword search over document CONTENT.
    //
    // It used to run only when the semantic/chunk branches found NOTHING. That
    // is wrong in a mixed notebook: text documents are not chunked by the
    // ingest worker, so one matching PDF (an asset with chunks) suppressed every
    // markdown brief in the same notebook. A real new-project notebook held the
    // brief, the requirements register, the decision log and a PDF; the model
    // was handed only the PDF. Run this branch for the documents that have no
    // semantic index at all, and for every document when nothing else matched.
    let has_prior_results = !results.is_empty();
    let docs = knowledgebase_list_documents(id.clone())?;
    let keywords: Vec<String> = query
        .to_lowercase()
        .split_whitespace()
        // `is_keyword_token` keeps a short meeting/document number ("006", "G9")
        // but not a bare single digit, which would match almost everything.
        .filter(|w| is_keyword_token(w))
        .map(|s| s.to_string())
        .collect();

    // The asset ids already represented by a chunk hit THIS query returned. A
    // document appearing here must not also be emitted by the legacy whole-doc
    // branch: one source, one result. Per document, because "some other
    // document had a chunk hit" is not evidence that THIS one did.
    let represented_assets: std::collections::HashSet<String> = results
        .iter()
        .filter_map(|r| r["assetId"].as_str())
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.to_string())
        .collect();

    for doc in docs {
        // A document whose ASSET has chunks already had its chance in the
        // semantic/chunk branches. Every upload gets an asset row, but only the
        // asset pipeline (PDF/image) writes chunks; a text document has an asset
        // and NO chunks, so it has never been searched semantically and must
        // stay in this branch. Checking for the asset rather than its chunks
        // hid every markdown brief in a notebook that also held one PDF.
        let asset_id = doc
            .metadata
            .as_ref()
            .and_then(|m| m.get("assetId"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.to_string());
        let has_chunks = asset_id
            .as_deref()
            .map(|asset_id| {
                database::query(
                    "SELECT COUNT(*) FROM chunks WHERE asset_id = ?1",
                    &[&asset_id],
                    |r| r.get::<_, i64>(0),
                )
                .map(|rows| rows.first().copied().unwrap_or(0) > 0)
                .unwrap_or(false)
            })
            .unwrap_or(false);
        // This document is already in the result set through one of its chunks.
        let already_represented = asset_id
            .as_deref()
            .map(|asset_id| represented_assets.contains(asset_id))
            .unwrap_or(false);
        // A document whose NAME matches the query is never skipped merely for
        // having chunks. On the live G9 notebook the newer meetings are chunked
        // PDFs while the older, table-heavy `.docx` files are legacy text, so
        // once any chunk hit existed a query naming "Hönnunarfundur 006" could
        // only score the older files — and their raw OOXML (rsid strings contain
        // "006") outranked the real document.
        let name_lower = doc.name.to_lowercase();
        let name_matches_query = keywords.iter().any(|keyword| name_lower.contains(keyword));
        if keyword_branch_may_skip(
            already_represented,
            has_prior_results,
            has_chunks,
            name_matches_query,
        ) {
            continue;
        }
        // Score and excerpt the READABLE text, not stored OOXML from documents
        // imported before the extractor was fixed. `legacy_markup` is reported,
        // never hidden: the row still needs re-extraction.
        let (document_text, legacy_markup) = retrieval_text_with_flag(&doc.content);
        let content_lower = document_text.to_lowercase();
        let mut score = 0;

        for keyword in &keywords {
            if content_lower.contains(keyword) {
                score += 1;
            }
            if name_lower.contains(keyword) {
                score += 2;
            }
        }

        if score > 0 {
            // A delete may have committed after this list was read. Re-read
            // the row's existence before returning its text as evidence.
            let still_live: i64 = database::query(
                "SELECT COUNT(*) FROM knowledge_base_documents WHERE id = ?1 AND knowledge_base_id = ?2",
                &[&doc.id, &id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?
            .into_iter()
            .next()
            .unwrap_or(0);
            if still_live == 0 {
                continue;
            }
            let mut hit = serde_json::json!({
                "id": doc.id,
                // The same identity a chunk of this source carries, so the two
                // branches cannot present one source as two documents.
                "documentKey": doc.id,
                "name": doc.name,
                "score": score,
                // Show the passage that matched, not the document's opening
                // paragraph — the opening 200 chars almost never contain it.
                // Excerpted from the markup-free text so a legacy DOCX cannot
                // return `<w:tblPr>…` as evidence.
                "preview": keyword_excerpt(&document_text, &keywords, 600),
                // Every hit says how it was found — including the legacy
                // document branch, so no caller has to infer it.
                "matchType": "keyword",
                "source": "legacy_document"
            });
            // A repaired row is still a polluted row. Say so, so the text being
            // readable is never mistaken for a successful extraction.
            if legacy_markup {
                hit["legacyMarkupRepaired"] = serde_json::Value::Bool(true);
            }
            results.push(hit);
        }
    }

    // Sort by score descending.
    //
    // `as_f64()`, not `as_i64()`: the branches above put different KINDS of
    // number in this field — a cosine similarity (semantic) or a keyword hit
    // count (chunk keyword and legacy) — and `as_i64()` returns None for a
    // float, so the semantic branch compared 0 against 0 for every pair and left
    // the results in insertion order. `as_f64` reads both, since an integer score
    // converts cleanly.
    //
    // 2026-11-05: the legacy branch now runs BESIDE the chunk branches in a mixed
    // notebook (see above), so one result set CAN hold both scales. That is
    // deliberate: excluding a text document because a PDF matched would return
    // less evidence than the notebook holds. The ordering between a similarity
    // and a hit count is not meaningful, so it is made stable rather than
    // claimed: equal scores keep insertion order and the caller is told which
    // method produced each hit.
    results.sort_by(|a, b| {
        let bs = b["score"].as_f64().unwrap_or(0.0);
        let as_ = a["score"].as_f64().unwrap_or(0.0);
        // `partial_cmp` because f64 is not Ord; an unorderable pair (NaN) keeps
        // its existing relative order rather than panicking.
        bs.partial_cmp(&as_).unwrap_or(std::cmp::Ordering::Equal)
    });

    let mixed_legacy = (used_semantic_search || used_chunk_keyword)
        && results
            .iter()
            .any(|r| r["source"].as_str() == Some("legacy_document"));
    let info = retrieval_info(
        used_semantic_search,
        used_chunk_keyword,
        results.is_empty(),
        mixed_legacy,
    );

    Ok(serde_json::json!({
        "results": results,
        "query": query,
        "kbId": id,
        "info": info,
        "usedSemanticSearch": used_semantic_search
    }))
}

#[command]
/// Save a generated document to a user-chosen location via the OS save dialog.
///
/// The caller renders the real bytes (browserDocGenerator: jsPDF / docx / xlsx)
/// and passes them base64-encoded. This used to take Markdown and "convert" it,
/// which meant `format: "pdf"` actually wrote an HTML file with a print script
/// and `"docx"` wrote Markdown — while the tool reported success for a PDF.
pub async fn knowledgebase_generate_document(
    app: tauri::AppHandle,
    data: serde_json::Value,
) -> Result<serde_json::Value, String> {
    use base64::Engine;
    use tauri_plugin_dialog::DialogExt;

    let title = data
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Document");
    let extension = data
        .get("extension")
        .and_then(|v| v.as_str())
        .unwrap_or("pdf");
    let base64_content = data
        .get("base64Content")
        .and_then(|v| v.as_str())
        .ok_or("Missing base64Content — the caller must render the document bytes")?;

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_content)
        .map_err(|e| format!("Invalid base64 content: {}", e))?;

    let filter_name = match extension {
        "pdf" => "PDF Document",
        "docx" => "Word Document",
        "xlsx" => "Excel Spreadsheet",
        "md" => "Markdown Document",
        _ => "Document",
    };

    let file_name = format!("{}.{}", sanitize_library_file_name(title), extension);

    // N3B-1 — the validated acceptance root, if this is a fully validated
    // acceptance startup. It is the ONLY source of write authority for the
    // acceptance-only branch below: never a renderer argument, an environment
    // variable or localStorage. In ordinary production this is `None` and the
    // existing Save contract is byte-identical.
    let acceptance_root = crate::acceptance::validated_acceptance_root();

    let mut dialog = app
        .dialog()
        .file()
        .set_file_name(&file_name)
        .add_filter(filter_name, &[extension]);
    // A default directory is a convenience, NOT a boundary: the chosen path is
    // still validated programmatically below.
    if let Some(root) = &acceptance_root {
        dialog = dialog.set_directory(root.as_path());
    }
    let path = dialog.blocking_save_file();

    match path {
        Some(p) => {
            if let Some(root) = acceptance_root {
                // ACCEPTANCE: confine the destination to the validated root and
                // write with exclusive create-new semantics. A refusal returns the
                // existing error shape (a Rust `Err`), which the renderer reads as
                // NOT APPLIED — never a success and never a user cancellation.
                //
                // N3B-2B4A: this acceptance-only branch also records a
                // machine-readable outcome into the isolated acceptance app log.
                // The event is written AFTER the authoritative step it describes
                // (success only after a completed native write), and the returned
                // values/error strings here are byte-identical to before. The
                // NORMAL production branch below adds no logging.
                let identity = match crate::acceptance::validated_acceptance_stable_identity() {
                    Some(identity) => identity,
                    None => {
                        crate::acceptance::record_acceptance_save_outcome(
                            &root,
                            &crate::acceptance::AcceptanceSaveOutcome::Refused {
                                bytes: bytes.len(),
                                reason: "validated acceptance root identity is unavailable"
                                    .to_string(),
                            },
                        );
                        return Err(
                            "acceptance save refused: the validated acceptance root identity is unavailable."
                                .to_string(),
                        );
                    }
                };
                let dest = match p.into_path() {
                    Ok(dest) => dest,
                    Err(e) => {
                        crate::acceptance::record_acceptance_save_outcome(
                            &root,
                            &crate::acceptance::AcceptanceSaveOutcome::Refused {
                                bytes: bytes.len(),
                                reason: format!("the chosen path is invalid ({e})"),
                            },
                        );
                        return Err(format!(
                            "acceptance save refused: the chosen path is invalid ({e})."
                        ));
                    }
                };
                match crate::acceptance::write_acceptance_document(&root, &identity, &dest, &bytes) {
                    Ok(written) => {
                        crate::acceptance::record_acceptance_save_outcome(
                            &root,
                            &crate::acceptance::AcceptanceSaveOutcome::Saved {
                                bytes: bytes.len(),
                                dest: written.clone(),
                            },
                        );
                        let path_str = written.to_string_lossy().to_string();
                        Ok(serde_json::json!({
                            "success": true,
                            "path": path_str,
                            "format": extension,
                            "bytes": bytes.len(),
                        }))
                    }
                    Err(e) => {
                        crate::acceptance::record_acceptance_save_outcome(
                            &root,
                            &crate::acceptance::AcceptanceSaveOutcome::Refused {
                                bytes: bytes.len(),
                                reason: e.clone(),
                            },
                        );
                        Err(e)
                    }
                }
            } else {
                // NORMAL: the existing production Save contract, unchanged.
                let path_str = p.to_string();
                std::fs::write(&path_str, &bytes)
                    .map_err(|e| format!("Failed to save file: {}", e))?;
                Ok(serde_json::json!({
                    "success": true,
                    "path": path_str,
                    "format": extension,
                    "bytes": bytes.len(),
                }))
            }
        }
        None => {
            // N3B-2B4A: record a cancellation ONLY for an acceptance run. The
            // production cancellation path adds no logging and returns the same
            // JSON as before.
            if let Some(root) = &acceptance_root {
                crate::acceptance::record_acceptance_save_outcome(
                    root,
                    &crate::acceptance::AcceptanceSaveOutcome::Cancelled { bytes: bytes.len() },
                );
            }
            Ok(serde_json::json!({"success": false, "cancelled": true}))
        }
    }
}


// ============================================================================
// DOCUMENT EMBEDDING COMMANDS (Generation & RAG)
// ============================================================================

/// Generate embeddings for texts using Ollama - packaged-build-safe
#[command]
pub async fn generate_embeddings(
    texts: Vec<String>,
    model: String,
) -> Result<Vec<Vec<f32>>, String> {
    // CRITICAL: Always use Ollama for embeddings — llama-server has no embedding model.
    // Only Ollama serves nomic-embed-text via /api/embed.
    let router = crate::inference_backend::get_backend_router();
    let backend = router.get_embeddings_backend();
    backend.embeddings(texts, &model).await
}


// ============================================================================
// DOCUMENT EMBEDDING COMMANDS (RAG Persistence)
// ============================================================================

/// Upsert a batch of embeddings into SQLite.
///
/// A source is a DOCUMENT id, and this is the durable writer behind the
/// renderer's debounced vector index. A delete removes the document row and its
/// `document_embeddings` in one transaction, but a save batch that was already
/// queued (or a flush already in flight) can arrive afterwards. Writing it back
/// would resurrect a deleted source's index across a restart. So every entry is
/// revalidated against a live document HERE, at the persistence boundary: an
/// entry whose document no longer exists is skipped, never re-created.
#[command]
pub fn embedding_upsert_batch(entries: Vec<serde_json::Value>) -> Result<usize, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();
    // One read per distinct source, not per chunk.
    let mut live_sources: std::collections::HashMap<String, bool> =
        std::collections::HashMap::new();

    let mut count = 0usize;
    for entry in &entries {
        let id = entry
            .get("id")
            .and_then(|v| v.as_str())
            .ok_or("Missing id")?;
        let source = entry
            .get("source")
            .and_then(|v| v.as_str())
            .ok_or("Missing source")?;

        // Fail CLOSED on an unreadable check: never write an unverified source.
        let live = match live_sources.get(source) {
            Some(value) => *value,
            None => {
                let exists: i64 = conn
                    .query_row(
                        "SELECT COUNT(*) FROM knowledge_base_documents WHERE id = ?1",
                        rusqlite::params![source],
                        |r| r.get(0),
                    )
                    .map_err(|e| format!("Failed to revalidate the index source: {}", e))?;
                let value = exists > 0;
                live_sources.insert(source.to_string(), value);
                value
            }
        };
        if !live {
            continue;
        }

        let title = entry.get("title").and_then(|v| v.as_str()).unwrap_or("");
        let chunk_index = entry
            .get("chunkIndex")
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
        let content_preview = entry
            .get("contentPreview")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let page = entry.get("page").and_then(|v| v.as_i64());
        let line_start = entry.get("lineStart").and_then(|v| v.as_i64());
        let line_end = entry.get("lineEnd").and_then(|v| v.as_i64());

        // Embedding comes as base64-encoded Float64Array
        let embedding_b64 = entry
            .get("embedding")
            .and_then(|v| v.as_str())
            .ok_or("Missing embedding")?;
        let embedding_bytes =
            base64::Engine::decode(&base64::engine::general_purpose::STANDARD, embedding_b64)
                .map_err(|e| format!("Base64 decode error: {}", e))?;

        conn.execute(
            "INSERT OR REPLACE INTO document_embeddings \
             (id, source, title, chunk_index, content_preview, embedding, page, line_start, line_end, created_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            rusqlite::params![id, source, title, chunk_index, content_preview, embedding_bytes, page, line_start, line_end, now]
        ).map_err(|e| e.to_string())?;
        count += 1;
    }
    println!("[Embeddings] Upserted {} entries", count);
    Ok(count)
}

/// Get all embeddings for a specific source (document)
#[command]
pub fn embedding_get_by_source(source: String) -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn.prepare(
        "SELECT id, source, title, chunk_index, content_preview, embedding, page, line_start, line_end, created_at, access_count, last_accessed \
         FROM document_embeddings WHERE source = ?1"
    ).map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(rusqlite::params![source], |row| {
            let embedding_bytes: Vec<u8> = row.get(5)?;
            let embedding_b64 = base64::Engine::encode(
                &base64::engine::general_purpose::STANDARD,
                &embedding_bytes,
            );
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "source": row.get::<_, String>(1)?,
                "title": row.get::<_, Option<String>>(2)?,
                "chunkIndex": row.get::<_, i64>(3)?,
                "contentPreview": row.get::<_, String>(4)?,
                "embedding": embedding_b64,
                "page": row.get::<_, Option<i64>>(6)?,
                "lineStart": row.get::<_, Option<i64>>(7)?,
                "lineEnd": row.get::<_, Option<i64>>(8)?,
                "createdAt": row.get::<_, i64>(9)?,
                "accessCount": row.get::<_, i64>(10).unwrap_or(0),
                "lastAccessed": row.get::<_, Option<i64>>(11)?
            }))
        })
        .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// Get all embeddings (for startup load into memory cache)
#[command]
pub fn embedding_get_all() -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn.prepare(
        "SELECT id, source, title, chunk_index, content_preview, embedding, page, line_start, line_end, created_at, access_count, last_accessed \
         FROM document_embeddings"
    ).map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            let embedding_bytes: Vec<u8> = row.get(5)?;
            let embedding_b64 = base64::Engine::encode(
                &base64::engine::general_purpose::STANDARD,
                &embedding_bytes,
            );
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "source": row.get::<_, String>(1)?,
                "title": row.get::<_, Option<String>>(2)?,
                "chunkIndex": row.get::<_, i64>(3)?,
                "contentPreview": row.get::<_, String>(4)?,
                "embedding": embedding_b64,
                "page": row.get::<_, Option<i64>>(6)?,
                "lineStart": row.get::<_, Option<i64>>(7)?,
                "lineEnd": row.get::<_, Option<i64>>(8)?,
                "createdAt": row.get::<_, i64>(9)?,
                "accessCount": row.get::<_, i64>(10).unwrap_or(0),
                "lastAccessed": row.get::<_, Option<i64>>(11)?
            }))
        })
        .map_err(|e| e.to_string())?;

    let results: Vec<_> = rows.flatten().collect();
    println!(
        "[Embeddings] Loaded {} entries from database",
        results.len()
    );
    Ok(results)
}

/// Delete all embeddings for a specific source
#[command]
pub fn embedding_delete_by_source(source: String) -> Result<usize, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let count = conn
        .execute(
            "DELETE FROM document_embeddings WHERE source = ?1",
            rusqlite::params![source],
        )
        .map_err(|e| e.to_string())?;
    println!(
        "[Embeddings] Deleted {} entries for source: {}",
        count, source
    );
    Ok(count)
}

/// Clear all embeddings
#[command]
pub fn embedding_clear_all() -> Result<usize, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let count = conn
        .execute("DELETE FROM document_embeddings", [])
        .map_err(|e| e.to_string())?;
    println!("[Embeddings] Cleared all {} entries", count);
    Ok(count)
}

/// Track access for an embedding source — increments access_count and sets last_accessed timestamp.
/// Called fire-and-forget after RAG search returns results for a source.
#[command]
pub fn embedding_track_access(source: String) -> Result<(), String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();
    conn.execute(
        "UPDATE document_embeddings SET access_count = access_count + 1, last_accessed = ?1 WHERE source = ?2",
        rusqlite::params![now, source],
    ).map_err(|e| e.to_string())?;
    Ok(())
}


// ============================================================================
// CONVERSATION PERSISTENCE COMMANDS (HP-4)
// ============================================================================

/// Save/upsert a conversation to SQLite
#[command]
pub fn conversation_save(data: serde_json::Value) -> Result<serde_json::Value, String> {
    let id = data
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or("Missing id")?;
    let title = data
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Untitled");
    let messages = data.get("messages").ok_or("Missing messages")?;
    let project_id = data.get("projectId").and_then(|v| v.as_str());
    let now = chrono::Utc::now().timestamp_millis();
    let messages_json = serde_json::to_string(messages).map_err(|e| e.to_string())?;

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    conn.execute(
        "INSERT OR REPLACE INTO ai_conversations (id, project_id, title, messages, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, COALESCE((SELECT created_at FROM ai_conversations WHERE id = ?1), ?5), ?5)",
        rusqlite::params![id, project_id, title, messages_json, now]
    ).map_err(|e| e.to_string())?;

    Ok(serde_json::json!({"success": true, "id": id}))
}

/// Load a single conversation by ID
#[command]
pub fn conversation_load(id: String) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let result = conn.query_row(
        "SELECT id, project_id, title, messages, created_at, updated_at FROM ai_conversations WHERE id = ?1",
        rusqlite::params![id],
        |row| {
            let messages_str: String = row.get(3)?;
            let messages: serde_json::Value = serde_json::from_str(&messages_str).unwrap_or(serde_json::json!([]));
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "projectId": row.get::<_, Option<String>>(1)?,
                "title": row.get::<_, String>(2)?,
                "messages": messages,
                "createdAt": row.get::<_, i64>(4)?,
                "updatedAt": row.get::<_, i64>(5)?
            }))
        }
    );

    match result {
        Ok(conv) => Ok(conv),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(serde_json::json!(null)),
        Err(e) => Err(e.to_string()),
    }
}

/// List all conversations (metadata only, not full messages)
#[command]
pub fn conversation_list() -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn.prepare(
        "SELECT id, project_id, title, created_at, updated_at FROM ai_conversations ORDER BY updated_at DESC"
    ).map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "projectId": row.get::<_, Option<String>>(1)?,
                "title": row.get::<_, String>(2)?,
                "createdAt": row.get::<_, i64>(3)?,
                "updatedAt": row.get::<_, i64>(4)?
            }))
        })
        .map_err(|e| e.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// Delete a conversation
#[command]
pub fn conversation_delete(id: String) -> Result<bool, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.execute(
        "DELETE FROM ai_conversations WHERE id = ?1",
        rusqlite::params![id],
    )
    .map_err(|e| e.to_string())?;
    Ok(true)
}


// ============================================================================
// ASSET MANAGEMENT
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct Asset {
    pub id: String,
    pub project_id: Option<String>,
    pub asset_type: String, // 'pdf' | 'image' | 'document' (schema v45)
    pub name: String,
    pub path: String,
    pub mime: String,
    pub sha256: String,
    pub size_bytes: i64,
    pub source: String, // 'upload' | 'import' | 'camera'
    pub status: String, // 'pending' | 'processing' | 'searchable' | 'failed'
    pub processing_error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Create a new asset record
#[command]
pub fn asset_create(data: serde_json::Value) -> Result<Asset, String> {
    let id = Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp_millis();

    let project_id = data
        .get("projectId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let asset_type = data
        .get("type")
        .and_then(|v| v.as_str())
        .unwrap_or("pdf")
        .to_string();
    let name = data
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("unnamed")
        .to_string();
    let path = data
        .get("path")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let mime = data
        .get("mime")
        .and_then(|v| v.as_str())
        .unwrap_or("application/octet-stream")
        .to_string();
    let sha256 = data
        .get("sha256")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let size_bytes = data.get("sizeBytes").and_then(|v| v.as_i64()).unwrap_or(0);
    let source = data
        .get("source")
        .and_then(|v| v.as_str())
        .unwrap_or("upload")
        .to_string();

    database::execute(
        r#"INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'pending', ?10, ?10)"#,
        &[
            &id,
            &project_id.as_deref().unwrap_or(""),
            &asset_type,
            &name,
            &path,
            &mime,
            &sha256,
            &size_bytes,
            &source,
            &now,
        ]
    ).map_err(|e| format!("Failed to create asset: {}", e))?;

    Ok(Asset {
        id,
        project_id,
        asset_type,
        name,
        path,
        mime,
        sha256,
        size_bytes,
        source,
        status: "pending".to_string(),
        processing_error: None,
        created_at: now,
        updated_at: now,
    })
}

/// Get asset by ID
#[command]
pub fn asset_get(id: String) -> Result<Option<Asset>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let result = conn.query_row(
        r#"SELECT id, project_id, type, name, path, mime, sha256, size_bytes, source, status, processing_error, created_at, updated_at 
           FROM assets WHERE id = ?1"#,
        rusqlite::params![id],
        |row| {
            Ok(Asset {
                id: row.get(0)?,
                project_id: row.get(1)?,
                asset_type: row.get(2)?,
                name: row.get(3)?,
                path: row.get(4)?,
                mime: row.get(5)?,
                sha256: row.get(6)?,
                size_bytes: row.get(7)?,
                source: row.get(8)?,
                status: row.get(9)?,
                processing_error: row.get(10)?,
                created_at: row.get(11)?,
                updated_at: row.get(12)?,
            })
        }
    );

    match result {
        Ok(asset) => Ok(Some(asset)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// List assets (optionally filtered by project)
#[command]
pub fn asset_list(project_id: Option<String>) -> Result<Vec<Asset>, String> {
    let sql = if project_id.is_some() {
        r#"SELECT id, project_id, type, name, path, mime, sha256, size_bytes, source, status, processing_error, created_at, updated_at 
           FROM assets WHERE project_id = ?1 ORDER BY created_at DESC"#
    } else {
        r#"SELECT id, project_id, type, name, path, mime, sha256, size_bytes, source, status, processing_error, created_at, updated_at 
           FROM assets ORDER BY created_at DESC"#
    };

    let params: Vec<&dyn rusqlite::ToSql> = if let Some(ref pid) = project_id {
        vec![pid]
    } else {
        vec![]
    };

    database::query(sql, &params, |row| {
        Ok(Asset {
            id: row.get(0)?,
            project_id: row.get(1)?,
            asset_type: row.get(2)?,
            name: row.get(3)?,
            path: row.get(4)?,
            mime: row.get(5)?,
            sha256: row.get(6)?,
            size_bytes: row.get(7)?,
            source: row.get(8)?,
            status: row.get(9)?,
            processing_error: row.get(10)?,
            created_at: row.get(11)?,
            updated_at: row.get(12)?,
        })
    })
    .map_err(|e| e.to_string())
}

/// Update asset status
#[command]
pub fn asset_update_status(
    id: String,
    status: String,
    error: Option<String>,
) -> Result<bool, String> {
    let now = chrono::Utc::now().timestamp_millis();

    database::execute(
        "UPDATE assets SET status = ?2, processing_error = ?3, updated_at = ?4 WHERE id = ?1",
        &[&id, &status, &error.as_deref().unwrap_or(""), &now],
    )
    .map_err(|e| e.to_string())?;

    Ok(true)
}

/// Delete asset and all related data
#[command]
pub fn asset_delete(id: String) -> Result<bool, String> {
    // Cascading delete will handle related records
    database::execute("DELETE FROM assets WHERE id = ?1", &[&id]).map_err(|e| e.to_string())?;
    Ok(true)
}


// ============================================================================
// INGEST JOB MANAGEMENT
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct IngestJobView {
    pub id: String,
    pub asset_id: String,
    pub job_type: String,
    pub status: String,
    pub progress: i32,
    pub current_step: Option<String>,
    pub current_page: i32,
    pub total_pages: i32,
    pub retry_count: i32,
    pub error: Option<String>,
    pub created_at: i64,
}

/// Create a new ingest job (queues for background processing)
#[command]
pub fn ingest_job_create(asset_id: String, job_type: String) -> Result<String, String> {
    use crate::ingest_worker::{create_job, JobType};

    let jt = match job_type.as_str() {
        "PDF_PREPROCESS" => JobType::PdfPreprocess,
        "IMAGE_PREPROCESS" => JobType::ImagePreprocess,
        "LIVE_IMAGE_ANALYSIS" => JobType::LiveImageAnalysis,
        _ => return Err(format!("Unknown job type: {}", job_type)),
    };

    create_job(&asset_id, jt)
}

/// Get ingest job by ID
#[command]
pub fn ingest_job_get(id: String) -> Result<Option<IngestJobView>, String> {
    use crate::ingest_worker::get_job;

    let job = get_job(&id)?;

    Ok(job.map(|j| IngestJobView {
        id: j.id,
        asset_id: j.asset_id,
        job_type: format!("{:?}", j.job_type).to_uppercase(),
        status: format!("{:?}", j.status).to_lowercase(),
        progress: j.progress,
        current_step: j.current_step,
        current_page: j.current_page,
        total_pages: j.total_pages,
        retry_count: j.retry_count,
        error: j.error,
        created_at: j.created_at,
    }))
}

/// List all active ingest jobs (for the UI progress panel)
/// Returns queued/running/paused jobs across all assets, newest first up to `limit` (default 50)
#[command]
pub fn ingest_job_list(limit: Option<i32>) -> Result<Vec<IngestJobView>, String> {
    use crate::ingest_worker::get_all_active_jobs;

    let jobs = get_all_active_jobs(limit.unwrap_or(50) as i64)?;

    Ok(jobs
        .into_iter()
        .map(|j| IngestJobView {
            id: j.id,
            asset_id: j.asset_id,
            job_type: format!("{:?}", j.job_type).to_uppercase(),
            status: format!("{:?}", j.status).to_lowercase(),
            progress: j.progress,
            current_step: j.current_step,
            current_page: j.current_page,
            total_pages: j.total_pages,
            retry_count: j.retry_count,
            error: j.error,
            created_at: 0,
        })
        .collect())
}

/// Cancel a queued or paused job
#[command]
pub fn ingest_job_cancel(id: String) -> Result<bool, String> {
    // Allow cancelling running jobs too — they become orphaned when the app is restarted
    database::execute(
        "UPDATE ingest_jobs SET status = 'failed', error = 'Cancelled by user', updated_at = ?2 WHERE id = ?1 AND status IN ('queued', 'paused', 'running')",
        &[
            &id,
            &chrono::Utc::now().timestamp_millis(),
        ]
    ).map_err(|e| e.to_string())?;

    Ok(true)
}


// ============================================================================
// VISION RE-ANALYSIS (v3.79.21)
// ============================================================================
//
// Image assets were analysed ONCE, by whatever provider/model was configured at
// ingest time. There was no supported way to re-run the analysis with the
// CURRENT provider — so an image ingested by the local CPU model (or by a
// provider the user has since changed, or with a legacy row that never recorded
// its model) stayed that way for ever, and there was no way to even find such
// assets without hand-written SQL.
//
// These two commands are that path. They reuse the ORIGINAL asset (never a
// derivative, never a duplicate), enqueue the SAME `IMAGE_PREPROCESS` job the
// upload path uses, and enforce project isolation. The re-analysis records the
// model that actually runs (see `ingest_worker::store_vision_results`).

/// One image asset and what is known about its current vision analysis.
#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct VisionAssetView {
    #[serde(rename = "assetId")]
    pub asset_id: String,
    #[serde(rename = "projectId")]
    pub project_id: Option<String>,
    pub name: String,
    pub mime: String,
    pub status: String,
    #[serde(rename = "visionModel")]
    pub vision_model: Option<String>,
    #[serde(rename = "visionProvider")]
    pub vision_provider: Option<String>,
    /// True when `asset_vision.details_json` states the model is a recorded fact
    /// (3.79.1+). A legacy row's model is a fact about the analysis but not a
    /// trustworthy statement of which model ran.
    #[serde(rename = "attributionRecorded")]
    pub attribution_recorded: bool,
    #[serde(rename = "analysisAt")]
    pub analysis_at: Option<i64>,
    #[serde(rename = "needsReanalysis")]
    pub needs_reanalysis: bool,
    #[serde(rename = "reanalysisReason")]
    pub reanalysis_reason: Option<String>,
}

/// The model id the local Ollama vision backend runs — an analysis attributed to
/// it is exactly the case a cloud-configured user wants to re-run.
const LOCAL_VISION_MODEL_LABEL: &str = "qwen3-vl:4b-instruct";

fn vision_needs_reanalysis(status: &str, vision_model: Option<&str>, recorded: bool) -> Option<String> {
    if status == "failed" {
        return Some("the last analysis failed".into());
    }
    match vision_model {
        None => Some("no vision analysis has been recorded".into()),
        Some(m) if m == LOCAL_VISION_MODEL_LABEL => {
            Some("analyzed by the local vision model".into())
        }
        Some(_) if !recorded => {
            Some("legacy analysis with no recorded model attribution".into())
        }
        Some(_) => None,
    }
}

/// List image assets and flag the ones that would benefit from re-analysis,
/// optionally scoped to one project. Read-only; no direct SQL is required of the
/// caller.
#[command]
pub fn vision_reanalysis_candidates(
    project_id: Option<String>,
    limit: Option<i32>,
) -> Result<Vec<VisionAssetView>, String> {
    let rows = database::query(
        r#"SELECT a.id, a.project_id, a.name, a.mime, a.status,
                  v.vision_model, v.details_json, v.updated_at
           FROM assets a
           LEFT JOIN asset_vision v ON v.asset_id = a.id
           WHERE a.type = 'image'
             AND (?1 IS NULL OR a.project_id = ?1)
             -- Deletion integrity: this tool promises "images held in the
             -- Notebook". An asset whose document is gone is not a source any
             -- more; listing it would keep a deleted document (and its pixels)
             -- in Atlas's working set, including rows orphaned by deletions
             -- that predate the purge fix.
             AND EXISTS (
                   SELECT 1 FROM knowledge_base_documents d
                   WHERE json_valid(d.metadata)
                     AND json_extract(d.metadata, '$.assetId') = a.id
             )
           ORDER BY a.updated_at DESC
           LIMIT ?2"#,
        &[&project_id, &limit.unwrap_or(200)],
                |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, Option<i64>>(7)?,
            ))
        },
    )
    .map_err(|e| e.to_string())?;

    Ok(rows
        .into_iter()
        .map(
            |(asset_id, project_id, name, mime, status, vision_model, details_json, analysis_at)| {
                let recorded = details_json
                    .as_deref()
                    .map(|d| d.contains("\"visionAttribution\":\"recorded\""))
                    .unwrap_or(false);
                let provider = details_json.as_deref().and_then(|d| {
                    serde_json::from_str::<serde_json::Value>(d)
                        .ok()
                        .and_then(|v| v.get("visionProvider").and_then(|p| p.as_str()).map(String::from))
                        .filter(|p| !p.is_empty())
                });
                let reason = vision_needs_reanalysis(&status, vision_model.as_deref(), recorded);
                VisionAssetView {
                    asset_id,
                    project_id,
                    name,
                    mime,
                    status,
                    vision_model,
                    vision_provider: provider,
                    attribution_recorded: recorded,
                    analysis_at,
                    needs_reanalysis: reason.is_some(),
                    reanalysis_reason: reason,
                }
            },
        )
        .collect())
}

/// Re-run vision analysis on an EXISTING image asset with the current provider.
///
/// The original asset is reused (no derivative, no duplicate row). Project
/// isolation is enforced by an exact `project_id` match; a mismatched or foreign
/// asset is refused, and a job is never queued twice for the same asset.
#[command]
pub fn vision_reanalyze(
    asset_id: String,
    project_id: Option<String>,
) -> Result<serde_json::Value, String> {
    use crate::ingest_worker::{create_job, JobType};

    // Read + verify under one short-lived guard (the global connection is
    // non-reentrant — never call database::execute while holding it).
    let (asset_project, asset_type, name, path, linked_documents) = {
        let guard = database::get_connection();
        let conn = guard.as_ref().ok_or("Database not initialized")?;
        let asset = conn
            .query_row(
                "SELECT project_id, type, name, path FROM assets WHERE id = ?1",
                rusqlite::params![asset_id],
                |r| {
                    Ok((
                        r.get::<_, Option<String>>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                },
            )
            .map_err(|e| format!("Image asset not found ({}): {}", asset_id, e))?;
        let linked: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM knowledge_base_documents \
                 WHERE json_extract(metadata, '$.assetId') = ?1",
                rusqlite::params![&asset_id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        (asset.0, asset.1, asset.2, asset.3, linked)
    };

    // A deleted document's asset is not a source. Re-analysing it would rebuild
    // vision evidence for a document the user removed (and would resurrect it
    // in the image inventory), so the request fails closed.
    if linked_documents == 0 {
        return Err(format!(
            "The image asset {} is not a document source in any Notebook \
             (its document was deleted or it was never filed), so it cannot be \
             re-analysed. Nothing was changed.",
            asset_id
        ));
    }

    if asset_type != "image" {
        return Err(format!(
            "Asset {} is not an image (type {}). Nothing was changed.",
            asset_id, asset_type
        ));
    }
    if asset_project != project_id {
        return Err(
            "The image asset belongs to a different project. Nothing was changed.".to_string(),
        );
    }
    if !std::path::Path::new(&path).exists() {
        return Err(format!(
            "The original image file is missing on disk ({}). Nothing was changed.",
            path
        ));
    }

    // A job already queued or running for this asset is not queued again.
    let active: i64 = database::query(
        "SELECT COUNT(*) FROM ingest_jobs WHERE asset_id = ?1 AND status IN ('queued','running')",
        &[&asset_id],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())?
    .into_iter()
    .next()
    .unwrap_or(0);
    if active > 0 {
        return Err(format!(
            "A vision job is already queued or running for this asset ({}). Nothing was changed.",
            asset_id
        ));
    }

    // The attribution that will be replaced — reported, never a secret. The
    // previous REVISION id is reported too, so the caller can name exactly what
    // the new revision supersedes; it is NOT deleted (Blocker 2).
    let previous = database::query(
        "SELECT vision_model, latest_revision_id FROM asset_vision WHERE asset_id = ?1",
        &[&asset_id],
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
    )
    .map_err(|e| e.to_string())?
    .into_iter()
    .next();
    let previous_model = previous.as_ref().map(|(m, _)| m.clone());
    let previous_revision_id =
        previous.and_then(|(_, r)| if r.is_empty() { None } else { Some(r) });

    let job_id = create_job(&asset_id, JobType::ImagePreprocess)?;

    println!(
        "[VisionReanalysis] Queued re-analysis for asset {} (job {}); previous model {:?}",
        asset_id, job_id, previous_model
    );

    Ok(serde_json::json!({
        "status": "queued",
        "assetId": asset_id,
        "projectId": asset_project,
        "name": name,
        "jobId": job_id,
        "previousVisionModel": previous_model,
        "previousRevisionId": previous_revision_id,
    }))
}


/// One immutable vision analysis revision (v3.79.21, Blocker 2).
#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct VisionRevisionView {
    pub id: String,
    #[serde(rename = "assetId")]
    pub asset_id: String,
    /// The asset's own monotonic sequence — orderable without relying on a
    /// timestamp (two analyses in one millisecond still distinct).
    #[serde(rename = "revisionSeq")]
    pub revision_seq: i64,
    pub caption: String,
    pub observations: String,
    #[serde(rename = "safetyRisks")]
    pub safety_risks: String,
    #[serde(rename = "visibleText")]
    pub visible_text: String,
    #[serde(rename = "suggestedTasks")]
    pub suggested_tasks: String,
    pub confidence: f64,
    #[serde(rename = "visionModel")]
    pub vision_model: String,
    #[serde(rename = "visionProvider")]
    pub vision_provider: String,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    /// True for exactly the revision `asset_vision.latest_revision_id` names.
    #[serde(rename = "isCurrent")]
    pub is_current: bool,
}

/// The complete, durable vision analysis history of one asset.
///
/// Read-only. Every analysis that ever ran on the asset is recoverable, the
/// current one is identified, and the previous interpretations survive a
/// re-analysis. `project_id`, when supplied, is enforced as an exact match so a
/// caller cannot read another project's analysis by guessing an asset id.
#[command]
pub fn vision_analysis_history(
    asset_id: String,
    project_id: Option<String>,
) -> Result<serde_json::Value, String> {
    if asset_id.trim().is_empty() {
        return Err("An asset id is required. Nothing was changed.".to_string());
    }
    let rows = database::query(
        "SELECT a.project_id, v.latest_revision_id \
           FROM assets a LEFT JOIN asset_vision v ON v.asset_id = a.id \
          WHERE a.id = ?1",
        &[&asset_id],
        |row| Ok((row.get::<_, Option<String>>(0)?, row.get::<_, Option<String>>(1)?)),
    )
    .map_err(|e| e.to_string())?;
    let Some((asset_project, current_revision_id)) = rows.into_iter().next() else {
        return Err(format!("No image asset with id {} exists.", asset_id));
    };
    if project_id.is_some() && project_id != asset_project {
        return Err(
            "The image asset belongs to a different project. Nothing was changed.".to_string(),
        );
    }
    let current_revision_id = current_revision_id.unwrap_or_default();

    let revisions = database::query(
        "SELECT id, revision_seq, caption, observations, safety_risks, visible_text, \
                suggested_tasks, confidence, vision_model, vision_provider, created_at \
           FROM asset_vision_revisions \
          WHERE asset_id = ?1 \
          ORDER BY revision_seq DESC",
        &[&asset_id],
        |row| {
            Ok(VisionRevisionView {
                id: row.get(0)?,
                asset_id: String::new(),
                revision_seq: row.get(1)?,
                caption: row.get(2)?,
                observations: row.get(3)?,
                safety_risks: row.get(4)?,
                visible_text: row.get(5)?,
                suggested_tasks: row.get(6)?,
                confidence: row.get(7)?,
                vision_model: row.get(8)?,
                vision_provider: row.get(9)?,
                created_at: row.get(10)?,
                is_current: false,
            })
        },
    )
    .map_err(|e| e.to_string())?;

    let revisions: Vec<VisionRevisionView> = revisions
        .into_iter()
        .map(|mut r| {
            r.is_current = !current_revision_id.is_empty() && r.id == current_revision_id;
            r.asset_id = asset_id.clone();
            r
        })
        .collect();

    Ok(serde_json::json!({
        "assetId": asset_id,
        "projectId": asset_project,
        "currentRevisionId": current_revision_id,
        "revisionCount": revisions.len(),
        "revisions": revisions,
    }))
}


#[cfg(test)]
mod vision_reanalysis_tests {
    //! v3.79.21 — re-analysis discovery and the queueing path, against a real
    //! on-disk SQLite DB through the REAL commands.
    use super::{vision_reanalysis_candidates, vision_reanalyze};
    use crate::database;

    fn init_test_db(name: &str) {
        let path_buf =
            std::env::temp_dir().join(format!("gn_vision_reanalysis_{}_{}.db", name, std::process::id()));
        let path = path_buf.to_str().unwrap();
        let _ = std::fs::remove_file(path);
        database::init_database(path).expect("init db");
    }

    fn make_file(tag: &str) -> String {
        let p = std::env::temp_dir().join(format!("gn_vis_file_{}_{}.png", tag, std::process::id()));
        std::fs::write(&p, b"not-a-real-png").unwrap();
        p.to_string_lossy().to_string()
    }

    fn seed_asset(id: &str, project: Option<&str>, kind: &str, path: &str, status: &str) {
        // An asset is a SOURCE only while a Notebook document references it.
        // The inventory (and re-analysis) now fail closed on an orphaned asset,
        // so a realistic fixture must carry the document the upload creates.
        database::execute(
            "INSERT OR IGNORE INTO knowledge_bases (id, name, description, created_at, updated_at) \
             VALUES ('kb-vision', 'Vision', '', 1, 1)",
            &[],
        )
        .unwrap();
        database::execute(
            "INSERT OR IGNORE INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at) \
             VALUES (?1, 'kb-vision', 'img.png', '', 'image', ?2, 1, 1)",
            &[&format!("doc-{}", id), &serde_json::json!({ "assetId": id }).to_string()],
        )
        .unwrap();
        database::execute(
            "INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at) \
             VALUES (?1, ?2, ?3, 'img', ?4, 'image/png', 'ab', 1, 'upload', ?5, 1, 1)",
            &[&id, &project, &kind, &path, &status],
        )
        .unwrap();
    }

    fn seed_vision(asset: &str, model: &str, details: &str) {
        database::execute(
            "INSERT INTO asset_vision (asset_id, caption, observations, safety_risks, visible_text, suggested_tasks, confidence, details_json, vision_model, created_at, updated_at) \
             VALUES (?1, 'c', '[]', '[]', '', '[]', 0.5, ?2, ?3, 1, 1)",
            &[&asset, &details, &model],
        )
        .unwrap();
    }

    #[test]
    fn candidates_flag_local_legacy_and_unanalysed_images() {
        init_test_db("candidates");
        let f = make_file("candidates");
        seed_asset("local", None, "image", &f, "searchable");
        seed_vision("local", "qwen3-vl:4b-instruct", "{\"visionAttribution\":\"recorded\"}");
        seed_asset("legacy", None, "image", &f, "searchable");
        seed_vision("legacy", "qwen3-vl:4b-instruct", "{}");
        seed_asset("fresh", None, "image", &f, "searchable");
        seed_vision("fresh", "gemini-3.1-flash-lite", "{\"visionAttribution\":\"recorded\",\"visionProvider\":\"gemini\"}");
        seed_asset("none", None, "image", &f, "pending");
        // A PDF must never appear in an image listing.
        seed_asset("pdf", None, "pdf", &f, "searchable");

        let rows = vision_reanalysis_candidates(None, None).unwrap();
        let by_id = |id: &str| rows.iter().find(|r| r.asset_id == id).cloned();

        assert!(by_id("local").unwrap().needs_reanalysis, "a local analysis needs re-analysis");
        assert_eq!(by_id("local").unwrap().reanalysis_reason.as_deref(), Some("analyzed by the local vision model"));
        assert!(by_id("legacy").unwrap().needs_reanalysis, "a legacy row with no attribution needs re-analysis");
        assert!(!by_id("fresh").unwrap().needs_reanalysis, "a recorded cloud analysis does not");
        assert_eq!(by_id("fresh").unwrap().vision_provider.as_deref(), Some("gemini"));
        assert!(by_id("none").unwrap().needs_reanalysis, "an asset with no analysis needs one");
        assert!(by_id("pdf").is_none(), "a PDF is not an image asset");
    }

    #[test]
    fn reanalyze_reuses_the_original_file_and_queues_exactly_one_job() {
        init_test_db("reanalyze");
        let f = make_file("reanalyze");
        seed_asset("img1", None, "image", &f, "searchable");
        seed_vision("img1", "qwen3-vl:4b-instruct", "{\"visionAttribution\":\"recorded\"}");

        let res = vision_reanalyze("img1".into(), None).unwrap();
        assert_eq!(res["status"], "queued");
        assert_eq!(res["previousVisionModel"], "qwen3-vl:4b-instruct");
        assert!(!res["jobId"].as_str().unwrap().is_empty());

        // The original asset row is untouched (same path), and one job is queued.
        let (path, jobs): (String, i64) = {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            let path = conn
                .query_row("SELECT path FROM assets WHERE id = 'img1'", [], |r| r.get(0))
                .unwrap();
            let jobs = conn
                .query_row(
                    "SELECT COUNT(*) FROM ingest_jobs WHERE asset_id = 'img1' AND status = 'queued'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            (path, jobs)
        };
        assert_eq!(path, f, "the ORIGINAL file must be reused, never replaced");
        assert_eq!(jobs, 1);

        // A second call while that job is queued is refused — idempotent.
        let second = vision_reanalyze("img1".into(), None);
        assert!(second.is_err(), "a queued job must not be duplicated");
        assert!(second.unwrap_err().contains("Nothing was changed."));
    }

    #[test]
    fn reanalyze_refuses_a_cross_project_or_non_image_asset() {
        init_test_db("refusals");
        let f = make_file("refusals");
        seed_asset("img2", None, "image", &f, "searchable");

        // The asset is global (project_id NULL); asking with a project is a mismatch.
        let cross = vision_reanalyze("img2".into(), Some("p-other".into()));
        assert!(cross.is_err());
        assert!(cross.unwrap_err().contains("different project"));

        seed_asset("pdf2", None, "pdf", &f, "searchable");
        let not_image = vision_reanalyze("pdf2".into(), None);
        assert!(not_image.is_err());
        assert!(not_image.unwrap_err().contains("not an image"));

        let missing = vision_reanalyze("does-not-exist".into(), None);
        assert!(missing.is_err());
    }

    #[test]
    fn reanalyze_refuses_when_the_source_file_is_missing() {
        init_test_db("missing_file");
        seed_asset("img3", None, "image", "C:/definitely/not/here.png", "searchable");
        let res = vision_reanalyze("img3".into(), None);
        assert!(res.is_err());
        assert!(res.unwrap_err().contains("missing on disk"));
    }

    /// Blocker 2: the history read returns every analysis, flags the current one,
    /// and enforces project isolation.
    #[test]
    fn history_lists_every_revision_and_flags_the_current_one() {
        init_test_db("history");
        let f = make_file("history");
        database::execute(
            "INSERT INTO projects (id, name, description, type, status, color, created_at, updated_at, project_nr) \
             VALUES ('p1','Menningarhús','','construction','active','#000',1,1,'25150001')",
            &[],
        )
        .unwrap();
        seed_asset("hist1", Some("p1"), "image", &f, "searchable");
        // Two revisions; the second is current.
        database::execute(
            "INSERT INTO asset_vision_revisions (id, asset_id, revision_seq, caption, vision_model, vision_provider, created_at) \
             VALUES ('r1','hist1',1,'fyrsta','qwen3-vl:4b-instruct','local',100)",
            &[],
        )
        .unwrap();
        database::execute(
            "INSERT INTO asset_vision_revisions (id, asset_id, revision_seq, caption, vision_model, vision_provider, created_at) \
             VALUES ('r2','hist1',2,'onnur','gemini-3.1-flash-lite','gemini',200)",
            &[],
        )
        .unwrap();
        database::execute(
            "INSERT INTO asset_vision (asset_id, caption, observations, safety_risks, visible_text, suggested_tasks, confidence, details_json, vision_model, created_at, updated_at, latest_revision_id) \
             VALUES ('hist1','onnur','[]','[]','','[]',0.9,'{}','gemini-3.1-flash-lite',200,200,'r2')",
            &[],
        )
        .unwrap();

        let v = super::vision_analysis_history("hist1".into(), Some("p1".into())).unwrap();
        assert_eq!(v["currentRevisionId"], "r2");
        assert_eq!(v["revisionCount"], 2);
        let revs = v["revisions"].as_array().unwrap();
        assert_eq!(revs.len(), 2);
        assert_eq!(revs[0]["id"], "r2");
        assert_eq!(revs[0]["isCurrent"], true);
        assert_eq!(revs[1]["id"], "r1");
        assert_eq!(revs[1]["isCurrent"], false);
        assert_eq!(revs[1]["caption"], "fyrsta", "the prior analysis is preserved");

        // A different project may not read this asset's analysis.
        let cross = super::vision_analysis_history("hist1".into(), Some("p-other".into()));
        assert!(cross.is_err());
        assert!(cross.unwrap_err().contains("different project"));
    }
}


// ============================================================================
// CHUNK SEARCH (RAG)
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct ChunkResult {
    pub id: String,
    pub asset_id: String,
    pub chunk_index: i32,
    pub text: String,
    pub token_estimate: i32,
    pub page_number: Option<i32>,
    pub section_title: Option<String>,
}

/// Search chunks by asset ID (returns all chunks for an asset, ordered)
#[command]
pub fn chunk_search(asset_id: String) -> Result<Vec<ChunkResult>, String> {
    println!("[chunk_search] Starting for asset_id: {}", asset_id);

    // Try non-blocking lock with retries - the IngestWorker holds the lock continuously
    // during document processing. For a just-uploaded doc, worker may take 10-30s to complete.
    // Retry up to 100 times with 100ms delays = 10s max wait
    for attempt in 0..100 {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_millis(100));
        }

        match database::try_get_connection() {
            Some(guard) => {
                let conn = guard
                    .as_ref()
                    .ok_or_else(|| "Database connection unavailable".to_string())?;
                let mut stmt = conn
                    .prepare(
                        r#"SELECT id, asset_id, chunk_index, text, token_estimate, page_number, section_title
                       FROM chunks WHERE asset_id = ?1 ORDER BY chunk_index"#,
                    )
                    .map_err(|e| e.to_string())?;

                let chunks = stmt
                    .query_map(rusqlite::params![asset_id], |row| {
                        Ok(ChunkResult {
                            id: row.get(0)?,
                            asset_id: row.get(1)?,
                            chunk_index: row.get(2)?,
                            text: row.get(3)?,
                            token_estimate: row.get(4)?,
                            page_number: row.get(5)?,
                            section_title: row.get(6)?,
                        })
                    })
                    .map_err(|e| e.to_string())?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|e| e.to_string())?;

                println!(
                    "[chunk_search] Found {} chunks (attempt {}/100)",
                    chunks.len(),
                    attempt + 1
                );
                return Ok(chunks);
            }
            None => {
                if attempt % 20 == 0 {
                    println!(
                        "[chunk_search] Lock unavailable, attempt {}/100",
                        attempt + 1
                    );
                }
                continue;
            }
        }
    }

    println!("[chunk_search] Could not acquire lock after 100 attempts (10s), returning empty");
    Ok(vec![])
}

/// Semantic search result from chunks
#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct SemanticSearchResult {
    pub chunk_id: String,
    pub asset_id: String,
    pub text: String,
    pub score: f64,
    pub page_number: Option<i32>,
    pub section_title: Option<String>,
    pub token_estimate: i32,
    /// How this hit was actually found: `"semantic"` (cosine over stored
    /// embeddings) or `"keyword"` (the TF fallback used when the embeddings are
    /// absent). A caller must not label a keyword hit as semantic — a restored
    /// backup deliberately excludes the derived vectors, so this is the normal
    /// state after a recovery.
    pub match_type: String,
}

/// Compute cosine similarity between two equal-length f32 vectors.
fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let dot: f32 = a.iter().zip(b.iter()).map(|(x, y)| x * y).sum();
    let norm_a: f32 = a.iter().map(|x| x * x).sum::<f32>().sqrt();
    let norm_b: f32 = b.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm_a == 0.0 || norm_b == 0.0 {
        return 0.0;
    }
    dot / (norm_a * norm_b)
}

/// Deserialize a BLOB (4 bytes per f32, little-endian) into a Vec<f32>.
fn blob_to_embedding(blob: Vec<u8>) -> Vec<f32> {
    blob.chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect()
}

/// The set of source assets that still have a document in this Notebook.
///
/// Used as the FINAL gate of a retrieval that was already running when a source
/// was deleted. The enumeration at the start of a search and the results at the
/// end are two different instants; a delete that commits between them must not
/// still be returned as evidence. This is a re-read, not a cache.
fn live_source_assets_in(kb_id: &str) -> Result<std::collections::HashSet<String>, String> {
    let rows = database::query(
        "SELECT DISTINCT json_extract(metadata, '$.assetId') \
         FROM knowledge_base_documents \
         WHERE knowledge_base_id = ?1 \
           AND json_valid(metadata) \
           AND json_extract(metadata, '$.assetId') IS NOT NULL",
        &[&kb_id],
        |r| r.get::<_, String>(0),
    )
    .map_err(|e| e.to_string())?;
    Ok(rows.into_iter().collect())
}

/// Drop any result whose asset no longer belongs to a document in this Notebook.
fn retain_live_source_results(
    kb_id: &str,
    results: Vec<SemanticSearchResult>,
) -> Result<Vec<SemanticSearchResult>, String> {
    let live = live_source_assets_in(kb_id)?;
    Ok(results
        .into_iter()
        .filter(|r| live.contains(&r.asset_id))
        .collect())
}

/// Semantic search across chunks in a knowledge base.
/// Generates a query embedding via nomic-embed-text and ranks chunks by cosine similarity.
/// Falls back to keyword TF scoring if Ollama is unavailable or no embeddings are stored.
#[command]
pub async fn knowledgebase_semantic_search(
    kb_id: String,
    query: String,
    limit: Option<i64>,
) -> Result<Vec<SemanticSearchResult>, String> {
    let limit = limit.unwrap_or(10);

    // Get all documents in the KB that have assets
    let docs = knowledgebase_list_documents(kb_id.clone())?;
    if docs.is_empty() {
        return Ok(vec![]);
    }

    // Collect all chunks across all docs
    let mut all_chunks: Vec<ChunkResult> = vec![];
    for doc in &docs {
        if let Some(ref metadata) = doc.metadata {
            if let Some(asset_id) = metadata.get("assetId").and_then(|v| v.as_str()) {
                let chunks = chunk_search(asset_id.to_string())?;
                all_chunks.extend(chunks);
            }
        }
    }

    if all_chunks.is_empty() {
        return Ok(vec![]);
    }

    // --- Attempt dual cosine similarity search (chunk embeddings + question embeddings) ---
    if let Ok(query_embedding) = crate::ingest_worker::generate_embedding(&query).await {
        if !query_embedding.is_empty() {
            // Map: chunk_id → best score across both sources
            let mut best_score: std::collections::HashMap<String, f64> =
                std::collections::HashMap::new();

            // Build a set of valid chunk IDs for this KB
            let chunk_ids: std::collections::HashSet<String> =
                all_chunks.iter().map(|c| c.id.clone()).collect();

            // ── Pass 1: chunk embeddings ─────────────────────────────────────
            for chunk in &all_chunks {
                let embedding_blob: Option<Vec<u8>> = {
                    let guard = database::get_connection();
                    let conn = guard.as_ref().ok_or("Database not initialized")?;
                    conn.query_row(
                        "SELECT embedding FROM chunk_embeddings WHERE chunk_id = ?1",
                        rusqlite::params![chunk.id],
                        |row| row.get(0),
                    )
                    .ok()
                };

                if let Some(blob) = embedding_blob {
                    let chunk_embedding = blob_to_embedding(blob);
                    if !chunk_embedding.is_empty() {
                        let score = cosine_similarity(&query_embedding, &chunk_embedding) as f64;
                        if score > 0.30 {
                            let entry = best_score.entry(chunk.id.clone()).or_insert(0.0);
                            if score > *entry {
                                *entry = score;
                            }
                        }
                    }
                }
            }

            // ── Pass 2: question embeddings (boosted 1.1×, capped 1.0) ──────
            // Fetch all (chunk_id, question_embedding) pairs for our chunk set.
            // We batch by IN clause; SQLite handles up to 999 params so chunk in groups.
            let chunk_id_list: Vec<String> = chunk_ids.iter().cloned().collect();
            for batch in chunk_id_list.chunks(200) {
                let placeholders = batch
                    .iter()
                    .enumerate()
                    .map(|(i, _)| format!("?{}", i + 1))
                    .collect::<Vec<_>>()
                    .join(",");
                let sql = format!(
                    "SELECT cq.chunk_id, qe.embedding \
                     FROM question_embeddings qe \
                     JOIN chunk_questions cq ON cq.id = qe.question_id \
                     WHERE cq.chunk_id IN ({})",
                    placeholders
                );
                let guard = database::get_connection();
                let conn = guard.as_ref().ok_or("Database not initialized")?;
                let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
                let params_vec: Vec<&dyn rusqlite::ToSql> =
                    batch.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
                let rows: Vec<(String, Vec<u8>)> = stmt
                    .query_map(params_vec.as_slice(), |row| {
                        Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?))
                    })
                    .map_err(|e| e.to_string())?
                    .filter_map(|r| r.ok())
                    .collect();

                for (cid, blob) in rows {
                    let q_embedding = blob_to_embedding(blob);
                    if q_embedding.is_empty() {
                        continue;
                    }
                    let raw = cosine_similarity(&query_embedding, &q_embedding) as f64;
                    // 10% boost for question match — questions are closer in form to user queries
                    let boosted = (raw * 1.1_f64).min(1.0_f64);
                    if boosted > 0.30 {
                        let entry = best_score.entry(cid).or_insert(0.0);
                        if boosted > *entry {
                            *entry = boosted;
                        }
                    }
                }
            }

            // ── Merge: build final results from best_score map ───────────────
            if !best_score.is_empty() {
                let chunk_map: std::collections::HashMap<String, &ChunkResult> =
                    all_chunks.iter().map(|c| (c.id.clone(), c)).collect();

                let mut results: Vec<SemanticSearchResult> = best_score
                    .into_iter()
                    .filter_map(|(cid, score)| {
                        chunk_map.get(&cid).map(|chunk| SemanticSearchResult {
                            chunk_id: chunk.id.clone(),
                            asset_id: chunk.asset_id.clone(),
                            text: chunk.text.clone(),
                            score,
                            page_number: chunk.page_number,
                            section_title: chunk.section_title.clone(),
                            token_estimate: chunk.token_estimate,
                            match_type: "semantic".to_string(),
                        })
                    })
                    .collect();

                results.sort_by(|a, b| {
                    b.score
                        .partial_cmp(&a.score)
                        .unwrap_or(std::cmp::Ordering::Equal)
                });
                let results = retain_live_source_results(&kb_id, results)?;
                return Ok(results.into_iter().take(limit as usize).collect());
            }
        }
    }

    // --- Keyword fallback: TF-like scoring ---
    let keywords = retrieval_keyword_tokens(&query);

    if keywords.is_empty() {
        return Ok(vec![]);
    }

    let mut all_results: Vec<SemanticSearchResult> = vec![];
    for chunk in &all_chunks {
        let chunk_lower = chunk.text.to_lowercase();
        let mut score = 0.0f64;

        for keyword in &keywords {
            if chunk_lower.contains(keyword) {
                score += 1.0;
                if chunk
                    .section_title
                    .as_ref()
                    .map(|t| t.to_lowercase().contains(keyword))
                    .unwrap_or(false)
                {
                    score += 2.0;
                }
            }
        }

        if score > 0.0 {
            let length_factor = (chunk.text.len() as f64 / 500.0).max(1.0);
            score /= length_factor;
            all_results.push(SemanticSearchResult {
                chunk_id: chunk.id.clone(),
                asset_id: chunk.asset_id.clone(),
                text: chunk.text.clone(),
                score,
                page_number: chunk.page_number,
                section_title: chunk.section_title.clone(),
                token_estimate: chunk.token_estimate,
                match_type: "keyword".to_string(),
            });
        }
    }

    all_results.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let all_results = retain_live_source_results(&kb_id, all_results)?;
    Ok(all_results.into_iter().take(limit as usize).collect())
}


// ============================================================================
// UNIT TESTS — pure functions: cosine_similarity, blob_to_embedding
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    /// 2026-11-11 — repeated same-name outputs must not overwrite earlier bytes.
    /// The reported failure: two image revisions both stored as
    /// "Ljósmynd - merkt.png"; the second replaced the first while both document
    /// rows pointed at that path. The display name is not a storage identity.
    #[test]
    fn library_write_never_overwrites_an_existing_file() {
        let dir = std::env::temp_dir().join(format!("gn-library-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = write_unique_library_file(&dir, "Ljósmynd - merkt.png", b"first").unwrap();
        let second = write_unique_library_file(&dir, "Ljósmynd - merkt.png", b"second").unwrap();
        assert_ne!(first.0, second.0);
        assert_eq!(std::fs::read(&first.0).unwrap(), b"first");
        assert_eq!(std::fs::read(&second.0).unwrap(), b"second");
        assert_eq!(first.1, "Ljósmynd - merkt.png");
        assert_eq!(second.1, "Ljósmynd - merkt (2).png");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn library_write_stays_inside_its_own_folder() {
        let dir = std::env::temp_dir().join(format!("gn-library-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let (path, name) = write_unique_library_file(&dir, "../../escape.png", b"x").unwrap();
        assert_eq!(path.parent(), Some(dir.as_path()));
        assert!(!name.contains('/') && !name.contains('\\'));
        assert!(path.is_file());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The Notebook DOCX extractor used to scan for `"<w:t"`, which also matches
    /// `<w:tblPr>`, `<w:tblStyle>`, `<w:tcPr>` and `<w:rPr>`. On a table-bearing
    /// document the stored text was the visible paragraph plus raw OOXML, and
    /// retrieval returned those fragments to Atlas as evidence. This is the
    /// exact shape of the live G9 documents (`<w:tblPr><w:tblStyle w:val=…`).
    #[test]
    fn docx_extraction_never_stores_raw_ooxml() {
        use std::io::Write;
        use zip::write::FileOptions;

        let xml = concat!(
            "<w:document><w:body>",
            "<w:tbl><w:tblPr><w:tblStyle w:val=\"TableGrid\"/><w:tblW w:w=\"0\"/></w:tblPr>",
            "<w:tr><w:tc><w:tcPr><w:tcW w:w=\"5000\"/></w:tcPr>",
            "<w:p><w:pPr><w:pStyle w:val=\"Normal\"/></w:pPr>",
            "<w:r><w:rPr><w:b/></w:rPr><w:t>Verkþáttur</w:t></w:r></w:p>",
            "</w:tc><w:tc><w:p><w:r><w:t>Ábyrgð</w:t></w:r></w:p></w:tc></w:tr>",
            "<w:tr><w:tc><w:p><w:r><w:t>Skiladagur</w:t></w:r></w:p></w:tc>",
            "<w:tc><w:p><w:r><w:t>2026-10-27</w:t></w:r></w:p></w:tc></w:tr></w:tbl>",
            "<w:p><w:r><w:t>Lokaorð</w:t></w:r></w:p>",
            "</w:body></w:document>"
        );

        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut buf);
            let opts: FileOptions<()> = FileOptions::default();
            zip.start_file("[Content_Types].xml", opts).unwrap();
            zip.write_all(b"<Types/>").unwrap();
            zip.start_file("word/document.xml", opts).unwrap();
            zip.write_all(xml.as_bytes()).unwrap();
            zip.finish().unwrap();
        }

        let mut path = std::env::temp_dir();
        path.push(format!("gn_docx_extract_test_{}.docx", uuid::Uuid::new_v4()));
        std::fs::write(&path, buf.into_inner()).unwrap();
        let text = extract_docx_text(&path).expect("DOCX should extract");
        let _ = std::fs::remove_file(&path);

        assert!(text.contains("Verkþáttur"), "{}", text);
        assert!(text.contains("Ábyrgð"), "{}", text);
        assert!(text.contains("Skiladagur"), "{}", text);
        assert!(text.contains("2026-10-27"), "a date must survive: {}", text);
        assert!(text.contains("Lokaorð"), "{}", text);
        // Order is the document's order: table rows first, then the paragraph.
        assert!(
            text.find("Verkþáttur").unwrap() < text.find("Lokaorð").unwrap(),
            "document order was not preserved: {}",
            text
        );
        assert!(
            text.find("Skiladagur").unwrap() < text.find("Lokaorð").unwrap(),
            "table rows were not kept before the following paragraph: {}",
            text
        );
        assert!(
            !text.contains("<w:"),
            "raw OOXML leaked into document text: {}",
            text
        );
        assert!(!text.contains("tblPr"), "{}", text);
        assert!(!text.contains("tcPr"), "{}", text);
        assert!(!text.contains("rPr"), "{}", text);
    }

    /// Legacy rows imported before the DOCX fix still contain raw OOXML.
    /// Retrieval must score and excerpt readable text, never markup. The live
    /// query "Hönnunarfundur 006" scored old tables because their rsid
    /// attributes contain "006".
    #[test]
    fn retrieval_text_strips_ooxml_but_not_ordinary_prose() {
        let polluted = concat!(
            "Verkefnalýsing\n",
            "<w:tblPr><w:tblStyle w:val=\"TableGrid\"/><w:tblW w:w=\"0\"/></w:tblPr>\n",
            "<w:tr><w:tc><w:tcPr><w:tcW w:w=\"5000\"/></w:tcPr>Hönnunarfundur 006</w:tc></w:tr>\n"
        );
        let cleaned = retrieval_text(polluted);
        assert!(cleaned.contains("Verkefnalýsing"), "{}", cleaned);
        assert!(cleaned.contains("Hönnunarfundur 006"), "{}", cleaned);
        assert!(!cleaned.contains("<w:"), "{}", cleaned);
        assert!(!cleaned.contains("tblPr"), "{}", cleaned);
        assert!(!cleaned.contains("tcPr"), "{}", cleaned);
        assert!(
            !cleaned.contains("w:val"),
            "an attribute leaked into retrieval text: {}",
            cleaned
        );

        // Ordinary comparison prose is not markup.
        assert_eq!(retrieval_text("fall a < b, c > d"), "fall a < b, c > d");
        // An unclosed tag fragment is dropped rather than shown as text.
        assert_eq!(retrieval_text("text <w:tblPr rest"), "text ");
    }

    /// A chunked document may be skipped by the legacy keyword branch only when
    /// the query does not NAME it, and a document already represented by its
    /// OWN chunk is always skipped. The newer G9 meetings are chunked PDFs; the
    /// older table-heavy DOCX files are legacy text and dominated the top 10.
    #[test]
    fn a_named_document_is_never_starved_by_a_chunk_hit() {
        // Already represented by its own chunk: dedupe wins even when named.
        assert!(keyword_branch_may_skip(true, true, true, true));
        assert!(keyword_branch_may_skip(true, false, false, true));
        // NOT represented: a named chunked document is still reachable.
        assert!(!keyword_branch_may_skip(false, true, true, true));
        // NOT represented, unnamed, chunks, other hits: not relevant.
        assert!(keyword_branch_may_skip(false, true, true, false));
        // No prior results: always search the legacy text.
        assert!(!keyword_branch_may_skip(false, false, true, false));
        assert!(!keyword_branch_may_skip(false, true, false, false));
    }

    /// A short digit-bearing token is a meeting/document number; a bare single
    /// digit is not, because it would match almost every document.
    #[test]
    fn short_numeric_identifiers_are_keywords_but_a_bare_digit_is_not() {
        assert!(is_keyword_token("006"));
        assert!(is_keyword_token("005"));
        assert!(is_keyword_token("g9"));
        assert!(is_keyword_token("2026"));
        assert!(!is_keyword_token("6"));
        assert!(!is_keyword_token("nr"));
        assert!(!is_keyword_token("a"));
    }

    /// A normal question ends with punctuation. The keyword fallback must search
    /// the WORD, not the word plus `?`, or a text-only source is reported as
    /// having no relevant documents whenever the user asks a question.
    #[test]
    fn keyword_fallback_strips_question_punctuation() {
        let tokens = retrieval_keyword_tokens("Hvað segja skjölin um kjallara?");
        assert!(tokens.contains(&"kjallara".to_string()));
        assert!(!tokens.iter().any(|token| token.ends_with('?')));
        // Icelandic letters survive the split.
        let icelandic = retrieval_keyword_tokens("Hönnunarfundur 007 — brunahólfun");
        assert!(icelandic.contains(&"hönnunarfundur".to_string()));
        assert!(icelandic.contains(&"brunahólfun".to_string()));
    }

    /// The repair flag comes from the SAME scan that strips the markup, so a
    /// readable legacy passage can never be presented as a clean extraction.
    #[test]
    fn legacy_markup_repair_is_reported() {
        let (clean, had_markup) = retrieval_text_with_flag("Venjulegur texti");
        assert_eq!(clean, "Venjulegur texti");
        assert!(!had_markup);

        let (cleaned, had_markup) =
            retrieval_text_with_flag("<w:tblPr><w:t>Verkþáttur</w:t></w:tblPr>");
        assert!(had_markup, "raw OOXML must be reported");
        assert!(cleaned.contains("Verkþáttur"), "{}", cleaned);
        assert!(!cleaned.contains("<w:"), "{}", cleaned);
    }

    /// A restored backup carries the document text and chunks but NOT the
    /// derived embeddings, so retrieval falls back to keyword matching. The
    /// description the model is shown must say so — never "semantic search"
    /// when no vector was compared.
    #[test]
    fn a_keyword_fallback_is_never_announced_as_semantic_search() {
        let keyword = retrieval_info(false, true, false, false);
        assert!(
            keyword.contains("keyword search over indexed document chunks"),
            "{}",
            keyword
        );
        assert!(
            !keyword.contains("semantic chunk search"),
            "a keyword hit must not be described as semantic: {}",
            keyword
        );

        assert!(retrieval_info(true, false, false, false).contains("semantic chunk search"));
        assert_eq!(retrieval_info(false, false, true, false), "No matches found.");
        assert!(retrieval_info(false, false, false, false).contains("legacy keyword"));
        // A mixed notebook must SAY it searched both: claiming every hit was
        // semantic is a false description of a keyword passage.
        let mixed = retrieval_info(true, false, false, true);
        assert!(mixed.contains("plus keyword search over text documents"), "{}", mixed);
        // Embeddings absent (the normal state after a restore) but the notebook
        // holds chunked AND text sources: both keyword methods ran, and the
        // label must not present the result set as chunk-only.
        let mixed_keyword = retrieval_info(false, true, false, true);
        assert!(
            mixed_keyword.contains("indexed document chunks plus keyword search over text documents"),
            "{}",
            mixed_keyword
        );
    }

    /// The legacy branch used to hand the model the first 200 characters of the
    /// document, which on a real brief is the title and nothing else. The
    /// passage that actually matched must be in the evidence, and the cut must
    /// stay on a character boundary for Icelandic text.
    #[test]
    fn a_keyword_hit_shows_the_passage_that_matched() {
        let opening = "North Harbor Development - Project Brief. ".repeat(20);
        let content = format!(
            "{}The tender issue date is 2027-07-01 in the requirements register, \
             while the brief says 2027-06-15. Þetta er mikilvæg ákvörðun.",
            opening
        );
        let excerpt = keyword_excerpt(&content, &["tender".to_string()], 200);
        assert!(excerpt.contains("2027-07-01"), "{}", excerpt);
        assert!(excerpt.contains("2027-06-15"), "{}", excerpt);
        // The opening paragraph was not the answer; a long document must not
        // return it as the only evidence.
        assert!(excerpt.len() < content.len());
    }

    /// Fourth-gate M2 — a durable execution attestation is looked up by its
    /// own id. Reading only the newest N rows would report an older, valid
    /// record as absent and fail a legitimate restore closed for the wrong
    /// reason.
    #[test]
    fn an_execution_attestation_is_read_by_id_not_only_by_recency() {
        let path = std::env::temp_dir().join(format!(
            "gn_agent_log_{}_{}.db",
            "by_id",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&path);
        crate::database::init_database(path.to_str().unwrap()).expect("init db");
        {
            let guard = crate::database::get_connection();
            let conn = guard.as_ref().expect("connection");
            conn.execute(
                "INSERT INTO agent_action_log
                   (id, timestamp, project_id, project_name, goal_id, tool_name,
                    args_summary, result, result_summary, related_task_id, reasoning)
                 VALUES (?1, 1, 'p-1', 'Project', 'jarvis:run-1', 'publish_artifact',
                         '{\"runId\":\"run-1\"}', 'applied', 'ok', NULL, '')",
                rusqlite::params!["jarvis-exec:approval-1"],
            )
            .expect("insert");
        }
        let found = agent_log_list(None, Some(10), Some("jarvis-exec:approval-1".into()))
            .expect("lookup by id");
        assert_eq!(found.len(), 1);
        assert_eq!(found[0]["id"], "jarvis-exec:approval-1");
        assert!(agent_log_list(None, Some(10), Some("jarvis-exec:other".into()))
            .expect("miss")
            .is_empty());
        let _ = std::fs::remove_file(&path);
    }

    /// Fifth gate — the generic newest-1000 retention policy must not evict a
    /// JARVIS execution attestation. An evicted attestation turns a real,
    /// verified write into "unverifiable" on the next restart, and the run then
    /// (correctly) fails closed for the wrong reason.
    #[test]
    fn retention_keeps_jarvis_attestations() {
        let path = std::env::temp_dir().join(format!(
            "gn_agent_log_{}_{}.db",
            "retention",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&path);
        crate::database::init_database(path.to_str().unwrap()).expect("init db");
        {
            let guard = crate::database::get_connection();
            let conn = guard.as_ref().expect("connection");
            for i in 0..1000_i64 {
                conn.execute(
                    "INSERT INTO agent_action_log
                       (id, timestamp, project_id, project_name, goal_id, tool_name,
                        args_summary, result, result_summary, related_task_id, reasoning)
                     VALUES (?1, ?2, 'p-1', 'Project', 'goal', 'create_task', '{}', 'success', 'ok', NULL, '')",
                    rusqlite::params![format!("ordinary-{i}"), i + 1],
                )
                .expect("insert ordinary");
            }
            // The attestation is the OLDEST row, exactly the one the generic
            // trim would remove first.
            conn.execute(
                "INSERT INTO agent_action_log
                   (id, timestamp, project_id, project_name, goal_id, tool_name,
                    args_summary, result, result_summary, related_task_id, reasoning)
                 VALUES ('jarvis-action:run-1:step-1', 0, 'p-1', 'Project', 'jarvis:run-1',
                         'create_task', '{\"runId\":\"run-1\"}', 'applied', 'ok', NULL, '')",
                [],
            )
            .expect("insert attestation");
        }
        agent_log_add(AgentLogEntryInput {
            id: "ordinary-new".into(),
            timestamp: 2000,
            project_id: "p-1".into(),
            project_name: "Project".into(),
            goal_id: "goal".into(),
            tool_name: "create_task".into(),
            args_summary: "{}".into(),
            result: "success".into(),
            result_summary: "ok".into(),
            related_task_id: None,
            reasoning: String::new(),
        })
        .expect("add ordinary row");
        let kept = agent_log_list(
            None,
            Some(10),
            Some("jarvis-action:run-1:step-1".into()),
        )
        .expect("lookup attestation");
        assert_eq!(kept.len(), 1, "the JARVIS attestation must survive retention");
        assert_eq!(kept[0]["result"], "applied");
        let _ = std::fs::remove_file(&path);
    }

    /// The relevance sort in `knowledgebase_query`, pinned.
    ///
    /// It read `as_i64()` on a field holding a cosine similarity, which returns
    /// `None` for a float — so every comparison was `0.cmp(&0)` and the results
    /// kept their insertion order. The passage the model was shown first was not
    /// the most relevant one, and the "top 10" handed to it was an arbitrary ten.
    fn sort_by_score(results: &mut Vec<serde_json::Value>) {
        results.sort_by(|a, b| {
            let bs = b["score"].as_f64().unwrap_or(0.0);
            let as_ = a["score"].as_f64().unwrap_or(0.0);
            bs.partial_cmp(&as_).unwrap_or(std::cmp::Ordering::Equal)
        });
    }

    #[test]
    fn semantic_scores_sort_by_relevance_not_insertion_order() {
        let mut results = vec![
            serde_json::json!({ "name": "weak",   "score": 0.41_f64 }),
            serde_json::json!({ "name": "best",   "score": 0.93_f64 }),
            serde_json::json!({ "name": "middle", "score": 0.67_f64 }),
        ];

        // The old comparator, for contrast: `as_i64()` is None for all three, so
        // this assertion documents that it could not order them at all.
        for r in &results {
            assert_eq!(
                r["score"].as_i64(),
                None,
                "a cosine similarity is not an i64 — this is why the old sort was a no-op"
            );
        }

        sort_by_score(&mut results);

        let order: Vec<&str> = results
            .iter()
            .map(|r| r["name"].as_str().unwrap_or(""))
            .collect();
        assert_eq!(order, vec!["best", "middle", "weak"]);
    }

    #[test]
    fn legacy_integer_keyword_scores_still_sort() {
        // The keyword fallback puts a hit COUNT in the same field. `as_f64`
        // has to keep working for it, or fixing semantic search breaks legacy.
        let mut results = vec![
            serde_json::json!({ "name": "one", "score": 1 }),
            serde_json::json!({ "name": "five", "score": 5 }),
            serde_json::json!({ "name": "three", "score": 3 }),
        ];

        sort_by_score(&mut results);

        let order: Vec<&str> = results
            .iter()
            .map(|r| r["name"].as_str().unwrap_or(""))
            .collect();
        assert_eq!(order, vec!["five", "three", "one"]);
    }

    #[test]
    fn a_missing_score_does_not_panic_or_win() {
        let mut results = vec![
            serde_json::json!({ "name": "scored", "score": 0.5_f64 }),
            serde_json::json!({ "name": "unscored" }),
        ];

        sort_by_score(&mut results);

        assert_eq!(results[0]["name"].as_str(), Some("scored"));
    }

    // ── XLSX extraction ──────────────────────────────────────────────────────
    //
    // The extractor read `xl/worksheets/sheet1.xml` and nothing else, so a
    // multi-sheet workbook silently contributed one sheet. On the real
    // Menningarhúsið files that is most of the content: the Verklýsinga- og
    // verðskrá has four sheets and only the first was indexed, and the Rafkerfi
    // kostnaðaráætlun keeps its per-building split on a second sheet ("Deilt á
    // hús") that was dropped entirely.

    /// Build a minimal but REAL .xlsx in memory: the parser is fed the same
    /// structure Excel writes, not a convenient simplification.
    fn make_xlsx(sheets: &[(&str, &str)], shared: &[&str]) -> std::path::PathBuf {
        use std::io::Write;
        use zip::write::FileOptions;

        let path = std::env::temp_dir().join(format!("gnn_test_{}.xlsx", uuid::Uuid::new_v4()));
        let file = std::fs::File::create(&path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let opts: FileOptions<()> = FileOptions::default();

        let mut wb = String::from("<workbook><sheets>");
        let mut rels = String::from("<Relationships>");
        for (i, (name, _)) in sheets.iter().enumerate() {
            wb.push_str(&format!(
                "<sheet name=\"{}\" sheetId=\"{}\" r:id=\"rId{}\"/>",
                name, i + 1, i + 1
            ));
            rels.push_str(&format!(
                "<Relationship Id=\"rId{}\" Target=\"worksheets/sheet{}.xml\"/>",
                i + 1,
                i + 1
            ));
        }
        wb.push_str("</sheets></workbook>");
        rels.push_str("</Relationships>");

        zip.start_file("xl/workbook.xml", opts).unwrap();
        zip.write_all(wb.as_bytes()).unwrap();
        zip.start_file("xl/_rels/workbook.xml.rels", opts).unwrap();
        zip.write_all(rels.as_bytes()).unwrap();

        if !shared.is_empty() {
            let mut ss = String::from("<sst>");
            for s in shared {
                ss.push_str(&format!("<si><t>{}</t></si>", s));
            }
            ss.push_str("</sst>");
            zip.start_file("xl/sharedStrings.xml", opts).unwrap();
            zip.write_all(ss.as_bytes()).unwrap();
        }

        for (i, (_, body)) in sheets.iter().enumerate() {
            zip.start_file(format!("xl/worksheets/sheet{}.xml", i + 1), opts)
                .unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        path
    }

    /// One row of inline-string cells.
    fn row_of(r: usize, cells: &[&str]) -> String {
        let mut s = format!("<row r=\"{}\">", r);
        for (i, v) in cells.iter().enumerate() {
            let col = (b'A' + i as u8) as char;
            s.push_str(&format!(
                "<c r=\"{}{}\" t=\"inlineStr\"><is><t>{}</t></is></c>",
                col, r, v
            ));
        }
        s.push_str("</row>");
        s
    }

    fn sheet_xml(rows: &[String]) -> String {
        format!("<worksheet><sheetData>{}</sheetData></worksheet>", rows.join(""))
    }

    #[test]
    fn reads_every_sheet_not_only_the_first() {
        let s1 = sheet_xml(&[row_of(1, &["Verkþáttur", "Verð"]), row_of(2, &["Stálvirki", "63053090"])]);
        let s2 = sheet_xml(&[row_of(1, &["Hús", "Hlutur"]), row_of(2, &["Varðveisluhús", "23317168"])]);
        let path = make_xlsx(&[("Safnblað", s1.as_str()), ("Deilt á hús", s2.as_str())], &[]);

        let text = extract_xlsx_text(&path).unwrap();
        // The bug: everything below this line used to be missing.
        assert!(text.contains("Deilt á hús"), "second sheet name missing:\n{}", text);
        assert!(text.contains("Varðveisluhús"), "second sheet content missing:\n{}", text);
        assert!(text.contains("Safnblað"));
        assert!(text.contains("Stálvirki"));
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn names_each_sheet_so_a_retrieved_chunk_says_where_it_came_from() {
        let s1 = sheet_xml(&[row_of(1, &["A"])]);
        let path = make_xlsx(&[("Verðskrá", s1.as_str())], &[]);
        let text = extract_xlsx_text(&path).unwrap();
        assert!(text.contains("## Verðskrá"), "sheet heading missing:\n{}", text);
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn resolves_shared_strings_including_icelandic() {
        let rows = vec![format!(
            "<row r=\"1\"><c r=\"A1\" t=\"s\"><v>0</v></c><c r=\"B1\" t=\"s\"><v>1</v></c></row>"
        )];
        let s1 = sheet_xml(&rows);
        let path = make_xlsx(&[("Blað", s1.as_str())], &["Snjóbræðslukerfi", "Vatnsúðakerfi"]);
        let text = extract_xlsx_text(&path).unwrap();
        assert!(text.contains("Snjóbræðslukerfi"), "{}", text);
        assert!(text.contains("Vatnsúðakerfi"), "{}", text);
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn joins_rich_text_runs_into_one_shared_string() {
        // A rich-text <si> holds several <t> runs. Pushing each run as its own
        // entry shifts every later index, so every cell after it is mislabelled.
        let ss = "<sst><si><t>Menningar</t><t>húsið</t></si><si><t>Lagnir</t></si></sst>";
        let rows = vec![
            "<row r=\"1\"><c r=\"A1\" t=\"s\"><v>0</v></c><c r=\"B1\" t=\"s\"><v>1</v></c></row>".to_string(),
        ];
        let s1 = sheet_xml(&rows);

        use std::io::Write;
        use zip::write::FileOptions;
        let path = std::env::temp_dir().join(format!("gnn_rt_{}.xlsx", uuid::Uuid::new_v4()));
        let f = std::fs::File::create(&path).unwrap();
        let mut zip = zip::ZipWriter::new(f);
        let opts: FileOptions<()> = FileOptions::default();
        zip.start_file("xl/workbook.xml", opts).unwrap();
        zip.write_all(b"<workbook><sheets><sheet name=\"S\" r:id=\"rId1\"/></sheets></workbook>").unwrap();
        zip.start_file("xl/_rels/workbook.xml.rels", opts).unwrap();
        zip.write_all(b"<Relationships><Relationship Id=\"rId1\" Target=\"worksheets/sheet1.xml\"/></Relationships>").unwrap();
        zip.start_file("xl/sharedStrings.xml", opts).unwrap();
        zip.write_all(ss.as_bytes()).unwrap();
        zip.start_file("xl/worksheets/sheet1.xml", opts).unwrap();
        zip.write_all(s1.as_bytes()).unwrap();
        zip.finish().unwrap();

        let text = extract_xlsx_text(&path).unwrap();
        assert!(text.contains("Menningarhúsið"), "runs not joined:\n{}", text);
        assert!(text.contains("Lagnir"), "index shifted:\n{}", text);
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn decodes_xml_entities() {
        let s1 = sheet_xml(&[row_of(1, &["Lagnir &amp; loftr&#230;sing".replace("&#230;", "æ").as_str()])]);
        let path = make_xlsx(&[("S", s1.as_str())], &[]);
        let text = extract_xlsx_text(&path).unwrap();
        assert!(text.contains("Lagnir & loftræsing"), "entity not decoded:\n{}", text);
        assert!(!text.contains("&amp;"));
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn places_cells_at_their_real_column_even_when_some_are_empty() {
        // A row that skips B must not shift C left into B's place — that is how a
        // quantity ends up read as a unit price.
        let row = "<row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t>code</t></is></c>\
                   <c r=\"C1\" t=\"inlineStr\"><is><t>qty</t></is></c></row>";
        let s1 = sheet_xml(&[row.to_string()]);
        let path = make_xlsx(&[("S", s1.as_str())], &[]);
        let text = extract_xlsx_text(&path).unwrap();
        let header = text.lines().find(|l| l.contains("code")).unwrap();
        // code | (blank) | qty
        assert!(header.contains("code |  | qty"), "columns shifted: {:?}", header);
        std::fs::remove_file(path).ok();
    }

    /// Drill: run the extractor over REAL workbooks.
    ///
    /// Synthetic fixtures prove the mechanism; only real files prove the result,
    /// which is the same reason `restore_drill` exists. Point it at a folder of
    /// .xlsx and read what comes out:
    ///
    ///   GNN_XLSX_DIR=/path/to/folder cargo test xlsx_drill -- --ignored --nocapture
    #[test]
    #[ignore]
    fn xlsx_drill() {
        let dir = match std::env::var("GNN_XLSX_DIR") {
            Ok(d) => d,
            Err(_) => {
                println!("set GNN_XLSX_DIR to a folder of .xlsx files");
                return;
            }
        };

        let mut any = false;
        for entry in std::fs::read_dir(&dir).expect("cannot read GNN_XLSX_DIR") {
            let path = entry.unwrap().path();
            if path.extension().and_then(|e| e.to_str()) != Some("xlsx") {
                continue;
            }
            any = true;
            let name = path.file_name().unwrap().to_string_lossy().to_string();
            match extract_xlsx_text(&path) {
                Ok(text) => {
                    let sheets: Vec<&str> = text
                        .lines()
                        .filter(|l| l.starts_with("## "))
                        .map(|l| l.trim_start_matches("## "))
                        .collect();
                    println!(
                        "\n=== {}\n    {} chars, {} sheet(s): {}",
                        name,
                        text.chars().count(),
                        sheets.len(),
                        sheets.join(" | ")
                    );
                    // The defect this replaced: one sheet, whatever the workbook held.
                    assert!(!text.trim().is_empty(), "{} extracted nothing", name);
                }
                Err(e) => println!("\n=== {}\n    EXTRACTION FAILED: {}", name, e),
            }
        }
        assert!(any, "no .xlsx files found in {}", dir);
    }

    #[test]
    fn an_unreadable_file_is_an_error_not_silent_emptiness() {
        let path = std::env::temp_dir().join("gnn_not_a_workbook.xlsx");
        std::fs::write(&path, b"this is not a zip").unwrap();
        assert!(extract_xlsx_text(&path).is_err());
        std::fs::remove_file(path).ok();
    }

    #[test]
    fn test_cosine_similarity_identical_vectors() {
        let a = vec![1.0_f32, 0.0, 0.0];
        let score = cosine_similarity(&a, &a);
        assert!(
            (score - 1.0).abs() < 1e-6,
            "identical vectors should give score 1.0, got {}",
            score
        );
    }

    #[test]
    fn test_cosine_similarity_orthogonal_vectors() {
        let a = vec![1.0_f32, 0.0, 0.0];
        let b = vec![0.0_f32, 1.0, 0.0];
        let score = cosine_similarity(&a, &b);
        assert!(
            score.abs() < 1e-6,
            "orthogonal vectors should give score 0.0, got {}",
            score
        );
    }

    #[test]
    fn test_cosine_similarity_opposite_vectors() {
        let a = vec![1.0_f32, 0.0, 0.0];
        let b = vec![-1.0_f32, 0.0, 0.0];
        let score = cosine_similarity(&a, &b);
        assert!(
            (score + 1.0).abs() < 1e-6,
            "opposite vectors should give -1.0, got {}",
            score
        );
    }

    #[test]
    fn test_cosine_similarity_empty_returns_zero() {
        let a: Vec<f32> = vec![];
        let b: Vec<f32> = vec![];
        assert_eq!(cosine_similarity(&a, &b), 0.0);
    }

    #[test]
    fn test_cosine_similarity_mismatched_lengths() {
        let a = vec![1.0_f32, 0.0];
        let b = vec![1.0_f32, 0.0, 0.0];
        assert_eq!(cosine_similarity(&a, &b), 0.0);
    }

    #[test]
    fn test_blob_roundtrip_little_endian() {
        let original = vec![0.5_f32, -1.2, 3.14159, 0.0, -0.0001];
        let blob: Vec<u8> = original
            .iter()
            .flat_map(|f| f.to_le_bytes().to_vec())
            .collect();
        let recovered = blob_to_embedding(blob);
        assert_eq!(recovered.len(), original.len());
        for (a, b) in original.iter().zip(recovered.iter()) {
            assert!((a - b).abs() < 1e-7, "roundtrip mismatch: {} != {}", a, b);
        }
    }

    #[test]
    fn test_blob_to_embedding_truncates_partial_bytes() {
        // 9 bytes — only 2 complete f32s (8 bytes); last byte ignored
        let mut blob = vec![0u8; 9];
        blob[0..4].copy_from_slice(&1.0_f32.to_le_bytes());
        blob[4..8].copy_from_slice(&2.0_f32.to_le_bytes());
        let result = blob_to_embedding(blob);
        assert_eq!(result.len(), 2);
        assert!((result[0] - 1.0).abs() < 1e-7);
        assert!((result[1] - 2.0).abs() < 1e-7);
    }

    #[test]
    fn test_cosine_similarity_normalized_close_vectors() {
        // Two unit vectors with small angle — should give high similarity
        let angle: f32 = 0.1_f32;
        let a = vec![angle.cos(), angle.sin()];
        let b = vec![1.0_f32, 0.0];
        let score = cosine_similarity(&a, &b);
        assert!(
            score > 0.99,
            "close vectors should score > 0.99, got {}",
            score
        );
    }
}

/// Resolve the project-scoped notebook a cost estimate belongs to, creating it
/// (and its project link) in ONE transaction when it does not exist.
///
/// Ownership is scoped by the estimate's project. A same-named notebook linked
/// to a DIFFERENT project is never reused — two projects can legitimately hold
/// the same notebook name. An unlinked same-name notebook is adopted (linked)
/// rather than duplicated, so a legacy manual notebook is not orphaned. With no
/// project, only an unlinked notebook is eligible.
fn resolve_or_create_cost_estimate_notebook(
    kb_name: &str,
    project_id: Option<&str>,
    project_name: &str,
) -> Result<(String, bool), String> {
    database::with_transaction(|conn| {
        let now = chrono::Utc::now().timestamp_millis();

        let existing: Option<String> = match project_id {
            Some(pid) => {
                let linked = conn
                    .query_row(
                        "SELECT kb.id FROM knowledge_bases kb
                         JOIN project_knowledge_bases pkb ON pkb.knowledge_base_id = kb.id
                         WHERE kb.name = ?1 AND pkb.project_id = ?2
                         ORDER BY kb.updated_at DESC LIMIT 1",
                        params![kb_name, pid],
                        |row| row.get::<_, String>(0),
                    )
                    .optional()
                    .map_err(|e| e.to_string())?;
                match linked {
                    Some(id) => Some(id),
                    None => conn
                        .query_row(
                            "SELECT kb.id FROM knowledge_bases kb
                             WHERE kb.name = ?1
                               AND NOT EXISTS (
                                   SELECT 1 FROM project_knowledge_bases p
                                   WHERE p.knowledge_base_id = kb.id
                               )
                             ORDER BY kb.updated_at DESC LIMIT 1",
                            params![kb_name],
                            |row| row.get::<_, String>(0),
                        )
                        .optional()
                        .map_err(|e| e.to_string())?,
                }
            }
            None => conn
                .query_row(
                    "SELECT kb.id FROM knowledge_bases kb
                     WHERE kb.name = ?1
                       AND NOT EXISTS (
                           SELECT 1 FROM project_knowledge_bases p
                           WHERE p.knowledge_base_id = kb.id
                       )
                     ORDER BY kb.updated_at DESC LIMIT 1",
                    params![kb_name],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(|e| e.to_string())?,
        };

        if let Some(id) = existing {
            if let Some(pid) = project_id {
                conn.execute(
                    "INSERT OR IGNORE INTO project_knowledge_bases (id, project_id, knowledge_base_id, created_at)
                     VALUES (?1, ?2, ?3, ?4)",
                    params![Uuid::new_v4().to_string(), pid, &id, now],
                )
                .map_err(|e| format!("Failed to link the knowledge base to the project: {}", e))?;
            }
            return Ok((id, false));
        }

        let new_kb_id = Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO knowledge_bases (id, name, description, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                &new_kb_id,
                kb_name,
                format!("Cost estimates for project {}", project_name),
                now,
                now
            ],
        )
        .map_err(|e| format!("Failed to create knowledge base: {}", e))?;

        if let Some(pid) = project_id {
            conn.execute(
                "INSERT OR IGNORE INTO project_knowledge_bases (id, project_id, knowledge_base_id, created_at)
                 VALUES (?1, ?2, ?3, ?4)",
                params![Uuid::new_v4().to_string(), pid, &new_kb_id, now],
            )
            .map_err(|e| format!("Failed to link the knowledge base to the project: {}", e))?;
        }

        Ok((new_kb_id, true))
    })
}

/// Remove a document this command created when the read-back cannot prove it.
/// Failure cleanup only — never used as a normal deletion path.
fn discard_cost_estimate_document(doc_id: &str) {
    let _ = database::execute(
        "DELETE FROM knowledge_base_documents WHERE id = ?1",
        &[&doc_id],
    );
}

/// Remove a notebook this command created when the save could not be completed.
/// Only when it is still empty; a notebook with any document is left alone.
fn discard_empty_cost_estimate_notebook(kb_id: &str) {
    let _ = database::execute(
        "DELETE FROM knowledge_bases
         WHERE id = ?1
           AND NOT EXISTS (
               SELECT 1 FROM knowledge_base_documents WHERE knowledge_base_id = ?1
           )",
        &[&kb_id],
    );
}

#[command]
pub fn cost_estimate_save_to_notebook(cost_estimate_id: String) -> Result<String, String> {
    // Read everything FIRST and release the shared connection. `database` holds
    // one non-reentrant mutex, so calling `knowledgebase_add_document` (which
    // opens its own connection) while this guard is live would deadlock the
    // whole app. The previous version held it across exactly that call.
    let (estimate, project_name) = {
        let guard = database::get_connection();
        let conn = guard.as_ref().ok_or("Database not initialized")?;

        let estimate: CostEstimate = conn
            .query_row(
                "SELECT id, project_id, title, version, status, currency, grand_total, sheet_count, row_count, item_count, data_json, notes, created_at, updated_at
                 FROM cost_estimates WHERE id = ?1",
                [&cost_estimate_id],
                |row| {
                    Ok(CostEstimate {
                        id: row.get(0)?,
                        project_id: row.get(1)?,
                        title: row.get(2)?,
                        version: row.get(3)?,
                        status: row.get(4)?,
                        currency: row.get(5)?,
                        grand_total: row.get(6)?,
                        sheet_count: row.get(7)?,
                        row_count: row.get(8)?,
                        item_count: row.get(9)?,
                        data_json: row.get(10)?,
                        notes: row.get(11)?,
                        created_at: row.get(12)?,
                        updated_at: row.get(13)?,
                    })
                },
            )
            .map_err(|e| format!("Failed to find cost estimate: {}", e))?;

        let project_name = if let Some(ref project_id) = estimate.project_id {
            conn.query_row(
                "SELECT name FROM projects WHERE id = ?1",
                [project_id],
                |row| row.get::<_, String>(0),
            )
            .unwrap_or_else(|_| "Unknown Project".to_string())
        } else {
            "No Project".to_string()
        };

        (estimate, project_name)
    };

    // Format the cost estimate as a readable document
    let document_content = format!(
        "# Cost Estimate: {}\n\n**Project:** {}\n**Version:** {}\n**Status:** {}\n**Currency:** {}\n**Grand Total:** {:.2}\n\n**Summary:**\n- Sheets: {}\n- Rows: {}\n- Items: {}\n\n**Notes:**\n{}\n\n**Data:**\n```json\n{}\n```",
        estimate.title,
        project_name,
        estimate.version,
        estimate.status,
        estimate.currency,
        estimate.grand_total,
        estimate.sheet_count,
        estimate.row_count,
        estimate.item_count,
        estimate.notes,
        estimate.data_json
    );

    // Find or create the project-scoped notebook for cost estimates.
    let kb_name = format!("{} - Cost Estimates", project_name);
    let (kb_id, created_notebook) = resolve_or_create_cost_estimate_notebook(
        &kb_name,
        estimate.project_id.as_deref(),
        &project_name,
    )?;

    // Create the document through the ONE canonical notebook-document writer.
    // There is no stored document counter to maintain: every read path derives
    // the count from `knowledge_base_documents`.
    let doc_name = format!("{} (v{})", estimate.title, estimate.version);
    let metadata = serde_json::json!({
        "cost_estimate_id": estimate.id,
        "project_id": estimate.project_id,
        "version": estimate.version,
        "currency": estimate.currency,
        "grand_total": estimate.grand_total,
        "created_at": estimate.created_at,
        "updated_at": estimate.updated_at
    });

    let doc = match knowledgebase_add_document(serde_json::json!({
        "knowledgeBaseId": &kb_id,
        "name": doc_name,
        "content": document_content,
        "type": "cost_estimate",
        "metadata": metadata
    })) {
        Ok(doc) => doc,
        Err(e) => {
            if created_notebook {
                discard_empty_cost_estimate_notebook(&kb_id);
            }
            return Err(e);
        }
    };

    // Read the row back from the database before claiming success.
    let verified = database::query(
        "SELECT kbd.id FROM knowledge_base_documents kbd
         WHERE kbd.id = ?1 AND kbd.knowledge_base_id = ?2",
        &[&doc.id, &kb_id],
        |row| row.get::<_, String>(0),
    )
    .map_err(|e| format!("Failed to verify the saved document: {}", e))?
    .into_iter()
    .next();

    if verified.as_deref() != Some(doc.id.as_str()) {
        discard_cost_estimate_document(&doc.id);
        if created_notebook {
            discard_empty_cost_estimate_notebook(&kb_id);
        }
        return Err("Failed to verify the saved document; nothing was kept.".to_string());
    }

    Ok(format!(
        "Cost estimate '{}' saved to knowledge base '{}'",
        estimate.title, kb_name
    ))
}

#[cfg(test)]
mod cost_estimate_notebook_tests {
    //! Cost-estimate → Notebook persistence uses the canonical document table,
    //! the canonical writer, and the DERIVED document count.
    //!
    //! The shipped command INSERTed and UPDATEed `knowledge_bases.document_count`,
    //! a column that has never existed in the schema: creating a new cost
    //! notebook failed outright, and an existing notebook deadlocked because the
    //! shared database mutex was held across `knowledgebase_add_document`'s own
    //! connection.
    //!
    //! Real on-disk SQLite per test; run serially (`--test-threads=1`) because
    //! `database` holds one global connection.
    use super::*;
    use crate::database;

    fn init_db(label: &str) -> String {
        let path_buf = std::env::temp_dir()
            .join(format!("gn_ce_notebook_{}_{}.db", label, std::process::id()));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);
        database::init_database(&path).expect("init db");
        path
    }

    fn new_project(name: &str) -> String {
        project_create(serde_json::json!({ "name": name, "status": "active" }))
            .expect("project")
            .id
    }

    fn new_estimate(project_id: Option<&str>, title: &str, version: i64, total: f64) -> String {
        cost_estimate_create(serde_json::json!({
            "projectId": project_id,
            "title": title,
            "version": version,
            "status": "imported",
            "currency": "ISK",
            "grandTotal": total,
            "sheetCount": 2,
            "rowCount": 5,
            "itemCount": 7,
            "dataJson": "{\"sheets\":[{\"name\":\"Safnblað\"}]}",
            "notes": "Synthetic estimate for the notebook contract"
        }))
        .expect("estimate")
        .id
    }

    fn notebooks_named(name: &str) -> Vec<KnowledgeBase> {
        knowledgebase_list()
            .expect("knowledge base list")
            .into_iter()
            .filter(|kb| kb.name == name)
            .collect()
    }

    fn linked_notebooks(project_id: &str) -> Vec<KnowledgeBase> {
        project_get_linked_knowledge_bases(project_id.to_string()).expect("linked notebooks")
    }

    fn derived_count(kb_id: &str) -> i32 {
        knowledgebase_list()
            .expect("knowledge base list")
            .into_iter()
            .find(|kb| kb.id == kb_id)
            .map(|kb| kb.document_count)
            .expect("notebook must exist")
    }

    fn documents(kb_id: &str) -> Vec<KnowledgeBaseDocument> {
        knowledgebase_list_documents(kb_id.to_string()).expect("documents")
    }

    #[test]
    fn the_old_document_count_sql_is_rejected_by_the_schema() {
        let _path = init_db("old-sql");
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.execute(
            "INSERT INTO knowledge_bases (id, name, description, created_at, updated_at)
             VALUES ('kb-sql', 'K', '', 1, 1)",
            [],
        )
        .unwrap();

        let old_insert = conn.execute(
            "INSERT INTO knowledge_bases (id, name, description, document_count, created_at, updated_at)
             VALUES ('kb-old', 'K2', '', 0, 1, 1)",
            [],
        );
        assert!(
            old_insert.is_err(),
            "schema 45 has no knowledge_bases.document_count, so the old INSERT cannot run"
        );

        let old_update = conn.execute(
            "UPDATE knowledge_bases SET document_count = document_count + 1 WHERE id = 'kb-sql'",
            [],
        );
        assert!(
            old_update.is_err(),
            "schema 45 has no knowledge_bases.document_count, so the old UPDATE cannot run"
        );
    }

    #[test]
    fn schema_has_no_stored_document_count_column() {
        let _path = init_db("schema");
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        let has_column = conn
            .prepare("PRAGMA table_info(knowledge_bases)")
            .unwrap()
            .query_map([], |row| row.get::<_, String>(1))
            .unwrap()
            .any(|name| name.map(|n| n == "document_count").unwrap_or(false));
        assert!(
            !has_column,
            "the count is derived from knowledge_base_documents; a stored counter must not exist"
        );
    }

    #[test]
    fn a_new_project_notebook_is_created_linked_and_counted() {
        let _path = init_db("new");
        let project = new_project("Alpha");
        let estimate = new_estimate(Some(&project), "Útboðsáætlun", 3, 486_500_000.0);

        let message =
            cost_estimate_save_to_notebook(estimate.clone()).expect("save to notebook");
        assert!(
            message.contains("Alpha - Cost Estimates"),
            "message: {}",
            message
        );

        let notebooks = notebooks_named("Alpha - Cost Estimates");
        assert_eq!(notebooks.len(), 1, "exactly one cost-estimate notebook");
        let kb = &notebooks[0];
        assert_eq!(kb.document_count, 1);

        let linked = linked_notebooks(&project);
        assert!(
            linked.iter().any(|l| l.id == kb.id && l.document_count == 1),
            "the new notebook is linked to the estimate's project with the derived count: {:?}",
            linked.iter().map(|l| (&l.id, l.document_count)).collect::<Vec<_>>()
        );

        let docs = documents(&kb.id);
        assert_eq!(docs.len(), 1, "one save creates exactly one document");
        let doc = &docs[0];
        assert_eq!(doc.doc_type, "cost_estimate");
        assert_eq!(doc.name, "Útboðsáætlun (v3)");
        assert!(
            doc.content.contains("486500000.00"),
            "grand total preserved: {}",
            doc.content
        );
        assert!(
            doc.content.contains("\"Safnblað\""),
            "estimate data preserved: {}",
            doc.content
        );
        let metadata = doc.metadata.as_ref().expect("metadata");
        assert_eq!(metadata["cost_estimate_id"].as_str(), Some(estimate.as_str()));
        assert_eq!(metadata["project_id"].as_str(), Some(project.as_str()));
        assert_eq!(metadata["version"].as_i64(), Some(3));
        assert_eq!(metadata["grand_total"].as_f64(), Some(486_500_000.0));
    }

    #[test]
    fn an_existing_project_notebook_is_reused_without_a_second_notebook() {
        let _path = init_db("existing");
        let project = new_project("Alpha");
        let kb = knowledgebase_create(serde_json::json!({
            "name": "Alpha - Cost Estimates"
        }))
        .expect("notebook");
        project_link_knowledge_base(project.clone(), kb.id.clone()).expect("link");
        let estimate = new_estimate(Some(&project), "Endurskoðuð áætlun", 2, 10.0);

        cost_estimate_save_to_notebook(estimate)
            .expect("save into an existing notebook must not deadlock or fail");

        let notebooks = notebooks_named("Alpha - Cost Estimates");
        assert_eq!(notebooks.len(), 1, "the existing notebook is reused");
        assert_eq!(notebooks[0].id, kb.id);
        assert_eq!(notebooks[0].document_count, 1);
    }

    #[test]
    fn a_same_named_notebook_linked_to_another_project_is_never_reused() {
        let _path = init_db("cross");
        let alpha = new_project("Alpha");
        let beta = new_project("Beta");
        // A notebook with Beta's derived name, but linked to Alpha.
        let foreign = knowledgebase_create(serde_json::json!({
            "name": "Beta - Cost Estimates"
        }))
        .expect("notebook");
        project_link_knowledge_base(alpha.clone(), foreign.id.clone()).expect("link");
        let estimate = new_estimate(Some(&beta), "B áætlun", 1, 20.0);

        cost_estimate_save_to_notebook(estimate).expect("save Beta's estimate");

        assert_eq!(
            documents(&foreign.id).len(),
            0,
            "no document may be written into another project's notebook"
        );
        let notebooks = notebooks_named("Beta - Cost Estimates");
        assert_eq!(
            notebooks.len(),
            2,
            "Beta gets its own notebook; the Alpha-linked one is untouched"
        );
        let beta_kb = linked_notebooks(&beta)
            .into_iter()
            .find(|kb| kb.name == "Beta - Cost Estimates")
            .expect("Beta's notebook is linked");
        assert_ne!(beta_kb.id, foreign.id);
        assert_eq!(beta_kb.document_count, 1);
        let alpha_linked = linked_notebooks(&alpha);
        assert!(
            alpha_linked
                .iter()
                .any(|kb| kb.id == foreign.id && kb.document_count == 0),
            "Alpha's empty notebook stays empty: {:?}",
            alpha_linked.iter().map(|k| (&k.id, k.document_count)).collect::<Vec<_>>()
        );
    }

    #[test]
    fn an_unlinked_legacy_notebook_is_adopted_rather_than_duplicated() {
        let _path = init_db("adopt");
        let project = new_project("Alpha");
        let legacy = knowledgebase_create(serde_json::json!({
            "name": "Alpha - Cost Estimates"
        }))
        .expect("legacy notebook");
        let estimate = new_estimate(Some(&project), "Áætlun", 1, 1.0);

        cost_estimate_save_to_notebook(estimate).expect("save");

        let notebooks = notebooks_named("Alpha - Cost Estimates");
        assert_eq!(notebooks.len(), 1, "the unlinked notebook is adopted");
        assert_eq!(notebooks[0].id, legacy.id);
        assert!(
            linked_notebooks(&project)
                .iter()
                .any(|kb| kb.id == legacy.id && kb.document_count == 1),
            "adoption links it to the estimate's project"
        );
    }

    #[test]
    fn each_successful_save_adds_exactly_one_versioned_document() {
        let _path = init_db("repeat");
        let project = new_project("Alpha");
        let estimate = new_estimate(Some(&project), "Áætlun", 4, 100.0);

        cost_estimate_save_to_notebook(estimate.clone()).expect("first save");
        cost_estimate_save_to_notebook(estimate).expect("second save");

        let notebooks = notebooks_named("Alpha - Cost Estimates");
        assert_eq!(notebooks.len(), 1);
        assert_eq!(derived_count(&notebooks[0].id), 2);
        let docs = documents(&notebooks[0].id);
        assert_eq!(docs.len(), 2, "one document per save, no hidden duplicates");
        assert!(
            docs.iter().all(|d| d.name == "Áætlun (v4)"),
            "documents keep their version stamp: {:?}",
            docs.iter().map(|d| &d.name).collect::<Vec<_>>()
        );
    }

    #[test]
    fn an_unknown_estimate_is_refused_and_writes_nothing() {
        let _path = init_db("unknown");
        let err = cost_estimate_save_to_notebook("no-such-estimate".to_string())
            .expect_err("an unknown estimate must be refused");
        assert!(
            err.contains("Failed to find cost estimate"),
            "error must name the cause: {}",
            err
        );
        assert!(
            knowledgebase_list().expect("list").is_empty(),
            "a refused save creates no notebook"
        );
    }

    #[test]
    fn an_estimate_without_a_project_uses_one_unlinked_notebook() {
        let _path = init_db("no-project");
        let estimate = new_estimate(None, "Portfolio áætlun", 1, 5.0);

        cost_estimate_save_to_notebook(estimate.clone()).expect("first save");
        cost_estimate_save_to_notebook(estimate).expect("second save");

        let notebooks = notebooks_named("No Project - Cost Estimates");
        assert_eq!(notebooks.len(), 1);
        assert_eq!(notebooks[0].document_count, 2);
        let guard = database::get_connection();
        let links: i64 = guard
            .as_ref()
            .unwrap()
            .query_row(
                "SELECT COUNT(*) FROM project_knowledge_bases WHERE knowledge_base_id = ?1",
                [&notebooks[0].id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(links, 0, "a portfolio estimate must not link a project");
    }

    #[test]
    fn deleting_the_saved_document_reduces_the_derived_count() {
        let _path = init_db("delete");
        let project = new_project("Alpha");
        let estimate = new_estimate(Some(&project), "Áætlun", 1, 1.0);
        cost_estimate_save_to_notebook(estimate).expect("save");

        let kb = notebooks_named("Alpha - Cost Estimates")
            .into_iter()
            .next()
            .expect("notebook");
        assert_eq!(kb.document_count, 1);
        let doc = documents(&kb.id).into_iter().next().expect("document");

        // This is what `knowledgebase_delete_document` removes; the count is
        // derived, so no counter can go stale.
        database::execute(
            "DELETE FROM knowledge_base_documents WHERE id = ?1",
            &[&doc.id],
        )
        .expect("delete");

        assert_eq!(derived_count(&kb.id), 0);
        let linked = linked_notebooks(&project);
        assert!(
            linked.iter().any(|l| l.id == kb.id && l.document_count == 0),
            "the project's Knowledge count drops with the row"
        );
    }
}


// ============================================================================
// SCAFFOLD SESSION COMMANDS — Multi-Doc Synthesis Pipeline
// ============================================================================

/// Create a new scaffold session
#[tauri::command]
pub fn scaffold_create_session(session_data: serde_json::Value) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let id = session_data["id"].as_str().ok_or("Missing id")?;
    let project_id = session_data["project_id"].as_str().ok_or("Missing project_id")?;
    let kb_ids = session_data["kb_ids"].as_str().unwrap_or("[]");
    let status = session_data["status"].as_str().unwrap_or("pending");
    let extraction_json = session_data["extraction_json"].as_str().unwrap_or("{}");
    let created_items = session_data["created_items"].as_str().unwrap_or("[]");
    let pending_items = session_data["pending_items"].as_str().unwrap_or("[]");
    let template_id = session_data["template_id"].as_str();
    let created_at = session_data["created_at"].as_i64().unwrap_or_else(|| chrono::Utc::now().timestamp_millis());
    let updated_at = session_data["updated_at"].as_i64().unwrap_or_else(|| chrono::Utc::now().timestamp_millis());

    conn.execute(
        "INSERT INTO scaffold_sessions (id, project_id, kb_ids, status, extraction_json, created_items, pending_items, template_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        rusqlite::params![id, project_id, kb_ids, status, extraction_json, created_items, pending_items, template_id, created_at, updated_at],
    )
    .map_err(|e| format!("Failed to create scaffold session: {}", e))?;

    Ok(serde_json::json!({ "id": id, "status": status }))
}

/// Get a scaffold session by ID
#[tauri::command]
pub fn scaffold_get_session(session_id: String) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare("SELECT id, project_id, kb_ids, status, extraction_json, created_items, pending_items, template_id, created_at, updated_at FROM scaffold_sessions WHERE id = ?1")
        .map_err(|e| format!("Failed to prepare: {}", e))?;

    let result = stmt
        .query_row(rusqlite::params![session_id], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "project_id": row.get::<_, String>(1)?,
                "kb_ids": row.get::<_, String>(2)?,
                "status": row.get::<_, String>(3)?,
                "extraction_json": row.get::<_, String>(4)?,
                "created_items": row.get::<_, String>(5)?,
                "pending_items": row.get::<_, String>(6)?,
                "template_id": row.get::<_, Option<String>>(7)?,
                "created_at": row.get::<_, i64>(8)?,
                "updated_at": row.get::<_, i64>(9)?,
            }))
        })
        .map_err(|e| format!("Session not found: {}", e))?;

    Ok(result)
}

/// List scaffold sessions. When `project_id` is provided, filters to that project;
/// when omitted (None), returns ALL sessions across projects (used by the dashboard
/// "awaiting review" surfacing + AI scaffold context). Matches the Option<String>
/// pattern of the other *_list commands so a `{}` invoke does not error.
#[tauri::command]
pub fn scaffold_list_sessions(project_id: Option<String>) -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Shared row → json mapper (keeps the two query branches identical).
    let map_row = |row: &rusqlite::Row| -> rusqlite::Result<serde_json::Value> {
        Ok(serde_json::json!({
            "id": row.get::<_, String>(0)?,
            "project_id": row.get::<_, String>(1)?,
            "kb_ids": row.get::<_, String>(2)?,
            "status": row.get::<_, String>(3)?,
            "extraction_json": row.get::<_, String>(4)?,
            "created_items": row.get::<_, String>(5)?,
            "pending_items": row.get::<_, String>(6)?,
            "template_id": row.get::<_, Option<String>>(7)?,
            "created_at": row.get::<_, i64>(8)?,
            "updated_at": row.get::<_, i64>(9)?,
        }))
    };

    let cols = "id, project_id, kb_ids, status, extraction_json, created_items, pending_items, template_id, created_at, updated_at";

    let result: Vec<serde_json::Value> = match project_id {
        Some(pid) => {
            let mut stmt = conn
                .prepare(&format!("SELECT {} FROM scaffold_sessions WHERE project_id = ?1 ORDER BY created_at DESC", cols))
                .map_err(|e| format!("Failed to prepare: {}", e))?;
            // Bind to a local so `stmt` outlives the borrowed MappedRows iterator
            // (returning the chain inline drops stmt while still borrowed — E0597).
            let rows: Vec<serde_json::Value> = stmt
                .query_map(rusqlite::params![pid], map_row)
                .map_err(|e| format!("Failed to query: {}", e))?
                .filter_map(|r| r.ok())
                .collect();
            rows
        }
        None => {
            let mut stmt = conn
                .prepare(&format!("SELECT {} FROM scaffold_sessions ORDER BY created_at DESC", cols))
                .map_err(|e| format!("Failed to prepare: {}", e))?;
            let rows: Vec<serde_json::Value> = stmt
                .query_map(rusqlite::params![], map_row)
                .map_err(|e| format!("Failed to query: {}", e))?
                .filter_map(|r| r.ok())
                .collect();
            rows
        }
    };

    Ok(result)
}

/// Update a scaffold session
#[tauri::command]
pub fn scaffold_update_session(session_id: String, update_data: serde_json::Value) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let now = chrono::Utc::now().timestamp_millis();

    // Build dynamic UPDATE based on provided fields
    let mut set_clauses = Vec::new();
    let mut param_values: Vec<Box<dyn rusqlite::types::ToSql>> = Vec::new();
    let mut param_idx = 1;

    if let Some(status) = update_data["status"].as_str() {
        set_clauses.push(format!("status = ?{}", param_idx));
        param_values.push(Box::new(status.to_string()));
        param_idx += 1;
    }
    if let Some(kb_ids) = update_data["kb_ids"].as_str() {
        set_clauses.push(format!("kb_ids = ?{}", param_idx));
        param_values.push(Box::new(kb_ids.to_string()));
        param_idx += 1;
    }
    if let Some(extraction_json) = update_data["extraction_json"].as_str() {
        set_clauses.push(format!("extraction_json = ?{}", param_idx));
        param_values.push(Box::new(extraction_json.to_string()));
        param_idx += 1;
    }
    if let Some(created_items) = update_data["created_items"].as_str() {
        set_clauses.push(format!("created_items = ?{}", param_idx));
        param_values.push(Box::new(created_items.to_string()));
        param_idx += 1;
    }
    if let Some(pending_items) = update_data["pending_items"].as_str() {
        set_clauses.push(format!("pending_items = ?{}", param_idx));
        param_values.push(Box::new(pending_items.to_string()));
        param_idx += 1;
    }
    // template_id can be null — handle both Some(string) and explicit null
    if update_data.get("template_id").is_some() {
        if let Some(tid) = update_data["template_id"].as_str() {
            set_clauses.push(format!("template_id = ?{}", param_idx));
            param_values.push(Box::new(tid.to_string()));
            param_idx += 1;
        } else if update_data["template_id"].is_null() {
            set_clauses.push(format!("template_id = NULL"));
        }
    }

    set_clauses.push(format!("updated_at = ?{}", param_idx));
    param_values.push(Box::new(now as i64));
    param_idx += 1;

    if set_clauses.is_empty() {
        return Err("No fields to update".to_string());
    }

    let sql = format!(
        "UPDATE scaffold_sessions SET {} WHERE id = ?{}",
        set_clauses.join(", "),
        param_idx
    );

    param_values.push(Box::new(session_id.clone()));

    let params: Vec<&dyn rusqlite::types::ToSql> = param_values.iter().map(|p| p.as_ref()).collect();

    conn.execute(&sql, params.as_slice())
        .map_err(|e| format!("Failed to update scaffold session: {}", e))?;

    Ok(serde_json::json!({ "id": session_id, "updated_at": now }))
}

/// Discard a scaffold session (soft delete by setting status)
#[tauri::command]
pub fn scaffold_discard_session(session_id: String) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let now = chrono::Utc::now().timestamp_millis();
    conn.execute(
        "UPDATE scaffold_sessions SET status = 'discarded', updated_at = ?1 WHERE id = ?2",
        rusqlite::params![now, session_id],
    )
    .map_err(|e| format!("Failed to discard scaffold session: {}", e))?;

    Ok(serde_json::json!({ "id": session_id, "status": "discarded" }))
}

/// Save a project template
#[tauri::command]
pub fn scaffold_save_template(template_data: serde_json::Value) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let id = template_data["id"].as_str().ok_or("Missing id")?;
    let name = template_data["name"].as_str().ok_or("Missing name")?;
    let description = template_data["description"].as_str().unwrap_or("");
    let project_type = template_data["project_type"].as_str().unwrap_or("general");
    let template_json = template_data["template_json"].as_str().unwrap_or("{}");
    let is_builtin = template_data["is_builtin"].as_i64().unwrap_or(0);
    let now = chrono::Utc::now().timestamp_millis();

    conn.execute(
        "INSERT OR REPLACE INTO project_templates (id, name, description, project_type, template_json, is_builtin, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        rusqlite::params![id, name, description, project_type, template_json, is_builtin, now, now],
    )
    .map_err(|e| format!("Failed to save template: {}", e))?;

    Ok(serde_json::json!({ "id": id, "name": name }))
}

/// List all project templates
#[tauri::command]
pub fn scaffold_list_templates() -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare("SELECT id, name, description, project_type, template_json, is_builtin, created_at, updated_at FROM project_templates ORDER BY is_builtin DESC, name ASC")
        .map_err(|e| format!("Failed to prepare: {}", e))?;

    let result = stmt
        .query_map([], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "name": row.get::<_, String>(1)?,
                "description": row.get::<_, String>(2)?,
                "project_type": row.get::<_, String>(3)?,
                "template_json": row.get::<_, String>(4)?,
                "is_builtin": row.get::<_, i64>(5)?,
                "created_at": row.get::<_, i64>(6)?,
                "updated_at": row.get::<_, i64>(7)?,
            }))
        })
        .map_err(|e| format!("Failed to query: {}", e))?
        .filter_map(|r| r.ok())
        .collect();

    Ok(result)
}

/// Save a project brief
#[tauri::command]
pub fn project_brief_save(data: serde_json::Value) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let project_id = data["projectId"].as_str().ok_or("Missing projectId")?;
    let brief_json = data.get("briefData")
        .ok_or("Missing briefData")?;
    // briefData must be a string (JSON.stringify'd from the frontend)
    let brief_str = brief_json.as_str()
        .ok_or("briefData must be a JSON string, received a different type")?;
    let language = data["language"].as_str().unwrap_or("en");
    let now = chrono::Utc::now().timestamp_millis();
    let id = format!("brief_{}", project_id);

    conn.execute(
        "INSERT OR REPLACE INTO project_briefs (id, project_id, brief_json, language, version, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, COALESCE((SELECT version FROM project_briefs WHERE project_id = ?2), 0) + 1, ?5, ?6)",
        rusqlite::params![id, project_id, brief_str, language, now, now],
    )
    .map_err(|e| format!("Failed to save project brief: {}", e))?;

    Ok(serde_json::json!({ "id": id, "projectId": project_id }))
}

// ── Autonomous Agent Action Log (SQLite persistence) ──────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AgentLogEntryInput {
    pub id: String,
    pub timestamp: i64,
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(rename = "projectName")]
    pub project_name: String,
    #[serde(rename = "goalId")]
    pub goal_id: String,
    #[serde(rename = "toolName")]
    pub tool_name: String,
    #[serde(rename = "argsSummary")]
    pub args_summary: String,
    pub result: String,
    #[serde(rename = "resultSummary")]
    pub result_summary: String,
    #[serde(rename = "relatedTaskId")]
    pub related_task_id: Option<String>,
    #[serde(default)]
    pub reasoning: String,
}

/// Persist a single autonomous agent action log entry.
#[tauri::command]
pub fn agent_log_add(entry: AgentLogEntryInput) -> Result<(), String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.execute(
        "INSERT OR REPLACE INTO agent_action_log
         (id, timestamp, project_id, project_name, goal_id, tool_name, args_summary, result, result_summary, related_task_id, reasoning)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        rusqlite::params![
            entry.id,
            entry.timestamp,
            entry.project_id,
            entry.project_name,
            entry.goal_id,
            entry.tool_name,
            entry.args_summary,
            entry.result,
            entry.result_summary,
            entry.related_task_id,
            entry.reasoning,
        ],
    )
    .map_err(|e| format!("Failed to insert agent log: {}", e))?;

    // Trim to the newest 1000 ORDINARY entries so the table never grows
    // unbounded. Atlas runs daily — 1000 entries covers ~6 months at 5
    // actions/day.
    //
    // FIFTH GATE — JARVIS execution attestations are EXEMPT. They are the
    // durable evidence a restored action is checked against, and they are keyed
    // by deterministic ids (`jarvis-exec:<approvalId>`,
    // `jarvis-action:<runId>:<stepId>`). The generic newest-1000 policy would
    // evict an older attestation and turn a real, verified write into
    // "unverifiable" on the next restart. Exempting them keeps the evidence
    // while still bounding the ordinary log.
    //
    // This ledger is ordinary SQLite: it is NOT cryptographically
    // authenticated, and a person who can write the database can alter it. It
    // is durable application evidence, not a tamper-proof seal. Do not describe
    // it otherwise, and do not treat an editable field (an approval timestamp, a
    // result id in app_state) as equivalent to it.
    let _ = conn.execute(
        "DELETE FROM agent_action_log WHERE id NOT IN (
            SELECT id FROM agent_action_log ORDER BY timestamp DESC LIMIT 1000
         )
         AND id NOT LIKE 'jarvis-exec:%'
         AND id NOT LIKE 'jarvis-action:%'",
        [],
    );

    Ok(())
}

/// Retrieve recent agent action log entries, newest first.
/// Optionally filter by project_id and/or limit row count.
#[tauri::command]
pub fn agent_log_list(
    project_id: Option<String>,
    limit: Option<i64>,
    // A deterministic execution record (JARVIS restore attribution) is looked
    // up by its own id. Without this filter a record older than the newest 200
    // rows would be reported as absent, turning "verified" into "unknown".
    id: Option<String>,
) -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let max = limit.unwrap_or(50).min(200);

    let map_row = |row: &rusqlite::Row<'_>| {
        Ok(serde_json::json!({
            "id":            row.get::<_, String>(0)?,
            "timestamp":     row.get::<_, i64>(1)?,
            "projectId":     row.get::<_, String>(2)?,
            "projectName":   row.get::<_, String>(3)?,
            "goalId":        row.get::<_, String>(4)?,
            "toolName":      row.get::<_, String>(5)?,
            "argsSummary":   row.get::<_, String>(6)?,
            "result":        row.get::<_, String>(7)?,
            "resultSummary": row.get::<_, String>(8)?,
            "relatedTaskId": row.get::<_, Option<String>>(9)?,
            "reasoning":     row.get::<_, Option<String>>(10)?.unwrap_or_default(),
        }))
    };

    if let Some(log_id) = id {
        let mut stmt = conn
            .prepare(
                "SELECT id, timestamp, project_id, project_name, goal_id, tool_name,
                        args_summary, result, result_summary, related_task_id, reasoning
                 FROM agent_action_log
                 WHERE id = ?1
                 LIMIT 1",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(rusqlite::params![log_id], map_row)
            .map_err(|e| e.to_string())?;
        Ok(rows.filter_map(|r| r.ok()).collect())
    } else if let Some(pid) = project_id {
        let mut stmt = conn
            .prepare(
                "SELECT id, timestamp, project_id, project_name, goal_id, tool_name,
                        args_summary, result, result_summary, related_task_id, reasoning
                 FROM agent_action_log
                 WHERE project_id = ?1
                 ORDER BY timestamp DESC
                 LIMIT ?2",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(rusqlite::params![pid, max], map_row)
            .map_err(|e| e.to_string())?;
        Ok(rows.filter_map(|r| r.ok()).collect())
    } else {
        let mut stmt = conn
            .prepare(
                "SELECT id, timestamp, project_id, project_name, goal_id, tool_name,
                        args_summary, result, result_summary, related_task_id, reasoning
                 FROM agent_action_log
                 ORDER BY timestamp DESC
                 LIMIT ?1",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(rusqlite::params![max], map_row)
            .map_err(|e| e.to_string())?;
        Ok(rows.filter_map(|r| r.ok()).collect())
    }
}

/// Delete all agent action log entries.
#[tauri::command]
pub fn agent_log_clear() -> Result<(), String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.execute("DELETE FROM agent_action_log", [])
        .map_err(|e| format!("Failed to clear agent log: {}", e))?;
    Ok(())
}

// ── Autonomous Agent Approval Persistence (schema v5) ─────────────────────────

#[derive(serde::Deserialize)]
pub struct AgentApprovalInput {
    pub id: String,
    #[serde(rename = "goalId")]
    pub goal_id: String,
    #[serde(rename = "projectId")]
    pub project_id: String,
    #[serde(rename = "projectName")]
    pub project_name: Option<String>,
    #[serde(rename = "toolName")]
    pub tool_name: String,
    pub args: serde_json::Value,
    pub reasoning: String,
    #[serde(rename = "requestedAt")]
    pub requested_at: i64,
    pub plan: serde_json::Value,
}

/// Persist a pending approval request so it survives app restarts.
#[tauri::command]
pub fn agent_approval_save(approval: AgentApprovalInput) -> Result<(), String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let args_json = approval.args.to_string();
    let plan_json = approval.plan.to_string();
    conn.execute(
        "INSERT OR REPLACE INTO agent_approvals
         (id, goal_id, project_id, project_name, tool_name, args_json, reasoning, requested_at, plan_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        rusqlite::params![
            approval.id,
            approval.goal_id,
            approval.project_id,
            approval.project_name.unwrap_or_default(),
            approval.tool_name,
            args_json,
            approval.reasoning,
            approval.requested_at,
            plan_json,
        ],
    )
    .map_err(|e| format!("Failed to save approval: {}", e))?;
    Ok(())
}

/// List all pending approval requests, oldest first.
#[tauri::command]
pub fn agent_approval_list() -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn
        .prepare(
            "SELECT id, goal_id, project_id, project_name, tool_name, args_json, reasoning, requested_at, plan_json
             FROM agent_approvals
             ORDER BY requested_at ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            let args_str: String = row.get(5)?;
            let plan_str: String = row.get(8)?;
            let args: serde_json::Value = serde_json::from_str(&args_str).unwrap_or_default();
            let plan: serde_json::Value = serde_json::from_str(&plan_str).unwrap_or_default();
            Ok(serde_json::json!({
                "id":          row.get::<_, String>(0)?,
                "goalId":      row.get::<_, String>(1)?,
                "projectId":   row.get::<_, String>(2)?,
                "projectName": row.get::<_, String>(3)?,
                "toolName":    row.get::<_, String>(4)?,
                "args":        args,
                "reasoning":   row.get::<_, String>(6)?,
                "requestedAt": row.get::<_, i64>(7)?,
                "plan":        plan,
            }))
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.filter_map(|r| r.ok()).collect())
}

/// Remove a resolved approval request (approved or rejected).
#[tauri::command]
pub fn agent_approval_delete(id: String) -> Result<(), String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.execute("DELETE FROM agent_approvals WHERE id = ?1", rusqlite::params![id])
        .map_err(|e| format!("Failed to delete approval: {}", e))?;
    Ok(())
}

// ── Agent Feedback (learning loop) ──────────────────────────────────────────

/// Record user feedback on an agent action (approved / rejected).
#[tauri::command]
pub fn agent_feedback_add(
    tool_name: String,
    args_summary: String,
    decision: String,
    reason: String,
    project_id: String,
) -> Result<(), String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let id = uuid::Uuid::new_v4().to_string();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;
    conn.execute(
        "INSERT INTO agent_feedback (id, tool_name, args_summary, decision, reason, project_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        rusqlite::params![id, tool_name, args_summary, decision, reason, project_id, now],
    )
    .map_err(|e| format!("Failed to save feedback: {}", e))?;
    Ok(())
}

/// Return recent feedback entries, newest first, capped at 50.
#[tauri::command]
pub fn agent_feedback_list(limit: Option<i64>) -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let cap = limit.unwrap_or(50);
    let mut stmt = conn.prepare(
        "SELECT id, tool_name, args_summary, decision, reason, project_id, created_at FROM agent_feedback ORDER BY created_at DESC LIMIT ?1"
    ).map_err(|e| e.to_string())?;
    let rows: Vec<serde_json::Value> = stmt
        .query_map(rusqlite::params![cap], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "toolName": row.get::<_, String>(1)?,
                "argsSummary": row.get::<_, String>(2)?,
                "decision": row.get::<_, String>(3)?,
                "reason": row.get::<_, String>(4)?,
                "projectId": row.get::<_, String>(5)?,
                "createdAt": row.get::<_, i64>(6)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    Ok(rows)
}

// ── Agent Questions (Atlas asks user) ────────────────────────────────────────

#[tauri::command]
pub fn agent_question_save(
    id: String,
    project_id: String,
    project_name: String,
    question: String,
    context: String,
    proposed_tool: String,
    proposed_args: String,
) -> Result<(), String> {
    let conn = crate::database::get_connection();
    let conn = conn.as_ref().ok_or("DB not initialized")?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;
    conn.execute(
        "INSERT OR REPLACE INTO agent_questions (id, project_id, project_name, question, context, proposed_tool, proposed_args, asked_at, answer, answered_at, executed) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, NULL, 0)",
        rusqlite::params![id, project_id, project_name, question, context, proposed_tool, proposed_args, now],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn agent_question_list_pending() -> Result<Vec<serde_json::Value>, String> {
    let conn = crate::database::get_connection();
    let conn = conn.as_ref().ok_or("DB not initialized")?;
    let mut stmt = conn.prepare(
        "SELECT id, project_id, project_name, question, context, proposed_tool, proposed_args, asked_at FROM agent_questions WHERE answer IS NULL AND executed = 0 ORDER BY asked_at DESC"
    ).map_err(|e| e.to_string())?;
    let rows: Vec<serde_json::Value> = stmt.query_map([], |row| {
        Ok(serde_json::json!({
            "id": row.get::<_, String>(0)?,
            "projectId": row.get::<_, String>(1)?,
            "projectName": row.get::<_, String>(2)?,
            "question": row.get::<_, String>(3)?,
            "context": row.get::<_, String>(4)?,
            "proposedTool": row.get::<_, String>(5)?,
            "proposedArgs": row.get::<_, String>(6)?,
            "askedAt": row.get::<_, i64>(7)?,
        }))
    }).map_err(|e| e.to_string())?
    .filter_map(|r| r.ok())
    .collect();
    Ok(rows)
}

#[tauri::command]
pub fn agent_question_answer(id: String, answer: String) -> Result<(), String> {
    let conn = crate::database::get_connection();
    let conn = conn.as_ref().ok_or("DB not initialized")?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;
    conn.execute(
        "UPDATE agent_questions SET answer = ?1, answered_at = ?2 WHERE id = ?3",
        rusqlite::params![answer, now, id],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn agent_question_list_answered() -> Result<Vec<serde_json::Value>, String> {
    let conn = crate::database::get_connection();
    let conn = conn.as_ref().ok_or("DB not initialized")?;
    let mut stmt = conn.prepare(
        "SELECT id, project_id, project_name, question, proposed_tool, proposed_args, answer FROM agent_questions WHERE answer IS NOT NULL AND executed = 0 ORDER BY answered_at ASC"
    ).map_err(|e| e.to_string())?;
    let rows: Vec<serde_json::Value> = stmt.query_map([], |row| {
        Ok(serde_json::json!({
            "id": row.get::<_, String>(0)?,
            "projectId": row.get::<_, String>(1)?,
            "projectName": row.get::<_, String>(2)?,
            "question": row.get::<_, String>(3)?,
            "proposedTool": row.get::<_, String>(4)?,
            "proposedArgs": row.get::<_, String>(5)?,
            "answer": row.get::<_, String>(6)?,
        }))
    }).map_err(|e| e.to_string())?
    .filter_map(|r| r.ok())
    .collect();
    Ok(rows)
}

#[tauri::command]
pub fn agent_question_mark_executed(id: String) -> Result<(), String> {
    let conn = crate::database::get_connection();
    let conn = conn.as_ref().ok_or("DB not initialized")?;
    conn.execute(
        "UPDATE agent_questions SET executed = 1 WHERE id = ?1",
        rusqlite::params![id],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

// ── Workflow Rules ─────────────────────────────────────────────────────────────

#[derive(serde::Deserialize)]
pub struct WorkflowRuleInput {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_true_i64")]
    pub enabled: i64,
    pub project_id: Option<String>,
    pub condition_type: String,
    #[serde(default = "default_seven")]
    pub condition_threshold: i64,
    pub action_type: String,
    #[serde(default = "default_empty_json")]
    pub action_args: String,
    pub created_at: i64,
}

fn default_true_i64() -> i64 { 1 }
fn default_seven() -> i64 { 7 }
fn default_empty_json() -> String { "{}".to_string() }

#[tauri::command]
pub fn rule_create(rule: WorkflowRuleInput) -> Result<(), String> {
    let conn = crate::database::get_connection();
    let conn = conn.as_ref().ok_or("DB not initialized")?;
    conn.execute(
        "INSERT INTO workflow_rules (id, name, description, enabled, project_id, condition_type, condition_threshold, action_type, action_args, last_triggered, trigger_count, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, 0, ?10)",
        rusqlite::params![
            rule.id, rule.name, rule.description, rule.enabled, rule.project_id,
            rule.condition_type, rule.condition_threshold, rule.action_type, rule.action_args,
            rule.created_at
        ],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn rule_list() -> Result<Vec<serde_json::Value>, String> {
    let conn = crate::database::get_connection();
    let conn = conn.as_ref().ok_or("DB not initialized")?;
    let mut stmt = conn.prepare(
        "SELECT id, name, description, enabled, project_id, condition_type, condition_threshold, action_type, action_args, last_triggered, trigger_count, created_at FROM workflow_rules ORDER BY created_at DESC"
    ).map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |row| {
        Ok(serde_json::json!({
            "id": row.get::<_, String>(0)?,
            "name": row.get::<_, String>(1)?,
            "description": row.get::<_, String>(2)?,
            "enabled": row.get::<_, i64>(3)? != 0,
            "projectId": row.get::<_, Option<String>>(4)?,
            "conditionType": row.get::<_, String>(5)?,
            "conditionThreshold": row.get::<_, i64>(6)?,
            "actionType": row.get::<_, String>(7)?,
            "actionArgs": row.get::<_, String>(8)?,
            "lastTriggered": row.get::<_, Option<i64>>(9)?,
            "triggerCount": row.get::<_, i64>(10)?,
            "createdAt": row.get::<_, i64>(11)?,
        }))
    }).map_err(|e| e.to_string())?;
    rows.map(|r| r.map_err(|e| e.to_string())).collect()
}

#[tauri::command]
pub fn rule_update(rule: WorkflowRuleInput) -> Result<(), String> {
    let conn = crate::database::get_connection();
    let conn = conn.as_ref().ok_or("DB not initialized")?;
    conn.execute(
        "UPDATE workflow_rules SET name=?1, description=?2, enabled=?3, project_id=?4, condition_type=?5, condition_threshold=?6, action_type=?7, action_args=?8 WHERE id=?9",
        rusqlite::params![
            rule.name, rule.description, rule.enabled, rule.project_id,
            rule.condition_type, rule.condition_threshold, rule.action_type, rule.action_args,
            rule.id
        ],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn rule_delete(id: String) -> Result<usize, String> {
    // Rows affected: 0 rows != success.
    let conn = crate::database::get_connection();
    let conn = conn.as_ref().ok_or("DB not initialized")?;
    conn.execute("DELETE FROM workflow_rules WHERE id = ?1", rusqlite::params![id])
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rule_toggle(id: String, enabled: bool) -> Result<(), String> {
    let conn = crate::database::get_connection();
    let conn = conn.as_ref().ok_or("DB not initialized")?;
    conn.execute(
        "UPDATE workflow_rules SET enabled = ?1 WHERE id = ?2",
        rusqlite::params![if enabled { 1i64 } else { 0i64 }, id],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn rule_record_trigger(id: String, timestamp: i64) -> Result<(), String> {
    let conn = crate::database::get_connection();
    let conn = conn.as_ref().ok_or("DB not initialized")?;
    conn.execute(
        "UPDATE workflow_rules SET last_triggered = ?1, trigger_count = trigger_count + 1 WHERE id = ?2",
        rusqlite::params![timestamp, id],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

/// Extract text from a file supplied as base64-encoded bytes.
/// Handles XLSX/XLS via the shared extract_xlsx_text helper; everything else as UTF-8 text.
/// Used by the frontend when a file is selected via drag-and-drop (no native path available).
#[tauri::command]
pub fn extract_file_content_base64(filename: String, base64_content: String) -> Result<String, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&base64_content)
        .map_err(|e| format!("Invalid base64: {}", e))?;

    let ext = std::path::Path::new(&filename)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    match ext.as_str() {
        "xlsx" | "xls" => {
            // ONE component, from the caller's filename only, inside its own
            // per-call directory: `format!("gnb_upload_{}", filename)` with a
            // filename of `..\..\Startup\x.xlsx` escaped the temp directory and
            // wrote the decoded bytes wherever it pointed.
            let safe_name = std::path::Path::new(&filename)
                .file_name()
                .and_then(|n| n.to_str())
                .filter(|n| !n.is_empty())
                .unwrap_or("upload.xlsx");
            let dir = std::env::temp_dir().join(format!("gnb_upload_{}", uuid::Uuid::new_v4().simple()));
            std::fs::create_dir_all(&dir).map_err(|e| format!("Cannot create temp dir: {}", e))?;
            let temp_path = dir.join(safe_name);
            std::fs::write(&temp_path, &bytes).map_err(|e| format!("Cannot write temp file: {}", e))?;
            let result = extract_xlsx_text(&temp_path);
            let _ = std::fs::remove_file(&temp_path);
            let _ = std::fs::remove_dir(&dir);
            result
        }
        _ => String::from_utf8(bytes).map_err(|e| format!("File is not valid UTF-8 text: {}", e)),
    }
}

/// Load a project brief
#[tauri::command]
pub fn project_brief_load(project_id: String) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn
        .prepare("SELECT id, project_id, brief_json, language, version, created_at, updated_at FROM project_briefs WHERE project_id = ?1")
        .map_err(|e| format!("Failed to prepare: {}", e))?;

    let result = stmt
        .query_row(rusqlite::params![project_id], |row| {
            Ok(serde_json::json!({
                "id": row.get::<_, String>(0)?,
                "projectId": row.get::<_, String>(1)?,
                "briefData": row.get::<_, String>(2)?,
                "language": row.get::<_, String>(3)?,
                "version": row.get::<_, i64>(4)?,
                "createdAt": row.get::<_, i64>(5)?,
                "updatedAt": row.get::<_, i64>(6)?,
            }))
        })
        .map_err(|e| format!("Brief not found: {}", e))?;

    Ok(result)
}

// ── Discipline Hours Tracking ─────────────────────────────────────────────────

fn map_discipline(row: &rusqlite::Row) -> rusqlite::Result<serde_json::Value> {
    Ok(serde_json::json!({
        "id":           row.get::<_, String>(0)?,
        "projectId":    row.get::<_, String>(1)?,
        "nr":           row.get::<_, String>(2)?,
        "name":         row.get::<_, String>(3)?,
        "plannedHours": row.get::<_, f64>(4)?,
        "progressPct":  row.get::<_, f64>(5)?,
        "sortOrder":    row.get::<_, i64>(6)?,
        "createdAt":    row.get::<_, i64>(7)?,
        "updatedAt":    row.get::<_, i64>(8)?,
    }))
}

fn map_monthly_plan(row: &rusqlite::Row) -> rusqlite::Result<serde_json::Value> {
    Ok(serde_json::json!({
        "id":           row.get::<_, String>(0)?,
        "projectId":    row.get::<_, String>(1)?,
        "disciplineId": row.get::<_, String>(2)?,
        "month":        row.get::<_, String>(3)?,
        "plannedHours": row.get::<_, f64>(4)?,
        "createdAt":    row.get::<_, i64>(5)?,
        "updatedAt":    row.get::<_, i64>(6)?,
    }))
}

fn map_monthly_actual(row: &rusqlite::Row) -> rusqlite::Result<serde_json::Value> {
    Ok(serde_json::json!({
        "id":           row.get::<_, String>(0)?,
        "projectId":    row.get::<_, String>(1)?,
        "disciplineId": row.get::<_, String>(2)?,
        "month":        row.get::<_, String>(3)?,
        "actualHours":  row.get::<_, f64>(4)?,
        "note":         row.get::<_, String>(5)?,
        "createdAt":    row.get::<_, i64>(6)?,
        "updatedAt":    row.get::<_, i64>(7)?,
    }))
}

#[tauri::command]
pub fn discipline_list(project_id: String) -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("DB not initialized")?;
    let mut stmt = conn.prepare(
        "SELECT id, project_id, nr, name, planned_hours, progress_pct, sort_order, created_at, updated_at \
         FROM project_disciplines WHERE project_id = ?1 ORDER BY sort_order, nr, name"
    ).map_err(|e| e.to_string())?;
    let rows = stmt.query_map(rusqlite::params![project_id], map_discipline)
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    Ok(rows)
}

#[tauri::command]
pub fn discipline_create(data: serde_json::Value) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("DB not initialized")?;
    let id = uuid::Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp_millis();
    let project_id = data.get("projectId").and_then(|v| v.as_str()).ok_or("projectId required")?.to_string();
    let nr           = data.get("nr").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let name         = data.get("name").and_then(|v| v.as_str()).ok_or("name required")?.to_string();
    let planned_hrs  = data.get("plannedHours").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let progress_pct = data.get("progressPct").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let sort_order   = data.get("sortOrder").and_then(|v| v.as_i64()).unwrap_or(0);
    conn.execute(
        "INSERT INTO project_disciplines (id, project_id, nr, name, planned_hours, progress_pct, sort_order, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        rusqlite::params![id, project_id, nr, name, planned_hrs, progress_pct, sort_order, now, now],
    ).map_err(|e| e.to_string())?;
    let mut stmt = conn.prepare(
        "SELECT id, project_id, nr, name, planned_hours, progress_pct, sort_order, created_at, updated_at \
         FROM project_disciplines WHERE id = ?1"
    ).map_err(|e| e.to_string())?;
    let row = stmt.query_row(rusqlite::params![id], map_discipline).map_err(|e| e.to_string())?;
    Ok(row)
}

#[tauri::command]
pub fn discipline_update(id: String, data: serde_json::Value) -> Result<serde_json::Value, String> {
    let now = chrono::Utc::now().timestamp_millis();
    let current = {
        let guard = database::get_connection();
        let conn = guard.as_ref().ok_or("DB not initialized")?;
        let mut stmt = conn.prepare(
            "SELECT id, project_id, nr, name, planned_hours, progress_pct, sort_order, created_at, updated_at \
             FROM project_disciplines WHERE id = ?1"
        ).map_err(|e| e.to_string())?;
        stmt.query_row(rusqlite::params![id], map_discipline).map_err(|e| e.to_string())?
    };
    let nr           = data.get("nr").and_then(|v| v.as_str()).unwrap_or_else(|| current["nr"].as_str().unwrap_or("")).to_string();
    let name         = data.get("name").and_then(|v| v.as_str()).unwrap_or_else(|| current["name"].as_str().unwrap_or("")).to_string();
    let planned_hrs  = data.get("plannedHours").and_then(|v| v.as_f64()).unwrap_or_else(|| current["plannedHours"].as_f64().unwrap_or(0.0));
    let progress_pct = data.get("progressPct").and_then(|v| v.as_f64()).unwrap_or_else(|| current["progressPct"].as_f64().unwrap_or(0.0));
    let sort_order   = data.get("sortOrder").and_then(|v| v.as_i64()).unwrap_or_else(|| current["sortOrder"].as_i64().unwrap_or(0));
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("DB not initialized")?;
    conn.execute(
        "UPDATE project_disciplines SET nr=?1, name=?2, planned_hours=?3, progress_pct=?4, sort_order=?5, updated_at=?6 WHERE id=?7",
        rusqlite::params![nr, name, planned_hrs, progress_pct, sort_order, now, id],
    ).map_err(|e| e.to_string())?;
    let mut stmt = conn.prepare(
        "SELECT id, project_id, nr, name, planned_hours, progress_pct, sort_order, created_at, updated_at \
         FROM project_disciplines WHERE id = ?1"
    ).map_err(|e| e.to_string())?;
    let row = stmt.query_row(rusqlite::params![id], map_discipline).map_err(|e| e.to_string())?;
    Ok(row)
}

#[tauri::command]
pub fn discipline_delete(id: String) -> Result<usize, String> {
    // Rows affected: 0 rows != success.
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("DB not initialized")?;
    conn.execute("DELETE FROM project_disciplines WHERE id = ?1", rusqlite::params![id])
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn discipline_monthly_plan_list(project_id: String) -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("DB not initialized")?;
    let mut stmt = conn.prepare(
        "SELECT id, project_id, discipline_id, month, planned_hours, created_at, updated_at \
         FROM discipline_monthly_plan WHERE project_id = ?1 ORDER BY discipline_id, month"
    ).map_err(|e| e.to_string())?;
    let rows = stmt.query_map(rusqlite::params![project_id], map_monthly_plan)
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    Ok(rows)
}

#[tauri::command]
pub fn discipline_monthly_plan_upsert(data: serde_json::Value) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("DB not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();
    let id = uuid::Uuid::new_v4().to_string();
    let project_id    = data.get("projectId").and_then(|v| v.as_str()).ok_or("projectId required")?.to_string();
    let discipline_id = data.get("disciplineId").and_then(|v| v.as_str()).ok_or("disciplineId required")?.to_string();
    let month         = data.get("month").and_then(|v| v.as_str()).ok_or("month required")?.to_string();
    let planned_hrs   = data.get("plannedHours").and_then(|v| v.as_f64()).unwrap_or(0.0);
    conn.execute(
        "INSERT INTO discipline_monthly_plan (id, project_id, discipline_id, month, planned_hours, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) \
         ON CONFLICT(discipline_id, month) DO UPDATE SET planned_hours=excluded.planned_hours, updated_at=excluded.updated_at",
        rusqlite::params![id, project_id, discipline_id, month, planned_hrs, now, now],
    ).map_err(|e| e.to_string())?;
    let mut stmt = conn.prepare(
        "SELECT id, project_id, discipline_id, month, planned_hours, created_at, updated_at \
         FROM discipline_monthly_plan WHERE discipline_id = ?1 AND month = ?2"
    ).map_err(|e| e.to_string())?;
    let row = stmt.query_row(rusqlite::params![discipline_id, month], map_monthly_plan).map_err(|e| e.to_string())?;
    Ok(row)
}

#[tauri::command]
pub fn discipline_monthly_actuals_list(project_id: String) -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("DB not initialized")?;
    let mut stmt = conn.prepare(
        "SELECT id, project_id, discipline_id, month, actual_hours, note, created_at, updated_at \
         FROM discipline_monthly_actuals WHERE project_id = ?1 ORDER BY discipline_id, month"
    ).map_err(|e| e.to_string())?;
    let rows = stmt.query_map(rusqlite::params![project_id], map_monthly_actual)
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    Ok(rows)
}

#[tauri::command]
pub fn discipline_monthly_actuals_upsert(data: serde_json::Value) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("DB not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();
    let id = uuid::Uuid::new_v4().to_string();
    let project_id    = data.get("projectId").and_then(|v| v.as_str()).ok_or("projectId required")?.to_string();
    let discipline_id = data.get("disciplineId").and_then(|v| v.as_str()).ok_or("disciplineId required")?.to_string();
    let month         = data.get("month").and_then(|v| v.as_str()).ok_or("month required")?.to_string();
    let actual_hrs    = data.get("actualHours").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let note          = data.get("note").and_then(|v| v.as_str()).unwrap_or("").to_string();
    conn.execute(
        "INSERT INTO discipline_monthly_actuals (id, project_id, discipline_id, month, actual_hours, note, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) \
         ON CONFLICT(discipline_id, month) DO UPDATE SET actual_hours=excluded.actual_hours, note=excluded.note, updated_at=excluded.updated_at",
        rusqlite::params![id, project_id, discipline_id, month, actual_hrs, note, now, now],
    ).map_err(|e| e.to_string())?;
    let mut stmt = conn.prepare(
        "SELECT id, project_id, discipline_id, month, actual_hours, note, created_at, updated_at \
         FROM discipline_monthly_actuals WHERE discipline_id = ?1 AND month = ?2"
    ).map_err(|e| e.to_string())?;
    let row = stmt.query_row(rusqlite::params![discipline_id, month], map_monthly_actual).map_err(|e| e.to_string())?;
    Ok(row)
}

#[tauri::command]
pub fn discipline_monthly_actuals_delete(id: String) -> Result<usize, String> {
    // Rows affected: 0 rows != success.
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("DB not initialized")?;
    conn.execute("DELETE FROM discipline_monthly_actuals WHERE id = ?1", rusqlite::params![id])
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn discipline_get_summary(project_id: String) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("DB not initialized")?;

    let mut stmt = conn.prepare(
        "SELECT id, planned_hours, progress_pct FROM project_disciplines WHERE project_id = ?1"
    ).map_err(|e| e.to_string())?;
    let disciplines: Vec<(String, f64, f64)> = stmt.query_map(rusqlite::params![project_id], |row| {
        Ok((row.get::<_,String>(0)?, row.get::<_,f64>(1)?, row.get::<_,f64>(2)?))
    }).map_err(|e| e.to_string())?
    .filter_map(|r| r.ok())
    .collect();

    if disciplines.is_empty() {
        return Ok(serde_json::json!({
            "totalBudgetHours": 0.0, "totalActualHours": 0.0,
            "budgetRatioPercent": 0.0, "weightedProgress": 0.0,
            "weightedCpi": 0.0, "totalEacHours": 0.0, "totalVarianceHours": 0.0,
            "criticalCount": 0, "warningCount": 0, "healthyCount": 0,
            "rowCount": 0, "overrun": false
        }));
    }

    let mut act_stmt = conn.prepare(
        "SELECT discipline_id, COALESCE(SUM(actual_hours), 0) FROM discipline_monthly_actuals \
         WHERE project_id = ?1 GROUP BY discipline_id"
    ).map_err(|e| e.to_string())?;
    let actuals_map: std::collections::HashMap<String, f64> = act_stmt.query_map(rusqlite::params![project_id], |row| {
        Ok((row.get::<_,String>(0)?, row.get::<_,f64>(1)?))
    }).map_err(|e| e.to_string())?
    .filter_map(|r| r.ok())
    .collect();

    let mut total_bac = 0.0f64;
    let mut total_ac = 0.0f64;
    let mut ev_sum = 0.0f64;
    let mut critical = 0i64;
    let mut warning = 0i64;
    let mut healthy = 0i64;

    for (disc_id, planned, progress) in &disciplines {
        let ac = actuals_map.get(disc_id).copied().unwrap_or(0.0);
        let ev = planned * (progress / 100.0);
        let cpi = if ac > 0.0 { ev / ac } else { 0.0 };
        total_bac += planned;
        total_ac += ac;
        ev_sum += ev;
        if cpi > 0.0 && cpi < 0.7 { critical += 1; }
        else if cpi > 0.0 && cpi < 0.9 { warning += 1; }
        else if cpi >= 0.9 { healthy += 1; }
    }

    let overall_cpi = if total_ac > 0.0 { ev_sum / total_ac } else { 0.0 };
    let total_eac = if overall_cpi > 0.0 { total_bac / overall_cpi } else { total_bac };
    let variance = total_eac - total_bac;
    let ratio_pct = if total_bac > 0.0 { (total_ac / total_bac) * 100.0 } else { 0.0 };
    let weighted_progress = if total_bac > 0.0 { (ev_sum / total_bac) * 100.0 } else { 0.0 };
    let overrun = total_ac > total_bac * 1.15;

    Ok(serde_json::json!({
        "totalBudgetHours": total_bac,
        "totalActualHours": total_ac,
        "budgetRatioPercent": ratio_pct,
        "weightedProgress": weighted_progress,
        "weightedCpi": overall_cpi,
        "totalEacHours": total_eac,
        "totalVarianceHours": variance,
        "criticalCount": critical,
        "warningCount": warning,
        "healthyCount": healthy,
        "rowCount": disciplines.len() as i64,
        "overrun": overrun,
    }))
}

// ── Project health history ────────────────────────────────────────────────────

#[tauri::command]
pub fn project_health_history_record(data: serde_json::Value) -> Result<(), String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("DB not initialized")?;
    let project_id = data.get("projectId").and_then(|v| v.as_str())
        .ok_or("projectId is required")?;
    let health_score  = data.get("healthScore").and_then(|v| v.as_i64()).unwrap_or(0);
    let urgency_score = data.get("urgencyScore").and_then(|v| v.as_i64()).unwrap_or(0);
    let overdue_tasks = data.get("overdueTasks").and_then(|v| v.as_i64()).unwrap_or(0);
    let overdue_rfis  = data.get("overdueRfis").and_then(|v| v.as_i64()).unwrap_or(0);
    let id = uuid::Uuid::new_v4().to_string();
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let now_ms = chrono::Utc::now().timestamp_millis();
    conn.execute(
        "INSERT INTO project_health_history (id, project_id, recorded_date, health_score, urgency_score, overdue_tasks, overdue_rfis, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(project_id, recorded_date) DO UPDATE SET
           health_score = excluded.health_score,
           urgency_score = excluded.urgency_score,
           overdue_tasks = excluded.overdue_tasks,
           overdue_rfis = excluded.overdue_rfis",
        rusqlite::params![id, project_id, today, health_score, urgency_score, overdue_tasks, overdue_rfis, now_ms],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn project_health_history_get(data: serde_json::Value) -> Result<serde_json::Value, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("DB not initialized")?;
    let project_id = data.get("projectId").and_then(|v| v.as_str())
        .ok_or("projectId is required")?;
    let limit = data.get("daysBack").and_then(|v| v.as_i64()).unwrap_or(30);
    let mut stmt = conn.prepare(
        "SELECT recorded_date, health_score, urgency_score, overdue_tasks, overdue_rfis
         FROM project_health_history
         WHERE project_id = ?1
         ORDER BY recorded_date DESC
         LIMIT ?2"
    ).map_err(|e| e.to_string())?;
    let rows: Vec<serde_json::Value> = stmt.query_map(
        rusqlite::params![project_id, limit],
        |row| {
            Ok(serde_json::json!({
                "date": row.get::<_, String>(0)?,
                "healthScore": row.get::<_, i64>(1)?,
                "urgencyScore": row.get::<_, i64>(2)?,
                "overdueTasks": row.get::<_, i64>(3)?,
                "overdueRfis": row.get::<_, i64>(4)?,
            }))
        }
    ).map_err(|e| e.to_string())?
    .filter_map(|r| r.ok())
    .collect();
    Ok(serde_json::json!(rows))
}

// ============================================================================
// GENERATED DOCUMENT LIBRARY
// ============================================================================

/// Sanitise a caller-supplied file name into a single safe path segment.
///
/// The name reaches this command from a model-generated tool argument, so it is
/// untrusted: strip directory separators, traversal, and anything that is not a
/// plain filename character.
pub(crate) fn sanitize_library_file_name(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            'a'..='z' | 'A'..='Z' | '0'..='9' | '.' | '-' | '_' | ' ' => c,
            // Punctuation a professional document title carries ("Áætlun —
            // undirbúningur, niðurrif (drög)"). Every one is a valid Windows
            // file-name character and none can form a path: separators, `:`,
            // `*`, `?`, quotes, `<`, `>` and `|` still map to `_`.
            ',' | '(' | ')' | '–' | '—' => c,
            // Keep Icelandic letters — project and document names rely on them.
            'á' | 'é' | 'í' | 'ó' | 'ú' | 'ý' | 'þ' | 'æ' | 'ö' | 'ð' => c,
            'Á' | 'É' | 'Í' | 'Ó' | 'Ú' | 'Ý' | 'Þ' | 'Æ' | 'Ö' | 'Ð' => c,
            _ => '_',
        })
        .collect();
    let trimmed = cleaned.trim_matches(['.', ' '].as_ref()).to_string();
    if trimmed.is_empty() {
        format!("document-{}", Uuid::new_v4())
    } else {
        // Guard against absurdly long names blowing the OS path limit.
        trimmed.chars().take(120).collect()
    }
}

/// Choose a UNIQUE file name and write the bytes there.
///
/// A library file is referenced by a document row and by Work Product revisions.
/// Overwriting `name.ext` because a later operation used the same display name
/// silently changed the bytes an earlier revision still points at. The display
/// name is not a storage identity: the first writer gets `name.ext`, the next
/// `name (2).ext`, and so on. `create_new(true)` reserves the name atomically, so
/// two concurrent writers cannot both choose it.
fn write_unique_library_file(
    dir: &std::path::Path,
    requested_name: &str,
    bytes: &[u8],
) -> Result<(std::path::PathBuf, String), String> {
    use std::io::Write;

    let base = sanitize_library_file_name(requested_name);
    let (stem, ext) = match base.rfind('.') {
        Some(index) if index > 0 => (&base[..index], &base[index..]),
        _ => (base.as_str(), ""),
    };
    for index in 1..=999u32 {
        let suffix = if index == 1 { String::new() } else { format!(" ({})", index) };
        let available = 120usize.saturating_sub(ext.chars().count() + suffix.chars().count());
        let safe_stem: String = stem.chars().take(available.max(1)).collect();
        let name = format!("{}{}{}", safe_stem, suffix, ext);
        let path = dir.join(&name);
        let mut file = match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("Failed to reserve the document file: {}", error)),
        };
        if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
            let _ = std::fs::remove_file(&path);
            return Err(format!("Failed to write document: {}", error));
        }
        return Ok((path, name));
    }
    Err("Too many files with this name already exist in the notebook library.".to_string())
}

/// Write a generated document (PDF/DOCX/XLSX/MD) into the notebook's managed
/// library folder and return its absolute path.
///
/// Layout: `{app_data_dir}/library/{knowledge_base_id}/{unique_file_name}`
///
/// Bytes arrive base64-encoded because the IPC boundary is JSON — the same
/// approach `extract_file_content_base64` already uses for uploads. The caller
/// is expected to follow up with `knowledgebase_add_document` so the document is
/// searchable; this command only owns the file on disk. It NEVER overwrites an
/// existing file: a distinct document/revision keeps a distinct storage identity.
#[command]
pub fn knowledgebase_write_library_file(
    app: tauri::AppHandle,
    knowledge_base_id: String,
    file_name: String,
    base64_content: String,
) -> Result<serde_json::Value, String> {
    use base64::Engine;

    if knowledge_base_id.trim().is_empty() {
        return Err("knowledgeBaseId is required".to_string());
    }

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&base64_content)
        .map_err(|e| format!("Invalid base64 content: {}", e))?;

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))?;
    let dir = crate::paths::resolve_data_dir(&app_data)
        .join("library")
        .join(sanitize_library_file_name(&knowledge_base_id));

    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create library folder: {}", e))?;

    let (path, stored_name) = write_unique_library_file(&dir, &file_name, &bytes)?;

    Ok(serde_json::json!({
        "success": true,
        "path": path.to_string_lossy(),
        "fileName": stored_name,
        "bytes": bytes.len(),
    }))
}

/// List the files in a notebook's generated-document library.
#[command]
pub fn knowledgebase_list_library_files(
    app: tauri::AppHandle,
    knowledge_base_id: String,
) -> Result<serde_json::Value, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))?;
    let dir = crate::paths::resolve_data_dir(&app_data)
        .join("library")
        .join(sanitize_library_file_name(&knowledge_base_id));

    if !dir.exists() {
        return Ok(serde_json::json!([]));
    }

    let mut files: Vec<serde_json::Value> = std::fs::read_dir(&dir)
        .map_err(|e| format!("Failed to read library folder: {}", e))?
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let meta = entry.metadata().ok()?;
            if !meta.is_file() {
                return None;
            }
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            Some(serde_json::json!({
                "name": entry.file_name().to_string_lossy(),
                "path": entry.path().to_string_lossy(),
                "bytes": meta.len(),
                "modifiedAt": modified,
            }))
        })
        .collect();

    // Newest first — the panel shows the most recently generated document on top.
    files.sort_by(|a, b| {
        b.get("modifiedAt")
            .and_then(|v| v.as_i64())
            .unwrap_or(0)
            .cmp(&a.get("modifiedAt").and_then(|v| v.as_i64()).unwrap_or(0))
    });

    Ok(serde_json::json!(files))
}

// ============================================================================
// VISUAL SOURCE RESOLUTION (3.79.0)
// ============================================================================
//
// ONE canonical resolver for Notebook visual evidence:
//
//   sourceId + expected project  →  verified visual source | honest unavailable
//
// It is the ONLY way image bytes reach an artifact, the workspace UI or the
// publication renderer. It:
//
//   1. resolves the document and proves its knowledge base is linked to the
//      expected project (a source of Project A never resolves in Project B);
//   2. resolves the asset and refuses anything that is not an image;
//   3. resolves the MANAGED canonical bytes — migrating a legacy external-path
//      asset once when its bytes hash to the stored SHA-256 (§2.3 of the
//      acceptance contract), and refusing when they do not;
//   4. re-hashes the bytes and compares to the stored SHA-256 — a mismatch
//      refuses and the bytes are never served;
//   5. detects the real format from MAGIC BYTES (an extension is not authority);
//   6. bounds size and pixels; a decode failure is `malformed_image`;
//   7. returns safe metadata plus a bounded PRESENTATION derivative (the
//      original file is never mutated, and no filesystem path ever leaves this
//      process on the response — the model has no path input at all).

/// Hard bounds. The original is bounded before decoding; the pixel count is
/// checked from header dimensions BEFORE a decode allocates.
pub const VISUAL_SOURCE_MAX_BYTES: u64 = 60 * 1024 * 1024;
pub const VISUAL_SOURCE_MAX_PIXELS: u64 = 80_000_000;
/// The presentation derivative the UI and the DOCX embed: bounded dimension,
/// bounded bytes. The original stays the record; this is a view of it.
pub const VISUAL_PRESENTATION_MAX_DIM: u32 = 1600;
pub const VISUAL_PRESENTATION_FALLBACK_DIM: u32 = 1024;
pub const VISUAL_PRESENTATION_MAX_BYTES: usize = 8 * 1024 * 1024;

/// The actual format, from magic bytes. This — never the file extension — is
/// what the resolver trusts.
pub fn detect_visual_format(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 8 && bytes[..8] == [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A] {
        return Some("png");
    }
    if bytes.len() >= 3 && bytes[..3] == [0xFF, 0xD8, 0xFF] {
        return Some("jpeg");
    }
    if bytes.len() >= 6 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        return Some("gif");
    }
    if bytes.len() >= 2 && bytes.starts_with(b"BM") {
        return Some("bmp");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("webp");
    }
    if bytes.len() >= 4 && (bytes.starts_with(b"II*\0") || bytes.starts_with(b"MM\0*")) {
        return Some("tiff");
    }
    None
}

/// Format labels this build can DECODE (tiff detection exists so the refusal
/// can say `unsupported_format` truthfully rather than "not an image").
pub(crate) fn decodable_image_format(label: &str) -> Option<image::ImageFormat> {
    match label {
        "png" => Some(image::ImageFormat::Png),
        "jpeg" => Some(image::ImageFormat::Jpeg),
        "gif" => Some(image::ImageFormat::Gif),
        "bmp" => Some(image::ImageFormat::Bmp),
        "webp" => Some(image::ImageFormat::WebP),
        _ => None,
    }
}

fn visual_unavailable(code: &str, reason: &str) -> serde_json::Value {
    serde_json::json!({ "status": "unavailable", "code": code, "reason": reason })
}

struct VisualSourceRef {
    doc_name: String,
    kb_id: String,
    asset_id: String,
}

fn load_visual_source_ref(source_id: &str) -> Result<Option<VisualSourceRef>, String> {
    let rows = database::query(
        "SELECT name, knowledge_base_id, metadata FROM knowledge_base_documents WHERE id = ?1",
        &[&source_id],
        |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        },
    )
    .map_err(|e| e.to_string())?;
    let Some((doc_name, kb_id, metadata_json)) = rows.into_iter().next() else {
        return Ok(None);
    };
    let metadata: serde_json::Value = serde_json::from_str(&metadata_json).unwrap_or_default();
    let asset_id = metadata
        .get("assetId")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    Ok(Some(VisualSourceRef { doc_name, kb_id, asset_id }))
}

fn kb_linked_to_project(project_id: &str, kb_id: &str) -> Result<bool, String> {
    let rows = database::query(
        "SELECT COUNT(*) FROM project_knowledge_bases WHERE project_id = ?1 AND knowledge_base_id = ?2",
        &[&project_id, &kb_id],
        |row| row.get::<_, i64>(0),
    )
    .map_err(|e| e.to_string())?;
    Ok(rows.into_iter().next().unwrap_or(0) > 0)
}

fn load_asset_row(asset_id: &str) -> Result<Option<(String, String, String)>, String> {
    let rows = database::query(
        "SELECT type, path, sha256 FROM assets WHERE id = ?1",
        &[&asset_id],
        |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        },
    )
    .map_err(|e| e.to_string())?;
    Ok(rows.into_iter().next())
}

/// The ingest-time vision model, when the asset was analysed — the app-owned
/// fact behind "its meaning reached the synthesis model as text, not pixels".
///
/// Returns `(model, recorded)`:
///   • `recorded: true` — the row was written by a build that stores the model
///     that ACTUALLY ran (3.79.1), so the model is a fact.
///   • `recorded: false` — a legacy row. `asset_vision.vision_model` was
///     hard-coded to the local model even when cloud vision answered
///     (`process_image` prefers the cloud backend), so which model ran it is not
///     knowable from the row. The analysis itself is real; the attribution is
///     not, and provenance must say so instead of repeating a guess.
fn vision_provenance_for(asset_id: &str) -> Result<Option<(String, bool, String)>, String> {
    let rows = database::query(
        "SELECT vision_model, details_json, latest_revision_id FROM asset_vision WHERE asset_id = ?1",
        &[&asset_id],
        |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        },
    )
    .map_err(|e| e.to_string())?;
    Ok(rows.into_iter().next().map(|(model, details, revision)| {
        let recorded = serde_json::from_str::<serde_json::Value>(&details)
            .ok()
            .and_then(|v| {
                v.get("visionAttribution")
                    .and_then(|x| x.as_str())
                    .map(|s| s == "recorded")
            })
            .unwrap_or(false);
        (model, recorded, revision)
    }))
}

fn is_managed_path(asset_path: &str, root: &std::path::Path) -> bool {
    std::path::Path::new(asset_path).starts_with(root)
}

/// Is `path` really inside `root` when `..` and symlinks are resolved?
///
/// The lexical check above is necessary but not sufficient: `Path::starts_with`
/// compares components, so `source_assets/a/../../elsewhere` passes it. Both
/// sides are canonicalised here, which also resolves a symlink planted inside
/// the managed directory. A path that cannot be resolved (or no longer exists)
/// is NOT "inside" — the caller reports the missing file separately.
fn path_within_root(path: &std::path::Path, root: &std::path::Path) -> bool {
    match (std::fs::canonicalize(path), std::fs::canonicalize(root)) {
        (Ok(resolved), Ok(resolved_root)) => resolved.starts_with(resolved_root),
        _ => false,
    }
}

/// The canonical bytes, verified — with the bounded legacy migration.
///
///   managed copy at `assets.path` → hash-checked, served
///   managed copy under THIS root → hash-checked, served (stale path healed)
///   legacy external, hash ok     → copied into managed storage ONCE, then served
///   legacy external missing      → missing_file
///   stored hash empty            → unreadable (a hash we cannot verify is not evidence)
///   anything mismatching         → hash_mismatch; the bytes are never served
fn read_verified_canonical(
    root: &std::path::Path,
    asset_id: &str,
    asset_path: &str,
    stored_sha: &str,
    extension_hint: &str,
) -> std::result::Result<Vec<u8>, (&'static str, String)> {
    if is_managed_path(asset_path, root) {
        let bytes = std::fs::read(asset_path).map_err(|e| {
            (
                "missing_file",
                format!("The source image is missing from the app's own storage ({}).", e),
            )
        })?;
        if stored_sha.trim().is_empty() {
            return Err((
                "unreadable",
                "The source image has no recorded content hash, so its bytes cannot be verified."
                    .to_string(),
            ));
        }
        if sha256_hex(&bytes) != stored_sha {
            return Err((
                "hash_mismatch",
                "The stored image no longer matches its recorded content hash, so it is not shown."
                    .to_string(),
            ));
        }
        return Ok(bytes);
    }

    // `assets.path` is not under THIS root, but the canonical managed copy may
    // still be — the row was restored onto a different machine/app-data root,
    // or a previous resolution already made the copy while the recorded path
    // stayed external. The directory is keyed by the asset id from the row and
    // the bytes are re-hashed, so a filename is never accepted as proof.
    if let Some(managed) = find_managed_copy(root, asset_id, stored_sha) {
        let bytes = std::fs::read(&managed).map_err(|e| {
            (
                "missing_file",
                format!("The source image is missing from the app's own storage ({}).", e),
            )
        })?;
        if sha256_hex(&bytes) != stored_sha {
            return Err((
                "hash_mismatch",
                "The stored image no longer matches its recorded content hash, so it is not shown."
                    .to_string(),
            ));
        }
        // Heal the recorded path so the next resolution finds it directly. The
        // bytes are already verified, so a failed bookkeeping update does not
        // block them — the copy is re-found by the same rule next time.
        let now = chrono::Utc::now().timestamp_millis();
        let _ = database::execute(
            "UPDATE assets SET path = ?2, updated_at = ?3 WHERE id = ?1",
            &[&asset_id, &managed.to_string_lossy().to_string(), &now],
        );
        return Ok(bytes);
    }

    // Legacy: `assets.path` is the user's original file.
    if stored_sha.trim().is_empty() {
        return Err((
            "unreadable",
            "The source image has no recorded content hash, so its bytes cannot be verified."
                .to_string(),
        ));
    }
    let bytes = std::fs::read(asset_path).map_err(|_| {
        (
            "missing_file",
            "The original image file is no longer where it was uploaded from; no durable copy \
             was made for it."
                .to_string(),
        )
    })?;
    if sha256_hex(&bytes) != stored_sha {
        return Err((
            "hash_mismatch",
            "The file at the recorded path no longer matches the uploaded image's content hash, \
             so it is not used."
                .to_string(),
        ));
    }
    // Verified — copy it into managed storage once. The extension is derived
    // from the magic bytes, not from the legacy path.
    let extension_hint = detect_visual_format(&bytes).unwrap_or(extension_hint);
    let managed = write_managed_source_copy(root, asset_id, stored_sha, extension_hint, &bytes)
        .map_err(|e| ("unreadable", e))?;
    let now = chrono::Utc::now().timestamp_millis();
    database::execute(
        "UPDATE assets SET path = ?2, updated_at = ?3 WHERE id = ?1",
        &[&asset_id, &managed.to_string_lossy().to_string(), &now],
    )
    .map_err(|e| ("unreadable", format!("The verified copy could not be recorded: {}", e)))?;
    Ok(bytes)
}

pub(crate) struct Presentation {
    pub(crate) bytes: Vec<u8>,
    pub(crate) format: &'static str,
    pub(crate) width: u32,
    pub(crate) height: u32,
}

/// The presentation format rule: keep LOSSLESS sources lossless (a drawing or
/// screenshot exported as PNG must not acquire JPEG artefacts on its way into a
/// construction document), and compress the photographic formats. PNG also
/// carries alpha, which JPEG cannot.
pub(crate) fn presentation_is_png(format_label: &str, has_alpha: bool) -> bool {
    has_alpha || matches!(format_label, "png" | "gif" | "bmp")
}

pub(crate) fn encode_presentation(
    img: &image::DynamicImage,
    has_alpha: bool,
    lossless: bool,
    quality: u8,
) -> Result<Presentation, String> {
    use image::ImageFormat;
    if lossless {
        let mut buf: Vec<u8> = Vec::new();
        if has_alpha {
            let rgba = img.to_rgba8();
            image::DynamicImage::ImageRgba8(rgba)
                .write_to(&mut std::io::Cursor::new(&mut buf), ImageFormat::Png)
                .map_err(|e| e.to_string())?;
        } else {
            let rgb = img.to_rgb8();
            image::DynamicImage::ImageRgb8(rgb)
                .write_to(&mut std::io::Cursor::new(&mut buf), ImageFormat::Png)
                .map_err(|e| e.to_string())?;
        }
        Ok(Presentation { bytes: buf, format: "png", width: img.width(), height: img.height() })
    } else {
        use image::codecs::jpeg::JpegEncoder;
        let rgb = img.to_rgb8();
        let mut buf: Vec<u8> = Vec::new();
        let mut encoder = JpegEncoder::new_with_quality(std::io::Cursor::new(&mut buf), quality);
        encoder
            .encode(rgb.as_raw(), rgb.width(), rgb.height(), image::ColorType::Rgb8.into())
            .map_err(|e| e.to_string())?;
        Ok(Presentation { bytes: buf, format: "jpeg", width: img.width(), height: img.height() })
    }
}

/// A bounded presentation derivative of the verified original. Never mutates
/// the original; never upscales; preserves the aspect ratio; honours EXIF
/// orientation where the decoder supports it.
///
/// The derivative work now lives in [`crate::vision_pipeline`], which builds the
/// SAME overview plus (for a drawing) the high-resolution tiles in one decode,
/// so the resolver and the ingest worker cannot disagree about the overview.

/// The resolver core — no `AppHandle`, so it is unit-testable against a real
/// database and a temp `app_data` directory (`publish_commit_in`'s pattern).
pub fn resolve_visual_source_in(
    app_data: &std::path::Path,
    source_id: &str,
    project_id: &str,
    include_presentation: bool,
) -> Result<serde_json::Value, String> {
    use base64::Engine;

    if source_id.trim().is_empty() || project_id.trim().is_empty() {
        return Ok(visual_unavailable(
            "not_authorized",
            "A visual source is resolved for one source and one project; neither may be empty.",
        ));
    }

    let Some(source) = load_visual_source_ref(source_id)? else {
        return Ok(visual_unavailable("not_found", "No such source exists in the Notebook."));
    };
    if !kb_linked_to_project(project_id, &source.kb_id)? {
        return Ok(visual_unavailable(
            "not_authorized",
            "The source belongs to a notebook that is not linked to this project.",
        ));
    }
    if source.asset_id.trim().is_empty() {
        return Ok(visual_unavailable(
            "not_found",
            "The source has no stored file — only the document record exists.",
        ));
    }
    let Some((asset_kind, asset_path, stored_sha)) = load_asset_row(&source.asset_id)? else {
        return Ok(visual_unavailable("not_found", "The source's stored file record is missing."));
    };
    if asset_kind != "image" {
        return Ok(visual_unavailable(
            "not_image",
            "Only image sources can be embedded as visual evidence.",
        ));
    }

    let root = source_assets_root(app_data);
    let bytes = match read_verified_canonical(&root, &source.asset_id, &asset_path, &stored_sha, "bin") {
        Ok(bytes) => bytes,
        Err((code, reason)) => return Ok(visual_unavailable(code, &reason)),
    };
    if bytes.len() as u64 > VISUAL_SOURCE_MAX_BYTES {
        return Ok(visual_unavailable(
            "too_large",
            &format!(
                "The source image is {:.1} MB — larger than the {} MB bound for visual evidence.",
                bytes.len() as f64 / (1024.0 * 1024.0),
                VISUAL_SOURCE_MAX_BYTES / (1024 * 1024)
            ),
        ));
    }
    if bytes.is_empty() || detect_visual_format(&bytes).is_none() {
        return Ok(visual_unavailable(
            "malformed_image",
            "The stored file is not a readable image (its content does not match any supported image format).",
        ));
    }
    let format_label = detect_visual_format(&bytes).unwrap_or("");
    // The deterministic adaptive pipeline: ONE decode builds the overview and,
    // for a drawing/document large enough that the overview would blur detail,
    // a bounded set of native-resolution tiles with source coordinates
    // (Blocker 1). A photograph is untouched — no tiles, overview only.
    let derived = match crate::vision_pipeline::build_adapted_derivatives(
        &bytes,
        format_label,
        Some(&source.doc_name),
        include_presentation,
    ) {
        Ok(d) => d,
        Err((code, reason)) => return Ok(visual_unavailable(code, &reason)),
    };
    let presentation = derived.overview;

    // Vision provenance, honestly: the analysis happened iff a row exists, but
    // the MODEL is only reported when the row records the model that actually
    // ran (3.79.1). A legacy row carries the hard-coded local label and is not
    // presented as a fact it cannot support.
    let vision = vision_provenance_for(&source.asset_id)?;
    let ingested_vision = vision.is_some();
    let (vision_model, vision_revision_id) = match vision {
        Some((model, recorded, revision)) => (
            if recorded { Some(model) } else { None },
            if revision.is_empty() { None } else { Some(revision) },
        ),
        None => (None, None),
    };

    // The STORED (header) dimensions — the contract the resolver has always
    // reported, un-oriented. The pipeline's `original_*` are the ORIENTED
    // analysis grid (EXIF applied), which the tiles' coordinates live in.
    let header_dims = {
        use image::ImageReader;
        match decodable_image_format(format_label) {
            Some(fmt) => ImageReader::with_format(std::io::Cursor::new(&bytes), fmt)
                .into_dimensions()
                .ok(),
            None => None,
        }
    };

    let mut result = serde_json::json!({
        "status": "ok",
        "sourceId": source_id,
        "projectId": project_id,
        "knowledgeBaseId": source.kb_id,
        "name": source.doc_name,
        "format": format_label,
        "width": header_dims.map(|d| d.0).unwrap_or(derived.original_width),
        "height": header_dims.map(|d| d.1).unwrap_or(derived.original_height),
        "analysisWidth": derived.original_width,
        "analysisHeight": derived.original_height,
        "bytes": bytes.len(),
        "sha256": stored_sha,
        "ingestedVision": ingested_vision,
        "visionModel": vision_model,
        "visionRevisionId": vision_revision_id,
        "visualClass": derived.class.as_str(),
        "tileCount": derived.tiles.len(),
    });
    if include_presentation {
        let b64 = base64::engine::general_purpose::STANDARD.encode(&presentation.bytes);
        if let Some(obj) = result.as_object_mut() {
            obj.insert(
                "presentation".to_string(),
                serde_json::json!({
                    "base64": b64,
                    "format": presentation.format,
                    "width": presentation.width,
                    "height": presentation.height,
                    "bytes": presentation.bytes.len(),
                }),
            );
            // Each tile carries its coordinates back into the ORIGINAL source,
            // so a region observation is traceable to what the model actually saw.
            if !derived.tiles.is_empty() {
                let tiles: Vec<serde_json::Value> = derived
                    .tiles
                    .iter()
                    .map(|t| {
                        serde_json::json!({
                            "index": t.rect.index,
                            "x": t.rect.x,
                            "y": t.rect.y,
                            "width": t.rect.width,
                            "height": t.rect.height,
                            "cols": t.rect.cols,
                            "rows": t.rect.rows,
                            "sourceWidth": t.source_width,
                            "sourceHeight": t.source_height,
                            "encodedWidth": t.encoded_width,
                            "encodedHeight": t.encoded_height,
                            "format": t.format,
                            "bytes": t.bytes.len(),
                            "base64": base64::engine::general_purpose::STANDARD.encode(&t.bytes),
                        })
                    })
                    .collect();
                obj.insert("tiles".to_string(), serde_json::Value::Array(tiles));
            }
        }
    }
    Ok(result)
}

/// The canonical visual resolver (Capabilities 1, 2, 5 and 15).
///
/// `data`: `{ sourceId, projectId, includePresentation? }`. The absence of a
/// path argument is deliberate: the model can never name a file here, and the
/// renderer receives bytes, metadata and nothing addressable.
///
/// ASYNC on purpose: this decodes up to 80 MP, resizes with Lanczos3, encodes
/// and base64s — seconds of CPU on a large photograph. A sync Tauri command
/// runs on the main thread, so resolving a survey's images would freeze the
/// window; the same work on the blocking pool does not (`api_server`'s and
/// `ingest_worker`'s established pattern).
#[command]
pub async fn knowledgebase_resolve_visual_source(
    app: tauri::AppHandle,
    source_id: String,
    project_id: String,
    include_presentation: Option<bool>,
) -> Result<serde_json::Value, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))
        .map(|d| crate::paths::resolve_data_dir(&d))?;
    tauri::async_runtime::spawn_blocking(move || {
        resolve_visual_source_in(&app_data, &source_id, &project_id, include_presentation.unwrap_or(true))
    })
    .await
    .map_err(|e| format!("The visual source resolver could not run: {}", e))?
}

/// The canonical source project-membership check (Capability 3).
///
/// `belongsTo('source')` used to return `true` unconditionally, so a source of
/// another project's notebook resolved its name inside any artifact. This is
/// the ONE query that answers "which project(s) may see this document": the
/// knowledge bases it belongs to are the ones linked to projects.
#[command]
pub fn knowledgebase_document_scope(doc_id: String) -> Result<serde_json::Value, String> {
    if doc_id.trim().is_empty() {
        return Ok(serde_json::json!({ "found": false, "knowledgeBaseId": "", "projectIds": [], "name": "" }));
    }
    let rows = database::query(
        "SELECT name, knowledge_base_id FROM knowledge_base_documents WHERE id = ?1",
        &[&doc_id],
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
    )
    .map_err(|e| e.to_string())?;
    let Some((name, kb_id)) = rows.into_iter().next() else {
        return Ok(serde_json::json!({ "found": false, "knowledgeBaseId": "", "projectIds": [], "name": "" }));
    };
    let projects = database::query(
        "SELECT project_id FROM project_knowledge_bases WHERE knowledge_base_id = ?1",
        &[&kb_id],
        |row| row.get::<_, String>(0),
    )
    .map_err(|e| e.to_string())?;
    Ok(serde_json::json!({
        "found": true,
        "knowledgeBaseId": kb_id,
        "projectIds": projects,
        "name": name,
    }))
}

/// Resolve a Notebook document to the app-owned source file, scoped to ONE project.
///
/// Read-only. This is the single reference the Meeting Minutes / Calendar layer
/// uses to reuse an already-ingested document WITHOUT copying it: the document
/// row and its `source_assets/<assetId>/...` file are the canonical source. It
/// refuses a document whose notebook is not linked to the requested project, and
/// a document with no managed source copy.
pub(crate) fn document_source_in(
    app_data: &std::path::Path,
    doc_id: &str,
    project_id: &str,
) -> Result<serde_json::Value, String> {
    let refuse = |code: &str, reason: &str| {
        serde_json::json!({ "found": false, "code": code, "reason": reason })
    };
    if doc_id.trim().is_empty() || project_id.trim().is_empty() {
        return Ok(refuse(
            "not_authorized",
            "A source document is resolved for one document and one project; neither may be empty.",
        ));
    }
    let rows = database::query(
        "SELECT name, knowledge_base_id, metadata FROM knowledge_base_documents WHERE id = ?1",
        &[&doc_id],
        |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
            ))
        },
    )
    .map_err(|e| e.to_string())?;
    let Some((name, kb_id, metadata_raw)) = rows.into_iter().next() else {
        return Ok(refuse("not_found", "No such document exists in the Notebook."));
    };
    if !kb_linked_to_project(project_id, &kb_id)? {
        return Ok(refuse(
            "not_authorized",
            "The document belongs to a notebook that is not linked to this project.",
        ));
    }
    let metadata_value = metadata_raw
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok());
    let asset_id = metadata_value
        .as_ref()
        .and_then(|v| {
            v.get("assetId")
                .and_then(|a| a.as_str())
                .map(|s| s.trim().to_string())
        })
        .unwrap_or_default();
    if asset_id.is_empty() {
        // 2026-11-10 — a file produced by the professional file tools is an
        // APP-OWNED library file, not an uploaded asset. Its canonical location
        // is `metadata.libraryPath`, written by the app when it filed the
        // document. Editing such a file must read THAT copy, or a generated
        // Word/Excel/PowerPoint deliverable could never be revised.
        //
        // The path is app state, but app state travels in a backup and can be
        // edited, so it is confined to this document's own Notebook library
        // directory and verified to exist. No caller-supplied path is used.
        let library_path = metadata_value
            .as_ref()
            .and_then(|v| v.get("libraryPath"))
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if let Some(library_path) = library_path {
            let root = crate::paths::resolve_data_dir(app_data).join("library");
            let document_root = root.join(&kb_id);
            let path = std::path::Path::new(&library_path);
            if !path.is_file() {
                return Ok(refuse(
                    "missing_file",
                    "The app's stored copy of the generated document is missing.",
                ));
            }
            if !path_within_root(path, &document_root) {
                return Ok(refuse(
                    "unsafe_path",
                    "The generated document's stored path does not stay inside this Notebook's library.",
                ));
            }
            let size = std::fs::metadata(path).map(|m| m.len() as i64).unwrap_or(0);
            // Hash the app-owned copy for the receipt; a generated deliverable is
            // small, and the 200 MB cap keeps a pathological file from being read
            // whole into memory. An empty hash is honest (not a guessed one).
            let sha = if size > 0 && size <= 200 * 1024 * 1024 {
                std::fs::read(path).map(|bytes| sha256_hex(&bytes)).unwrap_or_default()
            } else {
                String::new()
            };
            return Ok(serde_json::json!({
                "found": true,
                "documentId": doc_id,
                "assetId": serde_json::Value::Null,
                "knowledgeBaseId": kb_id,
                "projectId": project_id,
                "name": name,
                "path": library_path,
                "sourceKind": "generated",
                "sha256": sha,
                "sizeBytes": size,
            }));
        }
        return Ok(refuse(
            "no_source_copy",
            "The document has no stored source file - only its record exists.",
        ));
    }
    let Some((_kind, asset_path, sha)) = load_asset_row(&asset_id)? else {
        return Ok(refuse(
            "no_source_copy",
            "The document's stored source record is missing.",
        ));
    };
    let root = source_assets_root(app_data);
    let path = std::path::Path::new(&asset_path);
    // Images have an app-owned immutable copy under `source_assets/<assetId>/`.
    // Formats that are extracted at upload (DOCX/XLSX/...) keep the path the
    // uploader recorded in `assets.path`; that is still app-recorded state, not
    // caller input, and it is the only physical source the Notebook has. Both
    // are reused BY REFERENCE — neither is copied here.
    let managed_lexically =
        is_managed_path(&asset_path, &root) && path.starts_with(root.join(&asset_id));
    if !path.is_file() {
        return Ok(refuse(
            if managed_lexically { "missing_file" } else { "missing_original" },
            if managed_lexically {
                "The app's stored copy of the document is missing."
            } else {
                "The document's recorded source file is missing, so it cannot be reused by reference."
            },
        ));
    }
    // A stored path is app state, but app state can be restored or edited. A
    // `..` segment (or a symlink) inside the managed directory must not let a
    // recorded path point out of the app's own storage, so a managed source is
    // compared AFTER resolving both sides. Lexical `starts_with` alone accepts
    // `source_assets/<asset>/../../elsewhere`; canonicalising does not.
    let managed = managed_lexically && path_within_root(path, &root);
    if managed_lexically && !managed {
        return Ok(refuse(
            "unsafe_path",
            "The document's stored source path does not stay inside the app's own storage.",
        ));
    }
    let size = std::fs::metadata(path).map(|m| m.len() as i64).unwrap_or(0);
    Ok(serde_json::json!({
        "found": true,
        "documentId": doc_id,
        "assetId": asset_id,
        "knowledgeBaseId": kb_id,
        "projectId": project_id,
        "name": name,
        "path": asset_path,
        "sourceKind": if managed { "managed" } else { "original" },
        "sha256": sha,
        "sizeBytes": size,
    }))
}

/// Read-only resolution used by the renderer before linking a Notebook source.
#[command]
pub fn knowledgebase_document_source(
    app: tauri::AppHandle,
    doc_id: String,
    project_id: String,
) -> Result<serde_json::Value, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))
        .map(|d| crate::paths::resolve_data_dir(&d))?;
    document_source_in(&app_data, &doc_id, &project_id)
}

/// Open a project-scoped Notebook source in the OS default application.
///
/// The path is resolved and contained exactly like `knowledgebase_document_source`;
/// only an app-managed `source_assets/<assetId>/...` file can be opened this way.
#[command]
pub fn knowledgebase_open_document_source(
    app: tauri::AppHandle,
    doc_id: String,
    project_id: String,
) -> Result<bool, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))
        .map(|d| crate::paths::resolve_data_dir(&d))?;
    let resolved = document_source_in(&app_data, &doc_id, &project_id)?;
    if resolved.get("found").and_then(|v| v.as_bool()) != Some(true) {
        let reason = resolved
            .get("reason")
            .and_then(|v| v.as_str())
            .unwrap_or("The document source could not be resolved.");
        return Err(reason.to_string());
    }
    let path = resolved
        .get("path")
        .and_then(|v| v.as_str())
        .ok_or("The document source path is missing.")?;
    // `open::that` is ShellExecute. A restored/edited database must not be able
    // to turn a Notebook source into code execution, so an executable extension
    // is refused outright (the same rule `task_open_attachment` applies).
    let ext = std::path::Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ["exe", "bat", "cmd", "ps1", "msi", "com", "scr", "js", "vbs", "lnk"].contains(&ext.as_str()) {
        return Err("That Notebook source is an executable and cannot be opened here.".to_string());
    }
    open::that(path).map_err(|e| format!("Could not open the document: {}", e))?;
    Ok(true)
}

// ── Visual source resolver tests (3.79.0) ────────────────────────────────────
//
// These ride `database::init_database` like the artifact suite, so the repo's
// standing gate applies: `cargo test -- --test-threads=1`.

#[cfg(test)]
mod document_source_tests {
    use super::*;

    fn with_env<T>(name: &str, f: impl FnOnce(&std::path::Path) -> T) -> T {
        let db_path = std::env::temp_dir().join(format!("gn_docsrc_{}_{}.db", name, std::process::id()));
        let app_data = std::env::temp_dir().join(format!("gn_docsrc_app_{}_{}", name, std::process::id()));
        let _ = std::fs::remove_file(&db_path);
        let _ = std::fs::remove_dir_all(&app_data);
        crate::database::init_database(db_path.to_str().unwrap()).expect("init");
        std::fs::create_dir_all(&app_data).unwrap();
        let result = f(&app_data);
        let _ = std::fs::remove_file(&db_path);
        let _ = std::fs::remove_dir_all(&app_data);
        result
    }

    fn seed_project(kb: &str, project: &str, linked: bool) {
        database::execute(
            "INSERT INTO projects (id, name, description, type, status, color, created_at, updated_at, project_nr) \
             VALUES (?1, 'P', '', 'construction', 'active', '#000', 1, 1, '1')",
            &[&project],
        )
        .unwrap();
        database::execute(
            "INSERT INTO knowledge_bases (id, name, description, created_at, updated_at) VALUES (?1, 'K', '', 1, 1)",
            &[&kb],
        )
        .unwrap();
        if linked {
            database::execute(
                "INSERT INTO project_knowledge_bases (id, project_id, knowledge_base_id, created_at) VALUES ('link-1', ?1, ?2, 1)",
                &[&project, &kb],
            )
            .unwrap();
        }
    }

    fn seed_doc(doc: &str, kb: &str, metadata: serde_json::Value) {
        database::execute(
            "INSERT INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at) \
             VALUES (?1, ?2, 'Hönnunarfundur 006.docx', '', 'document', ?3, 1, 1)",
            &[&doc, &kb, &metadata.to_string()],
        )
        .unwrap();
    }

    fn seed_asset(asset: &str, path: &str) {
        database::execute(
            "INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at) \
             VALUES (?1, NULL, 'document', 'd', ?2, 'application/octet-stream', 'ab', 5, 'upload', 'searchable', 1, 1)",
            &[&asset, &path],
        )
        .unwrap();
    }

    #[test]
    fn resolves_a_linked_document_to_its_managed_source() {
        with_env("ok", |app_data| {
            let asset_dir = source_assets_root(app_data).join("asset-1");
            std::fs::create_dir_all(&asset_dir).unwrap();
            let asset_path = asset_dir.join("deadbeef.docx");
            std::fs::write(&asset_path, b"hello").unwrap();
            seed_project("kb-1", "p1", true);
            seed_doc("doc-1", "kb-1", serde_json::json!({ "assetId": "asset-1" }));
            seed_asset("asset-1", &asset_path.to_string_lossy());

            let res = document_source_in(app_data, "doc-1", "p1").unwrap();
            assert_eq!(res["found"], true);
            assert_eq!(res["documentId"], "doc-1");
            assert_eq!(res["assetId"], "asset-1");
            assert_eq!(res["knowledgeBaseId"], "kb-1");
            assert_eq!(res["name"], "Hönnunarfundur 006.docx");
            assert_eq!(res["sizeBytes"], 5);
        });
    }

    #[test]
    fn refuses_a_document_whose_notebook_is_not_linked_to_the_project() {
        with_env("unlinked", |app_data| {
            seed_project("kb-1", "p1", false);
            seed_doc("doc-1", "kb-1", serde_json::json!({ "assetId": "asset-1" }));

            let res = document_source_in(app_data, "doc-1", "p1").unwrap();
            assert_eq!(res["found"], false);
            assert_eq!(res["code"], "not_authorized");
        });
    }

    #[test]
    fn refuses_a_document_with_no_stored_source_copy() {
        with_env("nocopy", |app_data| {
            seed_project("kb-1", "p1", true);
            seed_doc("doc-1", "kb-1", serde_json::json!({}));

            let res = document_source_in(app_data, "doc-1", "p1").unwrap();
            assert_eq!(res["found"], false);
            assert_eq!(res["code"], "no_source_copy");
        });
    }

    #[test]
    fn reuses_the_upload_recorded_original_when_there_is_no_managed_copy() {
        with_env("original", |app_data| {
            // DOCX/XLSX sources keep the path the uploader recorded. It is
            // app-recorded state (never caller input), and it is reused by
            // reference rather than refused.
            let original_dir = app_data.join("originals");
            std::fs::create_dir_all(&original_dir).unwrap();
            let original = original_dir.join("minutes.docx");
            std::fs::write(&original, b"docx").unwrap();
            seed_project("kb-1", "p1", true);
            seed_doc("doc-1", "kb-1", serde_json::json!({ "assetId": "asset-1" }));
            seed_asset("asset-1", &original.to_string_lossy());

            let res = document_source_in(app_data, "doc-1", "p1").unwrap();
            assert_eq!(res["found"], true);
            assert_eq!(res["sourceKind"], "original");
            assert_eq!(res["sizeBytes"], 4);
        });
    }

    #[test]
    fn refuses_a_document_whose_recorded_source_file_is_missing() {
        with_env("missing", |app_data| {
            seed_project("kb-1", "p1", true);
            seed_doc("doc-1", "kb-1", serde_json::json!({ "assetId": "asset-1" }));
            seed_asset("asset-1", app_data.join("originals").join("gone.docx").to_string_lossy().as_ref());

            let res = document_source_in(app_data, "doc-1", "p1").unwrap();
            assert_eq!(res["found"], false);
            assert_eq!(res["code"], "missing_original");
        });
    }

    #[test]
    fn refuses_a_managed_path_that_escapes_the_root_via_dot_dot() {
        with_env("escape", |app_data| {
            // A stored path that LOOKS managed (`source_assets/asset-1/...`)
            // but climbs out of the app's own directory. The lexical prefix
            // check accepts it; the resolved check must not.
            let asset_dir = source_assets_root(app_data).join("asset-1");
            std::fs::create_dir_all(&asset_dir).unwrap();
            let outside = app_data.join("outside.docx");
            std::fs::write(&outside, b"secret").unwrap();
            let escape = asset_dir.join("..").join("..").join("outside.docx");
            seed_project("kb-1", "p1", true);
            seed_doc("doc-1", "kb-1", serde_json::json!({ "assetId": "asset-1" }));
            seed_asset("asset-1", &escape.to_string_lossy());

            let res = document_source_in(app_data, "doc-1", "p1").unwrap();
            assert_eq!(res["found"], false);
            assert_eq!(res["code"], "unsafe_path");
        });
    }

    #[test]
    fn refuses_an_unknown_document() {
        with_env("unknown", |app_data| {
            seed_project("kb-1", "p1", true);
            let res = document_source_in(app_data, "missing", "p1").unwrap();
            assert_eq!(res["found"], false);
            assert_eq!(res["code"], "not_found");
        });
    }
}

#[cfg(test)]
mod visual_source_tests {
    use super::*;

    /// A real on-disk SQLite, migrated, plus a temp app-data directory the
    /// resolver owns — the `publish_commit_in` pattern.
    fn with_env<T>(name: &str, f: impl FnOnce(&std::path::Path) -> T) -> T {
        let db_path = std::env::temp_dir().join(format!("gn_visual_{}_{}.db", name, std::process::id()));
        let app_data = std::env::temp_dir().join(format!("gn_visual_app_{}_{}", name, std::process::id()));
        let _ = std::fs::remove_file(&db_path);
        let _ = std::fs::remove_dir_all(&app_data);
        crate::database::init_database(db_path.to_str().unwrap()).expect("init");
        std::fs::create_dir_all(&app_data).unwrap();
        let result = f(&app_data);
        let _ = std::fs::remove_file(&db_path);
        let _ = std::fs::remove_dir_all(&app_data);
        result
    }

    fn seed_kb_project(kb: &str, project: &str, linked: bool) {
        database::execute(
            "INSERT INTO projects (id, name, description, type, status, color, created_at, updated_at, project_nr) \
             VALUES (?1, 'Menningarhús', '', 'construction', 'active', '#000', 1, 1, '25150001')",
            &[&project],
        )
        .unwrap();
        database::execute(
            "INSERT INTO knowledge_bases (id, name, description, created_at, updated_at) VALUES (?1, 'K', '', 1, 1)",
            &[&kb],
        )
        .unwrap();
        if linked {
            database::execute(
                "INSERT INTO project_knowledge_bases (id, project_id, knowledge_base_id, created_at) VALUES (?1, ?2, ?3, 1)",
                &[&format!("link-{}", kb), &project, &kb],
            )
            .unwrap();
        }
    }

    fn seed_image_doc(doc: &str, kb: &str, asset: &str, path: &str, sha: &str, asset_kind: &str) {
        let metadata = serde_json::json!({ "assetId": asset }).to_string();
        database::execute(
            "INSERT INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at) \
             VALUES (?1, ?2, 'wall-west.png', '', 'image', ?3, 1, 1)",
            &[&doc, &kb, &metadata],
        )
        .unwrap();
        database::execute(
            "INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at) \
             VALUES (?1, NULL, ?2, 'wall-west.png', ?3, 'image/png', ?4, 0, 'upload', 'searchable', 1, 1)",
            &[&asset, &asset_kind, &path, &sha],
        )
        .unwrap();
    }

    fn tiny_png() -> Vec<u8> {
        use image::ImageFormat;
        let img = image::RgbImage::from_fn(8, 8, |x, y| image::Rgb([(x * 30) as u8, (y * 30) as u8, 10]));
        let mut buf = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut buf), ImageFormat::Png).unwrap();
        buf
    }

    fn asset_path_now(asset: &str) -> String {
        database::query("SELECT path FROM assets WHERE id = ?1", &[&asset], |row| row.get::<_, String>(0))
            .unwrap()
            .into_iter()
            .next()
            .unwrap()
    }

    fn write_managed(app_data: &std::path::Path, asset: &str, sha: &str, ext: &str, bytes: &[u8]) -> String {
        write_managed_source_copy(&source_assets_root(app_data), asset, sha, ext, bytes)
            .unwrap()
            .to_string_lossy()
            .to_string()
    }

    #[test]
    fn managed_bytes_resolve_with_a_bounded_presentation() {
        with_env("ok", |app_data| {
            seed_kb_project("kb1", "p1", true);
            let png = tiny_png();
            let sha = sha256_hex(&png);
            let managed = write_managed(app_data, "a1", &sha, "png", &png);
            seed_image_doc("d1", "kb1", "a1", &managed, &sha, "image");

            let resolved =
                resolve_visual_source_in(app_data, "d1", "p1", true).expect("resolver must not error");
            assert_eq!(resolved["status"], "ok", "{}", resolved);
            assert_eq!(resolved["format"], "png");
            assert_eq!(resolved["sha256"], sha);
            assert_eq!(resolved["width"], 8);
            assert_eq!(resolved["height"], 8);
            let presentation = &resolved["presentation"];
            assert_eq!(presentation["format"], "png");
            assert!(presentation["width"].as_u64().unwrap() <= VISUAL_PRESENTATION_MAX_DIM as u64);
            assert!(!presentation["base64"].as_str().unwrap().is_empty());
        });
    }

    /// REAL-DATA DRILL (`--ignored`): run the canonical resolver against a COPY
    /// of the real database and the real `source_assets` root, and write the
    /// bounded presentation derivative it produces to a file the operator can
    /// open. This is how "the pixels that reach the provider are the real
    /// photograph" is proved against production-shaped data, not a fixture.
    ///
    ///   GNN_DRILL_DB=<copy.db> GNN_DRILL_APP_DATA=<app data root> \
    ///   GNN_DRILL_SOURCE_ID=<knowledge_base_documents.id> \
    ///   GNN_DRILL_PROJECT_ID=<project id> GNN_DRILL_OUT=<out.jpg> \
    ///   cargo test real_source_presentation_drill -- --ignored --nocapture --test-threads=1
    #[test]
    #[ignore]
    fn real_source_presentation_drill() {
        use base64::Engine as _;
        let db = std::env::var("GNN_DRILL_DB").expect("GNN_DRILL_DB");
        let app_data = std::env::var("GNN_DRILL_APP_DATA").expect("GNN_DRILL_APP_DATA");
        let source_id = std::env::var("GNN_DRILL_SOURCE_ID").expect("GNN_DRILL_SOURCE_ID");
        let project_id = std::env::var("GNN_DRILL_PROJECT_ID").expect("GNN_DRILL_PROJECT_ID");
        let out = std::env::var("GNN_DRILL_OUT").expect("GNN_DRILL_OUT");

        crate::database::init_database(&db).expect("open the database copy");
        let resolved = resolve_visual_source_in(
            std::path::Path::new(&app_data),
            &source_id,
            &project_id,
            true,
        )
        .expect("resolver must not error");
        assert_eq!(resolved["status"], "ok", "{}", resolved);

        let b64 = resolved["presentation"]["base64"]
            .as_str()
            .expect("presentation base64 is present");
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .expect("presentation decodes");
        std::fs::write(&out, &bytes).expect("write the presentation derivative");
        println!(
            "DRILL_RESULT {}",
            serde_json::json!({
                "sourceId": resolved["sourceId"],
                "name": resolved["name"],
                "format": resolved["format"],
                "width": resolved["width"],
                "height": resolved["height"],
                "bytes": resolved["bytes"],
                "sha256": resolved["sha256"],
                "ingestedVision": resolved["ingestedVision"],
                "visionModel": resolved["visionModel"],
                "presentationFormat": resolved["presentation"]["format"],
                "presentationWidth": resolved["presentation"]["width"],
                "presentationHeight": resolved["presentation"]["height"],
                "presentationBytes": resolved["presentation"]["bytes"],
                "written": out,
            })
        );
    }

    /// LIVE GEMINI DRILL (`--ignored`): send the RESOLVED presentation bytes to
    /// the configured Gemini provider with the acceptance questions, using the
    /// app's own decrypted key (which is never printed), and print only the
    /// model's text answer. Proves the pixels reach a real model that can reason
    /// about them spatially.
    ///
    ///   GNN_DRILL_DB=<copy.db> GNN_DRILL_APP_DATA=<app data root> \
    ///   GNN_DRILL_SOURCE_ID=<doc id> GNN_DRILL_PROJECT_ID=<project id> \
    ///   cargo test real_gemini_vision_drill -- --ignored --nocapture --test-threads=1
    #[test]
    #[ignore]
    fn real_gemini_vision_drill() {
        use base64::Engine as _;
        let db = std::env::var("GNN_DRILL_DB").expect("GNN_DRILL_DB");
        let app_data = std::env::var("GNN_DRILL_APP_DATA").expect("GNN_DRILL_APP_DATA");
        let source_id = std::env::var("GNN_DRILL_SOURCE_ID").expect("GNN_DRILL_SOURCE_ID");
        let project_id = std::env::var("GNN_DRILL_PROJECT_ID").expect("GNN_DRILL_PROJECT_ID");

        crate::database::init_database(&db).expect("open the database copy");
        let resolved = resolve_visual_source_in(
            std::path::Path::new(&app_data),
            &source_id,
            &project_id,
            true,
        )
        .expect("resolver must not error");
        assert_eq!(resolved["status"], "ok", "{}", resolved);
        let b64 = resolved["presentation"]["base64"].as_str().unwrap().to_string();
        let mime = format!(
            "image/{}",
            resolved["presentation"]["format"].as_str().unwrap_or("jpeg")
        );

        // The settings keys are AES-GCM encrypted with a machine-derived key;
        // `initialize()` must run before any decryption (the app does this at
        // boot). Same machine + same `%APPDATA%\gunnars-notebook\.encryption_salt`
        // as the live app, so the real key decrypts here too — and is never
        // printed.
        crate::encryption::initialize().expect("encryption initializes");
        let settings = crate::commands::settings_get().expect("settings");
        assert!(
            !crate::encryption::is_encryption_sentinel(
                settings.gemini_api_key.as_deref().unwrap_or("")
            ) && !crate::encryption::is_encryption_sentinel(
                settings.open_router_api_key.as_deref().unwrap_or("")
            ),
            "a provider key failed to decrypt (context mismatch)"
        );
        let prefer_openrouter = matches!(settings.ai_provider.as_str(), "openrouter" | "hybrid");
        let or_key = settings.open_router_api_key.clone().filter(|k| !k.is_empty());
        let or_model = settings
            .open_router_model
            .clone()
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| "google/gemini-3.1-flash-lite".to_string());
        let gem_key = settings.gemini_api_key.clone().filter(|k| !k.is_empty());
        let gem_model = settings
            .gemini_model
            .clone()
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| "gemini-3.1-flash-lite".to_string());
        let provider = if prefer_openrouter && or_key.is_some() {
            "openrouter"
        } else if gem_key.is_some() {
            "gemini"
        } else if or_key.is_some() {
            "openrouter"
        } else {
            "none"
        };
        assert_ne!(provider, "none", "no cloud vision key configured");
        let model = if provider == "openrouter" { or_model } else { gem_model };

        let questions = [
            "Hvernig er Pepsi-auglýsingin í laginu og hvað sést efst hægra megin á myndinni?",
            "Hvað sjást mörg aðgreinanleg stór loftræstirör efst hægra megin? Lýstu staðsetningu þeirra.",
        ];
        let rt = tokio::runtime::Runtime::new().unwrap();
        for q in questions {
            let resp: serde_json::Value = if provider == "openrouter" {
                let body = serde_json::json!({
                    "model": model,
                    "messages": [{
                        "role": "user",
                        "content": [
                            { "type": "text", "text": q },
                            { "type": "image_url", "image_url": { "url": format!("data:{};base64,{}", mime, b64) } }
                        ]
                    }],
                    "temperature": 0.2,
                    "max_tokens": 1024
                });
                let key = or_key.clone().unwrap();
                rt.block_on(async {
                    let send = reqwest::Client::new()
                        .post("https://openrouter.ai/api/v1/chat/completions")
                        .header("Authorization", format!("Bearer {}", key))
                        .header("Content-Type", "application/json")
                        .json(&body)
                        .send()
                        .await;
                    let response = match send {
                        Ok(r) => r,
                        // Never Debug/Display a reqwest error: it can render the
                        // Authorization header / URL. Redacted by construction.
                        Err(_) => return serde_json::json!({ "error": "request_failed" }),
                    };
                    let status = response.status().as_u16();
                    match response.json::<serde_json::Value>().await {
                        Ok(mut v) => {
                            v["_status"] = serde_json::json!(status);
                            v
                        }
                        Err(_) => serde_json::json!({ "error": "decode_failed", "_status": status }),
                    }
                })
            } else {
                let body = serde_json::json!({
                    "contents": [{
                        "role": "user",
                        "parts": [
                            { "text": q },
                            { "inline_data": { "mime_type": mime, "data": b64 } }
                        ]
                    }],
                    "generationConfig": { "temperature": 0.2, "maxOutputTokens": 1024 }
                });
                let key = gem_key.clone().unwrap();
                let url = format!(
                    "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent?key={}",
                    model, key
                );
                rt.block_on(async {
                    let send = reqwest::Client::new().post(&url).json(&body).send().await;
                    let response = match send {
                        Ok(r) => r,
                        Err(_) => return serde_json::json!({ "error": "request_failed" }),
                    };
                    let status = response.status().as_u16();
                    match response.json::<serde_json::Value>().await {
                        Ok(mut v) => {
                            v["_status"] = serde_json::json!(status);
                            v
                        }
                        Err(_) => serde_json::json!({ "error": "decode_failed", "_status": status }),
                    }
                })
            };

            // OpenRouter and Gemini shape the answer differently; read both.
            let text = if provider == "openrouter" {
                resp["choices"][0]["message"]["content"]
                    .as_str()
                    .unwrap_or("")
                    .to_string()
            } else {
                resp["candidates"][0]["content"]["parts"]
                    .as_array()
                    .map(|ps| {
                        ps.iter()
                            .filter_map(|p| p["text"].as_str())
                            .collect::<Vec<_>>()
                            .join("")
                    })
                    .unwrap_or_default()
            };
            println!(
                "DRILL_VISION_ANSWER {}",
                serde_json::json!({
                    "q": q,
                    "provider": provider,
                    "model": model,
                    "answer": text,
                    "status": resp["_status"],
                    "error": resp["error"],
                })
            );
        }
    }

    #[test]
    fn a_foreign_or_unlinked_notebook_is_never_authorized() {
        with_env("foreign", |app_data| {
            seed_kb_project("kbA", "pA", true);
            seed_kb_project("kbB", "pB", true);
            // A second notebook that belongs to no project at all.
            database::execute(
                "INSERT INTO knowledge_bases (id, name, description, created_at, updated_at) VALUES ('kb-global', 'G', '', 1, 1)",
                &[],
            )
            .unwrap();
            let png = tiny_png();
            let sha = sha256_hex(&png);
            let managed = write_managed(app_data, "a1", &sha, "png", &png);
            seed_image_doc("d1", "kbA", "a1", &managed, &sha, "image");
            seed_image_doc("d2", "kb-global", "a2", &managed, &sha, "image");

            let foreign = resolve_visual_source_in(app_data, "d1", "pB", false).unwrap();
            assert_eq!(foreign["status"], "unavailable");
            assert_eq!(foreign["code"], "not_authorized");
            assert!(foreign.get("presentation").is_none(), "no bytes may cross a project boundary");

            let global = resolve_visual_source_in(app_data, "d2", "pA", false).unwrap();
            assert_eq!(global["status"], "unavailable");
            assert_eq!(global["code"], "not_authorized");

            let missing = resolve_visual_source_in(app_data, "d-missing", "pA", false).unwrap();
            assert_eq!(missing["code"], "not_found");
        });
    }

    #[test]
    fn a_legacy_external_asset_migrates_once_when_the_hash_matches() {
        with_env("legacy-ok", |app_data| {
            seed_kb_project("kb1", "p1", true);
            let png = tiny_png();
            let sha = sha256_hex(&png);
            let external = app_data.join("user-original.png");
            std::fs::write(&external, &png).unwrap();
            seed_image_doc("d1", "kb1", "a1", &external.to_string_lossy(), &sha, "image");

            let resolved = resolve_visual_source_in(app_data, "d1", "p1", false).unwrap();
            assert_eq!(resolved["status"], "ok", "{}", resolved);
            let managed = asset_path_now("a1");
            assert!(
                std::path::Path::new(&managed).starts_with(source_assets_root(app_data)),
                "the asset must now point at the managed copy: {}",
                managed
            );
            assert!(std::path::Path::new(&managed).exists());
            // The original user file may now vanish without affecting resolution.
            std::fs::remove_file(&external).unwrap();
            let again = resolve_visual_source_in(app_data, "d1", "p1", false).unwrap();
            assert_eq!(again["status"], "ok", "{}", again);
        });
    }

    #[test]
    fn a_legacy_asset_that_moved_or_changed_is_never_substituted() {
        with_env("legacy-bad", |app_data| {
            seed_kb_project("kb1", "p1", true);
            let png = tiny_png();
            let sha = sha256_hex(&png);

            // Missing file.
            seed_image_doc("d1", "kb1", "a1", &app_data.join("gone.png").to_string_lossy(), &sha, "image");
            let missing = resolve_visual_source_in(app_data, "d1", "p1", false).unwrap();
            assert_eq!(missing["status"], "unavailable");
            assert_eq!(missing["code"], "missing_file");

            // Present but different bytes.
            let swapped = app_data.join("swapped.png");
            let other = image::RgbImage::from_fn(8, 8, |_, _| image::Rgb([1, 2, 3]));
            let mut other_bytes = Vec::new();
            other
                .write_to(&mut std::io::Cursor::new(&mut other_bytes), image::ImageFormat::Png)
                .unwrap();
            std::fs::write(&swapped, &other_bytes).unwrap();
            seed_image_doc("d2", "kb1", "a2", &swapped.to_string_lossy(), &sha, "image");
            let mismatch = resolve_visual_source_in(app_data, "d2", "p1", false).unwrap();
            assert_eq!(mismatch["status"], "unavailable");
            assert_eq!(mismatch["code"], "hash_mismatch");
            assert!(mismatch.get("presentation").is_none());
            // The mismatching file was NOT copied into managed storage.
            assert!(!source_assets_root(app_data).join("a2").exists());
        });
    }

    #[test]
    fn tampered_managed_bytes_refuse_and_serve_nothing() {
        with_env("tamper", |app_data| {
            seed_kb_project("kb1", "p1", true);
            let png = tiny_png();
            let sha = sha256_hex(&png);
            let managed = write_managed(app_data, "a1", &sha, "png", &png);
            seed_image_doc("d1", "kb1", "a1", &managed, &sha, "image");
            // Tamper: same size, different bytes.
            let mut tampered = png.clone();
            let last = tampered.len() - 1;
            tampered[last] = tampered[last].wrapping_add(1);
            std::fs::write(&managed, &tampered).unwrap();

            let resolved = resolve_visual_source_in(app_data, "d1", "p1", true).unwrap();
            assert_eq!(resolved["status"], "unavailable");
            assert_eq!(resolved["code"], "hash_mismatch");
            assert!(resolved.get("presentation").is_none());
        });
    }

    #[test]
    fn non_image_malformed_and_oversized_sources_are_refused_honestly() {
        with_env("kinds", |app_data| {
            seed_kb_project("kb1", "p1", true);

            // A PDF asset is not a visual source.
            let pdf_bytes = b"%PDF-1.4 not an image".to_vec();
            let pdf_sha = sha256_hex(&pdf_bytes);
            let pdf_path = write_managed(app_data, "a-pdf", &pdf_sha, "pdf", &pdf_bytes);
            seed_image_doc("d-pdf", "kb1", "a-pdf", &pdf_path, &pdf_sha, "pdf");
            let pdf = resolve_visual_source_in(app_data, "d-pdf", "p1", false).unwrap();
            assert_eq!(pdf["code"], "not_image");

            // Magic bytes say "not an image".
            let junk = b"this is not an image at all".to_vec();
            let sha = sha256_hex(&junk);
            let junk_path = write_managed(app_data, "a-junk", &sha, "png", &junk);
            seed_image_doc("d-junk", "kb1", "a-junk", &junk_path, &sha, "image");
            let malformed = resolve_visual_source_in(app_data, "d-junk", "p1", false).unwrap();
            assert_eq!(malformed["code"], "malformed_image");

            // A PNG whose IHDR declares 100000×100000 pixels: refused from the
            // header, before any decode allocates.
            let bomb = png_with_declared_dimensions(100_000, 100_000);
            let bomb_sha = sha256_hex(&bomb);
            let bomb_path = write_managed(app_data, "a-bomb", &bomb_sha, "png", &bomb);
            seed_image_doc("d-bomb", "kb1", "a-bomb", &bomb_path, &bomb_sha, "image");
            let oversized = resolve_visual_source_in(app_data, "d-bomb", "p1", false).unwrap();
            assert_eq!(oversized["code"], "too_large", "{}", oversized);
        });
    }

    /// A structurally valid PNG signature + IHDR with a patched size and a
    /// recomputed CRC — the shape a decompression bomb really takes.
    fn png_with_declared_dimensions(w: u32, h: u32) -> Vec<u8> {
        let mut bytes = tiny_png();
        bytes[16..20].copy_from_slice(&w.to_be_bytes());
        bytes[20..24].copy_from_slice(&h.to_be_bytes());
        // IHDR data spans bytes 16..29; the chunk CRC covers type + data (12..29).
        let crc = crc32(&bytes[12..29]);
        bytes[29..33].copy_from_slice(&crc.to_be_bytes());
        bytes
    }

    fn crc32(data: &[u8]) -> u32 {
        let mut crc: u32 = 0xFFFF_FFFF;
        for &byte in data {
            crc ^= byte as u32;
            for _ in 0..8 {
                let mask = if crc & 1 == 1 { 0xEDB8_8320 } else { 0 };
                crc = (crc >> 1) ^ mask;
            }
        }
        !crc
    }

    /// A real 24-bit BMP: not a format `docx` embeds natively, so it must go
    /// through the presentation derivative — proving the extra decoders really
    /// decode (a feature flag that does not compile into a working path is the
    /// "built but unreachable" pattern this codebase keeps recording).
    fn tiny_bmp() -> Vec<u8> {
        let (w, h) = (2u32, 2u32);
        let row_padded = ((w * 3 + 3) / 4) * 4;
        let pixel_bytes = (row_padded * h) as usize;
        let mut out = Vec::with_capacity(54 + pixel_bytes);
        out.extend_from_slice(b"BM");
        out.extend_from_slice(&((54 + pixel_bytes) as u32).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&54u32.to_le_bytes());
        out.extend_from_slice(&40u32.to_le_bytes());
        out.extend_from_slice(&(w as i32).to_le_bytes());
        out.extend_from_slice(&(h as i32).to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
        out.extend_from_slice(&24u16.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        out.extend_from_slice(&(pixel_bytes as u32).to_le_bytes());
        out.extend_from_slice(&2835i32.to_le_bytes());
        out.extend_from_slice(&2835i32.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        for _ in 0..pixel_bytes {
            out.push(if out.len() % 2 == 0 { 0x30 } else { 0xB0 });
        }
        out
    }

    #[test]
    fn a_bmp_source_decodes_into_a_png_presentation_derivative() {
        with_env("bmp", |app_data| {
            seed_kb_project("kb1", "p1", true);
            let bmp = tiny_bmp();
            assert_eq!(detect_visual_format(&bmp), Some("bmp"));
            let sha = sha256_hex(&bmp);
            let managed = write_managed(app_data, "a1", &sha, "bmp", &bmp);
            seed_image_doc("d1", "kb1", "a1", &managed, &sha, "image");

            let resolved = resolve_visual_source_in(app_data, "d1", "p1", true).unwrap();
            assert_eq!(resolved["status"], "ok", "{}", resolved);
            assert_eq!(resolved["format"], "bmp");
            assert_eq!(resolved["width"], 2);
            assert_eq!(resolved["height"], 2);
            // Lossless source → lossless presentation, and it decodes for real.
            assert_eq!(resolved["presentation"]["format"], "png");
            assert!(!resolved["presentation"]["base64"].as_str().unwrap().is_empty());
        });
    }

    #[test]
    fn magic_bytes_decide_the_format_not_the_extension() {        assert_eq!(detect_visual_format(&tiny_png()), Some("png"));
        assert_eq!(detect_visual_format(b"\xFF\xD8\xFF\xE0junk"), Some("jpeg"));
        assert_eq!(detect_visual_format(b"GIF89a...."), Some("gif"));
        assert_eq!(detect_visual_format(b"BM...."), Some("bmp"));
        assert_eq!(detect_visual_format(b"RIFF\x00\x00\x00\x00WEBPVP8 "), Some("webp"));
        assert_eq!(detect_visual_format(b"II*\x00rest"), Some("tiff"));
        assert_eq!(detect_visual_format(b"%PDF-1.4"), None);
        assert_eq!(detect_visual_format(b""), None);
    }

    #[test]
    fn document_scope_reports_the_projects_a_notebook_is_linked_to() {
        with_env("scope", |_app_data| {
            seed_kb_project("kb1", "p1", true);
            seed_kb_project("kb2", "p2", false);
            seed_image_doc("d1", "kb1", "a1", "x", "y", "image");
            database::execute(
                "INSERT INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at) \
                 VALUES ('d2', 'kb2', 't', '', 'text', '{}', 1, 1)",
                &[],
            )
            .unwrap();

            let linked = knowledgebase_document_scope("d1".into()).unwrap();
            assert_eq!(linked["found"], true);
            assert_eq!(linked["knowledgeBaseId"], "kb1");
            assert_eq!(linked["projectIds"], serde_json::json!(["p1"]));
            assert_eq!(linked["name"], "wall-west.png");

            let unlinked = knowledgebase_document_scope("d2".into()).unwrap();
            assert_eq!(unlinked["found"], true);
            assert_eq!(unlinked["projectIds"], serde_json::json!([]));

            let missing = knowledgebase_document_scope("nope".into()).unwrap();
            assert_eq!(missing["found"], false);
        });
    }

    /// 3.79.1 — a recorded path from ANOTHER app-data root must not hide the
    /// managed copy this root holds. The row here is exactly what a restore onto
    /// a different machine/root (or a legacy asset whose managed copy a previous
    /// resolution already made) looks like: `assets.path` names the old
    /// location, the bytes live under the current root.
    #[test]
    fn a_stale_asset_path_still_finds_the_managed_copy_under_the_current_root() {
        with_env("stale-path", |app_data| {
            seed_kb_project("kb1", "p1", true);
            let png = tiny_png();
            let sha = sha256_hex(&png);
            // The bytes exist ONLY under this root's managed storage.
            let managed = write_managed(app_data, "a1", &sha, "png", &png);
            // The row records the path from a different root.
            let stale = std::env::temp_dir()
                .join("gn_some_other_root")
                .join("source_assets")
                .join("a1")
                .join(format!("{}.png", sha));
            assert!(!stale.exists());
            seed_image_doc("d1", "kb1", "a1", &stale.to_string_lossy(), &sha, "image");

            let resolved = resolve_visual_source_in(app_data, "d1", "p1", false).unwrap();
            assert_eq!(resolved["status"], "ok", "{}", resolved);
            assert_eq!(resolved["sha256"], sha);
            assert_eq!(asset_path_now("a1"), managed, "the recorded path self-heals to the copy that was found");
        });
    }

    /// The managed copy must never be accepted on its NAME alone: a same-named
    /// file whose bytes differ is refused, wherever it was found.
    #[test]
    fn a_same_named_managed_file_with_other_bytes_is_refused() {
        with_env("stale-tamper", |app_data| {
            seed_kb_project("kb1", "p1", true);
            let png = tiny_png();
            let sha = sha256_hex(&png);
            let managed = write_managed(app_data, "a1", &sha, "png", &png);
            let stale = std::env::temp_dir()
                .join("gn_some_other_root")
                .join("source_assets")
                .join("a1")
                .join(format!("{}.png", sha));
            seed_image_doc("d1", "kb1", "a1", &stale.to_string_lossy(), &sha, "image");
            // Tamper with the managed copy the lookup will find.
            let last = png.len() - 1;
            let mut tampered = png.clone();
            tampered[last] = tampered[last].wrapping_add(1);
            std::fs::write(&managed, tampered).unwrap();

            let resolved = resolve_visual_source_in(app_data, "d1", "p1", false).unwrap();
            assert_eq!(resolved["status"], "unavailable");
            assert_eq!(resolved["code"], "hash_mismatch");
            assert!(resolved.get("presentation").is_none());
        });
    }

    /// A crafted asset id can arrive through a restored database row. It must
    /// never turn `root.join(id)` into a path outside app-owned storage.
    #[test]
    fn a_path_bearing_asset_id_can_never_escape_the_root() {
        with_env("traversal", |app_data| {
            let hostile = "../outside_the_root";
            let err = write_managed_source_copy(&source_assets_root(app_data), hostile, "ab", "png", b"x")
                .unwrap_err();
            assert!(err.contains("single safe folder name"), "{}", err);
            assert!(
                !app_data.parent().unwrap().join("outside_the_root").exists(),
                "nothing may be created outside the app-owned root"
            );

            // The resolver refuses such a row the same way — no read, no write,
            // and the document still gets an honest unavailable answer.
            seed_kb_project("kb1", "p1", true);
            let png = tiny_png();
            let sha = sha256_hex(&png);
            let nowhere = app_data.join("no-such-folder").join("somewhere.png");
            seed_image_doc("d1", "kb1", hostile, &nowhere.to_string_lossy(), &sha, "image");
            let resolved = resolve_visual_source_in(app_data, "d1", "p1", false).unwrap();
            assert_eq!(resolved["status"], "unavailable", "{}", resolved);
        });
    }

    /// Vision attribution is reported only when the row says the model actually
    /// ran. A legacy row (the hard-coded label, no marker) still counts as
    /// ANALYSED — but the model is withheld rather than lied about.
    #[test]
    fn vision_attribution_is_reported_only_when_it_was_recorded() {
        with_env("vision-attr", |app_data| {
            seed_kb_project("kb1", "p1", true);
            let png = tiny_png();
            let sha = sha256_hex(&png);
            let managed = write_managed(app_data, "a1", &sha, "png", &png);
            seed_image_doc("d1", "kb1", "a1", &managed, &sha, "image");

            // Legacy row exactly as 3.79.0's predecessor wrote it.
            database::execute(
                "INSERT INTO asset_vision (asset_id, caption, observations, safety_risks, visible_text, suggested_tasks, confidence, details_json, vision_model, created_at, updated_at) \
                 VALUES ('a1', 'c', '[]', '[]', '', '[]', 0.5, '{}', 'qwen3-vl:4b-instruct', 1, 1)",
                &[],
            )
            .unwrap();
            let legacy = resolve_visual_source_in(app_data, "d1", "p1", false).unwrap();
            assert_eq!(legacy["status"], "ok", "{}", legacy);
            assert_eq!(legacy["ingestedVision"], true, "the analysis happened — that part is a fact");
            assert!(legacy["visionModel"].is_null(), "a legacy row must not be repeated as a model attribution: {}", legacy);

            // A row written by the fixed ingest stores the model that ran and
            // marks it as recorded.
            database::execute(
                "UPDATE asset_vision SET vision_model = 'google/gemini-3.1-flash-lite', details_json = '{\"visionAttribution\":\"recorded\"}' WHERE asset_id = 'a1'",
                &[],
            )
            .unwrap();
            let recorded = resolve_visual_source_in(app_data, "d1", "p1", false).unwrap();
            assert_eq!(recorded["ingestedVision"], true);
            assert_eq!(recorded["visionModel"], "google/gemini-3.1-flash-lite");
        });
    }

    /// EXIF orientation, proved with real bytes: a 2×1 JPEG whose APP1/EXIF
    /// declares Orientation 6 (rotate 90° CW) must come back with a 1×2
    /// PRESENTATION — the orientation is applied to the derivative, so the UI
    /// and the DOCX agree on which way is up.
    #[test]
    fn an_exif_rotated_jpeg_is_presented_upright() {
        with_env("exif", |app_data| {
            seed_kb_project("kb1", "p1", true);
            let jpeg = jpeg_with_exif_orientation_6();
            let sha = sha256_hex(&jpeg);
            let managed = write_managed(app_data, "a1", &sha, "jpg", &jpeg);
            seed_image_doc("d1", "kb1", "a1", &managed, &sha, "image");

            let resolved = resolve_visual_source_in(app_data, "d1", "p1", true).unwrap();
            assert_eq!(resolved["status"], "ok", "{}", resolved);
            assert_eq!(resolved["format"], "jpeg");
            // The header truth: the stored bytes are landscape.
            assert_eq!(resolved["width"], 2);
            assert_eq!(resolved["height"], 1);
            // The display truth: orientation 6 made them portrait.
            assert_eq!(resolved["presentation"]["width"], 1, "{}", resolved);
            assert_eq!(resolved["presentation"]["height"], 2, "{}", resolved);
        });
    }

    /// A 2×1 JPEG with a hand-assembled APP1/EXIF segment carrying Orientation
    /// 6. The encoder cannot write EXIF, so the segment is built byte by byte —
    /// the shape a phone camera produces (Exif\0\0 + little-endian TIFF).
    fn jpeg_with_exif_orientation_6() -> Vec<u8> {
        use image::ImageFormat;
        let img = image::RgbImage::from_fn(2, 1, |x, _| image::Rgb([(x * 120) as u8, 40, 90]));
        let mut jpeg = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut jpeg), ImageFormat::Jpeg).unwrap();
        assert_eq!(&jpeg[0..2], &[0xFF, 0xD8], "a JPEG starts with SOI");

        // Minimal little-endian TIFF: IFD0 at offset 8 with ONE entry —
        // Orientation (0x0112), type SHORT (3), count 1, value 6.
        let mut tiff: Vec<u8> = Vec::new();
        tiff.extend_from_slice(b"II\x2A\x00");
        tiff.extend_from_slice(&8u32.to_le_bytes());
        tiff.extend_from_slice(&1u16.to_le_bytes());
        tiff.extend_from_slice(&0x0112u16.to_le_bytes());
        tiff.extend_from_slice(&3u16.to_le_bytes());
        tiff.extend_from_slice(&1u32.to_le_bytes());
        tiff.extend_from_slice(&6u16.to_le_bytes());
        tiff.extend_from_slice(&0u16.to_le_bytes());
        tiff.extend_from_slice(&0u32.to_le_bytes());

        let mut app1_payload: Vec<u8> = Vec::new();
        app1_payload.extend_from_slice(b"Exif\x00\x00");
        app1_payload.extend_from_slice(&tiff);

        let mut out = Vec::with_capacity(jpeg.len() + app1_payload.len() + 4);
        out.extend_from_slice(&jpeg[0..2]); // SOI
        out.extend_from_slice(&[0xFF, 0xE1]); // APP1
        out.extend_from_slice(&((app1_payload.len() + 2) as u16).to_be_bytes());
        out.extend_from_slice(&app1_payload);
        out.extend_from_slice(&jpeg[2..]); // the encoder's own segments and scan
        out
    }
}

// ── Source-document purge tests ──────────────────────────────────────────────
//
// Real on-disk SQLite through `database::init_database`, the same gate as the
// rest of this file (`cargo test -- --test-threads=1`). These seed the exact
// records the upload + ingest pipeline creates and prove what deleting ONE
// document removes — and, just as important, what it must NOT remove.
#[cfg(test)]
mod document_purge_tests {
    use super::*;

    fn with_env<T>(name: &str, f: impl FnOnce(&std::path::Path, &std::path::Path) -> T) -> T {
        let db_path =
            std::env::temp_dir().join(format!("gn_purge_{}_{}.db", name, std::process::id()));
        let app_data =
            std::env::temp_dir().join(format!("gn_purge_app_{}_{}", name, std::process::id()));
        let external =
            std::env::temp_dir().join(format!("gn_purge_ext_{}_{}", name, std::process::id()));
        let _ = std::fs::remove_file(&db_path);
        let _ = std::fs::remove_dir_all(&app_data);
        let _ = std::fs::remove_dir_all(&external);
        crate::database::init_database(db_path.to_str().unwrap()).expect("init");
        std::fs::create_dir_all(&app_data).unwrap();
        std::fs::create_dir_all(&external).unwrap();
        let result = f(&app_data, &external);
        let _ = std::fs::remove_file(&db_path);
        let _ = std::fs::remove_dir_all(&app_data);
        let _ = std::fs::remove_dir_all(&external);
        result
    }

    fn seed_project(id: &str) {
        database::execute(
            "INSERT INTO projects (id, name, description, type, status, color, created_at, updated_at, project_nr) \
             VALUES (?1, ?1, '', 'construction', 'active', '#000', 1, 1, ?1)",
            &[&id],
        )
        .unwrap();
    }

    fn seed_kb(id: &str, project: &str) {
        database::execute(
            "INSERT INTO knowledge_bases (id, name, description, created_at, updated_at) VALUES (?1, ?1, '', 1, 1)",
            &[&id],
        )
        .unwrap();
        database::execute(
            "INSERT INTO project_knowledge_bases (id, project_id, knowledge_base_id, created_at) VALUES (?1, ?2, ?3, 1)",
            &[&format!("link-{}-{}", id, project), &project, &id],
        )
        .unwrap();
    }

    fn seed_text_doc(doc: &str, kb: &str, name: &str, content: &str, metadata: &str) {
        database::execute(
            "INSERT INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, 'markdown', ?5, 1, 1)",
            &[&doc, &kb, &name, &content, &metadata],
        )
        .unwrap();
    }

    fn seed_asset(asset: &str, kind: &str, path: &str, sha: &str) {
        database::execute(
            "INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at) \
             VALUES (?1, NULL, ?2, 'source', ?3, 'application/octet-stream', ?4, 8, 'upload', 'searchable', 1, 1)",
            &[&asset, &kind, &path, &sha],
        )
        .unwrap();
    }

    fn seed_derived(asset: &str) {
        database::execute(
            "INSERT INTO asset_text (asset_id, extracted_text, extraction_quality, word_count, created_at, updated_at) \
             VALUES (?1, 'unique source text', 'native', 3, 1, 1)",
            &[&asset],
        )
        .unwrap();
        database::execute(
            "INSERT INTO asset_vision (asset_id, caption, observations, safety_risks, visible_text, suggested_tasks, confidence, details_json, vision_model, created_at, updated_at) \
             VALUES (?1, 'caption', '[]', '[]', '', '[]', 0.5, '{}', 'qwen3-vl:4b-instruct', 1, 1)",
            &[&asset],
        )
        .unwrap();
        database::execute(
            "INSERT INTO asset_vision_revisions (id, asset_id, revision_seq, caption, created_at) \
             VALUES (?1, ?2, 1, 'caption', 1)",
            &[&format!("rev-{}", asset), &asset],
        )
        .unwrap();
        for idx in 0..2 {
            let chunk_id = format!("{}_{}", asset, idx);
            database::execute(
                "INSERT INTO chunks (id, asset_id, chunk_index, text, token_estimate, char_count, created_at) \
                 VALUES (?1, ?2, ?3, 'chunk text', 4, 10, 1)",
                &[&chunk_id, &asset, &idx],
            )
            .unwrap();
            database::execute(
                "INSERT INTO chunk_embeddings (chunk_id, embedding, created_at) VALUES (?1, ?2, 1)",
                &[&chunk_id, &vec![0u8; 8]],
            )
            .unwrap();
            let qid = format!("q-{}", chunk_id);
            database::execute(
                "INSERT INTO chunk_questions (id, chunk_id, question, question_index, created_at) VALUES (?1, ?2, 'what?', 0, 1)",
                &[&qid, &chunk_id],
            )
            .unwrap();
            database::execute(
                "INSERT INTO question_embeddings (question_id, embedding, created_at) VALUES (?1, ?2, 1)",
                &[&qid, &vec![0u8; 8]],
            )
            .unwrap();
        }
        database::execute(
            "INSERT INTO ingest_jobs (id, asset_id, job_type, status, progress, retry_count, created_at, updated_at) \
             VALUES (?1, ?2, 'PDF_PREPROCESS', 'queued', 0, 0, 1, 1)",
            &[&format!("job-{}", asset), &asset],
        )
        .unwrap();
        database::execute(
            "INSERT INTO doc_notes (id, asset_id, conversation_id, notes_markdown, notes_version_hash, created_at, updated_at) \
             VALUES (?1, ?2, NULL, 'summary', 'h', 1, 1)",
            &[&format!("note-{}", asset), &asset],
        )
        .unwrap();
    }

    fn seed_document_index(doc: &str) {
        database::execute(
            "INSERT INTO document_embeddings (id, source, title, chunk_index, content_preview, embedding, created_at) \
             VALUES (?1, ?2, 't', 0, 'unique source text', ?3, 1)",
            &[&format!("emb-{}", doc), &doc, &vec![0u8; 8]],
        )
        .unwrap();
        database::execute(
            "INSERT INTO ref_trees (doc_id, title, tree_json, content_hash, parsed_at) VALUES (?1, 't', '{}', 'h', 1)",
            &[&doc],
        )
        .unwrap();
    }

    fn count(sql: &str, args: &[&dyn rusqlite::ToSql]) -> i64 {
        database::query(sql, args, |r| r.get(0)).unwrap().into_iter().next().unwrap_or(0)
    }

    fn purge(doc: &str, app_data: &std::path::Path) -> (DocumentPurgeReport, Vec<String>) {
        let plan = database::with_transaction(|conn| purge_one_document_in(conn, app_data, doc))
            .expect("purge transaction");
        let (files_removed, mut file_cleanup_errors) = apply_pending_files(plan.files);
        file_cleanup_errors.extend(plan.cleanup_errors);
        (
            DocumentPurgeReport {
                removed: plan.totals.documents,
                assets_removed: plan.totals.assets,
                embeddings_removed: plan.totals.embeddings,
                cached_trees_removed: plan.totals.trees,
                files_removed,
                file_cleanup_errors: file_cleanup_errors.clone(),
            },
            file_cleanup_errors,
        )
    }

    #[test]
    fn deleting_a_source_purges_every_derived_record_and_only_managed_bytes() {
        with_env("full", |app_data, external| {
            seed_project("p1");
            seed_project("p2");
            seed_kb("kb1", "p1");
            seed_kb("kb2", "p2");

            // Project A: an image source with canonical managed bytes.
            let png = b"\x89PNG\r\n\x1a\npayload";
            let sha = sha256_hex(png);
            let managed = write_managed_source_copy(&source_assets_root(app_data), "a1", &sha, "png", png)
                .unwrap();
            seed_asset("a1", "image", managed.to_str().unwrap(), &sha);
            seed_derived("a1");
            let report_path = app_data.join("library").join("kb1").join("report.md");
            std::fs::create_dir_all(report_path.parent().unwrap()).unwrap();
            std::fs::write(&report_path, b"report").unwrap();
            seed_text_doc(
                "d1",
                "kb1",
                "source.png",
                "unique source text",
                &serde_json::json!({
                    "assetId": "a1",
                    "libraryPath": report_path.to_string_lossy(),
                })
                .to_string(),
            );
            seed_document_index("d1");

            // Project B: an independently owned document with its own index.
            seed_text_doc("d2", "kb2", "b.md", "PROJECT-B-UNIQUE", "{}");
            seed_document_index("d2");

            // An external original the app does not own.
            let external_file = external.join("original.pdf");
            std::fs::write(&external_file, b"%PDF-1.7 external").unwrap();

            // A published library file is independently owned and must survive.
            let published_path = app_data.join("library").join("kb1").join("formal.docx");
            std::fs::write(&published_path, b"published").unwrap();
            database::execute(
                "INSERT INTO artifacts (id, project_id, title, created_at, updated_at) VALUES ('art1', 'p1', 'A', 1, 1)",
                &[],
            )
            .unwrap();
            database::execute(
                "INSERT INTO artifact_publications (id, artifact_id, revision_id, revision_number, document_revision, document_id, knowledge_base_id, format, file_name, library_path, created_at) \
                 VALUES ('pub1', 'art1', 'rev1', 1, '01', 'd3', 'kb1', 'docx', 'formal.docx', ?1, 1)",
                &[&published_path.to_string_lossy().to_string()],
            )
            .unwrap();
            seed_text_doc(
                "d3",
                "kb1",
                "formal.docx",
                "published text",
                &serde_json::json!({ "libraryPath": published_path.to_string_lossy() }).to_string(),
            );

            let (report, errors) = purge("d1", app_data);
            assert!(errors.is_empty(), "unexpected cleanup errors: {:?}", errors);
            assert_eq!(report.removed, 1);
            assert_eq!(report.assets_removed, 1);
            assert_eq!(report.embeddings_removed, 1);
            assert_eq!(report.cached_trees_removed, 1);
            assert!(report.files_removed >= 2, "managed source + unreferenced library file");

            // Every source-owned row is gone.
            assert_eq!(count("SELECT COUNT(*) FROM knowledge_base_documents WHERE id = 'd1'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM assets WHERE id = 'a1'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM asset_text WHERE asset_id = 'a1'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM asset_vision WHERE asset_id = 'a1'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM asset_vision_revisions WHERE asset_id = 'a1'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM chunks WHERE asset_id = 'a1'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM chunk_embeddings", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM chunk_questions", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM question_embeddings", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM ingest_jobs WHERE asset_id = 'a1'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM doc_notes WHERE asset_id = 'a1'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM document_embeddings WHERE source = 'd1'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM ref_trees WHERE doc_id = 'd1'", &[]), 0);

            // The managed copy is gone; the external original is untouched.
            assert!(!managed.exists());
            assert!(external_file.exists(), "an external original is never ours to delete");

            // Unreferenced generated file removed; a published one retained.
            assert!(!report_path.exists());
            assert!(published_path.exists(), "a formal publication is independently owned");

            // Another project's document and index are untouched.
            assert_eq!(count("SELECT COUNT(*) FROM knowledge_base_documents WHERE id = 'd2'", &[]), 1);
            assert_eq!(count("SELECT COUNT(*) FROM document_embeddings WHERE source = 'd2'", &[]), 1);
            assert_eq!(count("SELECT COUNT(*) FROM ref_trees WHERE doc_id = 'd2'", &[]), 1);
            assert_eq!(count("SELECT COUNT(*) FROM project_knowledge_bases WHERE knowledge_base_id = 'kb2'", &[]), 1);

            // Idempotent: the second call reports nothing removed.
            let (again, errors_again) = purge("d1", app_data);
            assert_eq!(again.removed, 0);
            assert!(errors_again.is_empty());

            // FK integrity: a delayed worker can no longer recreate the index.
            let resurrection = database::execute(
                "INSERT INTO chunks (id, asset_id, chunk_index, text, token_estimate, char_count, created_at) \
                 VALUES ('late', 'a1', 0, 'late', 1, 4, 1)",
                &[],
            );
            assert!(resurrection.is_err(), "a deleted asset must not accept new chunks");
            let job = crate::ingest_worker::create_job("a1", crate::ingest_worker::JobType::PdfPreprocess);
            assert!(job.is_err(), "a deleted asset must not accept a new ingest job");

            // A deleted source's asset is not offered by the image inventory.
            let candidates = vision_reanalysis_candidates(None, None).unwrap();
            assert!(!candidates.iter().any(|c| c.asset_id == "a1"));
            let refused = vision_reanalyze("a1".to_string(), None);
            assert!(refused.is_err(), "a deleted source image must not be re-analysed");

            // The canonical visual resolver can no longer serve the source.
            let visual = resolve_visual_source_in(app_data, "d1", "p1", true).unwrap();
            assert_ne!(visual["status"], "ok", "deleted source must not resolve: {}", visual);
        });
    }

    #[test]
    fn a_shared_asset_survives_while_the_removed_document_loses_its_own_index() {
        with_env("shared", |app_data, _external| {
            seed_project("p1");
            seed_kb("kb1", "p1");
            let shared_file = app_data.join("external-shared.pdf");
            std::fs::write(&shared_file, b"%PDF-1.7 shared").unwrap();
            seed_asset("a-shared", "pdf", shared_file.to_str().unwrap(), "sha-shared");
            let shared_library = app_data.join("library").join("kb1").join("shared.md");
            std::fs::create_dir_all(shared_library.parent().unwrap()).unwrap();
            std::fs::write(&shared_library, b"shared").unwrap();
            seed_text_doc(
                "d-a",
                "kb1",
                "shared.pdf",
                "shared text",
                &serde_json::json!({
                    "assetId": "a-shared",
                    "libraryPath": shared_library.to_string_lossy(),
                })
                .to_string(),
            );
            seed_text_doc(
                "d-b",
                "kb1",
                "shared-copy.pdf",
                "shared text",
                &serde_json::json!({
                    "assetId": "a-shared",
                    "libraryPath": shared_library.to_string_lossy(),
                })
                .to_string(),
            );
            seed_document_index("d-a");
            seed_document_index("d-b");

            let (report, errors) = purge("d-a", app_data);
            assert!(errors.is_empty(), "{:?}", errors);
            assert_eq!(report.removed, 1);
            assert_eq!(report.assets_removed, 0, "a shared asset is still referenced");
            assert_eq!(count("SELECT COUNT(*) FROM assets WHERE id = 'a-shared'", &[]), 1);
            assert_eq!(count("SELECT COUNT(*) FROM knowledge_base_documents WHERE id = 'd-b'", &[]), 1);
            assert_eq!(count("SELECT COUNT(*) FROM document_embeddings WHERE source = 'd-a'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM document_embeddings WHERE source = 'd-b'", &[]), 1);
            assert!(shared_file.exists(), "an external original is never deleted");
            assert!(shared_library.exists(), "a library file another document records is retained");

            // The last document referencing them removes the shared library file.
            let (second, errors) = purge("d-b", app_data);
            assert!(errors.is_empty(), "{:?}", errors);
            assert_eq!(second.removed, 1);
            assert!(!shared_library.exists());
        });
    }

    #[test]
    fn deleting_a_notebook_purges_its_documents_and_leaves_another_notebook_alone() {
        with_env("kb", |app_data, _external| {
            seed_project("p1");
            seed_kb("kb1", "p1");
            seed_kb("kb2", "p1");
            seed_text_doc("d1", "kb1", "a.md", "A", "{}");
            seed_text_doc("d2", "kb1", "b.md", "B", "{}");
            seed_text_doc("d3", "kb2", "c.md", "C", "{}");
            seed_document_index("d1");
            seed_document_index("d2");
            seed_document_index("d3");

            let (plan, removed) =
                database::with_transaction(|conn| purge_knowledge_base_in(conn, app_data, "kb1"))
                    .unwrap();
            let _ = apply_pending_files(plan.files);

            assert_eq!(removed, 1);
            assert_eq!(plan.totals.documents, 2);
            assert_eq!(count("SELECT COUNT(*) FROM knowledge_bases WHERE id = 'kb1'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM knowledge_base_documents WHERE knowledge_base_id = 'kb1'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM project_knowledge_bases WHERE knowledge_base_id = 'kb1'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM document_embeddings WHERE source IN ('d1','d2')", &[]), 0);

            // The other Notebook is completely untouched.
            assert_eq!(count("SELECT COUNT(*) FROM knowledge_bases WHERE id = 'kb2'", &[]), 1);
            assert_eq!(count("SELECT COUNT(*) FROM knowledge_base_documents WHERE id = 'd3'", &[]), 1);
            assert_eq!(count("SELECT COUNT(*) FROM document_embeddings WHERE source = 'd3'", &[]), 1);
        });
    }

    #[test]
    fn a_pending_search_result_is_dropped_when_its_source_is_deleted_before_return() {
        with_env("pending", |app_data, _external| {
            seed_project("p1");
            seed_kb("kb1", "p1");
            seed_text_doc(
                "d1",
                "kb1",
                "source.md",
                "unique",
                &serde_json::json!({ "assetId": "a1" }).to_string(),
            );

            let result = SemanticSearchResult {
                chunk_id: "a1_0".to_string(),
                asset_id: "a1".to_string(),
                text: "unique".to_string(),
                score: 0.9,
                page_number: None,
                section_title: None,
                token_estimate: 2,
                match_type: "semantic".to_string(),
            };
            assert_eq!(retain_live_source_results("kb1", vec![result.clone()]).unwrap().len(), 1);

            // A delete that commits while a search is in flight: the result was
            // already read, but its source no longer exists. It must be dropped
            // by the FINAL gate, not returned as evidence.
            let _ = purge("d1", app_data);
            assert!(retain_live_source_results("kb1", vec![result]).unwrap().is_empty());
        });
    }

    /// A restore is an EXPLICIT act and may bring a document back from the
    /// backup — that is intended. What it must never do is bring back the
    /// DERIVED vector index: embeddings are excluded from the backup, so a
    /// restored document starts with no stale semantic rows and falls back to
    /// keyword search until it is re-ingested.
    #[test]
    fn a_restore_may_bring_the_source_back_but_never_its_stale_vector_index() {
        with_env("restore", |app_data, _external| {
            seed_project("p1");
            seed_kb("kb1", "p1");
            seed_text_doc(
                "d1",
                "kb1",
                "source.md",
                "restore me",
                &serde_json::json!({ "assetId": "a1" }).to_string(),
            );
            seed_document_index("d1");
            database::execute(
                "INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at) \
                 VALUES ('a1', NULL, 'pdf', 'x.pdf', 'C:/external/x.pdf', 'application/pdf', 'sha', 1, 'upload', 'searchable', 1, 1)",
                &[],
            )
            .unwrap();
            database::execute(
                "INSERT INTO chunks (id, asset_id, chunk_index, text, token_estimate, char_count, created_at) \
                 VALUES ('a1_0', 'a1', 0, 'restore me', 2, 10, 1)",
                &[],
            )
            .unwrap();
            database::execute(
                "INSERT INTO chunk_embeddings (chunk_id, embedding, created_at) VALUES ('a1_0', ?1, 1)",
                &[&vec![0u8; 8]],
            )
            .unwrap();

            let backup = {
                let guard = database::get_connection();
                crate::backup::collect(guard.as_ref().unwrap()).expect("collect backup")
            };

            let _ = purge("d1", app_data);
            assert_eq!(count("SELECT COUNT(*) FROM knowledge_base_documents WHERE id = 'd1'", &[]), 0);

            {
                let guard = database::get_connection();
                crate::backup::restore(guard.as_ref().unwrap(), &backup).expect("restore backup");
            }

            // The source row is back, because a restore is an explicit user act.
            assert_eq!(count("SELECT COUNT(*) FROM knowledge_base_documents WHERE id = 'd1'", &[]), 1);
            assert_eq!(count("SELECT COUNT(*) FROM chunks WHERE asset_id = 'a1'", &[]), 1);
            // Its derived vector index is NOT: embeddings are excluded, so the
            // restored document cannot answer from stale vectors.
            assert_eq!(count("SELECT COUNT(*) FROM document_embeddings WHERE source = 'd1'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM chunk_embeddings", &[]), 0);
        });
    }

    #[test]
    fn a_metadata_update_cannot_sever_the_source_link_a_later_delete_needs() {
        with_env("provenance", |app_data, _external| {
            seed_project("p1");
            seed_kb("kb1", "p1");
            let external = app_data.join("external.pdf");
            std::fs::write(&external, b"%PDF-1.7").unwrap();
            seed_asset("a1", "pdf", external.to_str().unwrap(), "sha");
            let library_path = app_data.join("library").join("kb1").join("generated.md");
            std::fs::create_dir_all(library_path.parent().unwrap()).unwrap();
            std::fs::write(&library_path, b"generated").unwrap();
            seed_text_doc(
                "d1",
                "kb1",
                "source.pdf",
                "old",
                &serde_json::json!({
                    "assetId": "a1",
                    "libraryPath": library_path.to_string_lossy(),
                    "isArchived": false,
                    "custom": "drop-me",
                })
                .to_string(),
            );

            // A wholesale metadata update that omits the provenance keys.
            knowledgebase_update_document(
                "d1".to_string(),
                serde_json::json!({ "content": "new", "metadata": { "isArchived": true } }),
            )
            .unwrap();

            let metadata: String = database::query(
                "SELECT metadata FROM knowledge_base_documents WHERE id = 'd1'",
                &[],
                |r| r.get(0),
            )
            .unwrap()
            .into_iter()
            .next()
            .unwrap();
            let metadata: serde_json::Value = serde_json::from_str(&metadata).unwrap();
            assert_eq!(metadata["assetId"], "a1");
            assert_eq!(
                metadata["libraryPath"],
                serde_json::Value::String(library_path.to_string_lossy().to_string())
            );
            assert_eq!(metadata["isArchived"], true, "ordinary update semantics remain");
            assert!(metadata.get("custom").is_none(), "unrelated keys are still replaced");

            // The delete can still find the source and the generated file.
            let (report, errors) = purge("d1", app_data);
            assert!(errors.is_empty(), "{:?}", errors);
            assert_eq!(report.assets_removed, 1);
            assert_eq!(count("SELECT COUNT(*) FROM assets WHERE id = 'a1'", &[]), 0);
            assert!(!library_path.exists());
            assert!(external.exists(), "the external original is never deleted");
        });
    }

    #[test]
    fn an_unevaluable_shared_source_check_keeps_the_asset_and_reports_it() {
        with_env("failclosed", |app_data, _external| {
            seed_project("p1");
            seed_kb("kb1", "p1");
            let external = app_data.join("external.pdf");
            std::fs::write(&external, b"%PDF-1.7").unwrap();
            seed_asset("a1", "pdf", external.to_str().unwrap(), "sha");
            seed_text_doc(
                "d1",
                "kb1",
                "source.pdf",
                "text",
                &serde_json::json!({ "assetId": "a1" }).to_string(),
            );
            // A malformed metadata value makes the shared-reference query fail.
            database::execute(
                "INSERT INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at) \
                 VALUES ('d2', 'kb1', 'broken', '', 'markdown', 'not-json', 1, 1)",
                &[],
            )
            .unwrap();

            let (report, errors) = purge("d1", app_data);
            assert_eq!(report.removed, 1, "the document row still goes");
            assert_eq!(report.assets_removed, 0, "an unverifiable shared check keeps the asset");
            assert_eq!(count("SELECT COUNT(*) FROM assets WHERE id = 'a1'", &[]), 1);
            assert!(
                errors.iter().any(|e| e.contains("shared-source check failed")),
                "cleanup failure must be reported: {:?}",
                errors
            );
            assert!(external.exists(), "an external original is never deleted");
        });
    }

    /// A formal publication is independently owned. The check must be exercised
    /// on the document that RECORDS the published path — not on an unrelated
    /// document, which would pass even if the rule did not exist.
    #[test]
    fn a_purge_never_removes_a_library_file_a_publication_owns() {
        with_env("published", |app_data, _external| {
            seed_project("p1");
            seed_kb("kb1", "p1");
            let published_path = app_data.join("library").join("kb1").join("formal.docx");
            std::fs::create_dir_all(published_path.parent().unwrap()).unwrap();
            std::fs::write(&published_path, b"published").unwrap();
            database::execute(
                "INSERT INTO artifacts (id, project_id, title, created_at, updated_at) VALUES ('art1', 'p1', 'A', 1, 1)",
                &[],
            )
            .unwrap();
            database::execute(
                "INSERT INTO artifact_publications (id, artifact_id, revision_id, revision_number, document_revision, document_id, knowledge_base_id, format, file_name, library_path, created_at) \
                 VALUES ('pub1', 'art1', 'rev1', 1, '01', 'd1', 'kb1', 'docx', 'formal.docx', ?1, 1)",
                &[&published_path.to_string_lossy().to_string()],
            )
            .unwrap();
            seed_text_doc(
                "d1",
                "kb1",
                "formal.docx",
                "published text",
                &serde_json::json!({ "libraryPath": published_path.to_string_lossy() }).to_string(),
            );

            let (report, errors) = purge("d1", app_data);
            assert!(errors.is_empty(), "{:?}", errors);
            assert_eq!(report.removed, 1);
            assert_eq!(report.files_removed, 0, "the publication owns the file");
            assert!(
                published_path.exists(),
                "a formal published document is never destroyed by deleting its source entry"
            );
        });
    }

    /// A file that cannot be unlinked must be REPORTED, and the document must
    /// still be gone. The caller must never be told the bytes were removed.
    #[cfg(windows)]
    #[test]
    fn an_unlink_failure_is_reported_and_never_claimed_as_cleanup() {
        use std::os::windows::fs::OpenOptionsExt;
        with_env("locked", |app_data, _external| {
            seed_project("p1");
            seed_kb("kb1", "p1");
            let png = b"\x89PNG\r\n\x1a\nlocked";
            let sha = sha256_hex(png);
            let managed = write_managed_source_copy(&source_assets_root(app_data), "a1", &sha, "png", png)
                .unwrap();
            // A handle that grants READ but not DELETE makes DeleteFileW fail with
            // a sharing violation, while the read/canonicalize checks still work.
            // That is a deterministic unlink failure, not a permissions guess.
            let held = std::fs::OpenOptions::new()
                .read(true)
                .share_mode(0x0000_0001) // FILE_SHARE_READ, deliberately no DELETE
                .open(&managed)
                .unwrap();
            seed_asset("a1", "image", managed.to_str().unwrap(), &sha);
            seed_text_doc(
                "d1",
                "kb1",
                "source.png",
                "text",
                &serde_json::json!({ "assetId": "a1" }).to_string(),
            );

            let (report, errors) = purge("d1", app_data);
            assert_eq!(report.removed, 1, "the source is no longer retrievable");
            assert_eq!(count("SELECT COUNT(*) FROM assets WHERE id = 'a1'", &[]), 0);
            assert_eq!(report.files_removed, 0);
            assert!(
                errors.iter().any(|e| e.contains("stored source a1")),
                "a failed unlink must be reported: {:?}",
                errors
            );
            assert!(managed.exists(), "the bytes are still there and are reported as such");

            drop(held);
        });
    }

    /// A junction planted inside the app-owned root must not let the purge
    /// remove a file outside it. Windows junctions need no elevation, which is
    /// exactly why the lexical parent check was not enough.
    #[cfg(windows)]
    #[test]
    fn a_junction_inside_the_asset_directory_cannot_redirect_the_unlink() {
        with_env("junction", |app_data, external| {
            seed_project("p1");
            seed_kb("kb1", "p1");
            let png = b"\x89PNG\r\n\x1a\noutside";
            let sha = sha256_hex(png);
            let outside_dir = external.join("outside");
            std::fs::create_dir_all(&outside_dir).unwrap();
            let outside_file = outside_dir.join(format!("{}.png", sha));
            std::fs::write(&outside_file, png).unwrap();

            let root = source_assets_root(app_data);
            std::fs::create_dir_all(&root).unwrap();
            let link = root.join("a1");
            let status = std::process::Command::new("cmd")
                .args([
                    "/C",
                    "mklink",
                    "/J",
                    link.to_str().unwrap(),
                    outside_dir.to_str().unwrap(),
                ])
                .status()
                .expect("run mklink");
            assert!(status.success(), "could not create the test junction");

            // The recorded path is LEXICALLY inside source_assets/a1, but really
            // lives outside the app-owned root.
            let recorded = link.join(format!("{}.png", sha));
            assert!(recorded.is_file());
            seed_asset("a1", "image", recorded.to_str().unwrap(), &sha);
            seed_text_doc(
                "d1",
                "kb1",
                "source.png",
                "text",
                &serde_json::json!({ "assetId": "a1" }).to_string(),
            );

            let (report, errors) = purge("d1", app_data);
            assert_eq!(report.removed, 1);
            assert_eq!(report.files_removed, 0, "a junction target is not ours to delete");
            assert!(errors.is_empty(), "containment refusal is not a failed unlink: {:?}", errors);
            assert!(
                outside_file.exists(),
                "a file outside the app-owned root must never be removed"
            );

            // Cleanup: remove the junction (this removes the link, not its target).
            let _ = std::fs::remove_dir(&link);
        });
    }

    /// A document whose metadata cannot be parsed cannot be linked to an asset.
    /// The row still goes (it is not retrievable), but leaving the asset behind
    /// silently would be the exact class this purge exists to end.
    #[test]
    fn unparseable_document_metadata_is_reported_not_silently_orphaned() {
        with_env("badmeta", |app_data, external| {
            seed_project("p1");
            seed_kb("kb1", "p1");
            let external_file = external.join("x.pdf");
            std::fs::write(&external_file, b"%PDF-1.7").unwrap();
            seed_asset("a1", "pdf", external_file.to_str().unwrap(), "sha");
            database::execute(
                "INSERT INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at) \
                 VALUES ('d1', 'kb1', 'broken', 'text', 'markdown', 'not-json', 1, 1)",
                &[],
            )
            .unwrap();

            let (report, errors) = purge("d1", app_data);
            assert_eq!(report.removed, 1);
            assert_eq!(report.assets_removed, 0, "the asset could not be identified");
            assert_eq!(count("SELECT COUNT(*) FROM assets WHERE id = 'a1'", &[]), 1);
            assert!(
                errors.iter().any(|e| e.contains("metadata could not be parsed")),
                "the unidentifiable source must be reported: {:?}",
                errors
            );
        });
    }

    /// A running or queued ingest job is removed with its asset, and the worker
    /// that already read the file can no longer write any derived row.
    #[test]
    fn a_running_or_queued_ingest_job_is_removed_and_cannot_recreate_rows() {
        with_env("jobs", |app_data, _external| {
            seed_project("p1");
            seed_kb("kb1", "p1");
            let external_file = app_data.join("x.pdf");
            std::fs::write(&external_file, b"%PDF-1.7").unwrap();
            seed_asset("a1", "pdf", external_file.to_str().unwrap(), "sha");
            for (job_id, status) in [("job-running", "running"), ("job-queued", "queued")] {
                database::execute(
                    "INSERT INTO ingest_jobs (id, asset_id, job_type, status, progress, retry_count, created_at, updated_at) \
                     VALUES (?1, 'a1', 'PDF_PREPROCESS', ?2, 0, 0, 1, 1)",
                    &[&job_id, &status],
                )
                .unwrap();
            }
            seed_text_doc(
                "d1",
                "kb1",
                "source.pdf",
                "text",
                &serde_json::json!({ "assetId": "a1" }).to_string(),
            );

            let (report, errors) = purge("d1", app_data);
            assert!(errors.is_empty(), "{:?}", errors);
            assert_eq!(report.removed, 1);
            assert_eq!(report.assets_removed, 1);
            assert_eq!(count("SELECT COUNT(*) FROM ingest_jobs WHERE asset_id = 'a1'", &[]), 0);

            // The worker that already read the file cannot rebuild anything: the
            // asset is gone and PRAGMA foreign_keys is ON.
            for sql in [
                "INSERT INTO chunks (id, asset_id, chunk_index, text, token_estimate, char_count, created_at) VALUES ('late', 'a1', 0, 'late', 1, 4, 1)",
                "INSERT INTO asset_text (asset_id, extracted_text, extraction_quality, word_count, created_at, updated_at) VALUES ('a1', 'late', 'native', 1, 1, 1)",
                "INSERT INTO ingest_jobs (id, asset_id, job_type, status, progress, retry_count, created_at, updated_at) VALUES ('late-job', 'a1', 'PDF_PREPROCESS', 'queued', 0, 0, 1, 1)",
            ] {
                assert!(database::execute(sql, &[]).is_err(), "late write must fail: {}", sql);
            }
        });
    }

    /// A NULL metadata column is a document with no source links, not an error.
    #[test]
    fn a_null_metadata_document_still_deletes_cleanly() {
        with_env("nullmeta", |app_data, _external| {
            seed_project("p1");
            seed_kb("kb1", "p1");
            database::execute(
                "INSERT INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at) \
                 VALUES ('d1', 'kb1', 'plain', 'text', 'markdown', NULL, 1, 1)",
                &[],
            )
            .unwrap();
            seed_document_index("d1");

            let (report, errors) = purge("d1", app_data);
            assert_eq!(report.removed, 1);
            assert!(errors.is_empty(), "{:?}", errors);
            assert_eq!(count("SELECT COUNT(*) FROM knowledge_base_documents WHERE id = 'd1'", &[]), 0);
            assert_eq!(count("SELECT COUNT(*) FROM document_embeddings WHERE source = 'd1'", &[]), 0);
        });
    }

    /// The renderer's vector index is debounced: a save batch can arrive AFTER
    /// the document was purged. The durable writer must not resurrect it.
    #[test]
    fn a_late_embedding_batch_cannot_recreate_a_deleted_sources_index() {
        use base64::Engine;
        with_env("lateindex", |app_data, _external| {
            seed_project("p1");
            seed_kb("kb1", "p1");
            seed_text_doc("d1", "kb1", "a.md", "A", "{}");
            seed_text_doc("d2", "kb1", "b.md", "B", "{}");
            let emb = base64::engine::general_purpose::STANDARD.encode(vec![0u8; 8]);
            let entry = |id: &str, source: &str| {
                serde_json::json!({
                    "id": id,
                    "source": source,
                    "title": "t",
                    "chunkIndex": 0,
                    "contentPreview": "p",
                    "embedding": emb,
                })
            };
            assert_eq!(
                embedding_upsert_batch(vec![entry("e1", "d1")]).unwrap(),
                1
            );
            let _ = purge("d1", app_data);

            // A stale batch arrives: the deleted source is skipped, the live one
            // in the same batch is still written.
            let wrote = embedding_upsert_batch(vec![entry("e2", "d1"), entry("e3", "d2")]).unwrap();
            assert_eq!(wrote, 1);
            assert_eq!(
                count("SELECT COUNT(*) FROM document_embeddings WHERE source = 'd1'", &[]),
                0,
                "a deleted source must not regain an index"
            );
            assert_eq!(
                count("SELECT COUNT(*) FROM document_embeddings WHERE source = 'd2'", &[]),
                1
            );
        });
    }
}
