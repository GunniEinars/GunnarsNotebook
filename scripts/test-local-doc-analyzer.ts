/**
 * Local Document Analyzer Runtime Test
 * 
 * Tests the staged local extraction pipeline with real documents.
 * Run with: npx ts-node scripts/test-local-doc-analyzer.ts
 */

import { analyzeDocumentLocal, extractKeyFacts, extractDates, extractDecisions, extractActionItems, selectRelevantSections } from '../src/renderer/lib/localDocAnalyzer';

// ============================================================================
// TEST DOCUMENTS
// ============================================================================

const MEETING_NOTES = `
# Team Meeting - Project Alpha
Date: 2024-03-15

## Attendees
- John Smith
- Jane Doe
- Bob Wilson

## Discussion Points

### 1. Q1 Budget Review
The team reviewed the Q1 budget. We spent $45 of $50,000 out,000 allocated. 
John mentioned we need to request additional funding for the next phase.

### 2. Project Timeline
Jane presented the updated timeline. The following milestones were agreed:
- Phase 2 completion: 2024-04-30
- Beta release: 2024-05-15
- Full launch: 2024-06-01

### 3. Resource Allocation
Bob raised concerns about having enough developers. It was decided to hire 2 additional 
frontend developers by 2024-04-15.

## Decisions Made
1. Approved Q1 budget spend of $45,000
2. Agreed to hire 2 developers
3. Timeline changes accepted

## Action Items
- John to submit budget request by 2024-03-20
- Jane to update project timeline in Asana by 2024-03-18
- Bob to post job listings by 2024-03-22
- Team to review beta features by 2024-05-10

## Next Meeting
Scheduled for 2024-03-22 at 2:00 PM
`;

const ACTION_DOCUMENT = `
# Sprint Planning Document
Sprint 24 - March 2024

## Commitments
- Alice: Complete user authentication module by 2024-03-18
- Charlie: Fix payment processing bugs by 2024-03-20
- Diana: Write unit tests for checkout flow by 2024-03-19

## Blockers
- Waiting on API documentation from external team
- Need access to staging environment

## Notes
The team agreed to reduce sprint scope due to resource constraints.
`;

const GENERAL_DOCUMENT = `
# Company Annual Report 2023

## Executive Summary
Acme Corporation achieved record revenue of $12.5 million in 2023, 
representing 15% growth year-over-year.

## Key Achievements
- Launched 3 new product lines
- Expanded to 5 new markets
- Hired 50 new employees
- Achieved customer satisfaction rating of 4.7/5

## Financial Highlights
- Revenue: $12.5M (up from $10.9M in 2022)
- Net profit: $2.1M (up from $1.8M)
- Customer base: 5,200 customers
- Employee count: 250

## 2024 Goals
- Reach $15M revenue
- Launch 2 new products
- Expand to European markets
- Hire 30 additional staff
`;

// ============================================================================
// TEST RUNNER
// ============================================================================

async function runTest(name: string, doc: string, query?: string) {
    console.log(`\n${'='.repeat(60)}`);
    console.log(`TEST: ${name}`);
    console.log('='.repeat(60));

    const startTime = Date.now();

    try {
        // Test section selection
        const sections = selectRelevantSections(doc, query || 'key facts decisions actions dates', 3);
        console.log(`\n[1] Section Selection:`);
        console.log(`    Selected ${sections.length} sections`);
        sections.forEach((s, i) => {
            console.log(`    Section ${i + 1}: ${s.substring(0, 80)}...`);
        });

        // Prepare context
        const context = sections.join('\n\n').slice(0, 1500);
        console.log(`\n[2] Context prepared: ${context.length} chars`);

        // Run individual extractions
        console.log(`\n[3] Running extractions...`);

        const [facts, dates, decisions, actions] = await Promise.all([
            extractKeyFacts(doc, query),
            extractDates(doc, query),
            extractDecisions(doc, query),
            extractActionItems(doc, query),
        ]);

        const latency = Date.now() - startTime;

        console.log(`\n[4] RESULTS:`);
        console.log(`    Latency: ${latency}ms`);
        console.log(`\n    Facts (${facts.length}):`);
        facts.forEach((f, i) => console.log(`      ${i + 1}. ${f}`));

        console.log(`\n    Dates (${dates.length}):`);
        dates.forEach((d, i) => console.log(`      ${i + 1}. ${d}`));

        console.log(`\n    Decisions (${decisions.length}):`);
        decisions.forEach((d, i) => console.log(`      ${i + 1}. ${d}`));

        console.log(`\n    Actions (${actions.length}):`);
        actions.forEach((a, i) => console.log(`      ${i + 1}. ${a.task} (${a.owner || 'unassigned'}) ${a.dueDate || ''}`));

        return {
            success: true,
            latency,
            facts,
            dates,
            decisions,
            actions,
        };
    } catch (error) {
        console.error(`\n[ERROR] ${error}`);
        return {
            success: false,
            error: String(error),
        };
    }
}

