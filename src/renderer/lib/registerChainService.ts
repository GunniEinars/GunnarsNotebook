/**
 * Register Chain Service — inter-register intelligence.
 *
 * Defines the logical chains between registers:
 *   RFI answered + cost impact → Change Order should be raised
 *   RFI overdue >14d           → Risk should be logged
 *   Risk critical (≥15)        → Mitigation Task should exist
 *   Risk high (≥9)             → Risk should have an owner + mitigation note
 *   Change Order approved      → Update Tímayfirlit note
 *   Email intel action_required→ Raise as RFI or Task
 *
 * Each rule returns a ChainSuggestion that the UI renders as a banner.
 * Atlas planning layer also imports this to add chain-awareness to its prompt.
 */

import { tauriAdapter } from './tauriAdapter';
import { emitDataChanged } from './toolExecutor';
import { formatDate } from './dateFormat';
import { isOpenRisk } from './riskStatus';
import { formatCurrency } from './currencyFormat';
import { isActionableEmail, isUrgentEmail } from './emailStatus';
import { isAwaitingResponse } from './rfiStatus';

// ── Types ─────────────────────────────────────────────────────────────────────

export type ChainAction =
  | 'create_change_order'
  | 'create_rfi'
  | 'create_task'
  | 'create_risk'
  | 'update_risk'
  | 'create_note'
  | 'create_cost_estimate';

export type ChainUrgency = 'immediate' | 'suggested' | 'optional';

export interface ChainSuggestion {
  id: string;
  action: ChainAction;
  title: string;
  description: string;
  urgency: ChainUrgency;
  /** Pre-filled args for the create call */
  prefill: Record<string, any>;
}

// ── Chain rule evaluators ─────────────────────────────────────────────────────

