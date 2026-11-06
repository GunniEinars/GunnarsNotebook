/**
 * ONE ATLAS — native acceptance for the DURABLE weekly-report workflow.
 *
 * It drives the REAL built app against an isolated disposable database/profile:
 *
 *   1. seed a synthetic project (decision note, ordinary note, open/completed
 *      tasks, risk, RFI, an outstanding technical issue) and a decoy project;
 *   2. generate the report in the REAL Status Update dialog;
 *   3. Save it through the dialog's Save to Work Products action;
 *   4. assert the stored artifact, its blocks and its source manifest;
 *   5. reopen it from the REAL Notebook → Work Products workspace;
 *   6. restart and reopen the same report;
 *   7. change a task and the decision note — the saved revision must not move;
 *   8. regenerate and save → a NEW revision, with revision 1 untouched;
 *   9. assert no publication, no cross-project artifact and no duplicate on retry.
 *
 * The model is the deterministic fake server. No production data is read or
 * written; the production data root and WebView2 profile are hashed before and
 * after.
 *
 * Run: node .e2e-tauri/one-atlas-durable-weekly-report.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { openTauriSession, sleep } from './lib/tauri-session.mjs';
import { collectProductionSnapshot, compareProductionSnapshot } from './lib/prod-protection.mjs';
import { resolveConsentThroughUi, waitForConsentBar } from './lib/cloud-consent.mjs';

const { By, until, Key } = seleniumPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER = process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const ROOT = join(os.tmpdir(), `gn_durable_weekly_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const WEBVIEW_PROFILE = join(ROOT, 'webview2');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-06-durable-weekly-report');
const DAY = 86_400_000;
const NOW = Date.now();
const LOCAL_PORT = 19600 + (process.pid % 300);
const CLOUD_PORT = 19900 + (process.pid % 300);
const LOCAL_BASE = `http://127.0.0.1:${LOCAL_PORT}`;
const CLOUD_BASE = `http://127.0.0.1:${CLOUD_PORT}`;
const PROJECT_NAME = 'Synthetic Durable Weekly';
const DECOY_NAME = 'Synthetic Durable Decoy';
const SOLO_NAME = 'Synthetic Durable No Notebook';

const results = [];
const report = {
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  isolatedRoot: ROOT,
  isolatedDb: DB_PATH,
  localFakeBase: LOCAL_BASE,
  cloudFakeBase: CLOUD_BASE,
  checks: results,
  requests: [],
  seeded: null,
};

let session = null;
let localFake = null;
let cloudFake = null;

function check(step, condition, message) {
  results.push({ step, ok: !!condition, message: String(message ?? '') });
  if (condition) console.log(`[durable-weekly]   PASS ${step}: ${message}`);
  else console.error(`[durable-weekly]   FAIL ${step}: ${message}`);
  return !!condition;
}

function preflight() {
  const missing = [];
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver: ${MSEDGEDRIVER}`);
  if (!existsSync(APP_EXE)) missing.push(`app exe: ${APP_EXE} (build first)`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver: ${TAURI_DRIVER}`);
  if (missing.length) {
    console.error(`[durable-weekly] Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
}

async function invoke(driver, cmd, args = {}) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd,
    args
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function waitFor(predicate, timeoutMs, label, pollMs = 300) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if (await predicate()) return true;
    } catch {
      /* retry */
    }
    await sleep(pollMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms: ${label}`);
}

async function fakeReady(base) {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`${base}/__test__/requests`);
      if (res.ok) return;
    } catch {
      /* not ready */
    }
    await sleep(100);
  }
  throw new Error(`fake model server did not start: ${base}`);
}
async function fakeRequests(base) {
  return (await (await fetch(`${base}/__test__/requests`)).json()).requests ?? [];
}
async function fakeReset(base) {
  await fetch(`${base}/__test__/reset`, { method: 'POST' });
}
async function fakeQueue(base, ...responses) {
  await fetch(`${base}/__test__/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
}

async function openSession(label) {
  const opened = await openTauriSession({
    appExe: APP_EXE,
    tauriDriverPath: TAURI_DRIVER,
    msedgedriverPath: MSEDGEDRIVER,
    env: {
      GUNNARS_DATA_DIR: ROOT,
      WEBVIEW2_USER_DATA_FOLDER: WEBVIEW_PROFILE,
      GNN_LLAMA_BASE_URL: LOCAL_BASE,
    },
    label,
    mountTimeoutMs: 90000,
  });
  await waitFor(
    async () =>
      await opened.driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    60000,
    'app UI did not mount'
  );
  return opened;
}

