/**
 * Cost Tracking Service (Phase 2.2)
 * 
 * Provides budget vs actual cost tracking with variance analysis.
 * Features:
 * - Budget allocation
 * - Cost tracking
 * - Variance calculation
 * - Forecasting
 */

import type { Project, Task, TimeSummary } from '../../shared/types';
import { isCompletedTask } from './taskStatus';
import { formatCurrency as sharedFormatCurrency } from './currencyFormat';

// ============================================================================
// Types
// ============================================================================

export interface CostCategory {
    id: string;
    projectId: string;
    name: string;
    budgetAmount: number;
    actualAmount: number;
    committedAmount: number;
    category: 'labor' | 'materials' | 'equipment' | 'subcontractor' | 'overhead' | 'other';
    notes?: string;
}

export interface CostEntry {
    id: string;
    projectId: string;
    categoryId: string;
    description: string;
    amount: number;
    date: Date;
    type: 'actual' | 'committed' | 'forecast';
    vendor?: string;
    invoiceNumber?: string;
    approved: boolean;
    approvedBy?: string;
    createdAt: Date;
}

export interface BudgetVariance {
    categoryId: string;
    categoryName: string;
    budget: number;
    actual: number;
    committed: number;
    remaining: number;
    variance: number;
    variancePercent: number;
    status: 'under' | 'on-track' | 'over' | 'critical';
}

export interface ProjectCostSummary {
    projectId: string;
    totalBudget: number;
    totalActual: number;
    totalCommitted: number;
    totalRemaining: number;
    totalVariance: number;
    variancePercent: number;
    percentComplete: number;
    categories: BudgetVariance[];
    laborCost: number;
    materialCost: number;
    equipmentCost: number;
    subcontractorCost: number;
    overheadCost: number;
}

// ============================================================================
// Cost Calculations
// ============================================================================

/**
 * Calculate budget variance for a category
 */
export function calculateVariance(
    budget: number,
    actual: number,
    committed: number
): BudgetVariance {
    const totalSpent = actual + committed;
    const remaining = budget - totalSpent;
    const variance = budget - totalSpent;
    const variancePercent = budget > 0 ? (variance / budget) * 100 : 0;

    let status: BudgetVariance['status'];
    if (variancePercent > 10) {
        status = 'under';
    } else if (variancePercent >= -5) {
        status = 'on-track';
    } else if (variancePercent >= -15) {
        status = 'over';
    } else {
        status = 'critical';
    }

    return {
        categoryId: '',
        categoryName: '',
        budget,
        actual,
        committed,
        remaining,
        variance,
        variancePercent,
        status,
    };
}

/**
 * Calculate project cost summary from time entries and tasks
 */