/** Evaluate chain suggestions for an RFI. */
export function getRfiChainSuggestions(rfi: any): ChainSuggestion[] {
  const suggestions: ChainSuggestion[] = [];
  const now = Date.now();

  // Rule 1: RFI answered + cost impact → Create Change Order
  if ((rfi.status === 'answered' || rfi.status === 'closed') && rfi.costImpact) {
    const rfiRef = rfi.rfiNo || rfi.rfiNumber || '';
    const raisedDate = rfi.dateRaised ? formatDate(rfi.dateRaised) : '';
    const answeredDate = rfi.answeredAt ? formatDate(rfi.answeredAt) : '';

    // Build a rich CO description pre-populated with all RFI context a PM needs
    const descriptionLines = [
      `Change Order arising from ${rfiRef ? 'RFI ' + rfiRef : 'RFI'}: ${rfi.subject}.`,
      '',
      `**RFI Reference:** ${rfiRef || '—'}`,
      raisedDate   ? `**Date Raised:** ${raisedDate}` : null,
      answeredDate ? `**Date Answered:** ${answeredDate}` : null,
      rfi.sentTo   ? `**Sent To:** ${rfi.sentTo}` : null,
      rfi.specRef  ? `**Spec/Contract Reference:** ${rfi.specRef}` : null,
      '',
      `**RFI Question:** ${rfi.description || rfi.question || '(see RFI record)'}`,
      '',
      `**RFI Response:** ${rfi.answer || rfi.response || '(see RFI record)'}`,
      rfi.costNote ? `\n**Cost Note:** ${rfi.costNote}` : null,
    ].filter(Boolean).join('\n');

    suggestions.push({
      id: `rfi_co_${rfi.id}`,
      action: 'create_change_order',
      title: 'Create Change Order',
      description: `This RFI has a cost/programme impact (${rfi.costImpact > 0 ? '+' : ''}${formatCurrency(rfi.costImpact)}) — a formal Change Order should be raised.`,
      urgency: 'immediate',
      prefill: {
        title: `CO${rfiRef ? ` — RFI ${rfiRef}` : ''}: ${rfi.subject}`,
        description: descriptionLines,
        coType: 'addition',
        status: 'draft',
        costImpact: rfi.costImpact,      // numeric field — pre-fills the CO cost impact box
        contractRef: rfi.specRef || '',  // spec clause already in the CO form
        linkedRfiId: rfi.id,
        projectId: rfi.projectId,
        raisedBy: rfi.raisedBy || '',
        submittedTo: rfi.sentTo || '',
      },
    });
  }

  // Rule 2: RFI overdue >14 days → Create Risk
  if (isAwaitingResponse(rfi) && rfi.responseDue) {
    const daysOverdue = Math.floor((now - rfi.responseDue) / 86_400_000);
    if (daysOverdue > 14) {
      suggestions.push({
        id: `rfi_risk_${rfi.id}`,
        action: 'create_risk',
        title: 'Escalate as Schedule Risk',
        description: `RFI has been unanswered for ${daysOverdue} days — this is a schedule and cost risk.`,
        urgency: 'suggested',
        prefill: {
          title: `RFI response delay: ${rfi.subject}`,
          description: `${rfi.rfiNo ? 'RFI ' + rfi.rfiNo : 'RFI'} sent to ${rfi.sentTo || 'consultant'} has been unanswered for ${daysOverdue} days. Outstanding since: ${formatDate(rfi.dateRaised || rfi.responseDue - 14 * 86_400_000)}`,
          category: 'schedule',
          likelihood: daysOverdue > 30 ? 5 : 4,
          impact: 3,
          status: 'open',
          projectId: rfi.projectId,
        },
      });
    }
  }

  // Rule 3: RFI answered but no cost impact noted → remind to review
  if (rfi.status === 'answered' && !rfi.costImpact && rfi.response) {
    suggestions.push({
      id: `rfi_review_${rfi.id}`,
      action: 'create_note',
      title: 'Log Resolution Note',
      description: 'Record the RFI resolution and any scope implications for the project file.',
      urgency: 'optional',
      prefill: {
        title: `RFI Resolution: ${rfi.subject}`,
        content: `RFI ${rfi.rfiNo || ''} — ${rfi.subject}\n\nResponse: ${rfi.response}\n\nResolved: ${formatDate(Date.now())}`,
        projectId: rfi.projectId,
      },
    });
  }

  return suggestions;
}

/** Evaluate chain suggestions for a Risk. */
export function getRiskChainSuggestions(risk: any): ChainSuggestion[] {
  const suggestions: ChainSuggestion[] = [];
  const score = risk.riskScore ?? (risk.likelihood || 1) * (risk.impact || 1);

  if (!isOpenRisk(risk)) return suggestions;

  // Rule: Critical risk (≥15) → Create mitigation task
  if (score >= 15) {
    suggestions.push({
      id: `risk_task_${risk.id}`,
      action: 'create_task',
      title: 'Create Mitigation Task',
      description: 'Critical risk — a formal mitigation action should be assigned and tracked.',
      urgency: 'immediate',
      prefill: {
        title: `Mitigate: ${risk.title}`,
        description: `Risk mitigation action.\n\nRisk: ${risk.description || risk.title}\n${risk.mitigation ? '\nMitigation plan: ' + risk.mitigation : '\nMitigation plan: (to be defined)'}`,
        priority: 'high',
        status: 'todo',
        projectId: risk.projectId,
        tags: ['Safety', 'Risk'],
      },
    });
  }

  // Rule: High risk (≥9) with no mitigation defined
  if (score >= 9 && score < 15 && !risk.mitigation) {
    suggestions.push({
      id: `risk_mitigation_${risk.id}`,
      action: 'update_risk',
      title: 'Define Mitigation Plan',
      description: 'High risk with no mitigation plan — add one to reduce exposure.',
      urgency: 'suggested',
      prefill: {
        id: risk.id,
        mitigation: '(define mitigation actions)',
      },
    });
  }

  return suggestions;
}

