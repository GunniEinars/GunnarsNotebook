/**
 * LOCAL DOC ANALYZER SMOKE TEST
 * 
 * Run this to verify the staged local extraction pipeline works.
 * 
 * COMMAND: npx ts-node scripts/smoke-test-local-analyzer.ts
 * 
 * PREREQUISITES:
 * - Ollama must be running with qwen3:4b model loaded
 * - Run from GunnarsNotebook root
 */

// ============================================================================
// FIXTURE - Meeting notes with dates, decisions, actions
// ============================================================================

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

// ============================================================================
// TEST
// ============================================================================

import { analyzeDocumentLocal } from '../src/renderer/lib/localDocAnalyzer';

async function main() {
    console.log('='.repeat(60));
    console.log('SMOKE TEST: Local Document Analyzer');
    console.log('='.repeat(60));
    console.log(`\nFixture length: ${FIXTURE.length} chars`);

    const startTime = Date.now();

    try {
        // RUN THE ANALYZER
        const result = await analyzeDocumentLocal(FIXTURE, 'Test Meeting');

        const totalMs = Date.now() - startTime;

        console.log(`\n--- RESULTS (${totalMs}ms) ---`);

        // CHECK FACTS
        console.log(`\n[✓] Facts extracted: ${result.keyFacts.length}`);
        result.keyFacts.forEach((f, i) => console.log(`    ${i + 1}. ${f}`));

        // CHECK DATES  
        console.log(`\n[✓] Dates extracted: ${result.dates.length}`);
        result.dates.forEach((d, i) => console.log(`    ${i + 1}. ${d}`));

        // CHECK DECISIONS
        console.log(`\n[✓] Decisions extracted: ${result.decisions.length}`);
        result.decisions.forEach((d, i) => console.log(`    ${i + 1}. ${d}`));

        // CHECK ACTIONS
        console.log(`\n[✓] Actions extracted: ${result.actionItems.length}`);
        result.actionItems.forEach((a, i) => console.log(`    ${i + 1}. ${a.task} (${a.owner || '?'}) ${a.dueDate || ''}`));

        // CHECK SECTIONS
        console.log(`\n[✓] Sections selected: ${result.extractedSections.length}`);

        // CHECK PROCESSING TIME
        console.log(`\n[✓] Processing time: ${result.processingTimeMs}ms`);

        // VALIDATE
        console.log('\n--- VALIDATION ---');

        let passed = true;

        if (result.keyFacts.length === 0) {
            console.log('[FAIL] No facts extracted');
            passed = false;
        }
        if (result.dates.length === 0) {
            console.log('[FAIL] No dates extracted');
            passed = false;
        }
        if (result.decisions.length === 0) {
            console.log('[FAIL] No decisions extracted');
            passed = false;
        }
        if (result.actionItems.length === 0) {
            console.log('[FAIL] No actions extracted');
            passed = false;
        }
        if (totalMs > 120000) {
            console.log('[WARN] Took >2min - may need timeout adjustment');
        }

        console.log(`\n${'='.repeat(60)}`);
        if (passed) {
            console.log('RESULT: PASS - Local pipeline working');
        } else {
            console.log('RESULT: FAIL - Check extraction output');
        }
        console.log('='.repeat(60));

    } catch (error) {
        console.error('\n[ERROR]', error);
        console.log('\n' + '='.repeat(60));
        console.log('RESULT: FAIL - Exception thrown');
        console.log('='.repeat(60));
    }
}

main();
