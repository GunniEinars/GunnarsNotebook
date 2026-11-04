/**
 * Kickoff Wizard Service
 *
 * Takes a free-text project description and generates a full project structure
 * from scratch using Atlas (cloud or local).
 *
 * Output is a synthetic ScaffoldSession in exactly the format ScaffoldReviewModal
 * expects — so the user gets the same familiar review experience whether they
 * scaffolded from documents or from a description.
 *
 * Items are grouped into construction/engineering phases. The AI is instructed
 * to output valid JSON that maps to ScaffoldItemExtended[].
 */

import { isAnyCloudConfigured } from './cloudProviderFactory';
import { providerUsesCloud } from './aiRouting';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
  type FeatureCloudDispatchInput,
} from './featureCloudConsent';
import { ollamaService } from './ollamaService';
import { MODELS } from './models';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import type { ScaffoldSession } from './scaffoldSessionService';
import type { ScaffoldItemExtended, PhaseExtraction } from './multiDocSynthesisService';
import { buildAtlasAgentPrompt } from './atlasPrompt';

export interface KickoffInput {
  projectId: string;
  projectName: string;
  projectType: string;
  description: string;
  deadline?: string;         // ISO date string
  teamMembers?: string[];    // Names for assignedTo hints
  language?: 'en' | 'is';
}

// ── System prompt ──────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `${buildAtlasAgentPrompt('You are generating the initial structure for a new project.')}

Your task: generate a complete initial project structure for a new project based on the provided description.

OUTPUT FORMAT — respond with ONLY a valid JSON object, no prose:
{
  "phases": [
    {
      "name": "Phase name",
      "order": 1,
      "description": "Short phase description",
      "items": [
        {
          "type": "task|event|risk|rfi",
          "title": "...",
          "description": "Optional detail",
          "priority": "low|medium|high|urgent|critical",
          "daysFromStart": 7,
          "estimatedHours": 8,
          "tags": ["optional", "tags"]
        }
      ]
    }
  ]
}

CONSTRUCTION PHASE GUIDELINES:
- Use realistic phases: Survey/Investigation, Design, Permits & Approvals, Procurement, Construction, Testing/Commissioning, Close-out
- Only include phases relevant to this project type — don't force all phases
- Include 4–8 tasks per phase maximum
- Include key milestones as type "event"
- Include 2–3 critical risks per project as type "risk"
- Include likely RFI starters as type "rfi" if relevant
- Set daysFromStart relative to the project kick-off date
- Prioritise: critical/urgent for blockers, high for key tasks, medium/low for support tasks

