/**
 * Scaffold Session Service
 *
 * Manages the lifecycle of scaffold sessions:
 *   - Create session → Run extraction → Review → Apply / Discard
 *
 * Sessions are persisted in SQLite via Tauri commands so they survive
 * app restarts. The session stores the full extraction result including
 * which items have been created, which are pending, and the session status.
 *
 * Status flow:
 *   pending → extracting → reviewing → applied | discarded
 */

import { tauriAdapter } from './tauriAdapter';
import { eventBus } from './eventBus';
import { synthesizeDocuments, getProjectDocuments, type SynthesisResult, type ScaffoldItemExtended, type SynthesisOptions } from './multiDocSynthesisService';
import { getTemplatePhases } from './projectTemplateEngine';
import { toolExecutor } from './toolExecutor';
import { createSystemAuthority } from './atlasRuntime/mutationAuthority';
import { addTaskDependency, wouldCreateCircularDependency } from './taskDependencyService';
import { entityResolver } from './entityResolver';
import { appLog, appWarn, appError } from '../store/useLogStore';
import { emitDataChanged } from './toolExecutor';
import { buildAtlasAgentPrompt } from './atlasPrompt';

// ── Types ────────────────────────────────────────────────────────────────────

export type ScaffoldSessionStatus = 'pending' | 'extracting' | 'reviewing' | 'applied' | 'discarded';

export interface ScaffoldSession {
  id: string;
  projectId: string;
  kbIds: string[];
  status: ScaffoldSessionStatus;
  extractionJson: string;
  createdItems: string[];  // IDs of items already created
  pendingItems: ScaffoldItemExtended[];  // Items awaiting review
  templateId?: string;
  createdAt: number;
  updatedAt: number;
  /** Full synthesis result (populated after extraction) */
  synthesisResult?: SynthesisResult;
  /** Error message if extraction failed */
  error?: string;
}

export interface ApplyResult {
  taskIds: string[];
  eventIds: string[];
  noteIds: string[];
  dependencyCount: number;
  skippedCount: number;
  errorCount: number;
}

// ── Session Management ───────────────────────────────────────────────────────

/**
 * Create a new scaffold session and start extraction.
 */
