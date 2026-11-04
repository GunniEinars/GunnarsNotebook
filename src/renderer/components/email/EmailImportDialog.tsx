import { useState, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { DatePicker } from '../ui/date-picker';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Badge } from '../ui/badge';
import { useToast } from '../ui/toast';
import {
  Mail, Loader2, Sparkles, User, Building2, Calendar,
  AlertTriangle, ImagePlus, X,
} from 'lucide-react';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { MODELS } from '../../lib/models';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
} from '../../lib/featureCloudConsent';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import { cloudNativeVisionAvailable, describeImagesForChat } from '../../lib/visionInput';
import { detectLanguage } from '../../lib/catchup/languageDetector';
import type { Project } from '@/shared/types';
import type { EmailSuggestedAction } from './types';
import { ipc } from '../../lib/ipc';
import { cloudEnabled } from '../../lib/aiRouting';
import { formatDate } from '../../lib/dateFormat';
import { normalizeEmailUrgency } from '../../lib/emailStatus';

interface EmailImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: Project[];
  lockedProjectId?: string;
  onImported: () => void;
}

interface ParsedAnalysis {
  senderName: string;
  senderEmail: string;
  senderCompany: string;
  subject: string;
  emailDate: string | null;
  summary: string;
  urgency: 'routine' | 'action_required' | 'urgent';
  suggestedActions: Array<{
    type: 'task' | 'rfi' | 'risk' | 'event';
    reason: string;
    prefilled: Record<string, any>;
  }>;
}

const URGENCY_COLORS = {
  routine: 'bg-muted text-muted-foreground border-border',
  action_required: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  urgent: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
};

const URGENCY_LABEL_KEY = {
  routine: 'registers:emailUrgencyRoutine',
  action_required: 'registers:emailUrgencyActionRequired',
  urgent: 'registers:emailUrgencyUrgent',
};

const ACTION_TYPE_LABEL_KEY = {
  task: 'registers:emailActionCreateTask',
  rfi: 'registers:emailActionRaiseRfi',
  risk: 'registers:emailActionFlagRisk',
  event: 'registers:emailActionAddToCalendar',
};

function buildPrompt(
  rawText: string,
  projectName?: string,
  detectedLang?: string,
  imageDescriptions?: string,
  hasNativeImages?: boolean,
): string {
  const ctx = projectName ? `Project context: ${projectName}` : 'No project selected.';
  const today = new Date().toISOString().slice(0, 10); // e.g. "2026-06-05"
  const langRule =
    detectedLang && detectedLang !== 'en'
      ? `\nLANGUAGE RULE (ABSOLUTE): The email is written in language code "${detectedLang}". All text values in the JSON (senderName, subject, summary, suggestedActions prefilled fields, etc.) MUST be written in that same language. Do NOT translate to English.`
      : '';

  // Reserve less space for email text when screenshots are taking some tokens.
  const textLimit = imageDescriptions || hasNativeImages ? 10000 : 15000;

  const emailTextBlock = rawText.trim()
    ? `\nEMAIL TEXT:\n${rawText.substring(0, textLimit)}`
    : '\n(No email text was pasted — base analysis on the screenshots only.)';

  const screenshotBlock = imageDescriptions
    ? `\n\nEMAIL SCREENSHOTS (described in reading order — each section may contain embedded photos, drawings, or documents with surrounding text):\n${imageDescriptions}`
    : hasNativeImages
    ? '\n\nThe attached images are screenshots of email sections, in reading order. They may contain embedded photos, drawings, or documents. Use them together with the text to understand the full context.'
    : '';

  return `You are an email intelligence analyst for a construction project management system.
${ctx}
TODAY'S DATE: ${today} — use this as the reference year when resolving month names, week references ("next week", "næstu viku"), or any date that lacks an explicit year. All dueDate/startDate values must be YYYY-MM-DD and must use the correct year (${today.slice(0, 4)} unless the email clearly refers to a different year).${langRule}

Analyze the email below and return a single JSON object. No explanation, no markdown, just raw JSON.
${emailTextBlock}${screenshotBlock}

JSON schema to follow exactly:
{
  "senderName": "full name or empty string",
  "senderEmail": "email address or empty string",
  "senderCompany": "company name or empty string",
  "subject": "email subject or inferred topic, max 10 words",
  "emailDate": "YYYY-MM-DD if date visible in email, else null",
  "summary": "2-3 sentences on what this email is about and why it matters",
  "urgency": "routine",
  "suggestedActions": []
}

Rules for urgency:
- "urgent" = requires immediate response, deadline within 48h, or major issue raised
- "action_required" = needs a follow-up, question, or document, within normal timeframe
- "routine" = informational, no action needed

Rules for suggestedActions — only include if clearly warranted:
- type "task": use when email requests work or follow-up. prefilled = { "title": "...", "priority": "low|medium|high", "dueDate": "YYYY-MM-DD or null", "description": "..." }
- type "rfi": use when a technical question or clarification is needed. prefilled = { "subject": "...", "question": "...", "priority": "low|medium|high" }
- type "risk": use when email signals a delay, dispute, cost issue, or safety concern. prefilled = { "title": "...", "description": "...", "category": "schedule|cost|quality|safety|scope|other", "likelihood": 2, "impact": 3 }
- type "event": use when a meeting, site visit, or deadline date is mentioned. prefilled = { "title": "...", "startDate": "YYYY-MM-DD", "description": "..." }

Return valid JSON only.`;
}

