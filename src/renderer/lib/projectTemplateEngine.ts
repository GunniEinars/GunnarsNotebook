/**
 * Project Template Engine
 *
 * Defines standard WBS (Work Breakdown Structure) templates for different project types.
 * Templates provide phase structures, default tasks, milestones, and dependency chains
 * that guide document extraction and scaffold assembly.
 *
 * Architecture:
 *   - Templates are stored as TypeScript objects with full WBS definitions
 *   - On first app launch, built-in templates are inserted into SQLite
 *   - Templates are optional — "No template" mode infers phases from documents
 *   - The construction template is FULL depth (~40-60 tasks), others are STUBS
 */

import { tauriAdapter } from './tauriAdapter';
import { appLog } from '../store/useLogStore';

// ── Types ────────────────────────────────────────────────────────────────────

export type ProjectType = 'construction' | 'software-waterfall' | 'software-agile' | 'research' | 'general';

export interface TemplateTask {
  title: string;
  phase: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  estimatedHours: number;
  tags: string[];
  /** Titles of other template tasks this depends on */
  dependencies: string[];
}

export interface TemplateMilestone {
  title: string;
  phase: string;
  description: string;
  defaultOffsetWeeks: number;
}

export interface TemplatePhase {
  name: string;
  order: number;
  description: string;
  typicalDurationWeeks: number;
  deliverableTypes: string[];
  defaultTasks: TemplateTask[];
}

export interface ProjectTemplate {
  id: string;
  name: string;
  description: string;
  projectType: ProjectType;
  phases: TemplatePhase[];
  defaultTasks: TemplateTask[];
  standardMilestones: TemplateMilestone[];
  riskCategories: string[];
}

// ── Built-in Templates ───────────────────────────────────────────────────────

/**
 * Standard Construction Project Template (FULL DEPTH)
 * Icelandic construction domain knowledge with bilingual phase names.
 * All prompts and extraction guidance should use both English and Icelandic terms
 * since most documents will be in Icelandic.
 */
