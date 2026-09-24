/**
 * The line the user can trust: "✓ Task created — AF-203".
 *
 * `buildNaturalConfirmation` already composes a sentence around a tool result,
 * and since the Ölgerðin incident it refuses to compose one at all when
 * `wasApplied()` is false. But that sentence is yielded into the chat as TEXT —
 * indistinguishable from a model writing "Done — task created" itself. The
 * acceptance standard is explicit: a genuine app-confirmed action and a model
 * saying "done" must LOOK different, and a model must not be able to forge the
 * verified styling.
 *
 * So the verified line is not detected in text and it is not parsed from prose.
 * It is CONSTRUCTED here, from the tool result the app itself produced, and it
 * travels as `metadata.verifiedConfirmations` on the response — a channel the
 * model cannot write to. The UI renders that channel with `data-verified`, and
 * plain prose never receives it.
 *
 * Pure except for the `wasApplied()` import (itself pure).
 */

import { wasApplied } from '../toolOutcome';

export interface VerifiedConfirmation {
  /** The write tool that produced it. */
  tool: string;
  /** What the UI renders: `✓ Task created — Stálvirki`. */
  text: string;
  at: number;
}

/** Human label for a write tool, derived from its name — never from the model. */
function labelFor(tool: string): string {
  const n = String(tool ?? '').toLowerCase();
  const entity = (word: string) =>
    word
      .split(/[_\s]+/)
      .filter(Boolean)
      .map((w) => (w === 'rfi' ? 'RFI' : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(' ');

  // Named cases first, because the entity word is not always the second token.
  switch (n) {
    case 'create_project':
      return 'Project created';
    case 'create_task':
      return 'Task created';
    case 'create_note':
      return 'Note created';
    case 'create_event':
      return 'Event created';
    case 'update_tasks':
      return 'Tasks updated';
    case 'log_email':
      return 'Email logged';
    case 'update_email':
      return 'Email updated';
    case 'link_entities':
      return 'Entities linked';
    case 'reschedule_project':
      return 'Schedule re-baselined';
    case 'sync_calendar':
      return 'Calendar synced';
    case 'send_telegram_message':
      return 'Message sent';
    case 'analyze_and_create_tasks':
      return 'Tasks created from analysis';
    case 'create_artifact':
      return 'Artifact created';
    case 'edit_artifact':
      return 'Artifact updated';
    case 'publish_artifact':
      return 'Document published';
    case 'create_meeting_minutes':
      return 'Meeting minutes recorded';
    case 'create_document':
      return 'Document created';
    case 'generate_document':
      return 'Document generated';
  }

  const verb = n.startsWith('create_') || n.startsWith('add_') || n.startsWith('log_')
    ? 'created'
    : n.startsWith('delete_') || n.startsWith('unlink_')
      ? 'deleted'
      : n.startsWith('publish_')
        ? 'published'
        : n.startsWith('send_')
          ? 'sent'
          : n.startsWith('sync_')
            ? 'synced'
            : n.startsWith('link_')
              ? 'linked'
              : 'updated';
  const entityWord = n.replace(
    /^(create|add|log|update|delete|unlink|publish|send|sync|link|resolve|schedule|save|edit|generate|reschedule)_/,
    ''
  );
  return `${entity(entityWord || 'record')} ${verb}`;
}

/**
 * The read-back detail — a title, a name, a reference — for the confirmation.
 *
 * Taken from the RESULT text first: that string is composed by the handler from
 * the row it actually wrote, which is the read-back the honesty rules require.
 * An argument is only ever a fallback (the create paths that echo the written
 * title do so from the result; `targetName` in an update call is the model's
 * alias for a row that was then resolved).
 */
function detailFor(args: Record<string, any> | undefined, resultText: string): string {
  const result = String(resultText ?? '');
  const quoted = result.match(/"([^"\n]{2,120})"/);
  if (quoted) return quoted[1].trim();

  for (const key of ['targetName', 'title', 'name', 'subject', 'rfiNo', 'coNumber', 'refNo', 'packageNo']) {
    const value = args?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/**
 * Build the verified confirmation for one executed tool call, or null.
 *
 * ONLY an applied WRITE produces one. A read that succeeded changes nothing and
 * confirming it as a change would be the exact confusion this module removes;
 * a write that was refused produces nothing because `wasApplied()` is false —
 * its own refusal message is the user-facing outcome.
 */
export function buildVerifiedConfirmation(
  tool: string,
  args: Record<string, any> | undefined,
  resultText: string,
  metadata?: Record<string, unknown>
): VerifiedConfirmation | null {
  if (!tool) return null;
  if (!isWriteConfirmationTool(tool)) return null;
  if (!wasApplied(resultText, metadata)) return null;

  const detail = detailFor(args, resultText);
  return {
    tool,
    text: `✓ ${labelFor(tool)}${detail ? ` — ${detail}` : ''}`,
    at: Date.now(),
  };
}

/**
 * Which tools earn a verified line. Writes only — and never `show_result`,
 * which renders content rather than changing a row.
 */
const VERIFIED_TOOL_RE =
  /^(?:create_|update_|delete_|add_|log_|save_|publish_|send_|sync_|link_|unlink_|resolve_|schedule_|edit_|reschedule_|scaffold_|refine_|generate_)/;

function isWriteConfirmationTool(tool: string): boolean {
  const n = String(tool ?? '').toLowerCase();
  if (n === 'show_result' || n === 'web_search' || n === 'global_search') return false;
  return VERIFIED_TOOL_RE.test(n);
}