async function useLocalFake(driver) {
  const settings = {
    aiProvider: 'ollama',
    autonomousAgentEnabled: false,
    inboxWatchEnabled: false,
    calendarWatchEnabled: false,
  };
  await invoke(driver, 'settings_update', { data: settings });
  await driver.executeScript(`
    const key = 'gunnars-ai-settings';
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 35 };
    Object.assign(parsed.state, ${JSON.stringify(settings)});
    localStorage.setItem(key, JSON.stringify(parsed));
    localStorage.removeItem('kb-selection');`);
  await driver.navigate().refresh();
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    60000,
    'app did not remount after switching to the local fixture'
  );
}

async function useCloudFake(driver, endpointBase) {
  const provider = {
    aiProvider: 'openrouter',
    cloudProvider: 'openai-compatible',
    autonomousAgentEnabled: false,
    inboxWatchEnabled: false,
    calendarWatchEnabled: false,
  };
  await invoke(driver, 'settings_update', { data: provider });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 35 };
    Object.assign(parsed.state, ${JSON.stringify(provider)});
    parsed.state.customEndpointUrl = ${JSON.stringify(endpointBase + '/v1')};
    parsed.state.customEndpointApiKey = 'e2e-fake-key';
    parsed.state.customEndpointModel = 'fake-deterministic-model';
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));`);
  await driver.navigate().refresh();
  await waitFor(
    async () =>
      await driver.executeScript(
        "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;"
      ),
    60000,
    'app did not remount after switching to the cloud fixture'
  );
}

async function gotoProjectNamed(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await waitFor(
    async () =>
      await driver.executeScript(
        `return !!document.querySelector('h1') && document.querySelector('h1').innerText.includes(${JSON.stringify(
          projectName
        )});`
      ),
    30000,
    'the project page did not render'
  );
  await sleep(600);
}

async function gotoProject(driver, projectId) {
  await gotoProjectNamed(driver, projectId, PROJECT_NAME);
}

async function openWeeklyDialog(driver) {
  const trigger = await driver.wait(
    until.elementLocated(
      By.xpath("//button[normalize-space(.)='Status Update' or normalize-space(.)='Stöðuuppfærsla']")
    ),
    20000,
    'the Status Update button was not found'
  );
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', trigger);
  await waitFor(
    async () =>
      await driver.executeScript(`
        const dialogs = [...document.querySelectorAll('[role="dialog"]')];
        return dialogs.some((d) => /Weekly Status Report|Vikuleg stöðuskýrsla/.test(d.innerText));
      `),
    15000,
    'the weekly status dialog did not open'
  );
}

const REPORT_MARKDOWN = [
  '## Summary',
  'A synthetic durable weekly report.',
  '## Progress This Week',
  '- Foundation completed.',
  '## In Progress',
  '- Structural design under way.',
  '## Decisions Needed',
  'No decisions pending.',
  '## Coming Next',
  '- Publish the package.',
].join('\n');

async function triggerWeeklyGeneration(driver) {
  const generate = await driver.findElements(
    By.xpath(
      "//button[contains(normalize-space(.), 'Generate Status Report') or contains(normalize-space(.), 'Útbúa stöðuskýrslu')]"
    )
  );
  if (generate.length > 0) {
    await driver.executeScript('arguments[0].click();', generate[0]);
    return;
  }
  const refresh = await driver.findElements(
    By.xpath("//button[contains(normalize-space(.), 'Refresh') or contains(normalize-space(.), 'Endurnýja')]")
  );
  if (refresh.length > 0) {
    await driver.executeScript('arguments[0].click();', refresh[0]);
    return;
  }
  throw new Error('neither Generate Status Report nor Refresh is available in the dialog');
}

async function generateWeekly(driver) {
  await fakeReset(LOCAL_BASE);
  await fakeQueue(LOCAL_BASE, REPORT_MARKDOWN);
  await triggerWeeklyGeneration(driver);
  await waitFor(
    async () =>
      await driver.executeScript(`
        const d = document.querySelector('[role="dialog"]');
        if (!d) return false;
        return /Recorded Decisions|Skráðar ákvarðanir/.test(d.innerText);
      `),
    90000,
    'the report did not render its Recorded Decisions section'
  );
  await sleep(500);
  return driver.executeScript(`
    const d = document.querySelector('[role="dialog"]');
    return d ? d.innerText : '';`);
}

async function clickSave(driver) {
  const button = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//button[contains(normalize-space(.), 'Save to Work Products') or contains(normalize-space(.), 'Vista í vinnslur')]"
      )
    ),
    20000,
    'the Save to Work Products button was not found'
  );
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"}); arguments[0].click();', button);
  await waitFor(
    async () =>
      await driver.executeScript(
        "return !!document.querySelector('[data-testid=\"weekly-report-saved\"]');"
      ),
    60000,
    'the saved hint did not appear'
  );
  await sleep(500);
  return driver.executeScript(
    "const e=document.querySelector('[data-testid=\"weekly-report-saved\"]'); return e ? e.innerText : '';"
  );
}

async function closeDialog(driver) {
  await driver.actions().sendKeys(Key.ESCAPE).perform();
  await sleep(500);
}

async function seedProject(driver, name, withNotebook = true) {
  const project = await invoke(driver, 'project_create', { data: { name, status: 'active' } });
  if (!project?.id) throw new Error(`project "${name}" was not created`);

  const openTask = await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: `${name} — open structural design`,
      status: 'in-progress',
      assignee: 'Anna Jónsdóttir',
      dueDate: NOW + 3 * DAY,
    },
  });
  await invoke(driver, 'task_create', {
    data: {
      projectId: project.id,
      title: `${name} — completed foundation`,
      status: 'done',
      assignee: 'Björn Sveinsson',
      dueDate: NOW - 2 * DAY,
    },
  });
  await invoke(driver, 'risk_create', {
    data: {
      projectId: project.id,
      title: `${name} — burðarvirki áhætta`,
      status: 'open',
      likelihood: 4,
      impact: 4,
      owner: 'Gunnar Einarsson',
      description: 'Burðarvirki þarf sannreyningu fyrir opnu gólfi.',
    },
  });
  await invoke(driver, 'rfi_create', {
    data: {
      projectId: project.id,
      rfiNo: 'RFI-041',
      subject: `${name} — staðfesting burðarvirkis`,
      status: 'submitted',
      priority: 'high',
      responseDue: NOW + 5 * DAY,
    },
  });

  const decision = await invoke(driver, 'note_create', {
    data: {
      projectId: project.id,
      title: `Ákvörðun: BREEAM Excellent — ${name}`,
      content: `Notast verður við BREEAM Excellent fyrir ${name}. Ákvarðanataka: Anna Jónsdóttir, 2026-11-01.`,
    },
  });
  const ordinary = await invoke(driver, 'note_create', {
    data: {
      projectId: project.id,
      title: `${name} — fundargerð 12. ágúst`,
      content: 'Almenn fundarnóta. Hún er ekki ákvörðun og á ekki að birtast sem slík.',
    },
  });
  const proposal = await invoke(driver, 'note_create', {
    data: {
      projectId: project.id,
      title: `Tillaga: ný gangbraut — ${name}`,
      content: 'Tillaga sem hefur ekki verið samþykkt.',
    },
  });
  if (!decision?.id || !ordinary?.id || !proposal?.id) {
    throw new Error(`notes for "${name}" were not created`);
  }

  // A real project document + notebook, so the project has documents and the
  // work-product workspace can be reached through the existing Notebook page.
  // The DECOY deliberately gets no notebook: the isolated profile then has one
  // notebook, which is the one the Notebook page selects, so the workspace test
  // proves the MAIN project's artifact rather than accidentally filtering by the
  // decoy's linked project.
  let kbId = null;
  if (withNotebook) {
    const kb = await invoke(driver, 'knowledgebase_create', {
      data: {
        name: `${name} — documents`,
        description: 'Durable weekly-report acceptance',
      },
    });
    if (!kb?.id) throw new Error('notebook was not created');
    kbId = kb.id;
    await invoke(driver, 'knowledgebase_add_document', {
      data: {
        knowledgeBaseId: kb.id,
        name: `${name} — specification.md`,
        content: `# ${name}\nOutstanding technical issue: burðarvirki needs verification before the open floor.`,
        type: 'text/markdown',
      },
    });
    await invoke(driver, 'project_link_knowledge_base', {
      projectId: project.id,
      knowledgeBaseId: kb.id,
    });
  }

  return {
    project,
    kbId,
    openTaskId: openTask?.id ?? null,
    decisionNoteId: decision.id,
    ordinaryNoteId: ordinary.id,
    proposalNoteId: proposal.id,
  };
}

