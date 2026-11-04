/**
 * Playbook Model Router — AI routing for Playbook Engine
 *
 * Routes playbook AI calls based on user AI mode settings (ollama/hybrid/openrouter).
 * Follows the same routing patterns as agentController and catchup modules.
 */

import { useAiSettingsStore, type AiSettings } from '../../store/useAiSettingsStore';
import { ollamaService, type OllamaChatMessage, type OllamaHealthStatus } from '../ollamaService';
import { getCloudService, type CloudResponse } from '../cloudProviderFactory';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
} from '../featureCloudConsent';
import { MODELS } from '../models';

export type AiMode = AiSettings['aiProvider'];
export type ModelPreference = 'local' | 'cloud';
export type StepType = 'ai_analysis' | 'tool_call' | 'approval' | 'notification' | 'conditional';

export interface ModelRouteResult {
  provider: 'ollama' | 'cloud';
  model: string;
  reason: string;
  fallbackAvailable: boolean;
}

export interface StepConfig {
  model?: 'local' | 'cloud';
  complexity?: number;
  contentLength?: number;
}

export interface RoutingOptions {
  preferLocal?: boolean;
  preferCloud?: boolean;
  complexity?: number;
}

const SIMPLE_CONTENT_THRESHOLD = 500;

export class PlaybookModelRouter {
  private static instance: PlaybookModelRouter;

  private constructor() {}

  static getInstance(): PlaybookModelRouter {
    if (!PlaybookModelRouter.instance) {
      PlaybookModelRouter.instance = new PlaybookModelRouter();
    }
    return PlaybookModelRouter.instance;
  }

  /**
   * Determines which model/provider to use for a playbook step
   * based on user AI mode and step requirements
   */
  getModelForStep(
    stepType: StepType,
    stepConfig: StepConfig,
    userAiMode: AiMode
  ): ModelRouteResult {
    const { cloudProvider } = useAiSettingsStore.getState();

    console.log(
      `[PlaybookModelRouter] getModelForStep: stepType=${stepType}, userAiMode=${userAiMode}, stepConfig=${JSON.stringify(stepConfig)}`
    );

    switch (userAiMode) {
      case 'ollama':
        return this.routeOllamaMode(stepConfig);

      case 'hybrid':
        return this.routeHybridMode(stepConfig, cloudProvider);

      case 'openrouter':
        return this.routeOpenrouterMode(stepConfig);

      default:
        console.warn(
          `[PlaybookModelRouter] Unknown aiProvider: ${userAiMode}, defaulting to Ollama`
        );
        return this.routeOllamaMode(stepConfig);
    }
  }

  private routeOllamaMode(_stepConfig: StepConfig): ModelRouteResult {
    console.log(`[PlaybookModelRouter] Routing for ollama mode (no cloud fallback)`);

    if (!this.isOllamaAvailable()) {
      return {
        provider: 'ollama',
        model: '',
        reason: 'Ollama unavailable - cannot proceed in ollama-only mode',
        fallbackAvailable: false,
      };
    }

    return {
      provider: 'ollama',
      model: MODELS.foreground,
      reason: 'Ollama-only mode: always use local model',
      fallbackAvailable: false,
    };
  }

