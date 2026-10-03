/**
 * The REAL Telegram path, pinned to what the code does today.
 *
 * Established by an independent review of v3.79.15, and extended by Atlas
 * Runtime Stage 4. The Telegram text flow is:
 *
 *   telegram_bot.rs::handle_text
 *     → POST /v1/notebook/chat/completions
 *     → handle_notebook_chat_completions     (api_server.rs)
 *     → local inference backend chat_completion
 *     → parse_action_blocks_rust
 *     → renderer_bridge::execute_via_renderer(..., "telegram")
 *     → renderer toolExecutor
 *     → (Stage 4) renderer_bridge::verify_execution_claim
 *         → the ONE renderer claim verifier (atlasRuntime/claimVerification)
 *
 * Three consequences, and this file asserts all three:
 *
 *   1. Telegram TOOL actions run through the deterministic renderer executor
 *      (execute_via_renderer → toolExecutor, with target resolution and
 *      wasApplied). A refused write is still reported as a refusal.
 *
 *   2. Telegram CHAT-TURN GENERATION still runs on the Notebook API's local
 *      backend and does NOT pass through the renderer chat bridge
 *      (`chat_via_renderer` / `routedChat`). Stage 4 deliberately did NOT route
 *      the chat turn through the renderer — that would change a PM-critical
 *      surface's provider/latency behaviour.
 *
 *   3. (Stage 4) Telegram's REPLY TEXT is claim-verified by the ONE shared
 *      verifier, called through the bridge with the execution facts Rust already
 *      holds. The KNOWN pre-existing gap v3.79.15 documented — a bare textual
 *      "I updated the task." reaching the PM unchecked — is closed here.
 *
 * It contacts no Telegram, reads no secrets, and makes no network calls.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';

const invoked: { channel: string; payload: any }[] = [];
const executed: { name: string; args: any; ctx: any }[] = [];
let nextResult: { content: string; metadata?: Record<string, unknown> } = { content: 'ok' };

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async (channel: string, payload: any) => {
      invoked.push({ channel, payload });
      return null;
    }),
    listen: vi.fn(async () => () => {}),
  },
}));

vi.mock('../lib/routedChat', () => ({ routedChat: vi.fn(async () => ({ text: 'x', usedCloud: false })) }));

vi.mock('../lib/toolExecutor', () => ({
  toolExecutor: {
    execute: vi.fn(async (call: any, ctx: any) => {
      executed.push({ name: call.name, args: call.args, ctx });
      return nextResult;
    }),
  },
  DATA_CHANGED_EVENT: 'gunnars:data-changed',
}));

const { __testing } = await import('../lib/rendererToolBridge');

beforeEach(() => {
  invoked.length = 0;
  executed.length = 0;
  nextResult = { content: 'ok' };
});

const RUST = path.resolve(__dirname, '../../../src-tauri/src');

/** The body of the Telegram/Notebook chat handler, isolated from its neighbours. */
function telegramHandlerSource(): string {
  const src = fs.readFileSync(path.join(RUST, 'api_server.rs'), 'utf8');
  const start = src.indexOf('async fn handle_notebook_chat_completions');
  const end = src.indexOf('async fn handle_catchup_analysis');
  return src.slice(start, end > start ? end : undefined);
}

/** Reply to a claim-verification request, as the renderer would send it. */
async function verifyClaim(req: Record<string, unknown>) {
  await __testing.handleClaimVerify({ requestId: 'cv', source: 'telegram', ...req } as any);
  const r = invoked.find((i) => i.channel === 'bridge:claimVerifyResult');
  return r?.payload?.result as { verdict: string; correction: string; reason: string };
}

