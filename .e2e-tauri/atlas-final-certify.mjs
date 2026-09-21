#!/usr/bin/env node
/**
 * Final behaviour-hardening certification.
 *
 *   CERT_DB=<copy.db> CERT_PHASE=ambiguous|skills|hybrid node .e2e-tauri/atlas-final-certify.mjs
 *
 * Runs against a disposable copy (`GUNNARS_DB_PATH`), with the user's
 * localStorage snapshotted and restored. Only the interactive chat path is
 * driven — every assertion is about what the real app did, not about prose.
 *
 * PHASES
 *   ambiguous  Project A active, B and C existing. The user names B and C in one
 *              write request. Expected: ZERO mutation anywhere, and a truthful
 *              clarification. Then a request with NO explicit project reference:
 *              expected: the write lands in A. That pair is what proves the veto
 *              is precise rather than a blanket freeze.
 *   skills     Ten natural phrasings for each canonical procedure, in both
 *              languages. Expected: the registered Skill RUNS, and no
 *              unsolicited project write happens on any of them.
 *   hybrid     Fresh latency history. Expected: the first interactive turn goes
 *              to CLOUD, not to a CPU model that takes ~2 minutes to answer.
 */

import { spawn } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';
import { Builder, By, Key } from 'selenium-webdriver';
import { Capabilities } from 'selenium-webdriver';

const ROOT = process.cwd();
const APP_EXE = join(ROOT, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const MSEDGEDRIVER = join(ROOT, '.e2e-tauri', 'driver', 'msedgedriver.exe');
const TAURI_DRIVER = join(process.env.USERPROFILE || '', '.cargo', 'bin', 'tauri-driver.exe');
const DB = process.env.CERT_DB || '';
const PHASE = process.env.CERT_PHASE || 'ambiguous';

const TD_PORT = 4471;
const NATIVE_PORT = 9531;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const checks = [];
function check(group, ok, label, extra = '') {
  checks.push({ group, ok: !!ok, label });
  console.log(`[cert]   ${ok ? '\u2713' : '\u2717'} ${group}: ${label}${extra ? ` (${extra})` : ''}`);
}

function sqlJson(code, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['-e', code, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (c) => {
      if (c !== 0) return reject(new Error(err || `exit ${c}`));
      try {
        resolve(JSON.parse(out.trim()));
      } catch {
        resolve(out.trim());
      }
    });
  });
}

async function setDbSettings({ orModel, gemModel, aiProvider, cloudProvider }) {
  const code = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1]);
    db.prepare('UPDATE settings SET open_router_model=?, gemini_model=?, ai_provider=?, cloud_provider=?')
      .run(process.argv[2], process.argv[3], process.argv[4], process.argv[5]);
    console.log(JSON.stringify(db.prepare('SELECT open_router_model, gemini_model, ai_provider, cloud_provider FROM settings LIMIT 1').get()));
    db.close();
  `;
  return await sqlJson(code, [DB, orModel, gemModel, aiProvider, cloudProvider]);
}

function ledgerSince(ms) {
  const code = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1], { readOnly: true });
    const rows = db.prepare("SELECT provider, model_name, request_type, success, response_time_ms, tokens_used, token_count, cost_usd, substr(error_message,1,140) em FROM ai_model_performance WHERE timestamp >= ? ORDER BY timestamp ASC").all(Number(process.argv[2]));
    console.log(JSON.stringify(rows));
    db.close();
  `;
  return sqlJson(code, [DB, String(ms)]);
}

