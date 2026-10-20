/**
 * MeetingMinutesDialog — Verkís FS-013-05 Meeting Minutes
 *
 * Three input methods:
 *   1. Paste text → Atlas extracts → fills form
 *   2. Load from previous meeting → carried-forward items pre-populated (isNew=false)
 *   3. Blank form — fill manually
 *
 * Edit mode: pass editingNoteId + initialData to skip step 1 and update the note on save.
 * IS/EN language toggle affects form labels and print output.
 * "Run Atlas Analysis" button runs MeetingIntelligence extraction inline.
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  FileText, Plus, Trash2, Printer, Loader2, Sparkles, CheckCircle2,
  Users, List, ChevronDown, ChevronRight, Globe, RotateCcw, Brain,
  AlertTriangle, Clock, User, CalendarDays, ClipboardCheck,
} from 'lucide-react';
import { cloudEnabled } from '../../lib/aiRouting';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../ui/dialog';
import { useToast } from '../ui/toast';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { ipc } from '../../lib/ipc';
import { printHtmlReport } from '../../lib/exportUtils';
import { emitDataChanged } from '../../lib/toolExecutor';
import { getCloudService } from '../../lib/cloudProviderFactory';
import { MODELS } from '../../lib/models';
import { ollamaService } from '../../lib/ollamaService';
import { detectLanguage } from '../../lib/catchup/languageDetector';
import {
  parseJsonObject,
  describeExtractionFailure,
  detectTruncation,
  analyzeMeetingMinutes,
  type ExtractionFailureCode,
  type MeetingEventContext,
} from '../../lib/meetingMinutesAnalysis';
import { buildMeetingMinutesHtml } from './MeetingMinutesPrint';
import {
  newEmptyMeeting, getMeetingLabels, recordToMeeting, meetingNoteTitle, meetingNoteSummary, coerceMeeting,
  type MeetingMinutesData, type MeetingAttendee, type MeetingItem, type MeetingLanguage,
} from './meetingMinutesTypes';

// ── AI helpers ─────────────────────────────────────────────────────────────────

/** The extraction budget for one analysis. Deliberately NOT raised blindly: a
 *  reply that outruns it is reported as truncated and the input is kept, rather
 *  than silently dumping a bigger budget at every long meeting. */
const MEETING_EXTRACTION_MAX_TOKENS = 8192;

interface MeetingAiReply {
  text: string;
  /** The reply was cut off at the output budget — never usable as a draft. */
  truncated: boolean;
}

async function callAiForMeeting(prompt: string): Promise<MeetingAiReply> {
  const useCloud = cloudEnabled();
  const system = 'You are a JSON-only extraction AI. Return only valid JSON, nothing else.';
  // 120s timeout — dense multi-page meeting minutes with full item content can take time
  const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('AI timed out after 120s')), 120000));

  if (useCloud) {
    const svc = getCloudService();
    if (!svc || !svc.isConfigured()) {
      // Cloud selected but not configured — fall through to local
    } else {
      const res = await Promise.race([
        // 8192 tokens: needed for large meetings (17+ items with full bullet content each)
        svc.chat(prompt, system, { temperature: 0.1, maxTokens: MEETING_EXTRACTION_MAX_TOKENS }),
        timeout,
      ]);
      const r = res as any;
      const text = r?.response || '';
      return {
        text,
        truncated: detectTruncation({
          finishReason: r?.finishReason,
          completionTokens: r?.usage?.completion_tokens,
          maxTokens: MEETING_EXTRACTION_MAX_TOKENS,
          raw: text,
        }),
      };
    }
  }

  // Local path — use ollamaService which routes through BackendRouter to llama-server :8080
  const response = await Promise.race([
    ollamaService.executeChatRequest(prompt, system, undefined, MODELS.foreground),
    timeout,
  ]);
  const text = (response as any)?.content || '';
  // The local backend exposes no finish reason, so the structural fallback decides.
  return { text, truncated: detectTruncation({ raw: text }) };
}

function buildAtlasAnalysisPrompt(data: MeetingMinutesData): string {
  const items = data.items.map(i => {
    const head = `${i.itemNo}: ${i.topic}${i.actionBy ? ` [Action: ${i.actionBy}]` : ''}`;
    return i.content?.trim() ? `${head}\n${i.content}` : head;
  }).join('\n\n');
  const langRule = data.language === 'is'
    ? `\nLANGUAGE RULE (ABSOLUTE): The meeting is in Icelandic. All output fields (currentSituation, decisions, risks, actionItems.title, questionsForNext) MUST be written in Icelandic.`
    : '';
  return `Analyze these meeting minutes and extract intelligence. Return ONLY valid JSON.${langRule}

JSON schema:
{
  "currentSituation": "2-3 sentence project status summary",
  "decisions": ["list of decisions made"],
  "risks": ["list of risks or concerns identified"],
  "actionItems": [{"title":"","assignee":"","dueDate":"YYYY-MM-DD or omit","priority":"low|medium|high"}],
  "questionsForNext": ["questions to address next meeting"]
}

MEETING: ${data.meetingTitle} No.${data.meetingNo} — ${data.date}
PROJECT: ${data.projectName} (${data.projectNo})
ATTENDEES: ${data.attendees.filter(a => a.present).map(a => `${a.name} (${a.company})`).join(', ')}
ITEMS:
${items}`;
}

// ── Component ──────────────────────────────────────────────────────────────────

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  projectId: string;
  projectName: string;
  projectNr?: string;
  onSaved: () => void;
  onDeleted?: () => void;
  editingNoteId?: string;
  initialData?: MeetingMinutesData;
  /** Pre-fill from a calendar event — always shows choose screen with title/date pre-populated */
  prefillEvent?: { title?: string; date?: string; meetingNo?: string };
  /**
   * The calendar event these minutes belong to. Persisted into the record's
   * `data.sourceEventId` so the meeting↔minutes association is EXACT rather
   * than a same-date guess. Omitted when the minutes are not tied to an event.
   */
  sourceEventId?: string;
}

