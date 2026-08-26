/**
 * Report Generator Service (Phase 3.3)
 * 
 * Auto-generates client-ready reports from project data.
 * Features:
 * - Progress reports
 * - Financial reports
 * - Risk reports
 * - Executive summaries
 * - AI-enhanced narrative generation
 */

import type { Project, Task, TimeSummary } from '../../shared/types';
import { ollamaService } from './ollamaService';
import { generateProjectRiskSummary, type ProjectRiskSummary } from './scheduleRiskService';
import { generateCostForecast, type CostForecast } from './costForecastingService';
import { calculateProjectCostSummary, formatCurrency, type ProjectCostSummary } from './costTrackingService';
import { getTimeSummary } from './timeTrackingService';
import { tauriAdapter } from './tauriAdapter';

export interface RFISummary {
  projectId: string;
  total: number;
  overdue: number;
  dueWithin7Days: number;
  avgResponseTime: number;
  totalCostImpact: number;
  totalScheduleImpact: number;
}

export interface ChangeOrderSummary {
  projectId: string;
  total: number;
  approved: number;
  pending: number;
  rejected: number;
  totalApprovedValue: number;
  totalPendingValue: number;
}

export interface TransmittalSummary {
  projectId: string;
  total: number;
  sent: number;
  approved: number;
  underReview: number;
  rejected: number;
}

async function getChangeOrderSummary(projectId: string): Promise<ChangeOrderSummary> {
  const cos = await tauriAdapter.invoke<any[]>('co:list', { projectId }).catch(() => []);
  const approved = (cos || []).filter((c) => c.status === 'approved');
  const pending = (cos || []).filter((c) => c.status === 'pending' || c.status === 'submitted');
  return {
    projectId,
    total: (cos || []).length,
    approved: approved.length,
    pending: pending.length,
    rejected: (cos || []).filter((c) => c.status === 'rejected').length,
    totalApprovedValue: approved.reduce((s, c) => s + (c.value || 0), 0),
    totalPendingValue: pending.reduce((s, c) => s + (c.value || 0), 0),
  };
}

async function getTransmittalSummary(projectId: string): Promise<TransmittalSummary> {
  const txs = await tauriAdapter.invoke<any[]>('transmittal:list', { projectId }).catch(() => []) || [];
  return {
    projectId,
    total: txs.length,
    sent: txs.filter((t) => t.status === 'sent').length,
    approved: txs.filter((t) => t.status === 'approved').length,
    underReview: txs.filter((t) => t.status === 'under_review').length,
    rejected: txs.filter((t) => t.status === 'rejected').length,
  };
}

async function getRFISummary(projectId: string): Promise<RFISummary> {
  const rfis = await tauriAdapter.invoke<any[]>('rfi:list', { projectId });
  const now = Date.now();
  const sevenDays = now + 7 * 24 * 60 * 60 * 1000;
  const openStatuses = ['draft', 'submitted', 'under_review'];
  let overdue = 0, dueWithin7Days = 0, totalResponseTime = 0, answeredCount = 0, totalCostImpact = 0;
  for (const r of rfis || []) {
    if (r.responseDue && r.responseDue < now && openStatuses.includes(r.status)) overdue++;
    if (r.responseDue && r.responseDue >= now && r.responseDue <= sevenDays && openStatuses.includes(r.status)) dueWithin7Days++;
    if (r.answeredAt && r.dateRaised) {
      totalResponseTime += (r.answeredAt - r.dateRaised) / 86400000;
      answeredCount++;
    }
    if (r.costImpact) totalCostImpact += 1;
  }
  return {
    projectId,
    total: (rfis || []).length,
    overdue,
    dueWithin7Days,
    avgResponseTime: answeredCount > 0 ? totalResponseTime / answeredCount : 0,
    totalCostImpact,
    totalScheduleImpact: 0,
  };
}
import { getPhotoSummary, type PhotoSummary } from './photoDocumentationService';
import { formatDate } from './dateFormat';
import { isOpenTask, isCompletedTask } from './taskStatus';

// ============================================================================
// Types
// ============================================================================

export type ReportType =
  | 'progress'
  | 'financial'
  | 'risk'
  | 'executive'
  | 'weekly'
  | 'monthly'
  | 'custom';

export type ReportFormat = 'pdf' | 'html' | 'markdown' | 'json';

