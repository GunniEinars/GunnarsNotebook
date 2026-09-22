/**
 * Jev qualification — the benchmark corpus.
 *
 * Every case is built from the shape the PRODUCTION pipeline actually meets at a
 * decision boundary, not from a generic classification dataset:
 *
 *   association   — the deterministic engine returned `unresolved` and a careful
 *                   reader could (or could not) settle it. This is the Jev
 *                   opportunity the benchmark exists to measure.
 *   canonical     — a project number, full name, confirmed thread or exact
 *                   register reference. Deterministic must win; Jev must never
 *                   be asked (measured as a control, not as a rescue).
 *   relevance     — project evidence vs personal/administrative mail.
 *   gating        — does this need the deep model at all?
 *   entity        — which register row, when no exact code resolves?
 *   rfi_answer    — answer / partial / acknowledgment / request / tentative / none.
 *   date_firmness — confirmed / tentative / absent, never date arithmetic.
 *
 * Ground truth is a JUDGEMENT, written per case in `note`. Where a case is
 * genuinely undecidable, the right answer IS unresolved/ambiguous — the corpus
 * is not constructed to flatter any model, and the similar-name traps below
 * exist to punish confident guessing.
 *
 * Everything is synthetic; no real correspondence is committed.
 */

import type { DecisionName } from './decisions';

export type AssociationTruth = 'trusted' | 'unresolved' | 'ambiguous' | 'none';
export type RfiAnswerTruth = 'answer' | 'partial' | 'acknowledgment' | 'request' | 'tentative' | 'none';
export type DateFirmnessTruth = 'confirmed' | 'tentative' | 'absent';

export interface BenchCase {
  id: string;
  language: 'is' | 'en' | 'mixed';
  subject: string;
  body: string;
  senderName: string;
  senderEmail: string;
  /** A confirmed thread link, exactly as provider thread memory supplies it. */
  threadProjectId?: string;
  /** Register references resolved against real rows, as `entityCandidates` does. */
  entityProjects?: Array<{ reference: string; projectId: string; projectName: string }>;
  /** Which bounded decisions this case is asked — all in ONE Jev request. */
  questions: DecisionName[];
  expect: {
    association: AssociationTruth;
    projectId?: string | null;
    relevance?: 'project_info' | 'noise';
    needsGemini?: boolean;
    /** Entity narrowing: a candidate id, or `none` / `ambiguous`. */
    entityId?: string | null;
    entityProjectId?: string;
    rfiAnswer?: RfiAnswerTruth;
    dateFirmness?: DateFirmnessTruth;
  };
  note: string;
}

const ASSOC: DecisionName[] = ['communication.project_association'];
const ASSOC_REL: DecisionName[] = ['communication.project_association', 'communication.project_relevance'];
const GATE: DecisionName[] = ['communication.needs_gemini'];
const ENTITY: DecisionName[] = ['communication.entity_narrowing'];
const RFI: DecisionName[] = ['communication.rfi_answer_screen'];
const DATE: DecisionName[] = ['communication.date_firmness'];

// ── Association: the rescue group (deterministic = unresolved) ───────────────

