/**
 * Atlas Risk Narrative Service
 *
 * Reads ALL live project data — tasks, RFIs, risks, transmittals, change orders,
 * budget — and asks Atlas to write ONE coherent chain-reasoning paragraph that
 * connects the dots. Not a bullet list; an intelligent narrative that explains
 * WHY the project is (or is not) at risk and how issues compound each other.
 *
 * Uses the same cloud/local routing as atlasGanttService.ts.
 */

import { cloudAvailable } from './aiRouting';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
  type FeatureCloudDispatchInput,
} from './featureCloudConsent';
import { ollamaService } from './ollamaService';
import { MODELS } from './models';
import { tauriAdapter } from './tauriAdapter';
import { isAwaitingResponse } from './rfiStatus';
import { buildAtlasAgentPrompt } from './atlasPrompt';
import { isOpenTask } from './taskStatus';
import { isCriticalOpenRisk, isHighOpenRisk } from './riskStatus';
import { formatCurrency } from './currencyFormat';

export interface RiskNarrativeInput {
  projectId: string;
  projectName: string;
  language?: 'is' | 'en';
}

export interface RiskNarrativeResult {
  narrative: string;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  generatedAt: number;
}

const SYSTEM_PROMPT = `${buildAtlasAgentPrompt('You are writing the project risk narrative shown on the project page.')}

Your task: analyse the provided project snapshot and write ONE clear, coherent paragraph that:
- Identifies the most significant risk or chain of risks
- Explains HOW issues connect and compound (cause → effect → deadline impact)
- States the most critical action the PM should take first
- Uses professional project management language

RULES:
- Write in the same language as instructed (Icelandic or English)
- ONE paragraph only — no bullet points, no headings, no lists
- If the project looks healthy, say so clearly with specific supporting evidence
- Be direct and specific; name actual task/RFI titles when relevant
- Maximum 4 sentences`;

async function fetchProjectSnapshot(projectId: string) {
  const now = Date.now();
  const staleCutoff = now - 14 * 24 * 60 * 60 * 1000;
  // Was a hand-rolled copy of the open set; now shared so it cannot drift.
  const openCoStatuses  = new Set(['draft', 'submitted', 'under_review', 'pending_approval']);

  const [tasks, rfis, risks, transmittals, cos] = await Promise.all([
    tauriAdapter.invoke<any[]>('task:list',        { projectId }).catch(() => []),
    tauriAdapter.invoke<any[]>('rfi:list',         { projectId }).catch(() => []),
    tauriAdapter.invoke<any[]>('risk:list',        { projectId }).catch(() => []),
    tauriAdapter.invoke<any[]>('transmittal:list', { projectId }).catch(() => []),
    tauriAdapter.invoke<any[]>('co:list',          { projectId }).catch(() => []),
  ]);

  const openTasks    = (tasks || []).filter((t: any) => isOpenTask(t));
  const overdueTasks = openTasks.filter((t: any) => t.dueDate && t.dueDate < now);
  const blockedTasks = openTasks.filter((t: any) => t.status === 'blocked');
  const criticalTasks = openTasks.filter((t: any) => t.priority === 'critical' || t.priority === 'urgent');

  const openRfis    = (rfis || []).filter((r: any) => isAwaitingResponse(r));
  const overdueRfis = openRfis.filter((r: any) => r.responseDue && r.responseDue < now);
  const staleRfis   = openRfis.filter((r: any) => r.createdAt && r.createdAt < staleCutoff);

  const criticalRisks = (risks || []).filter(isCriticalOpenRisk);
  const highRisks     = (risks || []).filter(isHighOpenRisk);

  const staleTransmittals = (transmittals || []).filter(
    (t: any) => t.status === 'sent' && t.sentDate && t.sentDate < staleCutoff
  );

  const openCos    = (cos || []).filter((c: any) => openCoStatuses.has(c.status));
  const totalCostImpact = openCos.reduce((sum: number, c: any) => sum + (c.costImpact || 0), 0);

  return {
    totalTasks: openTasks.length,
    overdueTasks: overdueTasks.map((t: any) => ({
      title: t.title,
      daysOverdue: Math.floor((now - t.dueDate) / 86400000),
      priority: t.priority,
    })).slice(0, 5),
    blockedTasks:   blockedTasks.map((t: any) => t.title).slice(0, 4),
    criticalTasks:  criticalTasks.map((t: any) => t.title).slice(0, 4),
    openRfis:       openRfis.length,
    overdueRfis:    overdueRfis.map((r: any) => ({
      title: r.subject || r.rfiNo,
      daysOverdue: Math.floor((now - r.responseDue) / 86400000),
    })).slice(0, 3),
    staleRfis:      staleRfis.length,
    criticalRisks:  criticalRisks.map((r: any) => r.title || r.description).slice(0, 3),
    highRisks:      highRisks.length,
    staleTransmittals: staleTransmittals.length,
    openCos:        openCos.length,
    pendingCostImpact: totalCostImpact,
  };
}

type ProjectSnapshot = Awaited<ReturnType<typeof fetchProjectSnapshot>>;

