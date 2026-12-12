import { BellOff, BellRing, Music2, Timer } from 'lucide-react';
import {
  LEAD_TIME_OPTIONS,
  LeadMinutesOption,
  NextAlarmPreview,
} from '../types/schedule';
import { formatPreciseCountdown, formatTime12h } from '../utils/storage';

interface PreAlarmTimerBarProps {
  alarmEnabled: boolean;
  leadMinutes: LeadMinutesOption;
  ringAtExactStart: boolean;
  nextAlarm: NextAlarmPreview | null;
  nowMs: number;
  activeRingtoneName: string;
  onChangeLeadMinutes: (mins: LeadMinutesOption) => void;
  onToggleAlarmEnabled: () => void;
  onOpenRingtoneSettings: () => void;
}

export function PreAlarmTimerBar({
  alarmEnabled,
  leadMinutes,
  ringAtExactStart,
  nextAlarm,
  nowMs,
  activeRingtoneName,
  onChangeLeadMinutes,
  onToggleAlarmEnabled,
  onOpenRingtoneSettings,
}: PreAlarmTimerBarProps) {
  const remainingMs = nextAlarm ? Math.max(0, nextAlarm.triggerAtMs - nowMs) : 0;
  const countdownText = nextAlarm ? formatPreciseCountdown(remainingMs) : '--:--';
  const actualStartLabel = nextAlarm ? formatTime12h(nextAlarm.startTime) : '';
  const isPreAlarmNext = nextAlarm?.stage === 'pre_alarm';

  return (
    <section
      aria-label="Pre-alarm timer and next alarm countdown"
      className="max-w-[1160px] mx-auto px-3 sm:px-6 pb-3"
    >
      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#111723] px-3.5 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-2.5">
        {/* Top Row: Live Countdown + Task Info + Ringtone Shortcut */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={onToggleAlarmEnabled}
              aria-label={alarmEnabled ? 'Pause task alarms' : 'Enable task alarms'}
              title={alarmEnabled ? 'Alarms active — click to pause' : 'Alarms paused — click to enable'}
              className={`inline-flex items-center justify-center w-9 h-9 rounded-xl shrink-0 transition-colors cursor-pointer ${
                alarmEnabled
                  ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-900/70'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {alarmEnabled ? (
                <BellRing className="w-4.5 h-4.5" />
              ) : (
                <BellOff className="w-4.5 h-4.5" />
              )}
            </button>

            <div className="min-w-0 flex-1">
              {!alarmEnabled ? (
                <>
                  <p className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Task Alarms Paused
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Tap any pre-alarm time below or the bell icon to activate alerts
                  </p>
                </>
              ) : nextAlarm ? (
                <>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#2563EB] dark:text-blue-400">
                      <Timer className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {isPreAlarmNext
                          ? `Pre-Alarm (${nextAlarm.leadMinutesForStage}m early)`
                          : 'Actual Alarm'}
                      </span>
                    </span>
                    <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {nextAlarm.task || 'Scheduled Task'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {isPreAlarmNext ? (
                      <>
                        Rings at{' '}
                        <span className="font-mono-tabular font-semibold text-slate-700 dark:text-slate-200">
                          {nextAlarm.triggerLabel}
                        </span>
                        {' · '}Actual time{' '}
                        <span className="font-mono-tabular font-medium text-slate-700 dark:text-slate-200">
                          {actualStartLabel}
                        </span>
                        {ringAtExactStart && ' (rings again at start)'}
                      </>
                    ) : (
                      <>
                        Rings right at{' '}
                        <span className="font-mono-tabular font-semibold text-slate-700 dark:text-slate-200">
                          {actualStartLabel}
                        </span>
                      </>
                    )}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {leadMinutes > 0
                      ? `Pre-Alarm set to ${leadMinutes}m before task start`
                      : 'Alarm set for exact task start time'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    No upcoming unchecked timed tasks scheduled for today or tomorrow
                  </p>
                </>
              )}
            </div>
          </div>

          {/* Right: Live Ticking Countdown Readout + Ringtone Quick Button */}
          <div className="flex items-center gap-2 shrink-0">
            {alarmEnabled && nextAlarm && (
              <div
                aria-live="off"
                title="Live countdown until next alarm rings"
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200/80 dark:border-blue-800/70"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] dark:bg-blue-400 animate-pulse" />
                <span className="font-mono-tabular text-sm font-bold text-[#1D4ED8] dark:text-blue-300 tracking-tight">
                  {countdownText}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={onOpenRingtoneSettings}
              title={`Active ringtone: ${activeRingtoneName} — click to change or upload`}
              className="inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D131F] hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
            >
              <Music2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-blue-400 shrink-0" />
              <span className="hidden md:inline max-w-[130px] truncate">
                {activeRingtoneName}
              </span>
              <span className="md:hidden">Tone</span>
            </button>
          </div>
        </div>

        {/* Bottom Row: 1-Tap Pre-Alarm Timer Selector (Off, 1m, 2m, 5m, 10m, 15m, 30m) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/90">
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">
            Ring before actual time:
          </span>

          <div
            role="group"
            aria-label="Pre-alarm timer before actual task start"
            className="flex flex-wrap items-center gap-1"
          >
            {LEAD_TIME_OPTIONS.map((mins) => {
              const selected = alarmEnabled && leadMinutes === mins;
              return (
                <button
                  key={mins}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onChangeLeadMinutes(mins)}
                  className={`h-7 px-2.5 rounded-lg text-xs font-mono-tabular font-semibold transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[#2563EB] text-white shadow-xs'
                      : 'bg-slate-100/90 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                  }`}
                >
                  {mins === 0 ? 'Exact' : `${mins}m`}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
