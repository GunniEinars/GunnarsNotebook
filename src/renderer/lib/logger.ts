/**
 * Simple debug logger for the application
 * Provides structured logging with optional levels and context
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

interface LogEntry {
    level: LogLevel;
    message: string;
    context?: Record<string, unknown>;
    timestamp: number;
}

// In-memory log buffer for debugging (can be viewed in DebugPanel)
let logBuffer: LogEntry[] = [];
const MAX_BUFFER_SIZE = 500;

// Log level threshold - set to 'debug' for all logs, 'info' for production, etc.
let currentLevel: LogLevel = 'debug';

const LOG_LEVELS: Record<LogLevel, number> = {
    debug: 0,
    info: 1,
    warn: 2,
    error: 3,
};

function shouldLog(level: LogLevel): boolean {
    return LOG_LEVELS[level] >= LOG_LEVELS[currentLevel];
}

function formatMessage(message: string, context?: Record<string, unknown>): string {
    if (context && Object.keys(context).length > 0) {
        const contextStr = Object.entries(context)
            .map(([key, value]) => `${key}=${typeof value === 'object' ? JSON.stringify(value) : value}`)
            .join(' ');
        return `${message} ${contextStr}`;
    }
    return message;
}

function addToBuffer(entry: LogEntry): void {
    logBuffer.push(entry);
    if (logBuffer.length > MAX_BUFFER_SIZE) {
        logBuffer = logBuffer.slice(-MAX_BUFFER_SIZE);
    }
}

export const logger = {
    setLevel(level: LogLevel): void {
        currentLevel = level;
    },

    getLevel(): LogLevel {
        return currentLevel;
    },

    debug(message: string, context?: Record<string, unknown>): void {
        if (!shouldLog('debug')) return;
        const entry: LogEntry = {
            level: 'debug',
            message,
            context,
            timestamp: Date.now(),
        };
        addToBuffer(entry);
        console.debug(`[DEBUG] ${formatMessage(message, context)}`);
    },

    info(message: string, context?: Record<string, unknown>): void {
        if (!shouldLog('info')) return;
        const entry: LogEntry = {
            level: 'info',
            message,
            context,
            timestamp: Date.now(),
        };
        addToBuffer(entry);
        console.info(`[INFO] ${formatMessage(message, context)}`);
    },

    warn(message: string, context?: Record<string, unknown>): void {
        if (!shouldLog('warn')) return;
        const entry: LogEntry = {
            level: 'warn',
            message,
            context,
            timestamp: Date.now(),
        };
        addToBuffer(entry);
        console.warn(`[WARN] ${formatMessage(message, context)}`);
    },

    error(message: string, error?: Error, context?: Record<string, unknown>): void {
        if (!shouldLog('error')) return;
        const errorContext = error
            ? { ...context, error: error.message, stack: error.stack }
            : context;
        const entry: LogEntry = {
            level: 'error',
            message,
            context: errorContext,
            timestamp: Date.now(),
        };
        addToBuffer(entry);
        console.error(`[ERROR] ${formatMessage(message, errorContext)}`);
    },

    // Get buffered logs for debugging UI
    getBuffer(): LogEntry[] {
        return [...logBuffer];
    },

    // Clear the buffer
    clearBuffer(): void {
        logBuffer = [];
    },

    // Export logs for debugging
    exportLogs(): string {
        return logBuffer
            .map((entry) => {
                const time = new Date(entry.timestamp).toISOString();
                return `${time} [${entry.level.toUpperCase()}] ${entry.message}`;
            })
            .join('\n');
    },
};

export default logger;



