/**
 * Notebook document templates.
 *
 * Every template used to be a bare output skeleton: no grounding rule, no
 * language rule, no output routing, and in two cases an explicit instruction to
 * fabricate ("generate a realistic register scaffold"). That is dangerous in a
 * construction context — an invented drawings register reads exactly like a real
 * one. The shared frame below is prepended to every template so those rules are
 * written once and cannot drift per template, the same way Atlas's identity is.
 */

/** Prepended to every template body. The rules that must never vary. */
export const TEMPLATE_FRAME = `## Ground rules for this document

- Use ONLY what is in the sources provided. Where a field has no source, write "Not stated" — never infer it and never fill a row with a plausible-looking guess.
- Never invent identifiers. Drawing numbers, RFI numbers, CO numbers, dates, names, companies and amounts must come from the sources. If none exist, say so plainly and leave the section empty rather than scaffolding one.
- Every table row must correspond to something real in the sources. Omit a table entirely rather than emitting blank rows.
- Attribute findings to the source document by name.
- Write the whole document in the language of the sources. Icelandic sources produce an Icelandic document, headings included. Preserve names, titles and technical terms exactly as written.
- Status values, exactly these: ✅ Done · 🔄 In Progress · ⏳ Open · 🚫 Blocked. Never ❌ unless something was explicitly cancelled or rejected.
- Finish by calling show_result with the complete Markdown document.
- If the document surfaces something that belongs in a register — an open question, a risk, a scope change, an action — name it in one closing line. Do not create the records unless asked.`;

/** Wrap a template body in the frame. Used by every template surface. */
export function withTemplateFrame(body: string, name?: string): string {
  const header = name ? `[TEMPLATE: ${name}]\n\n` : '';
  return `${header}${TEMPLATE_FRAME}\n\n---\n\n${body}`;
}

export interface NotebookTemplate {
  id: string;
  name: string;
  description: string;
  /** Icon name, resolved by the rendering component. */
  icon: string;
  /** Register templates come first — they are the daily work. */
  group: 'register' | 'project' | 'analysis';
  body: string;
}

