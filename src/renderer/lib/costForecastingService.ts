/**
 * Cost Forecasting Service (Phase 3.2)
 * 
 * Predicts cost overruns before they happen using:
 * - Earned Value Management (EVM) trends
 * - Linear regression forecasting
 * - Monte Carlo cost simulation
 * - Early warning indicators
 */

import type { Project, Task } from '../../shared/types';
import {
    calculateProjectCostSummary,
    calculateCPI,
    calculateSPI,
    calculateEAC,
    calculateETC,
    calculateVAC,
    formatCurrency,
} from './costTrackingService';
import { getTimeSummary } from './timeTrackingService';
import { isCompletedTask } from './taskStatus';

// ============================================================================
// Types
// ============================================================================

export type ForecastMethod = 'evm' | 'linear' | 'monte-carlo' | 'weighted';
export type CostTrend = 'improving' | 'stable' | 'declining' | 'critical';
export type AlertLevel = 'none' | 'watch' | 'warning' | 'critical';

export interface CostForecast {
    projectId: string;
    forecastDate: Date;

    // Current status
    budgetAtCompletion: number;
    actualCost: number;
    earnedValue: number;
    plannedValue: number;

    // Performance indices
    costPerformanceIndex: number;
    schedulePerformanceIndex: number;

    // Forecasts by method
    forecasts: {
        evm: EVMForecast;
        linear: LinearForecast;
        monteCarlo: MonteCarloForecast;
        weighted: WeightedForecast;
    };

    // Recommended forecast
    recommendedForecast: number;
    recommendedMethod: ForecastMethod;

    // Variance analysis
    varianceAtCompletion: number;
    variancePercent: number;

    // Trend analysis
    trend: CostTrend;
    trendDescription: string;

    // Alerts
    alerts: CostAlert[];
    alertLevel: AlertLevel;

    // Recommendations
    recommendations: string[];
}

export interface EVMForecast {
    estimateAtCompletion: number;
    estimateToComplete: number;
    varianceAtCompletion: number;
    method: string;
}

export interface LinearForecast {
    estimateAtCompletion: number;
    confidence: number;
    rSquared: number;
    dataPoints: number;
}

export interface MonteCarloForecast {
    p10: number; // 10th percentile (optimistic)
    p50: number; // 50th percentile (most likely)
    p90: number; // 90th percentile (pessimistic)
    iterations: number;
}

export interface WeightedForecast {
    estimateAtCompletion: number;
    weights: Record<ForecastMethod, number>;
}

export interface CostAlert {
    id: string;
    level: AlertLevel;
    type: string;
    message: string;
    value: number;
    threshold: number;
    recommendation: string;
    createdAt: Date;
}

export interface CostHistoryPoint {
    date: Date;
    actualCost: number;
    plannedValue: number;
    earnedValue: number;
    cpi: number;
    spi: number;
}

export interface CostForecastConfig {
    // Alert thresholds
    cpiWarningThreshold: number;
    cpiCriticalThreshold: number;
    spiWarningThreshold: number;
    spiCriticalThreshold: number;
    varianceWarningPercent: number;
    varianceCriticalPercent: number;

    // Forecast weights
    evmWeight: number;
    linearWeight: number;
    monteCarloWeight: number;
}

const DEFAULT_CONFIG: CostForecastConfig = {
    cpiWarningThreshold: 0.95,
    cpiCriticalThreshold: 0.85,
    spiWarningThreshold: 0.95,
    spiCriticalThreshold: 0.85,
    varianceWarningPercent: 5,
    varianceCriticalPercent: 15,
    evmWeight: 0.4,
    linearWeight: 0.3,
    monteCarloWeight: 0.3,
};

// ============================================================================
// Main Forecasting Function
// ============================================================================

/**
 * Generate cost forecast for a project
 */
