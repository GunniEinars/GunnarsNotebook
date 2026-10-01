import { useTranslation } from 'react-i18next';
import { Button } from '../ui/button';
import { FileText, Image, File, X, Folder } from 'lucide-react';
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
 */
export function SelectedContextTray({ files, onRemove, onClear }: SelectedContextTrayProps) {
  const { t } = useTranslation(['notebook']);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1">
        <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
          {t('notebook:nbSelectedContext')}
        </span>
        {files.length > 0 && onClear && (
          <button
            type="button"
            className="text-[10px] text-muted-foreground hover:text-destructive"
            onClick={onClear}
          >
            {t('notebook:nbSelectedContextClear')}
          </button>
        )}
      </div>

      {files.length === 0 ? (
        <p className="px-1 text-xs text-muted-foreground/70">
          {t('notebook:nbSelectedContextNone')}
        </p>
      ) : (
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
      )}
    </div>
  );
}
