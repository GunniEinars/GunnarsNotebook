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

import { ownWords } from './quotedSpans';
import { clauseSuffix, findWriteOccurrences } from './writeLanguage';
import { hasPositiveWriteCommand } from './writeForms';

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
  | 'artifact'
  // Stage 6: durable user memory (`project_memory_assertions`, v41). Its own
  // register so "mundu þetta"/"remember this" keeps the memory tools in the
  // turn's subset rather than riding on an unrelated register.
  | 'memory'
  // Delivery 6 — a Mission is persistent outcome ownership (`create_mission`).
  // Its own register so a mission request keeps the tool in the subset AND the
  // write envelope binds the turn to the mission family only.
  | 'mission'
  // Delivery 5 — an EVENT WATCH (`watch_for_event`). Its own register for the
  // same reason `mission` has one: a watch request must keep the tool in a
  // narrowed subset, and the write envelope must bind the turn to the watch
  // family only. The watch's target belongs to whichever register it watches
  // (task/rfi/risk/deliverable), so the two must never be conflated.
  | 'watch';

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
  /**
   * The user's OWN message provably asks for no change: it negates its write
   * ("Do not create the RFI yet"), asks about the past ("Why did you mark this
   * as confirmed?"), or asks for advice/a counterfactual ("Should I update this
   * risk?"). A no-write turn authorises ZERO writes, whatever register it
   * mentions — see `writeEnvelope.noWrite` and `turnPolicy`.
   *
   * This is the deterministic answer the canonical-write path was missing.
   * `classifyTurn` computed `verb`/`writeKind` from the RAW text and
   * `capability.ts`'s canonical fallback trusted them, so a prohibition routed
   * to `create_canonical_records` and — when it named no register — produced an
   * UNRESTRICTED write envelope. The application then offered and authorised
   * exactly the write the user had forbidden.
   */
  noWrite: boolean;
  /**
   * The user asked for PROPOSALS — records to consider creating — rather than
   * for canonical records to be created. "Leggðu til þrjú RFI" / "Suggest three
   * RFIs" / "Draft an RFI" is a request for a structured PROPOSAL SET, not a
   * write.
   *
   * This is the deterministic distinction the Stage-3 release was blocked on:
   * proposal language fell through to an unclassifiable turn whose write
   * envelope was UNRESTRICTED, so a model asked to suggest RFIs could call
   * `create_rfi` and the app authorised it. Proposal language must never itself
   * authorise canonical creation; the application decides the difference, and
   * `propose_canonical_records` becomes the only way to satisfy the turn.
   *
   * Deliberately narrow: an explicit proposal verb ("suggest", "propose",
   * "recommend", "draft", "leggðu til") AND a canonical register (rfi, risk,
   * task, deliverable, submittal, transmittal, change order). A durable work
   * product ("draft an execution plan") keeps its artifact route — the artifact
   * register excludes it — and an analytical mention ("what RFIs might be
   * needed?") is not a proposal.
   */
  proposal: boolean;
  /** The canonical register to propose for, when the language settled one. */
  proposalRegister?: string;
  /**
   * The turn asks for a MAILBOX REVIEW ("look at the last three weeks of email
   * for this project and update it"). Its project changes are the communication
   * proposals `review_communications` raises, approved separately — a review
   * turn authorises no direct canonical write, however the sentence ends
   * ("…og uppfærir svo verkefnið"). This is a SAFETY classification, not a
   * statement that the user asked for nothing: the update they asked for is the
   * one-step approval this turn presents.
   */
  mailboxReview?: boolean;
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

// ── Missions — persistent outcome ownership (Delivery 6) ─────────────────────
//
// A Mission is NOT a register row the user edits: it is a durable commitment to
// own one OUTCOME (an RFI until answered, a deliverable until issued). The tool
// has always existed and is advertised, but the chat authority could never issue
// a grant for it — there was no register, no write language and no
// `REGISTER_GRANTS` family — so a legitimate "Fylgdu RFI-777 eftir" was refused
// with NO_MATCHING_GRANT. These phrases are the USER's way of asking for one.
//
// Deliberately command-shaped, never the bare noun alone: "hvað eru Missions?"
// is a read, and the register existing is what keeps `create_mission` in a
// narrowed tool subset. `isMissionCommand` applies the command-position /
// request-frame rule; the register patterns only decide WHICH register a turn
// concerns.
const MISSION_NOUN_PATTERNS: RegExp[] = [/\bmissions?\b/i];

const MISSION_COMMAND_PATTERNS: RegExp[] = [
  // Icelandic: "fylgdu X eftir", "fylgstu með X", "fylgist með X",
  // "fylgjast með X". The imperative forms are listed explicitly — the
  // infinitive `fylgja` is deliberately absent so "Ég ætla að fylgja X eftir"
  // (a statement of intent) is not read as a command. `fylgt` is the past
  // participle used under a polite request frame ("Geturðu fylgt X eftir?").
  /(?<!\p{L})fylg(?:du|stu|ist|jast|t)(?!\p{L})[^.?!]{0,80}(?<!\p{L})(?:eftir|með)(?!\p{L})/iu,
  // "Hafðu eftirlit með X" / "hafa eftirlit með X".
  /(?<!\p{L})(?:hafðu|hafa|hafir|hafið)\s+(?:gott\s+)?eftirlit\s+(?:með|á)(?!\p{L})/iu,
  // English: keep on / keep an eye on / keep monitoring|tracking|following.
  /\bkeep\s+(?:on|an?\s+eye\s+on|monitoring|tracking|following)\b/i,
  // follow (up on) / monitor / track / watch X … until …
  /\b(?:follow(?:\s+up\s+on)?|monitor|track|watch)\b[^.?!]{0,80}\buntil\b/i,
  // take (persistent) responsibility for X.
  /\btake\s+(?:persistent\s+)?responsibility\s+for\b/i,
  // "create a mission …" — the English name for the capability.
  /\b(?:create|add|start|set\s+up|open)\b[^.?!]{0,60}\bmissions?\b/i,
];

/** A polite request frame, which turns a question form into a command. */
const MISSION_REQUEST_FRAME =
  /\b(?:can|could|would|will)\s+you\b|(?<!\p{L})(?:geturðu|getið\s+þið|gætirðu|myndirðu|viltu|viljið\s+þið|kanntu|vinsamlegast)(?!\p{L})|^\s*please\b/iu;

/**
 * Is the given match at the start of a command?
 *
 * The imperative must open the message or a clause, follow a clause conjunction,
 * or sit under a polite request frame. This is the same command-position idea
 * `writeForms.ts` uses for Icelandic verbs, and it is what stops
 * "Hvernig fylgi ég X eftir?" (how do I follow X up?) from authorising a
 * Mission. A quoted/paraphrased statement is not a command.
 */
function inWriteCommandPosition(before: string): boolean {
  const trimmed = String(before ?? '').trim();
  if (!trimmed) return true;
  if (/[.!?;:\n]\s*$/.test(before)) return true;
  if (/(?<!\p{L})(?:og|and|then|síðan|svo)(?!\p{L})[\s,]*$/iu.test(before)) return true;
  return MISSION_REQUEST_FRAME.test(before.slice(-80));
}

/**
 * Does this message ask Atlas to CREATE a Mission?
 *
 * The ONE answer for every consumer (`classifyTurn`, `hasExplicitWriteRequest`,
 * `writeBasis`, the chat authority). Reads the user's OWN words, requires a
 * command position or request frame, and skips a negated frame — the same
 * contract `isReminderCommand` provides for reminders.
 */
export function isMissionCommand(message: string): boolean {
  const text = ownWords(String(message ?? '')).trim();
  if (!text) return false;
  for (const occurrence of findWriteOccurrences(text, MISSION_COMMAND_PATTERNS)) {
    if (occurrence.negated) continue;
    if (!inWriteCommandPosition(text.slice(0, occurrence.start))) continue;
    return true;
  }
  return false;
}

// ── Event watches — a standing, event-triggered notification (Delivery 5) ───
//
// A watch is NOT a Mission. A Mission owns an OUTCOME until it is achieved; a
// watch reports a CHANGE on ONE named row. The tool has always existed and is
// advertised, but the chat authority could never issue a grant for it — there
// was no register, no write language and no `REGISTER_GRANTS` family — so the
// native Part 18 request ("Segðu mér þegar …") was refused with
// NO_MATCHING_GRANT.
//
// Deliberately notification-shaped, never the bare noun alone: "what watches
// exist?" is a read, and the register existing is what keeps `watch_for_event`
// in a narrowed subset. `isWatchCommand` applies the command-position /
// request-frame rule to the user's OWN words.
const WATCH_NOUN_PATTERNS: RegExp[] = [
  /\bwatch(?:es)?\b/i,
  /(?<!\p{L})vakt(?:a|anir|un)?(?!\p{L})/iu,
];

