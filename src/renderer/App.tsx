import { useEffect, lazy, Suspense } from 'react';
import { HashRouter as Router, Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { Layout } from './components/layout/Layout';
// All route pages are lazy-loaded so the entry bundle stays small (fast cold start).
// The shell (Layout/providers/Router) is the only eager UI; each page + its heavy
// deps (rich-text editor, charts, finance, register embeds) loads on first navigation.
const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const Projects = lazy(() => import('./pages/Projects').then((m) => ({ default: m.Projects })));
const ProjectDetail = lazy(() => import('./pages/ProjectDetail').then((m) => ({ default: m.ProjectDetail })));
const Tasks = lazy(() => import('./pages/Tasks').then((m) => ({ default: m.Tasks })));
const Calendar = lazy(() => import('./pages/Calendar').then((m) => ({ default: m.Calendar })));
const Notes = lazy(() => import('./pages/Notes').then((m) => ({ default: m.Notes })));
const Notebook = lazy(() => import('./pages/Notebook').then((m) => ({ default: m.Notebook })));
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));
// Lazy-loaded pages and heavy components
const CatchUp = lazy(() => import('./pages/CatchUp').then((m) => ({ default: m.CatchUp })));
const TransmittalRegister = lazy(() => import('./pages/TransmittalRegister').then((m) => ({ default: m.TransmittalRegister })));
const RfiLog = lazy(() => import('./pages/RfiLog').then((m) => ({ default: m.RfiLog })));
const ChangeOrderRegister = lazy(() => import('./pages/ChangeOrderRegister').then((m) => ({ default: m.ChangeOrderRegister })));
const RiskRegister = lazy(() => import('./pages/RiskRegister').then((m) => ({ default: m.RiskRegister })));
const SubmittalRegister = lazy(() => import('./pages/SubmittalRegister').then((m) => ({ default: m.SubmittalRegister })));
const ProcurementRegister = lazy(() => import('./pages/ProcurementRegister').then((m) => ({ default: m.ProcurementRegister })));
const CoordinationRegister = lazy(() => import('./pages/CoordinationRegister'));
const Playbooks = lazy(() => import('./pages/Playbooks'));
const EmailRegister = lazy(() => import('./pages/EmailRegister').then((m) => ({ default: m.EmailRegister })));
const AtlasActivity = lazy(() => import('./pages/AtlasActivity'));
const MemoryVault = lazy(() => import('./pages/MemoryVault'));
const ContactsRegister = lazy(() => import('./pages/ContactsRegister').then((m) => ({ default: m.ContactsRegister })));
const Team = lazy(() => import('./pages/Team').then((m) => ({ default: m.Team })));
const CapacityView     = lazy(() => import('./pages/CapacityView').then((m) => ({ default: m.CapacityView })));
// Checkpoint 2b-3B0-N3A — the acceptance-only surface. Lazily imported so its
// module (and the document-generation code it pulls in) is not evaluated on the
// ordinary startup path; it is rendered ONLY for a fully validated native
// ACCEPTANCE decision (see the branch in App below).
const NativeDocumentAcceptanceFixture = lazy(() =>
  import('./components/acceptance/NativeDocumentAcceptanceFixture').then((m) => ({
    default: m.NativeDocumentAcceptanceFixture,
  }))
);
import { NAVIGATE_EVENT } from './lib/constants';