  private routeHybridMode(stepConfig: StepConfig, _cloudProvider: string): ModelRouteResult {
    console.log(`[PlaybookModelRouter] Routing for hybrid mode`);

    const hasCloudConfigured = this.isCloudAvailable();
    const hasOllamaAvailable = this.isOllamaAvailable();

    if (stepConfig.model === 'local') {
      if (!hasOllamaAvailable) {
        console.warn(`[PlaybookModelRouter] Hybrid: step wants local but Ollama unavailable`);
        if (hasCloudConfigured) {
          return {
            provider: 'cloud',
            model: this.getCloudModel(),
            reason: 'Hybrid: fallback to cloud (Ollama unavailable, step requested local)',
            fallbackAvailable: false,
          };
        }
        return {
          provider: 'ollama',
          model: '',
          reason: 'Hybrid: Ollama unavailable, no cloud fallback configured',
          fallbackAvailable: false,
        };
      }
      return {
        provider: 'ollama',
        model: MODELS.foreground,
        reason: 'Hybrid: step explicitly requests local model',
        fallbackAvailable: hasCloudConfigured,
      };
    }

    if (stepConfig.model === 'cloud') {
      if (!hasCloudConfigured) {
        console.warn(`[PlaybookModelRouter] Hybrid: step wants cloud but cloud unavailable`);
        if (hasOllamaAvailable) {
          return {
            provider: 'ollama',
            model: MODELS.foreground,
            reason: 'Hybrid: fallback to Ollama (cloud unavailable, step requested cloud)',
            fallbackAvailable: false,
          };
        }
        return {
          provider: 'cloud',
          model: '',
          reason: 'Hybrid: cloud unavailable, no Ollama fallback',
          fallbackAvailable: false,
        };
      }
      return {
        provider: 'cloud',
        model: this.getCloudModel(),
        reason: 'Hybrid: step explicitly requests cloud model',
        fallbackAvailable: hasOllamaAvailable,
      };
    }

    return this.routeHybridAuto(stepConfig, hasCloudConfigured, hasOllamaAvailable);
  }

  private routeHybridAuto(
    stepConfig: StepConfig,
    hasCloudConfigured: boolean,
    hasOllamaAvailable: boolean
  ): ModelRouteResult {
    const contentLength = stepConfig.contentLength ?? 0;
    const complexity = stepConfig.complexity ?? 1;

    const isComplex = contentLength >= SIMPLE_CONTENT_THRESHOLD || complexity >= 3;

    if (isComplex && hasCloudConfigured) {
      return {
        provider: 'cloud',
        model: this.getCloudModel(),
        reason: `Hybrid: auto-route to cloud (content=${contentLength} chars, complexity=${complexity})`,
        fallbackAvailable: hasOllamaAvailable,
      };
    }

    if (hasOllamaAvailable) {
      return {
        provider: 'ollama',
        model: MODELS.foreground,
        reason: `Hybrid: auto-route to Ollama (content=${contentLength} chars, complexity=${complexity})`,
        fallbackAvailable: hasCloudConfigured,
      };
    }

    if (hasCloudConfigured) {
      return {
        provider: 'cloud',
        model: this.getCloudModel(),
        reason: 'Hybrid: no Ollama available, using cloud',
        fallbackAvailable: false,
      };
    }

    return {
      provider: 'ollama',
      model: '',
      reason: 'Hybrid: no providers available',
      fallbackAvailable: false,
    };
  }

  private routeOpenrouterMode(_stepConfig: StepConfig): ModelRouteResult {
    console.log(`[PlaybookModelRouter] Routing for openrouter mode (no local fallback)`);

    if (!this.isCloudAvailable()) {
      return {
        provider: 'cloud',
        model: '',
        reason: 'OpenRouter mode: cloud unavailable - cannot proceed',
        fallbackAvailable: false,
      };
    }

    return {
      provider: 'cloud',
      model: this.getCloudModel(),
      reason: 'OpenRouter mode: always use cloud provider',
      fallbackAvailable: false,
    };
  }

