import { AlarmClock, BellRing, Check, Clock, Music2, VolumeX } from 'lucide-react';
import { ActiveAlarmAlert } from '../types/schedule';
import { formatTime12h } from '../utils/storage';

interface AlarmBannerProps {
  alert: ActiveAlarmAlert | null;
  onStopAlarm: () => void;
  onSnoozeAlarm: (alert: ActiveAlarmAlert) => void;
  onMarkTaskDone: (dateKey: string, rowId: string) => void;
}

export function AlarmBanner({
  alert,
  onStopAlarm,
  onSnoozeAlarm,
  onMarkTaskDone,
}: AlarmBannerProps) {
  if (!alert) return null;

  const isEndAlarm = alert.alarmType === 'end';
  const headerLabel = alert.isTest
    ? 'ALARM TEST RINGING'
    : alert.isSnoozed
      ? isEndAlarm
        ? 'SNOOZED END TIME ALARM'
        : 'SNOOZED ALARM RINGING'
      : isEndAlarm
        ? 'TASK END TIME REACHED'
        : `UPCOMING TASK · STARTS IN ${alert.leadMinutes} MIN`;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-live="assertive"
      aria-labelledby="active-alarm-heading"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-3xl border border-red-200/80 dark:border-red-900/70 bg-white dark:bg-[#111723] shadow-2xl overflow-hidden">
        {/* Top Crimson Alert Header */}
        <div className="bg-red-600 dark:bg-red-700 px-6 py-5 text-white text-center space-y-2.5">
          <div className="mx-auto inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-white/20 ring-4 ring-white/15">
            <BellRing className="w-7 h-7 animate-bounce" />
          </div>
          <p className="text-[11px] font-bold tracking-widest uppercase text-red-100">
            {headerLabel}
          </p>
          <h2
            id="active-alarm-heading"
            className="font-display text-xl sm:text-2xl font-bold leading-snug text-white break-words"
          >
            {alert.isTest ? 'DayGrid Alarm Preview' : alert.task || 'Scheduled Task'}
          </h2>
        </div>

        {/* Task Details Body */}
        <div className="px-6 py-5 space-y-4">
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
            {alert.startTime && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-mono-tabular font-semibold text-slate-800 dark:text-slate-100">
                <Clock className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400" />
                <span>
                  {isEndAlarm ? 'End Time:' : 'Starts at'} {formatTime12h(alert.startTime)}
                </span>
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-medium text-slate-600 dark:text-slate-300">
              <Music2 className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
              <span className="max-w-[200px] truncate">{alert.ringtoneName}</span>
            </span>
          </div>

          {alert.reason && (
            <div className="rounded-xl bg-slate-50 dark:bg-[#0D131F] border border-slate-200/80 dark:border-slate-800 px-3.5 py-2.5 text-center">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {alert.isTest ? alert.reason : `Note: ${alert.reason}`}
              </p>
            </div>
          )}

          {/* Action Buttons */}
          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={onStopAlarm}
              className="w-full h-12 rounded-xl text-sm font-bold bg-red-600 hover:bg-red-700 text-white inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
            >
              <VolumeX className="w-4 h-4" />
              <span>Dismiss Alarm</span>
            </button>

            {!alert.isTest && (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => onSnoozeAlarm(alert)}
                  className="h-11 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <AlarmClock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  <span>Snooze (2 min)</span>
                </button>

                <button
                  type="button"
                  onClick={() => onMarkTaskDone(alert.dateKey, alert.rowId)}
                  className="h-11 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>Mark Done</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
