/**
 * P1-02 - production cloud-egress coverage inventory.
 *
 * This is the regression net the 2026-11-04 audit asked for: every production
 * file that can construct a cloud provider service is CLASSIFIED. A new call
 * site that is neither gated nor explicitly listed as a residual fails here,
 * so cloud egress cannot silently reappear.
 *
 * It does NOT claim the residual files are safe. They are named, with a reason,
 * and the release decision records them. Removing a row requires the file to
 * stop calling the factory; adding a row requires a written reason.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(process.cwd(), 'src', 'renderer');

type Category =
  | 'infrastructure'
  | 'feature-gate'
  | 'constrained-authorization'
  | 'identity-only'
  | 'residual'
  | 'dead-or-dormant'
  | 'diagnostic'
  | 'qualification';

interface Classification {
  category: Category;
  reason: string;
}

/**
 * Every production file whose source mentions `getCloudService`,
 * `getCloudServiceWithFallback`, `createCloudServiceFor` or
 * `getCloudServicesInOrder`. Paths are relative to `src/renderer`.
 */
const INVENTORY: Record<string, Classification> = {
  'lib/cloudProviderFactory.ts': {
    category: 'infrastructure',
    reason: 'The provider factory and recipient-constrained fallback wrapper.',
  },
  'lib/cloudDestination.ts': {
    category: 'infrastructure',
    reason: 'Computes the exact recipient list a grant is bound to.',
  },
  'lib/featureCloudConsent.ts': {
    category: 'infrastructure',
    reason: 'The ONE feature-level authorization seam.',
  },
  'lib/agentController.ts': {
    category: 'feature-gate',
    reason: 'Chat/follow-up/review/legacy paths call authorizeCloudDispatchWithConsent.',
  },
  'lib/artifacts/repair.ts': {
    category: 'constrained-authorization',
    reason:
      'Structure repair requires the turn authorization and the recipient-constrained wrapper; currentCloudIdentity only reads identity.',
  },
  'lib/atlasGanttService.ts': {
    category: 'feature-gate',
    reason: 'analyzeTaskSchedule calls authorizeFeatureCloudDispatch.',
  },
  'lib/atlasRiskNarrativeService.ts': {
    category: 'feature-gate',
    reason: 'generateRiskNarrative calls authorizeFeatureCloudDispatch.',
  },
  'lib/weeklyStatusService.ts': {
    category: 'feature-gate',
    reason: 'generateWeeklyStatus calls authorizeFeatureCloudDispatch.',
  },
  'lib/digestService.ts': {
    category: 'feature-gate',
    reason: 'generateDigest calls authorizeFeatureCloudDispatch.',
  },
  'lib/kickoffWizardService.ts': {
    category: 'feature-gate',
    reason: 'generateProjectStructure calls authorizeFeatureCloudDispatch.',
  },
  'lib/scaffoldSessionService.ts': {
    category: 'feature-gate',
    reason: 'refineScaffoldSession calls authorizeFeatureCloudDispatch; create passes options through synthesizeDocuments.',
  },
  'lib/multiDocSynthesisService.ts': {
    category: 'feature-gate',
    reason: 'synthesizeDocuments makes ONE gated decision and threads the constrained service through the pipeline.',
  },
  'lib/catchup/CloudCatchUpHandler.ts': {
    category: 'feature-gate',
    reason: 'CloudCatchUpHandler.execute calls authorizeFeatureCloudDispatch.',
  },
  'lib/catchup/index.ts': {
    category: 'identity-only',
    reason: 'routeCatchUp only reads isConfigured to choose a handler; it sends nothing.',
  },
  'lib/photoDocumentationService.ts': {
    category: 'feature-gate',
    reason: 'runVisionAnalysis calls authorizeFeatureCloudDispatch; isConfigured is an identity read.',
  },
  'lib/skills/rfiImpactReview.ts': {
    category: 'feature-gate',
    reason: 'callBoundedModel calls authorizeFeatureCloudDispatch.',
  },
  'lib/skills/projectPulse.ts': {
    category: 'feature-gate',
    reason: 'synthesize calls authorizeFeatureCloudDispatch.',
  },
  'lib/playbooks/PlaybookEngine.ts': {
    category: 'feature-gate',
    reason: 'executeAiAnalysis calls authorizeFeatureCloudDispatch; automatic runs are quarantined.',
  },
  'lib/playbooks/modelRouter.ts': {
    category: 'feature-gate',
    reason: 'executeWithCloud calls authorizeFeatureCloudDispatch; the other references are identity getters.',
  },
  'lib/meetingMinutesTaskExtraction.ts': {
    category: 'feature-gate',
    reason: 'The extraction pipeline calls authorizeCloudDispatchWithConsent and re-checks the grant.',
  },
  'lib/communications/analysis.ts': {
    category: 'constrained-authorization',
    reason:
      'Takes an authorization minted by the pipeline after the watcher opt-in; every call is recipient-constrained.',
  },
  'lib/projectIntelligence/reviewAnalysis.ts': {
    category: 'constrained-authorization',
    reason:
      'Takes the authorization the controller obtained for the review turn; every call is recipient-constrained.',
  },
  'lib/reconciliation/runFromChat.ts': {
    category: 'feature-gate',
    reason:
      'A full reconciliation reuses the enclosing turn’s live operation authorization and re-checks it through authorizeFeatureCloudDispatch before every section request; no grant means nothing is sent.',
  },
  'lib/visionInput.ts': {
    category: 'constrained-authorization',
    reason:
      'Cloud image description is OPT-IN: it requires allowCloud, a non-empty recipient list and the recipient-constrained service a live grant produced (chat vision: cloudConsent; email import: featureCloudConsent vision_import). getCloudService is used only by cloudNativeVisionAvailable as an isConfigured identity read.',
  },
  'lib/autonomousAgent/planningLayer.ts': {
    category: 'feature-gate',
    reason:
      'P1-02a: a background cycle may transmit only with a live project/recipient-bound authorization supplied by its caller; otherwise it plans locally. A timer cannot mint a grant.',
  },
  'lib/jarvis/engine.ts': {
    category: 'feature-gate',
    reason:
      'P1-02a: cloud workers/synthesis require an interactive feature grant held in memory per run, re-checked at each dispatch through featureCloudService. Restart/resume without a live grant sends nothing.',
  },
  'lib/scaffoldService.ts': {
    category: 'dead-or-dormant',
    reason: 'scaffoldProjectFromDocument has no production caller.',
  },
  'lib/routedChat.ts': {
    category: 'feature-gate',
    reason:
      'The renderer bridge listener is live (rendererToolBridge); the Rust emitter is dormant. Headless, so it fails closed to local without a grant.',
  },
  'lib/atlasCapability/runner.ts': {
    category: 'qualification',
    reason: 'Provider capability qualification harness; not a product data path.',
  },
  'components/changeorder/ChangeNotificationDialog.tsx': {
    category: 'feature-gate',
    reason: 'Tilkynning extraction calls authorizeFeatureCloudDispatch.',
  },
  'components/meetings/MeetingMinutesDialog.tsx': {
    category: 'feature-gate',
    reason: 'Meeting-minutes AI analysis calls authorizeFeatureCloudDispatch.',
  },
  'components/email/EmailImportDialog.tsx': {
    category: 'feature-gate',
    reason: 'Email extraction calls authorizeFeatureCloudDispatch with project and image scope.',
  },
  'components/project/FinanceTracker.tsx': {
    category: 'feature-gate',
    reason: 'Pasted time-summary parsing calls authorizeFeatureCloudDispatch.',
  },
  'components/ai/ChatInterface.tsx': {
    category: 'feature-gate',
    reason: 'The chat vision pre-pass calls authorizeCloudDispatchWithConsent.',
  },
  'components/ai/AiStatusDots.tsx': {
    category: 'diagnostic',
    reason: 'Provider health probe ("Say OK"); sends no project or document content.',
  },
  'components/settings/AtlasCompatibilityCard.tsx': {
    category: 'diagnostic',
    reason: 'Provider/tool capability test; operator-initiated, sends no project content.',
  },
  'pages/Settings.tsx': {
    category: 'diagnostic',
    reason: 'Test Model / mount health probe; operator-initiated, sends no project content.',
  },
};

