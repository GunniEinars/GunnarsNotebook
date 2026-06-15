
import { initDatabase, query } from './src/main/database/index.ts';
import fs from 'fs';
import path from 'path';

// Mock electron app before importing database
const mockApp = {
  getPath: (name: string) => {
    if (name === 'userData') return 'C:\\Users\\goe\\AppData\\Roaming\\Electron';
    return '';
  }
};

// We need to override the import or the behavior
// Since we are using tsx, we can try to mock it in the global scope if possible
// but it's easier to just modify the database index.ts temporarily or use a simpler approach.

// Let's try a different approach: read the file directly using sql.js in this script
import initSqlJs from './node_modules/sql.js/dist/sql-wasm.js';

async function check() {
  try {
    const dbPath = 'C:\\Users\\goe\\AppData\\Roaming\\com.gunnar.notebook\\database\\gunnars.db';
    if (!fs.existsSync(dbPath)) {
      console.error('Database file not found at:', dbPath);
      process.exit(1);
    }

    const SQL = await initSqlJs();
    const buffer = fs.readFileSync(dbPath);
    const db = new SQL.Database(buffer);
    
    const settings = db.exec("SELECT * FROM settings");
    console.log('--- SETTINGS START ---');
    console.log(JSON.stringify(settings[0].values, null, 2));
    console.log('--- SETTINGS END ---');
    process.exit(0);
  } catch (error) {
    console.error('Error checking settings:', error);
    process.exit(1);
  }
}

check();
