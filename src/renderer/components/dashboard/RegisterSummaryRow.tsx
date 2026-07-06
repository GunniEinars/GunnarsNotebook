/**
 * RegisterSummaryRow — Compact always-visible strip showing open counts
 * for every PM register. Distinct from PmBriefingWidget (which surfaces
 * alerts/urgency) — this shows steady-state totals so a PM can see the
 * overall load on each register at a glance without navigating away.
 *
 * Each pill is clickable and routes to the relevant register page.
 * Hides when all registers are empty (nothing yet created).
 */

import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  HelpCircle,
  FileText,
  ShieldAlert,
  Package,
  Send,
  Gavel,
  GitMerge,
} from 'lucide-react';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { DATA_CHANGED_EVENT } from '../../lib/toolExecutor';
import { toProcPackage, toProcBidder, calculateProcurementKPIs } from '../../lib/procurement';
import { toCoordInterface, toCoordMilestone, calculateInterfaceTrafficLight } from '../../lib/coordination';

interface RegisterCounts {
  rfisOpen: number;
  rfisOverdue: number;
  cosOpen: number;
  risksCritical: number;
  risksOpen: number;
  submittalsOverdue: number;
  submittalsPending: number;
  transmittalsStale: number;
  procPackages: number;
  procAtRisk: number;
  procExpiring: number;
  coordInterfaces: number;
  coordAtRisk: number; // interfaces computing to RED (blocked or overdue)
}

const OPEN_RFI_STATUSES = new Set(['draft', 'submitted', 'under_review']);
const STALE_MS = 14 * 24 * 60 * 60 * 1000;
const OPEN_CO_STATUSES = new Set(['draft', 'submitted', 'under_review', 'pending_approval']);
const PENDING_SUBMITTAL_STATUSES = new Set(['submitted', 'under_review', 'revise_resubmit']);

