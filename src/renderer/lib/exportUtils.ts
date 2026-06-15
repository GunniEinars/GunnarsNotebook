/**
 * Shared export utilities for print reports and CSV downloads.
 * Uses iframe-based printing (works in Tauri WebView) and proper CSV encoding.
 */

/**
 * Print an HTML report using a hidden iframe — works reliably in Tauri WebView2
 * where window.open() returns null and silently fails.
 */
export function printHtmlReport(html: string): boolean {
  try {
    const iframe = document.createElement('iframe');
    iframe.style.cssText =
      'position:fixed;top:-9999px;left:-9999px;width:297mm;height:210mm;' +
      'opacity:0;border:0;pointer-events:none;z-index:-1';
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      return false;
    }

    doc.open();
    doc.write(html);
    doc.close();

    setTimeout(() => {
      try { iframe.contentWindow?.print(); } catch { /* ignore */ }
      setTimeout(() => {
        try { document.body.removeChild(iframe); } catch { /* ignore */ }
      }, 3000);
    }, 400);

    return true;
  } catch {
    return false;
  }
}

/**
 * Download rows as a UTF-8 BOM CSV file.
 * - Uses \r\n line endings (Excel on Windows)
 * - Strips embedded newlines from cell values to prevent row splitting
 * - Wraps all cells in quotes and escapes internal quotes
 */
export function downloadCSV(
  headers: string[],
  rows: (string | number | null | undefined)[][],
  filename: string,
): boolean {
  try {
    const esc = (v: string | number | null | undefined): string => {
      const s = String(v ?? '').replace(/\r?\n/g, ' ').replace(/\t/g, ' ').trim();
      return `"${s.replace(/"/g, '""')}"`;
    };

    const lines = [
      headers.map(esc).join(','),
      ...rows.map(r => r.map(esc).join(',')),
    ].join('\r\n');

    const BOM = '﻿';
    const blob = new Blob([BOM + lines], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}
