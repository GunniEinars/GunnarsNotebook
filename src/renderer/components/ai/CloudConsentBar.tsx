/**
 * The ONE visible cloud-consent prompt, shared by Global Atlas and Notebook
 * Atlas so the two surfaces cannot explain the same authorization differently.
 *
 * It renders from the pending request in `cloudConsent.ts`; it never decides
 * anything itself. "Keep local" is a refusal AND a revocation of any broader
 * grant for this scope, so a change of mind cannot leave silent egress behind.
 */
import { useTranslation } from 'react-i18next';
import { AlertCircle } from 'lucide-react';
import { Button } from '../ui/button';
import { usePendingCloudConsent } from '../../lib/useCloudConsent';
import { resolvePendingCloudConsent } from '../../lib/cloudConsent';

const PROVIDER_LABEL: Record<string, string> = {
  openrouter: 'OpenRouter',
  gemini: 'Google Gemini',
  deepseek: 'DeepSeek',
  'openai-compatible': 'Custom endpoint',
};

export function CloudConsentBar({ conversationId }: { conversationId: string }) {
  const { t } = useTranslation(['ai']);
  const pending = usePendingCloudConsent(conversationId);
  if (!pending) return null;

  const req = pending.request;
  const providerLabel = PROVIDER_LABEL[req.cloudProvider] ?? req.cloudProvider;
  const primaryRecipient =
    req.recipients.find((r) => r.provider === req.cloudProvider) ?? req.recipients[0];
  const endpointLabel =
    primaryRecipient && primaryRecipient.endpoint !== primaryRecipient.provider
      ? primaryRecipient.endpoint
      : '';
  const fallbackLabels = req.recipients
    .filter((r) => r.provider !== req.cloudProvider)
    .map((r) => `${PROVIDER_LABEL[r.provider] ?? r.provider} (${r.model})`);
  const titleKey =
    req.trigger === 'local_timeout'
      ? 'ai:localModelTimedOut'
      : req.trigger === 'local_error'
        ? 'ai:localModelErrorUseCloud'
        : req.trigger === 'follow_up'
          ? 'ai:cloudConsentFollowUpTitle'
          : req.trigger === 'communications_analysis'
            ? 'ai:cloudConsentCommunicationsTitle'
            : req.trigger === 'meeting_extraction'
              ? 'ai:cloudConsentMeetingExtractionTitle'
              : 'ai:cloudConsentTitle';

  return (
    <div
      className="px-3 py-2 border-t bg-amber-50/90 border-amber-200"
      data-testid="cloud-consent-bar"
      data-cloud-consent-id={pending.id}
      data-cloud-consent-trigger={req.trigger}
      data-cloud-consent-provider={req.cloudProvider}
      data-cloud-consent-model={req.cloudModel}
      data-cloud-consent-endpoint={endpointLabel}
      data-cloud-consent-fallbacks={fallbackLabels.join(', ')}
      data-cloud-consent-project={req.projectId ?? ''}
      data-cloud-consent-scope={req.projectId ? 'project' : 'portfolio'}
      data-cloud-consent-project-name={req.projectName ?? ''}
      data-cloud-consent-scope-hint={req.trigger === 'follow_up' ? 'true' : undefined}
    >
      <div className="flex items-start gap-2">
        <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-700" />
        <div className="min-w-0 flex-1 text-xs text-amber-900">
          <div className="font-medium">{t(titleKey)}</div>
          <div className="mt-0.5 leading-relaxed">{t('ai:cloudConsentDetail')}</div>
          <div className="mt-0.5 text-[10px] text-amber-800/90 leading-relaxed">
            {t('ai:cloudConsentProvider', { provider: providerLabel })}
            {' · '}
            {t('ai:cloudConsentModel', { model: req.cloudModel })}
            {endpointLabel
              ? ` · ${t('ai:cloudConsentEndpoint', { endpoint: endpointLabel })}`
              : ''}
            {' · '}
            {req.projectId
              ? t('ai:cloudConsentProject', {
                  project: req.projectName || req.projectId,
                })
              : t('ai:cloudConsentNoProject')}
            {req.documentCount > 0
              ? ` · ${t('ai:cloudConsentDocuments', { n: req.documentCount })}`
              : ''}
            {req.imageCount > 0
              ? ` · ${t('ai:cloudConsentImages', { n: req.imageCount })}`
              : ''}
            {req.messageCount
              ? ` · ${t('ai:cloudConsentMessages', { n: req.messageCount })}`
              : ''}
            {req.toolResultCount
              ? ` · ${t('ai:cloudConsentToolResults', { n: req.toolResultCount })}`
              : ''}
          </div>
          {fallbackLabels.length > 0 ? (
            <div className="mt-0.5 text-[10px] text-amber-800/90 leading-relaxed">
              {t('ai:cloudConsentFallbacks', { providers: fallbackLabels.join(', ') })}
            </div>
          ) : null}
        </div>
      </div>
      {req.trigger === 'follow_up' ? (
        <div
          className="mt-1.5 text-[10px] leading-relaxed text-amber-900/90"
          data-testid="cloud-consent-followup-hint"
        >
          {t('ai:cloudConsentFollowUpHint')}
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
        <Button
          size="sm"
          variant="outline"
          className="h-6 text-[10px] px-2 border-amber-300 text-amber-800 hover:bg-amber-100"
          data-testid="cloud-consent-keep-local"
          onClick={() => resolvePendingCloudConsent(conversationId, 'deny')}
        >
          {t('ai:cloudConsentKeepLocal')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-6 text-[10px] px-2 border-amber-300 text-amber-800 hover:bg-amber-100"
          data-testid="cloud-consent-allow-conversation"
          onClick={() => resolvePendingCloudConsent(conversationId, 'conversation')}
        >
          {t('ai:cloudConsentAllowConversation')}
        </Button>
        <Button
          size="sm"
          className="h-6 text-[10px] px-2 bg-amber-600 hover:bg-amber-700 text-white"
          data-testid="cloud-consent-allow-request"
          onClick={() => resolvePendingCloudConsent(conversationId, 'request')}
        >
          {t('ai:cloudConsentAllowRequest')}
        </Button>
      </div>
    </div>
  );
}
