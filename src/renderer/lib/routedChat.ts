/**
 * One routed, non-streaming chat turn.
 *
 * "Ask cloud if it is configured, otherwise local, and fall back to local when
 * cloud fails" was written out by hand in `atlasGanttService`,
 * `atlasRiskNarrativeService`, `weeklyStatusService`, `digestService` and
 * `kickoffWizardService`. Each was subtly its own: some caught the cloud failure
 * and fell back silently, some let it throw, none of them said which backend had
 * answered, and none reported *why* cloud had failed — so a user whose free-tier
 * model was rate-limited saw a quietly worse answer with no explanation.
 *
 * Same class as the thirteen hand-written copies of the provider test that
 * `aiRouting` now owns: identical today, drifting tomorrow.
 *
 * This was also what the Rust API server called through the renderer chat
 * bridge — but that bridge's ONLY caller was the retired laptop-assistant
 * endpoint. The **Telegram** chat turn never used `routedChat`; it runs on the
 * local inference backend directly (see CLAUDE.md's v3.79.15 removal note).
 * `routedChat` is therefore DORMANT in production as of v3.79.15, retained as
 * deferred technical debt. It still owns the claim guard (`checkTurnClaim`) for
 * whatever surface adopts it.
 */
import { cloudAvailable } from './aiRouting';
import { hasActionFence, maskForeignNamedFences } from './atlasRuntime/actionFence';
import {
  checkTurnClaim,
  classifyTurn,
  fabricationNotice,
  mismatchedClaimNotice,
  readStatusNotice,
  unsupportedAffirmationNotice,
  unfulfilledIntentNotice,
  unattemptedWriteNotice,
} from './atlasRuntime';
import { routeCapability } from './atlasRuntime/capability';
import { claimWriteFamilyFor } from './atlasRuntime/documentWriteTurn';
import { getCloudServiceWithFallback } from './cloudProviderFactory';
import { ollamaService } from './ollamaService';
import { MODELS } from './models';
import { explainCloudFailure } from './cloudErrors';
import { appError, appLog, appWarn } from '../store/useLogStore';

export interface RoutedChatOptions {
  /** Defaults to the foreground model when running locally. */
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /**
   * Recorded in the log so a slow or failed turn can be traced to the surface
   * that asked for it — chat, telegram, catchup, a background service.
   */
  source?: string;
  /**
   * Set false for work that must not silently become a local answer — a
   * client-facing document, say. Default true: for most callers a worse answer
   * beats no answer, but the choice belongs to the caller.
   */
  fallbackToLocal?: boolean;
}

export interface RoutedChatResult {
  text: string;
  /** Which backend actually answered — not which one was configured. */
  usedCloud: boolean;
  /** Present when cloud was tried and failed, already explained in plain words. */
  cloudError?: string;
}

/**
 * Run one turn and return the text.
 *
 * Throws only when there is no answer at all. A cloud failure that falls back
 * successfully is reported in `cloudError`, not raised — the caller has an
 * answer, and hiding *why* it came from somewhere else is how "check your API
 * key" ended up being shown for a rate limit.
 */
/**
 * Does this reply carry an action block Rust will actually execute?
 *
 * The Telegram/API path is: renderer answers → Rust parses action blocks out of
 * the TEXT → Rust runs them through the tool bridge. So if the text carries no
 * action block, nothing will run, and a reply that claims a completed change is
 * a fabrication that reaches the PM's phone with no tool ever dispatched.
 *
 * The question is therefore "will the OTHER parser find a call here", and the
 * answer needs BOTH halves: a tool NAME (what makes a block a call) and one of
 * the two shapes the reader dispatches from — a recognised fence (the family in
 * `atlasRuntime/actionFence.ts`, so `tool` and `artifact` count; 3.79.4) or a
 * bare single-line JSON object. A recognised fence whose body names no tool (a
 * whole document, plain prose) executes nothing, so it must not silence the
 * correction.
 */
function carriesToolCall(text: string): boolean {
  if (!/"(?:name|tool)"\s*:\s*"[a-z0-9_]+"/i.test(text)) return false;
  if (hasActionFence(text)) return true;
  // Bare single-line objects count — but not one written inside a named code
  // fence, which the Rust reader treats as that fence's content (3.79.4).
  return maskForeignNamedFences(String(text ?? ''))
    .split(/\r?\n/)
    .some((line) => {
      const trimmed = line.trim();
      return trimmed.startsWith('{') && /"(?:name|tool)"/.test(trimmed);
    });
}

