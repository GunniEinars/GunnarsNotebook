
import fs from 'fs';
import path from 'path';
import initSqlJs from './node_modules/sql.js/dist/sql-wasm.js';

async function update() {
  try {
    const dbPath = 'C:\\Users\\goe\\AppData\\Roaming\\Electron\\database\\verkis.db';
    if (!fs.existsSync(dbPath)) {
      console.error('Database file not found at:', dbPath);
      process.exit(1);
    }

    const SQL = await initSqlJs();
    const buffer = fs.readFileSync(dbPath);
    const db = new SQL.Database(buffer);
    
    const binaryPath = 'C:\\Users\\goe\\Llama.cpp\\llama-server.exe';
    const modelsFolder = 'C:\\Users\\goe\\Llama.cpp\\models';
    
    db.run('UPDATE settings SET llama_server_binary = ?, gguf_model_folder = ?, ai_provider = ? WHERE id = 1', [binaryPath, modelsFolder, 'llamacpp']);
    
    const data = db.export();
    fs.writeFileSync(dbPath, Buffer.from(data));
    
    console.log('--- UPDATE SUCCESS ---');
    console.log('Binary path set to:', binaryPath);
    console.log('Models folder set to:', modelsFolder);
    process.exit(0);
  } catch (error) {
    console.error('Error updating settings:', error);
    process.exit(1);
  }
}

update();
