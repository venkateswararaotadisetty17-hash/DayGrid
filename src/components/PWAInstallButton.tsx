import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Laptop,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  fullWidth?: boolean;
}

function getChromeIntentUrl(): string {
  if (typeof window === 'undefined') {
    return 'intent://daygrid.site#Intent;scheme=https;package=com.android.chrome;end';
  }
  const hostname = window.location.hostname;
  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
  const targetHost = isLocal ? 'daygrid.site' : window.location.host;
  const targetPath =
    !isLocal && window.location.pathname && window.location.pathname !== '/'
      ? window.location.pathname
      : '';
  return `intent://${targetHost}${targetPath}#Intent;scheme=https;package=com.android.chrome;end`;
}

function getShareableUrl(): string {
  if (typeof window === 'undefined') return 'https://daygrid.site';
  const hostname = window.location.hostname;
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return 'https://daygrid.site';
  }
  return window.location.href;
}

export function PWAInstallButton({ fullWidth = false }: PWAInstallButtonProps) {
  const {
    isInstallable,
    isInstalled,
    justInstalled,
    dismissInstalledToast,
    isIOS,
    isAndroid,
    isDesktop,
    isMacSafari,
    isInAppBrowser,
    inAppBrowserName,
    install,
  } = usePWAInstall();
  const [showModal, setShowModal] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!showModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowModal(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [showModal]);

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowModal(true);
  };

  const handleCopyLink = async () => {
    const url = getShareableUrl();
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = url;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2200);
      } catch {
        // Ignore if clipboard is strictly blocked
      }
      document.body.removeChild(textarea);
    }
  };

  const chromeIntentUrl = getChromeIntentUrl();

  // Hide the Install App button once running in standalone installed mode,
  // while still rendering the confirmation toast immediately after installation.
  if (isInstalled && !justInstalled) {
    return null;
  }

  return (
    <>
      {!isInstalled && (
        <button
          type="button"
          onClick={handleClick}
          title="Install DayGrid as a standalone app on mobile or desktop"
          aria-label="Install App"
          className={
            fullWidth
              ? 'w-full flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 rounded-full text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 active:scale-[0.98] shadow-xs transition whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600'
              : 'flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-xs font-semibold px-2.5 sm:px-3 py-1.5 rounded-full shrink-0 whitespace-nowrap transition shadow-xs shadow-blue-600/20 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600'
          }
        >
          <Download className="w-3.5 h-3.5 shrink-0 stroke-[2.3]" />
          <span>Install App</span>
        </button>
      )}

      {justInstalled && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 sm:bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 px-4 py-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-600 text-white text-xs sm:text-sm font-medium shadow-xl max-w-[calc(100vw-2rem)]"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>DayGrid installed! Launch it from your Home Screen or Desktop Apps.</span>
          <button
            type="button"
            onClick={dismissInstalledToast}
            aria-label="Dismiss installed message"
            className="ml-1 p-0.5 rounded-lg hover:bg-white/20 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {showModal && !isInstalled && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowModal(false);
          }}
        >
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] p-5 pb-safe shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-blue-600 shadow-xs shrink-0"
                  aria-hidden="true"
                >
                  <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
                    <rect x="4" y="4" width="6.5" height="6.5" rx="1.6" fill="#FFFFFF" />
                    <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" fill="#FFFFFF" />
                    <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" fill="#FFFFFF" />
                    <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6" fill="#FFFFFF" />
                  </svg>
                </span>
                <div className="min-w-0">
                  <h2
                    id="pwa-install-modal-title"
                    className="font-display text-base font-semibold text-slate-900 dark:text-slate-50 leading-tight"
                  >
                    {isInAppBrowser
                      ? 'Open in Chrome to Install'
                      : isIOS
                        ? 'Install DayGrid on iPhone / iPad'
                        : isMacSafari
                          ? 'Add DayGrid to macOS Dock'
                          : isDesktop
                            ? 'Install DayGrid Desktop App'
                            : 'Install DayGrid to Home Screen'}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Standalone app install — no app store required.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Close install dialog"
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scenario 1: Opened inside WhatsApp / Instagram / Facebook / Google App webview */}
            {isInAppBrowser ? (
              <div className="mt-4 space-y-3.5">
                <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/80 dark:bg-amber-950/30 p-3.5 text-xs text-amber-950 dark:text-amber-200 leading-relaxed">
                  You opened DayGrid inside{' '}
                  <strong>{inAppBrowserName || 'an in-app browser'}</strong>, which blocks direct
                  app installation. Tap{' '}
                  <strong>{isIOS ? 'Copy Link' : 'Open in Chrome to Install'}</strong> below to
                  install DayGrid in one tap.
                </div>

                <div className="space-y-2">
                  {!isIOS && (
                    <a
                      href={chromeIntentUrl}
                      className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 active:scale-[0.99] shadow-sm transition-all cursor-pointer"
                    >
                      <ExternalLink className="w-4 h-4 shrink-0" />
                      <span>Open in Chrome to Install</span>
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        <span className="text-emerald-700 dark:text-emerald-300">
                          Link Copied — Paste in {isIOS ? 'Safari' : 'Chrome'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        <span>Copy Link ({isAndroid ? 'daygrid.site' : 'Open in Browser'})</span>
                      </>
                    )}
                  </button>
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
                  Once open in {isIOS ? 'Safari' : 'Chrome'}, tap <strong>Install App</strong> for
                  one-tap setup.
                </p>
              </div>
            ) : isIOS ? (
              /* Scenario 2: iOS / iPadOS Safari 2-step guide */
              <div className="mt-4 space-y-2.5">
                <div className="flex items-start gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-3">
                  <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-xs font-bold shrink-0">
                    1
                  </span>
                  <div className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                    <p className="font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-1.5">
                      <span>Tap Share</span>
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 font-semibold">
                        <Share className="w-3 h-3" />
                        <span>⎋</span>
                      </span>
                    </p>
                    <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                      Located in Safari&apos;s bottom toolbar.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-3">
                  <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-xs font-bold shrink-0">
                    2
                  </span>
                  <div className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                    <p className="font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-1.5">
                      <span>Tap Add to Home Screen</span>
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 font-semibold">
                        <PlusSquare className="w-3 h-3" />
                        <span>＋</span>
                      </span>
                    </p>
                    <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                      Scroll down the share sheet, tap <strong>Add to Home Screen</strong>, then{' '}
                      <strong>Add</strong>.
                    </p>
                  </div>
                </div>
              </div>
            ) : isMacSafari ? (
              /* Scenario 3: macOS Safari desktop 2-step guide */
              <div className="mt-4 space-y-2.5">
                <div className="flex items-start gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-3">
                  <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-xs font-bold shrink-0">
                    1
                  </span>
                  <div className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                    <p className="font-semibold text-slate-900 dark:text-slate-50">
                      Click File in Safari&apos;s top menu bar
                    </p>
                    <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                      Or click the <strong>Share</strong> button in the top-right toolbar.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-3">
                  <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-xs font-bold shrink-0">
                    2
                  </span>
                  <div className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                    <p className="font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-1.5">
                      <span>Click Add to Dock…</span>
                      <Laptop className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 inline shrink-0" />
                    </p>
                    <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                      DayGrid will launch in its own standalone macOS window straight from your
                      Dock.
                    </p>
                  </div>
                </div>
              </div>
            ) : isDesktop ? (
              /* Scenario 4a: Desktop Chrome / Edge / Brave / Arc / Firefox fallback */
              <div className="mt-4 space-y-2.5">
                <div className="flex items-start gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-3">
                  <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-xs font-bold shrink-0">
                    1
                  </span>
                  <div className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                    <p className="font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-1.5 flex-wrap">
                      <span>Click the Install icon</span>
                      <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 font-bold">
                        ⊕
                      </span>
                      <span>in the top-right address bar</span>
                    </p>
                    <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                      Or open <strong>⋮ Menu → Cast, save, and share → Install DayGrid</strong> in
                      Chrome/Edge.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-3">
                  <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-xs font-bold shrink-0">
                    2
                  </span>
                  <div className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                    <p className="font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-1.5">
                      <span>Click Install to pin as a Desktop App</span>
                      <Laptop className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 inline shrink-0" />
                    </p>
                    <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                      Launches in its own window from Windows Start Menu / Taskbar or macOS
                      Applications / Dock.
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              /* Scenario 4b: Mobile Android Chrome / Edge / Brave fallback */
              <div className="mt-4 space-y-2.5">
                <div className="flex items-start gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-3">
                  <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-xs font-bold shrink-0">
                    1
                  </span>
                  <div className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                    <p className="font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-1">
                      <span>Tap the browser menu</span>
                      <span className="inline-flex items-center justify-center px-1 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800">
                        <MoreVertical className="w-3.5 h-3.5 text-slate-800 dark:text-slate-100" />
                      </span>
                      <span>at the top-right</span>
                    </p>
                    <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                      Open the browser menu in Chrome, Edge, or Brave.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-3">
                  <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-xs font-bold shrink-0">
                    2
                  </span>
                  <div className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                    <p className="font-semibold text-slate-900 dark:text-slate-50 flex items-center gap-1.5">
                      <span>Tap Install app / Add to Home screen</span>
                      <Smartphone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 inline shrink-0" />
                    </p>
                    <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                      DayGrid will install as a standalone app with offline access and background
                      notifications.
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="h-9 px-4 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
