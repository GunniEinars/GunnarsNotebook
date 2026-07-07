import { describe, it, expect } from 'vitest';
import { suggestInterfacesFromMeetings, meetingRecordToSync } from '../lib/coordination/meetingSync';
import type { CoordInterface } from '../lib/coordination/types';

const DISCIPLINES = ['Arkitekt', 'Burður', 'Lagnir', 'Rafmagn', 'Loftræsting'];

function existing(over: Partial<CoordInterface>): CoordInterface {
  return {
    id: 'if', projectId: 'p1', milestoneId: null, providerDisciplineId: null, consumerDisciplineId: null,
    providerLabel: '', consumerLabel: '', title: '', status: 'not_started', criticality: 3,
    neededBy: null, owner: '', notes: '', data: {}, createdAt: 0, updatedAt: 0, ...over,
  };
}

describe('suggestInterfacesFromMeetings', () => {
  it('proposes an interface when an item mentions two disciplines (direction = first mention)', () => {
    const meetings = [{ title: 'Vikufundur', items: [{ text: 'Burður þarf að afhenda Lagnir götin í plötum' }] }];
    const s = suggestInterfacesFromMeetings(meetings, DISCIPLINES, []);
    expect(s).toHaveLength(1);
    expect(s[0].provider).toBe('Burður');
    expect(s[0].consumer).toBe('Lagnir');
    expect(s[0].title).toContain('götin');
  });

  it('ignores items mentioning fewer than two disciplines', () => {
    const meetings = [{ title: 'F', items: [{ text: 'Lagnir klára teikningar' }, { text: 'Almenn umræða' }] }];
    expect(suggestInterfacesFromMeetings(meetings, DISCIPLINES, [])).toHaveLength(0);
  });

  it('dedups against an existing handoff with the same provider/consumer/near-title', () => {
    const text = 'Burður afhendir Lagnir göt í plötum';
    const meetings = [{ title: 'F', items: [{ text }] }];
    const existingIf = existing({ providerLabel: 'Burður', consumerLabel: 'Lagnir', title: 'Burður afhendir Lagnir göt í plötum' });
    expect(suggestInterfacesFromMeetings(meetings, DISCIPLINES, [existingIf])).toHaveLength(0);
  });

  it('dedups repeated identical items across meetings', () => {
    const item = { text: 'Rafmagn og Lagnir samræma leiðir í lofti' };
    const meetings = [{ title: 'A', items: [item] }, { title: 'B', items: [item] }];
    expect(suggestInterfacesFromMeetings(meetings, DISCIPLINES, [])).toHaveLength(1);
  });

  it('meetingRecordToSync pulls text from data.items topic/content/text', () => {
    const rec = { meetingTitle: 'Vikufundur', meetingDate: 123, data: { items: [{ topic: 'A' }, { content: 'B' }, { text: 'C' }] } };
    const sync = meetingRecordToSync(rec);
    expect(sync.title).toBe('Vikufundur');
    expect(sync.items.map(i => i.text)).toEqual(['A', 'B', 'C']);
  });
});