export const CONSTRUCTION_TEMPLATE: ProjectTemplate = {
  id: 'standard-construction',
  name: 'Standard Construction Project / Staðlað mannvirkjaverkefni',
  description: 'Full WBS for construction projects with Icelandic domain knowledge. Phases: Design/Hönnun, Procurement/Innkaup, Construction/Framkvæmd, Commissioning/Prófun, Handover/Yfirfærsla. Most documents will be in Icelandic.',
  projectType: 'construction',
  phases: [
    {
      name: 'Design',
      order: 0,
      description: 'Hönnun — Design phase including planning, permits, and detailed engineering. Íslenskt: Hönnun, áætlanir, leyfi, og ítarlegt verkfræði.',
      typicalDurationWeeks: 12,
      deliverableTypes: ['drawings', 'specifications', 'permits', 'calculations', 'teikningar', 'lýsingar', 'leyfi', 'útreikningar'],
      defaultTasks: [],
    },
    {
      name: 'Procurement',
      order: 1,
      description: 'Innkaup — Tendering, vendor selection, and material ordering. Íslenskt: Útboð, val á birgðum, og pöntun á efni.',
      typicalDurationWeeks: 8,
      deliverableTypes: ['tender_documents', 'contracts', 'purchase_orders', 'útboðsgögn', 'samningar', 'pantanir'],
      defaultTasks: [],
    },
    {
      name: 'Construction',
      order: 2,
      description: 'Framkvæmd — On-site construction and installation work. Íslenskt: Framkvæmd á vinnustað og uppsetning.',
      typicalDurationWeeks: 24,
      deliverableTypes: ['inspection_reports', 'progress_reports', 'as_built', 'skoðunarskýrslur', 'framgangsskýrslur'],
      defaultTasks: [],
    },
    {
      name: 'Commissioning',
      order: 3,
      description: 'Prófun — Testing, commissioning, and quality verification. Íslenskt: Prófun, gangsetning og gæðaverification.',
      typicalDurationWeeks: 6,
      deliverableTypes: ['test_reports', 'certificates', 'compliance_docs', 'prófarskýrslur', 'vottorð'],
      defaultTasks: [],
    },
    {
      name: 'Handover',
      order: 4,
      description: 'Yfirfærsla — Final handover, documentation, and closeout. Íslenskt: Yfirfærsla, lokaskjöl, og lok verkefnis.',
      typicalDurationWeeks: 4,
      deliverableTypes: ['handover_docs', 'manuals', 'warranties', 'final_report', 'afhendingarskjöl', 'handbækur', 'ábyrgð'],
      defaultTasks: [],
    },
  ],
  defaultTasks: [
    // ── Design Phase / Hönnun ──────────────────────────────────
    { title: 'Site survey and assessment / Mööling og mat á svæði', phase: 'Design', priority: 'high', estimatedHours: 40, tags: ['survey', 'assessment', 'mæling'], dependencies: [] },
    { title: 'Submit planning application / Sækja um skipulagsleyfi', phase: 'Design', priority: 'high', estimatedHours: 16, tags: ['permits', 'planning', 'leyfi'], dependencies: ['Site survey and assessment / Mööling og mat á svæði'] },
    { title: 'Concept design development / Þróun hugmyndahönnunar', phase: 'Design', priority: 'high', estimatedHours: 80, tags: ['design', 'concept', 'hugmynd'], dependencies: ['Site survey and assessment / Mööling og mat á svæði'] },
    { title: 'Detailed engineering design / Ítarleg verkfræðihönnun', phase: 'Design', priority: 'high', estimatedHours: 160, tags: ['design', 'engineering', 'verkfræði'], dependencies: ['Concept design development / Þróun hugmyndahönnunar'] },
    { title: 'Structural calculations / Burðarútreikningar', phase: 'Design', priority: 'high', estimatedHours: 60, tags: ['calculations', 'structural', 'burðarútreikningar'], dependencies: ['Concept design development / Þróun hugmyndahönnunar'] },
    { title: 'MEP design / HFLO hönnun', phase: 'Design', priority: 'high', estimatedHours: 80, tags: ['design', 'MEP', 'HFLO'], dependencies: ['Concept design development / Þróun hugmyndahönnunar'] },
    { title: 'Fire safety design / Brunavörnhönnun', phase: 'Design', priority: 'high', estimatedHours: 24, tags: ['design', 'fire-safety', ' brunavörn'], dependencies: ['Concept design development / Þróun hugmyndahönnunar'] },
    { title: 'Environmental impact assessment / Mat á umhverfisáhrifum', phase: 'Design', priority: 'medium', estimatedHours: 40, tags: ['environmental', 'assessment', 'umhverfi'], dependencies: ['Site survey and assessment / Mööling og mat á svæði'] },
    { title: 'Building permit application / Umsókn um byggingarleyfi', phase: 'Design', priority: 'high', estimatedHours: 16, tags: ['permits', 'building', 'byggingarleyfi'], dependencies: ['Detailed engineering design / Ítarleg verkfræðihönnun', 'Structural calculations / Burðarútreikningar'] },
    { title: 'Design review and approval / Hönnunaryfirferð og samþykki', phase: 'Design', priority: 'high', estimatedHours: 24, tags: ['review', 'approval', 'samþykki'], dependencies: ['Detailed engineering design / Ítarleg verkfræðihönnun', 'MEP design / HFLO hönnun', 'Fire safety design / Brunavörnhönnun'] },
    { title: 'Cost estimation (detailed) / Kostnaðaráætlun (ítarleg)', phase: 'Design', priority: 'high', estimatedHours: 40, tags: ['cost', 'estimation', 'kostnaður'], dependencies: ['Detailed engineering design / Ítarleg verkfræðihönnun'] },

    // ── Procurement Phase / Innkaup ────────────────────────────
    { title: 'Prepare tender documents / Undirbúa útboðsgögn', phase: 'Procurement', priority: 'high', estimatedHours: 40, tags: ['tender', 'procurement', 'útboð'], dependencies: ['Design review and approval / Hönnunaryfirferð og samþykki'] },
    { title: 'Issue tender documents / Gefa út útboðsgögn', phase: 'Procurement', priority: 'high', estimatedHours: 8, tags: ['tender', 'issuance', 'útboð'], dependencies: ['Prepare tender documents / Undirbúa útboðsgögn'] },
    { title: 'Tender Q&A period / Fyrirspurnartími útboðs', phase: 'Procurement', priority: 'medium', estimatedHours: 16, tags: ['tender', 'Q&A', 'fyrirspurnir'], dependencies: ['Issue tender documents / Gefa út útboðsgögn'] },
    { title: 'Evaluate tender submissions / Meta útboðstilboð', phase: 'Procurement', priority: 'high', estimatedHours: 24, tags: ['tender', 'evaluation', 'mat'], dependencies: ['Tender Q&A period / Fyrirspurnartími útboðs'] },
    { title: 'Select contractor and negotiate / Velja verktaka og semja', phase: 'Procurement', priority: 'high', estimatedHours: 24, tags: ['contractor', 'negotiation', 'verktaki'], dependencies: ['Evaluate tender submissions / Meta útboðstilboð'] },
    { title: 'Execute construction contract / Undirrita framkvæmdasamning', phase: 'Procurement', priority: 'high', estimatedHours: 16, tags: ['contract', 'legal', 'samningur'], dependencies: ['Select contractor and negotiate / Velja verktaka og semja'] },
    { title: 'Order long-lead materials / Panta langafliðefni', phase: 'Procurement', priority: 'high', estimatedHours: 16, tags: ['procurement', 'materials', 'efni'], dependencies: ['Execute construction contract / Undirrita framkvæmdasamning'] },
    { title: 'Procure specialist subcontractors / Panta sérfræðingaverktaka', phase: 'Procurement', priority: 'medium', estimatedHours: 24, tags: ['subcontractors', 'procurement', 'verktakar'], dependencies: ['Execute construction contract / Undirrita framkvæmdasamning'] },
    { title: 'Arrange insurance and bonds / Tryggingar og ábyrgðir', phase: 'Procurement', priority: 'high', estimatedHours: 8, tags: ['insurance', 'legal', 'tryggingar'], dependencies: ['Execute construction contract / Undirrita framkvæmdasamning'] },

    // ── Construction Phase / Framkvæmd ──────────────────────────
    { title: 'Mobilization and site setup / Uppsetning á vinnustað', phase: 'Construction', priority: 'high', estimatedHours: 40, tags: ['mobilization', 'site', 'uppsetning'], dependencies: ['Execute construction contract / Undirrita framkvæmdasamning'] },
    { title: 'Excavation and foundations / Utgröftur og grunnur', phase: 'Construction', priority: 'high', estimatedHours: 120, tags: ['excavation', 'foundations', 'grunnur'], dependencies: ['Mobilization and site setup / Uppsetning á vinnustað'] },
    { title: 'Structural framework / Burðarvirki', phase: 'Construction', priority: 'high', estimatedHours: 200, tags: ['structural', 'framework', 'burðarvirki'], dependencies: ['Excavation and foundations / Utgröftur og grunnur'] },
    { title: 'Envelope and roofing / Hýði og þak', phase: 'Construction', priority: 'high', estimatedHours: 120, tags: ['envelope', 'roofing', 'þak'], dependencies: ['Structural framework / Burðarvirki'] },
    { title: 'MEP rough-in / HFLO grunnvirkjun', phase: 'Construction', priority: 'high', estimatedHours: 160, tags: ['MEP', 'rough-in', 'HFLO'], dependencies: ['Structural framework / Burðarvirki'] },
    { title: 'Interior partitions and finishes / Innri skilveggir og klæðning', phase: 'Construction', priority: 'high', estimatedHours: 200, tags: ['interior', 'finishes', 'innri'], dependencies: ['Envelope and roofing / Hýði og þak', 'MEP rough-in / HFLO grunnvirkjun'] },
    { title: 'MEP trim and connections / HFLO lokavirkjun og tengingar', phase: 'Construction', priority: 'high', estimatedHours: 80, tags: ['MEP', 'connections', 'HFLO'], dependencies: ['MEP rough-in / HFLO grunnvirkjun'] },
    { title: 'External works and landscaping / Utandyrrverk og landslag', phase: 'Construction', priority: 'medium', estimatedHours: 80, tags: ['external', 'landscaping', 'utandyrr'], dependencies: ['Envelope and roofing / Hýði og þak'] },
    { title: 'Fire protection installation / Uppsetning brunavarna', phase: 'Construction', priority: 'high', estimatedHours: 40, tags: ['fire-safety', 'installation', ' brunavarnir'], dependencies: ['MEP rough-in / HFLO grunnvirkjun'] },
    { title: 'Elevator and lift installation / Uppsetning lyftu', phase: 'Construction', priority: 'medium', estimatedHours: 40, tags: ['elevator', 'installation', 'lyfta'], dependencies: ['Structural framework / Burðarvirki'] },
    { title: 'Quality inspections (ongoing) / Gæðaeftirlit (samfleytt)', phase: 'Construction', priority: 'high', estimatedHours: 80, tags: ['quality', 'inspection', 'gæðaeftirlit'], dependencies: ['Mobilization and site setup / Uppsetning á vinnustað'] },
    { title: 'Snag list and defect resolution / Lykilatriðalisti og úrræði', phase: 'Construction', priority: 'high', estimatedHours: 40, tags: ['snag', 'defects', 'gallar'], dependencies: ['Interior partitions and finishes / Innri skilveggir og klæðning'] },

    // ── Commissioning Phase / Prófun ────────────────────────────
    { title: 'Systems commissioning / Gangsetning kerfa', phase: 'Commissioning', priority: 'high', estimatedHours: 40, tags: ['commissioning', 'systems', 'gangsetning'], dependencies: ['MEP trim and connections / HFLO lokavirkjun og tengingar', 'Fire protection installation / Uppsetning brunavarna'] },
    { title: 'Fire safety testing / Prófun brunavarna', phase: 'Commissioning', priority: 'high', estimatedHours: 24, tags: ['fire-safety', 'testing', ' brunavarnaprof'], dependencies: ['Fire protection installation / Uppsetning brunavarna'] },
    { title: 'Building performance testing / Frammistaðuprófun húss', phase: 'Commissioning', priority: 'medium', estimatedHours: 24, tags: ['testing', 'performance', 'prófun'], dependencies: ['Systems commissioning / Gangsetning kerfa'] },
    { title: 'Occupancy permit inspection / Skoðun fyrir notkunaleyfi', phase: 'Commissioning', priority: 'high', estimatedHours: 8, tags: ['permit', 'inspection', 'notkunaleyfi'], dependencies: ['Fire safety testing / Prófun brunavarna', 'Systems commissioning / Gangsetning kerfa'] },
    { title: 'Client walkthrough and review / Yfirferð viðskiptavinar', phase: 'Commissioning', priority: 'high', estimatedHours: 16, tags: ['review', 'client', 'viðskiptavinur'], dependencies: ['Systems commissioning / Gangsetning kerfa'] },
    { title: 'Defect rectification / Úrræði galla', phase: 'Commissioning', priority: 'medium', estimatedHours: 40, tags: ['defects', 'rectification', 'gallarétt'], dependencies: ['Client walkthrough and review / Yfirferð viðskiptavinar'] },

    // ── Handover Phase / Yfirfærsla ─────────────────────────────
    { title: 'Compile as-built documentation / Samanstæð skjöl eftir byggingu', phase: 'Handover', priority: 'high', estimatedHours: 40, tags: ['documentation', 'as-built', 'skjöl'], dependencies: ['Defect rectification / Úrræði galla'] },
    { title: 'Prepare O&M manuals / Undirbúa rekstrar- og viðhaldshandbækur', phase: 'Handover', priority: 'high', estimatedHours: 24, tags: ['manuals', 'O&M', 'handbækur'], dependencies: ['Systems commissioning / Gangsetning kerfa'] },
    { title: 'Final account and contract closeout / Lokareikningur og samningslok', phase: 'Handover', priority: 'high', estimatedHours: 24, tags: ['finance', 'closeout', 'lokareikningur'], dependencies: ['Defect rectification / Úrræði galla'] },
    { title: 'Formal handover to client / Formleg yfirfærsla til viðskiptavinar', phase: 'Handover', priority: 'high', estimatedHours: 8, tags: ['handover', 'client', 'afhending'], dependencies: ['Compile as-built documentation / Samanstæð skjöl eftir byggingu', 'Prepare O&M manuals / Undirbúa rekstrar- og viðhaldshandbækur'] },
    { title: 'Warranty period monitoring / Ábyrgðartímaeftirlit', phase: 'Handover', priority: 'medium', estimatedHours: 8, tags: ['warranty', 'monitoring', 'ábyrgð'], dependencies: ['Formal handover to client / Formleg yfirfærsla til viðskiptavinar'] },
    { title: 'Project lessons learned review / Yfirferð á reynslu úr verkefni', phase: 'Handover', priority: 'low', estimatedHours: 8, tags: ['review', 'lessons', 'reynsla'], dependencies: ['Formal handover to client / Formleg yfirfærsla til viðskiptavinar'] },
  ],
  standardMilestones: [
    { title: 'Design Review Complete / Hönnunaryfirferð lokið', phase: 'Design', description: 'All design documents reviewed and approved / Öll hönnunarskjöl yfirfarin og samþykkt', defaultOffsetWeeks: 10 },
    { title: 'Building Permit Obtained / Byggingarleyfi fékkst', phase: 'Design', description: 'Building permit issued by municipality / Byggingarleyfi gefið út af sveitarfélagi', defaultOffsetWeeks: 12 },
    { title: 'Tender Documents Issued / Útboðsgögn gefin út', phase: 'Procurement', description: 'Tender documents sent to bidders / Útboðsgögn send til bjóðenda', defaultOffsetWeeks: 14 },
    { title: 'Contract Executed / Samningur undirritaður', phase: 'Procurement', description: 'Construction contract signed / Framkvæmdasamningur undirritaður', defaultOffsetWeeks: 18 },
    { title: 'Construction Start / Framkvæmd hefst', phase: 'Construction', description: 'On-site construction begins / Framkvæmd á vinnustað hefst', defaultOffsetWeeks: 20 },
    { title: 'Structural Completion / Burðarvirki lokið', phase: 'Construction', description: 'Structural framework complete / Burðarvirki fullgert', defaultOffsetWeeks: 32 },
    { title: 'Weathertight / Veðurtétt', phase: 'Construction', description: 'Building envelope sealed / Húsið veðurtétt', defaultOffsetWeeks: 36 },
    { title: 'Substantial Completion / Verulega fullgert', phase: 'Commissioning', description: 'Building substantially complete / Húsið verulega fullgert', defaultOffsetWeeks: 44 },
    { title: 'Occupancy Permit / Notkunaleyfi', phase: 'Commissioning', description: 'Building cleared for occupancy / Húsið fá leyfi til notkunar', defaultOffsetWeeks: 46 },
    { title: 'Final Handover / Lokaaflhending', phase: 'Handover', description: 'Project formally handed over to client / Verkefni formlega afhent viðskiptavin', defaultOffsetWeeks: 50 },
  ],
  riskCategories: [
    'Weather delays / Veðurfarsseinkanir',
    'Permit delays / Seinkanir á leyfum',
    'Supply chain disruptions / Truflanir í birgðakeðju',
    'Design changes / Hönnunarbreytingar',
    'Scope creep / Umfangsvöxtur',
    'Labor shortages / Vinnuaflsskortur',
    'Cost overruns / Kostnaðaryfirfærsla',
    'Safety incidents / Öryggistilvik',
    'Environmental compliance / Umhverfisreglur',
    'Subcontractor performance / Frágangur verktaka',
  ],
};

