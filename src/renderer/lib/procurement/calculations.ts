/**
 * Procurement KPI / analytics — ported from ProcureTrack's `calculations.ts`,
 * adapted to the GN ms-timestamp model. Pure functions, no IO.
 */

import type { ProcPackage, ProcBidder } from './types';
import { calculatePackageTrafficLight, calculateBidderTrafficLight } from './trafficLight';
import { isWithinDays, isPastDate, daysUntil, daysBetween } from './dateUtils';

export interface ProcurementKPIs {
  totalPackages: number;
  packagesAtRisk: number;       // package traffic-light = red
  packagesCaution: number;      // package traffic-light = yellow (excl. no-bidder)
  bidsExpiringIn14Days: number;
  bidsExpired: number;
  pendingQueries: number;
  overdueQueries: number;
  avgQueryTurnaround: number;   // days
  totalBiddersInvited: number;
  totalBidsReceived: number;
  conversionRate: number;       // %
}

const OVERDUE_QUERY_DAYS = 3;

function biddersFor(pkg: ProcPackage, bidders: ProcBidder[]): ProcBidder[] {
  return bidders.filter((b) => b.packageId === pkg.id);
}

export function calculateProcurementKPIs(packages: ProcPackage[], bidders: ProcBidder[]): ProcurementKPIs {
  let packagesAtRisk = 0;
  let packagesCaution = 0;
  for (const pkg of packages) {
    const tl = calculatePackageTrafficLight(pkg, biddersFor(pkg, bidders));
    if (tl.status === 'red') packagesAtRisk++;
    else if (tl.status === 'yellow' && biddersFor(pkg, bidders).length > 0) packagesCaution++;
  }

  const activeBidders = bidders.filter(
    (b) => b.status !== 'Non-Winning' && b.status !== 'Disqualified' && b.status !== 'No Bid',
  );
  const bidsExpiringIn14Days = activeBidders.filter((b) => isWithinDays(b.originalBidValidity, 14)).length;
  const bidsExpired = activeBidders.filter((b) => isPastDate(b.originalBidValidity)).length;

  const allQueries = bidders.flatMap((b) => b.data.queries ?? []);
  const pendingQueries = allQueries.filter((q) => q.status === 'Pending' || q.status === 'Overdue').length;
  const overdueQueries = allQueries.filter(
    (q) => !q.answeredDate && (daysUntil(q.receivedDate) ?? 0) <= -OVERDUE_QUERY_DAYS,
  ).length;
  const answered = allQueries.filter((q) => q.answeredDate);
  const avgQueryTurnaround = answered.length
    ? Math.round((answered.reduce((s, q) => s + daysBetween(q.receivedDate, q.answeredDate!), 0) / answered.length) * 10) / 10
    : 0;

  const totalBiddersInvited = bidders.length;
  const totalBidsReceived = bidders.filter(
    (b) => b.status !== 'Invited' && b.status !== 'No Bid' && b.status !== 'Disqualified',
  ).length;
  const conversionRate = totalBiddersInvited ? Math.round((totalBidsReceived / totalBiddersInvited) * 100) : 0;

  return {
    totalPackages: packages.length,
    packagesAtRisk,
    packagesCaution,
    bidsExpiringIn14Days,
    bidsExpired,
    pendingQueries,
    overdueQueries,
    avgQueryTurnaround,
    totalBiddersInvited,
    totalBidsReceived,
    conversionRate,
  };
}

/** A flat list of the at-risk signals — consumed by Atlas observation + dashboard pills. */
export interface ProcurementRiskSignal {
  packageId: string;
  packageName: string;
  bidderId?: string;
  bidderName?: string;
  severity: 'expired' | 'expiring' | 'no-bid' | 'overdue-query';
  message: string;
  daysLeft?: number;
}

export function collectProcurementRiskSignals(packages: ProcPackage[], bidders: ProcBidder[]): ProcurementRiskSignal[] {
  const signals: ProcurementRiskSignal[] = [];
  const pkgById = new Map(packages.map((p) => [p.id, p]));

  for (const b of bidders) {
    if (b.status === 'Non-Winning' || b.status === 'Disqualified' || b.status === 'No Bid') continue;
    const pkg = pkgById.get(b.packageId);
    if (!pkg) continue;
    const res = calculateBidderTrafficLight(b, pkg);
    if (res.status === 'green') continue;

    if (isPastDate(b.originalBidValidity)) {
      signals.push({ packageId: pkg.id, packageName: pkg.name, bidderId: b.id, bidderName: b.companyName,
        severity: 'expired', message: `${b.companyName}'s bid validity for "${pkg.name}" has expired` });
    } else if (isWithinDays(b.originalBidValidity, 14)) {
      const d = daysUntil(b.originalBidValidity) ?? 0;
      signals.push({ packageId: pkg.id, packageName: pkg.name, bidderId: b.id, bidderName: b.companyName,
        severity: 'expiring', daysLeft: d, message: `${b.companyName}'s bid for "${pkg.name}" expires in ${d} day${d === 1 ? '' : 's'}` });
    } else if (res.reason.includes('No bid received')) {
      signals.push({ packageId: pkg.id, packageName: pkg.name, bidderId: b.id, bidderName: b.companyName,
        severity: 'no-bid', message: `${b.companyName} did not submit a bid for "${pkg.name}" by close date` });
    }
  }

  for (const b of bidders) {
    const pkg = pkgById.get(b.packageId);
    if (!pkg) continue;
    for (const q of b.data.queries ?? []) {
      if (!q.answeredDate && (daysUntil(q.receivedDate) ?? 0) <= -OVERDUE_QUERY_DAYS) {
        signals.push({ packageId: pkg.id, packageName: pkg.name, bidderId: b.id, bidderName: b.companyName,
          severity: 'overdue-query', message: `Query Q${q.index} from ${b.companyName} on "${pkg.name}" is overdue` });
      }
    }
  }

  return signals;
}
