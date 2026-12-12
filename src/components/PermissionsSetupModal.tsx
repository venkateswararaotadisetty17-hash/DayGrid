import { useEffect } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  Lock,
  RefreshCw,
  ShieldAlert,
  Volume2,
  X,
} from 'lucide-react';
import { BackgroundPushStatus } from '../lib/pushNotifications';

interface PermissionsSetupModalProps {
  isOpen: boolean;
  onDismiss: () => void;
  isPreviewIframe: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  pushStatus: BackgroundPushStatus;
  audioUnlocked: boolean;
  busyNotifications: boolean;
  busyAudio: boolean;
  onAllowNotifications: () => void;
  onUnlockAlarmAudio: () => void;
  onOpenBlockedGuide: () => void;
}

export function PermissionsSetupModal({
  isOpen,
  onDismiss,
  isPreviewIframe,
  notificationPermission,
  pushStatus,
  audioUnlocked,
  busyNotifications,
  busyAudio,
  onAllowNotifications,
  onUnlockAlarmAudio,
  onOpenBlockedGuide,
}: PermissionsSetupModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onDismiss]);

  if (!isOpen) return null;

  const isDenied = notificationPermission === 'denied';
  const isUnsupported = notificationPermission === 'unsupported';
  const isPushReady = notificationPermission === 'granted' && pushStatus.connected;
  const isAllReady = isPushReady && audioUnlocked;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="permissions-setup-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/65 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div className="w-full sm:max-w-md max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111723] shadow-2xl overflow-hidden">
        {/* Mobile grab handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 pt-3.5 pb-4 sm:py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h2
              id="permissions-setup-title"
              className="font-display text-base font-semibold text-slate-900 dark:text-slate-50 leading-snug"
            >
              Enable Notifications &amp; Alarm Sound
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
              Complete 2 quick steps so task alarms wake your lock screen and ring loudly.
            </p>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss setup prompt"
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] -mr-2 -mt-1.5 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Preview Iframe Notice */}
          {isPreviewIframe && (
            <div className="rounded-xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/35 px-4 py-3 space-y-2">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <p className="text-xs font-medium text-amber-950 dark:text-amber-100 leading-relaxed">
                  Preview Mode: Open live site (www.daygrid.site) to grant push &amp; alarm
                  permissions.
                </p>
              </div>
              <a
                href="https://www.daygrid.site"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline pl-6"
              >
                <span>Open www.daygrid.site</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}

          {/* Step 1: Lock-Screen Notifications */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-semibold shrink-0 ${
                    isPushReady
                      ? 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-400'
                      : 'bg-blue-100 dark:bg-blue-950/80 text-[#2563EB] dark:text-blue-400'
                  }`}
                >
                  1
                </span>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Lock-Screen Notifications
                </h3>
              </div>

              {isPushReady ? (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Connected ✓</span>
                </span>
              ) : isDenied ? (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400 shrink-0">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Blocked</span>
                </span>
              ) : (
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">
                  Required
                </span>
              )}
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed pl-8">
              Delivers real-time high-priority alerts to your device even when DayGrid is closed or
              your screen is locked.
            </p>

            {isDenied ? (
              <div className="ml-8 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/25 p-3.5 space-y-2.5">
                <div className="flex items-start gap-2">
                  <Lock className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <p className="text-xs text-red-950 dark:text-red-100 leading-relaxed">
                    Notifications are currently blocked. Tap the{' '}
                    <strong className="font-semibold">Lock / Site Settings</strong> icon in your
                    browser address bar, open <strong className="font-semibold">Permissions</strong>
                    , and switch <strong className="font-semibold">Notifications</strong> to{' '}
                    <strong className="font-semibold">Allow</strong>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenBlockedGuide}
                  className="w-full min-h-[44px] px-4 rounded-xl text-xs font-semibold border border-red-300 dark:border-red-800/80 bg-white dark:bg-[#111723] text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <HelpCircle className="w-4 h-4" />
                  <span>Open Chrome &amp; Android Step-by-Step Guide</span>
                </button>
              </div>
            ) : (
              <div className="pl-8">
                <button
                  type="button"
                  disabled={busyNotifications || isUnsupported || isPreviewIframe}
                  onClick={onAllowNotifications}
                  className={`w-full min-h-[46px] px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    isPushReady
                      ? 'border border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/35 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/55'
                      : 'bg-[#2563EB] hover:bg-blue-700 text-white'
                  }`}
                >
                  {busyNotifications ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : isPushReady ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <Bell className="w-4 h-4" />
                  )}
                  <span>
                    {busyNotifications
                      ? 'Connecting Background Push...'
                      : isPushReady
                        ? 'Lock-Screen Notifications Active ✓'
                        : isUnsupported
                          ? 'Push Not Supported in This Browser'
                          : 'Allow Lock-Screen Notifications'}
                  </span>
                </button>
              </div>
            )}
          </section>

          <div className="border-t border-slate-200/80 dark:border-slate-800" />

          {/* Step 2: Alarm Sound Unlock */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-semibold shrink-0 ${
                    audioUnlocked
                      ? 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-400'
                      : 'bg-blue-100 dark:bg-blue-950/80 text-[#2563EB] dark:text-blue-400'
                  }`}
                >
                  2
                </span>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Alarm Sound Playback
                </h3>
              </div>

              {audioUnlocked ? (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Ready ✓</span>
                </span>
              ) : (
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">
                  Tap to Unlock
                </span>
              )}
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed pl-8">
              Plays a brief soft chime to unlock your browser audio engine so future task alarms
              never get muted by autoplay policies.
            </p>

            <div className="pl-8">
              <button
                type="button"
                disabled={busyAudio}
                onClick={onUnlockAlarmAudio}
                className={`w-full min-h-[46px] px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 ${
                  audioUnlocked
                    ? 'border border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/35 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/55'
                    : 'bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950'
                }`}
              >
                {audioUnlocked ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
                <span>
                  {busyAudio
                    ? 'Unlocking Audio...'
                    : audioUnlocked
                      ? 'Alarm Sound Ready ✓ (Tap to Test Chime)'
                      : 'Enable & Unlock Alarm Sound'}
                </span>
              </button>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0D131F]">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {isAllReady ? 'All permissions ready' : 'You can also update these in Settings'}
          </span>

          <button
            type="button"
            onClick={onDismiss}
            className={`min-h-[42px] px-4 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              isAllReady
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {isAllReady ? 'Done' : 'Maybe Later'}
          </button>
        </div>
      </div>
    </div>
  );
}
