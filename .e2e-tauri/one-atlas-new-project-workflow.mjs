/**
 * ONE ATLAS — a real NEW-PROJECT workflow, end to end, on the built application.
 *
 * The owner's priority is a working new-project path, not a collection of pages
 * that work in isolation. This harness drives the real native app (Tauri boot ->
 * WebView2 -> React -> live IPC -> Rust -> SQLite) through the work a PM does
 * when a project starts:
 *
 *   create the project (through Atlas)
 *   import synthetic source documents and link the notebook
 *   read/extract grounded requirements and the conflicting tender dates
 *   create tasks with owners and due dates (through Atlas)
 *   register a risk and a decision (through Atlas)
 *   set the durable project profile (through Atlas)
 *   produce a real status report file and make it searchable
 *   identify open questions and next actions
 *   refuse a write against an unknown row without claiming success
 *   prove cross-project isolation
 *   create a Watch and a Mission with proactive monitoring OFF
 *   restart the process and recover the project record, history and commitments
 *
 * The model boundary is the deterministic fake server (`.e2e-tauri/fake-model-server.mjs`)
 * so the run is repeatable and costs nothing. Every layer ABOVE the model is
 * real: prompt assembly, tool selection, mutation authority, the ONE executor,
 * wasApplied, claim verification, IPC, SQLite, the file library and React.
 *
 * It proves the APPLICATION contract, never DeepSeek model quality. It makes no
 * external provider request and never touches production data.
 *
 * Run: node .e2e-tauri/one-atlas-new-project-workflow.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import os from 'node:os';
import seleniumPkg from 'selenium-webdriver';
import { jsPDF } from 'jspdf';
import { openTauriSession, installSessionAbortGuard } from './lib/tauri-session.mjs';
import { waitForChatStart } from './lib/chat-readiness.mjs';
import { readConsentBar, resolveConsentThroughUi } from './lib/cloud-consent.mjs';
import { readConversationMessages, readLatestAssistant } from './lib/atlas-db.mjs';

const { By, until, Key } = seleniumPkg;

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const TAG = '[new-project]';
const APP_EXE =
  process.env.GNN_APP_EXE ||
  join(REPO, 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe');
const TAURI_DRIVER =
  process.env.TAURI_DRIVER_PATH || join(os.homedir(), '.cargo', 'bin', 'tauri-driver.exe');
const MSEDGEDRIVER = join(HERE, 'driver', 'msedgedriver.exe');

const ROOT = join(os.tmpdir(), `gn_new_project_${process.pid}_${Date.now()}`);
const DB_PATH = join(ROOT, 'database', 'gunnars.db');
const PROFILE = join(ROOT, 'webview2');
const DOCS = join(ROOT, 'synthetic-docs');
const EVIDENCE_DIR = join(REPO, 'docs', 'acceptance-evidence', '2026-11-05-one-atlas-new-project-workflow');
const REPORT_PATH = join(EVIDENCE_DIR, 'native-new-project-workflow.json');

const FAKE_PORT = 18161;
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const CLOUD_MODEL = 'fixture-cloud-model';
const LOCAL_MODEL = 'qwen3.5:4b';
const CLOUD_ENDPOINT = `${FAKE_BASE}/v1`;

const PROJECT_NAME = 'North Harbor Development';
const DECOY_NAME = 'DECOY - North Harbor Archive';

const EXPECTED_CLOUD = {
  provider: 'openai-compatible',
  model: CLOUD_MODEL,
  endpoint: CLOUD_ENDPOINT,
  forbidFallbacks: true,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function safeJson(value) {
  if (typeof value !== 'string') return value ?? null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
let assertionCount = 0;
const failures = [];
const report = {
  kind: 'one-atlas-new-project-workflow',
  startedAt: new Date().toISOString(),
  appExe: APP_EXE,
  dataRoot: ROOT,
  provider: {
    selection: 'custom OpenAI-compatible endpoint -> local deterministic fixture',
    model: CLOUD_MODEL,
    endpoint: CLOUD_ENDPOINT,
    externalRequests: 0,
    note: 'Deterministic local fixture only. No real provider was contacted.',
  },
  phases: [],
  checks: [],
  project: null,
  documents: null,
  turns: [],
  limitations: [
    'Fake model only: this proves the application contract, never model quality.',
    'The model was scripted; it did not reason about the documents. Retrieval evidence and prompt grounding are real.',
    'No production credential, project, register or conversation is read.',
    'Formal work-product publication (publish_artifact) needs a human approval card and was not exercised.',
  ],
  verdict: null,
};

function check(name, ok, detail = '') {
  assertionCount += 1;
  report.checks.push({ name, ok: Boolean(ok), detail: String(detail ?? '') });
  if (ok) console.log(`${TAG}   PASS ${name}${detail ? ` - ${detail}` : ''}`);
  else {
    failures.push(`${name}${detail ? ` (${detail})` : ''}`);
    console.error(`${TAG}   FAIL ${name}${detail ? ` - ${detail}` : ''}`);
  }
  return Boolean(ok);
}

function preflight() {
  const missing = [];
  if (!existsSync(APP_EXE)) missing.push(`app exe ${APP_EXE}`);
  if (!existsSync(TAURI_DRIVER)) missing.push(`tauri-driver ${TAURI_DRIVER}`);
  if (!existsSync(MSEDGEDRIVER)) missing.push(`msedgedriver ${MSEDGEDRIVER}`);
  if (missing.length) {
    console.error(`${TAG} Missing prerequisites:\n  - ${missing.join('\n  - ')}`);
    process.exit(2);
  }
}

async function invoke(driver, cmd, args = {}) {
  const res = await driver.executeAsyncScript(
    `const cb = arguments[arguments.length - 1];
     const t = window.__TAURI__;
     const inv = (t && t.core && t.core.invoke) || (t && t.invoke) ||
                 (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
     if (!inv) { cb({ __e2e_error: 'no Tauri invoke bridge on window' }); return; }
     Promise.resolve(inv(arguments[0], arguments[1]))
       .then((r) => cb({ ok: r }))
       .catch((e) => cb({ __e2e_error: String(e) }));`,
    cmd,
    args,
  );
  if (res && res.__e2e_error) throw new Error(`invoke(${cmd}) failed: ${res.__e2e_error}`);
  return res.ok;
}

async function fakeReset() {
  // Let the previous turn's background model calls (memory summary, status
  // probe, title) finish before clearing. Otherwise one of them arrives after
  // the reset and consumes this turn's first scripted response, so the intended
  // tool call never runs and the harness measures a race instead of the app.
  await sleep(1800);
  await fetch(`${FAKE_BASE}/__test__/reset`, { method: 'POST' });
}
async function fakeQueue(...responses) {
  await fetch(`${FAKE_BASE}/__test__/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ responses }),
  });
  await sleep(150);
  const res = await fetch(`${FAKE_BASE}/__test__/pending`);
  const pending = (await res.json()).pending;
  if (pending !== responses.length) {
    console.warn(`${TAG}   WARNING queued ${responses.length}, ${pending} pending (background call consumed one)`);
  }
}
async function fakeRequests() {
  const res = await fetch(`${FAKE_BASE}/__test__/requests`);
  return (await res.json()).requests;
}
async function countCloudDispatches(text) {
  return (await fakeRequests()).filter(
    (r) =>
      r.body?.model === CLOUD_MODEL && JSON.stringify(r.body?.messages || []).includes(text),
  ).length;
}
async function requestsFor(text) {
  return (await fakeRequests()).filter((r) =>
    JSON.stringify(r.body?.messages || []).includes(text),
  );
}

async function waitForMount(driver) {
  await driver.wait(
    async () => {
      try {
        return await driver.executeScript(
          "const r=document.getElementById('root'); return !!r && r.innerText.trim().length>0;",
        );
      } catch {
        return false;
      }
    },
    90000,
    'app UI did not mount',
  );
}

async function openAtlas(driver) {
  const btn = await driver.wait(
    until.elementLocated(By.xpath("//button[contains(., 'Atlas')]")),
    15000,
    'Atlas toggle not found',
  );
  if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click();
  const ta = await driver.wait(until.elementLocated(By.css('textarea')), 10000, 'chat input missing');
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
}

async function navigateToProject(driver, projectId, projectName) {
  await driver.executeScript(`window.location.hash = '#/projects/${projectId}';`);
  await driver.wait(
    until.elementLocated(By.xpath(`//h1[contains(text(), ${JSON.stringify(projectName)})]`)),
    20000,
    `ProjectDetail did not render for "${projectName}"`,
  );
  await sleep(800);
}

async function currentRouteProjectId(driver) {
  const hash = await driver.executeScript('return window.location.hash || "";').catch(() => '');
  const match = /#\/projects\/([0-9a-f-]{36})/i.exec(String(hash));
  return match ? match[1] : null;
}

async function lastAssistantText(driver) {
  const nodes = await driver.findElements(
    By.xpath("//div[contains(@class,'justify-start')]//p[contains(@class,'whitespace-pre-wrap')]"),
  );
  return nodes.length ? nodes[nodes.length - 1].getText() : '';
}

async function sendTurn(driver, text, { consent = 'request', timeoutMs = 180000 } = {}) {
  const ta = await driver.findElement(By.css('textarea'));
  await driver.wait(until.elementIsVisible(ta), 10000, 'chat input not visible');
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"});', ta);
  await sleep(150);
  await driver.executeScript('arguments[0].focus(); arguments[0].click();', ta);
  await ta.sendKeys(Key.chord(Key.CONTROL, 'a'));
  await ta.sendKeys(Key.DELETE);
  await ta.sendKeys(text);

  const routeProjectId = await currentRouteProjectId(driver);
  const expected = {
    ...EXPECTED_CLOUD,
    scope: routeProjectId ? 'project' : 'portfolio',
    projectId: routeProjectId ?? '',
  };

  const before = await countCloudDispatches(text);
  const requestsBefore = (await fakeRequests()).length;
  await ta.sendKeys(Key.ENTER);
  await waitForChatStart(driver, ta, { timeoutMs: 9000, message: 'the turn did not start' });

  const consents = [];
  const seen = new Set();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const prompt = await readConsentBar(driver);
    if (prompt && !seen.has(prompt.meta.id)) {
      seen.add(prompt.meta.id);
      const answered = await resolveConsentThroughUi(driver, {
        expected,
        decision: consent,
        countDispatches: () => countCloudDispatches(text),
      });
      consents.push(answered);
      console.log(
        `${TAG}   consent ${answered.trigger} | ${answered.provider}/${answered.model} | ` +
          `${answered.scope} | ${answered.decision}`,
      );
      continue;
    }
    if ((await ta.getAttribute('disabled')) === null) break;
    if (Date.now() >= deadline) throw new Error('the turn did not finish');
    await sleep(250);
  }
  await sleep(700);

  const after = await countCloudDispatches(text);
  const requests = await requestsFor(text);
  const turnRequests = (await fakeRequests()).slice(requestsBefore);
  const domAnswer = await lastAssistantText(driver);
  // The rendered bubble collapses a long tool result behind a disclosure. The
  // DURABLE assistant message is the whole answer — read it for evidence checks
  // so a collapsed bubble cannot hide (or invent) what Atlas actually returned.
  const storedAnswer = String(readLatestAssistant(DB_PATH)?.content ?? '');
  return {
    consents,
    dispatchDelta: after - before,
    preApprovalDispatchCount: consents[0]?.preApprovalDispatchCount ?? before,
    requests,
    turnRequests,
    answer: storedAnswer || domAnswer,
    domAnswer,
  };
}

async function applyCloudFixture(driver) {
  await invoke(driver, 'settings_update', {
    data: {
      aiProvider: 'openrouter',
      cloudProvider: 'openai-compatible',
      openaiApiKey: 'fixture-no-real-key',
    },
  });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    Object.assign(parsed.state, { aiProvider: 'openrouter', cloudProvider: 'openai-compatible' });
    parsed.state.customEndpointUrl = ${JSON.stringify(CLOUD_ENDPOINT)};
    parsed.state.customEndpointApiKey = 'fixture-no-real-key';
    parsed.state.customEndpointModel = ${JSON.stringify(CLOUD_MODEL)};
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
}

async function applyLocalFixture(driver) {
  await invoke(driver, 'settings_update', { data: { aiProvider: 'ollama' } });
  await driver.executeScript(`
    const raw = localStorage.getItem('gunnars-ai-settings');
    const parsed = raw ? JSON.parse(raw) : { state: {}, version: 32 };
    parsed.state.aiProvider = 'ollama';
    localStorage.setItem('gunnars-ai-settings', JSON.stringify(parsed));
  `);
  await driver.navigate().refresh();
  await waitForMount(driver);
}

function actionBlock(name, args) {
  return '```action\n' + JSON.stringify({ name, args }) + '\n```';
}

function writeFixtures() {
  mkdirSync(DOCS, { recursive: true });

  const brief = `# North Harbor Development - Project Brief

## Objective
Deliver a 12,000 m2 mixed-use harbour development at North Harbor for Nordurhofn Properties ehf.

## Scope
- Demolition of the existing warehouse.
- New quay edge and piled foundation.
- Two buildings: a four-storey office block and a public market hall.
- Surface water drainage and connection to the municipal network.

## Stakeholders
- Client: Nordurhofn Properties ehf. (Elin Sigurdardottir, client representative)
- Design lead: Anna Jonsdottir
- Site engineer: Jon Jonsson
- Structural consultant: Hafsteinn Bjornsson

## Technical requirements
- REQ-01: The quay edge must withstand a 50-year wave load.
- REQ-02: The office block must achieve BREEAM Excellent.
- REQ-03: All structural steel must be traceable to EN 1090 execution class 3.
- REQ-04: The market hall must have a clear internal span of at least 24 m.

## Milestones
- Concept design complete: 2026-12-15
- Planning approval: 2027-03-01
- Tender issue: 2027-06-15
- Construction start: 2027-08-01
- Practical completion: 2028-11-30

## Risks
- Ground conditions at the north quay are not fully proven; piling may be required.
- The planning authority has asked for a revised traffic assessment.
- Steel price escalation may affect the fixed-price tender.

## Decisions
- DEC-01: Adopt a steel frame for the office block (2026-10-20).
- DEC-02: Use a piled foundation at the north quay pending the ground investigation.

## Open questions
- Does the north quay require piling, and who owns the ground investigation cost?
- Is the BREEAM Excellent target contractual or aspirational?
`;

  const requirements = `# North Harbor Development - Technical Requirements

## Requirement register
| Ref | Requirement | Verification |
| --- | --- | --- |
| REQ-01 | Quay edge for a 50-year wave load | Structural calculation |
| REQ-02 | BREEAM Excellent | Certification |
| REQ-03 | EN 1090 execution class 3 for structural steel | Mill certificates |
| REQ-04 | Market hall clear span at least 24 m | Design review |

## Programme note
The tender issue date in this register is 2027-07-01. The project brief states 2027-06-15.
This is a known inconsistency and must be resolved before the tender notice is published.

## Open question
The client has not confirmed whether the ground investigation at the north quay is in our scope.
`;

  const decisions = `# North Harbor Development - Decision Log

- DEC-01 (2026-10-20): Steel frame adopted for the office block. Owner: Anna Jonsdottir.
- DEC-02 (2026-10-27): Piled foundation at the north quay pending the ground investigation. Owner: Jon Jonsson.
- DEC-03 (2026-10-27): Tender issue target moved to 2027-07-01 in the requirements register; the brief still says 2027-06-15 and needs correction.
`;

  const risks = `# North Harbor Development - Risk Register

| Risk | Likelihood | Impact | Owner |
| --- | --- | --- | --- |
| Ground conditions at the north quay delay piling | 4 | 4 | Jon Jonsson |
| Planning approval delayed by the traffic assessment | 3 | 4 | Elin Sigurdardottir |
| Steel price escalation after tender | 3 | 3 | Anna Jonsdottir |
`;

  const briefPath = join(DOCS, '01-project-brief.md');
  const requirementsPath = join(DOCS, '02-technical-requirements.md');
  const decisionsPath = join(DOCS, '03-decision-log.md');
  const risksPath = join(DOCS, '04-risk-register.md');
  writeFileSync(briefPath, brief, 'utf8');
  writeFileSync(requirementsPath, requirements, 'utf8');
  writeFileSync(decisionsPath, decisions, 'utf8');
  writeFileSync(risksPath, risks, 'utf8');

  const pdfPath = join(DOCS, '05-pdf-brief.pdf');
  const pdf = new jsPDF({ compress: false, unit: 'pt' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(11);
  const lines = [
    'North Harbor Development - PDF Brief',
    'PDF-REQ-01: The quay edge must withstand a 50-year wave load.',
    'PDF-REQ-02: The office block must achieve BREEAM Excellent.',
    'PDF-MILESTONE: Planning approval 2027-03-01.',
    'PDF-OWNER: Elin Sigurdardottir is the client representative.',
  ];
  lines.forEach((line, i) => pdf.text(line, 40, 60 + i * 20));
  writeFileSync(pdfPath, Buffer.from(pdf.output('arraybuffer')));

  return { briefPath, requirementsPath, decisionsPath, risksPath, pdfPath };
}

async function main() {
  preflight();
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(PROFILE, { recursive: true });
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  installSessionAbortGuard();

  const fakeServer = spawn(process.execPath, [join(HERE, 'fake-model-server.mjs'), String(FAKE_PORT)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await sleep(700);

  let session = null;
  try {
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: ROOT,
        GUNNARS_DB_PATH: DB_PATH,
        WEBVIEW2_USER_DATA_FOLDER: PROFILE,
        GNN_LLAMA_BASE_URL: FAKE_BASE,
      },
      label: 'new-project-1',
      mountTimeoutMs: 90000,
    });
    let driver = session.driver;
    await waitForMount(driver);
    await applyCloudFixture(driver);
    await openAtlas(driver);
    console.log(`${TAG} app mounted on isolated root ${ROOT}`);

    // ── Phase 1: create the project through Atlas ────────────────────────────
    const projectRequest =
      'Atlas, create a new engineering project called North Harbor Development. ' +
      'Set up the project structure, review the supplied project documents, identify requirements, ' +
      'create a task plan, register risks and decisions, prepare a project status report and tell me what I should do next.';
    await fakeReset();
    await fakeQueue(
      'I will create the project first.\n' +
        actionBlock('create_project', {
          name: PROJECT_NAME,
          type: 'construction',
          status: 'active',
          description: 'Mixed-use harbour development with a new quay, office block and market hall.',
        }),
      'Created North Harbor Development. I will review the documents and build the plan next.',
    );
    const turn1 = await sendTurn(driver, projectRequest, { consent: 'conversation' });
    report.turns.push({
      id: 'create-project',
      text: projectRequest,
      consents: turn1.consents,
      dispatchDelta: turn1.dispatchDelta,
      answer: turn1.answer,
    });
    check('project-turn-consent', turn1.consents.length >= 1, `${turn1.consents.length} prompt(s)`);
    check('project-turn-no-preapproval-dispatch', turn1.preApprovalDispatchCount === 0);
    const projects = await invoke(driver, 'project_list', {});
    const project = (projects || []).find((p) => p.name === PROJECT_NAME);
    report.project = project ? { id: project.id, name: project.name, lifecycle: project.lifecycle } : null;
    check('create_project-by-atlas', !!project?.id, project?.id ?? 'no row');
    check('create_project-lifecycle-active', project?.lifecycle === 'active', project?.lifecycle);
    check('create_project-scoped-description', /harbour/i.test(String(project?.description ?? '')));
    check('create_project-answer', /created/i.test(turn1.answer), turn1.answer.slice(0, 120));
    if (!project?.id) throw new Error('project was not created; the rest of the workflow cannot run');
    // The rest of the workflow is project-scoped, exactly as a PM would work:
    // open the new project, then ask Atlas about it.
    await navigateToProject(driver, project.id, PROJECT_NAME);

    const decoy = await invoke(driver, 'project_create', {
      data: { name: DECOY_NAME, status: 'active', description: 'isolation decoy' },
    });
    await invoke(driver, 'task_create', {
      data: { projectId: decoy.id, title: 'DECOY-ONLY-TASK', status: 'todo' },
    });

    // ── Phase 2: import source documents (user action) and link the notebook ─
    const files = writeFixtures();
    const kb = await invoke(driver, 'knowledgebase_create', {
      data: { name: `${PROJECT_NAME} Notebook`, description: 'Synthetic project documents for the new-project workflow' },
    });
    check('notebook-created', !!kb?.id, kb?.id ?? 'no row');
    const upload = async (filePath) => {
      const res = await invoke(driver, 'dialog_parse_and_upload_file', {
        data: { knowledgeBaseId: kb.id, filePath },
      });
      if (!res?.document?.id) throw new Error(`upload returned no document for ${filePath}`);
      return res.document;
    };
    const docs = {
      brief: await upload(files.briefPath),
      requirements: await upload(files.requirementsPath),
      decisions: await upload(files.decisionsPath),
      risks: await upload(files.risksPath),
      pdf: await upload(files.pdfPath),
    };
    await invoke(driver, 'project_link_knowledge_base', {
      projectId: project.id,
      knowledgeBaseId: kb.id,
    });
    const linked = await invoke(driver, 'project_get_linked_knowledge_bases', { id: project.id });
    const docRows = await invoke(driver, 'knowledgebase_list_documents', { id: kb.id });
    report.documents = {
      knowledgeBaseId: kb.id,
      uploaded: Object.keys(docs).length,
      linked: (linked || []).map((k) => k.id),
      documents: (docRows || []).map((d) => ({ id: d.id, name: d.name, chars: String(d.content ?? '').length })),
    };
    check('documents-uploaded', Object.values(docs).every((d) => d.id), `${Object.keys(docs).length} files`);
    check('notebook-linked-to-project', (linked || []).some((k) => k.id === kb.id));
    check('document-count', (docRows || []).length >= 5, `${(docRows || []).length} document rows`);
    check(
      'pdf-text-extracted',
      String(docs.pdf.content ?? '').includes('PDF-REQ-01'),
      String(docs.pdf.content ?? '').slice(0, 80),
    );
    check(
      'markdown-text-stored',
      String(docs.brief.content ?? '').includes('50-year wave load'),
      String(docs.brief.content ?? '').slice(0, 80),
    );

    const retrieval = await invoke(driver, 'knowledgebase_query', {
      id: kb.id,
      query: 'tender',
    });
    const retrievalText = JSON.stringify(retrieval || {});
    check(
      'retrieval-returns-both-tender-dates',
      retrievalText.includes('2027-06-15') && retrievalText.includes('2027-07-01'),
      `${(retrieval?.results ?? []).length} hit(s): ${String(retrieval?.info ?? '')}`,
    );
    check(
      'retrieval-labels-its-method',
      typeof retrieval?.info === 'string' &&
        /semantic|keyword/i.test(retrieval.info) &&
        (retrieval.info.includes('semantic') || retrieval.info.includes('keyword')),
      String(retrieval?.info ?? ''),
    );

    // ── Phase 3: Atlas reviews the documents (grounded retrieval) ─────────────
    const reviewRequest =
      'Review the supplied project documents for North Harbor Development. ' +
      'List the technical requirements and any conflicting milestone dates you find.';
    await fakeReset();
    // `search_knowledge_base` is an evidence read: the tool result IS the
    // answer, and it is what this turn asserts against. No scripted summary.
    await fakeQueue({
      model: CLOUD_MODEL,
      text:
        'Searching the project documents now.\n' +
        actionBlock('search_knowledge_base', {
          projectId: project.id,
          query: 'technical requirements milestone tender',
        }),
    });
    const turn2 = await sendTurn(driver, reviewRequest, { consent: 'conversation' });
    report.turns.push({ id: 'review-documents', text: reviewRequest, answer: turn2.answer });
    // The FOLLOW-UP request is the proof: the app put the tool result into the
    // model's next turn. A scripted model reply could say anything; the request
    // body cannot.
    report.reviewMessages = readConversationMessages(DB_PATH)
      .slice(-3)
      .map((m) => ({
        role: m?.role,
        content: String(m?.content ?? '').slice(0, 200),
        tools: Array.isArray(m?.toolCalls) ? m.toolCalls.map((t) => t?.name) : [],
      }));
    console.log(`${TAG}   review messages: ${JSON.stringify(report.reviewMessages)}`);
    check(
      'document-review-tool-executed',
      (report.reviewMessages.at(-1)?.tools || []).includes('search_knowledge_base'),
      JSON.stringify(report.reviewMessages.at(-1)?.tools ?? []),
    );
    check(
      'document-review-answer-has-both-tender-dates',
      turn2.answer.includes('2027-06-15') && turn2.answer.includes('2027-07-01'),
      turn2.answer.slice(0, 220),
    );
    check(
      'document-review-found-the-text-sources',
      /project-brief|technical-requirements|decision-log/i.test(turn2.answer),
      'the text documents were retrieved alongside the PDF chunk',
    );
    check(
      'document-review-labels-what-ran',
      /plus keyword search over text documents/i.test(turn2.answer),
      turn2.answer.slice(0, 160),
    );
    const tasksAfterReview = await invoke(driver, 'task_list', { projectId: project.id });
    check('review-wrote-nothing', (tasksAfterReview || []).length === 0);

    // ── Phase 4: tasks with owners and due dates, one per turn ────────────────
    const taskSpecs = [
      {
        title: 'Confirm the north quay ground investigation scope and cost',
        assignee: 'Jon Jonsson',
        dueDate: '2026-12-01',
      },
      {
        title: 'Resolve the tender date inconsistency between the brief and the requirements register',
        assignee: 'Anna Jonsdottir',
        dueDate: '2026-12-05',
      },
      {
        title: 'Issue the revised traffic assessment to the planning authority',
        assignee: 'Elin Sigurdardottir',
        dueDate: '2026-12-10',
      },
    ];
    for (const [index, spec] of taskSpecs.entries()) {
      await fakeReset();
      await fakeQueue(
        'Creating that task from the plan.\n' +
          actionBlock('create_task', {
            projectId: project.id,
            title: spec.title,
            description: 'Derived from the North Harbor project brief and requirements register.',
            assignee: spec.assignee,
            dueDate: spec.dueDate,
            priority: 'high',
            status: 'todo',
          }),
        `Created the task "${spec.title}" for ${spec.assignee}.`,
      );
      const request =
        `Create a task for North Harbor Development: "${spec.title}", owned by ${spec.assignee}, ` +
        `due ${spec.dueDate}.`;
      const turn = await sendTurn(driver, request, { consent: 'conversation' });
      report.turns.push({ id: `create-task-${index + 1}`, text: request, answer: turn.answer });
      const list = await invoke(driver, 'task_list', { projectId: project.id });
      const rows = (list || []).filter((t) => t.title === spec.title);
      check(`task-${index + 1}-created-once`, rows.length === 1, `${rows.length} row(s)`);
      check(`task-${index + 1}-assignee`, rows[0]?.assignee === spec.assignee, rows[0]?.assignee);
      const due = rows[0]?.dueDate;
      const dueIso = typeof due === 'number' ? new Date(due).toISOString().slice(0, 10) : String(due ?? '').slice(0, 10);
      check(`task-${index + 1}-due-date`, dueIso === spec.dueDate, dueIso);
    }

    // ── Phase 5: risk and decision registration ───────────────────────────────
    await fakeReset();
    await fakeQueue(
      'Registering the north quay ground risk.\n' +
        actionBlock('create_risk', {
          projectId: project.id,
          title: 'Ground conditions at the north quay delay piling',
          description: 'The ground investigation is incomplete; piling may be required and could delay the tender.',
          category: 'Ground conditions',
          likelihood: 4,
          impact: 4,
          status: 'open',
          owner: 'Jon Jonsson',
          mitigation: 'Complete the ground investigation before tender and carry a piling allowance.',
        }),
      'Registered the north quay ground risk.',
    );
    const riskRequest =
      'Register the risk "Ground conditions at the north quay delay piling" for North Harbor Development, ' +
      'likelihood 4, impact 4, owner Jon Jonsson, mitigation: complete the ground investigation before tender and carry a piling allowance.';
    const riskTurn = await sendTurn(driver, riskRequest, { consent: 'conversation' });
    report.turns.push({ id: 'create-risk', text: riskRequest, answer: riskTurn.answer });
    const risks = await invoke(driver, 'risk_list', { projectId: project.id });
    const riskRows = (risks || []).filter((r) => r.title === 'Ground conditions at the north quay delay piling');
    check('risk-created-once', riskRows.length === 1, `${riskRows.length} row(s)`);
    check('risk-owner', riskRows[0]?.owner === 'Jon Jonsson', riskRows[0]?.owner);
    check('risk-score', Number(riskRows[0]?.likelihood) === 4 && Number(riskRows[0]?.impact) === 4,
      `${riskRows[0]?.likelihood}/${riskRows[0]?.impact}`);

    await fakeReset();
    await fakeQueue(
      'Recording the decision.\n' +
        actionBlock('create_note', {
          projectId: project.id,
          title: 'Decision - Steel frame adopted for the office block',
          content:
            'DEC-01 (2026-10-20): Steel frame adopted for the office block. Owner: Anna Jonsdottir.\n' +
            'DEC-02 (2026-10-27): Piled foundation at the north quay pending the ground investigation. Owner: Jon Jonsson.\n' +
            'DEC-03 (2026-10-27): Tender issue target moved to 2027-07-01 in the requirements register; the brief needs correction.',
        }),
      'Recorded the decision log entry.',
    );
    const decisionRequest =
      'Record the decision that North Harbor Development adopts a steel frame for the office block, ' +
      'and note the 27 October decision to use a piled foundation at the north quay pending the ground investigation.';
    const decisionTurn = await sendTurn(driver, decisionRequest, { consent: 'conversation' });
    report.turns.push({ id: 'record-decision', text: decisionRequest, answer: decisionTurn.answer });
    const notes = await invoke(driver, 'note_list', { projectId: project.id });
    const decisionRows = (notes || []).filter((n) => /decision/i.test(String(n.title ?? '')));
    check('decision-note-created', decisionRows.length === 1, `${decisionRows.length} note(s)`);
    check(
      'decision-content-persisted',
      /Steel frame adopted/i.test(String(decisionRows[0]?.content ?? '')),
      String(decisionRows[0]?.content ?? '').slice(0, 90),
    );

    // ── Phase 6: durable project profile ──────────────────────────────────────
    await fakeReset();
    await fakeQueue(
      'Updating the project profile.\n' +
        actionBlock('update_project_profile', {
          id: project.id,
          contractType: 'Fixed-price IST 35',
          clientDisposition: 'Client wants everything in writing; Elin is the single point of contact.',
          currentPhase: 'Detailed design',
          priorityNotes: 'Protect the tender date; resolve the north quay ground risk before pricing.',
        }),
      'Updated the North Harbor project profile.',
    );
    const profileRequest =
      'Set the North Harbor Development project profile: fixed-price IST 35 contract, ' +
      'the client wants everything in writing with Elin as the single point of contact, ' +
      'current phase detailed design, and the priority is to protect the tender date and resolve the north quay ground risk before pricing.';
    const profileTurn = await sendTurn(driver, profileRequest, { consent: 'conversation' });
    report.turns.push({ id: 'project-profile', text: profileRequest, answer: profileTurn.answer });
    const projectAfterProfile = await invoke(driver, 'project_get', { id: project.id });
    let profile = null;
    try {
      const metadata =
        typeof projectAfterProfile?.metadata === 'string'
          ? JSON.parse(projectAfterProfile.metadata)
          : projectAfterProfile?.metadata;
      profile = metadata?.profile ?? null;
    } catch {
      profile = null;
    }
    check('project-profile-persisted', !!profile, JSON.stringify(profile));
    check('project-profile-contract-type', /Fixed-price/i.test(String(profile?.contractType ?? '')), profile?.contractType);
    check('project-profile-phase', /Detailed design/i.test(String(profile?.currentPhase ?? '')), profile?.currentPhase);

    // ── Phase 7: produce a real status report file, searchable ────────────────
    await fakeReset();
    const reportBody = `# North Harbor Development - Project Status Report

## Summary
Project is in detailed design. The tender date is unresolved: the brief says 2027-06-15 and the requirements register says 2027-07-01.

## Requirements
- REQ-01 Quay edge for a 50-year wave load.
- REQ-02 BREEAM Excellent.
- REQ-03 EN 1090 execution class 3.
- REQ-04 Market hall clear span at least 24 m.

## Open actions
- Confirm the north quay ground investigation scope and cost (Jon Jonsson, 2026-12-01).
- Resolve the tender date inconsistency (Anna Jonsdottir, 2026-12-05).
- Issue the revised traffic assessment (Elin Sigurdardottir, 2026-12-10).

## Risks
- Ground conditions at the north quay delay piling (likelihood 4, impact 4).

## Decisions
- DEC-01 Steel frame adopted.
- DEC-02 Piled foundation at the north quay pending ground investigation.
`;
    await fakeQueue(
      'Producing the status report now.\n' +
        actionBlock('create_document', {
          knowledgeBaseId: kb.id,
          title: 'North Harbor Development - Project Status Report',
          content: reportBody,
          format: 'md',
        }),
      'Created the North Harbor Development status report in the project library.',
    );
    const reportRequest =
      'Prepare a project status report for North Harbor Development covering the requirements, open actions, risks and decisions.';
    const reportTurn = await sendTurn(driver, reportRequest, { consent: 'conversation' });
    report.turns.push({ id: 'status-report', text: reportRequest, answer: reportTurn.answer });
    const docsAfterReport = await invoke(driver, 'knowledgebase_list_documents', { id: kb.id });
    const generated = (docsAfterReport || []).filter((d) => {
      const meta = typeof d.metadata === 'string' ? safeJson(d.metadata) : d.metadata;
      return meta?.generated === true || /status[- ]report/i.test(String(d.name ?? ''));
    });
    check('status-report-created', generated.length === 1, `${generated.length} document row(s)`);
    const generatedMeta =
      typeof generated[0]?.metadata === 'string' ? safeJson(generated[0].metadata) : generated[0]?.metadata;
    check('status-report-marked-generated', generatedMeta?.generated === true, JSON.stringify(generatedMeta));
    check(
      'status-report-file-on-disk',
      !!generatedMeta?.libraryPath && existsSync(String(generatedMeta.libraryPath)),
      String(generatedMeta?.libraryPath ?? 'no path'),
    );
    check(
      'status-report-content-stored',
      /2027-06-15|2027-07-01/i.test(String(generated[0]?.content ?? '')),
      `${String(generated[0]?.content ?? '').length} chars`,
    );
    const reportQuery = await invoke(driver, 'knowledgebase_query', {
      id: kb.id,
      query: 'detailed design',
    });
    check(
      'status-report-searchable',
      JSON.stringify(reportQuery || {}).includes('Status-Report') ||
        JSON.stringify(reportQuery || {}).includes('2027-06-15'),
      `${(reportQuery?.results ?? []).length} hit(s): ${String(reportQuery?.info ?? '')}`,
    );

    // ── Phase 8: open questions and next actions, grounded in current state ───
    const nextRequest =
      'What open questions and next actions should I address on North Harbor Development?';
    await fakeReset();
    await fakeQueue(
      'Checking the current project record first.\n' + actionBlock('list_tasks', { projectId: project.id }),
      'The open questions are the north quay piling scope and the conflicting tender dates. ' +
        'Next: confirm the ground investigation scope, resolve the tender date, and issue the revised traffic assessment.',
    );
    const nextTurn = await sendTurn(driver, nextRequest, { consent: 'conversation' });
    report.turns.push({ id: 'next-actions', text: nextRequest, answer: nextTurn.answer });
    const nextPayload = JSON.stringify(nextTurn.requests.map((r) => r.body));
    check(
      'next-actions-sees-project-tasks',
      /Confirm the north quay ground investigation/i.test(nextPayload),
      'the live task state was in the model context',
    );
    check(
      'next-actions-answer',
      /ground investigation|tender date|traffic assessment/i.test(nextTurn.answer),
      nextTurn.answer.slice(0, 160),
    );
    check('next-actions-wrote-nothing', (await invoke(driver, 'task_list', { projectId: project.id })).length === 3);

    // ── Phase 9: a refused write must not be announced as a success ───────────
    await fakeReset();
    await fakeQueue(
      'Updating that task.\n' +
        actionBlock('update_task', { title: 'Nonexistent task', status: 'done', projectId: project.id }),
      'Done - the task is marked complete.',
    );
    const refusalTurn = await sendTurn(driver, 'Mark the task "Nonexistent task" as done.', {
      consent: 'conversation',
    });
    report.turns.push({ id: 'refused-write', text: 'Mark the task "Nonexistent task" as done.', answer: refusalTurn.answer });
    const tasksAfterRefusal = await invoke(driver, 'task_list', { projectId: project.id });
    check('refused-write-changed-nothing', tasksAfterRefusal.length === 3, `${tasksAfterRefusal.length} task(s)`);
    check(
      'refused-write-not-claimed-as-done',
      /nothing was changed|no task|could not|not found|did not/i.test(refusalTurn.answer) ||
        !/^Done\b/i.test(refusalTurn.answer),
      refusalTurn.answer.slice(0, 200),
    );

    // ── Phase 10: cross-project isolation ─────────────────────────────────────
    await fakeReset();
    await fakeQueue(
      'Listing this project tasks.\n' + actionBlock('list_tasks', {}),
    );
    const isolationTurn = await sendTurn(driver, 'List the tasks in this project.', {
      consent: 'conversation',
    });
    const isolationPayload = JSON.stringify(isolationTurn.requests.map((r) => r.body));
    check(
      'isolation-real-tasks-present',
      /Confirm the north quay ground investigation/i.test(isolationPayload),
      'the real project state was in the request',
    );
    check(
      'isolation-decoy-absent',
      !isolationPayload.includes('DECOY-ONLY-TASK'),
      'no decoy row reached the provider',
    );

    // ── Phase 11: Watch and Mission while proactive monitoring is OFF ─────────
    const rfi = await invoke(driver, 'rfi_create', {
      data: {
        projectId: project.id,
        rfiNo: 'RFI-001',
        subject: 'North quay ground investigation scope',
        question: 'Is the ground investigation at the north quay in our scope?',
        status: 'submitted',
        priority: 'high',
        sentTo: 'Elin Sigurdardottir',
      },
    });
    check('rfi-fixture-created', !!rfi?.id, rfi?.id ?? 'no row');

    await fakeReset();
    await fakeQueue(
      'Setting the watch.\n' +
        actionBlock('watch_for_event', {
          projectId: project.id,
          entityName: 'RFI-001',
          eventType: 'rfi.status_changed',
          title: 'Tell me when RFI-001 changes',
          action: 'notify',
        }),
      'Saved the watch for RFI-001. Proactive monitoring is off, so it will not be evaluated until you enable it.',
    );
    const watchTurn = await sendTurn(driver, 'Tell me when RFI-001 changes.', { consent: 'conversation' });
    report.turns.push({ id: 'watch', text: 'Tell me when RFI-001 changes.', answer: watchTurn.answer });
    const watchRows = await invoke(driver, 'scheduled_intent_list', { projectId: project.id });
    const watch = (watchRows || []).find((r) => r.triggerKind === 'event' || r.trigger_kind === 'event');
    check('watch-persisted', !!watch, `${(watchRows || []).length} commitment row(s)`);
    check(
      'watch-not-claimed-active',
      /monitoring is off|not be evaluated|saved/i.test(watchTurn.answer),
      watchTurn.answer.slice(0, 160),
    );

    await fakeReset();
    await fakeQueue(
      'Taking the responsibility.\n' +
        actionBlock('create_mission', {
          projectId: project.id,
          missionType: 'rfi_resolution',
          objective: 'RFI-001 answered before the tender',
          entityName: 'RFI-001',
        }),
      'Saved the Mission. Proactive monitoring is off, so it is not being evaluated yet.',
    );
    const missionRequest = 'Follow RFI-001 through until it is answered.';
    const missionTurn = await sendTurn(driver, missionRequest, { consent: 'conversation' });
    report.turns.push({ id: 'mission', text: missionRequest, answer: missionTurn.answer });
    const missionRows = await invoke(driver, 'scheduled_intent_list', { projectId: project.id });
    const mission = (missionRows || []).find((r) => r.triggerKind === 'commitment' || r.trigger_kind === 'commitment' || r.commitmentKind === 'mission' || r.commitment_kind === 'mission');
    check('mission-persisted', !!mission, `${(missionRows || []).length} commitment row(s)`);
    check(
      'mission-not-claimed-active',
      /monitoring is off|not being evaluated|saved/i.test(missionTurn.answer),
      missionTurn.answer.slice(0, 160),
    );

    // ── Phase 12: restart and recover the project, history and commitments ────
    const beforeRestart = {
      tasks: (await invoke(driver, 'task_list', { projectId: project.id })).length,
      risks: (await invoke(driver, 'risk_list', { projectId: project.id })).length,
      notes: (await invoke(driver, 'note_list', { projectId: project.id })).length,
      docs: (await invoke(driver, 'knowledgebase_list_documents', { id: kb.id })).length,
      commitments: (await invoke(driver, 'scheduled_intent_list', { projectId: project.id })).length,
    };
    const durableBefore = readLatestAssistant(DB_PATH);

    await session.stop();
    session = null;
    await sleep(1200);
    session = await openTauriSession({
      appExe: APP_EXE,
      tauriDriverPath: TAURI_DRIVER,
      msedgedriverPath: MSEDGEDRIVER,
      env: {
        GUNNARS_DATA_DIR: ROOT,
        GUNNARS_DB_PATH: DB_PATH,
        WEBVIEW2_USER_DATA_FOLDER: PROFILE,
        GNN_LLAMA_BASE_URL: FAKE_BASE,
      },
      label: 'new-project-2',
      mountTimeoutMs: 90000,
    });
    driver = session.driver;
    await waitForMount(driver);
    await openAtlas(driver);
    await navigateToProject(driver, project.id, PROJECT_NAME);

    const afterRestart = {
      project: await invoke(driver, 'project_get', { id: project.id }),
      tasks: (await invoke(driver, 'task_list', { projectId: project.id })).length,
      risks: (await invoke(driver, 'risk_list', { projectId: project.id })).length,
      notes: (await invoke(driver, 'note_list', { projectId: project.id })).length,
      docs: (await invoke(driver, 'knowledgebase_list_documents', { id: kb.id })).length,
      commitments: (await invoke(driver, 'scheduled_intent_list', { projectId: project.id })).length,
    };
    check('restart-project-recovered', afterRestart.project?.name === PROJECT_NAME, afterRestart.project?.name);
    check('restart-counts-unchanged',
      afterRestart.tasks === beforeRestart.tasks &&
        afterRestart.risks === beforeRestart.risks &&
        afterRestart.notes === beforeRestart.notes &&
        afterRestart.docs === beforeRestart.docs &&
        afterRestart.commitments === beforeRestart.commitments,
      JSON.stringify({ beforeRestart, afterRestart: { ...afterRestart, project: undefined } }));
    const durableAfter = readLatestAssistant(DB_PATH);
    check(
      'restart-conversation-durable',
      !!durableBefore?.content &&
        !!durableAfter?.content &&
        durableAfter.content.length > 0,
      `before=${String(durableBefore?.content ?? '').slice(0, 60)} after=${String(durableAfter?.content ?? '').slice(0, 60)}`,
    );

    await fakeReset();
    await fakeQueue(
      'Checking the recovered project record.\n' + actionBlock('list_tasks', { projectId: project.id }),
    );
    const recallTurn = await sendTurn(driver, 'What is the current status of North Harbor Development?', {
      consent: 'conversation',
    });
    report.turns.push({ id: 'post-restart-recall', text: 'What is the current status of North Harbor Development?', answer: recallTurn.answer });
    const recallPayload = JSON.stringify(recallTurn.requests.map((r) => r.body));
    check(
      'post-restart-context-grounded',
      /Tasks:\s*3\b/i.test(recallTurn.answer) && /North Harbor Development/i.test(recallTurn.answer),
      recallTurn.answer.slice(0, 220),
    );
    check(
      'post-restart-decoy-absent',
      !recallPayload.includes('DECOY-ONLY-TASK'),
      'no decoy row leaked into the recovered context',
    );
    check(
      'post-restart-commitments-still-saved',
      !/monitoring is running|watching now|is being evaluated/i.test(recallTurn.answer),
      recallTurn.answer.slice(0, 160),
    );

    // ── Phase 13: explicit Local mode makes no cloud request ──────────────────
    await applyLocalFixture(driver);
    await openAtlas(driver);
    await navigateToProject(driver, project.id, PROJECT_NAME);
    const localText = 'List the tasks in this project.';
    await fakeReset();
    await fakeQueue(
      {
        model: LOCAL_MODEL,
        text: 'Local check: the project has three open tasks.\n' + actionBlock('list_tasks', { projectId: project.id }),
      },
      { model: LOCAL_MODEL, text: 'Local check: the project has three open tasks.' },
    );
    const beforeLocal = (await fakeRequests()).length;
    const localTurn = await sendTurn(driver, localText, { consent: 'deny' });
    const afterLocalRequests = await fakeRequests();
    report.turns.push({ id: 'explicit-local', text: localText, answer: localTurn.answer });
    check('local-no-consent-prompt', localTurn.consents.length === 0, `${localTurn.consents.length} prompt(s)`);
    check(
      'local-no-cloud-dispatch',
      afterLocalRequests.filter((r) => r.body?.model === CLOUD_MODEL).length === 0,
      'no cloud-model request was made',
    );
    check('local-turn-ran', afterLocalRequests.length > beforeLocal, `${afterLocalRequests.length} local request(s)`);

    report.verdict = failures.length === 0 ? 'NEW PROJECT WORKFLOW ACCEPTED' : 'NEW PROJECT WORKFLOW HAS FAILURES';
  } catch (error) {
    report.verdict = 'NEW PROJECT WORKFLOW FAILED';
    report.error = String(error?.stack ?? error);
    console.error(`${TAG} FATAL: ${String(error?.stack ?? error)}`);
    throw error;
  } finally {
    report.finishedAt = new Date().toISOString();
    report.assertions = assertionCount;
    report.passed = report.checks.filter((c) => c.ok).length;
    report.failed = report.checks.filter((c) => !c.ok).length;
    report.failures = failures;
    try {
      writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    } catch {
      /* evidence best effort */
    }
    try {
      if (session) await session.stop();
    } catch {
      /* noop */
    }
    try {
      fakeServer.kill();
    } catch {
      /* noop */
    }
    try {
      rmSync(ROOT, { recursive: true, force: true });
    } catch {
      /* noop */
    }
  }
}

main()
  .then(() => {
    console.log(`\n${TAG} PASSED - ${report.passed}/${assertionCount} assertions`);
    console.log(`${TAG} report: ${REPORT_PATH}`);
    process.exit(report.failed === 0 ? 0 : 1);
  })
  .catch((error) => {
    console.error(`\n${TAG} FAILED: ${error?.message ?? error}`);
    process.exit(1);
  });
