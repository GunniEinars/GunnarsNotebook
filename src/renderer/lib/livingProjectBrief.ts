/**
 * Living Project Brief System — Generalized
 *
 * Auto-updates the project overview document based on:
 * - Meeting summaries
 * - Decisions made
 * - Action items completed
 * - Risks identified
 * - Scaffold extraction results (phases, stakeholders, risks)
 * - Task completion tracking (phase progress from task tags)
 * - Document analysis integration
 *
 * Changes from original:
 * - Removed all hardcoded Icelandic strings — uses language-detected templates
 * - Added scaffold integration: auto-updates with phases, stakeholders, risks
 * - Added task completion tracking: phase progress from 'phase:X' tags
 * - Added document analysis integration: key decisions and risks update brief
 * - Stored in SQLite project_briefs table (not just in-memory Map)
 */

import { MeetingAnalysis } from './meetingNoteProcessor';
import { getProject } from './projectStateManager';
import { ollamaService } from './ollamaService';
import { tauriAdapter } from './tauriAdapter';
import { detectLanguage } from './catchup/languageDetector';
import { eventBus } from './eventBus';
import { buildAtlasAgentPrompt } from './atlasPrompt';
import { isOpenTask, isCompletedTask } from './taskStatus';
import { formatDate } from './dateFormat';
import type { SourceClass, EvidenceBasis, EvidenceEpistemic, Currentness } from './evidence/types';

// ── Types ────────────────────────────────────────────────────────────────────

export interface Milestone {
  id: string;
  title: string;
  dueDate?: string;
  status: 'pending' | 'in_progress' | 'completed';
  description?: string;
}

export interface Update {
  date: string;
  type: 'meeting' | 'decision' | 'action' | 'milestone' | 'scaffold' | 'document';
  summary: string;
}

export interface PhaseProgress {
  name: string;
  tagValue: string; // e.g., 'Design' (matches 'phase:Design' tag)
  status: 'not_started' | 'in_progress' | 'complete';
  progressPercent: number;
  taskCount: number;
  completedTaskCount: number;
}

export interface StakeholderEntry {
  name: string;
  role: string;
}

export interface DecisionEntry {
  decision: string;
  date: string;
  source: string;
}

export interface RiskEntry {
  description: string;
  severity: string;
  mitigation?: string;
}

export interface NextDeadline {
  title: string;
  date: string;
  daysAway: number;
}

export interface ProjectBrief {
  projectId: string;
  lastUpdated: string;
  version: number;
  language: string; // Auto-detected

  // Core sections
  overview: string;
  goals: string[];
  currentStatus: string;

  // Phase tracking (derived from task tags like 'phase:Design')
  phases: PhaseProgress[];

  // Auto-populated from scaffold + ongoing analysis
  keyStakeholders: StakeholderEntry[];
  keyDecisions: DecisionEntry[];
  risks: RiskEntry[];

  // Timeline
  milestones: Milestone[];
  nextDeadlines: NextDeadline[];

  // Stats
  totalTasks: number;
  completedTasks: number;
  overdueTasks: number;
  totalMeetings: number;
  totalDecisions: number;
  totalActions: number;
  completedActions: number;

  recentUpdates: Update[];

  /**
   * Phase 5 provenance metadata. `legacyPersisted` is true only for an object
   * hydrated from a legacy `project_briefs` row. `narrativeProvenance` classifies
   * `overview` / `currentStatus`; it is `null` for a fresh app-authored template
   * (no model prose, no legacy row).
   */
  legacyPersisted?: boolean;
  narrativeProvenance?: BriefNarrativeProvenance | null;
}

/**
 * Stage 6 Phase 5 — provenance of the brief's narrative prose.
 *
 * A living brief is a PROJECTION, not a store. Its `overview` / `currentStatus`
 * prose is model narrative or legacy persisted text, never canonical project
 * truth. Canonical counts / phase / status derive at READ TIME from application
 * state (registers, `projectStateManager`), never from this prose.
 *
 * `origin`:
 *   • `generated`        — produced this session from a model call. Classification
 *                          `model_narrative` / `model_interpretation` / `inferred`.
 *   • `legacy_persisted`  — read back from a legacy `project_briefs` row. Author
 *                          is unverifiable, so it fails CLOSED to `unknown`; it is
 *                          never promoted to current/confirmed truth.
 *
 * Either way `manifestEligible` is FALSE: generated brief prose is not project
 * evidence and cannot enter an Artifact source manifest.
 */
export interface BriefNarrativeProvenance {
  origin: 'generated' | 'legacy_persisted';
  sourceClass: SourceClass;
  evidenceBasis: EvidenceBasis;
  epistemic: EvidenceEpistemic;
  currentness: Currentness;
  modelGenerated: boolean;
  manifestEligible: false;
}

export const GENERATED_BRIEF_NARRATIVE: BriefNarrativeProvenance = {
  origin: 'generated',
  sourceClass: 'model_narrative',
  evidenceBasis: 'model_interpretation',
  epistemic: 'inferred',
  currentness: 'unknown',
  modelGenerated: true,
  manifestEligible: false,
};

