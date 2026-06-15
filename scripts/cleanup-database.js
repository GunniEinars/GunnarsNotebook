#!/usr/bin/env node

/**
 * Database Cleanup Script
 *
 * Cleans and migrates Gunnars Notebook databases for both development and production.
 * Handles schema updates for new features like cost_estimates, AI performance tracking, etc.
 *
 * Usage:
 *   node scripts/cleanup-database.js [dev|prod]
 *   Default: dev
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const MODE = process.argv[2] || 'dev';
const isProduction = MODE === 'prod';

console.log(`🔧 Database Cleanup Script - ${MODE.toUpperCase()} Mode`);
console.log('================================================\n');

// Database paths
const DEV_DB_PATH = path.join(__dirname, '..', 'src-tauri', 'target', 'debug', 'gunnars_notebook.db');
const PROD_DB_PATH = path.join(__dirname, '..', 'src-tauri', 'target', 'release', 'gunnars_notebook.db');

const dbPath = isProduction ? PROD_DB_PATH : DEV_DB_PATH;

// Ensure database directory exists
const dbDir = path.dirname(dbPath);
if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
    console.log(`📁 Created database directory: ${dbDir}`);
}

// Check if database exists
const dbExists = fs.existsSync(dbPath);
console.log(`${dbExists ? '✅' : '❌'} Database ${dbExists ? 'exists' : 'not found'}: ${dbPath}`);

if (!dbExists) {
    console.log('\n⚠️  Database does not exist. Will be created on first run.');
    console.log('💡 Run the application first to initialize the database, then re-run this script.');
    process.exit(0);
}

// Backup existing database
const backupPath = `${dbPath}.backup.${Date.now()}`;
try {
    fs.copyFileSync(dbPath, backupPath);
    console.log(`💾 Backup created: ${backupPath}`);
} catch (error) {
    console.error('❌ Failed to create backup:', error.message);
    process.exit(1);
}

// Migration SQL for new tables
const migrations = [
    // Cost estimates table (from previous implementation)
    `CREATE TABLE IF NOT EXISTS cost_estimates (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        name TEXT NOT NULL,
        description TEXT,
        total_cost REAL DEFAULT 0,
        currency TEXT DEFAULT 'ISK',
        status TEXT DEFAULT 'draft',
        version INTEGER DEFAULT 1,
        parent_version_id TEXT,
        created_by TEXT,
        created_at INTEGER,
        updated_at INTEGER,
        metadata TEXT
    )`,

    // AI Model Performance tracking
    `CREATE TABLE IF NOT EXISTS ai_model_performance (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        model_name TEXT NOT NULL,
        provider TEXT NOT NULL,
        response_time_ms INTEGER,
        token_count INTEGER,
        error_count INTEGER DEFAULT 0,
        cost_cents INTEGER DEFAULT 0,
        timestamp INTEGER NOT NULL,
        success BOOLEAN NOT NULL,
        error_message TEXT
    )`,

    // Available models registry
    `CREATE TABLE IF NOT EXISTS available_models (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        model_name TEXT UNIQUE NOT NULL,
        provider TEXT NOT NULL,
        is_cloud BOOLEAN DEFAULT FALSE,
        last_checked INTEGER,
        status TEXT DEFAULT 'unknown',
        context_length INTEGER,
        description TEXT
    )`,

    // Model health status cache
    `CREATE TABLE IF NOT EXISTS model_health_cache (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        model_name TEXT NOT NULL,
        provider TEXT NOT NULL,
        last_health_check INTEGER,
        is_healthy BOOLEAN,
        avg_response_time_ms INTEGER,
        error_rate REAL DEFAULT 0,
        last_error TEXT,
        UNIQUE(model_name, provider)
    )`,

    // Performance indexes
    `CREATE INDEX IF NOT EXISTS idx_ai_performance_model_provider ON ai_model_performance(model_name, provider)`,
    `CREATE INDEX IF NOT EXISTS idx_ai_performance_timestamp ON ai_model_performance(timestamp)`,
    `CREATE INDEX IF NOT EXISTS idx_available_models_provider ON available_models(provider)`,
    `CREATE INDEX IF NOT EXISTS idx_cost_estimates_project ON cost_estimates(project_id)`,
    `CREATE INDEX IF NOT EXISTS idx_cost_estimates_version ON cost_estimates(version)`
];

// Execute migrations using sqlite3 command line
console.log('\n🔄 Running database migrations...');

try {
    for (let i = 0; i < migrations.length; i++) {
        const migration = migrations[i];
        console.log(`  ${i + 1}/${migrations.length}: ${migration.split('\n')[0].substring(0, 50)}...`);

        // Use sqlite3 command line tool
        execSync(`sqlite3 "${dbPath}" "${migration}"`, { stdio: 'pipe' });
    }

    console.log('✅ All migrations completed successfully');

} catch (error) {
    console.error('❌ Migration failed:', error.message);
    console.log('\n🔄 Attempting to restore backup...');

    try {
        fs.copyFileSync(backupPath, dbPath);
        console.log('✅ Backup restored successfully');
    } catch (restoreError) {
        console.error('❌ Failed to restore backup:', restoreError.message);
    }

    process.exit(1);
}

// Verify migrations by checking tables exist
console.log('\n🔍 Verifying database schema...');

const verificationQueries = [
    "SELECT name FROM sqlite_master WHERE type='table' AND name='cost_estimates'",
    "SELECT name FROM sqlite_master WHERE type='table' AND name='ai_model_performance'",
    "SELECT name FROM sqlite_master WHERE type='table' AND name='available_models'",
    "SELECT name FROM sqlite_master WHERE type='table' AND name='model_health_cache'"
];

try {
    for (const query of verificationQueries) {
        const result = execSync(`sqlite3 "${dbPath}" "${query}"`, { encoding: 'utf8' }).trim();
        const tableName = query.match(/name='([^']+)'/)?.[1];
        console.log(`${result ? '✅' : '❌'} Table ${tableName}: ${result ? 'exists' : 'missing'}`);
    }
} catch (error) {
    console.warn('⚠️  Could not verify all tables:', error.message);
}

// Clean up old backups (keep last 5)
console.log('\n🧹 Cleaning up old backups...');

try {
    const backupFiles = fs.readdirSync(dbDir)
        .filter(file => file.startsWith(path.basename(dbPath) + '.backup.'))
        .map(file => path.join(dbDir, file))
        .sort()
        .reverse();

    if (backupFiles.length > 5) {
        const toDelete = backupFiles.slice(5);
        for (const file of toDelete) {
            fs.unlinkSync(file);
            console.log(`🗑️  Deleted old backup: ${path.basename(file)}`);
        }
    }
} catch (error) {
    console.warn('⚠️  Could not clean up old backups:', error.message);
}

console.log('\n🎉 Database cleanup completed successfully!');
console.log(`📊 Database location: ${dbPath}`);
console.log(`💾 Backup available: ${backupPath}`);
console.log('\n💡 Next steps:');
console.log('  1. Restart the application to pick up schema changes');
console.log('  2. Test AI model switching and performance monitoring');
console.log('  3. Verify cost estimate features work correctly');