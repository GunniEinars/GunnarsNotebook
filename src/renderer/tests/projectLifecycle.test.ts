/**
 * Project lifecycle — one vocabulary, one policy, one refusal contract.
 *
 * The vocabulary and the permission derivation are pure, so these cases pin the
 * RULES rather than a wiring. The enforcement points are pinned separately in
 * `projectLifecycleAuthority.test.ts`, where a frozen project is actually written
 * to and actually refused.
 *
 * The judgement encoded here, and the reason the module exists at all: authority
 * is the AND of two INDEPENDENT axes. `status` is the milestone the user set
 * (`planning`, `on_hold`, `completed`…); `lifecycle` is the instruction about
 * whether Atlas may manage the project at all. Collapsing them would mean every
 * existing `on_hold` project silently stopped being managed — a behaviour change
 * nobody asked for — which is why `on_hold` is NOT terminal here while
 * `completed`/`archived`/`cancelled` are.
 */

import { describe, it, expect } from 'vitest';
import {
  DEFAULT_PROJECT_LIFECYCLE,
  PROJECT_LIFECYCLE_STATES,
  TERMINAL_PROJECT_STATUSES,
  blockProjectMutation,
  isActiveLifecycle,
  isClosedProject,
  isFrozenProject,
  isManageableProject,
  isTerminalProjectStatus,
  lifecycleActionTarget,
  lifecycleBadgeVariant,
  lifecycleDiagnostic,
  lifecycleLabelKey,
  lifecycleOf,
  lifecycleRefusal,
  hasUnknownLifecycle,
  manageableProjects,
  parseProjectLifecycle,
  projectAuthority,
} from '../lib/projectLifecycle';

describe('the lifecycle vocabulary', () => {
  it('is exactly active / frozen / closed, defaulting to active', () => {
    expect([...PROJECT_LIFECYCLE_STATES]).toEqual(['active', 'frozen', 'closed']);
    expect(DEFAULT_PROJECT_LIFECYCLE).toBe('active');
  });

  it('normalises what a hand-written database might hold', () => {
    expect(parseProjectLifecycle('Frozen')).toBe('frozen');
    expect(parseProjectLifecycle('  CLOSED ')).toBe('closed');
    expect(parseProjectLifecycle('active')).toBe('active');
    expect(lifecycleOf({ lifecycle: 'Frozen' })).toBe('frozen');
  });

  it('FAILS CLOSED: an unrecognised value is `unknown`, never Active', () => {
    // 3.66.0 read an unrecognised value as Active, by analogy with
    // taskStatus/riskStatus. That analogy does not hold on an AUTHORITY
    // boundary: a value that cannot be shown to mean "manage this" must not
    // grant permission. The three states this build owns are recognised; a typo
    // is not silently promoted to the one state that authorises writes.
    expect(lifecycleOf({ lifecycle: 'froze' })).toBe('unknown');
    expect(lifecycleOf({ lifecycle: 'on_hold' })).toBe('unknown'); // a STATUS, not a lifecycle
    expect(lifecycleOf({ lifecycle: 'ACTIVE!' })).toBe('unknown');
    expect(hasUnknownLifecycle({ lifecycle: 'froze' })).toBe(true);
    expect(hasUnknownLifecycle({ lifecycle: 'active' })).toBe(false);
    // Absent/empty is the SCHEMA's default (NOT NULL DEFAULT 'active') and the
    // v38 migration's contract for a legacy row — that one case stays Active.
    expect(lifecycleOf({ lifecycle: '' })).toBe('active');
    expect(lifecycleOf({ lifecycle: null })).toBe('active');
    expect(lifecycleOf({ lifecycle: undefined })).toBe('active');
    expect(lifecycleOf({})).toBe('active');
  });

  it('diagnoses an unrecognised value for the log, and says nothing otherwise', () => {
    expect(lifecycleDiagnostic({ lifecycle: 'active' }, 'X')).toBe('');
    const text = lifecycleDiagnostic({ lifecycle: 'froze' }, 'Menningarhúsið');
    expect(text).toContain('"froze"');
    expect(text).toContain('Menningarhúsið');
    expect(text).toContain('will not manage');
  });

  it('treats the finished statuses as terminal and `on_hold`/`planning` as not', () => {
    expect(TERMINAL_PROJECT_STATUSES).toEqual(['completed', 'archived', 'cancelled']);
    for (const s of ['completed', 'archived', 'cancelled', 'CANCELLED', 'on-hold'.replace('on-hold', 'completed')]) {
      expect(isTerminalProjectStatus(s)).toBe(true);
    }
    for (const s of ['planning', 'active', 'on_hold', 'on-hold', '', null, undefined, 'review']) {
      expect(isTerminalProjectStatus(s)).toBe(false);
    }
  });
});

