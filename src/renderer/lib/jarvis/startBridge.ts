/**
 * The bridge between the ONE tool executor and the JARVIS engine.
 *
 * `toolExecutor` must not import the engine (the engine imports the executor to
 * perform authorised writes). This module holds a single registered handler, so
 * the direction of dependency stays one-way and there is still exactly one
 * executor and one engine.
 *
 * Starting a workflow is a PLANNING act, not a write: the handler creates a
 * durable run whose workers are read-only. Every subsequent action still goes
 * through the executor's authority, lifecycle and approval gates.
 */

import type { ExecutionContext, ToolResult } from '../toolExecutor';
import type { JarvisSourceKind } from './types';

export interface JarvisToolStartArgs {
  goal?: unknown;
  projectId?: unknown;
  sources?: unknown;
  artifactId?: unknown;
  artifactTitle?: unknown;
  /** `local` only when the USER explicitly asked for offline processing. */
  workerRuntime?: unknown;
  /** Legacy/alias of `workerRuntime: 'local'`. */
  offline?: unknown;
}

export type JarvisStartHandler = (
  args: JarvisToolStartArgs,
  context?: ExecutionContext
) => Promise<ToolResult>;

let handler: JarvisStartHandler | null = null;

export function setJarvisStartHandler(next: JarvisStartHandler | null): void {
  handler = next;
}

function readSources(raw: unknown): Array<{ id: string; label?: string; kind?: JarvisSourceKind }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ id: string; label?: string; kind?: JarvisSourceKind }> = [];
  for (const item of raw.slice(0, 3)) {
    if (typeof item === 'string' && item.trim()) {
      out.push({ id: item.trim() });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const id = String(record.id ?? record.docId ?? record.sourceId ?? '').trim();
    if (!id) continue;
    out.push({
      id,
      ...(typeof record.label === 'string' && record.label.trim() ? { label: record.label.trim() } : {}),
      ...(typeof record.name === 'string' && record.name.trim() ? { label: record.name.trim() } : {}),
    });
  }
  return out;
}

export async function startJarvisWorkflowViaTool(
  args: JarvisToolStartArgs,
  context?: ExecutionContext
): Promise<ToolResult> {
  if (!handler) {
    return {
      content:
        'JARVIS is not initialized in this session. No workflow was started and nothing was changed.',
      metadata: { notApplied: true },
    };
  }
  return handler(args, context);
}

/** The ONE entry the tool executor calls. */
export function executeJarvisToolStart(
  args: JarvisToolStartArgs,
  context?: ExecutionContext
): Promise<ToolResult> {
  return startJarvisWorkflowViaTool(args, context);
}

export { readSources as readJarvisToolSources };
