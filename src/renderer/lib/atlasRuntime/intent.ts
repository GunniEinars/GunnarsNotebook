/**
 * What is this turn about? — decided in TypeScript, before any inference.
 *
 * The premise of this module is that a 4B model on CPU has a fixed, expensive
 * budget and should spend it on the part of the problem that genuinely needs a
 * language model. Everything a regular expression can settle — which register
 * the user means, whether they are asking or telling, whether a row was named
 * by reference — should be settled here, for free, before the model is woken.
 *
 * Three consumers depend on this:
 *   • `toolSelection.ts`  — send the 6 tools this turn needs, not all 63.
 *   • `routing.ts`        — decide local vs cloud on the SHAPE of the work.
 *   • `entityPreflight.ts`— resolve "RFI-004" to an id before the model runs,
 *                           collapsing list → resolve → update into one step.
 *
 * **Bilingual by construction.** Every classifier written here before this one
 * was English-only — `detectTaskType`, `ragService.detectRAGQuery` — in an app
 * whose users write Icelandic. A classifier that does not fire is worse than no
 * classifier, because the caller believes it has an answer.
 *
 * `\p{L}` boundaries throughout, never `\b`: `\b` is ASCII-only and never fires
 * after ð/á/ö, which is why "farðu í útboð" silently failed to match in
 * `smartRouter` until it was fixed the same way.
 *
 * Pure: no IPC, no store, no model. Every branch is unit-testable.
 */

/** Canonical register ids. These are OURS — tool group keys map onto them. */
export type RegisterId =
  | 'project'
  | 'task'
  | 'calendar'
  | 'note'
  | 'rfi'
  | 'risk'
  | 'changeOrder'
  | 'submittal'
  | 'transmittal'
  | 'procurement'
  | 'coordination'
  | 'contact'
  | 'deliverable'
  | 'meeting'
  | 'email'
  | 'finance'
  | 'costEstimate'
  | 'notebook'
  | 'photo'
  | 'schedule'
  | 'reminder'
  | 'link'
  | 'folder'
  | 'autonomous'
  | 'atlasActivity'
  // v3.67.0: unresolved obligations and waits ("hvað er ég að bíða eftir?").
  // Its own register so that question keeps `list_open_loops` in the subset
  // instead of riding on whichever register happened to classify.
  | 'openLoop'
  // 3.69.0: durable authored work products (`artifacts` + revisions).
  | 'artifact';

export type TurnVerb = 'read' | 'write' | 'analyze' | 'converse';

/**
 * WHICH write. Only set when the language is unambiguous.
 *
 * Asked "Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR", the local
 * 4B called `create_rfi` — it tried to CREATE a new RFI instead of closing the
 * existing one, and only failed because it could not resolve a project. Had it
 * resolved one, the register would have gained a duplicate row on a live ÍST 35
 * project, reported as a success.
 *
 * But "lokaðu" is not ambiguous to the APP. You cannot close a thing that does
 * not exist yet, and you cannot "búa til" a thing that already does. That is a
 * certainty available to a regular expression, and leaving it to a 4B's tool
 * choice is the same mistake as leaving an id to its imagination.
 *
 * `'unknown'` when neither or BOTH match — a compound request ("lokaðu RFI-004
 * og búðu til verkþátt") genuinely needs both verbs, so it must not be narrowed.
 */
export type WriteKind = 'create' | 'update' | 'delete' | 'unknown';

export interface TurnIntent {
  /** Registers the message plausibly concerns. Empty = could not tell. */
  registers: Set<RegisterId>;
  /** What the user is asking Atlas to do. */
  verb: TurnVerb;
  /**
   * Which KIND of write, when the language settles it. `'unknown'` whenever the
   * turn is not a write, or names both a create and an update.
   */
  writeKind: WriteKind;
  /** The message wants something out of the project's documents. */
  needsDocuments: boolean;
  /**
   * The work cannot be done in one tool call — a batch, a comparison, a
   * re-baseline, a reconciliation. This is the single strongest predictor that
   * a 4B will fail, and therefore the strongest routing signal.
   */
  needsMultiStep: boolean;
  /** Row references found verbatim, e.g. RFI-004, CO-007, TR-012. */
  references: string[];
  /** Detected language of the message. */
  language: 'is' | 'en' | 'unknown';
  /** Rough size — a long message is usually a briefing, not a command. */
  wordCount: number;
  /**
   * False when nothing matched with any confidence. Callers MUST widen rather
   * than narrow on low confidence: starving the model of the one tool it needed
   * is a silent, total failure, and sending a few extra signatures is not.
   */
  confident: boolean;
}

