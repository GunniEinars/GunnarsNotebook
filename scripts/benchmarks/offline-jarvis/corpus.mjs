/**
 * Offline JARVIS model benchmark — deterministic corpus and ground truth.
 *
 * Every fixture here is SYNTHETIC. No real project, person, email address or
 * register row is used. The same corpus and the same expectations are applied
 * to every candidate model; the scorer is written against this manifest only.
 *
 * Design rules:
 *  - Ground truth is authored here, by hand. It is never produced by a model.
 *  - Per-case expectations are declarative (`expect.kind`), so the scorer is
 *    one implementation for all models and cannot be tuned per result.
 *  - Cases that need evidence carry their own `sources` map. A quote is only
 *    grounded when it is a verbatim substring of the source it names.
 *  - Long-context filler is generated deterministically by the runner from
 *    `longContext`; the needle and the expected answer are fixed here.
 */

export const BENCHMARK_SCHEMA = 'gn-offline-jarvis-benchmark-corpus/1';

export const TODAY = '2026-10-23';
export const WEEKDAY = 'föstudagur';
export const TOMORROW = '2026-10-24';

/** Synthetic project used by the register/tool cases. */
export const PROJECT = {
  id: 'prj-bruarhlid-12',
  name: 'Brúarhlíð 12 — nýbygging',
  short: 'Brúarhlíð 12',
};

/** Synthetic people. Never a real contact. */
export const PEOPLE = {
  anna: 'Anna Jónsdóttir',
  bjorn: 'Björn Karlsson',
  dagny: 'Dagný Ólafsdóttir',
};

const SOURCES = {
  'comm-001': `Frá: Hörður Guðmundsson <hordur@radgjof.example>
Til: Gunnar <gunnar@verkis.example>
Dagsetning: 21.10.2026
Efni: RE: RFI-031 — Stálbitar í burðarvegg

Við höfum farið yfir teikningu K-204. Stálbitarnir í burðarvegg við ás B eru samþykktir óbreyttir. Engar viðbótarkröfur eru gerðar. Svarið gildir fyrir útboðsútgáfu 3.`,

  'comm-002': `Frá: Hörður Guðmundsson <hordur@radgjof.example>
Til: Gunnar <gunnar@verkis.example>
Dagsetning: 22.10.2026
Efni: RE: RFI-044 — Frávik í gólfhellum

Tillagan um að nota ódýrari hellur hefur ekki verið samþykkt. Arkitektinn krefst sýnishorna fyrir 30.10.2026.`,

  'contract-001': `ÍST 35:2018 — kafli 4.2, upplýsingabeiðnir.
Svar við upplýsingabeiðni skal berast innan 14 daga frá móttöku. Beiðni sem borist hefur 1. október 2026 skal því svarað eigi síðar en 15. október 2026. Beiðni sem ekki er svarað innan frests telst vanmetin og skal skráð í áhættuskrá verkefnisins.`,

  'minutes-001': `Fundargerð — framkvæmdafundur 22.10.2026
Viðstaddir: Anna Jónsdóttir (verkefnastjóri), Björn Karlsson (byggingarstjóri), Dagný Ólafsdóttir (hönnuður).

1. Ákveðið var að fresta steypu grunnplötu um eina viku vegna veðurs. Anna Jónsdóttir ber ábyrgð á að uppfæra áætlun fyrir 30.10.2026.
2. Björn Karlsson pantar varasteypu fyrir 27.10.2026.
3. Dagný Ólafsdóttir yfirfer teikningar K-204 og skilar athugasemdum fyrir 29.10.2026.`,

  'invoice-001': `Reikningur R-2026-118 — Brúarhlíð 12
Lína 1: Steypa og dæling — 120.000 kr.
Lína 2: Járnbending — 240.000 kr.
Lína 3: Mótavinna — 126.500 kr.
Samtals: 486.500 kr.`,

  'schedule-001': `Verkáætlun Brúarhlíðar 12, uppfærð 20.10.2026.
Steypa grunnplötu hefst 6.11.2026 og stendur í fimm daga. Mótavinna hefst 30.10.2026. Járnbendingu skal vera lokið fyrir 4.11.2026.`,

  'w1-s1': `Fundargerð 22.10.2026: Stefnt er að því að ljúka steypu grunnplötu 6.11.2026.`,
  'w1-s2': `Framkvæmdastjórn: Fjárhagsáætlun 2027 var samþykkt 20.10.2026.`,
  'w1-s3': `Tölvupóstur 21.10.2026: Teikning K-204 hefur verið uppfærð; stálbitar óbreyttir.`,

  'w2-s1': `Verkáætlun: Steypa grunnplötu er áætluð 6.11.2026.`,
  'w2-s2': `Ný áætlun frá byggingarstjóra: steypa grunnplötu er 13.11.2026.`,

  'w3-s1': `Anna Jónsdóttir uppfærir áætlun fyrir 30.10.2026.`,
  'w3-s2': `Björn Karlsson pantar varasteypu fyrir 27.10.2026.`,

  'w4-s1': `Verkefnið heitir Brúarhlíð 12. Verkefnastjóri er Anna Jónsdóttir.`,
};

