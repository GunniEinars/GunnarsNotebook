/**
 * `rfi_impact_review` — bounded inference, tested at the boundary. The model
 * call itself is fully mocked (cloud/local both controllable); everything
 * else — deterministic retrieval, prompt construction, JSON tolerance, schema
 * validation, and the reference-validity check that rejects an invented id —
 * runs for real. ATLAS_EVOLUTION_PLAN.md Delivery 3.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

let rfis: any[] = [];
let tasks: any[] = [];
let links: any[] = [];
let cloudAvailableValue = false;
let cloudChatImpl: (prompt: string, system?: string, opts?: any) => Promise<any> = async () => {
  throw new Error('cloud not stubbed for this test');
};
let localChatImpl: (prompt: string, system?: string, third?: any, model?: string) => Promise<any> = async () => ({
  content: '',
});

vi.mock('../lib/ipc', () => ({
  ipc: {
    rfi: { list: async () => rfis },
    task: { list: async () => tasks },
    entityLink: { list: async () => links },
  },
}));

vi.mock('../lib/aiRouting', () => ({
  cloudAvailable: () => cloudAvailableValue,
}));

vi.mock('../lib/cloudProviderFactory', () => ({
  getCloudServiceWithFallback: () => ({
    chat: (prompt: string, system?: string, opts?: any) => cloudChatImpl(prompt, system, opts),
  }),
}));

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    executeChatRequest: (prompt: string, system?: string, third?: any, model?: string) =>
      localChatImpl(prompt, system, third, model),
  },
}));

vi.mock('../lib/models', () => ({ MODELS: { foreground: 'test-model' } }));

import { rfiImpactReviewSkill } from '../lib/skills/rfiImpactReview';

const ctx = (over: Record<string, unknown> = {}) => ({ projectId: 'p1', source: 'interactive' as const, ...over });
const okRfi = { id: 'r1', rfiNo: 'RFI-001', status: 'submitted', responseDue: Date.now() + 3 * 86_400_000, subject: 'Loftræsing í varðveisluhúsi' };

/**
 * The MODEL's reply shape — deliberately WITHOUT `label`, `reviewSummary` or
 * `truncated`. Those are derived by the Skill, never asked of the model; a
 * fixture that included them would pass while the real model path failed.
 */
const modelReply = (findings: any[], materialCount = findings.filter((f) => f.impact === 'material').length) =>
  JSON.stringify({ findings, materialCount });

beforeEach(() => {
  rfis = [];
  tasks = [];
  links = [];
  cloudAvailableValue = false;
  cloudChatImpl = async () => {
    throw new Error('cloud not stubbed for this test');
  };
  localChatImpl = async () => ({ content: '' });
});

describe('rfi_impact_review — zero-call short circuit', () => {
  it('returns empty findings with NO model call when there are no unresolved RFIs', async () => {
    rfis = [{ id: 'r1', status: 'answered', responseDue: null, subject: 'x' }];
    let called = false;
    localChatImpl = async () => {
      called = true;
      return { content: '{}' };
    };
    const out = await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(out).toEqual({ findings: [], materialCount: 0, reviewSummary: { reviewedRfis: 0, totalUnresolved: 0, reviewedTasks: 0, totalRelevantTasks: 0 }, truncated: false });
    expect(called).toBe(false);
  });
});

describe('rfi_impact_review — routing (brief §17: reuse aiRouting, never re-derive)', () => {
  it('uses cloud when available', async () => {
    rfis = [okRfi];
    cloudAvailableValue = true;
    let cloudCalled = false;
    let localCalled = false;
    cloudChatImpl = async () => {
      cloudCalled = true;
      return { response: modelReply([{ rfiId: 'r1', impact: 'none', reasons: [], affectedTaskIds: [] }]) };
    };
    localChatImpl = async () => {
      localCalled = true;
      return { content: '' };
    };
    await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(cloudCalled).toBe(true);
    expect(localCalled).toBe(false);
  });

  it('falls back to local when cloud throws', async () => {
    rfis = [okRfi];
    cloudAvailableValue = true;
    cloudChatImpl = async () => {
      throw new Error('rate limited');
    };
    let localCalled = false;
    localChatImpl = async () => {
      localCalled = true;
      return { content: modelReply([{ rfiId: 'r1', impact: 'none', reasons: [], affectedTaskIds: [] }]) };
    };
    const out = await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(localCalled).toBe(true);
    expect(out.findings).toHaveLength(1);
  });

  it('uses local directly when cloud is not available/configured', async () => {
    rfis = [okRfi];
    cloudAvailableValue = false;
    let cloudCalled = false;
    let localCalled = false;
    cloudChatImpl = async () => {
      cloudCalled = true;
      return { response: '' };
    };
    localChatImpl = async () => {
      localCalled = true;
      return { content: modelReply([{ rfiId: 'r1', impact: 'none', reasons: [], affectedTaskIds: [] }]) };
    };
    await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(cloudCalled).toBe(false);
    expect(localCalled).toBe(true);
  });
});

