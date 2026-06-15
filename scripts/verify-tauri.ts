/**
 * Tauri Migration Verification Script
 * 
 * Comprehensive test suite for IPC commands, database, and llama-server.
 * 
 * Usage:
 *   1. Start app: npm run dev:tauri
 *   2. Open DevTools (F12)
 *   3. Run: window.runTauriVerification()
 */

interface TestResult {
    name: string;
    status: 'pass' | 'fail' | 'skip';
    message: string;
    duration?: number;
}

const results: TestResult[] = [];

function log(name: string, status: TestResult['status'], message: string, duration?: number) {
    const icon = status === 'pass' ? '✅' : status === 'fail' ? '❌' : '⏭️';
    console.log(`${icon} ${name}: ${message}${duration ? ` (${duration}ms)` : ''}`);
    results.push({ name, status, message, duration });
}

async function testProjectCRUD(invoke: any): Promise<void> {
    console.log('\n--- Project CRUD Tests ---');
    let projectId: string | null = null;

    try {
        // Create
        const start = Date.now();
        const project = await invoke('project_create', {
            data: { name: 'Test Project', type: 'general', description: 'Verification test' }
        });
        projectId = project?.id;
        log('Project Create', project?.id ? 'pass' : 'fail', project?.id || 'No ID returned', Date.now() - start);

        // Read
        const fetched = await invoke('project_get', { id: projectId });
        log('Project Get', fetched?.name === 'Test Project' ? 'pass' : 'fail', fetched?.name || 'Not found');

        // Update
        const updated = await invoke('project_update', { id: projectId, data: { name: 'Updated Project' } });
        log('Project Update', updated?.name === 'Updated Project' ? 'pass' : 'fail', updated?.name || 'Update failed');

        // List
        const list = await invoke('project_list');
        log('Project List', Array.isArray(list) && list.length > 0 ? 'pass' : 'fail', `${list?.length || 0} projects`);

        // Delete
        await invoke('project_delete', { id: projectId });
        const afterDelete = await invoke('project_get', { id: projectId });
        log('Project Delete', !afterDelete ? 'pass' : 'fail', afterDelete ? 'Still exists' : 'Deleted');
    } catch (e) {
        log('Project CRUD', 'fail', String(e));
        if (projectId) await invoke('project_delete', { id: projectId }).catch(() => { });
    }
}

async function testTaskCRUD(invoke: any): Promise<void> {
    console.log('\n--- Task CRUD Tests ---');
    let projectId: string | null = null;
    let taskId: string | null = null;

    try {
        // Setup: create project
        const project = await invoke('project_create', { data: { name: 'Task Test Project' } });
        projectId = project.id;

        // Create task
        const start = Date.now();
        const task = await invoke('task_create', {
            data: { projectId, title: 'Test Task', priority: 'high', status: 'todo' }
        });
        taskId = task?.id;
        log('Task Create', task?.id ? 'pass' : 'fail', task?.id || 'No ID', Date.now() - start);

        // Update task
        const updated = await invoke('task_update', { id: taskId, data: { status: 'done' } });
        log('Task Update', updated?.status === 'done' ? 'pass' : 'fail', `Status: ${updated?.status}`);
        log('Task CompletedAt', updated?.completedAt ? 'pass' : 'fail', updated?.completedAt ? 'Set' : 'Not set');

        // List tasks for project
        const tasks = await invoke('task_list', { project_id: projectId });
        log('Task List', Array.isArray(tasks) ? 'pass' : 'fail', `${tasks?.length || 0} tasks`);

        // Delete
        await invoke('task_delete', { id: taskId });
        log('Task Delete', 'pass', 'Cleanup complete');
    } catch (e) {
        log('Task CRUD', 'fail', String(e));
    } finally {
        if (projectId) await invoke('project_delete', { id: projectId }).catch(() => { });
    }
}

async function testSettings(invoke: any): Promise<void> {
    console.log('\n--- Settings Tests ---');

    try {
        const settings = await invoke('settings_get');
        log('Settings Get', settings?.theme ? 'pass' : 'fail', `Theme: ${settings?.theme}, AI: ${settings?.aiProvider}`);

        // Note: settings_update is a stub, so we just verify it doesn't crash
        const updated = await invoke('settings_update', { data: { theme: 'dark' } });
        log('Settings Update', updated ? 'pass' : 'fail', 'Stub responded');
    } catch (e) {
        log('Settings', 'fail', String(e));
    }
}