/**
 * A legacy `project_briefs` row cannot be proven either user-authored or
 * model-generated, so its prose fails CLOSED to `unknown` (architecture §20/§26:
 * "fail closed for legacy"). It is readable for historical compatibility and
 * never authoritative.
 */
export const LEGACY_BRIEF_NARRATIVE: BriefNarrativeProvenance = {
  origin: 'legacy_persisted',
  sourceClass: 'unknown',
  evidenceBasis: 'unknown',
  epistemic: 'unknown',
  currentness: 'unknown',
  modelGenerated: false,
  manifestEligible: false,
};

/**
 * True when a brief's narrative came from a legacy `project_briefs` row and is
 * therefore historical / NON-CANONICAL. Consumers that render the prose into a
 * model prompt use this to qualify the heading, so legacy text cannot be
 * mistaken for current project truth. A fresh template (`null` provenance) or a
 * generated brief is NOT legacy.
 */
export function isLegacyBriefNarrative(brief: ProjectBrief | null | undefined): boolean {
  if (!brief) return false;
  return brief.legacyPersisted === true || brief.narrativeProvenance?.origin === 'legacy_persisted';
}

// ── Language-aware templates ──────────────────────────────────────────────────

function getStatusTemplate(lang: string): { initialStatus: string; initialOverview: string } {
  switch (lang) {
    case 'is':
      return {
        initialStatus: 'Í upphafi - verkið er í skipulagsfasu.',
        initialOverview: 'Verkefnið var stofnað.',
      };
    case 'da':
      return {
        initialStatus: 'I begyndelsen - projektet er i planlægningsfasen.',
        initialOverview: 'Projektet blev oprettet.',
      };
    case 'no':
      return {
        initialStatus: 'I starten - prosjektet er i planleggingsfasen.',
        initialOverview: 'Prosjektet ble opprettet.',
      };
    default:
      return {
        initialStatus: 'In early stages — project is in the planning phase.',
        initialOverview: 'Project created.',
      };
  }
}

// ── Read-time phase derivation ────────────────────────────────────────────────

/**
 * Pure, deterministic derivation of phase progress from canonical task tags
 * (`phase:X`). No persistence, no model, no IPC — this is a PROJECTION computed
 * at request time. Shared by `updatePhaseProgress` and by prompt/UI consumers so
 * the rule has exactly one owner and cannot drift.
 */
export function derivePhaseProgressFromTasks(
  tasks: Array<{ tags?: string[]; status: string }>
): PhaseProgress[] {
  const phaseTaskCounts = new Map<string, { total: number; completed: number }>();
  for (const task of tasks) {
    for (const tag of task.tags ?? []) {
      if (tag.startsWith('phase:')) {
        const phaseName = tag.replace('phase:', '');
        const counts = phaseTaskCounts.get(phaseName) || { total: 0, completed: 0 };
        counts.total++;
        if (isCompletedTask(task) || task.status === 'completed') {
          counts.completed++;
        }
        phaseTaskCounts.set(phaseName, counts);
      }
    }
  }

  const phases: PhaseProgress[] = [];
  for (const [phaseName, counts] of phaseTaskCounts) {
    const progressPercent = counts.total > 0 ? Math.round((counts.completed / counts.total) * 100) : 0;
    const status: PhaseProgress['status'] =
      progressPercent >= 100 ? 'complete' :
      progressPercent > 0 ? 'in_progress' : 'not_started';
    phases.push({
      name: phaseName,
      tagValue: phaseName,
      status,
      progressPercent,
      taskCount: counts.total,
      completedTaskCount: counts.completed,
    });
  }
  return phases;
}

// ── Service Class ─────────────────────────────────────────────────────────────

export class LivingProjectBrief {
  private static instance: LivingProjectBrief;
  private briefs: Map<string, ProjectBrief> = new Map();

  private constructor() {
    // Phase 5: NO hydration from localStorage. The previous hydration step read
    // the persisted localStorage brief map into the in-memory `briefs` map, so a
    // persisted generated brief survived restarts and presented stale prose and
    // counts as current project state. The brief is now a transient, on-demand
    // projection built from canonical application state; legacy `project_briefs`
    // rows stay readable via `loadBriefForProject()` only.
  }

  static getInstance(): LivingProjectBrief {
    if (!LivingProjectBrief.instance) {
      LivingProjectBrief.instance = new LivingProjectBrief();
    }
    return LivingProjectBrief.instance;
  }

