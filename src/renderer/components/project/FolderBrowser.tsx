import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/button';
import {
  FolderOpen,
  File,
  Folder,
  Trash2,
  RefreshCw,
  Loader2,
  Eye,
  ChevronRight,
  Unlink,
  X,
  FileText,
  ArrowUp,
  FilePlus,
  FolderPlus,
} from 'lucide-react';
import { Input } from '../ui/input';
import { ConfirmDialog, useConfirmDialog } from '../ui/confirm-dialog';
import { useProjectStore } from '../../store/useProjectStore';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { DATA_CHANGED_EVENT } from '../../lib/toolExecutor';

interface FolderBrowserProps {
  projectId: string;
}

interface FileEntry {
  name: string;
  type: 'file' | 'directory';
  size: number;
}

/**
 * Join path segments using the platform separator.
 * Handles mixed separators on Windows gracefully.
 */
function joinPath(...segments: string[]): string {
  return segments
    .join('/')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/');
}

/**
 * Folder Browser Component
 * Allows users to attach a system folder to a project for AI file operations.
 * Supports subdirectory navigation, file preview, and folder detachment.
 */
export function FolderBrowser({ projectId }: FolderBrowserProps) {
  const { t } = useTranslation(['project', 'common']);
  const [currentPath, setCurrentPath] = useState<string>('');
  const [rootPath, setRootPath] = useState<string>('');
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>('');
  const [previewFile, setPreviewFile] = useState<{
    name: string;
    content: string;
    truncated: boolean;
  } | null>(null);
  // Inline create state (replaces native prompt() which is blocked in WebView2)
  const [creating, setCreating] = useState<null | 'file' | 'folder'>(null);
  const [newName, setNewName] = useState('');
  const { confirm, dialogProps } = useConfirmDialog();
  const { projects, updateProject } = useProjectStore();

  const project = projects.find(p => p.id === projectId);

  // Get attached folder from project metadata
  const attachedFolder =
    typeof project?.metadata?.attachedFolder === 'string'
      ? (project.metadata.attachedFolder as string)
      : '';

  const loadFolderContents = useCallback(async (path: string, rootOverride?: string) => {
    // The root the Rust guard checks against. `rootOverride` exists because the
    // attach-folder flow lists the NEW folder before React has committed the new
    // rootPath state — without it the call would be measured against the OLD
    // root and refused.
    const rootForCall = rootOverride || rootPath || attachedFolder || null;
    if (!path) {
      setFiles([]);
      return;
    }

    try {
      setLoading(true);
      setError('');

      const result = await tauriAdapter.invoke<{ entries: FileEntry[]; warning?: string }>('system_fs_list', { path, root_folder: rootForCall });
      const entries = result?.entries || result as any;
      // Sort: directories first, then files, alphabetical within each group
      const sorted = (Array.isArray(entries) ? entries : []).sort((a: FileEntry, b: FileEntry) => {
        if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      setFiles(sorted);
      if ((result as any)?.warning) {
        setError((result as any).warning);
      }
    } catch (err) {
      console.error('[FolderBrowser] Failed to load contents:', err);
      setError(t('project:loadFolderFailed', { error: err instanceof Error ? err.message : String(err) }));
      setFiles([]);
    } finally {
      setLoading(false);
    }
  }, [t, rootPath, attachedFolder]);

  // Load folder contents when component mounts or attached folder changes
  useEffect(() => {
    if (attachedFolder && !rootPath) {
      setRootPath(attachedFolder);
      setCurrentPath(attachedFolder);
      loadFolderContents(attachedFolder);
    }
  }, [attachedFolder, rootPath, loadFolderContents]);

  // Auto-refresh when AI writes/deletes files in the attached folder
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.type === 'folder' && currentPath) {
        loadFolderContents(currentPath);
      }
    };
    window.addEventListener(DATA_CHANGED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler as EventListener);
  }, [currentPath, loadFolderContents]);

  const handlePickFolder = async () => {
    try {
      setLoading(true);
      setError('');

      const result = await tauriAdapter.invoke<{ canceled: boolean; folderPath: string }>(
        'dialog:openFolder'
      );

      if (!result.canceled && result.folderPath) {
        setRootPath(result.folderPath);
        setCurrentPath(result.folderPath);

        // Update project with attached folder
        await updateProject(projectId, {
          metadata: {
            ...project?.metadata,
            attachedFolder: result.folderPath,
          },
        });

        await loadFolderContents(result.folderPath, result.folderPath);
      }
    } catch (err) {
      console.error('[FolderBrowser] Error:', err);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleDetachFolder = async () => {
    try {
      setRootPath('');
      setCurrentPath('');
      setFiles([]);
      setPreviewFile(null);
      setError('');

      await updateProject(projectId, {
        metadata: {
          ...project?.metadata,
          attachedFolder: '',
        },
      });
    } catch (err) {
      console.error('[FolderBrowser] Detach error:', err);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleNavigateInto = (dirName: string) => {
    const newPath = joinPath(currentPath, dirName);
    setCurrentPath(newPath);
    setPreviewFile(null);
    loadFolderContents(newPath);
  };

  const handleNavigateUp = () => {
    if (!currentPath || currentPath === rootPath) return;
    // Go up one directory
    const parts = currentPath.replace(/\\/g, '/').split('/');
    parts.pop();
    const parentPath = parts.join('/') || '/';
    setCurrentPath(parentPath);
    setPreviewFile(null);
    loadFolderContents(parentPath);
  };

  const handleReadFile = async (fileName: string) => {
    if (!currentPath) return;

    try {
      const filePath = joinPath(currentPath, fileName);
      const result = await tauriAdapter.invoke<{ content: string; warning?: string }>('system_fs_read_text', { path: filePath, root_folder: rootPath || attachedFolder || null });
      const text = result?.content ?? '';
      const maxPreview = 5000;
      setPreviewFile({
        name: fileName,
        content: text.substring(0, maxPreview),
        truncated: text.length > maxPreview,
      });
      if (result?.warning) {
        setError(result.warning);
      }
    } catch (err) {
      // Fallback: try binary read for non-text files
      try {
        const filePath = joinPath(currentPath, fileName);
        const result = await tauriAdapter.invoke<{ data: number[]; warning?: string }>('system_fs_read', { path: filePath, root_folder: rootPath || attachedFolder || null });
        const byteData = result?.data || result as any;
        const text = new TextDecoder().decode(new Uint8Array(byteData));
        const maxPreview = 5000;
        setPreviewFile({
          name: fileName,
          content: text.substring(0, maxPreview) || '(binary content)',
          truncated: text.length > maxPreview,
        });
      } catch (fallbackErr) {
        setError(fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr));
      }
    }
  };

  const handleDeleteFile = (fileName: string) => {
    if (!currentPath) return;

    confirm(
      t('project:deleteFileDialogTitle'),
      t('project:deleteFileConfirmDescription', { name: fileName }),
      async () => {
        try {
          const filePath = joinPath(currentPath, fileName);
          await tauriAdapter.invoke('system_fs_delete', { path: filePath, root_folder: rootPath || attachedFolder || null });
          await loadFolderContents(currentPath);
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        }
      },
      'destructive'
    );
  };

  const startCreate = (kind: 'file' | 'folder') => {
    setNewName('');
    setCreating(kind);
  };

  const cancelCreate = () => {
    setCreating(null);
    setNewName('');
  };

  const handleConfirmCreate = async () => {
    if (!currentPath || !creating) return;
    const name = newName.trim();
    if (!name) {
      cancelCreate();
      return;
    }

    try {
      const targetPath = joinPath(currentPath, name);
      if (creating === 'file') {
        await tauriAdapter.invoke('system_fs_write_text', { path: targetPath, content: '', root_folder: rootPath || attachedFolder || null });
      } else {
        await tauriAdapter.invoke('system_fs_mkdir', { path: targetPath, root_folder: rootPath || attachedFolder || null });
      }
      cancelCreate();
      await loadFolderContents(currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  // Breadcrumb path segments relative to root
  const pathSegments = currentPath && rootPath
    ? currentPath.replace(/\\/g, '/').slice(rootPath.replace(/\\/g, '/').length).split('/').filter(Boolean)
    : [];

  const canNavigateUp = currentPath !== rootPath && currentPath.length > rootPath.length;

  return (
    <div className="space-y-3">
      {/* Header with attach/detach actions */}
      <div className="flex items-center gap-2">
        <Button onClick={handlePickFolder} disabled={loading} className="flex-1">
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin mr-2" />
          ) : (
            <FolderOpen className="h-4 w-4 mr-2" />
          )}
          {rootPath ? t('project:changeFolderButton') : t('project:attachFolderButton')}
        </Button>
        {rootPath && (
          <Button variant="outline" size="sm" onClick={handleDetachFolder} title={t('project:detachFolderTooltip')}>
            <Unlink className="h-4 w-4 mr-1" />
            {t('project:detachFolderButton')}
          </Button>
        )}
      </div>

      {/* Error display */}
      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded text-sm flex items-start justify-between">
          <span>{error}</span>
          <button onClick={() => setError('')} className="text-red-400 hover:text-red-600 ml-2">
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Root path display */}
      {rootPath && (
        <div className="text-sm">
          <span className="text-muted-foreground">{t('project:rootColonLabel')}</span>
          <code className="block bg-muted p-2 rounded mt-1 text-xs break-all font-mono">
            {rootPath}
          </code>
        </div>
      )}

      {/* Breadcrumb navigation */}
      {rootPath && (
        <div className="flex items-center gap-1 text-sm flex-wrap">
          <button
            className="text-blue-600 hover:underline font-medium"
            onClick={() => {
              setCurrentPath(rootPath);
              setPreviewFile(null);
              loadFolderContents(rootPath);
            }}
          >
            ./
          </button>
          {pathSegments.map((seg, i) => (
            <span key={i} className="flex items-center gap-1">
              <ChevronRight className="h-3 w-3 text-muted-foreground" />
              {i === pathSegments.length - 1 ? (
                <span className="font-medium">{seg}</span>
              ) : (
                <button
                  className="text-blue-600 hover:underline"
                  onClick={() => {
                    const targetPath = joinPath(rootPath, ...pathSegments.slice(0, i + 1));
                    setCurrentPath(targetPath);
                    setPreviewFile(null);
                    loadFolderContents(targetPath);
                  }}
                >
                  {seg}
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {/* File browser */}
      {rootPath && (
        <div className="border rounded-lg">
          {/* Toolbar */}
          <div className="flex items-center justify-between px-3 py-2 border-b bg-muted/30">
            <div className="flex items-center gap-2">
              {canNavigateUp && (
                <Button size="sm" variant="ghost" onClick={handleNavigateUp} title={t('project:goUpTooltip')}>
                  <ArrowUp className="h-3 w-3 mr-1" />
                  {t('project:upButtonLabel')}
                </Button>
              )}
              {creating ? (
                <div className="flex items-center gap-1">
                  {creating === 'file' ? (
                    <FilePlus className="h-3 w-3 text-muted-foreground" />
                  ) : (
                    <FolderPlus className="h-3 w-3 text-muted-foreground" />
                  )}
                  <Input
                    autoFocus
                    value={newName}
                    onChange={e => setNewName(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') handleConfirmCreate();
                      if (e.key === 'Escape') cancelCreate();
                    }}
                    placeholder={creating === 'file' ? t('project:newFileNamePlaceholder') : t('project:newFolderNamePlaceholder')}
                    className="h-7 w-40 text-sm"
                  />
                  <Button size="sm" variant="ghost" onClick={handleConfirmCreate} className="h-7">
                    {t('common:create')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={cancelCreate} className="h-7 w-7 p-0">
                    <X className="h-3 w-3" />
                  </Button>
                </div>
              ) : (
                <>
                  <Button size="sm" variant="ghost" onClick={() => startCreate('file')} title={t('project:newFileTooltip')}>
                    <FilePlus className="h-3 w-3 mr-1" />
                    {t('project:fileButtonLabel')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => startCreate('folder')} title={t('project:newFolderTooltip')}>
                    <FolderPlus className="h-3 w-3 mr-1" />
                    {t('project:folderButtonLabel')}
                  </Button>
                  <span className="text-sm text-muted-foreground">
                    {files.length === 1 ? t('project:itemCountOne', { n: files.length }) : t('project:itemCountOther', { n: files.length })}
                  </span>
                </>
              )}
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => loadFolderContents(currentPath)}
              disabled={loading}
              title={t('project:refreshTooltip')}
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            </Button>
          </div>

          {/* File list */}
          <div className="max-h-72 overflow-y-auto">
            {files.length === 0 && !loading ? (
              <div className="text-muted-foreground text-sm py-6 text-center">{t('project:emptyFolderLabel')}</div>
            ) : (
              <div className="divide-y">
                {files.map(file => (
                  <div
                    key={`${file.type}-${file.name}`}
                    className="flex items-center justify-between py-1.5 px-3 hover:bg-muted/50 cursor-pointer"
                    onClick={() =>
                      file.type === 'directory'
                        ? handleNavigateInto(file.name)
                        : handleReadFile(file.name)
                    }
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {file.type === 'directory' ? (
                        <Folder className="h-4 w-4 text-blue-500 shrink-0" />
                      ) : (
                        <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
                      )}
                      <span className="text-sm truncate">{file.name}</span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0 ml-2">
                      <span className="text-xs text-muted-foreground">
                        {file.type === 'file'
                          ? file.size < 1024
                            ? `${file.size} B`
                            : file.size < 1048576
                              ? `${(file.size / 1024).toFixed(1)} KB`
                              : `${(file.size / 1048576).toFixed(1)} MB`
                          : ''}
                      </span>
                      {file.type === 'directory' && (
                        <ChevronRight className="h-3 w-3 text-muted-foreground" />
                      )}
                      {file.type === 'file' && (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={e => {
                              e.stopPropagation();
                              handleReadFile(file.name);
                            }}
                            title={t('project:previewTooltip')}
                            className="h-6 w-6 p-0"
                          >
                            <Eye className="h-3 w-3" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={e => {
                              e.stopPropagation();
                              handleDeleteFile(file.name);
                            }}
                            title={t('common:delete')}
                            className="h-6 w-6 p-0 text-destructive hover:text-destructive"
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* File preview panel */}
      {previewFile && (
        <div className="border rounded-lg overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 bg-muted/30 border-b">
            <div className="flex items-center gap-2">
              <File className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm font-medium">{previewFile.name}</span>
              {previewFile.truncated && (
                <span className="text-xs text-muted-foreground">{t('project:truncatedLabel')}</span>
              )}
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setPreviewFile(null)}
              className="h-6 w-6 p-0"
            >
              <X className="h-3 w-3" />
            </Button>
          </div>
          <pre className="p-3 text-xs font-mono overflow-auto max-h-64 whitespace-pre-wrap break-all bg-background">
            {previewFile.content || t('project:emptyOrBinaryContent')}
          </pre>
        </div>
      )}

      {/* Empty state */}
      {!rootPath && (
        <div className="text-center py-8 border-2 border-dashed rounded-lg">
          <FolderOpen className="h-8 w-8 text-muted-foreground mx-auto mb-3" />
          <p className="text-muted-foreground text-sm">{t('project:noFolderAttachedTitle')}</p>
          <p className="text-muted-foreground text-xs mt-1">
            {t('project:noFolderAttachedDesc')}
          </p>
        </div>
      )}

      {/* AI capabilities info */}
      {rootPath && (
        <div className="text-xs text-muted-foreground bg-muted/50 p-2 rounded">
          <p className="font-medium mb-1">{t('project:atlasCanLabel')}</p>
          <ul className="list-disc list-inside space-y-0.5">
            <li>{t('project:atlasCanReadFiles')}</li>
            <li>{t('project:atlasCanCreateEdit')}</li>
            <li>{t('project:atlasCanListNavigate')}</li>
            <li>{t('project:atlasCanDelete')}</li>
          </ul>
        </div>
      )}

      <ConfirmDialog {...dialogProps} />
    </div>
  );
}
