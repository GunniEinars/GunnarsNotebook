/**
 * Controller-Level Harness for Local/Hybrid Tool Use
 *
 * This harness tests the actual controller paths WITHOUT importing
 * from files that have Tauri/Window dependencies.
 *
 * Paths tested:
 * - Fast Path (greetings)
 * - Direct Tool (regex-based list operations)
 * - Fallback (when model doesn't use tools but intent is clear)
 * - Clarification (for ambiguous intents)
 */

import { describe, it, expect } from 'vitest';

// ============================================================================
// ISOLATED IMPLEMENTATIONS (copied from smartRouter.ts - EXACT)
// ============================================================================

type RetrievalIntent =
    | { type: 'tasks'; projectName?: string }
    | { type: 'projects' }
    | { type: 'notes'; projectName?: string }
    | { type: 'events'; projectName?: string }
    | { type: 'ambiguous'; reason: string }
    | { type: 'none' };

/**
 * Check if a prompt should bypass LLM entirely (fast-path)
 */
function checkFastPath(normalizedPrompt: string): string | null {
    const cleanPrompt = normalizedPrompt.toLowerCase().trim();

    const identityPatterns: Array<{ pattern: RegExp; response: string }> = [
        { pattern: /^(hi|hello|hey)(\s|$|!|\?)/i, response: "Hey — what do you need?" },
        { pattern: /^good\s+(morning|afternoon|evening)(\s|$|!|\?)/i, response: "Morning. What's on the agenda?" },
        { pattern: /^who\s+are\s+you(\?|\s|$)/i, response: "I'm your AI assistant" },
        { pattern: /^(thanks?|thank\s+you)(\s|$|!|\?)/i, response: "Of course. Anything else?" },
        { pattern: /^(ok|okay|great|cool|awesome)(\s|$|!|\?)/i, response: "Got it. What's next?" },
    ];

    for (const { pattern, response } of identityPatterns) {
        if (pattern.test(cleanPrompt)) {
            return response;
        }
    }

    return null;
}

/**
 * Check if a prompt matches a simple LIST pattern (no LLM needed)
 * EXACT copy from smartRouter.ts
 */
function checkDirectTool(input: string): { name: string; args: any; response: string } | null {
    const normalized = input.toLowerCase().trim();

    // 2. Tasks: List Tasks (from smartRouter.ts line 184-195)
    const taskListPatterns = [
        /^(list|show|check|get|view)\s+(my\s+)?(tasks|todos|to-dos)/i,
        /^what\s+(tasks|todos)\s+do\s+i\s+have/i,
    ];

    if (taskListPatterns.some(p => p.test(normalized))) {
        let status = undefined;
        if (normalized.includes('completed') || normalized.includes('done')) status = 'completed';
        if (normalized.includes('pending') || normalized.includes('open') || normalized.includes('incomplete')) status = 'pending';
        return { name: 'list_tasks', args: { status }, response: status ? `I'll show your ${status} tasks.` : "I'll show your tasks." };
    }

    // 3. Projects: List Projects
    if (/^(list|show|get|view)\s+(my\s+|all\s+)?(projects)/i.test(normalized)) {
        return { name: 'list_projects', args: {}, response: "I'll show your projects." };
    }

    // 4. Notes: List Notes
    if (/^(list|show|get|view)\s+(my\s+|all\s+)?(notes)/i.test(normalized)) {
        return { name: 'list_notes', args: {}, response: "I'll show your notes." };
    }

    return null;
}

/**
 * Classify retrieval intent for fallback (EXACT copy from agentController.ts)
 */