// ── Register vocabulary ──────────────────────────────────────────────────────
//
// Icelandic first, because that is what the documents and the users are. Stems
// are matched with a loose suffix because Icelandic declines and compounds
// freely: fyrirspurn / fyrirspurnina / fyrirspurnaskrá are one register.

interface RegisterSpec {
  id: RegisterId;
  /** Tool group keys (`toolCatalog.toolGroupKey`) that belong to this register. */
  groupKeys: string[];
  patterns: RegExp[];
}

const R = (id: RegisterId, groupKeys: string[], patterns: RegExp[]): RegisterSpec => ({
  id,
  groupKeys,
  patterns,
});

/**
 * Group keys were MEASURED from `toolGroupKey`, not assumed. Tool names whose
 * verb is not in that function's VERBS list produce a compound key —
 * `summarize_cost_estimate` groups as `summarize_cost_estimate`, not
 * `cost_estimate` — so every one is listed explicitly. The coverage test fails
 * if a new tool's key is claimed by nothing, which is how a register would
 * otherwise go silently unreachable under subsetting.
 */
export const REGISTERS: RegisterSpec[] = [
  R('project', ['project'], [/verkefn/iu, /\bprojects?\b/i]),
  R('task', ['task', 'artifact_task'], [/(?<!\p{L})verkþát/iu, /(?<!\p{L})verkþæt/iu, /\btasks?\b/i, /\bto-?dos?\b/i]),
  R('calendar', ['event', 'check_calendar', 'sync_calendar'], [
    /dagatal/iu,
    // Icelandic declines: fundur/fundinn/fundi/fundir/fundum/funda. The old
    // list missed the plural "fundir"/"fundum" — "hvaða fundir eru á morgun?"
    // classified as no register at all.
    /fund(?:ur|inn|i|ir|um|ar|a)\b/iu,
    /\bmeetings?\b/i,
    /\bcalendar\b/i,
    /\bevents?\b/i,
  ]),
  R('note', ['note'], [/minnispunkt/iu, /glós/iu, /\bnotes?\b/i]),
  R('rfi', ['rfi'], [/fyrirspurn/iu, /upplýsingabeiðn/iu, /\brfi'?s?\b/i, /\brfi-\d+/i]),
  R('risk', ['risk'], [/(?<!\p{L})áhætt/iu, /\brisks?\b/i]),
  R('changeOrder', ['change_order'], [/breytingaskrá/iu, /aukaverk/iu, /tilkynning um breyt/iu, /\bchange\s*orders?\b/i, /\bco-\d+/i, /\bvariations?\b/i]),
  R('submittal', ['submittal'], [/efnissamþykkt/iu, /\bsubmittals?\b/i]),
  R('transmittal', ['transmittal'], [/fylgibréf/iu, /útsending/iu, /\btransmittals?\b/i]),
  R('procurement', ['procurement_package', 'bidder', 'procurement'], [/(?<!\p{L})útboð/iu, /tilboðsgjaf/iu, /bjóðend/iu, /\bprocurement\b/i, /\btenders?\b/i, /\bbidders?\b/i]),
  R('coordination', ['coordination_milestone', 'interface', 'coordination'], [/samræming/iu, /snertiflet/iu, /\bcoordination\b/i, /\binterfaces?\b/i, /\bhandoffs?\b/i]),
  R('contact', ['contact'], [/tengilið/iu, /\bcontacts?\b/i]),
  R('deliverable', ['deliverable'], [/afurð/iu, /teikningaskrá/iu, /\bdeliverables?\b/i]),
  R('meeting', ['meeting_minute'], [/fundargerð/iu, /\bmeeting\s*minutes?\b/i, /\bminutes\b/i]),
  // `communication` is the Live Communications Intelligence ledger: what Atlas has
  // already read from the mailbox and calendar, with what it understood. It is the
  // correspondence register's read side, so it belongs here rather than riding
  // along unclaimed on every turn.
  R(
    'email',
    ['email', 'log_email', 'fetch_inbox', 'communication', 'review_communication', 'read_attachment'],
    [
      /tölvupóst/iu,
      /(?<!\p{L})póst\p{L}*/iu,
      /\bemails?\b/i,
      /\binbox\b/i,
      /\bmail\b/i,
      // Phase 4: a turn about a file that came WITH a message belongs to the
      // same register — "lestu viðhengið" must reach `read_attachment` on a
      // local subset exactly as "skoðaðu pósthólfið" reaches `fetch_inbox`.
      /(?<!\p{L})viðheng/iu,
      /(?<!\p{L})fylgiskjal/iu,
      /(?<!\p{L})meðfylgjandi/iu,
      /\battachments?\b/i,
      /\battached\b/i,
    ]
  ),
  R('finance', ['finance_row'], [/fjárhag/iu, /tímayfirlit/iu, /\bfinance\b/i, /\bhours\b/i, /\bbudget\b/i]),
  R(
    'costEstimate',
    [
      'cost_estimate',
      'summarize_cost_estimate',
      'compare_cost_estimate',
      'reconcile_estimate',
      'estimate_index',
      'save_cost_estimate_to_notebook',
    ],
    [/kostnaðaráætl/iu, /magntak/iu, /einingaverð/iu, /vísitöl/iu, /vísital/iu, /verðskrá/iu, /\bcost\s*estimates?\b/i, /\bvísitala\b/iu]
  ),
  R(
    'notebook',
    ['knowledge_base', 'document', 'generate_document', 'project_from_document', 'link_notebook_to_project'],
    [
      /skjal/iu, /skjöl/iu, /gögn/iu, /gagna/iu, /útboðsgögn/iu, /teikning/iu,
      /\bdocuments?\b/i, /\bnotebooks?\b/i, /\bsources?\b/i,
      // "spec" / "specification" / "drawing" name the documents without using
      // the word "document" — the commonest way an English user asks.
      /\bspecs?\b/i, /\bspecifications?\b/i, /\bdrawings?\b/i,
    ]
  ),
  R('photo', ['photo'], [/ljósmynd/iu, /myndir\b/iu, /\bphotos?\b/i]),
  R('schedule', ['check_schedule', 'reschedule_project'], [/verkáætlun/iu, /tímaáætlun/iu, /\bschedule\b/i, /\bre-?baseline\b/i]),
  // "Minntu mig á að ítreka þetta á föstudaginn" is how this is asked in
  // Icelandic, and only the NOUN (`áminning`) was listed — so the commonest
  // phrasing of the request classified as `converse` with no register at all,
  // and the subset it produced could not contain `schedule_reminder`. The
  // English half worked the whole time, which is how it stayed hidden.
  R(
    'reminder',
    ['reminder', 'schedule_reminder'],
    [
      /áminn/iu,
      /(?<!\p{L})minntu(?!\p{L})/iu,
      /(?<!\p{L})minna\s+(?:mig|okkur|hann|hana|þau)(?!\p{L})/iu,
      /eftirfylgn/iu,
      /\bremind(?:er|ers)?\b/i,
      /\bfollow[- ]?up\b/i,
    ]
  ),
  R('link', ['link', 'link_entity'], [/tengsl/iu, /tengdu/iu, /\blinks?\b/i, /\bdependenc(?:y|ies)\b/i]),
  R(
    'folder',
    ['folder_list', 'folder_read_file', 'folder_write_file', 'folder_create_directory', 'folder_delete', 'folder_file_exist'],
    [/möpp/iu, /\bfolders?\b/i]
  ),
  R(
    'autonomous',
    ['autonomous_add_goal', 'autonomous_list_goal', 'autonomous_complete_goal', 'autonomous_enable'],
    [/sjálfvirk/iu, /\bautonomous\b/i, /\bgoals?\b/i]
  ),
  // "Hvað hefur þú gert í dag?" — the assistant's own record. Its own register
  // so that a question about Atlas's Activity keeps `list_atlas_activity` in
  // the turn's subset instead of riding on an unrelated register.
  R(
    'atlasActivity',
    ['atlas_activity'],
    [
      /(?<!\p{L})hvað\s+hefur\s+þú\s+gert(?!\p{L})/iu,
      /(?<!\p{L})hvað\s+hefur\s+atlas\s+gert(?!\p{L})/iu,
      /\bwhat\s+have\s+you\s+(?:done|been\s+doing)\b/i,
      /\batlas\s+(?:activity|action\s+log)\b/i,
    ]
  ),
  // Open loops — what is still unresolved. A question like "hvað er ég að bíða
  // eftir?" is its own register so `list_open_loops` stays in the subset rather
  // than depending on the email register's patterns happening to match.
  R(
    'openLoop',
    ['open_loop', 'resolve_open_loop'],
    [
      // bíða/bíð/bíður/bíðum — a stem is right here: every form means waiting,
      // and the register only decides which TOOLS are offered, never a write.
      /(?<!\p{L})bíð\p{L}*/iu,
      /\bwait(?:ing|s)?\b/i,
      /\bopen\s+loops?\b/i,
      /óleyst/iu,
      /(?<!\p{L})vantar(?!\p{L})/iu,
      /\bunresolved\b/i,
    ]
  ),
  // Durable, authored work products (ATLAS_ARTIFACT_ARCHITECTURE.md, 3.69.0).
  // Its own register so "build me an execution plan" keeps the artifact tools
  // in the turn's subset — and so the write envelope knows an artifact write is
  // inside the request's authority. The vocabulary is precise on purpose: a
  // loose pattern here would claim half the language, and the register decides
  // which registers a write may touch.
  R(
    'artifact',
    [
      'artifact',
      'edit_artifact',
      'publish_artifact',
      'read_artifact',
      // `toolGroupKey` strips `create_` and singularises a trailing `s`, so
      // both helper verbs arrive here in singular form.
      'extract_artifact_action',
      'artifact_task',
    ],
    [
      // Icelandic declines and compounds, so every stem carries `\p{L}*`. The
      // 3.69.0 patterns ended in `(?!\p{L})` — `skýrsl(?!\p{L})` can match no
      // word of the language ("skýrsla", "skýrsluna"), nor could `gátlist`,
      // `minnisblað` or "framkvæmdaáætlunina" — so in Icelandic the artifact
      // register was almost never claimed: local subsetting dropped the artifact
      // tools and the write envelope could not see an artifact request.
      /(?<!\p{L})(?:framkvæmda|verklýsing|vinnu)\s*á?ætlun\p{L}*/iu,
      // A bare "áætlunin/áætlunina" is the plan being talked about. Compounds
      // (`kostnaðaráætlun`, `tímaáætlun`) are NOT matched: the lookbehind stops a
      // match starting mid-word, and those belong to their own registers.
      /(?<!\p{L})áætlun\p{L}*/iu,
      /(?<!\p{L})vinnuskjal\p{L}*/iu,
      /\bartifact\b/i,
      /\bexecution\s+plans?\b/i,
      /\bproject\s+briefs?\b/i,
      /\brisk\s+reviews?\b/i,
      /\bweekly\s+reports?\b/i,
      /(?<!\p{L})minnisblað\p{L}*/iu,
      /(?<!\p{L})minnisblöð\p{L}*/iu,
      /(?<!\p{L})greinargerð\p{L}*/iu,
      /(?<!\p{L})(?:stöðu|viku)?skýrsl\p{L}*/iu,
      /\breports?\b/i,
      /\bcheck\s?lists?\b/i,
      /(?<!\p{L})gátlist\p{L}*/iu,
      // Agendas: "fundardagskrá", "dagskrá fundarins", "fundarboð", "agenda".
      /(?<!\p{L})(?:fundar)?dagskr\p{L}*/iu,
      /(?<!\p{L})fundarboð\p{L}*/iu,
      /\bagendas?\b/i,
      // Structural editing language: the same register, because "add a
      // responsibility column" is only actionable against an authored document.
      /\b(?:section|paragraph|outline|heading)\b/i,
      /(?<!\p{L})(?:hlut|kafl|málsgrein|efnisyfirlit)\p{L}*/iu,
      /(?<!\p{L})dálk\p{L}*/iu,
    ]
  ),
];

/** Every group key any register claims — used by the coverage guard. */
export const CLAIMED_GROUP_KEYS: ReadonlySet<string> = new Set(
  REGISTERS.flatMap((r) => r.groupKeys)
);

export function groupKeysFor(registers: Iterable<RegisterId>): Set<string> {
  const wanted = new Set(registers);
  const keys = new Set<string>();
  for (const spec of REGISTERS) {
    if (wanted.has(spec.id)) for (const k of spec.groupKeys) keys.add(k);
  }
  return keys;
}

// ── Verb, document and multi-step detection ──────────────────────────────────

const WRITE_PATTERNS: RegExp[] = [
  // Icelandic imperatives and their infinitives.
  /\b(?:búðu|búa)\s+til/iu,
  // Again no `\\b` — every one of these begins or ends on a non-ASCII letter.
  /(?<!\p{L})(?:stofn|skrá|bætt|bæta|breytt|breyta|uppfær|loka|eyð|sett|setja|fær|merk|úthlut|tengd|tengja|hækk|lækk|hak|bóka)\p{L}*/iu,
  // "Minntu mig á …" asks Atlas to CREATE a reminder. Matched as whole words
  // rather than a `minn` stem, because `minn`/`mín`/`mitt` is also the
  // possessive — a stem here would make "verkefnið mitt" a write request.
  /(?<!\p{L})minntu(?!\p{L})/iu,
  /(?<!\p{L})minna\s+(?:mig|okkur)(?!\p{L})/iu,
  /(?<!\p{L})nýtt?(?!\p{L})\s+\p{L}+/iu,
  // "taktu <x> af <y>" — remove from a list/agenda/board. "taka" alone is far
  // too common a verb to stem ("taka mynd", "taka þátt"); this compositional
  // shape (imperative "taktu" ... "af") is what a PM actually types for it.
  /(?<!\p{L})taktu\s+\p{L}+.{0,20}\s+af(?!\p{L})/iu,
  // English. `bump`/`tick … off` verbs a 4B PM assistant sees constantly for
  // "raise priority" / "mark done" and neither stems onto anything above.
  /\b(?:create|add|make|new|update|change|set|edit|close|delete|remove|assign|move|mark|log|record|schedule|re-?baseline|reschedule|bump|tick)\b/i,
  // "push the deadline (out/back)", "take it/that off (the board/list/agenda)" —
  // idiomatic English for update/remove that "push"/"take" alone would over-match.
  /\bpush\s+(?:the\s+|it\s+|that\s+)?\p{L}+(?:\s+\p{L}+){0,2}\s+(?:out|back)\b/iu,
  /\btake\s+(?:it|this|that)\s+off\b/i,
];

/**
 * Unambiguously bringing something INTO existence.
 *
 * No `\b` anywhere — it is ASCII-only and never fires before ó/ú/á, which is
 * the trap this file already documents and I already fell into once.
 */
const CREATE_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:búðu\s+til|búa\s+til|stofn|skrá|nýtt|nýja|nýjan|nýr|nýja)\p{L}*/iu,
  // "Bættu við verkþætti" is how adding to a register is asked in Icelandic and
  // the earlier `bæta?\s+við` missed every imperative form ("bættu", "bætir",
  // "bæti"). It is a CREATE: something that did not exist now does.
  /(?<!\p{L})bæt(?:a|tu|ir|i|um|ist)?\s+við(?!\p{L})/iu,
  // "bókaðu fund" — booking a meeting brings a new calendar entry into
  // existence; it is a create, not an update to an existing one.
  /(?<!\p{L})bóka\p{L}*/iu,
  /\b(?:create|add|new|make|register)\b/i,
];

