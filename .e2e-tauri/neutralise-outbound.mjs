/**
 * Make a COPY of the real database safe to boot under a harness.
 *
 * The live database carries the user's Telegram bot token, chat id and
 * allowlist. A test instance booted on an untouched copy polls the REAL bot —
 * consuming messages meant for the user's own app — and can push Atlas alerts
 * to the user's phone whenever it resolves the user as away. Every harness that
 * boots a copy of the real database calls this first; it throws rather than
 * letting a run continue with outbound messaging live, because a test must
 * never reach a real person.
 *
 * Only the COPY at `dbPath` is written. Never pass the live database path.
 */
import { DatabaseSync } from 'node:sqlite';

export function neutraliseOutbound(dbPath, log = console.log) {
  if (/[\\/]com\.gunnar\.notebook[\\/]database[\\/]gunnars\.db$/i.test(dbPath)) {
    throw new Error(`refusing to modify the LIVE database: ${dbPath}`);
  }
  const db = new DatabaseSync(dbPath);
  try {
    const row = db.prepare("SELECT value FROM user_preferences WHERE key = 'main'").get();
    if (!row) return 0;
    const prefs = JSON.parse(row.value);
    const removed = Object.keys(prefs).filter((k) => /telegram/i.test(k));
    for (const k of removed) delete prefs[k];
    db.prepare("UPDATE user_preferences SET value = ? WHERE key = 'main'").run(JSON.stringify(prefs));
    log(`outbound messaging neutralised in the COPY (${removed.length} Telegram key(s) removed)`);
    return removed.length;
  } finally {
    db.close();
  }
}
