import { useEffect, useRef, useState } from 'react';
import {
  AlarmClock,
  BellRing,
  Check,
  CheckCircle2,
  Layers,
  ShieldCheck,
} from 'lucide-react';

interface AlarmPermissionOnboardingModalProps {
  isOpen: boolean;
  notificationsGranted: boolean;
  overlayGranted: boolean;
  exactAlarmGranted: boolean;
  onRequestNotifications: () => Promise<void> | void;
  onRequestOverlay: () => Promise<void> | void;
  onRequestExactAlarm: () => Promise<void> | void;
  onDismiss: () => void;
  onComplete: () => void;
}

export function AlarmPermissionOnboardingModal({
  isOpen,
  notificationsGranted,
  overlayGranted,
  exactAlarmGranted,
  onRequestNotifications,
  onRequestOverlay,
  onRequestExactAlarm,
  onDismiss,
  onComplete,
}: AlarmPermissionOnboardingModalProps) {
  const [activeStep, setActiveStep] = useState<1 | 2 | 3>(() =>
    !notificationsGranted ? 1 : !overlayGranted ? 2 : 3
  );
  const [requestingStep, setRequestingStep] = useState<
    'notifications' | 'overlay' | 'exactAlarm' | null
  >(null);
  const overlayButtonRef = useRef<HTMLButtonElement>(null);
  const exactAlarmButtonRef = useRef<HTMLButtonElement>(null);
  const prevNotificationsRef = useRef(notificationsGranted);
  const prevOverlayRef = useRef(overlayGranted);

  const isAllSet = notificationsGranted && overlayGranted && exactAlarmGranted;

  // Automatically advance focus to the next missing permission step
  useEffect(() => {
    if (!isOpen) {
      prevNotificationsRef.current = notificationsGranted;
      prevOverlayRef.current = overlayGranted;
      return;
    }

    if (!notificationsGranted) {
      setActiveStep(1);
    } else if (!overlayGranted) {
      setActiveStep(2);
      if (!prevNotificationsRef.current) {
        window.setTimeout(() => {
          overlayButtonRef.current?.focus();
        }, 80);
      }
    } else if (!exactAlarmGranted) {
      setActiveStep(3);
      if (!prevOverlayRef.current) {
        window.setTimeout(() => {
          exactAlarmButtonRef.current?.focus();
        }, 80);
      }
    }
    prevNotificationsRef.current = notificationsGranted;
    prevOverlayRef.current = overlayGranted;
  }, [isOpen, notificationsGranted, overlayGranted, exactAlarmGranted]);

  // Brief "All set! Alarms are ready ✓" confirmation for 1s, then auto-close
  useEffect(() => {
    if (!isOpen || !isAllSet) return undefined;
    const timer = window.setTimeout(() => {
      onComplete();
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [isOpen, isAllSet, onComplete]);

  // Allow dismissing via Escape so the user is never trapped
  useEffect(() => {
    if (!isOpen || isAllSet) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isAllSet, onDismiss]);

  if (!isOpen) return null;

  const handleRequestNotificationsClick = async () => {
    if (requestingStep !== null) return;
    setActiveStep(1);
    setRequestingStep('notifications');
    try {
      await onRequestNotifications();
    } finally {
      setRequestingStep(null);
    }
  };

  const handleRequestOverlayClick = async () => {
    if (requestingStep !== null) return;
    setActiveStep(2);
    setRequestingStep('overlay');
    try {
      await onRequestOverlay();
    } finally {
      setRequestingStep(null);
    }
  };

  const handleRequestExactAlarmClick = async () => {
    if (requestingStep !== null) return;
    setActiveStep(3);
    setRequestingStep('exactAlarm');
    try {
      await onRequestExactAlarm();
    } finally {
      setRequestingStep(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="alarm-onboarding-title"
      aria-describedby="alarm-onboarding-subtitle"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/75 backdrop-blur-sm"
    >
      <div className="w-full sm:max-w-lg max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-700/80 bg-[#0F172A] text-slate-100 shadow-2xl overflow-hidden">
        {/* Mobile grab bar */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
          <div className="w-10 h-1 rounded-full bg-slate-700" />
        </div>

        {/* Header */}
        <div className="px-5 pt-4 pb-4 border-b border-slate-800/90 bg-gradient-to-b from-[#1E293B]/65 to-[#0F172A]">
          <div className="flex items-start gap-3.5">
            <div className="relative inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-blue-500/15 border border-blue-400/30 text-blue-400 shrink-0">
              <BellRing className="w-5 h-5" />
              <span className="absolute -bottom-1 -right-1 inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#0F172A] border border-slate-700 text-emerald-400">
                <ShieldCheck className="w-3 h-3" />
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h2
                  id="alarm-onboarding-title"
                  className="font-display text-base sm:text-lg font-semibold text-white tracking-tight"
                >
                  Enable Instant Alarm Alerts
                </h2>
                {!isAllSet && (
                  <span className="text-[11px] font-mono-tabular font-medium px-2 py-0.5 rounded-full bg-[#1E293B] border border-slate-700 text-slate-300 shrink-0">
                    Step {activeStep} of 3
                  </span>
                )}
              </div>
              <p
                id="alarm-onboarding-subtitle"
                className="text-xs text-slate-300 mt-1 leading-relaxed"
              >
                Allow DayGrid to ring on time and pop up over Instagram, YouTube, or your lock screen.
              </p>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5">
          {isAllSet ? (
            <div className="rounded-2xl border border-emerald-500/40 bg-emerald-950/25 p-5 text-center space-y-3">
              <div className="mx-auto inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <p className="font-display text-base font-semibold text-emerald-200">
                  All set! Alarms are ready ✓
                </p>
                <p className="text-xs text-slate-300">
                  Alarm notifications and floating overlay banner are active.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Notifications: Enabled ✓
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Overlay Banner: Active ✓
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Exact Alarms: Active ✓
                </span>
              </div>
            </div>
          ) : (
            <>
              {/* Step 1 Card — Alarm Notifications */}
              <div
                className={`rounded-2xl border p-4 space-y-3 transition-all ${
                  notificationsGranted
                    ? 'border-emerald-500/40 bg-emerald-950/20'
                    : activeStep === 1
                      ? 'border-blue-500/70 bg-[#1E293B] ring-1 ring-blue-500/30 shadow-lg shadow-blue-950/30'
                      : 'border-slate-700/80 bg-[#1E293B]/80'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold shrink-0 mt-0.5 ${
                        notificationsGranted
                          ? 'bg-emerald-500 text-slate-950'
                          : activeStep === 1
                            ? 'bg-blue-500 text-white'
                            : 'bg-slate-700 text-slate-300'
                      }`}
                    >
                      {notificationsGranted ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : '1'}
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-white">
                        Alarm Notifications
                      </h3>
                      <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                        Required so Android triggers your scheduled task alarms and lock-screen alerts on time.
                      </p>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                      notificationsGranted
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {notificationsGranted ? 'Enabled ✓' : 'Required'}
                  </span>
                </div>

                {!notificationsGranted && (
                  <button
                    type="button"
                    disabled={requestingStep !== null}
                    onClick={() => void handleRequestNotificationsClick()}
                    className="w-full inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl text-xs font-semibold bg-[#2563EB] hover:bg-blue-500 disabled:opacity-60 text-white shadow-sm transition-colors cursor-pointer"
                  >
                    <BellRing className="w-3.5 h-3.5" />
                    <span>
                      {requestingStep === 'notifications'
                        ? 'Requesting Permission…'
                        : 'Allow Notifications'}
                    </span>
                  </button>
                )}
              </div>

              {/* Step 2 Card — Show Alarm Banner Over Other Apps */}
              <div
                className={`rounded-2xl border p-4 space-y-3 transition-all ${
                  overlayGranted
                    ? 'border-emerald-500/40 bg-emerald-950/20'
                    : activeStep === 2
                      ? 'border-blue-500/70 bg-[#1E293B] ring-1 ring-blue-500/30 shadow-lg shadow-blue-950/30'
                      : 'border-slate-700/80 bg-[#1E293B]/80'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold shrink-0 mt-0.5 ${
                        overlayGranted
                          ? 'bg-emerald-500 text-slate-950'
                          : activeStep === 2
                            ? 'bg-blue-500 text-white'
                            : 'bg-slate-700 text-slate-300'
                      }`}
                    >
                      {overlayGranted ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : '2'}
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-white">
                        Show Alarm Banner Over Other Apps
                      </h3>
                      <p className="text-[11px] font-medium text-blue-300/90 mt-0.5">
                        Display over other apps
                      </p>
                      <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                        Lets the alarm banner pop up on top of Instagram, YouTube, or any app. On the next screen, find DayGrid and turn the switch ON.
                      </p>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                      overlayGranted
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {overlayGranted ? 'Active ✓' : 'Required'}
                  </span>
                </div>

                {!overlayGranted && (
                  <button
                    ref={overlayButtonRef}
                    type="button"
                    disabled={requestingStep !== null}
                    onClick={() => void handleRequestOverlayClick()}
                    className={`w-full inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                      activeStep === 2
                        ? 'bg-[#2563EB] hover:bg-blue-500 text-white shadow-sm'
                        : 'bg-slate-700 hover:bg-slate-600 text-slate-100'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>
                      {requestingStep === 'overlay'
                        ? 'Opening Android Settings…'
                        : 'Enable Overlay Banner'}
                    </span>
                  </button>
                )}
              </div>

              {/* Step 3 Card — Exact Alarms & Reminders */}
              <div
                className={`rounded-2xl border p-4 space-y-3 transition-all ${
                  exactAlarmGranted
                    ? 'border-emerald-500/40 bg-emerald-950/20'
                    : activeStep === 3
                      ? 'border-blue-500/70 bg-[#1E293B] ring-1 ring-blue-500/30 shadow-lg shadow-blue-950/30'
                      : 'border-slate-700/80 bg-[#1E293B]/80'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold shrink-0 mt-0.5 ${
                        exactAlarmGranted
                          ? 'bg-emerald-500 text-slate-950'
                          : activeStep === 3
                            ? 'bg-blue-500 text-white'
                            : 'bg-slate-700 text-slate-300'
                      }`}
                    >
                      {exactAlarmGranted ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : '3'}
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-white">
                        Exact Alarms &amp; Reminders
                      </h3>
                      <p className="text-[11px] font-medium text-blue-300/90 mt-0.5">
                        Alarms &amp; reminders (SCHEDULE_EXACT_ALARM)
                      </p>
                      <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                        Ensures alarms fire at the exact scheduled minute even when the phone is idle or Doze mode is active.
                      </p>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                      exactAlarmGranted
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {exactAlarmGranted ? 'Active ✓' : 'Required'}
                  </span>
                </div>

                {!exactAlarmGranted && (
                  <button
                    ref={exactAlarmButtonRef}
                    type="button"
                    disabled={requestingStep !== null}
                    onClick={() => void handleRequestExactAlarmClick()}
                    className={`w-full inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                      activeStep === 3
                        ? 'bg-[#2563EB] hover:bg-blue-500 text-white shadow-sm'
                        : 'bg-slate-700 hover:bg-slate-600 text-slate-100'
                    }`}
                  >
                    <AlarmClock className="w-3.5 h-3.5" />
                    <span>
                      {requestingStep === 'exactAlarm'
                        ? 'Opening Android Settings…'
                        : 'Allow Exact Alarms'}
                    </span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        {!isAllSet && (
          <div className="px-5 py-3.5 border-t border-slate-800/90 bg-[#0F172A] flex items-center justify-center">
            <button
              type="button"
              onClick={onDismiss}
              className="text-xs font-medium text-slate-400 hover:text-slate-200 underline-offset-4 hover:underline py-1 px-3 rounded-lg transition-colors cursor-pointer"
            >
              Maybe later
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
