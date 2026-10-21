/**
 * Atlas compatibility — what the configured provider/model has ACTUALLY been
 * verified to do, measured through the real request path (see
 * `lib/atlasCapability/`).
 *
 * The card renders five-plus-one honest states per dimension and never turns a
 * catalogue claim into a green check: `verified`, `failed`, `unverified`,
 * `stale` and `not applicable` are visually distinct. Verification is
 * user-initiated only — it spends real provider requests — and the record is
 * stored against the exact provider+model identity on screen.
 *
 * It does NOT change any authority: capability answers "what has been proven",
 * never "what is allowed". Every write envelope, lifecycle gate and validation
 * remains exactly where it was.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Circle,
  Loader2,
  MinusCircle,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { Button } from '../ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { MODELS } from '../../lib/models';
import { formatDateTime } from '../../lib/dateFormat';
import { createCloudServiceFor, type CloudProvider, type CloudService } from '../../lib/cloudProviderFactory';
import { explainCloudFailure } from '../../lib/cloudErrors';
import { redactForDisplay } from '../../lib/cloudModelCatalog';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import {
  capabilitySnapshotFor,
  recordForTarget,
  useAtlasCapabilityStore,
} from '../../store/useAtlasCapabilityStore';
import { capabilityTargetFor, capabilityTargetKey, type CapabilityTarget } from '../../lib/atlasCapability/target';
import {
  runCapabilityVerification,
  type CapabilityProgressEvent,
} from '../../lib/atlasCapability/runner';
import {
  createNarrowAudit,
  createNarrowGuardedService,
  finalizeNarrowAudit,
  publishNarrowAudit,
  readCapabilityNarrowConfig,
} from '../../lib/atlasCapability/narrowAcceptance';
import type {
  CapabilityDimension,
  CapabilityState,
} from '../../lib/atlasCapability/types';

const LABEL_KEY: Record<CapabilityDimension, string> = {
  conversation: 'capabilityConversation',
  tool_use: 'capabilityToolUse',
  tool_result_followup: 'capabilityToolResults',
  canonical_read: 'capabilityProjectReads',
  artifact_create: 'capabilityDocumentCreation',
  artifact_edit: 'capabilityDocumentEditing',
};

const ORDER: CapabilityDimension[] = [
  'conversation',
  'tool_use',
  'tool_result_followup',
  'canonical_read',
  'artifact_create',
  'artifact_edit',
];

/**
 * 3.79.23 — the measured tool protocol, one honest line. Static `settings:key`
 * strings in a lookup map (the `identifier: 'ns:key'` shape the i18n discipline
 * guard validates), never a template-literal key.
 */
const ROUTE_PROTOCOL_LABEL: Record<'supported' | 'unsupported' | 'unknown', string> = {
  supported: 'settings:capabilityProtocol_supported',
  unsupported: 'settings:capabilityProtocol_unsupported',
  unknown: 'settings:capabilityProtocol_unknown',
};

/**
 * Qualification test seam (3.79.23): an OPTIONAL fixed reasoning effort for the
 * next capability run. Read-only here — the card never writes it, and normal use
 * never sets it. A live qualification arm (`.e2e-tauri/capability-verification.mjs`)
 * seeds this key in the isolated profile so the run pins one level and can prove
 * `requested = effective`, without adding a user-facing control that would pin
 * reasoning for ordinary verification.
 */
export const CAPABILITY_FIXED_REASONING_KEY = 'gn.capability.fixedReasoning';

