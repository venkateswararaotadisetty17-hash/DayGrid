import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  fullWidth?: boolean;
}

export function PWAInstallButton({ fullWidth = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Automatically suppress once running as an installed standalone PWA
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        title="Install DayGrid as an offline app so background notifications stay active"
        className={
          fullWidth
            ? 'w-full inline-flex items-center justify-center gap-2 min-h-[40px] px-3 rounded-xl text-xs font-semibold text-white bg-[#2563EB] hover:bg-blue-700 transition-colors duration-150 whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600'
            : 'inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600'
        }
      >
        {isIOS ? (
          <Smartphone className={fullWidth ? 'w-4 h-4' : 'w-3.5 h-3.5 text-blue-600 dark:text-blue-400'} />
        ) : (
          <Download className={fullWidth ? 'w-4 h-4' : 'w-3.5 h-3.5 text-blue-600 dark:text-blue-400'} />
        )}
        <span className={fullWidth ? 'inline' : 'hidden md:inline'}>
          {isIOS ? 'Install on iPhone / iPad' : 'Install Mobile App'}
        </span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
        >
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] p-5 pb-safe shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="pwa-install-guide-title"
                  className="font-display text-base font-semibold text-slate-900 dark:text-slate-50"
                >
                  Install DayGrid for Offline & Background Alerts
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Installing DayGrid to your home screen or desktop gives it standalone offline launch and OS-level notification permissions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              {isIOS ? (
                <div className="space-y-1.5">
                  <p className="font-semibold text-slate-900 dark:text-slate-100">
                    iPhone / iPad (Safari):
                  </p>
                  <p>1. Tap the <strong>Share</strong> icon in Safari&apos;s bottom toolbar.</p>
                  <p>2. Scroll down and tap <strong>Add to Home Screen</strong>.</p>
                  <p>3. Open DayGrid from your Home Screen and tap <strong>Enable Alerts</strong>.</p>
                </div>
              ) : (
                <>
                  <div className="space-y-1">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      Android (Chrome / Edge):
                    </p>
                    <p>Open the browser menu (⋮) and tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>
                  </div>
                  <div className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      Desktop (Chrome / Edge):
                    </p>
                    <p>Click the <strong>Install</strong> icon on the right side of the address bar, or open menu → <strong>Cast, save, and share → Install page as app</strong>.</p>
                  </div>
                </>
              )}
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="h-8 px-4 rounded-md text-xs font-semibold text-white bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
