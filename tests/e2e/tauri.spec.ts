/**
 * Frontend smoke — the Vite app in a plain browser (NO backend; all IPC comes
 * from `mockElectron`).
 *
 * WHY THIS FILE LOOKS DIFFERENT FROM WHAT IT REPLACED: the old version asserted
 * `page.locator('nav').first()` was visible, and there is no `<nav>` element
 * anywhere in the app shell — so the suite was red from the day it was written
 * and its three follow-up tests (generic "New|Create" selectors, `input[name=
 * "title"]`) had never run. A gate that cannot pass is worse than no gate.
 *
 * What this file can honestly prove, and what it cannot:
 *   ✓ every route a PM uses renders its real page (a broken route or a crashed
 *     component shows up here immediately)
 *   ✓ the app survives a bogus route without a white screen
 *   ✗ anything about IPC, SQLite, prompts, tool calls or writes — that is what
 *     the native harnesses are for (`.e2e-tauri/smoke.mjs`, `atlas-e2e.mjs`),
 *     and this suite is explicitly documented as frontend-only.
 */

import { test, expect, type Page } from '@playwright/test';

/** The app is a HashRouter; every visit goes through the hash. */
async function gotoHash(page: Page, hash: string) {
  await page.goto('/');
  await page.evaluate((h) => { window.location.hash = h; }, hash);
}

test.describe('Gunnars Notebook frontend', () => {
  test('starts the application shell', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('body')).toBeVisible();
    // The real landmarks: Header renders a <header>, Layout renders <main>.
    await expect(page.locator('header').first()).toBeVisible();
    await expect(page.locator('main').first()).toBeVisible();
  });

  test('renders each core page a PM opens daily', async ({ page }) => {
    const pages: Array<[string, string]> = [
      ['#/projects', 'Projects'],
      ['#/tasks', 'Tasks'],
      ['#/rfis', 'RFI Log'],
      ['#/risks', 'Risk Register'],
      ['#/notes', 'Notes'],
    ];
    for (const [hash, heading] of pages) {
      await gotoHash(page, hash);
      // No `level` filter: pages use h1 or h2 for their own title, and pinning
      // the level turns a correct page into a test failure for no user-visible
      // reason.
      await expect(
        page.getByRole('heading', { name: heading }).first(),
        `${hash} should render its heading`,
      ).toBeVisible({ timeout: 15_000 });
    }
  });

  test('stays usable on an unknown route', async ({ page }) => {
    await gotoHash(page, '#/this-route-does-not-exist');
    // No white screen: the shell is still there and the body has content.
    await expect(page.locator('header').first()).toBeVisible();
    const text = await page.locator('body').innerText();
    expect(text.trim().length).toBeGreaterThan(0);
  });
});
