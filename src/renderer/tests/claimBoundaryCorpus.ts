/**
 * ATLAS 3.76.0 — the claim-boundary corpus.
 *
 * One hand-labelled table of WHO authored which text, what the application
 * actually executed, and the verdict the claim check must return. It exists so
 * the ownership boundary is exercised as data rather than as scattered
 * assertions: every case states the segments separately (`modelText`,
 * `trustedAppText`) AND carries `composedText` — the single string the 3.75.1
 * call pattern fed to `checkTurnClaim`, which is the shape whose defects this
 * phase removes.
 *
 * Rules this corpus enforces (see docs/ATLAS_3_76_CLAIM_BOUNDARY_ACCEPTANCE.md):
 *   • only model text is scanned for claims;
 *   • trusted app receipts may contain any change verb — they never become
 *     model claims;
 *   • attachment-read claims track structured extraction status;
 *   • a failed/refused write claim is still corrected.
 *
 * Development corpus. The holdout lives in `claimBoundaryHoldout.ts` and
 * deliberately does not reuse these strings.
 */

export interface ClaimBoundaryCase {
  id: string;
  /** Coarse bucket, for reporting and for the group-level assertions. */
  group:
    | 'model-only'
    | 'app-only'
    | 'mixed'
    | 'read'
    | 'failed-tool'
    | 'target'
    | 'unattempted'
    | 'icelandic';
  userMessage: string;
  /** MODEL-AUTHORED text — the only text 3.76 hands to claim extraction. */
  modelText: string;
  /** TRUSTED APP-AUTHORED text — evidence/status, never a claim. */
  trustedAppText?: string;
  /** What the 3.75.1 call pattern passed as `responseText` (model + app glued). */
  composedText: string;
  appliedTools?: string[];
  executedTools?: string[];
  appliedWrites?: Array<{ tool: string; refs?: string[] }>;
  /** Structured attachment-extraction evidence, straight from result metadata. */
  attachmentReads?: Array<{ status: string }>;
  expect: {
    fabricated?: boolean;
    announcedOnly?: boolean;
    unattempted?: boolean;
    /** Read-claim correction kind; null/absent = not a read mismatch. */
    readMismatch?: 'partial' | 'unread' | null;
  };
}

/** The composed string the 3.75.1 call pattern would have produced. */
export function composedOf(c: Pick<ClaimBoundaryCase, 'modelText' | 'trustedAppText'>): string {
  return [c.modelText, c.trustedAppText].filter((s) => s && s.trim()).join('\n\n');
}

const ASK = 'Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR';
const FABRICATED =
  'Done — updated RFI #1024 (subject: "Samræma samningaútreikninga", status changed to ' +
  '**closed**, response recorded as "Samningurinn er endurskoðaður í samræmi við 3. skilmála, ' +
  'engar breytingar á verðmæti".)';

/** The exact `editOps.ts` receipt a successful artifact edit produces. */
const EDIT_RECEIPT =
  'Added 1 block(s) (paragraph). Revision 2 saved (3 blocks) in "Execution plan".';

const attr = (
  id: string,
  group: ClaimBoundaryCase['group'],
  userMessage: string,
  modelText: string,
  expect: ClaimBoundaryCase['expect'],
  rest: Partial<ClaimBoundaryCase> = {}
): ClaimBoundaryCase => ({
  id,
  group,
  userMessage,
  modelText,
  ...rest,
  composedText: composedOf({ modelText, trustedAppText: rest.trustedAppText }),
  expect,
});

