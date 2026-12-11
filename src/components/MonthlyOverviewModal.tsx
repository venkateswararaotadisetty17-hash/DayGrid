import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Flame, X } from 'lucide-react';
import { ScheduleRow } from '../types/schedule';
import {
  computeMonthlyStats,
  formatLongMonthLabel,
  getMonthDailyBreakdown,
  getTodayKey,
  shiftMonthPrefix,
} from '../utils/storage';

interface MonthlyOverviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeDateKey: string;
  activeRows: ScheduleRow[];
  currentStreak: number;
  storageVersion: number;
  onSelectDate: (dateKey: string) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function getPercentColors(percentage: number): {
  text: string;
  bar: string;
  bg: string;
} {
  if (percentage >= 80) {
    return {
      text: 'text-emerald-700 dark:text-emerald-300',
      bar: 'bg-emerald-500',
      bg: 'bg-emerald-50/80 dark:bg-emerald-950/35 border-emerald-200/80 dark:border-emerald-900/70',
    };
  }
  if (percentage >= 40) {
    return {
      text: 'text-[#2563EB] dark:text-blue-300',
      bar: 'bg-[#2563EB] dark:bg-blue-500',
      bg: 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-200/80 dark:border-blue-900/70',
    };
  }
  return {
    text: 'text-[#EA580C] dark:text-orange-300',
    bar: 'bg-[#EA580C] dark:bg-orange-500',
    bg: 'bg-orange-50/70 dark:bg-orange-950/30 border-orange-200/80 dark:border-orange-900/70',
  };
}

export function MonthlyOverviewModal({
  isOpen,
  onClose,
  activeDateKey,
  activeRows,
  currentStreak,
  storageVersion,
  onSelectDate,
}: MonthlyOverviewModalProps) {
  const [viewMonth, setViewMonth] = useState<string>(() => activeDateKey.slice(0, 7));

  // Sync viewed month when modal opens
  useEffect(() => {
    if (isOpen) {
      setViewMonth(activeDateKey.slice(0, 7));
    }
  }, [isOpen, activeDateKey]);

  // Escape key closes modal
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const monthStats = useMemo(
    () => computeMonthlyStats(viewMonth, activeDateKey, activeRows),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [viewMonth, activeDateKey, activeRows, storageVersion]
  );

  const dailyMap = useMemo(
    () => getMonthDailyBreakdown(viewMonth, activeDateKey, activeRows),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [viewMonth, activeDateKey, activeRows, storageVersion]
  );

  const calendarCells = useMemo(() => {
    const [year, month] = viewMonth.split('-').map(Number);
    const firstWeekday = new Date(year, month - 1, 1).getDay();
    const daysInMonth = new Date(year, month, 0).getDate();

    const cells: Array<{ day: number; dateKey: string } | null> = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push(null);
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const dd = String(day).padStart(2, '0');
      cells.push({ day, dateKey: `${viewMonth}-${dd}` });
    }
    return cells;
  }, [viewMonth]);

  if (!isOpen) return null;

  const todayKey = getTodayKey();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="monthly-overview-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-2xl max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-400 shrink-0">
              <CalendarDays className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2
                id="monthly-overview-title"
                className="font-display text-base font-semibold text-slate-900 dark:text-slate-50 truncate"
              >
                Monthly Overview
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Select any day to view or edit its schedule
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close monthly overview"
            className="inline-flex items-center justify-center w-9 h-9 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          {/* Month Switcher */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D131F] px-2 py-1.5">
            <button
              type="button"
              onClick={() => setViewMonth((m) => shiftMonthPrefix(m, -1))}
              aria-label="Previous month"
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="text-center">
              <p className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
                {formatLongMonthLabel(viewMonth)}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setViewMonth((m) => shiftMonthPrefix(m, 1))}
              aria-label="Next month"
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0D131F] p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Month Rate
              </p>
              <p className="font-mono-tabular text-xl font-bold text-[#2563EB] dark:text-blue-400 mt-0.5">
                {monthStats.percentage}%
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0D131F] p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Completed
              </p>
              <p className="font-mono-tabular text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                {monthStats.completedTasks}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0D131F] p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Pending
              </p>
              <p className="font-mono-tabular text-xl font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                {monthStats.pendingTasks}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0D131F] p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Streak (80%+)
              </p>
              <p className="font-mono-tabular text-xl font-bold text-amber-600 dark:text-amber-400 mt-0.5 inline-flex items-center gap-1">
                <Flame className="w-4 h-4 shrink-0" />
                <span>{currentStreak}d</span>
              </p>
            </div>
          </div>

          {/* Calendar Grid */}
          <div>
            <div className="grid grid-cols-7 gap-1.5 mb-1.5">
              {WEEKDAYS.map((wd) => (
                <div
                  key={wd}
                  className="text-center text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 py-1"
                >
                  {wd}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {calendarCells.map((cell, idx) => {
                if (!cell) {
                  return <div key={`blank-${idx}`} className="h-16 sm:h-[72px]" />;
                }

                const summary = dailyMap[cell.dateKey];
                const isToday = cell.dateKey === todayKey;
                const isSelected = cell.dateKey === activeDateKey;
                const colors = summary ? getPercentColors(summary.percentage) : null;

                return (
                  <button
                    key={cell.dateKey}
                    type="button"
                    onClick={() => {
                      onSelectDate(cell.dateKey);
                      onClose();
                    }}
                    className={`h-16 sm:h-[72px] p-1.5 sm:p-2 rounded-xl border text-left flex flex-col justify-between transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${
                      colors
                        ? colors.bg
                        : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0F1521] hover:bg-slate-50 dark:hover:bg-slate-800/70'
                    } ${
                      isSelected
                        ? 'ring-2 ring-[#2563EB] dark:ring-blue-400'
                        : isToday
                          ? 'ring-1 ring-slate-400 dark:ring-slate-500'
                          : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`font-mono-tabular text-xs font-semibold leading-none ${
                          isToday
                            ? 'text-[#2563EB] dark:text-blue-400'
                            : 'text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {cell.day}
                      </span>
                      {summary && (
                        <span
                          className={`font-mono-tabular text-[10px] sm:text-[11px] font-bold leading-none ${colors?.text}`}
                        >
                          {summary.percentage}%
                        </span>
                      )}
                    </div>

                    {summary ? (
                      <div className="space-y-1">
                        <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${colors?.bar}`}
                            style={{ width: `${summary.percentage}%` }}
                          />
                        </div>
                        <p className="hidden sm:block font-mono-tabular text-[10px] text-slate-500 dark:text-slate-400 leading-none truncate">
                          {summary.completed}/{summary.total}
                        </p>
                      </div>
                    ) : (
                      <span className="text-[10px] text-slate-300 dark:text-slate-700 leading-none">
                        —
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                <span>80%+ (Streak)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]" />
                <span>40–79%</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#EA580C]" />
                <span>&lt;40%</span>
              </span>
            </div>
            <span className="font-mono-tabular">
              {monthStats.daysLogged} {monthStats.daysLogged === 1 ? 'day' : 'days'} logged
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
