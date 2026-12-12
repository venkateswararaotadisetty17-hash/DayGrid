import { useEffect } from 'react';
import {
  BatteryCharging,
  Bell,
  Lock,
  RefreshCw,
  Smartphone,
  X,
} from 'lucide-react';

interface BlockedPermissionGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRecheckPermission: () => void;
  checking?: boolean;
}

export function BlockedPermissionGuideModal({
  isOpen,
  onClose,
  onRecheckPermission,
  checking = false,
}: BlockedPermissionGuideModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="blocked-guide-title"
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-md max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] shadow-2xl overflow-hidden">
        {/* Mobile grab handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 pt-3.5 pb-4 sm:py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-400 shrink-0">
              <Smartphone className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2
                id="blocked-guide-title"
                className="font-display text-base font-semibold text-slate-900 dark:text-slate-50 leading-snug"
              >
                Unblock Notifications &amp; Battery
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Quick Chrome &amp; Android setup for reliable lock-screen alarms
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide"
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] -mr-2 -mt-1.5 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <ol className="space-y-4">
            <li className="flex items-start gap-3">
              <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-400 shrink-0 mt-0.5">
                <Lock className="w-4 h-4" />
              </span>
              <div className="space-y-1 min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  1. Allow Notifications in Browser Bar
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Tap the <strong className="font-semibold">Lock</strong> or{' '}
                  <strong className="font-semibold">Tune / Site Settings</strong> icon next to the
                  address bar, tap <strong className="font-semibold">Permissions</strong>, and set{' '}
                  <strong className="font-semibold">Notifications</strong> to{' '}
                  <strong className="font-semibold">Allow</strong>.
                </p>
              </div>
            </li>

            <li className="border-t border-slate-200/80 dark:border-slate-800 pt-4 flex items-start gap-3">
              <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-blue-50 dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-400 shrink-0 mt-0.5">
                <Bell className="w-4 h-4" />
              </span>
              <div className="space-y-1 min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  2. Enable Chrome / DayGrid Sound on Android
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Open Android{' '}
                  <strong className="font-semibold">
                    Settings → Apps → Chrome (or DayGrid) → Notifications
                  </strong>{' '}
                  and make sure site notifications for{' '}
                  <strong className="font-semibold">daygrid.site</strong> have{' '}
                  <strong className="font-semibold">Sound</strong> and{' '}
                  <strong className="font-semibold">Pop on screen</strong> turned on.
                </p>
              </div>
            </li>

            <li className="border-t border-slate-200/80 dark:border-slate-800 pt-4 flex items-start gap-3">
              <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5">
                <BatteryCharging className="w-4 h-4" />
              </span>
              <div className="space-y-1 min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  3. Set Battery to Unrestricted
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  In Android{' '}
                  <strong className="font-semibold">
                    Settings → Apps → Chrome (or DayGrid) → Battery
                  </strong>
                  , select <strong className="font-semibold">Unrestricted</strong> so Android sleep
                  mode does not delay background push alarms.
                </p>
              </div>
            </li>
          </ol>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0D131F]">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            disabled={checking}
            onClick={onRecheckPermission}
            className="min-h-[42px] px-4 rounded-xl text-xs font-semibold bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            <span>{checking ? 'Checking...' : 'I Allowed It — Connect Now'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
