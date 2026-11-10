/** The one global Atlas panel: open/prefill is presentation, never authority. */
import { beforeEach, describe, expect, it } from 'vitest';
import { useAtlasPanelStore } from '../store/useAtlasPanelStore';

describe('Atlas panel store', () => {
  beforeEach(() => {
    useAtlasPanelStore.setState({ open: false, prefill: '', prefillNonce: 0 });
  });

  it('opens with a prefill that is not sent automatically', () => {
    useAtlasPanelStore.getState().openPanel('About meeting "X": ');
    const state = useAtlasPanelStore.getState();
    expect(state.open).toBe(true);
    expect(state.prefill).toBe('About meeting "X": ');
    expect(state.prefillNonce).toBe(1);
  });

  it('a repeated prefill is a new request, so the same text can be delivered twice', () => {
    useAtlasPanelStore.getState().openPanel('Hello');
    useAtlasPanelStore.getState().openPanel('Hello');
    expect(useAtlasPanelStore.getState().prefillNonce).toBe(2);
  });

  it('only the consuming surface clears its own request', () => {
    useAtlasPanelStore.getState().openPanel('First');
    useAtlasPanelStore.getState().openPanel('Second');
    const second = useAtlasPanelStore.getState().prefillNonce;
    useAtlasPanelStore.getState().clearPrefill(second - 1);
    expect(useAtlasPanelStore.getState().prefill).toBe('Second');
    useAtlasPanelStore.getState().clearPrefill(second);
    expect(useAtlasPanelStore.getState().prefill).toBe('');
    expect(useAtlasPanelStore.getState().open).toBe(true);
  });

  it('closing does not discard the next page-open request', () => {
    useAtlasPanelStore.getState().openPanel('Context');
    useAtlasPanelStore.getState().closePanel();
    expect(useAtlasPanelStore.getState().open).toBe(false);
    expect(useAtlasPanelStore.getState().prefill).toBe('Context');
  });
});