  /**
   * Initialize a new project brief (language-aware)
   */
  async initializeBrief(projectId: string, _projectName: string): Promise<ProjectBrief> {
    // Detect language from project name and any available content
    const project = getProject(projectId);
    const lang = project ? detectLanguage(project.name + ' ' + (project.description || '')) : 'en';
    const templates = getStatusTemplate(lang);

    const brief: ProjectBrief = {
      projectId,
      lastUpdated: new Date().toISOString(),
      version: 1,
      language: lang,
      overview: `${templates.initialOverview}`,
      goals: [],
      currentStatus: templates.initialStatus,
      phases: [],
      keyStakeholders: [],
      keyDecisions: [],
      risks: [],
      milestones: [],
      nextDeadlines: [],
      totalTasks: 0,
      completedTasks: 0,
      overdueTasks: 0,
      totalMeetings: 0,
      totalDecisions: 0,
      totalActions: 0,
      completedActions: 0,
      recentUpdates: [{
        date: new Date().toISOString(),
        type: 'milestone',
        summary: lang === 'is' ? 'Verkefni stofnað' : 'Project created',
      }],
      legacyPersisted: false,
      // App-authored template copy — no model prose and no legacy row, so there
      // is nothing narrative to classify.
      narrativeProvenance: null,
    };

    this.briefs.set(projectId, brief);
    eventBus.emit('brief:updated', { projectId });

    return brief;
  }

  /**
   * Get project brief
   */
  getBrief(projectId: string): ProjectBrief | null {
    return this.briefs.get(projectId) || null;
  }

  /**
   * Update brief with new meeting analysis (delta processing)
   */
  async updateWithMeeting(
    projectId: string,
    analysis: MeetingAnalysis
  ): Promise<ProjectBrief> {
    let brief = this.briefs.get(projectId);
    if (!brief) {
      const project = getProject(projectId);
      if (!project) {
        throw new Error(`Project not found: ${projectId}`);
      }
      brief = await this.initializeBrief(projectId, project.name);
    }

    // Increment counters
    brief.totalMeetings++;
    brief.totalDecisions += analysis.decisions.length;
    brief.totalActions += analysis.actions.length;

    // Add recent update
    brief.recentUpdates.unshift({
      date: new Date().toISOString(),
      type: 'meeting',
      summary: analysis.summary.substring(0, 200),
    });

    // Keep only last 10 updates
    brief.recentUpdates = brief.recentUpdates.slice(0, 10);

    // Add decisions to key decisions
    for (const decision of analysis.decisions) {
      brief.keyDecisions.push({
        decision: decision.text,
        date: new Date().toISOString(),
        source: 'Meeting',
      });
    }

    // Generate AI-powered brief update
    const updatedContent = await this.generateBriefUpdate(brief, analysis);
    brief.overview = updatedContent.overview;
    brief.currentStatus = updatedContent.status;
    // Phase 5: provenance follows the ACTUAL prose source. Only stamp generated
    // when the model produced usable prose this session; a retained or
    // application-composed fallback keeps its existing (fail-closed) provenance.
    if (updatedContent.generated) {
      brief.narrativeProvenance = GENERATED_BRIEF_NARRATIVE;
      brief.legacyPersisted = false;
    }

    if (analysis.decisions.length > 0) {
      brief.goals = this.extractGoals(analysis.decisions);
    }

    brief.lastUpdated = new Date().toISOString();
    brief.version++;

    eventBus.emit('brief:updated', { projectId });

    return brief;
  }

  /**
   * Update brief with scaffold extraction results.
   * Adds phases, stakeholders, risks from extraction.
   */
  updateWithScaffold(
    projectId: string,
    scaffoldData: {
      phases: Array<{ name: string; taskCount: number; milestoneCount: number; risks: string[] }>;
      stakeholders: Array<{ name: string; roles: string[] }>;
      risks: Array<{ description: string; severity: string }>;
    }
  ): ProjectBrief {
    const brief = this.briefs.get(projectId);
    if (!brief) {
      // Will be created on next access
      return brief!;
    }

    // Add phase progress entries
    for (const phase of scaffoldData.phases) {
      const existingPhase = brief.phases.find((p) => p.tagValue === phase.name);
      if (!existingPhase) {
        brief.phases.push({
          name: phase.name,
          tagValue: phase.name,
          status: phase.taskCount > 0 ? 'in_progress' : 'not_started',
          progressPercent: 0,
          taskCount: phase.taskCount,
          completedTaskCount: 0,
        });
      }

      // Add phase risks
      for (const risk of phase.risks) {
        if (!brief.risks.some((r) => r.description === risk)) {
          brief.risks.push({ description: risk, severity: 'medium' });
        }
      }
    }

    // Add stakeholders
    for (const stakeholder of scaffoldData.stakeholders) {
      if (!brief.keyStakeholders.some((s) => s.name === stakeholder.name)) {
        brief.keyStakeholders.push({
          name: stakeholder.name,
          role: stakeholder.roles.join(', '),
        });
      }
    }

    // Add risks
    for (const risk of scaffoldData.risks) {
      if (!brief.risks.some((r) => r.description === risk.description)) {
        brief.risks.push({ description: risk.description, severity: risk.severity });
      }
    }

    // Add update
    brief.recentUpdates.unshift({
      date: new Date().toISOString(),
      type: 'scaffold',
      summary: `Scaffold extracted: ${scaffoldData.phases.length} phases, ${scaffoldData.stakeholders.length} stakeholders`,
    });
    brief.recentUpdates = brief.recentUpdates.slice(0, 10);

    brief.lastUpdated = new Date().toISOString();
    brief.version++;

    eventBus.emit('brief:updated', { projectId });

    return brief;
  }

