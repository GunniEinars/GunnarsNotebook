/**
 * App-generated verified confirmations — the ONE way "✓ Task created — X"
 * reaches the screen.
 *
 * A model can write that exact string as prose, and prose must never look
 * verified. So nothing here is derived from the answer text: the lines are
 * constructed by `atlasRuntime/verifiedConfirmation.ts` from tool results that
 * passed `wasApplied()`, travel on `AgentResponse.metadata.verifiedConfirmations`
 * (a channel a model cannot write to), and are rendered only from there.
 *
 * The native acceptance asserts both halves: a fabricated "✓ Task created" in
 * model prose produces no `[data-verified]` element, and a real create does.
 */
import { CheckCircle2, ShieldAlert } from 'lucide-react';

export interface VerifiedConfirmationData {
  /** The write tool that produced it, e.g. `create_task`. */
  tool: string;
  /** The rendered line, e.g. `✓ Task created — AF-203`. */
  text: string;
  /** Epoch ms, for a stable React key. */
  at: number;
}

export function VerifiedConfirmations({
  confirmations,
}: {
  confirmations?: VerifiedConfirmationData[] | null;
}) {
  if (!confirmations || confirmations.length === 0) return null;
  return (
    <div
      className="mt-2 space-y-1"
      data-testid="atlas-verified-confirmations"
      aria-label="Verified changes"
    >
      {confirmations.map((c, i) => (
        <div
          key={`${c.tool}-${c.at}-${i}`}
          data-verified="true"
          data-tool={c.tool}
          className="flex items-start gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5"
        >
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span className="text-xs font-medium text-emerald-800 dark:text-emerald-300">{c.text}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * A claim correction, on its own.
 *
 * Stored as a typed history entry (`kind: 'claim_correction'`) so it stays
 * visible and auditable while being excluded from every later model-history
 * build — the model must not read its own correction as an outstanding task.
 * See `atlasRuntime/historySemantics.ts`.
 */
export function ClaimCorrection({ content }: { content: string }) {
  if (!content?.trim()) return null;
  return (
    <div
      className="mt-2 flex items-start gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-2.5 py-1.5"
      data-testid="atlas-claim-correction"
    >
      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
      <span className="whitespace-pre-wrap text-xs text-amber-900 dark:text-amber-200">{content}</span>
    </div>
  );
}