export async function generateCostForecast(
    project: Project,
    tasks: Task[],
    config: Partial<CostForecastConfig> = {}
): Promise<CostForecast> {
    const cfg = { ...DEFAULT_CONFIG, ...config };

    // Get current cost data
    const timeSummary = await getTimeSummary(project.id);
    const costSummary = calculateProjectCostSummary(project, tasks, timeSummary);

    // Calculate EVM values
    const budgetAtCompletion = project.budget || 0;
    const actualCost = costSummary.totalActual;

    // Calculate earned value based on task completion
    const earnedValue = calculateEarnedValue(tasks, budgetAtCompletion);

    // Calculate planned value based on schedule
    const plannedValue = calculatePlannedValue(project, tasks, budgetAtCompletion);

    // Calculate performance indices
    const costPerformanceIndex = calculateCPI(earnedValue, actualCost);
    const schedulePerformanceIndex = calculateSPI(earnedValue, plannedValue);

    // Generate forecasts
    const evmForecast = generateEVMForecast(budgetAtCompletion, actualCost, costPerformanceIndex);
    const linearForecast = await generateLinearForecast(project.id, budgetAtCompletion, actualCost);
    const monteCarloForecast = generateMonteCarloForecast(budgetAtCompletion, actualCost, costPerformanceIndex);
    const weightedForecast = generateWeightedForecast(evmForecast, linearForecast, monteCarloForecast, cfg);

    // Determine recommended forecast
    const { recommendedForecast, recommendedMethod } = determineRecommendedForecast(
        evmForecast,
        linearForecast,
        monteCarloForecast,
        weightedForecast,
        costPerformanceIndex
    );

    // Calculate variance
    const varianceAtCompletion = budgetAtCompletion - recommendedForecast;
    const variancePercent = budgetAtCompletion > 0
        ? (varianceAtCompletion / budgetAtCompletion) * 100
        : 0;

    // Analyze trend
    const trend = analyzeTrend(costPerformanceIndex, schedulePerformanceIndex);
    const trendDescription = getTrendDescription(trend, costPerformanceIndex, schedulePerformanceIndex);

    // Generate alerts
    const alerts = generateAlerts(
        costPerformanceIndex,
        schedulePerformanceIndex,
        variancePercent,
        cfg
    );

    const alertLevel = getHighestAlertLevel(alerts);

    // Generate recommendations
    const recommendations = generateRecommendations(
        costPerformanceIndex,
        schedulePerformanceIndex,
        variancePercent,
        trend,
        alerts
    );

    return {
        projectId: project.id,
        forecastDate: new Date(),
        budgetAtCompletion,
        actualCost,
        earnedValue,
        plannedValue,
        costPerformanceIndex,
        schedulePerformanceIndex,
        forecasts: {
            evm: evmForecast,
            linear: linearForecast,
            monteCarlo: monteCarloForecast,
            weighted: weightedForecast,
        },
        recommendedForecast,
        recommendedMethod,
        varianceAtCompletion,
        variancePercent,
        trend,
        trendDescription,
        alerts,
        alertLevel,
        recommendations,
    };
}

// ============================================================================
// EVM Calculations
// ============================================================================

/**
 * Calculate earned value from task completion
 */
function calculateEarnedValue(tasks: Task[], budget: number): number {
    if (tasks.length === 0) return 0;

    // Calculate based on task completion percentages
    const totalWeight = tasks.reduce((sum, task) => sum + (task.estimatedHours || 8), 0);
    let earnedValue = 0;

    for (const task of tasks) {
        const taskWeight = (task.estimatedHours || 8) / totalWeight;
        const taskBudget = budget * taskWeight;
        const completion = isCompletedTask(task) ? 1 : 0.5; // Simplified
        earnedValue += taskBudget * completion;
    }

    return earnedValue;
}

/**
 * Calculate planned value based on schedule
 */
function calculatePlannedValue(project: Project, _tasks: Task[], budget: number): number {
    if (!project.startDate || !project.endDate) {
        return budget * 0.5; // Default to 50% if no dates
    }

    const now = new Date();
    const start = new Date(project.startDate);
    const end = new Date(project.endDate);

    if (now <= start) return 0;
    if (now >= end) return budget;

    const totalDuration = end.getTime() - start.getTime();
    const elapsed = now.getTime() - start.getTime();
    const progress = elapsed / totalDuration;

    return budget * progress;
}

/**
 * Generate EVM-based forecast
 */
function generateEVMForecast(
    budgetAtCompletion: number,
    actualCost: number,
    cpi: number
): EVMForecast {
    // EAC = BAC / CPI
    const estimateAtCompletion = calculateEAC(budgetAtCompletion, cpi);
    const estimateToComplete = calculateETC(estimateAtCompletion, actualCost);
    const varianceAtCompletion = calculateVAC(budgetAtCompletion, estimateAtCompletion);

    return {
        estimateAtCompletion,
        estimateToComplete,
        varianceAtCompletion,
        method: 'EAC = BAC / CPI',
    };
}

