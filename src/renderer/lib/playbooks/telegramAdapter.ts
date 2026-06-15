import { PlaybookAction } from '../../components/playbook/types';
import { ApprovalRequest } from './types';

const MAX_MESSAGE_LENGTH = 4096;

export class TelegramPlaybookAdapter {
  formatActionCard(action: PlaybookAction): TelegramMessage {
    console.log('[TelegramAdapter] Formatting action card:', action.id);

    const priorityEmoji = {
      high: '🔴',
      medium: '🟡',
      low: '🟢',
    };

    const categoryEmoji = {
      rfi: '📋',
      submittal: '📤',
      meeting: '📝',
      project: '📁',
      weekly: '📅',
      catchup: '🔔',
    };

    const emoji = categoryEmoji[action.category as keyof typeof categoryEmoji] || '📁';

    let text = [
      `${priorityEmoji[action.priority]} *${action.playbookName}*`,
      '',
      `${emoji} ${action.title}`,
      '',
      action.description.length > 150
        ? action.description.slice(0, 150) + '...'
        : action.description,
      '',
      `📊 Priority: ${action.priority.toUpperCase()}`,
      `🏷️ Category: ${action.category}`,
      '',
      `💡 *Suggested Action:*`,
      action.suggestedAction.slice(0, 200) + (action.suggestedAction.length > 200 ? '...' : ''),
    ].join('\n');

    if (text.length > MAX_MESSAGE_LENGTH) {
      text = text.slice(0, MAX_MESSAGE_LENGTH - 50) + '...\n\n_Truncated_';
    }

    return {
      text,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Execute', callback_data: `approve:${action.id}` },
            { text: '📋 Details', callback_data: `view:${action.id}` },
            { text: '❌ Dismiss', callback_data: `reject:${action.id}` },
          ],
        ],
      },
    };
  }

  formatApprovalRequest(approval: ApprovalRequest): TelegramMessage {
    console.log('[TelegramAdapter] Formatting approval request:', approval.id);

    const data = approval.data as Record<string, unknown>;
    let text: string;

    if (data.actions && Array.isArray(data.actions)) {
      const actionList = data.actions.map(
        (a: Record<string, unknown>, i: number) =>
          `${i + 1}. ${a.title || 'Untitled'}\n   Owner: ${a.owner || 'Unassigned'} | Due: ${a.deadline || 'ASAP'}`
      );

      text = [
        '📋 *Playbook Approval Required*',
        '',
        `Step: ${approval.step.name}`,
        '',
        `Found ${data.actions.length} action items to create:`,
        '',
        ...actionList,
        '',
        'Reply with "yes" to approve or "no" to reject.',
      ].join('\n');
    } else {
      const dataSnippet = JSON.stringify(data, null, 2).slice(0, 500);
      text = [
        '📋 *Playbook Approval Required*',
        '',
        `Step: ${approval.step.name}`,
        '',
        'Review the action and reply "yes" to approve.',
        '',
        dataSnippet,
      ].join('\n');
    }

    if (text.length > MAX_MESSAGE_LENGTH) {
      text = text.slice(0, MAX_MESSAGE_LENGTH - 50) + '\n\n_Truncated_';
    }

    return {
      text,
      parse_mode: 'Markdown',
    };
  }

  parseCallback(callbackData: string): TelegramCallback {
    console.log('[TelegramAdapter] Parsing callback:', callbackData);

    const parts = callbackData.split(':');
    if (parts.length < 2) {
      console.warn('[TelegramAdapter] Invalid callback data format');
      return { action: 'view', targetId: '' };
    }

    const [action, ...idParts] = parts;
    return {
      action: action as 'approve' | 'reject' | 'view',
      targetId: idParts.join(':'),
    };
  }

  formatCatchupSummary(actions: PlaybookAction[]): TelegramMessage {
    console.log('[TelegramAdapter] Formatting catchup summary, actions:', actions.length);

    if (actions.length === 0) {
      return {
        text: '✅ *All caught up!*\n\nNo pending actions at this time.',
        parse_mode: 'Markdown',
      };
    }

    const grouped = {
      high: actions.filter((a) => a.priority === 'high'),
      medium: actions.filter((a) => a.priority === 'medium'),
      low: actions.filter((a) => a.priority === 'low'),
    };

    const lines: string[] = ['📊 *Your Project Catch-Up*\n'];

    if (grouped.high.length > 0) {
      lines.push('🔴 *Overdue (need attention):*');
      grouped.high.forEach((a, i) => {
        lines.push(`${i + 1}. ${a.title}`);
      });
      lines.push('');
    }

    if (grouped.medium.length > 0) {
      lines.push('🟡 *Due Soon:*');
      grouped.medium.forEach((a, i) => {
        lines.push(`${i + 1}. ${a.title}`);
      });
      lines.push('');
    }

    if (grouped.low.length > 0) {
      lines.push('🟢 *FYI:*');
      grouped.low.forEach((a, i) => {
        lines.push(`${i + 1}. ${a.title}`);
      });
      lines.push('');
    }

    lines.push('---');
    lines.push('Tap an item below to view details or take action.');

    let text = lines.join('\n');
    if (text.length > MAX_MESSAGE_LENGTH) {
      text = text.slice(0, MAX_MESSAGE_LENGTH - 50) + '\n\n_Truncated_';
    }

    return {
      text,
      parse_mode: 'Markdown',
    };
  }
}

interface TelegramMessage {
  text: string;
  parse_mode?: 'Markdown' | 'HTML';
  reply_markup?: {
    inline_keyboard: Array<
      Array<{
        text: string;
        callback_data: string;
        url?: string;
      }>
    >;
  };
}

interface TelegramCallback {
  action: 'approve' | 'reject' | 'view';
  targetId: string;
}

export const telegramAdapter = new TelegramPlaybookAdapter();
