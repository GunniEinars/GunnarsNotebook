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

export interface EmailIntel {
  id: string;
  projectId: string | null;
  projectName?: string | null;
  senderName: string;
  senderEmail: string;
  senderCompany: string;
  subject: string;
  emailDate: number | null;
  rawText: string;
  summary: string;
  urgency: EmailUrgency;
  status: EmailStatus;
  suggestedActions: EmailSuggestedAction[];
  linkedItems: EmailLinkedItem[];
  createdAt: number;
  updatedAt: number;
}

export function noteToEmailIntel(note: any): EmailIntel {
  const m: Record<string, any> = (() => {
    try {
      if (typeof note.metadata === 'string') return JSON.parse(note.metadata);
      if (note.metadata && typeof note.metadata === 'object') return note.metadata as Record<string, any>;
      return {};
    } catch {
      return {};
    }
  })();

  const parseSafe = (val: any, fallback: any[]) => {
    try {
      if (Array.isArray(val)) return val;
      return val ? JSON.parse(val) : fallback;
    } catch {
      return fallback;
    }
  };

  return {
    id: note.id,
    projectId: note.projectId ?? null,
    projectName: m.projectName ?? null,
    senderName: String(m.senderName ?? ''),
    senderEmail: String(m.senderEmail ?? ''),
    senderCompany: String(m.senderCompany ?? ''),
    subject: String(m.subject ?? note.title ?? ''),
    emailDate: m.emailDate ?? null,
    rawText: note.content ?? '',
    summary: String(m.summary ?? ''),
    urgency: (m.urgency as EmailUrgency) ?? 'routine',
    status: (m.status as EmailStatus) ?? 'new',
    suggestedActions: parseSafe(m.suggestedActions, []),
    linkedItems: parseSafe(m.linkedItems, []),
    createdAt: note.createdAt ?? Date.now(),
    updatedAt: note.updatedAt ?? Date.now(),
  };
}

export async function updateEmailIntelMeta(
  id: string,
  patch: Partial<{
    status: EmailStatus;
    suggestedActions: EmailSuggestedAction[];
    linkedItems: EmailLinkedItem[];
  }>,
  currentMeta: Record<string, any>
): Promise<void> {
  const { tauriAdapter } = await import('../../lib/tauriAdapter');
  const newMeta: Record<string, any> = { ...currentMeta };

  if (patch.status !== undefined) newMeta.status = patch.status;
  if (patch.suggestedActions !== undefined)
    newMeta.suggestedActions = JSON.stringify(patch.suggestedActions);
  if (patch.linkedItems !== undefined)
    newMeta.linkedItems = JSON.stringify(patch.linkedItems);

  await tauriAdapter.invoke('note:update', { id, data: { metadata: newMeta } });
}
