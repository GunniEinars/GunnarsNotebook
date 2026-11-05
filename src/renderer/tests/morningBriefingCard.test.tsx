/**
 * The ONE JARVIS morning briefing.
 *
 * The Dashboard used to render TWO overlapping briefings: an AI-Monitor banner
 * that printed literal Markdown (`## Morning Brief`, `**Active Projects:**`) and
 * this structured "Good morning" card. The banner is gone; its only unique data
 * (active projects, overdue and in-progress tasks) now arrives in the same
 * `buildMorningBriefing` read, and the card adapts from a quiet day to a busy
 * one instead of printing zero-count statistics.
 *
 * These tests pin:
 *   • the time-of-day greeting boundaries (morning / afternoon / evening);
 *   • quiet day ≠ all-clear-when-a-read-failed;
 *   • busy day prioritises overdue work and Atlas responsibilities;
 *   • monitoring is never claimed when it is disabled;
 *   • dismissal is session-local, exactly as the legacy banner behaved;
 *   • Icelandic renders Icelandic copy, not English fallbacks.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

import '../i18n';
import i18n from '../i18n';
import { MorningBriefingCard, greetingSlotForHour } from '../components/dashboard/MorningBriefingCard';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import type { MorningBriefing } from '../lib/communications';

const buildMorningBriefing = vi.fn();
vi.mock('../lib/communications', () => ({
  buildMorningBriefing: (...args: unknown[]) => buildMorningBriefing(...args),
}));

vi.mock('../lib/aiMonitor', () => ({
  aiMonitor: { generateBriefingFocus: vi.fn(async () => null) },
}));

let agentState = { isEnabled: false, loopState: 'stopped', pauseReason: null as null | 'manual' | 'automatic' };
vi.mock('../store/useAutonomousAgentStore', () => ({
  useAutonomousAgentStore: (selector: (s: typeof agentState) => unknown) => selector(agentState),
}));

function briefing(overrides: Partial<MorningBriefing> = {}): MorningBriefing {
  const now = Date.now();
  return {
    since: now - 86_400_000,
    communicationsProcessed: 0,
    meetingsProcessed: 0,
    changesDetected: 0,
    proposedChanges: [],
    needsClassification: [],
    responsibilities: { needsAttention: 0, monitoring: 0 },
    todayMeetings: [],
    pulseHeadlines: [],
    openRisks: 0,
    portfolio: {
      activeProjects: 3,
      activeProjectNames: ['Ölgerðin', 'Menningarhús', 'Gamla verkið'],
      openTasks: 5,
      overdueTasks: 0,
      overdueTaskTitles: [],
      inProgressTasks: 0,
    },
    degraded: [],
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

async function renderCard() {
  await act(async () => {
    root.render(createElement(MemoryRouter, null, createElement(MorningBriefingCard)));
  });
  // Let the mount-time `load()` promise settle.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  buildMorningBriefing.mockReset();
  buildMorningBriefing.mockResolvedValue(briefing());
  useAiSettingsStore.setState({ morningBriefEnabled: true, morningBriefAiSynthesis: false });
  agentState = { isEnabled: false, loopState: 'stopped', pauseReason: null };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  await i18n.changeLanguage('en');
});

describe('time-of-day greeting', () => {
  it('is morning 05:00–11:59, afternoon 12:00–17:59, evening otherwise', () => {
    expect([0, 4, 5, 11].map(greetingSlotForHour)).toEqual(['evening', 'evening', 'morning', 'morning']);
    expect([12, 17, 18, 23].map(greetingSlotForHour)).toEqual([
      'afternoon',
      'afternoon',
      'evening',
      'evening',
    ]);
  });

  it('renders the localized date and the matching greeting', async () => {
    await renderCard();
    const expected = {
      morning: /Good morning/,
      afternoon: /Good afternoon/,
      evening: /Good evening/,
    }[greetingSlotForHour(new Date().getHours())];
    const greeting = container.querySelector('[data-testid="briefing-greeting"]');
    expect(greeting?.textContent).toMatch(expected);
    // formatDate is ICU-free and day-first: 03.11.2026, never 11/3/2026.
    expect(container.textContent).toMatch(/\d{2}\.\d{2}\.\d{4}/);
  });
});

describe('quiet day', () => {
  it('says nothing needs attention and shows a compact status, not zero cards', async () => {
    await renderCard();
    const card = container.querySelector('[data-testid="morning-briefing"]');
    expect(card?.getAttribute('data-quiet')).toBe('true');
    expect(card?.textContent).toMatch(/Nothing needs your attention right now/);
    // The empty "What needs you" section is collapsed into one status line —
    // no section heading and no bordered empty box on a quiet day.
    expect(container.querySelector('[data-testid="briefing-quiet-status"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="briefing-attention"] h3')).toBeNull();
    const stats = container.querySelector('[data-testid="briefing-stats"]');
    expect(stats?.textContent).toMatch(/3 active projects/);
    expect(stats?.textContent).toMatch(/5 open tasks/);
    // Zero-valued metrics are omitted rather than repeated.
    expect(stats?.textContent).not.toMatch(/0 in progress/);
    expect(stats?.textContent).not.toMatch(/0 open risks/);
  });

  it('collapses two empty secondary sections into one compact line', async () => {
    await renderCard();
    const summary = container.querySelector('[data-testid="briefing-quiet-summary"]');
    expect(summary).toBeTruthy();
    expect(summary?.textContent).toMatch(/No meetings today/);
    expect(summary?.textContent).toMatch(/No new correspondence is on record since yesterday/);
    expect(summary?.textContent).toMatch(/Open calendar/);
    // The full labelled two-column block is not rendered when both are empty.
    expect(container.querySelector('[data-testid="briefing-since"]')).toBeNull();
  });

  it('keeps today\u2019s meetings visible on a quiet day instead of collapsing them', async () => {
    buildMorningBriefing.mockResolvedValue(
      briefing({
        todayMeetings: [
          { id: 'm1', title: 'Hönnunarfundur', startAt: Date.now(), endAt: null, projectId: null, projectName: '' },
        ],
      }),
    );
    await renderCard();
    expect(container.querySelector('[data-testid="briefing-quiet-summary"]')).toBeNull();
    const today = container.querySelector('[data-testid="briefing-today"]');
    expect(today?.textContent).toMatch(/Hönnunarfundur/);
  });

  it('does not print a row of zero-count statistics on an empty portfolio', async () => {
    buildMorningBriefing.mockResolvedValue(
      briefing({
        portfolio: {
          activeProjects: 0,
          activeProjectNames: [],
          openTasks: 0,
          overdueTasks: 0,
          overdueTaskTitles: [],
          inProgressTasks: 0,
        },
      }),
    );
    await renderCard();
    const stats = container.querySelector('[data-testid="briefing-stats"]');
    expect(stats?.textContent).toMatch(/No open projects or tasks/);
    expect(stats?.textContent).not.toMatch(/0 active projects/);
    expect(stats?.textContent).not.toMatch(/0 open tasks/);
    // "Your projects are moving" would be a lie when there are none.
    expect(container.textContent).toMatch(/No projects yet/);
    expect(container.textContent).not.toMatch(/Your projects are moving/);
  });

  it('uses singular grammar for one item', async () => {
    buildMorningBriefing.mockResolvedValue(
      briefing({ communicationsProcessed: 1, changesDetected: 1 }),
    );
    await renderCard();
    expect(container.textContent).toMatch(/1 project email on record/);
    expect(container.textContent).toMatch(/1 project change detected/);
    expect(container.textContent).not.toMatch(/1 project emails on record/);
    expect(container.textContent).not.toMatch(/1 project changes detected/);
  });

  it('keeps the stored project reviews the retained card showed', async () => {
    buildMorningBriefing.mockResolvedValue(
      briefing({
        pulseHeadlines: [
          { projectId: 'p1', projectName: 'Menningarhús', headline: 'Áætlun á réttri leið', generatedAt: Date.now() },
        ],
      }),
    );
    await renderCard();
    const pulse = container.querySelector('[data-testid="briefing-pulse"]');
    expect(pulse?.textContent).toMatch(/Menningarhús/);
    expect(pulse?.textContent).toMatch(/Áætlun á réttri leið/);
  });

  it('does NOT read as all-clear when the risk read failed', async () => {
    buildMorningBriefing.mockResolvedValue(briefing({ degraded: ['risks'] }));
    await renderCard();
    expect(container.textContent).not.toMatch(/Nothing needs your attention right now/);
    expect(container.textContent).toMatch(/Some information could not be loaded/);
  });

  it('does NOT read as all-clear when a source failed to load', async () => {
    buildMorningBriefing.mockResolvedValue(
      briefing({ degraded: ['tasks'], portfolio: { ...briefing().portfolio, overdueTasks: 0 } }),
    );
    await renderCard();
    expect(container.textContent).not.toMatch(/Nothing needs your attention right now/);
    expect(container.textContent).toMatch(/Some information could not be loaded/);
  });
});

describe('busy day', () => {
  it('prioritises overdue tasks and Atlas responsibilities', async () => {
    buildMorningBriefing.mockResolvedValue(
      briefing({
        portfolio: {
          ...briefing().portfolio,
          overdueTasks: 2,
          overdueTaskTitles: ['Steypa', 'Málun', 'Frágangur'],
        },
        responsibilities: { needsAttention: 1, monitoring: 2 },
        proposedChanges: [
          { communicationId: 'c1', projectId: 'p1', projectName: 'Menningarhús', label: 'RFI-031' },
        ],
        needsClassification: [{ communicationId: 'c2', projectId: null, projectName: '', label: 'Óljós póstur' }],
      }),
    );
    await renderCard();
    expect(container.querySelector('[data-testid="morning-briefing"]')?.getAttribute('data-quiet')).toBe('false');
    expect(container.querySelector('[data-testid="briefing-quiet-status"]')).toBeNull();
    const attention = container.querySelector('[data-testid="briefing-attention"]');
    expect(attention?.querySelector('h3')?.textContent).toMatch(/What needs you today/);
    expect(attention?.textContent).toMatch(/Overdue tasks/);
    expect(attention?.textContent).toMatch(/Steypa/);
    expect(attention?.textContent).toMatch(/Atlas responsibilities/);
    // P1-03 — this fixture runs with proactive monitoring OFF, so a persisted
    // active Mission is SAVED, never "ongoing".
    expect(attention?.textContent).toMatch(/2 saved — monitoring off/);
    expect(attention?.textContent).not.toMatch(/2 ongoing/);
    expect(attention?.textContent).toMatch(/Proposed updates/);
    expect(attention?.textContent).toMatch(/Messages to classify/);
    expect(container.textContent).not.toMatch(/Nothing needs your attention right now/);
  });

  it('calls a saved Mission "ongoing" only when the runtime is live', async () => {
    agentState = { isEnabled: true, loopState: 'observing', pauseReason: null };
    buildMorningBriefing.mockResolvedValue(
      briefing({ responsibilities: { needsAttention: 0, monitoring: 2 } }),
    );
    await renderCard();
    expect(container.textContent).toMatch(/2 ongoing/);
  });

  it('shows monitoring as OFF when proactive monitoring is disabled', async () => {
    agentState = { isEnabled: false, loopState: 'stopped', pauseReason: null };
    await renderCard();
    const monitoring = container.querySelector('[data-testid="briefing-monitoring"]');
    expect(monitoring?.textContent).toMatch(/Proactive monitoring is off/);
    expect(monitoring?.getAttribute('data-monitoring')).toBe('idle');
  });

  it('shows the live loop state when monitoring is enabled', async () => {
    agentState = { isEnabled: true, loopState: 'observing', pauseReason: null };
    await renderCard();
    const monitoring = container.querySelector('[data-testid="briefing-monitoring"]');
    expect(monitoring?.textContent).toMatch(/Observing/);
    expect(monitoring?.getAttribute('data-monitoring')).toBe('live');
  });
});

describe('interaction and localization', () => {
  it('dismisses for this mount only, like the legacy banner', async () => {
    await renderCard();
    expect(container.querySelector('[data-testid="morning-briefing"]')).toBeTruthy();
    const dismiss = container.querySelector('button[aria-label="Dismiss briefing"]') as HTMLButtonElement;
    await act(async () => dismiss.click());
    expect(container.querySelector('[data-testid="morning-briefing"]')).toBeNull();
  });

  it('renders Icelandic copy under the Icelandic language', async () => {
    await act(async () => {
      await i18n.changeLanguage('is');
    });
    await renderCard();
    const expected = {
      morning: /Góðan morgun/,
      afternoon: /Góðan dag/,
      evening: /Gott kvöld/,
    }[greetingSlotForHour(new Date().getHours())];
    expect(container.querySelector('[data-testid="briefing-greeting"]')?.textContent).toMatch(expected);
    expect(container.textContent).toMatch(/virk verkefni/);
    expect(container.textContent).not.toMatch(/active projects/);
  });

  it('is not shown when Morning Brief is disabled in Settings', async () => {
    useAiSettingsStore.setState({ morningBriefEnabled: false });
    await renderCard();
    expect(container.querySelector('[data-testid="morning-briefing"]')).toBeNull();
  });
});
