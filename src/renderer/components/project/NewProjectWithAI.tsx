/**
 * NewProjectWithAI — Unified AI project setup entry point.
 *
 * Two modes:
 *   A) From Documents — creates the project and its notebook up front, then opens
 *      the notebook ready for uploads. It used to navigate to /notebook with no
 *      project and no context, which was a dead end: the Scaffold button only
 *      renders once a notebook has a linked project.
 *   B) From Description — collects project info, asks Atlas to generate
 *      the full structure, then opens ScaffoldReviewModal for review + apply.
 *
 * This keeps the Scaffold system as the single review/apply pipeline.
 * Mode B simply provides a new way to feed it with AI-generated items
 * rather than document-extracted items.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { DatePicker } from '../ui/date-picker';
import { ScaffoldReviewModal } from './ScaffoldReviewModal';
import { useToast } from '../ui/toast';
import { Sparkles, FileText, ArrowRight, Loader2, Plus, X } from 'lucide-react';
import { generateProjectStructure } from '../../lib/kickoffWizardService';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { emitDataChanged } from '../../lib/toolExecutor';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useNotebookResultStore } from '../../store/useNotebookResultStore';
import type { ScaffoldSession } from '../../lib/scaffoldSessionService';
import type { ProjectType } from '@/shared/types';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onProjectCreated?: () => void;
}

type Step = 'mode' | 'documents' | 'form' | 'generating' | 'review';

const PROJECT_TYPES: { value: ProjectType; labelKey: string }[] = [
  { value: 'construction', labelKey: 'project:projectTypeConstruction' },
  { value: 'design',       labelKey: 'project:projectTypeDesign' },
  { value: 'software',     labelKey: 'project:projectTypeSoftware' },
  { value: 'research',     labelKey: 'project:projectTypeResearch' },
  { value: 'general',      labelKey: 'project:projectTypeGeneral' },
];

const PROJECT_COLORS = [
  '#6366f1', '#8b5cf6', '#ec4899', '#f97316',
  '#eab308', '#22c55e', '#14b8a6', '#3b82f6',
];

export function NewProjectWithAI({ open, onOpenChange, onProjectCreated }: Props) {
  const { t }       = useTranslation(['project', 'common']);
  const navigate    = useNavigate();
  const toast       = useToast();
  const appLang     = useSettingsStore((s) => s.language);
  const [step, setStep]               = useState<Step>('mode');
  const [name, setName]               = useState('');
  const [type, setType]               = useState<ProjectType>('construction');
  const [color, setColor]             = useState(PROJECT_COLORS[0]);
  const [description, setDescription] = useState('');
  const [deadline, setDeadline]       = useState<Date | undefined>(undefined);
  const [teamInput, setTeamInput]     = useState('');
  const [teamMembers, setTeamMembers] = useState<string[]>([]);
  const [language, setLanguage]       = useState<'en' | 'is'>(() => appLang === 'is' ? 'is' : 'en');
  const [session, setSession]         = useState<ScaffoldSession | null>(null);
  const [reviewOpen, setReviewOpen]   = useState(false);
  const [createdProjectId, setCreatedProjectId] = useState('');
  const [createdProjectName, setCreatedProjectName] = useState('');
  const [preparingNotebook, setPreparingNotebook] = useState(false);

  const reset = () => {
    setStep('mode');
    setName('');
    setType('construction');
    setColor(PROJECT_COLORS[0]);
    setDescription('');
    setDeadline(undefined);
    setTeamInput('');
    setTeamMembers([]);
    setSession(null);
  };

  const handleClose = () => {
    reset();
    onOpenChange(false);
  };

  /**
   * Document-led setup: create the project and its notebook, link them, and open
   * the notebook ready for uploads.
   *
   * The project has to exist before the documents arrive because the scaffold
   * pipeline is project-first (createAndExtractSession takes a projectId). Doing
   * it here means the Scaffold offer is already armed when ingest finishes,
   * instead of the user landing on an unlinked notebook with no way forward.
   */
  const handleStartFromDocuments = async () => {
    const projectName = name.trim();
    if (!projectName) { toast.error(t('project:nameRequiredError')); return; }

    setPreparingNotebook(true);
    try {
      const project = await tauriAdapter.invoke<any>('project:create', {
        name: projectName,
        description: description.trim(),
        type,
        status: 'planning',
        color,
      });
      if (!project?.id) throw new Error('Project could not be created');
      emitDataChanged({ type: 'project', action: 'create', id: project.id });

      const notebook = await tauriAdapter.invoke<any>('knowledgebase:create', {
        name: `${projectName} — skjol`,
        description: `Documents for ${projectName}`,
      });
      if (notebook?.id) {
        await tauriAdapter.invoke('project:linkKnowledgeBase', {
          projectId: project.id,
          knowledgeBaseId: notebook.id,
        });
        // The Notebook page restores this on mount, so it opens on the new
        // notebook rather than whichever one was last used.
        useNotebookResultStore.getState().setSelectedKbId(notebook.id);
      }

      toast.success(
        t('project:projectReadyToast'),
        t('project:uploadContractDetail', { name: projectName })
      );
      onProjectCreated?.();
      handleClose();
      navigate('/notebook');
    } catch (err: any) {
      console.error('[NewProjectWithAI] document setup failed:', err);
      toast.error(t('project:couldNotSetUpProjectToast'), err?.message || String(err));
    } finally {
      setPreparingNotebook(false);
    }
  };

  const addTeamMember = () => {
    const member = teamInput.trim();
    if (member && !teamMembers.includes(member)) {
      setTeamMembers((prev) => [...prev, member]);
    }
    setTeamInput('');
  };

  const handleGenerate = async () => {
    if (!name.trim()) { toast.error(t('project:nameRequiredError')); return; }
    if (!description.trim()) { toast.error(t('project:projectDescRequiredToast')); return; }

    setStep('generating');

    let createdId = '';
    try {
      // 1. Create the project first so we have a real projectId for the session
      const created = await tauriAdapter.invoke<any>('project:create', {
        name: name.trim(),
        type,
        color,
        description: description.trim(),
        status: 'planning',
        metadata: {},
      });

      if (!created?.id) throw new Error('Project creation failed');

      createdId = created.id;
      setCreatedProjectId(created.id);
      setCreatedProjectName(created.name || name.trim());

      emitDataChanged({ type: 'project', action: 'create', id: created.id });

      // 2. Ask Atlas to generate the project structure
      const generatedSession = await generateProjectStructure({
        projectId:   created.id,
        projectName: created.name || name.trim(),
        projectType: type,
        description: description.trim(),
        deadline:    deadline?.toISOString().slice(0, 10),
        teamMembers: teamMembers.length > 0 ? teamMembers : undefined,
        language,
      }, {
        projectId: created.id,
        projectName: created.name || name.trim(),
        surface: 'interactive',
      });

      setSession(generatedSession);
      onOpenChange(false); // close this dialog
      setReviewOpen(true); // open the review modal
    } catch (err) {
      // If project was created but generation failed, delete the orphan
      if (createdId) {
        tauriAdapter.invoke('project:delete', { id: createdId }).catch((e) =>
          console.warn('[NewProjectWithAI] Failed to delete orphaned project:', e)
        );
        setCreatedProjectId('');
      }
      toast.error(t('project:generationFailedToast'), String(err));
      setStep('form');
    }
  };

  return (
    <>
      {/* Main wizard dialog */}
      <Dialog open={open} onOpenChange={handleClose}>
        <DialogContent className="sm:max-w-[520px]">
          {/* ── Step: Mode selection ── */}
          {step === 'mode' && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Sparkles className="h-5 w-5 text-primary" />
                  {t('project:newProjectWithAiTitle')}
                </DialogTitle>
                <DialogDescription>
                  {t('project:howToSetUpQuestion')}
                </DialogDescription>
              </DialogHeader>

              <div className="grid gap-3 py-4">
                <button
                  onClick={() => setStep('form')}
                  className="flex items-start gap-4 p-4 rounded-xl border-2 border-primary/30 bg-primary/5 hover:bg-primary/10 hover:border-primary/50 transition-colors text-left"
                >
                  <div className="p-2 rounded-lg bg-primary/20 shrink-0">
                    <Sparkles className="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <p className="font-semibold text-sm">{t('project:startFromDescriptionTitle')}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {t('project:startFromDescriptionDesc')}
                    </p>
                  </div>
                  <ArrowRight className="h-5 w-5 text-muted-foreground/40 shrink-0 mt-1" />
                </button>

                <button
                  onClick={() => setStep('documents')}
                  className="flex items-start gap-4 p-4 rounded-xl border border-border hover:bg-muted/40 transition-colors text-left"
                >
                  <div className="p-2 rounded-lg bg-muted shrink-0">
                    <FileText className="h-5 w-5 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="font-semibold text-sm">{t('project:setUpFromDocumentsTitle')}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {t('project:setUpFromDocumentsDesc')}
                    </p>
                  </div>
                  <ArrowRight className="h-5 w-5 text-muted-foreground/40 shrink-0 mt-1" />
                </button>
              </div>

              <DialogFooter>
                <Button variant="ghost" onClick={handleClose}>{t('common:cancel')}</Button>
              </DialogFooter>
            </>
          )}

          {/* ── Step: Document-led setup ── */}
          {step === 'documents' && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <FileText className="h-5 w-5 text-primary" />
                  {t('project:setUpFromDocumentsDialogTitle')}
                </DialogTitle>
                <DialogDescription>
                  {t('project:setUpFromDocumentsDialogDesc')}
                </DialogDescription>
              </DialogHeader>

              <div className="grid gap-4 py-3">
                <div className="grid gap-1.5">
                  <Label>{t('project:projectNameRequired')}</Label>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && name.trim() && !preparingNotebook) {
                        handleStartFromDocuments();
                      }
                    }}
                    placeholder={t('project:documentsNamePlaceholder')}
                    autoFocus
                  />
                </div>

                <div className="grid gap-1.5">
                  <Label>{t('project:projectType')}</Label>
                  <Select value={type} onValueChange={(v) => setType(v as ProjectType)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PROJECT_TYPES.map((pt) => (
                        <SelectItem key={pt.value} value={pt.value}>
                          {t(pt.labelKey)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid gap-1.5">
                  <Label>{t('project:descriptionOptionalLabel')}</Label>
                  <Textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={t('project:documentsDescPlaceholder')}
                    rows={2}
                  />
                </div>

                <ol className="text-xs text-muted-foreground space-y-1 rounded-lg bg-muted/40 p-3">
                  <li>1. {t('project:docsStep1')}</li>
                  <li>2. {t('project:docsStep2')}</li>
                  <li>3. {t('project:docsStep3')}</li>
                  <li>4. {t('project:docsStep4')}</li>
                </ol>
              </div>

              <DialogFooter>
                <Button variant="ghost" onClick={() => setStep('mode')} disabled={preparingNotebook}>
                  {t('common:back')}
                </Button>
                <Button onClick={handleStartFromDocuments} disabled={!name.trim() || preparingNotebook}>
                  {preparingNotebook ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      {t('project:settingUpEllipsis')}
                    </>
                  ) : (
                    <>
                      {t('project:createAndOpenNotebookButton')}
                      <ArrowRight className="h-4 w-4 ml-2" />
                    </>
                  )}
                </Button>
              </DialogFooter>
            </>
          )}

          {/* ── Step: Project description form ── */}
          {step === 'form' && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Sparkles className="h-5 w-5 text-primary" />
                  {t('project:describeYourProjectTitle')}
                </DialogTitle>
                <DialogDescription>
                  {t('project:describeYourProjectDesc')}
                </DialogDescription>
              </DialogHeader>

              <div className="grid gap-4 py-3">
                {/* Name + type */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1.5">
                    <Label>{t('project:projectNameRequired')}</Label>
                    <Input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Harpa MEP Phase 2"
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>{t('common:type')}</Label>
                    <Select value={type} onValueChange={(v) => setType(v as ProjectType)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {PROJECT_TYPES.map((pt) => (
                          <SelectItem key={pt.value} value={pt.value}>{t(pt.labelKey)}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Description */}
                <div className="grid gap-1.5">
                  <Label>{t('project:projectDescriptionRequiredLabel')}</Label>
                  <Textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={t('project:projectDescPlaceholder')}
                    rows={4}
                  />
                  <p className="text-xs text-muted-foreground">
                    {t('project:projectDescExampleHint')}
                  </p>
                </div>

                {/* Deadline + language */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1.5">
                    <Label>{t('project:deadlineOptionalLabel')}</Label>
                    <DatePicker date={deadline} setDate={setDeadline} placeholder={t('project:projectEndDatePlaceholder')} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>{t('project:languageLabel')}</Label>
                    <Select value={language} onValueChange={(v) => setLanguage(v as 'en' | 'is')}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="en">🇬🇧 English</SelectItem>
                        <SelectItem value="is">🇮🇸 Íslenska</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Team members */}
                <div className="grid gap-1.5">
                  <Label>{t('project:teamMembersOptionalLabel')}</Label>
                  <div className="flex gap-2">
                    <Input
                      value={teamInput}
                      onChange={(e) => setTeamInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTeamMember(); } }}
                      placeholder={t('project:teamMemberPlaceholder')}
                      className="flex-1"
                    />
                    <Button type="button" variant="outline" size="icon" onClick={addTeamMember}>
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>
                  {teamMembers.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-1">
                      {teamMembers.map((m) => (
                        <span key={m} className="flex items-center gap-1 rounded-full bg-primary/10 text-primary px-2.5 py-0.5 text-xs font-medium">
                          {m}
                          <button onClick={() => setTeamMembers((prev) => prev.filter((x) => x !== m))}>
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Color picker */}
                <div className="grid gap-1.5">
                  <Label>{t('project:projectColorLabel')}</Label>
                  <div className="flex gap-2">
                    {PROJECT_COLORS.map((c) => (
                      <button
                        key={c}
                        onClick={() => setColor(c)}
                        className={`w-6 h-6 rounded-full border-2 transition-all ${color === c ? 'border-white scale-125' : 'border-transparent'}`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <DialogFooter className="gap-2">
                <Button variant="ghost" onClick={() => setStep('mode')}>{t('common:back')}</Button>
                <Button
                  onClick={handleGenerate}
                  disabled={!name.trim() || !description.trim()}
                  className="gap-2"
                >
                  <Sparkles className="h-4 w-4" />
                  {t('project:generateProjectStructureButton')}
                </Button>
              </DialogFooter>
            </>
          )}

          {/* ── Step: Generating ── */}
          {step === 'generating' && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Loader2 className="h-5 w-5 animate-spin text-primary" />
                  {t('project:atlasBuildingProjectTitle')}
                </DialogTitle>
                <DialogDescription>
                  {t('project:atlasBuildingProjectDesc')}
                </DialogDescription>
              </DialogHeader>
              <div className="py-8 flex flex-col items-center gap-4 text-muted-foreground">
                <div className="h-10 w-10 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
                <p className="text-sm">{t('project:analysingProjectDescriptionStep')}</p>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* ScaffoldReviewModal — reuses the existing review/apply pipeline */}
      {session && (
        <ScaffoldReviewModal
          open={reviewOpen}
          onOpenChange={(o) => {
            setReviewOpen(o);
            if (!o) {
              reset();
              onProjectCreated?.();
            }
          }}
          session={session}
          projectName={createdProjectName}
          sourceLabel={t('project:aiGeneratedSourceLabel', { n: session.synthesisResult?.synthesis.allItems.length ?? 0 })}
          onApplied={() => {
            onProjectCreated?.();
            navigate(`/projects/${createdProjectId}`);
          }}
        />
      )}
    </>
  );
}