export async function createAndExtractSession(
  projectId: string,
  projectName: string,
  options?: SynthesisOptions,
  onProgress?: (message: string) => void
): Promise<ScaffoldSession> {
  const sessionId = `scaffold_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  const now = Date.now();

  // Create session in DB
  const session: ScaffoldSession = {
    id: sessionId,
    projectId,
    kbIds: [],
    status: 'extracting',
    extractionJson: '{}',
    createdItems: [],
    pendingItems: [],
    templateId: options?.templateId,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await tauriAdapter.invoke('scaffold:createSession', {
      sessionData: {
        id: sessionId,
        project_id: projectId,
        kb_ids: '[]',
        status: 'extracting',
        extraction_json: '{}',
        created_items: '[]',
        pending_items: '[]',
        template_id: options?.templateId || null,
        created_at: now,
        updated_at: now,
      },
    });
  } catch (err) {
    appWarn('[ScaffoldSession]', 'DB create failed, continuing in memory', { error: String(err) });
  }

  eventBus.emit('scaffold:started', { sessionId, projectId });

  // ── Incremental detection: find already-applied scaffold items ──────────
  onProgress?.('Checking for existing scaffold items…');
  const existingTaskTitles = new Set<string>();
  try {
    const existingTasks = await tauriAdapter.invoke<any[]>('task:list', { projectId }).catch(() => []);
    for (const task of (existingTasks || [])) {
      if (task.tags?.some((t: string) => t.startsWith('phase:')) || task.tags?.includes('scaffold-summary')) {
        existingTaskTitles.add(task.title);
      }
    }
  } catch {
    // Non-critical — proceed without incremental detection
  }

  // Get documents
  onProgress?.('Fetching project documents…');
  const documents = await getProjectDocuments(projectId);

  if (documents.length === 0) {
    session.status = 'discarded';
    session.error = 'No documents found in project-linked knowledge bases or attached folder';
    await updateSessionInDb(session);
    return session;
  }

  // Get template phases for guidance
  if (options?.templateId) {
    options.templatePhases = getTemplatePhases(options.templateId);
  }
  // else: no template — let the documents guide phase detection

  // Run synthesis
  onProgress?.('Running multi-document synthesis…');
  try {
    const result = await synthesizeDocuments(documents, projectId, projectName, options, onProgress);

    session.synthesisResult = result;
    session.status = 'reviewing';
    session.pendingItems = result.synthesis.allItems;

    // ── Incremental: mark already-existing items as "already applied" ───
    if (existingTaskTitles.size > 0) {
      let duplicateCount = 0;
      for (const item of result.synthesis.allItems) {
        if (existingTaskTitles.has(item.title)) {
          // Lower confidence and add a tag to indicate duplicate
          item.confidence = Math.min(item.confidence, 0.3);
          if (!item.tags) item.tags = [];
          if (!item.tags.includes('already-exists')) {
            item.tags.push('already-exists');
          }
          duplicateCount++;
        }
      }
      if (duplicateCount > 0) {
        appLog('[ScaffoldSession]', `Incremental: ${duplicateCount} items already exist in project, marked as low confidence`);
      }
    }

    session.extractionJson = JSON.stringify(result.synthesis);

    // Track KB IDs used
    const linkedKbs = await tauriAdapter.invoke<Array<{ id: string }>>(
      'project:getLinkedKnowledgeBases',
      { id: projectId }
    ).catch(() => []);
    session.kbIds = (linkedKbs || []).map((kb) => kb.id);

    await updateSessionInDb(session);
    eventBus.emit('scaffold:extraction_done', { sessionId, itemCount: result.synthesis.allItems.length });

    appLog('[ScaffoldSession]', `Session ${sessionId}: extracted ${result.synthesis.allItems.length} items`);
  } catch (err) {
    session.status = 'discarded';
    session.error = String(err);
    await updateSessionInDb(session);
    appError('[ScaffoldSession]', `Session ${sessionId}: extraction failed`, { error: String(err) });
  }

  return session;
}

/**
 * Apply selected scaffold items to the project.
 *
 * This is a multi-phase operation:
 * 1. Create tasks with phase tags
 * 2. Resolve dependency titles to task IDs
 * 3. Apply dependencies (with circular detection)
 * 4. Create phase summary notes
 * 5. Create milestone events
 */
export async function applyScaffoldItems(
  session: ScaffoldSession,
  selectedItems: ScaffoldItemExtended[],
  onProgress?: (message: string) => void
): Promise<ApplyResult> {
  const result: ApplyResult = {
    taskIds: [],
    eventIds: [],
    noteIds: [],
    dependencyCount: 0,
    skippedCount: 0,
    errorCount: 0,
  };

  const auditCtx = {
    aiSource: 'ScaffoldSession',
    // v3.79.23 2b-1 — the user applied a scaffold session. Bounded authority:
    // the session's project plus the exact register tools a scaffold declares.
    mutationAuthority: createSystemAuthority({
      subsystem: 'scaffold',
      projectId: session.projectId,
      tools: [
        'create_task',
        'create_event',
        'create_note',
        'create_risk',
        'create_rfi',
        'create_submittal',
      ],
    }),
  };

  onProgress?.(`Creating ${selectedItems.length} items…`);

  // ── Phase 1: Create items with phase tags ──────────────────────────────
  for (const item of selectedItems) {
    try {
      if (item.type === 'task') {
        // Build tags including phase tag
        const tags = [...(item.tags || [])];
        if (item.parentPhase && !tags.some((t) => t.startsWith('phase:'))) {
          tags.push(`phase:${item.parentPhase}`);
        }

        await toolExecutor.execute(
          {
            name: 'create_task',
            args: {
              title: item.title,
              description: item.description || '',
              priority: item.priority || 'medium',
              status: 'todo',
              dueDate: item.date,
              projectId: session.projectId,
              tags,
              estimatedHours: item.estimatedHours,
            },
          },
          auditCtx
        );

        result.taskIds.push(item.title);
      } else if (item.type === 'event') {
        const tags = [...(item.tags || [])];
        if (item.parentPhase && !tags.some((t) => t.startsWith('phase:'))) {
          tags.push(`phase:${item.parentPhase}`);
        }

        await toolExecutor.execute(
          {
            name: 'create_event',
            args: {
              title: item.title,
              startDate: item.date || new Date().toISOString().split('T')[0],
              projectId: session.projectId,
              type: tags.includes('milestone') ? 'milestone' : 'other',
            },
          },
          auditCtx
        );

        result.eventIds.push(item.title);
      } else if (item.type === 'note') {
        await toolExecutor.execute(
          {
            name: 'create_note',
            args: {
              title: item.title,
              content: item.content || '',
              projectId: session.projectId,
            },
          },
          auditCtx
        );

        result.noteIds.push(item.title);
      } else if (item.type === 'risk') {
        let extra: Record<string, any> = {};
        try { if (item.content) extra = JSON.parse(item.content); } catch { /* ok */ }
        await toolExecutor.execute(
          { name: 'create_risk', args: {
            title: item.title,
            description: extra.description || item.description || '',
            category: extra.category || 'general',
            likelihood: extra.likelihood ?? 2,
            impact: extra.impact ?? 2,
            status: 'open',
            projectId: session.projectId,
          }},
          auditCtx
        );
        result.noteIds.push(`[RISK] ${item.title}`);
      } else if (item.type === 'rfi') {
        let extra: Record<string, any> = {};
        try { if (item.content) extra = JSON.parse(item.content); } catch { /* ok */ }
        await toolExecutor.execute(
          { name: 'create_rfi', args: {
            subject: extra.subject || item.title,
            question: extra.question || item.description || '',
            specRef: extra.specRef || '',
            priority: extra.priority || 'medium',
            projectId: session.projectId,
          }},
          auditCtx
        );
        result.noteIds.push(`[RFI] ${item.title}`);
      } else if (item.type === 'submittal') {
        let extra: Record<string, any> = {};
        try { if (item.content) extra = JSON.parse(item.content); } catch { /* ok */ }
        await toolExecutor.execute(
          { name: 'create_submittal', args: {
            title: item.title,
            description: extra.description || item.description || '',
            submittalType: extra.submittalType || 'shop_drawing',
            status: 'draft',
            projectId: session.projectId,
          }},
          auditCtx
        );
        result.noteIds.push(`[SUBMITTAL] ${item.title}`);
      }
    } catch (err) {
      result.errorCount++;
      appError('[ScaffoldSession]', `Failed to create item: ${item.title}`, { error: String(err) });
    }
  }

  // ── Phase 2: Resolve and apply dependencies ────────────────────────────
  onProgress?.('Applying dependencies…');

  // Build title→ID map from actual DB records (not from toolExecutor return values)
  const titleToIdMap = new Map<string, string>();
  try {
    const allTasks = await tauriAdapter.invoke<any[]>('task:list', { projectId: session.projectId }).catch(() => []);
    if (allTasks && Array.isArray(allTasks)) {
      for (const t of allTasks) {
        if (t.title && t.id) {
          // Use first-wins for duplicate titles — most recent task is the one we just created
          if (!titleToIdMap.has(t.title)) {
            titleToIdMap.set(t.title, t.id);
          }
        }
      }
    }
  } catch (err) {
    appWarn('[ScaffoldSession]', 'Failed to build title→ID map, dependency resolution may be incomplete', { error: String(err) });
  }

  const tasksWithDeps = selectedItems.filter(
    (item) => item.type === 'task' && item.dependencies && item.dependencies.length > 0
  );

  for (const item of tasksWithDeps) {
    const taskTitle = item.title;
    if (!taskTitle) continue;

    for (const depTitle of item.dependencies || []) {
      const dependsOnId = titleToIdMap.get(depTitle);
      const taskId = titleToIdMap.get(taskTitle);

      if (!dependsOnId) {
        // Try fuzzy resolution via entityResolver
        try {
          const resolved = await entityResolver.resolve(depTitle, 'task', { projectId: session.projectId });
          if (resolved && resolved.confidence >= 0.6 && taskId) {
            const tasks = await tauriAdapter.invoke<any[]>('task:list', { projectId: session.projectId }).catch(() => []);
            if (!wouldCreateCircularDependency(tasks, resolved.id, taskId)) {
              await addTaskDependency(taskId, resolved.id);
              result.dependencyCount++;
            }
          }
        } catch {
          result.skippedCount++;
        }
        continue;
      }

      if (!taskId) {
        result.skippedCount++;
        continue;
      }

      // Both tasks exist — check for circular dependency and apply
      try {
        // Fetch tasks for circular detection
        const tasks = await tauriAdapter.invoke<any[]>('task:list', { projectId: session.projectId }).catch(() => []);

        if (wouldCreateCircularDependency(tasks, dependsOnId, taskId)) {
          result.skippedCount++;
          appWarn('[ScaffoldSession]', `Skipping circular dependency: ${item.title} → ${depTitle}`);
          continue;
        }

        await addTaskDependency(taskId, dependsOnId);
        result.dependencyCount++;
      } catch (err) {
        result.skippedCount++;
        appWarn('[ScaffoldSession]', `Failed to add dependency: ${item.title} → ${depTitle}`, { error: String(err) });
      }
    }
  }

  // ── Phase 3: Create phase summary notes (only for phases with selected items) ──
  if (session.synthesisResult) {
    const phases = session.synthesisResult.synthesis.phases;
    const selectedTitles = new Set(selectedItems.map((i) => i.title));

    for (const phase of phases) {
      if (phase.tasks.length === 0 && phase.milestones.length === 0) continue;

      // Only create phase notes if at least one item from this phase was selected
      const phaseSelectedTasks = phase.tasks.filter((t) => selectedTitles.has(t.title));
      const phaseSelectedMilestones = phase.milestones.filter((m) => selectedTitles.has(m.title));
      if (phaseSelectedTasks.length === 0 && phaseSelectedMilestones.length === 0) continue;

      const content = [
        `# ${phase.name}`,
        '',
        phase.description ? `${phase.description}\n` : '',
        `**Tasks:** ${phaseSelectedTasks.length} of ${phase.tasks.length} selected`,
        `**Milestones:** ${phaseSelectedMilestones.length} of ${phase.milestones.length} selected`,
        phase.risks.length > 0 ? `\n**Risks:**\n${phase.risks.map((r) => `- ${r}`).join('\n')}` : '',
        '',
        '**Tasks:**',
        ...phaseSelectedTasks.map((t) => `- [${t.priority || 'medium'}] ${t.title}${t.date ? ` (${t.date})` : ''}`),
        '',
        '**Milestones:**',
        ...phaseSelectedMilestones.map((m) => `- ${m.title}${m.date ? ` (${m.date})` : ''}`),
      ].join('\n');

      try {
        await toolExecutor.execute(
          {
            name: 'create_note',
            args: {
              title: `Phase: ${phase.name}`,
              content,
              projectId: session.projectId,
              tags: [`phase:${phase.name}`, 'scaffold-summary'],
            },
          },
          auditCtx
        );
      } catch {
        // Non-critical failure
      }
    }
  }

  // ── Update session status ───────────────────────────────────────────────
  session.status = 'applied';
  session.createdItems = [...result.taskIds, ...result.eventIds, ...result.noteIds];
  session.updatedAt = Date.now();
  await updateSessionInDb(session);

  eventBus.emit('scaffold:items_applied', {
    sessionId: session.id,
    taskIds: result.taskIds,
    eventIds: result.eventIds,
    noteIds: result.noteIds,
  });

  // Emit data change events
  emitDataChanged({ type: 'task', action: 'create' });
  emitDataChanged({ type: 'event', action: 'create' });
  emitDataChanged({ type: 'note', action: 'create' });

  // ── Update living project brief with scaffold data ───────────────────────
  if (session.synthesisResult?.synthesis) {
    try {
      const { updateBriefWithScaffold } = await import('./livingProjectBrief');
      const synth = session.synthesisResult.synthesis;
      updateBriefWithScaffold(session.projectId, {
        phases: synth.phases.map((p) => ({
          name: p.name,
          taskCount: p.tasks.length,
          milestoneCount: p.milestones.length,
          risks: p.risks,
        })),
        stakeholders: synth.unifiedStakeholders.map((s) => ({
          name: s.name,
          roles: s.roles || [],
        })),
        risks: synth.phases.flatMap((p) =>
          p.risks.map((r) => ({ description: r, severity: 'medium' }))
        ),
      });
      appLog('[ScaffoldSession]', `Living brief updated for project ${session.projectId}`);
    } catch (err) {
      // Non-critical — brief update failure shouldn't block the apply result
      appWarn('[ScaffoldSession]', 'Failed to update living brief after scaffold apply', { error: String(err) });
    }
  }

  onProgress?.(`Applied ${result.taskIds.length} tasks, ${result.eventIds.length} events, ${result.noteIds.length} notes with ${result.dependencyCount} dependencies`);

  return result;
}

