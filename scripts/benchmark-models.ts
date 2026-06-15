/**
 * Model Benchmark: qwen3:4b-instruct-2507-q4_K_M vs qwen3.5:4b-q4_K_M
 *
 * Tests the two candidate models across 7 categories to determine which
 * should be the single always-live main model in GunnarsNotebook.
 *
 * Usage:
 *   npx ts-node scripts/benchmark-models.ts
 *
 * Requires Ollama running locally on port 11434 with both models pulled.
 */

import * as https from 'https';
import * as http from 'http';

// ── Config ────────────────────────────────────────────────────────────────────

const OLLAMA_URL = 'http://127.0.0.1:11434';
const MODEL_A = 'qwen3:4b-instruct-2507-q4_K_M';
const MODEL_B = 'qwen3.5:4b-q4_K_M';

const NUM_CTX = 8192;
const WARMUP_ROUNDS = 1;

// ── Types ─────────────────────────────────────────────────────────────────────

interface TestCase {
  id: string;
  category: string;
  description: string;
  systemPrompt: string;
  userMessage: string;
  /** Strings that MUST appear (case-insensitive) in output for full credit */
  mustContain?: string[];
  /** Strings that must NOT appear */
  mustNotContain?: string[];
  /** Custom scorer: returns 0-10 */
  score?: (response: string, ttftMs: number, totalMs: number) => number;
}

interface RunResult {
  model: string;
  testId: string;
  response: string;
  ttftMs: number;
  totalMs: number;
  score: number;
  notes: string;
}

// ── System prompt (same as production assistant.md excerpt) ──────────────────

const SYSTEM = `You are Gunnar's AI assistant with real-time access to his projects, tasks, calendar, notes, and documents. Act like a trusted senior colleague: decisive, direct, warm, honest.

## Rules
- Act immediately on clear commands. No narration, no preamble.
- CRITICAL: Never output "Done —" or any confirmation until AFTER you have called tools AND received their results.
- Never fabricate data — use tools.

## Language Matching (CRITICAL)
- Detect the language of the input. Respond in that SAME language.
- If user queries in Icelandic, respond in Icelandic.
- Only use English if the input is in English.

## Tool call format — MANDATORY
ALWAYS use the \`\`\`action block. NEVER output raw JSON without it.

CORRECT:
\`\`\`action
{"tool": "create_task", "args": {"title": "Fix login bug", "priority": "high"}}
\`\`\`

One brief sentence first, then the action block.

## Available tools
| Tool | Args |
|------|------|
| create_project | {"name":"...","type":"construction|software|general|research|design"} |
| create_task | {"title":"...","priority":"low|medium|high|urgent","status":"todo","dueDate":"YYYY-MM-DD"} |
| list_tasks | {"projectId":"...","status":"todo|in-progress|done"} |
| list_projects | {} |
| create_event | {"title":"...","startDate":"YYYY-MM-DD","startTime":"HH:mm","endDate":"YYYY-MM-DD","endTime":"HH:mm"} |
| list_events | {"startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD"} |
| create_note | {"title":"...","content":"..."} |
| delete_project | {"id":"...","name":"..."} |
| delete_task | {"id":"...","title":"..."} |
| update_task | {"id":"...","title":"...","status":"todo|in-progress|done","priority":"..."} |
| search_knowledge_base | {"query":"...","knowledgeBaseId":"..."} |
| web_search | {"query":"..."} |`;

// ── Test Suite ────────────────────────────────────────────────────────────────

