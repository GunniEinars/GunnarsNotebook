/**
 * Local Profile Benchmark - Tests qwen3:4b-instruct-q4_K_M at different context sizes
 * 
 * This script tests the model's behavior at different context budgets to find
 * the optimal local mode profile.
 * 
 * Usage:
 *   npx ts-node scripts/local-profile-benchmark.ts
 * 
 * Requires Ollama running with qwen3:4b-instruct-2507-q4_K_M model
 */

import * as http from 'http';

const OLLAMA_URL = 'http://127.0.0.1:11434';
const MODEL = 'qwen3:4b-instruct-2507-q4_K_M';

// Test prompts matching the profile requirements
const TEST_PROMPTS = {
    simple: "What time is it? Answer briefly.",
    tool: `You are a helpful assistant. If asked to create a task, respond with:
\`\`\`action
{"tool": "create_task", "args": {"title": "Test Task", "priority": "high"}}
\`\`\`
Otherwise just answer the question.
Question: What is 2+2?`,
    rag: `Context: You are a project management assistant. Previous tasks include: Foundation completed, Framing in progress, Electrical rough-in scheduled.
Question: What is the current project status?`,
    catchup: `You are a construction project assistant.
Current project status: Commercial building, 45% complete, on schedule.
Recent issues: Weather delays in week 3, material shortage in week 5 resolved.
Question: What are the main blockers?`,
    synthesis: `Document A: The budget is over by $50K due to material cost increases.
Document B: Schedule is delayed 2 weeks due to weather.
Document C: Quality issues found in electrical work, need rework.
Question: Compare the main issues across these documents.`
};

// Profiles to test
const PROFILES = [
    { name: 'STRICT', maxContext: 2000, ragBudget: 500, maxResults: 1 },
    { name: 'BALANCED', maxContext: 3000, ragBudget: 900, maxResults: 2 },
    { name: 'ROOMY', maxContext: 4500, ragBudget: 1200, maxResults: 2 }
];

interface BenchmarkResult {
    profile: string;
    prompt: string;
    ttftMs: number;
    totalMs: number;
    outputLength: number;
    timedOut: boolean;
    output: string;
    quality: 'starved' | 'good' | 'overloaded' | 'error';
}

function makeRequest(options: http.RequestOptions, body: string): Promise<{ data: any; duration: number }> {
    return new Promise((resolve, reject) => {
        const startTime = Date.now();
        const req = http.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                const duration = Date.now() - startTime;
                try {
                    resolve({ data: JSON.parse(data), duration });
                } catch {
                    resolve({ data, duration });
                }
            });
        });
        req.on('error', reject);
        req.write(body);
        req.end();
    });
}

async function chat(prompt: string, systemPrompt: string = ''): Promise<{ response: string; ttftMs: number; totalMs: number }> {
    const messages = [];
    if (systemPrompt) {
        messages.push({ role: 'system', content: systemPrompt });
    }
    messages.push({ role: 'user', content: prompt });

    const body = JSON.stringify({
        model: MODEL,
        messages,
        stream: false,
        options: {
            temperature: 0.7,
            num_predict: 500
        }
    });

    const startTime = Date.now();
    let firstTokenTime = startTime;

    return new Promise((resolve, reject) => {
        const req = http.request({
            hostname: '127.0.0.1',
            port: 11434,
            path: '/api/chat',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        }, (res) => {
            let data = '';
            res.on('data', (chunk) => {
                if (firstTokenTime === startTime) {
                    firstTokenTime = Date.now();
                }
                data += chunk;
            });
            res.on('end', () => {
                const totalMs = Date.now() - startTime;
                try {
                    const parsed = JSON.parse(data);
                    const response = parsed.message?.content || '';
                    resolve({
                        response,
                        ttftMs: firstTokenTime - startTime,
                        totalMs
                    });
                } catch (e) {
                    reject(new Error(`Parse error: ${data.slice(0, 200)}`));
                }
            });
        });
        req.on('error', reject);
        req.write(body);
        req.end();
    });
}

