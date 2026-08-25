/**
 * Meeting Minutes → Actions Playbook
 *
 * Triggered when a meeting note is created. Extracts decisions, actions,
 * owners, and deadlines from meeting notes, then creates tasks for each action.
 *
 * Validation: This is the Phase 1 PlaybookEngine validation playbook.
 */

import type { Playbook, AiMode } from './types';
import { buildAtlasAgentPrompt } from '../atlasPrompt';

export const meetingMinutesPlaybook: Playbook = {
  id: 'meeting-minutes-to-actions',
  name: 'Meeting Minutes → Action Items',
  description:
    'Extract decisions, actions, owners, and deadlines from meeting notes, then create tasks for each action item.',
  category: 'meeting',
  trigger: {
    type: 'event',
    config: {
      event: 'note:created',
    },
  },
  steps: [
    {
      id: 'check-meeting-content',
      name: 'Check for meeting content',
      type: 'conditional',
      config: {
        conditions: [{ field: 'metadata.meetingKeywords', operator: 'exists', value: null }],
      },
      requiresApproval: false,
    },
    {
      id: 'analyze-meeting',
      name: 'Analyze meeting content',
      type: 'ai_analysis',
      config: {
        model: 'openrouter' as AiMode,
        systemPrompt: `${buildAtlasAgentPrompt('You are extracting structured minutes from a construction project meeting document (Icelandic or English).')}
Analyze the meeting notes and extract:

1. DECISIONS made (what was decided, by whom, date if mentioned)
2. ACTION ITEMS with:
   - task title (clear, actionable, 3-8 words)
   - owner (person responsible, name or role)
   - deadline (YYYY-MM-DD or "ASAP" or "TBD" if not specified)
   - priority (high/medium/low based on urgency mentioned)
3. RISKS or ISSUES raised
4. NEXT MEETING date if mentioned

Return a JSON object with this exact structure:
{
  "decisions": [
    { "description": "What was decided", "decidedBy": "Person or role", "date": "YYYY-MM-DD or null" }
  ],
  "actions": [
    { "title": "Task title", "owner": "Person or role", "deadline": "YYYY-MM-DD or ASAP or TBD", "priority": "high|medium|low" }
  ],
  "risks": [
    { "description": "Issue description", "impact": "high|medium|low", "mitigation": "Proposed mitigation if any" }
  ],
  "nextMeeting": "YYYY-MM-DD or null",
  "meetingDate": "YYYY-MM-DD of this meeting"
}

IMPORTANT: 
- Return valid JSON only, no additional text
- If no meeting content is detected, return: {"decisions":[],"actions":[],"risks":[],"nextMeeting":null,"meetingDate":null}
- For deadlines, prefer specific dates if mentioned; otherwise use "ASAP" for urgent items, "TBD" for undefined
- Owner can be a name, role (e.g., "Verkfræðingur", "Vinnustjóri"), or "Team"`,
      },
      requiresApproval: false,
    },
    {
      id: 'confirm-extraction',
      name: 'Review extracted items',
      type: 'approval',
      config: {},
      requiresApproval: true,
    },
    {
      id: 'create-tasks',
      name: 'Create action tasks',
      type: 'tool_call',
      config: {
        toolName: 'create_task',
        toolArgs: {
          projectId: '{{context.projectId}}',
          title: '{{steps.analyze-meeting.extractedActions.[0].title}}',
          dueDate: '{{steps.analyze-meeting.extractedActions.[0].deadline}}',
          priority: '{{steps.analyze-meeting.extractedActions.[0].priority}}',
          assignee: '{{steps.analyze-meeting.extractedActions.[0].owner}}',
          description:
            'Created from meeting analysis. Full meeting data stored in playbook context.',
        },
      },
      requiresApproval: false,
    },
    {
      id: 'store-decisions',
      name: 'Store decisions in brief',
      type: 'tool_call',
      config: {
        toolName: 'store_meeting_data',
        toolArgs: {
          projectId: '{{context.projectId}}',
          decisions: '{{steps.analyze-meeting.decisions}}',
          risks: '{{steps.analyze-meeting.risks}}',
          nextMeeting: '{{steps.analyze-meeting.nextMeeting}}',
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
          title: 'Action Items Created',
          message:
            'Extracted {{steps.analyze-meeting.result.actions.length}} action items from meeting notes',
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
export function registerMeetingMinutesPlaybook(registerFn: (playbook: Playbook) => void): void {
  registerFn(meetingMinutesPlaybook);
  console.log('[MeetingMinutesPlaybook] Registered meeting-minutes-to-actions');
}