/**
 * Software Waterfall Template (STUB — phase names only)
 */
export const SOFTWARE_WATERFALL_TEMPLATE: ProjectTemplate = {
  id: 'software-waterfall',
  name: 'Software Waterfall',
  description: 'Traditional waterfall software development with sequential phases.',
  projectType: 'software-waterfall',
  phases: [
    { name: 'Requirements', order: 0, description: 'Gather and document requirements', typicalDurationWeeks: 4, deliverableTypes: ['requirements_doc', 'user_stories'], defaultTasks: [] },
    { name: 'Design', order: 1, description: 'System and software design', typicalDurationWeeks: 4, deliverableTypes: ['design_doc', 'architecture'], defaultTasks: [] },
    { name: 'Implementation', order: 2, description: 'Coding and unit testing', typicalDurationWeeks: 8, deliverableTypes: ['source_code', 'unit_tests'], defaultTasks: [] },
    { name: 'Testing', order: 3, description: 'Integration and system testing', typicalDurationWeeks: 4, deliverableTypes: ['test_reports', 'bug_reports'], defaultTasks: [] },
    { name: 'Deployment', order: 4, description: 'Release and deployment', typicalDurationWeeks: 2, deliverableTypes: ['release_notes', 'deployment_doc'], defaultTasks: [] },
  ],
  defaultTasks: [],
  standardMilestones: [
    { title: 'Requirements Sign-off', phase: 'Requirements', description: 'Requirements approved by stakeholders', defaultOffsetWeeks: 4 },
    { title: 'Design Review Complete', phase: 'Design', description: 'System design approved', defaultOffsetWeeks: 8 },
    { title: 'Code Complete', phase: 'Implementation', description: 'All features implemented', defaultOffsetWeeks: 16 },
    { title: 'Test Complete', phase: 'Testing', description: 'All tests passing', defaultOffsetWeeks: 20 },
    { title: 'Go Live', phase: 'Deployment', description: 'Software deployed to production', defaultOffsetWeeks: 22 },
  ],
  riskCategories: ['Scope creep', 'Technical debt', 'Resource turnover', 'Integration failures'],
};