/** The pinned effort for the next run, or `null`. Never throws (no profile). */
export function readCapabilityFixedReasoning(): string | null {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(CAPABILITY_FIXED_REASONING_KEY) : null;
    return v && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

interface StateView {
  Icon: typeof CheckCircle2;
  className: string;
  labelKey: string;
}

const STATE_VIEW: Record<CapabilityState, StateView> = {
  verified: { Icon: CheckCircle2, className: 'text-emerald-600', labelKey: 'capabilityVerified' },
  failed: { Icon: XCircle, className: 'text-destructive', labelKey: 'capabilityFailed' },
  unverified: { Icon: Circle, className: 'text-muted-foreground/50', labelKey: 'capabilityUnverified' },
  stale: { Icon: AlertTriangle, className: 'text-amber-600', labelKey: 'capabilityStale' },
  not_applicable: { Icon: MinusCircle, className: 'text-muted-foreground', labelKey: 'capabilityNotApplicable' },
};

export interface AtlasCompatibilityCardProps {
  aiProvider: 'ollama' | 'openrouter' | 'hybrid';
  /** On-screen cloud provider — what "Test Model" tests, and what this verifies. */
  provider: CloudProvider;
  /** On-screen model id for the selected provider. */
  model: string;
  /** On-screen API key for the selected provider (may be the saved one). */
  apiKey: string;
  /** On-screen custom endpoint URL (only meaningful for openai-compatible). */
  endpointUrl: string;
  /** The custom-endpoint form values, when the provider is openai-compatible. */
  customEndpoint?: { url: string; apiKey: string; model: string };
}

export function AtlasCompatibilityCard(props: AtlasCompatibilityCardProps) {
  const { t } = useTranslation(['settings', 'common']);
  const records = useAtlasCapabilityStore((s) => s.records);
  const hydrate = useAtlasCapabilityStore((s) => s.hydrate);
  const upsertRecord = useAtlasCapabilityStore((s) => s.upsertRecord);

  /**
   * The run's own identity, captured when Verify is pressed.
   *
   * Progress and the "verifying" state belong to the target the run STARTED for,
   * never to whatever is selected now. Found by the independent review: the
   * stored RECORD was always keyed correctly, but the card compared nothing — so
   * changing the model mid-run left Model B's rows spinning "Checking
   * conversation…" and its button disabled and reading "Verifying", from Model
   * A's run. The identity is in the progress event; it just was not read.
   */
  const [runningKey, setRunningKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<CapabilityProgressEvent | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    void hydrate();
    return () => {
      mounted.current = false;
    };
  }, [hydrate]);

  const isLocal = props.aiProvider === 'ollama';
  const model = (isLocal ? MODELS.foreground : props.model).trim();
  const target: CapabilityTarget = useMemo(
    () =>
      isLocal
        ? { provider: 'local', model: MODELS.foreground }
        : capabilityTargetFor({ provider: props.provider, model: props.model, endpointUrl: props.endpointUrl }),
    [isLocal, props.provider, props.model, props.endpointUrl],
  );

  const snapshot = useMemo(() => capabilitySnapshotFor(records, target), [records, target]);
  const storedRecord = useMemo(() => recordForTarget(records, target), [records, target]);
  const targetKey = useMemo(() => capabilityTargetKey(target), [target]);
  // 3.79.23 — the channel the ARTIFACT path actually used for this target, taken
  // from the stored record's own per-case diagnostic (native on a native-capable
  // route, textual otherwise). It is never inferred from the route: the card
  // cannot claim a textual artifact path when the run measured native, or the
  // reverse. Surfaced as a data attribute rather than a metric.
  const artifactChannel = useMemo(() => {
    const cases = [
      ...(storedRecord?.dimensions?.artifact_create?.cases ?? []),
      ...(storedRecord?.dimensions?.artifact_edit?.cases ?? []),
    ];
    return cases.find((c) => c.artifactChannel)?.artifactChannel;
  }, [storedRecord]);
  /** True only while THIS target's verification is running. */
  const running = runningKey !== null && runningKey === targetKey;
  /** A run is in flight for a DIFFERENT target — the button must not start a second. */
  const otherRunning = runningKey !== null && runningKey !== targetKey;

  const run = async () => {
    if (runningKey !== null) return;
    setRunningKey(targetKey);
    setError(null);
    setProgress(null);

    /**
     * Optional NARROW live-acceptance run (3.79.28). Inert unless a test-only
     * localStorage configuration is present; it never widens the run's default
     * scope, only restricts the dimensions/cases and bounds the provider spend.
     */
    const narrow = isLocal ? null : readCapabilityNarrowConfig();
    const narrowController = narrow ? new AbortController() : null;
    const narrowAudit = narrow ? createNarrowAudit(target, narrow) : null;
    if (narrowAudit) publishNarrowAudit(narrowAudit);
    let completed = false;

    const store = useAiSettingsStore.getState();
    const savedCustom = { ...store };
    let service: CloudService | undefined;
    try {
      if (!isLocal) {
        // Verify the ON-SCREEN provider/model — same rule as Test Model. An
        // unsaved custom endpoint is applied for the duration and restored.
        if (props.provider === 'openai-compatible' && props.customEndpoint) {
          useAiSettingsStore.setState({
            customEndpointUrl: props.customEndpoint.url,
            customEndpointApiKey: props.customEndpoint.apiKey,
            customEndpointModel: props.customEndpoint.model,
          });
        }
        service = createCloudServiceFor(props.provider);
        if (props.apiKey) service.setApiKey(props.apiKey);
      }

      const guardedService =
        narrow && narrowAudit && narrowController && service
          ? createNarrowGuardedService(service, {
              targetModel: target.model,
              config: narrow,
              controller: narrowController,
              audit: narrowAudit,
            })
          : service;

      const record = await runCapabilityVerification({
        target,
        service: guardedService,
        // Narrow proof: exactly the requested dimensions/cases, bounded by the
        // guarded service. Absent for every ordinary verification.
        ...(narrow && narrowController
          ? {
              only: narrow.only,
              onlyCaseIds: narrow.onlyCaseIds,
              signal: narrowController.signal,
            }
          : {}),
        // An optional fixed effort, seeded only by a live qualification arm —
        // every ordinary run sends no pin and lets the ONE policy decide.
        ...(readCapabilityFixedReasoning() ? { reasoning: { effort: readCapabilityFixedReasoning() as string } } : {}),
        onProgress: (event) => {
          if (mounted.current) setProgress(event);
        },
      });
      completed = record !== null;
      if (record) {
        // Await the durable write: the run is only "finished" once the record
        // is in the database, so a restart right after it cannot show the state
        // as unverified. The run was user-initiated and its result belongs to
        // the target it started for.
        //
        // And SAY SO when the database refused it. Awaiting was not enough on its
        // own: `writeDurable` resolves identically whether the row landed or the
        // backend threw, so the card printed "Last checked <now>" from the
        // in-memory store for a record a restart would not find. It now resolves
        // to whether the value was persisted.
        const persisted = await upsertRecord(record);
        if (!persisted && mounted.current) setError(t('settings:capabilityNotSaved'));
      }
      // `null` means the run was aborted (a newer run started, or the app is
      // closing) — nothing is written, and there is nothing to report.
    } catch (e) {
      if (mounted.current) {
        setError(redactForDisplay(explainCloudFailure(e), props.apiKey));
      }
    } finally {
      if (narrowAudit) finalizeNarrowAudit(narrowAudit, completed);
      if (props.provider === 'openai-compatible' && props.customEndpoint) {
        // Only the custom-endpoint fields were touched — put them back.
        useAiSettingsStore.setState({
          customEndpointUrl: savedCustom.customEndpointUrl,
          customEndpointApiKey: savedCustom.customEndpointApiKey,
          customEndpointModel: savedCustom.customEndpointModel,
        });
      }
      if (mounted.current) {
        setRunningKey(null);
        setProgress(null);
      }
    }
  };

  const hasAnyResult = ORDER.some((d) => snapshot[d].state !== 'unverified');
  const isStale = ORDER.some((d) => snapshot[d].state === 'stale');
  /**
   * WHO answered. A provider that reported a different model, or reported none
   * at all, is disclosed below — a verified result is never silently attributed
   * to the configured model. A stale record is not shown: it may describe a
   * route that has since changed.
   */
  const providerIdentity = isStale ? undefined : storedRecord?.providerIdentity;
  const providerIdentityModel = storedRecord?.providerModels?.[0] || target.model;

  return (
    <Card className="border-primary/20" data-testid="atlas-compatibility-card" data-running={running ? 'true' : 'false'}>
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-primary" />
          <CardTitle className="text-sm">{t('settings:capabilityTitle')}</CardTitle>
        </div>
        <CardDescription className="text-xs">{t('settings:capabilityDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="pt-0 space-y-3">
        <div className="space-y-1.5">
          {ORDER.map((dimension) => {
            const view = snapshot[dimension];
            const state = STATE_VIEW[view.state];
            const isRunningRow =
              running && progress?.targetKey === targetKey && progress.dimension === dimension && progress.phase === 'running';
            const failureText =
              view.state === 'failed' && view.code
                ? t(`settings:capabilityReason_${view.code}` as const)
                : null;
            return (
              <div
                key={dimension}
                className="flex items-start gap-2 text-xs"
                data-testid="capability-row"
                data-dimension={dimension}
                data-state={view.state}
                data-code={view.code ?? ''}
                data-stage={view.stage ?? ''}
              >
                <span className="w-4 h-4 shrink-0 flex items-center justify-center mt-[1px]">
                  {isRunningRow ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                  ) : (
                    <state.Icon className={`h-3.5 w-3.5 ${state.className}`} />
                  )}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate">{t(`settings:${LABEL_KEY[dimension]}` as const)}</span>
                    <span className={`shrink-0 ${isRunningRow ? 'text-muted-foreground' : state.className}`}>
                      {isRunningRow
                        ? t('settings:capabilityChecking', { label: t(`settings:${LABEL_KEY[dimension]}` as const) })
                        : t(`settings:${state.labelKey}` as const)}
                    </span>
                  </div>
                  {failureText && (
                    <p className="text-[10px] leading-snug text-muted-foreground mt-0.5">{failureText}</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          {storedRecord ? (
            <span data-testid="capability-last-checked">
              {t('settings:capabilityLastChecked', { when: formatDateTime(storedRecord.verifiedAt) })}
            </span>
          ) : (
            <span data-testid="capability-last-checked">{t('settings:capabilityNeverChecked')}</span>
          )}
          {/*
            3.79.23 — state the tool protocol the run ACTUALLY measured, so a
            native-capable route is never presented as if native support were
            unavailable. Derived from the stored route capability; only shown for
            a current result (a stale one may describe a changed route).
          */}
          {storedRecord && !isStale && storedRecord.routeCapability && (
            <span
              data-testid="capability-protocol"
              data-route-capability={storedRecord.routeCapability}
              data-artifact-channel={artifactChannel ?? ''}
            >
              {t(ROUTE_PROTOCOL_LABEL[storedRecord.routeCapability])}
            </span>
          )}
        </div>

        {isStale && <p className="text-[11px] text-amber-600">{t('settings:capabilityStaleNote')}</p>}
        {!isLocal && providerIdentity && providerIdentity !== 'verified' && (
          <p
            className={`text-[11px] leading-snug ${
              providerIdentity === 'mismatch' ? 'text-amber-600' : 'text-muted-foreground'
            }`}
            data-testid="capability-provider-identity"
            data-provider-identity={providerIdentity}
          >
            {providerIdentity === 'mismatch'
              ? t('settings:capabilityProviderMismatch', { model: providerIdentityModel })
              : t('settings:capabilityProviderUnverified', { model: providerIdentityModel })}
          </p>
        )}
        {isLocal && (
          <p className="text-[11px] text-muted-foreground leading-snug" data-testid="capability-local-note">
            {t('settings:capabilityLocalNote')}
          </p>
        )}
        {error && <p className="text-[11px] text-destructive">{t('settings:capabilityRunFailed', { error })}</p>}

        <div className="flex items-center gap-2 pt-0.5">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void run()}
            disabled={running || otherRunning || !model}
            className="h-7 text-[11px] w-fit"
            data-testid="capability-verify-button"
          >
            <RefreshCw className={`h-3 w-3 mr-1 ${running ? 'animate-spin' : ''}`} />
            {running
              ? t('settings:capabilityVerifying')
              : hasAnyResult
                ? t('settings:capabilityRerunButton')
                : t('settings:capabilityVerifyButton')}
          </Button>
          <span className="text-[10px] text-muted-foreground">{t('settings:capabilityCostNote')}</span>
        </div>
      </CardContent>
    </Card>
  );
}
