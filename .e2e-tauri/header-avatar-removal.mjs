/**
 * Legacy GUNNAR header avatar removal — native acceptance.
 *
 * Drives the REAL changed-source Windows binary against an ISOLATED, guarded
 * data root and asserts, in the live DOM:
 *
 *   1. No user-avatar element remains anywhere in the header (no `role="img"`
 *      avatar, no bare "Gunnar" text node).
 *   2. The Atlas button is still present, visible, enabled and last in the
 *      right-hand action cluster (no empty avatar slot, no trailing gap).
 *   3. The right inset equals the header's own padding — no blank placeholder.
 *   4. Clicking Atlas still slides the assistant panel on and off screen.
 *      (The header's `aria-controls="ai-assistant-panel"` points at an id the
 *      panel does not carry — a PRE-EXISTING mismatch, unchanged here and
 *      recorded as a limitation; the assertion uses the real
 *      `role="complementary"` sidebar.)
 *   5. The approved ONE ATLAS header mark is untouched.
 *   6. No horizontal overflow at 1024 (supported minimum) or 1440 px.
 *   7. Screenshots of the header in light (1024 / 1440) and dark (1440).
 *
 * Run: node .e2e-tauri/header-avatar-removal.mjs
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, stopTauriSession } from './lib/tauri-session.mjs';
import { waitFor } from './lib/process-lifecycle.mjs';

const { By } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[header-avatar]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = join(os.tmpdir(), `gn_header_avatar_${process.pid}_${Date.now()}`);
const DB = join(ROOT, 'database', 'gunnars.db');
const EVIDENCE = join(REPO, 'docs', 'acceptance-evidence', '2026-11-05-header-avatar-removal');

const checks = [];

function check(name, ok, detail) {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '') });
  console.log(`${TAG}   ${ok ? 'PASS' : 'FAIL'} ${name} - ${detail}`);
}

function launchEnv() {
  return {
    GUNNARS_DATA_DIR: ROOT,
    GUNNARS_DB_PATH: DB,
    WEBVIEW2_USER_DATA_FOLDER: join(ROOT, 'webview2'),
  };
}

async function headerSnapshot(driver) {
  return driver.executeScript(`
    const header = document.querySelector('header');
    if (!header) return { error: 'no header element' };
    const oldAvatar = header.querySelector('[role="img"][aria-label*="avatar" i], [role="img"][aria-label*="notanda" i]');
    const bareGunnar = [...header.querySelectorAll('*')].filter(
      (el) => el.children.length === 0 && /^gun+n?ar$/i.test((el.textContent || '').trim())
    );
    const atlas = header.querySelector('[aria-controls="ai-assistant-panel"]');
    const right = atlas ? atlas.parentElement : null;
    const atlasRect = atlas ? atlas.getBoundingClientRect() : null;
    const headerRect = header.getBoundingClientRect();
    const style = getComputedStyle(header);
    return {
      oldAvatar: !!oldAvatar,
      oldAvatarDetail: oldAvatar ? (oldAvatar.getAttribute('aria-label') || '').slice(0, 60) : null,
      bareGunnarCount: bareGunnar.length,
      atlasExists: !!atlas,
      atlasVisible: atlas ? !!(atlas.offsetWidth && atlas.offsetHeight) : false,
      atlasDisabled: atlas ? !!atlas.disabled : null,
      atlasText: atlas ? atlas.innerText.trim() : null,
      atlasIsLast: right ? right.lastElementChild === atlas : false,
      rightChildCount: right ? right.children.length : 0,
      gapAfterAtlas: atlasRect ? Math.round(window.innerWidth - atlasRect.right) : null,
      headerPadRight: style.paddingRight,
      headerPadTop: style.paddingTop,
      headerHeight: Math.round(headerRect.height),
      docOverflow: document.documentElement.scrollWidth > window.innerWidth,
      viewportWidth: window.innerWidth,
      brandMark: (() => {
        const img = header.querySelector('img');
        return img ? { alt: img.getAttribute('alt'), visible: !!(img.offsetWidth && img.offsetHeight) } : null;
      })(),
    };
  `);
}

async function shoot(driver, name) {
  const header = await driver.findElement(By.css('header'));
  const png = await header.takeScreenshot();
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, `${name}.png`), Buffer.from(png, 'base64'));
  console.log(`${TAG}   saved ${name}.png`);
}

async function main() {
  if (!existsSync(APP_EXE)) throw new Error(`app executable not found: ${APP_EXE}`);
  mkdirSync(join(ROOT, 'database'), { recursive: true });

  const session = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: launchEnv(),
    label: 'header-avatar',
    mountTimeoutMs: 90000,
  });
  const driver = session.driver;

  try {
    // ── 1440 px (normal desktop) ─────────────────────────────────────────
    await driver.manage().window().setRect({ width: 1440, height: 900 });
    await driver.navigate().refresh().catch(() => {});
    await waitFor(
      async () =>
        driver.executeScript(
          "const h=document.querySelector('header'); return !!h && h.getBoundingClientRect().height > 0;",
        ),
      { timeoutMs: 60000, pollMs: 400 },
    );
    await new Promise((r) => setTimeout(r, 600));
    // The isolated profile's default theme follows the machine (dark here), so
    // force the PRESENTATION being captured rather than trusting the default.
    await driver.executeScript(
      "document.documentElement.classList.remove('light','dark'); document.documentElement.classList.add('light');",
    );
    await new Promise((r) => setTimeout(r, 300));

    const wide = await headerSnapshot(driver);
    check('header-present', !wide.error, wide.error || 'header element found');
    check('avatar-removed', !wide.oldAvatar, wide.oldAvatarDetail || 'no avatar element in the header');
    check('no-gunnar-text', wide.bareGunnarCount === 0, `bare "Gunnar" text nodes: ${wide.bareGunnarCount}`);
    check('atlas-present', wide.atlasExists && wide.atlasVisible && wide.atlasDisabled === false,
      `exists=${wide.atlasExists} visible=${wide.atlasVisible} disabled=${wide.atlasDisabled}`);
    check('atlas-label', /atlas/i.test(wide.atlasText || ''), `button text: ${JSON.stringify(wide.atlasText)}`);
    check('atlas-is-last', wide.atlasIsLast, `right cluster children=${wide.rightChildCount}, atlas is last=${wide.atlasIsLast}`);
    check('no-empty-slot', Math.abs(Number(wide.gapAfterAtlas) - 24) <= 2,
      `right inset ${wide.gapAfterAtlas}px vs header padding-right ${wide.headerPadRight}`);
    check('no-overflow-1440', wide.docOverflow === false, `viewport=${wide.viewportWidth} overflow=${wide.docOverflow}`);
    check('brand-mark-intact', !!wide.brandMark && wide.brandMark.visible && !!wide.brandMark.alt,
      JSON.stringify(wide.brandMark));
    await shoot(driver, 'header-light-1440');

    // ── 1024 px (supported minimum) ──────────────────────────────────────
    await driver.manage().window().setRect({ width: 1024, height: 768 });
    await new Promise((r) => setTimeout(r, 500));
    const narrow = await headerSnapshot(driver);
    check('no-overflow-1024', narrow.docOverflow === false, `viewport=${narrow.viewportWidth} overflow=${narrow.docOverflow}`);
    check('no-empty-slot-1024', Math.abs(Number(narrow.gapAfterAtlas) - 24) <= 2,
      `right inset ${narrow.gapAfterAtlas}px`);
    check('atlas-visible-1024', narrow.atlasExists && narrow.atlasVisible && narrow.atlasDisabled === false,
      `exists=${narrow.atlasExists} visible=${narrow.atlasVisible}`);
    check('avatar-removed-1024', !narrow.oldAvatar && narrow.bareGunnarCount === 0,
      `avatar=${narrow.oldAvatar} gunnarText=${narrow.bareGunnarCount}`);
    await shoot(driver, 'header-light-1024');

    // ── Atlas button still works ─────────────────────────────────────────
    const atlas = await driver.findElement(By.css('[aria-controls="ai-assistant-panel"]'));
    const panelOnScreen = `(() => {
      const p = [...document.querySelectorAll('[role="complementary"]')].find(
        (el) => /atlas/i.test(el.getAttribute('aria-label') || '')
      );
      if (!p) return false;
      return window.innerWidth - p.getBoundingClientRect().left > 50;
    })()`;
    const panelOffScreen = `(() => {
      const p = [...document.querySelectorAll('[role="complementary"]')].find(
        (el) => /atlas/i.test(el.getAttribute('aria-label') || '')
      );
      if (!p) return false;
      return p.getBoundingClientRect().left >= window.innerWidth - 1;
    })()`;
    await atlas.click();
    // The sidebar slides (transition-transform, 300 ms), so wait for the
    // geometry to settle — not merely for aria-expanded to flip.
    await waitFor(async () => driver.executeScript(panelOnScreen), { timeoutMs: 20000, pollMs: 300 });
    const opened = await driver.executeScript(`
      const b = document.querySelector('[aria-controls=ai-assistant-panel]');
      const p = [...document.querySelectorAll('[role="complementary"]')].find(
        (el) => /atlas/i.test(el.getAttribute('aria-label') || '')
      );
      const r = p ? p.getBoundingClientRect() : null;
      return {
        expanded: b ? b.getAttribute('aria-expanded') : null,
        panelFound: !!p,
        onScreen: r ? r.left < window.innerWidth - 50 : false,
        left: r ? Math.round(r.left) : null,
      };
    `);
    check('atlas-opens-panel', opened.expanded === 'true' && opened.panelFound && opened.onScreen, JSON.stringify(opened));

    await atlas.click();
    await waitFor(async () => driver.executeScript(panelOffScreen), { timeoutMs: 20000, pollMs: 300 });
    const closed = await driver.executeScript(`
      const b = document.querySelector('[aria-controls=ai-assistant-panel]');
      const p = [...document.querySelectorAll('[role="complementary"]')].find(
        (el) => /atlas/i.test(el.getAttribute('aria-label') || '')
      );
      const r = p ? p.getBoundingClientRect() : null;
      return {
        expanded: b ? b.getAttribute('aria-expanded') : null,
        offScreen: r ? r.left >= window.innerWidth - 1 : false,
      };
    `);
    check('atlas-closes-panel', closed.expanded === 'false' && closed.offScreen, JSON.stringify(closed));

    // ── Dark presentation (same CSS variables the app uses) ──────────────
    await driver.manage().window().setRect({ width: 1440, height: 900 });
    await driver.executeScript(
      "document.documentElement.classList.remove('light','dark'); document.documentElement.classList.add('dark');",
    );
    await new Promise((r) => setTimeout(r, 500));
    const dark = await headerSnapshot(driver);
    check('dark-no-avatar', !dark.oldAvatar && dark.bareGunnarCount === 0, `avatar=${dark.oldAvatar}`);
    check('dark-atlas-visible', dark.atlasExists && dark.atlasVisible, `visible=${dark.atlasVisible}`);
    await shoot(driver, 'header-dark-1440');
  } finally {
    await stopTauriSession(session).catch(() => {});
  }

  mkdirSync(EVIDENCE, { recursive: true });
  const failures = checks.filter((c) => !c.ok);
  const report = {
    kind: 'header-avatar-removal',
    startedAt: new Date().toISOString(),
    appExe: APP_EXE,
    dataRoot: ROOT,
    checks,
    assertionCount: checks.length,
    failures,
    verdict: failures.length === 0 ? 'PASS' : 'FAIL',
  };
  writeFileSync(join(EVIDENCE, 'native-header-avatar-report.json'), JSON.stringify(report, null, 2));

  console.log(`\n${TAG} ${checks.length} assertions, ${failures.length} failure(s) - ${report.verdict}`);
  if (failures.length) {
    for (const f of failures) console.log(`${TAG}   FAILED ${f.name}: ${f.detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`${TAG} harness error: ${error?.stack ?? error}`);
  try {
    mkdirSync(EVIDENCE, { recursive: true });
    writeFileSync(
      join(EVIDENCE, 'native-header-avatar-report.json'),
      JSON.stringify({ fatal: String(error?.stack ?? error), checks }, null, 2),
    );
  } catch {}
  process.exit(2);
});
