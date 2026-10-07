/**
 * Atlas prompt assembly — the single place Atlas's identity is constructed.
 *
 * Layers, and who gets which:
 *
 *   atlas_identity.md    WHO   — every surface, every mode, including the
 *                                autonomous loop. Never varies, never restated.
 *   atlas_standards.md   HOW WELL — chat, the autonomous loop, and the background
 *                                agents. The quality bar for anything Atlas writes.
 *   atlas_behaviour.md   HOW   — conversational conduct. Chat surfaces ONLY; the
 *                                loop must not be given conversational licence.
 *   surface_*.md         WHAT NOW — the dispatch protocol for this transport.
 *   atlas_app.md         WHERE — app topography. Cloud always; local on demand,
 *                                because 2.2 KB is real prefill time on CPU.
 *   <generated>          Tool catalogue, rendered from toolSchemas.ts.
 *
 * ORDERING IS DELIBERATE. Everything static comes first and the volatile tail
 * (date, live data, memory) comes last, so llama.cpp can reuse the KV cache for
 * the whole directive across turns in a session. The old prompt interleaved
 * {{LIVE_CONTEXT}} into the middle, which invalidated the cache for everything
 * after it on every single turn.
 *
 * The directive files contain no {{placeholders}} — volatile values are appended
 * here as real sections, so a renamed token cannot silently survive as literal
 * text in the prompt.
 */

import identity from '@renderer/directives/atlas_identity.md?raw';
import standards from '@renderer/directives/atlas_standards.md?raw';
import behaviour from '@renderer/directives/atlas_behaviour.md?raw';
import surfaceLocal from '@renderer/directives/surface_local.md?raw';
import surfaceCloud from '@renderer/directives/surface_cloud.md?raw';
import surfaceNotebook from '@renderer/directives/surface_notebook.md?raw';
import appGuide from '@renderer/directives/atlas_app.md?raw';
import { renderToolCatalog } from './toolCatalog';
// Importing the barrel is what REGISTERS the built-in Skills, so the routing
// guidance below is rendered from a populated registry rather than an empty one.
import { renderSkillRouting } from './skills';

export type AtlasMode = 'local' | 'cloud';

/** Vite's ?raw import is a string; some bundler/test configs hand back a module. */
function raw(mod: unknown): string {
  if (typeof mod === 'string') return stripBom(mod);
  const asDefault = (mod as { default?: unknown })?.default;
  return typeof asDefault === 'string' ? stripBom(asDefault) : '';
}

/** A leading U+FEFF becomes the first character of the system prompt. Drop it. */
function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export const ATLAS_IDENTITY = raw(identity);
export const ATLAS_STANDARDS = raw(standards);
export const ATLAS_BEHAVIOUR = raw(behaviour);
export const ATLAS_APP_GUIDE = raw(appGuide);
const SURFACE_LOCAL = raw(surfaceLocal);
const SURFACE_CLOUD = raw(surfaceCloud);
const SURFACE_NOTEBOOK = raw(surfaceNotebook);

/**
 * The cloud DISPATCH CHANNEL instruction — the ONE conditional the hybrid tool
 * protocol needs (v3.79.23).
 *
 * It lives here rather than in `surface_cloud.md` because whether native tool
 * calling is available is a property of the EFFECTIVE ROUTE (provider + model),
 * decided at request time, not of the mode. The surface file carries the
 * protocol-invariant dispatch shape; this carries the channel.
 *
 * The write mechanism is part of the CHANNEL, not the surface: an unconditional
 * "every write is dispatched with an action block" in the surface file told a
 * native-capable route to prefer textual writes — the whole turn then carried
 * both protocols, and the model elected the fallback. So the textual protocol
 * (and its example) lives ONLY here, in the textual-only block; a native route
 * is told to CALL the tool for a write, with the action block framed explicitly
 * as a fallback.
 *
 * The default — no route capability — is the exact textual-only instruction the
 * app has always sent, so a non-native route's prompt is unchanged. A native
 * route gets the native-first wording instead, NEVER a contradiction of a
 * prohibition still in force.
 */
