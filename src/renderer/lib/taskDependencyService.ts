/**
 * Task Dependency Service (Phase 1.4)
 * 
 * Manages predecessor/successor relationships between tasks.
 * Features:
 * - Add/remove dependencies
 * - Detect circular dependencies
 * - Calculate critical path
 * - Determine task scheduling
 */

import type { Task } from '../../shared/types';
import { tauriAdapter } from './tauriAdapter';
import { isOpenTask } from './taskStatus';

// Helper to invoke Tauri commands
async function invoke<T>(channel: string, data?: unknown): Promise<T> {
    return tauriAdapter.invoke<T>(channel, data);
}

// ============================================================================
// Types
// ============================================================================

export interface TaskDependency {
    taskId: string;
    dependsOnTaskId: string;
    type: 'finish-to-start' | 'start-to-start' | 'finish-to-finish' | 'start-to-finish';
}

export interface TaskWithDependencies extends Task {
    predecessors: string[];
    successors: string[];
    earliestStart: number;
    earliestFinish: number;
    latestStart: number;
    latestFinish: number;
    slack: number;
    isCritical: boolean;
}

export type DependencyType = 'finish-to-start' | 'start-to-start' | 'finish-to-finish' | 'start-to-finish';

// ============================================================================
// Dependency Management
// ============================================================================

/**
 * Add a dependency to a task
 */
export async function addTaskDependency(
    taskId: string,
    dependsOnTaskId: string,
    _type: DependencyType = 'finish-to-start'
): Promise<Task> {
    // Get the current task
    const task = await invoke<Task>('task:get', { id: taskId });
    if (!task) {
        throw new Error('Task not found');
    }

    // Add dependency if not already present
    const dependencies = task.dependencies || [];
    if (!dependencies.includes(dependsOnTaskId)) {
        // Check for circular dependency
        const allTasks = await invoke<Task[]>('task:list', { projectId: task.projectId });
        if (wouldCreateCircularDependency(allTasks, dependsOnTaskId, taskId)) {
            throw new Error('Cannot add dependency: would create a circular dependency');
        }

        const updatedTask = {
            ...task,
            dependencies: [...dependencies, dependsOnTaskId],
            updatedAt: new Date(),
        };

        return invoke<Task>('task:update', {
            id: taskId,
            data: updatedTask,
        });
    }

    return task;
}

/**
 * Remove a dependency from a task
 */
export async function removeTaskDependency(
    taskId: string,
    dependsOnTaskId: string
): Promise<Task> {
    const task = await invoke<Task>('task:get', { id: taskId });
    if (!task) {
        throw new Error('Task not found');
    }

    const updatedTask = {
        ...task,
        dependencies: task.dependencies.filter(d => d !== dependsOnTaskId),
        updatedAt: new Date(),
    };

    return invoke<Task>('task:update', {
        id: taskId,
        data: updatedTask,
    });
}

/**
 * Check if adding a dependency would create a circular dependency
 */
export function wouldCreateCircularDependency(
    tasks: Task[],
    fromTaskId: string,
    toTaskId: string
): boolean {
    // Build adjacency list
    const graph = new Map<string, string[]>();
    for (const task of tasks) {
        graph.set(task.id, task.dependencies || []);
    }

    // Add the proposed edge
    const currentDeps = graph.get(toTaskId) || [];
    graph.set(toTaskId, [...currentDeps, fromTaskId]);

    // DFS to detect cycle
    const visited = new Set<string>();
    const recursionStack = new Set<string>();

    function hasCycle(node: string): boolean {
        visited.add(node);
        recursionStack.add(node);

        const neighbors = graph.get(node) || [];
        for (const neighbor of neighbors) {
            if (!visited.has(neighbor)) {
                if (hasCycle(neighbor)) return true;
            } else if (recursionStack.has(neighbor)) {
                return true;
            }
        }

        recursionStack.delete(node);
        return false;
    }

    // Check from the target task
    return hasCycle(toTaskId);
}

// ============================================================================
// Critical Path Calculation
// ============================================================================

/**
 * Calculate critical path for a set of tasks
 * Uses the Critical Path Method (CPM) algorithm
 */
