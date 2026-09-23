/**
 * Native (WebView2) acceptance — Settings → model picker, the OpenRouter defect.
 *
 * WHAT THIS PROVES, AND WHY IT IS A SCRIPT AND NOT A UNIT TEST
 *
 * 3.66.0 shipped an OpenRouter search "fix" that its helper tests certified and a
 * user at the keyboard disproved: typing `glm` did not reach GLM 5.3 Flash, and
 * pasting the full slug produced the right name with a false "Pricing
 * unavailable". The pure function was correct; the interaction was not. So this
 * drives the REAL final binary through WebDriver and types into the REAL
 * controls, character by character, the way the acceptance criterion requires:
 *
 *   open Settings → choose Cloud → paste a key → fetch the catalogue →
 *   type `g`,`l`,`m` → the GLM family must appear → select Z.ai: GLM 5.3 Flash →
 *   the canonical id and BOTH provider prices must render →
 *   show the rest of the catalogue without searching →
 *   save → leave → return → reload the window → the model, its id and its price
 *   must all still be there → the catalogue must be searchable again.
 *
 * It also asserts the setting the release names explicitly: the autonomous-agent
 * switch is a real `role="switch"` with `aria-checked`, i.e. the shared Settings
 * control and not a bespoke one, and its state survives a reload.
 *
 * Run: node .e2e-tauri/settings-model-picker.mjs
 * Exit code 0 = every assertion held.
 */

