import { useState, useEffect, createContext, useContext, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { X, CheckCircle, AlertCircle, Info, AlertTriangle } from 'lucide-react';
import { cn } from '@/shared/utils/cn';

// ============================================================================
// TYPES
// ============================================================================

export type ToastType = 'success' | 'error' | 'info' | 'warning';

export interface Toast {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
  duration?: number;
}

interface ToastContextType {
  toasts: Toast[];
  addToast: (toast: Omit<Toast, 'id'>) => void;
  removeToast: (id: string) => void;
  success: (title: string, message?: string) => void;
  error: (title: string, message?: string) => void;
  info: (title: string, message?: string) => void;
  warning: (title: string, message?: string) => void;
}

// ============================================================================
// CONTEXT
// ============================================================================

const ToastContext = createContext<ToastContextType | null>(null);

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
}

// ============================================================================
// PROVIDER
// ============================================================================

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const addToast = useCallback((toast: Omit<Toast, 'id'>) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const newToast: Toast = {
      ...toast,
      id,
      duration: toast.duration ?? 5000,
    };
    setToasts((prev) => [...prev, newToast]);
  }, []);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const success = useCallback(
    (title: string, message?: string) => {
      addToast({ type: 'success', title, message });
    },
    [addToast]
  );

  const error = useCallback(
    (title: string, message?: string) => {
      addToast({ type: 'error', title, message, duration: 8000 });
    },
    [addToast]
  );

  const info = useCallback(
    (title: string, message?: string) => {
      addToast({ type: 'info', title, message });
    },
    [addToast]
  );

  const warning = useCallback(
    (title: string, message?: string) => {
      addToast({ type: 'warning', title, message });
    },
    [addToast]
  );

  return (
    <ToastContext.Provider value={{ toasts, addToast, removeToast, success, error, info, warning }}>
      {children}
      <ToastContainer toasts={toasts} removeToast={removeToast} />
    </ToastContext.Provider>
  );
}

// ============================================================================
// CONTAINER
// ============================================================================

function ToastContainer({
  toasts,
  removeToast,
}: {
  toasts: Toast[];
  removeToast: (id: string) => void;
}) {
  const { t } = useTranslation(['common']);
  return (
    <div
      role="region"
      aria-label={t('common:notificationsAriaLabel')}
      data-testid="toast-viewport"
      /**
       * Anchored INSIDE the app header band, top-centre.
       *
       * Every content-space corner collides with a real control in this app: the
       * bottom-right is the registers' action column, the bottom-left is the Atlas
       * panel's full-width header row (a full-width row cannot be dodged
       * horizontally), and the top-right is a project page's action buttons. The
       * header's middle is the one region with nothing in it — the nav rail is on
       * the left and the status controls on the right — and it sits outside the
       * scrolling content, so a toast here cannot cover a workflow control at all.
       *
       * The stack is also hit-test-neutral apart from its own dismiss button (see
       * `ToastItem`), so even an unforeseen overlap cannot swallow a click.
       */
      className="fixed top-3 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-2 max-w-md pointer-events-none"
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onClose={() => removeToast(toast.id)} />
      ))}
    </div>
  );
}

// ============================================================================
// TOAST ITEM
// ============================================================================

function ToastItem({ toast, onClose }: { toast: Toast; onClose: () => void }) {
  const { t } = useTranslation(['common']);
  useEffect(() => {
    if (toast.duration && toast.duration > 0) {
      const timer = setTimeout(onClose, toast.duration);
      return () => clearTimeout(timer);
    }
  }, [toast.duration, onClose]);

  const icons = {
    success: <CheckCircle className="h-5 w-5 text-green-500" />,
    error: <AlertCircle className="h-5 w-5 text-red-500" />,
    info: <Info className="h-5 w-5 text-blue-500" />,
    warning: <AlertTriangle className="h-5 w-5 text-yellow-500" />,
  };

  const styles = {
    success: 'border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-950',
    error: 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-950',
    info: 'border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950',
    warning: 'border-yellow-200 bg-yellow-50 dark:border-yellow-800 dark:bg-yellow-950',
  };

  const ariaRole = toast.type === 'error' || toast.type === 'warning' ? 'alert' : 'status';
  const ariaLive = toast.type === 'error' ? 'assertive' : 'polite';

  return (
    <div
      role={ariaRole}
      aria-live={ariaLive}
      data-testid="toast"
      className={cn(
        /**
         * `pointer-events-none` on the CARD, not just the viewport.
         *
         * A toast is an overlay, and a success message must never be the reason a
         * PM cannot press the next control — the native harness had to work around
         * a toast sitting on top of a register's row actions, and that is a real
         * defect, not a test artefact. Repositioning alone only moved the problem,
         * so the card is transparent to hit-testing: a click anywhere over it
         * reaches whatever is underneath, while the toast stays fully visible and
         * its own dismiss button keeps `pointer-events-auto`.
         */
        'pointer-events-none flex items-start gap-3 p-4 rounded-lg border shadow-lg animate-in fade-in slide-in-from-top-4',
        'bg-white dark:bg-gray-900',
        styles[toast.type]
      )}
    >
      <div className="flex-shrink-0" aria-hidden="true">
        {icons[toast.type]}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-gray-900 dark:text-gray-100">{toast.title}</p>
        {toast.message && (
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{toast.message}</p>
        )}
      </div>
      <button
        onClick={onClose}
        aria-label={t('common:dismissNotificationAriaLabel')}
        // The ONE interactive part of a toast, so the only part that takes clicks.
        className="pointer-events-auto flex-shrink-0 p-1 rounded hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

// ============================================================================
// CONVENIENCE EXPORT
// ============================================================================

// Global toast instance for use outside React components
let globalToast: ToastContextType | null = null;

export function setGlobalToast(toast: ToastContextType) {
  globalToast = toast;
}

// Helper for imperative toast calls (for migration from alert())
export const toast = {
  success: (title: string, message?: string) => globalToast?.success(title, message),
  error: (title: string, message?: string) => globalToast?.error(title, message),
  info: (title: string, message?: string) => globalToast?.info(title, message),
  warning: (title: string, message?: string) => globalToast?.warning(title, message),
};
