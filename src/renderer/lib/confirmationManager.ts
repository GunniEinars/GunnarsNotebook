import { ToolCall } from '@/shared/types';

export interface ConfirmationRequest {
  id: string;
  toolCall: ToolCall;
  title: string;
  description: string;
  timestamp: number;
  timeout: number;
  resolved: boolean;
  resolve?: (confirmed: boolean) => void;
}

export class ConfirmationManager {
  private static instance: ConfirmationManager;
  private pendingConfirmations: Map<string, ConfirmationRequest> = new Map();
  private confirmationCallback?: (request: ConfirmationRequest) => void;

  static getInstance(): ConfirmationManager {
    if (!ConfirmationManager.instance) {
      ConfirmationManager.instance = new ConfirmationManager();
    }
    return ConfirmationManager.instance;
  }

  /**
   * Set a callback that will be called when a confirmation is needed
   * This allows UI components to handle confirmation dialogs
   */
  setConfirmationCallback(callback: (request: ConfirmationRequest) => void): void {
    this.confirmationCallback = callback;
  }

  /**
   * Request confirmation for a destructive operation
   * Returns a promise that resolves to true if confirmed, false if cancelled
   */
  async requestConfirmation(
    toolCall: ToolCall,
    title: string,
    description: string,
    timeoutMs: number = 30000 // 30 second default timeout
  ): Promise<boolean> {
    const id = `confirm_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    return new Promise<boolean>((resolve) => {
      const request: ConfirmationRequest = {
        id,
        toolCall,
        title,
        description,
        timestamp: Date.now(),
        timeout: timeoutMs,
        resolved: false,
        resolve
      };

      this.pendingConfirmations.set(id, request);

      // Set up timeout
      setTimeout(() => {
        if (!request.resolved) {
          this.resolveConfirmation(id, false);
        }
      }, timeoutMs);

      // If we have a UI callback, use it
      if (this.confirmationCallback) {
        this.confirmationCallback(request);
      } else {
        // No UI callback registered — auto-deny for safety (never use window.confirm in Tauri)
        console.warn('[ConfirmationManager] No UI callback registered, auto-denying confirmation');
        this.resolveConfirmation(id, false);
      }
    });
  }

  /**
   * Resolve a confirmation request
   */
  resolveConfirmation(id: string, confirmed: boolean): void {
    const request = this.pendingConfirmations.get(id);
    if (request && !request.resolved) {
      request.resolved = true;
      request.resolve?.(confirmed);
      this.pendingConfirmations.delete(id);
    }
  }

  /**
   * Get all pending confirmation requests
   */
  getPendingConfirmations(): ConfirmationRequest[] {
    return Array.from(this.pendingConfirmations.values());
  }

  /**
   * Check if a tool requires confirmation
   */
  requiresConfirmation(toolCall: ToolCall): boolean {
    const destructiveTools = [
      'delete_project',
      'delete_task', 
      'delete_note',
      'delete_event',
      'project:delete',
      'task:delete',
      'note:delete',
      'event:delete'
    ];

    return destructiveTools.includes(toolCall.name);
  }

  /**
   * Generate a confirmation message for a tool
   */
  generateConfirmationMessage(toolCall: ToolCall): { title: string; description: string } {
    const { name, args } = toolCall;

    switch (name) {
      case 'delete_project':
      case 'project:delete':
        return {
          title: 'Delete Project',
          description: `Are you sure you want to delete the project "${args.name || args.id}"? This will also delete all associated tasks, notes, and events. This action cannot be undone.`
        };

      case 'delete_task':
      case 'task:delete':
        return {
          title: 'Delete Task',
          description: `Are you sure you want to delete the task "${args.title || args.id}"? This action cannot be undone.`
        };

      case 'delete_note':
      case 'note:delete':
        return {
          title: 'Delete Note',
          description: `Are you sure you want to delete the note "${args.title || args.id}"? This action cannot be undone.`
        };

      case 'delete_event':
      case 'event:delete':
        return {
          title: 'Delete Event',
          description: `Are you sure you want to delete the event "${args.title || args.id}"? This action cannot be undone.`
        };

      default:
        return {
          title: 'Confirm Action',
          description: `Are you sure you want to perform the action "${name}"? This may have destructive consequences.`
        };
    }
  }

  /**
   * Clear all pending confirmations (useful for cleanup)
   */
  clearAll(): void {
    for (const [, request] of this.pendingConfirmations) {
      if (!request.resolved) {
        request.resolve?.(false);
      }
    }
    this.pendingConfirmations.clear();
  }
}

export const confirmationManager = ConfirmationManager.getInstance();


