/**
 * Handover Dialog Component
 *
 * Provides UI for generating project hand-over documents.
 */

import { useState } from 'react';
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
  const [generating, setGenerating] = useState(false);
  const [status, setStatus] = useState<string>('');
  const toast = useToast();

  const handleGenerate = async () => {
    if (generating) {
      console.log('[HandoverDialog] Generate already in progress, ignoring duplicate');
      return;
    }

    setGenerating(true);
    setStatus('Starting...');

    try {
      await exportHandoverAsPDF(projectId, (progress) => {
        setStatus(progress);
      });
      // Nothing has been downloaded at this point — the print dialog is open and
      // the user still has to choose "Save as PDF" (or cancel). Saying otherwise
      // is the Save-banner-lying failure mode all over again.
      toast.success('Print dialog opened', 'Choose "Save as PDF" as the destination.');
      onClose();
    } catch (error) {
      console.error('Failed to generate handover:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      setStatus('Error: ' + errorMessage);
      toast.error('Failed to generate PDF: ' + errorMessage);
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
          <DialogTitle>Generate Hand-Over Document</DialogTitle>
          <DialogDescription>
            Generate a comprehensive PDF document summarizing &ldquo;{projectName}&rdquo; for
            handover to another person.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex items-start gap-4">
            <div className="flex-shrink-0 w-12 h-12 bg-primary/10 rounded-lg flex items-center justify-center">
              <FileOutput className="w-6 h-6 text-primary" />
            </div>
            <div>
              <h3 className="font-medium">Project Hand-Over</h3>
              <p className="text-sm text-muted-foreground mt-1">This document includes:</p>
            </div>
          </div>

          <div className="bg-muted rounded-lg p-4">
            {/* Keep this list in step with the sections in handoverService.ts —
                a reader uses it to decide whether the document is complete. */}
            <ul className="text-sm text-muted-foreground space-y-1">
              <li>Cover page, completion bar &amp; document contents</li>
              <li>Priority actions for the incoming owner</li>
              <li>Key contacts linked to the project</li>
              <li>Tímayfirlit — hours, progress, CPI &amp; EAC</li>
              <li>Deliverables (Afurðir) and open tasks</li>
              <li>RFI, change order, transmittal &amp; submittal registers</li>
              <li>Risk register with mitigations</li>
              <li>Procurement (Útboð) with bid traffic lights</li>
              <li>Design coordination (Samræming) gates &amp; interfaces</li>
              <li>Meeting minutes, upcoming events &amp; key notes</li>
            </ul>
          </div>

          {generating && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{status}</span>
            </div>
          )}

          {status.startsWith('Error') && !generating && (
            <div className="text-sm text-destructive">{status}</div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={generating}>
            Cancel
          </Button>
          <Button onClick={handleGenerate} disabled={generating} className="gap-2">
            {generating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Generating...
              </>
            ) : (
              <>
                <Printer className="w-4 h-4" />
                Generate PDF
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