const CLOUD_DISPATCH_TEXTUAL_ONLY =
  '# How you act\n\n' +
  'You have no native tools in this mode: never emit a function call, a tool call, or any ' +
  'provider-level function-call form — it is rejected before it reaches the app and fails the ' +
  'entire turn, so nothing gets done.\n\n' +
  'Every create, update or delete is dispatched with an action block. One block per record: a ' +
  'block of text describing three change orders, four RFIs or five risks produces one block per ' +
  'item.\n\n' +
  '```action\n' +
  '{"tool":"create_transmittal","args":{"title":"Structural Drawings Package Rev A","refNo":"TX-007","revision":"A","sentTo":"Ragnar Ómarsson (Arkís ehf.)","sentDate":"2026-05-16","status":"sent","_projectName":"Heiðarsel"}}\n' +
  '```';

const CLOUD_DISPATCH_NATIVE =
  '# How you act\n\n' +
  'Native function calling is ENABLED for this model. Use the provided native Atlas tools for ' +
  'reads and writes alike — their results are returned to you, and you may continue after seeing ' +
  'them. When a write is required, CALL the relevant native tool; do not emit a textual action ' +
  'block merely because the operation is a write. A textual ```action block remains a valid ' +
  'fallback if native calling is unavailable or you choose not to use it. Never claim a tool was ' +
  'used when it was not.';

export interface AtlasLiveContext {
  today: string;
  dayOfWeek: string;
  tomorrow: string;
  time: string;
  nextDays: string;
  currentPage?: string;
  /**
   * What this turn is trying to ACCOMPLISH and which capability that requires
   * (`atlasRuntime/capability.ts`, 3.69.0). Rendered near the top of the tail
   * because it is the instruction most likely to change what the model does
   * with the rest of the context — above all, it forbids asking the user which
   * page a durable work product should live in.
   */
  capability?: string;
  /**
   * Stage 2 — the object(s) the user currently has open or selected, rendered by
   * `atlasRuntime/turnContext.ts`. What "this / that / the current one /
   * þetta / þessar" refers to, resolved from application state so the model
   * never guesses an id. Omitted entirely when nothing is grounded.
   */
  currentObject?: string;
  /** Compressed workspace snapshot (projects, tasks, events). */
  liveData?: string;
  /** Rolling summary of earlier turns in this conversation. */
  historySummary?: string;
  /**
   * Ids from the `list_*` calls already made in this conversation, rendered by
   * `workingSet.ts`. Tool results never enter the message history, so without
   * this a second turn ("yes, re-baseline them") has no ids and the model
   * invents them.
   */
  workingSet?: string;
  /**
   * The deterministic assistant-state block (`assistantSituation.ts`):
   * freshness of each sense, pending analyses and proposals, ambiguity,
   * today's Dagatal entries and recorded Activity. What Atlas already KNOWS,
   * so "what's new?" can be answered from memory first instead of firing a
   * provider read — and so a stale or failed sense is never presented as fresh.
   */
  situation?: string;
  /**
   * The assistant MEMORY bundle (`assistant/contextEngine.ts`, v3.67.0): the
   * conversation's working focus, the project's people, its aliases, its open
   * loops and pointers to recent correspondence. Canonical ids and labels —
   * never message bodies. Sits immediately after `situation` so the model reads
   * "what is known" and "what is unresolved" before it decides to search.
   *
   * @deprecated STAGE 6 PHASE 7 — production chat no longer passes this; the
   * same material is decomposed into typed candidates and rendered through
   * `contextBundle`. Retained as a rendering seam for direct prompt tests.
   */
  assistantContext?: string;
  /**
   * STAGE 6 PHASE 7 — the ONE bounded, model-visible ContextBundle block,
   * produced by `lib/context` (`buildLiveContextBundle` → frozen renderer). It
   * is the single production-owned path for scope/profile/dedupe/priority/
   * budget/render of Atlas's recalled context. Production passes this INSTEAD
   * of the legacy direct blocks above; the two must never both carry the same
   * material.
   */
  contextBundle?: string;
}

