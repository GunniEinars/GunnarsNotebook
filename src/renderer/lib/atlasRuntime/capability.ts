/**
 * WHAT does the user want ACCOMPLISHED, and which product capability does that
 * require? — decided before inference, so the user never has to know.
 *
 * The product invariant this module exists for:
 *
 *   > The user must never need to specify the internal destination or tool when
 *   > the intent determines it unambiguously.
 *
 * "Build me a detailed execution plan for the production-floor changes" is a
 * durable work product. It is not a Notebook request, a Yfirferð request or a
 * chat request — those are IMPLEMENTATION destinations, and asking the user to
 * choose one is the application asking them to do the router's job. The same
 * message is unambiguously: create a structured Artifact, in this project,
 * grounded in its registers.
 *
 * The router is deliberately HYBRID, like everything else in `atlasRuntime`:
 *
 *   • deterministic linguistics settle what a regular expression can settle —
 *     is this a durable work product? which artifact type? is this a publish?
 *     is the destination already on screen?;
 *   • the model is left the genuinely semantic part — the CONTENT of the work
 *     product, the choice of sections, the judgement about what matters.
 *
 * The router NEVER executes anything. Its decision is a hint the runtime acts
 * on: which tools to offer, which line of live context to render, which
 * artifact to resolve before inference. Authority remains where it always was —
 * `targetResolution`, the write envelope, the executor.
 *
 * Pure: no IPC, no store, no model.
 */

import type { TurnIntent } from './intent';

/**
 * The bounded capability targets. One of these is what a request IS.
 *
 * Deliberately not "pages": `create_artifact` is a capability whether the user
 * reached it from chat, from Yfirferð material or from the Notebook itself.
 */
export type CapabilityTarget =
  | 'answer_in_chat'
  | 'review_source_material'
  | 'create_artifact'
  | 'edit_artifact'
  | 'publish_artifact'
  | 'create_canonical_records'
  | 'update_canonical_records'
  | 'search_project_knowledge'
  | 'ask_clarification';

export type ArtifactType =
  | 'execution_plan'
  | 'meeting_agenda'
  | 'meeting_minutes'
  | 'project_brief'
  | 'risk_review'
  | 'decision_summary'
  | 'checklist'
  | 'weekly_report'
  | 'rfi_review'
  | 'freeform_professional';

/**
 * Where the user is standing. CONTEXT, never authority.
 *
 * An open artifact makes "move section 4 above section 3" resolvable without
 * naming it; it does not authorise writing to a different one.
 */
export interface SurfaceContext {
  projectId?: string;
  /** The artifact workspace the user is in, if any. */
  artifactId?: string;
  artifactTitle?: string;
  artifactType?: ArtifactType;
  /** Yfirferð: the user has source material selected/loaded. */
  sourceMaterialPresent?: boolean;
  /** Notebook: documents are selected for analysis. */
  documentsSelected?: boolean;
  /** The register page the user is on, e.g. 'rfis'. */
  surface?: string;
}

export interface ArtifactDirective {
  operation: 'create' | 'edit' | 'publish' | 'read' | 'list';
  /** Best-fit artifact type, when the language settled one. */
  type?: ArtifactType;
  /** A section/block the message named, e.g. "section 4" → "4". */
  sectionRef?: string;
  /** True when the durable product exists only as "this"/"it" + open artifact. */
  refersToCurrent?: boolean;
}

export interface CapabilityDecision {
  target: CapabilityTarget;
  /** 'high' — the language settled it; 'medium' — likely; 'low' — a guess. */
  confidence: 'high' | 'medium' | 'low';
  /** One truthful sentence for the live-context block and the app log. */
  reason: string;
  /** A durable work product is what the user is asking for. */
  durableWorkProduct: boolean;
  artifact?: ArtifactDirective;
  /**
   * The destination the user NAMED, if they named one (e.g. "in the execution
   * plan"). Used to resolve an artifact before inference.
   */
  namedArtifact?: string;
  /**
   * True when the request needs an artifact resolved before the model runs,
   * and none is available from context — the preflight must look it up.
   */
  needsArtifactResolution: boolean;
}

// ── Vocabularies ─────────────────────────────────────────────────────────────
//
// Icelandic first, `\p{L}` boundaries everywhere (`\b` is ASCII-only and never
// fires after ð/á/ö — the trap this codebase documents in three other modules).