function buildSystemPrompt(detectedLang?: string): string {
  const langNote =
    detectedLang && detectedLang !== 'en'
      ? ` All string values must be written in the same language as the email (language code: ${detectedLang}).`
      : '';
  return `You are a JSON-only response AI. Return only valid JSON, nothing else.${langNote}`;
}

async function callAiForAnalysis(
  prompt: string,
  timeoutMs: number,
  systemPrompt: string,
  images?: string[],
  context: { projectId?: string | null; projectName?: string } = {},
): Promise<string> {
  const useCloud = cloudEnabled();

  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new DOMException('Aborted', 'AbortError')), timeoutMs),
  );

  if (useCloud) {
    // P1-02: the pasted email and any screenshots are content. Send only under
    // the ONE feature grant, bound to the selected project and destination set.
    const gate = await authorizeFeatureCloudDispatch({
      feature: 'email_import',
      subjectId: context.projectId ?? 'email-import',
      projectId: context.projectId ?? null,
      projectName: context.projectName,
      surface: 'interactive',
      content: prompt,
      payload: [{ role: 'user', content: prompt }],
      imageDataUrls: images,
    });
    if (!gate.allowed) throw new Error(gate.notice);
    const chatOptions: Record<string, any> = { temperature: 0.1, maxTokens: 2048, tools: [] };
    if (images && images.length > 0) chatOptions.images = images;

    const result = await Promise.race([
      featureCloudService(gate).chat(prompt, systemPrompt, chatOptions),
      timeout,
    ]);
    const text = result.response;
    console.log('[EmailImport] Cloud response preview:', text.substring(0, 200));
    if (!text) throw new Error('Cloud model returned empty response');
    return text;
  }

  // Local: Tauri IPC → Rust reqwest → llama-server (avoids WebView2 CORS block + queue starvation)
  const body = {
    model: MODELS.foreground,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: prompt },
    ],
    stream: false,
    think: false,
    options: { temperature: 0.1, num_predict: 2048 },
  };

  const data = await Promise.race([
    tauriAdapter.invoke('ai:ollama_request', { method: 'POST', endpoint: '/api/chat', body }) as Promise<any>,
    timeout,
  ]);

  if (!data) throw new Error('No response from Ollama');
  if (data.error) throw new Error(`Ollama error: ${data.error}`);
  const text = data?.message?.content || '';
  console.log('[EmailImport] Local response preview:', text.substring(0, 200));
  return text;
}

