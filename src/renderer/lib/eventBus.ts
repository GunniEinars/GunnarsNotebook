/**
 * Event Bus - Central event system for the Multi-Agent Architecture
 *
 * Captures all application state changes and broadcasts them to subscribers.
 * This enables AI agents to react to user actions in real-time.
 */

// Core event types that the application can emit
export type AppEventType =
  // Playbook events
  | 'playbook:executed'
  | 'playbook:completed'
  | 'playbook:failed'
  | 'playbook:cancelled'
  | 'playbook:rejected'
  | 'playbook:approval_required'
  | 'playbook:waiting_approval'
  | 'playbook:step_completed'
  | 'playbook:scheduler_started'
  | 'playbook:scheduler_stopped'
  // Task events
  | 'task:created'
  | 'task:updated'
  | 'task:deleted'
  | 'task:status_changed'
  | 'task:deadline_changed'
  | 'task:priority_changed'
  // Project events
  | 'project:created'
  | 'project:updated'
  | 'project:deleted'
  | 'project:viewed'
  | 'project:archived'
  // Note events
  | 'note:created'
  | 'note:updated'
  | 'note:deleted'
  // RFI events
  | 'rfi:created'
  | 'rfi:updated'
  | 'rfi:status_changed'
  | 'rfi:answered'
  // Photo events
  | 'photo:uploaded'
  | 'photo:analyzed'
  | 'photo:deleted'
  // Document events
  | 'document:scanned'
  | 'document:uploaded'
  // Time tracking events
  | 'time:entry_created'
  | 'time:entry_updated'
  | 'time:entry_deleted'
  // Event/Calendar events
  | 'event:created'
  | 'event:updated'
  | 'event:deleted'
  // Knowledge events
  | 'knowledge:linked'
  | 'knowledge:unlinked'
  // System events
  | 'app:started'
  | 'app:project_changed'
  | 'app:user_idle'
  | 'app:user_active'
  | 'app:window_focus_changed'
  // Timer events for periodic agent checks
  | 'timer:minute'
  | 'timer:five_minutes'
  | 'timer:hour'
  | 'timer:daily'
  // AI events
  | 'ai:insight_generated'
  | 'ai:suggestion_made'
  | 'ai:action_taken'
  | 'ai:notification'
  /**
   * Operator-initiated Atlas work has STARTED (a Global or Notebook chat turn).
   * Emitted only by the UI surfaces through `atlasInteractionSignal.ts`, never
   * by background workers, the autonomous loop or a delivery channel — the
   * proactive loop uses it to pause before it can spend a model call.
   */
  | 'atlas:interactive_activity'
  | 'ai:cloud_consent_required'
  // Notification events
  | 'task:due_soon'
  | 'schedule:risk_detected'
  | 'budget:risk_detected'
  | 'rfi:pending'
  // Navigation events
  | 'navigation:goto'
  // Agent content events
  | 'agent:content_truncated'
  | 'agent:content_warning'
  // Memory events
  | 'history:pruned'
  // Phase 8: AI monitor events
  | 'ai:monitor_alerts'
  // Scaffold events (Multi-Doc Synthesis Pipeline)
  | 'scaffold:started'
  | 'scaffold:extraction_done'
  | 'scaffold:review_opened'
  | 'scaffold:items_applied'
  | 'scaffold:session_discarded'
  // Brief events
  | 'brief:updated'
  | 'brief:phase_changed'
  // Template events
  | 'template:applied'
  // Autopilot events
  | 'autopilot:overdue_tasks'
  | 'autopilot:stalled_project'
  | 'autopilot:daily_brief'
  | 'autopilot:alert'
  // Autonomous Agent events (Atlas Mode)
  | 'agent:autonomous_action'
  | 'agent:goal_created'
  | 'agent:goal_completed'
  | 'agent:approval_required'
  | 'agent:loop_state_changed'
  | 'agent:cancellation_state'
  | 'agent:notification';

/**
 * Represents a single event in the system
 */
