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
 * This is also what the Rust API server calls through the bridge, so the
 * Telegram and Catch-Up surfaces get the user's configured provider instead of
 * being hardwired to the local model — the half of the one-assistant work that
 * the tool bridge did not cover.
 */
import { cloudAvailable } from './aiRouting';
import { getCloudServiceWithFallback } from './cloudProviderFactory';
import { ollamaService } from './ollamaService';
import { MODELS } from './models';
import { explainCloudFailure } from './cloudErrors';
import { appError, appLog } from '../store/useLogStore';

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

  if (!cloudAvailable()) {
    return { text: (await runLocal()).trim(), usedCloud: false };
  }

  try {
    // Cloud-to-cloud-to-local: tries every configured cloud provider before
    // this function's own local fallback ever runs — see cloudProviderFactory.ts.
    const cloud = getCloudServiceWithFallback();
    const res = await cloud.chat(prompt, system, { temperature, maxTokens });
    return { text: (res.response || '').trim(), usedCloud: true };
  } catch (e) {
    // Name the cause. The generic fallback message is what made a 429, a 402, a
    // 404 and a dead network look identical.
    const explained = explainCloudFailure(e, model);
    appError('[RoutedChat]', `Cloud turn failed (${source})`, { error: explained });

    if (!fallbackToLocal) throw e;

    appLog('[RoutedChat]', 'Falling back to the local model', { source });
    return { text: (await runLocal()).trim(), usedCloud: false, cloudError: explained };
  }
}
