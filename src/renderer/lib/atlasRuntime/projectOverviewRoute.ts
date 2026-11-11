/**
 * B2 reliability closeout — the deterministic project-overview route.
 *
 * The independent B2 verification found that the local Qwen3.5-4B did **not**
 * reliably choose `get_project_overview` for an ordinary project-status
 * question. Asked "Hvað er staðan á verkefninu …" it answered:
 *
 *     Running project pulse review … Done — Executed `project_pulse` skill …
 *
 * and no tool ran at all. The claim guard corrected the sentence afterwards,
 * but the user had already been told something false, and the deterministic
 * overview — which was exact — was never read.
 *
 * The six request shapes in the mission are not ambiguous to the application.
 * "What is overdue?" is a project-status question; "Which RFIs need attention?"
 * names a register and a state; "What changed since the previous review?" names
 * the recorded baseline. A regular expression can establish that much, so the
 * model is not asked to choose the tool for those turns. The application
 * executes the ONE read-only tool through the ONE executor and returns the
 * deterministic answer.
 *
 * **This module EXECUTES NOTHING.** It only decides. The controller owns the
 * executor call, project scope, cancellation and the review bookmark.
 *
 * ## It must NOT over-route (the final B2 review's second HIGH finding)
 *
 * The first version tested "hvað er staðan" and "what is overdue" anywhere in a
 * message that had a project page open. Three real requests were therefore
 * hijacked by the project-wide roll-up:
 *
 *     What is overdue on the B2 — Steypuvinna probe task?
 *     Hvað er staðan á bílnum?
 *     Use list_tasks to tell me what is overdue.
 *
 * None of those is a project-wide question. A register/task/document/vehicle/
 * server question must reach the model and its own tool; an explicit request for
 * another tool must never be overridden merely because the sentence also
 * contains "overdue" or "status". This classifier is therefore deliberately
 * CONSERVATIVE: when it cannot tell a project-wide question from an
 * object-specific one, it does not match and the ordinary Atlas path runs.
 *
 * ## Precedence — get_project_overview over project_pulse
 *
 * `project_pulse` is a project-page Skill (`runSkill('project_pulse')`), not a
 * chat tool. Chat has no binding for it, so a chat answer claiming to have run
 * it can never be true. For any matched project-status request — including one
 * that explicitly says "project pulse" — the deterministic `get_project_overview`
 * route wins. A bare "run the pulse" is answered with the deterministic overview
 * and says which capability produced it. There is no second implementation and
 * no fabricated skill execution.
 *
 * Pure: no IPC, no model, no store. Bilingual by construction; `\p{L}`
 * boundaries throughout, never `\b` (which is ASCII-only and never fires after
 * ð/á/ö).
 */

import type { TurnIntent } from './intent';
import type { ProjectScopeState } from './entityPreflight';

export type ProjectOverviewRequestKind =
  | 'status'
  | 'overdue'
  | 'blocking'
  | 'rfis'
  | 'changed'
  | 'priority'
  | 'briefing'
  | 'review'
  /** A broad, read-only project analysis that explicitly includes documents. */
  | 'analysis';

export interface ProjectOverviewRouteInput {
  /**
   * The operator's own INSTRUCTION half. Never a document body, never model
   * prose, never the concatenated prompt. The controller derives it with the
   * shared instruction/content boundary; a pasted note is DATA and cannot make
   * this route fire.
   */
  message: string;
  /** The turn's classified intent (see `classifyTurn`). */
  intent: TurnIntent;
  /** The project the app resolved from the operator's message, if any. */
  projectScope: ProjectScopeState;
  /** The project the surface has open, if any. */
  activeProjectId?: string;
  /** The turn already carries document material. */
  hasInlineDocument?: boolean;
}

export interface ProjectOverviewRoute {
  matched: boolean;
  kind?: ProjectOverviewRequestKind;
  /** Shown in the app log. Always names the deciding signal. */
  reason: string;
}

const NOT_ROUTED: ProjectOverviewRoute = {
  matched: false,
  reason: 'no project-wide status request',
};

/** The project nouns that make a context-free status question project-shaped. */
const PROJECT_NOUN = [
  /(?<!\p{L})verkefn\p{L}*/iu,
  /\bprojects?\b/i,
  /\bjob\b/i,
  /(?<!\p{L})framkvæmd\p{L}*/iu,
];

