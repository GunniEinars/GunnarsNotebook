import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Upload, File, X, Loader2, FolderOpen } from 'lucide-react';

interface DocumentUploadProps {
  onUpload: (files: FileList) => Promise<void>;
  onNativeUpload?: () => Promise<void>;
}

export function DocumentUpload({ onUpload, onNativeUpload }: DocumentUploadProps) {
  const { t } = useTranslation(['notebook', 'common']);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(true);
  };

  const handleDragLeave = () => {
    setDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files);
    setSelectedFiles(files);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const files = Array.from(e.target.files);
      setSelectedFiles(files);
    }
  };

  const handleUpload = async () => {
    if (selectedFiles.length === 0) return;

    setUploading(true);
    try {
      const fileList = new DataTransfer();
      selectedFiles.forEach((file) => fileList.items.add(file));
      await onUpload(fileList.files);
      setSelectedFiles([]);
    } catch (error) {
      console.error('Upload failed:', error);
    } finally {
      setUploading(false);
    }
  };

  const removeFile = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleNativeUploadClick = async () => {
    if (!onNativeUpload) return;
    setUploading(true);
    try {
      await onNativeUpload();
    } catch (error) {
      console.error('Native upload failed:', error);
    } finally {
      setUploading(false);
    }
  };

  return (
    <Card>
      <CardContent className="p-6">
        {/* Native File Dialog - Recommended for PDF, DOCX, Excel */}
        {onNativeUpload && (
          <div className="mb-6 p-4 bg-primary/5 border border-primary/20 rounded-lg">
            <div className="flex items-center gap-3 mb-3">
              <FolderOpen className="h-6 w-6 text-primary" />
              <div>
                <h3 className="font-semibold">{t('notebook:uploadRecommendedTitle')}</h3>
                <p className="text-xs text-muted-foreground">
                  {t('notebook:uploadRecommendedHint')}
                </p>
              </div>
            </div>
            <Button
              onClick={handleNativeUploadClick}
              disabled={uploading}
              className="w-full"
              size="lg"
            >
              {uploading ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {t('common:processing')}
                </>
              ) : (
                <>
                  <FolderOpen className="mr-2 h-5 w-5" />
                  {t('notebook:uploadBrowseAndUpload')}
                </>
              )}
            </Button>
          </div>
        )}

        {/* Drag and Drop Area - Fallback for text files */}
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors ${
            dragging
              ? 'border-primary bg-primary/10'
              : 'border-muted-foreground/25 hover:border-primary/50'
          }`}
        >
          <Upload className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
          <h3 className="font-semibold mb-2">
            {onNativeUpload ? t('notebook:uploadOrDragDrop') : t('notebook:uploadDocumentsTitle')}
          </h3>
          <p className="text-sm text-muted-foreground mb-4">
            {onNativeUpload
              ? t('notebook:uploadDropTextFilesHint')
              : t('notebook:uploadDragDropHint')}
          </p>
          <Label htmlFor="file-upload">
            <Input
              id="file-upload"
              type="file"
              multiple
              onChange={handleFileSelect}
              className="hidden"
              accept=".txt,.md,.pdf,.doc,.docx,.xlsx,.xls,.csv,.json"
            />
            <Button type="button" variant="outline" asChild>
              <span>{t('notebook:uploadBrowseFiles')}</span>
            </Button>
          </Label>
          <p className="text-xs text-muted-foreground mt-2">
            {t('notebook:uploadSupportedTypes')}
          </p>
        </div>

        {selectedFiles.length > 0 && (
          <div className="mt-4">
            <h4 className="font-semibold mb-2 text-sm">{t('notebook:uploadSelectedFiles')}</h4>
            <div className="space-y-2">
              {selectedFiles.map((file, index) => (
                <div
                  key={index}
                  className="flex items-center justify-between p-2 rounded bg-muted"
                >
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <File className="h-4 w-4 flex-shrink-0" />
                    <span className="text-sm truncate">{file.name}</span>
                    <span className="text-xs text-muted-foreground flex-shrink-0">
                      ({(file.size / 1024).toFixed(1)} KB)
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => removeFile(index)}
                    className="h-6 w-6 p-0"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
            <Button
              onClick={handleUpload}
              disabled={uploading}
              className="w-full mt-4"
            >
              {uploading ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {t('notebook:uploadUploadingFiles')}
                </>
              ) : (
                <>
                  <Upload className="mr-2 h-4 w-4" />
                  {selectedFiles.length === 1
                    ? t('notebook:uploadFilesOne', { n: selectedFiles.length })
                    : t('notebook:uploadFilesOther', { n: selectedFiles.length })}
                </>
              )}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}


