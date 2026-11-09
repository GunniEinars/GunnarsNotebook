/**
 * Stage B — realistic multi-document coverage.
 *
 * A project can link several Notebooks holding dozens of documents. The
 * reconciliation reads them by RELEVANCE (bounded retrieval), so it cannot and
 * must not claim a complete project refresh. This drives the REAL executor and
 * asserts the app-authored scope note, and that an unreadable inventory is
 * reported as unknown rather than as zero.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { clearWorkingSet } from '../lib/workingSet';
import { testAuthority } from './helpers/testAuthority';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const TASK_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const DOC = 'doc-006';

let appState: Record<string, string> = {};
let listDocumentsCalls: string[] = [];
let listPortfolioCalls = 0;
let failOneNotebook = false;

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
    case 'project:getLinkedKnowledgeBases':
      return [
        { id: 'kb-1', name: 'Fundargerðir' },
        { id: 'kb-2', name: 'Verkefnalýsingar' },
      ];
    case 'knowledgebase:listDocuments': {
      listDocumentsCalls.push(String(args));
      if (failOneNotebook && String(args) === 'kb-2') throw new Error('notebook unreadable');
      // 20 + 15 = a realistic 35-document batch across two linked notebooks.
      const count = String(args) === 'kb-1' ? 20 : 15;
      return Array.from({ length: count }, (_, i) => ({
        // The cited source must exist as a real linked document.
        id: String(args) === 'kb-1' && i === 6 ? DOC : `${args}-doc-${i}`,
        name:
          String(args) === 'kb-1' && i === 6
            ? 'Fundargerðir document 6'
            : `${args} document ${i}`,
        metadata: { assetId: `${args}-asset-${i}` },
      }));
    }
    case 'knowledgebase:list':
      listPortfolioCalls += 1;
      return [];
    case 'contact:list':
      return [];
    case 'task:list':
      return [
        {
          id: TASK_A,
          projectId: PROJECT,
          title: 'Steypa í kjallara',
          status: 'todo',
          priority: 'medium',
          assignee: 'Anna Jónsdóttir',
          dueDate: Date.parse('2026-12-01T00:00:00Z'),
          updatedAt: 1000,
        },
      ];
    default:
      return null;
  }
});

beforeEach(() => {
  appState = {};
  listDocumentsCalls = [];
  listPortfolioCalls = 0;
  failOneNotebook = false;
  clearWorkingSet();
  mockInvoke.mockClear();
});

const propose = async (opts: { reconciliation: boolean } = { reconciliation: true }) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute(
    {
      name: 'propose_canonical_records',
      args: {
        register: 'task',
        items: [{ title: 'Nýr verkþáttur úr skjölunum' }],
        updates: [
          {
            targetId: TASK_A,
            changes: { dueDate: '2026-12-15' },
            evidence: [
              {
                documentId: DOC,
                documentName: 'Fundargerðir document 6',
                excerpt: 'Nýr skiladagur er 15. desember.',
                sourceClass: 'authoritative',
              },
            ],
          },
        ],
      },
    } as any,
    {
      sessionId: 'conv-coverage',
      projectId: PROJECT,
      turnId: 'turn_1',
      reconciliation: opts.reconciliation,
      mutationAuthority: testAuthority(['propose_canonical_records'], PROJECT),
    } as any
  );
};

describe('Stage B — realistic multi-document coverage is stated, never implied', () => {
  it('reports the real linked-notebook scope and refuses to imply a complete refresh', async () => {
    const res = await propose();
    expect(listDocumentsCalls.sort()).toEqual(['kb-1', 'kb-2']);
    expect(listPortfolioCalls).toBe(0);
    expect(res.content).toContain('2 linked notebook(s) holding 35 document(s)');
    expect(res.content).toContain('not a full read of every document');
    expect(res.content).toMatch(/do NOT treat it as a complete project refresh/i);
    // The plan still writes nothing.
    expect(res.content).toContain('NOTHING was created or changed');
  });

  it('does not attach a scope note to a normal proposal', async () => {
    const res = await propose({ reconciliation: false });
    expect(res.content).not.toContain('linked notebook(s) holding');
  });

  it('an unreadable notebook inventory is unknown, not zero', async () => {
    failOneNotebook = true;
    const res = await propose();
    expect(res.content).toContain('the document count could not be read');
    expect(res.content).not.toContain('holding 35 document(s)');
  });
});