// ============================================================================
// Linear Regression Forecast
// ============================================================================

/**
 * Generate linear regression forecast
 */
async function generateLinearForecast(
    projectId: string,
    budgetAtCompletion: number,
    currentActualCost: number
): Promise<LinearForecast> {
    // Get historical data (simplified - would normally query database)
    const history = await getCostHistory(projectId);

    if (history.length < 3) {
        // Not enough data for regression, use simple projection
        return {
            estimateAtCompletion: budgetAtCompletion,
            confidence: 0.5,
            rSquared: 0,
            dataPoints: history.length,
        };
    }

    // Perform linear regression
    const { slope, intercept, rSquared } = linearRegression(
        history.map((_h, i) => i),
        history.map(h => h.actualCost)
    );

    // Project to completion (assuming 100% progress)
    const projectedCost = intercept + slope * history.length * 1.5; // Simplified

    return {
        estimateAtCompletion: Math.max(projectedCost, currentActualCost),
        confidence: Math.min(0.95, 0.5 + rSquared * 0.45),
        rSquared,
        dataPoints: history.length,
    };
}

/**
 * Get cost history for a project
 */
async function getCostHistory(_projectId: string): Promise<CostHistoryPoint[]> {
    // Simplified - would normally query from database
    // Return mock data for now
    const now = Date.now();
    const day = 24 * 60 * 60 * 1000;

    return [
        { date: new Date(now - 30 * day), actualCost: 10000, plannedValue: 12000, earnedValue: 11000, cpi: 1.1, spi: 0.92 },
        { date: new Date(now - 20 * day), actualCost: 25000, plannedValue: 28000, earnedValue: 26000, cpi: 1.04, spi: 0.93 },
        { date: new Date(now - 10 * day), actualCost: 42000, plannedValue: 45000, earnedValue: 43000, cpi: 1.02, spi: 0.96 },
        { date: new Date(now), actualCost: 58000, plannedValue: 60000, earnedValue: 57000, cpi: 0.98, spi: 0.95 },
    ];
}

/**
 * Simple linear regression
 */
function linearRegression(x: number[], y: number[]): { slope: number; intercept: number; rSquared: number } {
    const n = x.length;
    if (n === 0) return { slope: 0, intercept: 0, rSquared: 0 };

    const sumX = x.reduce((a, b) => a + b, 0);
    const sumY = y.reduce((a, b) => a + b, 0);
    const sumXY = x.reduce((total, xi, i) => total + xi * y[i], 0);
    const sumX2 = x.reduce((total, xi) => total + xi * xi, 0);
    // sumY2 not needed for current regression calculation

    const slope = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX);
    const intercept = (sumY - slope * sumX) / n;

    // Calculate R-squared
    const yMean = sumY / n;
    const ssTotal = y.reduce((total, yi) => total + Math.pow(yi - yMean, 2), 0);
    const ssResidual = y.reduce((total, yi, i) => {
        const predicted = slope * x[i] + intercept;
        return total + Math.pow(yi - predicted, 2);
    }, 0);
    const rSquared = ssTotal > 0 ? 1 - ssResidual / ssTotal : 0;

    return { slope, intercept, rSquared };
}

// ============================================================================
// Monte Carlo Forecast
// ============================================================================

/**
 * Generate Monte Carlo forecast
 */
function generateMonteCarloForecast(
    budgetAtCompletion: number,
    actualCost: number,
    cpi: number,
    iterations: number = 1000
): MonteCarloForecast {
    const results: number[] = [];
    const remainingBudget = budgetAtCompletion - actualCost;

    for (let i = 0; i < iterations; i++) {
        // Simulate cost variation for remaining work
        const costVariation = 1 + (Math.random() - 0.3) * 0.5; // -30% to +20%
        const simulatedRemaining = remainingBudget * costVariation / Math.max(0.5, cpi);
        results.push(actualCost + simulatedRemaining);
    }

    results.sort((a, b) => a - b);

    return {
        p10: results[Math.floor(iterations * 0.1)],
        p50: results[Math.floor(iterations * 0.5)],
        p90: results[Math.floor(iterations * 0.9)],
        iterations,
    };
}