async function runFullAnalysisTest(name: string, doc: string) {
    console.log(`\n${'='.repeat(60)}`);
    console.log(`FULL ANALYSIS TEST: ${name}`);
    console.log('='.repeat(60));

    const startTime = Date.now();

    try {
        const result = await analyzeDocumentLocal(doc, name);

        console.log(`\n[RESULTS]`);
        console.log(`    Total latency: ${result.processingTimeMs}ms`);
        console.log(`\n    Key Facts (${result.keyFacts.length}):`);
        result.keyFacts.forEach((f, i) => console.log(`      ${i + 1}. ${f}`));

        console.log(`\n    Dates (${result.dates.length}):`);
        result.dates.forEach((d, i) => console.log(`      ${i + 1}. ${d}`));

        console.log(`\n    Decisions (${result.decisions.length}):`);
        result.decisions.forEach((d, i) => console.log(`      ${i + 1}. ${d}`));

        console.log(`\n    Action Items (${result.actionItems.length}):`);
        result.actionItems.forEach((a, i) => console.log(`      ${i + 1}. ${a.task} (${a.owner || 'unassigned'}) ${a.dueDate || ''}`));

        return result;
    } catch (error) {
        console.error(`[ERROR] ${error}`);
        return null;
    }
}

// ============================================================================
// MAIN
// ============================================================================

async function main() {
    console.log('LOCAL DOCUMENT ANALYZER RUNTIME TESTS');
    console.log('=====================================\n');

    // Test 1: Meeting Notes
    console.log('\n>>> TEST 1: Meeting Notes Analysis');
    const meetingResult = await runFullAnalysisTest('Meeting Notes', MEETING_NOTES);

    // Test 2: Action Document
    console.log('\n>>> TEST 2: Action Document');
    const actionResult = await runFullAnalysisTest('Sprint Document', ACTION_DOCUMENT);

    // Test 3: General Document
    console.log('\n>>> TEST 3: General Document');
    const generalResult = await runFullAnalysisTest('Annual Report', GENERAL_DOCUMENT);

    // Test 4: Focused Query
    console.log('\n>>> TEST 4: Focused Query - Only Decisions');
    await runTest('Focused Decisions', MEETING_NOTES, 'decided agreed approved');

    // Summary
    console.log('\n');
    console.log('='.repeat(60));
    console.log('SUMMARY');
    console.log('='.repeat(60));

    const tests = [
        { name: 'Meeting Notes', result: meetingResult },
        { name: 'Sprint Document', result: actionResult },
        { name: 'Annual Report', result: generalResult },
    ];

    tests.forEach(t => {
        if (t.result) {
            console.log(`${t.name}:`);
            console.log(`  - Facts: ${t.result.keyFacts.length}`);
            console.log(`  - Dates: ${t.result.dates.length}`);
            console.log(`  - Decisions: ${t.result.decisions.length}`);
            console.log(`  - Actions: ${t.result.actionItems.length}`);
            console.log(`  - Latency: ${t.result.processingTimeMs}ms`);
        }
    });
}

main().catch(console.error);
