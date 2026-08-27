/**
 * Schedule Risk Analysis Service (Phase 3.1)
 * 
 * Provides risk analysis for project schedules.
 * Features:
 * - Critical path risk scoring
 * - Schedule variance analysis
 * - Risk factor identification
 * - Monte Carlo simulation (simplified)
 * - Delay prediction
 */

import type { Project, Task } from '../../shared/types';
import {
    calculateCriticalPath,
    type TaskWithDependencies,
    type TaskDependency
} from './taskDependencyService';

// ============================================================================
// Types
// ============================================================================

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type RiskCategory =
    | 'schedule'
    | 'resource'
    | 'dependency'
    | 'weather'
    | 'material'
    | 'permit'
    | 'design'
    | 'scope'
    | 'quality'
    | 'safety';

export interface RiskFactor {
    id: string;
    taskId?: string;
    category: RiskCategory;
    name: string;
    description: string;
    probability: number; // 0-100%
    impact: number; // 1-10 scale
    riskScore: number; // probability * impact
    level: RiskLevel;
    mitigation?: string;
    contingency?: string;
    owner?: string;
    identifiedAt: Date;
    status: 'open' | 'mitigating' | 'closed' | 'occurred';
}

export interface TaskRiskProfile {
    taskId: string;
    taskName: string;
    isCritical: boolean;

    // Schedule risk
    scheduleRisk: number; // 0-100
    delayProbability: number; // 0-100%
    expectedDelay: number; // days

    // Risk factors
    riskFactors: RiskFactor[];

    // Buffer analysis
    floatDays: number;
    bufferConsumed: number; // percentage

    // Historical performance
    performanceIndex: number; // SPI for this task
    trendDirection: 'improving' | 'stable' | 'declining';
}

export interface ProjectRiskSummary {
    projectId: string;

    // Overall risk scores
    overallRiskScore: number; // 0-100
    scheduleRiskScore: number;
    riskLevel: RiskLevel;

    // Critical path analysis
    criticalPathRisk: number;
    criticalPathLength: number; // days
    criticalPathBuffer: number; // days

    // Risk distribution
    risksByLevel: Record<RiskLevel, number>;
    risksByCategory: Record<RiskCategory, number>;

    // Top risks
    topRisks: RiskFactor[];

    // Schedule predictions
    onTimeProbability: number; // 0-100%
    expectedCompletionDate: Date;
    worstCaseCompletionDate: Date;

    // Task risk profiles
    taskProfiles: TaskRiskProfile[];

    // Recommendations
    recommendations: string[];
}

export interface MonteCarloResult {
    p10: Date; // 10th percentile (optimistic)
    p50: Date; // 50th percentile (most likely)
    p90: Date; // 90th percentile (pessimistic)
    mean: Date;
    stdDev: number; // days
}

// ============================================================================
// Risk Calculation Functions
// ============================================================================

/**
 * Calculate risk level from score
 */
export function getRiskLevel(score: number): RiskLevel {
    if (score >= 70) return 'critical';
    if (score >= 50) return 'high';
    if (score >= 30) return 'medium';
    return 'low';
}

/**
 * Calculate risk score from probability and impact
 */
export function calculateRiskScore(probability: number, impact: number): number {
    // Normalize to 0-100 scale
    return Math.round((probability / 100) * (impact / 10) * 100);
}

/**
 * Analyze task schedule risk
 */
