/**
 * Phase 3B — the isolated-instance indicator is visible exactly when the app is
 * running against an alternate data root, and never otherwise.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { IsolatedInstanceBanner } from '../components/layout/IsolatedInstanceBanner';

const dataRootStatus = vi.fn();

vi.mock('../lib/ipc', () => ({
  ipc: { system: { dataRootStatus: () => dataRootStatus() } },
}));

let container: HTMLDivElement;
let root: Root;

const flush = async () => {
  await act(async () => { await Promise.resolve(); });
};

beforeEach(() => {
  dataRootStatus.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
});

const render = async () => {
  await act(async () => {
    root.render(createElement(IsolatedInstanceBanner));
  });
  await flush();
};

describe('IsolatedInstanceBanner', () => {
  it('shows the indicator when isolated', async () => {
    dataRootStatus.mockResolvedValueOnce({ root: '/tmp/gn', isolated: true, label: 'ISOLATED — GUNNARS_DATA_DIR' });
    await render();
    expect(document.querySelector('[data-isolated-instance]')).not.toBeNull();
    expect(document.body.textContent).toContain('ISOLATED INSTANCE — TEST DATA');
    expect(document.title).toContain('[ISOLATED]');
  });

  it('renders nothing in production', async () => {
    dataRootStatus.mockResolvedValueOnce({ root: 'C:/Users/x/AppData/Roaming/com.gunnar.notebook', isolated: false, label: '' });
    await render();
    expect(document.querySelector('[data-isolated-instance]')).toBeNull();
  });
});
