/**
 * Phase 4 — the autonomous-loop exclusion, and the routing line.
 *
 * The Phase 3C independent review named the loop prompt as the remaining
 * unhardened, WRITE-CAPABLE surface. The Phase 4 contract therefore forbids
 * attachment-derived content from entering it — and this file is the proof:
 *
 *  1. `read_attachment` is not, and must not be, in the autonomous whitelist;
 *  2. no `autonomousAgent/**` module can reach the attachment material store;
 *  3. the watcher prompt renders attachment NAMES (pre-existing metadata) but
 *     never extracted TEXT, even when a material exists for the same project;
 *  4. the loop prompt builders never name the tool.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async () => null),
    listen: async () => () => {},
  },
}));

const AGENT_DIR = join(process.cwd(), 'src', 'renderer', 'lib', 'autonomousAgent');

function allFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...allFiles(path));
    else if (name.endsWith('.ts')) out.push(path);
  }
  return out;
}

describe('the autonomous loop cannot reach attachment content', () => {
  it('read_attachment is not whitelisted for the loop', async () => {
    const { AUTONOMOUS_TOOL_WHITELIST, AUTONOMOUS_TOOL_WHITELIST_ARRAY } = await import(
      '../lib/autonomousAgent/types'
    );
    expect(AUTONOMOUS_TOOL_WHITELIST.has('read_attachment')).toBe(false);
    expect(AUTONOMOUS_TOOL_WHITELIST_ARRAY).not.toContain('read_attachment');
  });

  it('no autonomousAgent module imports the attachment modules', () => {
    const offenders: string[] = [];
    for (const file of allFiles(AGENT_DIR)) {
      const src = readFileSync(file, 'utf8');
      if (/from\s+['"][^'"]*\/attachments\//.test(src) || /require\(['"][^'"]*attachments/.test(src)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('no autonomousAgent module imports the vision modules (3.77)', () => {
    const offenders: string[] = [];
    for (const file of allFiles(AGENT_DIR)) {
      const src = readFileSync(file, 'utf8');
      if (/from\s+['"][^'"]*\/vision\//.test(src) || /require\(['"][^'"]*\/vision\//.test(src)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('no loop prompt builder names the tool', () => {
    for (const name of ['planningLayer.ts', 'observationLayer.ts', 'reportingLayer.ts']) {
      const src = readFileSync(join(AGENT_DIR, name), 'utf8');
      expect(src, name).not.toContain('read_attachment');
    }
  });

  it('the watcher prompt renders attachment NAMES but never extracted text', async () => {
    const marker = 'EFNI_UR_VITHENGI_SEM_MA_AD_EKKI_LESA';
    const { registerAttachmentMaterial } = await import('../lib/attachments/materials');
    registerAttachmentMaterial('conv-loop', {
      id: 'att:comm-1:0:abcd1234',
      projectId: 'p-loop',
      communicationId: 'comm-1',
      attachmentIndex: 0,
      fileName: 'Structural-note.pdf',
      format: 'pdf',
      sizeBytes: 100,
      contentSha256: 'a'.repeat(64),
      parentSubject: 'RE: brunahólfun',
      parentSender: 'Hekla',
      parentTimestamp: 1,
      status: 'complete',
      chunks: [{ index: 0, text: marker, pageNumber: 1 }],
      warnings: [],
      registeredAt: 2,
    });

    const { renderInboxMatchesForPrompt } = await import('../lib/inboxWatcher');
    const prompt = renderInboxMatchesForPrompt(
      [
        {
          projectId: 'p-loop',
          projectName: 'M-hús',
          matchedOn: 'project name',
          message: {
            entryId: 'E1',
            receivedAt: 1,
            receivedText: '26.09.2026 10:00',
            senderName: 'Hekla',
            senderEmail: 'h@x.is',
            subject: 'RE: brunahólfun',
            body: 'Sjá viðhengi.',
            unread: true,
            hasAttachments: true,
            attachments: ['Structural-note.pdf'],
          },
        } as any,
      ],
      'p-loop'
    );

    expect(prompt).toContain('Structural-note.pdf');
    expect(prompt).not.toContain(marker);
    const { clearAttachmentMaterials } = await import('../lib/attachments/materials');
    clearAttachmentMaterials();
  });
});

describe('routing says HOW to read an attachment, without changing the capability', () => {
  it('a message about an attachment carries the read_attachment instruction', async () => {
    const { routeCapability, renderCapabilityForPrompt } = await import('../lib/atlasRuntime/capability');
    const { classifyTurn } = await import('../lib/atlasRuntime/intent');
    const message = 'Lestu viðhengið frá Heklu og segðu mér hvað stendur um gólfþol.';
    const decision = routeCapability(message, classifyTurn(message));
    expect(decision.mentionsAttachment).toBe(true);
    const line = renderCapabilityForPrompt(decision, 'cloud');
    expect(line).toContain('read_attachment');
    expect(line).toContain('never guess');
  });

  it('an ordinary chat turn without an attachment still renders NO capability line', async () => {
    const { routeCapability, renderCapabilityForPrompt } = await import('../lib/atlasRuntime/capability');
    const { classifyTurn } = await import('../lib/atlasRuntime/intent');
    const message = 'Halló, hvað segirðu?';
    const decision = routeCapability(message, classifyTurn(message));
    expect(decision.mentionsAttachment).toBe(false);
    expect(renderCapabilityForPrompt(decision, 'cloud')).toBe('');
  });

  it('the email register claims the tool so local subsetting cannot starve it', async () => {
    const { REGISTERS, classifyTurn } = await import('../lib/atlasRuntime/intent');
    const email = REGISTERS.find((r) => r.id === 'email');
    expect(email).toBeTruthy();
    expect(email!.groupKeys).toContain('read_attachment');
    const turn = classifyTurn('Lestu viðhengið.');
    expect(turn.registers.has('email' as any)).toBe(true);
  });

  it('the claim check treats read_attachment as a read — no write authority', async () => {
    const { isWriteOperationName } = await import('../lib/toolExecutor');
    expect(isWriteOperationName('read_attachment')).toBe(false);
  });

  it('an "update the plan" turn carries a resolved artifact TYPE, so the named-document preflight can fire', async () => {
    const { routeCapability } = await import('../lib/atlasRuntime/capability');
    const { classifyTurn } = await import('../lib/atlasRuntime/intent');
    for (const message of [
      'Uppfærðu framkvæmdaáætlunina með kafla um Krones vélina.',
      'Update the execution plan with a Krones section.',
    ]) {
      const decision = routeCapability(message, classifyTurn(message));
      expect(decision.target, message).toBe('edit_artifact');
      expect(decision.artifact?.type, message).toBeTruthy();
    }
  });
});