export function analyzeTaskRisk(
    task: Task,
    taskWithDeps: TaskWithDependencies | undefined,
    allDependencies: TaskDependency[]
): TaskRiskProfile {
    const isCritical = taskWithDeps?.isCritical || false;
    const floatDays = taskWithDeps?.slack || 0;

    // Calculate base schedule risk
    let scheduleRisk = 0;
    let delayProbability = 0;
    let expectedDelay = 0;

    // Factor 1: Task is on critical path
    if (isCritical) {
        scheduleRisk += 20;
        delayProbability += 15;
    }

    // Factor 2: Zero or negative float
    if (floatDays <= 0) {
        scheduleRisk += 25;
        delayProbability += 20;
        expectedDelay += Math.abs(floatDays) + 2;
    } else if (floatDays < 3) {
        scheduleRisk += 15;
        delayProbability += 10;
    }

    // Factor 3: Task duration (longer tasks have more risk)
    const duration = task.estimatedHours || 8;
    if (duration > 80) { // More than 2 weeks
        scheduleRisk += 15;
        delayProbability += 10;
        expectedDelay += Math.ceil(duration / 40); // 1 day per week
    } else if (duration > 40) { // More than 1 week
        scheduleRisk += 10;
        delayProbability += 5;
    }

    // Factor 4: Task status and due date
    if (task.status === 'in-progress' && task.dueDate) {
        const now = new Date();
        const due = new Date(task.dueDate);
        if (now > due) {
            scheduleRisk += 30;
            delayProbability += 40;
            const daysOverdue = Math.floor((now.getTime() - due.getTime()) / (24 * 60 * 60 * 1000));
            expectedDelay += daysOverdue;
        }
    }

    // Factor 5: Number of dependencies
    const predecessorCount = allDependencies.filter(d => d.taskId === task.id).length;
    if (predecessorCount > 3) {
        scheduleRisk += 15;
        delayProbability += 10;
        expectedDelay += predecessorCount;
    } else if (predecessorCount > 1) {
        scheduleRisk += 5;
        delayProbability += 5;
    }

    // Cap risk at 100
    scheduleRisk = Math.min(100, scheduleRisk);
    delayProbability = Math.min(100, delayProbability);

    // Generate risk factors
    const riskFactors: RiskFactor[] = [];

    if (isCritical) {
        riskFactors.push({
            id: crypto.randomUUID(),
            taskId: task.id,
            category: 'schedule',
            name: 'Critical Path Task',
            description: `Task "${task.title}" is on the critical path. Any delay will impact project completion.`,
            probability: delayProbability,
            impact: 8,
            riskScore: calculateRiskScore(delayProbability, 8),
            level: getRiskLevel(calculateRiskScore(delayProbability, 8)),
            mitigation: 'Monitor closely and ensure resources are available.',
            identifiedAt: new Date(),
            status: 'open',
        });
    }

    if (floatDays <= 0 && !isCritical) {
        riskFactors.push({
            id: crypto.randomUUID(),
            taskId: task.id,
            category: 'schedule',
            name: 'Negative Float',
            description: `Task "${task.title}" has negative float and is behind schedule.`,
            probability: 80,
            impact: 7,
            riskScore: calculateRiskScore(80, 7),
            level: 'high',
            mitigation: 'Consider fast-tracking or adding resources.',
            identifiedAt: new Date(),
            status: 'open',
        });
    }

    return {
        taskId: task.id,
        taskName: task.title,
        isCritical,
        scheduleRisk,
        delayProbability,
        expectedDelay,
        riskFactors,
        floatDays,
        bufferConsumed: floatDays > 0 ? Math.max(0, (1 - floatDays / 10) * 100) : 100,
        performanceIndex: 1.0, // Would calculate from actual data
        trendDirection: 'stable',
    };
}

/**
 * Perform simplified Monte Carlo simulation
 */