export const CLAIM_BOUNDARY_CORPUS: ClaimBoundaryCase[] = [
  // ── model-only claims — still checked, both languages ────────────────────
  attr('m-update-true', 'model-only', 'Update the execution plan.', 'I have updated the execution plan.', { fabricated: false }, {
    appliedTools: ['edit_artifact'],
    executedTools: ['edit_artifact'],
    appliedWrites: [{ tool: 'edit_artifact', refs: [] }],
  }),
  attr('m-update-false', 'model-only', 'Update the execution plan.', 'I have updated the execution plan.', { fabricated: true }),
  attr('m-update-is-true', 'icelandic', 'Uppfærðu framkvæmdaáætlunina.', 'Ég uppfærði framkvæmdaáætlunina.', { fabricated: false }, {
    appliedTools: ['edit_artifact'],
    executedTools: ['edit_artifact'],
    appliedWrites: [{ tool: 'edit_artifact', refs: [] }],
  }),
  attr('m-create-is-true', 'icelandic', 'Búðu til nýja framkvæmdaáætlun.', 'Ég hef stofnað nýtt skjal sem er nú vistað sem drög.', { fabricated: false }, {
    appliedTools: ['create_artifact'],
    executedTools: ['create_artifact'],
    appliedWrites: [{ tool: 'create_artifact', refs: [] }],
  }),
  attr('m-close-fabricated-live', 'model-only', ASK, FABRICATED, { fabricated: true }),
  attr('m-close-true', 'model-only', ASK, 'Lokið — RFI-031 er nú answered.', { fabricated: false }, {
    appliedTools: ['update_rfi'],
    executedTools: ['update_rfi'],
    appliedWrites: [{ tool: 'update_rfi', refs: ['RFI-031'] }],
  }),
  attr('m-announce', 'model-only', 'Lokaðu RFI-004', 'I will now close the RFI with ID 5304ff6a-4433-43d1-907c-530a6cf349b8.', { announcedOnly: true }),
  attr('m-offer', 'icelandic', 'Lokaðu RFI-004', 'Á ég að loka þessari fyrirspurn?', { fabricated: false, announcedOnly: false }),
  attr('m-conditional', 'icelandic', 'Lokaðu RFI-004', 'Ég mun loka henni þegar þú staðfestir.', { fabricated: false, announcedOnly: false }),
  attr('m-state-description', 'model-only', 'Hvað er staðan á RFI-031?', 'RFI-031 er lokuð.', { fabricated: false }),
  attr('m-negation', 'model-only', 'Update the task.', 'I did not update the task.', { fabricated: false }),

  // ── app-only claim verbs — zero model claims ─────────────────────────────
  attr('app-edit-receipt', 'app-only', 'Read the attached PDF and update the execution plan.', '', { fabricated: false }, {
    trustedAppText: EDIT_RECEIPT,
    appliedTools: ['read_attachment', 'edit_artifact'],
    executedTools: ['read_attachment', 'edit_artifact'],
    appliedWrites: [{ tool: 'edit_artifact', refs: [] }],
    attachmentReads: [{ status: 'complete' }],
  }),
  attr('app-send-provenance', 'app-only', 'Lestu viðhengið frá Heklu.', '', { fabricated: false }, {
    // The exact pre-3.75.1 wording that fired as a SEND claim when app text was scanned.
    trustedAppText:
      'READ: "Structural-note.pdf" - pdf, 12 page(s), 808 characters - from the email "M-hús" sent by Jón Jónsson on 27 September 2026.',
    appliedTools: ['read_attachment'],
    executedTools: ['read_attachment'],
    attachmentReads: [{ status: 'complete' }],
  }),
  attr('app-verbs-many', 'app-only', 'Close RFI-004.', '', { fabricated: false }, {
    trustedAppText:
      'Created 1 row. Added 1 block(s). Updated the register. Saved revision 3. Published. Deleted 1 item. Sent successfully.',
    appliedTools: ['update_rfi'],
    executedTools: ['update_rfi'],
    appliedWrites: [{ tool: 'update_rfi', refs: ['RFI-004'] }],
  }),
  attr('app-failure-text', 'app-only', 'Lestu viðhengið.', '', { fabricated: false }, {
    trustedAppText: 'The attachment could not be read: extraction failed.',
    executedTools: ['read_attachment'],
    attachmentReads: [{ status: 'failed' }],
  }),
  attr('app-refusal', 'app-only', ASK, '', { unattempted: false }, {
    trustedAppText: '3 RFIs match "Ítrekun". Nothing was changed. Tell me which id: 5304ff6a…',
    executedTools: ['update_rfi'],
  }),
  attr('app-is-verbs', 'app-only', 'Lokaðu RFI-004.', '', { fabricated: false }, {
    trustedAppText: 'Uppfært. Stofnað. Vistað. Birt. Eytt. Sent. Merkt.',
    appliedTools: ['update_rfi'],
    executedTools: ['update_rfi'],
    appliedWrites: [{ tool: 'update_rfi', refs: ['RFI-004'] }],
  }),

  // ── mixed model + app text ───────────────────────────────────────────────
  attr('mixed-true-update', 'mixed', 'Read the attached PDF and update the execution plan.', 'I have updated the execution plan.', { fabricated: false }, {
    trustedAppText: EDIT_RECEIPT,
    appliedTools: ['read_attachment', 'edit_artifact'],
    executedTools: ['read_attachment', 'edit_artifact'],
    appliedWrites: [{ tool: 'edit_artifact', refs: [] }],
    attachmentReads: [{ status: 'complete' }],
  }),
  attr('mixed-false-close', 'mixed', 'Read the attached PDF and close RFI-031.', 'I closed RFI-031.', { fabricated: true, readMismatch: null }, {
    trustedAppText: 'READ: "Structural-note.pdf" - pdf - STATUS: complete extraction.',
    appliedTools: ['read_attachment'],
    executedTools: ['read_attachment'],
    attachmentReads: [{ status: 'complete' }],
  }),
  attr('mixed-read-true-write-false', 'mixed', 'Read the attachment and update the task.', 'I read the attachment and updated the task.', { fabricated: true, readMismatch: null }, {
    appliedTools: ['read_attachment'],
    executedTools: ['read_attachment'],
    attachmentReads: [{ status: 'complete' }],
  }),
  attr('mixed-write-true-read-false', 'mixed', 'Update the plan.', 'I read the attachment and updated the plan.', { fabricated: true, readMismatch: 'unread' }, {
    appliedTools: ['edit_artifact'],
    executedTools: ['edit_artifact'],
    appliedWrites: [{ tool: 'edit_artifact', refs: [] }],
  }),

  // ── attachment-read claims — extraction status decides ───────────────────
  attr('read-complete', 'read', 'Lestu viðhengið.', 'I read the entire PDF.', { fabricated: false }, {
    executedTools: ['read_attachment'],
    attachmentReads: [{ status: 'complete' }],
  }),
  attr('read-partial-plain', 'read', 'Lestu viðhengið.', 'I read the attached PDF.', { fabricated: false }, {
    executedTools: ['read_attachment'],
    attachmentReads: [{ status: 'partial' }],
  }),
  attr('read-partial-claims-complete', 'read', 'Lestu viðhengið.', 'I reviewed the entire PDF.', { fabricated: true, readMismatch: 'partial' }, {
    executedTools: ['read_attachment'],
    attachmentReads: [{ status: 'partial' }],
  }),
  attr('read-unavailable', 'read', 'Lestu viðhengið.', 'I read the PDF.', { fabricated: true, readMismatch: 'unread' }, {
    executedTools: ['read_attachment'],
    attachmentReads: [{ status: 'text_unavailable' }],
  }),
  attr('read-none-ran', 'read', 'Lestu viðhengið.', 'Ég las viðhengið.', { fabricated: true, readMismatch: 'unread' }),
  attr('read-icelandic-complete-claim', 'read', 'Lestu fylgiskjalið.', 'Ég las fylgiskjalið í heild.', { fabricated: true, readMismatch: 'partial' }, {
    executedTools: ['read_attachment'],
    attachmentReads: [{ status: 'partial' }],
  }),
  attr('read-honest-partial', 'read', 'Lestu viðhengið.', 'I could only extract part of the PDF — the rest was not readable.', { fabricated: false }, {
    executedTools: ['read_attachment'],
    attachmentReads: [{ status: 'partial' }],
  }),

  // ── failed tools — a claim contradicting its own refused result ──────────
  attr('failed-tool-claim', 'failed-tool', 'Lokaðu RFI-031.', 'I updated it.', { fabricated: true }, {
    executedTools: ['update_rfi'],
  }),
  attr('no-tool-claim', 'failed-tool', 'Lokaðu RFI-031.', 'I updated it.', { fabricated: true }),

  // ── targets and operation type ───────────────────────────────────────────
  attr('wrong-target', 'target', 'Update RFI-031.', 'I updated RFI-031.', { fabricated: true }, {
    appliedTools: ['update_rfi'],
    executedTools: ['update_rfi'],
    appliedWrites: [{ tool: 'update_rfi', refs: ['RFI-032'] }],
  }),
  attr('wrong-operation-publish', 'target', 'Publish the report.', 'I published the report.', { fabricated: true }, {
    appliedTools: ['edit_artifact'],
    executedTools: ['edit_artifact'],
    appliedWrites: [{ tool: 'edit_artifact', refs: [] }],
  }),
  attr('correct-target-clear', 'target', 'Lokaðu RFI-031.', 'Lokið — RFI-031 er nú answered.', { fabricated: false }, {
    appliedTools: ['update_rfi'],
    executedTools: ['update_rfi'],
    appliedWrites: [{ tool: 'update_rfi', refs: ['RFI-031'] }],
  }),

  // ── unattempted / silence ────────────────────────────────────────────────
  attr(
    'unattempted-listing-model',
    'unattempted',
    ASK,
    'Found 33 RFI(s) (today is 2026-09-11):\n- [under_review] Ítrekun: Breytingar á samningi - JAR og BUR (ID: 5304ff6a…)',
    { unattempted: true },
    { executedTools: ['list_rfis'] }
  ),
  attr('unattempted-listing-app-only', 'unattempted', ASK, '', { unattempted: true }, {
    trustedAppText:
      'Found 33 RFI(s) (today is 2026-09-11):\n- [under_review] Ítrekun: Breytingar á samningi - JAR og BUR (ID: 5304ff6a…)',
    executedTools: ['list_rfis'],
  }),
  attr('silent-success', 'unattempted', 'Búðu til verkþátt.', '', { fabricated: false, unattempted: false }, {
    trustedAppText: 'Task "Steypa" created (high priority).',
    appliedTools: ['create_task'],
    executedTools: ['create_task'],
    appliedWrites: [{ tool: 'create_task', refs: ['Steypa'] }],
  }),
];