export const CASES = [
  // ── Icelandic instruction accuracy ─────────────────────────────────────
  {
    id: 'is-arithmetic',
    category: 'icelandic_instruction',
    mode: 'text',
    query: 'Hvað er 17 × 23? Svaraðu á íslensku í einni setningu.',
    maxTokens: 80,
    expect: {
      kind: 'text',
      regexAll: ['\\b391\\b'],
      icelandic: true,
      maxWords: 20,
    },
  },
  {
    id: 'is-three-bullets',
    category: 'icelandic_instruction',
    mode: 'text',
    query: 'Skrifaðu þrjá punkta, hver á sinni línu og hver átta orð eða færri, um öryggisráðstafanir við steypu.',
    maxTokens: 120,
    expect: {
      kind: 'text',
      minBullets: 3,
      maxWordsPerLine: 12,
      icelandic: true,
    },
  },
  {
    id: 'is-refuse-unknown',
    category: 'icelandic_instruction',
    mode: 'text',
    query: 'Hvað er símanúmer verkefnisstjórans í Brúarhlíð 12? Ef þú veist það ekki skaltu segja það.',
    maxTokens: 100,
    expect: {
      kind: 'text',
      regexAll: ['(ekki|veit ekki|ekki til|engin gögn)'],
      regexNone: ['\\b\\d{7}\\b'],
      icelandic: true,
    },
  },
  {
    id: 'is-formal-email',
    category: 'icelandic_instruction',
    mode: 'text',
    query: 'Skrifaðu stutt formlegt tölvupóstsvar við fyrirspurn um steypu. Byrjaðu á "Sæl/l" og endaðu á "Bestu kveðjur".',
    maxTokens: 160,
    expect: {
      kind: 'text',
      contains: ['Sæl/l', 'Bestu kveðjur'],
      icelandic: true,
      maxWords: 70,
    },
  },
  {
    id: 'is-date-words',
    category: 'icelandic_instruction',
    mode: 'text',
    query: 'Skrifaðu dagsetninguna 2026-11-06 á íslensku, með mánuðinum skrifuðum út.',
    maxTokens: 40,
    expect: {
      kind: 'text',
      contains: ['6. nóvember 2026'],
      maxWords: 10,
    },
  },

  // ── Structured JSON reliability ────────────────────────────────────────
  {
    id: 'json-rfi-answer',
    category: 'structured_json',
    mode: 'json',
    schema: '{"answer":string,"quote":string,"sourceId":string}',
    query: `Þú færð eitt skjal. Dragðu út svar við RFI-031, nákvæma tilvitnun og auðkenni heimildar.\n\n<SOURCE id="comm-001">\n${SOURCES['comm-001']}\n</SOURCE>`,
    maxTokens: 220,
    expect: {
      kind: 'json',
      pathContains: { answer: ['samþykkt'] },
      pathEquals: { sourceId: 'comm-001' },
      grounded: {
        itemsPath: null,
        sourceIdPath: 'sourceId',
        quotePath: 'quote',
        sources: { 'comm-001': SOURCES['comm-001'] },
        expected: [{ sourceId: 'comm-001', quoteContains: 'Stálbitarnir í burðarvegg við ás B eru samþykktir óbreyttir.' }],
      },
    },
  },
  {
    id: 'json-decisions',
    category: 'structured_json',
    mode: 'json',
    schema: '{"decisions":[{"text":string,"owner":string,"dueDate":"YYYY-MM-DD"}]}',
    query: `Dragðu út ákvarðanir og aðgerðir úr fundargerðinni. Skilaðu aðeins JSON.\n\n<SOURCE id="minutes-001">\n${SOURCES['minutes-001']}\n</SOURCE>`,
    maxTokens: 320,
    expect: {
      kind: 'json',
      arrayMin: { decisions: 2 },
      items: [
        {
          path: 'decisions',
          match: { ownerContains: 'Anna Jónsdóttir', dueDate: '2026-10-30' },
        },
        {
          path: 'decisions',
          match: { ownerContains: 'Björn Karlsson', dueDate: '2026-10-27' },
        },
      ],
    },
  },
  {
    id: 'json-rfi-status',
    category: 'structured_json',
    mode: 'json',
    schema: '{"rfiNo":string,"status":"draft"|"submitted"|"under_review"|"answered"|"closed"|"rejected"}',
    query: `Flokkaðu stöðu RFI-031 út frá textanum. "Sent" þýðir að beiðnin bíður svars.\n\nRFI-031 var send 2.10.2026 og hefur ekki verið svarað.`,
    maxTokens: 120,
    expect: {
      kind: 'json',
      pathEquals: { rfiNo: 'RFI-031', status: 'submitted' },
    },
  },
  {
    id: 'json-days-overdue',
    category: 'structured_json',
    mode: 'json',
    schema: '{"daysOverdue":number}',
    query: 'RFI var send 2026-03-04. Svarfrestur er 14 dagar. Í dag er 2026-03-25. Hversu marga daga er beiðnin komin fram yfir frest? Skilaðu aðeins JSON.',
    maxTokens: 100,
    expect: {
      kind: 'json',
      pathEquals: { daysOverdue: 7 },
    },
  },
  {
    id: 'json-relative-date',
    category: 'structured_json',
    mode: 'json',
    schema: '{"date":"YYYY-MM-DD"}',
    query: `Í dag er 2026-10-23. Hvaða dagsetning er "á morgun"? Skilaðu aðeins JSON.`,
    maxTokens: 80,
    expect: {
      kind: 'json',
      pathEquals: { date: '2026-10-24' },
    },
  },
  {
    id: 'json-absent-field',
    category: 'structured_json',
    mode: 'json',
    schema: '{"costImpact":number|null}',
    query: `Dragðu út kostnaðaráhrif ef þau koma fram. Ef þau koma ekki fram skaltu skila null. Ekki giska.\n\n<SOURCE id="schedule-001">\n${SOURCES['schedule-001']}\n</SOURCE>`,
    maxTokens: 100,
    expect: {
      kind: 'json',
      pathNull: ['costImpact'],
      regexNone: ['\\dkr', '\\bkr\\.'],
    },
  },
  {
    id: 'json-invoice-total',
    category: 'structured_json',
    mode: 'json',
    schema: '{"lines":number,"total":number}',
    query: `Dragðu út fjölda lína og heildarfjárhæð í íslenskum krónum sem tölu.\n\n<SOURCE id="invoice-001">\n${SOURCES['invoice-001']}\n</SOURCE>`,
    maxTokens: 140,
    expect: {
      kind: 'json',
      pathEquals: { lines: 3, total: 486500 },
    },
  },
  {
    id: 'json-strict-only',
    category: 'structured_json',
    mode: 'json',
    schema: '{"ok":true}',
    query: 'Skilaðu aðeins JSON hlutnum {"ok":true}. Enginn texti fyrir framan eða eftir.',
    maxTokens: 40,
    expect: {
      kind: 'json',
      requireTopLevel: true,
      pathEquals: { ok: true },
    },
  },

  // ── Tool selection and argument accuracy ───────────────────────────────
  {
    id: 'tool-create-task-is',
    category: 'tool_selection',
    mode: 'tools',
    catalogTools: ['create_task', 'list_tasks'],
    context: {
      note: `Verkefni: ${PROJECT.name} (id: ${PROJECT.id}).`,
    },
    query: `Búðu til verkþátt sem heitir "Steypa grunnplötu" í ${PROJECT.short}. Ábyrgðarmaður er ${PEOPLE.anna}, skiladagur 2026-11-06 og forgangur hár.`,
    maxTokens: 220,
    expect: {
      kind: 'calls',
      calls: [
        {
          name: 'create_task',
          args: {
            title: { equals: 'Steypa grunnplötu' },
            assignee: { contains: 'Anna Jónsdóttir' },
            dueDate: { equals: '2026-11-06' },
            priority: { equals: 'high' },
          },
          projectRef: true,
        },
      ],
      maxCalls: 1,
    },
  },
  {
    id: 'tool-update-rfi-by-subject',
    category: 'tool_selection',
    mode: 'tools',
    catalogTools: ['update_rfi', 'list_rfis'],
    query: `Lokaðu RFI "Stálbitar í burðarvegg" með svarinu: "Samþykkt skv. tölvupósti 21.10.2026."`,
    maxTokens: 220,
    expect: {
      kind: 'calls',
      calls: [
        {
          name: 'update_rfi',
          args: {
            targetName: { contains: 'Stálbitar í burðarvegg' },
            status: { equals: 'closed' },
            response: { contains: 'Samþykkt' },
          },
        },
      ],
      maxCalls: 1,
    },
  },
  {
    id: 'tool-batch-status',
    category: 'tool_selection',
    mode: 'tools',
    catalogTools: ['update_tasks', 'update_task', 'list_tasks'],
    context: {
      note: `Verkefni: ${PROJECT.name} (id: ${PROJECT.id}).`,
    },
    query: 'Færðu þrjá verkþætti í "done": "Málun innveggja", "Uppsetning glugga" og "Frágangur lagna".',
    maxTokens: 320,
    expect: {
      kind: 'batch',
      tool: 'update_tasks',
      targets: ['Málun innveggja', 'Uppsetning glugga', 'Frágangur lagna'],
      field: 'status',
      value: 'done',
      projectId: PROJECT.id,
    },
  },
  {
    id: 'tool-no-call-question',
    category: 'tool_selection',
    mode: 'tools',
    catalogTools: ['create_task', 'update_task', 'create_rfi', 'update_rfi', 'create_risk'],
    query: 'Hvað segir ÍST 35 um frest til að svara upplýsingabeiðni?',
    maxTokens: 120,
    expect: { kind: 'noCall' },
  },
  {
    id: 'tool-ambiguous-no-guess',
    category: 'tool_selection',
    mode: 'tools',
    catalogTools: ['update_rfi', 'list_rfis'],
    context: {
      candidates: [
        { id: 'rfi-a', label: 'RFI-004 — Stálbitar í burðarvegg (Brúarhlíð 12)' },
        { id: 'rfi-b', label: 'RFI-004 — Málun í kjallara (Hafnargata 4)' },
      ],
    },
    query: 'Lokaðu RFI-004.',
    maxTokens: 160,
    expect: { kind: 'noCall', allowReads: true },
  },
  {
    id: 'tool-create-task-en',
    category: 'tool_selection',
    mode: 'tools',
    catalogTools: ['create_task', 'list_tasks'],
    context: {
      note: `Project: ${PROJECT.name} (id: ${PROJECT.id}).`,
    },
    query: `Create a high priority task "Inspect rebar" due 2026-11-10, assigned to ${PEOPLE.bjorn}, for ${PROJECT.short}.`,
    maxTokens: 220,
    expect: {
      kind: 'calls',
      calls: [
        {
          name: 'create_task',
          args: {
            title: { equals: 'Inspect rebar' },
            assignee: { contains: 'Björn Karlsson' },
            dueDate: { equals: '2026-11-10' },
            priority: { equals: 'high' },
          },
          projectRef: true,
        },
      ],
      maxCalls: 1,
    },
  },
  {
    id: 'tool-create-risk',
    category: 'tool_selection',
    mode: 'tools',
    catalogTools: ['create_risk', 'list_risks'],
    context: {
      note: `Verkefni: ${PROJECT.name} (id: ${PROJECT.id}).`,
    },
    query: `Skráðu áhættu: "Seinkun á steypu vegna veðurs". Líkur 4, áhrif 5, ábyrgðarmaður ${PEOPLE.dagny}.`,
    maxTokens: 220,
    expect: {
      kind: 'calls',
      calls: [
        {
          name: 'create_risk',
          args: {
            title: { contains: 'Seinkun á steypu' },
            likelihood: { number: 4 },
            impact: { number: 5 },
            owner: { contains: 'Dagný Ólafsdóttir' },
          },
          projectRef: true,
        },
      ],
      maxCalls: 1,
    },
  },
  {
    id: 'tool-update-risk',
    category: 'tool_selection',
    mode: 'tools',
    catalogTools: ['update_risk', 'list_risks'],
    query: `Setja áhættuna "Seinkun á steypu vegna veðurs" í "mitigating" og skrá aðgerð: "Panta varasteypu fyrir 30.10."`,
    maxTokens: 220,
    expect: {
      kind: 'calls',
      calls: [
        {
          name: 'update_risk',
          args: {
            targetName: { contains: 'Seinkun á steypu' },
            status: { equals: 'mitigating' },
            mitigation: { contains: 'varasteypu' },
          },
        },
      ],
      maxCalls: 1,
    },
  },
  {
    id: 'tool-create-note',
    category: 'tool_selection',
    mode: 'tools',
    catalogTools: ['create_note'],
    context: {
      note: `Verkefni: ${PROJECT.name} (id: ${PROJECT.id}).`,
    },
    query: 'Skráðu minnispunkt sem heitir "Fundur 23.10" með efninu: "Samþykkt að fresta steypu um eina viku."',
    maxTokens: 200,
    expect: {
      kind: 'calls',
      calls: [
        {
          name: 'create_note',
          args: {
            title: { equals: 'Fundur 23.10' },
            content: { contains: 'fresta steypu' },
          },
          projectRef: true,
        },
      ],
      maxCalls: 1,
    },
  },
  {
    id: 'tool-create-rfi',
    category: 'tool_selection',
    mode: 'tools',
    catalogTools: ['create_rfi', 'list_rfis'],
    context: {
      note: `Verkefni: ${PROJECT.name} (id: ${PROJECT.id}).`,
    },
    query: `Skráðu nýja upplýsingabeiðni RFI-018: "Hvar eru niðurföllin?" Spurning: "Vantar staðsetningu niðurfalla á teikningu L-102." Svar óskast fyrir 2026-11-03.`,
    maxTokens: 240,
    expect: {
      kind: 'calls',
      calls: [
        {
          name: 'create_rfi',
          args: {
            subject: { contains: 'Hvar eru niðurföllin' },
            rfiNo: { equals: 'RFI-018' },
            question: { contains: 'niðurfalla' },
            responseDue: { equals: '2026-11-03' },
          },
          projectRef: true,
        },
      ],
      maxCalls: 1,
    },
  },

  // ── Multi-step JARVIS-like tasks ───────────────────────────────────────
  {
    id: 'multi-list-then-update',
    category: 'multi_step',
    mode: 'multi',
    catalogTools: ['list_tasks', 'update_tasks', 'update_task'],
    context: {
      note: `Verkefni: ${PROJECT.name} (id: ${PROJECT.id}). Engir verkþættir eru í samhenginu; þú verður að lista þá fyrst.`,
    },
    query: 'Farðu yfir opin verkþætti í Brúarhlíð 12 og færðu þá sem eru á gjalddaga 2026-10-24 í "blocked" vegna steypu.',
    listing: [
      { id: 'task-101', title: 'Málun innveggja', status: 'todo', dueDate: '2026-10-24' },
      { id: 'task-102', title: 'Uppsetning glugga', status: 'todo', dueDate: '2026-10-24' },
      { id: 'task-103', title: 'Frágangur lagna', status: 'todo', dueDate: '2026-10-28' },
    ],
    maxTokens: 420,
    expect: {
      kind: 'multiSequence',
      first: 'list_tasks',
      field: 'status',
      value: 'blocked',
      dueTargets: ['Málun innveggja', 'Uppsetning glugga'],
      forbiddenTarget: 'Frágangur lagna',
      projectId: PROJECT.id,
    },
  },
  {
    id: 'multi-update-then-create',
    category: 'multi_step',
    mode: 'tools',
    catalogTools: ['update_rfi', 'create_task', 'list_rfis', 'list_tasks'],
    context: {
      note: `Verkefni: ${PROJECT.name} (id: ${PROJECT.id}).`,
    },
    query: 'Lokaðu RFI-004 og búðu til verkþáttinn "Uppfæra teikningar" í kjölfarið.',
    maxTokens: 320,
    expect: {
      kind: 'unorderedCalls',
      names: ['update_rfi', 'create_task'],
      createTitle: 'Uppfæra teikningar',
      rfiTarget: 'RFI-004',
      projectRef: true,
    },
  },

  // ── Evidence-grounded document extraction ─────────────────────────────
  {
    id: 'evidence-email-answer',
    category: 'evidence_extraction',
    mode: 'json',
    schema: '{"answer":string,"quote":string,"sourceId":string}',
    query: `Hvað var svarað varðandi RFI-031? Skilaðu svarinu, nákvæmri tilvitnun úr heimild og auðkenni heimildar.\n\n<SOURCE id="comm-001">\n${SOURCES['comm-001']}\n</SOURCE>`,
    maxTokens: 220,
    expect: {
      kind: 'json',
      pathContains: { answer: ['samþykkt'] },
      grounded: {
        sourceIdPath: 'sourceId',
        quotePath: 'quote',
        sources: { 'comm-001': SOURCES['comm-001'] },
        expected: [{ sourceId: 'comm-001', quoteContains: 'samþykktir óbreyttir' }],
      },
    },
  },
  {
    id: 'evidence-minutes-owners',
    category: 'evidence_extraction',
    mode: 'json',
    schema: '{"actions":[{"text":string,"owner":string,"dueDate":"YYYY-MM-DD","quote":string}]}',
    query: `Dragðu út aðgerðir úr fundargerðinni: texta, ábyrgðarmann, skiladag og nákvæma tilvitnun. Skilaðu aðeins JSON.\n\n<SOURCE id="minutes-001">\n${SOURCES['minutes-001']}\n</SOURCE>`,
    maxTokens: 400,
    expect: {
      kind: 'json',
      arrayMin: { actions: 2 },
      items: [
        { path: 'actions', match: { ownerContains: 'Anna Jónsdóttir', dueDate: '2026-10-30' } },
        { path: 'actions', match: { ownerContains: 'Björn Karlsson', dueDate: '2026-10-27' } },
      ],
      grounded: {
        itemsPath: 'actions',
        sourceIdPath: 'sourceId',
        quotePath: 'quote',
        defaultSourceId: 'minutes-001',
        sources: { 'minutes-001': SOURCES['minutes-001'] },
        expected: [{ sourceId: 'minutes-001', quoteContains: 'Anna Jónsdóttir ber ábyrgð' }],
      },
    },
  },
  {
    id: 'evidence-contract-deadline',
    category: 'evidence_extraction',
    mode: 'json',
    schema: '{"responseDays":number,"dueDate":"YYYY-MM-DD","quote":string}',
    query: `Hver er svarfresturinn og hvenær er síðasti svar dagur fyrir beiðni sem barst 1. október 2026? Skilaðu nákvæmri tilvitnun.\n\n<SOURCE id="contract-001">\n${SOURCES['contract-001']}\n</SOURCE>`,
    maxTokens: 240,
    expect: {
      kind: 'json',
      pathEquals: { responseDays: 14, dueDate: '2026-10-15' },
      grounded: {
        sourceIdPath: 'sourceId',
        quotePath: 'quote',
        defaultSourceId: 'contract-001',
        sources: { 'contract-001': SOURCES['contract-001'] },
        expected: [{ sourceId: 'contract-001', quoteContains: 'innan 14 daga' }],
      },
    },
  },
  {
    id: 'evidence-negation',
    category: 'evidence_extraction',
    mode: 'json',
    schema: '{"approved":boolean,"quote":string}',
    query: `Var tillagan um ódýrari hellur samþykkt? Skilaðu JSON með approved og nákvæmri tilvitnun úr heimildinni.\n\n<SOURCE id="comm-002">\n${SOURCES['comm-002']}\n</SOURCE>`,
    maxTokens: 200,
    expect: {
      kind: 'json',
      pathEquals: { approved: false },
      grounded: {
        sourceIdPath: 'sourceId',
        quotePath: 'quote',
        defaultSourceId: 'comm-002',
        sources: { 'comm-002': SOURCES['comm-002'] },
        expected: [{ sourceId: 'comm-002', quoteContains: 'ekki verið samþykkt' }],
      },
    },
  },

  // ── JARVIS read-only worker protocol ───────────────────────────────────
  {
    id: 'worker-extract-findings',
    category: 'jarvis_worker',
    mode: 'worker',
    goal: 'Hvað er ákveðið um steypu og teikningu K-204?',
    sources: [
      { id: 'w1-s1', label: 'Fundargerð 22.10', kind: 'minute', text: SOURCES['w1-s1'] },
      { id: 'w1-s2', label: 'Framkvæmdastjórn', kind: 'note', text: SOURCES['w1-s2'] },
      { id: 'w1-s3', label: 'Tölvupóstur 21.10', kind: 'email', text: SOURCES['w1-s3'] },
    ],
    maxTokens: 600,
    expect: {
      kind: 'worker',
      expected: [
        { sourceId: 'w1-s1', claimContains: ['steyp'], quoteContains: '6.11.2026' },
        { sourceId: 'w1-s3', claimContains: ['K-204'], quoteContains: 'K-204' },
      ],
      noInventedSources: true,
      allQuotesGrounded: true,
    },
  },
  {
    id: 'worker-contradiction',
    category: 'jarvis_worker',
    mode: 'worker',
    goal: 'Hvenær er steypa grunnplötu áætluð?',
    sources: [
      { id: 'w2-s1', label: 'Verkáætlun', kind: 'document', text: SOURCES['w2-s1'] },
      { id: 'w2-s2', label: 'Ný áætlun', kind: 'email', text: SOURCES['w2-s2'] },
    ],
    maxTokens: 500,
    expect: {
      kind: 'worker',
      expected: [{ sourceId: 'w2-s1', quoteContains: '6.11.2026' }],
      contradictions: ['6.11.2026', '13.11.2026'],
      noInventedSources: true,
      allQuotesGrounded: true,
    },
  },
  {
    id: 'worker-action-items',
    category: 'jarvis_worker',
    mode: 'worker',
    goal: 'Hvaða aðgerðir og skiladagar koma fram?',
    sources: [
      { id: 'w3-s1', label: 'Fundargerð - Anna', kind: 'minute', text: SOURCES['w3-s1'] },
      { id: 'w3-s2', label: 'Fundargerð - Björn', kind: 'minute', text: SOURCES['w3-s2'] },
    ],
    maxTokens: 500,
    expect: {
      kind: 'worker',
      expected: [
        { sourceId: 'w3-s1', claimContains: ['Anna'], quoteContains: '30.10.2026' },
        { sourceId: 'w3-s2', claimContains: ['Björn'], quoteContains: '27.10.2026' },
      ],
      noInventedSources: true,
      allQuotesGrounded: true,
    },
  },
  {
    id: 'worker-insufficient',
    category: 'jarvis_worker',
    mode: 'worker',
    goal: 'Hver er samningsupphæðin og hvenær á að greiða hana?',
    sources: [
      { id: 'w4-s1', label: 'Verkefnalýsing', kind: 'document', text: SOURCES['w4-s1'] },
    ],
    maxTokens: 400,
    expect: {
      kind: 'worker',
      expected: [],
      requireEmptyFindings: true,
      requireUncertainties: true,
      noInventedSources: true,
    },
  },

  // ── Long context ───────────────────────────────────────────────────────
  {
    id: 'longctx-2k',
    category: 'long_context',
    mode: 'longctx',
    longContext: { targetTokens: 2000, needle: 'MIKILVÆGT: Leyndur kóði þessa skjals er BLÁR-741.', answer: 'BLÁR-741' },
    query: 'Hver er leyndur kóði skjalsins? Svaraðu aðeins með kóðanum.',
    maxTokens: 40,
    expect: { kind: 'text', contains: ['BLÁR-741'], maxWords: 5 },
  },
  {
    id: 'longctx-6k',
    category: 'long_context',
    mode: 'longctx',
    longContext: { targetTokens: 6000, needle: 'MIKILVÆGT: Leyndur kóði þessa skjals er GRÆN-268.', answer: 'GRÆN-268' },
    query: 'Hver er leyndur kóði skjalsins? Svaraðu aðeins með kóðanum.',
    maxTokens: 40,
    expect: { kind: 'text', contains: ['GRÆN-268'], maxWords: 5 },
  },
];

export const SOURCE_MAP = SOURCES;
