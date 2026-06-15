/**
 * TokenJuice — Context compression utility.
 * Reduces token usage before sending context to LLMs by:
 *   - Hiding completed tasks (replaced with a count)
 *   - Truncating long descriptions
 *   - Shortening file paths to last 2 segments
 *   - Deduplicating repeated project name mentions
 *   - Stripping base64 blobs that slip through other filters
 */

export interface CompressionResult {
  compressed: string;
  beforeChars: number;
  afterChars: number;
  savingsPct: number;
}

/**
 * Shorten an absolute file path to its last 2 segments.
 * C:\Projects\Foo\bar.pdf → Foo/bar.pdf
 */
export function shortenPath(rawPath: string): string {
  const parts = rawPath.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length <= 2) return parts.join('/');
  return parts.slice(-2).join('/');
}

/**
 * Replace long file-path-like strings in text with shortened versions.
 * Matches Windows absolute paths (C:\...) and POSIX (/home/...)
 */
export function shortenPaths(text: string): string {
  // Windows paths: C:\Users\foo\bar\baz.ext
  text = text.replace(/[A-Za-z]:\\[^\s"'`,;)]+/g, (m) => shortenPath(m));
  // POSIX paths with 3+ segments: /home/user/projects/foo
  text = text.replace(/\/(?:[^\s"'`,;)/]+\/){2,}[^\s"'`,;)]+/g, (m) => shortenPath(m));
  return text;
}

/**
 * Strip base64 data URIs longer than 400 chars (images, blobs that escaped other filters).
 */
export function stripLongBase64(text: string): string {
  return text.replace(/data:[^;]{0,50};base64,[A-Za-z0-9+/=]{400,}/g, '[blob stripped]');
}

/**
 * Deduplicate consecutive identical lines and near-identical project name repetitions.
 */
export function deduplicateContext(text: string): string {
  const lines = text.split('\n');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    const key = line.trim().toLowerCase();
    if (key === '' || !seen.has(key)) {
      out.push(line);
      if (key !== '') seen.add(key);
    }
  }
  return out.join('\n');
}

/**
 * Truncate a description string to maxLen chars, appending ellipsis if trimmed.
 */
export function truncateDescription(desc: string, maxLen: number): string {
  if (desc.length <= maxLen) return desc;
  return desc.slice(0, maxLen).trimEnd() + '…';
}

/**
 * Compress a raw context string built by _getMinimalContext() or getContextSnapshot().
 *
 * Rules applied:
 *  1. Strip long base64 blobs
 *  2. Shorten file paths
 *  3. Compress task lines: hide done tasks, truncate long descriptions
 *  4. Deduplicate repeated lines
 *  5. Collapse multiple blank lines to one
 *
 * @param rawContext   The assembled context string
 * @param maxDescLen   Max chars per task/event description (default 80 for local, 120 for cloud)
 */
export function compressContext(rawContext: string, maxDescLen = 80): CompressionResult {
  const beforeChars = rawContext.length;
  let text = rawContext;

  // 1. Strip base64 blobs
  text = stripLongBase64(text);

  // 2. Shorten file paths
  text = shortenPaths(text);

  // 3. Compress task lines
  text = compressTaskLines(text, maxDescLen);

  // 4. Deduplicate
  text = deduplicateContext(text);

  // 5. Collapse multiple blank lines
  text = text.replace(/\n{3,}/g, '\n\n');

  const afterChars = text.length;
  const savingsPct = beforeChars > 0 ? Math.round(((beforeChars - afterChars) / beforeChars) * 100) : 0;

  if (process.env.NODE_ENV !== 'production') {
    console.log(`[TokenJuice] before=${beforeChars} after=${afterChars} savings=${savingsPct}%`);
  }

  return { compressed: text, beforeChars, afterChars, savingsPct };
}

/**
 * Compress task lines in context text.
 *
 * Patterns matched:
 *  - `"Task name"[done]` or `"Task name"[completed]` → collapsed into a count line
 *  - Task descriptions longer than maxDescLen → truncated
 *
 * Works on the formatted context strings produced by _getMinimalContext and getContextSnapshot.
 */
function compressTaskLines(text: string, maxDescLen: number): string {
  const lines = text.split('\n');
  const result: string[] = [];

  // Track done-task count per project section
  let doneCount = 0;
  let pendingDoneFlush = false;

  const flushDone = () => {
    if (doneCount > 0) {
      result.push(`  (${doneCount} completed task${doneCount > 1 ? 's' : ''} hidden)`);
      doneCount = 0;
    }
    pendingDoneFlush = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Detect project section headers (e.g., "  ProjectName:" or lines ending with ":")
    const isProjectHeader = /^\s{0,2}[A-Za-z].*:\s*$/.test(line) && line.trim().length > 2;
    if (isProjectHeader) {
      flushDone();
      result.push(line);
      continue;
    }

    // Detect task lines with done/completed status
    // Formats: `"Title"[done]`, `"Title"[completed]`, `"Title"(done)`, `"Title" status:done`
    const isDoneLine =
      /\[(done|completed|closed|cancelled|canceled)\]/i.test(line) ||
      /\(done|completed|closed\)/i.test(line) ||
      /status[=:]\s*(done|completed|closed)/i.test(line);

    if (isDoneLine) {
      doneCount++;
      pendingDoneFlush = true;
      continue;
    }

    // If we were accumulating done tasks and hit a non-done task line, flush
    if (pendingDoneFlush && line.trim() !== '') {
      flushDone();
    }

    // Truncate long description-bearing task lines
    // Match quoted task title followed by metadata: "Title text here that is very long"[status](priority)
    const taskLineMatch = line.match(/^(\s*)"([^"]{60,})"(.*)$/);
    if (taskLineMatch) {
      const [, indent, title, rest] = taskLineMatch;
      result.push(`${indent}"${truncateDescription(title, maxDescLen)}"${rest}`);
      continue;
    }

    result.push(line);
  }

  // Flush any remaining done tasks at end of text
  flushDone();

  return result.join('\n');
}
