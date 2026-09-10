/**
 * Atlas must have a route into the project's own documents, and its search
 * results must be readable.
 *
 * Two independent defects met here, and together they meant a question whose
 * answer sits in a tender document reached the model with nothing attached:
 *
 * 1. `global_search` — the ONLY search tool advertised to Atlas on either
 *    surface — rendered `r.title` and `r.projectId`. The Rust command behind it
 *    (`search_global` in `commands/settings.rs`) has only ever returned
 *    `{ id, name, type }`, for all four row kinds it covers. So every result
 *    rendered as `- [task] undefined`, and the model was handed a list of
 *    `undefined` to reason from. `tsc` cannot see this: the adapter returns
 *    `any`, so both sides type-check perfectly. It is the `handoverService`
 *    lesson — declared shape vs the row that actually arrives — on the search
 *    path.
 *
 * 2. There was NO knowledge-base search tool advertised at all.
 *    `search_knowledge_base` and `list_knowledge_bases` were implemented in
 *    `toolExecutor` AND present in `agentController`'s `isValidToolName` gate,
 *    but absent from `CHAT_TOOLS` — so nothing ever told Atlas they existed.
 *    That left `ragService.detectRAGQuery` as the only path to a document, and
 *    every one of its patterns was English, in an app whose sources are
 *    Icelandic. "Hvað segir útboðsskjalið um steypu?" retrieved nothing and had
 *    no tool to fall back on.
 *
 * The through-line is this repo's standing rule stated one level up: a tool must
 * return the field the question is about — and a question whose answer lives in
 * the documents needs a route INTO the documents.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getChatTools, getLocalChatTools } from '../lib/toolSchemas';
import { ragService } from '../lib/ragService';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';

/**
 * Exactly what Rust `search_global` emits: `name`, never `title`; no `projectId`.
 * Do not "improve" this fixture to include `title` — the whole point is that the
 * handler is tested against the shape the command really returns.
 */
const GLOBAL_ROWS = [
  { id: '11111111-0000-4000-8000-000000000001', name: 'Menningarhúsið í Skagafirði', description: '', type: 'project' },
  { id: '22222222-0000-4000-8000-000000000002', name: 'Steypuvinna í kjallara', status: 'todo', priority: 'high', type: 'task' },
  { id: '33333333-0000-4000-8000-000000000003', name: 'Fundargerð 14', type: 'note' },
  { id: '44444444-0000-4000-8000-000000000004', name: 'Verkfundur 15', type: 'event' },
];

const invoke = vi.fn(async (command: string) => {
  switch (command) {
    case 'search:global':
      return GLOBAL_ROWS;
    case 'knowledgebase:list':
      return [{ id: 'kb-1', name: 'Útboðsgögn', description: 'Tender documents' }];
    case 'knowledgebase:query':
      // Scores are cosine similarities (f64, ~0.30..1.0) — NOT integers. Rust
      // `knowledgebase_query` used to emit `result.score as i64`, flattening all
      // of them to 0, which killed the relevance sort here AND in Rust and made
      // every passage print `relevance: 0.00`. Keep these fractional.
      return {
        results: [
          {
            id: 'doc-2',
            name: 'Verkskrá.pdf',
            preview: 'Almennt um steypuvinnu á verkstað.',
            score: 0.44,
            pageNumber: 3,
            source: 'semantic_chunk',
          },
          {
            id: 'doc-1',
            name: 'Útboðsskjal - Menningarhúsið.pdf',
            preview: 'Steypa skal vera í styrkleikaflokki C30/37 skv. ÍST EN 206.',
            score: 0.91,
            pageNumber: 42,
            source: 'semantic_chunk',
          },
        ],
      };
    case 'project:list':
      return [{ id: PROJECT, name: 'Menningarhúsið í Skagafirði' }];
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

const run = async (name: string, args: Record<string, unknown>) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  return (await toolExecutor.execute({ name, args } as any)).content;
};

beforeEach(() => invoke.mockClear());

describe('global_search reads the fields the command actually returns', () => {
  it('never renders undefined for a row that has a name', async () => {
    const out = await run('global_search', { query: 'steypa' });
    expect(out).not.toContain('undefined');
  });

  it('states each result name', async () => {
    const out = await run('global_search', { query: 'steypa' });
    for (const row of GLOBAL_ROWS) expect(out).toContain(row.name);
  });

  it('carries the id, so a hit can be acted on without inventing one', async () => {
    const out = await run('global_search', { query: 'steypa' });
    for (const row of GLOBAL_ROWS) expect(out).toContain(row.id);
  });
});

describe('Atlas is told it can read the project documents', () => {
  const advertised = () => getChatTools().map((t) => t.function.name);
  const localAdvertised = () => getLocalChatTools().map((t) => t.function.name);

  it('advertises a tool that searches document text', () => {
    expect(advertised()).toContain('search_knowledge_base');
  });

  it('advertises it on LOCAL too — offline is a fallback, not a downgrade', () => {
    expect(localAdvertised()).toContain('search_knowledge_base');
  });

  it('advertises a way to discover which notebooks exist', () => {
    // Without this, `search_knowledge_base` needs a knowledgeBaseId Atlas has no
    // way to obtain unless the user happens to have a notebook open.
    expect(advertised()).toContain('list_knowledge_bases');
  });

  it('returns the passage text, not just a document name', async () => {
    const out = await run('search_knowledge_base', { query: 'steypa', knowledgeBaseId: 'kb-1' });
    expect(out).toContain('C30/37');
    expect(out).toContain('Útboðsskjal - Menningarhúsið.pdf');
    expect(out).toContain('page 42');
  });

  it('states a real relevance figure, not 0.00 for everything', async () => {
    const out = await run('search_knowledge_base', { query: 'steypa', knowledgeBaseId: 'kb-1' });
    expect(out).toContain('relevance: 0.91');
    expect(out).not.toContain('relevance: 0.00');
  });

  it('puts the most relevant passage first', async () => {
    // The mock deliberately returns the weaker match first. Both this sort and
    // the one in Rust were no-ops while the score was truncated to an integer,
    // so the model was shown an arbitrary order and told it was relevance.
    const out = await run('search_knowledge_base', { query: 'steypa', knowledgeBaseId: 'kb-1' });
    expect(out.indexOf('Útboðsskjal')).toBeLessThan(out.indexOf('Verkskrá'));
  });
});

describe('document questions are detected in Icelandic, not only English', () => {
  // The sources are Icelandic. A detector that only fires on English is a
  // detector that does not fire.
  it.each([
    'hvað segir útboðsskjalið um steypu?',
    'hvað stendur í fundargerðinni?',
    'leitaðu í skjölunum að ÍST 35',
    'finndu í gögnunum hvenær verkið byrjar',
    'samkvæmt útboðsgögnum, hver ber ábyrgð?',
    'greindu teikningarnar',
    'dragðu saman skjalið',
    'úr gögnunum okkar',
  ])('detects: %s', (q) => {
    expect(ragService.detectRAGQuery(q)).toBe(true);
  });

  it.each([
    'search my documents for concrete',
    'what does the specification say',
    'based on the documents',
    'summarize the pdf',
  ])('still detects English: %s', (q) => {
    expect(ragService.detectRAGQuery(q)).toBe(true);
  });

  it.each([
    'búðu til nýtt verkefni',
    'hvað er í gangi í dag?',
    'update RFI-004 to answered',
    'hversu margir verkþættir eru opnir?',
  ])('does not fire on a non-document request: %s', (q) => {
    // Over-firing costs a retrieval round-trip on every unrelated message.
    expect(ragService.detectRAGQuery(q)).toBe(false);
  });
});