const FACTORY = /(getCloudService|getCloudServiceSync|getCloudServiceWithFallback|createCloudServiceFor|getCloudServicesInOrder)\s*\(|featureCloudService\s*\(/;

function walk(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir)) {
    if (entry === 'tests' || entry === 'node_modules' || entry === 'bindings') continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full, out);
      continue;
    }
    if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
}

function productionFiles(): string[] {
  const files: string[] = [];
  for (const sub of ['lib', 'components', 'pages', 'store', 'hooks', 'directives', 'experiments', 'types']) {
    const dir = join(ROOT, sub);
    try {
      walk(dir, files);
    } catch {
      /* a missing tree is not a finding */
    }
  }
  return files;
}

describe('P1-02 cloud-egress coverage inventory', () => {
  it('classifies every production file that can construct a cloud service', () => {
    const found = new Map<string, string>();
    for (const file of productionFiles()) {
      const source = readFileSync(file, 'utf8');
      if (!FACTORY.test(source)) continue;
      const rel = relative(ROOT, file).replace(/\\/g, '/');
      found.set(rel, source);
    }

    const unclassified = [...found.keys()].filter((rel) => !(rel in INVENTORY));
    expect(
      unclassified,
      'New cloud-egress call site(s) must be classified in p1CloudEgressCoverage.test.ts'
    ).toEqual([]);
  });

  it('keeps the inventory free of stale rows', () => {
    const present = new Set<string>();
    for (const file of productionFiles()) {
      const rel = relative(ROOT, file).replace(/\\/g, '/');
      if (INVENTORY[rel] && FACTORY.test(readFileSync(file, 'utf8'))) present.add(rel);
    }
    const stale = Object.keys(INVENTORY).filter((rel) => !present.has(rel));
    expect(stale, 'Remove inventory rows for files that no longer construct a cloud service').toEqual(
      []
    );
  });

  it('every feature-gate file actually references the ONE gate', () => {
    for (const [rel, classification] of Object.entries(INVENTORY)) {
      if (classification.category !== 'feature-gate') continue;
      const source = readFileSync(join(ROOT, rel), 'utf8');
      expect(
        /authorizeFeatureCloudDispatch|authorizeCloudDispatchWithConsent|featureCloudService|backgroundCloudPlanningAllowed/.test(
          source
        ),
        `${rel} is classified feature-gate but does not call the gate`
      ).toBe(true);
    }
  });

  it('has no named residual cloud-egress path', () => {
    const residuals = Object.entries(INVENTORY)
      .filter(([, c]) => c.category === 'residual')
      .map(([rel]) => rel)
      .sort();
    // If this list changes, the release record must change with it.
    expect(residuals).toEqual([]);
  });

  it('keeps the two Rust paths outside the renderer gate fail-closed', () => {
    const rust = (...parts: string[]) =>
      readFileSync(join(process.cwd(), 'src-tauri', 'src', ...parts), 'utf8');

    // Notebook/Telegram chat turn: local backend for the first turn AND every
    // follow-up. A provider selection is not consent.
    const api = rust('api_server.rs');
    expect(api, 'the removed cloud follow-up helper must not return').not.toMatch(
      /call_ai_chat\s*\(/
    );
    expect(api).toMatch(/chat_completion\(\s*follow_up_messages/);

    // Notebook ingest runs in a background worker with no consent channel:
    // image/PDF bytes are local-only until an explicit per-document grant.
    const ingest = rust('ingest_worker.rs');
    expect(ingest).toMatch(/const INGEST_CLOUD_VISION_AUTHORIZED: bool = false;/);
  });
});