export const NOTEBOOK_TEMPLATES: NotebookTemplate[] = [
  // ── Register templates — the registers this app is built around ──────────
  {
    id: 'rfi-log',
    name: 'RFI Log Summary',
    description: 'Outstanding RFIs, who owes an answer, and what they are blocking.',
    icon: 'MessageCircleQuestion',
    group: 'register',
    body: `Produce an RFI Log Summary (Yfirlit fyrirspurna).

## Open RFIs
One row per RFI found in the sources, oldest first.

| RFI No. | Subject | Raised by | Sent to | Date raised | Response due | Days open | Status | Blocking |
|---|---|---|---|---|---|---|---|---|

"Blocking" = what cannot proceed until this is answered, in a few words, and only where the sources say so.

## Overdue
Only those past their response due date, with days overdue.

## Systemic patterns
If three or more RFIs concern the same specification section, drawing or discipline, name the pattern — that is a design gap, not a series of coincidences. If there is no such pattern, write "None identified."

## Cost or programme impact
Only RFIs where the sources indicate a cost or schedule consequence.

If the sources contain no RFIs, state that and stop.`,
  },
  {
    id: 'change-order-register',
    name: 'Change Order Register',
    description: 'Variations with cost and schedule impact, and their approval state.',
    icon: 'GitPullRequest',
    group: 'register',
    body: `Produce a Change Order Register (Breytingaskrá).

## Register
One row per change order found in the sources.

| CO No. | Title | Type | Raised by | Submitted to | Cost impact | Schedule impact (days) | Status | Contract ref |
|---|---|---|---|---|---|---|---|---|

Cost and schedule impact are numbers or "Not stated". Never write "TBD", and never estimate a figure that is not in the sources.

## Totals
Sum only the figures actually stated. Show the count of change orders with unquantified impact separately — an unquantified variation is an exposure, not a zero.

## Pending approval
Change orders awaiting a decision, with how long they have been waiting.

## Contract position
If the sources reference ÍST 35:2018 clauses or other contract provisions, note which apply. Otherwise write "Not stated in sources."`,
  },
  {
    id: 'transmittal-register',
    name: 'Transmittal Register',
    description: 'What was issued, to whom, in which revision, and what came back.',
    icon: 'Send',
    group: 'register',
    body: `Produce a Transmittal Register (Sendingaskrá).

## Issued documents
One row per transmittal found in the sources, most recent first.

| Ref No. | Title | Revision | Sent to | Date sent | Purpose | Status | Response received |
|---|---|---|---|---|---|---|---|

Purpose: for construction / for review / for tender / for information — only where the sources say.

## Awaiting response
Transmittals issued for review or approval with no recorded response, and how long they have been outstanding.

## Revision history
Where a document appears in more than one revision, show the sequence and what changed, where the sources say.

If the sources record no transmittals, write "No transmittals identified in the provided sources" and stop.`,
  },
  {
    id: 'submittal-log',
    name: 'Submittal Status Log',
    description: 'Shop drawings, samples and method statements awaiting approval.',
    icon: 'ClipboardCheck',
    group: 'register',
    body: `Produce a Submittal Status Log (Efnissamþykktir).

## Log
One row per submittal found in the sources.

| No. | Title | Type | Submitted by | Submitted to | Date | Due | Status | Comments |
|---|---|---|---|---|---|---|---|---|

Type: shop drawing / product data / sample / mock-up / certificate / method statement.

## Overdue reviews
Submittals past their review date, longest first.

## Rejected or resubmit
Those requiring resubmission, with the stated reason.

## Procurement exposure
Any submittal whose approval gates a long-lead order — only where the sources establish that link.

If the sources record no submittals, write "No submittals identified in the provided sources" and stop.`,
  },
  {
    id: 'bid-comparison',
    name: 'Bid Comparison',
    description: 'Side-by-side tender comparison with validity and qualifications.',
    icon: 'Scale',
    group: 'register',
    body: `Produce a Bid Comparison (Tilboðssamanburður).

## Package
Package name, number, scope in one sentence, bid close date, and how many bids were received. Only from the sources.

## Comparison
One column per bidder. Replace the placeholder headings with the real company names, and add or remove columns to match the bids actually in the sources.

| Item | Bidder 1 | Bidder 2 | Bidder 3 |
|---|---|---|---|
| Bid amount | | | |
| Currency | | | |
| Date submitted | | | |
| Bid validity expires | | | |
| Qualifications / exclusions | | | |
| Programme offered | | | |

## Bid validity
Flag any bid whose validity expires within 30 days of today — an expiring bid is a live commercial risk.

## Commercial notes
Differences in scope, exclusions or assumptions that make the figures not directly comparable. This is usually where the real difference is.

## Recommendation
Only if the sources support one. Otherwise state what further information is needed to decide.

If the sources contain no bids, write "No bids identified in the provided sources" and stop. Never construct an illustrative comparison — a fabricated bid table is a commercial document.`,
  },
  {
    id: 'interface-matrix',
    name: 'Interface Matrix',
    description: 'Cross-discipline handoffs, who owes what to whom, and what is blocked.',
    icon: 'Network',
    group: 'register',
    body: `Produce a Design Coordination Interface Matrix (Samræmingaryfirlit).

## Interfaces
One row per handoff between two disciplines found in the sources.

| Provider | Consumer | What is handed over | Needed by | Criticality | Status | Owner |
|---|---|---|---|---|---|---|

Discipline abbreviations you may encounter: ARK (architecture), BUR (structural), LAG (plumbing), RAF (electrical), LOF (HVAC), VEG (civil), BRU (fire).

## Blocked handoffs
Interfaces marked 🚫 Blocked, what is blocking them, and what they in turn block downstream.

## Approaching gates
Handoffs due within the next 21 days that are not yet provided or accepted.

## Milestone readiness
For each design gate mentioned in the sources, state whether its interfaces are complete, and name the ones outstanding.

If the sources describe no cross-discipline handoffs, write "No interfaces identified in the provided sources" and stop.`,
  },
  {
    id: 'site-inspection',
    name: 'Site Inspection Report',
    description: 'Observations, non-conformances and safety items from a site visit.',
    icon: 'HardHat',
    group: 'register',
    body: `Produce a Site Inspection Report (Úttektarskýrsla).

## Visit details
Date, location, weather if stated, attendees and their organisations, and the areas inspected. Only from the sources.

## Observations
One row per observation.

| Ref | Location | Observation | Category | Severity | Action required | Owner | By when |
|---|---|---|---|---|---|---|---|

Category: workmanship / safety / progress / materials / documentation.
Severity: critical / major / minor.

## Safety items
Anything safety-related, listed separately and first, regardless of severity. If there are none, say so explicitly — silence on safety is not the same as an all-clear.

## Non-conformances
Items departing from drawings, specification or standard, naming the reference they depart from.

## Progress against programme
Only if the sources contain programme information.

If the sources are not a site visit record, say so and stop rather than assembling a report from unrelated material.`,
  },
  {
    id: 'handover-index',
    name: 'Handover Index',
    description: 'O&M documentation checklist and what is still missing before handover.',
    icon: 'PackageCheck',
    group: 'register',
    body: `Produce a Handover Documentation Index (Yfirfærsluskrá).

## Index
One row per required document.

| Ref | Document | Discipline | Responsible | Received | Status | Notes |
|---|---|---|---|---|---|---|

Cover, where the sources mention them: as-built drawings, O&M manuals, test and commissioning certificates, warranties and guarantees, statutory approvals and completion certificates, spare parts schedules, training records.

## Outstanding
Everything not yet received, grouped by responsible party, longest outstanding first.

## Blocking handover
Items that legally or contractually prevent handover — typically statutory approvals and commissioning certificates. Say which, and on what basis.

## Not addressed in the sources
List the standard handover categories the sources are silent on. An index that hides its own gaps is worse than no index.

If the sources contain no handover documentation at all, say so — an index of documents that were never mentioned is a checklist, not a record.`,
  },
  {
    id: 'drawings-register',
    name: 'Drawings Register',
    description: 'Register of project drawings, revisions and issue status.',
    icon: 'FileSpreadsheet',
    group: 'register',
    body: `Produce a Drawings Register (Afurðalisti).

## Project header
Project name, project number, prepared by, date. Only where the sources state them; otherwise "Not stated".

## Register
One row per drawing actually named in the sources.

| Drawing No. | Rev | Title | Discipline | Status | Date issued | Prepared by | Remarks |
|---|---|---|---|---|---|---|---|

Conventions below are for READING the numbers you find, not for inventing new ones:
- Discipline codes: A = architecture, S = structural, M = mechanical/HVAC, E = electrical, C = civil, P = plumbing, L = landscape, F = fire protection.
- Status codes: IFC = issued for construction, IFR = issued for review, IFT = issued for tender, IFB = issued for bid, P = preliminary, S = superseded, H = held.

If the sources name no drawings, write "No drawings identified in the provided sources" and stop. Do NOT generate a plausible register — an invented drawings register is indistinguishable from a real one and will be acted on.

## Open items
Drawings the sources flag as missing, pending or awaiting revision.

## Revision log
Significant revision milestones, only where the sources record them.`,
  },

  // ── Project templates ────────────────────────────────────────────────────
  {
    id: 'project-charter',
    name: 'Project Charter',
    description: 'Scope, objectives, stakeholders and opening risks.',
    icon: 'Briefcase',
    group: 'project',
    body: `Produce a Project Charter, at most two pages.

## Purpose
One sentence on why the project exists, then three to five specific objectives. An objective that cannot be verified as met is not an objective.

## Scope
| In scope | Out of scope |
|---|---|

The out-of-scope column matters more than the in-scope one — it is what prevents the argument later. Include it even where the sources only imply the boundary, and mark implied entries as implied.

## Stakeholders
| Stakeholder | Organisation | Role | Interest |
|---|---|---|---|

## Opening risks
The three most significant risks.

| Risk | Likelihood | Impact | Mitigation | Owner |
|---|---|---|---|---|

## Milestones
Key dates over the next three months, only where the sources state them.`,
  },
  {
    id: 'status-report',
    name: 'Project Status Report',
    description: 'One-page status for the client or steering group.',
    icon: 'Clock',
    group: 'project',
    body: `Produce a Project Status Report, one page, written for someone who has not been in the detail.

## Summary
Two or three sentences. Lead with what matters most this period, not with a recap.

## Status
| Area | Status | Note |
|---|---|---|
| Programme | | |
| Cost | | |
| Design | | |
| Procurement | | |
| Quality | | |
| Safety | | |

## Progress this period
At most five items, each one specific.

## Coming up
What happens in the next two weeks.

## Decisions needed
At most three, each with the decision required and who has to make it. If there are none, say so — do not manufacture an issue to fill the section.`,
  },
  {
    id: 'meeting-minutes',
    name: 'Meeting Minutes',
    description: 'Structured minutes with decisions and action items.',
    icon: 'FileCheck',
    group: 'project',
    body: `Produce structured meeting minutes.

## Attendance
Attendees and their organisations, and apologies, where the sources record them.

## Key updates
Per topic, at most three bullets. Skip routine items entirely.

## Decisions
| Decision | Made by | Date | Basis |
|---|---|---|---|

Only decisions actually taken. A discussion is not a decision.

## Action items
| Action | Owner | Due | Status |
|---|---|---|---|

An action with no named owner is not an action — where the sources leave the owner unstated, write "Unassigned" and flag it below.

## Open items
What is blocking progress and needs attention before the next meeting.

## Next meeting
Date if stated, and the three to five topics that need to be on the agenda based on the open items above.`,
  },
  {
    id: 'timeline-milestones',
    name: 'Timeline & Milestones',
    description: 'Chronological view of dates, milestones and deadlines.',
    icon: 'Milestone',
    group: 'project',
    body: `Produce a chronological timeline.

## Timeline
One row per dated item found in the sources, earliest first.

| Date | Event | Category | Status | Source |
|---|---|---|---|---|

Category: milestone / deadline / decision / meeting / deliverable / review.

If the sources contain no dates, write "No dates identified in the provided sources" and stop. Do NOT construct a plausible sequence — an inferred programme presented as a timeline will be planned against.

## Critical path
The two or three items whose slippage would move everything after them, and what each one gates. Only where the dependency is evident from the sources.

## Next deadlines
The next three to five dated items, with days remaining from today.`,
  },

  // ── Analysis templates ───────────────────────────────────────────────────
  {
    id: 'risk-assessment',
    name: 'Risk Assessment',
    description: 'Risk register with likelihood, impact and mitigation.',
    icon: 'ShieldAlert',
    group: 'analysis',
    body: `Produce a Risk Assessment.

## Register
One row per risk, highest score first. Score = likelihood × impact, both rated 1–5.

| Risk | Category | Likelihood | Impact | Score | Mitigation | Owner |
|---|---|---|---|---|---|---|

Category: design / programme / cost / procurement / safety / statutory / interface / external.

Every risk needs a mitigation, even a brief one. A risk logged without a mitigation is an observation, not a risk entry.

## Critical risks
Those scoring 15 or above, each with what would have to happen for it to materialise and what the consequence would be. Be concrete: "puts the concrete pour two weeks past the frost window", not "may cause delays".

## Risks with no owner
List separately. An unowned risk is not being managed.`,
  },
  {
    id: 'stakeholder-analysis',
    name: 'Stakeholder Analysis',
    description: 'Who has influence, who has interest, and how to engage them.',
    icon: 'Users',
    group: 'analysis',
    body: `Produce a Stakeholder Analysis.

## Stakeholders
| Stakeholder | Organisation | Role | Interest | Influence | Engagement approach |
|---|---|---|---|---|---|

Interest and influence: high / medium / low.

## Priority
The three stakeholders to manage most actively — high influence combined with high interest — and what each one needs from the project.

## Watch list
High influence, low current interest. These are the ones who become a problem late.`,
  },
  {
    id: 'comparison',
    name: 'Document Comparison',
    description: 'What changed between two or more versions of the same material.',
    icon: 'GitCompare',
    group: 'analysis',
    body: `Compare the provided sources against each other.

## What is being compared
Name each source and its date, so the direction of change is unambiguous.

## Changes
| Item | Earlier | Later | Change | Significance |
|---|---|---|---|---|

## New
Items appearing in the later source and not the earlier one.

## Removed
Items in the earlier source that are absent from the later one. Absence is often the more important finding — say whether the sources indicate it was resolved or simply dropped.

## What the changes mean
Two or three sentences on the practical consequence for programme, cost or scope.`,
  },
  {
    id: 'executive-summary',
    name: 'Executive Summary',
    description: 'Condense the sources into a briefing someone can read in two minutes.',
    icon: 'FileText',
    group: 'analysis',
    body: `Produce an executive summary of the sources.

## Bottom line
Two or three sentences. What someone needs to know if they read nothing else.

## Key points
At most six bullets, each one specific and traceable to a source.

## Decisions and commitments
What has been agreed, by whom, and when.

## What needs attention
At most three items, each with why it matters now.

## Gaps
What a reader would expect to find here and the sources do not contain. Name them.`,
  },
];

/** A template's full prompt, frame applied. Returns null for an unknown id. */
export function getTemplatePrompt(id: string): string | null {
  const template = NOTEBOOK_TEMPLATES.find((t) => t.id === id);
  return template ? withTemplateFrame(template.body, template.name) : null;
}