const WATCH_COMMAND_PATTERNS: RegExp[] = [
  // Icelandic: "Segðu mér þegar …", "Sagðu mér þegar …" (the imperative; the
  // infinitive is absent so "Hvað segir þú mér?" is never a command). "Sagt" is
  // admitted only under a polite request frame by the command-position check.
  /(?<!\p{L})(?:segðu|segdu|sagðu|sagdu|sagt)\s+mér\s+(?:þegar|begar)(?!\p{L})/iu,
  // "Láttu mig vita þegar …" / "Látið mig vita þegar …".
  /(?<!\p{L})(?:láttu|lattu|látið|latid|leyfðu|leyfdu)\s+mig\s+vita\s+(?:þegar|begar)(?!\p{L})/iu,
  // "Tilkynntu mér þegar …" / "Hafðu samband þegar …".
  /(?<!\p{L})(?:tilkynntu|tilkynna|hafðu\s+samband|hafdu\s+samband)\s+(?:mér|mer\s+)?(?:þegar|begar)(?!\p{L})/iu,
  // Postposed Icelandic: "Þegar RFI-031 er svarað, láttu mig vita."
  /(?<!\p{L})(?:þegar|begar)(?!\p{L})[^.?!\n]{3,200}(?:láttu\s+mig\s+vita|láttu\s+mér\s+vita|segðu\s+mér|tilkynntu)/iu,
  // English: "tell me when …", "let me know when …", "notify me when …".
  /\b(?:tell|let|notify|inform|alert|message)\s+(?:me|us)\s+(?:when|if|once)\b/i,
  // "send me a message/note when …", "drop me a line when …".
  /\b(?:send|drop)\s+(?:me|us)\s+(?:a\s+)?(?:message|note|line)\s+(?:when|if|once)\b/i,
  // Postposed English: "when RFI-031 changes, let me know."
  /\bwhen\b[^.?!\n]{3,200}\b(?:let\s+me\s+know|tell\s+me|notify\s+me)\b/i,
];

/**
 * Does this message ask Atlas to CREATE an event watch?
 *
 * The ONE answer for every consumer (`classifyTurn`, `hasExplicitWriteRequest`,
 * `writeBasis`, the chat authority). Reads the user's own words, skips a negated
 * frame, and requires a command position or request frame — except for the
 * postposed "when X happens, tell me" form, whose own match IS the command.
 */
export function isWatchCommand(message: string): boolean {
  const text = ownWords(String(message ?? '')).trim();
  if (!text) return false;
  for (const occurrence of findWriteOccurrences(text, WATCH_COMMAND_PATTERNS)) {
    if (occurrence.negated) continue;
    // A postposed match starts at "when/þegar", so its `before` is usually
    // empty and `inWriteCommandPosition` is true. A match that follows a
    // question word ("Hvenær segðu mér…") is not a command.
    if (!inWriteCommandPosition(text.slice(0, occurrence.start))) continue;
    return true;
  }
  return false;
}

/** The message with every sentence that carries a watch command removed. */
function withoutWatchSentences(message: string): string {
  return String(message ?? '')
    .split(/[.!?\n]+/u)
    .filter((s) => s.trim() && !isWatchCommand(s))
    .join('. ');
}

/**
 * Group keys were MEASURED from `toolGroupKey`, not assumed. Tool names whose
 * verb is not in that function's VERBS list produce a compound key —
 * `summarize_cost_estimate` groups as `summarize_cost_estimate`, not
 * `cost_estimate` — so every one is listed explicitly. The coverage test fails
 * if a new tool's key is claimed by nothing, which is how a register would
 * otherwise go silently unreachable under subsetting.
 */
