/**
 * Deterministic "the chat turn was accepted" readiness for the native harnesses.
 *
 * Background — the intermittent artifact-journey "chat did not start":
 * every harness proved a turn had STARTED by catching the textarea's `disabled`
 * attribute, which React derives from `loading`. That attribute is TRANSIENT. A
 * turn that starts and finishes between two polls sets and clears it without the
 * poller ever observing it, and the harness reports `chat did not start` for a
 * turn that ran perfectly.
 *
 * `handleSend()` clears the input synchronously (`setInput('')`) in the SAME
 * React update that appends the user bubble and sets `loading`, so an emptied
 * box is DURABLE evidence the send was accepted. This wait accepts EITHER a
 * cleared input OR an observed `disabled`, so it can only be MORE reliable than
 * the old check, never less: a non-empty box that never starts still times out
 * with the same diagnostic.
 *
 * A cleared input also implies `loading` was committed in that same render, so
 * the harness's existing finish wait (`disabled === null`) stays sound.
 *
 * Harness-only: no product code, no retry-until-green — a turn that genuinely
 * fails to start still fails the wait, it is never retried here.
 *
 * Assumption: callers type a NON-EMPTY message before pressing Enter (all native
 * harnesses do). An empty send never reaches `handleSend`'s accept path, so this
 * wait cannot distinguish it from an accepted send; it is left to the scenario's
 * own state assertions, exactly as before.
 */

export async function waitForChatStart(
  driver,
  textarea,
  { timeoutMs = 5000, message = 'chat did not start', pollMs = 25 } = {},
) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await driver
      .executeScript(
        'const t = arguments[0]; return { value: t.value, disabled: !!t.disabled };',
        textarea,
      )
      .catch(() => null);
    // Durable acceptance: the input was cleared, or `loading` was observed.
    if (state && (state.disabled === true || state.value === '')) return;
    if (Date.now() >= deadline) throw new Error(message);
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