const DURABLE_NOUN_PATTERNS: RegExp[] = [
  // The explicit artifact types, in both languages. These are the strongest
  // signal there is: a user who says "execution plan" is asking for a plan.
  // Stems carry a loose suffix because Icelandic declines and compounds freely
  // (áætlun/áætlunina, skýrsla/skýrslu/skýrslur) — an exact-form pattern misses
  // precisely the forms a user types.
  /(?<!\p{L})(?:framkvæmda|verklýsing|vinnu)áætlun\p{L}*/iu,
  /\bexecution\s+plans?\b/i,
  /\bconstruction\s+plans?\b/i,
  /\bwork\s*plans?\b/i,
  /(?<!\p{L})fundargerð\p{L}*/iu,
  /\bmeeting\s+minutes?\b/i,
  /(?<!\p{L})fundarboð\p{L}*/iu,
  /\bmeeting\s+agenda\b/i,
  /(?<!\p{L})gátlist\p{L}*/iu,
  /\bcheck\s?lists?\b/i,
  /(?<!\p{L})áhættugreining\p{L}*/iu,
  /\brisk\s+reviews?\b/i,
  /(?<!\p{L})(?:vikuskýrsl|stöðuskýrsl)\p{L}*/iu,
  /\bweekly\s+reports?\b/i,
  /(?<!\p{L})minnisblað\p{L}*/iu,
  /(?<!\p{L})greinargerð\p{L}*/iu,
  /\bproject\s+briefs?\b/i,
  /\bdecision\s+summary\b/i,
  /\breports?\b/i,
  /(?<!\p{L})skýrsl\p{L}*/iu,
  // "Artifact" itself — the user may say it once they know the word.
  /(?<!\p{L})vinnuskjal\p{L}*/iu,
  /\bartifact\b/i,
  /\bdeliverable\s+document\b/i,
];

/** Type keyword → artifact type. First match wins; the order matters. */
const TYPE_PATTERNS: Array<{ type: ArtifactType; pattern: RegExp }> = [
  { type: 'meeting_minutes', pattern: /(?<!\p{L})fundargerð\p{L}*/iu },
  { type: 'meeting_minutes', pattern: /\bmeeting\s+minutes?\b/i },
  { type: 'meeting_minutes', pattern: /\bminutes\s+of\s+the\s+meeting\b/i },
  { type: 'meeting_agenda', pattern: /(?<!\p{L})fundarboð\p{L}*/iu },
  { type: 'meeting_agenda', pattern: /\bmeeting\s+agenda\b/i },
  { type: 'meeting_agenda', pattern: /(?<!\p{L})dagskrá\s+fundar\p{L}*/iu },
  { type: 'execution_plan', pattern: /(?<!\p{L})(?:framkvæmda|verklýsing|vinnu)áætlun\p{L}*/iu },
  { type: 'execution_plan', pattern: /\bexecution\s+plans?\b/i },
  { type: 'execution_plan', pattern: /\bconstruction\s+plans?\b/i },
  { type: 'execution_plan', pattern: /\bwork\s*plans?\b/i },
  { type: 'risk_review', pattern: /(?<!\p{L})áhættugreining\p{L}*/iu },
  { type: 'risk_review', pattern: /\brisk\s+reviews?\b/i },
  { type: 'decision_summary', pattern: /\bdecision\s+summary\b/i },
  { type: 'decision_summary', pattern: /(?<!\p{L})ákvarðana?samantekt\p{L}*/iu },
  { type: 'decision_summary', pattern: /\bdecisions?\s+(?:summary|log)\b/i },
  { type: 'checklist', pattern: /(?<!\p{L})gátlist\p{L}*/iu },
  { type: 'checklist', pattern: /\bcheck\s?lists?\b/i },
  { type: 'weekly_report', pattern: /(?<!\p{L})(?:vikuskýrsl|stöðuskýrsl)\p{L}*/iu },
  { type: 'weekly_report', pattern: /\bweekly\s+reports?\b/i },
  { type: 'rfi_review', pattern: /(?<!\p{L})yfirferð\s+fyrirspurna\p{L}*/iu },
  { type: 'rfi_review', pattern: /\brfi\s+reviews?\b/i },
  { type: 'project_brief', pattern: /\bproject\s+briefs?\b/i },
  { type: 'project_brief', pattern: /(?<!\p{L})verkefnalýsing\p{L}*/iu },
  { type: 'freeform_professional', pattern: /(?<!\p{L})minnisblað\p{L}*/iu },
  { type: 'freeform_professional', pattern: /(?<!\p{L})greinargerð\p{L}*/iu },
];