  /**
   * Update phase progress from task data.
   * Counts tasks with 'phase:X' tags and tracks completion per phase.
   */
  updatePhaseProgress(
    projectId: string,
    tasks: Array<{ tags: string[]; status: string }>
  ): ProjectBrief | null {
    const brief = this.briefs.get(projectId);
    if (!brief) return null;

    // Derive phase progress from canonical task tags (one shared rule), then
    // merge into the projection: scaffold-only phases with no tagged tasks are
    // preserved; tagged phases are updated or added.
    for (const derived of derivePhaseProgressFromTasks(tasks)) {
      const existingPhase = brief.phases.find((p) => p.tagValue === derived.tagValue);
      if (existingPhase) {
        existingPhase.taskCount = derived.taskCount;
        existingPhase.completedTaskCount = derived.completedTaskCount;
        existingPhase.progressPercent = derived.progressPercent;
        existingPhase.status = derived.status;
      } else {
        brief.phases.push(derived);
      }
    }

    // Update overall task stats
    brief.totalTasks = tasks.length;
    brief.completedTasks = tasks.filter((t) => isCompletedTask(t) || t.status === 'completed').length;

    // Check for overdue tasks
    const now = new Date().getTime();
    brief.overdueTasks = tasks.filter((t: any) => {
      if (!t.dueDate) return false;
      const due = new Date(t.dueDate).getTime();
      return due < now && isOpenTask(t) && t.status !== 'completed';
    }).length;

    brief.lastUpdated = new Date().toISOString();
    eventBus.emit('brief:updated', { projectId });

    return brief;
  }

  /**
   * Add a decision to the brief
   */
  async addDecision(
    projectId: string,
    decisionText: string,
    reason?: string
  ): Promise<ProjectBrief> {
    const brief = this.briefs.get(projectId);
    if (!brief) {
      throw new Error(`Brief not initialized for project: ${projectId}`);
    }

    brief.totalDecisions++;
    brief.keyDecisions.push({
      decision: decisionText,
      date: new Date().toISOString(),
      source: reason || 'Manual',
    });

    brief.recentUpdates.unshift({
      date: new Date().toISOString(),
      type: 'decision',
      summary: decisionText,
    });

    brief.recentUpdates = brief.recentUpdates.slice(0, 10);

    // Update overview with new decision
    const decisionContext = brief.language === 'is'
      ? `Ný ákvörðun tekin: ${decisionText}${reason ? `\nÁstæða: ${reason}` : ''}`
      : `New decision: ${decisionText}${reason ? `\nReason: ${reason}` : ''}`;

    const contextUpdate = await this.generateContextUpdate(brief.overview, decisionContext);
    brief.overview = contextUpdate.text;
    // Phase 5: only a model-produced update is model narrative. A composed
    // fallback retains the prior provenance rather than being relabelled.
    if (contextUpdate.generated) {
      brief.narrativeProvenance = GENERATED_BRIEF_NARRATIVE;
      brief.legacyPersisted = false;
    }
    brief.lastUpdated = new Date().toISOString();
    brief.version++;

    eventBus.emit('brief:updated', { projectId });

    return brief;
  }

  /**
   * Update action item status
   */
  updateActionStatus(
    projectId: string,
    actionText: string,
    status: 'pending' | 'in_progress' | 'completed'
  ): ProjectBrief {
    const brief = this.briefs.get(projectId);
    if (!brief) {
      throw new Error(`Brief not initialized for project: ${projectId}`);
    }

    if (status === 'completed') {
      brief.completedActions++;
    }

    const statusLabel = brief.language === 'is'
      ? { pending: 'Í bið', in_progress: 'Í gangi', completed: 'Lokið' }[status]
      : status;

    brief.recentUpdates.unshift({
      date: new Date().toISOString(),
      type: 'action',
      summary: brief.language === 'is'
        ? `Aðgerð uppfærð: ${actionText} -> ${statusLabel}`
        : `Action updated: ${actionText} -> ${statusLabel}`,
    });

    brief.recentUpdates = brief.recentUpdates.slice(0, 10);
    brief.lastUpdated = new Date().toISOString();
    brief.version++;

    return brief;
  }

  /**
   * Add milestone
   */
  addMilestone(
    projectId: string,
    title: string,
    dueDate?: string,
    description?: string
  ): ProjectBrief {
    const brief = this.briefs.get(projectId);
    if (!brief) {
      throw new Error(`Brief not initialized for project: ${projectId}`);
    }

    const milestone: Milestone = {
      id: `m_${Date.now()}`,
      title,
      dueDate,
      status: 'pending',
      description,
    };

    brief.milestones.push(milestone);
    brief.lastUpdated = new Date().toISOString();
    brief.version++;

    return brief;
  }