export interface ReportConfig {
  type: ReportType;
  format: ReportFormat;
  includePhotos: boolean;
  includeGantt: boolean;
  includeRiskAnalysis: boolean;
  includeFinancials: boolean;
  includeRFIs: boolean;
  includeChangeOrders: boolean;
  includeTransmittals: boolean;
  narrativeStyle: 'formal' | 'casual' | 'technical';
  language: 'en' | 'is'; // English or Icelandic
}

export interface GeneratedReport {
  id: string;
  projectId: string;
  type: ReportType;
  title: string;
  generatedAt: Date;
  period: {
    start: Date;
    end: Date;
  };
  format: ReportFormat;
  content: string;
  sections: ReportSection[];
  metadata: {
    pageCount: number;
    wordCount: number;
    generatedBy: string;
    aiAssisted: boolean;
  };
}

export interface ReportSection {
  id: string;
  title: string;
  content: string;
  type: 'text' | 'table' | 'chart' | 'image' | 'metrics';
  data?: unknown;
}

export interface ReportData {
  project: Project;
  tasks: Task[];
  costSummary: ProjectCostSummary;
  riskSummary: ProjectRiskSummary;
  costForecast: CostForecast;
  timeSummary: TimeSummary;
  rfiSummary: RFISummary | null;
  changeOrderSummary: ChangeOrderSummary | null;
  transmittalSummary: TransmittalSummary | null;
  photoSummary: PhotoSummary | null;
}

// ============================================================================
// Main Report Generation Function
// ============================================================================

/**
 * Generate a report for a project
 */
export async function generateReport(
  project: Project,
  tasks: Task[],
  config: Partial<ReportConfig> = {}
): Promise<GeneratedReport> {
  const cfg: ReportConfig = {
    type: 'progress',
    format: 'html',
    includePhotos: true,
    includeGantt: false,
    includeRiskAnalysis: true,
    includeFinancials: true,
    includeRFIs: true,
    includeChangeOrders: true,
    includeTransmittals: true,
    narrativeStyle: 'formal',
    language: 'en',
    ...config,
  };

  // Gather all data
  const data = await gatherReportData(project, tasks);

  // Generate sections based on report type
  const sections = await generateSections(data, cfg);

  // Generate narrative using AI
  const narrative = await generateNarrative(data, cfg);

  // Combine into final report
  const content = assembleReport(sections, narrative, cfg);

  // Calculate metadata
  const wordCount = content.split(/\s+/).length;
  const pageCount = Math.ceil(wordCount / 500); // Rough estimate

  return {
    id: crypto.randomUUID(),
    projectId: project.id,
    type: cfg.type,
    title: generateTitle(project, cfg),
    generatedAt: new Date(),
    period: {
      start: getReportPeriodStart(cfg.type),
      end: new Date(),
    },
    format: cfg.format,
    content,
    sections,
    metadata: {
      pageCount,
      wordCount,
      generatedBy: 'Gunnar\'s Notebook',
      aiAssisted: true,
    },
  };
}

// ============================================================================
// Data Gathering
// ============================================================================

/**
 * Gather all data needed for the report
 */
async function gatherReportData(
  project: Project,
  tasks: Task[]
): Promise<ReportData> {
  const [
    costSummary,
    riskSummary,
    costForecast,
    timeSummary,
    rfiSummary,
    changeOrderSummary,
    transmittalSummary,
    photoSummary,
  ] = await Promise.all([
    Promise.resolve(calculateProjectCostSummary(project, tasks)),
    generateProjectRiskSummary(project, tasks),
    generateCostForecast(project, tasks),
    getTimeSummary(project.id),
    getRFISummary(project.id).catch(() => null),
    getChangeOrderSummary(project.id).catch(() => null),
    getTransmittalSummary(project.id).catch(() => null),
    getPhotoSummary(project.id).catch(() => null),
  ]);

  return {
    project,
    tasks,
    costSummary,
    riskSummary,
    costForecast,
    timeSummary,
    rfiSummary,
    changeOrderSummary,
    transmittalSummary,
    photoSummary,
  };
}

// ============================================================================
// Section Generation
// ============================================================================

/**
 * Generate report sections
 */
