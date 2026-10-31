/**
 * The one place Atlas decides how a message reaches the user — chat bubble,
 * OS toast, or Telegram. Used to be five: only the `send_telegram_message`
 * tool handler ran text through `alertQuality.ts`'s quality/dedup gate,
 * while the "ask" flow, scheduled intents, the daily digest and rule-engine
 * alerts each fired `telegram:sendPush` directly, ungated. Centralizing here
 * means every one of them inherits the same gate, the same dedup, and now a
 * presence-aware channel choice, instead of five copies that could drift.
 *
 * Dedup fingerprints the RAW validated message, not the channel-specific
 * formatted text — so the same finding isn't treated as "new" just because
 * presence flipped between two cycles and it went out through a different
 * channel with different wrapping.
 */

import { tauriAdapter } from '../tauriAdapter';
import { agentController } from '../agentController';
import { useAtlasProactiveStore } from '../../store/useAtlasProactiveStore';
import { getCurrentPresence } from './presenceTracking';
import {
  validateAlertMessage,
  composeAlert,
  classifyDuplicateAlert,
  rememberAlert,
  type DuplicateKind,
} from './alertQuality';
import { sendOsToast } from './osToast';

export type AtlasDeliveryResult =
  | { status: 'sent'; channel: 'chat' | 'toast' | 'telegram'; text: string }
  | { status: 'blocked'; reason: string }
  | { status: 'duplicate'; kind: DuplicateKind }
  | { status: 'telegram_failed' };

export interface DeliverAtlasMessageInput {
  text: string;
  project?: string;
  reason?: string;
}

/** Natural chat framing — deliberately NOT `composeAlert`'s "⚠️ Atlas alert —" header, which stays Telegram-only. */
function formatForChat(message: string, project?: string, reason?: string): string {
  const parts: string[] = [];
  const p = project?.trim();
  if (p) parts.push(`**${p}**`);
  const r = reason?.trim();
  if (r && !message.toLowerCase().includes(r.toLowerCase())) parts.push(r);
  parts.push(message);
  return parts.join('\n\n');
}

function toastTitle(project?: string): string {
  return project?.trim() ? `Atlas — ${project.trim()}` : 'Atlas';
}

/**
 * Live-append + durable persistence, in one call so neither is ever forgotten.
 * Exported so call sites whose text doesn't fit the alert-quality gate (the
 * daily digest is long, structured, code-composed report text; an approval
 * request is a structured prompt, not free text) can still land in the same
 * chat surface without duplicating "how a message gets into Atlas's chat."
 */
export async function deliverToChat(
  text: string,
  project?: string,
  extraMetadata?: Record<string, unknown>
): Promise<void> {
  const metadata =
    project || extraMetadata ? { ...(project ? { projectName: project } : {}), ...extraMetadata } : undefined;
  useAtlasProactiveStore.getState().appendLive({ content: text, timestamp: Date.now(), metadata });
  try {
    await agentController.recordAssistantNotice(text, { metadata });
  } catch (e) {
    console.warn('[atlasMessenger] Failed to persist proactive notice:', e);
  }
}

export async function deliverAtlasMessage(input: DeliverAtlasMessageInput): Promise<AtlasDeliveryResult> {
  const check = validateAlertMessage(input.text);
  if (!check.ok) return { status: 'blocked', reason: check.reason };

  // Distinguish an exact repeat (this precise text WAS delivered inside the
  // window) from a near repeat (only something similar was). A caller that
  // reports "delivered" must not do so on the `near` assumption.
  const duplicate = classifyDuplicateAlert(check.text);
  if (duplicate) return { status: 'duplicate', kind: duplicate };

  const presence = getCurrentPresence();
  const chatText = formatForChat(check.text, input.project, input.reason);

  if (presence === 'away') {
    const telegramText = composeAlert(check.text, input.project, input.reason);
    let sent = false;
    try {
      sent = (await tauriAdapter.invoke<boolean>('telegram:sendPush', { text: telegramText })) === true;
    } catch {
      sent = false;
    }
    if (!sent) return { status: 'telegram_failed' };
    rememberAlert(check.text);
    await deliverToChat(chatText, input.project); // silent — continuity for when the user returns
    return { status: 'sent', channel: 'telegram', text: telegramText };
  }

  if (presence === 'nearby') {
    await deliverToChat(chatText, input.project);
    await sendOsToast(toastTitle(input.project), check.text);
    rememberAlert(check.text);
    return { status: 'sent', channel: 'toast', text: chatText };
  }

  // atDesk
  await deliverToChat(chatText, input.project);
  rememberAlert(check.text);
  return { status: 'sent', channel: 'chat', text: chatText };
}