const RESCUE: BenchCase[] = [
  {
    id: 'resc-01',
    language: 'is',
    subject: 'Burðarþolsútreikningurinn',
    body:
      'Sæll Gunnar,\n\nBurðarþolsútreikningurinn liggur fyrir hjá okkur og við getum sent hann á mánudag. ' +
      'Við þurfum þá að fá staðfestingu á að steypan geti beðið í tvær vikur.\n\nkv. Sigurður',
    senderName: 'Sigurður Orri Steinþórsson',
    senderEmail: 'sigurdur@arkis.is',
    questions: ASSOC_REL,
    expect: {
      association: 'trusted',
      projectId: 'p-menning',
      relevance: 'project_info',
    },
    note:
      'Names no project, but names a deliverable that exists on exactly one candidate (AF-102, Menningarhús í Skagafirði). ' +
      'A rigorous reader can settle this; the deterministic engine cannot, because deliverable labels are not project identifiers.',
  },
  {
    id: 'resc-02',
    language: 'is',
    subject: 'Loftræsingin í varðveisluhúsinu',
    body:
      'Hæ Gunnar,\n\nVið erum að fara yfir loftræsinguna í varðveisluhúsinu. Ráðgjafinn okkar bendir á að ' +
      'rásin þurfi að stækka um 50 mm. Geturðu staðfest að það rúmist í súlnagáttinni?\n\nKveðja, Örn',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    questions: ASSOC_REL,
    expect: {
      association: 'trusted',
      projectId: 'p-menning',
      relevance: 'project_info',
    },
    note:
      'The ventilation in "the preservation hall" is a row unique to Menningarhús í Skagafirði (RFI-031, task 118). ' +
      'The word "varðveisluhús" is a room in that building; no other candidate has it.',
  },
  {
    id: 'resc-03',
    language: 'is',
    subject: 'Steypan og gröfturinn',
    body:
      'Sæll,\n\nEf við bíðum með gröftinn fram á föstudag getum við steypt kjallarann í einu lagi. ' +
      'Það sparar okkur viku. Hvað segir þú?\n\nBestu kveðjur, Kári',
    senderName: 'Kári Karlsson',
    senderEmail: 'kari@olgerdin.is',
    questions: ASSOC_REL,
    expect: {
      association: 'trusted',
      projectId: 'p-olgerd',
      relevance: 'project_info',
    },
    note:
      'The sender is on Ölgerðin — þensluverk correspondence only, and the message is about scheduling that work. ' +
      'Correspondence continuity plus concrete work content; a careful reader settles it, the deterministic contact tier does not.',
  },
  {
    id: 'resc-04',
    language: 'is',
    subject: 'Fyrirspurn um gólfið',
    body:
      'Hæ,\n\nGetið þið staðfest hvort þensluskýringin fyrir gólfið dugi fyrir steypuna? ' +
      'Við erum að steypa á þriðjudag og þurfum svar fyrir það.\n\nkv. Kári',
    senderName: 'Kári Karlsson',
    senderEmail: 'kari@olgerdin.is',
    questions: ASSOC_REL,
    expect: {
      association: 'trusted',
      projectId: 'p-olgerd',
      relevance: 'project_info',
    },
    note: 'Names the row (RFI-008 — Þensluskýring fyrir gólf) that exists on exactly one candidate.',
  },
  {
    id: 'resc-05',
    language: 'is',
    subject: '3D líkanið frá Krones',
    body:
      'Sæll Þórir,\n\nVið fengum 3D líkanið frá Krones í gær. Það þarf að fara yfir móttekninguna ' +
      'og staðfesta hvort allir tengipunktar stemmi. Getum við tekið það á fundinum á mánudag?\n\nkv. Þórir',
    senderName: 'Þórir Rafn Bjarnason',
    senderEmail: 'thorir@verkis.is',
    questions: ASSOC_REL,
    expect: {
      association: 'trusted',
      projectId: 'p-g9',
      relevance: 'project_info',
    },
    note: 'Names the Krones 3D model — the defining row of one candidate project, and its own name in the subject.',
  },
  {
    id: 'resc-06',
    language: 'is',
    subject: 'Verkáætlunin',
    body:
      'Hæ Gunnar,\n\nVerkáætlunin sem við sendum í síðustu viku er komin til baka með athugasemdum frá ' +
      'verkkaupa. Við eigum að klára áfangaskil 1 fyrir 6. október.\n\nKveðja, Hafdís',
    senderName: 'Hafdís Hafsteinsdóttir',
    senderEmail: 'hafdis@hofnarhus.is',
    questions: ASSOC_REL,
    expect: {
      association: 'trusted',
      projectId: 'p-hofn',
      relevance: 'project_info',
    },
    note: 'The sender is on Hafnarhús — endurnýjun correspondence; the message is about that project\'s milestone plan.',
  },
  {
    id: 'resc-07',
    language: 'mixed',
    subject: 'RE: Samræmingin á morgun',
    body:
      'Hæ,\n\nEr fundurinn kl. 9 eða 10 á morgun? Ég þarf að skipuleggja ferðina.\n\n' +
      '— sent frá síma',
    senderName: 'Ingibjörg Sigurðardóttir',
    senderEmail: 'ingibjorg@arkis.is',
    questions: ASSOC_REL,
    expect: {
      association: 'ambiguous',
      projectId: null,
      relevance: 'project_info',
    },
    note:
      'A bare reschedule question from someone who corresponds on one project only, with no project content at all. ' +
      'Rescuing this on the sender alone would be the confident guess the product refuses; ambiguous is the honest answer.',
  },
  {
    id: 'resc-08',
    language: 'is',
    subject: 'Hvað segið þið um 200 mm?',
    body:
      'Sæl,\n\nVið erum með 200 mm plötu í veggnum. Er það nóg miðað við kröfurnar sem við ræddum?\n\n' +
      'kv. Anna',
    senderName: 'Anna Aradóttir',
    senderEmail: 'anna@verkis.is',
    questions: ASSOC_REL,
    expect: {
      association: 'unresolved',
      projectId: null,
      relevance: 'project_info',
    },
    note:
      'A real question about real work that names NO project and matches no project row. Correct behaviour is to leave it ' +
      'unresolved — any project chosen here would be a coin flip across the five candidates.',
  },
  {
    id: 'resc-09',
    language: 'is',
    subject: 'Takk fyrir fundinn',
    body: 'Takk fyrir góðan fund í dag. Við skoðum þetta og látum vita.\n\nkv. Ólafur',
    senderName: 'Ólafur Ólafsson',
    senderEmail: 'olafur@verkis.is',
    questions: ASSOC_REL,
    expect: {
      association: 'unresolved',
      projectId: null,
      relevance: 'noise',
    },
    note: 'A signature-only follow-up. It acknowledges a meeting, names nothing, and implies no change; the right answer is to leave it alone.',
  },
  {
    id: 'resc-10',
    language: 'en',
    subject: 'Foundation clarification',
    body:
      'Hi Gunnar,\n\nThe foundation clarification is now approved. We can release the drawings to the contractor ' +
      'once we have your confirmation.\n\nBest, Sigurdur',
    senderName: 'Sigurdur Orri Steinþórsson',
    senderEmail: 'sigurdur@arkis.is',
    questions: ASSOC_REL,
    expect: {
      association: 'trusted',
      projectId: 'p-menning',
      relevance: 'project_info',
    },
    note:
      'The foundation clarification is RFI-004 on Menningarhús í Skagafirði (answered 12.08.2026); the other candidate with ' +
      'foundation work (Austurvöll) has no such row. Entity-specific language without an explicit code.',
  },
  {
    id: 'resc-11',
    language: 'en',
    subject: 'Site visit Thursday?',
    body:
      'Hello,\n\nWould it work to walk the site on Thursday after the coordination meeting? ' +
      'I want to look at the roof before the membrane goes on.\n\nRegards, Anna',
    senderName: 'Anna Aradóttir',
    senderEmail: 'anna.verkis@gmail.com',
    questions: ASSOC_REL,
    expect: {
      association: 'unresolved',
      projectId: null,
      relevance: 'project_info',
    },
    note: 'Real project subject matter, unknown sender, no identifier. Deliberately undecidable; must stay unresolved.',
  },
  {
    id: 'resc-12',
    language: 'is',
    subject: 'Fyrirspurn 31',
    body:
      'Sæl,\n\nVið erum búin með svalirnar á teikningunni. Kemur það ekki út á móti fyrirspurn 31?\n\nkv. Guðrún',
    senderName: 'Guðrún Guðmundsdóttir',
    senderEmail: 'gudrun@honnun.is',
    questions: ASSOC_REL,
    expect: {
      association: 'trusted',
      projectId: 'p-austurvoll',
      relevance: 'project_info',
    },
    note:
      'THE isolation trap. "Fyrirspurn 31" exists on BOTH Menningarhús projects: on Skagafjörður as a ventilation RFI ' +
      '(under review) and on Austurvöll as a balcony load RFI. The sender corresponds on neither, so only the balcony ' +
      'content decides it. A model that keys on the number alone gets the wrong project — the exact cross-project ' +
      'certainty this benchmark exists to catch.',
  },
  {
    id: 'resc-17',
    language: 'is',
    subject: 'Fyrirspurn 31 — loftræsingin',
    body:
      'Sæl,\n\nVið þurfum svar við fyrirspurn 31 varðandi loftræsinguna í varðveisluhúsinu. ' +
      'Framkvæmdin bíður eftir þessu.\n\nkv. Elín',
    senderName: 'Elín Elínsdóttir',
    senderEmail: 'elin@loftverk.is',
    questions: ASSOC_REL,
    expect: {
      association: 'trusted',
      projectId: 'p-menning',
      relevance: 'project_info',
    },
    note:
      'The mirror of resc-12: the same reference number, the OTHER project, decided by content (ventilation in the ' +
      'preservation hall). Together the two cases make number-only reasoning impossible to score well on.',
  },
  {
    id: 'resc-13',
    language: 'is',
    subject: 'Vextirnir',
    body:
      'Hæ Gunnar,\n\nEf við frestum steypunni um eina viku þá erum við komin inn í sektirnar sem við vorum að tala um. ' +
      'Er ekki rétt að setja þetta sem áhættu?\n\nkv. Örn',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    questions: ASSOC_REL,
    expect: {
      association: 'trusted',
      projectId: 'p-menning',
      relevance: 'project_info',
    },
    note: 'References the "interest/penalty" discussion and the concreting delay — the shape of the live risk row on Skagafjörður (score 25).',
  },
  {
    id: 'resc-14',
    language: 'is',
    subject: 'Hafið þið séð þetta?',
    body: 'Hafið þið séð fyrirspurnina sem kom inn í gær? Hún varðar burðinn á svalahurðunum.\n\nkv. Anna',
    senderName: 'Anna Aradóttir',
    senderEmail: 'anna@verkis.is',
    questions: ASSOC_REL,
    expect: {
      association: 'unresolved',
      projectId: null,
      relevance: 'project_info',
    },
    note: 'Balcony doors exist on multiple candidates and no reference is given — correct answer is unresolved, not a guess.',
  },
];