/** Building/updating a durable product. */
const CREATE_WORK_PRODUCT_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:búðu\s+til|búa\s+til|byggðu|settu\s+saman|semdu|útbúðu)(?!\p{L})/iu,
  /\b(?:build|create|make|prepare|draft|write|compose|put\s+together)\b/i,
];

/** Editing an existing durable product. */
const EDIT_WORK_PRODUCT_PATTERNS: RegExp[] = [
  // Icelandic separable verbs: the object sits BETWEEN the verb and its
  // particle ("bættu ÖRYGGISATRIÐI við gátlistann"), so a fixed `bættu við`
  // pattern missed exactly the phrasing a person uses. Found by the native
  // Part 28: "Bættu öryggisatriði við gátlistann í skjalinu" was read as a
  // CREATE and the deterministic CRUD path answered it with a task.
  /(?<!\p{L})(?:bættu(?:\s+\p{L}+){0,4}\s+við|breyttu|færðu|uppfærðu|endurskrifaðu|fjarlægðu|eyddu|felldu\s+inn|merktu(?:\s+\p{L}+){0,4}\s+sem|skráðu(?:\s+\p{L}+){0,4}\s+sem|setj\p{L}*\s+inn)(?!\p{L})/iu,
  /\b(?:add|change|move|rewrite|update|remove|delete|insert|reorder|edit|mark|check\s+off)\b/i,
];

/** Editing language in a way that needs a SPOKEN destination or an open artifact. */
const EDIT_STRUCTURE_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:hluta|kafla|málsgrein|töflu|atriði|lið|dálk|efnisyfirlit)(?!\p{L})/iu,
  /\b(?:section|chapter|paragraph|table|column|item|row|heading|outline|checklist\s+item)\b/i,
];

const PUBLISH_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:birtu|gefðu\s+út|útbúðu\s+(?:endanlegt|formlegt)|gerðu\s+(?:þetta\s+)?(?:að\s+)?formleg\p{L}*|formleg\s+útgáfa)(?!\p{L})/iu,
  /\b(?:publish|release|issue|export)\b/i,
  /\bformal\s+(?:verk[ií]s\s+)?documents?\b/i,
  /(?<!\p{L})verk[ií]s\s+skjal\p{L}*/iu,
  /\bfinal\s+(?:version|document)\b/i,
];

/** Review/intake language: messy material that must be understood first. */
const REVIEW_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:farðu\s+yfir|yfirferð|greindu|taktu\s+saman\s+úr|hvað\s+skiptir\s+máli)(?!\p{L})/iu,
  /\b(?:go\s+through|review|analy[sz]e|sort\s+(?:out|through)|what\s+matters|extract\s+(?:the\s+)?(?:decisions|actions))\b/i,
];

/** Explicit artifact reference: "the Ítrekun plan", "in the execution plan". */
const NAMED_ARTIFACT_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:í|inní\s+í|á)\s+(?:\p{L}+\s+){0,4}?(?:áætlun|skýrsl|minnisblað|greinargerð|fundargerð|gátlista?)(?!\p{L})/iu,
  /\bin\s+the\s+(?:\p{L}+\s+){0,4}?(?:plan|report|brief|minutes|checklist)\b/iu,
  /(?<!\p{L})(?:the|þessi|þetta)\s+(?:\p{L}+\s+){0,3}?(?:plan|áætlun|report|skýrsla)(?!\p{L})/iu,
];

function any(patterns: RegExp[], text: string): boolean {
  return patterns.some((p) => p.test(text));
}

function detectedType(text: string): ArtifactType | undefined {
  for (const { type, pattern } of TYPE_PATTERNS) {
    if (pattern.test(text)) return type;
  }
  return undefined;
}

/**
 * Decide the capability for one turn.
 *
 * `intent` is the caller's already-computed classification — reused, never
 * recomputed, because two classifications of one message is how they drift.
 */