/**
 * Software Agile Template (STUB — phase names only)
 */
export const SOFTWARE_AGILE_TEMPLATE: ProjectTemplate = {
  id: 'software-agile',
  name: 'Software Agile',
  description: 'Agile software development with sprint-based iterations.',
  projectType: 'software-agile',
  phases: [
    { name: 'Backlog', order: 0, description: 'Product backlog grooming and prioritization', typicalDurationWeeks: 2, deliverableTypes: ['backlog', 'user_stories'], defaultTasks: [] },
    { name: 'Sprint', order: 1, description: 'Development sprint (repeat)', typicalDurationWeeks: 2, deliverableTypes: ['increment', 'demo'], defaultTasks: [] },
    { name: 'Release', order: 2, description: 'Release preparation and deployment', typicalDurationWeeks: 1, deliverableTypes: ['release', 'changelog'], defaultTasks: [] },
    { name: 'Retrospective', order: 3, description: 'Team reflection and process improvement', typicalDurationWeeks: 0, deliverableTypes: ['retro_notes', 'action_items'], defaultTasks: [] },
  ],
  defaultTasks: [],
  standardMilestones: [
    { title: 'Sprint Planning', phase: 'Backlog', description: 'Sprint backlog defined', defaultOffsetWeeks: 0 },
    { title: 'Sprint Review', phase: 'Sprint', description: 'Demo to stakeholders', defaultOffsetWeeks: 2 },
    { title: 'Release', phase: 'Release', description: 'Increment released', defaultOffsetWeeks: 8 },
  ],
  riskCategories: ['Sprint scope creep', 'Technical debt', 'Team velocity', 'Dependencies'],
};