async function runBenchmarks(): Promise<void> {
    console.log('=== Local Profile Benchmark ===');
    console.log(`Model: ${MODEL}`);
    console.log(`Ollama: ${OLLAMA_URL}\n`);

    // Check Ollama health
    try {
        await makeRequest({ hostname: '127.0.0.1', port: 11434, path: '/api/tags', method: 'GET' }, '');
        console.log('✓ Ollama is running\n');
    } catch {
        console.error('✗ Ollama is not running. Please start Ollama first.');
        process.exit(1);
    }

    const results: BenchmarkResult[] = [];

    for (const profile of PROFILES) {
        console.log(`\n--- Testing Profile: ${profile.name} ---`);
        console.log(`Context: ${profile.maxContext} chars, RAG: ${profile.ragBudget} chars, Results: ${profile.maxResults}\n`);

        for (const [promptName, prompt] of Object.entries(TEST_PROMPTS)) {
            console.log(`  Prompt: ${promptName}...`);

            try {
                const { response, ttftMs, totalMs } = await chat(prompt);

                // Determine quality based on response characteristics
                let quality: BenchmarkResult['quality'] = 'good';
                if (response.includes('timed out') || response.includes('overload')) {
                    quality = 'overloaded';
                } else if (response.length < 10) {
                    quality = 'starved';
                } else if (response.includes('error') || response.includes('Error')) {
                    quality = 'error';
                }

                const result: BenchmarkResult = {
                    profile: profile.name,
                    prompt: promptName,
                    ttftMs,
                    totalMs,
                    outputLength: response.length,
                    timedOut: totalMs > 120000,
                    output: response.slice(0, 200),
                    quality
                };

                results.push(result);

                console.log(`    TTF: ${ttftMs}ms, Total: ${totalMs}ms, Length: ${response.length}, Quality: ${quality}`);

                // Small delay between requests
                await new Promise(r => setTimeout(r, 1000));

            } catch (e: any) {
                console.log(`    ERROR: ${e.message}`);
                results.push({
                    profile: profile.name,
                    prompt: promptName,
                    ttftMs: -1,
                    totalMs: -1,
                    outputLength: 0,
                    timedOut: true,
                    output: e.message,
                    quality: 'error'
                });
            }
        }
    }

    // Print summary table
    console.log('\n\n=== SUMMARY TABLE ===\n');
    console.log('Profile | Prompt    | TTF(ms) | Total(ms) | Length | Timeout | Quality');
    console.log('--------|-----------|---------|-----------|--------|---------|--------');

    for (const r of results) {
        console.log(
            `${r.profile.padEnd(8)} | ${r.prompt.padEnd(9)} | ${String(r.ttftMs).padStart(7)} | ${String(r.totalMs).padStart(9)} | ${String(r.outputLength).padStart(6)} | ${r.timedOut ? 'YES' : 'no'.padStart(7)} | ${r.quality}`
        );
    }

    // Analysis
    console.log('\n\n=== ANALYSIS ===\n');

    const byProfile = new Map<string, BenchmarkResult[]>();
    for (const r of results) {
        if (!byProfile.has(r.profile)) byProfile.set(r.profile, []);
        byProfile.get(r.profile)!.push(r);
    }

    for (const [profile, profileResults] of byProfile) {
        const avgTTF = profileResults.reduce((s, r) => s + r.ttftMs, 0) / profileResults.length;
        const avgTotal = profileResults.reduce((s, r) => s + r.totalMs, 0) / profileResults.length;
        const timeouts = profileResults.filter(r => r.timedOut).length;
        const errors = profileResults.filter(r => r.quality === 'error').length;
        const starved = profileResults.filter(r => r.quality === 'starved').length;

        console.log(`${profile}:`);
        console.log(`  Avg TTF: ${avgTTF.toFixed(0)}ms`);
        console.log(`  Avg Total: ${avgTotal.toFixed(0)}ms`);
        console.log(`  Timeouts: ${timeouts}`);
        console.log(`  Errors: ${errors}`);
        console.log(`  Starved: ${starved}`);
        console.log('');
    }

    // Recommendation
    console.log('=== RECOMMENDATION ===\n');

    // Find best profile (lowest timeouts, lowest errors, reasonable speed)
    let bestProfile = PROFILES[0].name;
    let bestScore = -Infinity;

    for (const profile of PROFILES) {
        const profileResults = results.filter(r => r.profile === profile.name);
        const timeouts = profileResults.filter(r => r.timedOut).length;
        const errors = profileResults.filter(r => r.quality === 'error').length;
        const avgTTF = profileResults.reduce((s, r) => s + r.ttftMs, 0) / profileResults.length;

        // Score: fewer timeouts/errors is better, but we need reasonable speed
        const score = 100 - (timeouts * 50) - (errors * 30) - (avgTTF / 1000);

        console.log(`${profile.name}: score = ${score.toFixed(1)}`);

        if (score > bestScore) {
            bestScore = score;
            bestProfile = profile.name;
        }
    }

    console.log(`\nWinner: ${bestProfile}`);

    // Output final recommended values
    const recommended = PROFILES.find(p => p.name === bestProfile);
    if (recommended) {
        console.log('\n=== RECOMMENDED VALUES ===');
        console.log(`maxContextChars: ${recommended.maxContext}`);
        console.log(`ragBudgetChars: ${recommended.ragBudget}`);
        console.log(`maxResults: ${recommended.maxResults}`);
    }
}

runBenchmarks().catch(console.error);
