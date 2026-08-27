/**
 * Export Service (Phase 1.3)
 * 
 * Provides export functionality for:
 * - PDF reports
 * - Excel spreadsheets
 * - Google Sheets integration
 * - CSV data export
 */

import type { Project, Task, Note, TimeSummary } from '../../shared/types';
import { tauriAdapter } from './tauriAdapter';
import { formatDate, formatTime } from './dateFormat';
import { isCompletedTask } from './taskStatus';
import { formatCurrency } from './currencyFormat';

/** Escape HTML special characters to prevent XSS in generated documents */
function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Helper to invoke Tauri commands
async function invoke<T>(channel: string, data?: unknown): Promise<T> {
    return tauriAdapter.invoke<T>(channel, data);
}

// ============================================================================
// PDF Export
// ============================================================================

/**
 * Generate a PDF report for a project
 * Uses browser's print functionality for PDF generation
 */
export async function exportProjectToPDF(
    project: Project,
    tasks: Task[],
    notes: Note[],
    timeSummary?: TimeSummary
): Promise<void> {
    const html = generateProjectReportHTML(project, tasks, notes, timeSummary);

    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'position:fixed;top:-9999px;left:-9999px;width:297mm;height:210mm;opacity:0;border:0;pointer-events:none;z-index:-1';
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
    if (!doc) { document.body.removeChild(iframe); throw new Error('Could not open print frame.'); }
    doc.open(); doc.write(html); doc.close();
    setTimeout(() => {
        try { iframe.contentWindow?.print(); } catch { /* ignore */ }
        setTimeout(() => { try { document.body.removeChild(iframe); } catch { /* ignore */ } }, 3000);
    }, 400);
}

