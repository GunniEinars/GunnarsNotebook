import { test, expect } from '@playwright/test';

/**
 * Tauri E2E Tests
 * 
 * Uses a mock Tauri IPC layer to validate frontend flow and persistence.
 * Mocks are backed by sessionStorage to simulate backend persistence across reloads.
 */

test.describe('Gunnars Notebook - E2E Tests', () => {
    test.describe.configure({ mode: 'serial' });

    test.beforeEach(async ({ page }) => {
        // Mock Tauri IPC with persistence using sessionStorage
        await page.addInitScript(() => {
            const mockDb = {
                get projects() { return JSON.parse(sessionStorage.getItem('mock_projects') || '[]'); },
                set projects(v) { sessionStorage.setItem('mock_projects', JSON.stringify(v)); },
                get tasks() { return JSON.parse(sessionStorage.getItem('mock_tasks') || '[]'); },
                set tasks(v) { sessionStorage.setItem('mock_tasks', JSON.stringify(v)); }
            };

            (window as any).__TAURI__ = {
                invoke: async (cmd: string, args: any) => {
                    console.log(`[MockIPC] ${cmd}`, args);

                    switch (cmd) {
                        case 'project_create': {
                            const p = {
                                id: 'proj_' + Date.now(),
                                name: args.data.name,
                                description: args.data.description,
                                type: 'general',
                                status: 'planning',
                                updated_at: Date.now()
                            };
                            mockDb.projects = [...mockDb.projects, p];
                            return p;
                        }
                        case 'project_list':
                            return mockDb.projects;
                        case 'project_get':
                            return mockDb.projects.find((p: any) => p.id === args.id);
                        case 'project_delete':
                            mockDb.projects = mockDb.projects.filter((p: any) => p.id !== args.id);
                            return;

                        case 'task_create': {
                            const t = {
                                id: 'task_' + Date.now(),
                                project_id: args.data.projectId,
                                title: args.data.title,
                                priority: args.data.priority,
                                status: args.data.status,
                                updated_at: Date.now()
                            };
                            mockDb.tasks = [...mockDb.tasks, t];
                            return t;
                        }
                        case 'task_list':
                            return mockDb.tasks.filter((t: any) => t.project_id === args.project_id);
                        case 'task_update': {
                            const tasks = mockDb.tasks;
                            const idx = tasks.findIndex((t: any) => t.id === args.id);
                            if (idx !== -1) {
                                tasks[idx] = { ...tasks[idx], ...args.data, updated_at: Date.now() };
                                mockDb.tasks = tasks;
                                return tasks[idx];
                            }
                            return null;
                        }
                        case 'settings_get':
                            return { theme: 'system', aiProvider: 'llamacpp' };

                        default:
                            console.warn(`[MockIPC] Unhandled command: ${cmd}`);
                            return null;
                    }
                }
            };
        });
    });

    test('should start the application', async ({ page }) => {
        await page.goto('/');
        await expect(page.locator('body')).toBeVisible();
        // Check for sidebar or main content
        await expect(page.locator('nav').first()).toBeVisible();
    });

    test('should create a new project', async ({ page }) => {
        await page.goto('/projects');

        // Find "New Project" button (adjust selector to your actual UI)
        // Trying common selectors
        const createBtn = page.locator('button', { hasText: /New|Create/ }).first();
        await createBtn.click();

        // Fill form
        await page.locator('input[name="name"], input[placeholder*="Name"]').fill('E2E Test Project');
        await page.locator('textarea, input[name="description"]').fill('Created by Playwright');

        // Save
        await page.locator('button[type="submit"], button:has-text("Save"), button:has-text("Create")').click();

        // Verify
        await expect(page.getByText('E2E Test Project')).toBeVisible();
    });

    test('should create a task in the project', async ({ page }) => {
        await page.goto('/projects');
        await page.getByText('E2E Test Project').click();

        // Click Add Task
        await page.locator('button', { hasText: /Add Task|New Task/ }).click();

        // Fill task
        await page.locator('input[name="title"], input[placeholder*="title"]').fill('E2E Task');

        // Save
        await page.locator('button[type="submit"], button:has-text("Save"), button:has-text("Add")').click();

        // Verify
        await expect(page.getByText('E2E Task')).toBeVisible();
    });

    test('should persist data after page reload', async ({ page }) => {
        await page.goto('/projects');
        await page.reload();
        await expect(page.getByText('E2E Test Project')).toBeVisible();
    });
});
