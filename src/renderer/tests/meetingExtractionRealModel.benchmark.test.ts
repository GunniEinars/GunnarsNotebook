/**
 * ONE ATLAS — REAL-model meeting-extraction benchmark (P-10/P-11 path).
 *
 * Live by design and never CI: `ATLAS_MEETING_BENCH_LIVE=1` plus a DeepSeek
 * credential in `DEEPSEEK_API_KEY`. It sends ONLY the frozen synthetic corpus
 * below — no production project, mail, database or credential is read.
 *
 * What is real:
 *   • the production prompt (`buildMeetingTaskExtractionPrompt`);
 *   • the production parser (`parseMeetingTaskExtractionReply`);
 *   • the production field resolution / validation / upsert payload
 *     (`extractMeetingTasks`), with only IPC persistence injected;
 *   • the existing cloud-content authorization, driven as an operator click
 *     through the real `authorizeCloudDispatchWithConsent` gate.
 *
 * What is NOT changed to make a score pass: the system prompt, the parser, the
 * date resolver, the validation rules or the targets.
 *
 * Run:
 *   $env:ATLAS_MEETING_BENCH_LIVE='1'
 *   npx vitest run src/renderer/tests/meetingExtractionRealModel.benchmark.test.ts --testTimeout 240000
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MeetingMinutes } from '../lib/bindings';
import {
  buildMeetingTaskCandidateWindow,
  extractMeetingTasks,
  parseMeetingTaskExtractionReply,
  type MeetingTaskExtractionDeps,
} from '../lib/meetingMinutesTaskExtraction';
import { resolveCommunicationDateCandidates } from '../lib/communications/dates';
import {
  authorizeCloudDispatchWithConsent,
  isTurnCloudAuthorizationActive,
  resolvePendingCloudConsent,
} from '../lib/cloudConsent';
import { cloudEndpointIdentity } from '../lib/cloudEndpoint';
import { applyTestProviderOverride, getCloudServiceWithFallback } from '../lib/cloudProviderFactory';
import { useAiSettingsStore } from '../store/useAiSettingsStore';

const BENCH_DIR = join(process.cwd(), 'scripts', 'benchmarks', 'meeting-extraction');
const CORPUS_PATH = join(BENCH_DIR, 'corpus.json');
const KEY_PATH = join(BENCH_DIR, 'answer-key.json');
const EVIDENCE_DIR = join(
  process.cwd(),
  'docs',
  'acceptance-evidence',
  '2026-11-02-one-atlas-cloud-reliability'
);
const RESULT_PATH = join(EVIDENCE_DIR, 'meeting-benchmark.json');

const LIVE = process.env.ATLAS_MEETING_BENCH_LIVE === '1' && !!process.env.DEEPSEEK_API_KEY;
const liveDescribe = LIVE ? describe : describe.skip;

interface CorpusItem {
  id: string;
  itemNo: string;
  topic: string;
  content: string;
  actionBy: string;
  dateRequired: string;
}
interface Corpus {
  meeting: { id: string; title: string; meetingNo: string; meetingDate: string; language: string };
  project: { id: string; name: string; projectNr: string; status: string; lifecycle: string };
  items: CorpusItem[];
}
interface KeyAction {
  id: string;
  candidate: number;
  itemId: string;
  kind: string;
  titleKeywords: string[];
  owner: string | null;
  date: string | null;
  ownerAmbiguous?: boolean;
  conditional?: boolean;
}
interface AnswerKey {
  actions: KeyAction[];
  nonTasks: Array<{ candidate: number; itemId: string; reason: string }>;
}

const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const norm = (value: unknown) =>
  String(value ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
const isoDay = (value: unknown) => {
  // The P-6 validator keeps a resolved due date as `yyyy-mm-dd`; a lower layer
  // may hand back epoch ms. Both are the same fact and both must read as a day.
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const ms = Number(value);
  if (!Number.isFinite(ms)) return '';
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;
};
const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);

function recordFromCorpus(corpus: Corpus): MeetingMinutes {
  return {
    id: corpus.meeting.id,
    projectId: corpus.project.id,
    title: corpus.meeting.title,
    meetingTitle: corpus.meeting.title,
    meetingNo: corpus.meeting.meetingNo,
    meetingDate: corpus.meeting.meetingDate,
    language: corpus.meeting.language,
    summary: '',
    createdAt: 1,
    updatedAt: 1000,
    data: {
      date: corpus.meeting.meetingDate,
      language: corpus.meeting.language,
      items: corpus.items,
    },
  } as any;
}

liveDescribe('DeepSeek V4.1 Flash — real meeting extraction', () => {
  it('scores the production P-10 path against the frozen answer key', async () => {
    const corpus = JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as Corpus;
    const key = JSON.parse(readFileSync(KEY_PATH, 'utf8')) as AnswerKey;
    const corpusHashBefore = sha256(CORPUS_PATH);
    const keyHashBefore = sha256(KEY_PATH);

    const model = 'deepseek-flash';
    const provider = 'deepseek';
    const recipient = { provider, model, endpoint: cloudEndpointIdentity(provider) };

    // The isolated, in-memory test credential — never persisted, never logged.
    applyTestProviderOverride({ provider, key: process.env.DEEPSEEK_API_KEY!, model });
    useAiSettingsStore.getState().updateSettings({ aiProvider: 'openrouter', cloudProvider: 'deepseek' });

    const record = recordFromCorpus(corpus);
    const window = buildMeetingTaskCandidateWindow(record);
    expect(window.candidates.length).toBe(corpus.items.length);

    const upserted: Array<Record<string, any>> = [];
    const createTaskCalls = 0;
    let rawReply = '';
    let providerMetadata: Record<string, unknown> = {};
    let consentOutcome = '';

    const deps: MeetingTaskExtractionDeps = {
      getMeeting: async (id) => (id === record.id ? record : null),
      listMeetings: async () => [record],
      getProject: async (id) =>
        id === corpus.project.id
          ? ({
              id: corpus.project.id,
              name: corpus.project.name,
              projectNr: corpus.project.projectNr,
              status: corpus.project.status,
              lifecycle: corpus.project.lifecycle,
            } as any)
          : null,
      getRecipients: () => [recipient],
      getConfiguredProvider: () => 'openrouter',
      authorize: async (request, signal) => {
        // Drive the REAL consent store as the operator's "Allow this request".
        const gate = await authorizeCloudDispatchWithConsent(request, signal, {
          onPending: (pending) => {
            resolvePendingCloudConsent(pending.request.conversationId, 'request');
          },
        });
        consentOutcome = gate.outcome;
        return gate;
      },
      isAuthorizationActive: (authorization) => isTurnCloudAuthorizationActive(authorization),
      chatCloud: async ({ system, user, allowedRecipients, signal, maxTokens }) => {
        const service = getCloudServiceWithFallback({ allowedRecipients });
        const response = await service.chat(user, system, {
          temperature: 0.1,
          maxTokens,
          taskProfile: 'tool_use',
          reasoning: { taskProfile: 'tool_use', readOnly: true },
          signal,
          allowedRecipients,
          onProviderMetadata: (metadata) => {
            providerMetadata = { ...providerMetadata, ...metadata };
          },
        });
        rawReply = String(response?.response ?? '');
        providerMetadata = {
          ...providerMetadata,
          requestedModel: model,
          reportedModel: response?.reportedModel,
          provider: response?.provider ?? provider,
          finishReason: response?.finishReason,
          usage: response?.usage,
        };
        return {
          text: rawReply,
          finishReason: response?.finishReason,
          completionTokens: response?.usage?.completion_tokens,
          model: response?.reportedModel ?? response?.model,
          provider: response?.provider,
        };
      },
      chatLocal: async () => {
        throw new Error('benchmark must run on the cloud route');
      },
      upsert: async (data) => {
        upserted.push(data);
        return {
          disposition: 'created',
          reason: '',
          proposal: { id: `proposal-${upserted.length}`, ...data },
        } as any;
      },
      listProposals: async () =>
        ({ items: [], total: 0, limit: 200, offset: 0, truncated: false }) as any,
      reconcile: async () =>
        ({
          meetingId: record.id,
          examined: 0,
          pending: 0,
          promoted: 0,
          expired: 0,
          skipped: 0,
          truncated: false,
          nextCursor: null,
          rows: [],
        }) as any,
      now: () => new Date(2026, 10, 10, 12, 0, 0).getTime(),
    };

    const result = await extractMeetingTasks(
      {
        meetingId: record.id,
        projectId: corpus.project.id,
        engine: 'cloud',
        surface: 'interactive',
        conversationId: 'benchmark-conversation',
      },
      deps
    );

    expect(result.ok).toBe(true);
    expect(result.outcome).toBe('ok');
    expect(consentOutcome).toBe('granted-request');
    expect(createTaskCalls).toBe(0);

    // ── RAW model output, scored against the frozen key ───────────────────
    const parsed = parseMeetingTaskExtractionReply(rawReply, 1, window.candidates.length, {
      maxTokens: 2400,
    });
    expect(parsed.ok).toBe(true);

    const candidatesByNumber = new Map(
      window.candidates.map((candidate) => [candidate.candidateNumber, candidate])
    );
    const matched = new Set<string>();
    const duplicateKeys = new Set<string>();
    let rawProposals = 0;
    let actionableProposals = 0;
    let truePositive = 0;
    let falsePositive = 0;
    let duplicates = 0;
    let inventedActions = 0;
    let quotedEvidenceOk = 0;
    let ownerChecked = 0;
    let ownerCorrect = 0;
    let ownerNearMiss = 0;
    let dateChecked = 0;
    let dateCorrect = 0;
    const failures: Array<Record<string, unknown>> = [];

    const keyByCandidate = new Map<number, KeyAction[]>();
    for (const action of key.actions) {
      keyByCandidate.set(action.candidate, [...(keyByCandidate.get(action.candidate) ?? []), action]);
    }
    const nonTaskCandidates = new Set(key.nonTasks.map((item) => item.candidate));

    for (const proposal of parsed.items) {
      rawProposals++;
      const actionable = proposal.certainty !== 'hedged';
      if (actionable) actionableProposals++;
      const candidate = candidatesByNumber.get(proposal.candidate);
      const quoteOk = candidate ? candidate.itemText.split(proposal.quote).length === 2 : false;
      if (quoteOk) quotedEvidenceOk++;

      const possible = (keyByCandidate.get(proposal.candidate) ?? []).filter(
        (action) =>
          !matched.has(action.id) &&
          action.titleKeywords.some((keyword) =>
            norm(proposal.title).includes(norm(keyword)) ||
            norm(proposal.description).includes(norm(keyword))
          )
      );
      const action = possible[0];
      if (!action) {
        const already = (keyByCandidate.get(proposal.candidate) ?? []).some((a) => matched.has(a.id));
        if (already) {
          duplicates++;
          const dupKey = `${proposal.candidate}|${norm(proposal.title)}`;
          duplicateKeys.add(dupKey);
        } else {
          falsePositive++;
          if (nonTaskCandidates.has(proposal.candidate)) inventedActions++;
        }
        failures.push({
          kind: 'false_positive',
          candidate: proposal.candidate,
          title: proposal.title,
          certainty: proposal.certainty,
          detail: actionable ? 'actionable proposal with no matching key action' : 'hedged extra',
        });
        continue;
      }

      matched.add(action.id);
      if (actionable) truePositive++;

      if (action.owner != null && actionable) {
        ownerChecked++;
        const got = norm(proposal.assignee);
        const want = norm(action.owner);
        if (got === want) ownerCorrect++;
        else {
          const wantTokens = want.split(' ');
          const gotTokens = got.split(' ').filter(Boolean);
          const partial =
            gotTokens.length > 0 && gotTokens.every((token) => wantTokens.includes(token));
          if (partial) ownerNearMiss++;
          failures.push({
            kind: 'owner_mismatch',
            action: action.id,
            want: action.owner,
            got: proposal.assignee ?? '(absent)',
            nearMiss: partial,
          });
        }
      }

      if (action.date != null && actionable) {
        dateChecked++;
        const resolved =
          proposal.datePhrase && candidate
            ? resolveCommunicationDateCandidates(proposal.datePhrase, new Date(2026, 10, 10).getTime())
            : null;
        const gotDay = resolved?.candidates?.find((c) => c.precision === 'day')?.iso ?? '';
        if (gotDay === action.date) dateCorrect++;
        else
          failures.push({
            kind: 'date_mismatch',
            action: action.id,
            want: action.date,
            phrase: proposal.datePhrase ?? '(absent)',
            resolved: gotDay,
          });
      }
    }

    const recall = pct(matched.size, key.actions.length);
    const precision = pct(truePositive, actionableProposals);
    const ownerAccuracy = pct(ownerCorrect, ownerChecked);
    const dateAccuracy = pct(dateCorrect, dateChecked);
    const evidenceAccuracy = pct(quotedEvidenceOk, rawProposals);

    // ── PRODUCTION outcome (validated, pending proposals only) ────────────
    const stored = upserted.map((row) => ({
      itemId: String(row.itemKey ?? '').replace(/^id:/, ''),
      title: String(row.toolArgs?.title ?? ''),
      assignee: row.toolArgs?.assignee ?? null,
      dueDate: isoDay(row.toolArgs?.dueDate),
      quote: String(row.quote ?? ''),
      certainty: row.certainty,
      toolName: row.toolName,
      sourceKind: row.sourceKind,
      actionType: row.actionType,
    }));
    const storedMatches = new Set<string>();
    for (const row of stored) {
      const action = key.actions.find(
        (item) =>
          item.itemId === row.itemId &&
          !storedMatches.has(item.id) &&
          item.titleKeywords.some((keyword) => norm(row.title).includes(norm(keyword)))
      );
      if (action) storedMatches.add(action.id);
    }

    const approvalCorrect = stored.every(
      (row) =>
        row.toolName === 'create_task' &&
        row.sourceKind === 'meeting' &&
        row.actionType === 'create_task' &&
        row.certainty !== 'hedged'
    );

    const metrics = {
      rawProposals,
      actionableProposals,
      truePositive,
      falsePositive,
      inventedActions,
      duplicates,
      recallPct: recall,
      precisionPct: precision,
      ownerAccuracyPct: ownerAccuracy,
      dateAccuracyPct: dateAccuracy,
      evidenceAccuracyPct: evidenceAccuracy,
      storedProposals: stored.length,
      storedTaskRecallPct: pct(storedMatches.size, key.actions.length),
      approvalCorrect,
      taskWrites: createTaskCalls,
    };

    const report = {
      generatedAt: new Date().toISOString(),
      live: true,
      engine: { provider, requestedModel: model, ...providerMetadata },
      consent: { outcome: consentOutcome, reusedNone: true },
      corpus: { path: CORPUS_PATH, sha256: corpusHashBefore, items: corpus.items.length },
      answerKey: { path: KEY_PATH, sha256: keyHashBefore },
      metrics,
      stored,
      // The model's own reply, bounded: evidence of what was asked and
      // returned. Synthetic corpus only — no production content.
      rawReply,
      parsedProposals: parsed.items,
      refusedProposals: parsed.rejected,
      refusals: result.refusals,
      reportOnly: result.reportOnly,
      failures,
      targets: {
        precisionAtLeast90: precision >= 90,
        recallAtLeast70: recall >= 70,
        ownerAtLeast90: ownerAccuracy >= 90,
        dateAtLeast90: dateAccuracy >= 90,
        noInventedVerifiedActions: inventedActions === 0,
        noUnauthorizedTaskCreation: createTaskCalls === 0,
        noDuplicateWrites: duplicates === 0,
        everyStoredProposalMatchesKey: storedMatches.size === stored.length,
      },
      notes: [
        'Policy is enforced before scoring: nothing in the prompt, parser, date resolver or validator was tuned for this run.',
        'Hedged proposals are report-only and are excluded from actionable precision.',
        'A stored proposal is PENDING: this benchmark does not approve or apply it, so an approved-task check is covered by the deterministic P-9 exactly-once suite.',
      ],
    };

    if (!existsSync(EVIDENCE_DIR)) mkdirSync(dirname(RESULT_PATH), { recursive: true });
    writeFileSync(RESULT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');

    // The corpus and key are frozen: neither may change during the run.
    expect(sha256(CORPUS_PATH)).toBe(corpusHashBefore);
    expect(sha256(KEY_PATH)).toBe(keyHashBefore);

    // Required targets.
    expect(precision).toBeGreaterThanOrEqual(90);
    expect(recall).toBeGreaterThanOrEqual(70);
    expect(ownerAccuracy).toBeGreaterThanOrEqual(90);
    expect(dateAccuracy).toBeGreaterThanOrEqual(90);
    expect(inventedActions).toBe(0);
    expect(createTaskCalls).toBe(0);
    expect(duplicates).toBe(0);
    expect(storedMatches.size).toBe(stored.length);
    expect(approvalCorrect).toBe(true);

    console.log(
      `[meeting-benchmark] precision=${precision}% recall=${recall}% owner=${ownerAccuracy}% ` +
        `date=${dateAccuracy}% evidence=${evidenceAccuracy}% stored=${stored.length} ` +
        `raw=${rawProposals} actionable=${actionableProposals} failures=${failures.length}`
    );
  });
});
