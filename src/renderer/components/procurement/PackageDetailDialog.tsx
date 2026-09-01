/**
 * PackageDetailDialog — full detail view for a procurement package.
 *
 * Shows the package, its live traffic-light, Atlas chain suggestions (bid-expiry→Risk,
 * award→contract Task), package addenda, and per-bidder queries + clarifications.
 * Edits to addenda/queries/clarifications persist the whole `data` JSON blob via the
 * procurement IPC and emit DATA_CHANGED so the register + Atlas re-observe.
 */

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Gavel, Loader2 } from 'lucide-react';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '../ui/dialog';
import { useToast } from '../ui/toast';
import { ipc } from '../../lib/ipc';
import { emitDataChanged } from '../../lib/toolExecutor';
import { getProcurementChainSuggestions } from '../../lib/registerChainService';
import { ChainSuggestionBanner } from '../registers/ChainSuggestionBanner';
import {
  toProcPackage, toProcBidder, calculatePackageTrafficLight, calculateBidderTrafficLight,
  TRAFFIC_LIGHT_CLASS, type ProcPackage, type ProcBidder, type Addendum,
} from '../../lib/procurement';
import { AddendaManager } from './AddendaManager';
import { BidderItemsManager } from './BidderItemsManager';

const TL_DOT: Record<string, string> = { red: 'bg-red-500', yellow: 'bg-amber-500', green: 'bg-green-500' };

// Mirrors the label-key maps in ProcurementRegister.tsx — package/bidder status
// values are stable English data constants, only the display label translates.
const PACKAGE_STATUS_LABEL_KEY: Record<string, string> = {
  Planning: 'registers:procPkgStatusPlanning', 'Pre-Bid': 'registers:procPkgStatusPreBid',
  Bidding: 'registers:procPkgStatusBidding', Evaluation: 'registers:procPkgStatusEvaluation',
  Award: 'registers:procPkgStatusAward', Contract: 'registers:procPkgStatusContract',
  Complete: 'registers:procPkgStatusComplete', 'On Hold': 'registers:procPkgStatusOnHold',
  Cancelled: 'registers:procPkgStatusCancelled',
};
const BIDDER_STATUS_LABEL_KEY: Record<string, string> = {
  Invited: 'registers:procBidderStatusInvited', Confirmed: 'registers:procBidderStatusConfirmed',
  'No Bid': 'registers:procBidderStatusNoBid', Submitted: 'registers:procBidderStatusSubmitted',
  'Under Evaluation': 'registers:procBidderStatusUnderEvaluation', Shortlisted: 'registers:procBidderStatusShortlisted',
  Winning: 'registers:procBidderStatusWinning', 'Non-Winning': 'registers:procBidderStatusNonWinning',
  Disqualified: 'registers:procBidderStatusDisqualified',
};

export function PackageDetailDialog({
  packageId, open, onOpenChange,
}: {
  packageId: string | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const toast = useToast();
  const { t } = useTranslation(['registers', 'common']);
  const [pkg, setPkg] = useState<ProcPackage | null>(null);
  const [bidders, setBidders] = useState<ProcBidder[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!packageId) return;
    try {
      setLoading(true);
      const [pkgWire, bidWire] = await Promise.all([
        ipc.procurement.package.get(packageId),
        ipc.procurement.bidder.list({ packageId }),
      ]);
      setPkg(pkgWire ? toProcPackage(pkgWire) : null);
      setBidders((bidWire || []).map(toProcBidder));
    } catch { toast.error(t('registers:loadPackageFailed')); }
    finally { setLoading(false); }
  }, [packageId, t]);

  useEffect(() => { if (open && packageId) load(); }, [open, packageId, load]);

  const saveAddenda = async (addenda: Addendum[]) => {
    if (!pkg) return;
    try {
      await ipc.procurement.package.update(pkg.id, { data: { ...pkg.data, addenda } as any });
      emitDataChanged({ type: 'procurement', action: 'update', id: pkg.id, projectId: pkg.projectId });
      await load();
    } catch (e) { toast.error(t('registers:submittalFailedToast', { error: e })); }
  };

  const saveBidderData = async (bidder: ProcBidder, patch: Record<string, any>) => {
    try {
      await ipc.procurement.bidder.update(bidder.id, { data: { ...bidder.data, ...patch } as any });
      emitDataChanged({ type: 'procurement', action: 'update', id: bidder.id, projectId: bidder.projectId });
      await load();
    } catch (e) { toast.error(t('registers:submittalFailedToast', { error: e })); }
  };

  const tl = pkg ? calculatePackageTrafficLight(pkg, bidders) : null;
  const chainSuggestions = pkg ? getProcurementChainSuggestions(pkg, bidders) : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[760px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Gavel className="h-5 w-5 text-primary" />
            {pkg ? `${pkg.packageNo ? pkg.packageNo + ' — ' : ''}${pkg.name}` : t('registers:packageFallbackTitle')}
          </DialogTitle>
        </DialogHeader>

        {loading || !pkg ? (
          <div className="flex items-center justify-center py-10 text-muted-foreground text-sm gap-2">
            <Loader2 className="h-4 w-4 animate-spin" /> {t('common:loading')}
          </div>
        ) : (
          <div className="space-y-4">
            {/* Header meta + traffic light */}
            <div className="flex items-center gap-2 flex-wrap text-xs">
              <span className="rounded-full px-2 py-0.5 border bg-muted/50">{t(PACKAGE_STATUS_LABEL_KEY[pkg.status] ?? pkg.status)}</span>
              <span className="text-muted-foreground">{pkg.category}{pkg.respLead ? ` · ${pkg.respLead}` : ''}</span>
              {tl && (
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 border ${TRAFFIC_LIGHT_CLASS[tl.status]}`}>
                  <span className={`h-2 w-2 rounded-full ${TL_DOT[tl.status]}`} />{tl.reason}
                </span>
              )}
            </div>

            {/* Atlas chain suggestions */}
            {chainSuggestions.length > 0 && (
              <ChainSuggestionBanner suggestions={chainSuggestions} onExecuted={() => load()} />
            )}

            {/* Addenda */}
            <div className="rounded-lg border p-3">
              <AddendaManager addenda={pkg.data.addenda || []} onChange={saveAddenda} />
            </div>

            {/* Bidders with queries + clarifications */}
            <div className="space-y-3">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                {t('registers:biddersHeadingCount', { n: bidders.length })}
              </div>
              {bidders.length === 0 ? (
                <div className="text-xs text-muted-foreground py-2">{t('registers:noBiddersAddFromRegister')}</div>
              ) : (
                bidders.map((b) => {
                  const btl = calculateBidderTrafficLight(b, pkg);
                  return (
                    <div key={b.id} className="rounded-lg border p-3 space-y-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-sm">{b.companyName}</span>
                        <span className="text-xs text-muted-foreground">{t(BIDDER_STATUS_LABEL_KEY[b.status] ?? b.status)}</span>
                        <span className={`inline-flex items-center gap-1 text-xs ${btl.status === 'red' ? 'text-red-500' : btl.status === 'yellow' ? 'text-amber-500' : 'text-green-600'}`}>
                          <span className={`h-2 w-2 rounded-full ${TL_DOT[btl.status]}`} />{btl.reason}
                        </span>
                      </div>
                      <BidderItemsManager
                        kind="query"
                        items={b.data.queries || []}
                        onChange={(next) => saveBidderData(b, { queries: next })}
                      />
                      <BidderItemsManager
                        kind="clarification"
                        items={b.data.clarifications || []}
                        onChange={(next) => saveBidderData(b, { clarifications: next })}
                      />
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
