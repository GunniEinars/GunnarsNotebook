/**
 * Handover Dialog Component
 *
 * Provides UI for generating project hand-over documents.
 */

import { useState } from 'react';
import { FileOutput, Loader2, Download } from 'lucide-react';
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
      toast.success('PDF downloaded successfully!');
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
            <ul className="text-sm text-muted-foreground space-y-1">
              <li>Cover page with project overview &amp; completion bar</li>
              <li>Full open task list (blocked, in-progress, to-do)</li>
              <li>Complete RFI register with overdue highlights</li>
              <li>Change order register with approved &amp; pending values</li>
              <li>Transmittal register summary</li>
              <li>Upcoming events &amp; milestones</li>
              <li>Key notes &amp; decisions</li>
              <li>Dynamic recommendations for the incoming owner</li>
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
                <Download className="w-4 h-4" />
                Generate PDF
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
