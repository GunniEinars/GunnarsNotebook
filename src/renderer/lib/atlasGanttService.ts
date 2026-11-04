/**
 * Atlas Gantt Scheduling Service
 *
 * Sends a project's task list to Atlas (cloud or local) and receives a
 * proposed dependency graph. The caller displays the proposals in a review
 * panel so the user can accept/reject each connection before they are wired.
 *
 * This is a deliberate, bounded AI call — not part of the autonomous loop.
 * It uses the same cloud/local routing pattern as planningLayer.ts.
 */

import { cloudAvailable } from './aiRouting';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
  type FeatureCloudDispatchInput,
} from './featureCloudConsent';
import { ollamaService } from './ollamaService';
import { MODELS } from './models';
import type { Task } from '../../shared/types';
import { buildAtlasAgentPrompt } from './atlasPrompt';
import { isOpenTask } from './taskStatus';

export interface ProposedDependency {
  fromTaskId: string;
  fromTaskTitle: string;
  toTaskId: string;
  toTaskTitle: string;
  reason: string;
}

const SYSTEM_PROMPT = `${buildAtlasAgentPrompt('You are inferring the dependency structure of a project schedule.')}

Your task is to analyse a list of project tasks and identify logical finish-to-start dependencies — meaning Task B cannot begin until Task A is complete.

BASE YOUR ANALYSIS ON:
1. Construction sequence logic (survey → design → permits → fabrication → installation → commissioning)
2. Design-before-construction rules (design drawings must precede physical work)
3. Approval chains (submission → review → approval → proceed)
4. Icelandic construction practices where relevant (ÍST 35:2018)
5. Common sense sequencing from task titles and descriptions

STRICT RULES:
- Only propose a dependency when the sequencing is genuinely necessary
- Keep the dependency graph simple — prefer one clear predecessor per task
- If tasks can run in parallel, do NOT force a dependency between them
- Do not propose circular or redundant dependencies
- Return ONLY valid JSON — no prose, no markdown, no explanation outside the JSON array

OUTPUT FORMAT (JSON array, or empty array if no dependencies make sense):
[
  {
    "fromTaskId": "<id of prerequisite task>",
    "toTaskId": "<id of dependent task>",
    "reason": "One sentence explaining why this sequencing is required"
  }
]`;

function buildPrompt(tasks: Task[], projectName: string): string {
  const taskList = tasks
    .filter((t) => isOpenTask(t))
    .map((t) => {
      const parts = [`- ID: ${t.id}\n  Title: ${t.title}`];
      if (t.description) parts.push(`  Description: ${t.description.slice(0, 120)}`);
      if (t.priority) parts.push(`  Priority: ${t.priority}`);
      if (t.status)   parts.push(`  Status: ${t.status}`);
      return parts.join('\n');
    })
    .join('\n\n');

  return `Project: "${projectName}"

Analyse these tasks and propose the minimum set of finish-to-start dependencies that reflect the correct construction/engineering sequence.

TASKS:
${taskList}

Return a JSON array of dependency objects. Return [] if no dependencies are needed.`;
}

function parseResponse(raw: string, tasks: Task[]): ProposedDependency[] {
  const taskMap = new Map(tasks.map((t) => [t.id, t.title]));

  // Extract JSON array from the response (the model sometimes wraps it in markdown)
  const match = raw.match(/\[[\s\S]*\]/);
  if (!match) return [];

  let parsed: { fromTaskId: string; toTaskId: string; reason: string }[];
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];

  return parsed
    .filter((p) => {
      // Both IDs must exist in the task list and be distinct
      return (
        typeof p.fromTaskId === 'string' &&
        typeof p.toTaskId === 'string' &&
        typeof p.reason === 'string' &&
        taskMap.has(p.fromTaskId) &&
        taskMap.has(p.toTaskId) &&
        p.fromTaskId !== p.toTaskId
      );
    })
    .map((p) => ({
      fromTaskId:    p.fromTaskId,
      fromTaskTitle: taskMap.get(p.fromTaskId) ?? p.fromTaskId,
      toTaskId:      p.toTaskId,
      toTaskTitle:   taskMap.get(p.toTaskId) ?? p.toTaskId,
      reason:        p.reason,
    }));
}

export type FeatureAnalysisOptions = Partial<
  Pick<
    FeatureCloudDispatchInput,
    'projectId' | 'projectName' | 'surface' | 'signal' | 'authorization'
  >
>;

export async function analyzeTaskSchedule(
  tasks: Task[],
  projectName: string,
  options: FeatureAnalysisOptions = {}
): Promise<ProposedDependency[]> {
  if (tasks.length < 2) return [];

  // Ask aiRouting rather than re-deriving the policy. cloudAvailable() is
  // exactly this expression, and hand-copies of it are how routing drifts.
  const useCloud = cloudAvailable();
  const prompt = buildPrompt(tasks, projectName);

  let raw: string;

  if (useCloud) {
    try {
      const gate = await authorizeFeatureCloudDispatch({
        feature: 'gantt_analysis',
        subjectId: options.projectId ?? projectName,
        projectId: options.projectId ?? null,
        projectName: options.projectName ?? projectName,
        surface: options.surface ?? 'headless',
        content: prompt,
        payload: [{ role: 'user', content: prompt }],
        signal: options.signal,
        authorization: options.authorization,
      });
      if (!gate.allowed) throw new Error(gate.notice);
      const cloud = featureCloudService(gate);
      const res = await cloud.chat(prompt, SYSTEM_PROMPT, {
        temperature: 0.1,
        maxTokens: 2000,
      });
      raw = res.response;
    } catch {
      // Cloud failed — fall back to local
      const res = await ollamaService.executeChatRequest(
        prompt,
        SYSTEM_PROMPT,
        undefined,
        MODELS.foreground
      );
      raw = res.content || '';
    }
  } else {
    const res = await ollamaService.executeChatRequest(
      prompt,
      SYSTEM_PROMPT,
      undefined,
      MODELS.foreground
    );
    raw = res.content || '';
  }

  return parseResponse(raw, tasks);
}