/** Evaluate chain suggestions for an Email Intel item. */
export function getEmailChainSuggestions(email: any): ChainSuggestion[] {
  const suggestions: ChainSuggestion[] = [];
  if (!isActionableEmail(email.urgency)) return suggestions;

  // Rule: action_required email → raise as RFI
  suggestions.push({
    id: `email_rfi_${email.id}`,
    action: 'create_rfi',
    title: 'Raise as RFI',
    description: 'This email requires a formal answer — create an RFI to track the response.',
    urgency: 'suggested',
    prefill: {
      subject: email.subject,
      question: email.summary || email.rawText?.slice(0, 300) || '',
      raisedBy: email.senderName || '',
      sentTo: '',
      priority: isUrgentEmail(email.urgency) ? 'high' : 'medium',
      projectId: email.projectId,
    },
  });

  return suggestions;
}

/** Evaluate chain suggestions for a Change Order. */
export function getChangeOrderChainSuggestions(co: any): ChainSuggestion[] {
  const suggestions: ChainSuggestion[] = [];

  // Rule: CO/Tilkynning pending a client decision > 14 days → chase the client.
  // An unconfirmed variation is unbilled revenue + open scope. Turns "it's just
  // sitting there" into a concrete, dated follow-up task the PM can action.
  const isPendingClient = co.status === 'submitted' || co.status === 'under_review';
  if (isPendingClient && co.dateRaised) {
    const daysWaiting = Math.floor((Date.now() - co.dateRaised) / 86_400_000);
    if (daysWaiting >= 14) {
      const ref = co.coNumber || `#${String(co.id).slice(0, 6)}`;
      const valueStr = typeof co.costImpact === 'number' && co.costImpact !== 0
        ? ` (${co.costImpact > 0 ? '+' : ''}${formatCurrency(co.costImpact)})`
        : '';
      suggestions.push({
        id: `co_followup_${co.id}`,
        action: 'create_task',
        title: 'Chase client for sign-off',
        description: `Awaiting a client decision for ${daysWaiting} days${valueStr}. Create a dated follow-up task — unconfirmed variations are revenue + scope risk.`,
        urgency: daysWaiting >= 30 ? 'immediate' : 'suggested',
        prefill: {
          title: `CO ${ref} follow-up — chase client sign-off`,
          description: `Follow up with the client on Change Order "${co.title}"${valueStr}, submitted ${daysWaiting} days ago with no decision.\n\nConfirm approval status and the expected sign-off date.`,
          priority: daysWaiting >= 30 ? 'high' : 'medium',
          status: 'todo',
          projectId: co.projectId,
          dueDate: Date.now() + 3 * 86_400_000, // nudge: due in 3 days
          tags: ['Change Order', 'Follow-up'],
        },
      });
    }
  }

  // Rule: CO approved → log in Tímayfirlit note
  if (co.status === 'approved' || co.status === 'issued') {
    suggestions.push({
      id: `co_note_${co.id}`,
      action: 'create_note',
      title: 'Log to Project Budget',
      description: 'Record this approved Change Order against the project budget in the finance tracker.',
      urgency: 'suggested',
      prefill: {
        title: `Approved CO: ${co.coNumber ? co.coNumber + ' — ' : ''}${co.title}`,
        content: `Change Order approved.\n\nTitle: ${co.title}\nType: ${co.coType || 'N/A'}\nCost impact: ${co.costImpact ? formatCurrency(co.costImpact) : 'None'}\nSchedule impact: ${co.scheduleImpactDays ? co.scheduleImpactDays + ' days' : 'None'}\n\nUpdate Samningsáætlun in Tímayfirlit accordingly.`,
        projectId: co.projectId,
      },
    });
  }

  return suggestions;
}

/**
 * Evaluate chain suggestions for an analyzed Site Photo.
 *
 * Turns passive documentation into action:
 *   - safety concern (high/critical) → Risk
 *   - quality issue (major/moderate) → mitigation Task
 *   - receipt data                   → Cost Estimate entry (finance)
 */
