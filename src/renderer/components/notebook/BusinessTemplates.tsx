import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../ui/card';
import { Button } from '../ui/button';
import {
  FileText,
  Briefcase,
  ShieldAlert,
  Users,
  Clock,
  PieChart,
  FileCheck,
  GitCompare,
  Target,
  FileSpreadsheet,
  Milestone,
} from 'lucide-react';

interface Template {
  id: string;
  name: string;
  description: string;
  icon: any;
  prompt: string;
}

const templates: Template[] = [
  {
    id: 'project-charter',
    name: 'Project Charter',
    description: 'Define the project scope, objectives, and participants.',
    icon: Briefcase,
    prompt: `Create a concise Project Charter (max 2 pages). Use this structure:

## Project Overview
- One sentence project purpose
- 3-5 SMART objectives

## Scope
| In Scope | Out of Scope |
|----------|-------------|
| | |

## Key Stakeholders (table)
| Stakeholder | Role | Interest |
|-----------|------|----------|
| | | |

## Top 3 Risks & Mitigation
| Risk | Impact | Mitigation |
|------|--------|------------|
| | | |

## Milestones (next 3 months)
- Use bullet points

Be brief and actionable.`,
  },
  {
    id: 'risk-assessment',
    name: 'Risk Assessment',
    description: 'Identify and analyze potential project risks.',
    icon: ShieldAlert,
    prompt: `Analyze risks and present in a structured table (max 10 risks):

| Risk Description | Impact | Probability | Mitigation Strategy |
|-----------------|--------|-------------|--------------------|
| | | | |

Categories: Impact (Low/Med/High), Probability (Low/Med/High)

After the table, list the TOP 3 critical risks that need immediate attention.

Keep it concise - focus on actionable risks.`,
  },
  {
    id: 'stakeholder-analysis',
    name: 'Stakeholder Analysis',
    description: 'Identify and analyze project stakeholders.',
    icon: Users,
    prompt: `Identify key stakeholders and present in a table:

| Stakeholder | Role | Interest | Influence | Engagement Strategy |
|-------------|------|----------|------------|--------------------|
| | | High/Low | High/Low | |

After the table, provide:
- 3 key stakeholders to prioritize
- Recommended engagement approach (brief)

Keep it concise - max 1 page.`,
  },
  {
    id: 'status-report',
    name: 'Project Status Report',
    description: 'Summarize the current progress of the project.',
    icon: Clock,
    prompt: `Generate a concise Project Status Report (max 1 page):

## Executive Summary (2-3 sentences)

## Key Achievements (max 5 bullets)

## Status Overview (use table)
| Area | Status | Notes |
|------|--------|-------|
| Schedule | | |
| Budget | | |
| Quality | | |
| Risks | | |

## Upcoming Milestones (next 2 weeks)
- Use bullets

## Blockers/Issues (max 3)

Be brief and actionable for executives.`,
  },
  {
    id: 'meeting-minutes',
    name: 'Meeting Minutes',
    description: 'Summarize a project meeting and action items.',
    icon: FileCheck,
    prompt: `Analyze these meeting documents and create a STRUCTURED SUMMARY (keep it concise - max 2 pages).

## Required Sections:

### 1. Key Updates (per document - 3 bullets max each)
- One sentence per important update
- Skip routine items

### 2. Status Summary (use this table format)
| Topic | Status | Next Step |
|-------|--------|----------|
| | | |

Statuses: ✅ Done | 🔄 In Progress | ⚠️ Open | ❌ Blocked

### 3. Critical Open Items (max 5)
- What's blocking progress
- What needs immediate attention

### 4. Next Meeting Agenda
- 3-5 discussion topics
- 2-3 questions to answer

Format as clean markdown. Use tables. Be brief - executives should be able to read this in 2 minutes.`,
  },
  {
    id: 'business-case',
    name: 'Business Case',
    description: 'Justify the project with costs and benefits.',
    icon: PieChart,
    prompt: `Create a concise Business Case (max 1 page):

## Executive Summary (2-3 sentences)

## Problem Statement
- One paragraph

## Proposed Solution
- Brief description

## Cost-Benefit Summary (use table)
| Costs | Benefits |
|-------|----------|
| | |

## ROI (if calculable)
- Brief calculation

## Recommendation
- Clear yes/no with rationale

Use professional language suitable for senior management.`,
  },
  {
    id: 'gap-analysis',
    name: 'Gap Analysis',
    description: 'Compare current state vs. desired future state.',
    icon: GitCompare,
    prompt: `Analyze gaps between current and desired state (max 1 page):

## Current State (brief - 3 bullets)

## Desired State (brief - 3 bullets)

## Gap Summary (use table)
| Area | Current | Desired | Gap | Priority |
|------|---------|---------|-----|----------|
| | | | | High/Med/Low |

## Top 3 Recommendations to Bridge Gaps
1. 
2. 
3. 

Focus on actionable insights.`,
  },
  {
    id: 'drawings-register',
    name: 'Drawings Register',
    description: 'Generate a structured register of project drawings and technical documents.',
    icon: FileSpreadsheet,
    prompt: `Create a professional Drawings Register (Afurðalist) for this project.

Extract all available project details from the provided documents. If specific drawings are not listed, generate a realistic register scaffold based on the project type, scope, and disciplines described.

## Project Header
- Project Name:
- Project No.:
- Prepared By:
- Date:

## Drawings Register

| Drawing No. | Rev | Title / Description | Discipline | Status | Date Issued | Prepared By | Remarks |
|-------------|-----|---------------------|------------|--------|-------------|-------------|---------|
| | | | | | | | |

**Drawing Numbering Convention:** [Discipline Code]-[Sequential No.]
Examples: A-001 (Architecture), S-001 (Structural), M-001 (Mechanical), E-001 (Electrical), C-001 (Civil), P-001 (Plumbing)

**Discipline Codes:**
A = Architecture | S = Structural | M = Mechanical/HVAC | E = Electrical | C = Civil/Site | P = Plumbing | L = Landscape | F = Fire Protection

**Status Codes:**
- IFC = Issued for Construction
- IFR = Issued for Review / Comment
- IFT = Issued for Tender
- IFB = Issued for Bid
- P = Preliminary
- S = Superseded
- H = Held / On Hold

## Open Items
List any drawings flagged as missing, pending, or requiring revision.

## Revision Log
Summarize significant revision milestones if mentioned in the source documents.

Be concise and precise. Use the actual drawing numbers and titles if provided in the documents. Present the register as a clean, print-ready table.`,
  },
  {
    id: 'swot-analysis',
    name: 'SWOT Analysis',
    description: 'Identify Strengths, Weaknesses, Opportunities, and Threats.',
    icon: Target,
    prompt: `Create a concise SWOT Analysis:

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

## Strategic Actions
| Strategy | Leveraging | Addressing | Action |
|----------|-----------|------------|--------|
| SO | Strength | Opportunity | [What to do] |
| WO | Weakness | Opportunity | [What to do] |
| ST | Strength | Threat | [What to do] |
| WT | Weakness | Threat | [What to do] |

## Top 3 Priorities
(Based on the strategic actions above, which 3 should be done first and why)

Fill each quadrant with 3-5 items specific to the document content. Be actionable, not generic.`,
  },
  {
    id: 'timeline-milestones',
    name: 'Timeline & Milestones',
    description: 'Extract dates, milestones, and deadlines into a chronological view.',
    icon: Milestone,
    prompt: `Create a chronological timeline from the source documents.

## Timeline

| Date/Period | Event | Category | Status | Details |
|-------------|-------|----------|--------|---------|
| | | | | |

Category: Milestone, Deadline, Decision, Meeting, Deliverable, Review
Status: ✅ Completed | 🔄 In Progress | ⏳ Upcoming | 🚫 At Risk

## Critical Path
(Identify 2-3 items on the critical path that could delay everything)

## Upcoming Deadlines
(List the next 3-5 items chronologically)

If no explicit dates are found, create a logical sequence based on the document content and note "Dates inferred from context."
Keep it concise — focus on what matters for tracking progress.`,
  },
];

interface BusinessTemplatesProps {
  onSelectTemplate: (prompt: string) => void;
}

export function BusinessTemplates({ onSelectTemplate }: BusinessTemplatesProps) {
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {templates.map((template) => (
        <Card key={template.id} className="hover:shadow-md transition-all group border-border/50">
          <CardHeader className="p-4">
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2 bg-primary/10 rounded-lg group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
                <template.icon className="h-5 w-5" />
              </div>
              <CardTitle className="text-sm font-bold">{template.name}</CardTitle>
            </div>
            <CardDescription className="text-xs min-h-[40px]">
              {template.description}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-0">
            <Button
              variant="outline"
              size="sm"
              className="w-full text-xs gap-2"
              onClick={() => onSelectTemplate(template.prompt)}
            >
              <FileText className="h-3.5 w-3.5" />
              Use Template
            </Button>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