// ============================================================================
// Weighted Forecast
// ============================================================================

/**
 * Generate weighted average forecast
 */
function generateWeightedForecast(
    evm: EVMForecast,
    linear: LinearForecast,
    monteCarlo: MonteCarloForecast,
    config: CostForecastConfig
): WeightedForecast {
    const weights: Record<ForecastMethod, number> = {
        evm: config.evmWeight,
        linear: config.linearWeight,
        'monte-carlo': config.monteCarloWeight,
        weighted: 0, // Weighted is a combination, not a direct input
    };

    const totalWeight = weights.evm + weights.linear + weights['monte-carlo'];

    const estimateAtCompletion = (
        evm.estimateAtCompletion * weights.evm +
        linear.estimateAtCompletion * weights.linear +
        monteCarlo.p50 * weights['monte-carlo']
    ) / totalWeight;

    return {
        estimateAtCompletion,
        weights,
    };
}

// ============================================================================
// Forecast Selection
// ============================================================================

/**
 * Determine the best forecast to use
 */
function determineRecommendedForecast(
    evm: EVMForecast,
    linear: LinearForecast,
    monteCarlo: MonteCarloForecast,
    weighted: WeightedForecast,
    cpi: number
): { recommendedForecast: number; recommendedMethod: ForecastMethod } {
    // If CPI is very low, use Monte Carlo (more conservative)
    if (cpi < 0.85) {
        return { recommendedForecast: monteCarlo.p90, recommendedMethod: 'monte-carlo' };
    }

    // If we have good linear regression data, use weighted
    if (linear.rSquared > 0.8) {
        return { recommendedForecast: weighted.estimateAtCompletion, recommendedMethod: 'weighted' };
    }

    // Default to EVM
    return { recommendedForecast: evm.estimateAtCompletion, recommendedMethod: 'evm' };
}

// ============================================================================
// Trend Analysis
// ============================================================================

/**
 * Analyze cost trend
 */
function analyzeTrend(cpi: number, spi: number): CostTrend {
    if (cpi >= 1.0 && spi >= 1.0) return 'improving';
    if (cpi >= 0.95 && spi >= 0.95) return 'stable';
    if (cpi >= 0.85 || spi >= 0.85) return 'declining';
    return 'critical';
}

/**
 * Get trend description
 */
function getTrendDescription(trend: CostTrend, cpi: number, spi: number): string {
    switch (trend) {
        case 'improving':
            return `Project is performing well. CPI: ${cpi.toFixed(2)}, SPI: ${spi.toFixed(2)}. On track for completion within budget.`;
        case 'stable':
            return `Project is performing close to plan. CPI: ${cpi.toFixed(2)}, SPI: ${spi.toFixed(2)}. Monitor closely for changes.`;
        case 'declining':
            return `Project performance is declining. CPI: ${cpi.toFixed(2)}, SPI: ${spi.toFixed(2)}. Action recommended.`;
        case 'critical':
            return `Project is significantly over budget/behind schedule. CPI: ${cpi.toFixed(2)}, SPI: ${spi.toFixed(2)}. Immediate action required.`;
    }
}

// ============================================================================
// Alerts
// ============================================================================

/**
 * Generate cost alerts
 */