export function getPhotoChainSuggestions(photo: any): ChainSuggestion[] {
  const suggestions: ChainSuggestion[] = [];
  const a = photo?.aiAnalysis;
  if (!a) return suggestions;
  const projectId = photo.projectId;
  const photoRef = photo.caption || photo.fileName || 'site photo';

  // Safety concerns → Risk
  for (let i = 0; i < (a.safetyConcerns?.length ?? 0); i++) {
    const c = a.safetyConcerns[i];
    if (!['high', 'critical'].includes(c.severity)) continue;
    suggestions.push({
      id: `photo_risk_${photo.id}_${i}`,
      action: 'create_risk',
      title: `Log Safety Risk: ${c.type}`,
      description: `${c.severity === 'critical' ? 'Critical' : 'High'} safety concern detected in ${photoRef}.`,
      urgency: c.severity === 'critical' ? 'immediate' : 'suggested',
      prefill: {
        title: `Safety: ${c.type}`,
        description: `${c.description}${c.recommendation ? `\n\nRecommendation: ${c.recommendation}` : ''}${c.location ? `\nLocation: ${c.location}` : ''}\n\nSource: site photo "${photoRef}".`,
        category: 'safety',
        likelihood: c.severity === 'critical' ? 4 : 3,
        impact: c.severity === 'critical' ? 5 : 4,
        status: 'open',
        projectId,
      },
    });
  }

  // Quality issues → mitigation Task
  for (let i = 0; i < (a.qualityIssues?.length ?? 0); i++) {
    const q = a.qualityIssues[i];
    if (!['moderate', 'major'].includes(q.severity)) continue;
    suggestions.push({
      id: `photo_task_${photo.id}_${i}`,
      action: 'create_task',
      title: `Create Fix Task: ${q.type}`,
      description: `${q.severity === 'major' ? 'Major' : 'Moderate'} quality issue detected in ${photoRef}.`,
      urgency: q.severity === 'major' ? 'immediate' : 'suggested',
      prefill: {
        title: `Fix: ${q.type}`,
        description: `${q.description}${q.recommendation ? `\n\nRecommendation: ${q.recommendation}` : ''}\n\nSource: site photo "${photoRef}".`,
        priority: q.severity === 'major' ? 'high' : 'medium',
        status: 'todo',
        projectId,
        tags: ['Quality', 'Site'],
      },
    });
  }

  // Receipt → Cost Estimate (finance)
  if (a.receiptData && (a.receiptData.total || (a.receiptData.lineItems?.length ?? 0) > 0)) {
    const r = a.receiptData;
    const grandTotal = parseAmount(r.total);
    suggestions.push({
      id: `photo_cost_${photo.id}`,
      action: 'create_cost_estimate',
      title: 'Log Receipt to Costs',
      description: `Record this ${r.vendor ? r.vendor + ' ' : ''}receipt${r.total ? ` (${r.total})` : ''} against the project budget.`,
      urgency: 'suggested',
      prefill: {
        projectId,
        title: `Receipt: ${r.vendor || photoRef}${r.date ? ` (${r.date})` : ''}`,
        grandTotal,
        sheetCount: 1,
        rowCount: r.lineItems?.length ?? 0,
        itemCount: r.lineItems?.length ?? 0,
        dataJson: JSON.stringify({ vendor: r.vendor, date: r.date, total: r.total, currency: r.currency, taxAmount: r.taxAmount, paymentMethod: r.paymentMethod, lineItems: r.lineItems ?? [] }),
        notes: `Captured from site photo "${photoRef}".`,
        version: 1,
      },
    });
  }

  return suggestions;
}

