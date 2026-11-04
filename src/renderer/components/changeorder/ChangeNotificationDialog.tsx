/**
 * ChangeNotificationDialog
 * "Tilkynning um breytingu í verkefni" — Verkís format
 *
 * Step 1 — Paste text + project, click Greina → AI fills form
 * Step 2 — Review / edit every field, then Save or Print
 */

import { useState, useEffect, useCallback } from 'react';
import { Sparkles, Plus, Trash2, Printer, Loader2, FileCheck, Globe, FileText } from 'lucide-react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '../ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../ui/select';
import { useToast } from '../ui/toast';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { emitDataChanged } from '../../lib/toolExecutor';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
} from '../../lib/featureCloudConsent';
import { MODELS } from '../../lib/models';
import { printHtmlReport } from '../../lib/exportUtils';
import { detectLanguage } from '../../lib/catchup/languageDetector';
import { buildChangeNotificationHtml } from './ChangeNotificationPrint';
import { exportChangeNotificationDocx } from './ChangeNotificationDocx';
import {
  newEmptyData,
  computeTotals,
  formatIsk,
  getTilkynningLabels,
  type ChangeNotificationData,
  type CostLine,
  type CostLineType,
  type TilkynningLanguage,
} from './changeNotificationTypes';
import type { Project } from '@/shared/types';
import type { CoStatus } from '../../pages/ChangeOrderRegister';
import { cloudEnabled } from '../../lib/aiRouting';

// Tilkynning records live in the change_orders table, so they carry the same
// status enum as manual change orders. Icelandic labels for the form select.
const STATUS_LABELS: Record<CoStatus, string> = {
  draft: 'Drög',
  submitted: 'Sent',
  under_review: 'Í yfirferð',
  approved: 'Samþykkt',
  rejected: 'Hafnað',
  withdrawn: 'Afturkallað',
};

// ── AI helpers ─────────────────────────────────────────────────────────────────

const ANALYSIS_TIMEOUT_MS = 60_000;

function buildAnalysisPrompt(text: string, detectedLang: string): string {
  const langInstruction = detectedLang !== 'en'
    ? `The source text is in language "${detectedLang}". Preserve all Icelandic (or other language) text exactly as written in string fields.`
    : '';

  return `Analyze the following "Tilkynning um breytingu í verkefni" (Project Change Notification) text and extract all structured data into the JSON schema below.

${langInstruction}

Return ONLY valid JSON, no explanation, no markdown fences.

JSON schema (all fields required, use empty string "" for missing text fields, 0 for missing numbers, [] for missing arrays):
{
  "verknumer": "string — project number",
  "dagsetning": "string — date in YYYY-MM-DD format",
  "verkheiti": "string — project name",
  "verkhluti": "string — work portion/phase",
  "tilkynningNr": "string — notification number e.g. '30'",
  "utgafaNr": "string — issue/edition number e.g. '00'",
  "verkkaupi": "string — client organisation",
  "verkefnisstjoriVerkkaupa": "string — client PM name",
  "verkefnisstjoriVerkis": "string — Verkís PM name and initials",
  "dreifing": "string — distribution list",
  "sentAGrunvelli": "string — sent based on (e.g. 'Skilmála samnings' or 'ÍST 35:2018')",
  "heitiBreytingar": "string — change title",
  "forsendurBreytingar": "string — reason for change",
  "tegund": "string — type of change (Viðbótaverk / Breytingaverk / etc.)",
  "ahrifA": "string — affects (Þóknun / Framvindu / etc.)",
  "lysingBreytingar": "string — full change description",
  "linur": [
    {
      "verkþattur": "string — work item title",
      "lysing": "string — detailed description / sub-tasks",
      "timar": number,
      "timagjald": number
    }
  ],
  "vskProsenta": number,
  "tilvísanir": "string — references",
  "ahrifThokun": "string — cost/fee impact",
  "ahrifFramvinda": "string — schedule/progress impact",
  "ahrifAfurdir": "string — deliverables impact",
  "ahrifOryggi": "string — safety impact",
  "ahrifAnnad": "string — other impact",
  "lysingAgerda": "string — description of actions",
  "undirskriftVerkis": "string — Verkís signatory name and title"
}

SOURCE TEXT:
${text}`;
}

