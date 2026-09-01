import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../ui/card';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import {
  Sparkles,
  FileText,
  BarChart3,
  GitBranch,
  Brain,
  Presentation,
  Table,
  Settings,
  Clock,
  Layers,
  MessageCircle,
  Lightbulb,
} from 'lucide-react';
import { KnowledgeBaseDocument } from '@/shared/types';
import { withTemplateFrame } from '../../lib/notebookTemplates';

interface StudioPanelProps {
  documents: KnowledgeBaseDocument[];
  selectedDocuments?: KnowledgeBaseDocument[];
  onGenerate?: (type: string, config: Record<string, unknown>) => void;
}

interface CreativeTool {
  id: string;
  name: string;
  description: string;
  icon: React.ReactNode;
  category: 'visual' | 'text' | 'data' | 'insight';
  requiresDocuments: boolean;
  prompt: string;
}

/**
 * AI Create tools — each sends a carefully crafted prompt to the chat
 * that produces structured, renderable output in the Results panel.
 *
 * Design principles:
 * - Every tool produces output that is immediately useful (no "generate a script" vaporware)
 * - Prompts are specific enough for local 4B models but shine with cloud models
 * - Categories group tools by output type, not by whimsy
 * - No duplicate DocumentProcessor pipeline — the chat handles context
 */