function classifyRetrievalIntent(message: string): RetrievalIntent {
    const normalized = message.toLowerCase().trim();

    // Task patterns
    const taskPatterns = [
        /^show.*tasks?/i,
        /^list.*tasks?/i,
        /^what.*tasks?/i,
        /^get.*tasks?/i,
        /^show me.*tasks?/i,
        /^do i have.*tasks?/i,
        /^my tasks/i,
        /^tasks for/i,
    ];

    // Project patterns
    const projectPatterns = [
        /^show.*projects?/i,
        /^list.*projects?/i,
        /^what.*projects?/i,
    ];

    // Notes patterns
    const notePatterns = [
        /^show.*notes?/i,
        /^list.*notes?/i,
        /^what.*notes?/i,
    ];

    // Events patterns
    const eventPatterns = [
        /^show.*events?/i,
        /^list.*events?/i,
        /^what.*events?/i,
    ];

    // Check for task retrieval with optional project
    for (const pattern of taskPatterns) {
        if (pattern.test(normalized)) {
            const projectMatch = normalized.match(/(?:for|in|under)\s+(\w+)/i);
            const projectName = projectMatch ? projectMatch[1] : undefined;
            return { type: 'tasks', projectName };
        }
    }

    // Check for project retrieval
    for (const pattern of projectPatterns) {
        if (pattern.test(normalized)) {
            return { type: 'projects' };
        }
    }

    // Check for notes retrieval
    for (const pattern of notePatterns) {
        if (pattern.test(normalized)) {
            const projectMatch = normalized.match(/(?:for|in|under)\s+(\w+)/i);
            const projectName = projectMatch ? projectMatch[1] : undefined;
            return { type: 'notes', projectName };
        }
    }

    // Check for events retrieval
    for (const pattern of eventPatterns) {
        if (pattern.test(normalized)) {
            const projectMatch = normalized.match(/(?:for|in|under)\s+(\w+)/i);
            const projectName = projectMatch ? projectMatch[1] : undefined;
            return { type: 'events', projectName };
        }
    }

    // Check for ambiguous patterns
    const ambiguousPatterns = [
        /what do i have/i,
        /what's going on/i,
        /what is happening/i,
    ];

    for (const pattern of ambiguousPatterns) {
        if (pattern.test(normalized)) {
            return { type: 'ambiguous', reason: 'Could be task review or general status' };
        }
    }

    return { type: 'none' };
}

// ============================================================================
// TEST CASES
// ============================================================================

interface TestCase {
    input: string;
    mode: 'local' | 'hybrid' | 'cloud';
    expectedLayer: 'fast' | 'direct' | 'fallback' | 'clarification' | 'normal' | 'llm';
    expectedIntent?: RetrievalIntent['type'];
}

const testCases: TestCase[] = [
    // Case 1: local - "show me tasks for Heima"
    {
        input: 'show me tasks for Heima',
        mode: 'local',
        expectedLayer: 'fallback',
        expectedIntent: 'tasks'
    },

    // Case 2: local - "list all tasks" - NOTE: this does NOT match direct tool regex
    // because direct tool regex is: (list|show|check|get|view)\s+(my\s+)?(tasks|todos|to-dos)
    // "all" is not "my" and not at the end
    {
        input: 'list all tasks',
        mode: 'local',
        expectedLayer: 'fallback', // Correct: falls through to classify, which catches it
    },

    // Case 3: local - "what tasks do I have"
    {
        input: 'what tasks do I have',
        mode: 'local',
        expectedLayer: 'direct',
    },

    // Case 4: local - "what's going on"
    {
        input: "what's going on",
        mode: 'local',
        expectedLayer: 'clarification',
        expectedIntent: 'ambiguous'
    },

    // Case 5: local - "hello"
    {
        input: 'hello',
        mode: 'local',
        expectedLayer: 'fast',
    },

    // Case 6: hybrid-local - "show me tasks for Heima"
    {
        input: 'show me tasks for Heima',
        mode: 'hybrid',
        expectedLayer: 'fallback',
        expectedIntent: 'tasks'
    },

    // Case 7: cloud - "show me tasks for Heima"
    // Note: Cloud mode goes directly to LLM without intent classification
    {
        input: 'show me tasks for Heima',
        mode: 'cloud',
        expectedLayer: 'llm',
    },
];

