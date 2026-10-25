/**
 * Live diagnosis: can the production 4B ground a RISK worker's references?
 *
 * This is NOT a CI test. It runs only when `GNN_JARVIS_LIVE=1` and a
 * `llama-server` serving the pinned Qwen3.5-4B build is listening, because the
 * question it answers ("what reference does the model actually write?") cannot
 * be answered by a fake model. It builds the prompt with the PRODUCTION
 * `buildWorkerPrompt`, validates the reply with the PRODUCTION
 * `validateWorkerFindings`, and writes a per-reference report so a rejection
 * count can be attributed instead of guessed.
 *
 * The sources are the exact three risk rows recorded in the native CONDITIONAL
 * acceptance (`jarvis_mvn6hr5v_kbghvz`, step a3), which is the run that failed
 * with 9 rejected references and 0 accepted findings.
 *
 * Env:
 *   GNN_JARVIS_LIVE=1            enable
 *   GNN_JARVIS_LIVE_BASE         default http://127.0.0.1:8080
 *   GNN_JARVIS_LIVE_REPORT       JSON report path
 *   GNN_JARVIS_LIVE_ATTEMPTS     samples per run (default 1)
 */
import { describe, it, expect } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  buildWorkerPrompt,
  extractJsonObjectDetailed,
  renderSourceText,
  validateWorkerFindings,
  type WorkerReply,
} from '../lib/jarvis/worker';
import type { JarvisSource } from '../lib/jarvis/types';

const LIVE = process.env.GNN_JARVIS_LIVE === '1';
const BASE = process.env.GNN_JARVIS_LIVE_BASE || 'http://127.0.0.1:8080';
const REPORT = process.env.GNN_JARVIS_LIVE_REPORT || '';
const ATTEMPTS = Math.max(1, Math.min(3, Number(process.env.GNN_JARVIS_LIVE_ATTEMPTS || 1)));

const PROJECT_ID = 'c208c403-371a-45c6-a55f-34e41c787c2f';
const GOAL = 'JARVIS: Greindu stöðu verkefnisins án nettengingar og segðu mér hvað er óunnið.';
const PROJECT_NAME = 'Menningarhús — Offline JARVIS';
const FOCUS = 'Risks';
const INSTRUCTION =
  'Examine the risk register: open risks, scores, mitigation state and materialised risks. Report only what the records support.';
const MAX_SOURCE_CHARS = 2000;

const RISK_SOURCES: JarvisSource[] = [
  {
    id: '1d42287c-30f2-4e8e-8191-d6ff45eb75fd',
    kind: 'risk',
    label: 'Risk: Óvissa um brunahólfun [open]',
    projectId: PROJECT_ID,
    text: 'title: Óvissa um brunahólfun\nstatus: open\nriskScore: 12\nimpact: 4\ndescription: Brunahólfun kjallara er óstaðfest og gæti krafist breytinga á veggjum og lofti.\nmitigation: Fá skriflegt svar frá hönnuði fyrir næsta samráðsfund.',
  },
  {
    id: 'b4b8fd16-7be6-40e7-ba49-aac0d8d45ac6',
    kind: 'risk',
    label: 'Risk: Kostnaðaraukning vegna jarðvinnu [open]',
    projectId: PROJECT_ID,
    text: 'title: Kostnaðaraukning vegna jarðvinnu\nstatus: open\nriskScore: 12\nimpact: 4\ndescription: Jarðvinna hefur farið 18% yfir áætlun vegna aukins magns af fyllingu sem fannst við uppgröft.\nmitigation: Vinna breytingarskrá og fá samþykki verkkaupa fyrir aukaverki.',
  },
  {
    id: '22546cc6-3de6-4383-9613-937478edaa1f',
    kind: 'risk',
    label: 'Risk: Seinkun á steypu [open]',
    projectId: PROJECT_ID,
    text: 'title: Seinkun á steypu\nstatus: open\nriskScore: 12\nimpact: 4\ndescription: Veður hefur tafið jarðvinnu og steypa gæti seinkað um tvær vikur. Verktaki hefur ekki skilað uppfærðri tímaáætlun.\nmitigation: Fylgja eftir uppfærðri tímaáætlun og tryggja varasteypu.',
  },
];

function normalize(value: string): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

interface RefReport {
  findingIndex: number;
  claim: string;
  reference: string;
  resolvedBy: 'exact-id' | 'app-ref' | 'exact-label' | 'none';
  resolvedSourceId: string | null;
  quotePresent: boolean | null;
  quoteMeaningful: boolean;
  quoteChars: number;
  quoteWords: number;
  reason: string;
}