/**
 * Research Project Template (STUB — phase names only)
 */
export const RESEARCH_TEMPLATE: ProjectTemplate = {
  id: 'research',
  name: 'Research Project',
  description: 'Academic or industrial research project structure.',
  projectType: 'research',
  phases: [
    { name: 'Literature Review', order: 0, description: 'Review existing research and literature', typicalDurationWeeks: 6, deliverableTypes: ['literature_review', 'bibliography'], defaultTasks: [] },
    { name: 'Methodology', order: 1, description: 'Define research methodology', typicalDurationWeeks: 4, deliverableTypes: ['methodology_doc', 'protocol'], defaultTasks: [] },
    { name: 'Data Collection', order: 2, description: 'Collect and process data', typicalDurationWeeks: 8, deliverableTypes: ['dataset', 'raw_data'], defaultTasks: [] },
    { name: 'Analysis', order: 3, description: 'Analyze data and draw conclusions', typicalDurationWeeks: 6, deliverableTypes: ['analysis_report', 'findings'], defaultTasks: [] },
    { name: 'Publication', order: 4, description: 'Write and publish results', typicalDurationWeeks: 4, deliverableTypes: ['paper', 'presentation'], defaultTasks: [] },
  ],
  defaultTasks: [],
  standardMilestones: [
    { title: 'Literature Review Complete', phase: 'Literature Review', description: 'All relevant literature reviewed', defaultOffsetWeeks: 6 },
    { title: 'Methodology Approved', phase: 'Methodology', description: 'Research methodology approved', defaultOffsetWeeks: 10 },
    { title: 'Data Collection Complete', phase: 'Data Collection', description: 'All data collected', defaultOffsetWeeks: 18 },
    { title: 'Analysis Complete', phase: 'Analysis', description: 'Data analysis complete', defaultOffsetWeeks: 24 },
    { title: 'Paper Submitted', phase: 'Publication', description: 'Research paper submitted for review', defaultOffsetWeeks: 28 },
  ],
  riskCategories: ['Data quality', 'Ethics approval', 'Funding', 'Timeline slippage'],
};

