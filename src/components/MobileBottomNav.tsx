import { BellOff, BellRing, CalendarDays, CalendarCheck2, Plus } from 'lucide-react';
import { LeadMinutesOption } from '../types/schedule';

interface MobileBottomNavProps {
  isToday: boolean;
  alarmEnabled: boolean;
  leadMinutes: LeadMinutesOption;
  onGoToday: () => void;
  onAddTask: () => void;
  onOpenAlarmSettings: () => void;
  onOpenCalendar: () => void;
}

export function MobileBottomNav({
  isToday,
  alarmEnabled,
  leadMinutes,
  onGoToday,
  onAddTask,
  onOpenAlarmSettings,
  onOpenCalendar,
}: MobileBottomNavProps) {
  return (
    <nav
      aria-label="Mobile quick actions"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#0D131F]/95 backdrop-blur-md border-t border-slate-200/90 dark:border-slate-800 pb-safe shadow-[0_-4px_16px_rgba(15,23,42,0.06)] dark:shadow-[0_-4px_16px_rgba(0,0,0,0.35)]"
    >
      <div className="grid grid-cols-4 items-center h-[60px] px-2 max-w-md mx-auto">
        {/* 1. Today */}
        <button
          type="button"
          onClick={onGoToday}
          className={`flex flex-col items-center justify-center min-h-[44px] rounded-xl transition-colors cursor-pointer ${
            isToday
              ? 'text-[#2563EB] dark:text-blue-400'
              : 'text-slate-500 dark:text-slate-400 active:bg-slate-100 dark:active:bg-slate-800/70'
          }`}
        >
          <CalendarCheck2 className="w-5 h-5" />
          <span className="text-[10px] font-semibold tracking-tight mt-0.5">Today</span>
        </button>

        {/* 2. Primary Thumb-Zone + Add Task CTA */}
        <button
          type="button"
          onClick={onAddTask}
          aria-label="Add new task"
          className="flex flex-col items-center justify-center min-h-[44px] cursor-pointer"
        >
          <span className="inline-flex items-center justify-center gap-1 h-10 px-3.5 rounded-xl bg-[#2563EB] active:scale-[0.97] text-white shadow-sm shadow-blue-600/20 transition-transform">
            <Plus className="w-4 h-4 stroke-[2.6]" />
            <span className="text-xs font-semibold">Add</span>
          </span>
        </button>

        {/* 3. Alarms (Green when active + Timer label) */}
        <button
          type="button"
          onClick={onOpenAlarmSettings}
          aria-label="Open alarm and ringtone settings"
          className={`flex flex-col items-center justify-center min-h-[44px] rounded-xl transition-colors cursor-pointer ${
            alarmEnabled
              ? 'text-[#0B5D38] dark:text-emerald-400'
              : 'text-slate-500 dark:text-slate-400 active:bg-slate-100 dark:active:bg-slate-800/70'
          }`}
        >
          {alarmEnabled ? (
            <BellRing className="w-5 h-5" />
          ) : (
            <BellOff className="w-5 h-5" />
          )}
          <span className="text-[10px] font-mono-tabular font-semibold tracking-tight mt-0.5">
            {alarmEnabled ? (leadMinutes === 0 ? 'Exact On' : `${leadMinutes}m On`) : 'Alarms'}
          </span>
        </button>

        {/* 4. Monthly Calendar Overview */}
        <button
          type="button"
          onClick={onOpenCalendar}
          aria-label="Open monthly calendar overview"
          className="flex flex-col items-center justify-center min-h-[44px] rounded-xl text-slate-500 dark:text-slate-400 active:bg-slate-100 dark:active:bg-slate-800/70 transition-colors cursor-pointer"
        >
          <CalendarDays className="w-5 h-5" />
          <span className="text-[10px] font-semibold tracking-tight mt-0.5">Month</span>
        </button>
      </div>
    </nav>
  );
}
