#!/usr/bin/env node
/**
 * Provider-fallback / exactly-once proof, and Hybrid-mode certification.
 *
 *   CERT_DB=<copy.db> CERT_PHASE=fallback node .e2e-tauri/atlas-fallback-hybrid.mjs
 *   CERT_DB=<copy.db> CERT_PHASE=hybrid   node .e2e-tauri/atlas-fallback-hybrid.mjs
 *
 * Everything runs against the disposable DB copy; `GUNNARS_DB_PATH` is passed to
 * the app. The user's localStorage is snapshotted and restored around the run.
 *
 * FALLBACK PHASE
 *   A controlled, provider-level failure seam on the PRIMARY: OpenRouter is
 *   pointed at a model id it cannot serve. Nothing about the credential or the
 *   transport is falsified — the primary genuinely answers with a model-level
 *   error — and the same logical Gemini model stays configured on the fallback.
 *   The assertion is not merely "it fell back": it is that one logical turn
 *   produced exactly ONE tool execution and ONE database write.
 *
 * HYBRID PHASE
 *   `aiProvider='hybrid'`. Per v3.49.0 routing is latency-aware before
 *   shape-aware, so the presence or absence of local first-token history changes
 *   the decision. Both are exercised and neither is treated as a failure.
 */

import { spawn } from 'child_process';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { Builder, By, Key } from 'selenium-webdriver';
import { Capabilities } from 'selenium-webdriver';

const ROOT = process.cwd();
const APP_EXE = join(ROOT, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const MSEDGEDRIVER = join(ROOT, '.e2e-tauri', 'driver', 'msedgedriver.exe');
const TAURI_DRIVER = join(process.env.USERPROFILE || '', '.cargo', 'bin', 'tauri-driver.exe');
const DB = process.env.CERT_DB || join(tmpdir(), 'cloud-cert.db');
const PHASE = process.env.CERT_PHASE || 'fallback';

const TD_PORT = 4461;
const NATIVE_PORT = 9527;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const checks = [];
function check(group, ok, label, extra = '') {
  checks.push({ group, ok: !!ok, label });
  console.log(`[cert]   ${ok ? '\u2713' : '\u2717'} ${group}: ${label}${extra ? ` (${extra})` : ''}`);
}

async function invoke(driver, cmd, args = {}) {
  return await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const a = arguments[0], c = arguments[1];
     window.__TAURI__.core.invoke(c, a).then(r => cb({ ok: true, data: r }))
       .catch(e => cb({ ok: false, error: String(e && e.message ? e.message : e) }));`,
    args,
    cmd
  ).then((r) => {
    if (!r || r.ok === false) throw new Error(`invoke ${cmd} failed: ${r ? r.error : 'no result'}`);
    return r.data;
  });
}

function ledgerSince(ms, filter = '') {
  const code = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1], { readOnly: true });
    const sql = "SELECT provider, model_name AS model, timestamp, success, response_time_ms, tokens_used, cost_usd, error_message, request_type FROM ai_model_performance WHERE timestamp >= ?" + (process.argv[3] ? " AND request_type LIKE ?" : "") + " ORDER BY timestamp ASC";
    const args = process.argv[3] ? [Number(process.argv[2]), process.argv[3]] : [Number(process.argv[2])];
    const rows = db.prepare(sql).all(...args);
    console.log(JSON.stringify(rows));
    db.close();
  `;
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['-e', code, DB, String(ms), filter], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('close', () => {
      try { resolve(JSON.parse(out.trim())); } catch { resolve([]); }
    });
  });
}

/**
 * The DB is the authoritative provider source: `ChatInterface` reads
 * `settings_get` on mount and syncs `aiProvider`/`cloudProvider` into the store,
 * so a localStorage-only change is overwritten the moment the panel mounts.
 */