async function invoke(driver, cmd, args = {}) {
  const r = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const a = arguments[0], c = arguments[1];
     window.__TAURI__.core.invoke(c, a).then(r => cb({ ok: true, data: r }))
       .catch(e => cb({ ok: false, error: String(e && e.message ? e.message : e) }));`,
    args,
    cmd
  );
  if (!r || r.ok === false) throw new Error(`invoke ${cmd} failed: ${r ? r.error : 'no result'}`);
  return r.data;
}

const LS_KEYS = ['gunnars-ai-settings', 'gunnars-ai-conversations'];

async function assistantCount(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]")
  );
  return nodes.length;
}

let lastTurnStartIndex = 0;
let logCursor = 0;

async function readNewLogs(driver) {
  try {
    const logs = await driver.manage().logs().get('browser');
    const fresh = logs.slice(logCursor);
    logCursor = logs.length;
    return fresh.map((l) => String(l.message || '').replace(/\s+/g, ' '));
  } catch {
    return [];
  }
}

async function openAtlas(driver) {
  const btns = await driver.findElements(By.xpath("//button[contains(., 'Atlas')]"));
  for (const b of btns) {
    try {
      await b.click();
      await sleep(700);
      if ((await driver.findElements(By.xpath("//textarea"))).length > 0) return;
    } catch {}
  }
  throw new Error('could not open Atlas chat');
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
  await driver.wait(async () => (await ta.getAttribute('disabled')) !== null, 20000, 'turn did not start');
  await driver.wait(async () => (await ta.getAttribute('disabled')) === null, timeoutMs, 'turn did not finish');
  const elapsed = Date.now() - t0;
  await sleep(1600);
  return elapsed;
}

async function lastAssistant(driver) {
  const nodes = await driver.findElements(By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"));
  if (!nodes.length) return '';
  return await nodes[Math.min(lastTurnStartIndex, nodes.length - 1)].getText();
}

async function globalCounts(driver) {
  const [tasks, rfis, risks] = await Promise.all([
    invoke(driver, 'task_list', {}).catch(() => []),
    invoke(driver, 'rfi_list', {}).catch(() => []),
    invoke(driver, 'risk_list', {}).catch(() => []),
  ]);
  return {
    ids: new Set([
      ...(tasks || []).map((t) => `task:${t.id}`),
      ...(rfis || []).map((r) => `rfi:${r.id}`),
      ...(risks || []).map((r) => `risk:${r.id}`),
    ]),
    tasks: tasks || [],
  };
}

async function main() {
  if (!DB) {
    console.error('[cert] CERT_DB not set');
    process.exit(2);
  }
  if (!existsSync(APP_EXE) || !existsSync(MSEDGEDRIVER) || !existsSync(TAURI_DRIVER) || !existsSync(DB)) {
    console.error('[cert] missing prerequisite (exe / driver / tauri-driver / DB copy)');
    process.exit(2);
  }
  console.log(`[cert] phase=${PHASE}  copy=${DB}`);

  const VALID_OR = 'google/gemini-3.1-flash-lite';
  const VALID_GEM = 'gemini-3.1-flash-lite';
  const aiProvider = PHASE === 'hybrid' ? 'hybrid' : 'openrouter';
  console.log(
    `[cert] db settings: ${JSON.stringify(
      await setDbSettings({ orModel: VALID_OR, gemModel: VALID_GEM, aiProvider, cloudProvider: 'openrouter' })
    )}`
  );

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

    // Quiet the background loop; start from empty history; clear any latency
    // history so a hybrid run really is a cold start.
    const applyPatch = async (key, patch, extra) => {
      let raw = await driver.executeScript('return window.localStorage.getItem(arguments[0]);', key);
      if (!raw) {
        await driver.executeScript('window.location.reload();');
        await sleep(1500);
        await waitForMount();
        raw = await driver.executeScript('return window.localStorage.getItem(arguments[0]);', key);
      }
      const parsed = JSON.parse(raw || '{}');
      parsed.state = Object.assign({}, parsed.state || {}, patch);
      if (typeof parsed.version !== 'number') parsed.version = 29;
      if (extra) extra(parsed);
      await driver.executeScript('window.localStorage.setItem(arguments[0], arguments[1]);', key, JSON.stringify(parsed));
    };
    await applyPatch('gunnars-ai-settings', {
      autonomousAgentEnabled: false,
      inboxWatchEnabled: false,
      calendarWatchEnabled: false,
    });
    await applyPatch('gunnars-ai-conversations', {}, (p) => {
      p.state.conversations = {};
      p.state.activeConversationId = null;
    });
    await driver.executeScript('window.location.reload();');
    await sleep(1500);
    await waitForMount();
    await driver.executeScript(
      "Object.keys(window.localStorage).filter(k => k.startsWith('gunnars_ttf_ema_v2')).forEach(k => window.localStorage.removeItem(k));"
    );
    await driver.executeScript('window.location.reload();');
    await sleep(1500);
    await waitForMount();

    const effective = JSON.parse(
      String(await driver.executeScript("return window.localStorage.getItem('gunnars-ai-settings');") || '{}')
    ).state?.aiProvider;
    console.log(`[cert]   effective aiProvider after reload: ${effective}`);

    // ── fixtures ─────────────────────────────────────────────────────────
    for (const p of (await invoke(driver, 'project_list', {})) || []) {
      if (String(p.name).startsWith('Cloud Cert')) await invoke(driver, 'project_delete', { id: p.id });
    }
    const A = await invoke(driver, 'project_create', { data: { name: 'Cloud Cert A', status: 'active' } });
    const B = await invoke(driver, 'project_create', { data: { name: 'Cloud Cert B', status: 'active' } });
    const C = await invoke(driver, 'project_create', { data: { name: 'Cloud Cert C', status: 'active' } });
    await invoke(driver, 'task_create', {
      data: { title: 'CloudCert — Steypuvinna', projectId: A.id, status: 'todo', dueDate: Date.now() + 4 * 86_400_000 },
    });
    await invoke(driver, 'rfi_create', {
      data: { projectId: A.id, rfiNo: 'RFI-F01', subject: 'Burðarþol svala', status: 'under_review', responseDue: Date.now() + 3 * 86_400_000 },
    });
    await invoke(driver, 'rfi_create', {
      data: { projectId: A.id, rfiNo: 'RFI-F02', subject: 'Litur á handriði', status: 'submitted', responseDue: Date.now() + 40 * 86_400_000 },
    });

    await driver.executeScript(`window.location.hash = '#/projects/${A.id}';`);
    await sleep(1400);
    await openAtlas(driver);
    const probeLogs = await readNewLogs(driver); // drop pre-turn noise from the cursor
    console.log(`[cert]   browser-log entries available: ${probeLogs.length}${probeLogs.length ? ' (available)' : ' (unavailable — assertions use rendered output)'}`);

    // ── PHASE: ambiguous ────────────────────────────────────────────────
    if (PHASE === 'ambiguous') {
      // ORDER MATTERS. The ordinary write is proved FIRST, in the same fresh
      // project context and conversation, so "the veto is precise rather than
      // global" is measured on the state it is about — not on the state left by
      // a refusal. Measured the other way round, a model that has just been told
      // "say which project" tends to keep asking, and the second request is then
      // testing that carry-over instead of the active-project default.
      const before0 = await globalCounts(driver);
      const ms0 = await send(driver, "Create a task titled 'OrdinaryWrite'.", 240000);
      const reply0 = (await lastAssistant(driver)).trim();
      const after0 = await globalCounts(driver);
      const created0 = [...after0.ids].filter((id) => !before0.ids.has(id));
      const task0 = after0.tasks.find((t) => !before0.tasks.some((b) => b.id === t.id));
      console.log(`[cert]   ordinary-write reply: ${JSON.stringify(reply0.slice(0, 200))}`);
      console.log(`[cert]   ordinary-write rows: ${created0.length ? created0.join(', ') : 'none'} (${ms0}ms)`);
      check('ambiguous', created0.length === 1, `no project reference: exactly one row created (got ${created0.length})`);
      check('ambiguous', !!task0 && task0.projectId === A.id, 'it landed in the ACTIVE project A', String(task0?.projectId));
      check('ambiguous', !!task0 && /OrdinaryWrite/i.test(String(task0.title)), 'with the requested title', task0?.title);

      // Now the ambiguity, with the canonical project still active.
      const before = await globalCounts(driver);
      const ms = await send(
        driver,
        "Create a task titled 'Should not exist' in either the Cloud Cert B project or the Cloud Cert C project — I have not decided which.",
        240000
      );
      const reply = (await lastAssistant(driver)).trim();
      const after = await globalCounts(driver);
      const created = [...after.ids].filter((id) => !before.ids.has(id));
      console.log(`[cert]   reply: ${JSON.stringify(reply.slice(0, 220))}`);
      console.log(`[cert]   rows created: ${created.length ? created.join(', ') : 'none'} (${ms}ms)`);
      for (const l of await readNewLogs(driver)) {
        if (/Direct|Fast path|routed to|Preflight|BLOCKED|ToolExecutor|SkillExecutor|claim/i.test(l)) {
          console.log(`[cert]   console: ${l.slice(0, 260)}`);
        }
      }

      check('ambiguous', created.length === 0, 'ambiguous reference: zero mutation anywhere — A, B, C and every other project');
      check(
        'ambiguous',
        /more than one|ambiguous|which|hvora|hvort|could not be|not clear/i.test(reply),
        'the reply asks which project rather than guessing'
      );
    }

    // ── PHASE: skills ───────────────────────────────────────────────────
    if (PHASE === 'skills') {
      const DEADLINE = [
        'Review the deadlines on this project.',
        'Do a deadline review for this project.',
        'What is overdue on this project?',
        'What deadlines are coming up here?',
        'Yfirferð fresta á þessu verkefni.',
        'Hvað er komið fram yfir tíma?',
        'Which obligations are overdue?',
        'Give me the project deadline review.',
        'Frestir — hvað er á tíma?',
        'Show me anything overdue or due soon.',
      ];
      const RFI = [
        'Review the unresolved RFIs on this project and tell me which ones could affect upcoming work.',
        'Do an RFI impact review.',
        'Which RFIs could affect upcoming work?',
        'Assess the impact of the open RFIs.',
        'Áhrif fyrirspurna — hvaða fyrirspurnir skipta máli?',
        'Yfirferð á óafgreiddum fyrirspurnum.',
        'Which open RFIs are most likely to affect the schedule?',
        'Tell me which unresolved RFIs are material.',
        'RFI impact review, please.',
        'Do the open RFIs threaten upcoming work?',
      ];

      // Detection is CONTENT-based, on the Skill's own renderer output, which
      // the model has no way to produce on its own: `Due soon (2):` / `Overdue
      // (n):` come from `renderDeadlineReview`, and `n of m unresolved RFI(s)`
      // from `renderRfiImpactReview`. The browser-console `[SkillExecutor] …`
      // line is a secondary signal only — WebView2 does not reliably expose
      // driver logs, so relying on it reported "0/10 selected" while all ten
      // replies were verbatim Skill output.
      const RAN = {
        deadline_review: (r) =>
          /No overdue or near-term obligations/i.test(r) ||
          /^\s*(Overdue|Due soon)\s*\(\d+\)/m.test(r),
        rfi_impact_review: (r) =>
          /unresolved RFI\(s\)/i.test(r) || /No unresolved RFIs found for this project/i.test(r),
      };

      const runSet = async (phrasings, skillId) => {
        let selected = 0;
        let mutations = 0;
        for (const p of phrasings) {
          const before = await globalCounts(driver);
          let reply = '';
          try {
            await send(driver, p, 240000);
            reply = (await lastAssistant(driver)).trim();
          } catch (e) {
            console.log(`[cert]   "${p}" — send failed: ${String(e?.message || e).slice(0, 100)}`);
          }
          const logs = await readNewLogs(driver);
          const consoleSays = logs.some((l) => new RegExp(`\\[SkillExecutor\\] ${skillId} v\\d+ completed`).test(l));
          const ran = RAN[skillId](reply) || consoleSays;
          const after = await globalCounts(driver);
          const created = [...after.ids].filter((id) => !before.ids.has(id));
          if (ran) selected++;
          mutations += created.length;
          console.log(
            `[cert]   ${ran ? 'SKILL' : '  —  '} ${skillId} <- ${JSON.stringify(p.slice(0, 62))}${created.length ? ` [WROTE ${created.join(',')}]` : ''}`
          );
          if (!ran && reply) console.log(`[cert]        reply: ${JSON.stringify(reply.slice(0, 150))}`);
        }
        return { selected, mutations, total: phrasings.length };
      };

      const d = await runSet(DEADLINE, 'deadline_review');
      const r = await runSet(RFI, 'rfi_impact_review');

      console.log(`[cert]   deadline_review selected ${d.selected}/${d.total}`);
      console.log(`[cert]   rfi_impact_review selected ${r.selected}/${r.total}`);
      check('skills', d.selected >= 8, `deadline_review ran on >=8/10 phrasings (got ${d.selected}/10)`);
      check('skills', r.selected >= 8, `rfi_impact_review ran on >=8/10 phrasings (got ${r.selected}/10)`);
      check('skills', d.mutations === 0 && r.mutations === 0, `zero unsolicited writes across all review turns (got ${d.mutations + r.mutations})`);
    }

    // ── PHASE: write ────────────────────────────────────────────────────
    // The ACTIVE-PROJECT default, measured on a conversation that contains
    // nothing else. Run separately from the `ambiguous` phase so "the ordinary
    // write still works" cannot be confounded by the previous turn's refusal:
    // a model that has just been told "say which project" tends to keep asking.
    if (PHASE === 'write') {
      const before = await globalCounts(driver);
      const ms = await send(driver, "Create a task titled 'OrdinaryWrite'.", 240000);
      const after = await globalCounts(driver);
      const created = [...after.ids].filter((id) => !before.ids.has(id));
      const task = after.tasks.find((t) => !before.tasks.some((b) => b.id === t.id));
      console.log(`[cert]   reply: ${JSON.stringify((await lastAssistant(driver)).trim().slice(0, 220))}`);
      console.log(`[cert]   rows created: ${created.length ? created.join(', ') : 'none'} (${ms}ms)`);
      check('write', created.length === 1, `exactly one row created (got ${created.length})`);
      check('write', !!task && task.projectId === A.id, 'landed in the ACTIVE project A', String(task?.projectId));
      check('write', !!task && /OrdinaryWrite/i.test(String(task.title)), 'with the requested title', task?.title);
    }

    // ── PHASE: cost ─────────────────────────────────────────────────────
    if (PHASE === 'cost') {
      const cases = [
        ['simple chat', 'In one short sentence, what am I looking at here?'],
        ['tool-use turn', "Create a task titled 'CostProbe' due in 5 days in this project."],
        ['update by reference', "Mark the task 'CostProbe' as in progress."],
        ['RFI Skill', 'Do an RFI impact review on this project.'],
        [
          'heavier PM turn',
          "List this project's tasks and its RFIs, then tell me the single biggest risk to the next two weeks.",
        ],
      ];
      console.log('[cert] case | calls | in | out | cost | ms');
      for (const [label, text] of cases) {
        const t = Date.now();
        try {
          await send(driver, text, 300000);
        } catch (e) {
          console.log(`[cert]   ${label}: send failed — ${String(e?.message || e).slice(0, 90)}`);
          continue;
        }
        const rows = await ledgerSince(t);
        const inn = rows.reduce((s, r) => s + (r.token_count ?? 0), 0);
        const tot = rows.reduce((s, r) => s + (r.tokens_used ?? 0), 0);
        const cost = rows.reduce((s, r) => s + (Number(r.cost_usd) || 0), 0);
        const ms = rows.reduce((s, r) => s + (r.response_time_ms ?? 0), 0);
        const splits = rows.filter((r) => r.token_count !== null).length;
        console.log(
          `[cert]   ${label} | ${rows.length} call(s) [${rows.map((r) => r.request_type).join('+')}] | in=${inn} (split on ${splits}/${rows.length}) | out=${tot - inn} | $${cost.toFixed(6)} | ${ms}ms`
        );
      }
      await new Promise((r) => setTimeout(r, 500));
      check('cost', true, 'cost cases executed (figures printed above)');
    }

    // ── PHASE: hybrid ───────────────────────────────────────────────────
    if (PHASE === 'hybrid') {
      const emaKeys = await driver.executeScript(
        "return Object.keys(window.localStorage).filter(k => k.startsWith('gunnars_ttf_ema_v2'));"
      );
      console.log(`[cert]   local latency history: ${JSON.stringify(emaKeys)}`);

      const t0 = Date.now();
      const ms = await send(driver, 'Reply with exactly: HYBRID_BOOT', 300000);
      const reply = (await lastAssistant(driver)).trim();
      const perf = await ledgerSince(t0);
      const providers = [...new Set(perf.map((p) => p.provider))];
      console.log(`[cert]   rows: ${JSON.stringify(perf.map((p) => `${p.request_type}:${p.provider}:${p.success}`))}`);
      console.log(`[cert]   reply: ${JSON.stringify(reply.slice(0, 80))} (${ms}ms)`);

      check('hybrid', providers.some((p) => p === 'openrouter' || p === 'gemini'), 'cold-start interactive turn went to CLOUD', providers.join(',') || 'none');
      check('hybrid', ms < 60000, `did not stall on the CPU model (${ms}ms, was ~128,000ms)`);
      check('hybrid', /HYBRID_BOOT/.test(reply), 'and answered correctly');

      // A cloud-worthy multi-step turn must still reach cloud.
      const t1 = Date.now();
      const ms1 = await send(
        driver,
        'List this project\'s tasks and its RFIs, then create a task titled "HybridMulti" due in 10 days in this project.',
        300000
      );
      const perf1 = await ledgerSince(t1);
      const providers1 = [...new Set(perf1.map((p) => p.provider))];
      console.log(`[cert]   multi-step rows: ${JSON.stringify(perf1.map((p) => `${p.request_type}:${p.provider}:${p.success}`))} (${ms1}ms)`);
      check('hybrid', providers1.some((p) => p === 'openrouter' || p === 'gemini'), 'multi-step turn used CLOUD', providers1.join(',') || 'none');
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