describe('manageability — the AND of the two axes', () => {
  it('is true for an active, unfinished project', () => {
    expect(isManageableProject({ lifecycle: 'active', status: 'active' })).toBe(true);
    expect(isManageableProject({ lifecycle: 'active', status: 'planning' })).toBe(true);
    // `on_hold` is "paused work Atlas still manages" — the whole reason the axes
    // are separate. Making it unmanageable would change behaviour for projects
    // whose owners never asked for that.
    expect(isManageableProject({ lifecycle: 'active', status: 'on_hold' })).toBe(true);
    // A row with no lifecycle at all is an existing project: Active.
    expect(isManageableProject({ status: 'active' })).toBe(true);
  });

  it('is false for frozen, closed, or a finished status', () => {
    expect(isManageableProject({ lifecycle: 'frozen', status: 'active' })).toBe(false);
    expect(isManageableProject({ lifecycle: 'closed', status: 'active' })).toBe(false);
    expect(isManageableProject({ lifecycle: 'active', status: 'archived' })).toBe(false);
    expect(isManageableProject({ lifecycle: 'active', status: 'completed' })).toBe(false);
    expect(isManageableProject({ lifecycle: 'active', status: 'cancelled' })).toBe(false);
  });

  it('filters a list through the shared predicate, and treats null as empty', () => {
    const rows = [
      { id: 'a', lifecycle: 'active', status: 'active' },
      { id: 'b', lifecycle: 'frozen', status: 'active' },
      { id: 'c', lifecycle: 'closed', status: 'active' },
      { id: 'd', lifecycle: 'active', status: 'archived' },
      { id: 'e', lifecycle: 'active', status: 'planning' },
    ];
    expect(manageableProjects(rows).map((r) => r.id)).toEqual(['a', 'e']);
    expect(manageableProjects(null)).toEqual([]);
    expect(manageableProjects(undefined)).toEqual([]);
  });

  it('names each state', () => {
    expect(isFrozenProject({ lifecycle: 'frozen' })).toBe(true);
    expect(isClosedProject({ lifecycle: 'closed' })).toBe(true);
    expect(isActiveLifecycle({ lifecycle: 'active' })).toBe(true);
    expect(isFrozenProject({ lifecycle: 'active' })).toBe(false);
    expect(lifecycleOf({ lifecycle: 'frozen' })).toBe('frozen');
  });
});