export interface AtlasPromptOptions {
  mode: AtlasMode;
  /** Documents are inlined in this turn — add the grounding rules. */
  documentMode?: boolean;
  /** Include the app topography guide. Defaults to true on cloud, false on local. */
  includeAppGuide?: boolean;
  /** Absolute-priority language override from settings, if any. */
  languageRule?: string;
  /**
   * Names of the tools to advertise for this turn — see
   * `atlasRuntime/toolSelection.ts`. Honoured on BOTH modes: it carries the
   * write-kind safety constraint (never offer `create_*` on an update turn,
   * or vice versa) as well as local's budget-driven register narrowing.
   * Callers on cloud should pass `selectTools({target:'cloud',...}).tools`,
   * which stays the full catalogue unless the write-kind constraint actually
   * removed something. Omit to advertise everything, which is what local
   * falls back to whenever the turn could not be classified confidently.
   */
  toolSubset?: ReadonlySet<string>;
  /**
   * The EFFECTIVE cloud route supports provider-native tool calling (3.79.23).
   * When true the cloud dispatch instruction ALLOWS native tools and keeps the
   * textual block as a fallback; when absent/false the textual-only instruction
   * is sent verbatim. Ignored on local (its own surface carries the rule).
   */
  nativeTools?: boolean;
  context: AtlasLiveContext;
}

/** The frozen outside-bundle live material ceiling (§18.1). */
export const OUTSIDE_BUNDLE_CAP = 350;

export interface OutsideBundleHeadInput {
  /** The date/time line — always present. */
  dateLine: string;
  /** Optional 7-day preview. Dropped first under budget pressure. */
  nextDays?: string;
  /** Optional current-page line. Dropped second under pressure. */
  currentPage?: string;
  /** The capability routing block. Truncated LAST, never dropped silently. */
  capability?: string;
}

/**
 * STAGE 6 PHASE 7 — the ONLY Stage-6 contextual material allowed outside the
 * ContextBundle: the date header (≤ ~100) and the capability block (≤ ~250),
 * capped at 350 together. Optional preview/page lines are shed first so the
 * routing instruction survives; this never returns more than `OUTSIDE_BUNDLE_CAP`.
 *
 * Everything else the model needs (canonical state, evidence, durable memory,
 * open loops, continuity, work-product refs, current object, working set) enters
 * through `contextBundle` — there is no second context policy.
 */
export function buildOutsideBundleHead(input: OutsideBundleHeadInput): string {
  const dateLine = String(input.dateLine ?? '').trim();
  if (!dateLine) return '';
  const nextDays = String(input.nextDays ?? '').trim();
  const currentPage = String(input.currentPage ?? '').trim();
  const capability = String(input.capability ?? '').trim();

  const assemble = (opts: string[], cap: string): string =>
    [dateLine, ...opts, ...(cap ? ['', cap] : [])].join('\n');

  const full = assemble(
    [nextDays ? `Next 7 days: ${nextDays}` : '', currentPage ? `Gunnar is on: ${currentPage}` : ''].filter(
      Boolean
    ),
    capability
  );
  if (full.length <= OUTSIDE_BUNDLE_CAP) return full;

  const withoutPage = assemble([nextDays ? `Next 7 days: ${nextDays}` : ''].filter(Boolean), capability);
  if (withoutPage.length <= OUTSIDE_BUNDLE_CAP) return withoutPage;
  const withoutOptional = assemble([], capability);
  if (withoutOptional.length <= OUTSIDE_BUNDLE_CAP) return withoutOptional;

  const room = OUTSIDE_BUNDLE_CAP - (dateLine.length + (capability ? 1 : 0));
  const cut = room > 1 ? `${capability.slice(0, Math.max(0, room - 1))}…` : '';
  return assemble([], cut);
}