/**
 * Unambiguously changing something that ALREADY exists.
 *
 * "loka" is the one that matters: you cannot close a row that does not exist,
 * so an update verb can never legitimately reach a `create_*` tool.
 */
const UPDATE_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:loka|uppfær|breyt|merk|opna|enduropna|klára|ljúk|samþykk|hafna|hækk|lækk|hak)\p{L}*/iu,
  /(?<!\p{L})set(?:ja|tu)(?!\p{L})/iu,
  /(?<!\p{L})taktu\s+\p{L}+.{0,20}\s+af(?!\p{L})/iu,
  /\b(?:update|close|change|set|mark|move|reopen|resolve|approve|reject|complete|bump|tick)\b/i,
  /\bpush\s+(?:the\s+|it\s+|that\s+)?\p{L}+(?:\s+\p{L}+){0,2}\s+(?:out|back)\b/iu,
  /\btake\s+(?:it|this|that)\s+off\b/i,
];

const DELETE_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:eyð|fjarlæg|henda)\p{L}*/iu,
  /\b(?:delete|remove)\b/i,
];

const READ_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:hvað|hver|hverjir|hvenær|hvaða|hversu|sýnd|sýna|lista|finnd|finna|leita)\p{L}*/iu,
  /\b(?:what|which|who|when|how\s+many|show|list|find|search|get|tell\s+me)\b/i,
  /\?\s*$/,
];

