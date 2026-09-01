/**
 * Template picker for the Notebook Guide tab.
 *
 * This is a pure renderer — every prompt, including the shared grounding and
 * language frame, lives in lib/notebookTemplates.ts. Templates used to carry
 * their prompt inline here, which is how two of them ended up instructing the
 * model to invent a drawings register and a project timeline.
 */

import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../ui/card';
import { Button } from '../ui/button';
import {
  Briefcase,
  ClipboardCheck,
  Clock,
  FileCheck,
  FileSpreadsheet,
  FileText,
  GitCompare,
  GitPullRequest,
  HardHat,
  MessageCircleQuestion,
  Milestone,
  Network,
  PackageCheck,
  Scale,
  Send,
  ShieldAlert,
  Users,
  type LucideIcon,
} from 'lucide-react';
import {
  NOTEBOOK_TEMPLATES,
  withTemplateFrame,
  type NotebookTemplate,
} from '../../lib/notebookTemplates';

const ICONS: Record<string, LucideIcon> = {
  Briefcase,
  ClipboardCheck,
  Clock,
  FileCheck,
  FileSpreadsheet,
  FileText,
  GitCompare,
  GitPullRequest,
  HardHat,
  MessageCircleQuestion,
  Milestone,
  Network,
  PackageCheck,
  Scale,
  Send,
  ShieldAlert,
  Users,
};

const GROUPS: Array<{ id: NotebookTemplate['group']; labelKey: string; blurbKey: string }> = [
  {
    id: 'register',
    labelKey: 'notebook:templatesRegistersLabel',
    blurbKey: 'notebook:templatesRegistersBlurb',
  },
  { id: 'project', labelKey: 'notebook:templatesProjectLabel', blurbKey: 'notebook:templatesProjectBlurb' },
  { id: 'analysis', labelKey: 'notebook:templatesAnalysisLabel', blurbKey: 'notebook:templatesAnalysisBlurb' },
];

// UI labels for each template's Card — the AI-facing prompt body stays in notebookTemplates.ts.
const TEMPLATE_LABEL_KEY: Record<string, { name: string; description: string }> = {
  'rfi-log': { name: 'notebook:templateRfiLogName', description: 'notebook:templateRfiLogDescription' },
  'change-order-register': { name: 'notebook:templateChangeOrderName', description: 'notebook:templateChangeOrderDescription' },
  'transmittal-register': { name: 'notebook:templateTransmittalName', description: 'notebook:templateTransmittalDescription' },
  'submittal-log': { name: 'notebook:templateSubmittalName', description: 'notebook:templateSubmittalDescription' },
  'bid-comparison': { name: 'notebook:templateBidComparisonName', description: 'notebook:templateBidComparisonDescription' },
  'interface-matrix': { name: 'notebook:templateInterfaceMatrixName', description: 'notebook:templateInterfaceMatrixDescription' },
  'site-inspection': { name: 'notebook:templateSiteInspectionName', description: 'notebook:templateSiteInspectionDescription' },
  'handover-index': { name: 'notebook:templateHandoverIndexName', description: 'notebook:templateHandoverIndexDescription' },
  'drawings-register': { name: 'notebook:templateDrawingsRegisterName', description: 'notebook:templateDrawingsRegisterDescription' },
  'project-charter': { name: 'notebook:templateProjectCharterName', description: 'notebook:templateProjectCharterDescription' },
  'status-report': { name: 'notebook:templateStatusReportName', description: 'notebook:templateStatusReportDescription' },
  'meeting-minutes': { name: 'notebook:templateMeetingMinutesName', description: 'notebook:templateMeetingMinutesDescription' },
  'timeline-milestones': { name: 'notebook:templateTimelineMilestonesName', description: 'notebook:templateTimelineMilestonesDescription' },
  'risk-assessment': { name: 'notebook:templateRiskAssessmentName', description: 'notebook:templateRiskAssessmentDescription' },
  'stakeholder-analysis': { name: 'notebook:templateStakeholderAnalysisName', description: 'notebook:templateStakeholderAnalysisDescription' },
  comparison: { name: 'notebook:templateComparisonName', description: 'notebook:templateComparisonDescription' },
  'executive-summary': { name: 'notebook:templateExecutiveSummaryName', description: 'notebook:templateExecutiveSummaryDescription' },
};

interface BusinessTemplatesProps {
  onSelectTemplate: (prompt: string) => void;
}

export function BusinessTemplates({ onSelectTemplate }: BusinessTemplatesProps) {
  const { t } = useTranslation(['notebook']);
  return (
    <div className="space-y-6">
      {GROUPS.map((group) => {
        const templates = NOTEBOOK_TEMPLATES.filter((tpl) => tpl.group === group.id);
        if (templates.length === 0) return null;

        return (
          <section key={group.id}>
            <div className="mb-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                {t(group.labelKey)}
              </h4>
              <p className="text-[11px] text-muted-foreground/80 mt-0.5">{t(group.blurbKey)}</p>
            </div>

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {templates.map((template) => {
                const Icon = ICONS[template.icon] ?? FileText;
                const labels = TEMPLATE_LABEL_KEY[template.id];
                return (
                  <Card
                    key={template.id}
                    className="hover:shadow-md transition-all group border-border/50"
                  >
                    <CardHeader className="p-4">
                      <div className="flex items-center gap-3 mb-2">
                        <div className="p-2 bg-primary/10 rounded-lg group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
                          <Icon className="h-5 w-5" />
                        </div>
                        <CardTitle className="text-sm font-bold">{labels ? t(labels.name) : template.name}</CardTitle>
                      </div>
                      <CardDescription className="text-xs min-h-[40px]">
                        {labels ? t(labels.description) : template.description}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="p-4 pt-0">
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-full text-xs gap-2"
                        onClick={() =>
                          onSelectTemplate(withTemplateFrame(template.body, template.name))
                        }
                      >
                        <FileText className="h-3.5 w-3.5" />
                        {t('notebook:templatesUseTemplate')}
                      </Button>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