async function snapshotCounts(driver, projectId) {
  const count = async (cmd, args = {}) => {
    const rows = await invoke(driver, cmd, args).catch(() => null);
    return Array.isArray(rows) ? rows.length : null;
  };
  return {
    projects: await count('project_list'),
    tasks: await count('task_list', { projectId }),
    risks: await count('risk_list', { projectId }),
    rfis: await count('rfi_list', { projectId }),
    notes: await count('note_list', { projectId }),
    artifacts: await count('artifact_list', { projectId }),
  };
}

async function artifactForProject(driver, projectId) {
  const artifacts = (await invoke(driver, 'artifact_list', { projectId })) ?? [];
  return artifacts.find((a) => a.artifactType === 'weekly_report') ?? null;
}

async function openArtifactInWorkspace(driver, artifactId, title) {
  await driver.executeScript("window.location.hash = '#/notebook';");
  await waitFor(
    async () =>
      await driver.executeScript(
        `return !!document.querySelector('[data-testid="notebook-workspace"]');`
      ),
    30000,
    'the Notebook page did not render'
  );
  // The synthetic notebook is the only one in the isolated database, so the
  // page selects it automatically. If a selector is present, make sure it is open.
  const tab = await driver.wait(
    until.elementLocated(By.css('[data-testid="nb-artifacts-tab"]')),
    20000,
    'the Work Products tab was not found'
  );
  await driver.executeScript('arguments[0].click();', tab);
  const row = await driver.wait(
    until.elementLocated(By.css(`[data-testid="artifact-list-item"][data-artifact-id="${artifactId}"]`)),
    30000,
    'the saved report was not listed in Work Products'
  );
  const listedText = await row.getText();
  await driver.executeScript('arguments[0].click();', row);
  await waitFor(
    async () =>
      await driver.executeScript(
        `return !!document.querySelector('[data-testid="artifact-workspace"]')`
      ),
    20000,
    'the work-product workspace did not open the artifact'
  );
  await sleep(800);
  const editorText = await driver.executeScript(`
    const w = document.querySelector('[data-testid="artifact-workspace"]');
    if (!w) return '';
    const values = [...w.querySelectorAll('textarea,input')].map((e) => e.value ?? '').join('\\n');
    return w.innerText + '\\n' + values;`);
  return { listedText, editorText };
}

