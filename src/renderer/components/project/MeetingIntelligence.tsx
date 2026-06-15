/**
 * Meeting Intelligence Component
 *
 * Analyzes meeting notes from a linked Notebook to provide:
 * - Current situation summary
 * - What was resolved previously
 * - What's still ongoing
 * - What to look out for
 * - Questions for next meeting
 *
 * Features:
 * - Persists analysis to SQLite so it survives navigation
 * - Supports analyzing digest (summary) or individual notes
 */

import { useState, useEffect, useRef } from 'react';
import { printHtmlReport } from '../../lib/exportUtils';
import { Button } from '../ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '../ui/select';
import {
    Loader2,
    RefreshCw,
    Brain,
    CheckCircle2,
    AlertCircle,
    Clock,
    HelpCircle,
    Eye,
    TrendingUp,
    AlertTriangle,
    Database,
    BookOpen,
    FileText,
    ListTodo,
    Plus,
    User,
    CalendarDays,
    Printer,
    Edit2,
    Trash2,
} from 'lucide-react';
import { useToast } from '../ui/toast';
import { ConfirmDialog } from '../ui/confirm-dialog';
import type { KnowledgeBase, KnowledgeBaseDocument } from '@/shared/types';
import { ollamaService } from '../../lib/ollamaService';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { MeetingMinutesDialog } from '../meetings/MeetingMinutesDialog';
import { buildMeetingMinutesHtml } from '../meetings/MeetingMinutesPrint';
import { parseMeetingMinutes, meetingNoteTitle, meetingNoteSummary } from '../meetings/meetingMinutesTypes';
import type { MeetingMinutesData } from '../meetings/meetingMinutesTypes';

interface MeetingIntelligenceProps {
    projectId: string;
    projectName?: string;
    projectNr?: string;
}

interface SavedMeeting {
    noteId: string;
    title: string;
    date: string;
    meetingNo: string;
    isLinked: boolean; // false = saved as standalone (no projectId)
    data: MeetingMinutesData;
}

interface ActionItem {
    title: string;
    assignee?: string;
    dueDate?: string; // ISO date string e.g. "2026-05-20"
    priority?: 'low' | 'medium' | 'high';
}

// Meeting analysis result structure
interface MeetingAnalysis {
    currentSituation: string;
    resolvedPreviously: string[];
    ongoingItems: string[];
    lookOutFor: string[];
    questionsForNextMeeting: string[];
    actionItems?: ActionItem[];
    lastUpdated: string;
    notebookName: string;
    sourceType: 'digest' | 'documents' | 'notes';
}