type InputStep = 'choose' | 'paste' | 'loading-prev' | 'form';

interface AtlasAnalysis {
  currentSituation: string;
  decisions: string[];
  risks: string[];
  actionItems: Array<{ title: string; assignee?: string; dueDate?: string; priority?: string }>;
  questionsForNext: string[];
}

export function MeetingMinutesDialog({ open, onOpenChange, projectId, projectName, projectNr, onSaved, onDeleted, editingNoteId, initialData, prefillEvent, sourceEventId }: Props) {
  const toast = useToast();
  const [step, setStep] = useState<InputStep>('choose');
  const [lang, setLang] = useState<MeetingLanguage>('en');
  const [pasteText, setPasteText] = useState('');
  const [data, setData] = useState<MeetingMinutesData>(newEmptyMeeting('en'));
  const [analyzing, setAnalyzing] = useState(false);
  // Non-null when the last Paste analysis failed — drives an inline retry notice
  // instead of a silently empty form.
  const [analysisError, setAnalysisError] = useState<ExtractionFailureCode | null>(null);
  // Which part of a bounded multi-part analysis is running (null for a single pass).
  const [analysisProgress, setAnalysisProgress] = useState<{ done: number; total: number } | null>(null);
  // Bumped to abandon an in-flight analysis: its result is discarded and never
  // becomes a draft or a write. Incremented on cancel, close and unmount.
  const analysisRunRef = useRef(0);
  const [saving, setSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [loadingPrev, setLoadingPrev] = useState(false);
  const [noPrev, setNoPrev] = useState(false);
  const [atlasAnalysis, setAtlasAnalysis] = useState<AtlasAnalysis | null>(null);
  const [runningAtlas, setRunningAtlas] = useState(false);
  const [showAtlas, setShowAtlas] = useState(false);
  const [createdTasks, setCreatedTasks] = useState<Set<number>>(new Set());
  // Tracks which agenda items (by item.id) have had tasks created via the per-item button
  const [createdItemTasks, setCreatedItemTasks] = useState<Set<string>>(new Set());
  const [expandedSections, setExpandedSections] = useState({ header: true, attendees: true, items: true, footer: true });

  // Track whether we've already initialized for the current open session.
  // Prevents mid-session resets when parent props (e.g. projectName) change
  // while the user is filling out the form or has pasted text.
  const initializedRef = useRef(false);

  const L = getMeetingLabels(lang);

  /**
   * The selected Calendar meeting's authoritative identity. When the dialog was
   * opened from a meeting these fields win over anything the paste analysis
   * extracted — the meeting identity is the user's choice, not the model's.
   */
  const eventContext = useMemo<MeetingEventContext>(() => ({
    title: prefillEvent?.title,
    date: prefillEvent?.date,
    // Only an AUTHORITATIVE meeting number (supplied by the caller from the
    // meeting's own record) is forced. The Calendar event carries none today, so
    // a pasted number is always flagged for review rather than trusted.
    meetingNo: prefillEvent?.meetingNo,
    projectName: projectName || undefined,
    projectNo: projectNr || undefined,
    sourceEventId: sourceEventId || undefined,
  }), [prefillEvent?.title, prefillEvent?.date, prefillEvent?.meetingNo, projectName, projectNr, sourceEventId]);

  // Reset / pre-populate on open — only runs once per open, not on every prop change
  useEffect(() => {
    if (open && !initializedRef.current) {
      initializedRef.current = true;
      if (editingNoteId && initialData) {
        const d = coerceMeeting(initialData);
        setData(d);
        setLang(d.language || 'en');
        setStep('form');
      } else {
        const d = newEmptyMeeting('en');
        d.projectNo = projectNr || '';
        d.projectName = projectName;
        if (sourceEventId) d.sourceEventId = sourceEventId;
        // Pre-fill from calendar event if provided
        if (prefillEvent) {
          if (prefillEvent.title) d.meetingTitle = prefillEvent.title;
          if (prefillEvent.date) d.date = prefillEvent.date;
          if (prefillEvent.meetingNo) { d.meetingNo = prefillEvent.meetingNo; d.meetingNoUnverified = false; }
        }
        setData(d);
        setLang('en');
        // Always show the 3-option choose screen — prefill is silently applied to all 3 paths
        setStep('choose');
        setPasteText('');
      }
      setAtlasAnalysis(null);
      setShowAtlas(false);
      setCreatedTasks(new Set());
      setCreatedItemTasks(new Set());
      setNoPrev(false);
      setAnalysisError(null);
      setAnalysisProgress(null);
    } else if (!open) {
      // Reset the guard so the next open gets a fresh init
      initializedRef.current = false;
      // Abandon any in-flight analysis so a late reply cannot become a draft.
      analysisRunRef.current += 1;
    }
  }, [open, editingNoteId, initialData, projectName, projectNr, prefillEvent, sourceEventId]);

  // Sync language into data
  const switchLang = (l: MeetingLanguage) => {
    setLang(l);
    setData(prev => ({ ...prev, language: l }));
  };

  const setField = useCallback(<K extends keyof MeetingMinutesData>(key: K, value: MeetingMinutesData[K]) => {
    setData(prev => ({ ...prev, [key]: value }));
  }, []);

  // ── Attendees ──────────────────────────────────────────────────────────────
  const addAttendee = () => {
    setData(prev => ({
      ...prev,
      attendees: [...prev.attendees, { id: `a-${Date.now()}`, name: '', company: '', email: '', phone: '', present: true }],
    }));
  };
  const updateAttendee = (idx: number, a: MeetingAttendee) => {
    setData(prev => { const next = [...prev.attendees]; next[idx] = a; return { ...prev, attendees: next }; });
  };
  const removeAttendee = (idx: number) => {
    setData(prev => ({ ...prev, attendees: prev.attendees.filter((_, i) => i !== idx) }));
  };

  // ── Items ──────────────────────────────────────────────────────────────────
  const addItem = () => {
    setData(prev => ({
      ...prev,
      items: [...prev.items, { id: `i-${Date.now()}`, itemNo: '', topic: '', content: '', actionBy: '', dateRequired: '', isNew: true }],
    }));
  };
  const updateItem = (idx: number, item: MeetingItem) => {
    setData(prev => { const next = [...prev.items]; next[idx] = item; return { ...prev, items: next }; });
  };
  const removeItem = (idx: number) => {
    setData(prev => ({ ...prev, items: prev.items.filter((_, i) => i !== idx) }));
  };

  // ── Load previous meeting ──────────────────────────────────────────────────
  const loadPreviousMeeting = async () => {
    setStep('loading-prev');
    setLoadingPrev(true);
    setNoPrev(false);
    try {
      const records = (await ipc.meetingMinutes.list(projectId).catch(() => []))
        .slice()
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

      if (records.length === 0) {
        setNoPrev(true);
        setLoadingPrev(false);
        return;
      }

      const prev = recordToMeeting(records[0]);
      if (!prev) {
        toast.error(L.noPrevMeeting, 'The previous meeting record could not be read (corrupt data).');
        setNoPrev(true);
        setLoadingPrev(false);
        return;
      }

      // Pre-populate: carry forward all items, mark isNew=false
      const newData = newEmptyMeeting(prev.language || lang);
      newData.projectNo = prev.projectNo;
      newData.projectName = prev.projectName || projectName;
      newData.meetingTitle = prev.meetingTitle;
      const prevNo = parseInt(prev.meetingNo ?? '', 10);
      newData.meetingNo = !isNaN(prevNo) ? String(prevNo + 1) : '';
      // The +1 is a DERIVED suggestion, not an authoritative number: flag it so
      // the user confirms it rather than trusting an invented sequence.
      newData.meetingNoUnverified = !isNaN(prevNo);
      newData.package = prev.package;
      const prevNr = parseInt(prev.nr || '1', 10);
      newData.nr = String((!isNaN(prevNr) ? prevNr : 1) + 1).padStart(2, '0');
      newData.location = prev.location;
      newData.copiesTo = prev.copiesTo;
      newData.minutedBy = prev.minutedBy;
      // Carry forward attendees
      newData.attendees = prev.attendees.map(a => ({ ...a, id: `a-${Date.now()}-${Math.random()}`, present: true }));
      // Carry forward ALL items as isNew=false (user deletes resolved ones)
      newData.items = prev.items.map(i => ({ ...i, id: `i-${Date.now()}-${Math.random()}`, isNew: false }));

      // Apply calendar prefill overrides: date and optionally title
      if (prefillEvent?.date) newData.date = prefillEvent.date;
      if (prefillEvent?.title) newData.meetingTitle = prefillEvent.title;
      if (sourceEventId) newData.sourceEventId = sourceEventId;

      setData(newData);
      setLang(newData.language);
      setStep('form');
    } catch (e) {
      console.error('[MeetingMinutesDialog] loadPreviousMeeting error:', e);
      toast.error('Villa', 'Could not load previous meeting. Check console for details.');
      setNoPrev(true);
    } finally {
      setLoadingPrev(false);
    }
  };

  // ── AI paste & extract ─────────────────────────────────────────────────────
  const handleAnalyze = async () => {
    if (!pasteText.trim()) { toast.error('Paste text first'); return; }
    // Each run gets an identity; a later run (or a cancel/close) invalidates it.
    const run = analysisRunRef.current + 1;
    analysisRunRef.current = run;
    setAnalyzing(true);
    setAnalysisError(null);
    setAnalysisProgress(null);
    try {
      // Auto-detect language from pasted text and switch UI accordingly
      const detectedName = detectLanguage(pasteText);
      const detectedLang: MeetingLanguage = detectedName === 'Icelandic' ? 'is' : 'en';

      // The ONE orchestration module decides single-pass vs bounded multi-part,
      // validates every part and consolidates deterministically. A truncated,
      // malformed or partial result is REPORTED (visible retry) — never turned
      // into an empty or partial draft.
      const result = await analyzeMeetingMinutes(pasteText, {
        callModel: callAiForMeeting,
        ctx: eventContext,
        language: detectedLang,
        onProgress: (p) => { if (analysisRunRef.current === run) setAnalysisProgress(p); },
        isCancelled: () => analysisRunRef.current !== run,
      });

      // Cancelled or superseded mid-flight: discard silently, write nothing.
      if (analysisRunRef.current !== run) return;

      if (!result.ok) {
        switchLang(detectedLang);
        if (result.code === 'cancelled') return;
        setAnalysisError(result.code);
        toast.error(
          detectedLang === 'is' ? 'Greining tókst ekki' : 'Analysis failed',
          describeExtractionFailure(result.code, detectedLang, result.segment),
        );
        // Stay on the paste step — the text is preserved so the user can retry.
        return;
      }
      switchLang(detectedLang);
      // `result.data` already carries the selected meeting's identity (date,
      // title, project, occurrence key) forced over the extracted content.
      setData(result.data);
      setStep('form');
    } catch (e: any) {
      if (analysisRunRef.current !== run) return;
      const msg = e?.message || String(e) || 'Unknown error';
      toast.error('Analysis failed', msg);
      console.error('[MeetingMinutes] Analysis error:', e);
    } finally {
      if (analysisRunRef.current === run) setAnalyzing(false);
    }
  };

  // Cancel an in-flight analysis: invalidates the run so its reply is discarded.
  const cancelAnalysis = () => {
    analysisRunRef.current += 1;
    setAnalyzing(false);
    setAnalysisProgress(null);
  };

  // ── Atlas analysis (meeting intelligence inline) ───────────────────────────
  const handleAtlasAnalysis = async () => {
    setRunningAtlas(true);
    try {
      const raw = await callAiForMeeting(buildAtlasAnalysisPrompt(data));
      const result = parseJsonObject(raw.text);
      setAtlasAnalysis({
        currentSituation: result.currentSituation || '',
        decisions: result.decisions || [],
        risks: result.risks || [],
        actionItems: result.actionItems || [],
        questionsForNext: result.questionsForNext || [],
      });
      setShowAtlas(true);
    } catch (e: any) {
      toast.error(`Atlas analysis failed: ${e.message}`);
    } finally {
      setRunningAtlas(false);
    }
  };

  const createTaskFromAtlas = async (item: { title: string; assignee?: string; dueDate?: string; priority?: string }, idx: number) => {
    try {
      await tauriAdapter.invoke('task:create', {
        projectId,
        title: item.title,
        status: 'todo',
        priority: item.priority || 'medium',
        ...(item.assignee ? { assignedTo: item.assignee } : {}),
        ...(item.dueDate ? { dueDate: new Date(item.dueDate).getTime() } : {}),
      });
      setCreatedTasks(prev => new Set(prev).add(idx));
      toast.success(`Task created: "${item.title}"`);
    } catch (e: any) { toast.error('Task creation failed: ' + e.message); }
  };

  // Create a task from an agenda item — explicit user action, never automatic
  const createItemTask = async (item: { id: string; topic: string; content?: string; actionBy: string; dateRequired: string; itemNo: string }) => {
    if (!item.topic.trim()) return;
    try {
      const dueMs = item.dateRequired ? new Date(item.dateRequired).getTime() : undefined;
      const meetingRef = meetingNoteTitle({ ...data, language: lang });
      const contentNote = item.content?.trim() ? `\n\n${item.content.trim()}` : '';
      await tauriAdapter.invoke('task:create', {
        projectId,
        title: item.topic.trim(),
        description: `${lang === 'is' ? 'Ábyrgðarmaður' : 'Owner'}: ${item.actionBy}${item.itemNo ? ` (${lang === 'is' ? 'Lið' : 'Item'} ${item.itemNo})` : ''}\n${lang === 'is' ? 'Fundargerð' : 'Meeting'}: ${meetingRef}${contentNote}`,
        status: 'todo',
        priority: 'medium',
        ...(dueMs && !isNaN(dueMs) ? { dueDate: dueMs } : {}),
      });
      setCreatedItemTasks(prev => new Set(prev).add(item.id));
      emitDataChanged({ type: 'task', action: 'create', projectId });
      toast.success(lang === 'is' ? `Verkefni búið til: "${item.topic}"` : `Task created: "${item.topic}"`);
    } catch (e: any) {
      toast.error(lang === 'is' ? 'Tókst ekki að búa til verkefni' : 'Task creation failed', e.message);
    }
  };

  // ── Save ───────────────────────────────────────────────────────────────────
  const handleSave = async () => {
    if (!data.meetingTitle.trim()) { toast.error('Meeting title required'); return; }
    setSaving(true);
    try {
      const finalData: MeetingMinutesData = { ...data, language: lang };
      const title = meetingNoteTitle(finalData);
      const summary = meetingNoteSummary(finalData);

      let savedNoteId = editingNoteId || '';
      if (editingNoteId) {
        // Include projectId so editing a standalone record links it to the project
        await ipc.meetingMinutes.update(editingNoteId, { title, summary, data: finalData, projectId });
      } else {
        const created = await ipc.meetingMinutes.create({ projectId, title, summary, data: finalData });
        savedNoteId = created?.id || '';
      }
      emitDataChanged({ type: 'meeting_minutes', action: editingNoteId ? 'update' : 'create', id: savedNoteId, projectId });

      toast.success(lang === 'is' ? 'Fundargerð vistuð' : 'Meeting minutes saved');
      onOpenChange(false);
      onSaved();
    } catch (e: any) {
      toast.error(`Save failed: ${e.message}`);
    } finally {
      setSaving(false);
    }
  };

  // ── Delete ─────────────────────────────────────────────────────────────────
  const handleDelete = async () => {
    if (!editingNoteId) return;
    setDeleting(true);
    try {
      const removed = await ipc.meetingMinutes.delete(editingNoteId);
      if (!removed) {
        toast.error(lang === 'is' ? 'Engu var breytt — fundargerðin var þegar farin.' : 'Nothing was changed — it was already gone.');
        onOpenChange(false);
        onDeleted?.();
        return;
      }
      emitDataChanged({ type: 'meeting_minutes', action: 'delete', id: editingNoteId, projectId });
      toast.success(lang === 'is' ? 'Fundargerð eytt' : 'Meeting minutes deleted');
      onOpenChange(false);
      onDeleted?.();
    } catch (e: any) {
      toast.error(lang === 'is' ? 'Eyðing mistókst' : 'Delete failed');
    } finally {
      setDeleting(false);
      setDeleteConfirm(false);
    }
  };

  // ── Print ──────────────────────────────────────────────────────────────────
  const handlePrint = () => {
    try {
      const finalData: MeetingMinutesData = { ...data, language: lang };
      const ok = printHtmlReport(buildMeetingMinutesHtml(finalData));
      if (ok) toast.success(lang === 'is' ? 'Sent til prentara' : 'Sent to printer');
      else toast.error('Print failed');
    } catch (e: any) { toast.error(`Print failed: ${e.message}`); }
  };

  const toggleSection = (s: keyof typeof expandedSections) => {
    setExpandedSections(prev => ({ ...prev, [s]: !prev[s] }));
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[900px] max-h-[96vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between pr-6">
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-primary" />
              {editingNoteId ? L.formEditTitle : L.formTitle}
            </DialogTitle>
            {/* IS/EN language toggle */}
            <div className="flex items-center gap-1 border rounded-md overflow-hidden text-xs font-semibold">
              <button
                onClick={() => switchLang('is')}
                className={`px-2.5 py-1 flex items-center gap-1 transition-colors ${lang === 'is' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
              >
                <Globe className="h-3 w-3" />IS
              </button>
              <button
                onClick={() => switchLang('en')}
                className={`px-2.5 py-1 flex items-center gap-1 transition-colors ${lang === 'en' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
              >
                <Globe className="h-3 w-3" />EN
              </button>
            </div>
          </div>
        </DialogHeader>

        {/* ── STEP: CHOOSE INPUT METHOD ───────────────────────────────────── */}
        {step === 'choose' && (
          <div className="grid gap-4 py-2">
            <p className="text-sm text-muted-foreground">{L.chooseTitle}</p>
            <div className="grid grid-cols-3 gap-3">
              {/* Paste & analyze */}
              <button
                onClick={() => setStep('paste')}
                className="flex flex-col items-center gap-3 p-5 rounded-lg border-2 border-border hover:border-primary hover:bg-primary/5 transition-all text-left"
              >
                <Sparkles className="h-8 w-8 text-primary" />
                <div>
                  <div className="font-semibold text-sm">{L.analyzeBtn}</div>
                  <div className="text-xs text-muted-foreground mt-1">{L.pasteInstruction.slice(0, 60)}…</div>
                </div>
              </button>
              {/* Load previous */}
              <button
                onClick={loadPreviousMeeting}
                className="flex flex-col items-center gap-3 p-5 rounded-lg border-2 border-border hover:border-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-950/20 transition-all text-left"
              >
                <RotateCcw className="h-8 w-8 text-indigo-500" />
                <div>
                  <div className="font-semibold text-sm">{L.loadPrevBtn}</div>
                  <div className="text-xs text-muted-foreground mt-1">{L.loadPrevDesc.slice(0, 60)}…</div>
                </div>
              </button>
              {/* Blank form */}
              <button
                onClick={() => setStep('form')}
                className="flex flex-col items-center gap-3 p-5 rounded-lg border-2 border-border hover:border-gray-400 hover:bg-muted transition-all text-left"
              >
                <FileText className="h-8 w-8 text-muted-foreground" />
                <div>
                  <div className="font-semibold text-sm">{L.blankBtn}</div>
                  <div className="text-xs text-muted-foreground mt-1">{lang === 'is' ? 'Byrja með tómt eyðublað' : 'Start with an empty form'}</div>
                </div>
              </button>
            </div>
          </div>
        )}

        {/* ── STEP: LOADING PREVIOUS ─────────────────────────────────────── */}
        {step === 'loading-prev' && (
          <div className="flex flex-col items-center justify-center py-12 gap-4">
            {loadingPrev ? (
              <>
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-sm text-muted-foreground">{L.loadingPrev}</p>
              </>
            ) : noPrev ? (
              <>
                <AlertTriangle className="h-8 w-8 text-amber-500" />
                <p className="text-sm text-amber-700 dark:text-amber-400">{L.noPrevMeeting}</p>
                <Button variant="outline" onClick={() => setStep('choose')}>← {lang === 'is' ? 'Til baka' : 'Back'}</Button>
              </>
            ) : null}
          </div>
        )}

        {/* ── STEP: PASTE ────────────────────────────────────────────────── */}
        {step === 'paste' && (
          <div className="grid gap-4 py-2">
            <p className="text-sm text-muted-foreground">{L.pasteInstruction}</p>
            <div className="grid gap-1.5">
              <Label>{L.pasteLabel}</Label>
              <Textarea
                value={pasteText}
                onChange={e => setPasteText(e.target.value)}
                rows={12}
                placeholder={L.pastePlaceholder}
                className="text-sm font-mono resize-none"
              />
            </div>
            {analysisError && (
              <div className="rounded border border-destructive/40 bg-destructive/5 p-2.5 text-xs">
                <p className="font-medium text-destructive">
                  {lang === 'is' ? 'Greining tókst ekki' : 'Analysis failed'}
                </p>
                <p className="text-muted-foreground mt-0.5">
                  {describeExtractionFailure(analysisError, lang)}
                </p>
              </div>
            )}
            {analyzing && analysisProgress && analysisProgress.total > 1 && (
              <div className="rounded border border-primary/30 bg-primary/5 p-2.5 text-xs space-y-1.5">
                <p className="font-medium flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {L.analyzingParts.replace('{{done}}', String(analysisProgress.done)).replace('{{total}}', String(analysisProgress.total))}
                </p>
                <div className="h-1.5 w-full rounded bg-muted overflow-hidden">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{ width: `${Math.round((analysisProgress.done / analysisProgress.total) * 100)}%` }}
                  />
                </div>
                <p className="text-muted-foreground">{L.multipartNote.replace('{{total}}', String(analysisProgress.total))}</p>
              </div>
            )}
            <div className="flex gap-2">
              <Button onClick={handleAnalyze} disabled={analyzing || !pasteText.trim()} className="gap-1.5">
                {analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {analyzing
                  ? (analysisProgress && analysisProgress.total > 1
                      ? L.analyzingParts.replace('{{done}}', String(analysisProgress.done)).replace('{{total}}', String(analysisProgress.total))
                      : L.analyzingBtn)
                  : L.analyzeBtn}
              </Button>
              {analyzing ? (
                <Button variant="outline" onClick={cancelAnalysis}>{L.cancelAnalysisBtn}</Button>
              ) : (
                <>
                  <Button variant="outline" onClick={() => setStep('form')}>{L.fillManualBtn}</Button>
                  <Button variant="ghost" onClick={() => setStep('choose')}>{L.backBtn}</Button>
                </>
              )}
            </div>
          </div>
        )}

        {/* ── STEP: FORM ─────────────────────────────────────────────────── */}
        {step === 'form' && (
          <div className="grid gap-5 py-2">

            {/* ── Section: Meeting Information ─────────────────────────── */}
            <section>
              <button
                className="flex items-center gap-2 w-full text-left mb-3 pb-1 border-b"
                onClick={() => toggleSection('header')}
              >
                {expandedSections.header ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
                <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{L.sectionHeader}</h3>
              </button>
              {expandedSections.header && (
                <div className="grid gap-3">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="grid gap-1.5">
                      <Label>{L.projectNo}</Label>
                      <Input value={data.projectNo} onChange={e => setField('projectNo', e.target.value)} placeholder="19237-004" />
                    </div>
                    <div className="grid gap-1.5 col-span-2">
                      <Label>{L.projectName}</Label>
                      <Input value={data.projectName} onChange={e => setField('projectName', e.target.value)} placeholder={projectName} />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="grid gap-1.5 col-span-2">
                      <Label>{L.meetingTitle}</Label>
                      <Input value={data.meetingTitle} onChange={e => setField('meetingTitle', e.target.value)} placeholder="COORDINATION MEETING" />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>{L.meetingNo}</Label>
                      <Input
                        value={data.meetingNo}
                        onChange={e => setData(prev => ({ ...prev, meetingNo: e.target.value, meetingNoUnverified: false }))}
                        placeholder="003"
                      />
                      {data.meetingNoUnverified && (
                        <p className="text-[10px] text-amber-600 dark:text-amber-400 flex items-center gap-1">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          {lang === 'is'
                            ? 'Óstaðfest — fundarnúmer lesið úr textanum. Athugaðu það.'
                            : 'Unverified — number read from the text. Please check it.'}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-3">
                    <div className="grid gap-1.5">
                      <Label>{L.date}</Label>
                      <Input type="date" value={data.date} onChange={e => setField('date', e.target.value)} />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>{L.package}</Label>
                      <Input value={data.package} onChange={e => setField('package', e.target.value)} placeholder="General" />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>{L.nr}</Label>
                      <Input value={data.nr} onChange={e => setField('nr', e.target.value)} placeholder="01" />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>{L.location}</Label>
                      <Input value={data.location} onChange={e => setField('location', e.target.value)} placeholder="Teams Meeting" />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="grid gap-1.5">
                      <Label>{L.meetingTime} ({L.from})</Label>
                      <Input type="time" value={data.timeStart} onChange={e => setField('timeStart', e.target.value)} />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>{L.meetingTime} ({L.to})</Label>
                      <Input type="time" value={data.timeEnd} onChange={e => setField('timeEnd', e.target.value)} />
                    </div>
                  </div>
                  <div className="grid gap-1.5">
                    <Label>{L.copiesTo}</Label>
                    <Input value={data.copiesTo} onChange={e => setField('copiesTo', e.target.value)} placeholder="Persons called" />
                  </div>
                </div>
              )}
            </section>

            {/* ── Section: Attendees ───────────────────────────────────── */}
            <section>
              <div className="flex items-center justify-between mb-3 pb-1 border-b">
                <button className="flex items-center gap-2 text-left" onClick={() => toggleSection('attendees')}>
                  {expandedSections.attendees ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
                  <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5" />{L.sectionAttendees} ({data.attendees.length})
                  </h3>
                </button>
                {expandedSections.attendees && (
                  <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={addAttendee}>
                    <Plus className="h-3.5 w-3.5" />{L.addAttendeeBtn}
                  </Button>
                )}
              </div>
              {expandedSections.attendees && (
                data.attendees.length === 0 ? (
                  <div className="flex items-center justify-center py-4 border border-dashed rounded-lg text-muted-foreground text-sm gap-2">
                    <Users className="h-4 w-4" />
                    <Button type="button" variant="outline" size="sm" className="gap-1" onClick={addAttendee}>
                      <Plus className="h-3.5 w-3.5" />{L.addAttendeeBtn}
                    </Button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-xs text-muted-foreground uppercase">
                          <th className="text-left pb-1.5 pr-2">{L.name}</th>
                          <th className="text-left pb-1.5 pr-2">{L.company}</th>
                          <th className="text-left pb-1.5 pr-2">{L.email}</th>
                          <th className="text-left pb-1.5 pr-2 w-28">{L.phone}</th>
                          <th className="text-center pb-1.5 pr-2 w-16">{L.present}</th>
                          <th className="w-8"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.attendees.map((a, idx) => (
                          <tr key={a.id} className="border-b border-border/40 group">
                            <td className="pr-2 py-1">
                              <Input value={a.name} onChange={e => updateAttendee(idx, { ...a, name: e.target.value })} className="h-7 text-xs" placeholder="Name" />
                            </td>
                            <td className="pr-2 py-1">
                              <Input value={a.company} onChange={e => updateAttendee(idx, { ...a, company: e.target.value })} className="h-7 text-xs" placeholder="Company" />
                            </td>
                            <td className="pr-2 py-1">
                              <Input value={a.email} onChange={e => updateAttendee(idx, { ...a, email: e.target.value })} className="h-7 text-xs" placeholder="email@example.com" type="email" />
                            </td>
                            <td className="pr-2 py-1">
                              <Input value={a.phone} onChange={e => updateAttendee(idx, { ...a, phone: e.target.value })} className="h-7 text-xs" placeholder="+354 xxx xxxx" />
                            </td>
                            <td className="py-1 text-center">
                              <button
                                type="button"
                                onClick={() => updateAttendee(idx, { ...a, present: !a.present })}
                                className={`w-7 h-7 rounded flex items-center justify-center text-xs font-bold transition-colors ${a.present ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' : 'bg-muted text-muted-foreground'}`}
                                title={a.present ? L.presentLabel : L.absentLabel}
                              >
                                {a.present ? '✓' : '—'}
                              </button>
                            </td>
                            <td className="py-1">
                              <Button type="button" variant="ghost" size="icon" className="h-6 w-6 text-muted-foreground hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity" onClick={() => removeAttendee(idx)}>
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              )}
            </section>

            {/* ── Section: Meeting Items ───────────────────────────────── */}
            <section>
              <div className="flex items-center justify-between mb-3 pb-1 border-b">
                <button className="flex items-center gap-2 text-left" onClick={() => toggleSection('items')}>
                  {expandedSections.items ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
                  <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
                    <List className="h-3.5 w-3.5" />{L.sectionItems} ({data.items.length})
                  </h3>
                </button>
                {expandedSections.items && (
                  <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={addItem}>
                    <Plus className="h-3.5 w-3.5" />{L.addItemBtn}
                  </Button>
                )}
              </div>
              {expandedSections.items && (
                data.items.length === 0 ? (
                  <div className="flex items-center justify-center py-4 border border-dashed rounded-lg text-muted-foreground text-sm gap-2">
                    <List className="h-4 w-4" />
                    <Button type="button" variant="outline" size="sm" className="gap-1" onClick={addItem}>
                      <Plus className="h-3.5 w-3.5" />{L.addItemBtn}
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {data.items.map((item, idx) => (
                      <div key={item.id} className={`border rounded-lg p-3 group transition-colors ${item.isNew ? 'border-blue-200 bg-blue-50/30 dark:border-blue-800 dark:bg-blue-950/10' : 'border-border bg-muted/10'}`}>
                        <div className="flex items-center gap-2 mb-2">
                          <Input
                            value={item.itemNo}
                            onChange={e => updateItem(idx, { ...item, itemNo: e.target.value })}
                            className="h-7 text-xs w-20 font-mono font-semibold"
                            placeholder="1.2.1"
                          />
                          {/* isNew toggle */}
                          <button
                            type="button"
                            onClick={() => updateItem(idx, { ...item, isNew: !item.isNew })}
                            className={`px-2 py-0.5 rounded text-xs font-bold transition-colors ${item.isNew ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300' : 'bg-muted text-muted-foreground italic'}`}
                            title={item.isNew ? L.isNewLabel : L.isCarriedLabel}
                          >
                            {item.isNew ? L.isNewLabel : L.isCarriedLabel}
                          </button>
                          <div className="flex-1" />
                          {/* Per-item task creation — explicit, never automatic */}
                          {item.actionBy?.trim() && item.topic?.trim() && (
                            createdItemTasks.has(item.id) ? (
                              <span className="flex items-center gap-1 text-[10px] text-emerald-500 font-medium px-1.5">
                                <CheckCircle2 className="h-3 w-3" />
                                {lang === 'is' ? 'Verkefni' : 'Task'}
                              </span>
                            ) : (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-6 px-1.5 text-[10px] text-muted-foreground hover:text-primary gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                                title={lang === 'is' ? 'Búa til verkefni úr þessum lið' : 'Create task from this item'}
                                onClick={() => createItemTask(item)}
                              >
                                <ClipboardCheck className="h-3 w-3" />
                                {lang === 'is' ? '→ Verkefni' : '→ Task'}
                              </Button>
                            )
                          )}
                          <Button type="button" variant="ghost" size="icon" className="h-6 w-6 text-muted-foreground hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity" onClick={() => removeItem(idx)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                        <Textarea
                          value={item.topic}
                          onChange={e => updateItem(idx, { ...item, topic: e.target.value })}
                          rows={1}
                          placeholder={L.topicConclusion}
                          className={`text-xs resize-none mb-1.5 ${item.isNew ? 'text-blue-700 dark:text-blue-300 font-medium' : 'italic text-muted-foreground'}`}
                        />
                        {/* Content — full bullet-point detail for this section */}
                        <Textarea
                          value={item.content}
                          onChange={e => updateItem(idx, { ...item, content: e.target.value })}
                          rows={item.content?.trim() ? Math.min(8, (item.content.split('\n').length + 1)) : 2}
                          placeholder={lang === 'is' ? 'Efni — allt sem gerðist undir þessum lið (bullet points, ákvarðanir, athugasemdir)…' : 'Detail — all bullet points, decisions and observations for this item…'}
                          className="text-xs resize-none mb-2 text-foreground/80 bg-muted/20 border-dashed"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <div className="grid gap-1">
                            <Label className="text-xs">{L.actionBy}</Label>
                            <Input value={item.actionBy} onChange={e => updateItem(idx, { ...item, actionBy: e.target.value })} className="h-7 text-xs" placeholder={lang === 'is' ? 'Nafn / Stofnun' : 'Name / Organisation'} />
                          </div>
                          <div className="grid gap-1">
                            <Label className="text-xs">{L.dateRequired}</Label>
                            <Input value={item.dateRequired} onChange={e => updateItem(idx, { ...item, dateRequired: e.target.value })} className="h-7 text-xs" placeholder="YYYY-MM-DD" />
                          </div>
                        </div>
                      </div>
                    ))}
                    <Button type="button" variant="outline" size="sm" className="w-full gap-1 text-xs mt-1" onClick={addItem}>
                      <Plus className="h-3.5 w-3.5" />{L.addItemBtn}
                    </Button>
                  </div>
                )
              )}
            </section>

            {/* ── Section: Meeting Close ───────────────────────────────── */}
            <section>
              <button
                className="flex items-center gap-2 w-full text-left mb-3 pb-1 border-b"
                onClick={() => toggleSection('footer')}
              >
                {expandedSections.footer ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
                <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{L.sectionFooter}</h3>
              </button>
              {expandedSections.footer && (
                <div className="grid gap-3">
                  <div className="grid gap-1.5">
                    <Label>{L.attachments}</Label>
                    <Input value={data.attachments} onChange={e => setField('attachments', e.target.value)} placeholder={lang === 'is' ? 'Fylgiskjöl…' : 'Attachments…'} />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="grid gap-1.5">
                      <Label>{L.meetingEnded}</Label>
                      <Input type="time" value={data.meetingEnded} onChange={e => setField('meetingEnded', e.target.value)} />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>{L.nextMeeting}</Label>
                      <Input value={data.nextMeeting} onChange={e => setField('nextMeeting', e.target.value)} placeholder={lang === 'is' ? 'Dagsetning / lýsing' : 'Date / description'} />
                    </div>
                  </div>
                  <div className="grid gap-1.5">
                    <Label>{L.minutedBy}</Label>
                    <Input value={data.minutedBy} onChange={e => setField('minutedBy', e.target.value)} placeholder={lang === 'is' ? 'Nafn fundarritara' : 'Recorder name'} />
                  </div>
                </div>
              )}
            </section>

            {/* ── Atlas Analysis panel ─────────────────────────────────── */}
            {showAtlas && atlasAnalysis && (
              <section className="border rounded-lg p-4 bg-indigo-50/40 dark:bg-indigo-950/20 border-indigo-200 dark:border-indigo-800">
                <div className="flex items-center gap-2 mb-3">
                  <Brain className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                  <span className="font-semibold text-sm text-indigo-700 dark:text-indigo-300">{lang === 'is' ? 'Atlas greining' : 'Atlas Analysis'}</span>
                  <Button type="button" variant="ghost" size="sm" className="ml-auto h-6 px-2 text-xs" onClick={() => setShowAtlas(false)}>
                    {lang === 'is' ? 'Loka' : 'Close'}
                  </Button>
                </div>
                {atlasAnalysis.currentSituation && (
                  <div className="mb-3 text-sm bg-white dark:bg-background border rounded p-2.5">{atlasAnalysis.currentSituation}</div>
                )}
                {atlasAnalysis.actionItems.length > 0 && (
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400 mb-1.5">
                      {lang === 'is' ? 'Aðgerðaatriði' : 'Action Items'}
                    </div>
                    <div className="space-y-1.5">
                      {atlasAnalysis.actionItems.map((item, i) => (
                        <div key={i} className={`flex items-center gap-2 text-sm rounded px-2 py-1 bg-white dark:bg-background border ${createdTasks.has(i) ? 'opacity-50' : ''}`}>
                          <div className="flex-1 min-w-0">
                            <span className={createdTasks.has(i) ? 'line-through text-muted-foreground' : ''}>{item.title}</span>
                            <div className="flex gap-2 text-xs text-muted-foreground mt-0.5">
                              {item.assignee && <span className="flex items-center gap-0.5"><User className="h-3 w-3" />{item.assignee}</span>}
                              {item.dueDate && <span className="flex items-center gap-0.5"><CalendarDays className="h-3 w-3" />{item.dueDate}</span>}
                            </div>
                          </div>
                          <Button size="sm" variant={createdTasks.has(i) ? 'outline' : 'default'} className="h-6 px-2 text-xs shrink-0" disabled={createdTasks.has(i)} onClick={() => createTaskFromAtlas(item, i)}>
                            {createdTasks.has(i) ? <CheckCircle2 className="h-3 w-3 text-green-500" /> : <Plus className="h-3 w-3" />}
                            {createdTasks.has(i) ? (lang === 'is' ? 'Búið' : 'Created') : (lang === 'is' ? 'Búa til verk' : 'Create Task')}
                          </Button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {atlasAnalysis.risks.length > 0 && (
                  <div className="mt-3">
                    <div className="text-xs font-semibold uppercase tracking-wide text-red-600 dark:text-red-400 mb-1">
                      {lang === 'is' ? 'Áhættur' : 'Risks'}
                    </div>
                    <ul className="space-y-1 text-sm">
                      {atlasAnalysis.risks.map((r, i) => (
                        <li key={i} className="flex items-start gap-1.5"><AlertTriangle className="h-3.5 w-3.5 text-red-500 mt-0.5 shrink-0" />{r}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {atlasAnalysis.questionsForNext.length > 0 && (
                  <div className="mt-3">
                    <div className="text-xs font-semibold uppercase tracking-wide text-purple-600 dark:text-purple-400 mb-1">
                      {lang === 'is' ? 'Spurningar á næsta fund' : 'Questions for Next Meeting'}
                    </div>
                    <ul className="space-y-1 text-sm">
                      {atlasAnalysis.questionsForNext.map((q, i) => (
                        <li key={i} className="flex items-start gap-1.5"><Clock className="h-3.5 w-3.5 text-purple-500 mt-0.5 shrink-0" />{q}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            )}

          </div>
        )}

        {/* ── Footer ─────────────────────────────────────────────────────────── */}
        {step === 'form' && (
          <DialogFooter className="flex-col sm:flex-row gap-2 mt-2">
            {editingNoteId ? (
              <Button
                type="button"
                variant="ghost"
                className="mr-auto gap-1.5 text-destructive hover:text-destructive hover:bg-destructive/10"
                onClick={() => setDeleteConfirm(true)}
                disabled={deleting || saving}
              >
                <Trash2 className="h-4 w-4" />
                {lang === 'is' ? 'Eyða' : 'Delete'}
              </Button>
            ) : (
              <Button type="button" variant="outline" onClick={() => setStep('choose')} className="mr-auto">
                {L.backBtn}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={handleAtlasAnalysis} disabled={runningAtlas} className="gap-1.5">
              {runningAtlas ? <Loader2 className="h-4 w-4 animate-spin" /> : <Brain className="h-4 w-4" />}
              {runningAtlas ? (lang === 'is' ? 'Greinir…' : 'Analyzing…') : L.atlasBtn}
            </Button>
            <Button type="button" variant="outline" onClick={handlePrint} className="gap-1.5">
              <Printer className="h-4 w-4" />{L.printBtn}
            </Button>
            <Button type="button" onClick={handleSave} disabled={saving || !data.meetingTitle.trim()} className="gap-1.5">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
              {saving ? L.savingBtn : editingNoteId ? L.saveEditBtn : L.saveBtn}
            </Button>
          </DialogFooter>
        )}

        <ConfirmDialog
          open={deleteConfirm}
          onOpenChange={setDeleteConfirm}
          title={lang === 'is' ? 'Eyða fundargerð?' : 'Delete meeting minutes?'}
          description={lang === 'is'
            ? `Ertu viss um að þú viljir eyða "${data.meetingTitle || 'þessari fundargerð'}"? Þetta er ekki afturkræft.`
            : `Delete "${data.meetingTitle || 'these meeting minutes'}"? This cannot be undone.`
          }
          confirmText={lang === 'is' ? 'Eyða' : 'Delete'}
          variant="destructive"
          loading={deleting}
          onConfirm={handleDelete}
        />
      </DialogContent>
    </Dialog>
  );
}

export default MeetingMinutesDialog;