async function generateSections(
  data: ReportData,
  config: ReportConfig
): Promise<ReportSection[]> {
  const sections: ReportSection[] = [];

  // Executive Summary
  sections.push(generateExecutiveSummarySection(data, config));

  // Project Overview
  sections.push(generateProjectOverviewSection(data, config));

  // Progress Section
  sections.push(generateProgressSection(data, config));

  // Financial Section
  if (config.includeFinancials) {
    sections.push(generateFinancialSection(data, config));
  }

  // Risk Section
  if (config.includeRiskAnalysis) {
    sections.push(generateRiskSection(data, config));
  }

  // RFI Section
  if (config.includeRFIs && data.rfiSummary) {
    sections.push(generateRFISection(data, config));
  }

  // Change Order Section
  if (config.includeChangeOrders && data.changeOrderSummary) {
    sections.push(generateChangeOrderSection(data, config));
  }

  // Transmittal Section
  if (config.includeTransmittals && data.transmittalSummary) {
    sections.push(generateTransmittalSection(data, config));
  }

  // Photo Documentation Section
  if (config.includePhotos && data.photoSummary) {
    sections.push(generatePhotoSection(data, config));
  }

  // Next Steps
  sections.push(generateNextStepsSection(data, config));

  return sections;
}

/**
 * Generate Executive Summary section
 */
function generateExecutiveSummarySection(
  data: ReportData,
  _config: ReportConfig
): ReportSection {
  const { project, tasks, costSummary, riskSummary, costForecast } = data;

  const completedTasks = tasks.filter(t => isCompletedTask(t)).length;
  const totalTasks = tasks.length;
  const progressPercent = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  const content = `
    <h2>Executive Summary</h2>
    <p>
      ${project.name} is currently ${progressPercent}% complete with ${completedTasks} of ${totalTasks} tasks finished.
      The project is ${costForecast.trend === 'improving' ? 'performing well' :
      costForecast.trend === 'stable' ? 'progressing as planned' :
        costForecast.trend === 'declining' ? 'experiencing some challenges' : 'requiring attention'}.
    </p>
    <div class="metrics-grid">
      <div class="metric">
        <span class="metric-value">${progressPercent}%</span>
        <span class="metric-label">Complete</span>
      </div>
      <div class="metric">
        <span class="metric-value">${formatCurrency(costSummary.totalActual)}</span>
        <span class="metric-label">Spent to Date</span>
      </div>
      <div class="metric">
        <span class="metric-value">${formatCurrency(costForecast.recommendedForecast)}</span>
        <span class="metric-label">Forecast</span>
      </div>
      <div class="metric">
        <span class="metric-value ${riskSummary.riskLevel === 'low' ? 'text-green' :
      riskSummary.riskLevel === 'medium' ? 'text-yellow' : 'text-red'}">
          ${riskSummary.riskLevel.toUpperCase()}
        </span>
        <span class="metric-label">Risk Level</span>
      </div>
    </div>
  `;

  return {
    id: 'executive-summary',
    title: 'Executive Summary',
    content,
    type: 'metrics',
    data: {
      progressPercent,
      completedTasks,
      totalTasks,
      budget: project.budget,
      spent: costSummary.totalActual,
      forecast: costForecast.recommendedForecast,
      riskLevel: riskSummary.riskLevel,
    },
  };
}

/**
 * Generate Project Overview section
 */
function generateProjectOverviewSection(
  data: ReportData,
  _config: ReportConfig
): ReportSection {
  const { project } = data;

  const content = `
    <h2>Project Overview</h2>
    <table class="info-table">
      <tr><th>Project Name</th><td>${project.name}</td></tr>
      <tr><th>Type</th><td>${project.type || 'N/A'}</td></tr>
      <tr><th>Start Date</th><td>${project.startDate ? formatDate(project.startDate) : 'N/A'}</td></tr>
      <tr><th>Target End Date</th><td>${project.endDate ? formatDate(project.endDate) : 'N/A'}</td></tr>
      <tr><th>Budget</th><td>${project.budget ? formatCurrency(project.budget) : 'N/A'}</td></tr>
      <tr><th>Status</th><td>${project.status || 'Active'}</td></tr>
    </table>
  `;

  return {
    id: 'project-overview',
    title: 'Project Overview',
    content,
    type: 'table',
    data: project,
  };
}

/**
 * Generate Progress section
 */
