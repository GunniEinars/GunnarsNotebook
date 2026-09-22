/**
 * The last-resort UI for an error that reached `window` with nothing attached to
 * React — a boot failure, or a tree React has already unmounted.
 *
 * Two rules, both learned from this app's own behaviour:
 *
 *  1. DO NOT DESTROY A WORKING APPLICATION. `main.tsx` used to replace `#root`
 *     with a dead page for ANY unhandled error, including one thrown from a click
 *     handler — an error React survives completely. The PM lost a working app and
 *     had to restart. The handler now only renders this screen when the root is
 *     genuinely empty (nothing mounted), which is the case that actually needs it.
 *  2. RECOVERY IS PART OF THE UI. The previous dead page had no way forward at all.
 *     This one offers a reload and keeps the diagnostics in the console/logs.
 *
 * §12 of the polish brief: never show raw secrets, provider keys or database
 * paths. The message is redacted before display; the FULL error still goes to the
 * console, which is where diagnostics belong.
 */

/**
 * Redact the things a user-facing error line must never contain: absolute paths
 * (they leak the install location and the account name), bearer tokens, and the
 * key shapes this app stores.
 */
export function sanitizeErrorForDisplay(message: string): string {
  let out = String(message ?? '');
  // Absolute Windows / POSIX paths.
  out = out.replace(/[A-Za-z]:\\[^\s"')]+/g, '<path>');
  out = out.replace(/\/(?:Users|home|var|tmp|opt)\/[^\s"')]+/g, '<path>');
  // Auth headers and known provider key shapes.
  out = out.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer <redacted>');
  out = out.replace(/\b(?:sk|pk|rk)-[A-Za-z0-9._-]{8,}/g, '<redacted-key>');
  out = out.replace(/\bAIza[A-Za-z0-9._-]{10,}/g, '<redacted-key>');
  out = out.replace(/\b\d{6,}:[A-Za-z0-9_-]{20,}\b/g, '<redacted-token>');
  // Any remaining long opaque token.
  out = out.replace(/\b[A-Za-z0-9_-]{40,}\b/g, '<redacted-token>');
  return out.trim().slice(0, 240);
}

export interface FatalErrorDetails {
  message?: string;
  error?: unknown;
}

/**
 * Replace the root with a recovery screen. Only for the case where React has
 * nothing on screen — never call this over a live tree.
 *
 * The screen is built from DOM nodes, not an HTML string. The message came out
 * of an exception, and a string sink here means every future edit to this
 * template has to remember to escape; a text node cannot inject markup at all.
 */
export function renderFatalErrorScreen(details: FatalErrorDetails): void {
  const root = document.getElementById('root');
  if (!root) return;

  const raw = details.error instanceof Error ? details.error.message : details.message;
  const shown = sanitizeErrorForDisplay(raw || 'The application stopped unexpectedly.');

  const page = document.createElement('div');
  page.style.cssText =
    "min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0f14;color:#e6edf3;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;padding:32px";
  const card = document.createElement('div');
  card.style.cssText =
    'max-width:560px;width:100%;background:#131a22;border:1px solid #263341;border-radius:12px;padding:28px';

  const heading = document.createElement('h1');
  heading.style.cssText = 'margin:0 0 12px;font-size:20px;font-weight:600';
  heading.textContent = 'Gunnar\u2019s Notebook could not keep running';

  const reassurance = document.createElement('p');
  reassurance.style.cssText = 'margin:0 0 16px;color:#9fb0c0;font-size:14px;line-height:1.5';
  reassurance.textContent =
    'Your work is saved \u2014 nothing was lost. Reloading reopens the application with the data as it was written.';

  const detail = document.createElement('pre');
  detail.style.cssText =
    'margin:0 0 20px;padding:12px;background:#0b0f14;border:1px solid #263341;border-radius:8px;font-size:12px;color:#c7d3e0;white-space:pre-wrap;word-break:break-word';
  detail.textContent = shown;

  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:12px';
  const reload = document.createElement('button');
  reload.id = 'gn-fatal-reload';
  reload.style.cssText =
    'padding:10px 16px;border-radius:8px;border:0;background:#2f81f7;color:#fff;font-size:14px;font-weight:600;cursor:pointer';
  reload.textContent = 'Reload application';
  reload.addEventListener('click', () => window.location.reload());
  actions.appendChild(reload);

  card.append(heading, reassurance, detail, actions);
  page.appendChild(card);
  root.replaceChildren(page);
}