  /**
   * Get formatted brief for display (language-aware)
   */
  getFormattedBrief(projectId: string): string {
    const brief = this.briefs.get(projectId);
    if (!brief) {
      return 'No project brief available.';
    }

    const lang = brief.language || 'en';
    const isIcelandic = lang === 'is';

    let output = '';
    output += `# ${isIcelandic ? 'Verkefnalýsing' : 'Project Brief'}: ${brief.projectId}\n\n`;
    output += `**${isIcelandic ? 'Síðast uppfært' : 'Last Updated'}:** ${formatDate(brief.lastUpdated)}\n`;
    output += `**${isIcelandic ? 'Útgáfa' : 'Version'}:** ${brief.version}\n\n`;

    output += `## ${isIcelandic ? 'Yfirlit' : 'Overview'}\n\n${brief.overview}\n\n`;
    output += `## ${isIcelandic ? 'Staða' : 'Status'}\n\n${brief.currentStatus}\n\n`;

    if (brief.goals.length > 0) {
      output += `## ${isIcelandic ? 'Markmið' : 'Goals'}\n\n`;
      for (const goal of brief.goals) {
        output += `- ${goal}\n`;
      }
      output += '\n';
    }

    // Phase progress
    if (brief.phases.length > 0) {
      output += `## ${isIcelandic ? 'Fasar' : 'Phases'}\n\n`;
      for (const phase of brief.phases) {
        const statusEmoji = phase.status === 'complete' ? '✅' : phase.status === 'in_progress' ? '🔄' : '⬜';
        output += `${statusEmoji} **${phase.name}** — ${phase.progressPercent}% (${phase.completedTaskCount}/${phase.taskCount} ${isIcelandic ? 'verkefni' : 'tasks'})\n`;
      }
      output += '\n';
    }

    // Stakeholders
    if (brief.keyStakeholders.length > 0) {
      output += `## ${isIcelandic ? 'Hagsmunaaðilar' : 'Key Stakeholders'}\n\n`;
      for (const s of brief.keyStakeholders) {
        output += `- **${s.name}** — ${s.role || 'N/A'}\n`;
      }
      output += '\n';
    }

    // Key Decisions
    if (brief.keyDecisions.length > 0) {
      output += `## ${isIcelandic ? 'Lykilákvarðanir' : 'Key Decisions'}\n\n`;
      for (const d of brief.keyDecisions.slice(0, 10)) {
        output += `- ${d.decision} (${formatDate(d.date)})\n`;
      }
      output += '\n';
    }

    // Risks
    if (brief.risks.length > 0) {
      output += `## ${isIcelandic ? 'Áhættur' : 'Risks'}\n\n`;
      for (const r of brief.risks) {
        const severityEmoji = r.severity === 'high' ? '🔴' : r.severity === 'medium' ? '🟡' : '🟢';
        output += `${severityEmoji} ${r.description}${r.mitigation ? ` — *${r.mitigation}*` : ''}\n`;
      }
      output += '\n';
    }

    if (brief.milestones.length > 0) {
      output += `## ${isIcelandic ? 'Áfangar' : 'Milestones'}\n\n`;
      for (const m of brief.milestones) {
        const statusEmoji = m.status === 'completed' ? '✅' : m.status === 'in_progress' ? '🔄' : '⬜';
        output += `${statusEmoji} ${m.title}`;
        if (m.dueDate) output += ` (${m.dueDate})`;
        output += '\n';
        if (m.description) output += `   ${m.description}\n`;
      }
      output += '\n';
    }

    output += `## ${isIcelandic ? 'Tölfræði' : 'Statistics'}\n\n`;
    output += `- ${isIcelandic ? 'Fjöldi fundura' : 'Meetings'}: ${brief.totalMeetings}\n`;
    output += `- ${isIcelandic ? 'Fjöldi ákvarðana' : 'Decisions'}: ${brief.totalDecisions}\n`;
    output += `- ${isIcelandic ? 'Fjöldi aðgerða' : 'Actions'}: ${brief.totalActions} (${brief.completedActions} ${isIcelandic ? 'lokið' : 'completed'})\n`;
    output += `- ${isIcelandic ? 'Verkefni' : 'Tasks'}: ${brief.completedTasks}/${brief.totalTasks}`;
    if (brief.overdueTasks > 0) {
      output += ` (${brief.overdueTasks} ${isIcelandic ? 'framarkominn' : 'overdue'})`;
    }
    output += '\n\n';

    output += `## ${isIcelandic ? 'Nýjustu uppfærslur' : 'Recent Updates'}\n\n`;
    for (const update of brief.recentUpdates.slice(0, 5)) {
      const date = formatDate(update.date);
      output += `**${date}** (${update.type}): ${update.summary.substring(0, 100)}\n\n`;
    }

    return output;
  }

  // ============================================================================
  // PRIVATE HELPERS
  // ============================================================================

