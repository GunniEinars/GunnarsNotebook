/**
 * Resolve what the user named BEFORE the model runs.
 *
 * This is the highest-leverage idea in the local pipeline, and it is not a
 * prompt trick — it is moving work out of the language model and into the app.
 *
 * Consider "lokaðu RFI-004". Without preflight the 4B has to run a chain:
 *
 *     list_rfis  →  read 30 rows  →  pick the right id  →  update_rfi
 *
 * Four steps, each a full CPU prefill, and the middle two are exactly what a 4B
 * is worst at — CLAUDE.md is explicit that list → resolve → batch → verify is
 * where it degrades, and the Ölgerðin incident is what happens when it guesses
 * an id rather than admitting it has none.
 *
 * But "RFI-004" is not ambiguous to the APP. A regular expression finds the
 * reference and an exact string comparison finds the row, deterministically, in
 * a few milliseconds and with no possibility of invention. So the app does that
 * work and hands the model the answer:
 *
 *     RFI-004 = 9c3d…  (status: submitted, "Loftræsing í varðveisluhúsi")
 *
 * and the chain collapses to ONE step: `update_rfi` with an id already in front
 * of it. The model is left with the part that genuinely needs a model — reading
 * the user's intent and choosing the verb.
 *
 * The same principle already runs through this codebase and is why it works at
 * all: `scheduling.ts` computes a re-baseline instead of asking, `costEstimate`
 * computes the vísitala uplift, `targetResolution` refuses instead of guessing.
 * **The agent runtime should live in software wherever software can be certain,
 * and in the model only where judgement is genuinely required.**
 *
 * Safety: preflight is a HINT, never an authority. Writes still resolve through
 * `targetResolution.ts` exactly as before — this only removes the need to go
 * looking. A wrong or stale hint degrades to "the model does the lookup itself",
 * never to a wrong row being written.
 */

import { tauriAdapter } from '../tauriAdapter';
import { extractReferences, type RegisterId, type TurnIntent } from './intent';

export interface ResolvedEntity {
  /** The reference as the user typed it, normalised: `RFI-004`. */
  reference: string;
  register: RegisterId;
  id: string;
  label: string;
  status?: string;
  /** Whether the app matched the row's number or the title the user typed out. */
  via?: 'reference' | 'title';
  /**
   * The row's own project, when the register carries one. SCOPE for the
   * evidence selector (a global-chat turn that names a row still needs to know
   * which project's evidence to read) — never authority.
   */
  projectId?: string;
}

/**
 * The registers this module can look in — and, since Live Communications
 * Intelligence reads references out of EMAIL rather than out of a user's
 * command, the one owner of "which register does this reference prefix belong
 * to". A second copy of that map is how `RFI-031` in an email and `RFI-031` in a
 * chat turn would end up resolving through different registers.
 *
 * Tasks and notes are deliberately absent here: their titles are short,
 * numerous and frequently near-duplicates across projects, so
 * `resolveWriteTarget`'s tiered matching with its ambiguity refusal remains the
 * mechanism that decides. A task UPDATE is the one exception (see
 * `TITLE_ONLY_UPDATE_SOURCES` below): the chat authority resolver binds an
 * existing row before inference, and without a resolved id it could issue no
 * grant at all for "Mark '<title>' as done" — the executor's name tier was
 * unreachable. Notes remain absent.
 *
 * `risk` and `submittal` carry no reference PREFIX a user types — nobody writes
 * "RISK-004" — but they do carry a title, and since this module learned to
 * resolve a title (below) they belong here for that half alone.
 */
export interface ReferenceSource {
  register: RegisterId;
  channel: string;
  /** Prefixes a user types for this register, upper-case. */
  prefixes: string[];
  /** The column holding the reference number. */
  refOf: (row: any) => string;
  labelOf: (row: any) => string;
}