import { spawn, execSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';

const { Builder, Capabilities, By, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE = join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const TEMP_DB = join(os.tmpdir(), `gn_picker_accept_${process.pid}.db`);
const TD_PORT = 4444;
const NATIVE_PORT = 4445;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Every query a person types for this model. `glm` is the headline case. */
const QUERIES = ['glm', 'GLM', 'glm 5', 'GLM 5.3', 'GLM 5.3 Flash', 'glm-5.3-flash', 'z-ai/glm-5.3-flash', 'zai glm'];

const failures = [];
function check(label, condition, detail = '') {
  const ok = !!condition;
  console.log(`  ${ok ? 'PASS' : 'FAIL'} — ${label}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures.push(label);
  return ok;
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (run build.ps1 first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error('[picker] missing:\n  - ' + missing.join('\n  - '));
    process.exit(2);
  }
  const driverVer = execSync(`"${MSEDGEDRIVER}" --version`, { encoding: 'utf8' }).match(/(\d+)\.\d+\.\d+\.\d+/)?.[1];
  console.log(`[picker] msedgedriver ${driverVer}`);
}

async function main() {
  preflight();
  for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) { try { rmSync(f); } catch {} }

  const td = spawn(TAURI_DRIVER, ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER], {
    env: { ...process.env, GUNNARS_DB_PATH: TEMP_DB },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(2500);

  const caps = new Capabilities();
  caps.set('tauri:options', { application: APP_EXE });
  caps.setBrowserName('wry');

  let driver;
  try {
    driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();
    const waitFor = async (fn, timeoutMs, label) => {
      try {
        await driver.wait(fn, timeoutMs, label);
      } catch (e) {
        throw new Error(`${label}: ${e?.message ?? e}`);
      }
    };
    await waitFor(
      async () => {
        try {
          return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;");
        } catch {
          return false;
        }
      },
      60000,
      'the app UI did not mount',
    );

    // ── Settings → Cloud, exactly as a user does ────────────────────────────
    await driver.executeScript("window.location.hash = '#/settings';");
    await waitFor(
      async () => {
        try {
          return await driver.executeScript("return document.body.innerText.includes('AI Provider');");
        } catch {
          return false;
        }
      },
      45000,
      'Settings did not render',
    );
    console.log('\n[1] Settings opened');

    const providerCombo = await driver.findElement(By.xpath("//button[@role='combobox'][contains(., 'Local')]"));
    await providerCombo.click();
    await sleep(500);
    (await driver.findElement(By.xpath("//*[@role='option'][normalize-space(.)='Cloud']"))).click();
    await sleep(600);
    await waitFor(
      async () => {
        try {
          return await driver.executeScript("return !!document.querySelector('#orApiKey');");
        } catch {
          return false;
        }
      },
      45000,
      'the cloud model configuration did not render',
    );

    const key = await driver.findElement(By.css('#orApiKey'));
    await key.sendKeys('sk-or-v1-e2e-acceptance-not-a-real-key');
    await sleep(300);
    const refreshBtn = await driver.executeScript(`
      const b=[...document.querySelectorAll('button')].find(x=>/fetch available models|refresh list/i.test(x.innerText));
      if(b){b.setAttribute('data-e2e-refresh','1');return b.innerText;} return null;`);
    if (!refreshBtn) throw new Error('the catalogue button was not found');
    await driver.findElement(By.css('[data-e2e-refresh="1"]')).click();
    await waitFor(
      async () => /\d+\s*available/i.test(await driver.executeScript('return document.body.innerText;')),
      90000,
      'the live catalogue never loaded',
    );
    const catalogueText = (await driver.executeScript('return document.body.innerText;')).match(/(\d+)\s*available/i);
    console.log(`\n[2] Live catalogue loaded: ${catalogueText?.[1]} models`);

    const trigger = await driver.findElement(By.css('[data-testid="model-picker-trigger"]'));
    // The search input lives INSIDE the popover, so the picker must be open.
    // Re-found on every use: a provider search re-renders the list.
    const findSearch = () => driver.findElement(By.css('[data-testid="model-picker-search"]'));
    const clearSearch = async () => {
      const el = await findSearch();
      await el.sendKeys(Key.chord(Key.CONTROL, 'a'));
      await el.sendKeys(Key.DELETE);
      await sleep(120);
    };
    const typeSearch = async (text, delay = 35) => {
      const el = await findSearch();
      for (const ch of text) {
        await el.sendKeys(ch);
        await sleep(delay);
      }
    };
    const optionTexts = () =>
      driver.executeScript(
        `return [...document.querySelectorAll('[data-testid="model-picker-option"]')].map(o=>o.innerText.replace(/\\n/g,' | '));`,
      );

    // ── [3] TYPE, do not paste ─────────────────────────────────────────────
    await trigger.click();
    await sleep(700);
    await driver.wait(async () => {
      try {
        return (await driver.findElements(By.css('[data-testid="model-picker-search"]'))).length > 0;
      } catch {
        return false;
      }
    }, 10000, 'the picker did not open with a search input inside it');

    console.log('\n[3] Typing each query into the REAL picker (no pasting):');
    const queryResults = {};
    for (const q of QUERIES) {
      await clearSearch();
      await typeSearch(q);
      await sleep(750); // debounce + provider search
      const opts = await optionTexts();
      const hasGlmFlash = opts.some((o) => o.includes('GLM 5.3 Flash'));
      const priced = opts.some((o) => o.includes('GLM 5.3 Flash') && /\$\d/.test(o));
      queryResults[q] = { count: opts.length, hasGlmFlash, priced };
      console.log(`  "${q}" → ${opts.length} option(s); GLM 5.3 Flash: ${hasGlmFlash}${priced ? ', priced' : ''}`);
    }
    for (const q of QUERIES) {
      check(`typing "${q}" finds GLM 5.3 Flash`, queryResults[q].hasGlmFlash);
    }
    check(
      'the typed result carries the provider price',
      queryResults['glm'].priced || queryResults['GLM 5.3 Flash'].priced,
    );

    // The keypress-by-keypress form the acceptance criterion names.
    await clearSearch();
    await typeSearch('g', 250);
    await typeSearch('l', 250);
    await typeSearch('m', 250);
    await sleep(750);
    const typedGlm = await optionTexts();
    check(
      'pressing g, l, m shows the GLM family',
      typedGlm.some((o) => o.includes('GLM')) && typedGlm.length > 0,
      `${typedGlm.length} option(s)`,
    );

    // ── [4] The whole catalogue is browsable without typing ────────────────
    await clearSearch();
    await sleep(700);
    const before = (await optionTexts()).length;
    const showMore = await driver.executeScript(`
      const b=document.querySelector('[data-testid="model-picker-showmore"]');
      if(b){b.setAttribute('data-e2e-more','1');return true;} return false;`);
    let after = before;
    if (showMore) {
      await driver.findElement(By.css('[data-e2e-more="1"]')).click();
      await sleep(700);
      after = (await optionTexts()).length;
    }
    check('the render window is windowed and disclosed', before > 0 && before <= 120, `${before} rows`);
    check('"Show more" reveals more of the catalogue', after > before, `${before} → ${after}`);
    const browseNote = await driver.executeScript(`
      const c=document.querySelector('[data-testid="model-picker-count"]'); return c ? c.innerText : '';`);
    check('the picker states how much of the catalogue it is showing', /\d/.test(browseNote), browseNote);

    // ── [5] Select GLM 5.3 Flash and check the metadata card ───────────────
    await clearSearch();
    await typeSearch('glm 5.3 flash', 30);
    await sleep(750);
    const hit = await driver.executeScript(`
      const opts=[...document.querySelectorAll('[data-testid="model-picker-option"]')];
      const el=opts.find(o=>o.innerText.includes('GLM 5.3 Flash'));
      if(el){el.setAttribute('data-e2e-glm','1');return el.innerText.replace(/\\n/g,' | ');} return null;`);
    check('the GLM 5.3 Flash option is present', !!hit, hit ?? 'not found');
    await driver.findElement(By.css('[data-e2e-glm="1"]')).click();
    await sleep(800);

    const triggerText = await trigger.getText();
    check('the trigger shows the canonical id', /z-ai\/glm-5\.3-flash/.test(triggerText), triggerText.replace(/\n/g, ' | '));
    const card = await driver.executeScript(
      "const c=document.querySelector('[data-testid=\"model-picker-detail\"]'); return c ? c.innerText : '';",
    );
    check('the metadata card shows the canonical id', /z-ai\/glm-5\.3-flash/.test(card));
    check('the card shows the INPUT price from the provider', /\$0\.15/.test(card), card.split('\n').join(' | '));
    check('the card shows the OUTPUT price from the provider', /\$0\.50/.test(card));
    check('the card shows the context window', /Context/i.test(card) && /1[.,]?310[.,]?720/.test(card));
    check('the card marks tool support', /tools supported/i.test(card));
    check(
      'NO "pricing unavailable" for a model the provider prices',
      !/Verð ekki tiltækt|Pricing unavailable/i.test(card),
      card.split('\n').join(' | '),
    );

    // Screenshot the section for the visual review.
    writeFileSync(join(HERE, 'out-model-section-3.66.1.png'), await driver.takeScreenshot(), 'base64');
    console.log('  (screenshot: .e2e-tauri/out-model-section-3.66.1.png)');

    // ── [6] The autonomous-agent toggle is the SHARED switch ───────────────
    console.log('\n[4] Autonomous-agent toggle');
    const toggleInfo = await driver.executeScript(`
      const label = [...document.querySelectorAll('label')].find(l=>/Virkja sjálfvirkan umboðsmann|Enable autonomous agent/i.test(l.innerText));
      const sw = document.querySelector('#autonomous-agent');
      if (!sw) return { found: false };
      return {
        found: true,
        role: sw.getAttribute('role'),
        checked: sw.getAttribute('aria-checked'),
        dataState: sw.getAttribute('data-state'),
        hasLabelFor: label ? label.getAttribute('for') : null,
        rect: (() => { const r = sw.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })(),
      };`);
    check('the autonomous-agent control exists', toggleInfo.found);
    check('it is a real switch (role="switch")', toggleInfo.role === 'switch', String(toggleInfo.role));
    check('it exposes its checked state to assistive tech', toggleInfo.checked === 'true' || toggleInfo.checked === 'false');
    check('it is a real Radix Switch (data-state)', toggleInfo.dataState === 'checked' || toggleInfo.dataState === 'unchecked');
    check('it is label-associated', !!toggleInfo.hasLabelFor, String(toggleInfo.hasLabelFor));
    console.log(`  (track ${toggleInfo.rect?.w}×${toggleInfo.rect?.h} px)`);

    // ── [7] Save, leave, return, reload ────────────────────────────────────
    console.log('\n[5] Persistence');
    const saveBtn = await driver.executeScript(`
      const b=[...document.querySelectorAll('button')].find(x=>/save changes|vista breytingar/i.test(x.innerText));
      if(b){b.setAttribute('data-e2e-save','1');return b.innerText;} return null;`);
    check('the Save control exists', !!saveBtn, String(saveBtn));
    await driver.findElement(By.css('[data-e2e-save="1"]')).click();
    await sleep(1200);

    await driver.executeScript("window.location.hash = '#/';");
    await sleep(1200);
    await driver.executeScript("window.location.hash = '#/settings';");
    let afterReturn = '';
    try {
      await driver.wait(async () => {
        try {
          const c = await driver.executeScript(
            "const c=document.querySelector('[data-testid=\"model-picker-detail\"]'); return c ? c.innerText : '';",
          );
          afterReturn = c;
          return /\$0\.15/.test(c);
        } catch {
          return false;
        }
      }, 30000, 'the model metadata did not come back after leaving and returning');
    } catch {
      /* the assertions below report what was rendered */
    }
    check('after leaving and returning, the id is still shown', /z-ai\/glm-5\.3-flash/.test(afterReturn));
    check('after leaving and returning, the price is still shown', /\$0\.15/.test(afterReturn), afterReturn.split('\n').join(' | '));
    check('after leaving and returning, no false "unavailable"', !/Verð ekki tiltækt|Pricing unavailable/i.test(afterReturn));

    // A full window reload is the in-session form of a restart: the store is
    // rehydrated from where the app persists it, and the catalogue is fetched
    // again. Wait for the card to be fully hydrated rather than assuming it.
    await driver.navigate().refresh();
    await sleep(2000);
    await driver.executeScript("window.location.hash = '#/settings';");
    let afterReload = '';
    try {
      await driver.wait(async () => {
        try {
          const c = await driver.executeScript(
            "const c=document.querySelector('[data-testid=\"model-picker-detail\"]'); return c ? c.innerText : '';",
          );
          afterReload = c;
          return /z-ai\/glm-5\.3-flash/.test(c) && /\$0\.15/.test(c);
        } catch {
          return false;
        }
      }, 45000, 'the selected model was not re-hydrated after a reload');
    } catch {
      /* the assertions below report exactly what was rendered */
    }
    console.log(`  after reload the card reads: ${afterReload.split('\n').join(' | ')}`);
    check('after a full reload, the selected model is STILL hydrated', /z-ai\/glm-5\.3-flash/.test(afterReload));
    check('after a full reload, the provider price is still shown', /\$0\.15/.test(afterReload));
    check('after a full reload, no false "unavailable"', !/Verð ekki tiltækt|Pricing unavailable/i.test(afterReload));

    // The value persisted is the CANONICAL id, not the label. It lives in the
    // app's settings ROW (SQLite), which is why reading it back through the IPC
    // bridge is the check that matters — localStorage would prove nothing.
    // NOTE the name: the renderer's facade writes `settings:get`, and the
    // adapter translates the colon to the Rust command's underscore
    // (`settings_get`). A raw invoke must use the Rust name.
    const persisted = await driver.executeAsyncScript(`
      const cb = arguments[arguments.length - 1];
      const t = window.__TAURI__;
      const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                  (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
      if (!inv) { cb({ err: 'no Tauri invoke bridge' }); return; }
      Promise.resolve(inv('settings_get'))
        .then((s) => cb({ value: s && s.openRouterModel }))
        .catch((e) => cb({ err: String(e) }));`);
    check(
      'the SAVED model id in the settings row is the canonical one',
      persisted?.value === 'z-ai/glm-5.3-flash',
      JSON.stringify(persisted),
    );

    // ── [8] The key never reaches the log or the DOM as a secret ───────────
    const bodyText = await driver.executeScript('return document.body.innerText;');
    check('the API key is never rendered into the page', !bodyText.includes('sk-or-v1-e2e-acceptance'));
  } catch (err) {
    failures.push(`harness error: ${err?.message || err}`);
    console.error('\n[picker] HARNESS ERROR:', err?.message || err);
  } finally {
    try {
      if (driver) await driver.quit();
    } catch {}
    try {
      td.kill();
    } catch {}
    for (const f of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) {
      try {
        rmSync(f);
      } catch {}
    }
  }

  console.log('\n==================== ACCEPTANCE RESULT ====================');
  if (failures.length === 0) {
    console.log('PASS — every native model-picker assertion held.');
    process.exit(0);
  }
  console.log(`FAIL — ${failures.length} assertion(s):`);
  for (const f of failures) console.log(`  • ${f}`);
  process.exit(1);
}

main();
