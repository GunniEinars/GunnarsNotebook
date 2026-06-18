/**
 * AiStatusDots — Compact three-dot AI connection status in the header.
 * Shows Local (llama-server) · Cloud · Embeddings (Ollama) health.
 * Polls every 60s; clicking navigates to Settings > Infrastructure.
 */

import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { getCloudServiceSync, getCachedCloudTestResult, runCloudModelTest } from '../../lib/cloudProviderFactory';

type DotState = 'ok' | 'error' | 'checking';

interface AiStatus {
  local: DotState;
  cloud: DotState;
  embeddings: DotState;
  localModel?: string;
  cloudProvider?: string;
}

const DOT_STYLES: Record<DotState, string> = {
  ok: 'bg-emerald-500',
  error: 'bg-red-500',
  checking: 'bg-amber-400 animate-pulse',
};

const POLL_INTERVAL_MS = 60_000;

export function AiStatusDots() {
  const navigate = useNavigate();

  const [status, setStatus] = useState<AiStatus>({
    local: 'checking',
    cloud: 'checking',
    embeddings: 'checking',
  });

  const check = useCallback(async () => {
    setStatus((s) => ({ ...s, local: 'checking', cloud: 'checking', embeddings: 'checking' }));

    const svc = getCloudServiceSync();
    const cloudConfigured = svc?.isConfigured() ?? false;
    const cloudProvider = cloudConfigured ? svc.getProviderName() : undefined;

    const [localResult, ollamaResult] = await Promise.allSettled([
      tauriAdapter.invoke<any>('ai:llamacppHealth'),
      tauriAdapter.invoke<any>('ollama_health_check'),
    ]);

    const localOk = localResult.status === 'fulfilled' && localResult.value?.healthy === true;
    const localModel = localResult.status === 'fulfilled' ? localResult.value?.modelName : undefined;
    // ollama_health_check has no .healthy — a fulfilled call means Ollama is reachable
    const embeddingsOk = ollamaResult.status === 'fulfilled';

    // Cloud: use the SAME authoritative real-model test as the Settings Connection Status
    // panel (a dead/renamed model id passes a key-only ping but must show RED here).
    // Prefer the fresh shared cache; only run a real test when it's stale/absent. With the
    // 5-min cache that's at most one tiny generation per 5 min when cloud is configured.
    let cloudResult: 'ok' | 'fail' | null = cloudConfigured ? getCachedCloudTestResult() : null;
    if (cloudConfigured && cloudResult === null) {
      cloudResult = await runCloudModelTest();
    }
    const cloudOk = cloudResult === 'ok';

    setStatus({
      local: localOk ? 'ok' : 'error',
      cloud: cloudOk ? 'ok' : 'error',
      embeddings: embeddingsOk ? 'ok' : 'error',
      localModel,
      cloudProvider,
    });
  }, []);

  useEffect(() => {
    check();
    const id = setInterval(check, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [check]);

  const allOk = status.local === 'ok' && status.cloud === 'ok' && status.embeddings === 'ok';
  const anyChecking =
    status.local === 'checking' || status.cloud === 'checking' || status.embeddings === 'checking';

  const tooltip = [
    `Local AI: ${status.local === 'ok' ? 'Online' : status.local === 'checking' ? 'Checking…' : 'Offline'}${status.localModel ? ` (${status.localModel})` : ''}`,
    `Cloud AI: ${
      status.cloud === 'checking'
        ? 'Checking…'
        : status.cloudProvider
          ? `${status.cloud === 'ok' ? 'Responding' : 'Not responding — check model/key'} (${status.cloudProvider})`
          : 'Not configured'
    }`,
    `Embeddings: ${status.embeddings === 'ok' ? 'Online' : status.embeddings === 'checking' ? 'Checking…' : 'Offline'}`,
    '',
    'Click to open Settings',
  ].join('\n');

  return (
    <button
      onClick={() => navigate('/settings')}
      title={tooltip}
      aria-label={`AI status: ${allOk ? 'all systems online' : anyChecking ? 'checking' : 'some systems offline'}`}
      className="flex items-center gap-1 px-2 py-1 rounded hover:bg-white/5 transition-colors"
    >
      {(['local', 'cloud', 'embeddings'] as const).map((key) => (
        <span
          key={key}
          className={`w-2 h-2 rounded-full shrink-0 ${DOT_STYLES[status[key]]}`}
        />
      ))}
    </button>
  );
}
