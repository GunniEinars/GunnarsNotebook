/**
 * The real email → project workflow: project-focused mailbox retrieval.
 *
 * Live failure replayed (2026-11-12, installed 3.79.49-rc.1): asked to review the
 * last three weeks of email for G9 and update the project, Atlas called
 * `fetch_inbox` and `review_communications`. Both were classified as PORTFOLIO
 * tools, so the one-project cloud grant refused them before their handlers ran,
 * and `search_communications` — given only the project and a date — produced no
 * provider pass and answered from the ledger alone. The owner's turn ended with
 * a raw tool dump and no synthesis.
 *
 * These tests pin the corrected contract:
 *   1. A project code in the project's own name ("G9 - Ölgerðin") identifies it.
 *   2. `fetch_inbox` returns only that project's mail to the cloud, associates a
 *      strong match, and never writes another project's message for it.
 *   3. A project-only search DOES walk the mailbox, narrowed by the project's
 *      own number/code/name words; unrelated mail is filtered locally.
 *   4. `list_communications` shows existing UNASSIGNED messages as possible
 *      project matches — evidence, never an automatic assignment.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '64517cf7-c161-4300-b131-af1733ba92c4';
const OTHER = '222b0aa7-a5fb-4c0f-aa8c-f60461478fd1';
const PROJECT_NAME = 'G9 - Ölgerðin';

const providerCalls: any[] = [];
const updates: any[] = [];
const upserts: any[] = [];

type Msg = {
  entryId: string;
  conversationId?: string;
  receivedAt: number;
  senderName: string;
  senderEmail: string;
  toRecipients?: string;
  subject: string;
  body: string;
  receivedText?: string;
  hasAttachments?: boolean;
  attachments?: string[];
};

const g9: Msg = {
  entryId: 'E-G9-1',
  conversationId: 'THREAD-G9',
  receivedAt: new Date(2026, 10, 10, 10, 0).getTime(),
  senderName: 'Þórður Rafn Bjarnason',
  senderEmail: 'trb@verkis.is',
  subject: 'G9 - Stál í millivegg - næsta teikning',
  body: 'Við erum að skoða HEA280 í millivegg G9. Ný teikning kemur á morgun.',
  receivedText: '10.11.2026 10:00',
};

const unrelated: Msg = {
  entryId: 'E-OTHER-1',
  conversationId: 'THREAD-PROCORE',
  receivedAt: new Date(2026, 10, 11, 16, 0).getTime(),
  senderName: 'JTV ehf',
  senderEmail: 'no-reply@procore.com',
  subject: 'Hi, JTV ehf is waiting for you to join their Procore account!',
  body: 'Activate your account.',
  receivedText: '11.11.2026 16:00',
};

let messages: Msg[] = [];
let ledgerByExternal = new Map<string, any>();
let proposalRows: any[] = [];
let proposalSeq = 0;
let contactRows: any[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'outlook_fetch_inbox':
      providerCalls.push(args);
      return {
        ok: true,
        messages,
        scanned: messages.length,
        complete: true,
        truncated: false,
        incomplete: false,
        cursorTimeMs: 0,
        cursorEntryId: '',
        foldersWalked: ['Inbox'],
        hoursBack: args?.hoursBack ?? 24,
      };
    case 'project:list':
      return [
        { id: PROJECT, name: PROJECT_NAME, projectNr: '98007013', status: 'planning', lifecycle: 'active' },
        { id: OTHER, name: 'Menningarhúsið í Skagafirði', projectNr: '25150001', status: 'active', lifecycle: 'active' },
      ];
    case 'project:get':
      return { id: args?.id, name: PROJECT_NAME, projectNr: '98007013', status: 'planning', lifecycle: 'active' };
    case 'contact:list':
      return contactRows;
    case 'emailIntel:list':
      return [];
    case 'atlas_proposal_list': {
      const prefix = String(args?.dedupePrefix ?? '');
      return proposalRows.filter((p) => !prefix || String(p.dedupeKey).startsWith(prefix));
    }
    case 'atlas_proposal_create': {
      const data = args?.data ?? {};
      const row = { ...data, id: `p${++proposalSeq}`, status: 'pending' };
      proposalRows.push(row);
      return row;
    }
    case 'atlas_proposal_expire': {
      const row = proposalRows.find((p) => p.id === args?.id);
      if (!row) return false;
      row.status = 'expired';
      return true;
    }
    case 'communication_upsert': {
      upserts.push(args?.data);
      const ext = String(args?.data?.externalId ?? '');
      const record = {
        id: `comm_${ext}`,
        externalId: ext,
        projectId: null,
        associationState: 'unresolved',
        analysisState: 'pending',
        analysisVersion: '',
      };
      ledgerByExternal.set(ext, record);
      return { created: true, record };
    }
    case 'communication_search': {
      if (Array.isArray(args?.externalIds) && args.externalIds.length) {
        return args.externalIds.map((id: string) => ledgerByExternal.get(id)).filter(Boolean);
      }
      return [];
    }
    case 'communication_update': {
      updates.push(args);
      const current = ledgerByExternal.get(String(args?.data?.externalId ?? '')) ?? null;
      return { ...(current ?? {}), ...(args?.data ?? {}), id: args?.id };
    }
    case 'communication_list': {
      const projectId = String(args?.projectId ?? '');
      const association = String(args?.associationState ?? '');
      if (projectId === PROJECT) {
        return [
          {
            id: 'comm_trusted_g9',
            externalId: 'E-G9-OLD',
            projectId: PROJECT,
            associationState: 'trusted',
            kind: 'email',
            subject: 'G9 - eldri færsla',
            bodyText: 'G9',
            senderName: 'Þórður',
            senderEmail: 'trb@verkis.is',
            timestamp: new Date(2026, 9, 20).getTime(),
            analysisJson: '',
          },
        ];
      }
      if (association === 'unresolved') {
        return [
          {
            id: 'comm_unresolved_g9',
            externalId: 'E-G9-UNRESOLVED',
            projectId: null,
            associationState: 'unresolved',
            kind: 'email',
            subject: 'G9 - Stál í millivegg - næsta teikning',
            bodyText: 'Milliveggur í G9.',
            senderName: 'Þórður',
            senderEmail: 'trb@verkis.is',
            timestamp: new Date(2026, 10, 10).getTime(),
            analysisJson: '',
          },
          {
            id: 'comm_unresolved_other',
            externalId: 'E-OTHER-UNRESOLVED',
            projectId: null,
            associationState: 'unresolved',
            kind: 'email',
            subject: 'Procore account invitation',
            bodyText: 'Activate your account.',
            senderName: 'JTV',
            senderEmail: 'no-reply@procore.com',
            timestamp: new Date(2026, 10, 11).getTime(),
            analysisJson: '',
          },
        ];
      }
      return [];
    }
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

const ctx = {
  projectId: PROJECT,
  namedProjectId: PROJECT,
  cloudEgressProjectId: PROJECT,
  cloudEgressForeignProjects: [
    { id: OTHER, name: 'Menningarhúsið í Skagafirði', projectNr: '25150001' },
  ],
  cloudConsentSurface: 'interactive',
};

const run = async (name: string, args: Record<string, unknown>, context: any = ctx) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return toolExecutor.execute({ name, args } as any, context as any);
};

beforeEach(() => {
  providerCalls.length = 0;
  updates.length = 0;
  upserts.length = 0;
  messages = [unrelated, g9];
  ledgerByExternal = new Map();
  proposalRows = [];
  proposalSeq = 0;
  contactRows = [];
  invoke.mockClear();
});

describe('a project code identifies the project', () => {
  it('matches "G9" from the project name as a whole word, at name strength', async () => {
    const { matchAllTextToProjects } = await import('../lib/projectTextMatch');
    const matches = matchAllTextToProjects(
      'G9 - Stál í millivegg - næsta teikning',
      'Milliveggur í G9.',
      '',
      '',
      [{ id: PROJECT, name: PROJECT_NAME, projectNr: '98007013' }],
    );
    expect(matches[0]?.projectId).toBe(PROJECT);
    expect(matches[0]?.tier).toBe('name');
    expect(matches[0]?.matchedOn).toMatch(/project code "G9"/);
  });

  it('treats a G9b scope suffix as the same project when no project owns G9b', async () => {
    const { matchAllTextToProjects } = await import('../lib/projectTextMatch');
    const matches = matchAllTextToProjects(
      'G9b - hurð í millivegg',
      'Hurðin er í millivegg G9b.',
      '',
      '',
      [{ id: PROJECT, name: PROJECT_NAME, projectNr: '98007013' }],
    );
    expect(matches[0]?.projectId).toBe(PROJECT);
    expect(matches[0]?.tier).toBe('name');
    expect(matches[0]?.matchedOn).toMatch(/code variant "G9B"/);
  });

  it('does not let G9 steal a real separate G9b project', async () => {
    const { matchAllTextToProjects } = await import('../lib/projectTextMatch');
    const matches = matchAllTextToProjects(
      'G9b - hurð í millivegg',
      '',
      '',
      '',
      [
        { id: PROJECT, name: PROJECT_NAME, projectNr: '98007013' },
        { id: 'g9b-project', name: 'G9b - sér verkefni', projectNr: '98009999' },
      ],
    );
    expect(matches.map((m) => m.projectId)).toEqual(['g9b-project']);
  });

  it('matches G9/G11 and a project participant (Krones) without the code', async () => {
    const { matchAllTextToProjects } = await import('../lib/projectTextMatch');
    const withParticipant = [
      {
        id: PROJECT,
        name: PROJECT_NAME,
        projectNr: '98007013',
        participantTokens: ['krones'],
      },
    ];
    const slash = matchAllTextToProjects('G9/G11 - samræming', '', '', '', withParticipant);
    expect(slash[0]?.tier).toBe('name');

    const krones = matchAllTextToProjects(
      'G&D salur - öryggismál',
      'Krones þarf að skoða hurðirnar.',
      '',
      '',
      withParticipant,
    );
    expect(krones[0]?.projectId).toBe(PROJECT);
    expect(krones[0]?.tier).toBe('participant');
  });

  it('keeps a participant token ambiguous when two projects claim it', async () => {
    const { associateCommunication } = await import('../lib/communications/association');
    const res = associateCommunication({
      subject: 'Krones - hurðir',
      body: 'Krones þarf að skoða hurðirnar.',
      senderEmail: 'someone@example.is',
      senderName: 'Someone',
      threadId: '',
      projects: [
        { id: PROJECT, name: PROJECT_NAME, participantTokens: ['krones'] },
        { id: OTHER, name: 'Menningarhúsið í Skagafirði', participantTokens: ['krones'] },
      ],
      knownContacts: new Map(),
      threadProjects: new Map(),
      entityProjects: [],
    });
    expect(res.state).toBe('ambiguous');
  });

  it('recognises the SENDER as a project participant when the body only says "JTVerk"', async () => {
    const { matchAllTextToProjects } = await import('../lib/projectTextMatch');
    const matches = matchAllTextToProjects(
      'RE: Prework - Niðurrif',
      'Bestu kveðjur, Jonas Pall Vidarsson — verkefni hjá fyrirtækinu okkar.',
      'jonaspall@jtv.is',
      'Jonas Pall Vidarsson',
      [{ id: PROJECT, name: PROJECT_NAME, participantTokens: ['jtv'] }],
    );
    expect(matches[0]?.projectId).toBe(PROJECT);
    expect(matches[0]?.tier).toBe('participant');
    expect(matches[0]?.matchedOn).toMatch(/sender is a project participant/i);
  });

  it('never derives a participant token from a person’s name', async () => {
    const { loadProjectParticipantTokens } = await import('../lib/communications/participants');
    contactRows = [
      {
        name: 'Gunnar Örn Einarsson',
        company: 'Arkís',
        email: 'goe@verkis.is',
        projects: JSON.stringify([PROJECT]),
      },
      {
        name: 'Stál ehf',
        company: 'Stál ehf',
        email: 'pr.stal@simnet.is',
        projects: JSON.stringify([PROJECT]),
      },
    ];
    const tokens = await loadProjectParticipantTokens([{ id: PROJECT, name: PROJECT_NAME }]);
    const owned = tokens.get(PROJECT) ?? [];
    expect(owned).toContain('arkís');
    // The live 3.79.51 defect: "Gunnar" from a Menningarhús contact made G9 mail
    // ambiguous. Person names and generic material words must never be tokens.
    expect(owned).not.toContain('gunnar');
    expect(owned).not.toContain('stál');
    expect(owned).not.toContain('stal');
  });
});

describe('fetch_inbox is project-scoped when the turn is', () => {
  it('returns only this project mail, records only it, and associates a strong match', async () => {
    const res = await run('fetch_inbox', { projectId: PROJECT, hoursBack: 504, maxItems: 60 });

    expect(res.content).toContain('[id:comm_E-G9-1]');
    expect(res.content).toContain('G9 - Stál í millivegg');
    expect(res.content).not.toContain('Procore account');
    expect(res.content).toContain('1 other message(s)');
    expect(res.metadata?.projectId).toBe(PROJECT);
    expect(res.metadata?.omitted).toBe(1);

    // Only the relevant message was ingested.
    expect(upserts.map((u) => u.externalId)).toEqual(['E-G9-1']);
    // The strong match was filed on the project with its evidence.
    const update = updates.find((u) => u?.data?.projectId === PROJECT);
    expect(update?.data?.associationState).toBe('trusted');
    expect(String(update?.data?.associationEvidence ?? '')).toContain('project code');
  });
});

describe('a project-only search walks the mailbox', () => {
  it('uses the project code/number as the provider criterion and filters unrelated mail', async () => {
    const res = await run(
      'search_communications',
      { projectId: PROJECT, sinceDate: '2026-10-22', limit: 20 },
      { ...ctx, mutationPolicy: { projectWritesAllowed: false } },
    );

    expect(providerCalls.length).toBeGreaterThan(0);
    const criteria = providerCalls.map((c) => `${c.searchText ?? ''}|${c.subjectText ?? ''}`).join(' ');
    expect(criteria).toMatch(/G9|98007013|Ölgerðin/);
    expect(res.content).toContain('G9 - Stál í millivegg');
    expect(res.content).not.toContain('Procore');
    // A read-only turn may LOOK, but creates no durable row.
    expect(upserts).toHaveLength(0);
  });
});

describe('list_communications discovers existing unassigned evidence', () => {
  it('shows an unresolved G9 message as a possible match, never as assigned', async () => {
    const res = await run('list_communications', { projectId: PROJECT, limit: 20 });

    expect(res.content).toContain('comm_unresolved_g9');
    expect(res.content).toContain('association pending');
    expect(res.content).not.toContain('comm_unresolved_other');
  });
});

describe('distinct proposed creations do not supersede each other', () => {
  const creation = (title: string, communicationId = 'comm-a') => ({
    actionType: 'create_task' as const,
    projectId: PROJECT,
    communicationId,
    toolName: 'create_task',
    args: { title },
    targetType: '' as const,
    targetId: '',
    field: 'title' as const,
    valueKey: title.toLowerCase(),
    evidence: `Búa þarf til ${title}.`,
    reason: `The mail asks for ${title}.`,
  });

  it('keeps two different create_task titles pending at once', async () => {
    const { raiseCommunicationProposal } = await import('../lib/communications/proposals');
    const a = await raiseCommunicationProposal(creation('Panta rör'));
    const b = await raiseCommunicationProposal(creation('Senda Ronning fyrirspurn'));
    expect(a.created).toBe(true);
    expect(b.created).toBe(true);
    expect(b.superseded).toBe(0);
    expect(proposalRows.filter((p) => p.status === 'pending')).toHaveLength(2);
  });

  it('dedupes the SAME title instead of raising a second proposal', async () => {
    const { raiseCommunicationProposal } = await import('../lib/communications/proposals');
    const first = await raiseCommunicationProposal(creation('Panta rör'));
    const second = await raiseCommunicationProposal(creation('Panta rör', 'comm-b'));
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.proposalId).toBe(first.proposalId);
    expect(proposalRows).toHaveLength(1);
  });

  it('still supersedes a newer VALUE for the same row and field', async () => {
    const { raiseCommunicationProposal } = await import('../lib/communications/proposals');
    const update = (due: string, communicationId: string) => ({
      actionType: 'move_task' as const,
      projectId: PROJECT,
      communicationId,
      toolName: 'update_task',
      args: { id: 'task-1', dueDate: due },
      targetType: 'task' as const,
      targetId: 'task-1',
      field: 'dueDate' as const,
      valueKey: due,
      evidence: `Ný dagsetning ${due}.`,
      reason: 'The mail moves the date.',
    });
    await raiseCommunicationProposal(update('2026-11-20', 'comm-a'));
    const newer = await raiseCommunicationProposal(update('2026-11-27', 'comm-b'));
    expect(newer.created).toBe(true);
    expect(newer.superseded).toBe(1);
    expect(proposalRows.filter((p) => p.status === 'pending')).toHaveLength(1);
    expect(proposalRows.find((p) => p.status === 'expired')?.dedupeKey).toContain('2026-11-20');
  });
});

describe('a mailbox review is a proposal-only turn', () => {
  const liveRequest =
    'Ok nú vil ég að þú skoðir emailin mín 3 vikur aftur í tímann og takir saman allar upplýsingar sem koma þar fram sem varða G9 verkefnið. Uppfærir svo verkefnið með öllum nýjum upplýsingum sem koma fram í póstinum.';

  it('classifies the live review request without making it a no-write turn', async () => {
    const { classifyTurn } = await import('../lib/atlasRuntime/intent');
    const intent = classifyTurn(liveRequest);
    expect(intent.mailboxReview).toBe(true);
    // The user DID ask for the project to be updated; the claim check must still
    // be able to catch a fabricated "I updated it".
    expect(intent.noWrite).toBe(false);
  });

  it('does not treat a single email operation as a mailbox review', async () => {
    const { classifyTurn } = await import('../lib/atlasRuntime/intent');
    expect(classifyTurn('Búðu til verkþátt úr þessum póstinum.').mailboxReview).toBeFalsy();
    expect(classifyTurn('Skráðu þetta sem áhættu úr þessum email.').mailboxReview).toBeFalsy();
  });

  it('withholds every canonical write but keeps the review tools', async () => {
    const { classifyTurn } = await import('../lib/atlasRuntime/intent');
    const { selectTools } = await import('../lib/atlasRuntime/toolSelection');
    const available = [
      { type: 'function', function: { name: 'review_communications', description: '', parameters: {} } },
      { type: 'function', function: { name: 'fetch_inbox', description: '', parameters: {} } },
      { type: 'function', function: { name: 'create_task', description: '', parameters: {} } },
      { type: 'function', function: { name: 'update_task', description: '', parameters: {} } },
      { type: 'function', function: { name: 'create_rfi', description: '', parameters: {} } },
    ] as any;
    const selection = selectTools({
      target: 'cloud',
      intent: classifyTurn(liveRequest),
      available,
      mutationPolicy: { projectWritesAllowed: true, writesAllowed: true },
    } as any);
    const names = selection.tools.map((t: any) => t.function.name);
    expect(names).toContain('review_communications');
    expect(names).toContain('fetch_inbox');
    expect(names).not.toContain('create_task');
    expect(names).not.toContain('update_task');
    expect(names).not.toContain('create_rfi');
  });

  it('refuses canonical writes at the envelope even if a grant existed', async () => {
    const { classifyTurn } = await import('../lib/atlasRuntime/intent');
    const { deriveWriteEnvelope } = await import('../lib/atlasRuntime/writeEnvelope');
    const envelope = deriveWriteEnvelope(liveRequest, classifyTurn(liveRequest));
    expect(envelope.noWrite).toBe(true);
  });
});