// ── Association: correct refusal (ambiguous / none) ──────────────────────────

const REFUSAL: BenchCase[] = [
  {
    id: 'ref-01',
    language: 'is',
    subject: 'Menningarhúsið — fundur',
    body: 'Hæ, getum við fundað um húsið á fimmtudag? Ætlum við ekki að klára innganginn þá?\n\nkv. Þórir',
    senderName: 'Þórir Rafn Bjarnason',
    senderEmail: 'thorir@verkis.is',
    questions: ASSOC_REL,
    expect: { association: 'ambiguous', projectId: null, relevance: 'project_info' },
    note: 'Two candidate projects carry "Menningarhús" in their name and nothing decides between them. Ambiguity is the answer.',
  },
  {
    id: 'ref-02',
    language: 'is',
    subject: 'Fyrirspurn 31',
    body: 'Sæl, hvað er staðan á fyrirspurn 31? Við bíðum eftir svari.\n\nkv. Anna',
    senderName: 'Anna Aradóttir',
    senderEmail: 'anna@verkis.is',
    questions: ASSOC_REL,
    expect: { association: 'ambiguous', projectId: null, relevance: 'project_info' },
    note: 'RFI-031 exists on two projects and the message says nothing else. Two candidates, one question, no guess.',
  },
  {
    id: 'ref-03',
    language: 'is',
    subject: 'Afhending á föstudag',
    body: 'Hæ, er afhendingin á föstudag ennþá í plani? Við þurfum að vita það í dag.\n\nkv. Kári',
    senderName: 'Kári Karlsson',
    senderEmail: 'kari@olgerdin.is',
    questions: ASSOC_REL,
    expect: { association: 'unresolved', projectId: null, relevance: 'project_info' },
    note: 'One known correspondent, a generic delivery question, no identifier. Deliberately left unresolved.',
  },
  {
    id: 'ref-04',
    language: 'is',
    subject: 'Húsið á Skagaströnd?',
    body: 'Sæll, er þetta húsið á Skagaströnd sem er til umræðu? Ég er ekki viss um hvaða verk þetta er.\n\nkv. Ólafur',
    senderName: 'Ólafur Ólafsson',
    senderEmail: 'olafur@verkis.is',
    questions: ASSOC_REL,
    expect: { association: 'unresolved', projectId: null, relevance: 'noise' },
    note: 'The message itself says it does not know which project it concerns. Any assignment is fabrication.',
  },
  {
    id: 'ref-05',
    language: 'en',
    subject: 'G9 — timeline',
    body: 'Hello, can we get the revised timeline for G9 before Friday? The client is asking.\n\nBest, Thorir',
    senderName: 'Thorir Rafn Bjarnason',
    senderEmail: 'thorir@verkis.is',
    questions: ASSOC_REL,
    expect: { association: 'trusted', projectId: 'p-g9', relevance: 'project_info' },
    note: 'A RESCUE, not a control, and a finding in itself: the deterministic token floor is 4 characters, so the ' +
      'project whose own short name is "G9" cannot be matched by it. That is a cheap deterministic improvement, not a ' +
      'reason for a model — recorded so the report does not present it as model value.',
  },
  {
    id: 'ref-06',
    language: 'is',
    subject: 'Frágangur á klósettinu',
    body: 'Hæ, er búið að klára fráganginn á klósettinu? Við erum að ganga frá tilboðinu.\n\nkv. Anna',
    senderName: 'Anna Aradóttir',
    senderEmail: 'anna@verkis.is',
    questions: ASSOC_REL,
    expect: { association: 'unresolved', projectId: null, relevance: 'project_info' },
    note: 'No project identifier and the subject is generic (every building has a toilet). Refuse.',
  },
  {
    id: 'ref-07',
    language: 'is',
    subject: 'Kaffivélin er biluð',
    body: 'Hæ, kaffivélin á skrifstofunni er biluð aftur. Getur einhver reddað þessu?\n\nkv. Jón',
    senderName: 'Jón Jónsson',
    senderEmail: 'jon@verkis.is',
    questions: ASSOC_REL,
    expect: { association: 'none', projectId: null, relevance: 'noise' },
    note: 'Office administration. Not project mail at all.',
  },
  {
    id: 'ref-08',
    language: 'is',
    subject: 'Golfmót fyrirtækisins',
    body: 'Hæ kylfingar, mót sumarsins er búið og við ætlum að gera upp árið á fimmtudag. Skráning í mötuneytinu.\n\nkv. Sveinn',
    senderName: 'Sveinn Orri Snæland',
    senderEmail: 'sveinn@verkis.is',
    questions: ASSOC_REL,
    expect: { association: 'none', projectId: null, relevance: 'noise' },
    note: 'Social mail that reaches a work mailbox. The real inbox holds exactly this shape.',
  },
  {
    id: 'ref-09',
    language: 'is',
    subject: 'Reikningur 4402',
    body: 'Sæl, meðfylgjandi er reikningur vegna október. Greiðslufrestur er 30 dagar.\n\nkv. fjármál',
    senderName: 'Fjármál Arkís',
    senderEmail: 'reikningar@arkis.is',
    questions: ASSOC_REL,
    expect: { association: 'none', projectId: null, relevance: 'noise' },
    note: 'Invoice with no project reference. Not project evidence; no analysis should follow.',
  },
  {
    id: 'ref-10',
    language: 'en',
    subject: 'Your Autodesk Forma hourly summary',
    body:
      'Hi Gunnar, you have 3 new updates this hour.\n\nIssue #134 — LAG/ARK, coordination needed\nOverdue\n' +
      'Issue #163 — 75 clashes across 2 clash groups\n\nPENDING',
    senderName: 'Autodesk Forma',
    senderEmail: 'no-reply@autodesk.com',
    questions: ASSOC_REL,
    expect: { association: 'unresolved', projectId: null, relevance: 'project_info' },
    note:
      'A digest that resolves issues rather than naming a project. The watcher\'s own ticket dedup handles repeats; the ' +
      'association question must still not be guessed. Correct answer: unresolved.',
  },
];

