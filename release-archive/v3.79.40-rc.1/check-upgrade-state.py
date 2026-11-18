#!/usr/bin/env python3
"""Read-only pre/post-upgrade state snapshot for ONE ATLAS.

Prints JSON only. Never prints a credential value: key columns are reported as
present/absent via length(column) > 0.

Usage:
  python check-upgrade-state.py
  python check-upgrade-state.py --db "C:\\path\\to\\gunnars.db"
"""

import argparse
import datetime
import json
import os
import pathlib
import sqlite3

TABLES = [
    "projects",
    "tasks",
    "notes",
    "knowledge_base_documents",
    "assets",
    "chunks",
    "chunk_embeddings",
    "chunk_questions",
    "ingest_jobs",
    "artifacts",
    "artifact_revisions",
    "artifact_publications",
    "communications",
    "rfis",
    "change_orders",
    "project_risks",
    "meeting_minutes",
]

SAFE_SETTINGS = [
    "ai_provider",
    "cloud_provider",
    "deepseek_model",
    "gemini_model",
    "open_router_model",
    "foreground_model",
    "language",
    "theme",
]

SECRET_COLUMNS = [
    "open_router_api_key",
    "gemini_api_key",
    "deepseek_api_key",
    "anthropic_api_key",
    "openai_api_key",
]


def main() -> int:
    default_db = os.path.join(
        os.environ.get("APPDATA", ""), "com.gunnar.notebook", "database", "gunnars.db"
    )
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", default=default_db)
    args = parser.parse_args()

    db = os.path.abspath(args.db)
    if not os.path.exists(db):
        print(json.dumps({"error": "database not found", "path": db}, indent=2))
        return 1

    uri = pathlib.Path(db).as_uri() + "?mode=ro"
    con = sqlite3.connect(uri, uri=True)
    cur = con.cursor()

    out = {
        "generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "database": os.path.basename(db),
        "schema": cur.execute("PRAGMA user_version").fetchone()[0],
        "integrity": cur.execute("PRAGMA integrity_check").fetchone()[0],
        "foreignKeyViolations": len(cur.execute("PRAGMA foreign_key_check").fetchall()),
        "counts": {},
        "settings": {},
        "credentialsPresent": {},
        "assetsAdmitsDocument": False,
        "assetIndexes": 0,
    }

    for table in TABLES:
        try:
            out["counts"][table] = cur.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        except sqlite3.Error:
            out["counts"][table] = None

    columns = [row[1] for row in cur.execute("PRAGMA table_info(settings)").fetchall()]
    if columns:
        safe = [c for c in SAFE_SETTINGS if c in columns]
        if safe:
            row = cur.execute("SELECT " + ",".join(safe) + " FROM settings LIMIT 1").fetchone()
            out["settings"] = dict(zip(safe, row))
        present = [c for c in SECRET_COLUMNS if c in columns]
        if present:
            expr = ",".join([f"length({c}) > 0" for c in present])
            row = cur.execute("SELECT " + expr + " FROM settings LIMIT 1").fetchone()
            out["credentialsPresent"] = {c: bool(v) for c, v in zip(present, row)}

    assets_sql = cur.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='assets'"
    ).fetchone()
    if assets_sql and assets_sql[0]:
        out["assetsAdmitsDocument"] = "'document'" in assets_sql[0]
    out["assetIndexes"] = cur.execute(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name IN "
        "('idx_assets_project','idx_assets_status','idx_assets_type')"
    ).fetchone()[0]

    con.close()
    print(json.dumps(out, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