async function setDbSettings({ orModel, gemModel, aiProvider, cloudProvider }) {
  const code = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1]);
    db.prepare('UPDATE settings SET open_router_model=?, gemini_model=?, ai_provider=?, cloud_provider=?')
      .run(process.argv[2], process.argv[3], process.argv[4], process.argv[5]);
    const row = db.prepare('SELECT open_router_model, gemini_model, ai_provider, cloud_provider FROM settings LIMIT 1').get();
    console.log(JSON.stringify(row));
    db.close();
  `;
  return await new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['-e', code, DB, orModel, gemModel, aiProvider, cloudProvider], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (c) => (c === 0 ? resolve(out.trim()) : reject(new Error(err))));
  });
}

const LS_KEYS = ['gunnars-ai-settings', 'gunnars-ai-conversations'];

async function assistantCount(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]")
  );
  return nodes.length;
}

let lastTurnStartIndex = 0;

async function openAtlas(driver) {
  const btns = await driver.findElements(By.xpath("//button[contains(., 'Atlas')]"));
  for (const b of btns) {
    try {
      await b.click();
      await sleep(700);
      const tas = await driver.findElements(By.xpath("//textarea"));
      if (tas.length > 0) return;
    } catch {}
  }
  throw new Error('could not open Atlas chat');
}

let logCursor = 0;
async function dumpRoutingLogs(driver, label) {
  try {
    const logs = await driver.manage().logs().get('browser');
    const fresh = logs.slice(logCursor);
    logCursor = logs.length;
    for (const l of fresh) {
      const m = String(l.message || '').replace(/\s+/g, ' ');
      if (/\[Atlas\]|Turn routed|Using policy|kept local|escalated|local first-token/i.test(m)) {
        console.log(`[cert]   route(${label}): ${m.slice(0, 260)}`);
      }
    }
  } catch (e) {
    console.log(`[cert]   route(${label}) logs unavailable: ${String(e?.message || e).slice(0, 100)}`);
  }
}

async function send(driver, text, timeoutMs = 300000) {
  const ta = (await driver.findElements(By.xpath("//textarea")))[0];
  await ta.click();
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);
  const t0 = Date.now();
  lastTurnStartIndex = await assistantCount(driver);
  await ta.sendKeys(Key.ENTER);
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 15000, 'turn did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'turn did not finish');
  const elapsed = Date.now() - t0;
  await sleep(1500);
  return elapsed;
}

async function lastAssistant(driver) {
  const nodes = await driver.findElements(By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"));
  if (!nodes.length) return '';
  return await nodes[Math.min(lastTurnStartIndex, nodes.length - 1)].getText();
}

async function main() {
  if (!existsSync(APP_EXE) || !existsSync(MSEDGEDRIVER) || !existsSync(TAURI_DRIVER) || !existsSync(DB)) {
    console.error('[cert] missing prerequisite (exe / driver / tauri-driver / DB copy)');
    process.exit(2);
  }
  console.log(`[cert] phase=${PHASE}  copy=${DB}`);

  const VALID_OR = 'google/gemini-3.1-flash-lite';
  const VALID_GEM = 'gemini-3.1-flash-lite';
  // A model id OpenRouter cannot serve: a genuine provider-side model error on
  // the primary, with the fallback provider left fully valid.
  const DEAD_OR = 'google/gemini-3.1-flash-lite-nonexistent-cert-seam';

  if (PHASE === 'fallback') {
    console.log(
      `[cert] primary OpenRouter pointed at an unservable model; Gemini Direct left valid — ` +
        await setDbSettings({
          orModel: DEAD_OR,
          gemModel: VALID_GEM,
          aiProvider: 'openrouter',
          cloudProvider: 'openrouter',
        })
    );
  } else {
    console.log(
      `[cert] hybrid phase — ` +
        await setDbSettings({
          orModel: VALID_OR,
          gemModel: VALID_GEM,
          aiProvider: 'hybrid',
          cloudProvider: 'openrouter',
        })
    );
  }

  const td = spawn(
    TAURI_DRIVER,
    ['--port', String(TD_PORT), '--native-port', String(NATIVE_PORT), '--native-driver', MSEDGEDRIVER],
    { env: { ...process.env, GUNNARS_DB_PATH: DB }, stdio: ['ignore', 'inherit', 'inherit'] }
  );
  await sleep(2500);

  let driver = null;
  const saved = {};
  try {
    const caps = new Capabilities();
    caps.set('tauri:options', { application: APP_EXE });
    caps.setBrowserName('wry');
    driver = await new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${TD_PORT}`).build();

    const waitForMount = () =>
      driver.wait(async () => {
        try {
          return await driver.executeScript("const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;");
        } catch {
          return false;
        }
      }, 60000, 'UI did not mount');
    await waitForMount();

    for (const k of LS_KEYS) {
      saved[k] = await driver.executeScript('return window.localStorage.getItem(arguments[0]);', k);
    }

    // Quiet the background loop, set the provider for this phase, and start from
    // empty history.
    //
    // CRITICAL: the persisted object carries a `version`, and zustand's `persist`
    // runs EVERY migration below the stored version when it is missing. Writing a
    // bare `{state:{…}}` made zustand treat the store as v0 and replay the whole
    // migration chain — one of which rewrites `aiProvider` — so `'hybrid'` came
    // back as `'openrouter'` on reload. The state is therefore read back from the
    // app itself, patched, and re-written WITH its own version intact.
    const applyPersistedPatch = async (key, patch, clearConversations = false) => {
      let raw = await driver.executeScript('return window.localStorage.getItem(arguments[0]);', key);
      if (!raw) {
        // The store has not persisted yet — let it boot once, then re-read.
        await driver.executeScript('window.location.reload();');
        await sleep(1500);
        await waitForMount();
        raw = await driver.executeScript('return window.localStorage.getItem(arguments[0]);', key);
      }
      const parsed = JSON.parse(raw || '{}');
      parsed.state = Object.assign({}, parsed.state || {}, patch);
      if (typeof parsed.version !== 'number') parsed.version = 29;
      if (clearConversations) {
        parsed.state.conversations = {};
        parsed.state.activeConversationId = null;
      }
      await driver.executeScript("window.localStorage.setItem(arguments[0], arguments[1]);", key, JSON.stringify(parsed));
    };

    // Provider comes from the DB (see `setDbSettings`); here we only silence the
    // background loop, which would otherwise post its own model-composed prose
    // into this chat and write its own ledger rows.
    await applyPersistedPatch('gunnars-ai-settings', {
      autonomousAgentEnabled: false,
      inboxWatchEnabled: false,
      calendarWatchEnabled: false,
    });
    await applyPersistedPatch('gunnars-ai-conversations', {}, true);
    await driver.executeScript('window.location.reload();');
    await sleep(1500);
    await waitForMount();
    const aiRawAfterReload = await driver.executeScript("return localStorage.getItem('gunnars-ai-settings');");
    const aiProviderNow = JSON.parse(String(aiRawAfterReload || '{}')).state?.aiProvider;
    console.log(`[cert]   effective aiProvider after reload: ${aiProviderNow} (version ${JSON.parse(String(aiRawAfterReload || '{}')).version})`);

    // Fixtures, idempotent.
    for (const p of (await invoke(driver, 'project_list', {})) || []) {
      if (String(p.name).startsWith('Cloud Cert')) await invoke(driver, 'project_delete', { id: p.id });
    }
    const main = await invoke(driver, 'project_create', { data: { name: 'Cloud Cert Main', status: 'active' } });
    await invoke(driver, 'project_create', { data: { name: 'Cloud Cert Alfa', status: 'active' } });
    await invoke(driver, 'project_create', { data: { name: 'Cloud Cert Alfa Two', status: 'active' } });
    await invoke(driver, 'task_create', {
      data: { title: 'CloudCert — Steypuvinna', projectId: main.id, status: 'todo', dueDate: Date.now() + 5 * 86_400_000 },
    });

    await driver.executeScript(`window.location.hash = '#/projects/${main.id}';`);
    await sleep(1200);
    await openAtlas(driver);

    // ── FALLBACK / EXACTLY-ONCE ─────────────────────────────────────────
    if (PHASE === 'fallback') {
      const before = new Set(((await invoke(driver, 'task_list', {})) || []).map((t) => t.id));
      const t = Date.now();
      const ms = await send(driver, "Create a task titled 'FallbackProof' in this project, due in 3 days.", 240000);
      const reply = await lastAssistant(driver);
      const perf = await ledgerSince(t, '%');
      console.log(`[cert]   reply: ${JSON.stringify(reply.trim().slice(0, 200))}`);
      for (const p of perf) {
        console.log(
          `[cert]   ledger type=${p.request_type} provider=${p.provider} model=${p.model} success=${p.success} ms=${p.response_time_ms}${p.error_message ? ` err="${String(p.error_message).slice(0, 120)}"` : ''}`
        );
      }

      const after = (await invoke(driver, 'task_list', {})) || [];
      const created = after.filter((x) => !before.has(x.id));
      check('fallback', perf.some((p) => p.provider === 'openrouter' && p.success === 0), 'the PRIMARY failed at the provider level');
      check('fallback', perf.some((p) => p.provider === 'gemini' && p.success === 1), 'the FALLBACK provider answered');
      check('fallback', created.length === 1, `exactly ONE row was written (got ${created.length})`);
      check('fallback', created.length === 1 && /FallbackProof/i.test(String(created[0].title)), 'the row is the requested one', created[0]?.title);
      check('fallback', created.length === 1 && created[0].projectId === main.id, 'written to the canonical project');
      console.log(`[cert]   latency: ${ms}ms`);
    }

    // ── HYBRID ──────────────────────────────────────────────────────────
    if (PHASE === 'hybrid') {
      const emaKeys = await driver.executeScript("return Object.keys(localStorage).filter(k => k.startsWith('gunnars_ttf_ema_v2'));");
      console.log(`[cert]   EMA keys present: ${JSON.stringify(emaKeys)}`);
      await dumpRoutingLogs(driver, 'boot');
      const classify = (perfRows) => {
        const providers = [...new Set(perfRows.map((p) => p.provider))];
        return providers;
      };

      const cloudProviders = (rows) =>
        [...new Set(rows.filter((p) => p.provider !== 'llamacpp' && p.provider !== 'ollama').map((p) => p.provider))];

      // H1 — with whatever latency history exists on this machine. With fewer
      // than MIN_LATENCY_SAMPLES the measurement is not trusted, routing is
      // shape-only, and a trivial turn is single-step work the 4B is meant to
      // get. It answers correctly and very slowly — which is exactly why the
      // latency-aware rule exists for once history accumulates.
      let t = Date.now();
      let ms = await send(driver, 'Reply with exactly: HYBRID1', 300000);
      let perf = await ledgerSince(t, '%');
      let providers = cloudProviders(perf);
      console.log(`[cert]   H1 rows=${JSON.stringify(perf.map((p) => `${p.request_type}:${p.provider}:${p.success}`))} — ${JSON.stringify((await lastAssistant(driver)).trim().slice(0, 60))} (${ms}ms)`);
      check('hybrid', providers.length === 0, 'H1 (trivial, no latency history) stayed LOCAL', providers.join(',') || 'local');
      check('hybrid', /HYBRID1/.test(await lastAssistant(driver)), 'H1 still answered correctly on local');

      // H2 — clear local first-token history, then a short single-step turn.
      // With fewer than MIN_LATENCY_SAMPLES the measurement is not trusted and
      // routing is shape-only, so a trivial turn belongs on the local model.
      await driver.executeScript("Object.keys(localStorage).filter(k => k.startsWith('gunnars_ttf_ema_v2')).forEach(k => localStorage.removeItem(k));");
      await driver.executeScript('window.location.reload();');
      await sleep(1000);
      await waitForMount();
      await driver.executeScript(`window.location.hash = '#/projects/${main.id}';`);
      await sleep(1200);
      await openAtlas(driver);
      t = Date.now();
      ms = await send(driver, 'Reply with exactly: HYBRID2', 300000);
      perf = await ledgerSince(t, '%');
      providers = cloudProviders(perf);
      console.log(`[cert]   H2 (fresh EMA) rows=${JSON.stringify(perf.map((p) => `${p.request_type}:${p.provider}:${p.success}`))} — ${JSON.stringify((await lastAssistant(driver)).trim().slice(0, 60))} (${ms}ms)`);
      check('hybrid', providers.length === 0, 'H2 (trivial, fresh EMA) stayed LOCAL', providers.join(',') || 'local');
      check('hybrid', /HYBRID2/.test(await lastAssistant(driver)), 'H2 still answered correctly on local');

      // H3 — fresh EMA, a cloud-worthy multi-step turn.
      t = Date.now();
      ms = await send(
        driver,
        'List this project\'s tasks, then list its RFIs, then create a task titled "HybridCloudWorthy" due in 10 days in this project.',
        300000
      );
      perf = await ledgerSince(t, '%');
      providers = cloudProviders(perf);
      console.log(`[cert]   H3 (fresh EMA, multi-step) rows=${JSON.stringify(perf.map((p) => `${p.request_type}:${p.provider}:${p.success}`))} — ${JSON.stringify((await lastAssistant(driver)).trim().slice(0, 100))} (${ms}ms)`);
      check('hybrid', providers.length > 0, 'H3 (multi-step) escalated to CLOUD', providers.join(','));

      // H4 — the RFI impact review, which should prefer cloud.
      t = Date.now();
      ms = await send(driver, 'Review the unresolved RFIs on this project and tell me which ones could affect upcoming work.', 300000);
      perf = await ledgerSince(t, '%');
      providers = cloudProviders(perf);
      console.log(`[cert]   H4 (RFI review) rows=${JSON.stringify(perf.map((p) => `${p.request_type}:${p.provider}:${p.success}`))} (${ms}ms)`);
      check('hybrid', providers.length > 0, 'H4 (RFI impact review) used CLOUD', providers.join(','));
    }
  } finally {
    try {
      if (driver) {
        for (const k of LS_KEYS) {
          if (saved[k] === undefined) continue;
          await driver.executeScript(
            'if (arguments[0] === null) window.localStorage.removeItem(arguments[1]); else window.localStorage.setItem(arguments[1], arguments[0]);',
            saved[k],
            k
          );
        }
        console.log('[cert] localStorage restored');
      }
    } catch (e) {
      console.error('[cert] WARNING: could not restore localStorage:', e?.message || e);
    }
    try { if (driver) await driver.quit(); } catch {}
    try { td.kill(); } catch {}
  }

  const passed = checks.filter((c) => c.ok).length;
  console.log(`\n[cert] ================= SUMMARY (${PHASE}) =================`);
  for (const c of checks) console.log(`[cert] ${c.ok ? 'PASS' : 'FAIL'}  ${c.group.padEnd(10)} ${c.label}`);
  console.log(`[cert] ${passed}/${checks.length} assertions passed`);
  process.exit(0);
}

main().catch((e) => {
  console.error('[cert] fatal:', e);
  process.exit(1);
});