/**
 * General Project Template (STUB — phase names only)
 */
export const GENERAL_TEMPLATE: ProjectTemplate = {
  id: 'general',
  name: 'General Project',
  description: 'Generic project structure with standard phases.',
  projectType: 'general',
  phases: [
    { name: 'Planning', order: 0, description: 'Project planning and initiation', typicalDurationWeeks: 4, deliverableTypes: ['project_plan', 'charter'], defaultTasks: [] },
    { name: 'Execution', order: 1, description: 'Main project execution', typicalDurationWeeks: 12, deliverableTypes: ['deliverables', 'progress_reports'], defaultTasks: [] },
    { name: 'Review', order: 2, description: 'Review and quality assurance', typicalDurationWeeks: 3, deliverableTypes: ['review_report', 'feedback'], defaultTasks: [] },
    { name: 'Closure', order: 3, description: 'Project closure and handover', typicalDurationWeeks: 2, deliverableTypes: ['final_report', 'lessons_learned'], defaultTasks: [] },
  ],
  defaultTasks: [],
  standardMilestones: [
    { title: 'Project Kickoff', phase: 'Planning', description: 'Project officially started', defaultOffsetWeeks: 0 },
    { title: 'Execution Start', phase: 'Execution', description: 'Main work begins', defaultOffsetWeeks: 4 },
    { title: 'Review Complete', phase: 'Review', description: 'All deliverables reviewed', defaultOffsetWeeks: 16 },
    { title: 'Project Closed', phase: 'Closure', description: 'Project formally closed', defaultOffsetWeeks: 18 },
  ],
  riskCategories: ['Scope creep', 'Resource constraints', 'Timeline delays', 'Budget overruns'],
};

