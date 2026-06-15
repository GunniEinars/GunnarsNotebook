/**
 * Agent Feedback Service — learning loop
 *
 * Records user approve/reject decisions on agent plans so future planning
 * prompts can inject recent feedback as constraints ("do NOT repeat this").
 */

import { tauriAdapter } from '../tauriAdapter';

export interface AgentFeedbackEntry {
  id: string;
  toolName: string;
  argsSummary: string;
  decision: 'approved' | 'rejected';
  reason: string;
  projectId: string;
  createdAt: number;
}

/** Record a user decision on a proposed agent action. */
export async function recordFeedback(
  toolName: string,
  argsSummary: string,
  decision: 'approved' | 'rejected',
  reason: string,
  projectId: string
): Promise<void> {
  try {
    await tauriAdapter.invoke('agent_feedback_add', {
      toolName: toolName,
      argsSummary: argsSummary,
      decision,
      reason,
      projectId,
    });
  } catch (e) {
    console.warn('[AgentFeedback] Failed to save feedback:', e);
  }
}

/** Load the N most recent feedback entries across all projects. */
export async function getRecentFeedback(limit = 20): Promise<AgentFeedbackEntry[]> {
  try {
    const rows = await tauriAdapter.invoke<any[]>('agent_feedback_list', { limit });
    return (rows || []) as AgentFeedbackEntry[];
  } catch {
    return [];
  }
}

/** Format feedback as a planning prompt section. */
export function formatFeedbackForPrompt(entries: AgentFeedbackEntry[]): string {
  if (entries.length === 0) return '';

  const rejections = entries.filter((e) => e.decision === 'rejected').slice(0, 10);
  const approvals = entries.filter((e) => e.decision === 'approved').slice(0, 5);

  const lines: string[] = [];

  if (rejections.length > 0) {
    lines.push('USER FEEDBACK — DO NOT REPEAT THESE REJECTED ACTIONS:');
    rejections.forEach((e) => {
      lines.push(`  ✗ ${e.toolName}: "${e.argsSummary}"${e.reason ? ` — reason: "${e.reason}"` : ''}`);
    });
  }

  if (approvals.length > 0) {
    lines.push('USER FEEDBACK — APPROVED PATTERNS (good reference):');
    approvals.forEach((e) => {
      lines.push(`  ✓ ${e.toolName}: "${e.argsSummary}"`);
    });
  }

  return lines.join('\n');
}
