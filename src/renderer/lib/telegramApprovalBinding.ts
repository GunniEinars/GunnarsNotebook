/**
 * Telegram approval result binding (P1-01).
 *
 * Rust already refuses a callback whose sender, chat, approval id or project
 * does not match the binding recorded when the card was delivered. This is the
 * renderer's own fail-closed re-check: a drained result may only act on the
 * SAME pending approval in the SAME project. A missing project id is refused
 * rather than treated as a wildcard.
 */
export interface TelegramApprovalDrainResult {
  approvalId: string;
  approved: boolean;
  projectId?: string;
}

export function telegramApprovalMatchesRequest(
  result: TelegramApprovalDrainResult,
  request: { id: string; projectId: string }
): boolean {
  if (!result || result.approvalId !== request.id) return false;
  if (typeof result.projectId !== 'string' || result.projectId.length === 0) return false;
  if (typeof request.projectId !== 'string' || request.projectId.length === 0) return false;
  return result.projectId === request.projectId;
}