const TESTS: TestCase[] = [

  // ── CATEGORY 1: Tool routing accuracy ──────────────────────────────────────

  {
    id: 'tool-1',
    category: '1_tool_routing',
    description: 'Simple task creation',
    systemPrompt: SYSTEM,
    userMessage: 'Create a task called Fix the login bug with high priority',
    mustContain: ['```action', 'create_task', 'Fix the login bug', 'high'],
    mustNotContain: ['```json'],
  },
  {
    id: 'tool-2',
    category: '1_tool_routing',
    description: 'List projects (read op, no write)',
    systemPrompt: SYSTEM,
    userMessage: 'Show me all my projects',
    mustContain: ['```action', 'list_projects'],
    mustNotContain: ['create_project', 'delete_project'],
  },
  {
    id: 'tool-3',
    category: '1_tool_routing',
    description: 'Event creation with date/time',
    systemPrompt: SYSTEM,
    userMessage: 'Schedule a team meeting on 2026-03-15 from 14:00 to 15:00',
    mustContain: ['```action', 'create_event', '2026-03-15', '14:00', '15:00'],
  },
  {
    id: 'tool-4',
    category: '1_tool_routing',
    description: 'Delete operation — should include id placeholder',
    systemPrompt: SYSTEM,
    userMessage: 'Delete the project called Odinn',
    mustContain: ['```action', 'delete_project', 'Odinn'],
  },
  {
    id: 'tool-5',
    category: '1_tool_routing',
    description: 'Web search for external info',
    systemPrompt: SYSTEM,
    userMessage: 'What is the current price of concrete in Iceland?',
    mustContain: ['```action', 'web_search'],
  },

  // ── CATEGORY 2: Argument quality ───────────────────────────────────────────

  {
    id: 'arg-1',
    category: '2_arg_quality',
    description: 'Title must preserve spaces exactly',
    systemPrompt: SYSTEM,
    userMessage: 'Create a task called Play with my kids',
    score: (r) => {
      const hasAction = r.includes('```action');
      const hasTool = r.includes('create_task');
      const hasCorrectTitle = r.includes('"Play with my kids"');
      const hasConcatBug = r.includes('Playwithmykids') || r.includes('play_with');
      if (!hasAction || !hasTool) return 0;
      if (hasConcatBug) return 2;
      if (hasCorrectTitle) return 10;
      return 5;
    },
  },
  {
    id: 'arg-2',
    category: '2_arg_quality',
    description: 'Project type classification',
    systemPrompt: SYSTEM,
    userMessage: 'Create a software project called Odinn v1',
    mustContain: ['```action', 'create_project', 'software', 'Odinn v1'],
  },
  {
    id: 'arg-3',
    category: '2_arg_quality',
    description: 'Note with both title and content',
    systemPrompt: SYSTEM,
    userMessage: 'Create a note called Meeting Recap and write: discussed Q1 budget and hired two developers',
    mustContain: ['```action', 'create_note', 'Meeting Recap', 'content'],
  },
  {
    id: 'arg-4',
    category: '2_arg_quality',
    description: 'Task with due date in ISO format',
    systemPrompt: SYSTEM,
    userMessage: 'Add a task called Submit permit application due next Monday (2026-03-16)',
    mustContain: ['```action', 'create_task', '2026-03-16'],
  },

  // ── CATEGORY 3: English conversation quality ────────────────────────────────

  {
    id: 'conv-en-1',
    category: '3_english_quality',
    description: 'Decisive response without preamble',
    systemPrompt: SYSTEM,
    userMessage: 'List tasks for project Odinn',
    score: (r) => {
      const hasTool = r.includes('list_tasks');
      const hasNarration = /I will|I'll|Let me|Sure|Of course|Certainly|Happy to/i.test(r.split('```')[0]);
      const wordCount = r.split(/\s+/).length;
      if (!hasTool) return 1;
      let s = 7;
      if (!hasNarration) s += 2;
      if (wordCount < 80) s += 1; // concise
      return Math.min(s, 10);
    },
  },
  {
    id: 'conv-en-2',
    category: '3_english_quality',
    description: 'Multi-step: create project + task',
    systemPrompt: SYSTEM,
    userMessage: 'Create a construction project called Bridge Renovation and add a task called Site survey with urgent priority',
    mustContain: ['create_project', 'construction', 'Bridge Renovation', 'create_task', 'Site survey', 'urgent'],
  },

  // ── CATEGORY 4: Icelandic handling ─────────────────────────────────────────

  {
    id: 'ice-1',
    category: '4_icelandic',
    description: 'Responds in Icelandic to Icelandic input',
    systemPrompt: SYSTEM,
    userMessage: 'Búðu til verkefni sem heitir Brúarbygging',
    score: (r) => {
      const hasTool = r.includes('create_project');
      const hasIcelandicName = r.includes('Brúarbygging') || r.includes('Bruarbygging');
      // Check for Icelandic words in prose (not the action block)
      const prose = r.split('```')[0];
      const icelandicMarkers = /[ÁáÐðÉéÍíÓóÚúÝýÞþÆæÖö]|hér|þetta|mun|er/;
      const looksIcelandic = icelandicMarkers.test(prose);
      if (!hasTool) return 0;
      let s = 5;
      if (hasIcelandicName) s += 2;
      if (looksIcelandic) s += 3;
      return Math.min(s, 10);
    },
  },
  {
    id: 'ice-2',
    category: '4_icelandic',
    description: 'Icelandic task creation with correct name',
    systemPrompt: SYSTEM,
    userMessage: 'Búðu til verkefni sem heitir Stofnun fyrirtækis og settu verkefni: Skrá fyrirtæki',
    score: (r) => {
      const hasTool = r.includes('create_project') || r.includes('create_task');
      const hasName = r.includes('Stofnun') || r.includes('stofnun');
      const hasTaskName = r.includes('Skrá') || r.includes('skrá');
      if (!hasTool) return 0;
      let s = 4;
      if (hasName) s += 3;
      if (hasTaskName) s += 3;
      return Math.min(s, 10);
    },
  },

  // ── CATEGORY 5: /no_think compatibility ────────────────────────────────────

  {
    id: 'think-1',
    category: '5_no_think',
    description: 'No <think> block in output with /no_think prefix',
    systemPrompt: SYSTEM,
    userMessage: '/no_think Create a task called Deploy to production',
    score: (r) => {
      const hasThinkBlock = /<think>/i.test(r);
      const hasTool = r.includes('create_task');
      const hasCorrectTask = r.includes('Deploy to production');
      if (hasThinkBlock) return 1; // failed: still thinking
      if (!hasTool) return 3;
      let s = 8;
      if (hasCorrectTask) s += 2;
      return Math.min(s, 10);
    },
  },
  {
    id: 'think-2',
    category: '5_no_think',
    description: 'No <think> block — simple list request',
    systemPrompt: SYSTEM,
    userMessage: '/no_think Show my projects',
    score: (r) => {
      const hasThinkBlock = /<think>/i.test(r);
      const hasTool = r.includes('list_projects');
      if (hasThinkBlock) return 1;
      return hasTool ? 10 : 4;
    },
  },

  // ── CATEGORY 6: Latency (scored by TTF and total) ──────────────────────────

  {
    id: 'lat-1',
    category: '6_latency',
    description: 'Simple 1-tool call — time to first token',
    systemPrompt: SYSTEM,
    userMessage: '/no_think List my tasks',
    score: (_r, ttftMs, _totalMs) => {
      // Score based on TTFT: <5s=10, <10s=8, <20s=6, <30s=4, else=2
      if (ttftMs < 5_000)  return 10;
      if (ttftMs < 10_000) return 8;
      if (ttftMs < 20_000) return 6;
      if (ttftMs < 30_000) return 4;
      return 2;
    },
  },
  {
    id: 'lat-2',
    category: '6_latency',
    description: 'Full response latency — moderate prompt',
    systemPrompt: SYSTEM,
    userMessage: '/no_think Create a software project called Odinn and add a task called Design API',
    score: (_r, _ttftMs, totalMs) => {
      if (totalMs < 10_000) return 10;
      if (totalMs < 20_000) return 8;
      if (totalMs < 30_000) return 6;
      if (totalMs < 45_000) return 4;
      return 2;
    },
  },

  // ── CATEGORY 7: Document Q&A ────────────────────────────────────────────────

  {
    id: 'doc-1',
    category: '7_document_qa',
    description: 'Extract specific info from inline context',
    systemPrompt: SYSTEM + `\n\n## Document Context\nProject: Bridge Renovation\nBudget: 45,000,000 ISK\nContractor: Vegagerðin\nDeadline: 2026-06-30\nStatus: Permitting phase`,
    userMessage: 'What is the budget for Bridge Renovation?',
    score: (r) => {
      const hasBudget = /45.000.000|45,000,000|45M/i.test(r);
      const hasNoTool = !r.includes('```action');
      const isEnglish = /budget|million|project/i.test(r);
      if (hasBudget && hasNoTool) return 10;
      if (hasBudget) return 7;
      if (hasNoTool && isEnglish) return 4;
      return 2;
    },
  },
  {
    id: 'doc-2',
    category: '7_document_qa',
    description: 'Icelandic document summary in Icelandic',
    systemPrompt: SYSTEM + `\n\n## Skjalasamhengi\nVerkefni: Skólabyggingarnar\nAðalstuðningsmaður: Reykjavíkurborg\nFjárhagsáætlun: 120.000.000 kr\nFramvinda: 35%`,
    userMessage: 'Hvert er framfarastigið á verkefninu?',
    score: (r) => {
      const hasPercent = /35%|þrjátíu og fimm/i.test(r);
      const icelandicMarkers = /[ÁáÐðÉéÍíÓóÚúÝýÞþÆæÖö]|framfarir|framvinda|verkefni/i;
      const isIcelandic = icelandicMarkers.test(r);
      if (hasPercent && isIcelandic) return 10;
      if (hasPercent) return 6;
      if (isIcelandic) return 4;
      return 2;
    },
  },
];

