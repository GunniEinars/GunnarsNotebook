/**
 * Traffic-light risk engine for the procurement register.
 *
 * Ported from ProcureTrack's `trafficLight.ts` and adapted to the GN model:
 *   - dates are epoch-ms numbers, not ISO strings
 *   - per-bidder validity / submission live on the bidder row;
 *     shared close / extension / award live on the package row.
 *
 * Status is COMPUTED here at read time — never stored. This is the core intelligence
 * the original Excel sheet and ProcureTrack provided, now driving both the UI badges
 * and Atlas's urgency scoring.
 */

import type { ProcPackage, ProcBidder, TrafficLight } from './types';
import { isPastDate, isWithinDays, daysUntil } from './dateUtils';

export interface TrafficLightResult {
  status: TrafficLight;
  reason: string;
}

const YELLOW_CLOSE_DAYS = 2;   // bid closes within N days, no submission → caution
const YELLOW_VALIDITY_DAYS = 14; // bid validity expiring within N days → caution

/**
 * Traffic light for a single bidder against its package.
 *  GREEN  — recommendation to award complete (bidder- or package-level)
 *  RED    — bid validity expired, or close date passed with no submission
 *  YELLOW — closing imminent with no bid, or validity expiring soon
 */
export function calculateBidderTrafficLight(bidder: ProcBidder, pkg: ProcPackage): TrafficLightResult {
  // GREEN: awarded
  if (bidder.data.evaluation?.recommendationToAwardDate || bidder.status === 'Winning' || pkg.awardDate) {
    if (bidder.status !== 'Non-Winning' && bidder.status !== 'Disqualified') {
      return { status: 'green', reason: 'Recommendation to award complete' };
    }
  }

  // Bidders no longer in the running are not "at risk".
  if (bidder.status === 'Non-Winning' || bidder.status === 'Disqualified' || bidder.status === 'No Bid') {
    return { status: 'green', reason: 'Out of evaluation' };
  }

  const validity = bidder.originalBidValidity;
  const effectiveClose = pkg.extensionDate ?? pkg.bidCloseDate;
  const submitted = bidder.bidSubmittedDate;

  // RED: validity expired
  if (isPastDate(validity)) {
    return { status: 'red', reason: 'Bid validity expired' };
  }

  // RED: no bid received by (effective) close date
  if (effectiveClose && isPastDate(effectiveClose) && !submitted) {
    return { status: 'red', reason: 'No bid received by close date' };
  }

  // YELLOW: close imminent, no submission yet
  if (effectiveClose && !submitted) {
    const d = daysUntil(effectiveClose);
    if (d !== null && d >= 0 && d <= YELLOW_CLOSE_DAYS) {
      const when = d === 0 ? 'today' : `in ${d} day${d === 1 ? '' : 's'}`;
      return { status: 'yellow', reason: `Bid closes ${when}, no submission` };
    }
  }

  // YELLOW: validity expiring soon
  if (isWithinDays(validity, YELLOW_VALIDITY_DAYS)) {
    const d = daysUntil(validity);
    return { status: 'yellow', reason: `Bid validity expires in ${d} day${d === 1 ? '' : 's'}` };
  }

  return { status: 'green', reason: 'On track' };
}

/**
 * Package traffic light rolls up the worst bidder (red > yellow > green). A package
 * with no bidders is yellow ("incomplete") unless already awarded.
 */
export function calculatePackageTrafficLight(pkg: ProcPackage, bidders: ProcBidder[]): TrafficLightResult {
  if (pkg.status === 'Complete' || pkg.status === 'Contract' || pkg.awardDate) {
    return { status: 'green', reason: 'Awarded / contracted' };
  }
  if (pkg.status === 'Cancelled' || pkg.status === 'On Hold') {
    return { status: 'green', reason: pkg.status };
  }
  if (bidders.length === 0) {
    return { status: 'yellow', reason: 'No bidders yet' };
  }

  const results = bidders.map((b) => calculateBidderTrafficLight(b, pkg));
  const red = results.find((r) => r.status === 'red');
  if (red) return { status: 'red', reason: red.reason };
  const yellow = results.find((r) => r.status === 'yellow');
  if (yellow) return { status: 'yellow', reason: yellow.reason };
  return { status: 'green', reason: 'All bidders on track' };
}

export const TRAFFIC_LIGHT_COLOR: Record<TrafficLight, string> = {
  red: '#ef4444',
  yellow: '#f59e0b',
  green: '#22c55e',
};

export const TRAFFIC_LIGHT_CLASS: Record<TrafficLight, string> = {
  red: 'bg-red-100 text-red-700 border-red-300 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800',
  yellow: 'bg-amber-100 text-amber-700 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  green: 'bg-green-100 text-green-700 border-green-300 dark:bg-green-950/40 dark:text-green-300 dark:border-green-800',
};