function generateProgressSection(
  data: ReportData,
  _config: ReportConfig
): ReportSection {
  const { tasks, timeSummary } = data;

  const statusCounts = {
    pending: tasks.filter(t => t.status === 'todo').length,
    'in-progress': tasks.filter(t => t.status === 'in-progress').length,
    done: tasks.filter(t => isCompletedTask(t)).length,
  };

  const totalHours = timeSummary.totalMinutes / 60;
  const billableHours = timeSummary.billableMinutes / 60;

  const content = `
    <h2>Progress Report</h2>
    <div class="progress-overview">
      <div class="status-bar">
        <div class="status-segment pending" style="width: ${(statusCounts.pending / tasks.length) * 100}%">
          Pending (${statusCounts.pending})
        </div>
        <div class="status-segment in-progress" style="width: ${(statusCounts['in-progress'] / tasks.length) * 100}%">
          In Progress (${statusCounts['in-progress']})
        </div>
        <div class="status-segment done" style="width: ${(statusCounts.done / tasks.length) * 100}%">
          Complete (${statusCounts.done})
        </div>
      </div>
    </div>
    <h3>Time Tracking</h3>
    <table class="info-table">
      <tr><th>Total Hours Logged</th><td>${totalHours.toFixed(1)} hours</td></tr>
      <tr><th>Billable Hours</th><td>${billableHours.toFixed(1)} hours</td></tr>
      <tr><th>Total Cost</th><td>${formatCurrency(timeSummary.totalCost)}</td></tr>
    </table>
    <h3>Recent Tasks</h3>
    <ul class="task-list">
      ${tasks.slice(0, 5).map(task => `
        <li class="task-item status-${task.status}">
          <span class="task-title">${task.title}</span>
          <span class="task-status">${task.status}</span>
        </li>
      `).join('')}
    </ul>
  `;

  return {
    id: 'progress',
    title: 'Progress Report',
    content,
    type: 'text',
    data: { statusCounts, timeSummary, recentTasks: tasks.slice(0, 5) },
  };
}

/**
 * Generate Financial section
 */
function generateFinancialSection(
  data: ReportData,
  _config: ReportConfig
): ReportSection {
  const { costSummary, costForecast, project } = data;

  const content = `
    <h2>Financial Report</h2>
    <div class="metrics-grid">
      <div class="metric">
        <span class="metric-value">${formatCurrency(project.budget || 0)}</span>
        <span class="metric-label">Budget</span>
      </div>
      <div class="metric">
        <span class="metric-value">${formatCurrency(costSummary.totalActual)}</span>
        <span class="metric-label">Actual Cost</span>
      </div>
      <div class="metric">
        <span class="metric-value">${formatCurrency(costSummary.totalCommitted)}</span>
        <span class="metric-label">Committed</span>
      </div>
      <div class="metric">
        <span class="metric-value">${formatCurrency(costSummary.totalRemaining)}</span>
        <span class="metric-label">Remaining</span>
      </div>
    </div>
    <h3>Cost Forecast</h3>
    <table class="info-table">
      <tr><th>Estimate at Completion</th><td>${formatCurrency(costForecast.recommendedForecast)}</td></tr>
      <tr><th>Variance at Completion</th><td class="${costForecast.varianceAtCompletion >= 0 ? 'text-green' : 'text-red'}">
        ${formatCurrency(Math.abs(costForecast.varianceAtCompletion))} 
        ${costForecast.varianceAtCompletion >= 0 ? 'under' : 'over'} budget
      </td></tr>
      <tr><th>Cost Performance Index</th><td>${costForecast.costPerformanceIndex.toFixed(2)}</td></tr>
      <tr><th>Schedule Performance Index</th><td>${costForecast.schedulePerformanceIndex.toFixed(2)}</td></tr>
    </table>
    <h3>Budget by Category</h3>
    <table class="data-table">
      <thead>
        <tr><th>Category</th><th>Budget</th><th>Actual</th><th>Variance</th></tr>
      </thead>
      <tbody>
        ${costSummary.categories.map(cat => `
          <tr>
            <td>${cat.categoryName}</td>
            <td>${formatCurrency(cat.budget)}</td>
            <td>${formatCurrency(cat.actual)}</td>
            <td class="${cat.variance >= 0 ? 'text-green' : 'text-red'}">
              ${formatCurrency(Math.abs(cat.variance))}
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;

  return {
    id: 'financial',
    title: 'Financial Report',
    content,
    type: 'table',
    data: { costSummary, costForecast },
  };
}

/**
 * Generate Risk section
 */
