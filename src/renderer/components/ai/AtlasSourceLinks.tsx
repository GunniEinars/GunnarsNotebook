/**
 * Chat → SOURCE. The last mile of the provenance experience.
 *
 * The ledger stores a canonical id for every message Atlas read, the evidence
 * dialog opens one by id, and the proposal cards already link to the
 * communication a finding rests on — but an ANSWER in chat could not. A reply
 * saying *"the consultant confirmed the lift-pit detail"* carried `[id:…]` in
 * its prose and nothing a person could click, so the only way to check it was to
 * leave the conversation and hunt through the communications panel.
 *
 * This renders that click. It is deliberately NOT a second citation framework:
 * it extracts the id contract the answers already carry, asks the ONE ledger
 * whether each id is a communication, and opens the EXISTING
 * `CommunicationDetailDialog` for the ones that are. An id that belongs to a
 * task or an RFI resolves to nothing here and renders nothing — which is why the
 * ledger is asked rather than the shape of the string trusted.
 *
 * Constraints that shape the code:
 *   • An answer is prose. Nothing is rewritten, no ids are stripped from the
 *     text, and no reference is invented — a chat bubble must never gain a link
 *     the evidence does not support.
 *   • Rendering happens on every message of every conversation, so lookups are
 *     cached by id for the session: a primary-key read is cheap, but a chat
 *     re-render is not the place to spend even that.
 *   • Nothing here mutates, analyses or re-reads the provider.
 */

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText } from 'lucide-react';

import { CommunicationDetailDialog } from '../communications/CommunicationDetailDialog';
import { ipc } from '../../lib/ipc';
import { appWarn } from '../../store/useLogStore';

/** How many references one message may offer — a wall of chips helps nobody. */
const MAX_SOURCE_LINKS = 5;

/**
 * The id contract every Atlas answer can carry: `[id:UUID]`, or the parenthesised
 * form some models produce. Kept to UUIDs so a stray `[id:task_42]` is not even
 * looked up — the ledger is asked about real ids only.
 */
const ID_PATTERN = /\[id:\s*([0-9a-fA-F-]{36})\]/g;

export function extractReferencedIds(text: string): string[] {
  const found: string[] = [];
  for (const match of String(text ?? '').matchAll(ID_PATTERN)) {
    const id = match[1].toLowerCase();
    if (!found.includes(id)) found.push(id);
  }
  return found.slice(0, MAX_SOURCE_LINKS);
}

/**
 * `undefined` = not looked up yet, `null` = asked and it is not a communication.
 * Cached for the session: a communication row's identity never changes, and the
 * cache is what keeps a re-rendered conversation from re-querying every id.
 */
const ledgerCache = new Map<string, { id: string; label: string } | null>();

export function __resetSourceLinkCache(): void {
  ledgerCache.clear();
}

interface ResolvedSource {
  id: string;
  label: string;
}

export function AtlasSourceLinks({ content }: { content: string }) {
  const { t } = useTranslation(['ai']);
  const ids = useMemo(() => extractReferencedIds(content), [content]);
  const [sources, setSources] = useState<ResolvedSource[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    if (ids.length === 0) {
      setSources([]);
      return;
    }
    let cancelled = false;

    const fromCache: ResolvedSource[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const hit = ledgerCache.get(id);
      if (hit === undefined) missing.push(id);
      else if (hit) fromCache.push(hit);
    }

    void (async () => {
      const fetched: ResolvedSource[] = [];
      for (const id of missing) {
        try {
          const row = await ipc.communication.get(id);
          if (row && row.id) {
            const label = String(row.subject || row.senderName || row.senderEmail || '').trim();
            const entry = { id: row.id, label: label || t('ai:sourceUntitled') };
            ledgerCache.set(id, entry);
            fetched.push(entry);
          } else {
            ledgerCache.set(id, null); // a real id, but not a communication
          }
        } catch (e) {
          // A failed lookup is not cached — a transient read error must not
          // permanently hide a source.
          appWarn('[AtlasSources]', 'Could not resolve a referenced source', { id, error: String(e) });
        }
      }
      if (cancelled) return;
      // Keep the order the answer used.
      const byId = new Map([...fromCache, ...fetched].map((s) => [s.id, s]));
      setSources(ids.map((id) => byId.get(id)).filter((s): s is ResolvedSource => !!s));
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join(',')]);

  if (sources.length === 0) return null;

  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="atlas-source-links">
      <span className="text-[10px] uppercase tracking-wide text-muted-foreground/70">
        {t('ai:sourcesLabel')}
      </span>
      {sources.map((source) => (
        <button
          key={source.id}
          type="button"
          data-testid="atlas-source-link"
          onClick={() => setOpenId(source.id)}
          className="inline-flex max-w-[16rem] items-center gap-1 rounded-full border bg-background/60 px-2 py-0.5 text-[11px] hover:bg-accent hover:text-accent-foreground focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          title={t('ai:viewSourceHint')}
        >
          <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{source.label}</span>
        </button>
      ))}
      <CommunicationDetailDialog communicationId={openId} onOpenChange={(open) => !open && setOpenId(null)} />
    </div>
  );
}