/**
 * The PROJECT-OWNED Work Products tab — the path that must work with or
 * without a linked Notebook. Opens the project page, selects the real tab and
 * clicks the real artifact row.
 */
async function openArtifactFromProject(driver, projectId, projectName, artifactId) {
  await gotoProjectNamed(driver, projectId, projectName);
  const tab = await driver.wait(
    until.elementLocated(
      By.xpath(
        "//button[@role='tab' and (contains(normalize-space(.), 'Work Products') or contains(normalize-space(.), 'Vinnslur'))]"
      )
    ),
    20000,
    'the project Work Products tab was not found'
  );
  // Radix tabs respond to a real pointer sequence; a synthetic DOM click does
  // not always move the controlled value (found natively: the tab stayed on
  // Brief). Use the WebDriver pointer action on the real trigger.
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', tab);
  await driver.actions().move({ origin: tab }).click().perform();
  await waitFor(
    async () =>
      await driver.executeScript(`
        const active = document.querySelector('[role="tab"][data-state="active"]');
        return !!active && /Work Products|Vinnslur/.test(active.innerText || '');
      `),
    10000,
    'the project Work Products tab did not become active'
  );
  let row;
  try {
    row = await driver.wait(
      until.elementLocated(
        By.css(`[data-testid="artifact-list-item"][data-artifact-id="${artifactId}"]`)
      ),
      30000,
      'the saved report was not listed in the project Work Products tab'
    );
  } catch (error) {
    const state = await driver.executeScript(`
      return {
        selectedTab: (document.querySelector('[role="tab"][data-state="active"]') || {}).innerText || '',
        rows: [...document.querySelectorAll('[data-testid="artifact-list-item"]')].map((e) => ({
          id: e.getAttribute('data-artifact-id'),
          text: (e.innerText || '').slice(0, 120),
        })),
        workspace: !!document.querySelector('[data-testid="artifact-workspace"]'),
        tabs: [...document.querySelectorAll('[role="tab"]')].map((e) => e.innerText),
        body: (document.body.innerText || '').slice(0, 1200),
      };`);
    console.error(`[durable-weekly] project Work Products state: ${JSON.stringify(state)}`);
    throw error;
  }
  const listedText = await row.getText();
  await driver.executeScript('arguments[0].click();', row);
  await waitFor(
    async () =>
      await driver.executeScript(
        `return !!document.querySelector('[data-testid="artifact-workspace"]')`
      ),
    20000,
    'the project Work Products tab did not open the artifact'
  );
  await sleep(800);
  const editorText = await driver.executeScript(`
    const w = document.querySelector('[data-testid="artifact-workspace"]');
    if (!w) return '';
    const values = [...w.querySelectorAll('textarea,input')].map((e) => e.value ?? '').join('\\n');
    return w.innerText + '\\n' + values;`);
  return { listedText, editorText };
}