// ── Template Registry ───────────────────────────────────────────────────────

const BUILTIN_TEMPLATES: ProjectTemplate[] = [
  CONSTRUCTION_TEMPLATE,
  SOFTWARE_WATERFALL_TEMPLATE,
  SOFTWARE_AGILE_TEMPLATE,
  RESEARCH_TEMPLATE,
  GENERAL_TEMPLATE,
];

/**
 * Get all built-in templates.
 */
export function getBuiltinTemplates(): ProjectTemplate[] {
  return [...BUILTIN_TEMPLATES];
}

/**
 * Get a built-in template by ID.
 */
export function getBuiltinTemplate(id: string): ProjectTemplate | undefined {
  return BUILTIN_TEMPLATES.find((t) => t.id === id);
}

/**
 * Get a template by project type.
 */
export function getTemplateForProjectType(projectType: string): ProjectTemplate | undefined {
  return BUILTIN_TEMPLATES.find((t) => t.projectType === projectType);
}

/**
 * Get just the phase names and orders from a template (for WBS guidance).
 */
export function getTemplatePhases(templateId: string): Array<{ name: string; order: number }> {
  const template = getBuiltinTemplate(templateId);
  if (!template) return [];
  return template.phases.map((p) => ({ name: p.name, order: p.order }));
}

/**
 * Save a template to SQLite for persistence.
 */
export async function saveTemplateToDb(template: ProjectTemplate): Promise<void> {
  try {
    await tauriAdapter.invoke('scaffold:saveTemplate', {
      templateData: {
        id: template.id,
        name: template.name,
        description: template.description,
        project_type: template.projectType,
        template_json: JSON.stringify(template),
        is_builtin: 0,
      },
    });
  } catch (err) {
    appLog('[ProjectTemplateEngine]', 'DB save failed for template', { id: template.id, error: String(err) });
  }
}

/**
 * Load all templates from SQLite (built-in + user-created).
 */
export async function loadTemplatesFromDb(): Promise<ProjectTemplate[]> {
  try {
    const rows = await tauriAdapter.invoke<Array<{
      id: string;
      name: string;
      description: string;
      project_type: string;
      template_json: string;
      is_builtin: number;
    }>>('scaffold:listTemplates', {});

    if (!rows || !Array.isArray(rows)) return BUILTIN_TEMPLATES;

    const templates: ProjectTemplate[] = [];

    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.template_json) as ProjectTemplate;
        templates.push(parsed);
      } catch {
        // Skip corrupted template
      }
    }

    // If DB is empty, seed with built-in templates
    if (templates.length === 0) {
      for (const t of BUILTIN_TEMPLATES) {
        await saveTemplateToDb(t);
      }
      return [...BUILTIN_TEMPLATES];
    }

    return templates;
  } catch (err) {
    appLog('[ProjectTemplateEngine]', 'DB load failed, using built-in', { error: String(err) });
    return [...BUILTIN_TEMPLATES];
  }
}