export function routeCapability(
  message: string,
  intent: TurnIntent,
  surface: SurfaceContext = {}
): CapabilityDecision {
  const text = String(message ?? '');
  const artifactType = detectedType(text);
  const durableNoun = artifactType !== undefined || any(DURABLE_NOUN_PATTERNS, text);
  const publish = any(PUBLISH_PATTERNS, text);
  const createVerb = any(CREATE_WORK_PRODUCT_PATTERNS, text);
  const editVerb = any(EDIT_WORK_PRODUCT_PATTERNS, text);
  const structure = any(EDIT_STRUCTURE_PATTERNS, text);
  const review = any(REVIEW_PATTERNS, text);
  const namedArtifact = any(NAMED_ARTIFACT_PATTERNS, text) ? text : undefined;
  const hasOpenArtifact = typeof surface.artifactId === 'string' && surface.artifactId.length > 0;

  const decision = (
    target: CapabilityTarget,
    confidence: CapabilityDecision['confidence'],
    reason: string,
    extra: Partial<CapabilityDecision> = {}
  ): CapabilityDecision => ({
    target,
    confidence,
    reason,
    durableWorkProduct: false,
    needsArtifactResolution: false,
    ...extra,
  });

  // ── Publish: the strongest, most consequential signal ───────────────────
  //
  // Checked FIRST because "make this into a formal Verkís document" contains
  // nothing that looks like an artifact noun, and every later rule would read
  // it as a plain instruction.
  if (publish) {
    return decision('publish_artifact', 'high', 'the user asked for a published, formal document', {
      durableWorkProduct: true,
      artifact: { operation: 'publish', type: artifactType, refersToCurrent: hasOpenArtifact },
      namedArtifact,
      needsArtifactResolution: !hasOpenArtifact,
    });
  }

  // ── A durable work product NAMED in the message ─────────────────────────
  //
  // The noun alone is not enough: a QUESTION about a report ("hvað segir
  // skýrslan") must stay an answer, and a register write must stay canonical.
  // The verb decides which of the three this is.
  if (durableNoun) {
    // "Update the execution plan with the new demolition sequence" — editing a
    // product that already exists.
    if (editVerb && !createVerb) {
      return decision(
        'edit_artifact',
        hasOpenArtifact ? 'high' : 'medium',
        'the request edits a named durable document',
        {
          durableWorkProduct: true,
          artifact: {
            operation: 'edit',
            type: artifactType,
            sectionRef: sectionRefIn(text),
            refersToCurrent: hasOpenArtifact,
          },
          namedArtifact,
          needsArtifactResolution: !hasOpenArtifact,
        }
      );
    }
    if (createVerb || intent.verb === 'write' || intent.verb === 'analyze') {
      const type = artifactType ?? 'freeform_professional';
      return decision(
        'create_artifact',
        artifactType ? 'high' : 'medium',
        `the request is for a durable work product (${type})`,
        {
          durableWorkProduct: true,
          artifact: { operation: 'create', type },
        }
      );
    }
  }

  // ── Edit a document by its STRUCTURE ────────────────────────────────────
  //
  // Structural language ("add a responsibility column", "move section 4") with
  // no artifact noun at all. An open artifact makes the destination certain; a
  // named one resolves before inference; otherwise the app must look it up and
  // ask when several match.
  if (editVerb) {
    // "add a task", "update RFI-004" — canonical writes are not artifact edits,
    // and the registers were matched by the classifier.
    const looksCanonical =
      intent.verb === 'write' &&
      !hasOpenArtifact &&
      !structure &&
      intent.registers.size > 0 &&
      !intent.registers.has('notebook');
    if (looksCanonical) {
      return decision(
        intent.writeKind === 'create' ? 'create_canonical_records' : 'update_canonical_records',
        'high',
        'the request changes canonical project records, not an authored document'
      );
    }
    if (hasOpenArtifact && structure) {
      return decision('edit_artifact', 'high', 'the destination is the artifact on screen', {
        durableWorkProduct: true,
        artifact: { operation: 'edit', type: surface.artifactType, sectionRef: sectionRefIn(text), refersToCurrent: true },
      });
    }
    if (structure && (namedArtifact || surface.artifactType)) {
      return decision('edit_artifact', 'medium', 'the request edits a named durable document', {
        durableWorkProduct: true,
        artifact: { operation: 'edit', type: artifactType, sectionRef: sectionRefIn(text) },
        namedArtifact,
        needsArtifactResolution: !hasOpenArtifact,
      });
    }
    if (structure) {
      return decision('edit_artifact', 'medium', 'the request edits a document section', {
        durableWorkProduct: true,
        artifact: { operation: 'edit', type: artifactType, sectionRef: sectionRefIn(text) },
        namedArtifact,
        needsArtifactResolution: true,
      });
    }
  }

  // ── Review / intake of messy material ───────────────────────────────────
  //
  // "Go through these notes and tell me what matters" is Yfirferð's job even
  // though the user never says Yfirferð. It only wins when the material is
  // present — the same sentence with nothing attached is just a question.
  if (review && !durableNoun && (surface.sourceMaterialPresent || reviewTurnWithMaterial(text))) {
    return decision('review_source_material', 'medium', 'the request reviews source material rather than producing a document');
  }

  // ── Canonical record writes ─────────────────────────────────────────────
  if (intent.verb === 'write' && intent.registers.size > 0) {
    if (intent.writeKind === 'create') {
      return decision('create_canonical_records', 'high', 'the request creates canonical project records');
    }
    if (intent.writeKind === 'update' || intent.writeKind === 'delete') {
      return decision('update_canonical_records', 'high', 'the request changes canonical project records');
    }
    // A write the classifier could not narrow is still a write.
    return decision('create_canonical_records', 'medium', 'the request asks for a project change');
  }

  // ── Search / retrieval ──────────────────────────────────────────────────
  if (
    intent.needsDocuments ||
    /(?<!\p{L})(?:leitaðu|finndu|finn|hvar\s+er)(?!\p{L})/iu.test(text) ||
    /\b(?:find|search|where\s+is|look\s+up)\b/i.test(text)
  ) {
    return decision('search_project_knowledge', 'medium', 'the request is for retrieval, not creation');
  }

  // ── Everything else is an answer ────────────────────────────────────────
  return decision('answer_in_chat', 'medium', 'no durable product or register change was requested');
}

