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

// P1-02: this suite tests the Skill's inference contract, not the consent
// store (covered by `p1CloudEgressConsent.test.ts`). Allow the cloud leg so the
// bounded-inference assertions still run; production always uses the real gate.
vi.mock('../lib/featureCloudConsent', () => ({
  authorizeFeatureCloudDispatch: async () => ({
    allowed: true,
    basis: 'operation-authorization',
    authorization: {
      grantId: 'test',
      scope: 'request',
      provider: 'openrouter',
      cloudProvider: 'openrouter',
      cloudModel: 'test-model',
      projectId: null,
      recipients: [{ provider: 'openrouter', model: 'test-model', endpoint: 'openrouter' }],
    },
    recipients: [{ provider: 'openrouter', model: 'test-model', endpoint: 'openrouter' }],
  }),
  featureCloudService: () => ({
    chat: (prompt: string, system?: string, opts?: any) => cloudChatImpl(prompt, system, opts),
  }),
}));

import { rfiImpactReviewSkill, renderRfiImpactReview } from '../lib/skills/rfiImpactReview';

const ctx = (over: Record<string, unknown> = {}) => ({ projectId: 'p1', source: 'interactive' as const, ...over });
const okRfi = { id: 'r1', rfiNo: 'RFI-001', status: 'submitted', responseDue: Date.now() + 3 * 86_400_000, subject: 'Loftræsing í varðveisluhúsi' };

/**
 * The MODEL's reply shape — `findings` ONLY. The model is never asked for a
 * label, a count or a summary; those are derived by the Skill. A fixture that
 * carried them would pass while the real model contract failed.
 */
const modelReply = (findings: any[]) => JSON.stringify({ findings });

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
  it('labels a finding from the real RFI row, and derives materialCount itself', async () => {
    rfis = [okRfi];
    // The model supplies NO label (derived), and emits a bogus `materialCount`
    // — a field it is not even asked for. It must be ignored, never trusted.
    localChatImpl = async () => ({
      content: JSON.stringify({
        findings: [{ rfiId: 'r1', impact: 'material', reasons: ['blocks the pour'], affectedTaskIds: [] }],
        materialCount: 999,
      }),
    });
    const out = await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(out.findings[0].label).toBe('RFI-001 — Loftræsing í varðveisluhúsi');
    expect(out.materialCount).toBe(1); // derived from the findings, not the model's 999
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

describe('rfi_impact_review — coverage: every supplied RFI must be reviewed', () => {
  const rfi = (i: number) => ({
    id: `r${i}`, rfiNo: `RFI-${i}`, status: 'submitted', responseDue: Date.now() + 86_400_000, subject: `Subject ${i}`,
  });

  it('rejects EMPTY findings when RFIs were supplied — a clean empty review is only for zero retrieved', async () => {
    rfis = [rfi(0), rfi(1), rfi(2)];
    localChatImpl = async () => ({ content: modelReply([]) });
    await expect(rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx())).rejects.toThrow(/invalid_output/);
  });

  it('rejects PARTIAL coverage — 5 supplied, 4 returned', async () => {
    rfis = [0, 1, 2, 3, 4].map(rfi);
    localChatImpl = async () => ({
      content: modelReply([0, 1, 2, 3].map((i) => ({ rfiId: `r${i}`, impact: 'none', reasons: [], affectedTaskIds: [] }))),
    });
    await expect(rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx())).rejects.toThrow(/invalid_output/);
  });

  it('rejects a DUPLICATE finding for the same RFI', async () => {
    rfis = [rfi(0), rfi(1)];
    localChatImpl = async () => ({
      content: modelReply([
        { rfiId: 'r0', impact: 'none', reasons: [], affectedTaskIds: [] },
        { rfiId: 'r0', impact: 'material', reasons: [], affectedTaskIds: [] },
      ]),
    });
    await expect(rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx())).rejects.toThrow(/invalid_output/);
  });

  it('accepts a COMPLETE review of several RFIs and derives the counts itself', async () => {
    rfis = [rfi(0), rfi(1), rfi(2)];
    localChatImpl = async () => ({
      content: modelReply([
        { rfiId: 'r0', impact: 'material', reasons: ['x'], affectedTaskIds: [] },
        { rfiId: 'r1', impact: 'none', reasons: [], affectedTaskIds: [] },
        { rfiId: 'r2', impact: 'watch', reasons: [], affectedTaskIds: [] },
      ]),
    });
    const out = await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(out.findings).toHaveLength(3);
    expect(out.materialCount).toBe(1);
    expect(out.reviewSummary.reviewedRfis).toBe(3);
  });

  it('an empty result is legitimate ONLY when zero unresolved RFIs were retrieved — and then no model call happens', async () => {
    rfis = [];
    let called = false;
    localChatImpl = async () => {
      called = true;
      return { content: modelReply([]) };
    };
    const out = await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(out.findings).toEqual([]);
    expect(out.reviewSummary.reviewedRfis).toBe(0);
    expect(called).toBe(false);
    // The only path that can reach this message is the truthful "nothing to review".
    expect(renderRfiImpactReview(out)).toMatch(/no unresolved RFIs/i);
  });
});

