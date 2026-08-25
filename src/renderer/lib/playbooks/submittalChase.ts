/**
 * Submittal Chase Playbook
 *
 * Scheduled playbook that checks submittals with no response and drafts
 * follow-up communications for the project manager.
 *
 * Triggered weekdays at 8am to review pending submittals.
 */

import type { Playbook } from './types';
import { buildAtlasAgentPrompt } from '../atlasPrompt';

export const submittalChasePlaybook: Playbook = {
  id: 'submittal-chase',
  name: 'Submittal Status Check',
  description: 'Check submittals with no response and draft follow-up communications',
  category: 'submittal',
  trigger: {
    type: 'scheduled',
    config: {
      schedule: '0 8 * * 1-5',
    },
  },
  steps: [
    {
      id: 'fetch-submittals',
      name: 'Fetch submittal log',
      type: 'tool_call',
      config: {
        toolName: 'list_notes',
        toolArgs: {
          limit: 50,
          type: 'submittal',
        },
      },
      requiresApproval: false,
    },
    {
      id: 'filter-overdue',
      name: 'Filter submittals needing chase',
      type: 'ai_analysis',
      config: {
        model: 'ollama',
        systemPrompt: `${buildAtlasAgentPrompt('You are chasing outstanding submittals.')}
From the submittal log, identify submittals that:
1. Are marked as "Submitted" or "Pending"
2. Have been waiting more than 7 days
3. Don't have a "Follow-up sent" note

Return JSON: {
  "submittals": [
    {
      "id": "...",
      "title": "...",
      "specSection": "...",
      "submittedDate": "...",
      "daysWaiting": number,
      "chaseRecommended": boolean,
      "urgency": "high|medium|low"
    }
  ]
}

If no submittals need chasing, return: {"submittals":[]}`,
      },
      requiresApproval: false,
    },
    {
      id: 'draft-followup',
      name: 'Draft follow-up message',
      type: 'ai_analysis',
      config: {
        model: 'ollama',
        systemPrompt: `Draft a professional follow-up email for a delayed submittal in construction.
The email should:
- Be polite but firm
- Reference the submittal name and specification section
- Reference the date originally submitted
- Ask for current status update
- Include project name from context
- Suggest a response timeline (5 business days)

Return: { "subject": "...", "body": "..." }

Subject should be concise (under 80 chars). Body should be professional email format.`,
      },
      requiresApproval: true,
    },
    {
      id: 'update-log',
      name: 'Update submittal log',
      type: 'tool_call',
      config: {
        toolName: 'update_note',
        toolArgs: {
          id: '{{steps.filter-overdue.submittals.[0].id}}',
          tags: ['follow-up-sent'],
          metadata: {
            lastChased: '{{context.timestamp}}',
          },
        },
      },
      requiresApproval: false,
    },
    {
      id: 'notify-pm',
      name: 'Notify PM of pending follow-ups',
      type: 'notification',
      config: {
        toolArgs: {
          title: 'Submittal Chase Ready',
          message:
            '{{steps.filter-overdue.submittals.length}} submittal(s) need follow-up. Draft email ready for review.',
        },
      },
      requiresApproval: false,
    },
  ],
  enabled: true,
};

/**
 * Helper function to register this playbook with the engine
 */
export function registerSubmittalChasePlaybook(registerFn: (playbook: Playbook) => void): void {
  registerFn(submittalChasePlaybook);
  console.log('[SubmittalChasePlaybook] Registered submittal-chase');
}
