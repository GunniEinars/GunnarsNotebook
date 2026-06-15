/**
 * OPTIMIZED LOCAL DOC ANALYZER - SMOKE TEST v2
 */

const FIXTURE = `
# Team Meeting - March 15, 2024

## Attendees
John, Jane, Bob

## Discussion
We reviewed the Q1 budget. It was decided to request additional funding.
The timeline was updated: Phase 2 by April 30, launch by June 1.

## Decisions
1. Approved Q1 budget
2. Agreed to hire 2 developers

## Actions
- John to submit budget request by March 20
- Jane to update timeline by March 18
`;

async function chat(prompt, system = '') {
    const response = await fetch('http://localhost:11434/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: 'qwen3:4b-instruct-2507-q4_K_M',
            prompt: system ? `${system}\n\n${prompt}` : prompt,
            stream: false,
            options: {
                temperature: 0.3,
                num_predict: 150,
                keep_alive: 300
            }
        })
    });
    const data = await response.json();
    return data.response;
}

async function extractAllFast(context) {
    const system = `You are a fast extraction assistant.
Output ONLY valid JSON, no markdown.
Format: {"facts":["f1"],"dates":["d1"],"decisions":["dec1"],"actions":[{"task":"t","owner":"o","dueDate":"d"}]}
Max: 3 facts, 2 dates, 2 decisions, 2 actions.
If none in category, use empty array.`;

    const prompt = `Extract from this text:
${context.slice(0, 800)}

JSON:`;

    const result = await chat(prompt, system);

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

async function main() {
    console.log('============================================================');
    console.log('OPTIMIZED SMOKE TEST v2 - Single Pass');
    console.log('============================================================');
    console.log(`Fixture: ${FIXTURE.length} chars`);

    const startTime = Date.now();
    const result = await extractAllFast(FIXTURE);
    const totalMs = Date.now() - startTime;

    console.log(`\n--- RESULTS (${totalMs}ms) ---`);

    console.log(`\n[✓] Facts: ${result.facts.length}`);
    result.facts.forEach((f, i) => console.log(`    ${i + 1}. ${f}`));

    console.log(`\n[✓] Dates: ${result.dates.length}`);
    result.dates.forEach((d, i) => console.log(`    ${i + 1}. ${d}`));

    console.log(`\n[✓] Decisions: ${result.decisions.length}`);
    result.decisions.forEach((d, i) => console.log(`    ${i + 1}. ${d}`));

    console.log(`\n[✓] Actions: ${result.actions.length}`);
    result.actions.forEach((a, i) => console.log(`    ${i + 1}. ${a.task} (${a.owner}) ${a.dueDate}`));

    console.log('\n--- VALIDATION ---');
    let passed = true;
    if (result.facts.length === 0) { console.log('[FAIL] No facts'); passed = false; }
    if (result.dates.length === 0) { console.log('[FAIL] No dates'); passed = false; }
    if (result.decisions.length === 0) { console.log('[FAIL] No decisions'); passed = false; }
    if (result.actions.length === 0) { console.log('[FAIL] No actions'); passed = false; }

    console.log('\n============================================================');
    console.log(passed ? 'RESULT: PASS' : 'RESULT: FAIL');
    console.log(`Total runtime: ${totalMs}ms`);
    console.log('============================================================');
}

main();
