/**
 * The project reads the weekly status report performs, and their human labels.
 *
 * Kept in one small module because two surfaces name them: the model prompt
 * (`weeklyStatusService`) and the app-owned report text (`weeklyReportPresentation`).
 * A failed read is a named source, never an empty register — the §3.64.0 rule.
 */

export type WeeklyReadSource =
  | 'tasks'
  | 'rfis'
  | 'changeOrders'
  | 'transmittals'
  | 'risks'
  | 'events';

export const WEEKLY_SOURCE_LABELS: Record<WeeklyReadSource, { en: string; is: string }> = {
  tasks: { en: 'tasks', is: 'verkefni' },
  rfis: { en: 'RFIs', is: 'fyrirspurnir' },
  changeOrders: { en: 'change orders', is: 'breytingabeiðnir' },
  transmittals: { en: 'transmittals', is: 'sendingar' },
  risks: { en: 'risks', is: 'áhættur' },
  events: { en: 'calendar', is: 'dagatal' },
};

export function weeklySourceLabel(source: WeeklyReadSource, language: 'en' | 'is'): string {
  return WEEKLY_SOURCE_LABELS[source]?.[language] ?? String(source);
}
