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

const ASSISTANT_BODY = 'div.justify-start p.whitespace-pre-wrap';
const CHAT_INPUT =
  'textarea[aria-label="Innsláttarreitur spjallskilaboða"], textarea[aria-label="Chat message input"], textarea';

/**
 * Read the assistant answer ONCE the turn is genuinely terminal AND the answer
 * is visible — bounded, state-driven, and re-querying the DOM on every poll.
 *
 * Why this exists (reported live, chat-image acceptance, v3.79.21):
 * a single-shot `nodes[nodes.length - 1].innerText` taken after a `disabled ===
 * null` poll returned **0 chars** for a turn that does answer. A chat turn that
 * attaches an image runs a NON-STREAMING vision pre-pass first, and only then
 * appends the assistant placeholder (empty) and starts a LOCAL CPU answer that
 * routinely takes minutes. A completion signal that clears before that answer
 * commits therefore reads an empty placeholder and reports "no response" for a
 * turn the product completed. This waits for the two facts that actually mean
 * "the answer is on screen": the assistant body carries text, and the input is
 * no longer loading. It returns the last body text either way, so a turn that
 * TRULY produces no answer still fails the caller's assertion (this cannot
 * launder an empty product answer into a pass).
 *
 * The DOM is queried fresh inside the poll; no element handle is reused across
 * polls, so a re-render cannot leave a stale reference.
 */
export async function waitForAssistantAnswer(driver, { timeoutMs = 300000, pollMs = 250 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let text = '';
  for (;;) {
    const state = await driver
      .executeScript(`
        const nodes = [...document.querySelectorAll(${JSON.stringify(ASSISTANT_BODY)})];
        const ta = document.querySelector(${JSON.stringify(CHAT_INPUT)});
        return {
          text: nodes.length ? nodes[nodes.length - 1].innerText : '',
          loading: ta ? !!ta.disabled : false,
        };`)
      .catch(() => null);
    if (state) {
      text = typeof state.text === 'string' ? state.text : '';
      // Terminal AND visible: the turn has finished and the answer is on screen.
      if (text.trim().length > 0 && !state.loading) return text;
    }
    if (Date.now() >= deadline) return text;
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
