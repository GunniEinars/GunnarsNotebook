/**
 * Template picker for the Notebook Guide tab.
 *
 * This is a pure renderer — every prompt, including the shared grounding and
 * language frame, lives in lib/notebookTemplates.ts. Templates used to carry
 * their prompt inline here, which is how two of them ended up instructing the
 * model to invent a drawings register and a project timeline.
 */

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

const GROUPS: Array<{ id: NotebookTemplate['group']; label: string; blurb: string }> = [
  {
    id: 'register',
    label: 'Registers',
    blurb: 'The formal construction admin — grounded strictly in your sources.',
  },
  { id: 'project', label: 'Project documents', blurb: 'Charters, status, minutes, programme.' },
  { id: 'analysis', label: 'Analysis', blurb: 'Comparison, risk and summary work.' },
];

interface BusinessTemplatesProps {
  onSelectTemplate: (prompt: string) => void;
}

export function BusinessTemplates({ onSelectTemplate }: BusinessTemplatesProps) {
  return (
    <div className="space-y-6">
      {GROUPS.map((group) => {
        const templates = NOTEBOOK_TEMPLATES.filter((t) => t.group === group.id);
        if (templates.length === 0) return null;

        return (
          <section key={group.id}>
            <div className="mb-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                {group.label}
              </h4>
              <p className="text-[11px] text-muted-foreground/80 mt-0.5">{group.blurb}</p>
            </div>

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {templates.map((template) => {
                const Icon = ICONS[template.icon] ?? FileText;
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
                        onClick={() =>
                          onSelectTemplate(withTemplateFrame(template.body, template.name))
                        }
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Use Template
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