/** Parse a currency string ("1.234 kr", "$1,234.50") to a number; 0 if unparseable. */
function parseAmount(raw?: string): number {
  if (!raw) return 0;
  // Keep digits, separators; drop currency symbols/spaces/letters
  const cleaned = raw.replace(/[^\d.,]/g, '');
  if (!cleaned) return 0;
  // Heuristic: if both . and , present, the LAST one is the decimal sep
  let normalized = cleaned;
  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');
  if (lastDot !== -1 && lastComma !== -1) {
    const decimalSep = lastDot > lastComma ? '.' : ',';
    const thousandSep = decimalSep === '.' ? ',' : '.';
    normalized = cleaned.split(thousandSep).join('').replace(decimalSep, '.');
  } else if (lastComma !== -1) {
    // Only commas — treat as thousands unless it looks like a decimal (e.g. "12,50")
    const parts = cleaned.split(',');
    normalized = parts.length === 2 && parts[1].length <= 2 ? cleaned.replace(',', '.') : cleaned.split(',').join('');
  } else {
    // Only dots — treat as thousands unless decimal-like
    const parts = cleaned.split('.');
    normalized = parts.length === 2 && parts[1].length <= 2 ? cleaned : cleaned.split('.').join('');
  }
  const n = parseFloat(normalized);
  return isNaN(n) ? 0 : Math.round(n);
}

/**
 * Evaluate chain suggestions for a procurement package + its bidders.
 * Turns the tender lifecycle into action:
 *   - bid validity expired/expiring → Risk (commercial/schedule exposure)
 *   - recommended winner but not yet contracted → Task (contract + letters of regret)
 */
export function getProcurementChainSuggestions(pkg: any, bidders: any[]): ChainSuggestion[] {
  const suggestions: ChainSuggestion[] = [];
  const now = Date.now();
  const DAY = 86_400_000;
  const active = (bidders || []).filter(
    (b) => !['No Bid', 'Non-Winning', 'Disqualified'].includes(b.status),
  );

  // Rule 1: worst bid validity ≤14d (or expired) → log a commercial risk
  let worst: { b: any; days: number } | null = null;
  for (const b of active) {
    if (b.originalBidValidity == null) continue;
    const days = Math.floor((b.originalBidValidity - now) / DAY);
    if (days <= 14 && (worst === null || days < worst.days)) worst = { b, days };
  }
  if (worst) {
    const expired = worst.days < 0;
    const until = formatDate(worst.b.originalBidValidity);
    suggestions.push({
      id: `proc_risk_${pkg.id}`,
      action: 'create_risk',
      title: expired ? 'Log Bid Expiry Risk' : 'Log Bid Validity Risk',
      description: expired
        ? `${worst.b.companyName}'s bid validity for "${pkg.name}" has expired — the package may need re-tendering.`
        : `${worst.b.companyName}'s bid for "${pkg.name}" expires in ${worst.days} day${worst.days === 1 ? '' : 's'} — secure an extension or award before then.`,
      urgency: expired ? 'immediate' : 'suggested',
      prefill: {
        title: `Bid validity — ${pkg.name}`,
        description: expired
          ? `${worst.b.companyName}'s bid for procurement package "${pkg.name}" (${pkg.packageNo || ''}) expired on ${until}. Re-tender or seek a fresh bid.`
          : `${worst.b.companyName}'s bid for procurement package "${pkg.name}" (${pkg.packageNo || ''}) is valid only until ${until} (${worst.days}d). Secure a validity extension or complete the award.`,
        category: 'commercial',
        likelihood: expired ? 5 : 4,
        impact: 4,
        status: 'open',
        projectId: pkg.projectId,
      },
    });
  }

  // Rule 2: recommended winner present but package not yet contracted → follow-up task
  const winner = active.find((b) => b.status === 'Winning');
  if ((winner || pkg.awardDate) && !['Contract', 'Complete'].includes(pkg.status)) {
    suggestions.push({
      id: `proc_award_${pkg.id}`,
      action: 'create_task',
      title: 'Prepare Contract & Letters of Regret',
      description: `"${pkg.name}" has a recommended winner — prepare the contract and issue letters of regret to non-winning bidders.`,
      urgency: 'suggested',
      prefill: {
        title: `Award follow-up: ${pkg.name}`,
        description: `Procurement package "${pkg.name}" (${pkg.packageNo || ''})${winner ? ` — recommended bidder: ${winner.companyName}` : ''}.\n\n- Prepare and execute the contract.\n- Issue letters of regret to non-winning bidders.`,
        priority: 'high',
        status: 'todo',
        projectId: pkg.projectId,
        tags: ['Procurement', 'Contract'],
      },
    });
  }

  return suggestions;
}

