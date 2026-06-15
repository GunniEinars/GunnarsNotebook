const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const dbPath = path.join(process.env.APPDATA || '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const db = new sqlite3.Database(dbPath);

db.get("SELECT llama_server_binary, gguf_model_folder, ai_provider FROM settings WHERE id = 1", (err, row) => {
  if (err) {
    console.error(err.message);
  } else {
    console.log(JSON.stringify(row, null, 2));
  }
  db.close();
});