const ANALYZE_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:greind|greina|berðu\s+saman|bera\s+saman|samanburð|dragðu\s+saman|samantekt|yfirlit|útskýr|hvers\s+vegna|af\s+hverju|stemm|afstemming)\p{L}*/iu,
  /\b(?:analy[sz]e|compare|comparison|summari[sz]e|summary|explain|why|assess|review|reconcile|breakdown)\b/i,
];

const DOCUMENT_PATTERNS: RegExp[] = [
  /\p{L}*(?:skjal|skjöl|gögn|gagna|teikning|fundargerð|útboð|verðskrá|verkskrá)\p{L}*/iu,
  /(?<!\p{L})(?:samkvæmt|stendur\s+í|segir\s+í|kemur\s+fram)/iu,
  /\b(?:document|documents|spec|specification|drawing|drawings|pdf|according\s+to|says|states)\b/i,
];

/**
 * Work that cannot be one tool call.
 *
 * This is the routing signal that matters most. A 4B on CPU degrades on
 * list → resolve → batch → verify (CLAUDE.md is explicit about it), and the
 * failure is safe but useless: `resolveWriteTarget` refuses, nothing happens.
 * Catching the shape here means the turn goes to a model that can finish it.
 */
const MULTI_STEP_PATTERNS: RegExp[] = [
  // Plural/collective operations.
  //
  // NOT `\\b`: JS word boundaries are defined on [A-Za-z0-9_], so `\\böll` never
  // matches — there is no boundary between a space and 'ö'. This is the exact
  // trap `smartRouter` hit with "farðu í útboð", and it silently made every
  // Icelandic batch instruction look like single-step work, which is the one
  // classification that decides whether a turn goes to a model that can finish
  // it. Icelandic declines, so the stems are matched with a loose suffix.
  /(?<!\p{L})(?:öll|allar|alla|allir|hverj|sérhver)\p{L}*/iu,
  /\b(?:all|every|each|bulk|batch|multiple|several)\b/i,
  // Cross-record reasoning.
  /(?<!\p{L})(?:berðu\s+saman|bera\s+saman|samanburð|samræm|stemma|afstemming)\p{L}*/iu,
  /\b(?:compare|reconcile|cross[- ]?reference|against\s+the)\b/i,
  // Whole-register operations.
  /(?<!\p{L})(?:endurskipulegg|endurraða|endurmet)\p{L}*/iu,
  /\b(?:re-?baseline|re-?sequence|roll\s*up)\b/i,
];