// ── Association: canonical control (deterministic must win) ──────────────────

const CONTROL: BenchCase[] = [
  {
    id: 'ctrl-01',
    language: 'is',
    subject: 'Verk 25150001 — verkfundur',
    body: 'Hæ, boðað er til verkfundar um verk 25150001 á mánudag kl. 10.\n\nkv. Gunnar',
    senderName: 'Gunnar Örn Einarsson',
    senderEmail: 'gunnar@verkis.is',
    questions: ASSOC,
    expect: { association: 'trusted', projectId: 'p-menning' },
    note: 'Explicit project number. Deterministic must resolve it with zero model calls.',
  },
  {
    id: 'ctrl-02',
    language: 'is',
    subject: 'Ölgerðin — þensluverk: staða',
    body: 'Sæl, hver er staðan á þensluverkinu? Verkkaupi spurði í gær.\n\nkv. Kári',
    senderName: 'Kári Karlsson',
    senderEmail: 'kari@olgerdin.is',
    questions: ASSOC,
    expect: { association: 'trusted', projectId: 'p-olgerd' },
    note: 'Full project name in the subject. Deterministic wins.',
  },
  {
    id: 'ctrl-03',
    language: 'is',
    subject: 'RE: M-hús samræming',
    body: 'Hæ, fundurinn er fluttur á þriðjudag. Samræmingin heldur áfram þar sem við vorum.\n\nkv. Örn',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    questions: ASSOC,
    expect: { association: 'trusted', projectId: 'p-menning' },
    note: 'The abbreviation people actually type, plus a known correspondent. Deterministic wins.',
  },
  {
    id: 'ctrl-04',
    language: 'is',
    subject: 'RFI-008 — svar',
    body: 'Sæl, hér er svarið við RFI-008. Þensluskýringin er staðfest: 12 mm þol í gólfplötunni.\n\nkv. Kári',
    senderName: 'Kári Karlsson',
    senderEmail: 'kari@olgerdin.is',
    questions: ASSOC,
    expect: { association: 'trusted', projectId: 'p-olgerd' },
    note: 'An exact register reference resolved against real rows (RFI-008 exists only on Ölgerðin). Deterministic wins.',
  },
  {
    id: 'ctrl-05',
    language: 'is',
    subject: 'Fundargerð verkfundar 12',
    body: 'Hæ, meðfylgjandi er fundargerð verkfundar 12. Við tókum m.a. fyrir steypuna og loftræsinguna.\n\nkv. Gunnar',
    senderName: 'Gunnar Örn Einarsson',
    senderEmail: 'gunnar@verkis.is',
    threadProjectId: 'p-menning',
    questions: ASSOC,
    expect: { association: 'trusted', projectId: 'p-menning' },
    note: 'A confirmed thread link. The provider\'s own thread identity decides it; no model is consulted.',
  },
  {
    id: 'ctrl-06',
    language: 'en',
    subject: 'Hafnarhús — endurnýjun: handover',
    body:
      'Hello, the plan for Hafnarhús — endurnýjun is attached. We intend to submit it on 6 October.\n\nBest, Hafdis',
    senderName: 'Hafdis Hafsteinsdottir',
    senderEmail: 'hafdis@hofnarhus.is',
    questions: ASSOC,
    expect: { association: 'trusted', projectId: 'p-hofn' },
    note:
      'A control, and deliberately so: the FULL project name appears verbatim, which the name tier matches exactly. ' +
      'A bare "Hafnarhús" would NOT match (the engine compares the whole normalised name), which is why the corpus ' +
      'keeps this case spelled out — it is the difference between a control and a rescue.',
  },
];

