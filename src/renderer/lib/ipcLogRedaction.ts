/**
 * IPC argument redaction for diagnostic logs (3.79.28).
 *
 * `tauriAdapter` logs the arguments of every command it invokes. A command that
 * saves provider settings carries the API key, so without redaction the key is
 * printed to the WebView console on every save — including a disposable
 * acceptance run where the operator typed it.
 *
 * Diagnostics still need the SHAPE of the call (which provider, which model,
 * which flags), so only values under secret-looking keys are masked. This is a
 * log-only transform: the arguments actually sent to Tauri are untouched.
 *
 * The clone is ITERATIVE on purpose. `noSelfRecursiveHelpers.test.ts` treats any
 * unconditional self-call as a stack-overflow suspect; a depth-bounded walk does
 * not need recursion, and an explicit stack also handles cycles safely.
 */

const SECRET_KEY =
  /(api[_-]?key|apikey|token|secret|password|passwd|credential|authorization|bearer)/i;

const MASK = '[redacted]';
const MAX_DEPTH = 8;

function looksSecret(key: string): boolean {
  return SECRET_KEY.test(key);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

/**
 * Return a log-safe copy of IPC arguments. Never mutates the input, never
 * inspects a value beyond what the masking rule needs.
 */
export function redactIpcArgsForLog<T>(args: T): T {
  if (!isObject(args)) return args;
  const root: Record<string, unknown> | unknown[] = Array.isArray(args) ? [] : {};
  const seen = new WeakSet<object>();
  const stack: Array<{ source: Record<string, unknown> | unknown[]; target: typeof root; depth: number }> = [
    { source: args, target: root, depth: 0 },
  ];

  while (stack.length > 0) {
    const { source, target, depth } = stack.pop()!;
    if (seen.has(source)) continue;
    seen.add(source);

    for (const key of Object.keys(source)) {
      const child = (source as Record<string, unknown>)[key];

      if (Array.isArray(child) || (isObject(child) && !Array.isArray(child))) {
        if (depth >= MAX_DEPTH) {
          (target as Record<string, unknown>)[key] = '[depth-limited]';
          continue;
        }
        if (seen.has(child as object)) {
          (target as Record<string, unknown>)[key] = '[circular]';
          continue;
        }
        const nested: Record<string, unknown> | unknown[] = Array.isArray(child) ? [] : {};
        (target as Record<string, unknown>)[key] = nested;
        stack.push({
          source: child as Record<string, unknown> | unknown[],
          target: nested,
          depth: depth + 1,
        });
        continue;
      }

      (target as Record<string, unknown>)[key] =
        looksSecret(key) && typeof child === 'string' && child.length > 0 ? MASK : child;
    }
  }

  return root as T;
}