const ICELANDIC_HINT = /[áéíóúýþæöðÁÉÍÓÚÝÞÆÖÐ]/u;
const ICELANDIC_WORDS =
  /\b(?:og|að|er|eru|ekki|með|fyrir|þetta|þessi|hvað|verkefni|sem|við|til|frá)\b/iu;

function anyMatch(patterns: RegExp[], text: string): boolean {
  return patterns.some((p) => p.test(text));
}

/**
 * Row references a user actually types: RFI-004, CO-7, TR-012, ÚB-01, "RFI 31".
 *
 * Two rules the 3.69.0 pattern lacked, each of which made it invent references:
 *
 *   • Unicode word boundaries. `\b` is ASCII-only, so in "útgáfa 01" the `ú`
 *     is not a word character and `\b` fired between it and `t` — yielding the
 *     reference "TGÁFA-001". That junk reference then made the write envelope
 *     demand that every row the turn updated carry "TGÁFA-001".
 *   • A SPACE between letters and digits counts only for an UPPER-case prefix
 *     or a prefix the registers actually use ("rfi 4"). "kl 14", "og 2", "um 3"
 *     are ordinary words next to a number; a joined or hyphenated form
 *     ("rfi-031", "af102") counts in any case.
 */
const REFERENCE_PATTERN = /(?<![\p{L}\p{N}])([A-Za-zÁÉÍÓÚÝÞÆÖÐáéíóúýþæöð]{2,5})(-?|\s)(\d{1,4})(?![\p{L}\p{N}])/gu;

