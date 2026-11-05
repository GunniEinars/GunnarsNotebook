/**
 * The live commitment-runtime facts, as a React subscription.
 *
 * Pages that render a Mission / Watch chip must not read a persisted status and
 * call it "Monitoring". This hook reads the SAME authoritative inputs the
 * projection uses (the ONE permission and the loop state) and re-renders when
 * they change, so enabling or disabling monitoring updates the surfaces without
 * a reload. The project-lifecycle facts are read asynchronously because a
 * Frozen/Closed project defers a Mission even while the loop is running. Until
 * that read completes (and if it fails) the projection withholds the armed
 * label: "Saved — project state unknown", never a false "Monitoring".
 */

import { useEffect, useState } from 'react';
import { DATA_CHANGED_EVENT } from './constants';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { useAutonomousAgentStore } from '../store/useAutonomousAgentStore';
import { isEventTriggersRunning } from './autonomousAgent/eventTriggers';
import { isCommitmentRuntimeRunning } from './autonomousAgent/commitmentRuntime';
import {
  readCommitmentRuntimeSnapshot,
  type CommitmentRuntimeSnapshot,
} from './autonomousAgent/commitmentStatus';

interface ProjectFacts {
  known: boolean;
  ids: ReadonlySet<string>;
  unknownIds: ReadonlySet<string>;
}

const UNKNOWN_PROJECT_FACTS: ProjectFacts = { known: false, ids: new Set(), unknownIds: new Set() };

export function useCommitmentRuntimeSnapshot(): CommitmentRuntimeSnapshot {
  const monitoringEnabled = useAiSettingsStore((s) => s.autonomousAgentEnabled === true);
  const loopState = useAutonomousAgentStore((s) => s.loopState);
  const pauseReason = useAutonomousAgentStore((s) => s.pauseReason);
  const [projects, setProjects] = useState<ProjectFacts>(UNKNOWN_PROJECT_FACTS);
  const [projectReloadToken, setProjectReloadToken] = useState(0);

  // Freezing/closing a project changes neither the permission nor the loop
  // state, so the project facts need their own refresh signal.
  useEffect(() => {
    const onDataChanged = (event: Event) => {
      const detail = (event as CustomEvent).detail as { type?: string } | undefined;
      if (!detail || detail.type === 'project') setProjectReloadToken((n) => n + 1);
    };
    window.addEventListener(DATA_CHANGED_EVENT, onDataChanged);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, onDataChanged);
  }, []);

  useEffect(() => {
    let alive = true;
    void readCommitmentRuntimeSnapshot()
      .then((snapshot) => {
        if (!alive) return;
        setProjects({
          known: snapshot.projectLifecycleKnown,
          ids: snapshot.manageableProjectIds,
          unknownIds: snapshot.unrecognisedProjectIds,
        });
      })
      .catch(() => {
        // A failed read leaves the project facts unknown; the armed claim is
        // withheld rather than shown on a failed authority read.
      });
    return () => {
      alive = false;
    };
  }, [monitoringEnabled, loopState, projectReloadToken]);

  return {
    monitoringEnabled,
    loopState,
    pauseReason,
    eventTriggersRunning: isEventTriggersRunning(),
    commitmentRuntimeRunning: isCommitmentRuntimeRunning(),
    projectLifecycleKnown: projects.known,
    manageableProjectIds: projects.ids,
    unrecognisedProjectIds: projects.unknownIds,
  };
}