export function calculateCriticalPath(tasks: Task[]): TaskWithDependencies[] {
    if (tasks.length === 0) return [];

    // Build task map and dependency graph
    const taskMap = new Map<string, TaskWithDependencies>();
    const successors = new Map<string, string[]>();

    for (const task of tasks) {
        taskMap.set(task.id, {
            ...task,
            predecessors: task.dependencies || [],
            successors: [],
            earliestStart: 0,
            earliestFinish: 0,
            latestStart: Infinity,
            latestFinish: Infinity,
            slack: 0,
            isCritical: false,
        });
        successors.set(task.id, []);
    }

    // Build successor relationships
    for (const task of tasks) {
        for (const depId of task.dependencies || []) {
            const succ = successors.get(depId) || [];
            succ.push(task.id);
            successors.set(depId, succ);
        }
    }

    // Update successors in task map
    for (const [id, succs] of successors) {
        const task = taskMap.get(id);
        if (task) {
            task.successors = succs;
        }
    }

    // Forward pass - calculate earliest start/finish
    const visited = new Set<string>();

    function forwardPass(taskId: string): void {
        if (visited.has(taskId)) return;
        visited.add(taskId);

        const task = taskMap.get(taskId);
        if (!task) return;

        // Earliest start is the maximum earliest finish of all predecessors
        let maxPredFinish = 0;
        for (const predId of task.predecessors) {
            const pred = taskMap.get(predId);
            if (pred && !visited.has(predId)) {
                forwardPass(predId);
            }
            if (pred) {
                maxPredFinish = Math.max(maxPredFinish, pred.earliestFinish);
            }
        }

        task.earliestStart = maxPredFinish;
        const duration = task.estimatedHours || 8; // Default 8 hours
        task.earliestFinish = maxPredFinish + duration;
    }

    // Run forward pass for all tasks
    for (const task of tasks) {
        forwardPass(task.id);
    }

    // Find project duration (maximum earliest finish)
    const projectDuration = Math.max(
        ...Array.from(taskMap.values()).map(t => t.earliestFinish)
    );

    // Backward pass - calculate latest start/finish
    const visitedBack = new Set<string>();

    function backwardPass(taskId: string): void {
        if (visitedBack.has(taskId)) return;
        visitedBack.add(taskId);

        const task = taskMap.get(taskId);
        if (!task) return;

        // Latest finish is the minimum latest start of all successors
        if (task.successors.length === 0) {
            task.latestFinish = projectDuration;
        } else {
            let minSuccStart = Infinity;
            for (const succId of task.successors) {
                const succ = taskMap.get(succId);
                if (succ && !visitedBack.has(succId)) {
                    backwardPass(succId);
                }
                if (succ) {
                    minSuccStart = Math.min(minSuccStart, succ.latestStart);
                }
            }
            task.latestFinish = minSuccStart === Infinity ? projectDuration : minSuccStart;
        }

        const duration = task.estimatedHours || 8;
        task.latestStart = task.latestFinish - duration;
        task.slack = task.latestStart - task.earliestStart;
        task.isCritical = task.slack === 0;
    }

    // Run backward pass for all tasks (in reverse topological order)
    const sortedTasks = Array.from(taskMap.values()).sort(
        (a, b) => b.earliestFinish - a.earliestFinish
    );
    for (const task of sortedTasks) {
        backwardPass(task.id);
    }

    return Array.from(taskMap.values());
}

/**
 * Get all tasks that must complete before a given task can start
 */
export function getPrerequisiteTasks(tasks: Task[], taskId: string): Task[] {
    const task = tasks.find(t => t.id === taskId);
    if (!task) return [];

    const prerequisites: Task[] = [];
    const visited = new Set<string>();

    function collectPrereqs(currentTaskId: string): void {
        const currentTask = tasks.find(t => t.id === currentTaskId);
        if (!currentTask || visited.has(currentTaskId)) return;
        visited.add(currentTaskId);

        for (const depId of currentTask.dependencies || []) {
            const depTask = tasks.find(t => t.id === depId);
            if (depTask && !prerequisites.includes(depTask)) {
                prerequisites.push(depTask);
            }
            collectPrereqs(depId);
        }
    }

    collectPrereqs(taskId);
    return prerequisites;
}

/**
 * Get all tasks that depend on a given task
 */
export function getDependentTasks(tasks: Task[], taskId: string): Task[] {
    const dependents: Task[] = [];

    for (const task of tasks) {
        if (task.dependencies?.includes(taskId)) {
            dependents.push(task);
        }
    }

    return dependents;
}

/**
 * Check if a task can be started (all dependencies completed)
 */
export function canStartTask(tasks: Task[], taskId: string): boolean {
    const task = tasks.find(t => t.id === taskId);
    if (!task) return false;

    for (const depId of task.dependencies || []) {
        const depTask = tasks.find(t => t.id === depId);
        if (depTask && isOpenTask(depTask)) {
            return false;
        }
    }

    return true;
}

/**
 * Get tasks that are blocked by incomplete dependencies
 */
export function getBlockedTasks(tasks: Task[]): Task[] {
    return tasks.filter(task => {
        // A shelved task is not "blocked by an incomplete dependency" — it is
        // not waiting on anything. A task blocked by a predecessor that can
        // never complete must still surface here, which is why the rule is
        // about the task itself and not the predicate's inverse.
        if (!isOpenTask(task)) return false;
        return !canStartTask(tasks, task.id);
    });
}

/**
 * Get tasks that are ready to start (all dependencies complete)
 */
export function getReadyTasks(tasks: Task[]): Task[] {
    return tasks.filter(task => {
        if (task.status !== 'todo') return false;
        return canStartTask(tasks, task.id);
    });
}

/**
 * Calculate the dependency depth of a task (how many levels of dependencies)
 */
export function getDependencyDepth(tasks: Task[], taskId: string): number {
    const visited = new Set<string>();

    function depth(id: string): number {
        if (visited.has(id)) return 0;
        visited.add(id);

        const task = tasks.find(t => t.id === id);
        if (!task || !task.dependencies || task.dependencies.length === 0) {
            return 0;
        }

        return 1 + Math.max(...task.dependencies.map(depId => depth(depId)));
    }

    return depth(taskId);
}

/**
 * Topologically sort tasks based on dependencies
 */
export function topologicalSort(tasks: Task[]): Task[] {
    const result: Task[] = [];
    const visited = new Set<string>();
    const temp = new Set<string>();

    function visit(task: Task): void {
        if (temp.has(task.id)) {
            // Cycle detected - skip this task
            return;
        }
        if (visited.has(task.id)) return;

        temp.add(task.id);

        for (const depId of task.dependencies || []) {
            const depTask = tasks.find(t => t.id === depId);
            if (depTask) {
                visit(depTask);
            }
        }

        temp.delete(task.id);
        visited.add(task.id);
        result.push(task);
    }

    for (const task of tasks) {
        if (!visited.has(task.id)) {
            visit(task);
        }
    }

    return result;
}



