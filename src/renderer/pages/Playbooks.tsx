/**
 * Playbooks / Automations page
 *
 * Surfaces all registered playbooks, shows execution history,
 * and lets users manage custom workflow rules.
 */

import { useState, useCallback, useEffect } from 'react';
import {
  Workflow,
  Play,
  Clock,
  Zap,
  GitBranch,
  Hand,
  CheckCircle2,
  XCircle,
  Loader2,
  PauseCircle,
  AlertCircle,
  ToggleLeft,
  ToggleRight,
  ChevronDown,
  ChevronUp,
  Plus,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { Card, CardContent } from '../components/ui/card';
import { useToast } from '../components/ui/toast';
import {
  usePlaybooks,
  useActiveExecutions,
  usePendingApprovals,
  usePlaybookStore,
} from '../store/usePlaybookStore';
import { getPlaybookEngine } from '../lib/playbooks';
import type { PlaybookExecution, PlaybookTriggerType, PlaybookExecutionStatus } from '../lib/playbooks';
import { ipc } from '../lib/ipc';
import type { WorkflowRule, ConditionType, ActionType } from '../lib/autonomousAgent/ruleEngine';
import { RULE_TEMPLATES } from '../lib/autonomousAgent/ruleEngine';
import { v4 as uuidv4 } from 'uuid';
import { formatDateShort } from '../lib/dateFormat';

// ── Trigger badge config ─────────────────────────────────────────────────────

const TRIGGER_META: Record<
  PlaybookTriggerType,
  { label: string; icon: React.ComponentType<{ className?: string }>; color: string }
> = {
  scheduled: { label: 'Scheduled',  icon: Clock,      color: 'bg-blue-500/15 text-blue-400 border-blue-500/30' },
  event:      { label: 'Event',      icon: Zap,        color: 'bg-purple-500/15 text-purple-400 border-purple-500/30' },
  threshold:  { label: 'Threshold',  icon: GitBranch,  color: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
  manual:     { label: 'Manual',     icon: Hand,       color: 'bg-slate-500/15 text-slate-400 border-slate-500/30' },
};

// ── Status badge config ──────────────────────────────────────────────────────

function StatusBadge({ status }: { status: PlaybookExecutionStatus }) {
  const cfg: Record<PlaybookExecutionStatus, { icon: React.ComponentType<{ className?: string }>; label: string; color: string }> = {
    running:   { icon: Loader2,      label: 'Running',   color: 'text-blue-400' },
    completed: { icon: CheckCircle2, label: 'Completed', color: 'text-emerald-400' },
    failed:    { icon: XCircle,      label: 'Failed',    color: 'text-red-400' },
    cancelled: { icon: XCircle,      label: 'Cancelled', color: 'text-slate-400' },
    paused:    { icon: PauseCircle,  label: 'Paused',    color: 'text-amber-400' },
    pending:   { icon: AlertCircle,  label: 'Pending',   color: 'text-slate-400' },
  };
  const { icon: Icon, label, color } = cfg[status] ?? cfg.pending;
  return (
    <span className={`flex items-center gap-1 text-xs ${color}`}>
      <Icon className={`w-3.5 h-3.5 ${status === 'running' ? 'animate-spin' : ''}`} />
      {label}
    </span>
  );
}

// ── Execution History Row ────────────────────────────────────────────────────

function ExecutionRow({ execution, playbookName }: { execution: PlaybookExecution; playbookName: string }) {
  const started = new Date(execution.startedAt);
  const updated = new Date(execution.updatedAt);
  const durationMs = updated.getTime() - started.getTime();
  const durationStr =
    durationMs < 1000 ? `${durationMs}ms` :
    durationMs < 60000 ? `${(durationMs / 1000).toFixed(1)}s` :
    `${Math.round(durationMs / 60000)}m`;

  return (
    <div className="flex items-center justify-between py-2 px-3 rounded-lg bg-white/3 hover:bg-white/5 transition-colors text-sm">
      <div className="flex items-center gap-3 min-w-0">
        <StatusBadge status={execution.status} />
        <span className="font-medium text-white/80 truncate">{playbookName}</span>
        <span className="text-white/40 text-xs shrink-0">{execution.context.trigger ?? 'manual'}</span>
      </div>
      <div className="flex items-center gap-4 shrink-0 text-white/40 text-xs">
        <span>{execution.results.length} steps</span>
        <span>{durationStr}</span>
        <span>{started.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
      </div>
    </div>
  );
}

// ── Playbook Card ────────────────────────────────────────────────────────────

const CATEGORY_LABELS: Record<string, string> = {
  rfi: 'RFI', submittal: 'Submittal', meeting: 'Meeting',
  project: 'Project', weekly: 'Weekly', catchup: 'CatchUp',
};

function PlaybookCard({ playbook, executions }: {
  playbook: import('../lib/playbooks').Playbook;
  executions: PlaybookExecution[];
}) {
  const { success, error } = useToast();
  const [running, setRunning] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const registerPlaybook = usePlaybookStore((s) => s.registerPlaybook);

  const triggerMeta = TRIGGER_META[playbook.trigger.type];
  const TriggerIcon = triggerMeta.icon;

  const lastExec = executions
    .filter((e) => e.playbookId === playbook.id)
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())[0];

  const handleToggle = useCallback(() => {
    registerPlaybook({ ...playbook, enabled: !playbook.enabled });
    success(playbook.enabled ? `"${playbook.name}" disabled` : `"${playbook.name}" enabled`);
  }, [playbook, registerPlaybook, success]);

  const handleRunNow = useCallback(async () => {
    const engine = getPlaybookEngine();
    if (!engine) { error('Playbook engine not ready. Wait a few seconds after startup.'); return; }
    setRunning(true);
    try {
      await engine.executePlaybook(playbook.id, { trigger: 'manual' });
      success(`"${playbook.name}" started`);
    } catch (err) {
      error(`Failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRunning(false);
    }
  }, [playbook, success, error]);

  return (
    <Card className={`border transition-colors ${playbook.enabled ? 'border-white/10 bg-white/4' : 'border-white/5 bg-white/2 opacity-60'}`}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-white/90 text-sm">{playbook.name}</span>
              <Badge variant="outline" className={`text-[10px] px-1.5 py-0 border ${triggerMeta.color}`}>
                <TriggerIcon className="w-2.5 h-2.5 mr-1" />
                {triggerMeta.label}
              </Badge>
              {playbook.category && (
                <Badge variant="outline" className="text-[10px] px-1.5 py-0 border border-white/15 text-white/40">
                  {CATEGORY_LABELS[playbook.category] ?? playbook.category}
                </Badge>
              )}
            </div>
            <p className="text-white/50 text-xs mt-1 leading-relaxed">{playbook.description}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button onClick={handleToggle} className="text-white/50 hover:text-white/80 transition-colors" title={playbook.enabled ? 'Disable' : 'Enable'}>
              {playbook.enabled ? <ToggleRight className="w-5 h-5 text-emerald-400" /> : <ToggleLeft className="w-5 h-5" />}
            </button>
            <Button size="sm" variant="outline" onClick={handleRunNow} disabled={running || !playbook.enabled} className="h-7 px-2 text-xs border-white/15 hover:border-white/30">
              {running ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
              <span className="ml-1">{running ? 'Running…' : 'Run Now'}</span>
            </Button>
          </div>
        </div>
        <div className="mt-3 flex items-center justify-between text-xs text-white/35 border-t border-white/5 pt-3">
          <div className="flex items-center gap-3">
            {playbook.trigger.config.schedule && (
              <span>Schedule: <code className="text-white/50">{playbook.trigger.config.schedule}</code></span>
            )}
            {playbook.trigger.config.event && (
              <span>Event: <code className="text-white/50">{playbook.trigger.config.event}</code></span>
            )}
            {playbook.trigger.config.threshold && (
              <span>
                When <code className="text-white/50">{playbook.trigger.config.threshold.field}</code>
                {' '}{playbook.trigger.config.threshold.operator}{' '}
                <code className="text-white/50">{playbook.trigger.config.threshold.value}</code>
              </span>
            )}
            <button onClick={() => setShowSteps(!showSteps)} className="flex items-center gap-0.5 hover:text-white/60 transition-colors">
              {playbook.steps.length} steps
              {showSteps ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          </div>
          <div>
            {lastExec ? <span>Last: <StatusBadge status={lastExec.status} /></span> : <span>Never run</span>}
          </div>
        </div>
        {showSteps && (
          <div className="mt-2 space-y-1">
            {playbook.steps.map((step, i) => (
              <div key={step.id} className="flex items-center gap-2 text-xs text-white/40 py-1 px-2 rounded bg-white/3">
                <span className="text-white/25 w-4 text-right shrink-0">{i + 1}.</span>
                <span className="font-medium text-white/60">{step.name}</span>
                <Badge variant="outline" className="text-[10px] px-1 py-0 border-white/10 text-white/30 ml-auto">
                  {step.type.replace('_', ' ')}
                </Badge>
                {step.requiresApproval && (
                  <Badge variant="outline" className="text-[10px] px-1 py-0 border-amber-500/30 text-amber-400">approval</Badge>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ── Rule Card ─────────────────────────────────────────────────────────────────

const CONDITION_LABELS: Record<ConditionType, string> = {
  task_overdue:      'Task overdue by ≥ X days',
  rfi_overdue:       'RFI unanswered ≥ X days',
  budget_overrun:    'Budget overrun > X%',
  submittal_overdue: 'Submittal overdue for review',
  risk_critical:     'Critical risk detected (score ≥ 15)',
};

const ACTION_LABELS: Record<ActionType, string> = {
  create_task:   'Create follow-up task',
  create_risk:   'Create risk item',
  create_note:   'Create status note',
  send_telegram: 'Send Telegram alert',
};

function RuleCard({ rule, onDelete, onToggle }: {
  rule: WorkflowRule;
  onDelete: (id: string) => void;
  onToggle: (id: string, enabled: boolean) => void;
}) {
  const lastTriggeredStr = rule.lastTriggered
    ? formatDateShort(rule.lastTriggered)
    : 'Never';

  return (
    <div className={`flex items-start gap-3 p-3 rounded-lg border text-sm transition-colors ${rule.enabled ? 'border-white/10 bg-white/4' : 'border-white/5 bg-white/2 opacity-55'}`}>
      <button onClick={() => onToggle(rule.id, !rule.enabled)} className="mt-0.5 shrink-0 text-white/40 hover:text-white/70 transition-colors">
        {rule.enabled ? <ToggleRight className="w-5 h-5 text-emerald-400" /> : <ToggleLeft className="w-5 h-5" />}
      </button>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium text-white/85">{rule.name}</span>
          {rule.projectId && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-white/15 text-white/40">project-scoped</Badge>
          )}
        </div>
        <p className="text-white/40 text-xs mt-0.5">{rule.description}</p>
        <div className="flex items-center gap-3 mt-1.5 text-[11px] text-white/30 flex-wrap">
          <span>
            <span className="text-white/45">When:</span> {CONDITION_LABELS[rule.conditionType]?.replace('X', String(rule.conditionThreshold)) ?? rule.conditionType}
          </span>
          <span>
            <span className="text-white/45">Then:</span> {ACTION_LABELS[rule.actionType] ?? rule.actionType}
          </span>
          <span className="ml-auto">Last triggered: {lastTriggeredStr} · {rule.triggerCount}×</span>
        </div>
      </div>
      <button onClick={() => onDelete(rule.id)} className="mt-0.5 shrink-0 text-white/25 hover:text-red-400 transition-colors">
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

// ── New Rule Form ─────────────────────────────────────────────────────────────

interface NewRuleFormProps {
  onSave: (rule: WorkflowRule) => void;
  onCancel: () => void;
}

function NewRuleForm({ onSave, onCancel }: NewRuleFormProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [conditionType, setConditionType] = useState<ConditionType>('task_overdue');
  const [threshold, setThreshold] = useState(7);
  const [actionType, setActionType] = useState<ActionType>('create_task');
  const [actionTitle, setActionTitle] = useState('Follow-up task');

  const conditionOptions: { value: ConditionType; label: string }[] = [
    { value: 'task_overdue',      label: 'Any task is overdue by more than X days' },
    { value: 'rfi_overdue',       label: 'Any RFI has no response for more than X days' },
    { value: 'budget_overrun',    label: 'Budget overrun exceeds X%' },
    { value: 'submittal_overdue', label: 'Any submittal is overdue for review' },
    { value: 'risk_critical',     label: 'Any risk is rated Critical (score ≥ 15)' },
  ];

  const actionOptions: { value: ActionType; label: string }[] = [
    { value: 'create_task',   label: 'Create a follow-up task' },
    { value: 'create_note',   label: 'Create a status note' },
    { value: 'create_risk',   label: 'Create a risk item' },
    { value: 'send_telegram', label: 'Send me a Telegram alert' },
  ];

  const showThreshold = conditionType !== 'submittal_overdue' && conditionType !== 'risk_critical';
  const showActionTitle = actionType === 'create_task' || actionType === 'create_note' || actionType === 'create_risk';

  function buildActionArgs(): Record<string, unknown> {
    if (actionType === 'create_task') return { title: actionTitle, priority: 'medium' };
    if (actionType === 'create_note') return { title: actionTitle, content: 'Auto-generated status note.' };
    if (actionType === 'create_risk') return { title: actionTitle };
    return { message: `Workflow rule triggered: {{projectName}}` };
  }

  function handleSave() {
    if (!name.trim()) return;
    onSave({
      id: uuidv4(),
      name: name.trim(),
      description: description.trim(),
      enabled: true,
      projectId: null,
      conditionType,
      conditionThreshold: threshold,
      actionType,
      actionArgs: buildActionArgs(),
      lastTriggered: null,
      triggerCount: 0,
      createdAt: Date.now(),
    });
  }

  return (
    <div className="border border-white/15 rounded-xl bg-white/5 p-4 space-y-3">
      <h3 className="text-sm font-semibold text-white/80">New Workflow Rule</h3>

      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <label className="block text-xs text-white/45 mb-1">Rule name</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Chase overdue RFIs"
            className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-1.5 text-sm text-white/85 placeholder:text-white/25 focus:outline-none focus:border-white/25"
          />
        </div>

        <div className="col-span-2">
          <label className="block text-xs text-white/45 mb-1">Description (optional)</label>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What does this rule do?"
            className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-1.5 text-sm text-white/85 placeholder:text-white/25 focus:outline-none focus:border-white/25"
          />
        </div>

        <div className={showThreshold ? '' : 'col-span-2'}>
          <label className="block text-xs text-white/45 mb-1">When (condition)</label>
          <select
            value={conditionType}
            onChange={(e) => setConditionType(e.target.value as ConditionType)}
            className="w-full bg-[#0f1117] border border-white/10 rounded-lg px-3 py-1.5 text-sm text-white/80 focus:outline-none focus:border-white/25"
          >
            {conditionOptions.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>

        {showThreshold && (
          <div>
            <label className="block text-xs text-white/45 mb-1">Threshold (X)</label>
            <input
              type="number"
              min={1}
              max={365}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-1.5 text-sm text-white/85 focus:outline-none focus:border-white/25"
            />
          </div>
        )}

        <div className={showActionTitle ? '' : 'col-span-2'}>
          <label className="block text-xs text-white/45 mb-1">Then (action)</label>
          <select
            value={actionType}
            onChange={(e) => setActionType(e.target.value as ActionType)}
            className="w-full bg-[#0f1117] border border-white/10 rounded-lg px-3 py-1.5 text-sm text-white/80 focus:outline-none focus:border-white/25"
          >
            {actionOptions.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>

        {showActionTitle && (
          <div>
            <label className="block text-xs text-white/45 mb-1">
              {actionType === 'create_task' ? 'Task title' : actionType === 'create_note' ? 'Note title' : 'Risk title'}
            </label>
            <input
              value={actionTitle}
              onChange={(e) => setActionTitle(e.target.value)}
              placeholder="Title…"
              className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-1.5 text-sm text-white/85 placeholder:text-white/25 focus:outline-none focus:border-white/25"
            />
          </div>
        )}
      </div>

      <div className="flex gap-2 pt-1">
        <Button size="sm" onClick={handleSave} disabled={!name.trim()} className="h-8 text-xs">
          Save Rule
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} className="h-8 text-xs text-white/50">
          Cancel
        </Button>
      </div>
    </div>
  );
}

// ── Main Page ────────────────────────────────────────────────────────────────

export default function Playbooks() {
  const playbooks = usePlaybooks();
  const executions = useActiveExecutions();
  const pendingApprovals = usePendingApprovals();
  const { success, error } = useToast();

  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [rulesExpanded, setRulesExpanded] = useState(true);
  const [showNewRuleForm, setShowNewRuleForm] = useState(false);
  const [rules, setRules] = useState<WorkflowRule[]>([]);
  const [loadingRules, setLoadingRules] = useState(false);

  const enabledCount = playbooks.filter((p) => p.enabled).length;
  const runningCount = executions.filter((e) => e.status === 'running').length;

  const sortedPlaybooks = [...playbooks].sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const recentExecutions = [...executions]
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
    .slice(0, 20);

  const getPlaybookName = (playbookId: string) =>
    playbooks.find((p) => p.id === playbookId)?.name ?? playbookId;

  // ── Rule CRUD ──────────────────────────────────────────────────────────────

  const loadRules = useCallback(async () => {
    setLoadingRules(true);
    try {
      const raw = await ipc.rule.list<WorkflowRule[]>();
      setRules(raw ?? []);
    } catch {
      // Silently ignore — DB may not have the table yet on older installs
    } finally {
      setLoadingRules(false);
    }
  }, []);

  useEffect(() => { void loadRules(); }, [loadRules]);

  const handleSaveRule = useCallback(async (rule: WorkflowRule) => {
    try {
      await ipc.rule.create({
        id: rule.id,
        name: rule.name,
        description: rule.description,
        enabled: rule.enabled ? 1 : 0,
        project_id: rule.projectId,
        condition_type: rule.conditionType,
        condition_threshold: rule.conditionThreshold,
        action_type: rule.actionType,
        action_args: JSON.stringify(rule.actionArgs),
        created_at: rule.createdAt,
      });
      setShowNewRuleForm(false);
      success(`Rule "${rule.name}" created`);
      void loadRules();
    } catch (err) {
      error(`Failed to save rule: ${String(err)}`);
    }
  }, [loadRules, success, error]);

  const handleDeleteRule = useCallback(async (id: string) => {
    try {
      await ipc.rule.delete(id);
      success('Rule deleted');
      void loadRules();
    } catch (err) {
      error(`Failed to delete rule: ${String(err)}`);
    }
  }, [loadRules, success, error]);

  const handleToggleRule = useCallback(async (id: string, enabled: boolean) => {
    try {
      await ipc.rule.toggle(id, enabled);
      void loadRules();
    } catch (err) {
      error(`Failed to toggle rule: ${String(err)}`);
    }
  }, [loadRules, error]);

  const handleAddTemplate = useCallback(async (template: typeof RULE_TEMPLATES[number]) => {
    const rule: WorkflowRule = {
      id: uuidv4(),
      name: template.name,
      description: template.description,
      enabled: false,
      projectId: template.projectId,
      conditionType: template.conditionType,
      conditionThreshold: template.conditionThreshold,
      actionType: template.actionType,
      actionArgs: template.actionArgs,
      lastTriggered: null,
      triggerCount: 0,
      createdAt: Date.now(),
    };
    await handleSaveRule(rule);
  }, [handleSaveRule]);

  const existingTemplateNames = new Set(rules.map((r) => r.name));
  const availableTemplates = RULE_TEMPLATES.filter((t) => !existingTemplateNames.has(t.name));

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      {/* ── Page header ── */}
      <div className="sticky top-0 z-10 bg-[#0f1117]/90 backdrop-blur border-b border-white/8 px-6 py-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-purple-500/15 border border-purple-500/30 flex items-center justify-center">
              <Workflow className="w-4 h-4 text-purple-400" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-white/90">Automations</h1>
              <p className="text-xs text-white/40">
                {enabledCount} of {playbooks.length} playbooks · {rules.filter((r) => r.enabled).length} of {rules.length} rules active
                {runningCount > 0 && <span className="ml-2 text-blue-400 font-medium">· {runningCount} running</span>}
              </p>
            </div>
          </div>

          {pendingApprovals.length > 0 && (
            <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 border">
              {pendingApprovals.length} pending approval{pendingApprovals.length !== 1 ? 's' : ''}
            </Badge>
          )}
        </div>
      </div>

      <div className="flex-1 px-6 py-6 space-y-6 max-w-4xl mx-auto w-full">

        {/* ── Pending Approvals ── */}
        {pendingApprovals.length > 0 && (
          <section>
            <h2 className="text-sm font-semibold text-amber-400 mb-3 flex items-center gap-2">
              <AlertCircle className="w-4 h-4" />
              Needs Approval
            </h2>
            <div className="space-y-2">
              {pendingApprovals.map((approval) => {
                const engine = getPlaybookEngine();
                return (
                  <Card key={approval.id} className="border-amber-500/30 bg-amber-500/5">
                    <CardContent className="p-4 flex items-start justify-between gap-4">
                      <div>
                        <p className="text-sm font-medium text-white/80">{approval.step.name}</p>
                        <p className="text-xs text-white/45 mt-0.5">
                          {getPlaybookName(executions.find((e) => e.id === approval.executionId)?.playbookId ?? '')}
                        </p>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <Button size="sm" variant="outline" className="h-7 text-xs border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10"
                          onClick={() => { engine?.approveStep(approval.executionId, approval.step.id); success('Step approved'); }}>
                          Approve
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 text-xs border-red-500/30 text-red-400 hover:bg-red-500/10"
                          onClick={() => engine?.rejectStep(approval.executionId, approval.step.id)}>
                          Reject
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </section>
        )}

        {/* ── Registered Playbooks ── */}
        <section>
          <h2 className="text-sm font-semibold text-white/60 mb-3">Registered Playbooks</h2>
          {sortedPlaybooks.length === 0 ? (
            <Card className="border-white/8 bg-white/3">
              <CardContent className="p-8 text-center">
                <Workflow className="w-10 h-10 text-white/15 mx-auto mb-3" />
                <p className="text-white/40 text-sm">No playbooks registered yet.</p>
                <p className="text-white/25 text-xs mt-1">Playbooks initialize 12 seconds after startup.</p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {sortedPlaybooks.map((playbook) => (
                <PlaybookCard key={playbook.id} playbook={playbook} executions={executions} />
              ))}
            </div>
          )}
        </section>

        {/* ── Workflow Rules ── */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <button
              onClick={() => setRulesExpanded(!rulesExpanded)}
              className="flex items-center gap-2 text-sm font-semibold text-white/60 hover:text-white/80 transition-colors text-left"
            >
              {rulesExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              Workflow Rules
              {rules.length > 0 && (
                <span className="text-white/30 font-normal text-xs ml-1">({rules.length})</span>
              )}
            </button>
            <div className="flex items-center gap-2">
              <button onClick={() => void loadRules()} className="text-white/25 hover:text-white/50 transition-colors">
                <RefreshCw className={`w-3.5 h-3.5 ${loadingRules ? 'animate-spin' : ''}`} />
              </button>
              <Button size="sm" variant="outline" onClick={() => setShowNewRuleForm(true)} className="h-7 px-2 text-xs border-white/15 hover:border-white/30">
                <Plus className="w-3 h-3 mr-1" /> New Rule
              </Button>
            </div>
          </div>

          {rulesExpanded && (
            <div className="space-y-2">
              {showNewRuleForm && (
                <NewRuleForm
                  onSave={(rule) => void handleSaveRule(rule)}
                  onCancel={() => setShowNewRuleForm(false)}
                />
              )}

              {rules.length === 0 && !showNewRuleForm ? (
                <div className="text-center py-6 text-white/30 text-xs">
                  <p>No custom rules yet.</p>
                  <p className="mt-1">Add a rule or use a template below to automate repetitive PM tasks.</p>
                </div>
              ) : (
                rules.map((rule) => (
                  <RuleCard
                    key={rule.id}
                    rule={rule}
                    onDelete={(id) => void handleDeleteRule(id)}
                    onToggle={(id, enabled) => void handleToggleRule(id, enabled)}
                  />
                ))
              )}
            </div>
          )}
        </section>

        {/* ── Suggested Rule Templates ── */}
        {availableTemplates.length > 0 && (
          <section className="border border-white/6 rounded-xl p-4 bg-white/2">
            <h3 className="text-xs font-semibold text-white/40 uppercase tracking-wider mb-3">
              Suggested Rules
            </h3>
            <div className="space-y-2">
              {availableTemplates.map((template) => (
                <div key={template.name} className="flex items-start justify-between gap-3 py-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-white/60">{template.name}</p>
                    <p className="text-[11px] text-white/35 mt-0.5">{template.description}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleAddTemplate(template)}
                    className="h-6 px-2 text-[11px] border-white/10 text-white/45 hover:border-white/25 shrink-0"
                  >
                    Add
                  </Button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* ── Execution History ── */}
        <section>
          <button
            onClick={() => setHistoryExpanded(!historyExpanded)}
            className="flex items-center gap-2 text-sm font-semibold text-white/60 hover:text-white/80 transition-colors mb-3 w-full text-left"
          >
            {historyExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            Execution History
            {recentExecutions.length > 0 && (
              <span className="text-white/30 font-normal text-xs ml-1">({recentExecutions.length} recent)</span>
            )}
          </button>
          {historyExpanded && (
            recentExecutions.length === 0 ? (
              <p className="text-white/30 text-xs py-4 text-center">No executions yet. Run a playbook or wait for a trigger.</p>
            ) : (
              <div className="space-y-1">
                {recentExecutions.map((exec) => (
                  <ExecutionRow key={exec.id} execution={exec} playbookName={getPlaybookName(exec.playbookId)} />
                ))}
              </div>
            )
          )}
        </section>

        {/* ── Built-in Automations reference ── */}
        <section className="border border-white/6 rounded-xl p-4 bg-white/2">
          <h3 className="text-xs font-semibold text-white/40 uppercase tracking-wider mb-3">Built-in Automations</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-white/40">
            {[
              { name: 'Meeting Minutes',  desc: 'Extracts action items from meeting notes automatically' },
              { name: 'Overdue Chase',    desc: 'Flags overdue tasks and creates follow-up reminders' },
              { name: 'Submittal Chase',  desc: 'Tracks overdue submittal reviews and notifies you' },
              { name: 'RFI Workflow',     desc: 'Processes new RFIs and routes them for response' },
              { name: 'Health Check',     desc: 'Weekly project health score and risk summary' },
              { name: 'Doc Scaffold',     desc: 'Auto-creates project tasks when a new project is added' },
              { name: 'Weekly Digest',    desc: "Monday briefing: last week's activity + this week's focus" },
            ].map(({ name, desc }) => (
              <div key={name} className="flex gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-white/20 shrink-0 mt-0.5" />
                <div>
                  <span className="text-white/55 font-medium">{name}</span>
                  <span className="text-white/30"> — {desc}</span>
                </div>
              </div>
            ))}
          </div>
        </section>

      </div>
    </div>
  );
}