  private async generateBriefUpdate(
    brief: ProjectBrief,
    analysis: MeetingAnalysis
  ): Promise<{ overview: string; status: string; generated: boolean }> {
    const lang = brief.language || 'en';
    const isIcelandic = lang === 'is';

    const prompt = isIcelandic
      ? `Uppfærðu verkefnalýsinguna út frá nýjum upplýsingum:

NÚVERANDI YFIRLIT:
${brief.overview}

NÝJAR UPPLÝSINGAR:
Fundur nr. ${brief.totalMeetings}
Samantekt: ${analysis.summary}
Ákvarðanir: ${analysis.decisions.map(d => d.text).join(', ')}
Aðgerðir: ${analysis.actions.map(a => a.task).join(', ')}

UPPFÆRT YFIRLIT:`
      : `Update the project brief with new information:

CURRENT OVERVIEW:
${brief.overview}

NEW INFORMATION:
Meeting #${brief.totalMeetings}
Summary: ${analysis.summary}
Decisions: ${analysis.decisions.map(d => d.text).join(', ')}
Actions: ${analysis.actions.map(a => a.task).join(', ')}

UPDATED OVERVIEW:`;

    try {
      const response = await ollamaService.executeChatRequest(prompt);
      const content = (response.content || '').trim();
      if (!content) {
        // The model produced no usable prose: retain the existing narrative and
        // report that nothing generated was applied.
        return { overview: brief.overview, status: brief.currentStatus, generated: false };
      }
      return {
        overview: content,
        status: isIcelandic
          ? `Síðast uppfært eftir fund ${brief.totalMeetings}`
          : `Updated after meeting ${brief.totalMeetings}`,
        generated: true,
      };
    } catch (error) {
      console.error('[LivingBrief] Failed to generate AI update:', error);
      // Deterministic application-composed fallback (existing prose + the
      // meeting summary). No model produced this text, so it is NOT stamped as
      // model narrative; the caller retains the prior provenance (fail closed).
      return {
        overview: `${brief.overview}\n\n${isIcelandic ? 'Nýjustu upplýsingar' : 'Latest info'}: ${analysis.summary}`,
        status: isIcelandic ? 'Uppfært handvirkt' : 'Manual update',
        generated: false,
      };
    }
  }

  private async generateContextUpdate(
    currentOverview: string,
    newContext: string
  ): Promise<{ text: string; generated: boolean }> {
    const prompt = `Add the following to the project overview:

NEW CONTENT:
${newContext}

CURRENT OVERVIEW:
${currentOverview}

UPDATED OVERVIEW:`;

    try {
      const response = await ollamaService.executeChatRequest(prompt);
      const content = (response.content || '').trim();
      if (!content) {
        // No usable model prose: keep the existing overview untouched.
        return { text: currentOverview, generated: false };
      }
      return { text: content, generated: true };
    } catch (error) {
      console.error('[LivingBrief] Failed to generate context update:', error);
      // Application-composed fallback — not model narrative, so the caller
      // retains the prior provenance rather than relabelling it generated.
      return { text: `${currentOverview}\n\n${newContext}`, generated: false };
    }
  }

  private extractGoals(decisions: { text: string }[]): string[] {
    const goals: string[] = [];
    for (const decision of decisions) {
      const text = decision.text.toLowerCase();
      if (
        text.includes('goal') ||
        text.includes('objective') ||
        text.includes('markmið') ||
        text.includes('ákveða') ||
        text.includes('framkvæma') ||
        text.includes('target')
      ) {
        goals.push(decision.text);
      }
    }
    return goals.slice(0, 5);
  }

  /**
   * Build a fresh, transient projection with no persistence and no legacy row.
   * This is what makes the brief work for a project that has never had a
   * `project_briefs` row (architecture §19: the current brief must not require
   * a legacy row).
   */
  private createTransientBrief(projectId: string): ProjectBrief {
    const project = getProject(projectId);
    const lang = project
      ? detectLanguage(project.name + ' ' + (project.description || ''))
      : 'en';
    const templates = getStatusTemplate(lang);
    return {
      projectId,
      lastUpdated: new Date().toISOString(),
      version: 1,
      language: lang,
      overview: `${templates.initialOverview}`,
      goals: [],
      currentStatus: templates.initialStatus,
      phases: [],
      keyStakeholders: [],
      keyDecisions: [],
      risks: [],
      milestones: [],
      nextDeadlines: [],
      totalTasks: 0,
      completedTasks: 0,
      overdueTasks: 0,
      totalMeetings: 0,
      totalDecisions: 0,
      totalActions: 0,
      completedActions: 0,
      recentUpdates: [],
      legacyPersisted: false,
      narrativeProvenance: null,
    };
  }

  /**
   * Mark a hydrated `project_briefs` row as legacy. Its prose is readable for
   * historical compatibility but classified non-canonical and non-manifest, and
   * its persisted counts are never treated as current truth.
   */
  private asLegacy(brief: ProjectBrief): ProjectBrief {
    return {
      ...brief,
      legacyPersisted: true,
      narrativeProvenance: LEGACY_BRIEF_NARRATIVE,
    };
  }