export function MeetingIntelligence({ projectId, projectName = '', projectNr = '' }: MeetingIntelligenceProps) {
    const toast = useToast();
    const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([]);
    const [selectedNotebookId, setSelectedNotebookId] = useState<string>('');
    const [analysis, setAnalysis] = useState<MeetingAnalysis | null>(null);
    const [loading, setLoading] = useState(false);
    const [analyzing, setAnalyzing] = useState(false);
    const [useDigest, setUseDigest] = useState(true);
    const [digestStatus, setDigestStatus] = useState<'checking' | 'found' | 'not-found' | null>(null);
    const [createdTaskIds, setCreatedTaskIds] = useState<Set<number>>(new Set());
    const lastLoadedNotebookRef = useRef<string>('');

    // Meeting minutes state
    const [minutesDialogOpen, setMinutesDialogOpen] = useState(false);
    const [editingMinutes, setEditingMinutes] = useState<{ noteId: string; data: MeetingMinutesData } | null>(null);
    const [savedMeetings, setSavedMeetings] = useState<SavedMeeting[]>([]);
    const [deletingMeeting, setDeletingMeeting] = useState<SavedMeeting | null>(null);

    // Load available knowledge bases when project changes
    useEffect(() => {
        // Reset state when project changes
        setSelectedNotebookId('');
        setAnalysis(null);
        setLoading(true);
        lastLoadedNotebookRef.current = ''; // Reset the ref so we can reload saved analysis
        loadKnowledgeBases().finally(() => setLoading(false));
        loadSavedMeetings();
    }, [projectId]);

    // Restore saved analysis when notebook is selected or knowledge bases load
    // This effect runs whenever selectedNotebookId or knowledgeBases change
    useEffect(() => {
        // Only load saved analysis if we have a notebook selected, KBs are loaded,
        // and the notebook has actually changed (not just re-render)
        if (selectedNotebookId && knowledgeBases.length > 0 && selectedNotebookId !== lastLoadedNotebookRef.current) {
            console.log('[MeetingIntelligence] Loading saved analysis for notebook:', selectedNotebookId);
            lastLoadedNotebookRef.current = selectedNotebookId;
            loadSavedAnalysis();
        }
    }, [selectedNotebookId, knowledgeBases]); // eslint-disable-line react-hooks/exhaustive-deps

    // Handle notebook selection change - clear previous analysis
    const handleNotebookChange = (notebookId: string) => {
        setSelectedNotebookId(notebookId);
        setDigestStatus(null);
        // Reset the ref so we reload saved analysis for the new notebook
        lastLoadedNotebookRef.current = '';
        // Clear analysis when switching notebooks to avoid showing stale data
        if (notebookId !== selectedNotebookId) {
            setAnalysis(null);
        }
    };

    const loadSavedMeetings = async () => {
        try {
            const allNotes = await tauriAdapter.invoke<any[]>('note:list', {}) || [];
            const meetings: SavedMeeting[] = allNotes
                .filter((n: any) => {
                    // Include: notes linked to this project OR standalone (no projectId)
                    // Exclude: notes linked to a DIFFERENT project
                    if (n.projectId && n.projectId !== projectId) return false;
                    try { return JSON.parse(n.metadata || '{}').subtype === 'meeting_minutes'; } catch { return false; }
                })
                .map((n: any) => {
                    const data = parseMeetingMinutes(n.metadata);
                    if (!data) return null;
                    return {
                        noteId: n.id,
                        title: meetingNoteTitle(data),
                        date: data.date || '',
                        meetingNo: data.meetingNo || '',
                        isLinked: !!n.projectId,
                        data,
                    };
                })
                .filter(Boolean) as SavedMeeting[];
            meetings.sort((a, b) => b.date.localeCompare(a.date));
            setSavedMeetings(meetings);
        } catch (e) { console.error('[MeetingIntelligence] loadSavedMeetings error:', e); }
    };

    const loadKnowledgeBases = async () => {
        try {
            // Only load notebooks (knowledge bases) linked to this project
            const linkedKbs = await tauriAdapter.invoke<any>('project:get_linked_knowledge_bases', {
                id: projectId
            }) || [];

            // If no linked notebooks, try loading all (fallback for backward compatibility)
            const kbs = linkedKbs.length > 0
                ? linkedKbs
                : await tauriAdapter.invoke<any>('knowledgebase:list') || [];

            setKnowledgeBases(kbs);

            // Auto-select first notebook if available - but only if nothing is selected
            if (kbs.length > 0 && !selectedNotebookId) {
                console.log('[MeetingIntelligence] Auto-selecting first notebook:', kbs[0].id, kbs[0].name);
                setSelectedNotebookId(kbs[0].id);
            } else if (kbs.length > 0 && selectedNotebookId) {
                // Re-verify the selected notebook still exists
                const stillExists = kbs.some((kb: KnowledgeBase) => kb.id === selectedNotebookId);
                if (!stillExists) {
                    console.log('[MeetingIntelligence] Selected notebook no longer exists, selecting first');
                    setSelectedNotebookId(kbs[0].id);
                }
            }
        } catch (error) {
            console.error('Failed to load knowledge bases:', error);
            // Fallback to loading all notebooks
            try {
                const kbs = await tauriAdapter.invoke<any>('knowledgebase:list') || [];
                setKnowledgeBases(kbs);
                if (kbs.length > 0 && !selectedNotebookId) {
                    setSelectedNotebookId(kbs[0].id);
                }
            } catch (e) {
                console.error('Fallback also failed:', e);
            }
        }
    };

    const loadSavedAnalysis = async () => {
        if (!selectedNotebookId) return;

        setLoading(true);
        try {
            const saved = await tauriAdapter.invoke<any>('meeting_intelligence_load', {
                projectId,
                notebookId: selectedNotebookId
            }) as MeetingAnalysis | null;

            if (saved) {
                setAnalysis(saved);
                console.log('[MeetingIntelligence] Loaded saved analysis:', saved.sourceType);
            } else {
                console.log('[MeetingIntelligence] No saved analysis found for notebook:', selectedNotebookId);
                // Clear analysis if no saved data
                setAnalysis(null);
            }
        } catch (error) {
            console.log('No saved analysis found:', error);
            setAnalysis(null);
        } finally {
            setLoading(false);
        }
    };

    const saveAnalysis = async (analysisData: MeetingAnalysis) => {
        if (!selectedNotebookId) return;

        try {
            await tauriAdapter.invoke<any>('meeting_intelligence_save', {
                projectId,
                notebookId: selectedNotebookId,
                analysis: analysisData
            });
        } catch (error) {
            console.error('Failed to save analysis:', error);
        }
    };

    const handleAnalyze = async () => {
        if (!selectedNotebookId) {
            toast.error('Please select a Notebook first');
            return;
        }

        setAnalyzing(true);
        setCreatedTaskIds(new Set());

        try {
            // Get the notebook name
            const selectedNotebook = knowledgeBases.find(kb => kb.id === selectedNotebookId);
            const notebookName = selectedNotebook?.name || 'Unknown Notebook';

            // Analyze the selected notebook's documents (digest or all)
            const result = await analyzeNotebook(selectedNotebookId, notebookName);
            const analysisResult = result.analysis;
            const sourceUsed = result.sourceUsed;

            // Ensure the source type is set correctly
            analysisResult.sourceType = sourceUsed;

            // Save to database for persistence
            await saveAnalysis(analysisResult);

            setAnalysis(analysisResult);
            toast.success('Meeting analysis complete!');

        } catch (error) {
            console.error('Failed to analyze meetings:', error);
            toast.error('Failed to analyze meetings: ' + (error instanceof Error ? error.message : 'Unknown error'));
        } finally {
            setAnalyzing(false);
        }
    };

    const createTaskFromActionItem = async (item: ActionItem, index: number) => {
        try {
            const taskData: Record<string, any> = {
                projectId,
                title: item.title,
                status: 'todo',
                priority: item.priority || 'medium',
            };
            if (item.assignee) taskData.assignee = item.assignee;
            if (item.dueDate) taskData.dueDate = new Date(item.dueDate).getTime();

            await tauriAdapter.invoke('task:create', taskData);
            setCreatedTaskIds((prev) => new Set(prev).add(index));
            toast.success(`Task created: "${item.title}"`);
        } catch (e: any) {
            toast.error('Failed to create task: ' + (e?.message || 'Unknown error'));
        }
    };

    // Analyze the selected Notebook's documents (digest or all documents)
    const analyzeNotebook = async (notebookId: string, notebookName: string): Promise<{ analysis: MeetingAnalysis, sourceUsed: 'digest' | 'documents' }> => {
        // Get ALL documents from the selected notebook (not notes, not project notes)
        const docs = await tauriAdapter.invoke<any>('knowledgebase:listDocuments', notebookId) as KnowledgeBaseDocument[] || [];

        // Filter out archived and project state documents
        const isArchived = (d: KnowledgeBaseDocument) => !!(d.metadata as any)?.isArchived;
        const isProjectState = (d: KnowledgeBaseDocument) => !!(d.metadata as any)?.isProjectState || d.type === 'project_state';
        const activeDocs = docs.filter(d => !isArchived(d) && !isProjectState(d));

        if (activeDocs.length === 0) {
            throw new Error('No documents found in this Notebook. Please add documents (PDFs, meeting minutes, etc.) to the Notebook first.');
        }

        // If useDigest is ON, try to find a digest document first
        if (useDigest) {
            const isDigest = (d: KnowledgeBaseDocument) => !!(d.metadata as any)?.isDigest;
            const digestDocs = activeDocs.filter(isDigest);

            if (digestDocs.length > 0) {
                console.log('[MeetingIntelligence] Using', digestDocs.length, 'digest document(s)');
                setDigestStatus('found');

                // Collect all digest content up to char limit
                const MAX_DIGEST_CHARS = 25000;
                let combined = '';
                for (const d of digestDocs) {
                    if (combined.length >= MAX_DIGEST_CHARS) break;
                    const dc = await tauriAdapter.invoke<any>('knowledgebase:getDocumentContent', { docId: d.id }) as { content?: string } | undefined;
                    if (dc?.content) {
                        const chunk = dc.content.substring(0, MAX_DIGEST_CHARS - combined.length);
                        combined += (combined ? '\n\n--- ' + d.name + ' ---\n' : '') + chunk;
                    }
                }

                if (combined) {
                    const analysis = await analyzeContent(combined, notebookName, 'digest');
                    return { analysis, sourceUsed: 'digest' };
                }
            } else {
                // No digest found - set status and continue to analyze all docs
                console.log('[MeetingIntelligence] No digest document found, analyzing all documents instead');
                setDigestStatus('not-found');
            }
        }

        // Fall back to analyzing all documents in the notebook
        console.log('[MeetingIntelligence] Analyzing all documents in notebook:', activeDocs.length, 'docs');
        const analysis = await analyzeDocuments(activeDocs, notebookName);
        return { analysis, sourceUsed: 'documents' };
    };

    // Analyze multiple documents
    const analyzeDocuments = async (docs: KnowledgeBaseDocument[], notebookName: string): Promise<MeetingAnalysis> => {
        // Get content from all documents (limit to prevent token overflow)
        const docContents: string[] = [];
        let totalChars = 0;
        const MAX_CHARS = 25000; // Leave room for prompt

        for (const doc of docs) {
            if (totalChars >= MAX_CHARS) break;

            const docContent = await tauriAdapter.invoke<any>('knowledgebase:getDocumentContent', { docId: doc.id }) as { content?: string } | undefined;
            if (docContent?.content) {
                const content = docContent.content.substring(0, MAX_CHARS - totalChars);
                docContents.push(`--- ${doc.name} ---\n${content}`);
                totalChars += content.length;
            }
        }

        const combinedContent = docContents.join('\n\n');
        return await analyzeContent(combinedContent, notebookName, 'documents');
    };

    // Analyze content with language detection
    const analyzeContent = async (content: string, notebookName: string, sourceType: 'digest' | 'documents'): Promise<MeetingAnalysis> => {
        // Detect language from content (simple heuristic)
        const hasIcelandic = /[àáðéíóúýþæ]/i.test(content.substring(0, 1000));
        const isIcelandic = hasIcelandic;

        const languageInstruction = isIcelandic
            ? 'Respond in Icelandic. '
            : 'Respond in English. ';

        const prompt = `You are a professional project meeting analyst. ${languageInstruction}

Analyze the following meeting documents and extract key information.

DOCUMENT CONTENT:
${content.substring(0, 25000)}

Provide a structured analysis in JSON format with these fields:
{
  "currentSituation": "A brief summary of the current project status (2-3 sentences)",
  "resolvedPreviously": ["List of items that were resolved/completed in previous meetings"],
  "ongoingItems": ["List of items that are still in progress or pending"],
  "lookOutFor": ["List of potential issues, risks, or things to watch out for"],
  "questionsForNextMeeting": ["List of important questions that should be addressed in the next meeting"],
  "actionItems": [
    {
      "title": "Clear task description (actionable verb phrase)",
      "assignee": "Person responsible if mentioned, otherwise omit",
      "dueDate": "ISO date string YYYY-MM-DD if deadline mentioned, otherwise omit",
      "priority": "low | medium | high based on urgency language"
    }
  ]
}

Extract ALL concrete action items, decisions requiring follow-up, and assigned tasks from the meeting content.
Return ONLY valid JSON, no other text.`;

        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 180_000); // 3 min hard limit
            let rawText = '';
            try {
                const aiResult = await ollamaService.executeChatRequest(prompt, 'Return ONLY valid JSON, no other text.', controller.signal);
                rawText = typeof aiResult === 'string' ? aiResult : (aiResult.content || '');
            } finally {
                clearTimeout(timeoutId);
            }
            // Strip <think>...</think> blocks that qwen3 may emit before JSON
            const stripped = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
            const jsonStart = stripped.indexOf('{');
            const jsonEnd = stripped.lastIndexOf('}');
            const jsonStr = jsonStart >= 0 && jsonEnd > jsonStart ? stripped.slice(jsonStart, jsonEnd + 1) : stripped;
            const parsed = parseAIResponse(jsonStr);

            return {
                currentSituation: parsed.currentSituation || '',
                resolvedPreviously: parsed.resolvedPreviously || [],
                ongoingItems: parsed.ongoingItems || [],
                lookOutFor: parsed.lookOutFor || [],
                questionsForNextMeeting: parsed.questionsForNextMeeting || [],
                actionItems: parsed.actionItems || [],
                lastUpdated: new Date().toISOString(),
                notebookName: notebookName,
                sourceType: sourceType
            } as MeetingAnalysis;
        } catch (error) {
            console.error('AI analysis failed:', error);
            return {
                currentSituation: 'Analysis temporarily unavailable. Please try again.',
                resolvedPreviously: [],
                ongoingItems: [],
                lookOutFor: [],
                questionsForNextMeeting: [],
                actionItems: [],
                lastUpdated: new Date().toISOString(),
                notebookName: notebookName,
                sourceType: sourceType
            };
        }
    };





    const exportMeetingMinutes = () => {
        if (!analysis) return;
        const bullet = (items: string[], color: string) =>
            items.length === 0
                ? '<p style="color:#94a3b8;font-style:italic;font-size:9pt">None identified.</p>'
                : `<ul style="list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:6px">${items.map((it) =>
                    `<li style="display:flex;align-items:flex-start;gap:8px;font-size:9pt">
                        <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${color};margin-top:4px;flex-shrink:0"></span>
                        <span>${it}</span>
                    </li>`).join('')}</ul>`;

        const actionRows = (analysis.actionItems || []).map((item) =>
            `<tr>
                <td style="font-weight:600;color:#0f172a">${item.title}</td>
                <td style="color:#475569">${item.assignee || '—'}</td>
                <td style="color:#475569">${item.dueDate || '—'}</td>
                <td><span style="padding:2px 8px;border-radius:99px;font-size:7.5pt;font-weight:700;
                    background:${item.priority === 'high' ? '#fee2e2' : item.priority === 'low' ? '#dcfce7' : '#fef9c3'};
                    color:${item.priority === 'high' ? '#991b1b' : item.priority === 'low' ? '#166534' : '#854d0e'}">
                    ${item.priority || 'medium'}</span></td>
            </tr>`).join('');

        const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Meeting Minutes — ${analysis.notebookName}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  @page{size:A4;margin:18mm 15mm}
  body{font-family:'Segoe UI',system-ui,sans-serif;font-size:10pt;color:#1e293b;background:#fff}
  h1{font-size:20pt;font-weight:800;color:#0f172a;margin-bottom:4px}
  .meta{font-size:9pt;color:#64748b;margin-bottom:24px;padding-bottom:12px;border-bottom:2px solid #6366f1}
  .section{margin-bottom:20px;break-inside:avoid}
  .section-title{font-size:11pt;font-weight:700;color:#0f172a;display:flex;align-items:center;gap:8px;margin-bottom:10px;padding-bottom:6px;border-bottom:1px solid #e2e8f0}
  .situation{background:#eff6ff;border-left:4px solid #3b82f6;padding:12px 16px;border-radius:0 8px 8px 0;font-size:9.5pt;line-height:1.6;color:#1e293b}
  table{width:100%;border-collapse:collapse;font-size:9pt;margin-top:6px}
  th{background:#f8fafc;text-align:left;padding:7px 10px;font-size:8pt;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#64748b;border-bottom:1px solid #e2e8f0;white-space:nowrap}
  td{padding:7px 10px;border-bottom:1px solid #f1f5f9;vertical-align:top}
  tr:last-child td{border-bottom:none}
  .footer{margin-top:32px;padding-top:12px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;font-size:8pt;color:#94a3b8}
  @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}.section{page-break-inside:avoid}}
</style>
</head><body>
<h1>Meeting Minutes</h1>
<div class="meta">
  <strong>Notebook:</strong> ${analysis.notebookName} &nbsp;·&nbsp;
  <strong>Source:</strong> ${analysis.sourceType === 'digest' ? 'Digest/Summary' : 'Documents'} &nbsp;·&nbsp;
  <strong>Generated:</strong> ${new Date(analysis.lastUpdated).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })}
</div>

<div class="section">
  <div class="section-title">📋 Current Situation</div>
  <div class="situation">${analysis.currentSituation || 'No summary available.'}</div>
</div>

<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:20px">
  <div class="section">
    <div class="section-title" style="color:#16a34a">✅ Resolved Previously</div>
    ${bullet(analysis.resolvedPreviously, '#16a34a')}
  </div>
  <div class="section">
    <div class="section-title" style="color:#d97706">🔄 Ongoing Items</div>
    ${bullet(analysis.ongoingItems, '#d97706')}
  </div>
</div>

<div class="section">
  <div class="section-title" style="color:#dc2626">⚠️ Look Out For</div>
  ${bullet(analysis.lookOutFor, '#dc2626')}
</div>

${(analysis.actionItems || []).length > 0 ? `
<div class="section">
  <div class="section-title" style="color:#059669">✔ Action Items</div>
  <table>
    <thead><tr><th>Action</th><th style="width:110px">Assignee</th><th style="width:90px">Due Date</th><th style="width:70px">Priority</th></tr></thead>
    <tbody>${actionRows}</tbody>
  </table>
</div>` : ''}

<div class="section">
  <div class="section-title" style="color:#7c3aed">❓ Questions for Next Meeting</div>
  ${bullet(analysis.questionsForNextMeeting, '#7c3aed')}
</div>

<div class="footer">
  <span>Meeting Minutes — ${analysis.notebookName}</span>
  <span>GunnarsNotebook · ${new Date().toLocaleDateString()}</span>
</div>
</body></html>`;

        const ok = printHtmlReport(html);
        if (ok) toast.success('Print dialog opened');
        else toast.error('Could not open print frame');
    };

    // Parse AI JSON response
    const parseAIResponse = (aiResponse: string): Partial<MeetingAnalysis> => {
        try {
            return JSON.parse(aiResponse);
        } catch {
            // Try to extract JSON from the response
            const jsonMatch = aiResponse.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                try {
                    return JSON.parse(jsonMatch[0]);
                } catch {
                    // Fall through to default
                }
            }
            return {};
        }
    };

    return (
        <div className="space-y-6">
            {/* Header with Notebook selector and Analyze button */}
            <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
                <div className="flex items-center gap-2">
                    <Brain className="h-5 w-5 text-primary" />
                    <span className="font-medium">Meeting Intelligence</span>
                </div>

                <div className="flex gap-2 w-full sm:w-auto flex-wrap">
                    {/* Meeting Minutes button — opens Verkís FS-013-05 dialog */}
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => { setEditingMinutes(null); setMinutesDialogOpen(true); }}
                    >
                        <FileText className="h-4 w-4 mr-2" />
                        Fundargerð
                    </Button>
                    <Select
                        value={selectedNotebookId}
                        onValueChange={handleNotebookChange}
                        disabled={loading || analyzing}
                    >
                        <SelectTrigger className="w-full sm:w-[200px]">
                            <SelectValue placeholder="Select Notebook" />
                        </SelectTrigger>
                        <SelectContent>
                            {knowledgeBases.map((kb) => (
                                <SelectItem key={kb.id} value={kb.id}>
                                    {kb.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>

                    {/* Toggle: Prefer digest if available */}
                    <Button
                        variant={useDigest ? 'default' : 'outline'}
                        size="sm"
                        onClick={() => setUseDigest(!useDigest)}
                        disabled={analyzing}
                        title={useDigest ? 'Will prefer digest if available, otherwise analyzes all documents' : 'Only analyzes all documents (no digest)'}
                    >
                        {useDigest ? <Database className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                    </Button>

                    {analysis && (
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={exportMeetingMinutes}
                            title="Export meeting minutes as PDF"
                        >
                            <Printer className="h-4 w-4 mr-2" />
                            Export Minutes
                        </Button>
                    )}
                    <Button
                        onClick={handleAnalyze}
                        disabled={analyzing || !selectedNotebookId}
                        variant="default"
                    >
                        {analyzing ? (
                            <>
                                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                Analyzing...
                            </>
                        ) : (
                            <>
                                <RefreshCw className="h-4 w-4 mr-2" />
                                Analyze
                            </>
                        )}
                    </Button>
                </div>
            </div>

            {/* Source indicator */}
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <span className="flex items-center gap-1">
                    <Database className="h-4 w-4" />
                    <span className="text-xs">
                        {useDigest
                            ? 'Will prefer digest if available, otherwise analyzes all documents in the selected Notebook'
                            : 'Analyzes all documents in the selected Notebook'}
                    </span>
                </span>
                {/* Digest status indicator */}
                {digestStatus === 'not-found' && !analysis && (
                    <span className="flex items-center gap-1 text-xs bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 px-2 py-1 rounded">
                        <AlertCircle className="h-3 w-3" />
                        No digest found - analyzing all documents
                    </span>
                )}
                {digestStatus === 'found' && !analysis && (
                    <span className="flex items-center gap-1 text-xs bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300 px-2 py-1 rounded">
                        <CheckCircle2 className="h-3 w-3" />
                        Digest found
                    </span>
                )}
                {analysis && (
                    <span className="ml-auto flex items-center gap-1 text-xs bg-primary/10 px-2 py-1 rounded">
                        <BookOpen className="h-3 w-3" />
                        Notebook: {analysis.notebookName}
                    </span>
                )}
            </div>

            {/* Loading state */}
            {loading && (
                <div className="flex items-center justify-center py-12">
                    <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                </div>
            )}

            {/* No notebooks available */}
            {!loading && knowledgeBases.length === 0 && (
                <Card>
                    <CardContent className="flex flex-col items-center justify-center py-12 text-center">
                        <Brain className="h-12 w-12 text-muted-foreground mb-4" />
                        <h3 className="font-medium mb-2">No Notebooks Available</h3>
                        <p className="text-sm text-muted-foreground mb-4">
                            Create a Notebook in the Notebook section first to analyze meeting notes.
                        </p>
                    </CardContent>
                </Card>
            )}

            {/* Analysis results */}
            {!loading && analysis && (
                <div className="space-y-4">
                    {/* Last updated info */}
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Clock className="h-4 w-4" />
                        <span>
                            <span className="font-medium text-foreground">Notebook:</span> {analysis.notebookName} •
                            <span className="font-medium text-foreground">Source:</span> {analysis.sourceType === 'digest' ? 'Digest/Summary' : analysis.sourceType === 'notes' ? 'Notebook Documents' : 'Individual Documents'} •
                            <span className="font-medium text-foreground">Updated:</span> {new Date(analysis.lastUpdated).toLocaleString()}
                        </span>
                    </div>

                    {/* Current Situation */}
                    <Card className="border-l-4 border-l-blue-500">
                        <CardHeader className="pb-2">
                            <CardTitle className="text-base flex items-center gap-2">
                                <Eye className="h-4 w-4" />
                                Current Situation
                            </CardTitle>
                        </CardHeader>
                        <CardContent>
                            <p className="text-sm">{analysis.currentSituation}</p>
                        </CardContent>
                    </Card>

                    {/* Two column layout for resolved vs ongoing */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* Resolved Previously */}
                        <Card className="border-l-4 border-l-green-500">
                            <CardHeader className="pb-2">
                                <CardTitle className="text-base flex items-center gap-2">
                                    <CheckCircle2 className="h-4 w-4 text-green-500" />
                                    Resolved Previously
                                </CardTitle>
                            </CardHeader>
                            <CardContent>
                                {analysis.resolvedPreviously.length > 0 ? (
                                    <ul className="space-y-2">
                                        {analysis.resolvedPreviously.map((item, i) => (
                                            <li key={i} className="flex items-start gap-2 text-sm">
                                                <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 flex-shrink-0" />
                                                <span>{item}</span>
                                            </li>
                                        ))}
                                    </ul>
                                ) : (
                                    <p className="text-sm text-muted-foreground">No resolved items found</p>
                                )}
                            </CardContent>
                        </Card>

                        {/* Ongoing Items */}
                        <Card className="border-l-4 border-l-amber-500">
                            <CardHeader className="pb-2">
                                <CardTitle className="text-base flex items-center gap-2">
                                    <TrendingUp className="h-4 w-4 text-amber-500" />
                                    Ongoing Items
                                </CardTitle>
                            </CardHeader>
                            <CardContent>
                                {analysis.ongoingItems.length > 0 ? (
                                    <ul className="space-y-2">
                                        {analysis.ongoingItems.map((item, i) => (
                                            <li key={i} className="flex items-start gap-2 text-sm">
                                                <Clock className="h-4 w-4 text-amber-500 mt-0.5 flex-shrink-0" />
                                                <span>{item}</span>
                                            </li>
                                        ))}
                                    </ul>
                                ) : (
                                    <p className="text-sm text-muted-foreground">No ongoing items found</p>
                                )}
                            </CardContent>
                        </Card>
                    </div>

                    {/* Look Out For */}
                    <Card className="border-l-4 border-l-red-500">
                        <CardHeader className="pb-2">
                            <CardTitle className="text-base flex items-center gap-2">
                                <AlertTriangle className="h-4 w-4 text-red-500" />
                                Look Out For
                            </CardTitle>
                        </CardHeader>
                        <CardContent>
                            {analysis.lookOutFor.length > 0 ? (
                                <ul className="space-y-2">
                                    {analysis.lookOutFor.map((item, i) => (
                                        <li key={i} className="flex items-start gap-2 text-sm">
                                            <AlertCircle className="h-4 w-4 text-red-500 mt-0.5 flex-shrink-0" />
                                            <span>{item}</span>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <p className="text-sm text-muted-foreground">No items to watch out for</p>
                            )}
                        </CardContent>
                    </Card>

                    {/* Action Items — create tasks */}
                    {analysis.actionItems && analysis.actionItems.length > 0 && (
                        <Card className="border-l-4 border-l-emerald-500">
                            <CardHeader className="pb-2">
                                <CardTitle className="text-base flex items-center gap-2">
                                    <ListTodo className="h-4 w-4 text-emerald-500" />
                                    Action Items
                                    <span className="ml-auto text-xs font-normal text-muted-foreground">
                                        {createdTaskIds.size}/{analysis.actionItems.length} created
                                    </span>
                                </CardTitle>
                            </CardHeader>
                            <CardContent>
                                <ul className="space-y-2">
                                    {analysis.actionItems.map((item, i) => {
                                        const done = createdTaskIds.has(i);
                                        return (
                                            <li key={i} className={`flex items-center gap-2 text-sm rounded-lg px-2 py-1.5 ${done ? 'opacity-50' : 'hover:bg-muted/50'}`}>
                                                <div className="flex-1 min-w-0">
                                                    <span className={done ? 'line-through text-muted-foreground' : ''}>{item.title}</span>
                                                    <div className="flex items-center gap-3 mt-0.5 text-xs text-muted-foreground">
                                                        {item.assignee && (
                                                            <span className="flex items-center gap-1">
                                                                <User className="h-3 w-3" />{item.assignee}
                                                            </span>
                                                        )}
                                                        {item.dueDate && (
                                                            <span className="flex items-center gap-1">
                                                                <CalendarDays className="h-3 w-3" />{item.dueDate}
                                                            </span>
                                                        )}
                                                        {item.priority && item.priority !== 'medium' && (
                                                            <span className={`capitalize ${item.priority === 'high' ? 'text-red-400' : 'text-muted-foreground'}`}>
                                                                {item.priority}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                                <Button
                                                    size="sm"
                                                    variant={done ? 'outline' : 'default'}
                                                    className="h-7 px-2 shrink-0"
                                                    disabled={done}
                                                    onClick={() => createTaskFromActionItem(item, i)}
                                                >
                                                    {done ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> : <Plus className="h-3.5 w-3.5" />}
                                                    {done ? 'Created' : 'Create Task'}
                                                </Button>
                                            </li>
                                        );
                                    })}
                                </ul>
                            </CardContent>
                        </Card>
                    )}

                    {/* Questions for Next Meeting */}
                    <Card className="border-l-4 border-l-purple-500">
                        <CardHeader className="pb-2">
                            <CardTitle className="text-base flex items-center gap-2">
                                <HelpCircle className="h-4 w-4 text-purple-500" />
                                Questions for Next Meeting
                            </CardTitle>
                        </CardHeader>
                        <CardContent>
                            {analysis.questionsForNextMeeting.length > 0 ? (
                                <ul className="space-y-2">
                                    {analysis.questionsForNextMeeting.map((item, i) => (
                                        <li key={i} className="flex items-start gap-2 text-sm">
                                            <HelpCircle className="h-4 w-4 text-purple-500 mt-0.5 flex-shrink-0" />
                                            <span>{item}</span>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <p className="text-sm text-muted-foreground">No questions identified</p>
                            )}
                        </CardContent>
                    </Card>
                </div>
            )}

            {/* Initial state - ready to analyze */}
            {!loading && !analysis && knowledgeBases.length > 0 && (
                <Card>
                    <CardContent className="flex flex-col items-center justify-center py-12 text-center">
                        <Brain className="h-12 w-12 text-muted-foreground mb-4" />
                        <h3 className="font-medium mb-2">Ready to Analyze</h3>
                        <p className="text-sm text-muted-foreground mb-4">
                            Select a Notebook and click &ldquo;Analyze&rdquo; to generate meeting intelligence.
                            Analysis will be saved and restored when you return.
                        </p>
                    </CardContent>
                </Card>
            )}

            {/* ── Saved Meeting Minutes list ─────────────────────────────── */}
            {savedMeetings.length > 0 && (
                <div>
                    <div className="flex items-center justify-between mb-3">
                        <h3 className="text-sm font-semibold flex items-center gap-1.5">
                            <FileText className="h-4 w-4 text-muted-foreground" />
                            Fundargerðir / Meeting Minutes
                            <span className="text-xs font-normal text-muted-foreground ml-1">({savedMeetings.length})</span>
                        </h3>
                    </div>
                    <div className="space-y-2">
                        {savedMeetings.map(m => (
                            <div key={m.noteId} className="flex items-center gap-3 px-3 py-2.5 rounded-lg border hover:bg-muted/30 transition-colors group">
                                <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2">
                                        <span className="font-medium text-sm truncate">{m.title}</span>
                                        {!m.isLinked && (
                                            <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400">
                                                Unlinked
                                            </span>
                                        )}
                                    </div>
                                    <div className="text-xs text-muted-foreground">{m.date}</div>
                                </div>
                                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                    {!m.isLinked && (
                                        <Button
                                            variant="ghost" size="sm" className="h-7 text-xs gap-1 text-amber-600 hover:text-amber-700"
                                            title="Link this Fundargerð to this project"
                                            onClick={async () => {
                                                try {
                                                    const content = meetingNoteSummary(m.data);
                                                    await tauriAdapter.invoke('note:update', {
                                                        id: m.noteId,
                                                        data: { title: m.title, content, projectId, metadata: JSON.stringify(m.data) },
                                                    });
                                                    toast.success('Linked to project');
                                                    loadSavedMeetings();
                                                } catch { toast.error('Link failed'); }
                                            }}
                                        >
                                            Link
                                        </Button>
                                    )}
                                    <Button
                                        variant="ghost" size="icon" className="h-7 w-7"
                                        title="Print"
                                        onClick={() => {
                                            const ok = printHtmlReport(buildMeetingMinutesHtml(m.data));
                                            if (ok) toast.success('Sent to printer'); else toast.error('Print failed');
                                        }}
                                    >
                                        <Printer className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button
                                        variant="ghost" size="icon" className="h-7 w-7"
                                        title="Edit"
                                        onClick={() => { setEditingMinutes({ noteId: m.noteId, data: m.data }); setMinutesDialogOpen(true); }}
                                    >
                                        <Edit2 className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button
                                        variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive"
                                        title="Delete"
                                        onClick={() => setDeletingMeeting(m)}
                                    >
                                        <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Meeting Minutes Dialog */}
            <MeetingMinutesDialog
                open={minutesDialogOpen}
                onOpenChange={v => { setMinutesDialogOpen(v); if (!v) setEditingMinutes(null); }}
                projectId={projectId}
                projectName={projectName}
                projectNr={projectNr}
                onSaved={loadSavedMeetings}
                onDeleted={loadSavedMeetings}
                editingNoteId={editingMinutes?.noteId}
                initialData={editingMinutes?.data}
            />

            {/* Delete confirmation */}
            <ConfirmDialog
                open={!!deletingMeeting}
                onOpenChange={v => !v && setDeletingMeeting(null)}
                title="Delete Meeting Minutes"
                description={`Delete "${deletingMeeting?.title}"? This cannot be undone.`}
                confirmText="Delete"
                variant="destructive"
                onConfirm={async () => {
                    if (!deletingMeeting) return;
                    try {
                        await tauriAdapter.invoke('note:delete', deletingMeeting.noteId);
                        toast.success('Meeting minutes deleted');
                        setDeletingMeeting(null);
                        loadSavedMeetings();
                    } catch { toast.error('Delete failed'); }
                }}
            />
        </div>
    );
}


