/**
 * The ONE rule for swapping a streamed assistant message for the controller's
 * final response.
 *
 * The stream and the final response are two views of the same turn. The stream
 * carries what the user has already read; the response is what will be
 * persisted. Replacing a non-empty stream with an EMPTY final body silently
 * deletes the answer — the B2 timeout defect: the controller yielded its
 * timeout notice, then returned `content: ''`, and ChatInterface replaced the
 * notice with nothing.
 *
 * A non-empty final body always wins (it is the authoritative, persisted
 * version, including app replacements such as the deterministic overview). An
 * empty final body must never erase text the user has already seen.
 *
 * Pure and unit-testable. `undefined`/`null` are treated as empty, so a fast
 * path that returns no content cannot wipe a streamed answer either.
 */
export function resolveFinalAssistantContent(
  finalContent: unknown,
  streamedContent: string
): string {
  if (typeof finalContent === 'string' && finalContent.trim().length > 0) {
    return finalContent;
  }
  return streamedContent ?? '';
}
