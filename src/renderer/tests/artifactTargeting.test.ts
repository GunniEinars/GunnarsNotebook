/**
 * The artifact service: resolution, and the rules that keep a work product from
 * becoming a shadow register.
 *
 * The decoy cases are the point. Two artifacts in one project legitimately
 * share a title prefix ("Execution Plan — Prework" / "Execution Plan —
 * Construction"), and choosing between them by anything weaker than an exact or
 * unique match is the guess `targetResolution.ts` exists to end.
 */

import { describe, it, expect } from 'vitest';
import { resolveArtifactTarget } from '../lib/artifacts/service';

const artifact = (id: string, title: string, projectId = 'p1') =>
  ({ id, title, projectId, artifactType: 'execution_plan', status: 'draft' }) as any;

describe('artifact resolution', () => {
  const artifacts = [
    artifact('a1', 'Production Floor Change — Execution Plan'),
    artifact('a2', 'Execution Plan — Prework'),
    artifact('a3', 'Execution Plan — Construction'),
    artifact('a4', 'Risk Review — Menningarhús'),
  ];

  it('an exact title wins outright, even when it is a prefix of others', () => {
    const resolved = resolveArtifactTarget(artifacts, 'Execution Plan — Prework');
    expect(resolved.kind).toBe('resolved');
    expect(resolved.artifact?.id).toBe('a2');
  });

  it('two artifacts with the SAME exact title are ambiguous — never the first one', () => {
    // 3.79.6: the field produced two V01 work products; a create that would have
    // added a second "Execution Plan — Prework" must not be resolvable by
    // "the first exact match". The app resolves only on certainty.
    const resolved = resolveArtifactTarget([...artifacts, artifact('a5', 'Execution Plan — Prework')], 'Execution Plan — Prework');
    expect(resolved.kind).toBe('ambiguous');
    expect(resolved.candidates.length).toBe(2);
  });

  it('an id resolves without a title match', () => {
    expect(resolveArtifactTarget(artifacts, 'a4').artifact?.id).toBe('a4');
  });

  it('a UNIQUE substring match resolves', () => {
    expect(resolveArtifactTarget(artifacts, 'Production Floor').artifact?.id).toBe('a1');
  });

  it('an ambiguous substring refuses, names the candidates, and changes nothing', () => {
    const resolved = resolveArtifactTarget(artifacts, 'Execution Plan');
    expect(resolved.kind).toBe('ambiguous');
    // Three titles legitimately CONTAIN "execution plan" — the partial match
    // says so rather than picking the first, which is the whole point.
    expect(resolved.candidates.length).toBe(3);
    expect(resolved.message).toContain('Nothing was changed.');
    expect(resolved.message).toContain('Execution Plan — Prework');
    expect(resolved.message).toContain('Production Floor Change — Execution Plan');
  });

  it('a miss refuses and lists what exists, with ids', () => {
    const resolved = resolveArtifactTarget(artifacts, 'Commissioning plan');
    expect(resolved.kind).toBe('not-found');
    expect(resolved.message).toContain('Production Floor Change — Execution Plan');
    expect(resolved.message).toContain('Do NOT guess an id');
    expect(resolved.message).toContain('Nothing was changed.');
  });

  it('an empty reference refuses rather than picking a fallback', () => {
    const resolved = resolveArtifactTarget(artifacts, undefined);
    expect(resolved.kind).toBe('not-found');
    expect(resolved.message).toMatch(/which artifact/i);
  });

  it('no artifacts at all says so', () => {
    const resolved = resolveArtifactTarget([], 'anything');
    expect(resolved.kind).toBe('not-found');
    expect(resolved.message).toMatch(/no artifacts yet/i);
  });

  it('titles are compared whitespace-normalised and case-insensitively', () => {
    expect(resolveArtifactTarget(artifacts, '  execution   plan — prework ').artifact?.id).toBe('a2');
  });
});
