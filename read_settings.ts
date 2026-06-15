import { initDatabase, getDatabase, query } from './src/main/database/index';
import path from 'path';
import { app } from 'electron';

// Mock app for path
const mockApp = {
  getPath: (name: string) => {
    if (name === 'userData') return path.join(process.env.APPDATA || '', 'com.gunnar.notebook');
    return '';
  }
};

async function check() {
  try {
    // We need to manually initialize because we are not in Electron
    const userDataPath = path.join(process.env.APPDATA || '', 'com.gunnar.notebook');
    const dbPath = path.join(userDataPath, 'database', 'gunnars.db');
    console.log('Checking DB at:', dbPath);
    
    // Since we are not in Electron, we might have trouble with the 'app' module
    // Let's just try to read the settings if possible
  } catch (e) {
    console.error(e);
  }
}

check();