export function runMonteCarloSimulation(
    tasksWithDeps: TaskWithDependencies[],
    iterations: number = 1000
): MonteCarloResult {
    const durations: number[] = [];
    const criticalTasks = tasksWithDeps.filter(t => t.isCritical);

    for (let i = 0; i < iterations; i++) {
        let totalDuration = 0;

        for (const task of criticalTasks) {
            // Base duration in days
            const baseDuration = (task.estimatedHours || 8) / 8;

            // Add variability based on risk factors
            const variability = Math.random() * 0.4 - 0.1; // -10% to +30%
            const risk = Math.random() * 0.2; // Additional 0-20% risk

            totalDuration += baseDuration * (1 + variability + risk);
        }

        durations.push(totalDuration);
    }

    durations.sort((a, b) => a - b);

    const p10Index = Math.floor(iterations * 0.1);
    const p50Index = Math.floor(iterations * 0.5);
    const p90Index = Math.floor(iterations * 0.9);

    const mean = durations.reduce((a, b) => a + b, 0) / iterations;
    const variance = durations.reduce((sum, d) => sum + Math.pow(d - mean, 2), 0) / iterations;
    const stdDev = Math.sqrt(variance);

    const now = new Date();
    const addDays = (days: number) => new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

    return {
        p10: addDays(durations[p10Index]),
        p50: addDays(durations[p50Index]),
        p90: addDays(durations[p90Index]),
        mean: addDays(mean),
        stdDev,
    };
}

/**
 * Generate project risk summary
 */
export async function generateProjectRiskSummary(
    project: Project,
    tasks: Task[]
): Promise<ProjectRiskSummary> {
    // Get critical path
    const tasksWithDeps = calculateCriticalPath(tasks);

    // Build dependency list for analysis
    const allDependencies: TaskDependency[] = [];
    for (const task of tasks) {
        for (const depId of task.dependencies || []) {
            allDependencies.push({
                taskId: task.id,
                dependsOnTaskId: depId,
                type: 'finish-to-start',
            });
        }
    }

    // Create a map for quick lookup
    const taskDepsMap = new Map<string, TaskWithDependencies>();
    for (const twd of tasksWithDeps) {
        taskDepsMap.set(twd.id, twd);
    }

    // Analyze each task
    const taskProfiles = tasks.map(task =>
        analyzeTaskRisk(task, taskDepsMap.get(task.id), allDependencies)
    );

    // Run Monte Carlo simulation
    const monteCarlo = runMonteCarloSimulation(tasksWithDeps);

    // Calculate overall risk scores
    const criticalTasks = taskProfiles.filter(p => p.isCritical);
    const criticalPathRisk = criticalTasks.length > 0
        ? criticalTasks.reduce((sum, p) => sum + p.scheduleRisk, 0) / criticalTasks.length
        : 0;

    const scheduleRiskScore = taskProfiles.reduce((sum, p) => sum + p.scheduleRisk, 0) / Math.max(1, tasks.length);
    const overallRiskScore = Math.round((criticalPathRisk * 0.6 + scheduleRiskScore * 0.4));

    // Collect all risk factors
    const allRisks: RiskFactor[] = taskProfiles.flatMap(p => p.riskFactors);

    // Sort by risk score and get top risks
    const topRisks = [...allRisks]
        .sort((a, b) => b.riskScore - a.riskScore)
        .slice(0, 5);

    // Count risks by level
    const risksByLevel: Record<RiskLevel, number> = {
        low: 0,
        medium: 0,
        high: 0,
        critical: 0,
    };
    allRisks.forEach(r => risksByLevel[r.level]++);

    // Count risks by category
    const risksByCategory: Record<RiskCategory, number> = {
        schedule: 0,
        resource: 0,
        dependency: 0,
        weather: 0,
        material: 0,
        permit: 0,
        design: 0,
        scope: 0,
        quality: 0,
        safety: 0,
    };
    allRisks.forEach(r => risksByCategory[r.category]++);

    // Calculate on-time probability
    const projectEndDate = project.endDate ? new Date(project.endDate) : monteCarlo.p50;
    const onTimeProbability = Math.max(0, Math.min(100,
        100 - (monteCarlo.p90.getTime() - projectEndDate.getTime()) / (24 * 60 * 60 * 1000) * 5
    ));

    // Calculate critical path length.
    // `Math.max(...[])` is -Infinity, not 0. On a brand-new project — no tasks
    // yet — that reached the dashboard analytics widget and the generated report
    // as the literal text "-Infinity days". A project with no tasks has a
    // critical path of zero, which is both true and printable.
    const finishes = tasksWithDeps.map(t => t.earliestFinish).filter(Number.isFinite);
    const criticalPathLength = finishes.length > 0 ? Math.max(...finishes) / 8 : 0;

    // Calculate minimum buffer
    const positiveFloats = tasksWithDeps.map(t => t.slack).filter(f => f > 0);
    const criticalPathBuffer = positiveFloats.length > 0 ? Math.min(...positiveFloats) : 0;

    // Generate recommendations
    const recommendations: string[] = [];

    if (criticalPathRisk > 50) {
        recommendations.push('Critical path risk is high. Consider fast-tracking or adding resources to critical tasks.');
    }

    if (risksByLevel.critical > 0) {
        recommendations.push(`Address ${risksByLevel.critical} critical risk(s) immediately.`);
    }

    if (onTimeProbability < 50) {
        recommendations.push('Project has low probability of on-time completion. Review schedule and adjust expectations.');
    }

    const highRiskTasks = taskProfiles.filter(p => p.scheduleRisk > 50);
    if (highRiskTasks.length > 0) {
        recommendations.push(`Monitor ${highRiskTasks.length} high-risk task(s) closely: ${highRiskTasks.map(t => t.taskName).slice(0, 3).join(', ')}`);
    }

    return {
        projectId: project.id,
        overallRiskScore,
        scheduleRiskScore: Math.round(scheduleRiskScore),
        riskLevel: getRiskLevel(overallRiskScore),
        criticalPathRisk: Math.round(criticalPathRisk),
        criticalPathLength: Math.round(criticalPathLength),
        criticalPathBuffer,
        risksByLevel,
        risksByCategory,
        topRisks,
        onTimeProbability: Math.round(onTimeProbability),
        expectedCompletionDate: monteCarlo.p50,
        worstCaseCompletionDate: monteCarlo.p90,
        taskProfiles,
        recommendations,
    };
}

