"""Read-only: the real latency of the few requests that reached local Qwen."""

import os
import sqlite3
import statistics

path = os.path.expandvars(r"%APPDATA%\com.gunnar.notebook\database\gunnars.db")
con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
cur = con.cursor()

rows = list(
    cur.execute(
        "select model_name, request_type, response_time_ms, success, timestamp from ai_model_performance where provider='llamacpp' order by timestamp"
    )
)
print(f"llamacpp (local Qwen text) rows: {len(rows)}")
for model, kind, ms, ok, ts in rows:
    print(f"  {model} {kind} {ms} ms ok={ok}")
lat = [r[2] for r in rows if r[2]]
if lat:
    print(f"median {statistics.median(lat):.0f} ms   min {min(lat)}   max {max(lat)}")

print()
print("ollama rows (vision/OCR/embeddings):")
for row in cur.execute(
    "select request_type, count(*), avg(response_time_ms) from ai_model_performance where provider='ollama' group by 1"
):
    print("  ", row)

print()
print("local (ingest worker) rows:")
for row in cur.execute(
    "select model_name, request_type, count(*), avg(response_time_ms) from ai_model_performance where provider='local' group by 1,2"
):
    print("  ", row)

con.close()
