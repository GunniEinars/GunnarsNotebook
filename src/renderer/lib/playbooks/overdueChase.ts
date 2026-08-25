/**
 * Overdue Chase Playbook
 *
 * Proactive playbook that surfaces overdue RFIs, submittals, and change orders
 * with draft follow-up actions. Triggered manually or via /catchup command.
 */

import type { Playbook, AiMode } from './types';
import { buildAtlasAgentPrompt } from '../atlasPrompt';

export const overdueChasePlaybook: Playbook = {
  id: 'overdue-chase',
  name: 'Overdue Item Chase',
  description: 'Surface overdue RFIs, submittals, and change orders with draft follow-up actions',
  category: 'catchup',
  trigger: {
    type: 'manual',
    config: {},
  },
  steps: [
    {
      id: 'scan-items',
      name: 'Scan for overdue items',
      type: 'tool_call',
      config: {
        toolName: 'search_notes',
        toolArgs: {
          query: 'overdue pending',
        },
      },
      requiresApproval: false,
    },
    {
      id: 'filter-construction-items',
      name: 'Filter construction items',
      type: 'conditional',
      config: {
        conditions: [
          {
            field: 'metadata.itemType',
            operator: 'exists',
            value: null,
          },
        ],
      },
      requiresApproval: false,
    },
    {
      id: 'analyze-overdue',
      name: 'Analyze and rank overdue items',
      type: 'ai_analysis',
      config: {
        model: 'ollama' as AiMode,
        systemPrompt: `${buildAtlasAgentPrompt('You are reviewing overdue items and deciding who to chase.')}
Analyze these items and rank them by:
1. Days overdue (descending - most overdue first)
2. Financial impact (higher value COs, expensive delays)
3. Downstream dependencies (items blocking critical path)

For each item, provide:
- type: RFI | Submittal | ChangeOrder | CO
- title: clear item identifier
- daysOverdue: number of days past due
- priority: high | medium | low (based on days overdue + impact)
- suggestedAction: specific follow-up action
- draftEmail: professional email text ready to send to responsible party

Return JSON:
{
  "items": [
    {
      "id": "unique-item-id",
      "type": "RFI|Submittal|ChangeOrder",
      "title": "Item title or RFI number",
      "owner": "Responsible party name or company",
      "dueDate": "YYYY-MM-DD",
      "daysOverdue": number,
      "priority": "high|medium|low",
      "suggestedAction": "Specific follow-up action to take",
      "draftEmail": "Professional email body (2-3 sentences, construction PM appropriate)"
    }
  ],
  "summary": {
    "totalItems": number,
    "highPriority": number,
    "mediumPriority": number,
    "lowPriority": number
  }
}

IMPORTANT:
- Return valid JSON only, no additional text
- Most overdue items first in the list
- draftEmail should be professional, specific to the item, and ready to send
- Include urgency language for items overdue > 14 days`,
      },
      requiresApproval: false,
    },
    {
      id: 'present-actions',
      name: 'Review and approve chase actions',
      type: 'approval',
      config: {},
      requiresApproval: true,
    },
    {
      id: 'create-follow-ups',
      name: 'Create follow-up tasks',
      type: 'tool_call',
      config: {
        toolName: 'create_tasks_batch',
        toolArgs: {
          projectId: '{{context.projectId}}',
          items: '{{steps.analyze-overdue.rankedItems}}',
        },
      },
      requiresApproval: false,
    },
    {
      id: 'store-context',
      name: 'Store chase results',
      type: 'tool_call',
      config: {
        toolName: 'store_chase_context',
        toolArgs: {
          executionId: '{{context.executionId}}',
          overdueItems: '{{steps.analyze-overdue.items}}',
          rankedItems: '{{steps.analyze-overdue.items}}',
          draftActions: '{{steps.analyze-overdue.items}}',
          executedAt: '{{context.timestamp}}',
        },
      },
      requiresApproval: false,
    },
    {
      id: 'notify-complete',
      name: 'Notify completion',
      type: 'notification',
      config: {
        toolArgs: {
          title: 'Overdue Chase Complete',
          message:
            'Processed {{steps.analyze-overdue.summary.totalItems}} overdue items ({{steps.analyze-overdue.summary.highPriority}} high priority)',
        },
      },
      requiresApproval: false,
    },
  ],
  enabled: true,
};

/**
 * Context metadata keys for this playbook
 */
export const overdueChaseContextKeys = {
  OVERDUE_ITEMS: 'overdueItems',
  RANKED_ITEMS: 'rankedItems',
  DRAFT_ACTIONS: 'draftActions',
} as const;

/**
 * Helper function to register this playbook with the engine
 */
export function registerOverdueChasePlaybook(registerFn: (playbook: Playbook) => void): void {
  registerFn(overdueChasePlaybook);
  console.log('[OverdueChasePlaybook] Registered overdue-chase');
}