describe('rfi_impact_review — derived fields are the Skill’s, never the model’s', () => {
  it('labels a finding from the real RFI row, and recomputes materialCount itself', async () => {
    rfis = [okRfi];
    // The model supplies NO label, and LIES about materialCount (says 0 with a
    // material finding present). Both must be corrected by the Skill.
    localChatImpl = async () => ({
      content: modelReply([{ rfiId: 'r1', impact: 'material', reasons: ['blocks the pour'], affectedTaskIds: [] }], 0),
    });
    const out = await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(out.findings[0].label).toBe('RFI-001 — Loftræsing í varðveisluhúsi');
    expect(out.materialCount).toBe(1); // recomputed, not the model's 0
    expect(out.reviewSummary).toEqual({ reviewedRfis: 1, totalUnresolved: 1, reviewedTasks: 0, totalRelevantTasks: 0 });
    expect(out.truncated).toBe(false);
  });

  it('does NOT flag truncation when the unresolved set is exactly MAX_RFIS (nothing was dropped)', async () => {
    // MAX_RFIS is 15; exactly 15 is a complete review, not a partial one.
    rfis = Array.from({ length: 15 }, (_, i) => ({
      id: `r${i}`, rfiNo: `RFI-${i}`, status: 'submitted', responseDue: Date.now() + 86_400_000, subject: `Subject ${i}`,
    }));
    localChatImpl = async () => ({
      content: modelReply(rfis.map((r) => ({ rfiId: r.id, impact: 'none', reasons: [], affectedTaskIds: [] }))),
    });
    const out = await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(out.reviewSummary.reviewedRfis).toBe(15);
    expect(out.reviewSummary.totalUnresolved).toBe(15);
    expect(out.truncated).toBe(false);
  });

  it('DOES flag truncation when the unresolved set exceeds MAX_RFIS', async () => {
    rfis = Array.from({ length: 16 }, (_, i) => ({
      id: `r${i}`, rfiNo: `RFI-${i}`, status: 'submitted', responseDue: Date.now() + 86_400_000, subject: `Subject ${i}`,
    }));
    localChatImpl = async () => ({
      content: modelReply(Array.from({ length: 15 }, (_, i) => ({ rfiId: `r${i}`, impact: 'none', reasons: [], affectedTaskIds: [] }))),
    });
    const out = await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(out.reviewSummary.reviewedRfis).toBe(15);
    expect(out.reviewSummary.totalUnresolved).toBe(16);
    expect(out.truncated).toBe(true);
  });
});

describe('rfi_impact_review — output validation (brief §14/§15)', () => {
  it('accepts a well-formed reply', async () => {
    rfis = [okRfi];
    localChatImpl = async () => ({
      content: modelReply([
        { rfiId: 'r1', impact: 'material', reasons: ['blocks the pour'], affectedTaskIds: [], recommendedNextStep: 'Escalate' },
      ]),
    });
    const out = await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(out.materialCount).toBe(1);
    expect(out.findings[0].rfiId).toBe('r1');
  });

  it('tolerates a markdown-fenced JSON reply', async () => {
    rfis = [okRfi];
    const json = modelReply([{ rfiId: 'r1', impact: 'none', reasons: [], affectedTaskIds: [] }]);
    localChatImpl = async () => ({ content: `Here you go:\n\`\`\`json\n${json}\n\`\`\`` });
    const out = await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(out.findings).toHaveLength(1);
  });

  it('rejects malformed JSON outright — never synthesizes a fallback result', async () => {
    rfis = [okRfi];
    localChatImpl = async () => ({ content: 'Sorry, I cannot help with that.' });
    await expect(rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx())).rejects.toThrow(/invalid_output/);
  });

  it('rejects a reply missing required fields', async () => {
    rfis = [okRfi];
    localChatImpl = async () => ({ content: JSON.stringify({ findings: [{ rfiId: 'r1' }] }) }); // no impact, no materialCount
    await expect(rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx())).rejects.toThrow(/invalid_output/);
  });

  it('rejects an invented RFI id — the WHOLE result is rejected, never partially trusted', async () => {
    rfis = [okRfi];
    localChatImpl = async () => ({
      content: modelReply([{ rfiId: 'DOES-NOT-EXIST', impact: 'material', reasons: [], affectedTaskIds: [] }]),
    });
    await expect(rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx())).rejects.toThrow(/unknown RFI id/);
  });

  it('rejects an invented task id', async () => {
    rfis = [okRfi];
    tasks = [{ id: 't1', title: 'Steypuvinna', status: 'todo', dueDate: Date.now() + 86_400_000 }];
    localChatImpl = async () => ({
      content: modelReply([{ rfiId: 'r1', impact: 'material', reasons: [], affectedTaskIds: ['NOT-A-REAL-TASK'] }]),
    });
    await expect(rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx())).rejects.toThrow(/unknown task id/);
  });

  it('accepts a real, near-term task id as an affected task', async () => {
    rfis = [okRfi];
    tasks = [{ id: 't1', title: 'Steypuvinna', status: 'todo', dueDate: Date.now() + 86_400_000 }];
    localChatImpl = async () => ({
      content: modelReply([{ rfiId: 'r1', impact: 'material', reasons: ['blocks pour'], affectedTaskIds: ['t1'] }]),
    });
    const out = await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(out.findings[0].affectedTaskIds).toEqual(['t1']);
  });

  it('accepts a task reached only through entity_links, not the near-term date window', async () => {
    rfis = [okRfi];
    tasks = [{ id: 't-far', title: 'Far-future linked task', status: 'todo', dueDate: Date.now() + 200 * 86_400_000 }];
    links = [{ id: 'l1', projectId: 'p1', fromType: 'rfi', fromId: 'r1', toType: 'task', toId: 't-far', relation: 'affects', note: '', createdAt: Date.now() }];
    localChatImpl = async () => ({
      content: modelReply([{ rfiId: 'r1', impact: 'watch', reasons: ['already linked'], affectedTaskIds: ['t-far'] }]),
    });
    const out = await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(out.findings[0].affectedTaskIds).toEqual(['t-far']);
  });
});
