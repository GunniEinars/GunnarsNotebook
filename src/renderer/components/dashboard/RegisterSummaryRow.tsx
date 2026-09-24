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
import { useTranslation } from 'react-i18next';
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
import { isOpenRisk, isCriticalOpenRisk } from '../../lib/riskStatus';
import { isAwaitingResponse, isOverdueRfi } from '../../lib/rfiStatus';
import { isOverdueSubmittal } from '../../lib/registerStatus';
import { parkedProjectIds, partitionByProjectVisibility } from '../../lib/projectVisibility';
import { useProjectVisibilityStore } from '../../store/useProjectVisibilityStore';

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

const STALE_MS = 14 * 24 * 60 * 60 * 1000;
const OPEN_CO_STATUSES = new Set(['draft', 'submitted', 'under_review', 'pending_approval']);
const PENDING_SUBMITTAL_STATUSES = new Set(['submitted', 'under_review', 'revise_resubmit']);

async function fetchCounts(showParked: boolean): Promise<RegisterCounts> {
  const now = Date.now();
  const staleThreshold = now - STALE_MS;

  const [rfisAll, cosAll, risksAll, submittalsAll, transmittalsAll, procPkgsAll, procBids, coordIfsAll, coordMs, projects] = await Promise.all([
    tauriAdapter.invoke<any[]>('rfi:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('co:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('risk:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('submittal:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('transmittal:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('procurementPackage:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('procurementBidder:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('coordinationInterface:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('coordinationMilestone:list', {}).catch(() => []),
    tauriAdapter.invoke<any[]>('project:list', undefined).catch(() => []),
  ]);

  // Frozen/closed projects are set aside here exactly as on the registers the
  // pills link to — a pill counting rows the register then hides would be two
  // screens disagreeing about the same data.
  const parked = parkedProjectIds(projects || []);
  const inView = (rows: any[] | null | undefined): any[] =>
    partitionByProjectVisibility(rows ?? [], (r: any) => r.projectId ?? r.project_id, parked, { showParked }).visible;
  const rfis = inView(rfisAll);
  const cos = inView(cosAll);
  const risks = inView(risksAll);
  const submittals = inView(submittalsAll);
  const transmittals = inView(transmittalsAll);
  const procPkgs = inView(procPkgsAll);
  const coordIfs = inView(coordIfsAll);
  const procPkgIds = new Set(procPkgs.map((p: any) => p.id));

  // The shared predicates: the hand-rolled open set here missed the legacy
  // `open`/`pending` rows `rfiStatus.ts` still counts as awaiting an answer.
  const rfisOpen    = rfis.filter((r: any) => isAwaitingResponse(r)).length;
  const rfisOverdue = rfis.filter((r: any) => isOverdueRfi(r, now)).length;

  const cosOpen = (cos || []).filter((c: any) => OPEN_CO_STATUSES.has(c.status)).length;

  const risksOpen     = (risks || []).filter(isOpenRisk).length;
  const risksCritical = (risks || []).filter(isCriticalOpenRisk).length;

  const submittalsPending = (submittals || []).filter((s: any) =>
    PENDING_SUBMITTAL_STATUSES.has(s.status)
  ).length;
  const submittalsOverdue = submittals.filter((s: any) =>
    isOverdueSubmittal({ ...s, dueDate: s.due_date ?? s.dueDate }, now)
  ).length;

  const transmittalsStale = (transmittals || []).filter((t: any) =>
    t.status === 'sent' && t.sentDate && t.sentDate < staleThreshold
  ).length;

  const procPackagesList = (procPkgs || []).map((p) => toProcPackage(p));
  const procKpis = calculateProcurementKPIs(
    procPackagesList,
    (procBids || []).filter((b: any) => procPkgIds.has(b.packageId ?? b.package_id)).map(toProcBidder),
  );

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
  const { t } = useTranslation(['dashboard']);
  const navigate = useNavigate();
  const [counts, setCounts] = useState<RegisterCounts | null>(null);

  const showParked = useProjectVisibilityStore((s) => s.showParked);
  const refresh = useCallback(async () => {
    const result = await fetchCounts(showParked);
    setCounts(result);
  }, [showParked]);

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
    <div className="flex flex-wrap gap-2 items-center" aria-label={t('dashboard:registerSummaryAriaLabel')}>
      {/* RFIs */}
      {counts.rfisOpen > 0 && (
        <button
          onClick={() => navigate('/rfis')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-card hover:bg-muted/60 transition-colors text-xs font-medium group"
          title={t('dashboard:openRfisTooltip')}
        >
          <HelpCircle className="h-3.5 w-3.5 text-purple-400 shrink-0" />
          <span className="text-foreground/80 group-hover:text-foreground">{counts.rfisOpen === 1 ? t('dashboard:rfiCountOne', { n: counts.rfisOpen }) : t('dashboard:rfiCountOther', { n: counts.rfisOpen })}</span>
          {counts.rfisOverdue > 0 && (
            <span className="ml-0.5 text-red-500 font-semibold">· {counts.rfisOverdue === 1 ? t('dashboard:overdueRfiOne', { n: counts.rfisOverdue }) : t('dashboard:overdueRfiOther', { n: counts.rfisOverdue })}</span>
          )}
        </button>
      )}

      {/* Change Orders */}
      {counts.cosOpen > 0 && (
        <button
          onClick={() => navigate('/change-orders')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-card hover:bg-muted/60 transition-colors text-xs font-medium group"
          title={t('dashboard:openChangeOrdersTooltip')}
        >
          <FileText className="h-3.5 w-3.5 text-blue-400 shrink-0" />
          <span className="text-foreground/80 group-hover:text-foreground">{counts.cosOpen === 1 ? t('dashboard:changeOrderCountOne', { n: counts.cosOpen }) : t('dashboard:changeOrderCountOther', { n: counts.cosOpen })}</span>
        </button>
      )}

      {/* Risks */}
      {counts.risksOpen > 0 && (
        <button
          onClick={() => navigate('/risks')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-card hover:bg-muted/60 transition-colors text-xs font-medium group`}
          title={t('dashboard:openRisksTooltip')}
        >
          <ShieldAlert className={`h-3.5 w-3.5 shrink-0 ${counts.risksCritical > 0 ? 'text-red-500' : 'text-orange-400'}`} />
          <span className="text-foreground/80 group-hover:text-foreground">{counts.risksOpen === 1 ? t('dashboard:riskCountOne', { n: counts.risksOpen }) : t('dashboard:riskCountOther', { n: counts.risksOpen })}</span>
          {counts.risksCritical > 0 && (
            <span className="ml-0.5 text-red-500 font-semibold">· {t('dashboard:criticalCountSuffix', { n: counts.risksCritical })}</span>
          )}
        </button>
      )}

      {/* Submittals */}
      {counts.submittalsPending > 0 && (
        <button
          onClick={() => navigate('/submittals')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-card hover:bg-muted/60 transition-colors text-xs font-medium group"
          title={t('dashboard:pendingSubmittalsTooltip')}
        >
          <Package className="h-3.5 w-3.5 text-teal-400 shrink-0" />
          <span className="text-foreground/80 group-hover:text-foreground">{counts.submittalsPending === 1 ? t('dashboard:submittalCountOne', { n: counts.submittalsPending }) : t('dashboard:submittalCountOther', { n: counts.submittalsPending })}</span>
          {counts.submittalsOverdue > 0 && (
            <span className="ml-0.5 text-amber-500 font-semibold">· {counts.submittalsOverdue === 1 ? t('dashboard:overdueSubmittalOne', { n: counts.submittalsOverdue }) : t('dashboard:overdueSubmittalOther', { n: counts.submittalsOverdue })}</span>
          )}
        </button>
      )}

      {/* Transmittals */}
      {counts.transmittalsStale > 0 && (
        <button
          onClick={() => navigate('/transmittals')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-card hover:bg-muted/60 transition-colors text-xs font-medium group"
          title={t('dashboard:staleTransmittalsTooltipAlt')}
        >
          <Send className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
          <span className="text-foreground/80 group-hover:text-foreground">{counts.transmittalsStale === 1 ? t('dashboard:staleTransmittalCountOne', { n: counts.transmittalsStale }) : t('dashboard:staleTransmittalCountOther', { n: counts.transmittalsStale })}</span>
        </button>
      )}

      {/* Procurement (tendering) */}
      {counts.procPackages > 0 && (
        <button
          onClick={() => navigate('/procurement')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border bg-card hover:bg-muted/60 transition-colors text-xs font-medium group"
          title={t('dashboard:tenderPackagesTooltip')}
        >
          <Gavel className={`h-3.5 w-3.5 shrink-0 ${counts.procAtRisk > 0 ? 'text-red-500' : 'text-indigo-400'}`} />
          <span className="text-foreground/80 group-hover:text-foreground">{counts.procPackages === 1 ? t('dashboard:packageCountOne', { n: counts.procPackages }) : t('dashboard:packageCountOther', { n: counts.procPackages })}</span>
          {counts.procAtRisk > 0 && (
            <span className="ml-0.5 text-red-500 font-semibold">· {t('dashboard:atRiskCountLabel', { n: counts.procAtRisk })}</span>
          )}
          {counts.procAtRisk === 0 && counts.procExpiring > 0 && (
            <span className="ml-0.5 text-amber-500 font-semibold">· {t('dashboard:expiringCountLabel', { n: counts.procExpiring })}</span>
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