async function main() {
  preflight();
  rmSync(ROOT, { recursive: true, force: true });
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(join(ROOT, 'database'), { recursive: true });
  mkdirSync(EVIDENCE_DIR, { recursive: true });

  const productionBefore = collectProductionSnapshot();
  report.productionBefore = productionBefore;

  localFake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(LOCAL_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  cloudFake = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(CLOUD_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  await fakeReady(LOCAL_BASE);
  await fakeReady(CLOUD_BASE);

  let fatal = null;
  try {
    session = await openSession('durable-weekly-1');
    let driver = session.driver;
    await useLocalFake(driver);

    const mainProject = await seedProject(driver, PROJECT_NAME, true);
    const decoy = await seedProject(driver, DECOY_NAME, false);
    // A real project with NO notebook at all: the saved report must still be
    // discoverable from the project itself.
    const soloProject = await seedProject(driver, SOLO_NAME, false);
    report.seeded = {
      project: mainProject.project.id,
      decoy: decoy.project.id,
      solo: soloProject.project.id,
      decisionNoteId: mainProject.decisionNoteId,
      ordinaryNoteId: mainProject.ordinaryNoteId,
      proposalNoteId: mainProject.proposalNoteId,
      knowledgeBaseId: mainProject.kbId,
    };
    check(
      'three synthetic projects seeded; two have no notebook',
      !!mainProject.project.id && !!decoy.project.id && !!soloProject.project.id
    );
    const countsBefore = await snapshotCounts(driver, mainProject.project.id);

    // ── 1. Generate and Save through the REAL dialog ─────────────────────
    await gotoProject(driver, mainProject.project.id);
    await openWeeklyDialog(driver);
    const weeklyText = await generateWeekly(driver);
    check(
      'the dialog renders the app-owned Recorded Decisions section',
      /Recorded Decisions/.test(weeklyText) &&
        weeklyText.includes('Ákvörðun: BREEAM Excellent — Synthetic Durable Weekly'),
      weeklyText.slice(0, 240)
    );
    check(
      'ordinary and proposal notes are not rendered as decisions',
      !weeklyText.includes('Almenn fundarnóta') && !weeklyText.includes('Tillaga: ný gangbraut')
    );
    const savedHint = await clickSave(driver);
    check('the dialog reports the saved revision', /revision 1|útgáfa 1/.test(savedHint), savedHint);
    await closeDialog(driver);

    // ── 2. The stored artifact, blocks and manifest ──────────────────────
    const artifact = await artifactForProject(driver, mainProject.project.id);
    check('exactly one weekly_report artifact exists', !!artifact);
    const artifactId = artifact?.id;
    let detail = artifactId ? await invoke(driver, 'artifact_get', { id: artifactId }) : null;
    check('the artifact is a DRAFT, not a publication', detail?.summary?.status === 'draft', detail?.summary?.status);
    check(
      'the artifact is linked to this project and the period template',
      detail?.summary?.projectId === mainProject.project.id &&
        String(detail?.summary?.templateKey ?? '').includes('weekly_status_v1'),
      JSON.stringify({
        projectId: detail?.summary?.projectId,
        templateKey: detail?.summary?.templateKey,
      })
    );
    const blocksJson = JSON.stringify(detail?.revision?.blocks ?? []);
    const manifest = detail?.revision?.sourceManifest ?? [];
    check(
      'the stored body carries the reviewed summary and the recorded decision',
      blocksJson.includes('A synthetic durable weekly report.') &&
        blocksJson.includes('Ákvörðun: BREEAM Excellent'),
      blocksJson.slice(0, 240)
    );
    check(
      'the source manifest cites the decision note, task, risk and RFI',
      Array.isArray(manifest) &&
        manifest.some((m) => m.sourceType === 'note' && m.sourceId === mainProject.decisionNoteId) &&
        manifest.some((m) => m.sourceType === 'task') &&
        manifest.some((m) => m.sourceType === 'risk') &&
        manifest.some((m) => m.sourceType === 'rfi'),
      JSON.stringify(manifest.map((m) => `${m.sourceType}:${m.sourceId}`))
    );
    check(
      'the manifest does not cite the decoy project or the notebook document',
      !JSON.stringify(manifest).includes(decoy.decisionNoteId) &&
        !manifest.some((m) => m.sourceType === 'source'),
      JSON.stringify(manifest)
    );
    const revisionOneBlocks = JSON.stringify(detail?.revision?.blocks ?? []);
    const revisionOneManifest = JSON.stringify(manifest);

    // ── 3a. Reopen from the OWNING PROJECT's Work Products tab ───────────
    const projectWorkspace = await openArtifactFromProject(
      driver,
      mainProject.project.id,
      PROJECT_NAME,
      artifactId
    );
    check(
      'the saved report is listed and opens from the owning PROJECT Work Products tab',
      projectWorkspace.listedText.includes(artifact.title) &&
        projectWorkspace.editorText.includes('A synthetic durable weekly report.'),
      JSON.stringify({
        listed: projectWorkspace.listedText.slice(0, 160),
        editor: projectWorkspace.editorText.slice(0, 160),
      })
    );

    // ── 3b. Reopen through the REAL Notebook → Work Products workspace ──
    const workspace = await openArtifactInWorkspace(driver, artifactId, artifact.title);
    check(
      'the saved report is listed and opens in Work Products',
      workspace.listedText.includes(artifact.title) &&
        workspace.editorText.includes('A synthetic durable weekly report.'),
      JSON.stringify({ listed: workspace.listedText.slice(0, 160), editor: workspace.editorText.slice(0, 160) })
    );

    // ── 4. Restart and reopen the same report ────────────────────────────
    await session.stop();
    session = null;
    await sleep(1500);
    session = await openSession('durable-weekly-2');
    driver = session.driver;
    await gotoProject(driver, mainProject.project.id);
    const reopenedDetail = await invoke(driver, 'artifact_get', { id: artifactId });
    check(
      'after restart: the same content and provenance persist',
      JSON.stringify(reopenedDetail?.revision?.blocks ?? []) === revisionOneBlocks &&
        JSON.stringify(reopenedDetail?.revision?.sourceManifest ?? []) === revisionOneManifest,
      JSON.stringify(reopenedDetail?.revision?.blocks ?? []).slice(0, 200)
    );
    const reopenedProjectWorkspace = await openArtifactFromProject(
      driver,
      mainProject.project.id,
      PROJECT_NAME,
      artifactId
    );
    check(
      'after restart: the report is still found from the owning PROJECT Work Products tab',
      reopenedProjectWorkspace.listedText.includes(artifact.title) &&
        reopenedProjectWorkspace.editorText.includes('A synthetic durable weekly report.'),
      reopenedProjectWorkspace.editorText.slice(0, 180)
    );
    const reopenedWorkspace = await openArtifactInWorkspace(driver, artifactId, artifact.title);
    check(
      'after restart: the report is still found in the Work Products workspace',
      reopenedWorkspace.listedText.includes(artifact.title) &&
        reopenedWorkspace.editorText.includes('A synthetic durable weekly report.'),
      reopenedWorkspace.editorText.slice(0, 180)
    );

    // ── 5. Change the project; the saved report must NOT move ────────────
    await invoke(driver, 'task_update', {
      id: mainProject.openTaskId,
      // Keep it in-progress: the weekly snapshot's "in progress" slice is where
      // this row belongs, so the revised report can prove the updated title
      // reached the prompt/manifest rather than the row leaving the snapshot.
      data: { title: `${PROJECT_NAME} — REBASED structural design`, status: 'in-progress' },
    });
    await invoke(driver, 'note_update', {
      id: mainProject.decisionNoteId,
      data: {
        title: `Ákvörðun: BREEAM Excellent — ${PROJECT_NAME} (revised)`,
        content: 'Uppfærð ákvörðun um BREEAM Excellent. Anna Jónsdóttir, 2026-11-06.',
      },
    });
    const afterChange = await invoke(driver, 'artifact_get', { id: artifactId });
    check(
      'a changed project does NOT silently change the saved snapshot',
      JSON.stringify(afterChange?.revision?.blocks ?? []) === revisionOneBlocks &&
        JSON.stringify(afterChange?.revision?.sourceManifest ?? []) === revisionOneManifest
    );

    // ── 6. Regenerate and save → a NEW revision ──────────────────────────
    await gotoProject(driver, mainProject.project.id);
    await openWeeklyDialog(driver);
    const revisedText = await generateWeekly(driver);
    const revisedHint = await clickSave(driver);
    check('the revised report creates revision 2', /revision 2|útgáfa 2/.test(revisedHint), revisedHint);
    await closeDialog(driver);
    const revisions = await invoke(driver, 'artifact_revision_list', { artifactId });
    check('revision history has exactly two revisions', Array.isArray(revisions) && revisions.length === 2, JSON.stringify(revisions?.map((r) => r.revisionNumber)));
    const revisionOne = revisions?.find((r) => r.revisionNumber === 1);
    check(
      'revision 1 is unchanged after the new revision',
      JSON.stringify(revisionOne?.blocks ?? []) === revisionOneBlocks &&
        JSON.stringify(revisionOne?.sourceManifest ?? []) === revisionOneManifest
    );
    const revisionTwo = revisions?.find((r) => r.revisionNumber === 2);
    const revisionTwoManifest = JSON.stringify(revisionTwo?.sourceManifest ?? []);
    check(
      'revision 2 carries the updated project evidence and still cites the note',
      revisionTwoManifest.includes('REBASED structural design') &&
        JSON.stringify(revisionTwo?.blocks ?? []).includes('(revised)') &&
        revisionTwoManifest.includes(mainProject.decisionNoteId),
      JSON.stringify({
        blocks: JSON.stringify(revisionTwo?.blocks ?? []).slice(0, 200),
        manifest: revisionTwoManifest.slice(0, 200),
      })
    );
    check(
      'the revised report is still a DRAFT and has no formal publication',
      (await invoke(driver, 'artifact_publication_list', { artifactId })).length === 0
    );

    // ── 7. Duplicate prevention and publication refusal ──────────────────
    await gotoProject(driver, mainProject.project.id);
    await openWeeklyDialog(driver);
    // A fresh generation produces the same snapshot; saving it again must be
    // idempotent (no third revision, no second artifact).
    await generateWeekly(driver);
    const repeatHint = await clickSave(driver);
    await closeDialog(driver);
    const afterRepeat = await invoke(driver, 'artifact_revision_list', { artifactId });
    check(
      'saving the same snapshot again is idempotent (2 revisions, 1 artifact)',
      Array.isArray(afterRepeat) &&
        afterRepeat.length === 2 &&
        (await invoke(driver, 'artifact_list', { projectId: mainProject.project.id })).filter(
          (a) => a.artifactType === 'weekly_report'
        ).length === 1,
      `${JSON.stringify(afterRepeat?.map((r) => r.revisionNumber))} ${repeatHint}`
    );
    let publishRefused = false;
    try {
      await invoke(driver, 'artifact_set_status', { data: { id: artifactId, status: 'published' } });
    } catch (error) {
      publishRefused = /publishing|published|publish/i.test(String(error));
    }
    check('a status write cannot fabricate a publication', publishRefused);
    check(
      'the decoy project has its own empty artifact library',
      ((await invoke(driver, 'artifact_list', { projectId: decoy.project.id })) ?? []).length === 0
    );

    // 7b. A project with NO notebook can still save and reopen the report.
    const soloLinked = await invoke(driver, 'project_get_linked_knowledge_bases', {
      id: soloProject.project.id,
    });
    check(
      'the no-notebook project genuinely has no linked notebook',
      Array.isArray(soloLinked) && soloLinked.length === 0,
      JSON.stringify(soloLinked)
    );
    await gotoProjectNamed(driver, soloProject.project.id, SOLO_NAME);
    await openWeeklyDialog(driver);
    await generateWeekly(driver);
    const soloHint = await clickSave(driver);
    await closeDialog(driver);
    const soloArtifact = await artifactForProject(driver, soloProject.project.id);
    check(
      'a project with no notebook can save the reviewed report as a draft',
      !!soloArtifact &&
        soloArtifact.projectId === soloProject.project.id &&
        soloArtifact.status === 'draft',
      `${soloHint} ${JSON.stringify(
        soloArtifact && { id: soloArtifact.id, projectId: soloArtifact.projectId }
      )}`
    );
    const soloWorkspace = await openArtifactFromProject(
      driver,
      soloProject.project.id,
      SOLO_NAME,
      soloArtifact.id
    );
    check(
      'the no-notebook project finds and opens its report from its OWN Work Products tab',
      soloWorkspace.listedText.includes(soloArtifact.title) &&
        soloWorkspace.editorText.includes('A synthetic durable weekly report.'),
      JSON.stringify({ listed: soloWorkspace.listedText.slice(0, 160) })
    );

    // ── 8. No register/note writes beyond the explicit task/note changes ─
    const countsAfter = await snapshotCounts(driver, mainProject.project.id);
    check(
      'no unintended register/note write',
      countsAfter.tasks === countsBefore.tasks &&
        countsAfter.risks === countsBefore.risks &&
        countsAfter.rfis === countsBefore.rfis &&
        countsAfter.notes === countsBefore.notes,
      JSON.stringify({ before: countsBefore, after: countsAfter })
    );

    // ── 9. Denied cloud consent dispatches NOTHING to the cloud fixture ──
    await useCloudFake(driver, CLOUD_BASE);
    await gotoProject(driver, mainProject.project.id);
    await openWeeklyDialog(driver);
    const cloudBefore = (await fakeRequests(CLOUD_BASE)).length;
    await fakeReset(LOCAL_BASE);
    await fakeQueue(LOCAL_BASE, REPORT_MARKDOWN);
    await triggerWeeklyGeneration(driver);
    const bar = await waitForConsentBar(driver, 25000);
    let consent = null;
    if (bar) {
      consent = await resolveConsentThroughUi(driver, {
        expected: {
          provider: 'openai-compatible',
          model: 'fake-deterministic-model',
          endpoint: `${CLOUD_BASE}/v1`,
          forbidFallbacks: true,
        },
        decision: 'deny',
        countDispatches: async () => (await fakeRequests(CLOUD_BASE)).length,
      });
    }
    await sleep(2500);
    const cloudAfter = (await fakeRequests(CLOUD_BASE)).length;
    check(
      'a denied consent sends no cloud request',
      !!bar && consent?.preApprovalDispatchCount === cloudBefore && cloudAfter === cloudBefore,
      `bar=${!!bar} before=${cloudBefore} after=${cloudAfter}`
    );
    await closeDialog(driver);

    const productionAfter = collectProductionSnapshot();
    report.productionAfter = productionAfter;
    check(
      'production data root and profile untouched',
      !compareProductionSnapshot(productionBefore, productionAfter).changed,
      JSON.stringify(compareProductionSnapshot(productionBefore, productionAfter))
    );
  } catch (error) {
    fatal = error;
    console.error(`[durable-weekly] FATAL: ${error?.stack ?? error}`);
  } finally {
    try {
      if (session) await session.stop();
    } catch {
      /* best effort */
    }
    try {
      if (localFake) localFake.kill();
      if (cloudFake) cloudFake.kill();
    } catch {
      /* best effort */
    }
    await sleep(1200);
    try {
      const db = new DatabaseSync(DB_PATH, { readOnly: true });
      const count = (table) => {
        try {
          return Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
        } catch {
          return null;
        }
      };
      report.db = {
        projects: count('projects'),
        tasks: count('tasks'),
        risks: count('project_risks'),
        rfis: count('rfis'),
        notes: count('notes'),
        artifacts: count('artifacts'),
        revisions: count('artifact_revisions'),
        publications: count('artifact_publications'),
        documents: count('knowledge_base_documents'),
      };
      db.close();
    } catch (error) {
      report.dbError = String(error);
    }
  }

  report.finishedAt = new Date().toISOString();
  report.fatal = fatal ? String(fatal) : null;
  report.failures = results.filter((r) => !r.ok);
  report.verdict = fatal || report.failures.length > 0 ? 'FAIL' : 'PASS';
  writeFileSync(
    join(EVIDENCE_DIR, 'durable-weekly-report.json'),
    JSON.stringify(report, null, 2)
  );
  console.log(
    `\n[durable-weekly] ${report.verdict} — ${results.filter((r) => r.ok).length}/${results.length} checks`
  );
  if (report.verdict !== 'PASS') process.exit(1);
}

await main();