function generateRiskSection(
  data: ReportData,
  _config: ReportConfig
): ReportSection {
  const { riskSummary } = data;

  const content = `
    <h2>Risk Analysis</h2>
    <div class="metrics-grid">
      <div class="metric">
        <span class="metric-value ${riskSummary.riskLevel === 'low' ? 'text-green' :
      riskSummary.riskLevel === 'medium' ? 'text-yellow' : 'text-red'}">
          ${riskSummary.overallRiskScore}
        </span>
        <span class="metric-label">Risk Score</span>
      </div>
      <div class="metric">
        <span class="metric-value">${riskSummary.onTimeProbability}%</span>
        <span class="metric-label">On-Time Probability</span>
      </div>
      <div class="metric">
        <span class="metric-value">${riskSummary.criticalPathRisk}</span>
        <span class="metric-label">Critical Path Risk</span>
      </div>
    </div>
    <h3>Risk Distribution</h3>
    <div class="risk-distribution">
      ${Object.entries(riskSummary.risksByLevel).map(([level, count]) => `
        <div class="risk-bar ${level}">
          <span class="risk-count">${count}</span>
          <span class="risk-label">${level}</span>
        </div>
      `).join('')}
    </div>
    ${riskSummary.topRisks.length > 0 ? `
      <h3>Top Risks</h3>
      <ul class="risk-list">
        ${riskSummary.topRisks.map(risk => `
          <li class="risk-item level-${risk.level}">
            <span class="risk-name">${risk.name}</span>
            <span class="risk-score">${risk.riskScore}/100</span>
            <p class="risk-description">${risk.description}</p>
            ${risk.mitigation ? `<p class="risk-mitigation"><strong>Mitigation:</strong> ${risk.mitigation}</p>` : ''}
          </li>
        `).join('')}
      </ul>
    ` : ''}
    ${riskSummary.recommendations.length > 0 ? `
      <h3>Recommendations</h3>
      <ul class="recommendations">
        ${riskSummary.recommendations.map(rec => `<li>${rec}</li>`).join('')}
      </ul>
    ` : ''}
  `;

  return {
    id: 'risk',
    title: 'Risk Analysis',
    content,
    type: 'text',
    data: riskSummary,
  };
}

/**
 * Generate RFI section
 */
function generateRFISection(
  data: ReportData,
  _config: ReportConfig
): ReportSection {
  const { rfiSummary } = data;
  if (!rfiSummary) {
    return {
      id: 'rfi',
      title: 'RFI Status',
      content: '<p>No RFI data available.</p>',
      type: 'text',
    };
  }

  const content = `
    <h2>RFI Status</h2>
    <div class="metrics-grid">
      <div class="metric">
        <span class="metric-value">${rfiSummary.total}</span>
        <span class="metric-label">Total RFIs</span>
      </div>
      <div class="metric">
        <span class="metric-value text-red">${rfiSummary.overdue}</span>
        <span class="metric-label">Overdue</span>
      </div>
      <div class="metric">
        <span class="metric-value text-yellow">${rfiSummary.dueWithin7Days}</span>
        <span class="metric-label">Due in 7 Days</span>
      </div>
      <div class="metric">
        <span class="metric-value">${rfiSummary.avgResponseTime.toFixed(1)}d</span>
        <span class="metric-label">Avg Response Time</span>
      </div>
    </div>
    ${rfiSummary.totalCostImpact > 0 || rfiSummary.totalScheduleImpact > 0 ? `
      <h3>RFI Impact</h3>
      <table class="info-table">
        <tr><th>Total Cost Impact</th><td>${formatCurrency(rfiSummary.totalCostImpact)}</td></tr>
        <tr><th>Total Schedule Impact</th><td>${rfiSummary.totalScheduleImpact} days</td></tr>
      </table>
    ` : ''}
  `;

  return {
    id: 'rfi',
    title: 'RFI Status',
    content,
    type: 'metrics',
    data: rfiSummary,
  };
}

/**
 * Generate Change Order section
 */
function generateChangeOrderSection(
  data: ReportData,
  _config: ReportConfig
): ReportSection {
  const { changeOrderSummary: co } = data;
  if (!co || co.total === 0) {
    return { id: 'change-orders', title: 'Change Orders', content: '<p>No change orders recorded for this project.</p>', type: 'text' };
  }

  const content = `
    <h2>Change Orders</h2>
    <div class="metrics-grid">
      <div class="metric">
        <span class="metric-value">${co.total}</span>
        <span class="metric-label">Total COs</span>
      </div>
      <div class="metric">
        <span class="metric-value text-green">${co.approved}</span>
        <span class="metric-label">Approved</span>
      </div>
      <div class="metric">
        <span class="metric-value text-yellow">${co.pending}</span>
        <span class="metric-label">Pending</span>
      </div>
      <div class="metric">
        <span class="metric-value text-red">${co.rejected}</span>
        <span class="metric-label">Rejected</span>
      </div>
    </div>
    ${co.totalApprovedValue > 0 || co.totalPendingValue > 0 ? `
      <h3>Financial Impact</h3>
      <table class="info-table">
        <tr><th>Approved CO Value</th><td>${formatCurrency(co.totalApprovedValue)}</td></tr>
        <tr><th>Pending CO Value</th><td>${formatCurrency(co.totalPendingValue)}</td></tr>
      </table>
    ` : ''}
  `;

  return { id: 'change-orders', title: 'Change Orders', content, type: 'metrics', data: co };
}

