/**
 * User-activity clock for the local AI stack.
 *
 * Background agents must not compete with the user for the CPU — on this machine the model
 * runs on the same cores as everything else, so a background job during an interactive turn
 * is directly felt as a slower answer. `agentPool` gates on how long the user has been idle.
 *
 * Lives on its own because BOTH AI services mark activity: the text service (llama-server)
 * and the Ollama specialist service. Owning it in either one would force the other to import
 * it just for a timestamp.
 *
 * Interactive paths only. Background/agent paths must NOT call noteUserRequest(), or the
 * idle check can never fire and background work starves itself forever.
 */

let _lastUserRequestTime = 0;

/** Mark that a user-facing request just started. */
export function noteUserRequest(): void {
  _lastUserRequestTime = Date.now();
}

/** Epoch ms of the last user-initiated LLM request. 0 if none this session. */
export function lastUserRequestTime(): number {
  return _lastUserRequestTime;
}