async function callAiForTilkynning(
  prompt: string,
  context: { projectId?: string | null; projectName?: string } = {}
): Promise<string> {
  const useCloud = cloudEnabled();

  const systemPrompt = 'You are a JSON-only extraction AI. Return only valid JSON, nothing else.';

  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new DOMException('Aborted', 'AbortError')), ANALYSIS_TIMEOUT_MS)
  );

  if (useCloud) {
    // P1-02: the pasted source text is project content. It leaves the machine
    // only under the ONE feature consent grant, bound to this dialog's project
    // and the exact provider/model/endpoint set.
    const gate = await authorizeFeatureCloudDispatch({
      feature: 'change_notification',
      subjectId: context.projectId ?? 'change-notification',
      projectId: context.projectId ?? null,
      projectName: context.projectName,
      surface: 'interactive',
      content: prompt,
      payload: [{ role: 'user', content: prompt }],
    });
    if (!gate.allowed) throw new Error(gate.notice);
    const result = await Promise.race([
      featureCloudService(gate).chat(prompt, systemPrompt, { temperature: 0.1, maxTokens: 4096, tools: [] }),
      timeout,
    ]);
    const text = result.response;
    if (!text) throw new Error('Cloud model returned empty response');
    return text;
  }

  // Local: Tauri IPC → Rust reqwest → Ollama (avoids WebView2 CORS block)
  const body = {
    model: MODELS.foreground,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: prompt },
    ],
    stream: false,
    think: false,
    options: { temperature: 0.1, num_predict: 4096 },
  };

  const data = await Promise.race([
    tauriAdapter.invoke('ai:ollama_request', { method: 'POST', endpoint: '/api/chat', body }) as Promise<any>,
    timeout,
  ]);

  if (!data) throw new Error('No response from Ollama');
  if (data.error) throw new Error(`Ollama error: ${data.error}`);
  return data?.message?.content || '';
}

function parseExtracted(raw: string): Partial<ChangeNotificationData> {
  // Strip <think> blocks and markdown code fences
  let s = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('No JSON found in AI response');
  return JSON.parse(s.slice(start, end + 1));
}

function mergeExtracted(base: ChangeNotificationData, extracted: Partial<ChangeNotificationData>): ChangeNotificationData {
  const merged = { ...base };
  const str = (v: any, fallback = '') => (typeof v === 'string' && v.trim() ? v.trim() : fallback);
  const num = (v: any, fallback = 0) => (typeof v === 'number' && isFinite(v) ? v : fallback);

  merged.verknumer               = str(extracted.verknumer);
  merged.dagsetning              = str(extracted.dagsetning) || base.dagsetning;
  merged.verkheiti               = str(extracted.verkheiti);
  merged.verkhluti               = str(extracted.verkhluti);
  merged.tilkynningNr            = str(extracted.tilkynningNr);
  merged.utgafaNr                = str(extracted.utgafaNr, '00');
  merged.verkkaupi               = str(extracted.verkkaupi);
  merged.verkefnisstjoriVerkkaupa = str(extracted.verkefnisstjoriVerkkaupa);
  merged.verkefnisstjoriVerkis    = str(extracted.verkefnisstjoriVerkis);
  merged.dreifing                = str(extracted.dreifing, 'Verkís');
  merged.sentAGrunvelli          = str(extracted.sentAGrunvelli, 'Skilmála samnings');
  merged.heitiBreytingar         = str(extracted.heitiBreytingar);
  merged.forsendurBreytingar     = str(extracted.forsendurBreytingar, 'Breyting að ósk verkkaupa');
  merged.tegund                  = str(extracted.tegund, 'Viðbótaverk');
  merged.ahrifA                  = str(extracted.ahrifA, 'Þóknun');
  merged.lysingBreytingar        = str(extracted.lysingBreytingar);
  merged.vskProsenta             = num(extracted.vskProsenta, 24);
  merged.tilvísanir              = str(extracted.tilvísanir);
  merged.ahrifThokun             = str(extracted.ahrifThokun);
  merged.ahrifFramvinda          = str(extracted.ahrifFramvinda);
  merged.ahrifAfurdir            = str(extracted.ahrifAfurdir);
  merged.ahrifOryggi             = str(extracted.ahrifOryggi);
  merged.ahrifAnnad              = str(extracted.ahrifAnnad);
  merged.lysingAgerda            = str(extracted.lysingAgerda);
  merged.undirskriftVerkis       = str(extracted.undirskriftVerkis);

  if (Array.isArray(extracted.linur) && extracted.linur.length > 0) {
    merged.linur = extracted.linur.map((l: any, i) => {
      const ltype: CostLineType = l.lineType === 'cost' ? 'cost' : 'hours';
      const t = num(l.timar), r = num(l.timagjald);
      const k = ltype === 'cost' ? num(l.kostnadur) : t * r;
      return { id: `l-${Date.now()}-${i}`, lineType: ltype, verkþattur: str(l.verkþattur) || str(l['verkþattur']), lysing: str(l.lysing), timar: t, timagjald: r, kostnadur: k };
    });
  }

  return merged;
}

