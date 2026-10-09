/**
 * AiStatusDots — Compact three-dot AI connection status in the header.
 * Shows Local (llama-server) · Cloud · Embeddings (Ollama) health.
 * Polls every 60s; clicking navigates to Settings > Infrastructure.
 *
 * A11 (v3.79.21) — the Cloud dot reads `cloudHealth.ts`, which is scoped BY
 * PROVIDER and written by real requests as well as this probe. It used to read
 * a single un-scoped test cache, so a prior success (any provider) could show
 * "Responding" while real calls were being rejected, and a 401/403 on an actual
 * turn never touched the dot at all.
 */

import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { getCloudService, runCloudModelTest, getTestProviderName, isTestProviderOverrideActive } from '../../lib/cloudProviderFactory';
import { getProviderHealth } from '../../lib/cloudHealth';
import type { CloudFailureCode } from '../../lib/cloudErrors';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import { cloudEnabled } from '../../lib/aiRouting';
import { useAcceptanceMode } from '../../lib/acceptanceMode';

type DotState = 'ok' | 'error' | 'checking' | 'off';

interface AiStatus {
  local: DotState;
  cloud: DotState;
  embeddings: DotState;
  localModel?: string;
  cloudProvider?: string;
  /** Why the cloud dot is red — credential rejected, undecryptable, etc. */
  cloudCode?: CloudFailureCode;
}

const DOT_STYLES: Record<DotState, string> = {
  ok: 'bg-emerald-500',
  error: 'bg-red-500',
  checking: 'bg-amber-400 animate-pulse',
  off: 'bg-muted-foreground/40',
};

const POLL_INTERVAL_MS = 60_000;

export function AiStatusDots() {
  const navigate = useNavigate();
  const { t } = useTranslation(['ai', 'common']);

  // Checkpoint 2b-3B0-N2B — the header must not probe any provider before the
  // native acceptance decision resolves, nor in an acceptance startup. Only a
  // confirmed NORMAL startup issues a health request or a cloud model test.
  const acceptanceMode = useAcceptanceMode();

  const [status, setStatus] = useState<AiStatus>({
    local: 'checking',
    cloud: 'checking',
    embeddings: 'checking',
  });

  const check = useCallback(async () => {
    setStatus((s) => ({ ...s, local: 'checking', cloud: 'checking', embeddings: 'checking' }));

    // Explicit Local means the cloud is not used — not even for this health
    // check. It used to send a real generation to the cloud provider every five
    // minutes whenever a key was stored, whatever provider the user had chosen.
    const cloudInUse = cloudEnabled();
    const cloudProvider = isTestProviderOverrideActive()
      ? (getTestProviderName() ?? useAiSettingsStore.getState().cloudProvider)
      : useAiSettingsStore.getState().cloudProvider;
    const svc = getCloudService();
    const cloudConfigured = cloudInUse && (svc?.isConfigured() ?? false);

    const [localResult, ollamaResult] = await Promise.allSettled([
      tauriAdapter.invoke<any>('ai:llamacppHealth'),
      tauriAdapter.invoke<any>('ollama_health_check'),
    ]);

    const localOk = localResult.status === 'fulfilled' && localResult.value?.healthy === true;
    const localModel = localResult.status === 'fulfilled' ? localResult.value?.modelName : undefined;
    // ollama_health_check has no .healthy — a fulfilled call means Ollama is reachable
    const embeddingsOk = ollamaResult.status === 'fulfilled';

    // Cloud: credential-scoped health, fed by real requests (trackAiPerformance /
    // recordStreamPerformance) AND by this probe. Only probe when we have a
    // configured provider and no verdict yet.
    let health = getProviderHealth(cloudProvider);
    if (cloudInUse && cloudConfigured && health.state === 'unknown') {
      await runCloudModelTest();
      health = getProviderHealth(cloudProvider);
    }

    const cloudOk = health.state === 'ok';
    const cloudCode: CloudFailureCode | undefined = !cloudInUse
      ? undefined
      : !cloudConfigured && health.code !== 'CREDENTIAL_DECRYPT_FAILED'
        ? 'CREDENTIAL_NOT_CONFIGURED'
        : health.code;

    setStatus({
      local: localOk ? 'ok' : 'error',
      cloud: !cloudInUse ? 'off' : cloudOk ? 'ok' : 'error',
      embeddings: embeddingsOk ? 'ok' : 'error',
      localModel,
      cloudProvider,
      cloudCode,
    });
  }, []);

  useEffect(() => {
    // N2B: no probe before resolution and none in acceptance mode. A pending,
    // failed or acceptance status leaves the dots idle rather than calling any
    // provider or model.
    if (acceptanceMode !== 'NORMAL') return;
    check();
    const id = setInterval(check, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [acceptanceMode, check]);

  const allOk = status.local === 'ok' && (status.cloud === 'ok' || status.cloud === 'off') && status.embeddings === 'ok';
  const anyChecking =
    status.local === 'checking' || status.cloud === 'checking' || status.embeddings === 'checking';

  // The cloud line must name the ACTUAL cause: a rejected credential is not the
  // same as one that could not be decrypted, and neither is "no key stored".
  const provider = status.cloudProvider;
  const cloudStatusText =
    status.cloud === 'checking'
      ? t('ai:statusChecking')
      : status.cloud === 'off'
        ? t('ai:statusCloudOffLocal')
        : status.cloudCode === 'CREDENTIAL_REJECTED_BY_PROVIDER'
          ? `${t('ai:statusCredentialRejected')}${provider ? ` (${provider})` : ''}`
          : status.cloudCode === 'CREDENTIAL_DECRYPT_FAILED'
            ? `${t('ai:statusCredentialDecryptFailed')}${provider ? ` (${provider})` : ''}`
            : status.cloudCode === 'CREDENTIAL_NOT_CONFIGURED'
              ? t('ai:statusNotConfigured')
              : status.cloudCode === 'MODEL_UNAVAILABLE'
                ? `${t('ai:statusModelUnavailable')}${provider ? ` (${provider})` : ''}`
                : status.cloudCode === 'PROVIDER_UNREACHABLE'
                  ? `${t('ai:statusUnreachable')}${provider ? ` (${provider})` : ''}`
                  : provider
                    ? `${status.cloud === 'ok' ? t('ai:statusResponding') : t('ai:statusNotResponding')} (${provider})`
                    : t('ai:statusNotConfigured');

  const tooltip = [
    t('ai:statusTooltipLocal', { status: `${status.local === 'ok' ? t('ai:statusOnline') : status.local === 'checking' ? t('ai:statusChecking') : t('ai:statusOffline')}${status.localModel ? ` (${status.localModel})` : ''}` }),
    t('ai:statusTooltipCloud', { status: cloudStatusText }),
    t('ai:statusTooltipEmbeddings', { status: status.embeddings === 'ok' ? t('ai:statusOnline') : status.embeddings === 'checking' ? t('ai:statusChecking') : t('ai:statusOffline') }),
    '',
    t('ai:clickToOpenSettings'),
  ].join('\n');

  return (
    <button
      onClick={() => navigate('/settings')}
      title={tooltip}
      aria-label={t('ai:ariaAiStatus', { status: allOk ? t('ai:ariaAllSystemsOnline') : anyChecking ? t('ai:ariaChecking') : t('ai:ariaSomeSystemsOffline') })}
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
