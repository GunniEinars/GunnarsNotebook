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
}

/** Which registers carry a human-facing reference number worth pre-resolving. */
interface ReferenceSource {
  register: RegisterId;
  channel: string;
  /** Prefixes a user types for this register, upper-case. */
  prefixes: string[];
  /** The column holding the reference number. */
  refOf: (row: any) => string;
  labelOf: (row: any) => string;
}

/**
 * Only registers whose rows carry a stable, user-typed reference are listed.
 *
 * Tasks and notes are deliberately absent: they are identified by free-text
 * title, where an exact match is not safe to assume and `resolveWriteTarget`'s
 * tiered matching (with its ambiguity refusal) is the right mechanism.
 */
const SOURCES: ReferenceSource[] = [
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
];

/** `RFI-4`, `rfi 004`, `RFI-004` all normalise to the same key. */
function normalizeRef(raw: string): string {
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
export async function preflightEntities(
  message: string,
  intent: TurnIntent,
  opts: { projectId?: string; maxLookups?: number } = {}
): Promise<ResolvedEntity[]> {
  const refs = intent.references.length ? intent.references : extractReferences(message);
  if (refs.length === 0) return [];

  const maxLookups = opts.maxLookups ?? 3;
  const wanted = new Map<RegisterId, Set<string>>(); // register -> normalised refs

  for (const ref of refs) {
    const prefix = ref.split('-')[0]?.toUpperCase() ?? '';
    for (const src of SOURCES) {
      if (!src.prefixes.includes(prefix)) continue;
      // If the message named registers, honour that; a bare "CO-7" with no
      // register word still resolves, because the prefix IS the register.
      if (intent.registers.size > 0 && !intent.registers.has(src.register)) continue;
      const key: RegisterId = src.register;
      if (!wanted.has(key)) wanted.set(key, new Set());
      wanted.get(key)!.add(normalizeRef(ref));
    }
  }

  const registers = [...wanted.keys()].slice(0, maxLookups);
  const resolved: ResolvedEntity[] = [];

  for (const register of registers) {
    const src = SOURCES.find((s) => s.register === register);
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

    const targets = wanted.get(register)!;
    for (const row of rows) {
      const rowRef = normalizeRef(src.refOf(row));
      if (!rowRef || !targets.has(rowRef)) continue;
      if (typeof row.id !== 'string' || !row.id) continue;
      resolved.push({
        reference: rowRef,
        register,
        id: row.id,
        label: src.labelOf(row),
        status: typeof row.status === 'string' ? row.status : undefined,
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
    if (!byReference.has(e.reference)) byReference.set(e.reference, []);
    byReference.get(e.reference)!.push(e);
  }
  return [...byReference.values()].filter((rows) => rows.length === 1).map((rows) => rows[0]);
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
    const label = e.label ? ` — "${e.label}"` : '';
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