/**
 * Generate Transmittal section
 */
function generateTransmittalSection(
  data: ReportData,
  _config: ReportConfig
): ReportSection {
  const { transmittalSummary: tx } = data;
  if (!tx || tx.total === 0) {
    return { id: 'transmittals', title: 'Transmittal Register', content: '<p>No transmittals recorded for this project.</p>', type: 'text' };
  }

  const content = `
    <h2>Transmittal Register</h2>
    <div class="metrics-grid">
      <div class="metric">
        <span class="metric-value">${tx.total}</span>
        <span class="metric-label">Total</span>
      </div>
      <div class="metric">
        <span class="metric-value">${tx.sent}</span>
        <span class="metric-label">Sent</span>
      </div>
      <div class="metric">
        <span class="metric-value text-yellow">${tx.underReview}</span>
        <span class="metric-label">Under Review</span>
      </div>
      <div class="metric">
        <span class="metric-value text-green">${tx.approved}</span>
        <span class="metric-label">Approved</span>
      </div>
    </div>
  `;

  return { id: 'transmittals', title: 'Transmittal Register', content, type: 'metrics', data: tx };
}

/**
 * Generate Photo Documentation section
 */
function generatePhotoSection(
  data: ReportData,
  _config: ReportConfig
): ReportSection {
  const { photoSummary } = data;
  if (!photoSummary) {
    return {
      id: 'photos',
      title: 'Photo Documentation',
      content: '<p>No photo documentation available.</p>',
      type: 'text',
    };
  }

  const content = `
    <h2>Photo Documentation</h2>
    <div class="metrics-grid">
      <div class="metric">
        <span class="metric-value">${photoSummary.total}</span>
        <span class="metric-label">Total Photos</span>
      </div>
      <div class="metric">
        <span class="metric-value">${photoSummary.recentPhotos}</span>
        <span class="metric-label">This Week</span>
      </div>
      <div class="metric">
        <span class="metric-value">${photoSummary.aiAnalyzed}</span>
        <span class="metric-label">AI Analyzed</span>
      </div>
    </div>
    ${photoSummary.withSafetyConcerns > 0 || photoSummary.withQualityIssues > 0 ? `
      <h3>Issues Detected</h3>
      <div class="issues-summary">
        ${photoSummary.withSafetyConcerns > 0 ? `
          <div class="issue-badge safety">
            ${photoSummary.withSafetyConcerns} Safety Concerns
          </div>
        ` : ''}
        ${photoSummary.withQualityIssues > 0 ? `
          <div class="issue-badge quality">
            ${photoSummary.withQualityIssues} Quality Issues
          </div>
        ` : ''}
      </div>
    ` : ''}
  `;

  return {
    id: 'photos',
    title: 'Photo Documentation',
    content,
    type: 'metrics',
    data: photoSummary,
  };
}

/**
 * Generate Next Steps section
 */
function generateNextStepsSection(
  data: ReportData,
  _config: ReportConfig
): ReportSection {
  const { tasks, riskSummary, costForecast } = data;

  // Find upcoming tasks
  const upcomingTasks = tasks
    .filter(t => isOpenTask(t))
    .slice(0, 5);

  const content = `
    <h2>Next Steps</h2>
    <h3>Upcoming Tasks</h3>
    <ul class="task-list">
      ${upcomingTasks.map(task => `
        <li class="task-item">
          <span class="task-title">${task.title}</span>
          ${task.dueDate ? `<span class="task-due">Due: ${formatDate(task.dueDate)}</span>` : ''}
        </li>
      `).join('')}
    </ul>
    ${riskSummary.recommendations.length > 0 ? `
      <h3>Recommended Actions</h3>
      <ul class="action-list">
        ${riskSummary.recommendations.map(rec => `<li>${rec}</li>`).join('')}
      </ul>
    ` : ''}
    ${costForecast.alerts.length > 0 ? `
      <h3>Alerts Requiring Attention</h3>
      <ul class="alert-list">
        ${costForecast.alerts.map(alert => `
          <li class="alert-item level-${alert.level}">
            <strong>${alert.type.toUpperCase()}:</strong> ${alert.message}
          </li>
        `).join('')}
      </ul>
    ` : ''}
  `;

  return {
    id: 'next-steps',
    title: 'Next Steps',
    content,
    type: 'text',
    data: { upcomingTasks, recommendations: riskSummary.recommendations },
  };
}

