/**
 * ATLAS RUNTIME STAGE 6 — PHASE 7: DIRECT-BYPASS + PERSISTENCE GUARDS.
 *
 * Behavioural tests are primary; these source-level guards exist because some
 * regressions are only visible as the REINTRODUCTION of a bypass: a prompt
 * builder reading a producer directly again, Minni returning as an ambient
 * producer, or the bundle acquiring persistence it must never have.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildLiveContextBundle } from '../lib/context';
import type { LiveContextSources } from '../lib/context';

const SRC = join(process.cwd(), 'src', 'renderer', 'lib');

function read(rel: string): string {
  return readFileSync(join(SRC, rel), 'utf8');
}

describe('Stage-6 Phase 7 — no second context policy in the live chat path', () => {
  const agent = read('agentController.ts');

  it('chat builds its recalled context through the ONE bundle', () => {
    expect(agent).toContain('buildLiveContextBundle(');
    expect(agent).toContain('gatherChatLiveContext(');
    expect(agent).toContain('contextBundle');
  });

  it('the rolling summary is no longer appended outside the bundle', () => {
    expect(agent).not.toContain('[Earlier conversation summary');
  });

  it('the pre-joined situation / assistant-context blocks are gone from the prompt builder', () => {
    expect(agent).not.toContain('buildAtlasSituation(');
    expect(agent).not.toContain('buildAssistantContext(');
  });
});

describe('Stage-6 Phase 7 — the loop uses the loop profile', () => {
  const planning = read('autonomousAgent/planningLayer.ts');
  it('wires profile=loop through the bundle', () => {
    expect(planning).toContain("profile: 'loop'");
    expect(planning).toContain('buildLoopRecalledContext');
  });
  it('never re-reads Minni or cross-context', () => {
    expect(planning).not.toContain('loadRelevantMemories');
    expect(planning).not.toContain('crossContext');
  });
});

describe('Stage-6 Phase 7 — the producer graph has no Minni / cross-context / persistence', () => {
  const contextFiles = readdirSync(join(SRC, 'context')).filter((f) => f.endsWith('.ts'));

  it.each(contextFiles)('%s has no ambient Minni/cross-context producer', (file) => {
    const text = readFileSync(join(SRC, 'context', file), 'utf8');
    // The word may appear in a "what this is NOT" comment; a real producer would
    // be an import or an identifier/table read. (The structured SITUATION and
    // assistant-context LOADERS are legitimate canonical-row readers and are
    // imported deliberately by liveGather — only the retired Minni writer and
    // cross-context prose are forbidden.)
    expect(text).not.toMatch(/from\s+['"][^'"]*atlasMemory['"]/);
    expect(text).not.toMatch(/crossContext/);
    expect(text).not.toMatch(/extractMemory|loadRelevantMemories|atlas_memory/);
  });

  it.each(contextFiles)('%s persists nothing', (file) => {
    const text = readFileSync(join(SRC, 'context', file), 'utf8');
    expect(text).not.toMatch(/from\s+['"][^'"]*tauriAdapter['"]/);
    expect(text).not.toMatch(/from\s+['"][^'"]*\/ipc['"]/);
    expect(text).not.toMatch(/localStorage/);
    expect(text).not.toMatch(/\bappState:set\b/);
  });
});

describe('Stage-6 Phase 7 — the bundle is transient and deterministic', () => {
  const sources: LiveContextSources = {
    canonical: [{ id: 'state-1', body: 'alpha', projectId: 'p' }],
    openLoops: [{ id: 'loop-1', body: '[waiting_on] beta', projectId: 'p' }],
  };

  it('two builds over identical input are byte-identical', () => {
    const first = buildLiveContextBundle({ profile: 'chat_local', projectId: 'p', sources });
    const second = buildLiveContextBundle({ profile: 'chat_local', projectId: 'p', sources });
    expect(second.text).toBe(first.text);
  });

  it('building the bundle writes nothing to localStorage', () => {
    const before = typeof localStorage !== 'undefined' ? localStorage.length : 0;
    buildLiveContextBundle({ profile: 'chat_cloud', projectId: 'p', sources });
    const after = typeof localStorage !== 'undefined' ? localStorage.length : 0;
    expect(after).toBe(before);
  });
});