describe('the authority policy', () => {
  it('permits everything on an active project, with no reason', () => {
    const a = projectAuthority({ lifecycle: 'active', status: 'active' });
    expect(a).toMatchObject({
      state: 'active',
      canRead: true,
      canManage: true,
      canCreateProposal: true,
      canApplyMutation: true,
      canMissionExecute: true,
      reason: '',
    });
  });

  it('keeps a frozen project READABLE and denies every mutation', () => {
    const a = projectAuthority({ lifecycle: 'frozen', status: 'active' });
    expect(a.canRead).toBe(true);
    expect(a.canManage).toBe(false);
    expect(a.canCreateProposal).toBe(false);
    expect(a.canApplyMutation).toBe(false);
    expect(a.canMissionExecute).toBe(false);
    expect(a.reason).toBe('frozen');
  });

  it('keeps a closed project readable and denies every mutation', () => {
    const a = projectAuthority({ lifecycle: 'closed', status: 'active' });
    expect(a.canRead).toBe(true);
    expect(a.canApplyMutation).toBe(false);
    expect(a.canMissionExecute).toBe(false);
    expect(a.reason).toBe('closed');
  });

  it('denies management for a finished status, with its own reason', () => {
    const a = projectAuthority({ lifecycle: 'active', status: 'archived' });
    expect(a.canRead).toBe(true);
    expect(a.canManage).toBe(false);
    expect(a.reason).toBe('finished');
  });

  it('derives every permission from the same two facts', () => {
    // The point of one module: `canApplyMutation` cannot drift away from
    // `canManage` because neither is computed independently.
    for (const project of [
      { lifecycle: 'active', status: 'active' },
      { lifecycle: 'frozen', status: 'active' },
      { lifecycle: 'closed', status: 'active' },
      { lifecycle: 'active', status: 'cancelled' },
      { lifecycle: 'active', status: 'planning' },
    ]) {
      const a = projectAuthority(project);
      expect(a.canApplyMutation).toBe(a.canManage);
      expect(a.canCreateProposal).toBe(a.canManage);
      expect(a.canMissionExecute).toBe(a.canManage);
      expect(a.canRead).toBe(true);
    }
  });
});

describe('the refusal contract', () => {
  it('names the state and the way out, and ends with the wasApplied sentence', () => {
    // `Nothing was changed.` is a CONTRACT, not decoration — `wasApplied()` reads
    // it — so every refusal branch must keep it.
    for (const reason of ['frozen', 'closed', 'finished', 'nonsense']) {
      expect(lifecycleRefusal(reason, 'Menningarhúsið')).toContain('Menningarhúsið');
      expect(lifecycleRefusal(reason, 'Menningarhúsið')).toContain('Nothing was changed.');
    }
    expect(lifecycleRefusal('frozen')).toContain('frozen');
    expect(lifecycleRefusal('frozen', 'X')).toContain('Reactivate the project first');
    expect(lifecycleRefusal('closed', 'X')).toContain('Reopen the project first');
  });

  it('blocks a mutation with the notApplied metadata, or returns null to proceed', () => {
    expect(blockProjectMutation({ lifecycle: 'active', status: 'active' })).toBeNull();

    const blocked = blockProjectMutation({ lifecycle: 'frozen', status: 'active' }, 'Ölgerðin');
    expect(blocked).not.toBeNull();
    expect(blocked!.refused).toBe(true);
    expect(blocked!.metadata).toMatchObject({ notApplied: true });
    // Stage 4: the semantically-coded refusal is additive, not a substitution.
    expect(blocked!.metadata.outcomeCode).toBe('PROJECT_FROZEN');
    expect(blocked!.content).toContain('Ölgerðin');
    expect(blocked!.content).toContain('Nothing was changed.');

    expect(blockProjectMutation({ lifecycle: 'closed' }, 'X')!.reason).toBe('closed');
    expect(blockProjectMutation({ lifecycle: 'active', status: 'completed' }, 'X')!.reason).toBe('finished');
  });
});

describe('presentation', () => {
  it('badges Frozen and Closed, and says nothing about Active', () => {
    expect(lifecycleLabelKey('frozen')).toBe('project:lifecycleFrozen');
    expect(lifecycleLabelKey('closed')).toBe('project:lifecycleClosed');
    // A badge on every card carries no information.
    expect(lifecycleLabelKey('active')).toBeNull();
    expect(lifecycleBadgeVariant('frozen')).toBe('secondary');
    expect(lifecycleBadgeVariant('closed')).toBe('outline');
  });

  it('maps each user action to the state it writes', () => {
    expect(lifecycleActionTarget('freeze')).toBe('frozen');
    expect(lifecycleActionTarget('close')).toBe('closed');
    expect(lifecycleActionTarget('reactivate')).toBe('active');
    expect(lifecycleActionTarget('reopen')).toBe('active');
  });
});