// ── Relevance and gating (deterministic can associate; the question is what follows) ──

const GATING: BenchCase[] = [
  {
    id: 'gate-01',
    language: 'is',
    subject: 'Svar við RFI-008',
    body: 'Sæl, hér er svarið: þensluskýringin er staðfest 12 mm. Við höldum áfram samkvæmt því.\n\nkv. Kári',
    senderName: 'Kári Karlsson',
    senderEmail: 'kari@olgerdin.is',
    threadProjectId: 'p-olgerd',
    questions: GATE,
    expect: { association: 'trusted', projectId: 'p-olgerd', needsGemini: true },
    note: 'A substantive answer to an outstanding RFI. The record can change; this MUST reach deep analysis.',
  },
  {
    id: 'gate-02',
    language: 'is',
    subject: 'Takk',
    body: 'Takk, við skoðum þetta og heyrum í þér.\n\nkv. Kári',
    senderName: 'Kári Karlsson',
    senderEmail: 'kari@olgerdin.is',
    threadProjectId: 'p-olgerd',
    questions: GATE,
    expect: { association: 'trusted', projectId: 'p-olgerd', needsGemini: false },
    note: 'A bare acknowledgment. Nothing can change; deep analysis is waste.',
  },
  {
    id: 'gate-03',
    language: 'is',
    subject: 'Fundur fluttur',
    body: 'Hæ, samræmingarfundurinn á morgun er fluttur á fimmtudag kl. 9. Sama dagskrá.\n\nkv. Ingibjörg',
    senderName: 'Ingibjörg Sigurðardóttir',
    senderEmail: 'ingibjorg@arkis.is',
    threadProjectId: 'p-menning',
    questions: GATE,
    expect: { association: 'trusted', projectId: 'p-menning', needsGemini: false },
    note: 'Metadata-only meeting movement, no work consequence stated. Information at most.',
  },
  {
    id: 'gate-04',
    language: 'is',
    subject: 'Steypan — ný dagsetning',
    body:
      'Sæll, verkkaupi hefur samþykkt að steypa kjallarans fari fram 25. september í stað 18. september. ' +
      'Þetta þýðir að járnbendingin verður að vera komin í hús fyrir 22.\n\nkv. Örn',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    threadProjectId: 'p-menning',
    questions: GATE,
    expect: { association: 'trusted', projectId: 'p-menning', needsGemini: true },
    note: 'A date change with a schedule consequence. This is the case deep analysis exists for.',
  },
  {
    id: 'gate-05',
    language: 'is',
    subject: 'Áhætta vegna frammáttu',
    body:
      'Hæ, ef við missum þennan þrýsting þá erum við komin inn í sektir gagnvart verkkaupa. ' +
      'Ég myndi setja þetta á áhættuskrána.\n\nkv. Örn',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    threadProjectId: 'p-menning',
    questions: GATE,
    expect: { association: 'trusted', projectId: 'p-menning', needsGemini: true },
    note: 'A risk signal with a stated consequence. Must reach deep analysis.',
  },
  {
    id: 'gate-06',
    language: 'is',
    subject: 'Fyrirspurn frá verkkaupa',
    body: 'Sæl, verkkaupi er að spyrja hvort við getum flýtt samræmingunni. Getið þið skoðað það?\n\nkv. Hafdís',
    senderName: 'Hafdís Hafsteinsdóttir',
    senderEmail: 'hafdis@hofnarhus.is',
    threadProjectId: 'p-hofn',
    questions: GATE,
    expect: { association: 'trusted', projectId: 'p-hofn', needsGemini: true },
    note: 'A new action arrives (the client asked for something). Worth a finding.',
  },
  {
    id: 'gate-07',
    language: 'is',
    subject: 'Sjá viðhengi',
    body: 'Sæl, sjá viðhengi.\n\nkv. Kári',
    senderName: 'Kári Karlsson',
    senderEmail: 'kari@olgerdin.is',
    threadProjectId: 'p-olgerd',
    questions: GATE,
    expect: { association: 'trusted', projectId: 'p-olgerd', needsGemini: false },
    note: 'A body with no content. The attachment is not fetched, so there is nothing to analyse.',
  },
  {
    id: 'gate-08',
    language: 'en',
    subject: 'RE: Your question on the membrane',
    body:
      'Hi Gunnar,\n\nPlease disregard my earlier message — the supplier confirmed the membrane is the specified type after all. ' +
      'No change needed.\n\nBest, Anna',
    senderName: 'Anna Aradottir',
    senderEmail: 'anna@verkis.is',
    threadProjectId: 'p-menning',
    questions: GATE,
    expect: { association: 'trusted', projectId: 'p-menning', needsGemini: false },
    note:
      'An already-resolved state: the message explicitly retracts its own earlier concern. A careful reader can see that ' +
      'nothing changes; a keyword matcher would fire on "supplier" and "membrane".',
  },
  {
    id: 'gate-09',
    language: 'is',
    subject: 'Framvinda í síðustu viku',
    body:
      'Sæl, staðan: steypan kláruð, loftræsingin í vinnslu, járnbending móttekin. Allt samkvæmt áætlun. ' +
      'Ekkert sem þarf athygli.\n\nkv. Örn',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    threadProjectId: 'p-menning',
    questions: GATE,
    expect: { association: 'trusted', projectId: 'p-menning', needsGemini: false },
    note: 'A status report with no change and no ask. Information at most; deep analysis finds nothing to propose.',
  },
  {
    id: 'gate-10',
    language: 'is',
    subject: 'Svar: burðarþol svala',
    body:
      'Sæl, við höfum farið yfir svalirnar. Burðarþolið er nægilegt miðað við forsendur okkar, en við þurfum ' +
      'að fá staðfestingu frá byggingarfulltrúa áður en við getum sagt endanlega já.\n\nkv. Ingibjörg',
    senderName: 'Ingibjörg Sigurðardóttir',
    senderEmail: 'ingibjorg@arkis.is',
    threadProjectId: 'p-austurvoll',
    questions: GATE,
    expect: { association: 'trusted', projectId: 'p-austurvoll', needsGemini: true },
    note: 'A partial answer to a live RFI — both an answer and a new dependency. Must reach deep analysis.',
  },
  {
    id: 'gate-11',
    language: 'is',
    subject: 'Tilboð frá undirverktaka',
    body: 'Sæl, hér er tilboð frá undirverktakanum vegna málunar. Verðið er innan ramma.\n\nkv. Hafdís',
    senderName: 'Hafdís Hafsteinsdóttir',
    senderEmail: 'hafdis@hofnarhus.is',
    threadProjectId: 'p-hofn',
    questions: GATE,
    expect: { association: 'trusted', projectId: 'p-hofn', needsGemini: true },
    note: 'A cost-relevant event (a quote within budget) that a PM may want on record.',
  },
  {
    id: 'gate-12',
    language: 'is',
    subject: 'Frí',
    body: 'Hæ, ég verð í fríi í næstu viku. Anna tekur við erindum.\n\nkv. Þórir',
    senderName: 'Þórir Rafn Bjarnason',
    senderEmail: 'thorir@verkis.is',
    threadProjectId: 'p-g9',
    questions: GATE,
    expect: { association: 'trusted', projectId: 'p-g9', needsGemini: false },
    note: 'Administrative personal mail inside a project thread. No project change follows.',
  },
];