const STATUS_PATTERNS: RegExp[] = [
  // Icelandic — "hvað er staðan", "staðan á verkefninu", "hvernig gengur".
  /(?<!\p{L})(?:hvað|hver)\s+er\s+(?:staðan|staða)(?!\p{L})/iu,
  /(?<!\p{L})staðan?\s+(?:á|í|hjá)\s+(?:verkefninu|þessu|því)(?!\p{L})/iu,
  /(?<!\p{L})hvernig\s+(?:gengur|gengur\s+með|gengur\s+verkefnið)(?!\p{L})/iu,
  // English — "what is the project status", "status of the project",
  // "how is the project going". The project noun is REQUIRED: "what is the
  // status of the server?" is not a project-status question.
  /\b(?:what(?:'s|\s+is)|how\s+is)\s+(?:the\s+)?project\s+status\b/i,
  /\bproject\s+status\b/i,
  /\bstatus\s+of\s+(?:the\s+)?(?:project|job)\b/i,
  /\bhow\s+is\s+(?:the\s+)?(?:project|job)\s+(?:going|doing)\b/i,
];

const OVERDUE_PATTERNS: RegExp[] = [
  // Icelandic — "hvað er á eftir", "komið fram yfir tíma", "í seinkun",
  // "hvað er orðið seint".
  /(?<!\p{L})hvað\s+er\s+(?:á\s+eftir|komið\s+fram\s+yfir|útrunnið|í\s+seinkun|yfir\s+tíma)(?!\p{L})/iu,
  /(?<!\p{L})hvað\s+er\s+(?:orðið\s+)?seint(?!\p{L})/iu,
  /(?<!\p{L})hvaða\s+\p{L}+\s+(?:eru|er)\s+(?:á\s+eftir|yfir\s+tíma|í\s+seinkun)(?!\p{L})/iu,
  // English.
  /\bwhat(?:'s|\s+is|\s+are)\s+overdue\b/i,
  /\bwhat\s+is\s+(?:past\s+due|late)\b/i,
  /\bwhich\s+(?:tasks?|items?|deliverables?|rfis?|milestones?)\s+(?:are\s+)?overdue\b/i,
];

const BLOCKING_PATTERNS: RegExp[] = [
  // Icelandic — "hvað er að tefja framgang", "hvað blokkar framgang",
  // "hvað er í vegi". The object must be project progress; a bare "hvað er að
  // tefja" can be about anything.
  /(?<!\p{L})hvað\s+(?:er\s+að\s+)?(?:tefja|tefur)\s+(?:framgang|verkefnið|næsta\s+áfanga)(?!\p{L})/iu,
  /(?<!\p{L})hvað\s+(?:blokkar|hindrar)\s+(?:framgang|verkefnið|næsta\s+áfanga)(?!\p{L})/iu,
  /(?<!\p{L})hvað\s+er\s+í\s+vegi(?!\p{L})/iu,
  // English — the required form, plus the explicit blocked-item form. A bare
  // "what is blocking the deployment?" is not routed.
  /\bwhat(?:'s|\s+is)\s+(?:blocking|holding\s+up)\s+(?:progress|the\s+project|the\s+next\s+phase)\b/i,
  /\bwhich\s+(?:tasks?|items?|deliverables?)\s+(?:are\s+)?blocked\b/i,
];

const RFI_PATTERNS: RegExp[] = [
  // Icelandic — "hvaða fyrirspurnir þurfa athygli", "hvaða RFI eru ósvöruð".
  /(?<!\p{L})hvaða\s+(?:fyrirspurn\p{L}*|upplýsingabeiðn\p{L}*|beiðn\p{L}*)\s+(?:þurfa|þarf|eru|er)\s+(?:athygli|svör|ósvarað\p{L}*|opin\p{L}*)(?!\p{L})/iu,
  /(?<!\p{L})hvaða\s+rfis?\s+(?:þurfa|þarf|eru|er)\s+(?:athygli|svör|ósvarað\p{L}*|opin\p{L}*)(?!\p{L})/iu,
  // English — "which RFIs need attention", "what RFIs require a response".
  /\bwhich\s+rfis?\s+(?:need|needs|require|requires|are\s+awaiting)\b/i,
  /\bwhat\s+rfis?\s+(?:need|needs|require|requires|are\s+awaiting)\b/i,
  /\bwhich\s+(?:information\s+requests?|rfi\s+requests?)\s+(?:need|require)\b/i,
];

const CHANGED_PATTERNS: RegExp[] = [
  // Icelandic — "hvað breyttist síðan síðasta yfirlit", "hvað er nýtt síðan".
  // A bare "hvað breyttist síðan í gær" is a different question; the recorded
  // baseline is not yesterday's, so it is deliberately not routed.
  /(?<!\p{L})hvað\s+(?:hefur\s+)?breyst\s+síðan\s+(?:síðasta|seinasta)\s+(?:yfirlit|yfirferð|skoðun)(?!\p{L})/iu,
  /(?<!\p{L})hvað\s+er\s+(?:nýtt|breytt)\s+síðan\s+(?:síðasta|seinasta)\s+(?:yfirlit|yfirferð|skoðun)(?!\p{L})/iu,
  /(?<!\p{L})síðan\s+(?:síðasta|seinasta)\s+(?:yfirlit|yfirferð|skoðun)(?!\p{L})/iu,
  // English — "what changed since the previous/last review".
  /\bwhat(?:'s|\s+has|\s+have)\s+changed\s+since\s+(?:the\s+)?(?:previous|last)\s+(?:review|overview|check)\b/i,
  /\bwhat\s+changed\s+since\s+(?:the\s+)?(?:previous|last)\s+(?:review|overview|check)\b/i,
];

const PRIORITY_PATTERNS: RegExp[] = [
  // Icelandic — "hverju ætti ég að forgangsraða næst", "hvað á ég að gera
  // næst í verkefninu".
  /(?<!\p{L})hverju\s+(?:á|ætti)\s+(?:ég|við)\s+að\s+forgangsraða(?!\p{L})/iu,
  /(?<!\p{L})hvað\s+(?:á|ætti)\s+(?:ég|við)\s+að\s+gera\s+næst\s+(?:í|fyrir)\s+(?:verkefninu|þessu)(?!\p{L})/iu,
  /(?<!\p{L})hvað\s+er\s+mikilvægast\s+(?:næst|núna)(?!\p{L})/iu,
  // English.
  /\bwhat\s+should\s+(?:i|we)\s+prioriti[sz]e\b/i,
  /\bwhat\s+should\s+(?:i|we)\s+(?:do|focus\s+on)\s+next\s+(?:on|for|in)\s+(?:the\s+)?(?:project|job)\b/i,
];

/**
 * ONE ATLAS Increment 1B — the deterministic BRIEFING shapes.
 *
 * These are additive: they only route when the operator explicitly asks for a
 * complete briefing/full overview, or uses the composite Icelandic wording. A
 * plain status question keeps its existing six kinds. The purpose is to reach
 * the SAME `get_project_overview` tool with `mode: 'briefing'`, never to invent
 * a second project-intelligence path.
 */
const BRIEFING_PATTERNS: RegExp[] = [
  /\b(?:give\s+me\s+)?(?:a\s+)?(?:complete|full|comprehensive|detailed)\s+(?:project\s+)?briefing\s+(?:on|for|about)\b/i,
  /\bbrief\s+me\s+(?:on|about|for)\b/i,
  /\b(?:give\s+me\s+)?(?:a\s+)?(?:complete|full|comprehensive|detailed)\s+(?:project\s+)?overview\s+of\b/i,
  /\b(?:complete|full|comprehensive)\s+briefing\s+(?:on|for|about)\b/i,
  // Icelandic — "Gefðu mér heildaryfirlit yfir verkefni X",
  // "Gefðu mér heildstæða samantekt á verkefni X".
  /(?<!\p{L})gefðu\s+mér\s+(?:heildar)?yfirlit(?:\s+yfir)?(?!\p{L})/iu,
  /(?<!\p{L})gefðu\s+mér\s+heildstæð\p{L}*\s+samantekt(?:\s+(?:á|af|fyrir))?(?!\p{L})/iu,
  /(?<!\p{L})heildaryfirlit\s+yfir(?!\p{L})/iu,
  /(?<!\p{L})heildstæð\p{L}*\s+samantekt\s+(?:á|af|fyrir)(?!\p{L})/iu,
];

/**
 * Composite wording — "Hvað er ólokið og hverju þarf ég að sinna næst í verkefni
 * X?" asks for both the open work and the next action in ONE turn. Both halves
 * must be present; either alone keeps its existing kind (or is left to the
 * model).
 */
const COMPOSITE_BRIEFING_PATTERNS: RegExp[] = [
  /(?=[\s\S]*(?:hvað\s+er\s+ólokið|hvað\s+er\s+opið))(?=[\s\S]*(?:þarf\s+ég\s+að\s+sinna|hverju\s+þarf\s+ég|hvað\s+á\s+ég\s+að\s+gera\s+næst))/iu,
  /\bwhat(?:'s|\s+is)\s+(?:still\s+)?open\b[\s\S]*\bwhat\s+should\s+(?:i|we)\s+do\s+next\b/i,
];

/**
 * An ARTIFACT/document-authoring request is never a briefing read. The write
 * gate already refuses most of these, but a request can phrase a document as a
 * "complete briefing" and still be a work product; naming a document noun is
 * the deterministic signal that it must not be hijacked here.
 */
const ARTIFACT_AUTHORING_PATTERNS: RegExp[] = [
  /\b(?:write|create|draft|make|generate|produce|compose)\b[^.!?\n]{0,100}\b(?:report|document|memo|deck|presentation|briefing\s+document|written\s+(?:briefing|report)|work\s+product|artifact)\b/i,
  /(?<!\p{L})(?:skrifa\p{L}*|búðu|bua?ðu|gerðu|framleiddu|smiðaðu|útbúðu)\b[^.!?\n]{0,100}(?:skýrsl\p{L}*|skjal\p{L}*|greinargerð\p{L}*|ritgerð\p{L}*|vinnuskjal\p{L}*|afurð)(?!\p{L})/iu,
];

/**
 * ONE ATLAS Increment 1C — the deterministic REVIEW shapes.
 *
 * A review asks the application to examine the recorded meetings, tasks and
 * commitments together and report what appears unresolved. That is a different
 * capability from a briefing (a summary), so it gets its own kind and its own
 * tool mode. Additive: every existing six shapes and the 1B briefing shapes are
 * unchanged underneath.
 *
 * The patterns require a PROJECT noun or a PLURAL register aggregate. A review
 * of one document ("review the lift-pit report") does not match here, and the
 * review-specific document guard below refuses a document noun even when the
 * word "project" also appears.
 */
const REVIEW_PATTERNS: RegExp[] = [
  // English — "<review verb> … <project / plural registers>".
  /\b(?:review|analyse|analyze|assess|audit)\b[^.!?\n]{0,120}\b(?:project|meetings?|meeting\s+minutes|tasks?|commitments?|correspondence|communications)\b/i,
  /\bwhat(?:'s|\s+is|\s+are)\s+(?:still\s+)?(?:unresolved|outstanding|missing)\b[^.!?\n]{0,80}\b(?:project|meetings?|tasks?|commitments?|follow-?ups?)\b/i,
  /\b(?:find|identify|list|show)\b[^.!?\n]{0,40}\b(?:unresolved|missing|outstanding)\s+(?:actions?|items?|follow-?ups?|commitments?|tasks?)\b/i,
  /\bwhat\s+(?:important\s+)?follow-?ups?\s+(?:are\s+)?missing\b/i,
  /\bwhich\s+(?:actions?|items?|follow-?ups?)\s+(?:are\s+)?(?:missing|unresolved|outstanding)\b/i,
  // Icelandic — "Farðu yfir verkefni X og finndu óleyst mál",
  // "Greindu fundargerðir og verkefnaskrá í verkefni X",
  // "Hvað vantar að fylgja eftir í verkefni X?", "Hvað er óleyst í verkefni X?".
  /(?<!\p{L})(?:farðu|farið|fara)\s+yfir\s+(?:verkefni|fundargerðir|verkefnaskrá|verkþætti|samskipti)(?!\p{L})/iu,
  /(?<!\p{L})(?:greindu|greinið|greina)\s+(?:fundargerðir|verkefnaskrá|verkefnið|verkefni|verkþætti|samskipti|skuldbindingar)(?!\p{L})/iu,
  /(?<!\p{L})hvað\s+vantar\s+að\s+fylgja\s+eftir(?!\p{L})/iu,
  /(?<!\p{L})hvað\s+er\s+(?:enn\s+)?óleyst(?!\p{L})/iu,
  /(?<!\p{L})(?:finndu|finnið|greindu)\s+(?:óleyst\s+mál|hvað\s+vantar)(?!\p{L})/iu,
];

/**
 * ONE ATLAS — a BROAD, READ-ONLY PROJECT ANALYSIS.
 *
 * The owner's real request named the project's registers, meetings AND the
 * documents in every linked Notebook, and asked for a professional status
 * analysis. That is broader than the existing `review` shape (which deliberately
 * refuses a document noun) and it is not a write. It is settled here, before the
 * meeting-review routes, so "nýjustu fundargerðir" cannot turn a whole-project
 * analysis into a handoff for ONE meeting.
 *
 * Conservative by construction: at least TWO project evidence sources must be
 * named, plus either an explicit analysis/review depth or a document scope with a
 * status question. "Review the lift-pit report" names one source and does not
 * match; "what is the status of the server?" names none.
 */
const ANALYSIS_SOURCE_PATTERNS: RegExp[] = [
  /(?<!\p{L})verkefnaskr\p{L}*/iu,
  /(?<!\p{L})verkefn\p{L}*/iu,
  /(?<!\p{L})verkþ(?:á|æ)tt\p{L}*/iu,
  /(?<!\p{L})áhætt\p{L}*/iu,
  /(?<!\p{L})fundargerð\p{L}*/iu,
  /(?<!\p{L})skj(?:al|öl)\p{L}*/iu,
  /(?<!\p{L})gögn\p{L}*|(?<!\p{L})gagna\p{L}*/iu,
  /\bnotebooks?\b/i,
  /\bprojects?\b/i,
  /\btasks?\b/i,
  /\brisks?\b/i,
  /\bmeetings?\b/i,
  /\bdocuments?\b/i,
];
const ANALYSIS_DEPTH =
  /(?<!\p{L})(?:ítarlega|heildar\p{L}*|stöðumat|yfirferð|djúp\p{L}*|greindu|greinið|greina)(?!\p{L})|\b(?:analysis|analyse|analyze|assess|assessment|audit|deep|comprehensive|review)\b/iu;
const ANALYSIS_DOCUMENTS =
  /(?<!\p{L})(?:skj(?:al|öl)\p{L}*|gögn\p{L}*|gagna\p{L}*)(?!\p{L})|\b(?:documents?|notebooks?)\b/iu;
const ANALYSIS_STATUS =
  /(?<!\p{L})(?:staða|staðan|stöðumat|yfirlit)(?!\p{L})|\b(?:status|overview|briefing)\b/iu;

function analysisSourceCount(text: string): number {
  return ANALYSIS_SOURCE_PATTERNS.reduce((count, pattern) => count + (pattern.test(text) ? 1 : 0), 0);
}

function isBroadProjectAnalysis(text: string): boolean {
  // A broad ANALYSIS is the DOCUMENT-INCLUSIVE shape. An ordinary project
  // review ("review the meetings, tasks and commitments") keeps the existing
  // `review` route and its meaning; only a request that also reaches into the
  // linked Notebooks needs the wider, document-led analysis.
  if (!ANALYSIS_DOCUMENTS.test(text)) return false;
  const sources = analysisSourceCount(text);
  if (sources < 3) return false;
  return ANALYSIS_DEPTH.test(text) || ANALYSIS_STATUS.test(text);
}

/**
 * A document noun makes the request a document question, not a project review.
 * Applied to the review kind only: a briefing can legitimately be asked for
 * "from the documents", and the existing guard already handles it there. A
 * broad ANALYSIS deliberately includes documents and does not pass this gate.
 *
 * The meeting-minutes REGISTER is deliberately absent: reviewing "fundargerðir"
 * is reviewing the register the review exists for. Every actual document noun —
 * drawings, tender documents, spreadsheets, files — is present, so "review the
 * project according to the drawings" is not hijacked.
 */
const REVIEW_DOCUMENT_OBJECT =
  /\b(?:report|documents?|spec|specification|drawings?|pdf|memo|deck|presentation|draft)\b|(?<!\p{L})(?:skýrsl\p{L}*|skjöl?\p{L}*|gögn\p{L}*|gagna\p{L}*|teikning\p{L}*|útboð\p{L}*|verðskrá\p{L}*|verkskrá\p{L}*|greinargerð\p{L}*|ritgerð\p{L}*|vinnuskjal\p{L}*|afurð)(?!\p{L})/iu;

/**
 * An EXPLICIT request for a model interpretation of the review. The deterministic
 * review is the default and needs no model; only wording that asks for AI/model
 * interpretation enables the optional step. This is a deterministic signal, not
 * a judgement about how good the model is.
 */
const REVIEW_AI_PATTERNS: RegExp[] = [
  /\b(?:with|using)\s+(?:an?\s+)?(?:ai|a\.i\.|the\s+model|the\s+cloud\s+model)\b/i,
  /\bai\s+(?:analysis|interpretation)\b/i,
  /\b(?:interpret|deep\s+analysis|model\s+analysis)\b/i,
  /(?<!\p{L})með\s+(?:ai|gervigreind)(?!\p{L})/iu,
  /(?<!\p{L})(?:ai|gervigreindar)\s+(?:greining|greiningu|túlkun)(?!\p{L})/iu,
  /(?<!\p{L})(?:túlkaðu|túlkið|djúpgreining)(?!\p{L})/iu,
];

export function wantsProjectReviewAnalysis(message: string): boolean {
  const text = String(message ?? '');
  if (!text) return false;
  return REVIEW_AI_PATTERNS.some((pattern) => pattern.test(text));
}

/** A deictic project reference may use the project the surface has open. */
const BRIEFING_DEICTIC =
  /(?<!\p{L})(?:þetta\s+verkefni|þessu\s+verkefni|verkefninu)(?!\p{L})|\b(?:this|the\s+current|the\s+open)\s+(?:project|job)\b/iu;

/**
 * An EXPLICIT request to run the project-page Pulse Skill. It routes to the
 * deterministic overview, never to a fabricated skill execution (see the module
 * doc's precedence rule).
 */
const PULSE_PATTERNS: RegExp[] = [
  /\b(?:run|start|execute|do)\s+(?:a\s+|the\s+)?project\s*pulse\b/i,
  /(?<!\p{L})(?:keyrðu|hleyptu|framkvæmdu|keyra)\s+(?:project\s*)?púls(?!\p{L})/iu,
  // Mixed wording is ordinary in this app: an Icelandic verb with the English
  // skill id ("Keyrðu project pulse") is exactly what the failed native turn
  // said. Both verbs and both nouns are accepted.
  /(?<!\p{L})(?:keyrðu|hleyptu|framkvæmdu|keyra)\s+(?:project\s*)?pulse\b/iu,
  /\b(?:run|start|execute|do)\s+(?:a\s+|the\s+)?project\s*púls(?!\p{L})/iu,
];

/**
 * A tool name the operator explicitly asked for. A tool-shaped token is a
 * snake_case identifier with a known verb prefix — exact tool ids such as
 * `list_tasks`, `list_rfis`, `check_schedule`, `search_knowledge_base`. A
 * backticked identifier is accepted whatever its prefix, because a user who
 * quotes a tool id means that tool.
 *
 * Matching the NAME (not a synonym) is what makes "use list_tasks" reliable;
 * the previous version intercepted that request because the sentence also
 * contained "overdue".
 */
const TOOL_NAME_TOKEN =
  /(?<![\p{L}\p{N}_])(?:list|get|search|check|read|show|summarize|compare|reconcile|fetch|review|find|lookup|run|create|update|delete|edit|publish|link|add|sync|export|generate|whats|analyze|analyse|reschedule)_[a-z][a-z0-9_]*(?![\p{L}\p{N}_])/giu;
const BACKTICK_TOKEN = /`([a-z][a-z0-9_]{2,})`/giu;

/**
 * Object-specific questions. These are NOT project-wide status questions even
 * when they contain "status"/"overdue":
 *
 *   • a determiner followed by a task/document/report/vehicle/server noun
 *     ("the B2 — Steypuvinna probe task", "the lift-pit report", "the server");
 *   • an Icelandic definite/specific form of the same objects ("bílnum",
 *     "skjalið", "fundinum", "áhættunni").
 *
 * The project itself is deliberately absent: "the project status" and
 * "staðan á verkefninu" are exactly the shapes this route exists for. Plural
 * register nouns are also absent, so "which tasks are overdue" and "which RFIs
 * need attention" keep their project-wide meaning.
 */
const EN_OBJECT_NOUN =
  '(?:task|to-?do|note|document|doc|report|rfi|request\\s+for\\s+information|risk|change\\s*order|submittal|transmittal|deliverable|meeting|event|milestone|interface|bidder|package|contact|email|message|server|deployment|database|system|service|application|app|website|network|pipeline|vehicle|car|truck|machine|file|folder|photo|invoice|payment)';
const EN_OBJECT_SPECIFIC = new RegExp(
  `\\b(?:the|this|that|a|an|my|our|your|their|its)\\b[^.!?;\\n]{0,80}?\\b${EN_OBJECT_NOUN}\\b`,
  'iu'
);
const IS_OBJECT_SPECIFIC =
  /(?<!\p{L})(?:bíl\p{L}*|þjón\p{L}*|skjal\p{L}*|skýrsl\p{L}*|fund\p{L}*|póst\p{L}*|vél\p{L}*|tölv\p{L}*|kerfi\p{L}*|gagnagrunn\p{L}*|netkerfi\p{L}*|vef\p{L}*|forrit\p{L}*|þjónust\p{L}*|verkþ(?:á|æ)tt(?:ur|inn|i|inum|arins|sins)?|fyrirspurn(?:ina|inni|arinnar)|áhætt(?:una|unni|unnar)|breyting(?:una|unni|unnar)|afurð(?:ina|inni|arinnar)|samning(?:inn|inum|sins)|reikning\p{L}*|greiðsl\p{L}*)(?!\p{L})/iu;

/** A quoted phrase is a NAME unless it is the project the app already resolved. */
const QUOTED_SPAN = /["“”„'][^"“”„']{3,120}["“”„']/u;

function any(patterns: RegExp[], text: string): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

function kindOf(message: string): ProjectOverviewRequestKind | null {
  // Order is deliberate: a broad, document-inclusive analysis is the widest
  // question; a review is the next widest and subsumes summarising it; then the
  // 1B briefing (which subsumes the narrower status shapes); then the six
  // existing shapes.
  if (isBroadProjectAnalysis(message)) return 'analysis';
  if (any(REVIEW_PATTERNS, message)) return 'review';
  if (any(BRIEFING_PATTERNS, message) || any(COMPOSITE_BRIEFING_PATTERNS, message)) {
    return 'briefing';
  }
  if (any(CHANGED_PATTERNS, message)) return 'changed';
  if (any(RFI_PATTERNS, message)) return 'rfis';
  if (any(BLOCKING_PATTERNS, message)) return 'blocking';
  if (any(OVERDUE_PATTERNS, message)) return 'overdue';
  if (any(PRIORITY_PATTERNS, message)) return 'priority';
  if (any(STATUS_PATTERNS, message)) return 'status';
  if (any(PULSE_PATTERNS, message)) return 'status';
  return null;
}

function kindReason(kind: ProjectOverviewRequestKind): string {
  switch (kind) {
    case 'status':
      return 'the message asks for the project status';
    case 'overdue':
      return 'the message asks what is overdue';
    case 'blocking':
      return 'the message asks what is blocking progress';
    case 'rfis':
      return 'the message asks which RFIs need attention';
    case 'changed':
      return 'the message asks what changed since the previous review';
    case 'priority':
      return 'the message asks what to prioritise next';
    case 'briefing':
      return 'the message asks for a complete project briefing';
    case 'review':
      return 'the message asks for an evidence-grounded project review';
    case 'analysis':
      return 'the message asks for a broad, read-only project analysis including its documents';
  }
}

/**
 * Every tool-shaped id the operator explicitly named.
 *
 * Exported so the meeting-task route (Increment 1D) uses the SAME detector
 * instead of a second hand-written tool-name regex — an explicit request for a
 * tool must never be overridden by two classifiers that could disagree.
 */
export function explicitToolNames(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(TOOL_NAME_TOKEN)) names.add(match[0].toLowerCase());
  for (const match of text.matchAll(BACKTICK_TOKEN)) names.add(match[1].toLowerCase());
  return [...names];
}

function hasNonProjectQuote(text: string, projectName?: string): boolean {
  const match = QUOTED_SPAN.exec(text);
  if (!match) return false;
  const quoted = match[0].replace(/^["“”„']|["“”„']$/g, '').trim().toLowerCase();
  const project = String(projectName ?? '').trim().toLowerCase();
  if (project && quoted === project) return false;
  return true;
}

/**
 * The app already resolved this project from the operator's message. A status
 * phrase that NAMES it is project-wide even when it does not also say the word
 * "project": "What is the status of Alpha B2 Native?".
 *
 * This is an exact containment test on the trusted project label — not a guess
 * at a name, and not a pattern that can fire for "the server". A name shorter
 * than three characters is not used as a signal (a one-letter project would
 * match half the language).
 */
function mentionsProjectName(text: string, projectScope: ProjectScopeState): boolean {
  if (projectScope?.kind !== 'trusted') return false;
  const name = String(projectScope.projectName ?? '').trim().toLowerCase();
  if (name.length < 3) return false;
  return text.toLowerCase().includes(name);
}

const STATUS_WORD = /(?<!\p{L})(?:status|staða|staðan)(?!\p{L})/iu;

/**
 * Decide whether this turn is one of the six deterministic project-status
 * shapes. The answer is `matched: false` unless every safety gate passes.
 *
 * Deliberately narrow:
 *   • an explicit request for a DIFFERENT tool is never overridden;
 *   • an object-specific question (a named task/document/vehicle/server) is not
 *     a project-wide question;
 *   • a WRITE turn is never routed (the write's own authority owns it);
 *   • a document turn is never routed (the documents are the subject);
 *   • a turn naming a specific row reference (RFI-031, CO-7) is never routed —
 *     that is a register question, not a project-wide roll-up;
 *   • with no project context at all (no active project, no project named, and
 *     no project noun in the message) a generic "what is overdue?" is left to
 *     the model rather than prompting a project choice out of nowhere.
 */
export function classifyProjectOverviewRequest(
  input: ProjectOverviewRouteInput
): ProjectOverviewRoute {
  const message = String(input.message ?? '').trim();
  if (!message) return NOT_ROUTED;

  const namedTools = explicitToolNames(message);
  const explicitOverview = namedTools.includes('get_project_overview');
  const otherTool = namedTools.find((name) => name !== 'get_project_overview');
  if (otherTool) {
    return {
      matched: false,
      reason: `the message explicitly asks for the ${otherTool} tool`,
    };
  }

  // A status phrase that names the trusted project is project-wide even when
  // the sentence does not repeat the word "project". The object-specific guard
  // below still applies, so this cannot turn "status of the Alpha task" into a
  // roll-up.
  const namesTrustedProjectInStatus =
    STATUS_WORD.test(message) && mentionsProjectName(message, input.projectScope);
  const kind =
    kindOf(message) ?? (explicitOverview || namesTrustedProjectInStatus ? 'status' : null);
  if (!kind) return NOT_ROUTED;

  if (input.intent.verb === 'write') {
    return { matched: false, reason: 'a write turn is not a project-status read' };
  }
  if (input.hasInlineDocument || (input.intent.needsDocuments && kind !== 'review' && kind !== 'analysis')) {
    return { matched: false, reason: 'a document turn is not a project-status read' };
  }
  if (input.intent.references.length > 0) {
    return {
      matched: false,
      reason: `the message names a specific row (${input.intent.references.join(', ')})`,
    };
  }

  if (kind === 'briefing') {
    if (any(ARTIFACT_AUTHORING_PATTERNS, message)) {
      return {
        matched: false,
        reason: 'the request asks for a document/work product, not a project briefing',
      };
    }
    if (input.projectScope?.kind === 'ambiguous') {
      return {
        matched: false,
        reason: 'the project reference is ambiguous, so a briefing is not started',
      };
    }
    if (input.projectScope?.kind === 'explicit_unresolved') {
      return {
        matched: false,
        reason: 'the named project did not resolve, so a briefing is not started',
      };
    }
    const trusted = input.projectScope?.kind === 'trusted';
    const deicticActive =
      !!String(input.activeProjectId ?? '').trim() && BRIEFING_DEICTIC.test(message);
    if (!trusted && !deicticActive) {
      return {
        matched: false,
        reason: 'a briefing needs a securely resolved project',
      };
    }
  }

  if (kind === 'review') {
    // A review reads the PROJECT, never a document. A document noun (or a
    // document-authoring verb) means the request is about that material.
    if (any(ARTIFACT_AUTHORING_PATTERNS, message) || REVIEW_DOCUMENT_OBJECT.test(message)) {
      return {
        matched: false,
        reason: 'the request names a document/work product, so it is not a project review',
      };
    }
    if (input.projectScope?.kind === 'ambiguous') {
      return {
        matched: false,
        reason: 'the project reference is ambiguous, so a project review is not started',
      };
    }
    if (input.projectScope?.kind === 'explicit_unresolved') {
      return {
        matched: false,
        reason: 'the named project did not resolve, so a project review is not started',
      };
    }
    const trusted = input.projectScope?.kind === 'trusted';
    const deicticActive =
      !!String(input.activeProjectId ?? '').trim() && BRIEFING_DEICTIC.test(message);
    if (!trusted && !deicticActive) {
      // No cross-project fallback and no guess: a review is project-wide, so it
      // needs a project the app resolved, not one the model could pick.
      return {
        matched: false,
        reason: 'a project review needs a securely resolved project',
      };
    }
  }

  if (kind === 'analysis') {
    // The analysis INCLUDES the project's documents, so the review's document
    // guard deliberately does not apply. It is still a READ: a document-authoring
    // verb means the user wants that document produced, not an analysis.
    if (any(ARTIFACT_AUTHORING_PATTERNS, message)) {
      return {
        matched: false,
        reason: 'the request asks for a document/work product, not a project analysis',
      };
    }
    if (input.projectScope?.kind === 'ambiguous') {
      return {
        matched: false,
        reason: 'the project reference is ambiguous, so a project analysis is not started',
      };
    }
    if (input.projectScope?.kind === 'explicit_unresolved') {
      return {
        matched: false,
        reason: 'the named project did not resolve, so a project analysis is not started',
      };
    }
    const trusted = input.projectScope?.kind === 'trusted';
    const deicticActive =
      !!String(input.activeProjectId ?? '').trim() && BRIEFING_DEICTIC.test(message);
    if (!trusted && !deicticActive) {
      return {
        matched: false,
        reason: 'a project analysis needs a securely resolved project',
      };
    }
  }

  // An explicit `get_project_overview` request is the operator choosing this
  // capability; the object-specific guard must not second-guess it. A review is
  // project-wide BY ITS OWN PATTERNS (a project noun or a plural register
  // aggregate) and has already refused a document noun above, so the singular
  // object guard — whose purpose is to stop a status question about ONE row being
  // widened — does not apply to it.
  if (!explicitOverview) {
    if (kind !== 'review' && kind !== 'analysis' && any([EN_OBJECT_SPECIFIC, IS_OBJECT_SPECIFIC], message)) {
      return {
        matched: false,
        reason: 'the question is about a specific object, not the project as a whole',
      };
    }
    if (
      hasNonProjectQuote(
        message,
        input.projectScope?.kind === 'trusted' ? input.projectScope.projectName : undefined
      )
    ) {
      return {
        matched: false,
        reason: 'the message names a specific quoted object, not the project as a whole',
      };
    }
  }

  const hasProjectContext =
    input.projectScope?.kind !== 'none' ||
    !!String(input.activeProjectId ?? '').trim() ||
    any(PROJECT_NOUN, message);
  if (!hasProjectContext) {
    return {
      matched: false,
      reason: 'no project context — a generic question is left to the model',
    };
  }

  const pulse = any(PULSE_PATTERNS, message);
  return {
    matched: true,
    kind,
    reason:
      (explicitOverview
        ? 'the message explicitly asks for get_project_overview'
        : kindReason(kind)) +
      (pulse
        ? '; project_pulse is a project-page Skill, so the deterministic overview answers instead'
        : ''),
  };
}

/**
 * Does this answer CLAIM that `project_pulse` was executed?
 *
 * There is no chat tool with that name. The deterministic route answers the
 * ordinary status questions before a model can make the claim; this is the
 * narrow residual guard for every other turn. The existing claim taxonomy
 * already treats a completed action as a claim; this names the specific
 * capability so the correction can be exact.
 */
const PULSE_EXECUTION_CLAIM: RegExp[] = [
  /\b(?:i|we)\s+(?:have\s+)?(?:just\s+)?(?:ran|run|executed|completed|started|did)\s+(?:the\s+|a\s+)?(?:project\s*)?pulse\b/i,
  /\b(?:executed|ran|completed)\s+`?project_pulse`?\b/i,
  /(?<!\p{L})(?:ég|við)\s+(?:hef\s+)?(?:keyrði|hleypti|framkvæmdi|kláraði)\s+(?:project\s*)?púls(?!\p{L})/iu,
  /(?<!\p{L})project_pulse\s+(?:skill|review)\s+(?:was\s+)?(?:executed|run|completed)(?!\p{L})/iu,
];

export function claimsProjectPulseExecution(answer: string): boolean {
  const text = String(answer ?? '');
  return PULSE_EXECUTION_CLAIM.some((pattern) => pattern.test(text));
}