/** The volatile tail. Kept last so the static prefix above it stays cacheable. */
function buildLiveSection(ctx: AtlasLiveContext): string {
  const parts: string[] = ['# Live context'];
  const head = buildOutsideBundleHead({
    dateLine: `Today: ${ctx.today} (${ctx.dayOfWeek}) | Tomorrow: ${ctx.tomorrow} | Time: ${ctx.time}`,
    nextDays: ctx.nextDays,
    currentPage: ctx.currentPage,
    capability: ctx.capability,
  });
  if (head) parts.push(head);
  // STAGE 6 PHASE 7 — the ONE ContextBundle block. When present it is the ONLY
  // recalled-context carrier: the legacy direct blocks below render only for
  // callers that predate the cutover (direct prompt tests), never in production
  // alongside it.
  if (ctx.contextBundle?.trim()) parts.push('', ctx.contextBundle.trim());
  // The grounded current object sits immediately after the capability decision:
  // both answer "what is this turn about", and an id the model is about to use
  // must outrank the general workspace snapshot when the budget squeezes.
  if (ctx.currentObject?.trim()) parts.push('', ctx.currentObject.trim());
  if (ctx.liveData?.trim()) parts.push('', ctx.liveData.trim());
  // Before the working set: what Atlas already KNOWS about the outside world
  // decides whether a fresh read is needed at all, and a failed sense must
  // outrank a recalled decision.
  if (ctx.situation?.trim()) parts.push('', ctx.situation.trim());
  // The memory bundle, before the working set: knowing WHO and WHAT is under
  // discussion is what lets a follow-up ("Þarf ég að svara henni?") avoid a
  // second search, and it carries the open loops a listing cannot.
  if (ctx.assistantContext?.trim()) parts.push('', ctx.assistantContext.trim());
  // An id the model is about to write with outranks the rolling summary when
  // the budget squeezes the tail.
  if (ctx.workingSet?.trim()) parts.push('', ctx.workingSet.trim());
  if (ctx.historySummary?.trim())
    parts.push('', `## Earlier in this conversation`, ctx.historySummary.trim());
  return parts.join('\n');
}

/**
 * Build the chat system prompt for a surface.
 * Sections are returned joined; use `atlasPromptSections` when you need the split.
 */
export function buildAtlasChatPrompt(options: AtlasPromptOptions): string {
  return atlasPromptSections(options)
    .map((s) => s.text)
    .join('\n\n---\n\n');
}