export interface AppEvent {
  /** The type of event */
  type: AppEventType;
  /** When the event occurred (Unix timestamp in ms) */
  timestamp: number;
  /** The project this event relates to (if applicable) */
  projectId?: string;
  /** The event payload data */
  data: Record<string, any>;
  /** Optional source identifier for debugging */
  source?: string;
}

/**
 * Event listener function type
 */
export type EventListener = (event: AppEvent) => void;

/**
 * Configuration for the event bus
 */
interface EventBusConfig {
  /** Maximum number of events to keep in history */
  maxHistorySize: number;
  /** Whether to log events to console for debugging */
  debug: boolean;
}

const DEFAULT_CONFIG: EventBusConfig = {
  maxHistorySize: 100,
  debug: import.meta.env.DEV || false,
};

/**
 * EventBus - Singleton class that manages all application events
 *
 * Usage:
 * ```typescript
 * import { eventBus } from './lib/eventBus';
 *
 * // Emit an event
 * eventBus.emit('task:created', { task: newTask }, projectId);
 *
 * // Subscribe to events
 * const unsubscribe = eventBus.on('task:created', (event) => {
 *   console.log('Task created:', event.data);
 * });
 *
 * // Unsubscribe when done
 * unsubscribe();
 * ```
 */
class EventBus {
  private listeners: Map<string, Set<EventListener>> = new Map();
  private wildcardListeners: Set<EventListener> = new Set();
  private eventHistory: AppEvent[] = [];
  private config: EventBusConfig;
  private timerIntervals: Map<string, number> = new Map();
  private isRunning: boolean = false;
  private timersStarted: boolean = false;

  constructor(config: Partial<EventBusConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Start the event bus timers
   * This starts periodic timer events that agents can subscribe to
   */
  start(): void {
    if (this.isRunning) {
      this.log('EventBus already running');
      return;
    }

    this.isRunning = true;
    this.log('EventBus starting...');

    // Emit app started event
    this.emit('app:started', {});

    // Start timer events
    this.startTimers();
  }

  /**
   * Stop the event bus and clear all timers
   */
  stop(): void {
    this.isRunning = false;
    this.log('EventBus stopping...');

    // Clear all timer intervals
    this.timerIntervals.forEach((intervalId) => {
      clearInterval(intervalId);
    });
    this.timerIntervals.clear();
    this.timersStarted = false;
  }

  /**
   * Reset timer state (useful for testing or hot-reload scenarios)
   */
  resetTimers(): void {
    this.log('Resetting timer state');
    this.timersStarted = false;
    this.timerIntervals.forEach((intervalId) => {
      clearInterval(intervalId);
    });
    this.timerIntervals.clear();
  }

  /**
   * Start periodic timer events
   */
  private startTimers(): void {
    // Dedup guard: if timers are already running, don't create duplicates
    if (this.timerIntervals.size > 0) {
      this.log('Timers already running, skipping duplicate initialization');
      return;
    }
    if (this.timersStarted) {
      this.log('Timers already started, skipping duplicate call');
      return;
    }

    this.timersStarted = true;
    this.log('Starting periodic timers');

    // Every minute - for quick checks
    const minuteInterval = window.setInterval(() => {
      if (this.isRunning) {
        this.emit('timer:minute', {});
      }
    }, 60000);
    this.timerIntervals.set('minute', minuteInterval);

    // Every 5 minutes - for moderate analysis
    const fiveMinuteInterval = window.setInterval(() => {
      if (this.isRunning) {
        this.emit('timer:five_minutes', {});
      }
    }, 300000);
    this.timerIntervals.set('five_minutes', fiveMinuteInterval);

    // Every hour - for deep analysis
    const hourInterval = window.setInterval(() => {
      if (this.isRunning) {
        this.emit('timer:hour', {});
      }
    }, 3600000);
    this.timerIntervals.set('hour', hourInterval);

    // Every day - for portfolio-wide analysis
    const dayInterval = window.setInterval(() => {
      if (this.isRunning) {
        this.emit('timer:daily', {});
      }
    }, 86400000); // 24 hours
    this.timerIntervals.set('daily', dayInterval);

    this.log('Timers started: minute, five_minutes, hour, daily');
  }

  /**
   * Emit an event to all interested listeners
   */
  emit(type: AppEventType, data: Record<string, any>, projectId?: string, source?: string): void {
    const event: AppEvent = {
      type,
      timestamp: Date.now(),
      projectId,
      data,
      source,
    };

    // Add to history
    this.eventHistory.push(event);
    if (this.eventHistory.length > this.config.maxHistorySize) {
      this.eventHistory.shift();
    }

    this.log(`Emitting: ${type}`, event);

    // Notify specific listeners
    const typeListeners = this.listeners.get(type);
    if (typeListeners) {
      typeListeners.forEach((listener) => {
        try {
          listener(event);
        } catch (error) {
          console.error(`[EventBus] Error in listener for ${type}:`, error);
        }
      });
    }

    // Notify wildcard listeners
    this.wildcardListeners.forEach((listener) => {
      try {
        listener(event);
      } catch (error) {
        console.error('[EventBus] Error in wildcard listener:', error);
      }
    });
  }

  /**
   * Subscribe to a specific event type
   * @returns Unsubscribe function
   */
  on(type: AppEventType, callback: EventListener): () => void {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)!.add(callback);

    this.log(`Subscribed to: ${type}`);

    // Return unsubscribe function
    return () => {
      const typeListeners = this.listeners.get(type);
      if (typeListeners) {
        typeListeners.delete(callback);
        if (typeListeners.size === 0) {
          this.listeners.delete(type);
        }
      }
      this.log(`Unsubscribed from: ${type}`);
    };
  }

