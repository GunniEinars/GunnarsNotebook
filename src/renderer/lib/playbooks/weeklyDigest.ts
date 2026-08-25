/**
 * Weekly Digest Playbook
 *
 * Scheduled (Monday 8am): generate brief + report for all active projects.
 * Produces a comprehensive weekly summary with phase progress, risks, and next steps.
 */

import type { Playbook } from './types';
import { buildAtlasAgentPrompt } from '../atlasPrompt';

export function registerWeeklyDigestPlaybook(
  register: (playbook: Playbook) => void
): void {
  const playbook: Playbook = {
    id: 'weekly_digest',
    name: 'Weekly Digest',
    description: 'Monday 8am: generates a weekly digest for all active projects including brief updates, phase progress, and risk assessment.',
    category: 'weekly',
    enabled: true,
    trigger: {
      type: 'scheduled',
      config: {
        schedule: '0 8 * * 1', // Monday 8am
      },
    },
    steps: [
      {
        id: 'digest_list_projects',
        name: 'List all active projects',
        type: 'tool_call',
        config: {
          toolName: 'list_projects',
          toolArgs: { status: 'active' },
        },
        requiresApproval: false,
      },
      {
        id: 'digest_update_briefs',
        name: 'Update project briefs',
        type: 'brief_update',
        config: {},
        requiresApproval: false,
      },
      {
        id: 'digest_analysis',
        name: 'Generate weekly analysis',
        type: 'ai_analysis',
        config: {
          systemPrompt: `${buildAtlasAgentPrompt('You are writing the weekly portfolio digest.')}

Generate a weekly digest covering:
1. Portfolio overview (active projects, total tasks, completion rates)
2. At-risk items (overdue tasks, stalled projects, approaching deadlines)
3. Weekly highlights (completed milestones, new documents, key decisions)
4. Recommendations for the coming week

Output in markdown format with clear sections.`,
        },
        requiresApproval: false,
      },
      {
        id: 'digest_notify',
        name: 'Send weekly digest notification',
        type: 'notification',
        config: {
          toolArgs: {
            title: 'Weekly Digest',
            message: 'Your weekly project digest is ready. Review the analysis for priorities this week.',
          },
        },
        requiresApproval: false,
      },
    ],
  };

  register(playbook);
}
