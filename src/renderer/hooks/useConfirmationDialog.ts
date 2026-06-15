import { useState, useEffect } from 'react';
import { confirmationManager, ConfirmationRequest } from '../lib/confirmationManager';

interface ConfirmationDialogState {
  open: boolean;
  request: ConfirmationRequest | null;
}

export function useConfirmationDialog() {
  const [state, setState] = useState<ConfirmationDialogState>({
    open: false,
    request: null,
  });

  useEffect(() => {
    const handleConfirmationRequest = (request: ConfirmationRequest) => {
      setState({ open: true, request });
    };

    confirmationManager.setConfirmationCallback(handleConfirmationRequest);

    return () => {
      confirmationManager.setConfirmationCallback(() => {});
    };
  }, []);

  const handleConfirm = async () => {
    if (state.request) {
      confirmationManager.resolveConfirmation(state.request.id, true);
      setState({ open: false, request: null });
    }
  };

  const handleCancel = () => {
    if (state.request) {
      confirmationManager.resolveConfirmation(state.request.id, false);
      setState({ open: false, request: null });
    }
  };

  const handleOpenChange = (open: boolean) => {
    if (!open && state.request) {
      handleCancel();
    }
  };

  return {
    open: state.open,
    title: state.request?.title || '',
    description: state.request?.description || '',
    variant: state.request?.toolCall?.name?.includes('delete') ? 'destructive' : 'default',
    onConfirm: handleConfirm,
    onCancel: handleCancel,
    onOpenChange: handleOpenChange,
  };
}