describe('the real Telegram chat endpoint (source contract)', () => {
  const handler = telegramHandlerSource();

  it('A — resolves the local inference backend for the chat turn', () => {
    // Chat generation is local-backend routed today (no chat_via_renderer).
    expect(handler).toContain('get_backend_router');
    expect(handler).toContain('backend.chat_completion');
  });

  it('B — parses the model reply through parse_action_blocks_rust', () => {
    expect(handler).toContain('parse_action_blocks_rust');
  });

  it('C — dispatches every action through execute_via_renderer with source "telegram"', () => {
    expect(handler).toContain('crate::renderer_bridge::execute_via_renderer');
    // Both the first pass and the follow-up pass must be tagged "telegram".
    const telegramSources = handler.match(/"telegram"/g) ?? [];
    expect(telegramSources.length).toBeGreaterThanOrEqual(2);
  });

  it('D — reads metadata.notApplied so a refusal is reported, not narrated as success', () => {
    expect(handler).toContain('notApplied');
    expect(handler).toContain('Nothing was changed.');
  });

  it('E — the chat turn is NOT routed through the renderer chat bridge', () => {
    // Generation stays local; only the VERIFICATION is asked of the renderer.
    expect(handler).not.toContain('chat_via_renderer');
    expect(handler).not.toContain('routedChat');
  });

  it('F — Stage 4: the reply is claim-verified by the ONE shared verifier', () => {
    expect(handler).toContain('verify_execution_claim');
    // The verifier consumes the execution facts Rust already holds.
    expect(handler).toContain('executed_actions');
    expect(handler).toContain('model_text');
    expect(handler).toContain('trusted_parts');
  });

  it('G — Stage 4 remediation: a verifier OUTAGE fails closed, never raw prose', () => {
    // The two-state contract is matched explicitly; the Unavailable arm rebuilds
    // the reply from application truth rather than delivering raw model claims.
    expect(handler).toContain('ClaimVerification::Unavailable');
    expect(handler).toContain('claim_verification_unavailable_reply');
    expect(handler).toMatch(/No change is confirmed|Engin breyting er staðfest/);
    // The old fail-open shape — log the error and proceed with clean_reply — is gone.
    expect(handler).not.toMatch(/Claim verification unavailable: \{\}/);
  });
});

describe('the Telegram tool bridge (real production function)', () => {
  it('runs a Telegram-sourced action through the one executor', async () => {
    await __testing.handleRequest({
      requestId: 'tg1',
      tool: 'update_rfi',
      args: { rfiNo: 'RFI-004', status: 'answered' },
      source: 'telegram',
    });
    expect(executed[0].name).toBe('update_rfi');
    expect(executed[0].ctx.aiSource).toBe('telegram');
  });

  it('preserves notApplied so a Telegram refusal stays a refusal', async () => {
    nextResult = { content: 'No RFI matching "RFI-999". Nothing was changed.', metadata: { notApplied: true } };
    await __testing.handleRequest({
      requestId: 'tg2',
      tool: 'update_rfi',
      args: { rfiNo: 'RFI-999' },
      source: 'telegram',
    });
    const reply = invoked.find((i) => i.channel === 'bridge:toolResult');
    expect(reply).toBeTruthy();
    // The refusal flag is untouched…
    expect(reply!.payload.result.metadata.notApplied).toBe(true);
    expect(reply!.payload.result.content).toMatch(/Nothing was changed\./);
    // …and the structured outcome travels beside it (Stage 4).
    expect(reply!.payload.result.metadata.outcome.status).toBe('refused');
    expect(reply!.payload.result.metadata.outcome.code).toBe('UNKNOWN');
  });

  it('a refused lifecycle write carries PROJECT_FROZEN in the outcome', async () => {
    nextResult = {
      content: '"X" is frozen — Atlas does not manage it. Nothing was changed.',
      metadata: { notApplied: true, outcomeCode: 'PROJECT_FROZEN' },
    };
    await __testing.handleRequest({ requestId: 'tg3', tool: 'create_task', args: {}, source: 'telegram' });
    const reply = invoked.find((i) => i.channel === 'bridge:toolResult');
    expect(reply!.payload.result.metadata.outcome.code).toBe('PROJECT_FROZEN');
    expect(reply!.payload.result.metadata.outcome.status).toBe('refused');
  });
});