const creativeTools: CreativeTool[] = [
  {
    id: 'mindmap',
    name: 'Mind Map',
    description: 'Generate a Mermaid mind map diagram from your sources',
    icon: <Brain className="h-5 w-5" />,
    category: 'visual',
    requiresDocuments: true,
    prompt: `Create a mind map from the source documents using Mermaid syntax.

RULES:
1. Output a SINGLE mermaid code block using triple backticks with "mermaid" language tag
2. Use mindmap diagram type: mindmap\n  root((Central Topic))\n    Branch A\n      Detail 1\n      Detail 2\n    Branch B\n      Detail 3
3. Extract 5-7 main branches from the documents
4. Each branch should have 2-3 sub-items
5. Keep labels short (max 5 words each)
6. Use the document's language

After the mermaid block, add a brief 2-3 sentence explanation of the map structure.`,
  },
  {
    id: 'flowchart',
    name: 'Process Flowchart',
    description: 'Create a Mermaid flowchart showing processes or decisions from your sources',
    icon: <GitBranch className="h-5 w-5" />,
    category: 'visual',
    requiresDocuments: true,
    prompt: `Create a process flowchart from the source documents using Mermaid syntax.

RULES:
1. Output a SINGLE mermaid code block using triple backticks with "mermaid" language tag
2. Use flowchart TD (top-down) or LR (left-right) as appropriate
3. Use descriptive node IDs (e.g., A[Start Process], B{Decision?})
4. Include decision diamonds with Yes/No paths where applicable
5. Show 8-15 nodes covering the key process steps
6. Add brief descriptions inside nodes (max 8 words)
7. Use the document's language

After the mermaid block, add a brief 2-3 sentence summary of the process.`,
  },
  {
    id: 'summary',
    name: 'Executive Summary',
    description: 'Generate a concise executive summary with key metrics',
    icon: <FileText className="h-5 w-5" />,
    category: 'text',
    requiresDocuments: true,
    prompt: `Write an executive summary of the source documents.

STRUCTURE:
## Overview
(2-3 sentences: what are these documents about and why do they matter?)

## Key Findings
(4-6 bullet points, each with a bold label and one-sentence detail)

## Critical Numbers
| Metric | Value | Context |
|--------|-------|---------|
(Extract any quantitative data — budgets, timelines, headcounts, percentages. If none, state "No quantitative data found.")

## Recommendations
(2-3 actionable recommendations based on the document content)

## Risk Flags
(1-3 bullets highlighting concerns, blockers, or unresolved issues)

Keep total under 400 words. Use the document's language.`,
  },
  {
    id: 'comparison',
    name: 'Comparison Matrix',
    description: 'Compare items, options, or documents side-by-side in a structured table',
    icon: <Layers className="h-5 w-5" />,
    category: 'data',
    requiresDocuments: true,
    prompt: `Create a comparison matrix from the source documents.

RULES:
1. Identify the items being compared (could be options, documents, phases, vendors, etc.)
2. Define 5-8 comparison criteria relevant to the content
3. Use this table format:

| Criteria | Item A | Item B | Item C |
|----------|--------|--------|--------|
| | | | |

4. Fill each cell with concise findings (not just ✅/❌ — include brief context)
5. After the table, add a "Key Differences" section with 3 bullets
6. End with a one-sentence recommendation
7. Use the document's language

If the documents don't naturally compare items, create a before/after or pros/cons comparison instead.`,
  },
  {
    id: 'timeline',
    name: 'Timeline',
    description: 'Extract dates, milestones, and deadlines into a chronological timeline',
    icon: <Clock className="h-5 w-5" />,
    category: 'data',
    requiresDocuments: true,
    prompt: `Create a chronological timeline from the source documents.

STRUCTURE:
## Timeline

| Date/Period | Event | Category | Status | Details |
|-------------|-------|----------|--------|---------|
| | | | | |

Category options: Milestone, Deadline, Decision, Meeting, Deliverable, Review
Status options: ✅ Completed | 🔄 In Progress | ⏳ Upcoming | 🚫 At Risk

After the table:
## Critical Path
(Identify 2-3 items on the critical path that could delay everything)

## Upcoming Deadlines
(List the next 3-5 items chronologically)

If no dates are found, create a logical sequence based on the document content and note "Dates inferred from context."
Use the document's language.`,
  },
  {
    id: 'presentation',
    name: 'Slide Deck',
    description: 'Generate a presentation outline with speaker notes for each slide',
    icon: <Presentation className="h-5 w-5" />,
    category: 'text',
    requiresDocuments: true,
    prompt: `Create a presentation outline from the source documents.

FORMAT (for each slide):
---
### Slide N: [Title]
**Content:**
- Bullet 1
- Bullet 2
- Bullet 3

**Speaker Notes:** [2-3 sentences the presenter should say — conversational tone, includes transitions]

**Visual Suggestion:** [One-line description of what visual/chart to include]
---

RULES:
1. Create 6-8 slides
2. Slide 1: Title + tagline
3. Slide 2: Context/Problem
4. Slides 3-6: Key findings with data
5. Slide 7: Recommendations
6. Slide 8: Next steps / Q&A
7. Each slide: max 3 bullets, max 8 words per bullet
8. Speaker notes should be 2-3 conversational sentences
9. Use the document's language`,
  },
  {
    id: 'faq',
    name: 'FAQ Generator',
    description: 'Generate a FAQ document from your sources with Q&A pairs',
    icon: <MessageCircle className="h-5 w-5" />,
    category: 'text',
    requiresDocuments: true,
    prompt: `Generate a FAQ document from the source documents.

STRUCTURE:
## Frequently Asked Questions

### Q1: [Question in natural language]
**A:** [2-3 sentence answer grounded in the documents]

### Q2: [Question]
**A:** [Answer]

---

RULES:
1. Generate 8-12 questions covering the most important topics
2. Questions should be what a stakeholder would naturally ask
3. Answers must be factually grounded in the documents — no invention
4. Group questions under category headers if there are 3+ on the same topic
5. Mark uncertain answers: "Based on available information..." if the document is ambiguous
6. Use the document's language for questions, match the audience's language for answers`,
  },
  {
    id: 'data-extract',
    name: 'Data Extraction',
    description: 'Extract all structured data, tables, and numbers from your sources',
    icon: <Table className="h-5 w-5" />,
    category: 'data',
    requiresDocuments: true,
    prompt: `Extract ALL structured data from the source documents.

OUTPUT FORMAT:

## Quantitative Data
| Metric | Value | Unit | Context | Source |
|--------|-------|------|---------|--------|
(Extract every number, percentage, budget, timeline, headcount, etc.)

## Structured Lists
| Category | Items | Source |
|----------|-------|--------|
(Extract named lists: attendees, deliverables, requirements, etc.)

## Tables Found
(Reproduce any tables from the documents in clean Markdown)

## Key Dates
| Date | Event | Context |
(Extract all dates with their meaning)

RULES:
1. Be exhaustive — capture every data point, not just the obvious ones
2. Include the source column for traceability
3. If a number appears in multiple documents, note all occurrences
4. If no quantitative data exists, state "No quantitative data found in sources"
5. Use the document's language for context/descriptions`,
  },
  {
    id: 'ideaboard',
    name: 'Idea Board',
    description: 'Generate creative ideas, hypotheses, and opportunities from your sources',
    icon: <Lightbulb className="h-5 w-5" />,
    category: 'insight',
    requiresDocuments: true,
    prompt: `Analyze the source documents and generate creative ideas, hypotheses, and opportunities.

STRUCTURE:
## 💡 Quick Wins
(Ideas that can be implemented immediately with existing resources)
1. **[Idea Title]**: [One sentence description] — *Why: [Rationale from documents]*

## 🚀 Strategic Opportunities
(Bigger ideas that align with the document's goals and direction)
1. **[Idea Title]**: [Description] — *Evidence: [What in the documents supports this]*

## ⚠️ Assumptions to Challenge
(What is taken for granted in the documents that might be wrong?)
1. **[Assumption]**: Why it might not hold → Alternative approach

## 🔄 Unexplored Connections
(Connections between topics that aren't explicitly made in the documents)
1. **[Connection]**: [How these relate] — *Potential impact: [what could happen]*

## 📋 Recommended Next Steps
(3-5 concrete actions inspired by this ideation)

RULES:
- Be genuinely creative but grounded — every idea should have at least a tenuous connection to the source material
- Prioritize actionable ideas over vague concepts
- Use the document's language`,
  },
  {
    id: 'swot-visual',
    name: 'SWOT Canvas',
    description: 'Create a visual SWOT analysis with action items from your sources',
    icon: <BarChart3 className="h-5 w-5" />,
    category: 'insight',
    requiresDocuments: true,
    prompt: `Create a SWOT analysis from the source documents.

OUTPUT FORMAT — use this visual table structure:

| | Helpful | Harmful |
|---|---|---|
| **Internal** | **STRENGTHS** | **WEAKNESSES** |
| | • S1 | • W1 |
| | • S2 | • W2 |
| | • S3 | • W3 |
| **External** | **OPPORTUNITIES** | **THREATS** |
| | • O1 | • T1 |
| | • O2 | • T2 |
| | • O3 | • T3 |

After the SWOT table:

## Strategic Actions
| Strategy | Leveraging | Addressing | Action |
|----------|-----------|------------|--------|
| SO Strategy | Strength | Opportunity | [What to do] |
| WO Strategy | Weakness | Opportunity | [What to do] |
| ST Strategy | Strength | Threat | [What to do] |
| WT Strategy | Weakness | Threat | [What to do] |

## Top 3 Priorities
(Based on the strategic actions above, which 3 should be done first and why)

RULES:
- Each item should be specific to the document content, not generic
- 3-5 items per quadrant
- Strategic actions must be concrete, not platitudes
- Use the document's language`,
  },
];

