import { useState, useRef, useCallback } from 'react';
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
import { getCloudService } from '../../lib/cloudProviderFactory';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import { describeImagesForChat } from '../../lib/visionInput';
import { detectLanguage } from '../../lib/catchup/languageDetector';
import type { Project } from '@/shared/types';
import type { EmailSuggestedAction } from './types';
import { EMAIL_INTEL_TYPE } from './types';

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

const URGENCY_LABELS = {
  routine: 'Routine',
  action_required: 'Action Required',
  urgent: 'Urgent',
};

const ACTION_TYPE_LABELS = {
  task: 'Create Task',
  rfi: 'Raise RFI',
  risk: 'Flag Risk',
  event: 'Add to Calendar',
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
): Promise<string> {
  const { aiProvider } = useAiSettingsStore.getState();
  const useCloud = aiProvider === 'openrouter' || aiProvider === 'hybrid';

  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new DOMException('Aborted', 'AbortError')), timeoutMs),
  );

  if (useCloud) {
    const chatOptions: Record<string, any> = { temperature: 0.1, maxTokens: 2048, tools: [] };
    if (images && images.length > 0) chatOptions.images = images;

    const result = await Promise.race([
      getCloudService().chat(prompt, systemPrompt, chatOptions),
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
    urgency: (['routine', 'action_required', 'urgent'].includes(parsed.urgency)
      ? parsed.urgency
      : 'routine') as ParsedAnalysis['urgency'],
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
        const { aiProvider, cloudProvider } = useAiSettingsStore.getState() as {
          aiProvider: string;
          cloudProvider: string;
        };
        const useCloud = aiProvider === 'openrouter' || aiProvider === 'hybrid';
        const cloudSupportsImages = cloudProvider === 'gemini' || cloudProvider === 'openrouter';

        if (useCloud && cloudSupportsImages) {
          // Cloud-native multimodal: images travel alongside the prompt.
          imagesToSend = screenshots;
          setCapturedImageContext(
            `\n\n[${screenshots.length} screenshot${screenshots.length > 1 ? 's' : ''} were included in this analysis]`,
          );
        } else {
          // Local / non-image-capable cloud: describe each screenshot in order first.
          const descs: string[] = [];
          for (let i = 0; i < screenshots.length; i++) {
            setAnalyzingStep(`Describing screenshot ${i + 1} of ${screenshots.length}…`);
            const desc = await describeImagesForChat([screenshots[i]]);
            if (desc.trim()) descs.push(`[SCREENSHOT ${i + 1}]:\n${desc.trim()}`);
          }
          imageDescriptions = descs.join('\n\n');
          if (imageDescriptions) {
            setCapturedImageContext(`\n\n---\nIMAGE CONTEXT:\n${imageDescriptions}`);
          }
        }
      }

      setAnalyzingStep('Analyzing email…');
      const prompt = buildPrompt(
        rawText,
        project?.name,
        detectedLang,
        imageDescriptions || undefined,
        imagesToSend.length > 0,
      );
      const systemPrompt = buildSystemPrompt(detectedLang);
      const { aiProvider } = useAiSettingsStore.getState();
      const useCloud = aiProvider === 'openrouter' || aiProvider === 'hybrid';
      const timeoutMs = useCloud ? 30_000 : 90_000;
      const raw = await callAiForAnalysis(
        prompt,
        timeoutMs,
        systemPrompt,
        imagesToSend.length > 0 ? imagesToSend : undefined,
      );
      const parsed = parseAnalysis(raw);
      setAnalysis(parsed);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setAnalysisError('Analysis timed out. The model may be busy — try again.');
      } else {
        console.error('[EmailImport] Analysis failed:', err);
        setAnalysisError(err?.message || 'Could not analyze the email. Try again.');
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
      const project = projects.find((p) => p.id === selectedProjectId);
      const actions: EmailSuggestedAction[] = (analysis.suggestedActions || []).map((a, i) => ({
        id: `action-${Date.now()}-${i}`,
        type: a.type,
        reason: a.reason,
        prefilled: a.prefilled || {},
        executed: false,
      }));

      const senderLabel = analysis.senderName || analysis.senderEmail || 'Unknown Sender';
      const noteTitle = `${senderLabel}: ${analysis.subject || 'Email'}`;

      // Manual date takes priority over AI-extracted date.
      const resolvedDate = manualDate
        ? manualDate.getTime()
        : analysis.emailDate
        ? new Date(analysis.emailDate).getTime()
        : null;

      await tauriAdapter.invoke('note:create', {
        title: noteTitle,
        content: rawText + capturedImageContext,
        projectId: selectedProjectId === 'none' ? null : selectedProjectId,
        metadata: {
          type: EMAIL_INTEL_TYPE,
          projectName: project?.name || null,
          senderName: analysis.senderName,
          senderEmail: analysis.senderEmail,
          senderCompany: analysis.senderCompany,
          subject: analysis.subject,
          emailDate: resolvedDate,
          summary: analysis.summary,
          urgency: analysis.urgency,
          status: 'new',
          suggestedActions: JSON.stringify(actions),
          linkedItems: '[]',
        },
      });

      toast.success('Email imported', `"${noteTitle}" saved to Email Register`);
      onImported();
      handleClose(false);
    } catch (err: any) {
      console.error('[EmailImport] Save failed:', err);
      toast.error('Save failed', 'Could not save the email record.');
    } finally {
      setSaving(false);
    }
  };

  // ── Derived display date ────────────────────────────────────────────────────

  const displayDate = manualDate
    ? { label: manualDate.toLocaleDateString(), manual: true }
    : analysis?.emailDate
    ? { label: new Date(analysis.emailDate).toLocaleDateString(), manual: false }
    : null;

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent
        className="sm:max-w-[680px] max-h-[90vh] overflow-y-auto"
        onPaste={handleGlobalPaste}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Mail className="h-5 w-5 text-primary" />
            Import Email
          </DialogTitle>
        </DialogHeader>

        <div className="grid gap-4 py-2">

          {/* Project selector */}
          {!lockedProjectId && (
            <div className="grid gap-2">
              <Label>Project (optional — AI will detect from content)</Label>
              <Select value={selectedProjectId} onValueChange={setSelectedProjectId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select project..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No project / detect automatically</SelectItem>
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
              Email Date
              <span className="text-muted-foreground font-normal text-xs">
                (pick manually if Outlook won't let you copy it)
              </span>
            </Label>
            <DatePicker date={manualDate} setDate={setManualDate} placeholder="Pick date…" />
          </div>

          {/* Paste area */}
          <div className="grid gap-2">
            <Label>Paste Email Text</Label>
            <Textarea
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                if (analysis) { setAnalysis(null); setCapturedImageContext(''); }
                if (analysisError) setAnalysisError(null);
              }}
              placeholder="Paste the email body here — include headers (From, Date, Subject) when possible. Images in the email? Add screenshots below."
              rows={8}
              className="font-mono text-sm resize-y"
            />
          </div>

          {/* Screenshot attachment zone */}
          <div className="grid gap-2">
            <Label className="flex items-center gap-1.5">
              <ImagePlus className="h-3.5 w-3.5" />
              Email Screenshots
              <span className="text-muted-foreground font-normal text-xs">
                (optional — for emails with embedded images)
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
                      alt={`Screenshot ${i + 1}`}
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
              <span>Paste (Ctrl+V) anywhere · drag &amp; drop · or click to add screenshots</span>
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
                <strong>Tip:</strong> snip each section so the text description <em>and</em> the image below it are in the same screenshot — the AI sees them together in order.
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
                  {analyzingStep || 'Analyzing…'}
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4 mr-2" />
                  Analyze Email
                  {screenshots.length > 0 && (
                    <span className="ml-1 text-primary-foreground/70">
                      + {screenshots.length} screenshot{screenshots.length > 1 ? 's' : ''}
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
                      {analysis.senderName || 'Unknown sender'}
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
                        <span className="text-primary text-[10px] font-medium">(manual)</span>
                      )}
                    </div>
                  )}
                </div>
                <Badge className={`shrink-0 text-xs border ${URGENCY_COLORS[analysis.urgency]}`}>
                  {analysis.urgency === 'urgent' && (
                    <AlertTriangle className="h-3 w-3 mr-1" />
                  )}
                  {URGENCY_LABELS[analysis.urgency]}
                </Badge>
              </div>

              {/* Subject */}
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">Subject</p>
                <p className="text-sm font-medium">{analysis.subject}</p>
              </div>

              {/* Summary */}
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">Summary</p>
                <p className="text-sm text-muted-foreground leading-relaxed">{analysis.summary}</p>
              </div>

              {/* Suggested actions */}
              {analysis.suggestedActions?.length > 0 && (
                <div>
                  <p className="text-xs text-muted-foreground uppercase tracking-wide mb-2">
                    Suggested Actions ({analysis.suggestedActions.length})
                  </p>
                  <div className="grid gap-2">
                    {analysis.suggestedActions.map((action, i) => (
                      <div
                        key={i}
                        className="flex items-start gap-2 rounded-md border border-border bg-background px-3 py-2 text-sm"
                      >
                        <Badge variant="outline" className="text-xs shrink-0 mt-0.5">
                          {ACTION_TYPE_LABELS[action.type]}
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
                  Re-analyze
                </Button>
                <Button onClick={handleSave} disabled={saving} className="flex-1">
                  {saving ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    'Save Email Record'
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