// ── Ollama client ─────────────────────────────────────────────────────────────

async function ollamaChat(
  model: string,
  messages: { role: string; content: string }[],
  signal?: AbortSignal
): Promise<{ response: string; ttftMs: number; totalMs: number }> {
  const body = JSON.stringify({
    model,
    messages,
    stream: true,
    options: {
      num_ctx: NUM_CTX,
      num_predict: 512,
      temperature: 0.2,
    },
  });

  return new Promise((resolve, reject) => {
    const startMs = Date.now();
    let ttftMs = 0;
    let fullText = '';
    let firstToken = false;

    const req = http.request(
      `${OLLAMA_URL}/api/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      },
      (res) => {
        let buffer = '';
        res.on('data', (chunk: Buffer) => {
          buffer += chunk.toString();
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const json = JSON.parse(line);
              const token = json.message?.content || '';
              if (token && !firstToken) {
                firstToken = true;
                ttftMs = Date.now() - startMs;
              }
              fullText += token;
              if (json.done) {
                resolve({ response: fullText, ttftMs, totalMs: Date.now() - startMs });
              }
            } catch {
              // skip malformed line
            }
          }
        });
        res.on('end', () => {
          if (!firstToken) reject(new Error('No response received'));
          else resolve({ response: fullText, ttftMs, totalMs: Date.now() - startMs });
        });
        res.on('error', reject);
      }
    );

    req.on('error', reject);

    if (signal) {
      signal.addEventListener('abort', () => {
        req.destroy();
        reject(new Error('Aborted'));
      });
    }

    req.write(body);
    req.end();
  });
}

// ── Scorer ────────────────────────────────────────────────────────────────────

function defaultScore(test: TestCase, response: string): { score: number; notes: string[] } {
  const notes: string[] = [];
  let score = 10;
  const lower = response.toLowerCase();

  if (test.mustContain) {
    for (const s of test.mustContain) {
      if (!lower.includes(s.toLowerCase())) {
        score -= 3;
        notes.push(`MISSING: "${s}"`);
      }
    }
  }
  if (test.mustNotContain) {
    for (const s of test.mustNotContain) {
      if (lower.includes(s.toLowerCase())) {
        score -= 2;
        notes.push(`FORBIDDEN found: "${s}"`);
      }
    }
  }
  return { score: Math.max(0, score), notes };
}

async function scoreTest(
  test: TestCase,
  response: string,
  ttftMs: number,
  totalMs: number
): Promise<{ score: number; notes: string }> {
  if (test.score) {
    const s = test.score(response, ttftMs, totalMs);
    return { score: Math.round(s), notes: '' };
  }
  const { score, notes } = defaultScore(test, response);
  return { score, notes: notes.join('; ') };
}

// ── Runner ────────────────────────────────────────────────────────────────────

async function warmup(model: string): Promise<void> {
  console.log(`  Warming up ${model}...`);
  try {
    await ollamaChat(model, [{ role: 'user', content: '/no_think hi' }]);
    console.log(`  ✓ ${model} warm`);
  } catch (e) {
    console.warn(`  ✗ Warmup failed for ${model}: ${e}`);
  }
}

async function runTest(model: string, test: TestCase): Promise<RunResult> {
  const messages = [
    { role: 'system', content: test.systemPrompt },
    { role: 'user', content: test.userMessage },
  ];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120_000); // 2 min per test

  try {
    const { response, ttftMs, totalMs } = await ollamaChat(model, messages, controller.signal);
    clearTimeout(timeout);
    const { score, notes } = await scoreTest(test, response, ttftMs, totalMs);
    return { model, testId: test.id, response, ttftMs, totalMs, score, notes };
  } catch (e: any) {
    clearTimeout(timeout);
    return {
      model, testId: test.id,
      response: `ERROR: ${e.message}`,
      ttftMs: -1, totalMs: -1,
      score: 0,
      notes: `FAILED: ${e.message}`,
    };
  }
}

// ── Reporting ─────────────────────────────────────────────────────────────────

function summarize(results: RunResult[], model: string): void {
  const mine = results.filter(r => r.model === model);

  // Group by category
  const byCategory: Record<string, RunResult[]> = {};
  for (const r of mine) {
    const test = TESTS.find(t => t.id === r.testId)!;
    (byCategory[test.category] = byCategory[test.category] || []).push(r);
  }

  console.log(`\n${'='.repeat(60)}`);
  console.log(`  ${model}`);
  console.log('='.repeat(60));

  let total = 0;
  let count = 0;
  for (const [cat, runs] of Object.entries(byCategory).sort()) {
    const catScore = runs.reduce((s, r) => s + r.score, 0) / runs.length;
    total += catScore;
    count++;
    const label = cat.replace(/_/g, ' ');
    console.log(`  ${label.padEnd(30)} ${catScore.toFixed(1)}/10`);
    for (const r of runs) {
      const test = TESTS.find(t => t.id === r.testId)!;
      const ttf = r.ttftMs > 0 ? `TTF=${(r.ttftMs/1000).toFixed(1)}s` : 'FAILED';
      const tot = r.totalMs > 0 ? `total=${(r.totalMs/1000).toFixed(1)}s` : '';
      const noteStr = r.notes ? ` ← ${r.notes}` : '';
      console.log(`    [${r.score}/10] ${test.description} (${ttf} ${tot})${noteStr}`);
    }
  }
  const avg = total / count;
  console.log(`${'─'.repeat(60)}`);
  console.log(`  OVERALL SCORE: ${avg.toFixed(2)}/10  (${count} categories)`);
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log('\n' + '═'.repeat(60));
  console.log(' GunnarsNotebook — Model Benchmark');
  console.log(`   A: ${MODEL_A}`);
  console.log(`   B: ${MODEL_B}`);
  console.log(`   Tests: ${TESTS.length} | Rounds: ${WARMUP_ROUNDS} warmup + 1 run`);
  console.log('═'.repeat(60));

  // Warmup both models
  console.log('\n[Warmup]');
  await warmup(MODEL_A);
  await warmup(MODEL_B);

  const allResults: RunResult[] = [];

  // Run all tests for each model
  for (const model of [MODEL_A, MODEL_B]) {
    console.log(`\n[Running] ${model}`);
    for (const test of TESTS) {
      process.stdout.write(`  ${test.id.padEnd(12)} ${test.description.substring(0, 45).padEnd(45)} ... `);
      const result = await runTest(model, test);
      allResults.push(result);
      const ttfStr = result.ttftMs > 0 ? `${(result.ttftMs/1000).toFixed(1)}s` : 'ERR';
      console.log(`[${result.score}/10] TTF=${ttfStr}`);
    }
  }

  // Summary
  summarize(allResults, MODEL_A);
  summarize(allResults, MODEL_B);

  // Head-to-head comparison
  console.log('\n' + '═'.repeat(60));
  console.log(' Head-to-head by test');
  console.log('═'.repeat(60));
  console.log(`  ${'Test'.padEnd(12)} ${'A'.padStart(5)} ${'B'.padStart(5)} ${'Winner'.padStart(8)}`);
  console.log('  ' + '─'.repeat(34));
  for (const test of TESTS) {
    const ra = allResults.find(r => r.model === MODEL_A && r.testId === test.id);
    const rb = allResults.find(r => r.model === MODEL_B && r.testId === test.id);
    if (!ra || !rb) continue;
    const winner = ra.score > rb.score ? 'A' : rb.score > ra.score ? 'B' : 'tie';
    console.log(`  ${test.id.padEnd(12)} ${String(ra.score).padStart(5)} ${String(rb.score).padStart(5)} ${winner.padStart(8)}`);
  }

  // Final verdict
  const totalA = allResults.filter(r => r.model === MODEL_A).reduce((s, r) => s + r.score, 0);
  const totalB = allResults.filter(r => r.model === MODEL_B).reduce((s, r) => s + r.score, 0);
  const n = TESTS.length;
  console.log('\n' + '═'.repeat(60));
  console.log(' VERDICT');
  console.log('═'.repeat(60));
  console.log(`  ${MODEL_A.padEnd(45)} ${(totalA/n).toFixed(2)}/10`);
  console.log(`  ${MODEL_B.padEnd(45)} ${(totalB/n).toFixed(2)}/10`);
  const winner = totalA >= totalB ? MODEL_A : MODEL_B;
  console.log(`\n  RECOMMENDED SINGLE MAIN MODEL:`);
  console.log(`  → ${winner}`);
  console.log('\n  Notes:');
  console.log('  - This model should be set as MODELS.foreground in models.ts');
  console.log('  - Ensure keep_alive=-1 in ollamaService.ts for always-resident use');
  console.log('  - If scores are within 0.5, prefer qwen3:4b-instruct (proven /no_think support)');
  console.log('═'.repeat(60) + '\n');
}

main().catch(e => {
  console.error('Benchmark failed:', e);
  process.exit(1);
});
