// Mock global environment for Node.js BEFORE any imports
// We use Object.defineProperty to ensure they are available to all modules
if (typeof global !== 'undefined') {
  const mockWindow = {
    __TAURI__: undefined,
    electron: {
      invoke: async (cmd: string, args: any) => {
        if (cmd === 'project:list') return [];
        if (cmd === 'ai:getConversation') return { messages: [] };
        if (cmd === 'ai:saveConversation') return;
        return {};
      }
    },
    location: { href: 'http://localhost' },
    navigator: { userAgent: 'node' },
    localStorage: {
      getItem: () => null,
      setItem: () => {}
    }
  };

  Object.defineProperty(global, 'window', {
    value: mockWindow,
    writable: true,
    configurable: true
  });

  Object.defineProperty(global, 'localStorage', {
    value: mockWindow.localStorage,
    writable: true,
    configurable: true
  });

  Object.defineProperty(global, 'navigator', {
    value: mockWindow.navigator,
    writable: true,
    configurable: true
  });
}

import { AgentController } from './src/renderer/lib/agentController';
import { ollamaService } from './src/renderer/lib/ollamaService';
import { MODELS } from './src/renderer/lib/models';

async function runTests() {
  console.log('--- STARTING EXECUTIVE AGENT PATTERN TESTS ---');
  
  const agent = new AgentController();
  
  const testCases = [
    {
      name: 'CHAT / DECISION',
      input: 'Can we push the concrete pour?',
      expectedMode: 'CHAT',
      expectedIntent: 'DECISION'
    },
    {
      name: 'EXECUTE / COMMAND',
      input: 'Create a task called foundation inspection',
      expectedMode: 'EXECUTE',
      expectedIntent: 'COMMAND'
    },
    {
      name: 'PROPOSE / UPDATE',
      input: 'The client approved the change order',
      expectedMode: 'PROPOSE',
      expectedIntent: 'UPDATE'
    }
  ];

  for (const tc of testCases) {
    console.log(`\nTesting: "${tc.input}" (${tc.name})`);
    try {
      // Use the private classifyAndExtract via any-cast for testing
      const routingContext = { currentPage: 'dashboard' as const };
      const classification = await (agent as any).classifyAndExtract(tc.input, routingContext);
      
      console.log('Result:', {
        action: classification.action,
        mode: classification.mode,
        intent: classification.intent,
        confidence: classification.confidence
      });

      const modeOk = classification.mode === tc.expectedMode;
      const intentOk = classification.intent === tc.expectedIntent;

      if (modeOk) {
        console.log('✅ Mode matches expected:', tc.expectedMode);
      } else {
        console.log('❌ Mode mismatch! Expected:', tc.expectedMode, 'Got:', classification.mode);
      }

      if (intentOk) {
        console.log('✅ Intent matches expected:', tc.expectedIntent);
      } else {
        console.log('❌ Intent mismatch! Expected:', tc.expectedIntent, 'Got:', classification.intent);
      }
    } catch (err) {
      console.error('Test failed with error:', err);
    }
  }

  console.log('\n--- TESTS COMPLETE ---');
  process.exit(0);
}

runTests().catch(err => {
  console.error(err);
  process.exit(1);
});
