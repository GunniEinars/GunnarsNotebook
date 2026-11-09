/**
 * Pick an already-uploaded Notebook document to link to a meeting.
 *
 * This is a READ-ONLY picker: it lists the documents in the notebooks linked to
 * ONE project and hands the chosen document id to the caller, which links it by
 * reference. It never uploads, copies or re-ingests a file, and it never creates
 * a meeting record — the caller owns that write.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText, Loader2, Search } from 'lucide-react';
import { tauriAdapter } from '../../lib/tauriAdapter';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Input } from '../ui/input';

export interface NotebookSourceDocument {
  id: string;
  name: string;
  knowledgeBaseId: string;
  knowledgeBaseName: string;
}

export function NotebookSourcePicker({
  open,
  onOpenChange,
  projectId,
  onSelect,
  busy = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The meeting's project. A document from another project's notebook is never offered. */
  projectId: string;
  onSelect: (document: NotebookSourceDocument) => void | Promise<void>;
  busy?: boolean;
}) {
  const { t } = useTranslation(['calendar']);
  const [documents, setDocuments] = useState<NotebookSourceDocument[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');



  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setQuery('');
    setError('');
    if (!projectId) {
      setDocuments([]);
      return;
    }
    setLoading(true);
    (async () => {
      try {
        const linked =
          (await tauriAdapter.invoke<any[]>('project:getLinkedKnowledgeBases', projectId)) || [];
        const rows: NotebookSourceDocument[] = [];
        for (const kb of linked) {
          try {
            const docs =
              (await tauriAdapter.invoke<any[]>('knowledgebase:listDocuments', kb.id)) || [];
            for (const doc of docs) {
              const id = String(doc?.id ?? '');
              if (!id) continue;
              rows.push({
                id,
                name: String(doc?.name ?? doc?.fileName ?? '(untitled)'),
                knowledgeBaseId: String(kb.id),
                knowledgeBaseName: String(kb.name ?? ''),
              });
            }
          } catch {
            // One unreadable notebook does not hide the others; the error below
            // is only shown when NO document could be read at all.
          }
        }
        if (cancelled) return;
        setDocuments(rows);
        if (rows.length === 0 && linked.length > 0) {
          setError(t('calendar:notebookSourcePickerFailed'));
        }
      } catch {
        if (!cancelled) {
          setDocuments([]);
          setError(t('calendar:notebookSourcePickerFailed'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, projectId, t]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter(
      (d) =>
        d.name.toLowerCase().includes(q) || d.knowledgeBaseName.toLowerCase().includes(q),
    );
  }, [documents, query]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* This picker lives inside a moving detail panel. A stray outside
          interaction (the panel re-rendering under the pointer) must not close
          the dialog while the user is choosing a document. */}
      <DialogContent
        className="sm:max-w-2xl"
        onInteractOutside={(e) => e.preventDefault()}
        onPointerDownOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{t('calendar:notebookSourcePickerTitle')}</DialogTitle>
          <DialogDescription>{t('calendar:notebookSourcePickerDescription')}</DialogDescription>
        </DialogHeader>

        {!projectId ? (
          <p className="text-sm text-muted-foreground">{t('calendar:notebookSourcePickerChooseProject')}</p>
        ) : (
          <>
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('calendar:notebookSourcePickerSearch')}
                className="pl-8"
              />
            </div>

            <div className="max-h-80 overflow-y-auto rounded-md border">
              {loading ? (
                <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {t('calendar:notebookSourcePickerLoading')}
                </div>
              ) : error ? (
                <p className="p-4 text-sm text-destructive">{error}</p>
              ) : filtered.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">
                  {t('calendar:notebookSourcePickerEmpty')}
                </p>
              ) : (
                <ul className="divide-y">
                  {filtered.map((doc) => (
                    <li key={doc.id}>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void onSelect(doc)}
                        className="flex w-full items-start gap-2 px-3 py-2 text-left text-sm hover:bg-muted/60 disabled:opacity-60"
                      >
                        <FileText className="mt-0.5 h-4 w-4 shrink-0 text-purple-500" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{doc.name}</span>
                          {doc.knowledgeBaseName && (
                            <span className="block truncate text-xs text-muted-foreground">
                              {doc.knowledgeBaseName}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