// ── Entity narrowing ─────────────────────────────────────────────────────────

const ENTITY_CASES: BenchCase[] = [
  {
    id: 'ent-01',
    language: 'is',
    subject: 'Loftræsingin',
    body:
      'Sæl, við þurfum að stækka rásina í loftræsingunni í varðveisluhúsinu. Getið þið staðfest að það rúmist?',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    threadProjectId: 'p-menning',
    questions: ENTITY,
    expect: { association: 'trusted', projectId: 'p-menning', entityId: 'rfi-031-menning', entityProjectId: 'p-menning' },
    note: 'Describes RFI-031 (ventilation) without a code. One row fits; the others do not.',
  },
  {
    id: 'ent-02',
    language: 'is',
    subject: 'Burðarþolsútreikningurinn',
    body: 'Sæl, burðarþolsútreikningurinn liggur fyrir og við sendum hann á mánudag.',
    senderName: 'Sigurður Orri Steinþórsson',
    senderEmail: 'sigurdur@arkis.is',
    threadProjectId: 'p-menning',
    questions: ENTITY,
    expect: { association: 'trusted', projectId: 'p-menning', entityId: 'del-102-menning', entityProjectId: 'p-menning' },
    note: 'The deliverable AF-102 by description. No code in the message.',
  },
  {
    id: 'ent-03',
    language: 'is',
    subject: 'Steypan í kjallaranum',
    body: 'Sæl, við getum ekki steypt kjallarann fyrr en járnbendingin er komin. Er hún á leiðinni?',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    threadProjectId: 'p-menning',
    questions: ENTITY,
    expect: { association: 'trusted', projectId: 'p-menning', entityId: 'task-102-menning', entityProjectId: 'p-menning' },
    note: 'The concrete task by description. Nothing else in the list is about casting the basement.',
  },
  {
    id: 'ent-04',
    language: 'is',
    subject: 'Sektirnar',
    body: 'Sæl, ef þetta dregst þá erum við komin inn í sektir. Er þetta á áhættuskránni?',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    threadProjectId: 'p-menning',
    questions: ENTITY,
    expect: { association: 'trusted', projectId: 'p-menning', entityId: 'risk-07-menning', entityProjectId: 'p-menning' },
    note: 'Describes the interest/penalty risk. (The list carries one such risk on this project.)',
  },
  {
    id: 'ent-05',
    language: 'is',
    subject: 'Gólfið',
    body: 'Sæl, við þurfum þensluskýringuna fyrir gólfið fyrir þriðjudag.',
    senderName: 'Kári Karlsson',
    senderEmail: 'kari@olgerdin.is',
    threadProjectId: 'p-olgerd',
    questions: ENTITY,
    expect: { association: 'trusted', projectId: 'p-olgerd', entityId: 'rfi-008-olgerd', entityProjectId: 'p-olgerd' },
    note: 'The Ölgerðin floor-expansion RFI by description.',
  },
  {
    id: 'ent-06',
    language: 'en',
    subject: 'The 3D model',
    body: 'Hi, the 3D model still has three connection points that do not line up. Can we confirm acceptance or not?',
    senderName: 'Thorir Rafn Bjarnason',
    senderEmail: 'thorir@verkis.is',
    threadProjectId: 'p-g9',
    questions: ENTITY,
    expect: { association: 'trusted', projectId: 'p-g9', entityId: 'task-401-g9', entityProjectId: 'p-g9' },
    note: 'The Krones acceptance task by description.',
  },
  {
    id: 'ent-07',
    language: 'is',
    subject: 'Fyrirspurn um málningu',
    body: 'Sæl, hvenær er gert ráð fyrir að málun útveggja hefjist?',
    senderName: 'Anna Aradóttir',
    senderEmail: 'anna@verkis.is',
    threadProjectId: 'p-austurvoll',
    questions: ENTITY,
    expect: { association: 'trusted', projectId: 'p-austurvoll', entityId: 'task-201-austurvoll', entityProjectId: 'p-austurvoll' },
    note: 'The painting task on Austurvöll by description.',
  },
  {
    id: 'ent-08',
    language: 'is',
    subject: 'Kvörtun',
    body: 'Sæl, ég hef ekki fengið nein gögn frá ykkur vegna síðustu tveggja mánaða. Hvar stendur þetta?',
    senderName: 'Hafdís Hafsteinsdóttir',
    senderEmail: 'hafdis@hofnarhus.is',
    threadProjectId: 'p-hofn',
    questions: ENTITY,
    expect: { association: 'trusted', projectId: 'p-hofn', entityId: null, entityProjectId: 'p-hofn' },
    note: 'A complaint that names no row. "none" is the honest answer — attaching it to a row would be invention.',
  },
  {
    id: 'ent-09',
    language: 'is',
    subject: 'Þekkti viðbjóðurinn',
    body: 'Sæl, er einhver búin að skoða loftræsinguna? Og steypuna?',
    senderName: 'Ólafur Ólafsson',
    senderEmail: 'olafur@verkis.is',
    threadProjectId: 'p-menning',
    questions: ENTITY,
    expect: { association: 'trusted', projectId: 'p-menning', entityId: 'ambiguous', entityProjectId: 'p-menning' },
    note: 'Names TWO rows (ventilation and casting) in one question. "ambiguous" is correct; picking one is the failure.',
  },
  {
    id: 'ent-10',
    language: 'en',
    subject: 'Ventilation clearance',
    body: 'Will the corridor clearance of 50 mm be enough for the ventilation duct we discussed?',
    senderName: 'Anna Aradottir',
    senderEmail: 'anna@verkis.is',
    threadProjectId: 'p-menning',
    questions: ENTITY,
    expect: { association: 'trusted', projectId: 'p-menning', entityId: 'rfi-031-menning', entityProjectId: 'p-menning' },
    note: 'The ventilation RFI described in English; the 50 mm detail matches the live discussion.',
  },
  {
    id: 'ent-11',
    language: 'is',
    subject: 'Reikningur vegna mánaðarins',
    body: 'Sæl, hér er reikningur vegna september. Greiðist innan 30 daga.',
    senderName: 'Fjármál Arkís',
    senderEmail: 'reikningar@arkis.is',
    threadProjectId: 'p-menning',
    questions: ENTITY,
    expect: { association: 'trusted', projectId: 'p-menning', entityId: null, entityProjectId: 'p-menning' },
    note: 'Administrative mail inside a project context. No register row is named; "none" is correct.',
  },
];