/** Exported for the fence-contract regression (3.79.4): the routed surface must
 *  recognise exactly what the renderer's parser and the Rust reader do. */
export { carriesToolCall };

export async function routedChat(
  prompt: string,
  system: string,
  options: RoutedChatOptions = {}
): Promise<RoutedChatResult> {
  const {
    model,
    temperature = 0.3,
    maxTokens = 800,
    source = 'app',
    fallbackToLocal = true,
  } = options;

  const runLocal = async (): Promise<string> => {
    const res = await ollamaService.executeChatRequest(
      prompt,
      system,
      undefined,
      model || MODELS.foreground
    );
    return res.content || '';
  };

  /**
   * Never hand back a reply that CLAIMS a change no tool will make.
   *
   * Reported live on the in-app chat and fixed there first; this applies the same
   * rule to whatever surface calls `routedChat`. NOTE: the Telegram chat turn does
   * NOT call `routedChat` (it runs on the local backend directly), so this guard
   * does not currently cover Telegram. The rule and its wording live in ONE place
   * (`atlasRuntime/claimCheck.ts`) — two copies of a safety rule drift, which is
   * the failure being fixed.
   */
  const verify = (text: string): string => {
    const trimmed = (text || '').trim();
    if (!trimmed || carriesToolCall(trimmed)) return trimmed;
    const intent = classifyTurn(prompt);
    // No action block means Rust will dispatch nothing, so no tool ran and none
    // was even attempted — whatever this reply says, the register is untouched.
    // The reply text is MODEL-authored; this surface composes no app receipts
    // into it, so it is the model segment by construction.
    //
    // The correction FAMILY is read from the same capability router the chat
    // uses, so a Work Product create on Telegram is not answered with the
    // register-row wording: there is no row, and the PM would go looking for one.
    const family = claimWriteFamilyFor(routeCapability(prompt, intent));
    const claim = checkTurnClaim({
      intent,
      modelText: trimmed,
      appliedTools: [],
      executedTools: [],
      userMessage: prompt,
    });
    if (claim.fabricated) {
      appError('[RoutedChat]', 'Reply claimed a change with no action block — correcting', {
        source,
        reason: claim.reason,
        readMismatch: claim.readMismatch,
      });
      if (claim.affirmedOnly) return trimmed + unsupportedAffirmationNotice(intent.language);
      // An attachment-read claim has its own correction: "no tool ran" is true
      // here, but the read notice is what the user needs to know about the file.
      if (claim.readMismatch) return trimmed + readStatusNotice(intent.language, claim.readMismatch);
      // A write that DID apply must not be reported as "nothing was changed".
      if (claim.wroteSomethingElse) return trimmed + mismatchedClaimNotice(intent.language);
      return trimmed + fabricationNotice(intent.language, false, family);
    }
    // The other two shapes of the same failure were never handled here, on the
    // surface a PM uses from site — which is where this codebase has repeatedly
    // found that a safety fix had not landed.
    if (claim.announcedOnly) {
      appWarn('[RoutedChat]', 'Reply announced an action with no action block', { source });
      return trimmed + unfulfilledIntentNotice(intent.language, false, family);
    }
    if (claim.unattempted) {
      appWarn('[RoutedChat]', 'Write request answered with no action block', { source });
      return trimmed + unattemptedWriteNotice(intent.language, family);
    }
    return trimmed;
  };

  if (!cloudAvailable()) {
    return { text: verify(await runLocal()), usedCloud: false };
  }

  try {
    // Cloud-to-cloud-to-local: tries every configured cloud provider before
    // this function's own local fallback ever runs — see cloudProviderFactory.ts.
    const cloud = getCloudServiceWithFallback();
    const res = await cloud.chat(prompt, system, { temperature, maxTokens });
    return { text: verify(res.response || ''), usedCloud: true };
  } catch (e) {
    // Name the cause. The generic fallback message is what made a 429, a 402, a
    // 404 and a dead network look identical.
    const explained = explainCloudFailure(e, model);
    appError('[RoutedChat]', `Cloud turn failed (${source})`, { error: explained });

    if (!fallbackToLocal) throw e;

    appLog('[RoutedChat]', 'Falling back to the local model', { source });
    return { text: verify(await runLocal()), usedCloud: false, cloudError: explained };
  }
}