export const REFERENCE_SOURCES: ReferenceSource[] = [
  {
    register: 'rfi',
    channel: 'rfi:list',
    prefixes: ['RFI', 'FYR'],
    refOf: (r) => String(r.rfiNo ?? ''),
    labelOf: (r) => String(r.subject ?? ''),
  },
  {
    register: 'changeOrder',
    channel: 'co:list',
    prefixes: ['CO', 'BR', 'AV'],
    refOf: (r) => String(r.coNumber ?? ''),
    labelOf: (r) => String(r.title ?? ''),
  },
  {
    register: 'transmittal',
    channel: 'transmittal:list',
    prefixes: ['TR', 'FB'],
    refOf: (r) => String(r.refNo ?? ''),
    labelOf: (r) => String(r.title ?? ''),
  },
  {
    register: 'procurement',
    channel: 'procurementPackage:list',
    prefixes: ['ÚB', 'UB', 'PKG'],
    refOf: (r) => String(r.packageNo ?? ''),
    labelOf: (r) => String(r.name ?? ''),
  },
  // Title-only registers: no prefix anyone types, but a title a user quotes.
  {
    register: 'risk',
    channel: 'risk:list',
    prefixes: [],
    refOf: () => '',
    labelOf: (r) => String(r.title ?? ''),
  },
  {
    register: 'submittal',
    channel: 'submittal:list',
    prefixes: ['SUB'],
    refOf: (r) => String(r.submittalNumber ?? ''),
    labelOf: (r) => String(r.title ?? ''),
  },
  // Deliverables (afurðir) are reference-coded (`AF-102`) and Atlas's own
  // handler has always resolved that code. Without this source the APP could
  // not, so an explicit "Settu AF-102 í vinnslu" left the resolver with no row
  // to bind and the update authority could never be issued. The prefix gate in
  // `preflightEntities` means this is queried only when the message names AF-…
  // (or the deliverable register), never on an unrelated turn.
  {
    register: 'deliverable',
    channel: 'deliverable_list',
    prefixes: ['AF'],
    refOf: (r) => String(r.code ?? ''),
    labelOf: (r) => String(r.title ?? ''),
  },
  // 3.79.30 — meeting minutes. Nobody types a minutes reference number, so this
  // is title-only: the exact title the user typed IS the identifier, and the
  // register is scanned only on a WRITE turn that names the meeting register.
  // Without this entry a minutes EDIT could never bind a target before
  // inference, so `update_meeting_minutes` was authorised by nobody and the
  // model was thrown back to list-then-guess.
  {
    register: 'meeting',
    channel: 'meetingMinutes:list',
    prefixes: [],
    refOf: (r) => String(r.meetingNo ?? ''),
    labelOf: (r) => String(r.title || r.meetingTitle || ''),
  },
];

/**
 * A title is only certain if it is matched EXACTLY, so normalise only the
 * things that carry no meaning: case, runs of whitespace, and the dash the user
 * typed versus the dash the row was stored with. A real subject routinely
 * contains both ("Ítrekun: Breytingar á samningi - JAR og BUR" typed after an
 * em-dash), and treating those as different characters is how a match that
 * should be certain silently fails.
 */
const DASHES = /[‐‑‒–—―−-]+/gu;