/** Register reference prefixes a user types in lower case with a space ("rfi 4"). */
const KNOWN_REFERENCE_PREFIXES = new Set(['RFI', 'CO', 'BR', 'AF', 'TR', 'ÚB', 'UB', 'FB', 'EF', 'SUB']);

export function extractReferences(text: string): string[] {
  const out = new Set<string>();
  for (const m of String(text ?? '').matchAll(REFERENCE_PATTERN)) {
    const [, prefix, separator, digits] = m;
    const upper = prefix.toUpperCase();
    if (/\s/.test(separator) && prefix !== upper && !KNOWN_REFERENCE_PREFIXES.has(upper)) continue;
    out.add(`${upper}-${digits.padStart(3, '0')}`);
  }
  return [...out];
}

/**
 * Is this message a QUESTION about whether something already happened?
 *
 * "Did you create the task?", "Hefur þú lokað RFI-031?", "Var þetta vistað?",
 * "Er búið að birta skjalið?" — a user asking what happened is not asking for a
 * change. Classified as a write (they carry the verb), such a question
 * authorised a create through the envelope, and the claim check then appended
 * "you asked for a change and I did not make it" to a truthful "no".
 *
 * Requests phrased as questions stay requests: "Can you / could you / will you
 * close RFI-031?", "Geturðu / viltu / gætirðu lokað …?" — only the auxiliaries
 * that ask about the PAST or about a state are matched, and the whole message
 * must be the question (a trailing instruction keeps the write).
 */