/**
 * Design coordination (Samræming) chains: a BLOCKED cross-discipline handoff stalls
 * another discipline → log a schedule risk; an OVERDUE handoff → a chase task.
 * `gate` (optional) supplies the fallback due date + gate name.
 */
export function getCoordinationChainSuggestions(iface: any, gate?: any): ChainSuggestion[] {
  const suggestions: ChainSuggestion[] = [];
  const now = Date.now();
  const DAY = 86_400_000;
  const label = `${iface.providerLabel} → ${iface.consumerLabel}`;
  const due = iface.neededBy ?? gate?.targetDate ?? null;
  const daysOver = due != null ? Math.floor((now - due) / DAY) : null;
  const delivered = iface.status === 'provided' || iface.status === 'accepted';

  // Rule 1: BLOCKED handoff → log a schedule risk (the consumer discipline is stalled)
  if (iface.status === 'blocked') {
    suggestions.push({
      id: `coord_risk_${iface.id}`,
      action: 'create_risk',
      title: 'Log Coordination Blocker Risk',
      description: `${label} "${iface.title}" is blocked — ${iface.consumerLabel} cannot progress until ${iface.providerLabel} delivers.`,
      urgency: 'immediate',
      prefill: {
        title: `Coordination blocked: ${iface.title}`,
        description: `Cross-discipline handoff ${label} ("${iface.title}") is blocked${gate ? ` before the ${gate.name} gate` : ''}. ${iface.consumerLabel} is stalled waiting on ${iface.providerLabel}. Resolve or escalate to avoid schedule impact.`,
        category: 'schedule',
        likelihood: 4,
        impact: iface.criticality >= 4 ? 4 : 3,
        status: 'open',
        projectId: iface.projectId,
      },
    });
  }
  // Rule 2: OVERDUE handoff (past due, not delivered, not blocked) → chase task
  else if (daysOver != null && daysOver > 0 && !delivered) {
    suggestions.push({
      id: `coord_task_${iface.id}`,
      action: 'create_task',
      title: 'Chase Overdue Handoff',
      description: `${label} "${iface.title}" is ${daysOver} day${daysOver === 1 ? '' : 's'} overdue — chase ${iface.providerLabel}.`,
      urgency: daysOver > 7 ? 'immediate' : 'suggested',
      prefill: {
        title: `Chase handoff: ${iface.title}`,
        description: `${label} ("${iface.title}") is ${daysOver}d overdue${gate ? ` for the ${gate.name} gate` : ''}. Chase ${iface.providerLabel} for delivery to ${iface.consumerLabel}.`,
        priority: iface.criticality >= 4 ? 'high' : 'medium',
        status: 'todo',
        projectId: iface.projectId,
        tags: ['Samræming'],
      },
    });
  }

  return suggestions;
}

// ── Chain action executor ─────────────────────────────────────────────────────

/**
 * Execute a chain suggestion. Returns the created/updated item or throws.
 * Callers should call `emitDataChanged` after success.
 */
