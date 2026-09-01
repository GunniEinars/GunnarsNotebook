import { useRef, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import {
  Bold,
  Italic,
  List,
  ListOrdered,
  Heading1,
  Heading2,
  Code,
  Quote,
  Eye,
  Pencil,
  X,
  ImageIcon,
} from 'lucide-react';
import type { NoteImage } from '@/shared/types';

interface RichTextEditorProps {
  content: string;
  onChange: (content: string) => void;
  placeholder?: string;
  images?: NoteImage[];
  onImagesChange?: (images: NoteImage[]) => void;
}

export function RichTextEditor({
  content,
  onChange,
  placeholder,
  images = [],
  onImagesChange,
}: RichTextEditorProps) {
  const { t } = useTranslation(['misc']);
  const [focused, setFocused] = useState(false);
  const [preview, setPreview] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const insertMarkdown = useCallback((prefix: string, suffix: string = '') => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = content.substring(start, end);
    const before = content.substring(0, start);
    const after = content.substring(end);

    const newContent = before + prefix + selected + suffix + after;
    onChange(newContent);

    requestAnimationFrame(() => {
      textarea.focus();
      const cursorPos = selected
        ? start + prefix.length + selected.length + suffix.length
        : start + prefix.length;
      textarea.setSelectionRange(cursorPos, cursorPos);
    });
  }, [content, onChange]);

  const insertLinePrefix = useCallback((prefix: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const lineStart = content.lastIndexOf('\n', start - 1) + 1;
    const before = content.substring(0, lineStart);
    const after = content.substring(lineStart);

    const newContent = before + prefix + after;
    onChange(newContent);

    requestAnimationFrame(() => {
      textarea.focus();
      const cursorPos = lineStart + prefix.length + (start - lineStart);
      textarea.setSelectionRange(cursorPos, cursorPos);
    });
  }, [content, onChange]);

  const addImageFromBlob = useCallback((blob: Blob, name: string) => {
    if (!onImagesChange) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const newImage: NoteImage = {
        id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name,
        mimeType: blob.type || 'image/png',
        dataUrl,
      };
      onImagesChange([...images, newImage]);
    };
    reader.readAsDataURL(blob);
  }, [images, onImagesChange]);

  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    if (!onImagesChange) return;
    const items = Array.from(e.clipboardData.items);
    const imageItems = items.filter((item) => item.type.startsWith('image/'));
    if (imageItems.length === 0) return;
    // Don't preventDefault — let the textarea paste text naturally; we only capture images additionally
    imageItems.forEach((item, idx) => {
      const blob = item.getAsFile();
      if (blob) addImageFromBlob(blob, `pasted-image-${idx + 1}.png`);
    });
  }, [addImageFromBlob, onImagesChange]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    if (!onImagesChange) return;
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) return;
    e.preventDefault();
    files.forEach((file) => addImageFromBlob(file, file.name));
  }, [addImageFromBlob, onImagesChange]);

  const removeImage = useCallback((id: string) => {
    if (!onImagesChange) return;
    onImagesChange(images.filter((img) => img.id !== id));
  }, [images, onImagesChange]);

  return (
    <Card className={`transition-all flex flex-col h-full ${focused ? 'ring-2 ring-ring' : ''}`}>
      <CardContent className="p-0 flex flex-col flex-1 min-h-0">
        {/* Toolbar */}
        <div className="flex items-center justify-between border-b px-3 py-2 flex-wrap gap-1">
          {!preview && (
            <div className="flex items-center gap-1 flex-wrap">
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                title={t('misc:richTextBold')}
                type="button"
                onClick={() => insertMarkdown('**', '**')}
              >
                <Bold className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                title={t('misc:richTextItalic')}
                type="button"
                onClick={() => insertMarkdown('*', '*')}
              >
                <Italic className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                title={t('misc:richTextHeading1')}
                type="button"
                onClick={() => insertLinePrefix('# ')}
              >
                <Heading1 className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                title={t('misc:richTextHeading2')}
                type="button"
                onClick={() => insertLinePrefix('## ')}
              >
                <Heading2 className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                title={t('misc:richTextList')}
                type="button"
                onClick={() => insertLinePrefix('- ')}
              >
                <List className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                title="Numbered List"
                type="button"
                onClick={() => insertLinePrefix('1. ')}
              >
                <ListOrdered className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                title="Code"
                type="button"
                onClick={() => insertMarkdown('`', '`')}
              >
                <Code className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                title="Quote"
                type="button"
                onClick={() => insertLinePrefix('> ')}
              >
                <Quote className="h-4 w-4" />
              </Button>
            </div>
          )}
          {preview && <div />}

          <div className="flex items-center gap-2 ml-auto">
            {images.length > 0 && (
              <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                <ImageIcon className="h-3 w-3" />
                {images.length} image{images.length !== 1 ? 's' : ''}
              </span>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="h-8 px-2 gap-1 text-xs"
              type="button"
              title={preview ? 'Switch to edit mode' : 'Preview rendered markdown'}
              onClick={() => setPreview((p) => !p)}
            >
              {preview ? (
                <>
                  <Pencil className="h-3 w-3" />
                  Edit
                </>
              ) : (
                <>
                  <Eye className="h-3 w-3" />
                  Preview
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Content area — fills all remaining card height */}
        {preview ? (
          <div className="flex-1 min-h-0 w-full p-4 prose prose-sm dark:prose-invert max-w-none text-sm overflow-auto">
            {content.trim() ? (
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  img: ({ src, alt }) => (
                    <img
                      src={src}
                      alt={alt || ''}
                      className="max-w-full rounded-lg my-2"
                      style={{ maxHeight: '480px', objectFit: 'contain' }}
                    />
                  ),
                }}
              >
                {content}
              </ReactMarkdown>
            ) : (
              <p className="text-muted-foreground italic">Nothing to preview yet.</p>
            )}

            {/* Image attachments in preview mode */}
            {images.length > 0 && (
              <div className="mt-4 pt-4 border-t border-border/40">
                <p className="text-xs font-semibold text-muted-foreground mb-3 uppercase tracking-wide">
                  Attachments ({images.length})
                </p>
                <div className="flex flex-wrap gap-3">
                  {images.map((img) => (
                    <div key={img.id} className="rounded-lg overflow-hidden border border-border/50">
                      <img
                        src={img.dataUrl}
                        alt={img.name}
                        title={img.name}
                        className="max-w-xs max-h-64 object-contain"
                      />
                      <p className="text-[10px] text-muted-foreground px-2 py-1 truncate max-w-xs bg-muted/30">
                        {img.name}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div
            onDrop={handleDrop}
            onDragOver={(e) => e.preventDefault()}
            className="relative flex flex-col flex-1 min-h-0"
          >
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(e) => onChange(e.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onPaste={handlePaste}
              placeholder={placeholder || 'Start writing... Markdown is supported! Paste or drop images to attach them.'}
              className="flex-1 min-h-0 w-full p-4 resize-none focus:outline-none bg-transparent font-mono text-sm"
              style={{ minHeight: '200px' }}
            />

            {/* Image thumbnail strip in edit mode */}
            {images.length > 0 && (
              <div className="flex flex-wrap gap-2 px-4 pb-4 border-t border-border/30 pt-3">
                {images.map((img) => (
                  <div
                    key={img.id}
                    className="relative group rounded-lg overflow-hidden border border-border/50 bg-muted/30 cursor-default"
                    style={{ width: 80, height: 80 }}
                  >
                    <img
                      src={img.dataUrl}
                      alt={img.name}
                      title={img.name}
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => removeImage(img.id)}
                      className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                      title="Remove image"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
