/**
 * Llama.cpp Integration Test Script
 * 
 * This script tests the Llama.cpp server integration without requiring
 * the full Electron app to be running. It validates:
 * 1. Server initialization
 * 2. Model loading
 * 3. Basic completion functionality
 * 4. Health checks
 * 
 * Usage: node test-llamacpp.js
 */

const { LlamaServerManager } = require('./dist/main/main/services/llamaServerManager');
const { LlamaCppIntegrationService } = require('./dist/main/main/services/llamaCppIntegrationService');

async function testLlamaCppIntegration() {
  console.log('🚀 Starting Llama.cpp Integration Test...\n');

  try {
    // Test 1: System Requirements Validation
    console.log('📋 Test 1: System Requirements Validation');
    const integrationService = new LlamaCppIntegrationService();
    
    // Mock settings for testing - UPDATE THESE PATHS with your actual paths
    const mockSettings = {
      llamaServerBinary: 'C:\\path\\to\\llama-server.exe', // UPDATE: Path to your llama-server.exe
      ggufModelFolder: 'C:\\path\\to\\models' // UPDATE: Path to your GGUF models folder
    };

    const validation = await integrationService.validateSystemRequirements();
    console.log('System Validation:', JSON.stringify(validation, null, 2));
    
    if (!validation.sufficient) {
      console.warn('⚠️  System requirements not fully met, but continuing test...');
    }
    console.log('✅ System validation complete\n');

    // Test 2: Service Initialization
    console.log('🔧 Test 2: Service Initialization');
    const initialized = await integrationService.initialize(mockSettings);
    console.log('Service initialized:', initialized);
    
    if (!initialized) {
      console.log('❌ Service initialization failed - likely due to missing paths');
      console.log('');
      console.log('📋 To test with real models, you need to:');
      console.log('1. Download llama.cpp from: https://github.com/ggerganov/llama.cpp');
      console.log('2. Build llama-server.exe or download pre-built binaries');
      console.log('3. Download GGUF models:');
      console.log('   - Phi-3 Mini: Phi-3-mini-4k-instruct-q4_k_m.gguf');
      console.log('   - Qwen 3B: qwen2.5-3b-instruct-q4_k_m.gguf');
      console.log('   - Mistral 7B: mistral-7b-instruct-v0.3-q4_k_m.gguf');
      console.log('4. Update the paths in this test script or configure in Settings');
      console.log('');
      console.log('💡 You can also configure these paths in the app Settings page');
      return;
    }
    console.log('✅ Service initialization complete\n');

    // Test 3: Server Manager Direct Test
    console.log('🖥️  Test 3: Server Manager Direct Test');
    const serverManager = new LlamaServerManager();
    
    // Test with a simple mock configuration
    const testConfig = {
      name: 'test-server',
      modelPath: 'test-model.gguf',
      port: 9999,
      threads: 4,
      contextSize: 2048,
      temperature: 0.7,
      binaryPath: mockSettings.llamaServerBinary
    };

    console.log('Testing server start with config:', testConfig);
    
    // This will fail due to missing binary/model, but we can test the error handling
    const status = await serverManager.startServer(testConfig);
    console.log('Server start result:', status);
    
    if (status.status === 'error') {
      console.log('Expected error (missing binary/model):', status.error);
    }
    
    console.log('✅ Server manager test complete\n');

    // Test 4: Health Check Test
    console.log('🏥 Test 4: Health Check Test');
    const healthStatus = serverManager.getStatus('test-server');
    console.log('Health status:', healthStatus);
    console.log('✅ Health check complete\n');

    // Test 5: Cleanup Test
    console.log('🧹 Test 5: Cleanup Test');
    await serverManager.cleanup();
    console.log('✅ Cleanup complete\n');

    // Test 6: Integration Service Test
    console.log('🔗 Test 6: Integration Service Test');
    const mockAgentConfigs = [
      {
        name: 'Phi-3-Mini',
        role: 'classifier',
        baseUrl: 'http://localhost:8080',
        threads: 6,
        temperature: 0.1,
        contextSize: 4096
      },
      {
        name: 'Qwen-3B-Reasoner',
        role: 'reasoner',
        baseUrl: 'http://localhost:8081',
        threads: 8,
        temperature: 0.2,
        contextSize: 8192
      }
    ];

    console.log('Testing agent server startup...');
    const results = await integrationService.startAgentServers(mockAgentConfigs);
    console.log('Agent server results:', results);
    console.log('✅ Integration service test complete\n');

    console.log('🎉 All Llama.cpp integration tests completed!');
    console.log('\n📊 Test Summary:');
    console.log('- System validation:', validation.sufficient ? '✅ Passed' : '⚠️  Warnings');
    console.log('- Service initialization:', initialized ? '✅ Passed' : '❌ Failed');
    console.log('- Server manager:', '✅ Tested (expected errors for missing files)');
    console.log('- Integration service:', '✅ Tested (expected errors for missing files)');

  } catch (error) {
    console.error('❌ Test failed with error:', error);
    console.error('Stack:', error.stack);
  }
}

// Run the test
testLlamaCppIntegration().catch(console.error);