function generateProjectReportHTML(
    project: Project,
    tasks: Task[],
    notes: Note[],
    timeSummary?: TimeSummary
): string {
    const completedTasks = tasks.filter(t => isCompletedTask(t));
    const inProgressTasks = tasks.filter(t => t.status === 'in-progress');
    const todoTasks = tasks.filter(t => t.status === 'todo');

    return `
<!DOCTYPE html>
<html>
<head>
  <title>${escapeHtml(project.name)} - Project Report</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { 
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      line-height: 1.6;
      color: #1a1a1a;
      padding: 40px;
      max-width: 210mm;
      margin: 0 auto;
    }
    .header { 
      border-bottom: 3px solid #3b82f6;
      padding-bottom: 20px;
      margin-bottom: 30px;
    }
    .header h1 { font-size: 28px; color: #1a1a1a; margin-bottom: 8px; }
    .header .meta { color: #666; font-size: 14px; }
    .header .status { 
      display: inline-block;
      padding: 4px 12px;
      border-radius: 4px;
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
    }
    .status-active { background: #dcfce7; color: #166534; }
    .status-planning { background: #fef3c7; color: #92400e; }
    .status-completed { background: #dbeafe; color: #1e40af; }
    .status-on-hold { background: #f3f4f6; color: #4b5563; }
    
    .section { margin-bottom: 30px; }
    .section h2 { 
      font-size: 18px;
      color: #374151;
      border-bottom: 1px solid #e5e7eb;
      padding-bottom: 8px;
      margin-bottom: 16px;
    }
    
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 16px;
      margin-bottom: 20px;
    }
    .stat-card {
      background: #f9fafb;
      padding: 16px;
      border-radius: 8px;
      text-align: center;
    }
    .stat-value { font-size: 24px; font-weight: 700; color: #1f2937; }
    .stat-label { font-size: 12px; color: #6b7280; margin-top: 4px; }
    
    table { 
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 16px;
    }
    th, td { 
      padding: 12px;
      text-align: left;
      border-bottom: 1px solid #e5e7eb;
    }
    th { 
      background: #f9fafb;
      font-weight: 600;
      font-size: 12px;
      text-transform: uppercase;
      color: #6b7280;
    }
    td { font-size: 14px; }
    
    .priority-high { color: #dc2626; }
    .priority-medium { color: #f59e0b; }
    .priority-low { color: #10b981; }
    
    .note-card {
      background: #f9fafb;
      padding: 16px;
      border-radius: 8px;
      margin-bottom: 12px;
    }
    .note-title { font-weight: 600; margin-bottom: 8px; }
    .note-content { color: #4b5563; font-size: 14px; }
    
    .time-summary {
      background: #eff6ff;
      padding: 20px;
      border-radius: 8px;
    }
    .time-row {
      display: flex;
      justify-content: space-between;
      padding: 8px 0;
      border-bottom: 1px solid #dbeafe;
    }
    .time-row:last-child { border-bottom: none; }
    
    .footer {
      margin-top: 40px;
      padding-top: 20px;
      border-top: 1px solid #e5e7eb;
      text-align: center;
      color: #9ca3af;
      font-size: 12px;
    }
    
    @media print {
      body { padding: 20mm; }
      .section { page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>${escapeHtml(project.name)}</h1>
    <div class="meta">
      <span class="status status-${escapeHtml(project.status)}">${escapeHtml(project.status)}</span>
      &nbsp;|&nbsp; ${escapeHtml(project.type)}
      ${project.startDate ? `&nbsp;|&nbsp; Started: ${formatDate(project.startDate)}` : ''}
      ${project.budget ? `&nbsp;|&nbsp; Budget: ${formatCurrency(project.budget)}` : ''}
    </div>
    ${project.description ? `<p style="margin-top: 12px; color: #4b5563;">${escapeHtml(project.description)}</p>` : ''}
  </div>
  
  <div class="section">
    <h2>Project Statistics</h2>
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-value">${tasks.length}</div>
        <div class="stat-label">Total Tasks</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${completedTasks.length}</div>
        <div class="stat-label">Completed</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${inProgressTasks.length}</div>
        <div class="stat-label">In Progress</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${todoTasks.length}</div>
        <div class="stat-label">To Do</div>
      </div>
    </div>
  </div>
  
  ${tasks.length > 0 ? `
  <div class="section">
    <h2>Tasks</h2>
    <table>
      <thead>
        <tr>
          <th>Task</th>
          <th>Status</th>
          <th>Priority</th>
          <th>Assignee</th>
          <th>Due Date</th>
        </tr>
      </thead>
      <tbody>
        ${tasks.map(task => `
          <tr>
            <td>${escapeHtml(task.title)}</td>
            <td>${escapeHtml(task.status)}</td>
            <td class="priority-${escapeHtml(task.priority)}">${escapeHtml(task.priority)}</td>
            <td>${escapeHtml(task.assignee || '-')}</td>
            <td>${task.dueDate ? formatDate(task.dueDate) : '-'}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  </div>
  ` : ''}
  
  ${timeSummary ? `
  <div class="section">
    <h2>Time Tracking Summary</h2>
    <div class="time-summary">
      <div class="time-row">
        <span>Total Time</span>
        <strong>${Math.floor(timeSummary.totalMinutes / 60)}h ${timeSummary.totalMinutes % 60}m</strong>
      </div>
      <div class="time-row">
        <span>Billable Time</span>
        <span>${Math.floor(timeSummary.billableMinutes / 60)}h ${timeSummary.billableMinutes % 60}m</span>
      </div>
      <div class="time-row">
        <span>Total Cost</span>
        <strong>$${timeSummary.totalCost.toFixed(2)}</strong>
      </div>
    </div>
  </div>
  ` : ''}
  
  ${notes.length > 0 ? `
  <div class="section">
    <h2>Notes</h2>
    ${notes.slice(0, 5).map(note => `
      <div class="note-card">
        <div class="note-title">${escapeHtml(note.title)}</div>
        <div class="note-content">${escapeHtml(note.plainText.substring(0, 200))}${note.plainText.length > 200 ? '...' : ''}</div>
      </div>
    `).join('')}
  </div>
  ` : ''}
  
  <div class="footer">
    Generated by Gunnars Notebook on ${formatDate(Date.now())} at ${formatTime(new Date())}
  </div>
</body>
</html>
  `;
}

// ============================================================================
// Excel/CSV Export
// ============================================================================

/**
 * Export tasks to CSV format
 */
export function exportTasksToCSV(tasks: Task[], _projectName: string): string {
    const headers = [
        'ID',
        'Title',
        'Description',
        'Status',
        'Priority',
        'Assignee',
        'Estimated Hours',
        'Actual Hours',
        'Due Date',
        'Start Date',
        'Tags',
        'Created At',
    ];

    const rows = tasks.map(task => [
        task.id,
        `"${task.title.replace(/"/g, '""')}"`,
        `"${task.description.replace(/"/g, '""')}"`,
        task.status,
        task.priority,
        task.assignee || '',
        task.estimatedHours?.toString() || '',
        task.actualHours?.toString() || '',
        task.dueDate ? new Date(task.dueDate).toISOString() : '',
        task.startDate ? new Date(task.startDate).toISOString() : '',
        task.tags.join('; '),
        new Date(task.createdAt).toISOString(),
    ]);

    return [
        headers.join(','),
        ...rows.map(row => row.join(',')),
    ].join('\n');
}