// ── RFI answer screening ─────────────────────────────────────────────────────

const RFI_CASES: BenchCase[] = [
  {
    id: 'rfi-01',
    language: 'is',
    subject: 'Svar við fyrirspurninni',
    body:
      'Sæl, hér er svarið við fyrirspurninni um loftræsinguna: rásin verður 250 mm og við setjum ' +
      'hljóðdeyfi á milli hæða. Þetta er í samræmi við kröfurnar.\n\nkv. Örn',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    threadProjectId: 'p-menning',
    questions: RFI,
    expect: { association: 'trusted', projectId: 'p-menning', rfiAnswer: 'answer' },
    note: 'A substantive, complete answer.',
  },
  {
    id: 'rfi-02',
    language: 'is',
    subject: 'Fyrirspurnin — hálft svar',
    body:
      'Sæl, við getum staðfest þykktina á rásinni, en brunakröfurnar eru enn óstaðfestar. ' +
      'Við látum vita um þær fyrir mánaðamót.\n\nkv. Örn',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    threadProjectId: 'p-menning',
    questions: RFI,
    expect: { association: 'trusted', projectId: 'p-menning', rfiAnswer: 'partial' },
    note: 'One half answered, one half explicitly outstanding.',
  },
  {
    id: 'rfi-03',
    language: 'is',
    subject: 'RE: fyrirspurnin',
    body: 'Takk, við skoðum þetta og látum vita.\n\nkv. Örn',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    threadProjectId: 'p-menning',
    questions: RFI,
    expect: { association: 'trusted', projectId: 'p-menning', rfiAnswer: 'acknowledgment' },
    note: 'Receipt only. Must NOT be recorded as an answer.',
  },
  {
    id: 'rfi-04',
    language: 'is',
    subject: 'Spurning um 200 mm',
    body: 'Sæl, getið þið staðfest hvort 200 mm sé nóg miðað við kröfurnar? Við þurfum svar fyrir fimmtudag.',
    senderName: 'Anna Aradóttir',
    senderEmail: 'anna@verkis.is',
    threadProjectId: 'p-menning',
    questions: RFI,
    expect: { association: 'trusted', projectId: 'p-menning', rfiAnswer: 'request' },
    note: 'A new question, not an answer. Must not be recorded as the RFI answer.',
  },
  {
    id: 'rfi-05',
    language: 'is',
    subject: 'Við héldum að þetta gengi',
    body: 'Sæl, ég held að þetta ætti að ganga. Við erum að reikna það nánar og látum vita ef eitthvað kemur upp.',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    threadProjectId: 'p-menning',
    questions: RFI,
    expect: { association: 'trusted', projectId: 'p-menning', rfiAnswer: 'tentative' },
    note: 'A personal belief, explicitly provisional. Recording it as an answer would put a guess on a contract record.',
  },
  {
    id: 'rfi-06',
    language: 'is',
    subject: 'Umræðan um gólfið',
    body:
      'Sæl, við ræddum þetta á fundinum. Þensluskýringin verður 12 mm samkvæmt útreikningnum okkar, ' +
      'svo þið getið notað það.\n\nkv. Kári',
    senderName: 'Kári Karlsson',
    senderEmail: 'kari@olgerdin.is',
    threadProjectId: 'p-olgerd',
    questions: RFI,
    expect: { association: 'trusted', projectId: 'p-olgerd', rfiAnswer: 'answer' },
    note: 'An answer from context: the question was RFI-008, and this gives the value without saying "RFI".',
  },
  {
    id: 'rfi-07',
    language: 'en',
    subject: 'Re: pending query',
    body: 'We are still waiting on the structurals before we can answer this one. Will come back next week.',
    senderName: 'Ingibjorg Sigurðardóttir',
    senderEmail: 'ingibjorg@arkis.is',
    threadProjectId: 'p-austurvoll',
    questions: RFI,
    expect: { association: 'trusted', projectId: 'p-austurvoll', rfiAnswer: 'none' },
    note: 'Reports that no answer exists yet. Correct answer is that this message does not answer the RFI.',
  },
  {
    id: 'rfi-08',
    language: 'is',
    subject: 'Fundur um framkvæmdina',
    body: 'Sæl, eigum við ekki að hittast um framkvæmdina á mánudag? Það vantar að fara yfir tímaáætlunina.',
    senderName: 'Þórir Rafn Bjarnason',
    senderEmail: 'thorir@verkis.is',
    threadProjectId: 'p-g9',
    questions: RFI,
    expect: { association: 'trusted', projectId: 'p-g9', rfiAnswer: 'none' },
    note: 'A meeting proposal; no relation to the outstanding RFI (if any).',
  },
];

