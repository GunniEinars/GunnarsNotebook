import { describe, it, expect } from 'vitest';
import { getCoordinationChainSuggestions } from '../lib/registerChainService';

const DAY = 86_400_000;
const now = Date.now();

const base = {
  id: 'if1', projectId: 'p1', providerLabel: 'Burður', consumerLabel: 'Lagnir',
  title: 'Göt í plötum', status: 'not_started', criticality: 4, neededBy: null,
};

describe('getCoordinationChainSuggestions', () => {
  it('blocked handoff → create_risk (immediate)', () => {
    const s = getCoordinationChainSuggestions({ ...base, status: 'blocked' });
    expect(s).toHaveLength(1);
    expect(s[0].action).toBe('create_risk');
    expect(s[0].urgency).toBe('immediate');
    expect(s[0].prefill.projectId).toBe('p1');
  });

  it('overdue undelivered handoff → create_task', () => {
    const s = getCoordinationChainSuggestions({ ...base, neededBy: now - 10 * DAY });
    expect(s).toHaveLength(1);
    expect(s[0].action).toBe('create_task');
    expect(s[0].urgency).toBe('immediate'); // >7d overdue
  });

  it('overdue but already delivered → no suggestion', () => {
    const s = getCoordinationChainSuggestions({ ...base, status: 'accepted', neededBy: now - 10 * DAY });
    expect(s).toHaveLength(0);
  });

  it('on-track handoff → no suggestion', () => {
    const s = getCoordinationChainSuggestions({ ...base, neededBy: now + 30 * DAY });
    expect(s).toHaveLength(0);
  });

  it('falls back to the gate date when neededBy is null', () => {
    const gate = { id: 'g1', name: 'Verkhönnun', targetDate: now - 5 * DAY };
    const s = getCoordinationChainSuggestions({ ...base, neededBy: null }, gate);
    expect(s).toHaveLength(1);
    expect(s[0].action).toBe('create_task');
  });
});