// ── Cost Line Row component ────────────────────────────────────────────────────

interface CostLineRowProps {
  line: CostLine;
  onChange: (l: CostLine) => void;
  onRemove: () => void;
}

function CostLineRow({ line, onChange, onRemove }: CostLineRowProps) {
  const update = (field: keyof CostLine, value: string | number) => {
    const updated = { ...line, [field]: value };
    if (line.lineType !== 'cost' && (field === 'timar' || field === 'timagjald')) {
      updated.kostnadur = Number(updated.timar) * Number(updated.timagjald);
    }
    onChange(updated);
  };

  const isCost = line.lineType === 'cost';

  return (
    <tr className="border-b border-border/50 group">
      {/* Type badge */}
      <td className="pr-1 py-1.5 w-6">
        <span
          className={`inline-block rounded text-[9px] font-bold px-1 py-0.5 ${isCost ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'}`}
          title={isCost ? 'Kostnaðarlína' : 'Tímalína'}
        >
          {isCost ? 'kr' : 'h'}
        </span>
      </td>
      <td className="pr-2 py-1.5">
        <Input
          value={line.verkþattur}
          onChange={e => update('verkþattur', e.target.value)}
          className="h-7 text-xs"
          placeholder="Verkþáttur"
        />
      </td>
      <td className="pr-2 py-1.5">
        <Textarea
          value={line.lysing}
          onChange={e => update('lysing', e.target.value)}
          className="min-h-[28px] text-xs resize-none"
          rows={1}
          placeholder="Lýsing"
        />
      </td>
      {isCost ? (
        /* Cost line: span hours+rate columns, show direct amount input */
        <>
          <td colSpan={2} className="pr-2 py-1.5 text-xs text-muted-foreground text-center align-middle">
            —
          </td>
          <td className="py-1.5 w-28 pr-2">
            <Input
              type="number"
              value={line.kostnadur}
              onChange={e => update('kostnadur', parseFloat(e.target.value) || 0)}
              className="h-7 text-xs text-right"
              min={0}
              placeholder="0"
            />
          </td>
        </>
      ) : (
        /* Hours line: tímar × tímagjald = kostnaður */
        <>
          <td className="pr-2 py-1.5 w-20">
            <Input
              type="number"
              value={line.timar}
              onChange={e => update('timar', parseFloat(e.target.value) || 0)}
              className="h-7 text-xs text-right"
              min={0}
            />
          </td>
          <td className="pr-2 py-1.5 w-28">
            <Input
              type="number"
              value={line.timagjald}
              onChange={e => update('timagjald', parseFloat(e.target.value) || 0)}
              className="h-7 text-xs text-right"
              min={0}
            />
          </td>
          <td className="py-1.5 w-28 text-right text-xs font-medium pr-2">
            {formatIsk(line.timar * line.timagjald)}
          </td>
        </>
      )}
      <td className="py-1.5 w-8">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-6 w-6 text-muted-foreground hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity"
          onClick={onRemove}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </td>
    </tr>
  );
}

// ── Dialog ────────────────────────────────────────────────────────────────────

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  projects: Project[];
  defaultProjectId?: string;
  onSaved: () => void;
  editingId?: string;
  initialData?: ChangeNotificationData;
  initialStatus?: CoStatus;
}

type Step = 'paste' | 'form';

