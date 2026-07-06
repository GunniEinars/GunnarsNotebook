import { describe, it, expect } from 'vitest';
import {
  calculateInterfaceTrafficLight,
  calculateGateTrafficLight,
  canCloseGate,
} from '../lib/coordination/trafficLight';
import type { CoordInterface, CoordMilestone } from '../lib/coordination/types';

const DAY = 86_400_000;
const now = Date.now();

function iface(over: Partial<CoordInterface>): CoordInterface {
  return {
    id: 'if', projectId: 'p', milestoneId: 'g', providerDisciplineId: null, consumerDisciplineId: null,
    providerLabel: 'Burður', consumerLabel: 'Lagnir', title: 'Göt', status: 'not_started',
    criticality: 3, neededBy: null, owner: '', notes: '', data: {}, createdAt: now, updatedAt: now,
    ...over,
  };
}
function gate(over: Partial<CoordMilestone>): CoordMilestone {
  return {
    id: 'g', projectId: 'p', name: 'Verkhönnun', sequence: 3, targetDate: null,
    status: 'active', description: '', data: {}, createdAt: now, updatedAt: now, ...over,
  };
}

describe('interface RAG', () => {
  it('blocked → red', () => {
    expect(calculateInterfaceTrafficLight(iface({ status: 'blocked' })).status).toBe('red');
  });
  it('accepted → green', () => {
    expect(calculateInterfaceTrafficLight(iface({ status: 'accepted' })).status).toBe('green');
  });
  it('overdue with no delivery → red', () => {
    expect(calculateInterfaceTrafficLight(iface({ neededBy: now - 3 * DAY })).status).toBe('red');
  });
  it('due within 7 days → yellow', () => {
    expect(calculateInterfaceTrafficLight(iface({ neededBy: now + 3 * DAY })).status).toBe('yellow');
  });
  it('due far out → green', () => {
    expect(calculateInterfaceTrafficLight(iface({ neededBy: now + 60 * DAY })).status).toBe('green');
  });
  it('neededBy overrides the gate date', () => {
    // gate is overdue, but the interface has its own far-future date → not red
    const g = gate({ targetDate: now - 30 * DAY });
    expect(calculateInterfaceTrafficLight(iface({ neededBy: now + 30 * DAY }), g).status).toBe('green');
  });
  it('critical undated open item → yellow', () => {
    expect(calculateInterfaceTrafficLight(iface({ criticality: 5, neededBy: null, status: 'not_started' })).status).toBe('yellow');
  });
});

describe('gate RAG rollup', () => {
  it('worst interface wins (red)', () => {
    const g = gate({});
    const list = [iface({ id: 'a', status: 'accepted' }), iface({ id: 'b', status: 'blocked' })];
    expect(calculateGateTrafficLight(g, list).status).toBe('red');
  });
  it('passed gate → green regardless', () => {
    const g = gate({ status: 'passed' });
    expect(calculateGateTrafficLight(g, [iface({ status: 'blocked' })]).status).toBe('green');
  });
  it('no interfaces + future date → green', () => {
    expect(calculateGateTrafficLight(gate({ targetDate: now + 10 * DAY }), []).status).toBe('green');
  });
});

describe('gate closure guard', () => {
  it('strict gate with a red interface cannot close', () => {
    const g = gate({ data: { strictGate: true } });
    const res = canCloseGate(g, [iface({ status: 'blocked' })]);
    expect(res.ok).toBe(false);
  });
  it('soft gate with a red interface can close but warns', () => {
    const g = gate({ data: {} });
    const res = canCloseGate(g, [iface({ status: 'blocked' })]);
    expect(res.ok).toBe(true);
    expect(res.reason).toMatch(/Viðvörun/);
  });
});
