import { z } from 'zod';

// Project validation schemas
export const projectSchema = z.object({
  name: z.string().min(1, 'Project name is required').max(200),
  description: z.string().max(5000).default(''),
  type: z.enum(['construction', 'software', 'general', 'research', 'design']),
  status: z.enum(['planning', 'active', 'on-hold', 'completed', 'archived']),
  startDate: z.date().nullable().optional(),
  endDate: z.date().nullable().optional(),
  budget: z.number().nonnegative().nullable().optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default('#3b82f6'),
  icon: z.string().nullable().optional(),
});

export const taskSchema = z.object({
  title: z.string().min(1, 'Task title is required').max(300),
  description: z.string().max(5000).default(''),
  status: z.enum(['todo', 'in-progress', 'review', 'blocked', 'done']),
  priority: z.enum(['low', 'medium', 'high', 'critical', 'urgent']),
  assignee: z.string().nullable().optional(),
  estimatedHours: z.number().nonnegative().nullable().optional(),
  actualHours: z.number().nonnegative().nullable().optional(),
  dependencies: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  dueDate: z.date().nullable().optional(),
  startDate: z.date().nullable().optional(),
  kanbanColumn: z.string().default('todo'),
  sortOrder: z.number().default(0),
});

export const noteSchema = z.object({
  title: z.string().min(1, 'Note title is required').max(300),
  content: z.string(),
  plainText: z.string(),
  tags: z.array(z.string()).default([]),
  isPinned: z.boolean().default(false),
  projectId: z.string().nullable().optional(),
});

export const eventSchema = z.object({
  title: z.string().min(1, 'Event title is required').max(300),
  description: z.string().max(2000).default(''),
  startTime: z.date(),
  endTime: z.date(),
  allDay: z.boolean().default(false),
  projectId: z.string().nullable().optional(),
  taskId: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  attendees: z.array(z.string()).default([]),
  color: z.string().nullable().optional(),
});

export const calculationSchema = z.object({
  name: z.string().min(1, 'Calculation name is required').max(200),
  description: z.string().max(2000).default(''),
  type: z.enum(['budget', 'materials', 'timeline', 'resources', 'custom']),
  formula: z.string().min(1, 'Formula is required'),
  variables: z.record(z.number()),
  unit: z.string().nullable().optional(),
});

export const settingsSchema = z.object({
  theme: z.enum(['light', 'dark', 'system']).default('system'),
  aiProvider: z.enum(['anthropic', 'openai', 'ollama']).default('ollama'),
  apiKey: z.string().nullable().optional(),
  autoSave: z.boolean().default(true),
  autoSaveInterval: z.number().min(1).max(60).default(5),
  defaultProjectType: z.enum(['construction', 'software', 'general', 'research', 'design']).default('general'),
  dateFormat: z.string().default('MMM dd, yyyy'),
  timeFormat: z.enum(['12h', '24h']).default('24h'),
  language: z.string().default('en'),
  backupEnabled: z.boolean().default(true),
  backupFrequency: z.enum(['daily', 'weekly', 'monthly']).default('weekly'),
  backupLocation: z.string().nullable().optional(),
});

// Utility validation functions
export function validateEmail(email: string): boolean {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
}

export function validateUrl(url: string): boolean {
  try {
    new URL(url);
    return true;
  } catch {
    return false;
  }
}

export function sanitizeFileName(name: string): string {
  return name.replace(/[^a-z0-9_\-.]/gi, '_');
}

export function validateHexColor(color: string): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test(color);
}