function PageLoader() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', minHeight: 200 }}>
      <div style={{ width: 28, height: 28, border: '3px solid #e5e7eb', borderTopColor: '#3b82f6', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );
}
import { ThemeProvider } from './components/ThemeProvider';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ConfirmDialog } from './components/ui/confirm-dialog';
import { useConfirmationDialog } from './hooks/useConfirmationDialog';
import { DndProvider } from 'react-dnd';
import { TouchBackend } from 'react-dnd-touch-backend';
import { ReminderManager } from './components/ReminderManager';
import { JobTracker } from './components/JobTracker';
import { CommandPalette } from './components/CommandPalette';
import { useAcceptanceMode, bootEffectsAllowed, getAcceptanceModeState, type AcceptanceModeState } from './lib/acceptanceMode';
import { initRendererToolBridge, shutdownRendererToolBridge } from './lib/rendererToolBridge';
import { agentController } from './lib/agentController';
import { vectorStore } from './lib/vectorStore';
import { installArtifactStructureTelemetry } from './lib/artifacts/compatTelemetry';
import { installArtifactEditDiagnostics } from './lib/artifacts/editDiagnostic';
import { installArtifactCreateDiagnostics } from './lib/artifacts/createDiagnostic';
import { installCapabilityDiagnostics } from './lib/atlasCapability/diagnostics';
import { initPresenceTracking, shutdownPresenceTracking } from './lib/autonomousAgent/presenceTracking';
import { hydrateAllDurableState } from './lib/durableState';
import { ollamaService } from './lib/ollamaService';
import { aiMonitor } from './lib/aiMonitor';
import { tauriAdapter } from './lib/tauriAdapter';
import { isAwaitingResponse } from './lib/rfiStatus';
import { parkedProjectIds, partitionByProjectVisibility } from './lib/projectVisibility';

/**
 * Listens for navigate custom events and calls navigate().
 * Must be rendered inside the Router context.
 */
function NavigationListener({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();

  useEffect(() => {
    const handler = (e: Event) => {
      const customEvent = e as CustomEvent<{ path: string }>;
      const path = customEvent.detail?.path;
      if (path) {
        console.log('[NavigationListener] Navigating to:', path);
        navigate(path);
      }
    };
    window.addEventListener(NAVIGATE_EVENT, handler);
    return () => window.removeEventListener(NAVIGATE_EVENT, handler);
  }, [navigate]);

  return <>{children}</>;
}

/**
 * Checkpoint 2b-3B0-N3B-2B1A — the non-operational bootstrap surface.
 *
 * Rendered for the two states in which the ordinary application must NOT mount:
 *
 *   • UNRESOLVED — the native acceptance decision has not been resolved yet. A
 *     neutral "initializing" surface. Nothing effectful may run.
 *   • FAILED     — the native decision is missing, malformed, internally
 *     inconsistent, or the status transport failed. A non-operational failure
 *     surface. There is deliberately NO fallback to the normal application, and
 *     no write authority is ever granted.
 *
 * This is a STATIC component on purpose: no effects, no timers, no IPC, no store
 * subscription, no provider probe. Mounting it starts nothing. Native status
 * remains the sole acceptance authority — nothing here can be used to assert
 * NORMAL or ACCEPTANCE.
 */
function StartupGateSurface({ state }: { state: AcceptanceModeState }) {
  const failed = state === 'FAILED';
  return (
    <div
      data-startup-gate={failed ? 'failed' : 'unresolved'}
      role={failed ? 'alert' : 'status'}
      aria-live={failed ? 'assertive' : 'polite'}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100vh',
        padding: 24,
        background: '#0f172a',
        color: '#cbd5e1',
        fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
        textAlign: 'center',
      }}
    >
      <div style={{ maxWidth: 480 }}>
        <div style={{ fontSize: 15, fontWeight: 600, color: failed ? '#f87171' : '#e2e8f0' }}>
          {failed ? 'Ræsing stöðvuð — ógild ræsingarstaða' : 'Ræsi Gunnars Notebook…'}
        </div>
        <div style={{ marginTop: 10, fontSize: 13, lineHeight: 1.55 }}>
          {failed
            ? 'Native ræsingarstaða er ekki tiltæk eða ógild. Venjulega forritið er EKKI ræst, ekkert líkan er ræst og engin skrifheimild er veitt. Lokaðu og opnaðu forritið aftur.'
            : 'Bíð eftir staðfestri native ræsingarstöðu áður en forritið er ræst.'}
        </div>
      </div>
    </div>
  );
}

