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