  /**
   * Unsubscribe from a specific event type
   */
  off(type: AppEventType, callback: EventListener): void {
    const typeListeners = this.listeners.get(type);
    if (typeListeners) {
      typeListeners.delete(callback);
      if (typeListeners.size === 0) {
        this.listeners.delete(type);
      }
      this.log(`Unsubscribed from: ${type}`);
    }
  }

  /**
   * Subscribe to all events (wildcard)
   * @returns Unsubscribe function
   */
  onAll(callback: EventListener): () => void {
    this.wildcardListeners.add(callback);
    this.log('Subscribed to all events');

    return () => {
      this.wildcardListeners.delete(callback);
      this.log('Unsubscribed from all events');
    };
  }

  /**
   * Subscribe to multiple event types
   * @returns Unsubscribe function
   */
  onMultiple(types: AppEventType[], callback: EventListener): () => void {
    const unsubscribers = types.map((type) => this.on(type, callback));
    return () => unsubscribers.forEach((unsub) => unsub());
  }

  /**
   * Get event history, optionally filtered by time
   */
  getHistory(since?: number): AppEvent[] {
    if (since === undefined) {
      return [...this.eventHistory];
    }
    return this.eventHistory.filter((e) => e.timestamp >= since);
  }

  /**
   * Get events of a specific type from history
   */
  getHistoryByType(type: AppEventType): AppEvent[] {
    return this.eventHistory.filter((e) => e.type === type);
  }

  /**
   * Get events for a specific project from history
   */
  getHistoryByProject(projectId: string): AppEvent[] {
    return this.eventHistory.filter((e) => e.projectId === projectId);
  }

  /**
   * Clear event history
   */
  clearHistory(): void {
    this.eventHistory = [];
    this.log('History cleared');
  }

  /**
   * Get the number of listeners for a specific event type
   */
  getListenerCount(type: AppEventType): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  /**
   * Get total number of listeners
   */
  getTotalListenerCount(): number {
    let total = this.wildcardListeners.size;
    this.listeners.forEach((set) => {
      total += set.size;
    });
    return total;
  }

  /**
   * Check if the event bus is running
   */
  isActive(): boolean {
    return this.isRunning;
  }

  /**
   * Debug logging
   */
  private log(message: string, data?: any): void {
    if (this.config.debug) {
      if (data) {
        console.log(`[EventBus] ${message}`, data);
      } else {
        console.log(`[EventBus] ${message}`);
      }
    }
  }
}

// Export singleton instance
export const eventBus = new EventBus();

// Also export the class for testing purposes
export { EventBus };