// Static English name/description are used for the AI prompt (withTemplateFrame) and
// category-color lookup; these keys drive what the user actually reads on screen.
const TOOL_LABEL_KEY: Record<string, { name: string; description: string }> = {
  mindmap: { name: 'notebook:studioMindmapName', description: 'notebook:studioMindmapDescription' },
  flowchart: { name: 'notebook:studioFlowchartName', description: 'notebook:studioFlowchartDescription' },
  summary: { name: 'notebook:studioSummaryName', description: 'notebook:studioSummaryDescription' },
  comparison: { name: 'notebook:studioComparisonName', description: 'notebook:studioComparisonDescription' },
  timeline: { name: 'notebook:studioTimelineName', description: 'notebook:studioTimelineDescription' },
  presentation: { name: 'notebook:studioPresentationName', description: 'notebook:studioPresentationDescription' },
  faq: { name: 'notebook:studioFaqName', description: 'notebook:studioFaqDescription' },
  'data-extract': { name: 'notebook:studioDataExtractName', description: 'notebook:studioDataExtractDescription' },
  ideaboard: { name: 'notebook:studioIdeaboardName', description: 'notebook:studioIdeaboardDescription' },
  'swot-visual': { name: 'notebook:studioSwotName', description: 'notebook:studioSwotDescription' },
};

const CATEGORY_LABEL_KEY: Record<string, string> = {
  all: 'notebook:studioCategoryAll',
  visual: 'notebook:studioCategoryVisual',
  text: 'notebook:studioCategoryText',
  data: 'notebook:studioCategoryData',
  insight: 'notebook:studioCategoryInsight',
};