function normalizeText(value: string): string {
  return String(value)
    .toLowerCase()
    .replace(DASHES, '-')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * FINAL_READINESS_AUDIT.md F-29: `normalizeText` canonicalises WHICH dash
 * character is used, but a stored "Base — Extension" name still has a dash
 * character where a dash-less, comma'd, or unspaced-hyphen reference to that
 * SAME longer project has none at all — so `normalizeText` alone treats them
 * as different strings. That let "Hverfisgata 12 viðbygging" (no dash)
 * resolve to the SHORT "Hverfisgata 12" with total confidence: the long
 * name's normalised form ("hverfisgata 12 - viðbygging") was never even a
 * candidate, so the existing nested-match collapse (below) had nothing to
 * collapse onto. Replayed against the real production model: 21 of 24
 * answers used the short project's canonical id for a request that named
 * the long one, and it overwrote the short project's operating profile.
 *
 * `looseText` goes one step further than `normalizeText` for exactly one
 * purpose — detecting this risk, never for resolving anything itself: it
 * also removes dashes and commas outright (as if they were spaces) rather
 * than merely canonicalising them, so "12 - viðbygging", "12-viðbygging"
 * and "12, viðbygging" all collapse to the same "12 viðbygging" a dash-less
 * reference already produces.
 */
function looseText(value: string): string {
  return normalizeText(value)
    .replace(/[-,;]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * How long a title has to be before its appearance in the message means
 * anything.
 *
 * A risk called "Veður" would be "found" in half the messages a PM writes. The
 * whole claim of this module is CERTAINTY — if the app is not certain it must
 * hand the turn back to the model rather than assert a row — so short labels
 * are simply not eligible.
 */
export const MIN_LABEL_CHARS = 8;

/** `RFI-4`, `rfi 004`, `RFI-004` all normalise to the same key. */
export function normalizeRef(raw: string): string {
  const m = /^([A-ZÁÉÍÓÚÝÞÆÖÐ]+)[-\s]?0*(\d+)$/iu.exec(String(raw).trim());
  if (!m) return String(raw).trim().toUpperCase();
  return `${m[1].toUpperCase()}-${m[2]}`;
}

/**
 * Resolve every reference the message names, across the registers it plausibly
 * concerns.
 *
 * Bounded on purpose: at most `maxLookups` register listings and only for
 * references that actually appeared. A preflight that lists nine registers on
 * every turn would cost more than the chain it saves.
 */
/**
 * Title-only sources used ONLY on a DELETE turn (3.79.30).
 *
 * Tasks and notes are excluded from `REFERENCE_SOURCES` on purpose: their
 * short, near-duplicate titles still belong to `resolveWriteTarget`'s tiered
 * matching once a call reaches the handler. A DELETE is different — the
 * authority boundary must bind the exact row before the model runs, and without
 * this the human-approval card could never be raised for "delete the task …".
 * Resolved only when the turn's write kind is `delete`; an ambiguous title is
 * still dropped (no grant), and the delete handler re-resolves and refuses.
 * Task UPDATES gained their own, narrower source below.
 */
const TITLE_ONLY_DELETE_SOURCES: ReferenceSource[] = [
  {
    register: 'task',
    channel: 'task:list',
    prefixes: [],
    refOf: () => '',
    labelOf: (r) => String(r.title ?? ''),
  },
  {
    register: 'note',
    channel: 'note:list',
    prefixes: [],
    refOf: () => '',
    labelOf: (r) => String(r.title ?? ''),
  },
];

/**
 * Title-only sources used ONLY on an UPDATE turn — the task half of the
 * authority gap.
 *
 * `resolveChatMutationAuthority` binds an update to the ONE row the app
 * resolved before inference; a model-supplied id is never consulted. A task has
 * no reference number, and every ordinary request names it by its title
 * ("Mark 'Steypa í kjallara' as done"), so without this source the resolver saw
 * no entity, issued no grant, and the ONE executor refused a legitimate update
 * with NO_MATCHING_GRANT — `resolveWriteTarget`'s name tier was never reached.
 * The E2E parts that exercise this are the atomic-update / working-set
 * isolation / project-name cases.
 *
 * Still bounded and still CERTAIN:
 *   • only an UPDATE turn (a create needs no row; a read can list freely), so
 *     the one listing is paid only where a missing id costs a re-plan cycle;
 *   • only when the task's FULL stored title appears in the user's message,
 *     exactly as the risk/submittal title half already requires;
 *   • an ambiguous title (two rows sharing it) is still dropped by the
 *     `byReference` collapse below and yields NO grant;
 *   • the listing is project-scoped when the caller establishes a project, and
 *     the resolver re-checks the row's own `projectId` against that binding.
 * Notes are deliberately absent — this increment is tasks only.
 */
const TITLE_ONLY_UPDATE_SOURCES: ReferenceSource[] = [
  {
    register: 'task',
    channel: 'task:list',
    prefixes: [],
    refOf: () => '',
    labelOf: (r) => String(r.title ?? ''),
  },
];

/**
 * Title-only source for a COST ESTIMATE the user named (2026-11-07).
 *
 * `save_cost_estimate_to_notebook` is a single-record chat write, so the app
 * must resolve the estimate before inference to issue a bounded grant. The
 * estimate carries no reference number a user would type; the title is its
 * identity. Scanned only on a WRITE turn that names the cost-estimate register,
 * project-scoped, and an ambiguous title still yields no entity (so no grant).
 */
const COST_ESTIMATE_TITLE_SOURCES: ReferenceSource[] = [
  {
    register: 'costEstimate',
    channel: 'costEstimate:list',
    prefixes: [],
    refOf: () => '',
    labelOf: (r) => String(r.title ?? ''),
  },
];

/**
 * Title-only sources used ONLY on an EVENT-WATCH turn (Delivery 5).
 *
 * A watch is on ONE named row, and a PM names a task by its title ("Segðu mér
 * þegar Steypa í kjallara er lokið") exactly as they name an RFI by its number.
 * The domain event vocabulary covers these four entity types, so these are the
 * only registers an app-resolved watch target can live in. Without this source
 * the app could not bind the row before inference, so the chat authority issued
 * no watch grant and the native Part 18 was refused.
 *
 * Bounded and CERTAIN, exactly like the update source above: only a WRITE turn
 * that carries a watch command, only the four events-backed registers, only the
 * project the caller established, only a FULL stored title (or a typed
 * reference), and an ambiguous match is still dropped. A name the app cannot
 * resolve produces NO grant — the user restates it or lists the row.
 */
const WATCH_TITLE_SOURCES: ReferenceSource[] = [
  {
    register: 'task',
    channel: 'task:list',
    prefixes: [],
    refOf: () => '',
    labelOf: (r) => String(r.title ?? ''),
  },
  {
    register: 'rfi',
    channel: 'rfi:list',
    prefixes: [],
    refOf: (r) => String(r.rfiNo ?? ''),
    labelOf: (r) => String(r.subject ?? ''),
  },
  {
    register: 'deliverable',
    channel: 'deliverable_list',
    prefixes: [],
    refOf: (r) => String(r.code ?? ''),
    labelOf: (r) => String(r.title ?? ''),
  },
  {
    register: 'risk',
    channel: 'risk:list',
    prefixes: [],
    refOf: () => '',
    labelOf: (r) => String(r.title ?? ''),
  },
];
export async function preflightEntities(
  message: string,
  intent: TurnIntent,
  opts: { projectId?: string; maxLookups?: number } = {}
): Promise<ResolvedEntity[]> {
  const refs = intent.references.length ? intent.references : extractReferences(message);

  const maxLookups = opts.maxLookups ?? 3;
  const wanted = new Map<RegisterId, Set<string>>(); // register -> normalised refs

  for (const ref of refs) {
    const prefix = ref.split('-')[0]?.toUpperCase() ?? '';
    for (const src of REFERENCE_SOURCES) {
      if (!src.prefixes.includes(prefix)) continue;
      // If the message named registers, honour that; a bare "CO-7" with no
      // register word still resolves, because the prefix IS the register.
      if (intent.registers.size > 0 && !intent.registers.has(src.register)) continue;
      const key: RegisterId = src.register;
      if (!wanted.has(key)) wanted.set(key, new Set());
      wanted.get(key)!.add(normalizeRef(ref));
    }
  }

  // ── Registers to scan for a row the user named by TITLE ──────────────────
  //
  // "Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR" carries no
  // reference number at all, so until now preflight returned immediately and
  // the 4B was left with the four-step chain. But the subject was typed out in
  // full: matching it is an exact string comparison, not a judgement, and the
  // app is exactly as certain of it as it is of "RFI-004".
  //
  // Bounded two ways. Only registers the message actually NAMED are listed, so
  // a turn costs at most `maxLookups` listings rather than one per register.
  // And only on a WRITE turn: that is where a missing id costs a whole re-plan
  // cycle (or an invented one), whereas a read turn can call `list_*` freely.
  const haystack = normalizeText(message);
  const deleteSources =
    intent.verb === 'write' && intent.writeKind === 'delete' ? TITLE_ONLY_DELETE_SOURCES : [];
  // An update turn binds a task the user named by its full title. This is the
  // only task path a write grant can use, because a task carries no reference
  // number the user would type.
  const updateSources =
    intent.verb === 'write' && intent.writeKind === 'update' ? TITLE_ONLY_UPDATE_SOURCES : [];
  // Delivery 5 — a WATCH command binds the ONE row its condition names, on the
  // same certainty rule. Its target can be any of the four event-backed
  // registers, so all four are scanned (a task by title, an RFI/deliverable/risk
  // by title or reference). This is still a WRITE-turn-only cost.
  const watchSources =
    intent.verb === 'write' && intent.registers.has('watch') ? WATCH_TITLE_SOURCES : [];
  // Cost estimate -> Notebook: the save tool addresses ONE stored estimate by
  // id, and the user names it by title. Resolve that row before inference so
  // the chat authority can bind the exact estimate (or refuse).
  const costSources =
    intent.verb === 'write' && intent.registers.has('costEstimate')
      ? COST_ESTIMATE_TITLE_SOURCES
      : [];
  const allSources = [
    ...REFERENCE_SOURCES,
    ...deleteSources,
    ...updateSources,
    ...watchSources,
    ...costSources,
  ];
  const titleSources = [...deleteSources, ...updateSources, ...watchSources, ...costSources];
  const titleRegisters =
    intent.verb === 'write'
      ? [...intent.registers].filter((r) => allSources.some((s) => s.register === r))
      : [];

  // Task-first on an update turn: every other register here was already
  // reachable by its own reference prefix, while this is the only source that
  // makes a title-only task update authorisable at all. A watch turn needs all
  // four of its title sources, so its cap is raised by exactly that many.
  const registerCap = Math.max(
    maxLookups,
    watchSources.length > 0 ? watchSources.length : 0,
    costSources.length > 0 ? costSources.length : 0,
  );
  const registers = [
    ...new Set<RegisterId>([
      ...updateSources.map((s) => s.register),
      ...watchSources.map((s) => s.register),
      ...costSources.map((s) => s.register),
      ...wanted.keys(),
      ...titleRegisters,
    ]),
  ].slice(0, registerCap);
  if (registers.length === 0) return [];

  const resolved: ResolvedEntity[] = [];

  for (const register of registers) {
    const src = allSources.find((s) => s.register === register);
    if (!src) continue;
    let rows: any[] = [];
    try {
      rows =
        (await tauriAdapter.invoke<any[]>(
          src.channel,
          opts.projectId ? { projectId: opts.projectId } : {}
        )) || [];
    } catch {
      // A failed lookup costs nothing: the model does what it did before.
      continue;
    }

    const targets = wanted.get(register);
    const scanTitles =
      titleRegisters.includes(register) || titleSources.some((s) => s.register === register);

    for (const row of rows) {
      if (typeof row.id !== 'string' || !row.id) continue;
      const label = src.labelOf(row);
      const rowRef = normalizeRef(src.refOf(row));

      const byRef = !!rowRef && !!targets?.has(rowRef);
      // The row's own title, typed out in the user's message. Containment, not
      // equality, because the message wraps it ("Lokaðu RFI — <subject>").
      const byTitle =
        scanTitles &&
        label.trim().length >= MIN_LABEL_CHARS &&
        haystack.includes(normalizeText(label));

      if (!byRef && !byTitle) continue;
      resolved.push({
        reference: byRef ? rowRef : label.trim(),
        register,
        id: row.id,
        label,
        status: typeof row.status === 'string' ? row.status : undefined,
        // Phase 3: the row's own project, when the register carries one. The
        // evidence selector needs the SCOPE of a row the user named when the
        // turn itself named no project ("Farðu yfir RFI-031 …" from global
        // chat). It is scope, never authority: writes still resolve and gate
        // on their own, and an absent value simply means "no project known".
        projectId:
          typeof row.projectId === 'string' && row.projectId
            ? row.projectId
            : typeof row.project_id === 'string' && row.project_id
              ? row.project_id
              : undefined,
        via: byRef ? 'reference' : 'title',
      });
    }
  }

  // A reference that matched more than one row is NOT resolved — it is
  // ambiguous, and two projects routinely both hold an RFI-004. Dropping it
  // hands the turn back to `resolveWriteTarget`, which refuses with a candidate
  // list rather than picking one. Offering a coin-flip as "already looked up"
  // would be exactly the confident-wrong-id failure this module exists to stop.
  const byReference = new Map<string, ResolvedEntity[]>();
  for (const e of resolved) {
    const key = `${e.register}|${normalizeText(e.reference)}`;
    if (!byReference.has(key)) byReference.set(key, []);
    byReference.get(key)!.push(e);
  }
  const unique = [...byReference.values()]
    .filter((rows) => rows.length === 1)
    .map((rows) => rows[0]);

  // A row can match by BOTH its number and its title in one message ("lokaðu
  // RFI-004 — Frágangur á þakkanti"). That is one row, so it is one line: keep
  // the reference, which is the shorter and more stable way to name it.
  const byId = new Map<string, ResolvedEntity>();
  for (const e of unique) {
    const seen = byId.get(e.id);
    if (!seen || (seen.via === 'title' && e.via === 'reference')) byId.set(e.id, e);
  }
  return [...byId.values()];
}

/**
 * Render resolved rows for the live-context tail.
 *
 * Explicitly framed as "already looked up" so the model uses the id rather than
 * calling `list_*` to rediscover it — the whole point — and explicitly NOT as
 * permission to invent one, because a hint that reads as authority is how
 * `workingSet` had to learn the same lesson.
 */
export function renderPreflight(entities: ResolvedEntity[]): string {
  if (entities.length === 0) return '';
  const lines = entities.map((e) => {
    const status = e.status ? `, status: ${e.status}` : '';
    // When the row was found BY its title, the reference already IS the title —
    // printing it twice wastes the one budget this module exists to protect.
    const label = e.label && e.label.trim() !== e.reference.trim() ? ` — "${e.label}"` : '';
    return `- ${e.reference} = ${e.id}${label}${status}`;
  });
  return [
    '## Already looked up for you',
    'The user named these rows and the app has resolved them. Use these exact ids',
    'directly — do NOT call a list_* tool to find them again. If the row you need',
    'is not here, list it; never invent an id.',
    '',
    ...lines,
  ].join('\n');
}

export interface ResolvedProject {
  id: string;
  name: string;
}

/**
 * The turn's own deterministically-established project scope — the full
 * answer `preflightProject()` gives, never collapsed to a single bit.
 *
 * POST_READY_BACKLOG.md R-1: before this type existed, `preflightProject()`
 * returned `ResolvedProject | null` — a REFUSAL to name a trusted project
 * (because the reference was genuinely ambiguous, or named something that
 * does not exist) produced the exact same `null` a turn that named NO
 * project at all produces. Downstream, `null` meant "nothing to disagree
 * with", so a lone model-supplied UUID with nothing to disagree with was
 * silently accepted either way — the ambiguity/absence distinction was
 * lost the moment `preflightProject` returned.
 *
 * Four states, never three collapsed into one:
 *   - `trusted`             a specific project was deterministically named.
 *   - `ambiguous`           the message could reasonably mean more than one
 *                           real project; a model-supplied id must not pick
 *                           among the candidates on its own.
 *   - `explicit_unresolved` the message explicitly names a project, but it
 *                           cannot be identified (does not exist, or the
 *                           reference is unsafe to resolve — see F-29).
 *   - `none`                no explicit project reference exists at all.
 *
 * `ambiguous` and `explicit_unresolved` are BOTH still a HINT for the
 * model's own benefit (nothing here becomes authority) — but they are also
 * threaded into `ExecutionContext.projectScope` and enforced at the write
 * boundary in `toolExecutor.ts`: unlike `trusted`/`none`, a project-scoped
 * mutation refuses outright rather than falling back to a lone existing id
 * or the active project. See `matchProjectIdentity` there for where that is
 * enforced, once, for every write path that resolves a project.
 */
export type ProjectScopeState =
  | { kind: 'trusted'; projectId: string; projectName: string }
  | { kind: 'ambiguous'; candidates: Array<{ id: string; name: string }> }
  | { kind: 'explicit_unresolved'; reference: string }
  | { kind: 'none' };

/**
 * A small, fixed set of "the user is explicitly naming A project" trigger
 * phrases — Icelandic and English — used ONLY to detect `explicit_unresolved`
 * when the ordinary substring match below finds no real project at all.
 *
 * Deliberately narrow and quote-anchored, not a general NLP detector: a
 * miss here degrades to `none`, which is exactly today's existing, accepted
 * behaviour (the model looks the project up itself, or falls back to the
 * active project) — safe. A false positive costs one unnecessary refusal —
 * also safe, just less convenient. That asymmetry is why this is allowed to
 * be small rather than needing to be exhaustive; it is not the "large
 * clarification framework" this delivery deliberately avoids building.
 */
const EXPLICIT_PROJECT_TRIGGERS: RegExp[] = [
  /\bfor\s+(?:the\s+)?project\s+["']([^"']{3,80})["']/i,
  /\bproject\s*[:=]\s*["']([^"']{3,80})["']/i,
  /\bfyrir\s+verkefni(?:ð|nu)\s+["']([^"']{3,80})["']/iu,
  /\bverkefni(?:ð|nu)\s*[:=]?\s*["']([^"']{3,80})["']/iu,
];

/** The first explicit "naming a project" trigger phrase's captured reference, if any. */
function findExplicitProjectReference(message: string): string | null {
  for (const re of EXPLICIT_PROJECT_TRIGGERS) {
    const m = re.exec(message);
    if (m?.[1]?.trim()) return m[1].trim();
  }
  return null;
}

/**
 * Resolve an explicitly-named PROJECT before inference — the same principle
 * as the row preflight above, applied to the identifier that matters most.
 *
 * FINAL_READINESS_AUDIT.md P1 (F-1c): the live-context snapshot handed to the
 * model lists ids for only the 5 (local) / 8 (cloud) most-recently-updated
 * projects (`agentController.ts`'s `getContextSnapshot`/`_getMinimalContext`
 * — widening that window is explicitly the wrong fix, since it would buy a
 * few more ids by spending the RAG/summary budget on every turn regardless of
 * need). A user naming a project OUTSIDE that window therefore gives the
 * model a name with no id anywhere in sight. Sampled against the real
 * production model on the real assembled prompt: it does not reliably admit
 * that — it borrows another visible project's real UUID and pairs it with the
 * CORRECT name it was actually asked about. Two live examples, replayed
 * through the real app: a `create_task` batch and an `update_project_profile`
 * overwrote "Brú yfir Ölfusá", and a `reschedule_project` re-baselined
 * "Skólphreinsistöð Klettagörðum" — both carried the right `_projectName`
 * next to the wrong project's `projectId`.
 *
 * This is a HINT, exactly like `preflightEntities` — it lowers how often the
 * model has to guess, but changes nothing about safety: every write still
 * resolves (and, since F-1c, cross-checks an id against a name when both are
 * given) through `toolExecutor`'s resolvers. A stale or wrong hint degrades to
 * "the model looks it up or guesses, and the executor catches the guess" —
 * never to a wrong write. Usability and safety are deliberately separate
 * concerns; this function is entirely the former.
 *
 * FINAL_READINESS_AUDIT.md F-30: project-scope safety must not depend on
 * `classifyTurn`'s verb label — the live incident's own wording
 * ("Endurskipuleggðu…") classifies `read`/`needsMultiStep`, never `write`,
 * yet the model can and does emit a project-scoped write on that turn. So
 * this no longer gates on `intent.verb`: it always attempts resolution, and
 * the caller (`agentController.ts`) always threads whatever it returns into
 * `ExecutionContext.projectScope` as the turn's scope — regardless of how
 * the turn classified. `intent` is kept as a parameter (unused here now)
 * rather than removed, so a future caller cannot silently drop it without a
 * compile error at every call site.
 *
 * POST_READY_BACKLOG.md R-1: returns the full `ProjectScopeState`, never a
 * bare `null` — see that type's own doc comment for why collapsing
 * "ambiguous" and "cannot be resolved" into "nothing was named" was itself
 * the defect. `ambiguous`/`explicit_unresolved` are exactly as much a HINT
 * as `trusted` always was; the difference from before is that the caller no
 * longer has to throw the distinction away to get a value it can check.
 */
export async function preflightProject(
  message: string,
  _intent: TurnIntent
): Promise<ProjectScopeState> {
  let projects: any[] = [];
  try {
    projects = (await tauriAdapter.invoke<any[]>('project:list', undefined)) || [];
  } catch {
    return { kind: 'none' }; // Never block a turn on an optimisation.
  }
  if (projects.length === 0) return { kind: 'none' };

  const haystack = normalizeText(message);
  let matches = projects.filter((p) => {
    const name = typeof p?.name === 'string' ? p.name.trim() : '';
    // Same certainty floor as the row preflight: a short name would be
    // "found" inside almost any message and prove nothing.
    if (name.length < MIN_LABEL_CHARS) return false;
    return haystack.includes(normalizeText(name));
  });

  if (matches.length > 1) {
    // A shorter project's complete name can be a substring of a longer,
    // UNRELATED project's name that also appears in the message — exactly
    // the live F-1c shape: "Hverfisgata 12" is a substring of "Hverfisgata
    // 12 - viðbygging". Prefer the most specific (longest) match rather than
    // call this genuinely ambiguous, mirroring `targetResolution.ts`'s own
    // asymmetric-containment reasoning for the same pair of names.
    const byLength = [...matches].sort(
      (a, b) => normalizeText(b.name).length - normalizeText(a.name).length
    );
    const longestNorm = normalizeText(byLength[0].name);
    const allNested = byLength.slice(1).every((p) => longestNorm.includes(normalizeText(p.name)));
    if (allNested) matches = [byLength[0]];
  }

  // More than one REAL, mutually-independent project name in the same
  // message is genuinely ambiguous — hand the turn back rather than guess
  // which one is the target. R-1: unlike before, this is now a DISTINCT,
  // load-bearing state — not the same `null` a turn naming nothing produces.
  if (matches.length > 1) {
    return { kind: 'ambiguous', candidates: matches.map((p) => ({ id: p.id, name: p.name })) };
  }
  if (matches.length === 0) {
    // R-1: no real project's name appears anywhere, but the message may
    // still be explicitly naming ONE by a quoted reference the app cannot
    // identify — a request naming a project that does not exist is not the
    // same as a request naming no project at all, and must not be treated
    // as if it were.
    const explicitRef = findExplicitProjectReference(message);
    return explicitRef ? { kind: 'explicit_unresolved', reference: explicitRef } : { kind: 'none' };
  }
  const candidate = matches[0];

  // FINAL_READINESS_AUDIT.md F-29: the check above only collapses nesting
  // between projects that BOTH already passed the strict, dash-normalised
  // containment test. A dash-less, comma'd, or unspaced-hyphen reference to
  // the LONGER project never enters `matches` at all — its normalised name
  // still carries a dash character that the message does not — so the
  // shorter project resolves ALONE, with total (and false) confidence.
  //
  // `looseText` strips dashes/commas outright rather than merely
  // canonicalising them, so it can see what the strict check cannot: would
  // some OTHER, unmatched project's name — punctuation stripped — ALSO be
  // found in the message once ITS punctuation is stripped, in a way that
  // nests the candidate we are about to return inside it? If so, the
  // message may be naming that longer project informally, and resolving the
  // shorter one would be exactly the wrong-project write that overwrote
  // "Hverfisgata 12"'s operating profile in production. Refuse to hint at
  // all rather than guess which one is meant — recall is cheap to lose here
  // ("the model looks it up itself"); a false positive is not.
  //
  // R-1: this is now `ambiguous` (two real, concrete candidates — the exact
  // match and the suspected longer one), not `null` — a lone model-supplied
  // id can no longer slip through simply because the caller had nothing to
  // compare it against.
  const looseHaystack = looseText(message);
  const looseCandidate = looseText(candidate.name);
  let unsafeOther: { id: string; name: string } | null = null;
  for (const p of projects) {
    if (p.id === candidate.id) continue;
    const name = typeof p?.name === 'string' ? p.name.trim() : '';
    if (name.length < MIN_LABEL_CHARS) continue;
    const looseOther = looseText(name);
    if (!looseOther || looseOther === looseCandidate) continue;
    if (looseOther.includes(looseCandidate) && looseHaystack.includes(looseOther)) {
      unsafeOther = { id: p.id, name };
      break;
    }
  }
  if (unsafeOther) {
    return {
      kind: 'ambiguous',
      candidates: [
        { id: candidate.id, name: candidate.name },
        unsafeOther,
      ],
    };
  }

  return { kind: 'trusted', projectId: candidate.id, projectName: candidate.name };
}

/**
 * Render the resolved project scope for the live-context tail.
 *
 * `trusted` is framed the same way `renderPreflight` is: "already looked
 * up", to be used verbatim, and explicitly not license to invent or reuse a
 * different id. `ambiguous`/`explicit_unresolved` tell the model plainly
 * that it must not guess — the model is free to ask the user to clarify,
 * but nothing here is an id it may invent or borrow from elsewhere in its
 * own context.
 */
export function renderProjectPreflight(scope: ProjectScopeState): string {
  if (scope.kind === 'trusted') {
    return [
      '## Explicit target project',
      'The message names this project by name. If your action targets it, use',
      'this EXACT id for projectId — do NOT invent one, and do NOT reuse a',
      "different project's id from elsewhere in this context:",
      '',
      `- "${scope.projectName}" = ${scope.projectId}`,
    ].join('\n');
  }
  if (scope.kind === 'ambiguous') {
    const names = scope.candidates.map((c) => `"${c.name}"`).join(' or ');
    return [
      '## Explicit target project — AMBIGUOUS',
      `The message could name more than one project (${names}) and the app`,
      'could not tell which. Do NOT guess an id for either one. If a',
      'project-scoped action is needed, ask the user to say which project',
      'explicitly, or state that it could not be identified — any write will',
      'be refused until it is.',
    ].join('\n');
  }
  if (scope.kind === 'explicit_unresolved') {
    return [
      '## Explicit target project — NOT FOUND',
      `The message names a project ("${scope.reference}") that could not be`,
      'identified. Do NOT invent or reuse an id from elsewhere in this',
      'context. Tell the user the project could not be identified, or ask',
      'them to check the name — any write will be refused until it resolves.',
    ].join('\n');
  }
  return '';
}