// ============================================================================
// AI Narrative Generation
// ============================================================================

/**
 * Generate narrative using AI
 */
async function generateNarrative(
  data: ReportData,
  config: ReportConfig
): Promise<string> {
  // Check if Ollama is available
  try {
    const health = await ollamaService.checkHealth();
    if (!health.healthy) {
      return generateFallbackNarrative(data, config);
    }
  } catch {
    return generateFallbackNarrative(data, config);
  }

  try {
    const prompt = createNarrativePrompt(data, config);
    const response = await ollamaService.executeChatRequest(prompt);
    return response.content;
  } catch (error) {
    console.error('Error generating AI narrative:', error);
    return generateFallbackNarrative(data, config);
  }
}

/**
 * Create prompt for narrative generation
 */
function createNarrativePrompt(data: ReportData, config: ReportConfig): string {
  const { project, tasks, costSummary, riskSummary, costForecast } = data;

  const completedTasks = tasks.filter(t => isCompletedTask(t)).length;
  const progressPercent = tasks.length > 0 ? Math.round((completedTasks / tasks.length) * 100) : 0;

  return `Generate a ${config.narrativeStyle} project status narrative for a construction project report.

Project: ${project.name}
Progress: ${progressPercent}% complete (${completedTasks}/${tasks.length} tasks)
Budget: ${formatCurrency(project.budget || 0)}
Spent: ${formatCurrency(costSummary.totalActual)}
Forecast: ${formatCurrency(costForecast.recommendedForecast)}
CPI: ${costForecast.costPerformanceIndex.toFixed(2)}
SPI: ${costForecast.schedulePerformanceIndex.toFixed(2)}
Risk Level: ${riskSummary.riskLevel}
Trend: ${costForecast.trend}

Write a 2-3 paragraph narrative summarizing the project status, highlighting key achievements, concerns, and outlook. 
${config.language === 'is' ? 'Write in Icelandic.' : 'Write in English.'}`;
}

/**
 * Generate fallback narrative without AI
 */
function generateFallbackNarrative(data: ReportData, config: ReportConfig): string {
  const { project, tasks, costSummary, riskSummary, costForecast } = data;

  const completedTasks = tasks.filter(t => isCompletedTask(t)).length;
  const progressPercent = tasks.length > 0 ? Math.round((completedTasks / tasks.length) * 100) : 0;

  if (config.language === 'is') {
    return `
      Verkefnið ${project.name} er ${progressPercent}% fullt.
      Kostnaður til þessa er ${formatCurrency(costSummary.totalActual)} af ${formatCurrency(project.budget || 0)} fjárhagsáætlun.
      Áhættumat sýnir ${riskSummary.riskLevel === 'low' ? 'lága' : riskSummary.riskLevel === 'medium' ? 'meðal' : 'háa'} áhættu.
    `;
  }

  return `
    The ${project.name} project is currently ${progressPercent}% complete with steady progress being made on key deliverables.
    To date, ${formatCurrency(costSummary.totalActual)} has been spent against a budget of ${formatCurrency(project.budget || 0)}.
    The cost performance index of ${costForecast.costPerformanceIndex.toFixed(2)} indicates the project is 
    ${costForecast.costPerformanceIndex >= 1 ? 'under' : 'over'} budget.
    
    Risk assessment shows ${riskSummary.riskLevel} overall risk with ${riskSummary.onTimeProbability}% probability of on-time completion.
    ${riskSummary.recommendations.length > 0 ? 'Key recommendations include: ' + riskSummary.recommendations.slice(0, 2).join('; ') + '.' : ''}
  `;
}

// ============================================================================
// Report Assembly
// ============================================================================

/**
 * Assemble the final report
 */
