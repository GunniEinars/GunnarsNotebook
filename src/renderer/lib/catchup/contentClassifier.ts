/**
 * Content Classifier — determines whether CatchUp input is project documentation
 * (suitable for full scaffold extraction) or meeting/personal notes
 * (suitable for flat task/event extraction).
 *
 * Heuristics:
 *  - Project docs contain structural keywords: phases, WBS, milestones, schedule, budget
 *  - Project docs are typically longer (>1500 chars)
 *  - Meeting notes contain conversational markers: "we decided", "John will", "action item"
 *  - Construction docs contain Icelandic/English construction terms
 */

export type ContentType = 'project_documentation' | 'meeting_notes' | 'mixed' | 'unknown';

export interface ClassificationResult {
  type: ContentType;
  confidence: number; // 0–1
  reason: string;
  /** If project_documentation, suggests scaffold extraction */
  suggestScaffold: boolean;
}

// Construction / project management keywords (bilingual IS/EN)
const PROJECT_KEYWORDS = [
  // English
  /\b(?:schedule|timeline|milestone|phase|deliverable|scope|budget|cost\s+estimate|WBS|work\s+breakdown|gantt|baseline|procurement|commissioning|handover|stakeholder|risk\s+register|design|construction|foundation|structural|mechanical|electrical|plumbing|HVAC|insulation|roofing|cladding|contractor|subcontractor|permit|inspection)\b/i,
  // Icelandic
  /\b(?:áætlun|tímaáætlun|áfanga|afhending|rammaáætlun|fjárhagsáætlun|kjörfé|verkbrot|hönnun|framkvæmd|grunnur|burðarþol|rör|rafmagn|veðrþétting|þakþélun|skrunningsverktaki|leyfi|eftirlit|skýrsla| verkráð|verktaki|undirverktaki|framkvæmdastjóri|verkstjóri)\b/i,
];

const MEETING_KEYWORDS = [
  /\b(?:we\s+(?:decided|agreed|discussed|need|should)|action\s+item|next\s+meeting|follow\s*up|takeaway|todo|to[- ]do|deadline|by\s+(?:friday|monday|next\s+week|tomorrow|eod))\b/i,
  /\b(?:við\s+(?:ákveddu|sammþykktum|ræddum|þurfum)|aðgerð|næsta\s+fund|framhald)\b/i,
];

/**
 * Classify CatchUp input content to determine the best extraction strategy.
 */
export function classifyContent(
  text: string,
  attachedFileCount: number = 0
): ClassificationResult {
  if (!text || text.trim().length === 0) {
    // If there are attached files but no text, it's likely project documentation
    if (attachedFileCount > 0) {
      return {
        type: 'project_documentation',
        confidence: 0.6,
        reason: 'Attached documents with no text input — likely project documentation',
        suggestScaffold: true,
      };
    }
    return { type: 'unknown', confidence: 0, reason: 'No content', suggestScaffold: false };
  }

  const length = text.length;
  const projectScore: number[] = [];
  const meetingScore: number[] = [];

  // Check project keywords
  for (const pattern of PROJECT_KEYWORDS) {
    const matches = text.match(pattern);
    if (matches) projectScore.push(matches.length);
  }

  // Check meeting keywords
  for (const pattern of MEETING_KEYWORDS) {
    const matches = text.match(pattern);
    if (matches) meetingScore.push(matches.length);
  }

  const totalProjectHits = projectScore.reduce((a, b) => a + b, 0);
  const totalMeetingHits = meetingScore.reduce((a, b) => a + b, 0);

  // Long content with project keywords → project documentation
  if (totalProjectHits >= 3 && length > 1500) {
    return {
      type: 'project_documentation',
      confidence: Math.min(0.95, 0.5 + totalProjectHits * 0.05),
      reason: `Strong project indicators (${totalProjectHits} keyword hits, ${Math.round(length / 100) / 10}K chars)`,
      suggestScaffold: true,
    };
  }

  // Multiple attached files → likely project documentation
  if (attachedFileCount >= 2 && totalProjectHits >= 1) {
    return {
      type: 'project_documentation',
      confidence: 0.75,
      reason: `${attachedFileCount} attached files with project keywords`,
      suggestScaffold: true,
    };
  }

  // Meeting notes detected
  if (totalMeetingHits >= 2 && totalProjectHits < 2) {
    return {
      type: 'meeting_notes',
      confidence: Math.min(0.9, 0.5 + totalMeetingHits * 0.1),
      reason: `Meeting note patterns detected (${totalMeetingHits} hits)`,
      suggestScaffold: false,
    };
  }

  // Mixed — some project keywords but also meeting patterns
  if (totalProjectHits >= 1 && totalMeetingHits >= 1) {
    return {
      type: 'mixed',
      confidence: 0.5,
      reason: 'Mixed content — both project and meeting patterns detected',
      suggestScaffold: totalProjectHits > totalMeetingHits,
    };
  }

  // Some project keywords but short content
  if (totalProjectHits >= 1 && totalMeetingHits === 0) {
    return {
      type: 'project_documentation',
      confidence: 0.5 + totalProjectHits * 0.1,
      reason: `Some project keywords (${totalProjectHits} hits) but content is ${length < 500 ? 'short' : 'moderate'}`,
      suggestScaffold: length > 800 || attachedFileCount > 0,
    };
  }

  // Default: treat as meeting notes (flat extraction)
  return {
    type: 'meeting_notes',
    confidence: 0.4,
    reason: 'No strong project or meeting patterns — defaulting to flat extraction',
    suggestScaffold: false,
  };
}
