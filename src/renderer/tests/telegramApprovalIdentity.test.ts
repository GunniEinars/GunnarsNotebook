/**
 * P1-01 — Telegram approval identity and callback authority.
 *
 * Rust is the authority: the sender, chat, approval id and project are bound
 * when the card is delivered, and a callback that fails any of those checks is
 * never queued. These tests pin the renderer's fail-closed half and the source
 * structure that keeps the network handler from becoming a second authority.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { telegramApprovalMatchesRequest } from '../lib/telegramApprovalBinding';

const RUST = path.resolve(__dirname, '../../../src-tauri/src');

describe('telegramApprovalMatchesRequest', () => {
  const request = { id: 'approval_1', projectId: 'project-a' };

  it('accepts the same approval in the same project', () => {
    expect(
      telegramApprovalMatchesRequest(
        { approvalId: 'approval_1', approved: true, projectId: 'project-a' },
        request
      )
    ).toBe(true);
  });

  it('refuses another approval id', () => {
    expect(
      telegramApprovalMatchesRequest(
        { approvalId: 'approval_2', approved: true, projectId: 'project-a' },
        request
      )
    ).toBe(false);
  });

  it('refuses another project', () => {
    expect(
      telegramApprovalMatchesRequest(
        { approvalId: 'approval_1', approved: true, projectId: 'project-b' },
        request
      )
    ).toBe(false);
  });

  it('fails closed when the project is missing from a legacy drain result', () => {
    expect(
      telegramApprovalMatchesRequest({ approvalId: 'approval_1', approved: true }, request)
    ).toBe(false);
  });

  it('fails closed when either side has an empty project', () => {
    expect(
      telegramApprovalMatchesRequest(
        { approvalId: 'approval_1', approved: true, projectId: '' },
        request
      )
    ).toBe(false);
    expect(
      telegramApprovalMatchesRequest(
        { approvalId: 'approval_1', approved: true, projectId: 'project-a' },
        { id: 'approval_1', projectId: '' }
      )
    ).toBe(false);
  });
});

describe('the One Atlas Telegram approval path keeps one authority', () => {
  const bot = fs.readFileSync(path.join(RUST, 'telegram_bot.rs'), 'utf8');
  const command = fs.readFileSync(path.join(RUST, 'commands/telegram.rs'), 'utf8');

  it('registers the push target only inside the allowlisted inbound function', () => {
    const processMessage = bot.slice(
      bot.indexOf('async fn process_message'),
      bot.indexOf('// ── Media handlers')
    );
    expect(processMessage).toContain('register_inbound_identity');
    expect(processMessage).not.toContain('persist_push_target');
    expect(bot).toContain('fn register_inbound_identity');
  });

  it('binds sender, chat, approval and project before sending a card', () => {
    expect(bot).toContain('fn bind_approval_for_current_operator');
    expect(bot).toContain('fn consume_approval_binding');
    expect(command).toContain('&project_id');
  });

  it('queues only from the validated callback action', () => {
    const handler = bot.slice(
      bot.indexOf('async fn handle_callback_query'),
      bot.indexOf('async fn answer_callback_query')
    );
    expect(handler).toContain('take_callback_action');
    expect(handler).not.toContain('TELEGRAM_APPROVAL_RESULTS');
  });

  it('the renderer sends the approval project', () => {
    const execution = fs.readFileSync(
      path.join(__dirname, '../lib/autonomousAgent/executionLayer.ts'),
      'utf8'
    );
    expect(execution).toContain("invoke('telegram:sendApprovalRequest'");
    expect(execution).toMatch(/projectId,\s*\n\s*\}\)/);
  });

  it('the dashboard re-checks the drained project before executing', () => {
    const panel = fs.readFileSync(
      path.join(__dirname, '../components/dashboard/AutonomousAgentPanel.tsx'),
      'utf8'
    );
    expect(panel).toContain('telegramApprovalMatchesRequest(result, req)');
  });
});