/** Named sections, in prompt order — used by the size guard test and diagnostics. */
export function atlasPromptSections(
  options: AtlasPromptOptions
): Array<{ name: string; text: string }> {
  const { mode, documentMode = false, languageRule, context } = options;
  const includeAppGuide = options.includeAppGuide ?? mode === 'cloud';

  const sections: Array<{ name: string; text: string }> = [];

  // Absolute-priority override sits above everything, including identity.
  if (languageRule?.trim()) sections.push({ name: 'language', text: languageRule.trim() });

  sections.push({ name: 'identity', text: ATLAS_IDENTITY });
  sections.push({ name: 'standards', text: ATLAS_STANDARDS });
  sections.push({ name: 'behaviour', text: ATLAS_BEHAVIOUR });
  sections.push({ name: 'surface', text: mode === 'local' ? SURFACE_LOCAL : SURFACE_CLOUD });
  // Cloud only: the native-vs-textual dispatch channel, decided by the EFFECTIVE
  // ROUTE's capability. Local keeps its own `surface_local.md` prohibition.
  if (mode === 'cloud') {
    sections.push({
      name: 'dispatchChannel',
      text: options.nativeTools ? CLOUD_DISPATCH_NATIVE : CLOUD_DISPATCH_TEXTUAL_ONLY,
    });
  }
  if (documentMode) sections.push({ name: 'documentMode', text: SURFACE_NOTEBOOK });
  if (includeAppGuide) sections.push({ name: 'appGuide', text: ATLAS_APP_GUIDE });
  // On local the catalogue is the model's ENTIRE tool knowledge and a fixed
  // prefill cost on every turn — ~6,478 characters describing sixty tools to
  // answer a question about one. The caller may narrow it to the turn's intent
  // (`atlasRuntime/toolSelection.ts`) for a budget win. Cloud never narrows
  // for BUDGET — schemas are free there, so dropping one there could only
  // cost capability.
  //
  // But `toolSubset` was ALSO the only channel carrying the write-kind
  // SAFETY constraint (atlasRuntime/toolSelection.ts's
  // applyWriteKindConstraint — "an update turn is never offered create_*"),
  // and gating this whole parameter to `mode === 'local'` silently dropped
  // that constraint for cloud too. Proven live: on "Lokaðu RFI — …" the
  // rendered cloud catalogue still advertised 17 create_* tools including
  // create_rfi — the exact tool the incident this constraint was built for
  // called. `selectTools({target:'cloud',...})` already does the right
  // thing (`full:true` — register-unnarrowed — unless the write-kind
  // constraint actually removed something), so cloud must read this
  // parameter exactly like local does; only the BUDGET reasoning differs,
  // never whether a caller-supplied subset is honoured.
  // The catalogue says what exists; the Skill routing says what to CALL for the
  // two professional procedures the app ships. Rendered from the Skill registry
  // (each Skill declares its own `routingHints`) so it cannot drift from the
  // executor, and appended INSIDE the same static section so the cache
  // ordering above is unchanged.
  const skillRouting = renderSkillRouting();
  sections.push({
    name: 'tools',
    text: `# Tools\n\n${renderToolCatalog(mode, options.toolSubset)}${skillRouting ? `\n\n${skillRouting}` : ''}`,
  });

  // Volatile — always last.
  sections.push({ name: 'live', text: buildLiveSection(context) });

  return sections;
}

/**
 * Prompt for the autonomous loop: identity and quality bar only.
 *
 * Deliberately excludes atlas_behaviour.md — the loop answers in strict JSON and
 * conversational licence ("confirm in one sentence", "ask one question") would
 * corrupt that contract. The loop keeps its own output schema; this supplies the
 * WHO and the HOW WELL that it previously restated in its own words.
 */
export function buildAtlasLoopPrompt(): string {
  return `${ATLAS_IDENTITY}\n\n---\n\n${ATLAS_STANDARDS}`;
}

/**
 * Absolute language rules for prompts whose OUTPUT language is fixed rather than
 * mirrored from the input.
 *
 * The identity above is written in English. Prepending it to an
 * Icelandic-instruction prompt would otherwise nudge a 4B model into answering in
 * English, so those callers pass `language` and get an explicit override written
 * in the target language — a stronger constraint than the implicit cue the
 * Icelandic prompts previously relied on.
 */
const LANGUAGE_RULES: Record<'is' | 'en', string> = {
  is: 'MÁLREGLA (ALGJÖR FORGANGUR): Svaraðu EINGÖNGU á íslensku. Hvert einasta orð — fyrirsagnir, titlar, efni og skýringar — skal vera á íslensku.',
  en: 'LANGUAGE RULE: Respond in English only.',
};

/**
 * Prompt prefix for a background agent or playbook step that produces
 * user-visible output. `role` describes the narrow job, e.g.
 * "You are writing today's morning brief."
 *
 * Pass `language` when the output language is fixed by the caller rather than
 * mirrored from the user's input.
 */
export function buildAtlasAgentPrompt(
  role: string,
  options?: { language?: 'is' | 'en' }
): string {
  const parts = [ATLAS_IDENTITY, role.trim()];
  if (options?.language) parts.push(LANGUAGE_RULES[options.language]);
  return parts.join('\n\n---\n\n');
}
