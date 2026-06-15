/**
 * ULTRA-MINIMAL OPTIMIZATION TEST
 */

const FIXTURE = `
# Team Meeting - March 15, 2024
John, Jane, Bob discussed budget and timeline.
Decisions: Approved budget, hire 2 developers.
Actions: John budget March 20, Jane timeline March 18
`;

async function chat(prompt, maxTokens = 80) {
    const start = Date.now();
    const response = await fetch('http://localhost:11434/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: 'qwen3:4b-instruct-2507-q4_K_M',
            prompt: prompt,
            stream: false,
            options: {
                temperature: 0.3,
                num_predict: maxTokens,
                keep_alive: 300
            }
        })
    });
    const data = await response.json();
    return { time: Date.now() - start, response: data.response };
}

async function main() {
    console.log('============================================================');
    console.log('ULTRA-MINIMAL OPTIMIZATION TEST');
    console.log('============================================================');

    // Test 1: Compact prompt with all fields
    console.log('\n[COMPACT] Compact prompt (80 tokens)...');
    const compact = await chat(
        `Extract from: ${FIXTURE.slice(0, 200)}.
Output: {"facts":[],"dates":[],"decisions":[],"actions":[]}`,
        80
    );
    console.log(`[COMPACT] Time: ${compact.time}ms`);
    console.log(`[COMPACT] Response: ${compact.response}`);

    // Test 2: Even more minimal - just action extraction
    console.log('\n[ACTIONS] Actions only...');
    const actions = await chat(
        `From: ${FIXTURE.slice(0, 150)}. Actions: `,
        50
    );
    console.log(`[ACTIONS] Time: ${actions.time}ms`);
    console.log(`[ACTIONS] Response: ${actions.response}`);

    // Test 3: Tiny context with full extraction
    console.log('\n[TINY] Tiny context + full extraction...');
    const tiny = await chat(
        `Doc: ${FIXTURE.slice(0, 100)}.
JSON: {"facts":[""],"dates":[""],"decisions":[""],"actions":[{"task":"","owner":"","dueDate":""}]}`,
        60
    );
    console.log(`[TINY] Time: ${tiny.time}ms`);
    console.log(`[TINY] Response: ${tiny.response}`);

    console.log('\n============================================================');
    console.log('TIMING SUMMARY:');
    console.log(`  Compact: ${compact.time}ms`);
    console.log(`  Actions: ${actions.time}ms`);
    console.log(`  Tiny: ${tiny.time}ms`);
    console.log('============================================================');
}

main();