/**
 * Discard a scaffold session.
 */
export async function discardSession(sessionId: string): Promise<void> {
  try {
    await tauriAdapter.invoke('scaffold:discardSession', { sessionId });
    eventBus.emit('scaffold:session_discarded', { sessionId });
  } catch (err) {
    appWarn('[ScaffoldSession]', 'Failed to discard session in DB', { error: String(err) });
  }
}

/**
 * Refine a scaffold session with AI.
 * Takes user feedback, sends to AI, returns modified items.
 */
export interface ScaffoldSessionCloudOptions {
  surface?: 'interactive' | 'headless';
  authorization?: import('./cloudConsent').TurnCloudAuthorization | null;
  signal?: AbortSignal;
  projectName?: string;
}

export async function refineScaffoldSession(
  session: ScaffoldSession,
  userFeedback: string,
  onProgress?: (message: string) => void,
  options: ScaffoldSessionCloudOptions = {}
): Promise<ScaffoldItemExtended[]> {
  onProgress?.('Refining scaffold with AI…');

  const { getCloudService } = await import('./cloudProviderFactory');
  const { ollamaService } = await import('./ollamaService');
  const { MODELS } = await import('./models');

  const currentItems = session.synthesisResult?.synthesis.allItems || session.pendingItems;
  const itemsSummary = currentItems.slice(0, 50).map((i) => `- [${i.type}] ${i.title} (phase: ${i.parentPhase || 'none'}, conf: ${i.confidence})`).join('\n');

  const systemPrompt = `${buildAtlasAgentPrompt(
    'You are refining an extracted project structure.'
  )}

The user has reviewed the extracted project structure and wants to make changes.

Current items:
${itemsSummary}

User feedback: ${userFeedback}

Produce ONLY the NEW or MODIFIED items as action blocks. Do not reproduce existing items unless they are being modified.`;

  const userPrompt = `Refine the project structure based on this feedback: "${userFeedback}"

Produce action blocks with parentPhase and dependencies for any new or modified items.`;

  let rawResponse = '';

  try {
    const cloudService = getCloudService();
    let usedCloud = false;
    if (cloudService.isConfigured()) {
      // P1-02: a configured provider is not consent. Refine only through the
      // ONE feature gate; a refusal falls back to the local model.
      const { authorizeFeatureCloudDispatch, featureCloudService } = await import(
        './featureCloudConsent'
      );
      const gate = await authorizeFeatureCloudDispatch({
        feature: 'scaffold',
        subjectId: session.projectId,
        projectId: session.projectId,
        projectName: options.projectName,
        surface: options.surface ?? 'headless',
        content: userPrompt,
        payload: [{ role: 'user', content: userPrompt }],
        signal: options.signal,
        authorization: options.authorization,
      });
      if (gate.allowed) {
        const res = await featureCloudService(gate).chat(userPrompt, systemPrompt, {
          maxTokens: 2048,
        });
        rawResponse = res.response || '';
        usedCloud = true;
      }
    }
    if (!usedCloud) {
      const res = await ollamaService.executeChatRequest(
        userPrompt,
        systemPrompt,
        undefined,
        MODELS.foreground
      );
      rawResponse = res.content || '';
    }
  } catch (err) {
    appError('[ScaffoldSession]', 'Refinement AI call failed', { error: String(err) });
    return [];
  }

  // Parse the response as scaffold items
  const fenceRegex = /```(?:action|ac)\s*\n?([\s\S]*?)```/g;
  const newItems: ScaffoldItemExtended[] = [];
  let m: RegExpExecArray | null;

  while ((m = fenceRegex.exec(rawResponse)) !== null) {
    const raw = m[1].trim();
    if (!raw) continue;

    try {
      const parsed = JSON.parse(raw) as Record<string, any>;
      const tool: string = parsed.tool ?? '';
      const args: Record<string, any> = parsed.args ?? {};
      const confidence = typeof parsed.confidence === 'number' ? Math.min(1, Math.max(0, parsed.confidence)) : 1.0;
      const dependencies: string[] = Array.isArray(parsed.dependencies) ? parsed.dependencies : [];

      if (tool === 'create_task') {
        const tags: string[] = Array.isArray(args.tags) ? args.tags : [];
        if (args.parentPhase && !tags.some((t) => t.startsWith('phase:'))) {
          tags.push(`phase:${args.parentPhase}`);
        }
        newItems.push({
          type: 'task',
          title: args.title || 'Untitled Task',
          priority: args.priority,
          date: args.dueDate,
          confidence,
          parentPhase: args.parentPhase,
          estimatedHours: args.estimatedHours,
          tags,
          dependencies: dependencies.length > 0 ? dependencies : undefined,
          dependencyConfidence: dependencies.length > 0 ? 0.7 : undefined,
          sourceDocId: 'refinement',
          sourceDocName: 'AI Refinement',
        });
      } else if (tool === 'create_event') {
        newItems.push({
          type: 'event',
          title: args.title || 'Untitled Event',
          date: args.startDate,
          confidence,
          parentPhase: args.parentPhase,
          tags: args.tags,
          sourceDocId: 'refinement',
          sourceDocName: 'AI Refinement',
        });
      } else if (tool === 'create_note') {
        newItems.push({
          type: 'note',
          title: args.title || 'Untitled Note',
          content: args.content || '',
          confidence,
          parentPhase: args.parentPhase,
          sourceDocId: 'refinement',
          sourceDocName: 'AI Refinement',
        });
      }
    } catch {
      // skip malformed block
    }
  }

  onProgress?.(`Refinement produced ${newItems.length} new/modified items`);
  return newItems;
}

