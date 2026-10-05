/**
 * The EFFECTIVE provider, for anything the user reads.
 *
 * `aiProvider` is the transport choice ('ollama' | 'openrouter' | 'hybrid'); the
 * actual cloud provider is `cloudProvider` ('openrouter' | 'gemini' | 'deepseek'
 * | 'openai-compatible'). Labelling a Gemini turn "OpenRouter Cloud" because
 * `aiProvider === 'openrouter'` is a lie about which service answered — and the
 * AI-requests panel already shows the canonical provider for real. This is the
 * one resolver the display surfaces use, so a badge cannot drift from dispatch.
 */

export type CloudProviderId = 'openrouter' | 'gemini' | 'deepseek' | 'openai-compatible';

/** The brand label for a configured cloud provider. Proper nouns stay untranslated. */
export function cloudProviderLabel(provider: string | undefined): string {
  switch (provider) {
    case 'gemini':
      return 'GEMINI DIRECT';
    case 'deepseek':
      return 'DEEPSEEK DIRECT';
    case 'openai-compatible':
      return 'CUSTOM ENDPOINT';
    case 'openrouter':
    default:
      return 'OPENROUTER';
  }
}

export type AiProviderId = 'ollama' | 'openrouter' | 'hybrid';

/**
 * The effective provider label for a chat mode.
 *
 * - fully local → local (unchanged)
 * - cloud or hybrid → the ACTUAL configured cloud provider, never assumed
 *   to be OpenRouter.
 */
export function effectiveProviderLabel(
  aiProvider: AiProviderId | string | undefined,
  cloudProvider: string | undefined
): string {
  if (aiProvider === 'ollama') return 'LOCAL LLAMA.CPP';
  return cloudProviderLabel(cloudProvider);
}