function buildPrompt(projectName: string, snap: ProjectSnapshot, language: 'is' | 'en'): string {
  const lang = language === 'is' ? 'Icelandic (formal, professional)' : 'English (professional)';

  const lines: string[] = [`Project: "${projectName}"`, ''];

  if (snap.overdueTasks.length > 0) {
    lines.push(`OVERDUE TASKS (${snap.overdueTasks.length}):`);
    snap.overdueTasks.forEach((t) => lines.push(`  • "${t.title}" — ${t.daysOverdue}d overdue (${t.priority} priority)`));
  }
  if (snap.blockedTasks.length > 0) {
    lines.push(`BLOCKED TASKS: ${snap.blockedTasks.map(t => `"${t}"`).join(', ')}`);
  }
  if (snap.criticalTasks.length > 0) {
    lines.push(`CRITICAL/URGENT TASKS: ${snap.criticalTasks.map(t => `"${t}"`).join(', ')}`);
  }
  if (snap.overdueRfis.length > 0) {
    lines.push(`OVERDUE RFIs (no response):`);
    snap.overdueRfis.forEach((r) => lines.push(`  • "${r.title}" — ${r.daysOverdue}d past due`));
  }
  if (snap.staleRfis > 0) lines.push(`Stale RFIs (>14 days open): ${snap.staleRfis}`);
  if (snap.criticalRisks.length > 0) {
    lines.push(`CRITICAL RISKS (score ≥15): ${snap.criticalRisks.map(r => `"${r}"`).join(', ')}`);
  }
  if (snap.highRisks > 0) lines.push(`High risks (score 9–14): ${snap.highRisks}`);
  if (snap.staleTransmittals > 0) lines.push(`Stale transmittals (sent >14d, no reply): ${snap.staleTransmittals}`);
  if (snap.openCos > 0) {
    // `formatDateTime` was called on a MONEY figure here: a pending cost impact
    // of 13.640.000 kr. was handed to Atlas as "07.01.1970 03:47" — epoch ms
    // read as a timestamp. Atlas then reasoned about the project from it.
    lines.push(`Open change orders: ${snap.openCos}${snap.pendingCostImpact > 0 ? ` (total pending cost impact: ${formatCurrency(snap.pendingCostImpact)})` : ''}`);
  }

  const allGood = snap.overdueTasks.length === 0 && snap.overdueRfis.length === 0 &&
    snap.criticalRisks.length === 0 && snap.blockedTasks.length === 0;
  if (allGood) {
    lines.push(`No overdue items. Total open tasks: ${snap.totalTasks}. Open RFIs: ${snap.openRfis}. Open risks: ${snap.highRisks}.`);
  }

  lines.push('');
  lines.push(`Write the risk narrative in ${lang}.`);
  return lines.join('\n');
}

export async function generateRiskNarrative(
  input: RiskNarrativeInput,
  options: Partial<
    Pick<
      FeatureCloudDispatchInput,
      'projectId' | 'projectName' | 'surface' | 'signal' | 'authorization'
    >
  > = {}
): Promise<RiskNarrativeResult> {
  const snap   = await fetchProjectSnapshot(input.projectId);
  const prompt = buildPrompt(input.projectName, snap, input.language ?? 'en');

  // Ask aiRouting rather than re-deriving the policy.
  const useCloud = cloudAvailable();

  let narrative: string;

  if (useCloud) {
    try {
      const gate = await authorizeFeatureCloudDispatch({
        feature: 'risk_narrative',
        subjectId: input.projectId,
        projectId: options.projectId ?? input.projectId,
        projectName: options.projectName ?? input.projectName,
        surface: options.surface ?? 'headless',
        content: prompt,
        payload: [{ role: 'user', content: prompt }],
        signal: options.signal,
        authorization: options.authorization,
      });
      if (!gate.allowed) throw new Error(gate.notice);
      const cloud = featureCloudService(gate);
      const res   = await cloud.chat(prompt, SYSTEM_PROMPT, { temperature: 0.3, maxTokens: 400 });
      narrative   = res.response;
    } catch {
      const res = await ollamaService.executeChatRequest(prompt, SYSTEM_PROMPT, undefined, MODELS.foreground);
      narrative  = res.content || '';
    }
  } else {
    const res = await ollamaService.executeChatRequest(prompt, SYSTEM_PROMPT, undefined, MODELS.foreground);
    narrative  = res.content || '';
  }

  // Derive a simple risk level from the snapshot
  const riskLevel: RiskNarrativeResult['riskLevel'] =
    snap.criticalRisks.length > 0 || snap.overdueTasks.some((t) => t.daysOverdue > 14)
      ? 'critical'
      : snap.overdueTasks.length > 2 || snap.overdueRfis.length > 1 || snap.blockedTasks.length > 0
        ? 'high'
        : snap.overdueTasks.length > 0 || snap.openRfis > 3
          ? 'medium'
          : 'low';

  return { narrative: narrative.trim(), riskLevel, generatedAt: Date.now() };
}