function parseAnalysis(raw: string): ParsedAnalysis {
  let stripped = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  stripped = stripped.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();

  const jsonStart = stripped.indexOf('{');
  const jsonEnd = stripped.lastIndexOf('}');

  if (jsonStart < 0 || jsonEnd <= jsonStart) {
    const preview = stripped.substring(0, 120).replace(/\n/g, ' ');
    console.error('[EmailImport] No JSON in response. Preview:', preview);
    throw new Error(
      preview
        ? `Model did not return JSON. Got: "${preview}"`
        : 'Model returned an empty response. Check that the AI model is running.',
    );
  }

  const parsed = JSON.parse(stripped.slice(jsonStart, jsonEnd + 1));

  return {
    senderName: String(parsed.senderName || ''),
    senderEmail: String(parsed.senderEmail || ''),
    senderCompany: String(parsed.senderCompany || ''),
    subject: String(parsed.subject || ''),
    emailDate: parsed.emailDate || null,
    summary: String(parsed.summary || ''),
    // Was a hand-written membership test that dropped anything unrecognised to
    // `routine`. `medium`/`high`/`low` is what a model actually returns, and
    // silently filing an urgent email as routine is the wrong direction to fail.
    urgency: (normalizeEmailUrgency(parsed.urgency) ?? 'routine') as ParsedAnalysis['urgency'],
    suggestedActions: Array.isArray(parsed.suggestedActions)
      ? parsed.suggestedActions.filter(
          (a: any) =>
            typeof a === 'object' && ['task', 'rfi', 'risk', 'event'].includes(a?.type),
        )
      : [],
  };
}

// ── Component ─────────────────────────────────────────────────────────────────

