/**
 * Working memory — what this conversation is about, right now.
 *
 * Two properties carry the feature:
 *
 *   1. MERGE, never replace. A search that resolves a person must not erase the
 *      project the conversation already established.
 *   2. SCOPE. The focus is keyed by conversation id and carries that id in its
 *      own payload, so a stored focus can never be read into another
 *      conversation — the leak the release explicitly forbids.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  rememberFocus,
  loadFocus,
  clearFocus,
  renderFocusForContext,
  FOCUS_KEY_PREFIX,
  FOCUS_TTL_MS,
} from '../lib/assistant/workingMemory';

const store = new Map<string, string>();

const invoke = vi.fn(async (command: string, args: any) => {
  if (command === 'appState:get') return store.get(args.key) ?? null;
  if (command === 'appState:set') {
    store.set(args.key, args.value);
    return true;
  }
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  store.clear();
  invoke.mockClear();
});

describe('the focus merges rather than replaces', () => {
  it('remembers a search result and keeps what was already known', async () => {
    await rememberFocus('conv-1', {
      projectId: 'p-mhus',
      projectName: 'Menningarhús í Skagafirði',
      source: 'project',
    });
    await rememberFocus('conv-1', {
      personName: 'Harpa Steinunn Jónsdóttir',
      personEmail: 'harpa@verkis.is',
      topic: 'brunahólfun í kjallara',
      communicationId: 'comm-1',
      communicationSubject: 'RE: M-hús, brunahólfun í kjallara',
      source: 'search',
    });

    const focus = await loadFocus('conv-1');
    expect(focus?.projectId).toBe('p-mhus');
    expect(focus?.personName).toContain('Harpa');
    expect(focus?.communicationId).toBe('comm-1');
    expect(focus?.topic).toBe('brunahólfun í kjallara');
  });

  it('an explicit empty string CLEARS a field; undefined leaves it alone', async () => {
    await rememberFocus('conv-1', { personName: 'Harpa', topic: 'x' });
    await rememberFocus('conv-1', { topic: '' });
    const focus = await loadFocus('conv-1');
    expect(focus?.topic).toBeUndefined();
    expect(focus?.personName).toBe('Harpa');
  });

  it('keeps at most eight entity pointers, most recent last', async () => {
    for (let i = 0; i < 12; i++) {
      await rememberFocus('conv-1', { entities: [{ type: 'rfi', id: `rfi-${i}` }] });
    }
    const focus = await loadFocus('conv-1');
    expect(focus?.entities).toHaveLength(8);
    expect(focus?.entities[7].id).toBe('rfi-11');
  });
});

describe('scope is enforced by the conversation id', () => {
  it('a focus stored for one conversation is unreadable in another', async () => {
    await rememberFocus('conv-1', { projectId: 'p-mhus', personName: 'Harpa' });
    // Even with the OTHER key pointed straight at the stored value.
    store.set(`${FOCUS_KEY_PREFIX}conv-2`, store.get(`${FOCUS_KEY_PREFIX}conv-1`)!);
    expect(await loadFocus('conv-2')).toBeNull();
  });

  it('an absent conversation id writes nothing — focus is never global', async () => {
    await rememberFocus('', { personName: 'Harpa' });
    expect(store.size).toBe(0);
  });

  it('a stale focus expires rather than outliving its working day', async () => {
    await rememberFocus('conv-1', { personName: 'Harpa' });
    const stored = JSON.parse(store.get(`${FOCUS_KEY_PREFIX}conv-1`)!);
    stored.updatedAt = Date.now() - FOCUS_TTL_MS - 1;
    store.set(`${FOCUS_KEY_PREFIX}conv-1`, JSON.stringify(stored));
    expect(await loadFocus('conv-1')).toBeNull();
  });

  it('clearing is not a tool the assistant has — a focus is replaced, never unset', async () => {
    // The reviewed release removed `clearFocus`: nothing called it, and a
    // conversation's focus is corrected by the NEXT resolution (merge, not
    // reset), so an exported "clear" invited an unreachable recovery path. The
    // module must not grow it back without a caller.
    const memory = await import('../lib/assistant/workingMemory');
    expect('clearFocus' in memory).toBe(false);
  });
});

describe('the prompt block', () => {
  it('renders pointers and ids — never a paraphrase of the message', async () => {
    await rememberFocus('conv-1', {
      projectName: 'Menningarhús í Skagafirði',
      personName: 'Harpa Steinunn Jónsdóttir',
      personEmail: 'harpa@verkis.is',
      topic: 'brunahólfun í kjallara',
      communicationId: 'comm-1',
      entities: [{ type: 'rfi', id: 'rfi-31', label: 'RFI-031' }],
    });
    const text = renderFocusForContext(await loadFocus('conv-1'));
    expect(text).toContain('Menningarhús');
    expect(text).toContain('Harpa Steinunn Jónsdóttir');
    expect(text).toContain('[id:comm-1]');
    expect(text).toContain('brunahólfun');
    expect(text).toContain('rfi:rfi-31');
  });

  it('renders nothing when there is no focus', () => {
    expect(renderFocusForContext(null)).toBe('');
  });

  it('is bounded — a focus is a pointer, not a transcript', async () => {
    await rememberFocus('conv-1', {
      projectName: 'X'.repeat(400),
      topic: 'y'.repeat(400),
    });
    expect(renderFocusForContext(await loadFocus('conv-1')).length).toBeLessThanOrEqual(600);
  });
});