/**
 * Create a template from an existing project's scaffold-extracted tasks.
 *
 * Reads all tasks with `phase:X` tags, groups them by phase, and builds
 * a ProjectTemplate that can be reused for future projects of the same type.
 */
export async function createTemplateFromProject(
  projectId: string,
  projectName: string,
  projectType: ProjectType
): Promise<ProjectTemplate | null> {
  try {
    const { tauriAdapter: adapter } = await import('./tauriAdapter');
    const tasks = await adapter.invoke<any[]>('task:list', { projectId }).catch(() => []);

    if (!tasks || tasks.length === 0) {
      appLog('[ProjectTemplateEngine]', 'No tasks found for template creation', { projectId });
      return null;
    }

    // Group tasks by phase tag
    const phaseMap = new Map<string, any[]>();
    const unphasedTasks: any[] = [];

    for (const task of tasks) {
      const phaseTag = (task.tags || []).find((t: string) => t.startsWith('phase:'));
      const phaseName = phaseTag ? phaseTag.replace('phase:', '') : null;
      if (phaseName) {
        if (!phaseMap.has(phaseName)) phaseMap.set(phaseName, []);
        phaseMap.get(phaseName)!.push(task);
      } else {
        unphasedTasks.push(task);
      }
    }

    // Build template phases from grouped tasks
    const phases: Array<{
      name: string;
      order: number;
      description: string;
      typicalDurationWeeks: number;
      deliverableTypes: string[];
      defaultTasks: TemplateTask[];
    }> = [];

    let order = 0;
    for (const [phaseName, phaseTasks] of phaseMap) {
      const templateTasks: TemplateTask[] = phaseTasks.map((t: any) => ({
        title: t.title,
        phase: phaseName,
        priority: t.priority || 'medium',
        estimatedHours: t.estimated_hours || t.estimatedHours || 0,
        tags: (t.tags || []).filter((tag: string) => !tag.startsWith('phase:') && tag !== 'scaffold-summary'),
        dependencies: [],
      }));

      phases.push({
        name: phaseName,
        order: order++,
        description: `${phaseName} phase (extracted from ${projectName})`,
        typicalDurationWeeks: 4,
        deliverableTypes: [],
        defaultTasks: templateTasks,
      });
    }

    // Add unphased tasks as an "Other" phase
    if (unphasedTasks.length > 0) {
      const otherTasks: TemplateTask[] = unphasedTasks.map((t: any) => ({
        title: t.title,
        phase: 'Other',
        priority: t.priority || 'medium',
        estimatedHours: t.estimated_hours || t.estimatedHours || 0,
        tags: (t.tags || []).filter((tag: string) => !tag.startsWith('phase:') && tag !== 'scaffold-summary'),
        dependencies: [],
      }));

      phases.push({
        name: 'Other',
        order,
        description: `Uncategorized tasks from ${projectName}`,
        typicalDurationWeeks: 2,
        deliverableTypes: [],
        defaultTasks: otherTasks,
      });
    }

    const template: ProjectTemplate = {
      id: `custom_${projectType}_${Date.now()}`,
      name: `${projectName} Template`,
      description: `Custom template derived from project "${projectName}" with ${tasks.length} tasks across ${phases.length} phases.`,
      projectType,
      phases,
      defaultTasks: phases.flatMap((p) => p.defaultTasks),
      standardMilestones: [],
      riskCategories: [],
    };

    // Save to DB
    await saveTemplateToDb(template);

    appLog('[ProjectTemplateEngine]', `Created template from project ${projectName}`, {
      templateId: template.id,
      taskCount: tasks.length,
      phaseCount: phases.length,
    });

    return template;
  } catch (err) {
    appLog('[ProjectTemplateEngine]', 'Failed to create template from project', { projectId, error: String(err) });
    return null;
  }
}