/**
 * List scaffold sessions for a project.
 */
export async function listSessions(projectId: string): Promise<ScaffoldSession[]> {
  try {
    const rows = await tauriAdapter.invoke<Array<any>>('scaffold:listSessions', { projectId });
    if (!rows || !Array.isArray(rows)) return [];

    return rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      kbIds: JSON.parse(row.kb_ids || '[]'),
      status: row.status,
      extractionJson: row.extraction_json || '{}',
      createdItems: JSON.parse(row.created_items || '[]'),
      pendingItems: JSON.parse(row.pending_items || '[]'),
      templateId: row.template_id || undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  } catch (err) {
    appLog('[ScaffoldSession]', 'DB list failed', { error: String(err) });
    return [];
  }
}

/**
 * Get a single session by ID.
 */
export async function getSession(sessionId: string): Promise<ScaffoldSession | null> {
  try {
    const row = await tauriAdapter.invoke<any>('scaffold:getSession', { sessionId });
    if (!row) return null;

    return {
      id: row.id,
      projectId: row.project_id,
      kbIds: JSON.parse(row.kb_ids || '[]'),
      status: row.status,
      extractionJson: row.extraction_json || '{}',
      createdItems: JSON.parse(row.created_items || '[]'),
      pendingItems: JSON.parse(row.pending_items || '[]'),
      templateId: row.template_id || undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  } catch (err) {
    appLog('[ScaffoldSession]', 'DB get failed', { error: String(err) });
    return null;
  }
}

// ── DB Helpers ────────────────────────────────────────────────────────────────

async function updateSessionInDb(session: ScaffoldSession): Promise<void> {
  try {
    await tauriAdapter.invoke('scaffold:updateSession', {
      sessionId: session.id,
      updateData: {
        status: session.status,
        kb_ids: JSON.stringify(session.kbIds),
        extraction_json: session.extractionJson,
        created_items: JSON.stringify(session.createdItems),
        pending_items: JSON.stringify(session.pendingItems),
        template_id: session.templateId || null,
        updated_at: Date.now(),
      },
    });
  } catch (err) {
    appLog('[ScaffoldSession]', 'DB update failed', { error: String(err) });
  }
}