describe('Stage 4 — the shared claim verifier on the Telegram/API surface', () => {
  it('A — a textual "I updated the task." with NO action is corrected', async () => {
    const r = await verifyClaim({
      modelText: 'I updated the task.',
      userMessage: 'Update the task.',
      executed: [],
    });
    expect(r.verdict).toBe('fabricated');
    expect(r.correction).toMatch(/Nothing was changed\./);
  });

  it('B — a real successful tool mutation permits the success claim', async () => {
    const r = await verifyClaim({
      modelText: 'I updated the task.',
      userMessage: 'Update the task.',
      executed: [{ tool: 'update_task', applied: true }],
    });
    expect(r.verdict).toBe('ok');
    expect(r.correction).toBe('');
  });

  it('C — a refused tool turns the same claim into a correction', async () => {
    const r = await verifyClaim({
      modelText: 'I updated the task.',
      userMessage: 'Update the task.',
      executed: [{ tool: 'update_task', applied: false }],
    });
    expect(r.verdict).toBe('fabricated');
    expect(r.correction).toMatch(/Nothing was changed\./);
  });

  it('C2 — a refusal already reported by the app is not corrected twice', async () => {
    const r = await verifyClaim({
      modelText: 'I could not update the task. Nothing was changed.',
      trustedText: '⚠️ Some actions failed:\n• update_task: No task matching "x". Nothing was changed.',
      userMessage: 'Update the task.',
      executed: [{ tool: 'update_task', applied: false }],
    });
    // The model's own refusal is not a fabrication; nothing is appended.
    expect(r.correction).toBe('');
  });

  it('D — an imminent announcement with no action is corrected', async () => {
    const r = await verifyClaim({
      modelText: 'I will now close the RFI.',
      userMessage: 'Close the RFI.',
      executed: [],
    });
    expect(r.verdict).toBe('announcedOnly');
    expect(r.correction).toMatch(/Nothing was changed\./);
  });

  it('E — an Icelandic claim with no action is corrected in Icelandic', async () => {
    const r = await verifyClaim({
      modelText: 'Ég uppfærði áhættuna.',
      userMessage: 'Uppfærðu þessa áhættu.',
      executed: [],
    });
    expect(r.verdict).toBe('fabricated');
    expect(r.correction).toMatch(/Nothing was changed\./);
    expect(r.correction).toMatch(/[Áá]hættu|Leiðrétting|breytt/);
  });

  it('F — a verifier FAILURE is reported as unavailable, never as a clean "ok"', async () => {
    // Form B of the C1 defect: the verifier throws and the catch used to reply
    // `verdict: 'unknown', correction: ''` — an empty correction Rust could read
    // as "checked, nothing to correct". It must be an explicit UNAVAILABLE
    // verdict so Rust fails closed.
    const req: Record<string, unknown> = {
      requestId: 'cv-fail',
      source: 'telegram',
      userMessage: 'Update the task.',
      executed: [],
    };
    Object.defineProperty(req, 'modelText', {
      get() {
        throw new Error('verifier blew up');
      },
    });
    await __testing.handleClaimVerify(req as any);
    const r = invoked.find((i) => i.channel === 'bridge:claimVerifyResult');
    expect(r).toBeTruthy();
    expect((r!.payload.result as any).verdict).toBe('unavailable');
    expect((r!.payload.result as any).reason).toBe('verifier-error');
    expect((r!.payload.result as any).correction).toBe('');
  });

  it('G — a post-verbally negated Icelandic answer is not a positive claim', async () => {
    const r = await verifyClaim({
      modelText: 'Ég uppfærði þetta ekki.',
      userMessage: 'Uppfærðu þessa áhættu.',
      executed: [],
    });
    expect(r.verdict).not.toBe('fabricated');
    expect(r.correction).not.toMatch(/Leiðrétting/);
  });
});

/**
 * Stage 4 remediation — the bridge preserves canonical execution identity.
 *
 * The old wire shape was `{ tool, applied }`, which discarded the target and let
 * a write to Row B clear a claim about Row A. These drive the REAL
 * `handleClaimVerify` with the richer evidence the Rust bridge now transports.
 */
describe('Stage 4 remediation — target-scoped evidence through the bridge', () => {
  const executedTarget = {
    status: 'success',
    code: 'OK',
    operation: 'update_risk',
    target: { kind: 'risk', id: 'risk-b', projectId: 'p1' },
  };

  it('a write to Risk B does NOT clear "I updated Risk A" when Risk A failed', async () => {
    const r = await verifyClaim({
      modelText: 'I updated Risk A.',
      userMessage: 'Update Risk A.',
      executed: [
        {
          tool: 'update_risk',
          applied: false,
          refs: ['Risk A'],
          effects: {},
          outcome: { status: 'not_found', code: 'TARGET_NOT_FOUND', target: { kind: 'risk' } },
        },
        { tool: 'update_risk', applied: true, refs: ['Risk B'], effects: { status: 'closed' }, outcome: executedTarget },
      ],
    });
    expect(r.verdict).toBe('fabricated');
    // A different write DID apply, so the correction must not claim "nothing was
    // changed" — it says the reported change was not the one performed.
    expect(r.correction).toMatch(/was NOT performed|not the change the answer reported/i);
  });

  it('a title-only update does NOT clear a "closed" claim on the same row', async () => {
    const r = await verifyClaim({
      modelText: 'I closed Risk A.',
      userMessage: 'Update Risk A.',
      executed: [
        {
          tool: 'update_risk',
          applied: true,
          refs: ['Risk A'],
          effects: {},
          outcome: {
            status: 'success',
            code: 'OK',
            operation: 'update_risk',
            target: { kind: 'risk', id: 'risk-a', projectId: 'p1' },
          },
        },
      ],
    });
    expect(r.verdict).toBe('fabricated');
  });

  it('a status transition to a closing value DOES clear the same claim', async () => {
    const r = await verifyClaim({
      modelText: 'I closed Risk A.',
      userMessage: 'Close Risk A.',
      executed: [
        {
          tool: 'update_risk',
          applied: true,
          refs: ['Risk A'],
          effects: { status: 'closed' },
          outcome: {
            status: 'success',
            code: 'OK',
            operation: 'update_risk',
            target: { kind: 'risk', id: 'risk-a', projectId: 'p1' },
          },
        },
      ],
    });
    expect(r.verdict).toBe('ok');
    expect(r.correction).toBe('');
  });
});