// ============================================================================
// Risk Management Functions
// ============================================================================

/**
 * Add a custom risk factor
 */
export function addRiskFactor(
    risk: Omit<RiskFactor, 'id' | 'riskScore' | 'level' | 'identifiedAt'>
): RiskFactor {
    const riskScore = calculateRiskScore(risk.probability, risk.impact);

    return {
        id: crypto.randomUUID(),
        ...risk,
        riskScore,
        level: getRiskLevel(riskScore),
        identifiedAt: new Date(),
    };
}

/**
 * Update risk factor status
 */
export function updateRiskStatus(
    risk: RiskFactor,
    status: RiskFactor['status']
): RiskFactor {
    return { ...risk, status };
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Get risk level color class
 */
export function getRiskLevelColor(level: RiskLevel): string {
    const colorMap: Record<RiskLevel, string> = {
        low: 'bg-green-100 text-green-800',
        medium: 'bg-yellow-100 text-yellow-800',
        high: 'bg-orange-100 text-orange-800',
        critical: 'bg-red-100 text-red-800',
    };
    return colorMap[level];
}

/**
 * Get risk level text
 */
export function getRiskLevelText(level: RiskLevel): string {
    const textMap: Record<RiskLevel, string> = {
        low: 'Low Risk',
        medium: 'Medium Risk',
        high: 'High Risk',
        critical: 'Critical Risk',
    };
    return textMap[level];
}

/**
 * Get category display text
 */
export function getCategoryText(category: RiskCategory): string {
    const categoryMap: Record<RiskCategory, string> = {
        schedule: 'Schedule',
        resource: 'Resource',
        dependency: 'Dependency',
        weather: 'Weather',
        material: 'Material',
        permit: 'Permit',
        design: 'Design',
        scope: 'Scope',
        quality: 'Quality',
        safety: 'Safety',
    };
    return categoryMap[category];
}

/**
 * Format risk score with color
 */
export function formatRiskScore(score: number): { text: string; color: string } {
    const level = getRiskLevel(score);
    return {
        text: `${score}/100`,
        color: getRiskLevelColor(level),
    };
}