export function ChangeNotificationDialog({ open, onOpenChange, projects, defaultProjectId, onSaved, editingId, initialData, initialStatus }: Props) {
  const toast = useToast();
  const [step, setStep] = useState<Step>('paste');
  const [pasteText, setPasteText] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exportingWord, setExportingWord] = useState(false);
  const [status, setStatus] = useState<CoStatus>('submitted');
  const [data, setData] = useState<ChangeNotificationData>(newEmptyData());

  // Reset on open
  useEffect(() => {
    if (open) {
      if (editingId && initialData) {
        setStep('form');
        setSelectedProjectId(defaultProjectId || projects[0]?.id || '');
        setData(initialData);
        setStatus(initialStatus || 'submitted');
      } else {
        setStep('paste');
        setPasteText('');
        setStatus('submitted');
        const pid = defaultProjectId || projects[0]?.id || '';
        setSelectedProjectId(pid);
        // Pre-populate project number and name from the linked project
        const proj = projects.find(p => p.id === pid);
        const empty = newEmptyData();
        if (proj) {
          empty.verknumer = (proj as any).projectNr || '';
          empty.verkheiti = proj.name || '';
        }
        setData(empty);
      }
    }
  }, [open, defaultProjectId, projects, editingId, initialData, initialStatus]);

  // ── Field update helpers ───────────────────────────────────────────────────

  const setField = useCallback(<K extends keyof ChangeNotificationData>(
    key: K,
    value: ChangeNotificationData[K]
  ) => {
    setData(prev => ({ ...prev, [key]: value }));
  }, []);

  // ── Cost lines ─────────────────────────────────────────────────────────────

  const addLine = (type: CostLineType = 'hours') => {
    setData(prev => ({
      ...prev,
      linur: [...prev.linur, { id: `l-${Date.now()}`, lineType: type, verkþattur: '', lysing: '', timar: 0, timagjald: 0, kostnadur: 0 }],
    }));
  };

  const updateLine = (idx: number, line: CostLine) => {
    setData(prev => {
      const next = [...prev.linur];
      next[idx] = line;
      return { ...prev, linur: next };
    });
  };

  const removeLine = (idx: number) => {
    setData(prev => ({ ...prev, linur: prev.linur.filter((_, i) => i !== idx) }));
  };

  // ── Analyze ───────────────────────────────────────────────────────────────

  const handleAnalyze = async () => {
    if (!pasteText.trim()) { toast.error('Paste document text first'); return; }
    setAnalyzing(true);
    try {
      const lang = detectLanguage(pasteText);
      const prompt = buildAnalysisPrompt(pasteText, lang);
      const raw = await callAiForTilkynning(prompt, {
        projectId: selectedProjectId || null,
        projectName: projects.find((p) => p.id === selectedProjectId)?.name,
      });
      const extracted = parseExtracted(raw);
      const filled = mergeExtracted(newEmptyData(), extracted);
      setData(filled);
      setStep('form');
    } catch (err: any) {
      console.error('[ChangeNotificationDialog] analysis error:', err);
      toast.error(`Analysis failed: ${err.message}`);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSkipToForm = () => {
    setData(newEmptyData());
    setStep('form');
  };

  // ── Save ──────────────────────────────────────────────────────────────────

  const handleSave = async () => {
    if (!selectedProjectId) { toast.error('Select a project first'); return; }
    if (!data.heitiBreytingar.trim()) { toast.error('Heiti breytingar vantar'); return; }

    setSaving(true);
    try {
      const { allsMVsk } = computeTotals(data);

      const payload = {
        projectId: selectedProjectId,
        coNumber: data.tilkynningNr,
        title: data.heitiBreytingar,
        description: data.lysingBreytingar,
        coType: 'variation' as const,
        status,
        raisedBy: data.verkefnisstjoriVerkis,
        submittedTo: data.verkkaupi,
        dateRaised: data.dagsetning ? new Date(data.dagsetning).getTime() : Date.now(),
        dateRequired: null,
        dateApproved: null,
        costImpact: allsMVsk,
        scheduleImpactDays: 0,
        contractRef: data.sentAGrunvelli,
        linkedRfiId: '',
        notes: JSON.stringify(data),
      };

      if (editingId) {
        await tauriAdapter.invoke('co:update', { id: editingId, data: payload });
        emitDataChanged({ type: 'change_order', action: 'update', id: editingId });
        toast.success('Tilkynning uppfærð');
      } else {
        const co = await tauriAdapter.invoke<any>('co:create', payload);
        if (co) emitDataChanged({ type: 'change_order', action: 'create', id: co.id });
        toast.success('Tilkynning vistuð');
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      console.error('[ChangeNotificationDialog] save failed:', err);
      toast.error('Vistun mistókst');
    } finally {
      setSaving(false);
    }
  };

  // ── Print ─────────────────────────────────────────────────────────────────

  const handlePrint = () => {
    try {
      const html = buildChangeNotificationHtml(data);
      const ok = printHtmlReport(html);
      if (ok) toast.success('Sent til prentara');
      else toast.error('Gat ekki opnað prentglugga');
    } catch (err: any) {
      console.error('[ChangeNotificationDialog] print error:', err);
      toast.error(`Prent mistókst: ${err.message}`);
    }
  };

  // ── Word export ─────────────────────────────────────────────────────────────

  const handleExportWord = async () => {
    setExportingWord(true);
    try {
      await exportChangeNotificationDocx(data);
      toast.success('Word skjal sótt');
    } catch (err: any) {
      console.error('[ChangeNotificationDialog] Word export error:', err);
      toast.error(`Word útflutningur mistókst: ${err?.message ?? err}`);
    } finally {
      setExportingWord(false);
    }
  };

  // ── Totals ────────────────────────────────────────────────────────────────
  const { allsAnVsk, vsk, allsMVsk } = computeTotals(data);

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[860px] max-h-[94vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between pr-6">
            <DialogTitle className="flex items-center gap-2">
              <FileCheck className="h-5 w-5 text-primary" />
              {editingId ? getTilkynningLabels(data.language).editTitle : getTilkynningLabels(data.language).docTitle}
            </DialogTitle>
            {/* IS/EN language toggle */}
            <div className="flex items-center gap-1 border rounded-md overflow-hidden text-xs font-semibold">
              <button
                onClick={() => setData(prev => ({ ...prev, language: 'is' as TilkynningLanguage }))}
                className={`px-2.5 py-1 flex items-center gap-1 transition-colors ${(data.language || 'is') === 'is' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
              >
                <Globe className="h-3 w-3" />IS
              </button>
              <button
                onClick={() => setData(prev => ({ ...prev, language: 'en' as TilkynningLanguage }))}
                className={`px-2.5 py-1 flex items-center gap-1 transition-colors ${data.language === 'en' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
              >
                <Globe className="h-3 w-3" />EN
              </button>
            </div>
          </div>
        </DialogHeader>

        {/* ── Step 1: Paste ─────────────────────────────────────────────── */}
        {step === 'paste' && (
          <div className="grid gap-4 py-2">
            <p className="text-sm text-muted-foreground">
              Límdu inn texta úr Tilkynningarskjali (úr Word, tölvupósti eða PDF).
              Greiningartólið fyllir sjálfkrafa í eyðublaðið.
            </p>

            {/* Project selector */}
            <div className="grid gap-1.5">
              <Label>Verkefni *</Label>
              <Select value={selectedProjectId} onValueChange={setSelectedProjectId}>
                <SelectTrigger><SelectValue placeholder="Veldu verkefni" /></SelectTrigger>
                <SelectContent>
                  {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1.5">
              <Label>Texti skjalsins</Label>
              <Textarea
                value={pasteText}
                onChange={e => setPasteText(e.target.value)}
                rows={14}
                placeholder="Límdu hér inn texta úr tilkynningarskjali…"
                className="text-sm font-mono resize-none"
              />
            </div>

            <div className="flex items-center gap-2">
              <Button
                onClick={handleAnalyze}
                disabled={analyzing || !pasteText.trim() || !selectedProjectId}
                className="gap-2"
              >
                {analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {analyzing ? 'Greinir…' : 'Greina'}
              </Button>
              <Button variant="outline" onClick={handleSkipToForm} disabled={analyzing}>
                Fylla handvirkt
              </Button>
              <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={analyzing}>
                Hætta við
              </Button>
            </div>
          </div>
        )}

        {/* ── Step 2: Form ──────────────────────────────────────────────── */}
        {step === 'form' && (
          <div className="grid gap-5 py-2">

            {/* Project context badge — shown in edit mode so user knows which project this is linked to */}
            {editingId && selectedProjectId && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted/50 rounded px-3 py-1.5">
                <span className="font-medium">Verkefni:</span>
                <span>{projects.find(p => p.id === selectedProjectId)?.name || selectedProjectId}</span>
              </div>
            )}

            {/* ── Section: Verkefnisupplýsingar ───────────────────────── */}
            <section>
              <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-3 pb-1 border-b">
                Verkefnisupplýsingar
              </h3>
              <div className="grid grid-cols-3 gap-3">
                <div className="grid gap-1.5">
                  <Label>Verknúmer</Label>
                  <Input value={data.verknumer} onChange={e => setField('verknumer', e.target.value)} placeholder="2024-XXX" />
                </div>
                <div className="grid gap-1.5 col-span-2">
                  <Label>Verkheiti</Label>
                  <Input value={data.verkheiti} onChange={e => setField('verkheiti', e.target.value)} placeholder="Nafn verkefnis" />
                </div>
                <div className="grid gap-1.5">
                  <Label>Verkhluti</Label>
                  <Input value={data.verkhluti} onChange={e => setField('verkhluti', e.target.value)} placeholder="Hluti / áfangi" />
                </div>
                <div className="grid gap-1.5">
                  <Label>Tilkynning nr.</Label>
                  <Input value={data.tilkynningNr} onChange={e => setField('tilkynningNr', e.target.value)} placeholder="30" />
                </div>
                <div className="grid gap-1.5">
                  <Label>Útgáfa</Label>
                  <Input value={data.utgafaNr} onChange={e => setField('utgafaNr', e.target.value)} placeholder="00" />
                </div>
                <div className="grid gap-1.5">
                  <Label>Dagsetning</Label>
                  <Input type="date" value={data.dagsetning} onChange={e => setField('dagsetning', e.target.value)} />
                </div>
                <div className="grid gap-1.5">
                  <Label>Verkkaupi</Label>
                  <Input value={data.verkkaupi} onChange={e => setField('verkkaupi', e.target.value)} placeholder="Nafn verkkaupa" />
                </div>
                <div className="grid gap-1.5">
                  <Label>Verkefnisstjóri verkkaupa</Label>
                  <Input value={data.verkefnisstjoriVerkkaupa} onChange={e => setField('verkefnisstjoriVerkkaupa', e.target.value)} placeholder="Nafn" />
                </div>
                <div className="grid gap-1.5">
                  <Label>Verkefnisstjóri Verkís</Label>
                  <Input value={data.verkefnisstjoriVerkis} onChange={e => setField('verkefnisstjoriVerkis', e.target.value)} placeholder="Nafn [stafir]" />
                </div>
                <div className="grid gap-1.5">
                  <Label>Dreifing</Label>
                  <Input value={data.dreifing} onChange={e => setField('dreifing', e.target.value)} placeholder="Verkís, Veitur" />
                </div>
                <div className="grid gap-1.5 col-span-2">
                  <Label>Sent á grundvelli</Label>
                  <Input value={data.sentAGrunvelli} onChange={e => setField('sentAGrunvelli', e.target.value)} placeholder="Skilmála samnings" />
                </div>
              </div>
            </section>

            {/* ── Section: Yfirlit ─────────────────────────────────────── */}
            <section>
              <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-3 pb-1 border-b">
                Yfirlit breytingar
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1.5 col-span-2">
                  <Label>Heiti breytingar *</Label>
                  <Input value={data.heitiBreytingar} onChange={e => setField('heitiBreytingar', e.target.value)} placeholder="Stutt lýsing á breytingu" />
                </div>
                <div className="grid gap-1.5">
                  <Label>Forsendur breytingar</Label>
                  <Input value={data.forsendurBreytingar} onChange={e => setField('forsendurBreytingar', e.target.value)} />
                </div>
                <div className="grid gap-1.5">
                  <Label>Tegund</Label>
                  <Select value={data.tegund || 'Viðbótaverk'} onValueChange={v => setField('tegund', v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Viðbótaverk">Viðbótaverk</SelectItem>
                      <SelectItem value="Breytingaverk">Breytingaverk</SelectItem>
                      <SelectItem value="Niðurskurðarverk">Niðurskurðarverk</SelectItem>
                      <SelectItem value="Annað">Annað</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1.5">
                  <Label>Áhrif á</Label>
                  <Select value={data.ahrifA || 'Þóknun'} onValueChange={v => setField('ahrifA', v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Þóknun">Þóknun</SelectItem>
                      <SelectItem value="Framvindu">Framvindu</SelectItem>
                      <SelectItem value="Þóknun og framvindu">Þóknun og framvindu</SelectItem>
                      <SelectItem value="Annað">Annað</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1.5">
                  <Label>Staða</Label>
                  <Select value={status} onValueChange={v => setStatus(v as CoStatus)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(Object.keys(STATUS_LABELS) as CoStatus[]).map(s => (
                        <SelectItem key={s} value={s}>{STATUS_LABELS[s]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </section>

            {/* ── Section: Lýsing ──────────────────────────────────────── */}
            <section>
              <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-3 pb-1 border-b">
                Lýsing breytingar
              </h3>
              <Textarea
                value={data.lysingBreytingar}
                onChange={e => setField('lysingBreytingar', e.target.value)}
                rows={5}
                placeholder="Ítarleg lýsing á breytingunni…"
                className="text-sm"
              />
            </section>

            {/* ── Section: Kostnaðaryfirlit ─────────────────────────── */}
            <section>
              <div className="flex items-center justify-between mb-3 pb-1 border-b">
                <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
                  Samantekt kostnaðar
                </h3>
                <div className="flex items-center gap-1.5">
                  <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={() => addLine('hours')}>
                    <Plus className="h-3.5 w-3.5" />Tímalína
                  </Button>
                  <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs border-amber-300 text-amber-700 hover:bg-amber-50 dark:border-amber-700 dark:text-amber-400 dark:hover:bg-amber-950/30" onClick={() => addLine('cost')}>
                    <Plus className="h-3.5 w-3.5" />Kostnaðarlína
                  </Button>
                </div>
              </div>

              {data.linur.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-xs text-muted-foreground uppercase">
                        <th className="pb-1.5 pr-1 w-6"></th>
                        <th className="text-left pb-1.5 pr-2">Verkþáttur</th>
                        <th className="text-left pb-1.5 pr-2">Lýsing</th>
                        <th className="text-right pb-1.5 pr-2 w-20">Tímar</th>
                        <th className="text-right pb-1.5 pr-2 w-28">Tímagjald (kr)</th>
                        <th className="text-right pb-1.5 pr-2 w-28">Kostnaður</th>
                        <th className="w-8"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.linur.map((line, idx) => (
                        <CostLineRow
                          key={line.id}
                          line={line}
                          onChange={l => updateLine(idx, l)}
                          onRemove={() => removeLine(idx)}
                        />
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-border">
                        <td colSpan={5} className="pt-2 pr-2 text-right text-xs text-muted-foreground font-semibold">
                          Alls án VSK:
                        </td>
                        <td className="pt-2 pr-2 text-right text-sm font-semibold">{formatIsk(allsAnVsk)}</td>
                        <td></td>
                      </tr>
                      <tr>
                        <td colSpan={4} className="pr-2 text-right text-xs text-muted-foreground">VSK %:</td>
                        <td className="pr-2">
                          <Input
                            type="number"
                            value={data.vskProsenta}
                            onChange={e => setField('vskProsenta', parseFloat(e.target.value) || 0)}
                            className="h-7 text-xs text-right w-20 ml-auto"
                            min={0}
                            max={100}
                          />
                        </td>
                        <td className="pr-2 text-right text-xs text-muted-foreground">{formatIsk(vsk)}</td>
                        <td></td>
                      </tr>
                      <tr className="border-t-2 border-foreground/20">
                        <td colSpan={5} className="pt-2 pr-2 text-right text-xs font-bold uppercase tracking-wide">
                          Alls m/VSK:
                        </td>
                        <td className="pt-2 pr-2 text-right text-base font-bold text-primary">{formatIsk(allsMVsk)}</td>
                        <td></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-6 gap-2 text-muted-foreground border border-dashed rounded-lg">
                  <p className="text-sm">Engar kostnaðarlínur.</p>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => addLine('hours')}>
                      <Plus className="h-3.5 w-3.5" />Tímalína
                    </Button>
                    <Button type="button" variant="outline" size="sm" className="gap-1 border-amber-300 text-amber-700 hover:bg-amber-50 dark:border-amber-700 dark:text-amber-400" onClick={() => addLine('cost')}>
                      <Plus className="h-3.5 w-3.5" />Kostnaðarlína
                    </Button>
                  </div>
                </div>
              )}
            </section>

            {/* ── Section: Tilvísanir ───────────────────────────────── */}
            <section>
              <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-3 pb-1 border-b">
                Tilvísanir
              </h3>
              <Textarea
                value={data.tilvísanir}
                onChange={e => setField('tilvísanir', e.target.value)}
                rows={2}
                placeholder="Gögn, teikninar, fundargerðir o.fl."
                className="text-sm"
              />
            </section>

            {/* ── Section: Áhrif ────────────────────────────────────── */}
            <section>
              <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-3 pb-1 border-b">
                Áhrif
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1.5">
                  <Label>Áhrif á þóknun</Label>
                  <Textarea value={data.ahrifThokun} onChange={e => setField('ahrifThokun', e.target.value)} rows={2} className="text-sm" />
                </div>
                <div className="grid gap-1.5">
                  <Label>Áhrif á framvindu</Label>
                  <Textarea value={data.ahrifFramvinda} onChange={e => setField('ahrifFramvinda', e.target.value)} rows={2} className="text-sm" />
                </div>
                <div className="grid gap-1.5">
                  <Label>Áhrif á afurðir</Label>
                  <Textarea value={data.ahrifAfurdir} onChange={e => setField('ahrifAfurdir', e.target.value)} rows={2} className="text-sm" />
                </div>
                <div className="grid gap-1.5">
                  <Label>Áhrif á öryggi</Label>
                  <Textarea value={data.ahrifOryggi} onChange={e => setField('ahrifOryggi', e.target.value)} rows={2} className="text-sm" />
                </div>
                <div className="grid gap-1.5 col-span-2">
                  <Label>Annað</Label>
                  <Textarea value={data.ahrifAnnad} onChange={e => setField('ahrifAnnad', e.target.value)} rows={2} className="text-sm" />
                </div>
                <div className="grid gap-1.5 col-span-2">
                  <Label>Lýsing gerða</Label>
                  <Textarea value={data.lysingAgerda} onChange={e => setField('lysingAgerda', e.target.value)} rows={2} className="text-sm" placeholder="Hvað var gert til að mæta breytingunni?" />
                </div>
              </div>
            </section>

            {/* ── Section: Undirskrift ─────────────────────────────── */}
            <section>
              <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-3 pb-1 border-b">
                Undirskrift Verkís
              </h3>
              <div className="grid gap-1.5">
                <Label>Nafn og titill</Label>
                <Input
                  value={data.undirskriftVerkis}
                  onChange={e => setField('undirskriftVerkis', e.target.value)}
                  placeholder="Hallgrímur Örn Arngrímsson, verkefnistjóri"
                />
              </div>
            </section>

            {/* ── Project selector (if not pre-set) ──────────────── */}
            {!defaultProjectId && (
              <section>
                <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-3 pb-1 border-b">
                  Verkefni
                </h3>
                <Select value={selectedProjectId} onValueChange={setSelectedProjectId}>
                  <SelectTrigger><SelectValue placeholder="Veldu verkefni" /></SelectTrigger>
                  <SelectContent>
                    {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </section>
            )}

          </div>
        )}

        {/* ── Footer ────────────────────────────────────────────────────── */}
        {step === 'form' && (
          <DialogFooter className="flex-col sm:flex-row gap-2 mt-2">
            {!editingId && (
            <Button type="button" variant="outline" onClick={() => setStep('paste')} className="mr-auto">
              ← Til baka
            </Button>
          )}
            <Button type="button" variant="outline" onClick={handlePrint} className="gap-1.5">
              <Printer className="h-4 w-4" />Prenta
            </Button>
            <Button type="button" variant="outline" onClick={handleExportWord} disabled={exportingWord} className="gap-1.5">
              {exportingWord ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
              {exportingWord ? 'Sæki…' : 'Word'}
            </Button>
            <Button type="button" onClick={handleSave} disabled={saving || !selectedProjectId || !data.heitiBreytingar.trim()} className="gap-1.5">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileCheck className="h-4 w-4" />}
              {saving ? 'Vista…' : editingId ? 'Vista breytingar' : 'Vista tilkynningu'}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default ChangeNotificationDialog;