async function fetchCounts(): Promise<RegisterCounts> {
  const now = Date.now();
  const staleThreshold = now - STALE_MS;

  const [rfis, cos, risks, submittals, transmittals, procPkgs, procBids, coordIfs, coordMs] = await Promise.all([
    tauriAdapter.invoke<any[]>('rfi:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('co:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('risk:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('submittal:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('transmittal:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('procurementPackage:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('procurementBidder:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('coordinationInterface:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('coordinationMilestone:list', {}).catch(() => []),
  ]);

  const rfisOpen    = (rfis || []).filter((r: any) => OPEN_RFI_STATUSES.has(r.status)).length;
  const rfisOverdue = (rfis || []).filter((r: any) =>
    OPEN_RFI_STATUSES.has(r.status) && r.responseDue && r.responseDue < now
  ).length;

  const cosOpen = (cos || []).filter((c: any) => OPEN_CO_STATUSES.has(c.status)).length;

  const risksOpen     = (risks || []).filter((r: any) => r.status === 'open').length;
  const risksCritical = (risks || []).filter((r: any) =>
    r.status === 'open' && (r.risk_score ?? r.riskScore ?? 0) >= 15
  ).length;

  const submittalsPending = (submittals || []).filter((s: any) =>
    PENDING_SUBMITTAL_STATUSES.has(s.status)
  ).length;
  const submittalsOverdue = (submittals || []).filter((s: any) => {
    const due = s.due_date ?? s.dueDate;
    return due && due < now && PENDING_SUBMITTAL_STATUSES.has(s.status);
  }).length;

  const transmittalsStale = (transmittals || []).filter((t: any) =>
    t.status === 'sent' && t.sentDate && t.sentDate < staleThreshold
  ).length;

  const procPackagesList = (procPkgs || []).map((p) => toProcPackage(p));
  const procKpis = calculateProcurementKPIs(procPackagesList, (procBids || []).map(toProcBidder));

  const coordGateById = new Map((coordMs || []).map(toCoordMilestone).map((g: any) => [g.id, g]));
  const coordIfaces = (coordIfs || []).map((i: any) => toCoordInterface(i));
  const coordAtRisk = coordIfaces.filter((i: any) =>
    calculateInterfaceTrafficLight(i, i.milestoneId ? coordGateById.get(i.milestoneId) : null).status === 'red'
  ).length;

  return {
    rfisOpen, rfisOverdue,
    cosOpen,
    risksOpen, risksCritical,
    submittalsPending, submittalsOverdue,
    transmittalsStale,
    procPackages: procKpis.totalPackages,
    procAtRisk: procKpis.packagesAtRisk,
    procExpiring: procKpis.bidsExpiringIn14Days,
    coordInterfaces: coordIfaces.length,
    coordAtRisk,
  };
}

export function RegisterSummaryRow() {
  const navigate = useNavigate();
  const [counts, setCounts] = useState<RegisterCounts | null>(null);

  const refresh = useCallback(async () => {
    const result = await fetchCounts();
    setCounts(result);
  }, []);

  useEffect(() => {
    refresh();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const debounced = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(refresh, 600);
    };
    window.addEventListener(DATA_CHANGED_EVENT, debounced);
    return () => {
      window.removeEventListener(DATA_CHANGED_EVENT, debounced);
      if (timer) clearTimeout(timer);
    };
  }, [refresh]);

  if (!counts) return null;

  const total = counts.rfisOpen + counts.cosOpen + counts.risksOpen + counts.submittalsPending + counts.transmittalsStale + counts.procPackages + counts.coordInterfaces;
  if (total === 0) return null;

  return (
    <div className="flex flex-wrap gap-2 items-center" aria-label="Register summary">
      {/* RFIs */}
      {counts.rfisOpen > 0 && (
        <button
          onClick={() => navigate('/rfis')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-card hover:bg-muted/60 transition-colors text-xs font-medium group"
          title="Open RFIs"
        >
          <HelpCircle className="h-3.5 w-3.5 text-purple-400 shrink-0" />
          <span className="text-foreground/80 group-hover:text-foreground">{counts.rfisOpen} RFI{counts.rfisOpen !== 1 ? 's' : ''}</span>
          {counts.rfisOverdue > 0 && (
            <span className="ml-0.5 text-red-500 font-semibold">· {counts.rfisOverdue} overdue</span>
          )}
        </button>
      )}

      {/* Change Orders */}
      {counts.cosOpen > 0 && (
        <button
          onClick={() => navigate('/change-orders')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-card hover:bg-muted/60 transition-colors text-xs font-medium group"
          title="Open change orders"
        >
          <FileText className="h-3.5 w-3.5 text-blue-400 shrink-0" />
          <span className="text-foreground/80 group-hover:text-foreground">{counts.cosOpen} Change Order{counts.cosOpen !== 1 ? 's' : ''}</span>
        </button>
      )}

      {/* Risks */}
      {counts.risksOpen > 0 && (
        <button
          onClick={() => navigate('/risks')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-card hover:bg-muted/60 transition-colors text-xs font-medium group`}
          title="Open risks"
        >
          <ShieldAlert className={`h-3.5 w-3.5 shrink-0 ${counts.risksCritical > 0 ? 'text-red-500' : 'text-orange-400'}`} />
          <span className="text-foreground/80 group-hover:text-foreground">{counts.risksOpen} Risk{counts.risksOpen !== 1 ? 's' : ''}</span>
          {counts.risksCritical > 0 && (
            <span className="ml-0.5 text-red-500 font-semibold">· {counts.risksCritical} critical</span>
          )}
        </button>
      )}

      {/* Submittals */}
      {counts.submittalsPending > 0 && (
        <button
          onClick={() => navigate('/submittals')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-card hover:bg-muted/60 transition-colors text-xs font-medium group"
          title="Pending submittals"
        >
          <Package className="h-3.5 w-3.5 text-teal-400 shrink-0" />
          <span className="text-foreground/80 group-hover:text-foreground">{counts.submittalsPending} Submittal{counts.submittalsPending !== 1 ? 's' : ''}</span>
          {counts.submittalsOverdue > 0 && (
            <span className="ml-0.5 text-amber-500 font-semibold">· {counts.submittalsOverdue} overdue</span>
          )}
        </button>
      )}

      {/* Transmittals */}
      {counts.transmittalsStale > 0 && (
        <button
          onClick={() => navigate('/transmittals')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-card hover:bg-muted/60 transition-colors text-xs font-medium group"
          title="Transmittals sent 14+ days ago with no acknowledged response"
        >
          <Send className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
          <span className="text-foreground/80 group-hover:text-foreground">{counts.transmittalsStale} Stale Transmittal{counts.transmittalsStale !== 1 ? 's' : ''}</span>
        </button>
      )}

      {/* Procurement (tendering) */}
      {counts.procPackages > 0 && (
        <button
          onClick={() => navigate('/procurement')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-card hover:bg-muted/60 transition-colors text-xs font-medium group"
          title="Tender packages — at-risk packages and bids expiring within 14 days"
        >
          <Gavel className={`h-3.5 w-3.5 shrink-0 ${counts.procAtRisk > 0 ? 'text-red-500' : 'text-indigo-400'}`} />
          <span className="text-foreground/80 group-hover:text-foreground">{counts.procPackages} Package{counts.procPackages !== 1 ? 's' : ''}</span>
          {counts.procAtRisk > 0 && (
            <span className="ml-0.5 text-red-500 font-semibold">· {counts.procAtRisk} at risk</span>
          )}
          {counts.procAtRisk === 0 && counts.procExpiring > 0 && (
            <span className="ml-0.5 text-amber-500 font-semibold">· {counts.procExpiring} expiring</span>
          )}
        </button>
      )}

      {/* Design coordination (Samræming) */}
      {counts.coordInterfaces > 0 && (
        <button
          onClick={() => navigate('/coordination')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-card hover:bg-muted/60 transition-colors text-xs font-medium group"
          title="Þverfagleg samræming — tengingar sem eru stopp eða á eftir áætlun"
        >
          <GitMerge className={`h-3.5 w-3.5 shrink-0 ${counts.coordAtRisk > 0 ? 'text-red-500' : 'text-indigo-400'}`} />
          <span className="text-foreground/80 group-hover:text-foreground">{counts.coordInterfaces} Samræming</span>
          {counts.coordAtRisk > 0 && (
            <span className="ml-0.5 text-red-500 font-semibold">· {counts.coordAtRisk} í hættu</span>
          )}
        </button>
      )}
    </div>
  );
}
