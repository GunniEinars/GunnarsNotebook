import type { EmailIntel as EmailIntelWire } from '../../lib/bindings';
import { ipc } from '../../lib/ipc';

// Retained for filtering legacy notes (pre-v19, email intel was stored as notes).
export const EMAIL_INTEL_TYPE = 'email_intel' as const;

export type EmailUrgency = 'routine' | 'action_required' | 'urgent';
export type EmailStatus = 'new' | 'noted' | 'action_pending' | 'resolved';
export type EmailActionType = 'task' | 'rfi' | 'risk' | 'event';

export interface EmailSuggestedAction {
  id: string;
  type: EmailActionType;
  reason: string;
  prefilled: Record<string, any>;
  executed: boolean;
  createdId?: string;
  createdLabel?: string;
}

export interface EmailLinkedItem {
  type: EmailActionType;
  id: string;
  label: string;
}

// Derived from the ts-rs–generated wire type (Rust EmailIntel = source of truth,
// schema v19 `email_intel` table). Enums + action arrays narrowed to their UI shapes;
// projectName is a UI-only convenience (looked up from the project list).
// A Rust field rename/retype now fails compilation here.
export interface EmailIntel
  extends Omit<EmailIntelWire, 'urgency' | 'status' | 'suggestedActions' | 'linkedItems'> {
  urgency: EmailUrgency;
  status: EmailStatus;
  suggestedActions: EmailSuggestedAction[];
  linkedItems: EmailLinkedItem[];
  projectName?: string | null;
}

/**
 * Patch an email-intel record (status / suggested actions / linked items) in the
 * v19 table. Replaces the old notes-metadata re-serialisation path.
 */
export async function updateEmailIntel(
  id: string,
  patch: Partial<Pick<EmailIntel, 'status' | 'suggestedActions' | 'linkedItems'>>,
): Promise<void> {
  await ipc.emailIntel.update(id, patch as Partial<EmailIntelWire>);
}