export function isPastActionQuestion(message: string): boolean {
  const text = String(message ?? '').trim();
  if (!/\?\s*$/.test(text)) return false;
  // One question, not a question followed by an instruction.
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const last = sentences[sentences.length - 1] ?? text;
  const lead = last.replace(/^(?:og|en|svo|and|but|so|ok|okay|já|nei|jæja)[,\s]+/iu, '');
  // A polite request in question form stays a request.
  if (/^(?:is|are)\s+(?:it|there)\s+(?:possible|any\s+way|a\s+way|any\s+chance)\b/i.test(lead)) return false;
  if (/^er\s+(?:hægt|möguleiki|mögulegt)(?!\p{L})/iu.test(lead)) return false;
  return (
    /^(?:did|have|has|had|was|were|is|are)(?!\p{L})/iu.test(lead)
  ) ||
    /^(?:hefur(?:ðu)?|hafðir(?:ðu)?|hafið|varstu|var|voru|er|eru|gerðir(?:ðu)?|lokaðir(?:ðu)?|vistaðir(?:ðu)?|stofnaðir(?:ðu)?|bjóstu|skráðir(?:ðu)?|uppfærðir(?:ðu)?|birtir(?:ðu)?|breyttir(?:ðu)?|sendir(?:ðu)?)(?!\p{L})/iu.test(
      lead
    );
}

export function detectLanguage(text: string): 'is' | 'en' | 'unknown' {
  if (ICELANDIC_HINT.test(text) || ICELANDIC_WORDS.test(text)) return 'is';
  if (/[a-z]/i.test(text)) return 'en';
  return 'unknown';
}

/**
 * Write-shaped work that `classifyTurn` labels `read`/multi-step on purpose.
 *
 * A re-baseline IS a write, but its routing signal is multi-step, so labelling
 * it `write` would cost it the two analysis points that correctly send it to
 * cloud. These are therefore kept OUT of `WRITE_PATTERNS` (routing must not
 * change) and added here, where the only question is "did the user ask for a
 * change?". The stems are exactly the write-shaped half of
 * `MULTI_STEP_PATTERNS` — `compare`/`reconcile`/`stemma` are analysis and are
 * deliberately absent.
 */
const COMPOUND_WRITE_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:endurskipulegg|endurraða|endurmet)\p{L}*/iu,
  /\b(?:re-?baseline|re-?sequence|reschedule|roll\s*up)\b/i,
];

/**
 * Did the user's OWN message ask for a change?
 *
 * This is the permission a review turn lacks. It is deliberately BROADER than
 * `classifyTurn`'s `verb === 'write'` — see `COMPOUND_WRITE_PATTERNS` — so that
 * "endurskipuleggðu verkefnið" (a real write the classifier calls multi-step)
 * is not mistaken for a read-only review and refused.
 *
 * Erring toward `true` matters in the other direction too: a false negative
 * turns a legitimate instruction into a refusal, so any doubt is resolved in
 * favour of allowing the write, where the existing per-call guards
 * (`resolveWriteTarget`, `wasApplied`, project scope) still apply.
 */
export function hasExplicitWriteRequest(message: string): boolean {
  const text = String(message ?? '');
  // "Did you close RFI-031?" carries the verb and asks for nothing.
  if (isPastActionQuestion(text)) return false;
  return anyMatch(WRITE_PATTERNS, text) || anyMatch(COMPOUND_WRITE_PATTERNS, text);
}

/**
 * Phrasings that ASK FOR an analysis.
 *
 * Deliberately the OPT-IN side of the review-turn rule, and the reason that
 * rule is not "no write verb means no writes": English and Icelandic both
 * report a state change without an imperative. `RFI-ASH er enn í vinnslu`
 * ("RFI-ASH is still in progress") is a request to record that status, and the
 * full end-to-end suite caught it being refused — along with `AF-102 er í
 * vinnslu`, `AF-102 hefur verið gefin út` and `AF-102 samþykkt`. A default-deny
 * keyed on absent write verbs is simply wrong for this language pair.
 *
 * So a turn is a review turn only when it names a review, and even then an
 * explicit write request on top of it wins (handled by the caller).
 */
