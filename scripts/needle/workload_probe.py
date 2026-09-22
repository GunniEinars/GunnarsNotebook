"""Read-only look at the real Local AI workload recorded by the app.

Answers "how many requests actually reach Qwen locally, and of what kind" from
the app's own telemetry, so the value simulation in the report is based on
production history rather than an invented mix.

Opens the database read-only; never writes.
"""

import os
import sqlite3

path = os.path.expandvars(r"%APPDATA%\com.gunnar.notebook\database\gunnars.db")
con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
cur = con.cursor()

candidates = [t for t in ("ai_model_performance", "ai_telemetry", "performance_metrics", "ai_operations_log")]
for table in candidates:
    cols = [r[1] for r in cur.execute(f"PRAGMA table_info({table})")]
    if not cols:
        print(f"{table}: <absent or empty schema>")
        continue
    count = cur.execute(f"select count(*) from {table}").fetchone()[0]
    print(f"\n=== {table} ({count} rows)")
    print("   columns:", cols)

    if "provider" in cols:
        for row in cur.execute(f"select provider, count(*) c from {table} group by 1 order by c desc limit 8"):
            print("   provider:", row)
    if "model_name" in cols and "provider" in cols:
        for row in cur.execute(
            f"select provider, model_name, count(*) c from {table} group by 1,2 order by c desc limit 10"
        ):
            print("   model:", row)
    if "request_type" in cols:
        for row in cur.execute(f"select request_type, count(*) c from {table} group by 1 order by c desc limit 10"):
            print("   request_type:", row)
    if "response_time_ms" in cols:
        row = cur.execute(f"select count(*), avg(response_time_ms), max(response_time_ms) from {table}").fetchone()
        print("   latency count/avg/max:", row)
    if "success" in cols:
        for row in cur.execute(f"select success, count(*) from {table} group by 1"):
            print("   success:", row)

con.close()