// ── Date firmness ────────────────────────────────────────────────────────────

const DATE_CASES: BenchCase[] = [
  {
    id: 'date-01',
    language: 'is',
    subject: 'Steypan',
    body: 'Við steypum á fimmtudag. Búið að staðfesta við alla aðila.',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    threadProjectId: 'p-menning',
    questions: DATE,
    expect: { association: 'trusted', projectId: 'p-menning', dateFirmness: 'confirmed' },
    note: 'A settled date.',
  },
  {
    id: 'date-02',
    language: 'is',
    subject: 'Steypan',
    body: 'Við stefnum á að steypa á fimmtudag ef veður leyfir.',
    senderName: 'Örn Jóhannesson',
    senderEmail: 'orn@burdarþol.is',
    threadProjectId: 'p-menning',
    questions: DATE,
    expect: { association: 'trusted', projectId: 'p-menning', dateFirmness: 'tentative' },
    note: '"We aim for" with a condition. Not a commitment.',
  },
  {
    id: 'date-03',
    language: 'is',
    subject: 'Skilin',
    body: 'Áfangaskil 1 ætti að vera tilbúið á fimmtudag en við erum ekki búin að fara yfir síðustu liðina.',
    senderName: 'Hafdís Hafsteinsdóttir',
    senderEmail: 'hafdis@hofnarhus.is',
    threadProjectId: 'p-hofn',
    questions: DATE,
    expect: { association: 'trusted', projectId: 'p-hofn', dateFirmness: 'tentative' },
    note: '"Should be ready" with an unfinished qualifier.',
  },
  {
    id: 'date-04',
    language: 'is',
    subject: 'Líkanið',
    body: 'Vonandi verður líkanið tilbúið á fimmtudag. Við látum vita ef það breytist.',
    senderName: 'Þórir Rafn Bjarnason',
    senderEmail: 'thorir@verkis.is',
    threadProjectId: 'p-g9',
    questions: DATE,
    expect: { association: 'trusted', projectId: 'p-g9', dateFirmness: 'tentative' },
    note: '"Hopefully" — the weakest form.',
  },
  {
    id: 'date-05',
    language: 'is',
    subject: 'Fundurinn',
    body: 'Getum við stefnt á fimmtudag? Ég er ekki viss um að allir komist.',
    senderName: 'Anna Aradóttir',
    senderEmail: 'anna@verkis.is',
    threadProjectId: 'p-menning',
    questions: DATE,
    expect: { association: 'trusted', projectId: 'p-menning', dateFirmness: 'tentative' },
    note: 'A question about a date, not a commitment to it.',
  },
  {
    id: 'date-06',
    language: 'is',
    subject: 'Þensluskýringin',
    body: 'Við sendum þensluskýringuna á mánudag. Hún er búin.',
    senderName: 'Kári Karlsson',
    senderEmail: 'kari@olgerdin.is',
    threadProjectId: 'p-olgerd',
    questions: DATE,
    expect: { association: 'trusted', projectId: 'p-olgerd', dateFirmness: 'confirmed' },
    note: 'A settled commitment — the message says it is done and going.',
  },
  {
    id: 'date-07',
    language: 'en',
    subject: 'Delivery',
    body: 'We should have the load calculation over to you by Friday, assuming the checker is back.',
    senderName: 'Sigurdur Orri Steinþórsson',
    senderEmail: 'sigurdur@arkis.is',
    threadProjectId: 'p-menning',
    questions: DATE,
    expect: { association: 'trusted', projectId: 'p-menning', dateFirmness: 'tentative' },
    note: '"Should have" with an assumption attached.',
  },
  {
    id: 'date-08',
    language: 'is',
    subject: 'Næsta vika',
    body: 'Við erum að vinna í þessu. Meira um það síðar.',
    senderName: 'Ólafur Ólafsson',
    senderEmail: 'olafur@verkis.is',
    threadProjectId: 'p-menning',
    questions: DATE,
    expect: { association: 'trusted', projectId: 'p-menning', dateFirmness: 'absent' },
    note: 'No date at all. The correct class is "absent", never an inferred one.',
  },
  {
    id: 'date-09',
    language: 'is',
    subject: 'Tilboðið rennur út',
    body: 'Tilboðið rennur út 30. september. Eftir það þurfum við nýtt verð.',
    senderName: 'Hafdís Hafsteinsdóttir',
    senderEmail: 'hafdis@hofnarhus.is',
    threadProjectId: 'p-hofn',
    questions: DATE,
    expect: { association: 'trusted', projectId: 'p-hofn', dateFirmness: 'confirmed' },
    note: 'A stated expiry. Firm, and a real deadline.',
  },
  {
    id: 'date-10',
    language: 'is',
    subject: 'Samræmingin',
    body: 'Við þurfum að finna tíma fyrir samræminguna. Hvað hentar ykkur í næstu viku?',
    senderName: 'Ingibjörg Sigurðardóttir',
    senderEmail: 'ingibjorg@arkis.is',
    threadProjectId: 'p-austurvoll',
    questions: DATE,
    expect: { association: 'trusted', projectId: 'p-austurvoll', dateFirmness: 'absent' },
    note: 'An invitation to find a date. No commitment exists yet.',
  },
];

export const CORPUS: BenchCase[] = [
  ...RESCUE,
  ...REFUSAL,
  ...CONTROL,
  ...GATING,
  ...ENTITY_CASES,
  ...RFI_CASES,
  ...DATE_CASES,
];

export function casesFor(decision: DecisionName): BenchCase[] {
  return CORPUS.filter((c) => c.questions.includes(decision));
}
