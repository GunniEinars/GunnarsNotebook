/**
 * Sample Data Seeder - Populates the workspace with realistic data
 * 
 * Use this to demonstrate agent intelligence (Morning Brief, Resource Guard)
 * on a fresh installation.
 */

import { toolExecutor } from './toolExecutor';
import { createDevSeedAuthority } from './atlasRuntime/mutationAuthority';

export async function seedSampleData() {
    console.log('[Seeder] Starting sample data seeding...');

    // v3.79.23 2b-1 — dev-seed is a development-only pathway. The authority is
    // null in a packaged production runtime, and its scope is bounded to the
    // tools the seeder actually uses. When null, the writes below fail closed.
    const devAuthority = createDevSeedAuthority({
        tools: ['create_project', 'create_task', 'create_note'],
    });
    const seedContext = devAuthority ? { mutationAuthority: devAuthority } : {};

    // 1. Create a Project
    const project = await toolExecutor.execute({
        name: 'create_project',
        args: {
            name: 'Gunnars Notebook Launch',
            description: 'Final preparation and deployment of the Gunnars Notebook application.',
            type: 'Software Development',
            status: 'active',
            budget: 50000,
            color: '#3b82f6'
        }
    }, seedContext);

    const projectId = (project.content.match(/\(ID: (.*?)\)/) || [])[1];
    if (!projectId) return;

    // 2. Create Tasks (Mix of priority and status)
    const tasks = [
        {
            title: 'Verify Ollama Model Stack',
            description: 'Ensure all 5 models are pulled and working correctly.',
            priority: 'high',
            status: 'done',
            dueDate: 'today'
        },
        {
            title: 'Implement Morning Brief UI',
            description: 'Add the modal or panel for the daily briefing.',
            priority: 'high',
            status: 'in-progress',
            dueDate: 'tomorrow'
        },
        {
            title: 'Security Audit of Admin Restraints',
            description: 'Check if user-space tools are accessible without elevation.',
            priority: 'urgent',
            status: 'todo',
            dueDate: 'today'
        },
        {
            title: 'Stakeholder Demo Preparation',
            description: 'Prepare the executive summary report for the final demo.',
            priority: 'medium',
            status: 'todo',
            dueDate: 'next week'
        }
    ];

    for (const task of tasks) {
        await toolExecutor.execute({
            name: 'create_task',
            args: {
                projectId,
                ...task
            }
        }, seedContext);
    }

    // 3. Create a Note (Simulating a meeting)
    await toolExecutor.execute({
        name: 'create_note',
        args: {
            projectId,
            title: 'Sprint Planning Meeting',
            content: `
# Meeting Minutes - Feb 24, 2026
Attendees: Gunnar, Agent Controller

## Decisions
- We will use qwen3:4b as the primary agent worker for its balance of speed/quality.
- Stakeholder reports will be generated as HTML first.

## Action Items
- Gunnar to verify the MSYS2 path.
- Agent to implement the Resource Guard.

## Risks
- Late model delivery could delay the Morning Brief feature.
            `.trim()
        }
    }, seedContext);

    console.log('[Seeder] Sample data seeded successfully.');
}