export async function executeChainAction(suggestion: ChainSuggestion): Promise<{ id: string; message: string }> {
  const { action, prefill } = suggestion;

  switch (action) {
    case 'create_change_order': {
      const result = await tauriAdapter.invoke<any>('co:create', prefill);
      if (!result) throw new Error('Failed to create Change Order');
      emitDataChanged({ type: 'change_order', action: 'create', id: result.id });
      return { id: result.id, message: `Change Order "${result.title}" created in draft` };
    }
    case 'create_risk': {
      const result = await tauriAdapter.invoke<any>('risk:create', { data: prefill });
      if (!result) throw new Error('Failed to create Risk');
      emitDataChanged({ type: 'all', action: 'create', id: result.id });
      return { id: result.id, message: `Risk "${result.title}" logged (score ${(prefill.likelihood ?? 1) * (prefill.impact ?? 1)}/25)` };
    }
    case 'create_task': {
      const result = await tauriAdapter.invoke<any>('task:create', prefill);
      if (!result) throw new Error('Failed to create Task');
      emitDataChanged({ type: 'task', action: 'create', id: result.id });
      return { id: result.id, message: `Task "${result.title}" created` };
    }
    case 'create_rfi': {
      const result = await tauriAdapter.invoke<any>('rfi:create', {
        ...prefill,
        subject: prefill.subject || prefill.title || 'New RFI',
        dateRaised: Date.now(),
        status: 'draft',
        costImpact: false,
        costNote: '',
      });
      if (!result) throw new Error('Failed to create RFI');
      emitDataChanged({ type: 'rfi', action: 'create', id: result.id });
      return { id: result.id, message: `RFI "${prefill.subject || 'New RFI'}" created in draft` };
    }
    case 'create_note': {
      const result = await tauriAdapter.invoke<any>('note:create', {
        ...prefill,
        plainText: prefill.content || '',
        tags: [],
        metadata: {},
      });
      if (!result) throw new Error('Failed to create Note');
      emitDataChanged({ type: 'note', action: 'create', id: result.id });
      return { id: result.id, message: `Note "${prefill.title}" saved` };
    }
    case 'update_risk': {
      await tauriAdapter.invoke<any>('risk:update', { id: prefill.id, data: prefill });
      emitDataChanged({ type: 'all', action: 'update', id: prefill.id });
      return { id: prefill.id, message: 'Risk updated' };
    }
    case 'create_cost_estimate': {
      const result = await tauriAdapter.invoke<any>('costEstimate:create', prefill);
      if (!result) throw new Error('Failed to create cost entry');
      emitDataChanged({ type: 'all', action: 'create', id: result.id });
      return { id: result.id, message: `Cost entry "${prefill.title}" logged${prefill.grandTotal ? ` (${formatCurrency(prefill.grandTotal)})` : ''}` };
    }
    default:
      throw new Error(`Unknown chain action: ${action}`);
  }
}

// ── Atlas planning chain hints ────────────────────────────────────────────────

/**
 * Generate chain-aware hints for the Atlas planning prompt.
 * Returns a compact text block describing pending chain actions Atlas should consider.
 */
export function buildChainHintsForAtlas(obs: {
  rfiSummary: { topOverdue: Array<{ id: string; subject: string; daysOverdue: number }> };
  riskSummary: { criticalCount: number; openCount: number };
  projectId: string;
  projectName: string;
}): string {
  const hints: string[] = [];

  if (obs.rfiSummary.topOverdue.length > 0) {
    const longOverdue = obs.rfiSummary.topOverdue.filter(r => r.daysOverdue > 14);
    if (longOverdue.length > 0) {
      hints.push(
        `CHAIN OPPORTUNITY: ${longOverdue.length} RFI${longOverdue.length > 1 ? 's' : ''} overdue >14 days ` +
        `(${longOverdue.map(r => r.subject.slice(0, 40)).join(', ')}). ` +
        `Consider create_risk for schedule exposure OR send_telegram_message to alert PM.`
      );
    }
  }

  if (obs.riskSummary.criticalCount > 0) {
    hints.push(
      `CHAIN OPPORTUNITY: ${obs.riskSummary.criticalCount} critical risk(s) — ` +
      `use create_task to log formal mitigation actions if not already done.`
    );
  }

  return hints.length > 0 ? `\nCHAIN ACTIONS:\n${hints.join('\n')}` : '';
}
