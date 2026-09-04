/**
 * The durable per-project profile must survive round-trips through the same
 * `projects.metadata` JSON column other features already use (e.g.
 * `attachedFolder`) without clobbering them — `project:update` replaces the
 * whole `metadata` value if the key is present at all, so `mergeProjectProfile`
 * is the one place responsible for read-merge-write correctness.
 */

import { describe, it, expect } from 'vitest';
import {
  getProjectProfile,
  mergeProjectProfile,
  formatProjectProfileForPrompt,
  isProfileEmpty,
  PROFILE_FIELD_MAX,
} from '../lib/projectProfile';

describe('getProjectProfile', () => {
  it('returns null when metadata is absent', () => {
    expect(getProjectProfile({})).toBeNull();
    expect(getProjectProfile(null)).toBeNull();
    expect(getProjectProfile({ metadata: null })).toBeNull();
  });

  it('returns null when the profile sub-object is absent or malformed', () => {
    expect(getProjectProfile({ metadata: {} })).toBeNull();
    expect(getProjectProfile({ metadata: { profile: 'not-an-object' } })).toBeNull();
    expect(getProjectProfile({ metadata: { profile: { contractType: '' } } })).toBeNull();
  });

  it('reads a valid profile', () => {
    const profile = getProjectProfile({
      metadata: { profile: { contractType: 'Fixed-price ÍST 35', currentPhase: 'Tender' } },
    });
    expect(profile).toEqual({ contractType: 'Fixed-price ÍST 35', currentPhase: 'Tender' });
  });

  it('ignores unrelated metadata keys', () => {
    const profile = getProjectProfile({
      metadata: { attachedFolder: '/some/path', profile: { contractType: 'Unit-rate' } },
    });
    expect(profile).toEqual({ contractType: 'Unit-rate' });
  });
});

describe('mergeProjectProfile', () => {
  it('never clobbers unrelated metadata keys', () => {
    const merged = mergeProjectProfile(
      { attachedFolder: '/some/path' },
      { contractType: 'Fixed-price' },
      'manual'
    );
    expect(merged.attachedFolder).toBe('/some/path');
    expect((merged.profile as any).contractType).toBe('Fixed-price');
  });

  it('merges a field without touching fields not supplied', () => {
    const existing = mergeProjectProfile(null, { contractType: 'Fixed-price', currentPhase: 'Tender' }, 'manual');
    const merged = mergeProjectProfile(existing, { currentPhase: 'Construction' }, 'manual');
    expect((merged.profile as any).contractType).toBe('Fixed-price');
    expect((merged.profile as any).currentPhase).toBe('Construction');
  });

  it('clears a field when given null', () => {
    const existing = mergeProjectProfile(null, { contractType: 'Fixed-price' }, 'manual');
    const merged = mergeProjectProfile(existing, { contractType: null }, 'manual');
    expect((merged.profile as any).contractType).toBeUndefined();
  });

  it('truncates each field to its cap', () => {
    const long = 'x'.repeat(PROFILE_FIELD_MAX.priorityNotes + 50);
    const merged = mergeProjectProfile(null, { priorityNotes: long }, 'manual');
    expect((merged.profile as any).priorityNotes.length).toBe(PROFILE_FIELD_MAX.priorityNotes);
  });

  it('stamps updatedAt/updatedBy only when something actually changed', () => {
    const existing = mergeProjectProfile(null, { contractType: 'Fixed-price' }, 'manual');
    const stampedAt = (existing.profile as any).updatedAt;

    // Re-applying the identical value is not a change.
    const reapplied = mergeProjectProfile(existing, { contractType: 'Fixed-price' }, 'atlas');
    expect((reapplied.profile as any).updatedAt).toBe(stampedAt);
    expect((reapplied.profile as any).updatedBy).toBe('manual');

    const changed = mergeProjectProfile(existing, { contractType: 'Unit-rate' }, 'atlas');
    expect((changed.profile as any).updatedBy).toBe('atlas');
  });
});

describe('formatProjectProfileForPrompt', () => {
  it('is empty when the profile is empty', () => {
    expect(formatProjectProfileForPrompt(null)).toBe('');
    expect(formatProjectProfileForPrompt({})).toBe('');
  });

  it('renders only the fields that are set', () => {
    const block = formatProjectProfileForPrompt({ contractType: 'Fixed-price ÍST 35', priorityNotes: 'Watch cost variance' });
    expect(block).toContain('PROJECT PROFILE');
    expect(block).toContain('Fixed-price ÍST 35');
    expect(block).toContain('Watch cost variance');
    expect(block).not.toContain('Client:');
    expect(block).not.toContain('Phase:');
  });
});

describe('isProfileEmpty', () => {
  it('treats a profile with only updatedAt/updatedBy as empty', () => {
    expect(isProfileEmpty({ updatedAt: Date.now(), updatedBy: 'manual' })).toBe(true);
  });
  it('treats a profile with any text field as non-empty', () => {
    expect(isProfileEmpty({ currentPhase: 'Tender' })).toBe(false);
  });
});