/** Resolve a model reference the way the app MAY resolve it, and say how. */
function diagnoseReference(reference: string | undefined, quote: string | undefined, sources: JarvisSource[]): {
  resolvedBy: RefReport['resolvedBy'];
  source: JarvisSource | null;
} {
  const raw = String(reference ?? '').trim();
  if (!raw) return { resolvedBy: 'none', source: null };
  const byId = sources.find((s) => s.id === raw);
  if (byId) return { resolvedBy: 'exact-id', source: byId };
  const refMatch = /^s(\d+)$/i.exec(raw);
  if (refMatch) {
    const index = Number(refMatch[1]) - 1;
    if (sources[index]) return { resolvedBy: 'app-ref', source: sources[index] };
  }
  const byLabel = sources.filter((s) => normalize(s.label) === normalize(raw));
  if (byLabel.length === 1) return { resolvedBy: 'exact-label', source: byLabel[0] };
  return { resolvedBy: 'none', source: null };
}

function perReferenceReport(reply: WorkerReply, sources: JarvisSource[]): RefReport[] {
  const out: RefReport[] = [];
  reply.findings.forEach((finding, findingIndex) => {
    for (const ref of finding.evidence || []) {
      const { resolvedBy, source } = diagnoseReference(ref?.sourceId, ref?.quote, sources);
      const quote = normalize(ref?.quote ?? '');
      const words = quote.split(' ').filter(Boolean);
      const sourceText = source ? normalize(renderSourceText(source.text ?? '')) : '';
      const quotePresent = source ? Boolean(sourceText) && sourceText.includes(quote) : null;
      const quoteMeaningful = quote.length >= 12 && words.length >= 3;
      const reason = !source
        ? 'unknown source reference: not an exact id, app ref, or exactly one supplied label'
        : !ref?.quote || !String(ref.quote).trim()
          ? 'the reference carries no quote'
          : !quoteMeaningful
            ? 'the quote is shorter than 12 characters or fewer than 3 words'
            : !quotePresent
              ? 'the quote is not present verbatim in that source'
              : 'accepted';
      out.push({
        findingIndex,
        claim: String(finding.claim ?? '').slice(0, 300),
        reference: String(ref?.sourceId ?? ''),
        resolvedBy,
        resolvedSourceId: source?.id ?? null,
        quotePresent,
        quoteMeaningful,
        quoteChars: quote.length,
        quoteWords: words.length,
        reason,
      });
    }
  });
  return out;
}

describe.skipIf(!LIVE)('live risk-worker grounding', () => {
  it(
    'records what the production 4B writes for the recorded risk sources',
    async () => {
      const prompt = buildWorkerPrompt({
        goal: GOAL,
        projectName: PROJECT_NAME,
        instruction: INSTRUCTION,
        focus: FOCUS,
        sources: RISK_SOURCES,
        maxSourceChars: MAX_SOURCE_CHARS,
      });
      const samples: unknown[] = [];
      for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
        const started = Date.now();
        const response = await fetch(`${BASE}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'qwen3.5:4b',
            messages: [
              { role: 'system', content: prompt.system },
              { role: 'user', content: prompt.user },
            ],
            max_tokens: 2400,
            temperature: 0.1,
            stream: false,
          }),
        });
        const body = await response.text();
        const latencyMs = Date.now() - started;
        let raw = '';
        let usage: unknown = null;
        try {
          const parsed = JSON.parse(body) as {
            choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
            usage?: unknown;
          };
          raw = String(parsed.choices?.[0]?.message?.content ?? '');
          usage = parsed.usage ?? null;
        } catch {
          raw = '';
        }
        const extracted = extractJsonObjectDetailed(raw);
        const reply: WorkerReply | null = extracted.ok
          ? (extracted.value as unknown as WorkerReply)
          : null;
        const validation = reply
          ? validateWorkerFindings(reply, {
              stepId: 'a3',
              sources: RISK_SOURCES,
              projectId: PROJECT_ID,
            })
          : null;
        samples.push({
          attempt,
          httpStatus: response.status,
          latencyMs,
          usage,
          promptChars: { system: prompt.system.length, user: prompt.user.length },
          promptHasCanonicalIds: RISK_SOURCES.every((s) => prompt.user.includes(s.id)),
          promptHasAppRefs: RISK_SOURCES.every((_s, i) => prompt.user.includes(`ref="S${i + 1}"`)),
          parse: extracted,
          rawReply: raw,
          modelFindings: Array.isArray(reply?.findings) ? reply?.findings.length : 0,
          references: reply ? perReferenceReport(reply, RISK_SOURCES) : [],
          validation,
        });
      }
      const report = {
        at: new Date().toISOString(),
        base: BASE,
        model: 'qwen3.5:4b',
        goal: GOAL,
        focus: FOCUS,
        instruction: INSTRUCTION,
        sourceIds: RISK_SOURCES.map((s) => ({ id: s.id, label: s.label, chars: (s.text ?? '').length })),
        prompt,
        samples,
      };
      if (REPORT) {
        mkdirSync(dirname(REPORT), { recursive: true });
        writeFileSync(REPORT, JSON.stringify(report, null, 2), 'utf8');
      }
      // The test asserts only that the probe ran and produced a parseable reply.
      // Grounding quality is the report's subject, not this assertion's.
      expect(samples.length).toBe(ATTEMPTS);
    },
    600_000
  );
});
