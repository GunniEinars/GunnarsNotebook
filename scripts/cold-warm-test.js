/**
 * COLD vs WARM TIMING TEST
 */

const FIXTURE = `
# Team Meeting - March 15, 2024
John, Jane, Bob discussed budget and timeline.
Decisions: Approved budget, hire 2 developers.
Actions: John budget March 20, Jane timeline March 18
`;

async function chatCold(prompt) {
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
                num_predict: 100,
                keep_alive: 0  // Cold - don't keep loaded
            }
        })
    });
    const data = await response.json();
    return { time: Date.now() - start, response: data.response };
}

async function chatWarm(prompt) {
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
                num_predict: 100,
                keep_alive: 300  // Warm - stay loaded
            }
        })
    });
    const data = await response.json();
    return { time: Date.now() - start, response: data.response };
}

const prompt = `Extract: ${FIXTURE.slice(0, 300)}
JSON: {"facts":[]}`;

async function main() {
    console.log('============================================================');
    console.log('COLD vs WARM TIMING TEST');
    console.log('============================================================');

    // Test 1: Cold call (fresh load)
    console.log('\n[COLD] First call (cold load)...');
    const cold = await chatCold(prompt);
    console.log(`[COLD] Time: ${cold.time}ms`);

    // Test 2: Warm call (model already loaded)
    console.log('\n[WARM] Second call (should be warm)...');
    const warm = await chatWarm(prompt);
    console.log(`[WARM] Time: ${warm.time}ms`);

    // Test 3: Another warm call
    console.log('\n[WARM] Third call (still warm)...');
    const warm2 = await chatWarm(prompt);
    console.log(`[WARM] Time: ${warm2.time}ms`);

    // Test 4: Ultra-minimal prompt
    console.log('\n[MINIMAL] Ultra-short prompt...');
    const minimalStart = Date.now();
    const minimalResponse = await fetch('http://localhost:11434/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: 'qwen3:4b-instruct-2507-q4_K_M',
            prompt: `Facts: budget approved. Dates: March 20. JSON:`,
            stream: false,
            options: {
                temperature: 0.3,
                num_predict: 50,  // Very small
                keep_alive: 300
            }
        })
    });
    const minimal = await minimalResponse.json();
    console.log(`[MINIMAL] Time: ${Date.now() - minimalStart}ms`);
    console.log(`[MINIMAL] Response: ${minimal.response}`);

    console.log('\n============================================================');
    console.log('SUMMARY:');
    console.log(`  Cold: ${cold.time}ms`);
    console.log(`  Warm: ${warm.time}ms`);
    console.log(`  Minimal: ${Date.now() - minimalStart}ms`);
    console.log('============================================================');
}

main();
