/**
 * Navigation intent must cover every nav destination, in both languages.
 *
 * `checkNavigationIntent` hand-listed seven destinations while the app had
 * twenty-two routed, navigable pages. "Open the RFI log", "show the risk
 * register", "opnaðu áhættuskrána" — every register — fell through to the model
 * instead of navigating. A second hand-written route table is exactly the drift
 * `navItems.ts` was extracted to prevent, so the patterns now derive from it.
 */

import { describe, it, expect } from 'vitest';
import { checkNavigationIntent } from '../lib/smartRouter';
import { NAV_ITEMS } from '../components/layout/navItems';

describe('checkNavigationIntent', () => {
  it('reaches every nav destination by its own name', () => {
    const unreachable = NAV_ITEMS.filter(
      (item) => checkNavigationIntent(`go to ${item.name}`)?.path !== item.href
    ).map((i) => `${i.name} (${i.href})`);

    expect(unreachable, `no navigation intent reaches: ${unreachable.join(', ')}`).toEqual([]);
  });

  it.each([
    ['open the RFI log', '/rfis'],
    ['show the risk register', '/risks'],
    ['go to change orders', '/change-orders'],
    ['open procurement', '/procurement'],
    ['show coordination', '/coordination'],
    ['go to submittals', '/submittals'],
    ['open contacts', '/contacts'],
    ['show the dashboard', '/'],
  ])('routes %s → %s', (phrase, path) => {
    expect(checkNavigationIntent(phrase)?.path).toBe(path);
  });

  it.each([
    ['opnaðu áhættuskrána', '/risks'],
    ['sýndu fyrirspurnir', '/rfis'],
    ['farðu í útboð', '/procurement'],
    ['opnaðu samræmingu', '/coordination'],
    ['sýndu verkefni', '/projects'],
  ])('routes the Icelandic phrasing %s → %s', (phrase, path) => {
    expect(checkNavigationIntent(phrase)?.path).toBe(path);
  });

  it('does not hijack a sentence that merely mentions a register', () => {
    // These are work requests, not navigation — they must reach the model.
    expect(checkNavigationIntent('create an RFI about the roof detail')).toBeNull();
    expect(checkNavigationIntent('how many risks are open?')).toBeNull();
    expect(checkNavigationIntent('summarise the change orders for me')).toBeNull();
  });
});
