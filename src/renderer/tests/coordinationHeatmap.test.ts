import { describe, it, expect } from 'vitest';
import { distinctDisciplines, latestReadiness, readinessCell } from '../lib/coordination/heatmap';
import type { CoordInterface, CoordMilestone, CoordReadiness } from '../lib/coordination/types';

const now = Date.now();
const DAY = 86_400_000;

const gate: CoordMilestone = {
  id: 'g1', projectId: 'p1', name: 'Verkhönnun', sequence: 3, targetDate: now + 5 * DAY,
  status: 'active', description: '', data: {}, createdAt: now, updatedAt: now,
};

function iface(over: Partial<CoordInterface>): CoordInterface {
  return {
    id: 'if', projectId: 'p1', milestoneId: 'g1', providerDisciplineId: null, consumerDisciplineId: null,
    providerLabel: 'Burður', consumerLabel: 'Lagnir', title: 'Göt', status: 'not_started',
    criticality: 3, neededBy: null, owner: '', notes: '', data: {}, createdAt: now, updatedAt: now, ...over,
  };
}
function readiness(over: Partial<CoordReadiness>): CoordReadiness {
  return {
    id: 'r', projectId: 'p1', disciplineLabel: 'Burður', milestoneId: 'g1',
    percent: 50, status: 'on_track', blockers: '', recordedDate: '2026-07-06', updatedAt: now, ...over,
  };
}

describe('distinctDisciplines', () => {
  it('unions provider + consumer labels', () => {
    const d = distinctDisciplines([iface({}), iface({ providerLabel: 'Rafmagn', consumerLabel: 'Lagnir' })]);
    expect(d).toEqual(['Burður', 'Lagnir', 'Rafmagn']);
  });
});

describe('latestReadiness', () => {
  it('picks the most recent recordedDate', () => {
    const rows = [readiness({ id: 'a', recordedDate: '2026-07-06', percent: 40 }), readiness({ id: 'b', recordedDate: '2026-07-13', percent: 80 })];
    expect(latestReadiness(rows, 'Burður', 'g1')?.percent).toBe(80);
  });
});

describe('readinessCell', () => {
  it('reported readiness wins and maps status→RAG', () => {
    const cell = readinessCell('Burður', gate, [iface({})], [readiness({ status: 'behind', percent: 20 })]);
    expect(cell.source).toBe('reported');
    expect(cell.rag).toBe('red');
    expect(cell.percent).toBe(20);
  });

  it('derives RED from a blocked outgoing interface when no report exists', () => {
    const cell = readinessCell('Burður', gate, [iface({ status: 'blocked' })], []);
    expect(cell.source).toBe('derived');
    expect(cell.rag).toBe('red');
    expect(cell.percent).toBeNull();
  });

  it('is green/none when the discipline provides nothing for the gate', () => {
    // Burður only consumes here; provides nothing → nothing owed
    const cell = readinessCell('Lagnir', gate, [iface({})], []);
    expect(cell.source).toBe('none');
    expect(cell.rag).toBe('green');
  });
});
