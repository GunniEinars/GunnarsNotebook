/**
 * The latest Project Pulse result, kept where a restore cannot lose it.
 *
 * Pulse was deliberately in-memory in 3.61.0 — the card showed the run you just
 * made, and the weekly scheduled path left its durable trace on the Activity
 * ledger. The Morning Briefing changes that requirement: it wants a Pulse
 * HEADLINE for a project the PM is not currently looking at, and "run every
 * project's Pulse to build a briefing" is exactly the duplicated snapshot logic
 * §39 forbids.
 *
 * So the smallest thing that satisfies it: the LAST successful result per project,
 * in `app_state`. Not a history, not a table — a briefing wants the current
 * headline, and the historical record already exists as Activity rows from the
 * scheduled path. Losing it costs one re-run.
 *
 * The card also restores from here, which closes the older complaint that a Pulse
 * result vanished when you navigated away.
 */

import { tauriAdapter } from './tauriAdapter';
import { appError } from '../store/useLogStore';
import type { ProjectPulseOutput } from './skills/projectPulse';

export interface StoredPulse {
  output: ProjectPulseOutput;
  generatedAt: number;
}

const KEY_PREFIX = 'latest_project_pulse:';

function keyFor(projectId: string): string {
  return `${KEY_PREFIX}${projectId}`;
}

export async function saveLatestProjectPulse(projectId: string, output: ProjectPulseOutput): Promise<void> {
  if (!projectId || !output) return;
  try {
    await tauriAdapter.invoke('appState:set', {
      key: keyFor(projectId),
      value: JSON.stringify({ output, generatedAt: output.generatedAt || Date.now() }),
    });
  } catch (e) {
    // Persistence is an improvement, never a requirement: the card still shows
    // the run it just made.
    appError('[PulseStore]', 'Could not persist the latest Pulse result', { projectId, error: String(e) });
  }
}

export async function loadLatestProjectPulse(projectId: string): Promise<StoredPulse | null> {
  if (!projectId) return null;
  try {
    const raw = await tauriAdapter.invoke<string | null>('appState:get', { key: keyFor(projectId) });
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.output) return null;
    return {
      output: parsed.output as ProjectPulseOutput,
      generatedAt: Number(parsed.generatedAt) || 0,
    };
  } catch {
    return null;
  }
}