function generateAlerts(
    cpi: number,
    spi: number,
    variancePercent: number,
    config: CostForecastConfig
): CostAlert[] {
    const alerts: CostAlert[] = [];

    // CPI alerts
    if (cpi < config.cpiCriticalThreshold) {
        alerts.push({
            id: crypto.randomUUID(),
            level: 'critical',
            type: 'cpi',
            message: `Cost Performance Index is critically low at ${cpi.toFixed(2)}`,
            value: cpi,
            threshold: config.cpiCriticalThreshold,
            recommendation: 'Review cost control measures immediately. Consider scope reduction or additional budget.',
            createdAt: new Date(),
        });
    } else if (cpi < config.cpiWarningThreshold) {
        alerts.push({
            id: crypto.randomUUID(),
            level: 'warning',
            type: 'cpi',
            message: `Cost Performance Index is below target at ${cpi.toFixed(2)}`,
            value: cpi,
            threshold: config.cpiWarningThreshold,
            recommendation: 'Review cost trends and identify areas for efficiency improvement.',
            createdAt: new Date(),
        });
    }

    // SPI alerts
    if (spi < config.spiCriticalThreshold) {
        alerts.push({
            id: crypto.randomUUID(),
            level: 'critical',
            type: 'spi',
            message: `Schedule Performance Index is critically low at ${spi.toFixed(2)}`,
            value: spi,
            threshold: config.spiCriticalThreshold,
            recommendation: 'Schedule recovery plan needed. Consider fast-tracking or adding resources.',
            createdAt: new Date(),
        });
    } else if (spi < config.spiWarningThreshold) {
        alerts.push({
            id: crypto.randomUUID(),
            level: 'warning',
            type: 'spi',
            message: `Schedule Performance Index is below target at ${spi.toFixed(2)}`,
            value: spi,
            threshold: config.spiWarningThreshold,
            recommendation: 'Monitor schedule closely and identify causes of delays.',
            createdAt: new Date(),
        });
    }

    // Variance alerts
    if (Math.abs(variancePercent) > config.varianceCriticalPercent) {
        alerts.push({
            id: crypto.randomUUID(),
            level: 'critical',
            type: 'variance',
            message: `Budget variance exceeds ${config.varianceCriticalPercent}%`,
            value: variancePercent,
            threshold: config.varianceCriticalPercent,
            recommendation: 'Prepare change order or budget revision request.',
            createdAt: new Date(),
        });
    } else if (Math.abs(variancePercent) > config.varianceWarningPercent) {
        alerts.push({
            id: crypto.randomUUID(),
            level: 'warning',
            type: 'variance',
            message: `Budget variance exceeds ${config.varianceWarningPercent}%`,
            value: variancePercent,
            threshold: config.varianceWarningPercent,
            recommendation: 'Review cost forecasts and prepare contingency plans.',
            createdAt: new Date(),
        });
    }

    return alerts;
}

/**
 * Get highest alert level
 */
function getHighestAlertLevel(alerts: CostAlert[]): AlertLevel {
    if (alerts.some(a => a.level === 'critical')) return 'critical';
    if (alerts.some(a => a.level === 'warning')) return 'warning';
    if (alerts.some(a => a.level === 'watch')) return 'watch';
    return 'none';
}

// ============================================================================
// Recommendations
// ============================================================================

/**
 * Generate cost recommendations
 */
function generateRecommendations(
    cpi: number,
    spi: number,
    variancePercent: number,
    trend: CostTrend,
    alerts: CostAlert[]
): string[] {
    const recommendations: string[] = [];

    // Add alert recommendations
    recommendations.push(...alerts.map(a => a.recommendation));

    // Add trend-based recommendations
    if (trend === 'declining' || trend === 'critical') {
        recommendations.push('Conduct detailed cost review with project team.');
        recommendations.push('Update stakeholders on forecast changes.');
    }

    if (cpi < 1 && spi < 1) {
        recommendations.push('Both cost and schedule are underperforming. Consider scope review.');
    }

    if (variancePercent < -10) {
        recommendations.push('Prepare formal change request for budget increase.');
    }

    // Remove duplicates
    return [...new Set(recommendations)];
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Get alert level color
 */
export function getAlertLevelColor(level: AlertLevel): string {
    const colorMap: Record<AlertLevel, string> = {
        none: 'bg-gray-100 text-gray-600',
        watch: 'bg-blue-100 text-blue-800',
        warning: 'bg-yellow-100 text-yellow-800',
        critical: 'bg-red-100 text-red-800',
    };
    return colorMap[level];
}

/**
 * Get trend color
 */
export function getTrendColor(trend: CostTrend): string {
    const colorMap: Record<CostTrend, string> = {
        improving: 'text-green-600',
        stable: 'text-blue-600',
        declining: 'text-yellow-600',
        critical: 'text-red-600',
    };
    return colorMap[trend];
}

/**
 * Format forecast for display
 */
export function formatForecast(forecast: CostForecast): string {
    const overUnder = forecast.varianceAtCompletion >= 0 ? 'under' : 'over';
    const amount = formatCurrency(Math.abs(forecast.varianceAtCompletion));

    return `Forecast: ${formatCurrency(forecast.recommendedForecast)} (${overUnder} budget by ${amount})`;
}



