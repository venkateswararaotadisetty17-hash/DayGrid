import { X } from 'lucide-react';
import { ToastNoticeState } from '../types/schedule';

interface ToastNoticeProps {
  toast: ToastNoticeState | null;
  onDismiss: () => void;
}

export function ToastNotice({ toast, onDismiss }: ToastNoticeProps) {
  if (!toast) return null;

  const borderTone =
    toast.tone === 'error'
      ? 'border-red-300 dark:border-red-800/80'
      : toast.tone === 'success'
        ? 'border-emerald-300 dark:border-emerald-800/80'
        : 'border-slate-200 dark:border-slate-700';

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 left-3 right-3 sm:left-auto sm:right-5 md:bottom-5 z-50 sm:max-w-sm"
    >
      <div
        className={`flex items-center gap-3 px-3.5 py-2.5 rounded-lg border ${borderTone} bg-white dark:bg-[#131926] text-slate-900 dark:text-slate-100 shadow-lg text-xs`}
      >
        <span className="leading-snug">{toast.message}</span>

        {toast.onUndo && (
          <button
            type="button"
            onClick={() => {
              toast.onUndo?.();
              onDismiss();
            }}
            className="font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            {toast.undoLabel || 'Undo'}
          </button>
        )}

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