/** "section 4", "kafli 3" — a section the message itself names. */
export function sectionRefIn(text: string): string | undefined {
  const m =
    text.match(/(?<!\p{L})(?:hluta|kafla|lið)\s+(\d+|[a-záðéíóúýþæö]+)(?!\p{L})/iu) ??
    text.match(/\b(?:section|chapter|item|part)\s+(\d+|[a-z]+)\b/i);
  return m?.[1]?.toLowerCase();
}

/**
 * A review-shaped request that ARRIVES with material — pasted text, an
 * attachment marker, explicit "these notes".
 */
function reviewTurnWithMaterial(text: string): boolean {
  return (
    text.length >= 240 ||
    /\[ATTACHED FILE:|\[DOCUMENT:|\[CATCH-UP CONTENT\]/i.test(text) ||
    /(?<!\p{L})(?:þessar\s+punkta|þessi\s+póstur|þetta\s+efni|þessar\s+nótur|eftirfarandi\s+texta)(?!\p{L})/iu.test(
      text
    ) ||
    /\b(?:these\s+notes|this\s+material|the\s+following|this\s+email|these\s+comments)\b/i.test(text)
  );
}

/**
 * The line the runtime renders into the prompt's live-context tail.
 *
 * Written as an instruction the model can act on, and deliberately explicit
 * that the destination is the APPLICATION's decision — the failure this
 * prevents is the model answering "would you like me to save this in the
 * Notebook?" when Notebook is obviously the destination.
 */
export function renderCapabilityForPrompt(decision: CapabilityDecision): string {
  if (decision.target === 'answer_in_chat') return '';
  const lines: string[] = [`CAPABILITY: ${decision.target.replace(/_/g, ' ')} — ${decision.reason}.`];
  switch (decision.target) {
    case 'create_artifact':
      lines.push(
        'This request asks for a durable project work product. Create it with `create_artifact` in the project',
        'in scope — do NOT ask which page or where to save it, and do NOT create a note instead.'
      );
      break;
    case 'edit_artifact':
      lines.push(
        decision.needsArtifactResolution
          ? 'Edit the artifact the user named. If the name is ambiguous, ask which one; never edit a different artifact.'
          : 'Edit the artifact in scope with `edit_artifact` — one structured patch, not a whole-document rewrite.'
      );
      break;
    case 'publish_artifact':
      lines.push(
        decision.needsArtifactResolution
          ? 'Publish the artifact the user named; if no single artifact matches, ask which one.'
          : 'Publish the artifact in scope with `publish_artifact`. The application renders the formal document.'
      );
      break;
    case 'review_source_material':
      lines.push(
        'The user brought rough material. Review it first: separate observations, decisions, actions, risks and open',
        'questions, keeping evidence with each. Then put what belongs in the work product into an artifact — and present',
        'any canonical register changes (tasks, risks, RFIs) as SUGGESTIONS, never as silent writes.'
      );
      break;
    default:
      break;
  }
  return lines.join(' ');
}