export function StudioPanel({ documents, selectedDocuments = [], onGenerate }: StudioPanelProps) {
  const { t } = useTranslation(['notebook']);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [generating, setGenerating] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [advancedConfig, setAdvancedConfig] = useState({
    targetLength: 'medium',
    creativeMode: false,
    includeTables: true,
  });

  const hasDocuments = documents.length > 0;
  const hasSelectedDocuments = selectedDocuments && selectedDocuments.length > 0;
  const docLabel = hasSelectedDocuments
    ? (selectedDocuments.length === 1
        ? t('notebook:studioSelectedSourceOne', { n: selectedDocuments.length })
        : t('notebook:studioSelectedSourceOther', { n: selectedDocuments.length }))
    : hasDocuments
      ? (documents.length === 1
          ? t('notebook:studioSourceOne', { n: documents.length })
          : t('notebook:studioSourceOther', { n: documents.length }))
      : t('notebook:studioUploadToBegin');

  const filteredTools = creativeTools.filter((tool) => {
    const matchesCategory = selectedCategory === 'all' || tool.category === selectedCategory;
    const canUseTool = !tool.requiresDocuments || hasDocuments;
    return matchesCategory && canUseTool;
  });

  const handleGenerate = async (toolId: string) => {
    setGenerating(toolId);

    try {
      const tool = creativeTools.find((t) => t.id === toolId);
      if (!tool) return;

      // Same grounding, language and output rules as the Guide templates. These
      // tools produce documents from the same sources; only the shape differs.
      let finalPrompt = withTemplateFrame(tool.prompt, tool.name);

      if (showAdvanced) {
        if (advancedConfig.targetLength) {
          const wordCount =
            advancedConfig.targetLength === 'short'
              ? '200 words'
              : advancedConfig.targetLength === 'medium'
                ? '500 words'
                : '1000+ words';
          finalPrompt += `\n\nTarget Length: approx. ${wordCount}.`;
        }

        if (advancedConfig.creativeMode) {
          finalPrompt += `\n\nStyle: Creative and engaging. Use metaphors and storytelling where appropriate. Be bold with ideas.`;
        }

        if (
          advancedConfig.includeTables &&
          !['table', 'data-extract', 'comparison', 'swot-visual'].includes(tool.id)
        ) {
          finalPrompt += `\n\nFormat: Include at least one Markdown table summarizing key data points.`;
        }
      }

      const config = {
        documents: hasSelectedDocuments ? selectedDocuments : documents,
        tool,
        advanced: showAdvanced,
        advancedConfig,
        prompt: finalPrompt,
      };

      onGenerate?.(toolId, config);
    } catch (error) {
      console.error('Generation failed:', error);
    } finally {
      setGenerating(null);
    }
  };

  const getCategoryColor = (category: string) => {
    switch (category) {
      case 'visual':
        return 'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-900/50 dark:text-purple-300 dark:border-purple-700';
      case 'text':
        return 'bg-green-100 text-green-800 border-green-200 dark:bg-green-900/50 dark:text-green-300 dark:border-green-700';
      case 'data':
        return 'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-900/50 dark:text-orange-300 dark:border-orange-700';
      case 'insight':
        return 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/50 dark:text-blue-300 dark:border-blue-700';
      default:
        return 'bg-gray-100 text-gray-800 border-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700';
    }
  };

  return (
    <div className="flex flex-col bg-background">
      {/* Header */}
      <div className="p-6 border-b bg-muted/20">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-primary" />
              <h3 className="text-lg font-bold">{t('notebook:studioAiCreate')}</h3>
              <Badge variant="outline" className="ml-2 text-[10px]">
                {t('notebook:studioToolsCount', { n: filteredTools.length })}
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground">{docLabel}</p>
          </div>

          <div className="flex items-center gap-2">
            {/* Category filter pills */}
            <div className="flex items-center gap-1 bg-background border rounded-full p-0.5">
              {Object.entries(CATEGORY_LABEL_KEY).map(([key, labelKey]) => (
                <button
                  key={key}
                  onClick={() => setSelectedCategory(key)}
                  className={`px-2.5 py-1 text-[10px] rounded-full transition-all font-medium ${
                    selectedCategory === key
                      ? 'bg-primary text-primary-foreground shadow-sm'
                      : 'hover:bg-muted text-muted-foreground'
                  }`}
                >
                  {t(labelKey)}
                </button>
              ))}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowAdvanced(!showAdvanced)}
              className={`h-7 text-[10px] gap-1.5 transition-all ${showAdvanced ? 'bg-primary/10 border-primary/20 text-primary shadow-inner' : ''}`}
            >
              <Settings
                className={`h-3 w-3 transition-transform duration-300 ${showAdvanced ? 'rotate-90' : ''}`}
              />
              {t('notebook:studioOptions')}
            </Button>
          </div>
        </div>

        {/* Advanced Options */}
        {showAdvanced && (
          <div className="mt-4 p-3 bg-muted/30 rounded-xl border border-dashed animate-in fade-in slide-in-from-top-2 duration-300">
            <div className="flex flex-wrap gap-6 items-center">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="studio-creative"
                  checked={advancedConfig.creativeMode}
                  onChange={(e) =>
                    setAdvancedConfig({ ...advancedConfig, creativeMode: e.target.checked })
                  }
                  className="rounded border-primary text-primary focus:ring-primary"
                />
                <label
                  htmlFor="studio-creative"
                  className="text-xs font-medium cursor-pointer select-none"
                >
                  {t('notebook:studioCreativeMode')}
                </label>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="studio-tables"
                  checked={advancedConfig.includeTables}
                  onChange={(e) =>
                    setAdvancedConfig({ ...advancedConfig, includeTables: e.target.checked })
                  }
                  className="rounded border-primary text-primary focus:ring-primary"
                />
                <label
                  htmlFor="studio-tables"
                  className="text-xs font-medium cursor-pointer select-none"
                >
                  {t('notebook:studioIncludeTables')}
                </label>
              </div>

              <div className="flex items-center gap-2 ml-auto">
                <label className="text-[10px] uppercase font-bold text-muted-foreground tracking-widest">
                  {t('notebook:studioLengthLabel')}
                </label>
                <div className="flex bg-background border rounded-md p-0.5">
                  {(['short', 'medium', 'long'] as const).map((l) => (
                    <button
                      key={l}
                      onClick={() => setAdvancedConfig({ ...advancedConfig, targetLength: l })}
                      className={`px-2 py-0.5 text-[10px] rounded capitalize transition-all ${
                        advancedConfig.targetLength === l
                          ? 'bg-primary text-primary-foreground shadow-sm'
                          : 'hover:bg-muted'
                      }`}
                    >
                      {t(l === 'short' ? 'notebook:studioLengthShort' : l === 'medium' ? 'notebook:studioLengthMedium' : 'notebook:studioLengthLong')}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Tools Grid */}
      <div className="flex-1 p-6">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredTools.map((tool) => (
            <Card
              key={tool.id}
              className={`group p-5 transition-all hover:shadow-lg hover:-translate-y-0.5 ${
                tool.requiresDocuments && !hasDocuments
                  ? 'opacity-50 cursor-not-allowed'
                  : 'cursor-pointer border-2 hover:border-primary/50'
              }`}
              onClick={() => {
                if (tool.requiresDocuments && !hasDocuments) return;
                handleGenerate(tool.id);
              }}
            >
              <div className="flex flex-col h-full space-y-3">
                <div className="flex items-start justify-between">
                  <div
                    className={`p-2.5 rounded-xl ${getCategoryColor(tool.category)} shadow-sm group-hover:scale-105 transition-transform`}
                  >
                    {tool.icon}
                  </div>
                  <Badge
                    variant="secondary"
                    className="text-[9px] uppercase tracking-wider font-bold"
                  >
                    {t(CATEGORY_LABEL_KEY[tool.category])}
                  </Badge>
                </div>

                <div className="flex-1 space-y-1.5">
                  <h4 className="font-bold text-sm group-hover:text-primary transition-colors">
                    {t(TOOL_LABEL_KEY[tool.id].name)}
                  </h4>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {t(TOOL_LABEL_KEY[tool.id].description)}
                  </p>
                </div>

                <div
                  className={`pt-1 ${tool.requiresDocuments && !hasDocuments ? 'pointer-events-none' : ''}`}
                >
                  <Button
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleGenerate(tool.id);
                    }}
                    disabled={generating === tool.id}
                    className="w-full gap-2 h-8 text-xs"
                  >
                    {generating === tool.id ? (
                      <>
                        <Sparkles className="h-3.5 w-3.5 animate-spin" />
                        {t('notebook:studioCreating')}
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        {t('notebook:studioCreate')}
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>

        {filteredTools.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="p-6 bg-muted rounded-full mb-4">
              <Sparkles className="h-12 w-12 text-muted-foreground opacity-20" />
            </div>
            <h3 className="text-xl font-bold mb-2">{t('notebook:studioNoToolsFound')}</h3>
            <p className="text-muted-foreground max-w-xs">
              {t('notebook:studioNoToolsHint')}
            </p>
            <Button variant="link" onClick={() => setSelectedCategory('all')} className="mt-2">
              {t('notebook:studioShowAllTools')}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