RULES:
- Output ONLY the JSON — no text before or after
- Keep titles concise (under 60 chars)
- Make items specific to the described project, not generic`;

// ── AI call ────────────────────────────────────────────────────────────────────

function buildPrompt(input: KickoffInput): string {
  const lines = [
    `Project name: "${input.projectName}"`,
    `Project type: ${input.projectType}`,
    `Description: ${input.description}`,
  ];

  if (input.deadline) {
    const deadlineDays = Math.round(
      (new Date(input.deadline).getTime() - Date.now()) / 86_400_000
    );
    lines.push(`Deadline: ${input.deadline} (${deadlineDays} days from today)`);
  }

  if (input.teamMembers && input.teamMembers.length > 0) {
    lines.push(`Team members: ${input.teamMembers.join(', ')}`);
  }

  if (input.language === 'is') {
    lines.push('Write task/event/risk titles in Icelandic.');
  }

  return lines.join('\n');
}

function parseItems(_input: KickoffInput, phases: any[]): {
  phases: PhaseExtraction[];
  allItems: ScaffoldItemExtended[];
} {
  const startDate = Date.now();
  const resultPhases: PhaseExtraction[] = [];
  const allItems: ScaffoldItemExtended[] = [];

  for (const phase of phases) {
    const phaseName = phase.name || 'General';
    const tasks: ScaffoldItemExtended[] = [];
    const milestones: ScaffoldItemExtended[] = [];

    for (const raw of phase.items || []) {
      if (!raw.title) continue;

      const daysFromStart = typeof raw.daysFromStart === 'number' ? raw.daysFromStart : 0;
      const itemDate = new Date(startDate + daysFromStart * 86_400_000).toISOString().slice(0, 10);

      const item: ScaffoldItemExtended = {
        type:           raw.type === 'event' ? 'event'
                      : raw.type === 'risk'  ? 'risk'
                      : raw.type === 'rfi'   ? 'rfi'
                      : 'task',
        title:          String(raw.title).slice(0, 120),
        description:    raw.description || '',
        priority:       raw.priority || 'medium',
        confidence:     0.85,
        parentPhase:    phaseName,
        estimatedHours: typeof raw.estimatedHours === 'number' ? raw.estimatedHours : undefined,
        date:           itemDate,
        tags:           Array.isArray(raw.tags) ? raw.tags.filter((t: unknown) => typeof t === 'string') : [],
        sourceDocName:  'AI Kickoff Wizard',
        source:         'kb' as const,
      };

      if (item.type === 'event') milestones.push(item);
      else tasks.push(item);

      allItems.push(item);
    }

    resultPhases.push({
      name:        phaseName,
      description: phase.description || '',
      order:       typeof phase.order === 'number' ? phase.order : resultPhases.length + 1,
      tasks,
      milestones,
      risks:       [],
    });
  }

  return { phases: resultPhases, allItems };
}

// ── Main export ────────────────────────────────────────────────────────────────

export async function generateProjectStructure(
  input: KickoffInput,
  options: Partial<
    Pick<
      FeatureCloudDispatchInput,
      'projectId' | 'projectName' | 'surface' | 'signal' | 'authorization'
    >
  > = {}
): Promise<ScaffoldSession> {
  const prompt = buildPrompt(input);

  const { aiProvider } = useAiSettingsStore.getState() as { aiProvider: string };
  const useCloud = providerUsesCloud(aiProvider) && isAnyCloudConfigured();

  let raw: string;

  if (useCloud) {
    try {
      const gate = await authorizeFeatureCloudDispatch({
        feature: 'kickoff',
        subjectId: input.projectId,
        projectId: options.projectId ?? input.projectId ?? null,
        projectName: options.projectName,
        surface: options.surface ?? 'headless',
        content: prompt,
        payload: [{ role: 'user', content: prompt }],
        signal: options.signal,
        authorization: options.authorization,
      });
      if (!gate.allowed) throw new Error(gate.notice);
      const cloud = featureCloudService(gate);
      const res   = await cloud.chat(prompt, SYSTEM_PROMPT, { temperature: 0.1, maxTokens: 3000 });
      raw         = res.response;
    } catch {
      const res = await ollamaService.executeChatRequest(prompt, SYSTEM_PROMPT, undefined, MODELS.foreground);
      raw       = res.content || '';
    }
  } else {
    const res = await ollamaService.executeChatRequest(prompt, SYSTEM_PROMPT, undefined, MODELS.foreground);
    raw       = res.content || '';
  }

  // Extract JSON from the response
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error('Atlas did not return valid JSON. Please try again.');
  }

  let parsed: { phases?: any[] };
  try {
    parsed = JSON.parse(jsonMatch[0]);
  } catch {
    throw new Error('Could not parse Atlas response as JSON. Please try again.');
  }

  const { phases, allItems } = parseItems(input, parsed.phases || []);

  if (allItems.length === 0) {
    throw new Error('Atlas generated no items. Try a more detailed project description.');
  }

  // Build a synthetic ScaffoldSession compatible with ScaffoldReviewModal
  const now = Date.now();
  const session: ScaffoldSession = {
    id:              `kickoff_${now}_${Math.random().toString(36).slice(2, 8)}`,
    projectId:       input.projectId,
    kbIds:           [],
    status:          'reviewing',
    extractionJson:  '{}',
    createdItems:    [],
    pendingItems:    allItems,
    createdAt:       now,
    updatedAt:       now,
    synthesisResult: {
      projectId:         input.projectId,
      projectName:       input.projectName,
      perDocExtractions: [],
      synthesis: {
        unifiedStakeholders: (input.teamMembers || []).map((name) => ({
          name,
          roles: [],
          mentionedIn: ['description'],
        })),
        unifiedTimeline:  [],
        conflictingDates: [],
        phases,
        unassignedItems:  [],
        allItems,
      },
      processingTimeMs: 0,
    },
  };

  return session;
}