  private async loadBriefFromDb(projectId: string): Promise<ProjectBrief | null> {
    try {
      const result = (await tauriAdapter.invoke('project_brief_load', { projectId })) as any;
      if (result && result.briefData) {
        // briefData is a JSON string in the new format
        const parsed = typeof result.briefData === 'string' ? JSON.parse(result.briefData) : result.briefData;
        return parsed as ProjectBrief;
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  /**
   * Load a LEGACY brief from the database (async). This is the only route that
   * reads `project_briefs`; the result is explicitly marked legacy and its prose
   * is classified non-canonical. No generated write-back ever targets this table.
   */
  async loadBriefForProject(projectId: string): Promise<ProjectBrief | null> {
    // First check the transient in-memory projection
    const cached = this.briefs.get(projectId);
    if (cached) return cached;

    // Otherwise hydrate the legacy row read-only
    const dbBrief = await this.loadBriefFromDb(projectId);
    if (dbBrief) {
      const legacy = this.asLegacy(dbBrief);
      this.briefs.set(projectId, legacy);
      console.log(`[LivingBrief] Loaded legacy brief from DB for project ${projectId}`);
      return legacy;
    }

    return null;
  }

  /**
   * Force-reload the LEGACY brief from DB, bypassing the transient cache, then
   * derive phase progress from current tasks. The legacy row is narrative input
   * only — canonical counts still come from the task list passed in.
   */
  async forceReload(projectId: string, tasks: Array<{ tags: string[]; status: string }>): Promise<ProjectBrief | null> {
    const dbBrief = await this.loadBriefFromDb(projectId);
    if (dbBrief) {
      this.briefs.set(projectId, this.asLegacy(dbBrief));
    }
    // Whether from DB or existing projection, derive phase progress at read time
    if (this.briefs.has(projectId)) {
      this.updatePhaseProgress(projectId, tasks);
      return this.briefs.get(projectId) || null;
    }
    return null;
  }

  /**
   * AI-powered full refresh — re-synthesizes overview and status from current
   * project tasks and notes. This is what the "Refresh" button should call.
   */
  async refreshFromCurrentData(
    projectId: string,
    tasks: Array<{ title: string; status: string; priority?: string; dueDate?: string }>,
    notes: Array<{ title: string; content?: string }>,
  ): Promise<ProjectBrief | null> {
    // Resolve a base projection: transient cache → legacy row → fresh transient.
    // A legacy row may seed the narrative, but it is NEVER required: a project
    // with no `project_briefs` row still yields a current brief (§19).
    let brief: ProjectBrief | null | undefined = this.briefs.get(projectId);
    if (!brief) {
      const legacy = await this.loadBriefFromDb(projectId);
      brief = legacy ? this.asLegacy(legacy) : this.createTransientBrief(projectId);
      this.briefs.set(projectId, brief);
    }

    const project = getProject(projectId);
    const isIcelandic = brief.language === 'is';
    const now = new Date();

    // Phase 5: canonical counters derive at READ TIME from canonical application
    // state. A persisted/legacy snapshot must never win over this. `totalTasks`
    // and friends come from the live task list; the meeting/decision/action
    // counters come from the application-owned project state, not from the
    // legacy brief row.
    const totalTasks = tasks.length;
    const doneTasks = tasks.filter(t => isCompletedTask(t)).length;
    const inProgress = tasks.filter(t => t.status === 'in-progress').length;
    const overdue = tasks.filter(t =>
      t.dueDate && new Date(t.dueDate) < now && isOpenTask(t)
    );
    const highPriority = tasks.filter(t => t.priority === 'high' && isOpenTask(t));
    const recentNoteLines = notes.slice(0, 8).map(n =>
      `- ${n.title}${n.content ? ': ' + String(n.content).slice(0, 120) : ''}`
    ).join('\n');

    const context = isIcelandic
      ? `Verkefni: ${project?.name || projectId}
Lýsing: ${project?.description || '(engin lýsing)'}
Verkefni: ${totalTasks} samtals — ${doneTasks} lokið, ${inProgress} í vinnslu, ${overdue.length} liðin
Forgangsmál (high): ${highPriority.map(t => t.title).slice(0, 3).join(', ') || 'engin'}
Nýlegar athugasemdir:\n${recentNoteLines || '(engar)'}`
      : `Project: ${project?.name || projectId}
Description: ${project?.description || '(none)'}
Tasks: ${totalTasks} total — ${doneTasks} done, ${inProgress} in progress, ${overdue.length} overdue
High priority open: ${highPriority.map(t => t.title).slice(0, 3).join(', ') || 'none'}
Recent notes:\n${recentNoteLines || '(none)'}`;

    const prompt = isIcelandic
      ? `${buildAtlasAgentPrompt('You are maintaining the living project brief.', { language: 'is' })}

Skrifaðu stutta verkefnasamantekt (2-3 setningar) og stöðulýsingu (1 setningu) út frá eftirfarandi gögnum. Vertu nákvæmur og notaðu raungögn.

${context}

YFIRLIT:
STAÐA:`
      : `${buildAtlasAgentPrompt('You are maintaining the living project brief.')}

Write a concise project brief overview (2-3 sentences) and a one-sentence current status update based on the following data. Be specific and reference actual numbers.

${context}

OVERVIEW:
STATUS:`;

    try {
      const response = await ollamaService.executeChatRequest(prompt);
      const raw = (response.content || '').trim();

      // Parse OVERVIEW and STATUS sections from response. A response that does
      // not carry an OVERVIEW/YFIRLIT section is UNUSABLE: the model produced no
      // applied prose, so existing prose keeps its own provenance rather than
      // being relabelled model-generated.
      const overviewMatch = raw.match(/(?:OVERVIEW|YFIRLIT)[:\s]*([\s\S]*?)(?:(?:STATUS|STAÐA)[:\s]|$)/i);
      const statusMatch = raw.match(/(?:STATUS|STAÐA)[:\s]*([\s\S]*?)$/i);

      const newOverview = overviewMatch ? overviewMatch[1].trim() : '';
      const newStatus = statusMatch ? statusMatch[1].trim() : '';
      const generatedApplied = newOverview.length > 0;

      if (generatedApplied) {
        brief.overview = newOverview;
        if (newStatus.length > 0) {
          brief.currentStatus = newStatus;
        }
        // Generated this session → transient model narrative, never persisted.
        brief.narrativeProvenance = GENERATED_BRIEF_NARRATIVE;
        brief.legacyPersisted = false;
      }
      brief.totalTasks = totalTasks;
      brief.completedTasks = doneTasks;
      brief.overdueTasks = overdue.length;
      brief.totalMeetings = project?.meetingCount ?? 0;
      brief.totalDecisions = project?.decisionCount ?? 0;
      brief.totalActions = project?.actionItemCount ?? 0;
      brief.lastUpdated = now.toISOString();
      brief.version++;

      brief.recentUpdates.unshift({
        date: now.toISOString(),
        type: 'document',
        summary: isIcelandic
          ? `Handbók uppfærð — ${totalTasks} verkefni, ${doneTasks} lokið`
          : `Brief refreshed — ${totalTasks} tasks, ${doneTasks} done`,
      });
      brief.recentUpdates = brief.recentUpdates.slice(0, 10);

      // Update phase progress from task tags (read-time derivation)
      this.updatePhaseProgress(projectId, tasks as any);

      eventBus.emit('brief:updated', { projectId });

      return brief;
    } catch (error) {
      console.error('[LivingBrief] AI refresh failed:', error);
      // The deterministic projection is still correct without the model. Update
      // canonical counts; any legacy prose keeps its LEGACY classification (it
      // is NOT silently promoted to current truth by a failed regeneration).
      brief.totalTasks = totalTasks;
      brief.completedTasks = doneTasks;
      brief.overdueTasks = overdue.length;
      brief.totalMeetings = project?.meetingCount ?? 0;
      brief.totalDecisions = project?.decisionCount ?? 0;
      brief.totalActions = project?.actionItemCount ?? 0;
      brief.lastUpdated = now.toISOString();
      brief.version++;
      this.updatePhaseProgress(projectId, tasks as any);
      eventBus.emit('brief:updated', { projectId });
      return brief;
    }
  }
}

// ============================================================================
// CONVENIENCE FUNCTIONS
// ============================================================================

export const livingBrief = LivingProjectBrief.getInstance();

export async function initializeProjectBrief(projectId: string, projectName: string): Promise<ProjectBrief> {
  return await livingBrief.initializeBrief(projectId, projectName);
}

export function getProjectBrief(projectId: string): ProjectBrief | null {
  return livingBrief.getBrief(projectId);
}

export async function loadBriefFromDatabase(projectId: string): Promise<ProjectBrief | null> {
  return await livingBrief.loadBriefForProject(projectId);
}

export async function forceReloadBrief(
  projectId: string,
  tasks: Array<{ tags: string[]; status: string }>
): Promise<ProjectBrief | null> {
  return await livingBrief.forceReload(projectId, tasks);
}

export async function refreshBriefFromData(
  projectId: string,
  tasks: Array<{ title: string; status: string; priority?: string; dueDate?: string }>,
  notes: Array<{ title: string; content?: string }>,
): Promise<ProjectBrief | null> {
  return await livingBrief.refreshFromCurrentData(projectId, tasks, notes);
}

export async function updateBriefWithMeeting(
  projectId: string,
  analysis: MeetingAnalysis
): Promise<ProjectBrief> {
  return await livingBrief.updateWithMeeting(projectId, analysis);
}

export function getFormattedBrief(projectId: string): string {
  return livingBrief.getFormattedBrief(projectId);
}

export function updateBriefPhaseProgress(
  projectId: string,
  tasks: Array<{ tags: string[]; status: string }>
): ProjectBrief | null {
  return livingBrief.updatePhaseProgress(projectId, tasks);
}

export function updateBriefWithScaffold(
  projectId: string,
  scaffoldData: {
    phases: Array<{ name: string; taskCount: number; milestoneCount: number; risks: string[] }>;
    stakeholders: Array<{ name: string; roles: string[] }>;
    risks: Array<{ description: string; severity: string }>;
  }
): ProjectBrief | null {
  return livingBrief.updateWithScaffold(projectId, scaffoldData);
}

export default LivingProjectBrief;