const ANALYSIS_REQUEST_PATTERNS: RegExp[] = [
  /\b(?:review|assess|analyse|analyze|evaluate|audit|summari[sz]e|show me|tell me|walk me through|which|what|how many|overdue)\b/i,
  /(?<!\p{L})(?:yfirfer|endurskoð|grein|taktu saman|sýndu|hvað|hver|hverjir|hvaða|hvernig|hversu|frest)\p{L}*/iu,
];

export function isReviewOnlyTurn(message: string): boolean {
  // A question about what already happened asks for an answer, never a write.
  if (isPastActionQuestion(message)) return true;
  if (hasExplicitWriteRequest(message)) return false;
  const text = String(message ?? '');
  return ANALYSIS_REQUEST_PATTERNS.some((p) => p.test(text));
}

export function classifyTurn(message: string): TurnIntent {
  const text = String(message ?? '').trim();
  const registers = new Set<RegisterId>();

  for (const spec of REGISTERS) {
    if (anyMatch(spec.patterns, text)) registers.add(spec.id);
  }

  // "Hvað er nýtt í morgun?" is the most natural way to ask for a round-up, and
  // it is a READ. The `nýtt`/`new` patterns exist for "nýtt verkefni" / "new
  // task" — the bare token also matches the question form, which classified the
  // single most common assistant question as a CREATE request: the write-kind
  // constraint then narrowed the tool set and the claim guard stood ready to
  // accuse a perfectly good answer of not having acted.
  //
  // A newness QUESTION negates the newness VERBS only, not the whole message:
  // the phrase is removed before the write patterns are consulted, so a
  // compound request ("Hvað er nýtt? Búðu til verkþátt") keeps its real verb
  // and "Búðu til nýtt verkefni" is unaffected.
  const newnessQuestion = /(?<!\p{L})(?:hvað\s+(?:er|var)|what(?:'s|\s+is))\s+(?:\p{L}+\s+){0,3}?(?:nýtt?|new)(?!\p{L})/iu.test(text);
  const writeText = newnessQuestion ? text.replace(/(?<!\p{L})(?:nýtt?|new)(?!\p{L})/giu, ' ') : text;

  // A question about the past ("Did you create the task?") is a read, whatever
  // verb it quotes.
  const isWrite = !isPastActionQuestion(text) && anyMatch(WRITE_PATTERNS, writeText);
  const isAnalyze = anyMatch(ANALYZE_PATTERNS, text);
  const isRead = anyMatch(READ_PATTERNS, text);

  // Order matters: "compare these two estimates" is analysis even though it
  // reads like a read, and "close all answered RFIs" is a write even though it
  // names a register. A write is the most consequential reading, so it wins.
  const verb: TurnVerb = isWrite ? 'write' : isAnalyze ? 'analyze' : isRead ? 'read' : 'converse';

  // Which write, when the language settles it. Both matching means a compound
  // request ("lokaðu RFI-004 og búðu til verkþátt"), which needs both verbs and
  // must NOT be narrowed — that is the safety valve on this whole idea.
  const wantsCreate = anyMatch(CREATE_PATTERNS, writeText);
  const wantsUpdate = anyMatch(UPDATE_PATTERNS, text);
  const wantsDelete = anyMatch(DELETE_PATTERNS, text);
  let writeKind: WriteKind = 'unknown';
  if (verb === 'write') {
    const named = [wantsCreate, wantsUpdate, wantsDelete].filter(Boolean).length;
    if (named === 1) {
      writeKind = wantsCreate ? 'create' : wantsUpdate ? 'update' : 'delete';
    }
  }

  const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0;
  const needsDocuments = anyMatch(DOCUMENT_PATTERNS, text) || registers.has('notebook');
  const needsMultiStep =
    anyMatch(MULTI_STEP_PATTERNS, text) ||
    isAnalyze ||
    // Two or more registers in one sentence is cross-register work by definition.
    registers.size >= 2;

  return {
    registers,
    verb,
    writeKind,
    needsDocuments,
    needsMultiStep,
    references: extractReferences(text),
    language: detectLanguage(text),
    wordCount,
    // "I recognised a register or a clear verb." Anything less and callers widen.
    confident: registers.size > 0 || isWrite || isAnalyze,
  };
}
