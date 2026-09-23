/**
 * THREAD → ENTITY memory — the durable half of semantic grounding.
 *
 * WHY THIS EXISTS
 *
 * Association already remembers which PROJECT a conversation belongs to: a
 * confirmed association is written onto the row itself, and later messages in
 * the thread read it back (`loadThreadProjects`). Nothing remembered which
 * ENTITY the thread was about.
 *
 * So the ordinary lifecycle of an RFI conversation was unlearnable. `RFI-031` is
 * named in the first message, answered three messages later, and a fourth
 * message that says only "confirmed with the structural engineer" arrives a week
 * after that. Without thread memory the fourth message starts from zero every
 * time, and the only way it could ever be grounded is if the model guessed — which
 * is exactly what this codebase does not allow.
 *
 * WHAT IT IS NOT
 *
 * Thread memory supplies a CANDIDATE. It never decides truth: a linked entity
 * still has to be selected by the model and still has to be supported by a
 * verbatim excerpt from the message before `findings.ts` will let it become a
 * finding, let alone a proposal. A message in a thread about RFI-031 that says
 * "unrelated, ignore" produces an information-only finding, which is correct.
 *
 * WHY `entity_links` AND NOT A NEW TABLE
 *
 * `entity_links` (schema v25) is the generic edge table this codebase already
 * built for exactly this — "the conversation-to-entity links (email/meeting ->
 * the work it concerns)", by its own doc comment — and its
 * `UNIQUE(from_type, from_id, to_type, to_id, relation)` makes re-asserting a
 * link idempotent, which is what lets this be called on every analysis without
 * accumulating rows. It also gestures at `projects(id) ON DELETE CASCADE`, so the
 * memory dies with the project rather than outliving it.
 *
 * Freezing or Closing a project does NOT destroy these edges — no row is deleted
 * by a lifecycle change, and the release requires that historical evidence stays
 * evidence. The lifecycle gates apply where they belong: at proposal creation and
 * mutation.
 */

import { ipc } from '../ipc';
import type { Communication } from './types';

/** `from_type` for a conversation identity. */
export const THREAD_LINK_TYPE = 'communication_thread';
/** `relation` for "this conversation is about that entity". */
export const THREAD_ENTITY_RELATION = 'thread_about';

/** At most this many entities are remembered per conversation. */
const MAX_LINKS_PER_THREAD = 8;

/**
 * The entity ids this conversation has previously been grounded to, for one
 * project. Bounded, and never used to bypass validation.
 */
export async function loadThreadEntityIds(
  communication: Pick<Communication, 'provider' | 'threadId'>,
  projectId: string,
): Promise<string[]> {
  const threadKey = threadIdentity(communication);
  if (!threadKey) return [];
  try {
    const links = (await ipc.entityLink.list(THREAD_LINK_TYPE, threadKey, projectId)) ?? [];
    return [
      ...new Set(
        links
          .filter((l) => String(l.relation ?? '') === THREAD_ENTITY_RELATION)
          .map((l) => String(l.toId ?? ''))
          .filter(Boolean),
      ),
    ].slice(0, MAX_LINKS_PER_THREAD);
  } catch {
    // Memory is a HINT. A read failure degrades to "no prior", never to a guess
    // and never to an error the caller has to handle.
    return [];
  }
}

/**
 * Remember that this conversation is about these entities.
 *
 * Called with the VALIDATED findings' targets — never with the model's raw
 * choices — so what is persisted is the same thing the evidence check already
 * passed. Idempotent by construction: `entity_links` is UNIQUE on the edge, and
 * `entity_link_create` uses `INSERT OR IGNORE`, so re-running an analysis of the
 * same message adds nothing.
 */
export async function rememberThreadEntities(
  communication: Pick<Communication, 'provider' | 'threadId' | 'id'>,
  projectId: string,
  entities: Array<{ entityType: string; entityId: string; label?: string }>,
): Promise<number> {
  const threadKey = threadIdentity(communication);
  if (!threadKey || entities.length === 0) return 0;

  let written = 0;
  for (const entity of entities.slice(0, MAX_LINKS_PER_THREAD)) {
    if (!entity.entityId || !entity.entityType) continue;
    try {
      await ipc.entityLink.create({
        projectId,
        fromType: THREAD_LINK_TYPE,
        fromId: threadKey,
        toType: entity.entityType,
        toId: entity.entityId,
        relation: THREAD_ENTITY_RELATION,
        // The note records WHICH message established the link, so a wrong edge
        // can be traced back to the analysis that created it.
        note: `established by ${communication.id}${entity.label ? ` (${entity.label})` : ''}`,
      });
      written += 1;
    } catch {
      // A link that could not be written costs the NEXT message a weaker hint,
      // nothing more. Never let it fail the analysis.
    }
  }
  return written;
}

/**
 * The conversation identity a link hangs off.
 *
 * `provider:threadId` — the same pair the exactly-once boundary uses, so a thread
 * id reused by a different provider cannot collide, and an empty thread id (a
 * provider that publishes none) produces no key at all rather than a link every
 * such message would share.
 */
export function threadIdentity(communication: Pick<Communication, 'provider' | 'threadId'>): string {
  const provider = String(communication.provider ?? '').trim();
  const threadId = String(communication.threadId ?? '').trim();
  if (!provider || !threadId) return '';
  return `${provider}:${threadId}`;
}
