import { AlarmClock, BellRing, Check, Clock, Music2, VolumeX } from 'lucide-react';
import { ActiveAlarmAlert } from '../types/schedule';
import { formatTime12h } from '../utils/storage';

interface AlarmRingingModalProps {
  alert: ActiveAlarmAlert | null;
  onStopAlarm: () => void;
  onSnoozeAlarm: (alert: ActiveAlarmAlert) => void;
  onMarkTaskDone?: (dateKey: string, rowId: string) => void;
}

export function AlarmRingingModal({
  alert,
  onStopAlarm,
  onSnoozeAlarm,
  onMarkTaskDone,
}: AlarmRingingModalProps) {
  if (!alert) return null;

  const isEndAlarm = alert.alarmType === 'end';
  const formattedTime =
    alert.timeLabel || (alert.startTime ? formatTime12h(alert.startTime) : '');
  const taskTitle = alert.isTest
    ? 'DayGrid Loud Alarm Test'
    : alert.task || 'Scheduled Task';
  const displayHeadline = formattedTime ? `${taskTitle} — ${formattedTime}` : taskTitle;

  const subBadge = alert.isTest
    ? 'LOUD SOUND PREVIEW'
    : alert.isSnoozed
      ? 'SNOOZED · 5 MIN LATER'
      : isEndAlarm
        ? 'END TIME REACHED'
        : alert.leadMinutes > 0
          ? `STARTS IN ${alert.leadMinutes} MIN`
          : 'TIME FOR YOUR ROUTINE';

  const canMarkDone =
    Boolean(onMarkTaskDone) &&
    !alert.isTest &&
    Boolean(alert.rowId) &&
    alert.rowId !== 'push-alarm';

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-live="assertive"
      aria-labelledby="alarm-ringing-heading"
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-3xl border-2 border-red-500/80 dark:border-red-500/70 bg-white dark:bg-[#0F1522] shadow-2xl overflow-hidden">
        {/* High-Contrast Pulsing Crimson Header */}
        <div className="bg-red-600 dark:bg-red-700 px-6 py-6 text-white text-center space-y-3">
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
              ALARM RINGING — TAP TO STOP
            </span>
            <span className="text-[11px] font-semibold tracking-wider uppercase text-red-100">
              {subBadge}
            </span>
          </div>

          <h2
            id="alarm-ringing-heading"
            className="font-display text-xl sm:text-2xl font-bold leading-snug text-white break-words"
          >
            {displayHeadline}
          </h2>
        </div>

        {/* Details & Touch-Friendly Controls */}
        <div className="px-6 py-5 space-y-4">
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
            {formattedTime && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-mono-tabular font-semibold text-slate-800 dark:text-slate-100">
                <Clock className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                <span>
                  {isEndAlarm ? 'End Time:' : 'Scheduled:'} {formattedTime}
                </span>
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-medium text-slate-600 dark:text-slate-300">
              <Music2 className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
              <span className="max-w-[210px] truncate">{alert.ringtoneName}</span>
            </span>
          </div>

          {alert.reason && (
            <div className="rounded-xl bg-slate-50 dark:bg-[#0B101B] border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 text-center">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {alert.isTest ? alert.reason : `Note: ${alert.reason}`}
              </p>
            </div>
          )}

          {/* Two Large Touch-Friendly Primary Controls */}
          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={onStopAlarm}
              className="w-full h-14 rounded-2xl text-base font-bold bg-red-600 hover:bg-red-700 active:scale-[0.99] text-white inline-flex items-center justify-center gap-2.5 shadow-sm transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
            >
              <VolumeX className="w-5 h-5" />
              <span>Stop Alarm</span>
            </button>

            {!alert.isTest && (
              <button
                type="button"
                onClick={() => onSnoozeAlarm(alert)}
                className="w-full h-13 rounded-2xl text-sm font-bold bg-amber-500 hover:bg-amber-600 active:scale-[0.99] text-white inline-flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500"
              >
                <AlarmClock className="w-5 h-5" />
                <span>Snooze 5m</span>
              </button>
            )}

            {canMarkDone && onMarkTaskDone && (
              <button
                type="button"
                onClick={() => onMarkTaskDone(alert.dateKey, alert.rowId)}
                className="w-full h-11 rounded-xl text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/70 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>Stop &amp; Mark Task Done</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