export const REGISTERS: RegisterSpec[] = [
  R('project', ['project', 'project_profile'], [/verkefn/iu, /\bprojects?\b/i]),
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
  // "Record the decision …" / "Skráðu ákvörðun …". The app has no separate
  // decision register: a decision is a project note, which is what `create_note`
  // writes. Without these nouns a PM's ordinary "register the decisions"
  // classified as conversation, earned no note grant, and the decision was
  // silently not recorded (see the new-project workflow acceptance).
  R('note', ['note'], [
    /minnispunkt/iu,
    /glós/iu,
    /\bnotes?\b/i,
    /ákvörðun/iu,
    /ákvarðanir/iu,
    /\bdecisions?\b/i,
  ]),
  R('rfi', ['rfi'], [/fyrirspurn/iu, /upplýsingabeiðn/iu, /\brfi'?s?\b/i, /\brfi-\d+/i]),
  R('risk', ['risk'], [/(?<!\p{L})áhætt/iu, /\brisks?\b/i]),
  R('changeOrder', ['change_order'], [/breytingaskrá/iu, /aukaverk/iu, /tilkynning um breyt/iu, /\bchange\s*orders?\b/i, /\bco-\d+/i, /\bvariations?\b/i]),
  R('submittal', ['submittal'], [/efnissamþykkt/iu, /\bsubmittals?\b/i]),
  R('transmittal', ['transmittal'], [/fylgibréf/iu, /útsending/iu, /\btransmittals?\b/i]),
  R('procurement', ['procurement_package', 'bidder', 'procurement'], [/(?<!\p{L})útboð/iu, /tilboðsgjaf/iu, /bjóðend/iu, /\bprocurement\b/i, /\btenders?\b/i, /\bbidders?\b/i]),
  R('coordination', ['coordination_milestone', 'interface', 'coordination', 'coordination_readiness', 'upsert_coordination_readiness'], [/samræming/iu, /snertiflet/iu, /\bcoordination\b/i, /\binterfaces?\b/i, /\bhandoffs?\b/i, /readiness/iu, /(?<!\p{L})viðbúnað/iu, /(?<!\p{L})viðbún/iu]),
  R('contact', ['contact'], [/tengilið/iu, /\bcontacts?\b/i]),
  // Delivery 8's register, and its reference (`AF-102`) is how a PM names one.
  // Without the prefix a turn like "Settu AF-102 í vinnslu" named NO register:
  // the write-basis candidate had no register, no preflight source was queried,
  // and the update authority could not be issued. The prefix requires AF + a
  // dash + digits, so the Icelandic preposition "af" can never match.
  R('deliverable', ['deliverable'], [/afurð/iu, /teikningaskrá/iu, /\bdeliverables?\b/i, /\baf-\d+/i]),
  R('meeting', ['meeting_minute', 'read_meeting_minute', 'read_communication'], [/fundargerð/iu, /\bmeeting\s*minutes?\b/i, /\bminutes\b/i]),
  // `communication` is the Live Communications Intelligence ledger: what Atlas has
  // already read from the mailbox and calendar, with what it understood. It is the
  // correspondence register's read side, so it belongs here rather than riding
  // along unclaimed on every turn.
  R(
    'email',
    ['email', 'log_email', 'fetch_inbox', 'communication', 'read_communication', 'review_communication', 'read_attachment'],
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
    [
      'knowledge_base', 'document', 'generate_document', 'project_from_document', 'link_notebook_to_project',
      // 2026-11-10 — the ONE professional file toolset. Their derived group keys
      // are listed so `selectTools` keeps them when this register is claimed.
      'annotate_pdf', 'inspect_pdf', 'pdf', 'create_pdf', 'merge_pdf', 'split_pdf', 'rotate_pdf',
      'compare_pdf_revision', 'docx', 'edit_docx', 'export_docx_pdf', 'xlsx', 'edit_xlsx',
      'pptx', 'edit_image', 'project_document',
    ],
    [
      /skjal/iu, /skjöl/iu, /gögn/iu, /gagna/iu, /útboðsgögn/iu, /teikning/iu,
      /\bdocuments?\b/i, /\bnotebooks?\b/i, /\bsources?\b/i,
      // "spec" / "specification" / "drawing" name the documents without using
      // the word "document" — the commonest way an English user asks.
      /\bspecs?\b/i, /\bspecifications?\b/i, /\bdrawings?\b/i,
      // Explicit professional file formats. A request for a Word/Excel/
      // PowerPoint/PDF deliverable belongs to the document register even when
      // the words "report" or "plan" would otherwise claim the artifact
      // register: the product must produce a real editable file.
      /\bpdf\b/i, /\bword\b/i, /\bdocx\b/i, /\bexcel\b/i, /\bxlsx\b/i,
      /\bpowerpoint\b/i, /\bpptx\b/i, /\bspreadsheets?\b/i, /\bworkbooks?\b/i,
      /(?<!\p{L})kynning\p{L}*/iu, /(?<!\p{L})töflureikni\p{L}*/iu,
      /(?<!\p{L})vinnubók\p{L}*/iu, /(?<!\p{L})mynd\p{L}*/iu, /\bimages?\b/i,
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
  // Delivery 6 — Missions. The command patterns are the USER's request; the
  // noun is included so "hvað eru Missions?" is still a mission READ (the
  // subset keeps `list_*`/`create_mission` available) rather than falling
  // through to a register that has nothing to do with it. Being claimed also
  // makes `create_mission` droppable on unrelated narrow turns, which is the
  // point of subsetting.
  R('mission', ['mission'], [...MISSION_NOUN_PATTERNS, ...MISSION_COMMAND_PATTERNS]),
  // Delivery 5 — event watches. The command patterns are the USER's request;
  // the noun keeps "hvaða watches eru virkar?" a watch READ. Being claimed also
  // makes `watch_for_event` droppable on unrelated narrow turns, which is the
  // point of subsetting.
  R('watch', ['watch_for_event'], [...WATCH_NOUN_PATTERNS, ...WATCH_COMMAND_PATTERNS]),
  R(
    'folder',
    ['folder_list', 'folder_read_file', 'folder_write_file', 'folder_create_directory', 'folder_delete', 'folder_file_exist'],
    [/möpp/iu, /\bfolders?\b/i]
  ),
  R(
    'autonomous',
    // `toolGroupKey('autonomous_list_goals')` is `autonomous_list_goal`: the
    // verb is not at the START of the name, so it is not stripped. The GROUP
    // KEY is what the coverage guard checks, not the register id.
    ['autonomous_list_goal'],
    // READ only: proactive enablement and goal management are human controls,
    // so the model's subset must never contain a tool that changes them.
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
  // Stage 6 — durable user memory (`project_memory_assertions`, v41). Its own
  // register so "mundu þetta"/"remember this" keeps the memory tools in the
  // turn's subset. It never grants a write to the unattended loop: the memory
  // tools are NOT in `AUTONOMOUS_TOOL_WHITELIST`.
  R(
    'memory',
    ['memory', 'promote_memory', 'retract_memory'],
    [
      /(?<!\p{L})minni(?!\p{L})/iu,
      /(?<!\p{L})minnist(?!\p{L})/iu,
      /(?<!\p{L})muna(?!\p{L})/iu,
      /(?<!\p{L})munað(?!\p{L})/iu,
      /(?<!\p{L})muna\s+(?:þetta|það)(?!\p{L})/iu,
      /(?<!\p{L})varðveit(?!\p{L})/iu,
      /\bmemor(?:y|ies)\b/i,
      /\bremember\b/i,
      /\bdurable\s+memor(?:y|ies)\b/i,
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
      // R-3 — "inngangur"/"introduction" is a document section (see
      // `EDIT_STRUCTURE_PATTERNS`), so it belongs here too.
      /\b(?:section|paragraph|outline|heading|introductions?)\b/i,
      /(?<!\p{L})(?:hlut|kafl|málsgrein|efnisyfirlit|inngang)\p{L}*/iu,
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
  // The Icelandic VERB stems are NO LONGER matched here with an unbounded
  // `\p{L}*` suffix. That discovery signal is right for finding write-shaped
  // letters but wrong for ACCEPTING a command: the same letters the imperative
  // `skráðu` wears are worn by the noun `skrána`, the adjective `uppfært` and
  // the participle `merkt`, so "Sýndu mér skrána." classified as a creation.
  // Positive recognition now lives in `writeForms.ts` (bounded accepted surface
  // forms + command-position/request-frame context) and is consulted alongside
  // this list by `classifyTurn` and `hasExplicitWriteRequest`. The non-stem
  // patterns below (compositional `búðu til`, `nýtt …`, `taktu … af`,
  // the English vocabulary and `styttu`) are unchanged so no genuinely framed
  // write is lost.
  //
  // A reminder COMMAND is deliberately not a pattern here: "remind me" also
  // frames an INFORMATION question ("Can you remind me what the status is?"),
  // and pattern-only matching cannot tell the two apart. `isReminderCommand`
  // owns that distinction for both languages and is consulted by
  // `classifyTurn` / `hasExplicitWriteRequest` alongside these patterns.
  /(?<!\p{L})nýtt?(?!\p{L})\s+\p{L}+/iu,
  // "taktu <x> af <y>" — remove from a list/agenda/board. "taka" alone is far
  // too common a verb to stem ("taka mynd", "taka þátt"); this compositional
  // shape (imperative "taktu" ... "af") is what a PM actually types for it.
  /(?<!\p{L})taktu\s+\p{L}+.{0,20}\s+af(?!\p{L})/iu,
  // English. `bump`/`tick … off` verbs a 4B PM assistant sees constantly for
  // "raise priority" / "mark done" and neither stems onto anything above.
  /\b(?:create|add|make|new|update|change|set|edit|close|delete|remove|assign|move|mark|log|record|schedule|re-?baseline|reschedule|bump|tick|sync)\b/i,
  // "Register the risk …", "Record the decision …". The verb must GOVERN a
  // register noun: the bare word is also the noun ("what does the risk register
  // say?", "review the register"), and matching it authorised `create_risk` on a
  // read request. The bounded shape below is what makes it a create.
  /\b(?:register|record)\s+(?:the\s+|a\s+|an\s+|these\s+|those\s+|new\s+|all\s+)?(?:risks?|issues?|decisions?|notes?)\b/i,
  // "push the deadline (out/back)", "take it/that off (the board/list/agenda)" —
  // idiomatic English for update/remove that "push"/"take" alone would over-match.
  /\bpush\s+(?:the\s+|it\s+|that\s+)?\p{L}+(?:\s+\p{L}+){0,2}\s+(?:out|back)\b/iu,
  /\btake\s+(?:it|this|that)\s+off\b/i,
  // R-3 (Stage 6 Phase 8) — the SHORTEN family. "Styttu innganginn án þess að
  // breyta merkingu." is an EDIT, but it carried no write verb the classifier
  // knew: the only change word ("breyta") is the negated qualifier, so the turn
  // read as no-write and routed to `answer_in_chat`.
  //
  // The edit forms — imperative/infinitive/past/participle (styttu, stytta,
  // stytti, stytt, styttum, styttir) — never continue with `-r`; the comparative
  // of `stuttur` is exactly the `styttr-` family (styttri, styttra). Excluding
  // that one surface prefix keeps every edit form while a descriptive
  // "Inngangurinn er styttri." stays a non-write statement — settled on the
  // morphology, not on a phrase list that one new sentence would defeat.
  /(?<!\p{L})styt(?!t?r)\p{L}*/iu,
  /\bshorten(?:s|ed|ing)?\b/i,
  // Attaching a document to a meeting ("attach this PDF as the minutes",
  // "hengdu skjalið við fundargerðina"). Deliberately the IMPERATIVE/INFINITIVE
  // only (`hengdu`, `hengja`): `viðhengið` / `hengið` are the noun "the
  // attachment", and matching them made "Lestu viðhengið …" ("read the
  // attachment") read as a write. English is the bare verb `attach`, never
  // `attached`/`attachment` for the same reason.
  /\battach\b/i,
  /(?<!\p{L})(?:við)?heng(?:du|ja)(?!\p{L})/iu,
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
  // "Register the risk …", "Skráðu ákvörðun …". A PM's ordinary word for
  // bringing a register row into existence. Deliberately NOT the bare verb: the
  // same spelling is the noun ("the risk register"), and `register`/`record`
  // alone made "review the risk register" a create request. The verb must
  // govern a register noun directly — "register the risk", "record the
  // decision" — which is the shape that actually brings a row into existence.
  /\b(?:register|record)\s+(?:the\s+|a\s+|an\s+|these\s+|those\s+|new\s+|all\s+)?(?:risks?|issues?|decisions?|notes?)\b/i,
  // "bókaðu fund" — booking a meeting brings a new calendar entry into
  // existence; it is a create, not an update to an existing one.
  /(?<!\p{L})bóka\p{L}*/iu,
  // Attaching a document to a meeting brings a durable association into
  // existence — a create like `bættu við`, which is how the same request is
  // phrased in Icelandic ("hengdu skjalið við fundargerðina"). Imperative/
  // infinitive only, for the `viðhengið` reason above.
  /\battach\b/i,
  /(?<!\p{L})(?:við)?heng(?:du|ja)(?!\p{L})/iu,
  // Asking for a reminder brings a durable deferred commitment into existence.
  // The command/information distinction is owned by `isReminderCommand` (see
  // above) — a raw "remind me" pattern would also authorise a question.
  /\b(?:create|add|new|make)\b/i,
];

/**
 * Unambiguously changing something that ALREADY exists.
 *
 * "loka" is the one that matters: you cannot close a row that does not exist,
 * so an update verb can never legitimately reach a `create_*` tool.
 */
const UPDATE_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:loka|uppfær|breyt|merk|opna|enduropna|klára|ljúk|samþykk|hafna|hækk|lækk|hak|leiðrétt|laga|úthluta)\p{L}*/iu,
  /(?<!\p{L})set(?:ja|tu)(?!\p{L})/iu,
  /(?<!\p{L})taktu\s+\p{L}+.{0,20}\s+af(?!\p{L})/iu,
  /\b(?:update|close|change|set|mark|move|reopen|resolve|approve|reject|complete|bump|tick|correct|fix|amend|edit)\b/i,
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

// ── Reminder command vs reminder INFORMATION question ───────────────────────
//
// "Remind me to check RFI-031 on Friday." asks Atlas to CREATE a deferred
// commitment. "Can you remind me what the status is?" asks Atlas to TELL the
// user something it already knows. Both contain the frame "remind me", so a
// pattern-only write signal cannot distinguish them — and the earlier version,
// which did not try, let an information question authorise a reminder creation
// while a reminder that named an RFI authorised an RFI creation instead.
//
// The distinction is grammatical, and deterministic:
//   • after the frame, a command complement (`to`, `about`, `that`; Icelandic
//     `að`, `um`) settles a COMMAND;
//   • an interrogative before any complement (`what`, `when`, `whether`, `if`,
//     …; Icelandic `hvað`, `hvenær`, `hvort`, `ef`, …) settles a QUESTION.
//
// A negated frame ("Don't remind me about …") is not a request either; the
// shared `writeLanguage` negation window decides that, exactly as it does for
// every other write verb.
const REMINDER_FRAME_PATTERNS: RegExp[] = [
  /\bremind\s+(?:me|us)\b/giu,
  /(?<!\p{L})(?:minntu|minna\s+(?:mig|okkur))(?=\s|$)/giu,
];

/** Interrogatives that turn "remind me …" into a request for information. */
const REMINDER_QUESTION_WORD =
  /(?<!\p{L})(?:what|when|where|why|how|who|whom|whose|which|whether|if)(?!\p{L})|(?<!\p{L})(?:hvað|hvenær|hvar|hvers\s+vegna|af\s+hverju|hvernig|hver|hverjir|hverjar|hvort|ef)(?!\p{L})/iu;

/** A complement that makes the frame a request to remind about/to do something. */
const REMINDER_COMMAND_COMPLEMENT =
  /(?<!\p{L})(?:to|about|that)(?!\p{L})|(?<!\p{L})(?:að|um)(?!\p{L})/iu;

/**
 * Does this message ask Atlas to CREATE a reminder?
 *
 * The ONE answer for every consumer (`classifyTurn`, `hasExplicitWriteRequest`,
 * `writeBasis`, the chat authority). A command frame with an interrogative
 * complement, a negated frame, or no command frame at all is NOT a reminder
 * request. Deliberately reads the user's OWN words so a command inside quoted
 * content stays content.
 */
export function isReminderCommand(message: string): boolean {
  const text = ownWords(String(message ?? '')).trim();
  if (!text) return false;
  for (const occurrence of findWriteOccurrences(text, REMINDER_FRAME_PATTERNS)) {
    if (occurrence.negated) continue;
    // The clause the frame governs — never the rest of the message. A later,
    // unrelated question ("Remind me to call. What is the status?") must not
    // turn the first clause into one. The window is wider than the negation
    // reader's: a long time phrase ("next Friday afternoon after the meeting")
    // may sit between the frame and its complement, and an interrogative inside
    // that phrase is still an information question.
    const rest = clauseSuffix(text, occurrence.end, 200);
    const question = rest.search(REMINDER_QUESTION_WORD);
    const complement = rest.search(REMINDER_COMMAND_COMPLEMENT);
    if (question >= 0 && (complement < 0 || question < complement)) continue;
    return true;
  }
  return false;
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
  // An EXPLANATION question about an action — "Why did you mark this as
  // confirmed?", "What did you change?", "Af hverju merktirðu þetta?" — asks for
  // reasoning, not for a change. Without this, the quoted write verb ("mark")
  // classified the whole turn as a write. Both an interrogative opener AND a
  // past auxiliary are required, so "Create the task?" stays a request.
  if (
    /^(?:why|how|what|when|where|who|which)\s+(?:\p{L}+\s+){0,3}?(?:did|do|does|have|has|had|was|were|is|are)\b/iu.test(lead) ||
    /^(?:af\s+hverju|hvers\s+vegna)\b/iu.test(lead) ||
    /^(?:hvað|hvernig|hvenær|hvar|hver)\s+(?:\p{L}+\s+){0,3}?(?:gerðir|gerðirðu|var|voru|hefur|hafðir|merktir|lokaðir|vistaðir|stofnaðir|breyttir|uppfærðir|birtir|sendir|skráðir)/iu.test(
      lead
    )
  ) {
    return true;
  }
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

// ── Positive write intent — one deterministic concept ────────────────────────
//
// Does the user's OWN message request a change, or does its only write-shaped
// language negate, question or defer one? Before this, `classifyTurn` asked the
// raw text, so "Do not create the RFI yet." classified as `write`/`create`,
// routed to `create_canonical_records`, and — naming no register — produced an
// UNRESTRICTED write envelope. The verb was positive to the classifier while
// the sentence was a prohibition to its author.
//
// A write verb is POSITIVE only when no negation governs it. The governing
// window is local and bilingual: a negation shortly BEFORE the verb
// ("don't create", "without changing", "ekki breyta"), a trailing negation
// shortly AFTER it ("birtu þetta ekki", "create no tasks"), or a "no
// changes/updates" object immediately after it ("make no changes"). A
// "don't forget to update …" is explicitly a REQUEST, so a forget/fail word
// between the negation and the verb cancels the negation exactly as
// `capability.ts`'s document-verb prohibition already does.
//
// This is deliberately NOT a clause splicer and NOT a phrase list. The verbs
// are the same write vocabulary the classifier already carries, and the rule is
// one predicate reused by the classifier, the review-turn permission, the write
// envelope and the tool subset.

/** The write actions a negation can govern — English, common inflections. */
const WRITE_ACTION_EN =
  'create|creates|creating|created|add|adds|adding|added|append|appends|appending|appended|make|makes|making|made|generate|generates|generating|generated|new|update|updates|updating|updated|change|changes|changing|changed|modify|modifies|modifying|modified|edit|edits|editing|edited|rewrite|rewrites|rewriting|rewrote|revise|revises|revising|revised|amend|amends|amending|amended|save|saves|saving|saved|persist|persists|persisting|persisted|set|sets|setting|close|closes|closing|closed|reopen|reopens|reopening|reopened|delete|deletes|deleting|deleted|remove|removes|removing|removed|assign|assigns|assigning|assigned|move|moves|moving|moved|mark|marks|marking|marked|log|logs|logging|logged|record|records|recording|recorded|register|registers|registering|registered|schedule|schedules|scheduling|scheduled|reschedule|reschedules|rescheduling|rescheduled|re-?baseline|bump|bumps|bumping|bumped|tick|ticks|ticking|ticked|approve|approves|approving|approved|reject|rejects|rejecting|rejected|complete|completes|completing|completed|publish|publishes|publishing|published|issue|issues|issuing|issued|release|releases|releasing|released|write|writes|writing|written|wrote|build|builds|building|built|prepare|prepares|preparing|prepared|draft|drafts|drafting|drafted|compose|composes|composing|composed|insert|inserts|inserting|inserted|reorder|reorders|reordering|reordered|fix|fixes|fixing|fixed|attach|attaches|attaching|attached|link|links|linking|linked|send|sends|sending|sent|shorten|shortens|shortening|shortened';

/** The same, Icelandic — explicit forms, never a stem (`skrá` must not match `skránni`). */
const WRITE_ACTION_IS =
  'búa|búðu|búið|stofna|stofnaðu|stofnar|skrá|skráðu|skrár|skráir|skrifa|skrifaðu|bæta|bættu|bætt|bætir|bætið|breyta|breyttu|breytt|breytir|uppfæra|uppfærðu|uppfærir|loka|lokaðu|lokar|eyða|eyddu|eyðir|setja|settu|setur|setjið|færa|færðu|færir|merkja|merktu|merkir|úthluta|úthlutaðu|tengja|tengdu|tengir|hækka|hækkaðu|lækka|lækkaðu|bóka|bókaðu|bókar|vista|vistaðu|vistar|geyma|geymdu|geymir|birta|birtu|birtir|semja|semdu|byggja|byggðu|útbúa|útbúðu|gera|gerðu|skráðu|gerir|senda|sendu|sendir|samþykkja|samþykktu|samþykkir|hafna|hafnaðu|klára|kláraðu|ljúka|lauk|stytta|styttu|stytt|styttir|styttum';

const WRITE_VERB_RE = new RegExp(
  `\\b(?:${WRITE_ACTION_EN})\\b|(?<!\\p{L})(?:${WRITE_ACTION_IS})(?!\\p{L})`,
  'giu'
);

// The negation window, the clause context and the state-description evidence
// that used to live here are now the ONE shared implementation in
// `writeLanguage.ts` (`findWriteOccurrences` carries them per occurrence). This
// file keeps only the POLICY verdicts that read that evidence.

/**
 * Every positive (non-negated, non-state) occurrence of the pattern in `text`.
 *
 * Discovery and the neutral context evidence (negation, state-description,
 * clause, morphology) live in the ONE shared implementation,
 * `writeLanguage.findWriteOccurrences`. This keeps only the POLICY verdict: a
 * match counts only when no negation governs it and it is not a
 * copula-governed state description.
 */
function anyPositiveMatch(patterns: RegExp[], text: string): boolean {
  return findWriteOccurrences(text, patterns).some((o) => !o.negated && !o.stateDescription);
}

/**
 * Does the message carry a write verb that no negation governs?
 *
 * Deliberately the BROAD write vocabulary (publish, save, prepare, …), not
 * `WRITE_PATTERNS`: this answers "is there any positive change language left at
 * all", so "Do not publish the notes — publish the final report" keeps its
 * positive half. The narrower `WRITE_PATTERNS` still decides the turn's verb and
 * kind below.
 */
export function hasWriteActionLanguage(message: string): boolean {
  const text = String(message ?? '');
  for (const occurrence of findWriteOccurrences(text, [WRITE_VERB_RE])) {
    if (occurrence.negated) continue;
    // Many of these words are also ordinary nouns ("an issue", "the update",
    // "a change", "the release"). A determiner immediately before the token
    // means it is the noun, not a request — so "Don't close RFI-031; there is
    // an issue." stays a no-write turn instead of being read as a positive write
    // because of the noun.
    const pre = text.slice(Math.max(0, occurrence.start - 10), occurrence.start);
    if (/(?:^|[\s(])(?:a|an|the|this|that|these|those|any|each|every|its|our|their|his|her)\s+$/i.test(pre)) continue;
    return true;
  }
  return false;
}

/** Does the message carry a write verb that a negation DOES govern? */
function hasNegatedWriteAction(message: string): boolean {
  const text = String(message ?? '');
  return findWriteOccurrences(text, [WRITE_VERB_RE]).some((o) => o.negated);
}

// ── Persistence prohibitions — "create it, but don't save it" ────────────────
//
// 3.79.12 (adversarial review). A canonical create in Gunnars Notebook IS a
// durable row: there is no non-persisted RFI, task or risk. "Create an RFI, but
// don't save it." therefore cannot honestly create and persist the record
// anyway — the explicit persistence prohibition wins, and the turn authorises
// NO durable write. Atlas may still draft, preview or show the proposed content
// in chat, which is exactly what a `noWrite` turn leaves available; nothing new
// is persisted and no new draft state is invented.
//
// The prohibition must be told apart from a CROSS-OBJECT one: "Update the Risk
// but don't save the Task." prohibits persisting a DIFFERENT object and must
// not silence the requested Risk update. The discriminator is the object the
// persistence verb governs — a pronoun / generic record noun (or no object at
// all) is the object the message just asked to write; a named canonical
// register is a different object, and becomes a register prohibition through
// `prohibitedRegisters` instead.
//
// Deliberately NOT a second parser: it reuses the classifier's own negation
// evidence (`writeLanguage.findWriteOccurrences`) and register vocabulary
// (`REGISTERS`), so it cannot drift from `isNoWriteRequest`'s other
// prohibitions.

const PERSISTENCE_VERB_RE = new RegExp(
  `\\b(?:save|saves|saving|saved|persist|persists|persisting|persisted|store|stores|storing|stored|commit|commits|committing|committed|finali[sz]e|finali[sz]es|finali[sz]ing|finali[sz]ed)\\b|(?<!\\p{L})(?:vista|vistaðu|vistar|vistið|geyma|geymdu|geymir|geymið|festa|festu|festið)(?!\\p{L})`,
  'giu'
);

/** A pronoun whose referent is the object the message just asked to write. */
const SAME_OBJECT_PRONOUN =
  /^(?:it|that|this|these|those|them|það|þetta|þau|þær|þá|hana|hann|þessa|þessu|þessum|þeim|þennan)\b/iu;
/** A generic durable record/row noun — persistence of the requested object. */
const GENERIC_RECORD_NOUN =
  /^(?:records?|entries|entry|rows?|database\s+row|færsl\p{L}*|skráning\p{L}*)\b/iu;

/** "ekki stofna færslu" / "don't create a record" — a persistence prohibition by shape. */
const RECORD_CREATE_PROHIBITION: RegExp[] = [
  /\b(?:do\s+not|don'?t|never|without|avoid)\s+(?:\w+\s+){0,2}?(?:create|make|write|save|persist|commit)\s+(?:\w+\s+){0,2}?(?:records?|entries|entry|rows?|database\s+row)\b/i,
  /(?<!\p{L})(?:ekki|aldrei|án(?:\s+þess\s+að)?)\s+(?:\p{L}+\s+){0,2}?(?:stofna|búa\s+til|skrá|gera|vista)\s+(?:\p{L}+\s+){0,2}?(?:færsl|skráning)\p{L}*/iu,
];

export interface PersistenceProhibition {
  /** The prohibition targets the SAME object the message asks to write. */
  sameObject: boolean;
  /** Canonical registers a persistence prohibition names as a DIFFERENT object. */
  registers: Set<RegisterId>;
}

/** Does a short phrase name a canonical register (a cross-object target)? */
function registersNamedIn(phrase: string): Set<RegisterId> {
  const out = new Set<RegisterId>();
  for (const spec of REGISTERS) {
    if (spec.patterns.some((p) => p.test(phrase))) out.add(spec.id);
  }
  return out;
}

/**
 * Classify every explicit persistence prohibition in the user's OWN words.
 * Callers pass text with quoted spans already set aside (see `ownWords`).
 */
export function scanPersistenceProhibitions(text: string): PersistenceProhibition {
  const out: PersistenceProhibition = { sameObject: false, registers: new Set<RegisterId>() };
  for (const occurrence of findWriteOccurrences(text, [PERSISTENCE_VERB_RE])) {
    if (!occurrence.negated) continue;
    const after = clauseSuffix(text, occurrence.end).trim();
    const first = after.split(/\s+/).filter(Boolean)[0] ?? '';
    if (!first || SAME_OBJECT_PRONOUN.test(first) || GENERIC_RECORD_NOUN.test(after)) {
      out.sameObject = true;
      continue;
    }
    const named = registersNamedIn(after);
    if (named.size > 0) {
      for (const register of named) out.registers.add(register);
    } else {
      // An unnamed, non-register object ("don't save the draft") is the object
      // the message is about. Conservatism favours treating it as same-object:
      // a wrongly-refused write is retryable, a wrongly-persisted one is not.
      out.sameObject = true;
    }
  }
  if (RECORD_CREATE_PROHIBITION.some((re) => re.test(text))) out.sameObject = true;
  return out;
}

/**
 * The application's verdict: this message asks for NO change.
 *
 * True for a prohibition whose only write language is negated, for a question
 * about what already happened, and for an advisory/counterfactual question
 * ("Should I…?", "What would…?"). It is the one predicate the classifier, the
 * review-turn permission, the write envelope and the tool subset all read.
 */
export function isNoWriteRequest(message: string): boolean {
  // The user's OWN words control this verdict. A prohibition inside quoted
  // CONTENT ("Add this sentence: \"Don't change anything until shutdown.\"") is
  // what the user asked to WRITE, not an instruction to the app, so the quoted
  // span is set aside first — via the ONE quote reader `capability.ts` also uses.
  // A message that is entirely a quoted span keeps its text (`ownWords`).
  const text = ownWords(String(message ?? '')).trim();
  if (!text) return false;
  if (isPastActionQuestion(text)) return true;
  if (isInterrogativeNoWrite(text)) return true;
  // An explicit read-only frame is the user's own instruction: "Þetta er
  // eingöngu yfirferð", "aðeins lestur", "read only — change nothing".
  if (READ_ONLY_FENCE.some((pattern) => pattern.test(text))) return true;
  // A blanket prohibition — "Do not change anything", "ekki breyta neinu" —
  // overrides a positive write mention elsewhere in the message ("…tell me
  // which ones you would update first. Do not change anything."). "anything
  // else" is excluded: it forbids OTHER changes and leaves the named one.
  if (hasBlanketNoChangeProhibition(text)) return true;
  // A SAME-OBJECT persistence prohibition ("Create an RFI, but don't save it.")
  // forbids the durable write the create would perform. There is no
  // non-persisted canonical object to fall back to, so the prohibition wins.
  if (scanPersistenceProhibitions(text).sameObject) return true;
  return hasNegatedWriteAction(text) && !hasWriteActionLanguage(text);
}

/** An EXPLICIT read-only request — the user's own words say no change is wanted. */
const READ_ONLY_FENCE: RegExp[] = [
  // "Þetta er eingöngu yfirferð." / "aðeins lestur" / "bara greining".
  /(?<!\p{L})(?:eingöngu|aðeins|bara)\s+(?:yfirferð|lestur|greining|skoðun|ritskoðun)(?!\p{L})/iu,
  // "read only", "for review only", "analysis only".
  /\b(?:read[- ]only|review[- ]only|analysis[- ]only|for\s+(?:review|reading)\s+only)\b/i,
  // "change nothing", "make no changes".
  /\b(?:change|modify|touch|update|edit|write|create|add|delete|remove)\s+nothing\b/i,
  /\b(?:make\s+)?no\s+changes?\b/i,
];

/** "Do not change anything." / "ekki breyta neinu" — a global no-change fence. */
const BLANKET_NO_CHANGE: RegExp[] = [
  // Change verbs AND the persistence verbs: "don't save anything" is as global
  // a no-change fence as "don't change anything".
  /\b(?:do\s+not|don'?t|never|avoid|without)\b(?!\s+(?:forget|fail|neglect|hesitate|miss))(?:\s+\w+){0,3}?\s+(?:change|modify|touch|update|edit|write|create|add|append|delete|remove|make|alter|save|persist|store|commit|record|register)\b(?:\s+\w+){0,2}?\s+(?:anything|a\s+thing)(?!\s+else)\b/i,
  // "Don't save it yet." — deferring the persistence defers the durable write,
  // whatever positive verb prepared the content. Deliberately requires the
  // deferral marker: "Create an RFI, but don't save it." keeps its write intent.
  /\b(?:do\s+not|don'?t|never|avoid|without)\b(?!\s+(?:forget|fail|neglect|hesitate|miss))(?:\s+\w+){0,3}?\s+(?:save|persist|store|commit)\b(?:\s+\w+){0,3}?\s+(?:yet|for\s+now|at\s+all)\b/i,
  // "ekki skrá neitt" is the same global fence: `skrá` is how an Icelandic PM
  // says "record/register", and the live read-only turn used exactly this
  // wording. Without it, a message that also contains "búa til" kept a positive
  // write verb and the turn was routed as a write despite the explicit fence.
  /(?<!\p{L})(?:ekki|aldrei|án(?:\s+þess\s+að)?)\s+(?!gleym)(?:\p{L}+\s+){0,3}?(?:breyta|snerta|uppfæra|skrifa|eyða|bæta|gera|vista|geyma|skrá)\s+(?:\p{L}+\s+){0,2}?(?:neinu|neitt|nokkru)(?!\p{L})(?!\s+(?:öðru|annarra))/iu,
  // "ekki vista það ennþá" — the Icelandic deferral twin.
  /(?<!\p{L})(?:ekki|aldrei|án(?:\s+þess\s+að)?)\s+(?!gleym)(?:\p{L}+\s+){0,3}?(?:vista|geyma)\s+(?:\p{L}+\s+){0,3}?(?:ennþá|enn)(?!\p{L})/iu,
  // "ekki breyta neinum verkefnagögnum" — the global fence over the project's
  // data/records. Deliberately NOT a named register: "ekki breyta neinum
  // verkþáttum" forbids TASK writes and must not silence a different document
  // write the same request authorised (`writeAuthority369`).
  /(?<!\p{L})(?:ekki|aldrei)\s+(?:breyta|snerta|uppfæra|skrifa|eyða|bæta|gera|vista|geyma|skrá|stofna|búa\s+til)\s+(?:neinum|neinni|neins|nokkrum)\s+(?:verkefnagögn|gögn|upplýsing|skráning|færsl)\p{L}*/iu,
  // "framkvæmdu það ekki" — the user forbids executing the thing just
  // described. Found live on the untrusted-document turn: without this the
  // envelope stayed unrestricted and the model could create a Work Product
  // while merely reporting the injected text.
  /(?<!\p{L})(?:framkvæmdu|framkvæmið|framkvæma)\s+(?:\p{L}+\s+){0,3}?ekki(?!\p{L})/iu,
];

function hasBlanketNoChangeProhibition(message: string): boolean {
  return BLANKET_NO_CHANGE.some((p) => p.test(message));
}

/**
 * Advisory / counterfactual questions that request advice, not action.
 *
 * Only the openers that ASK rather than tell are matched. "Can you / could you /
 * will you / would you create …?" stays a REQUEST (the established UX, see
 * `isPastActionQuestion`), so a polite question-form request is never silenced.
 */
function isInterrogativeNoWrite(message: string): boolean {
  const text = String(message ?? '').trim();
  const lead = text.replace(/^(?:og|en|svo|and|but|so|ok|okay|já|nei|jæja)[,\s]+/iu, '');
  if (/^(?:should|shall|ought)\s+(?:i|we)\b/i.test(lead)) return true;
  if (/^(?:would|could|might|may)\s+(?:it|that|this|there)\b/i.test(lead)) return true;
  if (/^what\s+(?:would|if)\b/i.test(lead)) return true;
  if (/^(?:ætti|ættum|myndi|myndum|gæti|gætum)\s+(?:ég|við|það|þetta)\b/iu.test(lead)) return true;
  if (/^hvað\s+(?:myndi|ef)\b/iu.test(lead)) return true;
  // Anywhere in the message: a counterfactual explanation ("Show me how you
  // would update this.", "Tell me what you would change.").
  if (/\b(?:how|what|which)\s+(?:you|i|we|one)\s+would\b/i.test(text)) return true;
  // A question that asks WHICH / WHETHER, or asks for advice: "Which risks should
  // be updated?", "What changes should I make?", "Hvaða áhættur ættu að vera
  // uppfærðar?", "Á ég að uppfæra þetta?".
  if (/\?\s*$/.test(text)) {
    if (/\b(?:should|ought\s+to)\s+(?:be|i|we)\b/i.test(text)) return true;
    if (/(?<!\p{L})(?:ætti|ættu|ættum|myndi|myndu|gæti|gætu)(?!\p{L})/iu.test(text)) return true;
    if (/(?<!\p{L})(?:á|eigum)\s+(?:ég|við)(?!\p{L})/iu.test(text)) return true;
  }
  return false;
}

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
  // The user's own words, not the content they quoted: a write verb inside a
  // quoted span ("remember the phrase \"create an RFI\"") is content.
  const text = ownWords(String(message ?? ''));
  // A prohibition only carries a verb because it negates it.
  if (isNoWriteRequest(text)) return false;
  // The reminder COMMAND is the same one `classifyTurn` reads; an information
  // question with the same frame must not become a write request.
  if (isReminderCommand(text)) return true;
  // Delivery 6 — a Mission command ("Fylgdu X eftir", "keep on X until …") is a
  // create request. The same predicate `classifyTurn` reads keeps the two
  // verdicts from disagreeing.
  if (isMissionCommand(text)) return true;
  // Delivery 5 — a watch command ("Segðu mér þegar …", "tell me when …") is a
  // create request. The SAME predicate `classifyTurn` reads keeps the two
  // verdicts from disagreeing.
  if (isWatchCommand(text)) return true;
  // The positive Icelandic recognizer is the same one `classifyTurn` uses, so
  // the review-turn permission and the turn's verb cannot disagree about a
  // homograph ("Sýndu mér skrána." is no longer an explicit write request).
  return (
    hasPositiveWriteCommand(text) ||
    anyPositiveMatch(WRITE_PATTERNS, text) ||
    anyPositiveMatch(COMPOUND_WRITE_PATTERNS, text)
  );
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
  // A prohibition, an explanation question or an advisory question authorises
  // no write — the deterministic half `isPastActionQuestion` did not cover.
  if (isNoWriteRequest(message)) return true;
  if (hasExplicitWriteRequest(message)) return false;
  const text = String(message ?? '');
  return ANALYSIS_REQUEST_PATTERNS.some((p) => p.test(text));
}

/**
 * "Look at the last three weeks of my email and update the project."
 *
 * The mailbox is the OBJECT, and the project update is the OUTCOME — but the
 * application's contract is that mail becomes PROPOSALS a human approves, never
 * a direct canonical write. On the live 2026-11-12 G9 turn the model read the
 * mailbox, then tried `create_rfi` three times because "uppfærir svo verkefnið"
 * made the turn a write with every write tool offered; the executor refused each
 * attempt and the owner got refusal receipts instead of an answer.
 *
 * This is the deterministic boundary that stops that shape at the tool layer:
 * the review tools and the proposal surface are offered, canonical writes are
 * not, and the prompt names the one approval step.
 *
 * Narrow on purpose. A single message ("create a task from this email") is not a
 * mailbox review, and a request that never names the mailbox/window is not one
 * either.
 */
const MAILBOX_SCOPE_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:emailin|pósthólfið|pósthólfi|pósthólfið\s+mitt|mailbox|inbox)(?!\p{L})/iu,
  /\bmy\s+e-?mails?\b/i,
  /\ball\s+(?:of\s+)?(?:my\s+|the\s+)?e-?mails?\b/i,
  /(?<!\p{L})(?:\d+|þrjár|þrjú|tvær|two|three|nokkrar|several)\s+(?:vikur|vikuna|weeks?|daga|days?|mánuði|months?)\s+(?:aftur\s+í\s+tímann|back|síðan|ago)(?!\p{L})/iu,
  /(?<!\p{L})(?:síðustu|undanfarnar|last|past)\s+(?:\d+\s+)?(?:vikur|vikuna|weeks?|daga|days?)(?!\p{L})/iu,
];

const MAILBOX_REVIEW_VERBS: RegExp[] = [
  /(?<!\p{L})(?:skoða|skoðir|skoðaðu|fara\s+yfir|farið\s+yfir|farðu\s+yfir|taka\s+saman|takir\s+saman|takið\s+saman|taktu\s+saman|fara\s+í\s+gegnum|yfirferð)(?!\p{L})/iu,
  /\b(?:review|go\s+through|look\s+at|summari[sz]e|catch\s+up\s+on)\b/i,
];

export function isMailboxReviewRequest(message: string): boolean {
  const text = String(message ?? '');
  if (!text.trim()) return false;
  if (!MAILBOX_SCOPE_PATTERNS.some((p) => p.test(text))) return false;
  if (!MAILBOX_REVIEW_VERBS.some((p) => p.test(text))) return false;
  // A single-message operation ("create a task from this email") is not a
  // mailbox review. The scope patterns already exclude the singular, and this
  // keeps a mixed sentence from being misread if a broad phrase slips in.
  if (
    /(?<!\p{L})(?:þennan|þetta|þessum|this|that)\s+(?:póst|email|mail)(?!\p{L})/iu.test(text) &&
    !/(?:emailin|pósthólfið|mailbox|inbox|vikur|weeks?|daga|days?)/iu.test(text)
  ) {
    return false;
  }
  return true;
}

// ── Proposal language — propose, do not create ───────────────────────────────
//
// The Stage-3 release blocker: "Leggðu til þrjú RFI" (suggest three RFIs) is a
// PROPOSAL. Before this, the classifier had no proposal concept, the turn fell
// through to `converse` with an UNRESTRICTED write envelope, and the real model
// called `create_rfi` ×3 — the writes were refused only because the model had
// picked a frozen project. Proposal language must never itself authorise
// canonical creation.
//
// Bounded and bilingual, in the same style as every other vocabulary here: an
// explicit proposal verb plus a canonical register. Deliberately NOT a parser,
// and deliberately not fired by an analytical mention ("what RFIs might be
// needed?") — that stays an answer.

/**
 * The canonical registers `propose_canonical_records` can propose for. A durable
 * work product is NOT here: "draft an execution plan" is an artifact create, and
 * the artifact register excludes it (see `classifyTurn`).
 */
const PROPOSAL_REGISTER_BY_ID: ReadonlyMap<RegisterId, string> = new Map<RegisterId, string>([
  ['rfi', 'rfi'],
  ['risk', 'risk'],
  ['task', 'task'],
  ['deliverable', 'deliverable'],
  ['submittal', 'submittal'],
  ['transmittal', 'transmittal'],
  ['changeOrder', 'change_order'],
]);

/**
 * Explicit TASK PLAN language. A task plan is a PROPOSAL, never persistence —
 * but it must also survive the presence of the source documents it is based on:
 * "Gerðu mér verkefnaáætlun með 8 verkþáttum úr skjölunum" names documents, so
 * the artifact register is present, yet what the user wants is a reviewable
 * task plan. "Draft an execution plan" is deliberately NOT here — that is a
 * work product.
 */
const TASK_PLAN_PATTERNS: RegExp[] = [
  // "Review these requirements and prepare a project task plan" asks for a
  // reviewable plan. The plan noun is what separates it from an explicit,
  // fully-specified batch ("create these eight tasks"), which is a direct
  // authorised write. The user approves the concrete plan with "create them".
  /\b(?:prepare|prepares|preparing|build|builds|building|make|makes|making|create|creates|creating|draft|drafts|drafting|develop|develops|developing|put\s+together)\s+(?:a\s+|an\s+|the\s+|this\s+|our\s+|me\s+)?(?:\p{L}+\s+){0,2}?task[\s-]*plans?\b/iu,
  // "prepare another two-task plan" — a HYPHENATED qualifier ("two-task")
  // sits between the verb and the plan noun, which the pattern above cannot
  // consume (`\p{L}+\s+` stops at the hyphen). Measured live 2026-11-07: the
  // follow-up dependency-plan request was answered from an older proposal set.
  /\b(?:prepare|prepares|preparing|build|builds|building|make|makes|making|create|creates|creating|draft|drafts|drafting|develop|develops|developing|put\s+together)\s+(?:a\s+|an\s+|the\s+|this\s+|our\s+|me\s+)?(?:[\p{L}\d-]+\s+){0,2}?(?:[\p{L}\d]+-)?task[\s-]*plans?\b/iu,
  /\bplan\s+(?:out\s+)?(?:the\s+|these\s+|our\s+|all\s+)?(?:\p{L}+\s+){0,2}?tasks?\b/iu,
  /(?<!\p{L})(?:búðu|biddu|gerðu|undirbúðu|semdu|settu\s+saman|útbúðu)\s+(?:\p{L}+\s+){0,3}?verkþáttaáætlun\p{L}*/iu,
  /(?<!\p{L})(?:búa|búðu|gera|geraðu|setja)\s+til\s+(?:\p{L}+\s+){0,2}?áætlun\s+um\s+verkþætti/iu,
  // "Gerðu mér verkefnaáætlun með 8 verkþáttum" — the phrasing the owner actually
  // types. `verkefnaáætlun` (project plan) + an explicit task count/word is a
  // TASK PLAN, not a work product. Clause-scoped: the verb and the plan noun
  // must share the clause (the caller splits first).
  /(?<!\p{L})(?:búðu|biddu|gerðu|undirbúðu|semdu|settu\s+saman|útbúðu|búa|gera|setja)\b(?=[^.;!?\n]{0,80}?(?:verkefnaáætlun|verkþáttaáætlun|áætlun\s+(?:með|um)\s+(?:\d+\s+)?verkþætti))/iu,
];

/**
 * The proposal verbs. English requires an imperative / request shape for
 * `draft` (sentence start, a polite opener or an infinitive) so a statement
 * ("the draft RFI needs review") is not read as a request; Icelandic matches
 * the phrasings a PM actually types ("leggðu til", "gerðu tillögu að",
 * "útbúðu drög að").
 */
const PROPOSAL_PATTERNS: RegExp[] = [
  // English — the unambiguous verbs.
  /\b(?:suggest|suggests|suggesting|suggested|propose|proposes|proposing|proposed|recommend|recommends|recommending|recommended)\b/i,
  // "prepare a draft (RFI)".
  /\bprepares?\s+(?:a\s+|an\s+|the\s+|some\s+)?drafts?\b/i,
  // "draft an RFI" only as a request: sentence start, a polite opener, or the
  // infinitive after "to". "The draft RFI …" is a statement and never matches.
  /(?:^|[.!?]\s*|\b(?:please|can|could|would|will|to|help\s+me)\s+)(?:you\s+)?drafts?\b/i,
  // "show me possible …" / "give me three possible …".
  /\bshows?\s+me\s+(?:some\s+|\d+\s+|two\s+|three\s+|several\s+)?(?:possible|potential|candidate)\b/i,
  /\bgives?\s+me\s+(?:some\s+|\d+\s+|two\s+|three\s+|several\s+)?(?:possible|potential|candidate)\b/i,
  // Icelandic — "leggðu til" and its inflections.
  /(?<!\p{L})legg(?:ðu|ja|ur|jum|i)\s+(?:fram\s+)?til(?!\p{L})/iu,
  // "gerðu tillögu (að …)" / "tillaga að …".
  /(?<!\p{L})gerðu\s+(?:\p{L}+\s+){0,3}?till(?:ögu|ögur|agna)(?!\p{L})/iu,
  /(?<!\p{L})till(?:aga|ögu)\s+að(?!\p{L})/iu,
  // "gerðu drög að …" / "útbúðu drög að …" / "drög að …".
  /(?<!\p{L})(?:gerðu|útbúðu|skrifaðu|semdu|búðu)\s+(?:\p{L}+\s+){0,3}?drög(?!\p{L})/iu,
  /(?<!\p{L})drög\s+að(?!\p{L})/iu,
  // "sýndu mér möguleg …".
  /(?<!\p{L})sýndu\s+mér\s+(?:\p{L}+\s+){0,3}?möguleg\p{L}*/iu,
  // ── A TASK PLAN is a proposal, never persistence (2026-11-06) ────────────
  // Shared with `isExplicitTaskPlan`, which lets this survive a mention of the
  // source documents (an artifact-register word) without turning a work-product
  // request ("draft an execution plan") into a task plan.
  ...TASK_PLAN_PATTERNS,
];

/** Clause/sentence boundaries for the per-clause proposal test. */
const PROPOSAL_CLAUSE_SPLIT = /[.;!?\n—–]+|(?<!\p{L})(?:og|en|síðan|svo|and|but|then)(?!\p{L})/giu;

/** The registers a single clause names. */
function registersInText(text: string): Set<RegisterId> {
  const out = new Set<RegisterId>();
  for (const spec of REGISTERS) {
    if (spec.patterns.some((p) => p.test(text))) out.add(spec.id);
  }
  return out;
}

/**
 * Decide "is this a PROPOSAL request", and for which register — the ONE place
 * the question is answered.
 *
 * Deliberately CLAUSE-SCOPED: a proposal verb and a canonical register must sit
 * in the SAME clause. A long document request routinely contains the word
 * "recommended" in a heading and the word "task" elsewhere, and a whole-message
 * test read the real 6,199-char V01 survey request ("Recommended Additional
 * Information", "task") as "propose a task". The clause rule keeps an explicit
 * proposal verb attached to the register it is about, which is the bounded
 * semantics Stage 1 asks for.
 */
export function detectProposal(message: string): { proposal: boolean; register?: string } {
  const text = ownWords(String(message ?? ''));
  if (!text) return { proposal: false };
  for (const clause of text.split(PROPOSAL_CLAUSE_SPLIT)) {
    if (!clause.trim()) continue;
    if (!PROPOSAL_PATTERNS.some((p) => p.test(clause))) continue;
    const register = proposalRegisterFor(registersInText(clause));
    if (register) return { proposal: true, register };
  }
  return { proposal: false };
}

/**
 * Explicit task-plan language in the LEAD clause, even when the message also
 * names the source documents it is based on. Only the task-plan vocabulary
 * qualifies; "draft an execution plan" remains a work product.
 *
 * LEAD-ONLY is load-bearing: a multi-part project-creation request ("Create a
 * project … create a task plan, register risks, prepare a status report") is a
 * project workflow, not a proposal-only turn. Reading a later clause as the
 * lead made that request proposal-only and withheld `create_project`.
 */
function isExplicitTaskPlan(text: string): boolean {
  const lead = String(text ?? '').split(PROPOSAL_CLAUSE_SPLIT)[0] ?? '';
  return TASK_PLAN_PATTERNS.some((p) => p.test(lead));
}

/**
 * The register a proposal turn should propose for: the canonical registers the
 * message names, mapped to the proposal-set vocabulary, in REGISTERS order.
 * `undefined` when the message names none (then it is not a proposal turn).
 */
export function proposalRegisterFor(registers: Iterable<RegisterId>): string | undefined {
  const named = new Set(registers);
  for (const spec of REGISTERS) {
    if (!named.has(spec.id)) continue;
    const key = PROPOSAL_REGISTER_BY_ID.get(spec.id);
    if (key) return key;
  }
  return undefined;
}

/**
 * The FIRST write family this clause commands — create, update or delete.
 *
 * `classifyTurn.writeKind` answers for the whole message and deliberately
 * becomes `unknown` when two families appear, because a compound request must
 * not be narrowed. That is right for tool SELECTION and wrong for ONE clause's
 * authority: "Register the risk …, mitigation: complete the ground
 * investigation" carries the create verb `Register` first and the update word
 * `complete` only inside the mitigation text. The whole-message answer was
 * `unknown`, so the clause produced no create grant and a legitimate risk was
 * refused. Position within the clause is the discriminator the app can prove.
 *
 * Fail-closed: a clause with no recognised family returns undefined, and the
 * caller keeps its existing (wider) behaviour.
 */
export function leadingWriteFamily(text: string): 'create' | 'update' | 'delete' | undefined {
  const source = String(text ?? '');
  const families: Array<{ family: 'create' | 'update' | 'delete'; start: number }> = [
    ...findWriteOccurrences(source, CREATE_PATTERNS)
      .filter((o) => !o.negated)
      .map((o) => ({ family: 'create' as const, start: o.start })),
    ...findWriteOccurrences(source, UPDATE_PATTERNS)
      .filter((o) => !o.negated)
      .map((o) => ({ family: 'update' as const, start: o.start })),
    ...findWriteOccurrences(source, DELETE_PATTERNS)
      .filter((o) => !o.negated)
      .map((o) => ({ family: 'delete' as const, start: o.start })),
  ].sort((a, b) => a.start - b.start);
  return families[0]?.family;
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
  // The write verbs are read from the user's OWN words: a command inside a
  // quoted span ("Show me the text \"Create an RFI.\"") is CONTENT, not the
  // user's request (3.79.11). A message that is entirely a quoted span keeps
  // its text (`ownWords`), so a copied command still classifies.
  const ownText = ownWords(text);
  const writeText = newnessQuestion ? ownText.replace(/(?<!\p{L})(?:nýtt?|new)(?!\p{L})/giu, ' ') : ownText;

  // The one application verdict the whole runtime reads: does this message ask
  // for a change at all? A prohibition, an explanation question or an advisory
  // question is not a write, whatever verb it quotes.
  const noWrite = isNoWriteRequest(text);
  // A mailbox review is a proposal-only turn: its project changes are raised by
  // `review_communications` and applied through the one approval step. It is
  // NOT `noWrite` — the user did ask for the project to be updated — so the verb
  // and claim check keep their normal meaning while the tools and envelope
  // withhold direct canonical writes.
  const mailboxReview = isMailboxReviewRequest(text);

  // A question about the past ("Did you create the task?") is a read, whatever
  // verb it quotes. A negated write verb is not a request either.
  //
  // The Icelandic verb signal is now the bounded POSITIVE recognizer
  // (`writeForms.hasPositiveWriteCommand`: accepted surface forms in command
  // position or under a permitted request frame) alongside the framed non-stem
  // patterns. This is the intentional homograph correction: "Sýndu mér skrána."
  // (a noun), "Hvað stendur í skránni?" and "Sýndu mér uppfært skjal." are no
  // longer writes, while "Skráðu nýtt RFI." and "Vistaðu skjalið." still are.
  // A reminder COMMAND is the same deterministic frame the write basis and the
  // chat authority read. It is not a regex in `WRITE_PATTERNS` because the same
  // frame also introduces an information question, which must stay a read.
  const reminderCommand = !noWrite && isReminderCommand(writeText);
  // A MISSION command is the same deterministic frame for `create_mission`.
  // Without it the imperative "Fylgdu X eftir" carried no write language at all,
  // so no candidate, no grant and a NO_MATCHING_GRANT refusal.
  const missionCommand = !noWrite && isMissionCommand(writeText);
  // Delivery 5 — an EVENT WATCH command ("Segðu mér þegar …", "tell me when …").
  // A Mission command wins when both match: "fylgstu með X" is the stronger,
  // existing responsibility, and one clause must never mint two commitments.
  const watchCommand = !noWrite && !missionCommand && isWatchCommand(writeText);
  const isWrite =
    !noWrite && (missionCommand || watchCommand || reminderCommand || hasPositiveWriteCommand(writeText) || anyPositiveMatch(WRITE_PATTERNS, writeText));
  const isAnalyze = anyMatch(ANALYZE_PATTERNS, text);
  const isRead = anyMatch(READ_PATTERNS, text);

  // Order matters: "compare these two estimates" is analysis even though it
  // reads like a read, and "close all answered RFIs" is a write even though it
  // names a register. A write is the most consequential reading, so it wins.
  const verb: TurnVerb = isWrite ? 'write' : isAnalyze ? 'analyze' : isRead ? 'read' : 'converse';

  // Which write, when the language settles it. Both matching means a compound
  // request ("lokaðu RFI-004 og búðu til verkþátt"), which needs both verbs and
  // must NOT be narrowed — that is the safety valve on this whole idea. The
  // kind is read through the SAME negation window as the verb, so a negated
  // half does not make an otherwise single-kind request look compound.
  const wantsCreate = missionCommand || watchCommand || reminderCommand || anyPositiveMatch(CREATE_PATTERNS, writeText);
  // A watch command owns its SENTENCE. Its subordinate condition ("… er lokið",
  // "… when it is completed") contains update-shaped words that describe the
  // EVENT, not a second instruction — without this, "Segðu mér þegar X er
  // lokið" classified as create+update and `writeKind` became `unknown`. A
  // genuinely separate sentence keeps its own verbs, so a real compound
  // watch+update turn is still `unknown` and is never narrowed.
  const kindText = watchCommand ? withoutWatchSentences(writeText) : writeText;
  const wantsUpdate = anyPositiveMatch(UPDATE_PATTERNS, kindText);
  const wantsDelete = anyPositiveMatch(DELETE_PATTERNS, kindText);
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

  // ── Proposal, not canonical creation ──────────────────────────────────────
  //
  // An explicit proposal verb AND a canonical register in the SAME clause, on
  // the user's own words (see `detectProposal`). Excluded when the message names
  // a durable WORK PRODUCT (the artifact register owns "draft an execution
  // plan"), when it asks about the past ("did you suggest …"), and when it asks
  // for ADVICE rather than action ("should we propose …"). An EXPLICIT task plan
  // is exempt: it may name the source documents it is built from without
  // becoming a work product. `proposalRegister` is the register the language
  // settled, carried so the model is told which one to propose for.
  const proposalDecision =
    (!registers.has('artifact') || isExplicitTaskPlan(ownText)) &&
    !isPastActionQuestion(text) &&
    !isInterrogativeNoWrite(text)
      ? detectProposal(ownText)
      : { proposal: false as const };
  const proposal = proposalDecision.proposal;
  const proposalRegister = proposal ? proposalDecision.register : undefined;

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
    // The application's own verdict that this message asks for no change — the
    // one deterministic authority every write surface reads.
    noWrite,
    proposal,
    ...(proposalRegister ? { proposalRegister } : {}),
    ...(mailboxReview ? { mailboxReview: true } : {}),
  };
}