export function calculateProjectCostSummary(
    project: Project,
    tasks: Task[],
    timeSummary?: TimeSummary,
    categories?: CostCategory[]
): ProjectCostSummary {
    // Calculate labor cost from time entries
    const laborCost = timeSummary?.totalCost || 0;

    // Calculate estimated costs from tasks
    let taskEstimatedCost = 0;
    let taskActualCost = 0;

    for (const task of tasks) {
        if (task.estimatedHours) {
            // Assume average hourly rate of $50 for estimation
            taskEstimatedCost += task.estimatedHours * 50;
        }
        if (task.actualHours) {
            taskActualCost += task.actualHours * 50;
        }
    }

    // Use categories if provided, otherwise create default structure
    const budgetCategories: BudgetVariance[] = categories?.map(cat => ({
        categoryId: cat.id,
        categoryName: cat.name,
        budget: cat.budgetAmount,
        actual: cat.actualAmount,
        committed: cat.committedAmount,
        remaining: cat.budgetAmount - cat.actualAmount - cat.committedAmount,
        variance: cat.budgetAmount - cat.actualAmount - cat.committedAmount,
        variancePercent: cat.budgetAmount > 0
            ? ((cat.budgetAmount - cat.actualAmount - cat.committedAmount) / cat.budgetAmount) * 100
            : 0,
        status: 'on-track' as const,
    })) || [
            {
                categoryId: 'labor',
                categoryName: 'Labor',
                budget: (project.budget || 0) * 0.4,
                actual: laborCost,
                committed: 0,
                remaining: (project.budget || 0) * 0.4 - laborCost,
                variance: (project.budget || 0) * 0.4 - laborCost,
                variancePercent: project.budget ? ((project.budget * 0.4 - laborCost) / (project.budget * 0.4)) * 100 : 0,
                status: 'on-track' as const,
            },
            {
                categoryId: 'materials',
                categoryName: 'Materials',
                budget: (project.budget || 0) * 0.3,
                actual: 0,
                committed: 0,
                remaining: (project.budget || 0) * 0.3,
                variance: (project.budget || 0) * 0.3,
                variancePercent: 100,
                status: 'under' as const,
            },
            {
                categoryId: 'equipment',
                categoryName: 'Equipment',
                budget: (project.budget || 0) * 0.1,
                actual: 0,
                committed: 0,
                remaining: (project.budget || 0) * 0.1,
                variance: (project.budget || 0) * 0.1,
                variancePercent: 100,
                status: 'under' as const,
            },
            {
                categoryId: 'subcontractor',
                categoryName: 'Subcontractors',
                budget: (project.budget || 0) * 0.15,
                actual: 0,
                committed: 0,
                remaining: (project.budget || 0) * 0.15,
                variance: (project.budget || 0) * 0.15,
                variancePercent: 100,
                status: 'under' as const,
            },
            {
                categoryId: 'overhead',
                categoryName: 'Overhead',
                budget: (project.budget || 0) * 0.05,
                actual: 0,
                committed: 0,
                remaining: (project.budget || 0) * 0.05,
                variance: (project.budget || 0) * 0.05,
                variancePercent: 100,
                status: 'under' as const,
            },
        ];

    // Calculate totals
    const totalBudget = project.budget || 0;
    const totalActual = budgetCategories.reduce((sum, cat) => sum + cat.actual, 0);
    const totalCommitted = budgetCategories.reduce((sum, cat) => sum + cat.committed, 0);
    const totalRemaining = totalBudget - totalActual - totalCommitted;
    const totalVariance = totalBudget - totalActual - totalCommitted;
    const variancePercent = totalBudget > 0 ? (totalVariance / totalBudget) * 100 : 0;

    // Calculate percent complete based on tasks
    const completedTasks = tasks.filter(t => isCompletedTask(t)).length;
    const percentComplete = tasks.length > 0 ? (completedTasks / tasks.length) * 100 : 0;

    return {
        projectId: project.id,
        totalBudget,
        totalActual,
        totalCommitted,
        totalRemaining,
        totalVariance,
        variancePercent,
        percentComplete,
        categories: budgetCategories,
        laborCost,
        materialCost: budgetCategories.find(c => c.categoryId === 'materials')?.actual || 0,
        equipmentCost: budgetCategories.find(c => c.categoryId === 'equipment')?.actual || 0,
        subcontractorCost: budgetCategories.find(c => c.categoryId === 'subcontractor')?.actual || 0,
        overheadCost: budgetCategories.find(c => c.categoryId === 'overhead')?.actual || 0,
    };
}

/**
 * Calculate cost performance index (CPI)
 * CPI = Earned Value / Actual Cost
 * CPI > 1 means under budget, CPI < 1 means over budget
 */
export function calculateCPI(earnedValue: number, actualCost: number): number {
    if (actualCost === 0) return 1;
    return earnedValue / actualCost;
}

/**
 * Calculate schedule performance index (SPI)
 * SPI = Earned Value / Planned Value
 * SPI > 1 means ahead of schedule, SPI < 1 means behind schedule
 */
export function calculateSPI(earnedValue: number, plannedValue: number): number {
    if (plannedValue === 0) return 1;
    return earnedValue / plannedValue;
}

/**
 * Estimate at Completion (EAC)
 * EAC = Budget at Completion / CPI
 */
export function calculateEAC(budgetAtCompletion: number, cpi: number): number {
    if (cpi === 0) return budgetAtCompletion;
    return budgetAtCompletion / cpi;
}

/**
 * Estimate to Complete (ETC)
 * ETC = EAC - Actual Cost
 */
export function calculateETC(eac: number, actualCost: number): number {
    return eac - actualCost;
}

/**
 * Variance at Completion (VAC)
 * VAC = Budget at Completion - EAC
 */
export function calculateVAC(budgetAtCompletion: number, eac: number): number {
    return budgetAtCompletion - eac;
}

/**
 * Format currency for display
 */
export function formatCurrency(amount: number, currency: string = 'ISK'): string {
    // Project budget vs actual is Icelandic krónur, not dollars, and the grouping
    // must not depend on ICU data the WebView2 runtime may not ship.
    return sharedFormatCurrency(amount, currency);
}

/**
 * Format percentage for display
 */
export function formatPercent(value: number): string {
    return `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;
}

/**
 * Get status color class
 */
export function getStatusColor(status: BudgetVariance['status']): string {
    switch (status) {
        case 'under':
            return 'text-green-600 bg-green-100';
        case 'on-track':
            return 'text-blue-600 bg-blue-100';
        case 'over':
            return 'text-yellow-600 bg-yellow-100';
        case 'critical':
            return 'text-red-600 bg-red-100';
        default:
            return 'text-gray-600 bg-gray-100';
    }
}



