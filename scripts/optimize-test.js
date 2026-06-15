/**
 * OPTIMIZED LOCAL DOC ANALYZER - WITH TIMING
 */

const FIXTURE = `
# Team Meeting - March 15, 2024
John, Jane, Bob
We reviewed Q1 budget. Decided to request funding.
Timeline: Phase 2 April 30, launch June 1.
Decisions: Approved budget, hire 2 developers.
Actions: John budget March 20, Jane timeline March 18
`;

// Simple timing wrapper
function timed(name, fn) {
    return async (...args) => {
        const start = Date.now();
        const result = await fn(...args);
        console.log(`  [${name}] ${Date.now() - start}ms`);
        return result;
    };
}

async function chat(prompt, system = '', maxTokens = 150) {
    const start = Date.now();
    const response = await fetch('http://localhost:11434/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: 'qwen3:4b-instruct-2507-q4_K_M',
            prompt: system ? `${system}\n\n${prompt}` : prompt,
            stream: false,
            options: {
                temperature: 0.3,
                num_predict: maxTokens,
                // CRITICAL: Keep model warm
                keep_alive: 300
            }
        })
    });
    const data = await response.json();
    return data.response;
}

// OPTIMIZED: Single pass extracts everything
async function extractAllFast(context) {
    const system = `You are a fast extraction assistant.
Output ONLY valid JSON, no markdown.
Format: {"facts":["f1"],"dates":["d1"],"decisions":["dec1"],"actions":[{"task":"t","owner":"o","dueDate":"d"}]}
Max: 3 facts, 2 dates, 2 decisions, 2 actions.
If none in category, use empty array.`;

    const prompt = `Extract from this text:
${context.slice(0, 800)}

JSON:`;

    const result = await chat(prompt, system, 150);

    try {
        const match = result.match(/\{[\s\S]*\}/);
        if (match) {
            const parsed = JSON.parse(match[0]);
            return {
                facts: (parsed.facts || []).slice(0, 3),
                dates: (parsed.dates || []).slice(0, 2),
                decisions: (parsed.decisions || []).slice(0, 2),
                actions: (parsed.actions || []).slice(0, 2)
            };
        }
    } catch (e) { }

    return { facts: [], dates: [], decisions: [], actions: [] };
}

// OPTIMIZED: Reduced context
function prepareContext(content) {
    // Just take first 800 chars - enough for extraction
    return content.slice(0, 800);
}

async function main() {
    console.log('============================================================');
    console.log('OPTIMIZED TEST - Single Pass Extraction');
    console.log('============================================================');

    const context = prepareContext(FIXTURE);
    console.log(`Context: ${context.length} chars`);

    const totalStart = Date.now();

    // Single pass - extracts ALL in one call
    const result = await timed('extractAll', extractAllFast)(context);

    const totalMs = Date.now() - totalStart;

    console.log(`\n--- RESULTS (${totalMs}ms) ---`);
    console.log(`Facts: ${result.facts.length}`);
    result.facts.forEach((f, i) => console.log(`  ${i + 1}. ${f}`));

    console.log(`\nDates: ${result.dates.length}`);
    result.dates.forEach((d, i) => console.log(`  ${i + 1}. ${d}`));

    console.log(`\nDecisions: ${result.decisions.length}`);
    result.decisions.forEach((d, i) => console.log(`  ${i + 1}. ${d}`));

    console.log(`\nActions: ${result.actions.length}`);
    result.actions.forEach((a, i) => console.log(`  ${i + 1}. ${a.task} (${a.owner}) ${a.dueDate}`));

    console.log('\n============================================================');
    console.log(`TOTAL: ${totalMs}ms`);
    console.log('============================================================');
}

main();
