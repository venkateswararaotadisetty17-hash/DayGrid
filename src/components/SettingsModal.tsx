import { useEffect, useState } from 'react';
import {
  AlarmClock,
  Bell,
  BellRing,
  ChevronDown,
  ExternalLink,
  HelpCircle,
  Info,
  Lock,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Smartphone,
  X,
} from 'lucide-react';
import { BackgroundPushStatus } from '../lib/pushNotifications';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  isPreviewIframe: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  alarmEnabled: boolean;
  audioUnlocked: boolean;
  pushStatus: BackgroundPushStatus;
  fixingPush: boolean;
  testPushBusy: boolean;
  onToggleNotificationsPush: (nextOn: boolean) => void;
  onToggleAlarmAudio: (nextOn: boolean) => void;
  onResetPushNotifications: () => void;
  onTestClosedAppAlarm: () => void;
  onResetAndReloadApp: () => Promise<void>;
  onOpenAlarmSettings: () => void;
  onOpenPermissionsSetup: () => void;
  onOpenBlockedGuide: () => void;
}

export function SettingsModal({
  isOpen,
  onClose,
  isPreviewIframe,
  notificationPermission,
  alarmEnabled,
  audioUnlocked,
  pushStatus,
  fixingPush,
  testPushBusy,
  onToggleNotificationsPush,
  onToggleAlarmAudio,
  onResetPushNotifications,
  onTestClosedAppAlarm,
  onResetAndReloadApp,
  onOpenAlarmSettings,
  onOpenPermissionsSetup,
  onOpenBlockedGuide,
}: SettingsModalProps) {
  const [reloadingApp, setReloadingApp] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isDenied = notificationPermission === 'denied';
  const isUnsupported = notificationPermission === 'unsupported';
  const notificationsOn = notificationPermission === 'granted' && pushStatus.connected;
  const alarmOn = alarmEnabled && audioUnlocked;

  const handleResetAndReload = async () => {
    if (reloadingApp) return;
    setReloadingApp(true);
    try {
      await onResetAndReloadApp();
    } finally {
      setReloadingApp(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-settings-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-md max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1522] shadow-2xl overflow-hidden">
        {/* Mobile bottom-sheet grab handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Header: Rounded square gear icon + bold "Settings" + Close X */}
        <div className="flex items-center justify-between gap-3 px-5 pt-3 pb-4 sm:py-4 border-b border-slate-200/90 dark:border-slate-800/90">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-blue-50 dark:bg-[#182235] border border-blue-100 dark:border-slate-700/80 text-[#2563EB] dark:text-blue-400 shrink-0">
              <Settings className="w-5 h-5" />
            </span>
            <h2
              id="app-settings-title"
              className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50 truncate"
            >
              Settings
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] -mr-2 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
          {/* Preview Iframe Notice */}
          {isPreviewIframe && (
            <div className="rounded-xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/35 px-4 py-3 space-y-1.5">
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

          {/* Main Settings Card: 2 Interactive Toggle Rows */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/75 dark:bg-[#141C2B] divide-y divide-slate-200/90 dark:divide-slate-800/90 overflow-hidden">
            {/* Row 1: Notifications */}
            <div className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    className={`inline-flex items-center justify-center w-10 h-10 rounded-xl shrink-0 mt-0.5 transition-colors ${
                      notificationsOn
                        ? 'bg-blue-100 dark:bg-blue-950/80 text-[#2563EB] dark:text-blue-400'
                        : isDenied
                          ? 'bg-red-100 dark:bg-red-950/70 text-red-600 dark:text-red-400'
                          : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Bell className="w-5 h-5" />
                  </span>

                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold text-slate-900 dark:text-slate-50 leading-snug">
                      Notifications
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Lock-screen push alerts
                    </p>
                    <p
                      className={`text-xs font-medium mt-1 ${
                        notificationsOn
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : isDenied
                            ? 'text-red-600 dark:text-red-400'
                            : fixingPush
                              ? 'text-[#2563EB] dark:text-blue-400'
                              : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {fixingPush
                        ? 'Syncing push subscription...'
                        : notificationsOn
                          ? 'Push permission: Granted ✓'
                          : isDenied
                            ? 'Blocked in browser'
                            : isUnsupported
                              ? 'Unsupported in this browser'
                              : 'Tap toggle to allow'}
                    </p>
                  </div>
                </div>

                {/* Large touch-friendly pill switch */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={notificationsOn}
                  aria-label="Toggle lock-screen push notifications"
                  disabled={fixingPush || isUnsupported}
                  onClick={() => onToggleNotificationsPush(!notificationsOn)}
                  className="inline-flex items-center justify-center min-h-[44px] min-w-[56px] shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-full"
                >
                  <span
                    className={`relative inline-flex items-center w-14 h-8 rounded-full p-1 transition-all duration-200 ${
                      notificationsOn
                        ? 'bg-gradient-to-r from-[#2563EB] to-emerald-500 shadow-[0_0_16px_rgba(37,99,235,0.45)]'
                        : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded-full bg-white shadow-md transform transition-transform duration-200 ${
                        notificationsOn ? 'translate-x-6' : 'translate-x-0'
                      }`}
                    />
                  </span>
                </button>
              </div>

              {/* Brief inline helper note when browser blocked notifications */}
              {isDenied && (
                <div className="rounded-xl border border-red-200/90 dark:border-red-900/60 bg-red-50/75 dark:bg-red-950/25 px-3.5 py-2.5 space-y-2">
                  <div className="flex items-start gap-2">
                    <Lock className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    <p className="text-xs text-red-950 dark:text-red-100 leading-relaxed">
                      Tap the <strong className="font-semibold">Lock / Site Settings</strong> icon
                      in your browser address bar, open{' '}
                      <strong className="font-semibold">Permissions</strong>, and set{' '}
                      <strong className="font-semibold">Notifications</strong> to{' '}
                      <strong className="font-semibold">Allow</strong>.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenBlockedGuide}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 dark:text-red-300 hover:underline pl-5 cursor-pointer"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    <span>Chrome &amp; Android step-by-step guide</span>
                  </button>
                </div>
              )}
            </div>

            {/* Row 2: Alarm */}
            <div className="p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    className={`inline-flex items-center justify-center w-10 h-10 rounded-xl shrink-0 mt-0.5 transition-colors ${
                      alarmOn
                        ? 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-400'
                        : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <AlarmClock className="w-5 h-5" />
                  </span>

                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold text-slate-900 dark:text-slate-50 leading-snug">
                      Alarm
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Web audio siren &amp; sound alerts
                    </p>
                    <p
                      className={`text-xs font-medium mt-1 ${
                        alarmOn
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {alarmOn ? 'Audio permission: Active ✓' : 'Tap toggle to unlock sound'}
                    </p>
                  </div>
                </div>

                {/* Large touch-friendly pill switch */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={alarmOn}
                  aria-label="Toggle alarm audio alerts"
                  onClick={() => onToggleAlarmAudio(!alarmOn)}
                  className="inline-flex items-center justify-center min-h-[44px] min-w-[56px] shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-full"
                >
                  <span
                    className={`relative inline-flex items-center w-14 h-8 rounded-full p-1 transition-all duration-200 ${
                      alarmOn
                        ? 'bg-emerald-500 shadow-[0_0_16px_rgba(16,185,129,0.5)]'
                        : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded-full bg-white shadow-md transform transition-transform duration-200 ${
                        alarmOn ? 'translate-x-6' : 'translate-x-0'
                      }`}
                    />
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Collapsible Advanced Diagnostics & Tools */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#141C2B]/70 overflow-hidden">
            <button
              type="button"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((prev) => !prev)}
              className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Advanced Diagnostics
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {pushStatus.connected
                    ? `Connected ✓ · ${
                        typeof pushStatus.scheduledTasksCount === 'number'
                          ? `${pushStatus.scheduledTasksCount} synced alarms`
                          : 'Push ready'
                      }`
                    : 'Closed-app test, tones, cache refresh & push reset'}
                </p>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 transition-transform duration-200 ${
                  advancedOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {advancedOpen && (
              <div className="px-4 pb-4 pt-3 border-t border-slate-200/90 dark:border-slate-800/90 space-y-3.5">
                {/* Live Push Diagnostic Details + Force Reset */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Background Push Server
                    </span>
                    <span
                      className={`font-semibold ${
                        pushStatus.connected
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {pushStatus.connected ? 'Connected ✓' : 'Not Connected'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {pushStatus.reason}
                  </p>

                  <button
                    type="button"
                    disabled={fixingPush || isUnsupported}
                    onClick={onResetPushNotifications}
                    className="w-full min-h-[44px] px-4 rounded-xl text-xs font-semibold bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <RefreshCw className={`w-4 h-4 ${fixingPush ? 'animate-spin' : ''}`} />
                    <span>
                      {fixingPush
                        ? 'Re-subscribing Service Worker...'
                        : 'Enable / Reset Push Notifications'}
                    </span>
                  </button>
                </div>

                {/* Test Closed-App Alarm (10s) */}
                <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800/80 space-y-2">
                  <div className="flex items-center gap-2">
                    <BellRing className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Verify Closed-App Lock-Screen Delivery
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Schedules a server push 10 seconds from now. Tap below, close DayGrid, and lock
                    your screen.
                  </p>
                  <button
                    type="button"
                    disabled={testPushBusy || isDenied || isUnsupported}
                    onClick={onTestClosedAppAlarm}
                    className="w-full min-h-[44px] px-4 rounded-xl text-xs font-semibold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Smartphone className="w-4 h-4" />
                    <span>
                      {testPushBusy
                        ? 'Scheduled — Close App & Lock Screen (10s)...'
                        : 'Test Closed-App Alarm (10s)'}
                    </span>
                  </button>
                </div>

                {/* Alarm Tones & Timer + Reset & Reload App */}
                <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAlarmSettings();
                    }}
                    className="min-h-[44px] px-3.5 rounded-xl text-xs font-semibold border border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/40 hover:bg-blue-100/70 dark:hover:bg-blue-900/50 text-[#1D4ED8] dark:text-blue-300 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Alarm Tones &amp; Timer</span>
                  </button>

                  <button
                    type="button"
                    disabled={reloadingApp}
                    onClick={() => void handleResetAndReload()}
                    className="min-h-[44px] px-3.5 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RotateCcw className={`w-3.5 h-3.5 ${reloadingApp ? 'animate-spin' : ''}`} />
                    <span>{reloadingApp ? 'Refreshing...' : 'Reset & Reload App'}</span>
                  </button>
                </div>

                {/* Setup prompt shortcut + Mobile Android Helper Note */}
                <div className="pt-2 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenPermissionsSetup();
                      }}
                      className="text-[#2563EB] dark:text-blue-400 hover:underline font-medium cursor-pointer"
                    >
                      Open 2-Step Permissions Setup
                    </button>

                    <button
                      type="button"
                      onClick={onOpenBlockedGuide}
                      className="text-slate-600 dark:text-slate-300 hover:underline font-medium cursor-pointer"
                    >
                      Android Battery Guide
                    </button>
                  </div>

                  <div className="rounded-xl border border-amber-200/90 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/25 p-3 flex items-start gap-2">
                    <Info className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                    <p className="text-xs text-amber-950 dark:text-amber-100 leading-relaxed">
                      For loud sound when the app is closed, tap the notification to trigger the
                      alarm siren, and ensure Chrome/DayGrid site notifications have Sound &amp;
                      Unrestricted Battery enabled in Android Settings.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-5 py-3.5 border-t border-slate-200/90 dark:border-slate-800/90 bg-slate-50/70 dark:bg-[#0B101B]">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center min-h-[42px] px-5 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#141C2B] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
