import { useRef } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Flame,
  Search,
  X,
} from 'lucide-react';
import {
  CATEGORIES,
  CategoryOption,
  MonthlyStats,
  StatusFilter,
} from '../types/schedule';
import {
  formatShortHumanDate,
  getTodayKey,
  shiftDateKey,
} from '../utils/storage';

interface DateToolbarProps {
  dateKey: string;
  completedCount: number;
  totalRows: number;
  currentStreak: number;
  monthlyStats: MonthlyStats;
  showFilterBar: boolean;
  onChangeDate: (newDateKey: string) => void;
  onOpenMonthlyOverview: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  statusFilter: StatusFilter;
  onStatusFilterChange: (filter: StatusFilter) => void;
  categoryFilter: CategoryOption | 'All';
  onCategoryFilterChange: (cat: CategoryOption | 'All') => void;
}

interface CardMilestone {
  label: string;
  percentClass: string;
  barClass: string;
  tagClass: string;
}

function getCardMilestone(percent: number, totalCount: number): CardMilestone {
  if (totalCount === 0) {
    return {
      label: 'No tasks',
      percentClass: 'text-slate-600 dark:text-slate-400',
      barClass: 'bg-slate-300 dark:bg-slate-700',
      tagClass: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300',
    };
  }
  if (percent >= 80) {
    return {
      label: percent === 100 ? 'Complete' : 'Strong finish',
      percentClass: 'text-emerald-600 dark:text-emerald-400',
      barClass: 'bg-emerald-600 dark:bg-emerald-500',
      tagClass:
        'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300',
    };
  }
  if (percent >= 40) {
    return {
      label: 'Solid progress',
      percentClass: 'text-[#2563EB] dark:text-blue-400',
      barClass: 'bg-[#2563EB] dark:bg-blue-500',
      tagClass: 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300',
    };
  }
  return {
    label: percent > 0 ? 'Getting started' : 'Not started',
    percentClass: 'text-[#EA580C] dark:text-orange-400',
    barClass: 'bg-[#EA580C] dark:bg-orange-500',
    tagClass:
      'bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300',
  };
}

