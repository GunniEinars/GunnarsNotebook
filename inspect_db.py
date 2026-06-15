import sqlite3
import os

db_path = r'C:\Users\goe\AppData\Roaming\com.gunnar.notebook\database\gunnars.db'
if not os.path.exists(db_path):
    print(f"Database not found at {db_path}")
    exit(1)

conn = sqlite3.connect(db_path)
cursor = conn.cursor()
try:
    cursor.execute("SELECT id, title, status FROM tasks")
    rows = cursor.fetchall()
    print(f"Found {len(rows)} tasks:")
    for row in rows:
        print(f"ID: {row[0]}, Title: {row[1]}, Status: {row[2]}")
except sqlite3.OperationalError as e:
    print(f"Error reading tasks: {e}")
    # Maybe the table name is different? Let's list tables
    cursor.execute("SELECT name FROM sqlite_master WHERE type='table';")
    tables = cursor.fetchall()
    print(f"Tables: {tables}")

conn.close()