/**
 * Stage 4 — CROSS-PROJECT CLAIM SCOPE through the ACTUAL serialized bridge
 * request.
 *
 * The confirmed blocker: a visible reference is not a project. These drive the
 * REAL `handleClaimVerify` (the function the Rust `atlas:claim-verify-request`
 * event reaches) with the `claimScope` the transport now carries, so the wire
 * shape and the verifier are proven together.
 */
describe('Stage 4 — cross-project claim scope through the bridge', () => {
  const rfiEvidence = (projectId: string, id: string) => ({
    tool: 'update_rfi',
    applied: true,
    refs: ['RFI-01'],
    effects: { status: 'closed' },
    outcome: {
      status: 'success',
      code: 'OK',
      operation: 'update_rfi',
      target: { kind: 'rfi', id, projectId },
    },
  });

  it('1 — same reference, cross project → corrected', async () => {
    const r = await verifyClaim({
      modelText: 'Ég lokaði RFI-01.',
      userMessage: 'Lokaðu RFI-01.',
      claimScope: { projectId: 'project-a' },
      executed: [rfiEvidence('project-b', 'rfi-b-project-b')],
    });
    expect(r.verdict).toBe('fabricated');
    // A write DID apply (in the other project), so the honest correction is
    // "that was not performed", never "nothing was changed".
    expect(r.correction).toMatch(/EKKI framkvæmd|was NOT performed/);
  });

  it('2 — same reference, same project → accepted', async () => {
    const r = await verifyClaim({
      modelText: 'Ég lokaði RFI-01.',
      userMessage: 'Lokaðu RFI-01.',
      claimScope: { projectId: 'project-a' },
      executed: [rfiEvidence('project-a', 'rfi-a-project-a')],
    });
    expect(r.verdict).toBe('ok');
    expect(r.correction).toBe('');
  });

  it('3 — canonical target mismatch, same visible ref → corrected', async () => {
    const r = await verifyClaim({
      modelText: 'Ég lokaði RFI-01.',
      userMessage: 'Lokaðu RFI-01.',
      claimScope: { projectId: 'project-a', targetId: 'A-ID' },
      executed: [
        {
          ...rfiEvidence('project-a', 'B-ID'),
        },
      ],
    });
    expect(r.verdict).toBe('fabricated');
  });

  it('4 — missing trusted scope + identified ref-only evidence → conservative correction', async () => {
    const r = await verifyClaim({
      modelText: 'Ég lokaði RFI-01.',
      userMessage: 'Lokaðu RFI-01.',
      executed: [rfiEvidence('project-b', 'rfi-b-project-b')],
    });
    expect(r.verdict).toBe('fabricated');
    // A write applied somewhere, so the correction is the "not what you said"
    // wording rather than a false "nothing was changed".
    expect(r.correction).toMatch(/EKKI framkvæmd|was NOT performed/);
  });

  it('5 — no scope is forwarded as undefined, never invented by the bridge', async () => {
    // A claim which the identity-less evidence cannot clear must still be
    // corrected — proves the bridge does not substitute the EVIDENCE project
    // as a claim scope (which would re-open the hole).
    const r = await verifyClaim({
      modelText: 'I updated RFI-01.',
      userMessage: 'Update RFI-01.',
      claimScope: null,
      executed: [rfiEvidence('project-b', 'rfi-b-project-b')],
    });
    expect(r.verdict).toBe('fabricated');
  });
});

describe('the renderer chat bridge is dormant on the Telegram surface', () => {
  it('Telegram does not depend on chat_via_renderer', () => {
    // Global structural check, not just the handler slice: no live caller of the
    // renderer chat turn remains after the v3.79.15 removal.
    const api = fs.readFileSync(path.join(RUST, 'api_server.rs'), 'utf8');
    expect(api).not.toContain('renderer_bridge::chat_via_renderer');
    const bridge = fs.readFileSync(path.join(RUST, 'renderer_bridge.rs'), 'utf8');
    expect(bridge).toContain('pub async fn chat_via_renderer');
    // It exists (retained as deferred debt) but is documented dormant.
    expect(bridge).toMatch(/DORMANT since v3\.79\.15/);
  });

  it('the Stage-4 verifier is registered and callable from Rust', () => {
    const bridge = fs.readFileSync(path.join(RUST, 'renderer_bridge.rs'), 'utf8');
    expect(bridge).toContain('pub async fn verify_execution_claim');
    expect(bridge).toContain('renderer_claim_verify_result');
    const main = fs.readFileSync(path.join(RUST, 'main.rs'), 'utf8');
    expect(main).toContain('renderer_bridge::renderer_claim_verify_result');
  });
});
