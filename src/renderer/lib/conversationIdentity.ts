/**
 * The one Atlas main-chat conversation. Global Atlas, the header panel and the
 * unified surface adapter all read this same id, so "global" can never be two
 * identities that drift apart.
 */
export const MAIN_CHAT_CONVERSATION_ID = 'default-main-chat';

/**
 * The ONE conversation identity used for durable transcript storage AND for the
 * Notebook panel's in-memory display bucket.
 *
 * A conversation is identified by its canonical conversation id plus the project
 * scope it is displayed under. The portfolio (no project) is the base id; a
 * project conversation is `conversationId::projectId`.
 *
 * Deliberately a pure function with no store, IPC or React dependency: the
 * controller's persistence boundary and the notebook display store must agree on
 * the identity, and a second spelling of this rule is how two surfaces drift
 * apart.
 */
export function conversationStorageId(
  conversationId: string,
  projectId?: string | null
): string {
  return projectId ? `${conversationId}::${projectId}` : conversationId;
}

/** The two fields a stored message carries that decide where it belongs. */
export interface ConversationOwnershipFields {
  /** Durable ownership: the storage project of the row that holds it. */
  conversationProjectId?: string | null;
  /** The EFFECTIVE project of the turn that produced it (not ownership). */
  projectId?: string;
}

/**
 * May this stored message be shown/replayed as part of the conversation
 * identified by `storageProjectId`?
 *
 *   • the portfolio conversation (`undefined`) reads its whole row — it owns
 *     every message stored there;
 *   • an OWNED message belongs to exactly the conversation stamped on it. A
 *     message stamped `null` (portfolio) is therefore never offered to a
 *     project conversation, however its effective tag reads;
 *   • an UNSTAMPED message predates ownership (or came through the one-time
 *     legacy row). It keeps the historical tagged rule, so an older database
 *     still reads, and a legacy row is still filtered per project.
 *
 * `rowProjectId` is the project recorded on the row the message was read from,
 * which is what let an untagged legacy message be attributed to that row.
 */
export function messageBelongsToConversation(
  message: ConversationOwnershipFields | null | undefined,
  storageProjectId: string | undefined,
  rowProjectId?: string
): boolean {
  if (!storageProjectId) return true;
  const owner = message?.conversationProjectId;
  if (owner !== undefined) return owner === storageProjectId;
  return (
    message?.projectId === storageProjectId ||
    (!message?.projectId && rowProjectId === storageProjectId)
  );
}
