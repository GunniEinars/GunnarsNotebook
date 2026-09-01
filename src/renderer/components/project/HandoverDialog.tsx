/**
 * Handover Dialog Component
 *
 * Provides UI for generating project hand-over documents.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileOutput, Loader2, Printer } from 'lucide-react';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { useToast } from '../ui/toast';
import { exportHandoverAsPDF } from '../../lib/handoverService';

interface HandoverDialogProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  projectName: string;
}

export function HandoverDialog({ isOpen, onClose, projectId, projectName }: HandoverDialogProps) {
  const { t } = useTranslation(['project', 'common']);
  const [generating, setGenerating] = useState(false);
  const [status, setStatus] = useState<string>('');
  const [isError, setIsError] = useState(false);
  const toast = useToast();

  const handleGenerate = async () => {
    if (generating) {
      console.log('[HandoverDialog] Generate already in progress, ignoring duplicate');
      return;
    }

    setGenerating(true);
    setIsError(false);
    setStatus(t('project:handoverStarting'));

    try {
      await exportHandoverAsPDF(projectId, (progress) => {
        setStatus(progress);
      });
      // Nothing has been downloaded at this point — the print dialog is open and
      // the user still has to choose "Save as PDF" (or cancel). Saying otherwise
      // is the Save-banner-lying failure mode all over again.
      toast.success(t('project:printDialogOpened'), t('project:printDialogOpenedDetail'));
      onClose();
    } catch (error) {
      console.error('Failed to generate handover:', error);
      const errorMessage = error instanceof Error ? error.message : t('project:unknownError');
      setStatus(t('project:handoverErrorPrefix', { message: errorMessage }));
      setIsError(true);
      toast.error(t('project:handoverGenerateFailed', { message: errorMessage }));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !generating) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('project:handoverDialogTitle')}</DialogTitle>
          <DialogDescription>
            {t('project:handoverDialogDescription', { name: projectName })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex items-start gap-4">
            <div className="flex-shrink-0 w-12 h-12 bg-primary/10 rounded-lg flex items-center justify-center">
              <FileOutput className="w-6 h-6 text-primary" />
            </div>
            <div>
              <h3 className="font-medium">{t('project:handoverSectionTitle')}</h3>
              <p className="text-sm text-muted-foreground mt-1">{t('project:handoverIncludesLabel')}</p>
            </div>
          </div>

          <div className="bg-muted rounded-lg p-4">
            {/* Keep this list in step with the sections in handoverService.ts —
                a reader uses it to decide whether the document is complete. */}
            <ul className="text-sm text-muted-foreground space-y-1">
              <li>{t('project:handoverItemCover')}</li>
              <li>{t('project:handoverItemActions')}</li>
              <li>{t('project:handoverItemContacts')}</li>
              <li>{t('project:handoverItemHours')}</li>
              <li>{t('project:handoverItemDeliverables')}</li>
              <li>{t('project:handoverItemRegisters')}</li>
              <li>{t('project:handoverItemRisk')}</li>
              <li>{t('project:handoverItemProcurement')}</li>
              <li>{t('project:handoverItemCoordination')}</li>
              <li>{t('project:handoverItemMeetings')}</li>
            </ul>
          </div>

          {generating && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{status}</span>
            </div>
          )}

          {isError && !generating && (
            <div className="text-sm text-destructive">{status}</div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={generating}>
            {t('common:cancel')}
          </Button>
          <Button onClick={handleGenerate} disabled={generating} className="gap-2">
            {generating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {t('project:generating')}
              </>
            ) : (
              <>
                <Printer className="w-4 h-4" />
                {t('project:generatePdfButton')}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