/**
 * Export time entries to CSV
 */
export function exportTimeEntriesToCSV(entries: TimeSummary['entries']): string {
    const headers = [
        'Date',
        'User',
        'Description',
        'Duration (minutes)',
        'Billable',
        'Hourly Rate',
        'Cost',
    ];

    const rows = entries.map(entry => [
        new Date(entry.startTime).toISOString().split('T')[0],
        `"${entry.userName}"`,
        `"${entry.description.replace(/"/g, '""')}"`,
        entry.durationMinutes.toString(),
        entry.billable ? 'Yes' : 'No',
        entry.hourlyRate?.toString() || '',
        entry.cost.toFixed(2),
    ]);

    return [
        headers.join(','),
        ...rows.map(row => row.join(',')),
    ].join('\n');
}

/**
 * Download a file in the browser
 */
export function downloadFile(content: string, filename: string, mimeType: string): void {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

/**
 * Export project data to JSON backup
 */
export async function exportProjectBackup(_projectId: string): Promise<void> {
    try {
        const result = await invoke<{ success: boolean; path?: string; reason?: string }>(
            'export:backup',
            {}
        );

        if (result.success) {
            console.log('Backup saved to:', result.path);
        } else if (result.reason !== 'cancelled') {
            throw new Error(`Backup failed: ${result.reason}`);
        }
    } catch (error) {
        console.error('Export backup failed:', error);
        throw error;
    }
}

// ============================================================================
// Google Sheets Export
// ============================================================================

interface GoogleSheetsConfig {
    apiKey?: string;
    clientId?: string;
}

/**
 * Export data to Google Sheets
 * Note: This requires OAuth2 setup with Google API
 */
export async function exportToGoogleSheets(
    tasks: Task[],
    spreadsheetTitle: string,
    _config: GoogleSheetsConfig
): Promise<string | null> {
    // This is a placeholder for Google Sheets integration
    // Full implementation would require:
    // 1. Google API client library
    // 2. OAuth2 authentication
    // 3. Sheets API calls

    console.warn('Google Sheets export requires OAuth2 setup. Falling back to CSV download.');

    // Fallback: Download as CSV
    const csv = exportTasksToCSV(tasks, spreadsheetTitle);
    downloadFile(csv, `${spreadsheetTitle}-tasks.csv`, 'text/csv');

    return null;
}

// ============================================================================
// Export Dialog Component Helper
// ============================================================================

export type ExportFormat = 'pdf' | 'csv' | 'excel' | 'json' | 'google-sheets';

export interface ExportOptions {
    format: ExportFormat;
    includeTasks: boolean;
    includeNotes: boolean;
    includeTimeEntries: boolean;
    dateRange?: {
        start: Date;
        end: Date;
    };
}

/**
 * Main export function that handles all formats
 */
export async function exportProjectData(
    project: Project,
    tasks: Task[],
    notes: Note[],
    timeSummary: TimeSummary | undefined,
    options: ExportOptions
): Promise<void> {
    const timestamp = new Date().toISOString().split('T')[0];
    const baseFilename = `${project.name.replace(/[^a-z0-9]/gi, '-')}-${timestamp}`;

    switch (options.format) {
        case 'pdf':
            await exportProjectToPDF(project, tasks, notes, timeSummary);
            break;

        case 'csv':
            if (options.includeTasks) {
                const tasksCsv = exportTasksToCSV(tasks, project.name);
                downloadFile(tasksCsv, `${baseFilename}-tasks.csv`, 'text/csv');
            }
            if (options.includeTimeEntries && timeSummary) {
                const timeCsv = exportTimeEntriesToCSV(timeSummary.entries);
                downloadFile(timeCsv, `${baseFilename}-time.csv`, 'text/csv');
            }
            break;

        case 'json': {
            const jsonData = {
                project,
                tasks: options.includeTasks ? tasks : undefined,
                notes: options.includeNotes ? notes : undefined,
                timeSummary: options.includeTimeEntries ? timeSummary : undefined,
                exportedAt: new Date().toISOString(),
            };
            downloadFile(
                JSON.stringify(jsonData, null, 2),
                `${baseFilename}.json`,
                'application/json'
            );
            break;
        }

        case 'google-sheets':
            await exportToGoogleSheets(tasks, project.name, {});
            break;

        default:
            throw new Error(`Unsupported export format: ${options.format}`);
    }
}



