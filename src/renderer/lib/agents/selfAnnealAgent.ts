/**
 * Self-Anneal Agent - Monitors system health and environment issues
 *
 * This agent detects issues with the local environment and suggests fixes.
 *
 * Monitored issues:
 * - Ollama availability
 * - Missing required models
 * - Path ampersand issues (breaks Windows builds)
 * - Missing WebView2 (if detectable)
 */

import { BaseAgent, AgentConfig, AgentResult } from '../agentPool';
import { AgentContext } from '../agentContext';
import { AppEvent } from '../eventBus';

const SELF_ANNEAL_CONFIG: AgentConfig = {
  id: 'self-anneal-agent',
  name: 'Self-Anneal Agent',
  description: 'Monitors system health and provides self-healing suggestions',
  model: 'unified', // Unified model handles all tasks including diagnostics
  triggers: ['app:started', 'timer:hour'],
  priority: 'high',
  debounce: 1000,
  maxConcurrent: 1,
  enabled: true,
};

// Models that must be present IN OLLAMA. The main text model is deliberately absent:
// it is a llama-server GGUF (AI_BACKEND in constants.rs), never an Ollama tag, so
// listing it here raised a false "Missing AI Models" alert offering to run
// `ollama pull qwen3.5:4b` — which would pull an unrelated model and waste GBs.
const REQUIRED_MODELS = [
  'nomic-embed-text', // Embeddings for RAG
  'qwen3-vl', // Vision — image Q&A, photo analysis
];

export class SelfAnnealAgent extends BaseAgent {
  constructor() {
    super(SELF_ANNEAL_CONFIG);
  }

  async process(_event: AppEvent, _context: AgentContext): Promise<AgentResult | null> {
    const issues: { title: string; message: string; action?: any }[] = [];

    // 1. Check Path for Ampersands
    // In Tauri, we can check the executable path or just window.location in some contexts
    // But the user mentioned it specifically in AGENTS.md
    const currentPath = window.location.href;
    if (currentPath.includes('&')) {
      issues.push({
        title: 'Path Conflict Detected',
        message:
          'Your project path contains an ampersand (&), which breaks the Windows resource compiler. Please move the project to a path without special characters.',
      });
    }

    // 2. Check Ollama Health & Models
    try {
      // Check via OllamaService instead of direct fetch
      const { ollamaService } = await import('../ollamaService');
      const health = await ollamaService.checkHealth(true);

      if (!health.healthy) throw new Error('Ollama not responding');

      const installedModels = health.availableModels || [];

      const missingModels = REQUIRED_MODELS.filter(
        (req) => !installedModels.some((inst: string) => inst.startsWith(req))
      );

      if (missingModels.length > 0) {
        issues.push({
          title: 'Missing AI Models',
          message: `The following required models are missing: ${missingModels.join(', ')}. AI features may be degraded.`,
          action: {
            label: `Pull ${missingModels[0]}`,
            action: 'run_command',
            data: { command: `ollama pull ${missingModels[0]}` },
          },
        });
      }
    } catch (error) {
      issues.push({
        title: 'Ollama Offline',
        message:
          'The local AI backend (Ollama) is not responding. Please ensure Ollama is running at http://127.0.0.1:11434',
        action: {
          label: 'How to fix',
          action: 'view_docs',
          data: { page: 'AGENTS.md#troubleshooting' },
        },
      });
    }

    if (issues.length === 0) return null;

    // Return the first/most critical issue
    const criticalIssue = issues[0];

    return {
      agentId: this.config.id,
      type: 'warning',
      title: criticalIssue.title,
      message: criticalIssue.message,
      priority: 'high',
      actions: criticalIssue.action ? [criticalIssue.action] : [],
      data: { allIssues: issues },
      timestamp: Date.now(),
      read: false,
    };
  }
}
