/**
 * ONE ATLAS cloud reliability — explicit task fields must survive the write.
 *
 * Reproduces the live DeepSeek failure: a task was created with the correct
 * title and project while the explicitly requested assignee and due date were
 * silently dropped. These cases drive the REAL `create_task` handler (the same
 * one chat, the follow-up loop and the Telegram bridge use), so they prove the
 * wiring, not a copied rule.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { testAuthority } from './helpers/testAuthority';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT = {
  id: PROJECT_ID,
  name: 'Alpha Cloud',
  status: 'active',
  lifecycle: 'active',
  projectNr: '26001',
  updatedAt: 1,
};

interface CreatedTask {
  id: string;
  title: string;
  projectId: string;
  assignee?: string;
  dueDate?: number | string;
  status?: string;
}

let created: CreatedTask[] = [];
let createCalls = 0;

const invoke = vi.fn(async (command: string, args?: any) => {
  switch (command) {
    case 'project:list':
      return [PROJECT];
    case 'project:get':
      return PROJECT;
    case 'task:list':
      return created.filter((task) => task.projectId === (args?.projectId ?? PROJECT_ID));
    case 'task:create': {
      createCalls++;
      const row: CreatedTask = {
        id: `task-${createCalls}`,
        title: String(args?.title ?? ''),
        projectId: String(args?.projectId ?? ''),
        assignee: args?.assignee,
        dueDate: args?.dueDate,
        status: args?.status,
      };
      created.push(row);
      return { ...row, createdAt: 1, updatedAt: 1 };
    }
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args?: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

const authority = () => testAuthority(['create_task'], PROJECT_ID);

async function create(args: Record<string, unknown>, rawUserMessage: string) {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute(
    { name: 'create_task', args: { projectId: PROJECT_ID, ...args } } as any,
    { mutationAuthority: authority(), projectId: PROJECT_ID, rawUserMessage }
  );
}

const isoDay = (ms: unknown) => {
  const value = Number(ms);
  if (!Number.isFinite(value)) return String(ms);
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;
};

beforeEach(() => {
  created = [];
  createCalls = 0;
  invoke.mockClear();
});

describe('create_task requested-field completeness', () => {
  it('persists an explicit owner and due date the model supplied', async () => {
    const res = await create(
      { title: 'Steypa í kjallara 2', assignee: 'Anna Jónsdóttir', dueDate: '2026-11-15' },
      'Búðu til verkþátt sem heitir "Steypa í kjallara 2", ábyrgð Anna Jónsdóttir, skiladagur 15.11.2026.'
    );

    expect(createCalls).toBe(1);
    expect(created[0].assignee).toBe('Anna Jónsdóttir');
    expect(isoDay(created[0].dueDate)).toBe('2026-11-15');
    // The confirmation reports what the row carries.
    expect(res.content).toContain('Anna Jónsdóttir');
    expect(res.content).toMatch(/15\.11\.2026/);
  });

  it('recovers a requested owner the model omitted, before the write', async () => {
    const res = await create(
      { title: 'Steypa í kjallara 2' },
      'Búðu til verkþátt sem heitir "Steypa í kjallara 2", ábyrgð Anna Jónsdóttir.'
    );

    expect(createCalls).toBe(1);
    expect(created[0].assignee).toBe('Anna Jónsdóttir');
    expect(res.content).toContain('owner Anna Jónsdóttir');
  });

  it('recovers a requested due date the model omitted, before the write', async () => {
    await create(
      { title: 'Steypa í kjallara 2' },
      'Búðu til verkþátt sem heitir "Steypa í kjallara 2", skiladagur 15.11.2026.'
    );

    expect(createCalls).toBe(1);
    expect(isoDay(created[0].dueDate)).toBe('2026-11-15');
  });

  it('replaces a different model date with the day the user stated', async () => {
    await create(
      { title: 'Steypa í kjallara 2', assignee: 'Anna Jónsdóttir', dueDate: '2026-12-01' },
      'Búðu til verkþátt, ábyrgð Anna Jónsdóttir, skiladagur 15.11.2026.'
    );

    expect(createCalls).toBe(1);
    expect(isoDay(created[0].dueDate)).toBe('2026-11-15');
  });

  it('creates a task with no owner and no date when none was requested', async () => {
    const res = await create(
      { title: 'Fara yfir teikningar' },
      'Búðu til verkþátt sem heitir "Fara yfir teikningar".'
    );

    expect(createCalls).toBe(1);
    expect(created[0].assignee ?? '').toBe('');
    expect(created[0].dueDate ?? '').toBe('');
    expect(res.content).toContain('created');
  });

  it('refuses an ambiguous owner instead of inventing an identity', async () => {
    const res = await create(
      { title: 'Steypa í kjallara 2' },
      'Búðu til verkþátt, ábyrgð Anna Jónsdóttir og Jón Jónsson.'
    );

    expect(createCalls).toBe(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('REQUESTED_FIELD_AMBIGUOUS');
    expect(res.content).toMatch(/Anna Jónsdóttir/);
    expect(res.content).toMatch(/Jón Jónsson/);
    expect(res.content).toContain('Nothing was changed.');
  });

  it('refuses an impossible calendar day instead of storing a wrong deadline', async () => {
    const res = await create(
      { title: 'Steypa í kjallara 2', dueDate: '2026-02-31' },
      'Búðu til verkþátt, skiladagur 31.02.2026.'
    );

    expect(createCalls).toBe(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('REQUESTED_FIELD_INVALID');
    expect(res.content).toContain('Nothing was changed.');
  });

  it('blocks a repeated continuation as a duplicate instead of writing twice', async () => {
    const first = await create(
      { title: 'Steypa í kjallara 2' },
      'Búðu til verkþátt sem heitir "Steypa í kjallara 2".'
    );
    const second = await create(
      { title: 'Steypa í kjallara 2' },
      'Búðu til verkþátt sem heitir "Steypa í kjallara 2".'
    );

    expect(first.metadata?.createdId).toBeTruthy();
    expect(createCalls).toBe(1);
    expect(second.metadata?.skipped).toBe(true);
    expect(second.metadata?.reason).toBe('duplicate');
  });

  it('keeps the approval boundary: a proposal-bound create without its trusted context writes nothing', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { name: 'create_task', args: { projectId: PROJECT_ID, title: 'Samþykkt verkefni' } } as any,
      {
        mutationAuthority: authority(),
        projectId: PROJECT_ID,
        rawUserMessage: 'Búðu til verkþátt.',
        // The app mints this only for an APPROVED proposal. Without a claim
        // token / lifecycle snapshot the branch must refuse rather than fall
        // back to an unapproved ordinary create.
        proposalApplicationId: 'app-minted-approval',
      } as any
    );

    expect(createCalls).toBe(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.outcomeCode).toBe('PROPOSAL_CONTEXT_MISSING');
    expect(res.content).toContain('Nothing was changed.');
  });

  it('strips a model-supplied proposal field from an ordinary create', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      {
        name: 'create_task',
        args: { projectId: PROJECT_ID, title: 'Venjulegt verkefni', proposalId: 'model-invented' },
      } as any,
      { mutationAuthority: authority(), projectId: PROJECT_ID, rawUserMessage: 'Búðu til verkþátt.' }
    );

    expect(createCalls).toBe(1);
    expect(res.metadata?.createdId).toBeTruthy();
    const [payload] = invoke.mock.calls
      .filter(([command]) => command === 'task:create')
      .map(([, args]) => args);
    expect(payload?.proposalId).toBeUndefined();
    expect(payload?.proposalClaimToken).toBeUndefined();
  });

  it('a refused validation writes nothing and reports itself as not applied', async () => {
    const res = await create(
      { title: 'Steypa í kjallara 2' },
      'Búðu til verkþátt, ábyrgð Anna Jónsdóttir og Jón Jónsson, skiladagur 31.02.2026.'
    );

    expect(createCalls).toBe(0);
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.missingFields).toEqual(
      expect.arrayContaining(['assignee', 'dueDate'])
    );
  });
});