/**
 * One bounded retry, ONLY for `invalid_output`.
 *
 * Certified live: 18 of 20 RFI reviews of the same shape produced a valid
 * structured result and 2 failed with a raw reply that BEGAN correctly
 * (`{"findings":[{"rfiId":"…`) and then stopped — a truncated object, so a
 * verbosity/budget problem rather than a comprehension one. Retrying is safe
 * here because this Skill is read-only bounded inference: it has no side effect
 * to duplicate. The retry cannot launder a bad answer: the SECOND reply goes
 * through exactly the same deterministic validation as the first.
 */
describe('rfi_impact_review — one bounded retry for truncated output', () => {
  it('recovers from a truncated first reply, and says JSON-only the second time', async () => {
    rfis = [okRfi];
    cloudAvailableValue = true;
    const prompts: string[] = [];
    let call = 0;
    cloudChatImpl = async (prompt: string) => {
      prompts.push(prompt);
      call++;
      // First reply: a real object that stops mid-string, exactly as observed.
      if (call === 1) return { response: '{"findings":[{"rfiId":"r1","impact":"watch","reasons":["bur' };
      return { response: modelReply([{ rfiId: 'r1', impact: 'watch', reasons: ['ventilation'], affectedTaskIds: [] }]) };
    };

    const out = await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());

    expect(out.findings).toHaveLength(1);
    expect(out.findings[0].impact).toBe('watch');
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).not.toMatch(/NOTHING else/);
    expect(prompts[1]).toMatch(/NOTHING else/);
  });

  it('still rejects when BOTH attempts are invalid — a retry never trusts partial output', async () => {
    rfis = [okRfi];
    cloudAvailableValue = true;
    let calls = 0;
    cloudChatImpl = async () => {
      calls++;
      return { response: '{"findings":[{"rfiId":"r1","impact":"watch","reasons":["cut' };
    };

    await expect(rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx())).rejects.toThrow(/invalid_output/);
    expect(calls).toBe(2);
  });

  it('does NOT retry the happy path', async () => {
    rfis = [okRfi];
    cloudAvailableValue = true;
    let calls = 0;
    cloudChatImpl = async () => {
      calls++;
      return { response: modelReply([{ rfiId: 'r1', impact: 'none', reasons: [], affectedTaskIds: [] }]) };
    };

    await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(calls).toBe(1);
  });
});

describe('rfi_impact_review — only OPEN linked work is execution exposure', () => {
  const linkedTask = (id: string, status: string, dueOffsetMs = 200 * 86_400_000) => ({
    id, title: `Task ${id}`, status, dueDate: Date.now() + dueOffsetMs,
  });

  it('excludes DONE and ARCHIVED tasks linked to an RFI from the model dataset', async () => {
    rfis = [okRfi];
    tasks = [
      linkedTask('t-open', 'todo'),
      linkedTask('t-progress', 'in-progress'),
      linkedTask('t-done', 'done'),
      linkedTask('t-archived', 'archived'),
    ];
    links = tasks.map((t, i) => ({
      id: `l${i}`, projectId: 'p1', fromType: 'rfi', fromId: 'r1', toType: 'task', toId: t.id,
      relation: 'affects', note: '', createdAt: Date.now(),
    }));
    let seenPrompt = '';
    localChatImpl = async (prompt: string) => {
      seenPrompt = prompt;
      return { content: modelReply([{ rfiId: 'r1', impact: 'none', reasons: [], affectedTaskIds: [] }]) };
    };
    await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());

    expect(seenPrompt).toContain('t-open');
    expect(seenPrompt).toContain('t-progress');
    expect(seenPrompt).not.toContain('t-done');
    expect(seenPrompt).not.toContain('t-archived');
  });

  it('a completed task inside the lookahead window is still not execution exposure', async () => {
    rfis = [okRfi];
    tasks = [linkedTask('t-near-done', 'done', 86_400_000)];
    let seenPrompt = '';
    localChatImpl = async (prompt: string) => {
      seenPrompt = prompt;
      return { content: modelReply([{ rfiId: 'r1', impact: 'none', reasons: [], affectedTaskIds: [] }]) };
    };
    await rfiImpactReviewSkill.execute({ lookaheadDays: 14 }, ctx());
    expect(seenPrompt).not.toContain('t-near-done');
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
