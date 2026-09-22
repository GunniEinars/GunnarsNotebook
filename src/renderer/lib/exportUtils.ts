/**
 * Shared export utilities for print reports and CSV downloads.
 * Uses iframe-based printing (works in Tauri WebView) and proper CSV encoding.
 */

/**
 * Scan the HTML for anything that would EXECUTE, and refuse to print it.
 *
 * This is the last line of defence, not the first: every builder is expected to
 * escape its values (see `esc` below). But a print report is assembled from
 * register rows, ingested email text and MODEL OUTPUT, it is written into a
 * same-origin iframe, and the app runs with `window.__TAURI__` exposed — so one
 * unescaped field in one builder would be script execution with full IPC
 * reachability. Failing to print (with a message) is the correct outcome for a
 * document that carries a script; silently rendering it is not.
 */
const EXECUTABLE_MARKUP = [
  /<\s*script\b/i,
  /<\s*iframe\b/i,
  /<\s*object\b/i,
  /<\s*embed\b/i,
  /\son[a-z]+\s*=/i, // onerror=, onload=, onclick= …
  /javascript\s*:/i,
  /<\s*meta[^>]+http-equiv\s*=\s*["']?refresh/i,
];

export function containsExecutableMarkup(html: string): boolean {
  return EXECUTABLE_MARKUP.some((re) => re.test(html));
}

/**
 * Print an HTML report using a hidden iframe — works reliably in Tauri WebView2
 * where window.open() returns null and silently fails.
 *
 * The iframe is SANDBOXED without `allow-scripts`: even if something executable
 * reaches this string, the webview will not run it, and a `javascript:` URL
 * cannot fire. `allow-same-origin` is kept so the document is a normal document
 * (print styles, fonts) and `allow-modals` is required for `window.print()` —
 * neither permits script execution.
 */
export function printHtmlReport(html: string): boolean {
  try {
    if (containsExecutableMarkup(html)) {
      // Loud, and before anything is written to a live document.
      console.error('[Export] Refused to print a report containing executable markup');
      return false;
    }

    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-same-origin allow-modals');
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
 * Escape a value for interpolation into generated HTML.
 *
 * The print builders put register fields, email text and model prose into
 * hand-written HTML strings. `handoverService` has always done this; the
 * register builders did not, which is how a subject line from Outlook became a
 * `<script>` in a same-origin print document. Use it for EVERY value, not just
 * the ones that "look" user-supplied.
 */
export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Download rows as a UTF-8 BOM CSV file.
 * - Uses \r\n line endings (Excel on Windows)
 * - Strips embedded newlines from cell values to prevent row splitting
 * - Wraps all cells in quotes and escapes internal quotes
 * - Neutralises spreadsheet FORMULA injection: a cell beginning `=`, `+`, `-`
 *   or `@` is prefixed with a single quote, because exported project names,
 *   email subjects and model summaries can start with those characters and
 *   Excel would otherwise evaluate them on open.
 */
export function downloadCSV(
  headers: string[],
  rows: (string | number | null | undefined)[][],
  filename: string,
): boolean {
  try {
    const esc = (v: string | number | null | undefined): string => {
      let s = String(v ?? '').replace(/\r?\n/g, ' ').replace(/\t/g, ' ').trim();
      if (/^[=+\-@]/.test(s)) s = `'${s}`;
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