export function DateToolbar({
  dateKey,
  completedCount,
  totalRows,
  currentStreak,
  monthlyStats,
  showFilterBar,
  onChangeDate,
  onOpenMonthlyOverview,
  searchQuery,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  categoryFilter,
  onCategoryFilterChange,
}: DateToolbarProps) {
  const dateInputRef = useRef<HTMLInputElement>(null);
  const todayKey = getTodayKey();
  const yesterdayKey = shiftDateKey(todayKey, -1);
  const tomorrowKey = shiftDateKey(todayKey, 1);

  const shortDate = formatShortHumanDate(dateKey);
  const pendingCount = Math.max(0, totalRows - completedCount);
  const dailyPercent =
    totalRows === 0 ? 0 : Math.round((completedCount / totalRows) * 100);
  const dailyStyle = getCardMilestone(dailyPercent, totalRows);
  const monthlyStyle = getCardMilestone(
    monthlyStats.percentage,
    monthlyStats.totalTasks
  );

  const openDatePicker = () => {
    const input = dateInputRef.current;
    if (!input) return;
    if (typeof input.showPicker === 'function') {
      try {
        input.showPicker();
        return;
      } catch {
        // Fallback to focus/click
      }
    }
    input.focus();
    input.click();
  };

  return (
    <section
      aria-label="Date navigation and daily/monthly completion summary"
      className="max-w-[1160px] mx-auto px-3 sm:px-6 pt-3.5 pb-3 space-y-3"
    >
      {/* Row 1: Full-width Date Bar (< [Calendar] Thu, Dec 10  2026-12-10 >) */}
      <div className="h-11 px-1.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#111723] flex items-center justify-between gap-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <button
          type="button"
          onClick={() => onChangeDate(shiftDateKey(dateKey, -1))}
          aria-label="Previous day"
          title="Previous day (Alt+Left)"
          className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4 stroke-[2.2]" />
        </button>

        <div className="relative flex-1 flex items-center justify-center">
          <button
            type="button"
            onClick={openDatePicker}
            className="inline-flex items-center justify-center gap-2 h-9 px-3 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
          >
            <Calendar className="w-4 h-4 text-[#2563EB] dark:text-blue-400 shrink-0" />
            <span className="text-sm font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
              {shortDate}
            </span>
            <span className="font-mono-tabular text-xs sm:text-[13px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
              {dateKey}
            </span>
          </button>
          <input
            ref={dateInputRef}
            type="date"
            value={dateKey}
            onChange={(e) => {
              if (e.target.value) onChangeDate(e.target.value);
            }}
            aria-label="Select date"
            className="sr-only"
          />
        </div>

        <button
          type="button"
          onClick={() => onChangeDate(shiftDateKey(dateKey, 1))}
          aria-label="Next day"
          title="Next day (Alt+Right)"
          className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <ChevronRight className="w-4 h-4 stroke-[2.2]" />
        </button>
      </div>

      {/* Row 2: 3 Equal-Width Day Buttons (Yesterday | Today | Tomorrow) */}
      <div className="grid grid-cols-3 gap-2.5">
        {[
          { label: 'Yesterday', key: yesterdayKey },
          { label: 'Today', key: todayKey },
          { label: 'Tomorrow', key: tomorrowKey },
        ].map(({ label, key }) => {
          const active = dateKey === key;
          return (
            <button
              key={label}
              type="button"
              onClick={() => onChangeDate(key)}
              className={`h-10 rounded-xl text-xs sm:text-sm font-medium transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                active
                  ? 'bg-[#2563EB] text-white shadow-xs'
                  : 'bg-white dark:bg-[#111723] border border-slate-200/90 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Row 3: Side-by-Side DAILY & MONTHLY Analytics Cards */}
      <div className="grid grid-cols-2 gap-3">
        {/* DAILY Card */}
        <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#111723] p-3.5 sm:p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-1.5 mb-2">
            <span className="text-[11px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase">
              DAILY
            </span>
            <span
              className={`px-2 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap ${dailyStyle.tagClass}`}
            >
              {dailyStyle.label}
            </span>
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 mb-2">
            <span
              className={`font-mono-tabular text-2xl sm:text-3xl font-bold tracking-tight leading-none transition-colors duration-200 ${dailyStyle.percentClass}`}
              aria-live="polite"
            >
              {dailyPercent}%
            </span>
            <span className="font-mono-tabular text-xs sm:text-[13px] text-slate-500 dark:text-slate-400">
              {completedCount} / {totalRows} done
            </span>
          </div>

          <div
            className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden mb-2"
            role="progressbar"
            aria-valuenow={dailyPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Daily completion percentage"
          >
            <div
              className={`h-full w-full origin-left rounded-full transition-[transform,background-color] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${dailyStyle.barClass}`}
              style={{ transform: `scaleX(${dailyPercent / 100})` }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
            <span>{pendingCount} pending</span>
            <span
              title="Consecutive days with 80%+ completion"
              className={`inline-flex items-center gap-1 font-semibold ${
                currentStreak > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              <Flame className="w-3 h-3 shrink-0" />
              <span>
                {currentStreak}d streak
              </span>
            </span>
          </div>
        </div>

        {/* MONTHLY Card (Clickable -> Opens Monthly Calendar Overview Modal) */}
        <button
          type="button"
          onClick={onOpenMonthlyOverview}
          aria-label={`Open monthly calendar overview for ${monthlyStats.monthLabel}`}
          className="text-left w-full rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#111723] hover:border-blue-300 dark:hover:border-blue-800 p-3.5 sm:p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <div className="flex items-center justify-between gap-1.5 mb-2">
            <span className="text-[11px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase truncate">
              MONTHLY · {monthlyStats.monthLabel.toUpperCase()}
            </span>
            <span className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 whitespace-nowrap shrink-0">
              Overview
            </span>
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 mb-2">
            <span
              className={`font-mono-tabular text-2xl sm:text-3xl font-bold tracking-tight leading-none transition-colors duration-200 ${monthlyStyle.percentClass}`}
              aria-live="polite"
            >
              {monthlyStats.percentage}%
            </span>
            <span className="font-mono-tabular text-xs sm:text-[13px] text-slate-500 dark:text-slate-400">
              {monthlyStats.daysLogged}{' '}
              {monthlyStats.daysLogged === 1 ? 'day' : 'days'} logged
            </span>
          </div>

          <div
            className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden mb-2"
            role="progressbar"
            aria-valuenow={monthlyStats.percentage}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Monthly completion percentage for ${monthlyStats.monthLabel}`}
          >
            <div
              className={`h-full w-full origin-left rounded-full transition-[transform,background-color] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${monthlyStyle.barClass}`}
              style={{ transform: `scaleX(${monthlyStats.percentage / 100})` }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
            <span className="truncate">
              {monthlyStats.completedTasks} done · {monthlyStats.pendingTasks} pending
            </span>
          </div>
        </button>
      </div>

      {/* Collapsible Search & Filter Strip (toggled cleanly from top menu) */}
      {showFilterBar && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search tasks, reason, or time..."
              aria-label="Filter schedule rows"
              className="w-full h-9 pl-8 pr-8 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-200/70 dark:bg-slate-800/80">
            {(['all', 'pending', 'completed'] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => onStatusFilterChange(option)}
                className={`h-8 px-2.5 rounded-lg text-xs font-medium capitalize transition-colors cursor-pointer ${
                  statusFilter === option
                    ? 'bg-white dark:bg-[#111723] text-slate-900 dark:text-slate-50 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {option}
              </button>
            ))}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => onCategoryFilterChange(e.target.value as CategoryOption | 'All')}
            aria-label="Filter by category"
            className="h-9 px-3 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111723] text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30 cursor-pointer"
          >
            <option value="All">All Categories</option>
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>
      )}
    </section>
  );
}