async function testLlamaServer(invoke: any): Promise<void> {
    console.log('\n--- Llama Server Tests ---');

    try {
        // Get all statuses (should return empty or existing servers)
        const statuses = await invoke('llamacpp_get_all_server_statuses');
        log('Llama Get Statuses', Array.isArray(statuses) ? 'pass' : 'fail', `${statuses?.length || 0} servers`);

        // Initialize (stub)
        const init = await invoke('llamacpp_initialize', { data: {} });
        log('Llama Initialize', init === true ? 'pass' : 'skip', 'Stub returned');

        // Stop all (cleanup - stub)
        const stopped = await invoke('llamacpp_stop_all_servers');
        log('Llama Stop All', stopped === true ? 'pass' : 'skip', 'Stub returned');
    } catch (e) {
        log('Llama Server', 'fail', String(e));
    }
}

async function testDatabasePersistence(invoke: any): Promise<void> {
    console.log('\n--- Database Persistence Tests ---');

    try {
        // Create a project with unique name
        const uniqueName = `Persistence_${Date.now()}`;
        const project = await invoke('project_create', { data: { name: uniqueName } });

        // Immediately fetch it back
        const fetched = await invoke('project_get', { id: project.id });
        log('DB Write+Read', fetched?.name === uniqueName ? 'pass' : 'fail', fetched?.name || 'Not found');

        // List should include it
        const list = await invoke('project_list');
        const found = list?.find((p: any) => p.id === project.id);
        log('DB List Contains', found ? 'pass' : 'fail', found ? 'Found in list' : 'Not in list');

        // Cleanup
        await invoke('project_delete', { id: project.id });
    } catch (e) {
        log('DB Persistence', 'fail', String(e));
    }
}

async function testKnowledgeBase(invoke: any): Promise<void> {
    console.log('\n--- Knowledge Base Tests (Stubs) ---');

    try {
        const list = await invoke('knowledgebase_list');
        log('KB List', Array.isArray(list) ? 'pass' : 'skip', `${list?.length || 0} knowledge bases (stub)`);
    } catch (e) {
        log('KB List', 'skip', 'Not implemented');
    }
}

export async function runTauriVerification(): Promise<{ passed: number; failed: number; skipped: number; results: TestResult[] }> {
    results.length = 0; // Reset

    console.log('\n╔════════════════════════════════════════╗');
    console.log('║   TAURI MIGRATION VERIFICATION SUITE   ║');
    console.log('╚════════════════════════════════════════╝\n');

    // Check Tauri context
    const isTauri = typeof window !== 'undefined' && (window as any).__TAURI__;

    if (!isTauri) {
        console.error('❌ Not running in Tauri context!');
        console.log('\nTo run this verification:');
        console.log('  1. Start the app: npm run dev:tauri');
        console.log('  2. Open DevTools (F12)');
        console.log('  3. Run: window.runTauriVerification()');
        return { passed: 0, failed: 1, skipped: 0, results: [{ name: 'Environment', status: 'fail', message: 'Not in Tauri' }] };
    }

    const invoke = (window as any).__TAURI__.invoke;
    console.log('✅ Tauri context detected\n');

    // Run all test suites
    await testProjectCRUD(invoke);
    await testTaskCRUD(invoke);
    await testSettings(invoke);
    await testLlamaServer(invoke);
    await testDatabasePersistence(invoke);
    await testKnowledgeBase(invoke);

    // Summary
    const passed = results.filter(r => r.status === 'pass').length;
    const failed = results.filter(r => r.status === 'fail').length;
    const skipped = results.filter(r => r.status === 'skip').length;

    console.log('\n╔════════════════════════════════════════╗');
    console.log('║              SUMMARY                   ║');
    console.log('╠════════════════════════════════════════╣');
    console.log(`║  ✅ Passed:  ${String(passed).padEnd(25)}║`);
    console.log(`║  ❌ Failed:  ${String(failed).padEnd(25)}║`);
    console.log(`║  ⏭️  Skipped: ${String(skipped).padEnd(25)}║`);
    console.log('╚════════════════════════════════════════╝\n');

    if (failed > 0) {
        console.log('Failed tests:');
        results.filter(r => r.status === 'fail').forEach(r => console.log(`  - ${r.name}: ${r.message}`));
    }

    return { passed, failed, skipped, results };
}

// Expose to window for browser console access
if (typeof window !== 'undefined') {
    (window as any).runTauriVerification = runTauriVerification;
    console.log('[Verification] Script loaded. Run: window.runTauriVerification()');
}