  /**
   * Execute an AI analysis call with proper routing
   */
  async executeWithRouting(
    prompt: string,
    systemPrompt: string,
    options: RoutingOptions = {}
  ): Promise<{ content: string; provider: 'ollama' | 'cloud' }> {
    const { aiProvider } = useAiSettingsStore.getState();
    const stepConfig: StepConfig = {
      model: options.preferLocal ? 'local' : options.preferCloud ? 'cloud' : undefined,
      complexity: options.complexity,
      contentLength: prompt.length,
    };

    const routeResult = this.getModelForStep('ai_analysis', stepConfig, aiProvider);

    console.log(`[PlaybookModelRouter] executeWithRouting: route=${JSON.stringify(routeResult)}`);

    if (!routeResult.model && routeResult.provider === 'ollama') {
      throw new Error('Ollama is not available. Please ensure Ollama is running.');
    }

    if (!routeResult.model && routeResult.provider === 'cloud') {
      throw new Error('Cloud provider is not available. Please configure your cloud settings.');
    }

    try {
      if (routeResult.provider === 'ollama') {
        const response = await this.executeWithOllama(prompt, systemPrompt);
        return { content: response, provider: 'ollama' };
      } else {
        const response = await this.executeWithCloud(prompt, systemPrompt);
        return { content: response, provider: 'cloud' };
      }
    } catch (error) {
      console.error(`[PlaybookModelRouter] Execution failed:`, error);

      if (
        routeResult.fallbackAvailable &&
        routeResult.provider === 'ollama' &&
        this.isCloudAvailable()
      ) {
        console.log(`[PlaybookModelRouter] Falling back to cloud after Ollama failure`);
        const response = await this.executeWithCloud(prompt, systemPrompt);
        return { content: response, provider: 'cloud' };
      }

      if (
        routeResult.fallbackAvailable &&
        routeResult.provider === 'cloud' &&
        this.isOllamaAvailable()
      ) {
        console.log(`[PlaybookModelRouter] Falling back to Ollama after cloud failure`);
        const response = await this.executeWithOllama(prompt, systemPrompt);
        return { content: response, provider: 'ollama' };
      }

      throw error;
    }
  }

  private async executeWithOllama(prompt: string, systemPrompt: string): Promise<string> {
    const messages: OllamaChatMessage[] = [];
    if (systemPrompt) {
      messages.push({ role: 'system', content: systemPrompt });
    }
    messages.push({ role: 'user', content: prompt });

    const response = await ollamaService.chat(messages);
    return response.content;
  }

  private async executeWithCloud(prompt: string, systemPrompt: string): Promise<string> {
    // P1-02: no cloud dispatch outside the ONE consent authority. This helper
    // has no project/UI context, so it is headless and fails closed unless a
    // live grant already covers it.
    const gate = await authorizeFeatureCloudDispatch({
      feature: 'playbook',
      subjectId: 'playbook',
      projectId: null,
      surface: 'headless',
      content: prompt,
      payload: [{ role: 'user', content: prompt }],
    });
    if (!gate.allowed) throw new Error(gate.notice);
    const cloudService = featureCloudService(gate);
    const response: CloudResponse = await cloudService.chat(prompt, systemPrompt);
    return response.response;
  }

  /**
   * Check if Ollama is available and running (synchronous check)
   */
  isOllamaAvailable(): boolean {
    const health = this.getOllamaHealthSync();
    return health.healthy;
  }

  private getOllamaHealthSync(): OllamaHealthStatus {
    return { healthy: false, modelLoaded: false, availableModels: [] };
  }

  /**
   * Async health check for Ollama
   */
  async checkOllamaHealth(): Promise<OllamaHealthStatus> {
    try {
      return await ollamaService.checkHealth();
    } catch {
      return { healthy: false, modelLoaded: false, availableModels: [] };
    }
  }

  /**
   * Check if cloud is available and configured
   */
  isCloudAvailable(): boolean {
    const cloudService = getCloudService();
    return cloudService.isConfigured();
  }

  /**
   * Get the current cloud model name
   */
  getCloudModel(): string {
    const cloudService = getCloudService();
    return cloudService.getModel();
  }

  /**
   * Get current user AI mode
   */
  getCurrentMode(): AiMode {
    const { aiProvider } = useAiSettingsStore.getState();
    return aiProvider;
  }

  /**
   * Check if a step type requires AI processing
   */
  requiresAI(stepType: StepType): boolean {
    return stepType === 'ai_analysis' || stepType === 'conditional';
  }
}

export const playbookModelRouter = PlaybookModelRouter.getInstance();
