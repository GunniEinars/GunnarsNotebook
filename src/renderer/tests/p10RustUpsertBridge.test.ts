/**
 * P-10 → REAL Rust P-8a integration proof (B4).
 *
 * The renderer test builds the exact payload with `buildMeetingProposalUpsertData`
 * (no mirror, no hand-constructed approximation), writes it to a temp file, and
 * runs the ignored Rust bridge test against an isolated on-disk SQLite database.
 *
 * It is env-gated because it compiles and runs the Rust test binary:
 *
 *   $env:P10_RUST_BRIDGE = '1'
 *   npx vitest run src/renderer/tests/p10RustUpsertBridge.test.ts
 *
 * A skipped run is NOT evidence. The report must say whether it actually ran.
 */

import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildMeetingTaskCandidateWindow,
  buildMeetingTaskProposal,
  buildMeetingProposalUpsertData,
  findExpiredOccurrenceTip,
  resolveMeetingCandidateFields,
  type MeetingTaskCandidate,
} from '../lib/meetingMinutesTaskExtraction';
import {
  proposalContentAnchor,
  proposalValueKey,
  resolveQuoteAnchor,
  validateMeetingProposal,
  type MeetingProposal,
  type ProposalHistoryRow,
  type ProposalValidationContext,
} from '../lib/projectIntelligence/b3Proposals';
import type { MeetingMinutes } from '../lib/bindings';

const MEETING_DAY = '2026-03-12';
const PROJECT_ID = 'p1';
const MEETING_ID = 'm1';

const RAW_ITEMS = [
  {
    id: 'i-abs',
    itemNo: '1.1',
    topic: 'Steypa',
    content: 'Jón Jónsson á að steypa í kjallara. Frestur er 2026-03-20.',
    actionBy: 'Jón Jónsson',
    dateRequired: '2026-03-20',
  },
  {
    id: 'i-rel',
    itemNo: '1.2',
    topic: 'Málning',
    content: 'Anna Jónsdóttir mála veggi fyrir föstudag.',
    actionBy: 'Anna Jónsdóttir',
    dateRequired: 'fyrir föstudag',
  },
  {
    id: 'i-occ',
    itemNo: '1.3',
    topic: 'Uppstilling',
    content: 'Setja upp stellingar fyrir 2026-03-25.',
    actionBy: 'Jón Jónsson',
    dateRequired: '2026-03-25',
  },
];

function record(): MeetingMinutes {
  return {
    id: MEETING_ID,
    projectId: PROJECT_ID,
    title: 'Bridge meeting',
    meetingTitle: 'Bridge meeting',
    meetingNo: '003',
    meetingDate: MEETING_DAY,
    language: 'is',
    summary: '',
    createdAt: 1,
    updatedAt: 1000,
    data: { date: MEETING_DAY, language: 'is', items: RAW_ITEMS },
  } as any;
}

interface BuiltPayload {
  candidate: MeetingTaskCandidate;
  proposal: MeetingProposal;
  context: ProposalValidationContext;
  data: Record<string, unknown>;
}

function buildPayload(
  meeting: MeetingMinutes,
  candidateNumber: number,
  reply: {
    quote: string;
    title: string;
    assignee?: string;
    datePhrase?: string;
    certainty: 'confirmed' | 'likely';
  },
  occurrenceId = '',
  history: readonly ProposalHistoryRow[] = [],
): BuiltPayload {
  const window = buildMeetingTaskCandidateWindow(meeting);
  const candidate = window.candidates.find((c) => c.candidateNumber === candidateNumber);
  if (!candidate) throw new Error(`candidate #${candidateNumber} not admitted`);
  const quote = resolveQuoteAnchor(candidate.itemText, reply.quote);
  if (!quote.ok) throw new Error(`quote not in item: ${quote.reason}`);
  const fields = resolveMeetingCandidateFields({
    candidate,
    meetingDay: MEETING_DAY,
    modelAssignee: reply.assignee,
    modelDatePhrase: reply.datePhrase,
  });
  if (fields.needsReview) throw new Error(`fields refused: ${fields.needsReview}`);

  const proposalInput = {
    candidate,
    meetingId: MEETING_ID,
    projectId: PROJECT_ID,
    meetingDay: MEETING_DAY,
    meetingUpdatedAt: 1000,
    reply: {
      candidate: candidateNumber,
      quote: reply.quote,
      title: reply.title,
      ...(reply.assignee ? { assignee: reply.assignee } : {}),
      ...(reply.datePhrase ? { datePhrase: reply.datePhrase } : {}),
      certainty: reply.certainty,
    },
    quote,
    certainty: reply.certainty,
    fields,
    occurrenceId,
    extractionEngine: 'cloud' as const,
    createdAt: 1_772_000_000_000,
  };
  const proposal = buildMeetingTaskProposal(proposalInput);
  const context: ProposalValidationContext = {
    projectId: PROJECT_ID,
    meeting: {
      id: MEETING_ID,
      projectId: PROJECT_ID,
      meetingDate: MEETING_DAY,
      items: window.view.items,
      legacy: false,
    },
    persistedItemIds: window.view.persistedItemIds,
    history,
  };
  const validation = validateMeetingProposal(proposal, context);
  if (!validation.ok) throw new Error(`P-6 refused: ${validation.code} ${validation.reason}`);
  const data = buildMeetingProposalUpsertData(proposal, {
    quote: validation.canonical.quote,
    quoteOffset: validation.canonical.quoteOffset,
    fieldEvidence: validation.canonical.fieldEvidence,
  });
  return { candidate, proposal, context, data };
}