export function EmailImportDialog({
  open,
  onOpenChange,
  projects,
  lockedProjectId,
  onImported,
}: EmailImportDialogProps) {
  const toast = useToast();
  const { t } = useTranslation(['registers', 'common']);

  const [rawText, setRawText] = useState('');
  const [screenshots, setScreenshots] = useState<string[]>([]);
  const [manualDate, setManualDate] = useState<Date | undefined>(undefined);
  const [selectedProjectId, setSelectedProjectId] = useState(lockedProjectId || 'none');
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzingStep, setAnalyzingStep] = useState('');
  const [saving, setSaving] = useState(false);
  const [analysis, setAnalysis] = useState<ParsedAnalysis | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  // Image descriptions captured during analysis, appended to the saved note content.
  const [capturedImageContext, setCapturedImageContext] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setRawText('');
    setScreenshots([]);
    setManualDate(undefined);
    setSelectedProjectId(lockedProjectId || 'none');
    setAnalysis(null);
    setAnalysisError(null);
    setAnalyzingStep('');
    setCapturedImageContext('');
  };

  const handleClose = (isOpen: boolean) => {
    if (!isOpen) reset();
    onOpenChange(isOpen);
  };

  // ── Screenshot capture ──────────────────────────────────────────────────────

  const addScreenshotFromFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = ev.target?.result as string;
      if (dataUrl) setScreenshots((prev) => [...prev, dataUrl]);
    };
    reader.readAsDataURL(file);
  };

  // Intercept paste anywhere in the dialog: images → screenshots, text → fall through to textarea.
  const handleGlobalPaste = useCallback((e: React.ClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.clipboardData.items);
    const imageItem = items.find((item) => item.type.startsWith('image/'));
    if (!imageItem) return;
    const file = imageItem.getAsFile();
    if (!file) return;
    e.preventDefault();
    addScreenshotFromFile(file);
  }, []);

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    Array.from(e.target.files || []).forEach(addScreenshotFromFile);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    Array.from(e.dataTransfer.files)
      .filter((f) => f.type.startsWith('image/'))
      .forEach(addScreenshotFromFile);
  };

  const removeScreenshot = (index: number) => {
    setScreenshots((prev) => prev.filter((_, i) => i !== index));
    if (analysis) { setAnalysis(null); setCapturedImageContext(''); }
  };

  // ── Analysis ────────────────────────────────────────────────────────────────

  const handleAnalyze = async () => {
    if (!rawText.trim() && screenshots.length === 0) return;

    setAnalyzing(true);
    setAnalyzingStep('');
    setAnalysis(null);
    setAnalysisError(null);
    setCapturedImageContext('');

    try {
      const project = projects.find((p) => p.id === selectedProjectId);
      const detectedLang = detectLanguage(rawText);

      // --- Process screenshots ---
      let imageDescriptions = '';
      let imagesToSend: string[] = [];

      if (screenshots.length > 0) {
        const { cloudProvider } = useAiSettingsStore.getState() as { cloudProvider: string };
        const useCloud = cloudEnabled();
        const cloudSupportsImages = cloudProvider === 'gemini' || cloudProvider === 'openrouter';

        if (useCloud && cloudSupportsImages) {
          // Cloud-native multimodal: images travel alongside the prompt.
          imagesToSend = screenshots;
          setCapturedImageContext(
            `\n\n[${screenshots.length} screenshot${screenshots.length > 1 ? 's' : ''} were included in this analysis]`,
          );
        } else {
          // Local / non-image-capable cloud: describe each screenshot in order first.
          // Image bytes are content: cloud vision here requires an EXPLICIT
          // `vision_import` grant bound to this project and destination. With no
          // grant (or a denial) the description is produced by local qwen3-vl.
          let allowCloudVision = false;
          let visionRecipients: import('../../lib/cloudConsent').CloudRecipient[] | undefined;
          let visionService: ReturnType<typeof featureCloudService> | undefined;
          if (screenshots.length > 0 && cloudNativeVisionAvailable()) {
            try {
              const gate = await authorizeFeatureCloudDispatch({
                feature: 'vision_import',
                subjectId: project?.id ?? 'email-import',
                projectId: project?.id ?? null,
                projectName: project?.name,
                surface: 'interactive',
                content: 'Email import: describe the attached screenshot(s).',
                payload: [
                  {
                    role: 'user',
                    content: 'Describe the attached email screenshot(s) for the email import analysis.',
                  },
                ],
                imageDataUrls: screenshots,
              });
              if (gate.allowed) {
                allowCloudVision = true;
                visionRecipients = gate.recipients;
                visionService = featureCloudService(gate);
              }
            } catch (err) {
              // A gate failure is a local read, never a silent cloud send.
              console.warn('[EmailImport] Vision consent unavailable:', err);
            }
          }
          const descs: string[] = [];
          for (let i = 0; i < screenshots.length; i++) {
            setAnalyzingStep(t('registers:describingScreenshotStep', { i: i + 1, n: screenshots.length }));
            const desc = await describeImagesForChat([screenshots[i]], undefined, {
              allowCloud: allowCloudVision,
              allowedRecipients: visionRecipients,
              cloudService: visionService,
            });
            if (desc.trim()) descs.push(`[SCREENSHOT ${i + 1}]:\n${desc.trim()}`);
          }
          imageDescriptions = descs.join('\n\n');
          if (imageDescriptions) {
            setCapturedImageContext(`\n\n---\nIMAGE CONTEXT:\n${imageDescriptions}`);
          }
        }
      }

      setAnalyzingStep(t('registers:analyzingEmailStep'));
      const prompt = buildPrompt(
        rawText,
        project?.name,
        detectedLang,
        imageDescriptions || undefined,
        imagesToSend.length > 0,
      );
      const systemPrompt = buildSystemPrompt(detectedLang);
      const useCloud = cloudEnabled();
      const timeoutMs = useCloud ? 30_000 : 90_000;
      const raw = await callAiForAnalysis(
        prompt,
        timeoutMs,
        systemPrompt,
        imagesToSend.length > 0 ? imagesToSend : undefined,
        { projectId: project?.id ?? null, projectName: project?.name },
      );
      const parsed = parseAnalysis(raw);
      setAnalysis(parsed);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setAnalysisError(t('registers:analysisTimedOut'));
      } else {
        console.error('[EmailImport] Analysis failed:', err);
        setAnalysisError(err?.message || t('registers:couldNotAnalyzeEmail'));
      }
    } finally {
      setAnalyzing(false);
      setAnalyzingStep('');
    }
  };

  // ── Save ────────────────────────────────────────────────────────────────────

  const handleSave = async () => {
    if (!analysis) return;
    setSaving(true);

    try {
      const actions: EmailSuggestedAction[] = (analysis.suggestedActions || []).map((a, i) => ({
        id: `action-${Date.now()}-${i}`,
        type: a.type,
        reason: a.reason,
        prefilled: a.prefilled || {},
        executed: false,
      }));

      const senderLabel = analysis.senderName || analysis.senderEmail || t('registers:unknownSenderFallback');
      const noteTitle = `${senderLabel}: ${analysis.subject || t('registers:emailFallbackTitle')}`;

      // Manual date takes priority over AI-extracted date.
      const resolvedDate = manualDate
        ? manualDate.getTime()
        : analysis.emailDate
        ? new Date(analysis.emailDate).getTime()
        : null;

      await ipc.emailIntel.create({
        projectId: selectedProjectId === 'none' ? null : selectedProjectId,
        senderName: analysis.senderName,
        senderEmail: analysis.senderEmail,
        senderCompany: analysis.senderCompany,
        subject: analysis.subject || noteTitle,
        emailDate: resolvedDate,
        rawText: rawText + capturedImageContext,
        summary: analysis.summary,
        urgency: analysis.urgency,
        status: 'new',
        suggestedActions: actions,
        linkedItems: [],
      });

      toast.success(t('registers:emailImportedToast'), t('registers:savedToEmailRegisterDetail', { title: noteTitle }));
      onImported();
      handleClose(false);
    } catch (err: any) {
      console.error('[EmailImport] Save failed:', err);
      toast.error(t('registers:saveFailedTitle'), t('registers:couldNotSaveEmailRecord'));
    } finally {
      setSaving(false);
    }
  };

  // ── Derived display date ────────────────────────────────────────────────────

  const displayDate = manualDate
    ? { label: formatDate(manualDate), manual: true }
    : analysis?.emailDate
    ? { label: formatDate(analysis.emailDate), manual: false }
    : null;

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent
        className="sm:max-w-[680px] max-h-[90vh] overflow-y-auto"
        onPaste={handleGlobalPaste}
        // The cloud-consent prompt is rendered by the global host OUTSIDE this
        // modal. A click on it must not be treated as an outside dismissal:
        // that would close the dialog and throw away the pasted email the
        // user is trying to analyze. Close via the X or Escape.
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Mail className="h-5 w-5 text-primary" />
            {t('registers:importEmailTitle')}
          </DialogTitle>
        </DialogHeader>

        <div className="grid gap-4 py-2">

          {/* Project selector */}
          {!lockedProjectId && (
            <div className="grid gap-2">
              <Label>{t('registers:projectOptionalAiDetectLabel')}</Label>
              <Select value={selectedProjectId} onValueChange={setSelectedProjectId}>
                <SelectTrigger>
                  <SelectValue placeholder={t('registers:selectProjectEllipsisPlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t('registers:noProjectDetectAutoOption')}</SelectItem>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Email date — manual override */}
          <div className="grid gap-2">
            <Label className="flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5" />
              {t('registers:emailDateLabel')}
              <span className="text-muted-foreground font-normal text-xs">
                {t('registers:emailDateManualHint')}
              </span>
            </Label>
            <DatePicker date={manualDate} setDate={setManualDate} placeholder={t('registers:pickDate')} />
          </div>

          {/* Paste area */}
          <div className="grid gap-2">
            <Label>{t('registers:pasteEmailTextLabel')}</Label>
            <Textarea
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                if (analysis) { setAnalysis(null); setCapturedImageContext(''); }
                if (analysisError) setAnalysisError(null);
              }}
              placeholder={t('registers:pasteEmailTextPlaceholder')}
              rows={8}
              className="font-mono text-sm resize-y"
            />
          </div>

          {/* Screenshot attachment zone */}
          <div className="grid gap-2">
            <Label className="flex items-center gap-1.5">
              <ImagePlus className="h-3.5 w-3.5" />
              {t('registers:emailScreenshotsLabel')}
              <span className="text-muted-foreground font-normal text-xs">
                {t('registers:emailScreenshotsOptionalHint')}
              </span>
            </Label>

            {/* Thumbnails */}
            {screenshots.length > 0 && (
              <div className="flex flex-wrap gap-2 p-2 rounded-md border border-border bg-muted/20">
                {screenshots.map((dataUrl, i) => (
                  <div key={i} className="relative group shrink-0">
                    <div className="absolute -top-1.5 -left-1.5 z-10 w-4 h-4 rounded-full bg-primary text-primary-foreground text-[9px] font-bold flex items-center justify-center select-none">
                      {i + 1}
                    </div>
                    <img
                      src={dataUrl}
                      alt={t('registers:screenshotAltText', { n: i + 1 })}
                      className="h-16 w-24 object-cover rounded border border-border"
                    />
                    <button
                      type="button"
                      onClick={() => removeScreenshot(i)}
                      className="absolute -top-1.5 -right-1.5 z-10 w-4 h-4 rounded-full bg-destructive text-destructive-foreground hidden group-hover:flex items-center justify-center"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Drop / click zone */}
            <div
              className="flex items-center justify-center gap-2 rounded-md border border-dashed border-border bg-muted/10 px-4 py-3 text-sm text-muted-foreground cursor-pointer hover:border-primary/50 hover:bg-primary/5 transition-colors select-none"
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus className="h-4 w-4 shrink-0 opacity-60" />
              <span>{t('registers:screenshotDropZoneHint')}</span>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={handleFileInput}
            />

            {screenshots.length > 0 && (
              <p className="text-xs text-muted-foreground leading-relaxed">
                <strong>{t('registers:screenshotTipBold')}</strong> {t('registers:screenshotTipRest')}
              </p>
            )}
          </div>

          {/* Error state */}
          {analysisError && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {analysisError}
            </div>
          )}

          {/* Analyze button */}
          {!analysis && (
            <Button
              onClick={handleAnalyze}
              disabled={(!rawText.trim() && screenshots.length === 0) || analyzing}
              className="w-full"
            >
              {analyzing ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  {analyzingStep || t('registers:analyzingEllipsisFallback')}
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4 mr-2" />
                  {t('registers:analyzeEmailButton')}
                  {screenshots.length > 0 && (
                    <span className="ml-1 text-primary-foreground/70">
                      {screenshots.length === 1
                        ? t('registers:screenshotCountSuffixOne', { n: screenshots.length })
                        : t('registers:screenshotCountSuffixOther', { n: screenshots.length })}
                    </span>
                  )}
                </>
              )}
            </Button>
          )}

          {/* Analysis preview */}
          {analysis && (
            <div className="grid gap-4 rounded-lg border border-border bg-muted/30 p-4">
              {/* Header row */}
              <div className="flex items-start justify-between gap-3">
                <div className="grid gap-1">
                  <div className="flex items-center gap-2 text-sm">
                    <User className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <span className="font-medium">
                      {analysis.senderName || t('registers:unknownSenderFallback')}
                    </span>
                    {analysis.senderEmail && (
                      <span className="text-muted-foreground text-xs">
                        &lt;{analysis.senderEmail}&gt;
                      </span>
                    )}
                  </div>
                  {analysis.senderCompany && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Building2 className="h-3 w-3 shrink-0" />
                      {analysis.senderCompany}
                    </div>
                  )}
                  {displayDate && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Calendar className="h-3 w-3 shrink-0" />
                      {displayDate.label}
                      {displayDate.manual && (
                        <span className="text-primary text-[10px] font-medium">{t('registers:manualBadge')}</span>
                      )}
                    </div>
                  )}
                </div>
                <Badge className={`shrink-0 text-xs border ${URGENCY_COLORS[analysis.urgency]}`}>
                  {analysis.urgency === 'urgent' && (
                    <AlertTriangle className="h-3 w-3 mr-1" />
                  )}
                  {t(URGENCY_LABEL_KEY[analysis.urgency])}
                </Badge>
              </div>

              {/* Subject */}
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">{t('registers:subjectLabel')}</p>
                <p className="text-sm font-medium">{analysis.subject}</p>
              </div>

              {/* Summary */}
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">{t('registers:summaryLabel')}</p>
                <p className="text-sm text-muted-foreground leading-relaxed">{analysis.summary}</p>
              </div>

              {/* Suggested actions */}
              {analysis.suggestedActions?.length > 0 && (
                <div>
                  <p className="text-xs text-muted-foreground uppercase tracking-wide mb-2">
                    {t('registers:suggestedActionsCount', { n: analysis.suggestedActions.length })}
                  </p>
                  <div className="grid gap-2">
                    {analysis.suggestedActions.map((action, i) => (
                      <div
                        key={i}
                        className="flex items-start gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm"
                      >
                        <Badge variant="outline" className="text-xs shrink-0 mt-0.5">
                          {t(ACTION_TYPE_LABEL_KEY[action.type])}
                        </Badge>
                        <span className="text-muted-foreground text-xs leading-relaxed">
                          {action.reason}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Action row */}
              <div className="flex gap-2 pt-1">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => { setAnalysis(null); setCapturedImageContext(''); }}
                  disabled={saving}
                >
                  {t('registers:reAnalyzeButton')}
                </Button>
                <Button onClick={handleSave} disabled={saving} className="flex-1">
                  {saving ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      {t('registers:savingEllipsisFallback')}
                    </>
                  ) : (
                    t('registers:saveEmailRecordButton')
                  )}
                </Button>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
