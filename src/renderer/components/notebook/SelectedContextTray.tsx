import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/button';
import { FileText, Image, File, X, Folder, ChevronDown, ChevronUp } from 'lucide-react';
import type { SelectedFile } from '../../lib/library/projectLibrary';

interface SelectedContextTrayProps {
  files: SelectedFile[];
  onRemove: (docId: string) => void;
  onClear?: () => void;
}

function fileIcon(type: string) {
  if (type.includes('image')) return <Image className="h-3.5 w-3.5 shrink-0" />;
  if (type.includes('pdf') || type.includes('word') || type.includes('doc'))
    return <FileText className="h-3.5 w-3.5 shrink-0" />;
  return <File className="h-3.5 w-3.5 shrink-0" />;
}

/**
 * The persistent selected-context area. It shows what Atlas will receive for the
 * NEXT turn, independent of which folder the user is currently browsing. Each
 * entry is keyed by its canonical file id, carries its folder (and project when
 * known), and can be removed without navigating back to its folder.
 *
 * The list is BOUNDED and scrolls on its own. Without a cap the chip wrap grew
 * with the selection and — being `shrink-0` in the sidebar column — squeezed the
 * folder/file browser to zero height once enough files were picked (the
 * behaviour reported on the Ölgerðin project library). Collapsing keeps the
 * selection intact and hands the browser the whole column; the compact count is
 * what the user sees instead. Selection state lives in the parent, so neither
 * scrolling nor collapsing can lose it.
 */
export function SelectedContextTray({ files, onRemove, onClear }: SelectedContextTrayProps) {
  const { t } = useTranslation(['notebook']);
  const [collapsed, setCollapsed] = useState(false);
  const count = files.length;

  return (
    <div className="space-y-2" data-testid="selected-context-tray">
      <div className="flex items-center justify-between px-1 gap-1">
        <button
          type="button"
          className="flex items-center gap-1 min-w-0 text-[10px] font-bold uppercase tracking-widest text-muted-foreground hover:text-foreground"
          onClick={() => setCollapsed((v) => !v)}
          aria-expanded={!collapsed}
          aria-controls="selected-context-list"
          title={
            collapsed
              ? t('notebook:nbSelectedContextExpand')
              : t('notebook:nbSelectedContextCollapse')
          }
        >
          {collapsed ? (
            <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronUp className="h-3 w-3 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">{t('notebook:nbSelectedContext')}</span>
          {count > 0 && (
            <span
              className="shrink-0 rounded-full bg-primary/10 text-primary px-1.5 text-[9px] tabular-nums"
              data-testid="selected-context-count"
            >
              {count}
            </span>
          )}
        </button>
        {count > 0 && onClear && (
          <button
            type="button"
            className="text-[10px] text-muted-foreground hover:text-destructive shrink-0"
            onClick={onClear}
          >
            {t('notebook:nbSelectedContextClear')}
          </button>
        )}
      </div>

      {collapsed ? (
        <p
          className="px-1 text-xs text-muted-foreground/70"
          data-testid="selected-context-collapsed-summary"
        >
          {count > 0
            ? t('notebook:nbSelectedContextCollapsed', { n: count })
            : t('notebook:nbSelectedContextNone')}
        </p>
      ) : count === 0 ? (
        <p className="px-1 text-xs text-muted-foreground/70">
          {t('notebook:nbSelectedContextNone')}
        </p>
      ) : (
        // Bounded height with its OWN scroll. The chips stay readable (they do
        // not shrink) while the sidebar keeps a usable browse area above.
        <div
          id="selected-context-list"
          data-testid="selected-context-scroll"
          className="max-h-28 overflow-y-auto pr-1"
        >
          <div className="flex flex-wrap gap-1.5">
            {files.map(({ doc, folderName }) => (
              <span
                key={doc.id}
                className="group inline-flex items-center gap-1.5 max-w-full rounded-full border bg-card/80 pl-1.5 pr-1 py-1 text-xs"
                title={`${doc.name} — ${folderName}`}
              >
                {fileIcon(doc.type)}
                <span className="truncate max-w-[160px]">{doc.name}</span>
                <span className="inline-flex items-center gap-0.5 text-[9px] text-muted-foreground shrink-0">
                  <Folder className="h-2.5 w-2.5" />
                  {folderName}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-4 w-4 shrink-0 opacity-60 hover:opacity-100"
                  onClick={() => onRemove(doc.id)}
                  aria-label={`${t('notebook:nbSelectedContextRemove')} ${doc.name}`}
                  title={t('notebook:nbSelectedContextRemove')}
                >
                  <X className="h-3 w-3" />
                </Button>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