const RUN = process.env.P10_RUST_BRIDGE === '1';

describe('P-10 B4 — the bridge is present', () => {
  it('has an ignored Rust test driven by this file', () => {
    const rust = readFileSync(
      join(process.cwd(), 'src-tauri', 'src', 'commands', 'meeting_proposals.rs'),
      'utf8',
    );
    expect(rust).toContain('fn p10_ts_payload_bridge()');
    expect(rust).toContain('#[ignore]');
    expect(rust).toContain('P10_BRIDGE_INPUT');
  });
});

describe.skipIf(!RUN)('P-10 B4 — exact payload through the real Rust P-8a upsert', () => {
  it('creates, repeats as existing, and persists every contract field', () => {
    const meeting = record();
    const absolute = buildPayload(meeting, 1, {
      quote: 'steypa í kjallara',
      title: 'Steypa í kjallara',
      assignee: 'Jón Jónsson',
      datePhrase: '2026-03-20',
      certainty: 'confirmed',
    });
    const relative = buildPayload(meeting, 2, {
      quote: 'mála veggi fyrir föstudag',
      title: 'Mála veggi',
      assignee: 'Anna Jónsdóttir',
      datePhrase: 'fyrir föstudag',
      certainty: 'confirmed',
    });

    // The occurrence payload is built from the SAME production functions: a
    // simulated expired tip, the pure P-6 check, then the exact upsert data.
    const occurrenceBase = buildPayload(meeting, 3, {
      quote: 'setja upp stellingar fyrir 2026-03-25',
      title: 'Setja upp stellingar',
      assignee: 'Jón Jónsson',
      datePhrase: '2026-03-25',
      certainty: 'confirmed',
    });
    const expiredRow: ProposalHistoryRow = {
      id: 'expired-bridge-1',
      status: 'expired',
      contentAnchor: proposalContentAnchor(occurrenceBase.proposal),
      valueKey: proposalValueKey(occurrenceBase.proposal),
      occurrenceId: '',
      sourceItemToken: occurrenceBase.candidate.itemToken,
      resultType: '',
      hasTaskLink: false,
    };
    const occurrenceId = findExpiredOccurrenceTip(
      occurrenceBase.proposal,
      [expiredRow],
      { ...occurrenceBase.context, history: [expiredRow] },
    );
    expect(occurrenceId).toBe('expired-bridge-1');
    const occurrence = buildPayload(
      meeting,
      3,
      {
        quote: 'setja upp stellingar fyrir 2026-03-25',
        title: 'Setja upp stellingar',
        assignee: 'Jón Jónsson',
        datePhrase: '2026-03-25',
        certainty: 'confirmed',
      },
      occurrenceId ?? '',
      [expiredRow],
    );

    const dir = mkdtempSync(join(tmpdir(), 'gn-p10-rust-'));
    const inputPath = join(dir, 'bridge-input.json');
    const outputPath = join(dir, 'bridge-output.json');
    const dbPath = join(dir, 'bridge.db');
    try {
      writeFileSync(
        inputPath,
        JSON.stringify({
          dbPath,
          projectId: PROJECT_ID,
          meetingId: MEETING_ID,
          meetingDate: MEETING_DAY,
          items: RAW_ITEMS,
          payloads: [
            { label: 'absolute', data: absolute.data, repeat: true, seedExpired: false },
            { label: 'relative', data: relative.data, repeat: true, seedExpired: false },
            // An occurrence can be raised once; repeating the SAME occurrence
            // id is correctly refused by the contract, so it is not a repeat case.
            { label: 'occurrence', data: occurrence.data, repeat: false, seedExpired: true },
          ],
        }),
        'utf8',
      );

      const cargoBin = join(process.env.USERPROFILE ?? '', '.cargo', 'bin');
      // The Windows GNU build needs MSYS2's mingw64 bin on PATH for dlltool,
      // gcc and the linker (the repository's documented toolchain).
      const msysBin = process.env.P10_MSYS2_BIN ?? 'C:\\Users\\goe\\msys64\\mingw64\\bin';
      const pathValue = `${cargoBin};${msysBin};${process.env.PATH ?? ''}`;
      const cargo = process.env.CARGO ?? 'cargo';
      const run = spawnSync(
        cargo,
        [
          'test',
          '--manifest-path',
          join(process.cwd(), 'src-tauri', 'Cargo.toml'),
          'p10_ts_payload_bridge',
          '--',
          '--ignored',
          '--nocapture',
          '--test-threads=1',
        ],
        {
          env: {
            ...process.env,
            PATH: pathValue,
            P10_BRIDGE_INPUT: inputPath,
            P10_BRIDGE_OUTPUT: outputPath,
          },
          encoding: 'utf8',
          timeout: 900_000,
          maxBuffer: 32 * 1024 * 1024,
        },
      );

      const details = `cargo status=${run.status}\nSTDOUT:\n${run.stdout}\nSTDERR:\n${run.stderr}`;
      expect(run.status, details).toBe(0);
      expect(existsSync(outputPath), `Rust bridge wrote no output.\n${details}`).toBe(true);

      const evidence = JSON.parse(readFileSync(outputPath, 'utf8')) as any;
      // Optional: keep the exact Rust evidence outside the temp dir for the
      // report. It contains no meeting content beyond the synthetic fixture.
      if (process.env.P10_BRIDGE_EVIDENCE) {
        writeFileSync(process.env.P10_BRIDGE_EVIDENCE, JSON.stringify(evidence, null, 2), 'utf8');
      }
      expect(evidence.ok).toBe(true);
      const byLabel = new Map<string, any>(
        evidence.results.map((row: any) => [String(row.label), row]),
      );

      const abs = byLabel.get('absolute');
      expect(abs).toMatchObject({
        disposition: 'created',
        secondDisposition: 'existing',
        sourceItemToken: 'id:i-abs',
        occurrenceId: '',
        sourceExtractionEngine: 'cloud',
        rowCountForItem: 1,
      });
      expect(abs.sourceItemTextHash).toMatch(/^[0-9a-f]{64}$/);
      expect(abs.sourceQuote).toBe('steypa í kjallara');
      expect(abs.sourceQuoteOffset).toBeGreaterThanOrEqual(0);
      expect(abs.secondProposalId).toBe(abs.proposalId);
      expect(abs.sourceMeetingDate).toBe('');
      expect(JSON.stringify(JSON.parse(abs.fieldEvidence))).toContain('assignee');
      expect(JSON.stringify(JSON.parse(abs.fieldEvidence))).toContain('dueDate');
      const absArgs = JSON.parse(abs.toolArgs);
      expect(absArgs).toMatchObject({
        title: 'Steypa í kjallara',
        assignee: 'Jón Jónsson',
        dueDate: '2026-03-20',
      });

      const rel = byLabel.get('relative');
      expect(rel).toMatchObject({
        disposition: 'created',
        secondDisposition: 'existing',
        sourceItemToken: 'id:i-rel',
        sourceMeetingDate: MEETING_DAY,
        occurrenceId: '',
        rowCountForItem: 1,
      });
      const relArgs = JSON.parse(rel.toolArgs);
      expect(relArgs).toMatchObject({
        title: 'Mála veggi',
        assignee: 'Anna Jónsdóttir',
        dueDate: '2026-03-13',
      });
      expect(JSON.parse(rel.fieldEvidence).dueDate.basis).toBe('meeting_date');

      const occ = byLabel.get('occurrence');
      expect(occ).toMatchObject({
        disposition: 'created',
        secondDisposition: '',
        sourceItemToken: 'id:i-occ',
        occurrenceId: 'expired-bridge-1',
        rowCountForItem: 2,
      });

      expect(evidence.canonicalBefore).toEqual(evidence.canonicalAfter);
      expect(evidence.meetingDataBefore).toBe(evidence.meetingDataAfter);
      expect(evidence.totalProposalRows).toBe(4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 900_000);
});