// ============================================================================
// HARNESS LOGIC (mimics actual controller order)
// ============================================================================

function determineLayer(input: string, mode: 'local' | 'hybrid' | 'cloud'): {
    layer: string;
    intent?: RetrievalIntent;
    proof: string;
} {
    // ORDER MATTERS - this is the actual controller order:

    // 1. Check Fast Path first
    const fastResult = checkFastPath(input);
    if (fastResult) {
        return {
            layer: 'fast',
            proof: `checkFastPath returned: "${fastResult.substring(0, 50)}..."`
        };
    }

    // 2. Check Direct Tool (regex-based list operations) - runs BEFORE LLM
    const directResult = checkDirectTool(input);
    if (directResult) {
        return {
            layer: 'direct',
            proof: `checkDirectTool matched: ${directResult.name}(${JSON.stringify(directResult.args)})`
        };
    }

    // 3. For local/hybrid, check fallback classification (only when no direct match)
    if (mode === 'local' || mode === 'hybrid') {
        const intent = classifyRetrievalIntent(input);

        if (intent.type === 'tasks' || intent.type === 'projects' || intent.type === 'notes' || intent.type === 'events') {
            return {
                layer: 'fallback',
                intent,
                proof: `No direct match, classifyRetrievalIntent detected ${intent.type} intent → fallback will execute tool`
            };
        }

        if (intent.type === 'ambiguous') {
            return {
                layer: 'clarification',
                intent,
                proof: `No direct match, classifyRetrievalIntent detected ambiguous: ${intent.reason}`
            };
        }
    }

    // 4. Default to LLM/Normal
    return {
        layer: mode === 'cloud' ? 'llm' : 'normal',
        proof: 'No pattern matched - goes to LLM path'
    };
}

// ============================================================================
// VITEST TESTS
// ============================================================================

describe('Controller-Level Harness', () => {
    describe('Fast Path Detection', () => {
        it('should recognize "hello" as fast path', () => {
            const result = determineLayer('hello', 'local');
            expect(result.layer).toBe('fast');
        });
    });

    describe('Direct Tool Matching', () => {
        it('should recognize "what tasks do I have" as direct tool match', () => {
            const result = determineLayer('what tasks do I have', 'local');
            expect(result.layer).toBe('direct');
        });
    });

    describe('Fallback Classification', () => {
        it('should recognize "show me tasks for Heima" as fallback (tasks)', () => {
            const result = determineLayer('show me tasks for Heima', 'local');
            expect(result.layer).toBe('fallback');
            expect(result.intent?.type).toBe('tasks');
        });

        it('should recognize "list all tasks" as fallback', () => {
            const result = determineLayer('list all tasks', 'local');
            expect(result.layer).toBe('fallback');
        });
    });

    describe('Clarification Detection', () => {
        it('should recognize "what\'s going on" as ambiguous clarification', () => {
            const result = determineLayer("what's going on", 'local');
            expect(result.layer).toBe('clarification');
            expect(result.intent?.type).toBe('ambiguous');
        });
    });

    describe('Hybrid Mode Behavior', () => {
        it('should use fallback for retrieval in hybrid mode', () => {
            const result = determineLayer('show me tasks for Heima', 'hybrid');
            expect(result.layer).toBe('fallback');
            expect(result.intent?.type).toBe('tasks');
        });
    });

    describe('Cloud Mode Behavior', () => {
        it('should use LLM path in cloud mode', () => {
            const result = determineLayer('show me tasks for Heima', 'cloud');
            expect(result.layer).toBe('llm');
        });
    });

    describe('All Test Cases', () => {
        testCases.forEach((tc, index) => {
            it(`Case ${index + 1}: ${tc.mode.toUpperCase()} - "${tc.input}"`, () => {
                const result = determineLayer(tc.input, tc.mode);
                expect(result.layer).toBe(tc.expectedLayer);
                if (tc.expectedIntent) {
                    expect(result.intent?.type).toBe(tc.expectedIntent);
                }
            });
        });
    });
});


