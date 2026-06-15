/**
 * New Document Scaffold Playbook
 *
 * Event-triggered: auto-scaffold when documents are added to a project.
 * Triggered by `document:uploaded` or `knowledge:linked` events.
 * Runs scaffold extraction and auto-applies high-confidence items.
 */

import type { Playbook } from './types';

export function registerNewDocumentScaffoldPlaybook(
  register: (playbook: Playbook) => void
): void {
  const playbook: Playbook = {
    id: 'new_document_scaffold',
    name: 'New Document Auto-Scaffold',
    description: 'Automatically runs scaffold extraction when documents are added to a project. Auto-applies items with confidence > 0.7.',
    category: 'project',
    enabled: true,
    trigger: {
      type: 'event',
      config: {
        event: 'document:uploaded',
      },
    },
    steps: [
      {
        id: 'scaffold_scan_docs',
        name: 'Scan project documents',
        type: 'document_scan',
        config: {},
        requiresApproval: false,
      },
      {
        id: 'scaffold_extract',
        name: 'Run scaffold extraction',
        type: 'scaffold',
        config: {
          autoApplyThreshold: 0.7,
        },
        requiresApproval: false,
      },
      {
        id: 'scaffold_notify',
        name: 'Notify about scaffold results',
        type: 'notification',
        config: {
          toolArgs: {
            title: 'Document Scaffold Complete',
            message: 'New documents have been processed and project structure extracted. Review the scaffold results.',
          },
        },
        requiresApproval: false,
      },
    ],
  };

  register(playbook);
}
