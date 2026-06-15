export interface PlaybookAction {
  id: string;
  playbookId: string;
  playbookName: string;
  title: string;
  description: string;
  priority: 'high' | 'medium' | 'low';
  category: string;
  suggestedAction: string;
  data?: {
    daysOverdue?: number;
    itemId?: string;
    itemType?: string;
    [key: string]: unknown;
  };
  createdAt: string;
}

export interface PlaybookActionSectionProps {
  actions: PlaybookAction[];
  onApprove: (actionId: string) => void;
  onViewDetails: (actionId: string) => void;
  onDismiss: (actionId: string) => void;
  isLoading?: boolean;
}