function App() {
  const confirmationDialog = useConfirmationDialog();

  // Checkpoint 2b-3B0-N2B — the bootstrap barrier. The native acceptance
  // decision is resolved BEFORE any effectful initialization, and every gated
  // effect below waits for `effectsAllowed` (a confirmed NORMAL startup). While
  // the status is unresolved, failed, or acceptance, NO model warm-up, AI
  // monitor, autopilot, autonomous loop, watcher, notification, playbook or
  // background timer starts.
  const acceptanceMode = useAcceptanceMode();
  const effectsAllowed = bootEffectsAllowed(acceptanceMode);

  // Expose seeder to console in dev mode only
  useEffect(() => {
    if (!effectsAllowed) return;
    if (import.meta.env.DEV) {
      import('./lib/sampleDataSeeder').then(({ seedSampleData }) => {
        (window as any).seedGunnarsNotebook = seedSampleData;
      });
      return () => {
        delete (window as any).seedGunnarsNotebook;
      };
    }
  }, [effectsAllowed]);

  // Warm the local model + start renderer-side infrastructure on mount
  useEffect(() => {
    if (!effectsAllowed) return;

    // 2b-3B0-N3B-2B2C-R1 — the boot effect owns every deferred initializer it
    // schedules. The dynamic imports below are asynchronous, so their
    // continuations can outlive this effect (unmount, or `effectsAllowed` leaving
    // NORMAL). A continuation that runs after teardown would execute privileged
    // background IPC under an authority that no longer holds it — the exact
    // stale-continuation race that surfaced intermittently in the acceptance
    // isolation harness. `cancelled` is set in the cleanup, and each continuation
    // re-reads the authoritative mode, so a deferred NORMAL initializer can never
    // run once the effect that authorised it is gone. This is a lifecycle
    // correction, not a delay: the initializer is simply not invoked.
    let cancelled = false;
    const deferredAllowed = () => !cancelled && bootEffectsAllowed(getAcceptanceModeState());

    ollamaService.warmupEssentialModel().catch(() => {});

    // Telegram and any other Rust-side surface execute their tool calls through
    // THIS executor, so they inherit target resolution, wasApplied and the
    // no-op guard instead of a second implementation that had none of them.
    // Pull durable renderer records out of the database before anything reads
    // the localStorage cache, so a restored install sees its own data rather
    // than whatever this machine happened to have.
    hydrateAllDurableState();

    // Permission-relevant AI settings (trust, proactive enablement, watchers)
    // are mirrored to app_state so a backup/restore carries them. The
    // autonomous start site awaits the same single-flight reconciliation.
    void import('./lib/autonomyPermissions')
      .then(({ initializeAutonomyPermissionPersistence }) => {
        if (!deferredAllowed()) return undefined;
        return initializeAutonomyPermissionPersistence();
      })
      .catch((e) => console.warn('[App] Autonomy permission hydration failed:', e));

    initRendererToolBridge();

    // 2b-3B0-N3B-2B1A-R2 — deferred operational initialization. Module
    // evaluation is now inert (no IPC, no provider/model work), so the two
    // services that used to self-initialize at import are started HERE — the one
    // place a confirmed NORMAL boot admits them. Both are single-flight, so a
    // React StrictMode remount or a repeat render cannot start a second load.
    // They never run for UNRESOLVED / FAILED / ACCEPTANCE (this effect is gated
    // by `effectsAllowed`).
    void agentController.ensureInitialized().catch((e) => {
      console.warn('[App] Agent controller initialization failed:', e);
    });

    // Phase B — JARVIS boot wiring: load durable runs, pause any run that was
    // interrupted by the last exit, and bind supervision to the existing
    // `timer:minute` heartbeat. This is independent of proactive monitoring.
    void import('./lib/jarvis')
      .then(({ initializeJarvis }) => {
        if (!deferredAllowed()) return undefined;
        return initializeJarvis();
      })
      .catch((e) => console.warn('[App] JARVIS initialization failed:', e));
    void vectorStore.ensureLoaded().catch((e) => {
      console.warn('[App] Vector store initialization failed:', e);
    });

    // 2b-3B0-N3B-2B1A-R2 — deferred reporting/approval load. Their module-scope
    // loads are gone; a confirmed NORMAL boot is the one place the persisted
    // action log and pending approvals are read back. Dynamic import keeps the
    // autonomous graph out of the eager entry bundle, and both loaders are
    // single-flight and idempotent. Gated by `effectsAllowed`, so they never run
    // for UNRESOLVED / FAILED / ACCEPTANCE.
    void import('./lib/autonomousAgent/reportingLayer')
      .then(({ ensureReportingLoaded }) => {
        if (!deferredAllowed()) return;
        return ensureReportingLoaded();
      })
      .catch((e) => console.warn('[App] Reporting layer initialization failed:', e));
    void import('./store/useAutonomousAgentStore')
      .then(({ ensureAutonomousApprovalsLoaded }) => {
        if (!deferredAllowed()) return;
        return ensureAutonomousApprovalsLoaded();
      })
      .catch((e) => console.warn('[App] Autonomous approval initialization failed:', e));

    // Phase 1: expose the bounded, content-free artifact-structure telemetry
    // ring so the live compatibility harness can score real provider runs
    // (`docs/ATLAS_PHASE_1_ARTIFACT_NORMALIZATION_ACCEPTANCE.md` §9). Read-only,
    // session-scoped, gone when the app exits.
    installArtifactStructureTelemetry();

    // Opt-in artifact-EDIT decision trail (raw payload + normalization order) so
    // the release harness can retain exactly what a live model sent and which
    // deterministic step acted on it. Inert unless `__GN_ARTIFACT_DIAG__` is set.
    installArtifactEditDiagnostics();

    // Opt-in artifact-CREATE decision trail (raw native create args + the
    // deterministic steps that acted on them). Inert unless `__GN_ARTIFACT_DIAG__`
    // is set, so ordinary production retains no document content.
    installArtifactCreateDiagnostics();

    // Opt-in capability-runner tool-call diagnostics (the raw synthetic args of
    // a FAILED tool/read case), so an `invalid_arguments` finding is adjudicable.
    // Shares the SAME `__GN_ARTIFACT_DIAG__` gate; inert in ordinary production,
    // so no model tool content ever enters telemetry.
    installCapabilityDiagnostics();

    // Feeds Atlas's presence resolution (chat vs OS toast vs Telegram) with real
    // window-focus/activity signals — see lib/autonomousAgent/presenceTracking.ts.
    initPresenceTracking();

    // Phase 8B: Start background AI monitor for overdue tasks and deadline checks
    aiMonitor.start();

    // Re-warm the model after the system wakes from sleep/suspend.
    // Without this, the first post-resume request waits for a cold TTF timeout
    // before discovering the model needs reloading, triggering spurious cloud consent.
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        ollamaService.warmupEssentialModel().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      shutdownRendererToolBridge();
      shutdownPresenceTracking();
      aiMonitor.stop();
    };
  }, [effectsAllowed]);

  // Startup RFI deadline notification — one-time check 3s after mount
  useEffect(() => {
    if (!effectsAllowed) return;
    if (!('Notification' in window) || Notification.permission === 'denied') return;
    const timer = setTimeout(async () => {
      try {
        const permission = Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission();
        if (permission !== 'granted') return;
        const now = Date.now();
        const h48 = now + 48 * 60 * 60 * 1000;
        // A desktop notification about a frozen or closed project's RFIs is
        // exactly the nagging freezing exists to stop — set aside always.
        const [allRfis, projects] = await Promise.all([
          tauriAdapter.invoke<any[]>('rfi:list', {}).then((r) => r || []),
          tauriAdapter.invoke<any[]>('project:list', undefined).then((r) => r || []),
        ]);
        const rfis = partitionByProjectVisibility(allRfis, (r: any) => r.projectId, parkedProjectIds(projects), { showParked: false }).visible;
        const overdue = rfis.filter((r) => r.responseDue && r.responseDue < now && isAwaitingResponse(r));
        const dueSoon = rfis.filter(
          (r) => r.responseDue && r.responseDue >= now && r.responseDue <= h48 && isAwaitingResponse(r)
        );
        if (overdue.length) {
          new Notification(`${overdue.length} overdue RFI${overdue.length > 1 ? 's' : ''}`, {
            body: overdue.slice(0, 3).map((r: any) => r.subject || r.rfiNo).join(', '),
            tag: 'gunnars-rfi-overdue',
          });
        } else if (dueSoon.length) {
          new Notification(`${dueSoon.length} RFI${dueSoon.length > 1 ? 's' : ''} due within 48h`, {
            body: dueSoon.slice(0, 3).map((r: any) => r.subject || r.rfiNo).join(', '),
            tag: 'gunnars-rfi-due-soon',
          });
        }
      } catch {
        // silently ignore
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [effectsAllowed]);

  // Start Autopilot — proactive alerts for overdue tasks, stalled projects, daily briefs
  useEffect(() => {
    if (!effectsAllowed) return;
    const autopilotTimer = setTimeout(() => {
      import('./lib/autopilotService').then(({ autopilotService }) => {
        autopilotService.start();
        console.log('[App] Autopilot service started');
      });
    }, 5000); // Start 5s after mount to avoid boot-time congestion
    return () => {
      clearTimeout(autopilotTimer);
      import('./lib/autopilotService').then(({ autopilotService }) => {
        autopilotService.stop();
      });
    };
  }, [effectsAllowed]);

  // Start AUTONOMOUS AGENT (Atlas Mode) — 10s after mount
  useEffect(() => {
    if (!effectsAllowed) return;
    const agentTimer = setTimeout(() => {
      import('./lib/autonomousAgent').then(({ initializeAutonomousAgent }) => {
        initializeAutonomousAgent();
        console.log('[App] Autonomous agent initialized');
      });
    }, 10000); // 10s delay — after autopilot's 5s

    return () => {
      clearTimeout(agentTimer);
      import('./lib/autonomousAgent/AutonomousAgent').then(({ autonomousAgent }) => {
        autonomousAgent.stop();
      });
      // The commitment runtime is app-level, not part of the proactive loop:
      // it must stop with the app even when the loop was never started.
      import('./lib/autonomousAgent/commitmentRuntime').then(({ stopCommitmentRuntime }) => {
        stopCommitmentRuntime();
      });
    };
  }, [effectsAllowed]);

  // Start Playbook Engine (automation workflows) — 12s after mount
  // Registers all built-in playbooks (rfiWorkflow, overdueChase, submittalChase,
  // weeklyDigest, projectHealthCheck, meetingMinutes, newDocumentScaffold),
  // starts the cron scheduler, and subscribes to eventBus triggers.
  useEffect(() => {
    if (!effectsAllowed) return;
    const playbookTimer = setTimeout(() => {
      import('./lib/playbooks').then(({ initializePlaybookEngine }) => {
        initializePlaybookEngine().catch((err) => {
          console.warn('[App] PlaybookEngine initialization failed:', err);
        });
        console.log('[App] PlaybookEngine initialized');
      });
    }, 12000); // 12s — after autonomous agent at 10s

    return () => {
      clearTimeout(playbookTimer);
    };
  }, [effectsAllowed]);

  // Bridge: Tauri backend → browser CustomEvent
  // api_server.rs emits 'gunnars:data-changed' via app.emit() when external tools
  // (the local API, relay scripts) create records. Re-dispatch as a browser CustomEvent
  // so TransmittalRegister, EmailRegister, and other pages reload automatically.
  useEffect(() => {
    if (!effectsAllowed) return;
    let unlisten: (() => void) | null = null;
    import('./lib/tauriAdapter').then(({ tauriAdapter }) => {
      tauriAdapter.listen<{ type: string; action: string }>('gunnars:data-changed', (e) => {
        window.dispatchEvent(new CustomEvent('gunnars:data-changed', { detail: e.payload }));
      }).then((fn) => { unlisten = fn; });
    });
    return () => { unlisten?.(); };
  }, [effectsAllowed]);

  // Checkpoint 2b-3B0-N3A — acceptance-only surface.
  //
  // A fully validated native ACCEPTANCE startup renders ONLY the model-free
  // document fixture. Every effectful boot path above is already suppressed
  // (`effectsAllowed` is false), and nothing else is mounted here: no Layout, no
  // Router, no CommandPalette, no ReminderManager/JobTracker, no page. The
  // fixture is reachable ONLY through the native status — never a route, query
  // parameter, localStorage value or model tool action. This early return sits
  // after every hook, so hook order is identical on every render.
  if (acceptanceMode === 'ACCEPTANCE') {
    return (
      <Suspense fallback={<PageLoader />}>
        <NativeDocumentAcceptanceFixture />
      </Suspense>
    );
  }

  // Checkpoint 2b-3B0-N3B-2B1A — the strict shell contract.
  //
  // The normal application shell may mount ONLY for an authoritative native
  // NORMAL result. While the decision is UNRESOLVED, or terminal FAILED, this
  // returns BEFORE any shell component is created: no ErrorBoundary, no
  // DndProvider/ThemeProvider, no Router or NavigationListener, no
  // CommandPalette, no Layout (and therefore no Header and no ChatInterface —
  // whose mount poll would issue an Ollama/model health query), no
  // ReminderManager/JobTracker, no ConfirmDialog and no page. The surface
  // rendered instead is static. This is not a CSS hide: the components are never
  // rendered and their mount effects never run. It sits after every hook, so
  // hook order is identical on every render.
  if (!effectsAllowed) {
    return <StartupGateSurface state={acceptanceMode} />;
  }

  // ReminderManager and JobTracker are background managers with their own timers;
  // they must not mount (and therefore must not start) until a NORMAL startup is
  // confirmed. They are absent — not merely hidden — while the status is
  // unresolved, failed or acceptance.
  return (
    <ErrorBoundary>
      <DndProvider backend={TouchBackend} options={{ enableMouseEvents: true }}>
        <ThemeProvider>
          {effectsAllowed && <ReminderManager />}
          {effectsAllowed && <JobTracker />}
          <Router future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <NavigationListener>
              <CommandPalette />
              <Layout>
                <Suspense fallback={<PageLoader />}>
                <Routes>
                  <Route path="/" element={<Dashboard />} />
                  <Route path="/projects" element={<Projects />} />
                  <Route path="/projects/:id" element={<ProjectDetail />} />
                  <Route path="/tasks" element={<Tasks />} />
                  <Route path="/calendar" element={<Calendar />} />
                  <Route path="/notes" element={<Notes />} />
                  <Route path="/notebook" element={<Notebook />} />
                  <Route
                    path="/catchup"
                    element={
                      <Suspense fallback={<PageLoader />}>
                        <CatchUp />
                      </Suspense>
                    }
                  />
                  <Route path="/transmittals" element={<Suspense fallback={<PageLoader />}><TransmittalRegister /></Suspense>} />
                  <Route path="/rfis" element={<Suspense fallback={<PageLoader />}><RfiLog /></Suspense>} />
                  <Route path="/change-orders" element={<Suspense fallback={<PageLoader />}><ChangeOrderRegister /></Suspense>} />
                  <Route path="/risks" element={<Suspense fallback={<PageLoader />}><RiskRegister /></Suspense>} />
                  <Route path="/submittals" element={<Suspense fallback={<PageLoader />}><SubmittalRegister /></Suspense>} />
                  <Route path="/procurement" element={<Suspense fallback={<PageLoader />}><ProcurementRegister /></Suspense>} />
                  <Route path="/coordination" element={<Suspense fallback={<PageLoader />}><CoordinationRegister /></Suspense>} />
                  <Route path="/playbooks" element={<Suspense fallback={<PageLoader />}><Playbooks /></Suspense>} />
                  <Route path="/activity" element={<Suspense fallback={<PageLoader />}><AtlasActivity /></Suspense>} />
                  <Route path="/memory" element={<Suspense fallback={<PageLoader />}><MemoryVault /></Suspense>} />
                  <Route path="/emails" element={<Suspense fallback={<PageLoader />}><EmailRegister /></Suspense>} />
                  <Route path="/contacts"  element={<Suspense fallback={<PageLoader />}><ContactsRegister /></Suspense>} />
                  <Route path="/team" element={<Suspense fallback={<PageLoader />}><Team /></Suspense>} />
                  <Route path="/capacity" element={<Suspense fallback={<PageLoader />}><CapacityView /></Suspense>} />
                  <Route path="/settings" element={<Settings />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
                </Suspense>
              </Layout>
            </NavigationListener>
          </Router>
        </ThemeProvider>
      </DndProvider>
      <ConfirmDialog
        open={confirmationDialog.open}
        onOpenChange={confirmationDialog.onOpenChange}
        title={confirmationDialog.title}
        description={confirmationDialog.description}
        variant={confirmationDialog.variant as 'default' | 'destructive'}
        onConfirm={confirmationDialog.onConfirm}
        confirmText="Delete"
        cancelText="Cancel"
      />
    </ErrorBoundary>
  );
}

export default App;
