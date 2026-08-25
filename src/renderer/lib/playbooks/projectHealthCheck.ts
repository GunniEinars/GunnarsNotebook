/**
 * Project Health Check Playbook
 *
 * Scheduled (daily): observe project state → check stalled/overdue → notify
 * Identifies projects that need attention and surfaces actionable alerts.
 */

import type { Playbook } from './types';
import { buildAtlasAgentPrompt } from '../atlasPrompt';

export function registerProjectHealthCheckPlaybook(
  register: (playbook: Playbook) => void
): void {
  const playbook: Playbook = {
    id: 'project_health_check',
    name: 'Project Health Check',
    description: 'Daily health check: detects stalled projects, overdue tasks, and missing briefs. Notifies PM of items needing attention.',
    category: 'project',
    enabled: true,
    trigger: {
      type: 'scheduled',
      config: {
        schedule: '0 8 * * 1-5', // 8am weekdays
      },
    },
    steps: [
      {
        id: 'health_check_scan',
        name: 'Scan all projects for issues',
        type: 'tool_call',
        config: {
          toolName: 'list_projects',
          toolArgs: {},
        },
        requiresApproval: false,
      },
      {
        id: 'health_check_summarize',
        name: 'Generate health summary',
        type: 'ai_analysis',
        config: {
          systemPrompt: `${buildAtlasAgentPrompt('You are running a portfolio health check.')}

Review the project list and identify:
1. Projects with overdue tasks
2. Projects that appear stalled (no recent activity)
3. Projects missing key information (no brief, no tasks)
4. Priority recommendations

Output a concise health report in markdown format.`,
        },
        requiresApproval: false,
      },
      {
        id: 'health_check_notify',
        name: 'Send health check notification',
        type: 'notification',
        config: {
          toolArgs: {
            title: 'Daily Project Health Check',
            message: 'Health check complete. Review the analysis for action items.',
          },
        },
        requiresApproval: false,
      },
    ],
  };

  register(playbook);
}