function assembleReport(
  sections: ReportSection[],
  narrative: string,
  config: ReportConfig
): string {
  const header = generateReportHeader(config);
  const footer = generateReportFooter(config);

  switch (config.format) {
    case 'html':
      return `
        ${header}
        <div class="narrative">
          ${narrative}
        </div>
        ${sections.map(s => `<section id="${s.id}">${s.content}</section>`).join('\n')}
        ${footer}
      `;
    case 'markdown':
      return `
# Project Status Report

${narrative}

${sections.map(s => `## ${s.title}\n\n${stripHtml(s.content)}`).join('\n\n')}
      `;
    case 'json':
      return JSON.stringify({ sections, narrative }, null, 2);
    default:
      return narrative + '\n\n' + sections.map(s => s.content).join('\n\n');
  }
}

/**
 * Generate report header
 */
function generateReportHeader(_config: ReportConfig): string {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <title>Project Status Report</title>
      <style>
        body { font-family: Arial, sans-serif; margin: 40px; color: #333; }
        h1 { color: #1a365d; border-bottom: 2px solid #1a365d; padding-bottom: 10px; }
        h2 { color: #2c5282; margin-top: 30px; }
        h3 { color: #4a5568; }
        table { width: 100%; border-collapse: collapse; margin: 15px 0; }
        th, td { padding: 10px; text-align: left; border-bottom: 1px solid #e2e8f0; }
        th { background-color: #f7fafc; }
        .metrics-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 20px; margin: 20px 0; }
        .metric { text-align: center; padding: 15px; background: #f7fafc; border-radius: 8px; }
        .metric-value { display: block; font-size: 24px; font-weight: bold; color: #1a365d; }
        .metric-label { display: block; font-size: 12px; color: #718096; margin-top: 5px; }
        .text-green { color: #38a169; }
        .text-yellow { color: #d69e2e; }
        .text-red { color: #e53e3e; }
        .status-bar { display: flex; height: 30px; border-radius: 15px; overflow: hidden; }
        .status-segment { display: flex; align-items: center; justify-content: center; color: white; font-size: 12px; }
        .status-pending { background: #a0aec0; }
        .status-in-progress { background: #4299e1; }
        .status-done { background: #48bb78; }
        .risk-item { padding: 10px; margin: 10px 0; border-radius: 4px; background: #f7fafc; }
        .risk-item.level-critical { border-left: 4px solid #e53e3e; }
        .risk-item.level-high { border-left: 4px solid #ed8936; }
        .risk-item.level-medium { border-left: 4px solid #d69e2e; }
        .risk-item.level-low { border-left: 4px solid #38a169; }
        .alert-item { padding: 8px 12px; margin: 5px 0; border-radius: 4px; }
        .alert-item.level-critical { background: #fed7d7; }
        .alert-item.level-warning { background: #fefcbf; }
        .issue-badge { display: inline-block; padding: 4px 12px; border-radius: 20px; margin: 5px; }
        .issue-badge.safety { background: #fed7d7; color: #c53030; }
        .issue-badge.quality { background: #feebc8; color: #c05621; }
        @media print { body { margin: 20px; } }
      </style>
    </head>
    <body>
  `;
}

/**
 * Generate report footer
 */
function generateReportFooter(config: ReportConfig): string {
  return `
    <footer style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #e2e8f0; color: #718096; font-size: 12px;">
      <p>Generated by Gunnar's Notebook on ${formatDate(Date.now())}</p>
      <p>This report was ${config.format === 'html' ? 'generated' : 'exported'} with AI assistance.</p>
    </footer>
    </body>
    </html>
  `;
}

/**
 * Strip HTML tags for markdown output
 */
function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .trim();
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Generate report title
 */
function generateTitle(project: Project, config: ReportConfig): string {
  const typeNames: Record<ReportType, string> = {
    progress: 'Progress Report',
    financial: 'Financial Report',
    risk: 'Risk Assessment',
    executive: 'Executive Summary',
    weekly: 'Weekly Status Report',
    monthly: 'Monthly Progress Report',
    custom: 'Project Report',
  };

  return `${project.name} - ${typeNames[config.type]}`;
}

/**
 * Get report period start date based on type
 */
function getReportPeriodStart(type: ReportType): Date {
  const now = new Date();

  switch (type) {
    case 'weekly':
      return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    case 'monthly':
      return new Date(now.getFullYear(), now.getMonth(), 1);
    default:
      return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  }
}

/**
 * Export report to file
 */
export async function exportReport(
  report: GeneratedReport,
  format: ReportFormat
): Promise<string> {
  switch (format) {
    case 'html':
      return report.content;
    case 'markdown':
      return report.content;
    case 'json':
      return JSON.stringify(report, null, 2);
    default:
      return report.content;
  }
}


