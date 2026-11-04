/**
 * The ONE indicator of a live conversation-scoped cloud permission.
 *
 * WHAT IT IS
 *   A view of the existing `cloudConsent.ts` store. It shows a grant ONLY when
 *   that grant would authorize a cloud dispatch for the conversation, project
 *   and destination currently on screen — the same scope rule the gate applies.
 *   It creates nothing, refreshes nothing and extends nothing.
 *
 * WHAT IT IS NOT
 *   It is not a consent shortcut and it is not mutation authority. Clicking
 *   Revoke calls the existing `revokeCloudConsent()` documented scope; every
 *   provider dispatch still asks the store first, so the indicator cannot make
 *   the app send anything.
 *
 * MULTIPLE GRANTS
 *   The store can hold more than one live conversation grant for the same
 *   conversation and project (another provider, or a second identical approval).
 *   Only grants matching the CURRENT destination are shown, and when more than
 *   one matches the row states the count instead of presenting one grant as if
 *   it were the whole permission. Revoke withdraws every grant for this
 *   conversation AND project — never another project's grant.
 */
import { useTranslation } from 'react-i18next';
import { Cloud } from 'lucide-react';
import { Button } from '../ui/button';
import { useToast } from '../ui/toast';
import { revokeCloudConsent } from '../../lib/cloudConsent';
import { useActiveConversationGrants } from '../../lib/useActiveCloudConsent';
import { cloudProviderLabel } from '../../lib/effectiveProvider';

export const CLOUD_CONSENT_STATUS_TEST_ID = 'cloud-consent-status';

interface CloudConsentStatusProps {
  conversationId: string;
  projectId?: string | null;
  /**
   * The provider the SURFACE will actually put in its dispatch request. It is
   * not always the store value (Global Atlas keeps its own loaded copy), and an
   * indicator must reflect the permission the next turn would use.
   */
  aiProvider?: string;
}

export function CloudConsentStatus({
  conversationId,
  projectId,
  aiProvider,
}: CloudConsentStatusProps) {
  const { t } = useTranslation(['ai']);
  const toast = useToast();
  const grants = useActiveConversationGrants(conversationId, projectId ?? null, aiProvider);

  if (grants.length === 0) return null;

  const earliest = grants[0];
  const remainingMs = Math.max(0, earliest.expiresAt - Date.now());
  const remainingMinutes = Math.max(1, Math.ceil(remainingMs / 60_000));
  const multiple = grants.length > 1;
  const projectScope = earliest.projectId;

  const providers = new Set(grants.map((grant) => grant.cloudProvider));
  const providerLabel =
    providers.size === 1
      ? cloudProviderLabel(earliest.cloudProvider)
      : t('ai:cloudConsentStatusMultipleProviders');

  const primaryRecipient = earliest.recipients[0];
  const endpointLabel =
    !multiple && primaryRecipient && primaryRecipient.endpoint !== primaryRecipient.provider
      ? primaryRecipient.endpoint
      : '';
  const fallbackCount = multiple ? 0 : Math.max(0, earliest.recipients.length - 1);

  const detailParts = [
    providerLabel,
    multiple ? '' : earliest.cloudModel,
    projectScope
      ? t('ai:cloudConsentStatusProjectScope')
      : t('ai:cloudConsentStatusPortfolioScope'),
    multiple ? t('ai:cloudConsentStatusGrantCount', { n: grants.length }) : '',
    fallbackCount > 0 ? t('ai:cloudConsentStatusFallbackCount', { n: fallbackCount }) : '',
    // The endpoint is the longest and least glanceable part; it truncates last.
    endpointLabel,
  ].filter(Boolean);

  // The tooltip is the detail view: every applicable grant named individually,
  // so a multi-grant state is never represented by an arbitrary one.
  const detailTitle = grants
    .map(
      (grant) =>
        `${cloudProviderLabel(grant.cloudProvider)} · ${grant.cloudModel}` +
        (grant.recipients[0] && grant.recipients[0].endpoint !== grant.recipients[0].provider
          ? ` · ${grant.recipients[0].endpoint}`
          : '')
    )
    .join('\n');

  const handleRevoke = () => {
    // The EXISTING revoke contract: every grant for this conversation identity,
    // scoped to the project on screen (null = the explicit portfolio scope).
    // A request-scoped grant for the same scope is withdrawn too; the wording
    // says "cloud permission for this conversation and project", never "this
    // one 30-minute grant".
    const removed = revokeCloudConsent({
      conversationId,
      projectId: projectId ?? null,
    });
    if (removed > 0) {
      toast.success(
        t('ai:cloudConsentStatusRevokedTitle'),
        t('ai:cloudConsentStatusRevokedDetail')
      );
    }
  };

  return (
    <div
      className="px-4 py-1.5 border-b bg-muted/20 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-tight"
      data-testid={CLOUD_CONSENT_STATUS_TEST_ID}
      data-cloud-grant-count={grants.length}
      data-cloud-grant-expires-at={earliest.expiresAt}
      data-cloud-grant-remaining-ms={remainingMs}
      data-cloud-grant-provider={earliest.cloudProvider}
      data-cloud-grant-model={multiple ? '' : earliest.cloudModel}
      data-cloud-grant-conversation={earliest.conversationId}
      data-cloud-grant-project={earliest.projectId ?? ''}
      data-cloud-grant-scope={earliest.projectId ? 'project' : 'portfolio'}
      data-cloud-grant-recipients={earliest.recipients
        .map((recipient) => `${recipient.provider}|${recipient.model}|${recipient.endpoint}`)
        .join(',')}
    >
      <Cloud className="h-3 w-3 shrink-0 text-emerald-600" aria-hidden="true" />
      <span className="font-medium text-foreground">{t('ai:cloudConsentStatusActive')}</span>
      <span className="text-muted-foreground" aria-hidden="true">
        ·
      </span>
      <span className="tabular-nums text-muted-foreground" data-testid="cloud-consent-status-remaining">
        {t('ai:cloudConsentStatusRemaining', { n: remainingMinutes })}
      </span>
      <span className="text-muted-foreground" aria-hidden="true">
        ·
      </span>
      <span
        className="min-w-0 truncate text-muted-foreground"
        title={detailTitle}
        data-testid="cloud-consent-status-detail"
      >
        {detailParts.join(' · ')}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="ml-auto h-6 px-2 text-[11px] text-primary hover:text-primary"
        onClick={handleRevoke}
        data-testid="cloud-consent-status-revoke"
        title={t('ai:cloudConsentStatusRevokeTitle')}
        aria-label={t('ai:cloudConsentStatusRevokeTitle')}
      >
        {t('ai:cloudConsentStatusRevoke')}
      </Button>
    </div>
  );
}
