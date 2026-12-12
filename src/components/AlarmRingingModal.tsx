import { BellRing, Check, Clock, Music, Timer, Volume2, VolumeX } from 'lucide-react';
import { ActiveAlarmAlert } from '../types/schedule';
import { formatPreciseCountdown, formatTime12h, getTaskTriggerTimestamp } from '../utils/storage';

interface AlarmRingingModalProps {
  alert: ActiveAlarmAlert | null;
  ringtoneName?: string;
  nowMs: number;
  audioBlocked?: boolean;
  onUnlockSound?: () => void;
  onStopAlarm: () => void;
  onMarkTaskDone?: (dateKey: string, taskId: string) => void;
}

export function AlarmRingingModal({
  alert,
  ringtoneName,
  nowMs,
  audioBlocked = false,
  onUnlockSound,
  onStopAlarm,
  onMarkTaskDone,
}: AlarmRingingModalProps) {
  if (!alert) return null;

  const isTest = alert.id === 'test-alarm' || Boolean(alert.isTest);
  const isLoud = alert.soundMode === 'LOUD_ALARM';
  const isPreAlarm = alert.stage === 'pre_alarm' || alert.leadMinutes > 0;
  const formattedTime = alert.startTime ? formatTime12h(alert.startTime) : '';
  const canMarkDone = Boolean(onMarkTaskDone) && !isTest && Boolean(alert.id) && alert.id !== 'push-alarm';
  const displayRingtoneName =
    ringtoneName || (isLoud ? 'Loud Digital Alarm' : 'Gentle Chime');

  const exactStartMs =
    isPreAlarm && alert.dateKey && alert.startTime
      ? getTaskTriggerTimestamp(alert.dateKey, alert.startTime, 0)
      : null;
  const msUntilActualStart =
    exactStartMs && exactStartMs > nowMs ? exactStartMs - nowMs : null;

  const handleOverlayTap = () => {
    if (audioBlocked && onUnlockSound) {
      onUnlockSound();
      return;
    }
    onStopAlarm();
  };

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-live="assertive"
      aria-labelledby="alarm-ringing-heading"
      onClick={handleOverlayTap}
      className="fixed inset-0 z-[70] flex flex-col items-center justify-center p-4 bg-slate-950/92 backdrop-blur-md cursor-pointer select-none"
    >
      {/* Top full-screen status banner */}
      <div className="mb-4 text-center">
        {audioBlocked ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onUnlockSound?.();
            }}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-amber-400 text-slate-950 text-xs sm:text-sm font-extrabold tracking-widest uppercase shadow-lg animate-bounce cursor-pointer"
          >
            <Volume2 className="w-4 h-4 shrink-0" />
            <span>TAP ANYWHERE TO SOUND ALARM</span>
          </button>
        ) : (
          <p className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-red-600/90 text-white text-xs sm:text-sm font-extrabold tracking-widest uppercase shadow-lg animate-pulse">
            <BellRing className="w-4 h-4 shrink-0" />
            <span>ALARM RINGING — TAP TO STOP</span>
          </p>
        )}
      </div>

      <div
        onClick={(e) => {
          if (audioBlocked && onUnlockSound) {
            e.stopPropagation();
            onUnlockSound();
          } else {
            e.stopPropagation();
          }
        }}
        className={`w-full max-w-md rounded-3xl border-2 bg-white dark:bg-[#0F1522] shadow-2xl overflow-hidden cursor-default ${
          isLoud
            ? 'border-red-500/80 dark:border-red-500/70'
            : 'border-blue-500/80 dark:border-blue-500/70'
        }`}
      >
        {/* Header */}
        <div
          className={`px-6 py-6 text-white text-center space-y-3 ${
            isLoud
              ? 'bg-red-600 dark:bg-red-700'
              : 'bg-[#2563EB] dark:bg-blue-700'
          }`}
        >
          <div className="relative mx-auto w-16 h-16 flex items-center justify-center">
            <span
              className="absolute inset-0 rounded-full bg-white/30 animate-ping"
              aria-hidden="true"
            />
            <span className="relative inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-white/20 ring-4 ring-white/25">
              <BellRing className="w-8 h-8 animate-bounce" />
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 text-[11px] font-extrabold tracking-widest uppercase text-white">
              <span className="w-2 h-2 rounded-full bg-white animate-pulse" aria-hidden="true" />
              {isPreAlarm ? 'PRE-ALARM' : isLoud ? 'ALARM RINGING' : 'TASK REMINDER'}
            </span>
            <span className="text-[11px] font-semibold tracking-wider uppercase text-white/90">
              {isPreAlarm ? `STARTS IN ${alert.leadMinutes} MIN` : 'TIME TO START NOW'}
            </span>
          </div>

          <h2
            id="alarm-ringing-heading"
            className="font-display text-xl sm:text-2xl font-bold leading-snug text-white break-words"
          >
            {alert.title || 'Scheduled Task'}
          </h2>
        </div>

        {/* Details & Controls */}
        <div className="px-6 py-5 space-y-4">
          {audioBlocked && (
            <button
              type="button"
              onClick={() => onUnlockSound?.()}
              className="w-full py-3 px-4 rounded-2xl bg-amber-100 dark:bg-amber-950/60 border-2 border-amber-400 dark:border-amber-600 text-amber-950 dark:text-amber-200 text-xs sm:text-sm font-extrabold tracking-wide uppercase flex items-center justify-center gap-2 cursor-pointer"
            >
              <Volume2 className="w-4 h-4 shrink-0" />
              <span>TAP ANYWHERE TO SOUND ALARM</span>
            </button>
          )}

          {msUntilActualStart !== null && (
            <div className="rounded-2xl bg-blue-50/90 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-800/70 px-4 py-2.5 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4ED8] dark:text-blue-300">
                <Timer className="w-4 h-4 shrink-0" />
                <span>Actual task starts in</span>
              </span>
              <span className="font-mono-tabular text-base font-bold text-[#1D4ED8] dark:text-blue-200">
                {formatPreciseCountdown(msUntilActualStart)}
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
            {formattedTime && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-mono-tabular font-semibold text-slate-800 dark:text-slate-100">
                <Clock className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                <span>{isPreAlarm ? `Starts at ${formattedTime}` : `Scheduled ${formattedTime}`}</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-medium text-slate-600 dark:text-slate-300">
              {isLoud ? (
                <Volume2 className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
              ) : (
                <Music className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
              )}
              <span className="max-w-[200px] truncate">{displayRingtoneName}</span>
            </span>
          </div>

          {alert.reason && (
            <div className="rounded-xl bg-slate-50 dark:bg-[#0B101B] border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 text-center">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {alert.fromPush ? alert.reason : `Why: ${alert.reason}`}
              </p>
            </div>
          )}

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={onStopAlarm}
              className={`w-full h-14 rounded-2xl text-base font-bold active:scale-[0.99] text-white inline-flex items-center justify-center gap-2.5 shadow-sm transition-all cursor-pointer ${
                isLoud
                  ? 'bg-red-600 hover:bg-red-700 focus-visible:outline-red-600'
                  : 'bg-[#2563EB] hover:bg-blue-700 focus-visible:outline-blue-600'
              }`}
            >
              <VolumeX className="w-5 h-5" />
              <span>Stop / Dismiss Alarm</span>
            </button>

            {canMarkDone && onMarkTaskDone && (
              <button
                type="button"
                onClick={() => onMarkTaskDone(alert.dateKey, alert.id)}
                className="w-full h-12 rounded-2xl text-sm font-semibold bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/70 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>Mark Done</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
