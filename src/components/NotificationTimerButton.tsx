import { BellOff } from 'lucide-react';
import { LeadMinutesOption } from '../types/schedule';

interface NotificationTimerButtonProps {
  enabled: boolean;
  leadMinutes: LeadMinutesOption;
  onClick: () => void;
  showTimerWhenOff?: boolean;
  ariaLabel: string;
  title?: string;
}

/**
 * Filled ringing bell icon with side sound arcs matching the DayGrid notification badge.
 */
function SolidRingingBellIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      aria-hidden="true"
    >
      {/* Left ringing arc */}
      <path
        d="M5.4 5.8C4.1 7.1 3.3 8.8 3.2 10.7"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      {/* Right ringing arc */}
      <path
        d="M18.6 5.8C19.9 7.1 20.7 8.8 20.8 10.7"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      {/* Solid bell body */}
      <path
        d="M12 3.5C12.75 3.5 13.35 4.05 13.45 4.78C16.05 5.42 17.75 7.72 17.75 10.55V14.2L19.15 16.05C19.55 16.58 19.18 17.35 18.52 17.35H5.48C4.82 17.35 4.45 16.58 4.85 16.05L6.25 14.2V10.55C6.25 7.72 7.95 5.42 10.55 4.78C10.65 4.05 11.25 3.5 12 3.5Z"
        fill="currentColor"
      />
      {/* Bell clapper */}
      <path
        d="M10.1 18.75C10.35 19.72 11.12 20.4 12 20.4C12.88 20.4 13.65 19.72 13.9 18.75H10.1Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function NotificationTimerButton({
  enabled,
  leadMinutes,
  onClick,
  showTimerWhenOff = false,
  ariaLabel,
  title,
}: NotificationTimerButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={enabled}
      aria-label={ariaLabel}
      title={title}
      className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 h-8 sm:h-9 rounded-xl font-mono-tabular text-xs sm:text-[13px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 ${
        enabled
          ? 'px-2 sm:px-3 bg-[#D1FAE5] hover:bg-[#A7F3D0] dark:bg-emerald-950/85 dark:hover:bg-emerald-900/85 text-[#065F46] dark:text-emerald-300'
          : showTimerWhenOff
            ? 'px-2 sm:px-3 bg-slate-200/80 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'
            : 'w-8 sm:w-9 bg-slate-200/70 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'
      }`}
    >
      {enabled ? (
        <>
          <SolidRingingBellIcon className="w-4 h-4 sm:w-[18px] sm:h-[18px] shrink-0" />
          <span>{leadMinutes === 0 ? 'On' : `${leadMinutes}m`}</span>
        </>
      ) : (
        <>
          <BellOff className="w-4 h-4 shrink-0" />
          {showTimerWhenOff && <span>{leadMinutes === 0 ? 'On' : `${leadMinutes}m`}</span>}
        </>
      )}
    </button>
  );
}
