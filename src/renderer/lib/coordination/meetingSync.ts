/**
 * Meeting → interface deep-sync (Phase D).
 *
 * The PM's weekly standup (FS-013-05 meeting minutes) is the data source for coordination.
 * This scans meeting action items for text mentioning ≥2 known disciplines and proposes a
 * cross-discipline interface (handoff) to record — closing the loop from standup to register.
 * Direction = order of first mention (the PM can flip it before saving). Pure/heuristic; the
 * suggestions are always reviewed by a human, never auto-created.
 */

import type { CoordInterface } from './types';

export interface MeetingActionItem {
  text: string;
}
export interface MeetingForSync {
  title: string;
  date?: number;
  items: MeetingActionItem[];
}

export interface MeetingInterfaceSuggestion {
  provider: string;
  consumer: string;
  title: string;
  meetingTitle: string;
  meetingDate?: number;
  key: string;
}

const norm = (s: string) => s.toLowerCase().trim();
const normTitle = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 30);
const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/**
 * Suggest interfaces from meeting action items. `disciplines` is the known label set
 * (standard + already-used). Dedups against `existing` interfaces (same provider+consumer
 * AND near-same title) so a handoff already on the board isn't re-proposed.
 */
export function suggestInterfacesFromMeetings(
  meetings: MeetingForSync[],
  disciplines: string[],
  existing: CoordInterface[],
): MeetingInterfaceSuggestion[] {
  const existingKeys = new Set(
    existing.map((i) => `${norm(i.providerLabel)}|${norm(i.consumerLabel)}|${normTitle(i.title)}`),
  );
  const seen = new Set<string>();
  const out: MeetingInterfaceSuggestion[] = [];

  for (const m of meetings) {
    for (const item of m.items || []) {
      const text = (item.text || '').trim();
      if (!text) continue;
      const lower = text.toLowerCase();

      // Disciplines mentioned, ordered by first appearance in the text.
      const mentioned = [
        ...new Set(
          disciplines
            .map((d) => ({ d, idx: lower.indexOf(d.toLowerCase()) }))
            .filter((x) => x.idx >= 0)
            .sort((a, b) => a.idx - b.idx)
            .map((x) => x.d),
        ),
      ];
      if (mentioned.length < 2) continue;

      const [provider, consumer] = mentioned;
      const titleKey = normTitle(text);
      // Skip if this exact handoff (provider+consumer+near-title) already exists.
      if (existingKeys.has(`${norm(provider)}|${norm(consumer)}|${titleKey}`)) continue;
      const dupKey = `${norm(provider)}|${norm(consumer)}|${titleKey}`;
      if (seen.has(dupKey)) continue;
      seen.add(dupKey);

      out.push({
        provider,
        consumer,
        title: truncate(text, 80),
        meetingTitle: m.title || 'Fundur',
        meetingDate: m.date,
        key: dupKey,
      });
    }
  }
  return out.slice(0, 12);
}

/** Coerce a meeting-minutes record (v21 `data.items[]`) into the sync shape. */
export function meetingRecordToSync(record: any): MeetingForSync {
  const data = (record?.data ?? {}) as any;
  const items: MeetingActionItem[] = (Array.isArray(data.items) ? data.items : []).map((it: any) => ({
    text: it.topic || it.content || it.text || '',
  }));
  return {
    title: record?.meetingTitle || data.title || 'Fundargerð',
    date: record?.meetingDate || data.date || record?.createdAt,
    items,
  };
}
