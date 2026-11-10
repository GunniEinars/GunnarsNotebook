/**
 * The chat handler's FULL-SCAN branch.
 *
 * The real coverage engine is tested in `multiDocumentReconciliation.test.ts`.
 * This drives the REAL `toolExecutor` `propose_canonical_records` case with the
 * scan engine mocked, and asserts the wiring the mission depends on: a scan turn
 * calls the engine, ignores model-supplied items, records a reviewable set,
 * writes no canonical row, and a refused scan records nothing.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyReport } from '../lib/reconciliation/types';
import { clearWorkingSet } from '../lib/workingSet';
import { testAuthority } from './helpers/testAuthority';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const TASK_ANNAD = '22222222-2222-4222-8222-222222222222';
const DOC = 'doc-009';

const scanState = vi.hoisted(() => ({ result: null as any }));
const scanCalls = vi.hoisted(() => [] as any[]);

vi.mock('../lib/reconciliation/batch', () => ({
  runReconciliationBatch: vi.fn(async (params: any) => {
    scanCalls.push(params);
    return scanState.result;
  }),
}));
vi.mock('../lib/reconciliation/runFromChat', () => ({
  createChatReconciliationModel: () => ({
    model: { chat: async () => '{"findings":[]}' },
    canUseModel: true,
  }),
}));

let appState: Record<string, string> = {};
const writes = vi.hoisted(() => ({ taskCreate: 0, taskUpdate: 0 }));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => mockInvoke(command, args),
    listen: async () => () => {},
  },
}));

const mockInvoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'appState:get':
      return appState[args?.key] ?? null;
    case 'appState:set':
      appState[args.key] = args.value;
      return undefined;
    case 'project:get':
      return { id: PROJECT, name: 'G9 - Ölgerðin', lifecycle: 'active', status: 'active' };
    case 'project:list':
      return [{ id: PROJECT, name: 'G9 - Ölgerðin', lifecycle: 'active', status: 'active' }];
    case 'task:list':
      return [
        {
          id: TASK_ANNAD,
          projectId: PROJECT,
          title: 'Annað verk',
          status: 'todo',
          priority: 'medium',
          assignee: '',
          dueDate: null,
          updatedAt: 1000,
        },
      ];
    case 'contact:list':
      return [];
    case 'task:create':
      writes.taskCreate += 1;
      return { id: 'created-task', title: args?.title };
    case 'task:update':
      writes.taskUpdate += 1;
      return { id: args?.id, title: 'Annað verk' };
    default:
      return null;
  }
});

beforeEach(() => {
  appState = {};
  scanCalls.length = 0;
  writes.taskCreate = 0;
  writes.taskUpdate = 0;
  clearWorkingSet();
  mockInvoke.mockClear();
});

function scanResult(ok = true) {
  const report = emptyReport({
    notebooks: 2,
    discovered: 35,
    newDocuments: 30,
    duplicateDocuments: 1,
    failedIngestion: 1,
    wrongProject: 1,
    promptInjection: 1,
    fullyProcessed: 31,
    skipped: 3,
    failed: 1,
    pending: 0,
    complete: false,
    fullCoverage: false,
    documents: [
      {
        documentId: DOC,
        name: 'Fundargerð 009.docx',
        classification: 'new',
        outcome: 'analyzed',
        sectionsDone: 1,
        sectionsTotal: 1,
      },
    ],
    ...(ok ? {} : { refusal: 'a cloud model is required', discovered: 35 }),
  });
  return {
    ok,
    refusal: ok ? undefined : 'a cloud model is required',
    items: ok ? [{ title: 'Klára brunahólfun í kjallara', assignee: 'Jón Jónsson' }] : [],
    updates: ok
      ? [
          {
            targetId: TASK_ANNAD,
            targetName: 'Annað verk',
            changes: { dueDate: '2026-12-31' },
            evidence: [
              {
                documentId: DOC,
                documentName: 'Fundargerð 009.docx',
                excerpt: 'Annað verk skal klárast 31. desember 2026.',
                sourceClass: 'authoritative',
              },
            ],
          },
        ]
      : [],
    conflicts: ok
      ? [
          {
            kind: 'conflict' as const,
            title: 'Steypa í kjallara',
            detail: 'Sources disagree about "dueDate". No value was chosen.',
            documentName: 'Fundargerð 008.docx',
            excerpt: 'Skiladagur steypu er 20. desember 2026.',
          },
        ]
      : [],
    recommendations: ok
      ? [
          {
            kind: 'recommendation' as const,
            title: 'BREEAM vottun',
            detail: 'The source states a recommendation, not an approved requirement.',
            documentName: 'Hönnunarskýrsla.docx',
          },
        ]
      : [],
    report,
    job: null,
    persistence: true,
  };
}

async function runScan() {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute(
    {
      name: 'propose_canonical_records',
      args: {
        register: 'task',
        scan: 'linked_notebooks',
        // A model supplying items must not widen the app-owned scan.
        items: [{ title: 'Model-invented task' }],
        updates: [],
      },
    } as any,
    {
      sessionId: 'conv-scan',
      projectId: PROJECT,
      turnId: 'turn-scan',
      reconciliation: true,
      cloudConsentSurface: 'interactive',
      cloudAuthorization: { recipients: [{ provider: 'deepseek', model: 'deepseek-flash' }] } as any,
      mutationAuthority: testAuthority(['propose_canonical_records'], PROJECT),
      trustedUserMessage:
        'Farðu yfir öll ný og breytt gögn, uppfærðu verkefnið og stofnaðu þau verkefni sem vantar.',
    } as any
  );
}

describe('propose_canonical_records — full-scan branch', () => {
  it('runs the coverage engine, records the plan, and writes no canonical row', async () => {
    scanState.result = scanResult(true);
    const res = await runScan();
    expect(scanCalls).toHaveLength(1);
    expect(scanCalls[0].projectId).toBe(PROJECT);
    expect(scanCalls[0].conversationId).toBe('conv-scan');
    expect(res.content).toContain('Reconciliation coverage: 2 linked notebooks, 35 documents discovered.');
    expect(res.content).toContain('NOT COMPLETE');
    expect(res.content).toContain('Klára brunahólfun í kjallara');
    expect(res.content).toContain('Annað verk');
    expect(res.content).toContain('Sources disagree');
    expect(res.content).toContain('Recommendations, not approved decisions');
    expect(res.content).not.toContain('Model-invented task');
    expect(res.content).toContain('NOTHING was created or changed');
    expect((res.metadata as any).reconciliation.discovered).toBe(35);
    expect((res.metadata as any).reconciliationContinue).toBe(true);
    expect(writes.taskCreate).toBe(0);
    expect(writes.taskUpdate).toBe(0);
    // The set is retained for the approval turn.
    expect((res.metadata as any).workflowReferent?.setId).toBeTruthy();
  });

  it('a refused scan records nothing and says nothing was changed', async () => {
    scanState.result = scanResult(false);
    const res = await runScan();
    expect(scanCalls).toHaveLength(1);
    expect(res.content).toContain('Reconciliation could not run');
    expect(res.content).toContain('Nothing was changed');
    expect((res.metadata as any).notApplied).toBe(true);
    expect((res.metadata as any).workflowReferent).toBeUndefined();
    expect(writes.taskCreate).toBe(0);
    expect(writes.taskUpdate).toBe(0);
    expect(Object.keys(appState)).toHaveLength(0);
  });
});
