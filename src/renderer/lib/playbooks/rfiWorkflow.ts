/**
 * RFI Workflow Playbook
 *
 * Manages the full RFI (Request for Information) lifecycle from creation
 * through response and close-out. Construction PM focused with proper RFI terminology.
 *
 * Lifecycle: draft → submitted → under-review → answered → closed
 *
 * Features:
 * - Parses natural language RFI input into structured data
 * - Creates RFI log entry in project
 * - Sets follow-up reminder (default 7 days) to prevent stale RFIs
 * - Tracks response status
 * - Closes RFI when response received and reviewed
 */

import type { Playbook, AiMode } from './types';
import { buildAtlasAgentPrompt } from '../atlasPrompt';

export const rfiWorkflowPlaybook: Playbook = {
  id: 'rfi-workflow',
  name: 'RFI Management',
  description:
    'Track RFI from creation through response and close-out. Manages the full lifecycle: draft → submitted → under-review → answered → closed.',
  category: 'rfi',
  trigger: {
    type: 'manual',
    config: {},
  },
  steps: [
    {
      id: 'parse-rfi-input',
      name: 'Parse RFI input',
      type: 'ai_analysis',
      config: {
        model: 'openrouter' as AiMode,
        systemPrompt: `${buildAtlasAgentPrompt('You are managing the RFI register.')}
Parse RFI input and structure it according to construction industry standards.

Required fields (extract or infer):
- rfiNumber: RFI-XXX format (or generate next number if not provided)
- subject: Clear, concise subject line (max 100 chars)
- question: The specific question being asked
- specReference: Specification section/drawing number if mentioned (e.g., "Spec 5.2", "Drawing A-101")
- priority: "urgent" | "high" | "normal" | "low" (infer from urgency language)
- sentTo: Contractor/engineer name or company responsible for response
- category: "design" | "specification" | "site-condition" | "coordination" | "other"

Optional fields:
- dueDate: YYYY-MM-DD if response is needed by a specific date
- costImpact: Description of potential cost impact if any
- scheduleImpactDays: Number of schedule impact days if mentioned
- relatedDocuments: Any document references mentioned
- relatedRFIs: Any related RFI numbers mentioned

Return JSON:
{
  "rfiNumber": "RFI-XXX",
  "subject": "...",
  "question": "...",
  "specReference": "...",
  "priority": "urgent|high|normal|low",
  "sentTo": "...",
  "category": "design|specification|site-condition|coordination|other",
  "dueDate": "YYYY-MM-DD or null",
  "costImpact": "...",
  "scheduleImpactDays": number,
  "relatedDocuments": [],
  "relatedRFIs": []
}

IMPORTANT:
- Return valid JSON only, no additional text
- If RFI is unclear, use "TBD" for unknown fields
- For priority: "urgent" = immediate response needed, "high" = 3-5 days, "normal" = 7-14 days, "low" = no rush
- Infer category from content: design questions, spec clarifications, site conditions, coordination issues`,
      },
      requiresApproval: true,
    },
    {
      id: 'create-rfi-entry',
      name: 'Create RFI entry',
      type: 'tool_call',
      config: {
        toolName: 'create_rfi',
        toolArgs: {
          projectId: '{{context.projectId}}',
          rfiNo: '{{steps.parse-rfi-input.rfiNumber}}',
          subject: '{{steps.parse-rfi-input.subject}}',
          question: '{{steps.parse-rfi-input.question}}',
          category: '{{steps.parse-rfi-input.category}}',
          priority: '{{steps.parse-rfi-input.priority}}',
          responseDue: '{{steps.parse-rfi-input.dueDate}}',
          sentTo: '{{steps.parse-rfi-input.sentTo}}',
          specRef: '{{steps.parse-rfi-input.specReference}}',
        },
      },
      requiresApproval: false,
    },
    {
      id: 'calculate-followup',
      name: 'Calculate follow-up date',
      type: 'ai_analysis',
      config: {
        model: 'openrouter' as AiMode,
        systemPrompt: `Calculate the follow-up date for an RFI reminder.

Input:
- rfiDueDate: The RFI due date (YYYY-MM-DD or null)
- rfiPriority: "urgent" | "high" | "normal" | "low"

Logic:
- If priority is "urgent": follow-up in 2 days
- If priority is "high": follow-up in 3 days
- If priority is "normal": follow-up in 7 days
- If priority is "low": follow-up in 14 days
- If rfiDueDate is provided and is sooner, use that date minus 1 day

Return JSON:
{
  "followupDate": "YYYY-MM-DD",
  "followupReason": "Based on priority [priority] / Based on due date proximity"
}

IMPORTANT: Return valid JSON only, no additional text. Calculate from today's date: ${new Date().toISOString().split('T')[0]}`,
      },
      requiresApproval: false,
    },
    {
      id: 'set-followup-reminder',
      name: 'Set follow-up reminder',
      type: 'tool_call',
      config: {
        toolName: 'create_reminder',
        toolArgs: {
          projectId: '{{context.projectId}}',
          relatedRfiId: '{{steps.create-rfi-entry.rfiId}}',
          title: 'RFI Follow-up: {{steps.parse-rfi-input.rfiNumber}}',
          message:
            'Follow up on RFI: {{steps.parse-rfi-input.subject}}. Sent to: {{steps.parse-rfi-input.sentTo}}',
          dueDate: '{{steps.calculate-followup.followupDate}}',
          priority: '{{steps.parse-rfi-input.priority}}',
        },
      },
      requiresApproval: false,
    },
    {
      id: 'submit-rfi',
      name: 'Submit RFI',
      type: 'tool_call',
      config: {
        toolName: 'submit_rfi',
        toolArgs: {
          rfiId: '{{steps.create-rfi-entry.rfiId}}',
        },
      },
      requiresApproval: true,
    },
    {
      id: 'check-response',
      name: 'Check for RFI response',
      type: 'conditional',
      config: {
        conditions: [
          {
            field: 'metadata.hasResponse',
            operator: 'eq',
            value: true,
          },
        ],
      },
      requiresApproval: false,
    },
    {
      id: 'record-response',
      name: 'Record RFI response',
      type: 'ai_analysis',
      config: {
        model: 'openrouter' as AiMode,
        systemPrompt: `${buildAtlasAgentPrompt('You are managing the RFI register.')}
Analyze the RFI response and extract key information.

Extract:
- responseText: The full response content
- responseSummary: Brief 1-2 sentence summary of the answer
- costImpact: Any cost impact mentioned in the response
- scheduleImpactDays: Any schedule impact (days) mentioned
- responseDocuments: Any documents attached/referenced
- requiresAction: Whether the response requires further action from the project team

Return JSON:
{
  "responseText": "...",
  "responseSummary": "...",
  "costImpact": "...",
  "scheduleImpactDays": number,
  "responseDocuments": [],
  "requiresAction": boolean,
  "actionRequired": "Description of required action if any"
}

IMPORTANT: Return valid JSON only, no additional text.`,
      },
      requiresApproval: true,
    },
    {
      id: 'update-rfi-response',
      name: 'Update RFI with response',
      type: 'tool_call',
      config: {
        toolName: 'answer_rfi',
        toolArgs: {
          rfiId: '{{steps.create-rfi-entry.rfiId}}',
          response: '{{steps.record-response.responseText}}',
          responseDocuments: '{{steps.record-response.responseDocuments}}',
          costImpact: '{{steps.record-response.costImpact}}',
          scheduleImpactDays: '{{steps.record-response.scheduleImpactDays}}',
        },
      },
      requiresApproval: false,
    },
    {
      id: 'review-response',
      name: 'Review and close RFI',
      type: 'approval',
      config: {
        toolArgs: {
          title: 'RFI Response Review',
          message:
            'Review RFI #{{steps.parse-rfi-input.rfiNumber}} response from {{steps.parse-rfi-input.sentTo}}',
          items: [
            { label: 'Response', value: '{{steps.record-response.responseSummary}}' },
            { label: 'Cost Impact', value: '{{steps.record-response.costImpact}}' },
            {
              label: 'Schedule Impact',
              value: '{{steps.record-response.scheduleImpactDays}} days',
            },
            { label: 'Action Required', value: '{{steps.record-response.actionRequired}}' },
          ],
        },
      },
      requiresApproval: true,
    },
    {
      id: 'close-rfi',
      name: 'Close RFI',
      type: 'tool_call',
      config: {
        toolName: 'close_rfi',
        toolArgs: {
          rfiId: '{{steps.create-rfi-entry.rfiId}}',
          reviewedBy: '{{context.userId}}',
        },
      },
      requiresApproval: false,
    },
    {
      id: 'notify-stakeholders',
      name: 'Notify stakeholders',
      type: 'notification',
      config: {
        toolArgs: {
          title: 'RFI Closed: {{steps.parse-rfi-input.rfiNumber}}',
          message:
            'RFI #{{steps.parse-rfi-input.rfiNumber}} - "{{steps.parse-rfi-input.subject}}" has been closed. Response: {{steps.record-response.responseSummary}}',
          recipients: '{{steps.parse-rfi-input.sentTo}}',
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
export function registerRFIWorkflowPlaybook(registerFn: (playbook: Playbook) => void): void {
  registerFn(rfiWorkflowPlaybook);
  console.log('[RFIWorkflowPlaybook] Registered rfi-workflow');
}
