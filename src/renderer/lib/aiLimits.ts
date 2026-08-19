/**
 * Per-request generation limits, read from the settings store at CALL TIME.
 *
 * Deliberately functions, not constants: reading at call time is what lets the Settings sliders
 * take effect without an app restart. Capture any of these into a module-level const and that
 * property quietly stops responding to the UI.
 *
 * Each falls back to the MODELS.LIMITS default when the store has not hydrated yet — which does
 * happen, since the first background agent can fire before the persisted store is rehydrated.
 *
 * Shared by both AI services, so it lives outside either.
 */

import { MODELS } from './models';
import { useAiSettingsStore } from '../store/useAiSettingsStore';

/** Fixed context window. NEVER vary this mid-session — it forces a KV cache reallocation. */
export const STANDARD_NUM_CTX = MODELS.DEFAULT_NUM_CTX; // 16384

/** Max output tokens for interactive chat. */
export function CHAT_NUM_PREDICT(): number {
  return useAiSettingsStore.getState()?.chatNumPredict ?? MODELS.LIMITS.chat.num_predict;
}

/** Max output tokens for tool routing / structured output. Kept small and deterministic. */
export function TOOL_NUM_PREDICT(): number {
  return useAiSettingsStore.getState()?.toolNumPredict ?? MODELS.LIMITS.tool.num_predict;
}

/** Max output tokens for deep analysis, doc synthesis and OCR. */
export function OCR_NUM_PREDICT(): number {
  return useAiSettingsStore.getState()?.deepNumPredict ?? MODELS.LIMITS.deep.num_predict;
}

/**
 * Whether the local model may emit a `<think>` block before answering.
 *
 * Interactive chat ONLY. Tool, agent and background paths must never opt in — a think block at
 * ~10 tok/s would stall the Atlas loop. Enforced by streamChatResponse's `allowThinking`
 * parameter, which defaults to false. See AiSettings.localThinking.
 */
export function LOCAL_THINKING(): boolean {
  return useAiSettingsStore.getState()?.localThinking ?? false;
}

/** BACKWARD COMPATIBILITY: referenced by other modules as a constant. */
export const TOOL_ROUTER_NUM_PREDICT = MODELS.LIMITS.tool.num_predict;
