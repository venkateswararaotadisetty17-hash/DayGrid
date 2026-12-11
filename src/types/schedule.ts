export type CategoryOption = 'Study' | 'Coding' | 'Gym' | 'Personal' | 'Routine';

export interface ScheduleRow {
  id: string;
  done: boolean;
  startTime: string; // "HH:MM" 24-hour format
  endTime: string;   // Optional "HH:MM" 24-hour format
  endTimeAlarm?: boolean; // Optional per-row override for End Time alarm
  task: string;
  category: CategoryOption;
  reason: string;    // Purpose of the task OR reason missed/delayed
}

export type EditableColumnKey =
  | 'startTime'
  | 'endTime'
  | 'task'
  | 'category'
  | 'reason';

export type StatusFilter = 'all' | 'pending' | 'completed';

export type LeadMinutesOption = 1 | 2 | 5 | 10;

export type BuiltinRingtoneKey =
  | 'digital'
  | 'double-beep'
  | 'siren'
  | 'chime'
  | 'zen'
  | 'pulse'
  | 'radar';

export interface BuiltinRingtoneMeta {
  id: string; // "builtin:<key>"
  key: BuiltinRingtoneKey;
  name: string;
  description: string;
}

export interface CustomRingtoneRecord {
  id: string; // "custom:<uuid>"
  name: string;
  mimeType: string;
  size: number;
  blob: Blob;
  createdAt: number;
}

export interface MonthlyStats {
  monthPrefix: string; // YYYY-MM
  monthLabel: string;  // e.g. "Dec 2026"
  daysLogged: number;
  completedTasks: number;
  totalTasks: number;
  pendingTasks: number;
  percentage: number;
}

export interface DaySummary {
  completed: number;
  total: number;
  percentage: number;
}

export interface ActiveAlarmAlert {
  alertKey: string;
  dateKey: string;
  rowId: string;
  task: string;
  startTime: string;
  timeLabel?: string;
  reason: string;
  leadMinutes: number;
  ringtoneName: string;
  alarmType?: 'start' | 'end';
  isTest?: boolean;
  isSnoozed?: boolean;
}

export interface SnoozedAlarm {
  alertKey: string;
  fireAtMs: number;
  dateKey: string;
  rowId: string;
  task: string;
  startTime: string;
  reason: string;
  leadMinutes: number;
  alarmType?: 'start' | 'end';
}

export interface NextAlarmPreview {
  dateKey: string;
  rowId: string;
  task: string;
  startTime: string;
  triggerAtMs: number;
  triggerLabel: string;
  alarmType?: 'start' | 'end';
  isSnoozed?: boolean;
}

export interface BackupPayload {
  app: 'DayGrid';
  version: 2;
  exportedAt: string;
  leadMinutes?: LeadMinutesOption;
  defaultTemplate: ScheduleRow[];
  days: Record<string, ScheduleRow[]>;
}

export interface ToastNoticeState {
  id: number;
  message: string;
  tone?: 'neutral' | 'success' | 'error';
  undoLabel?: string;
  onUndo?: () => void;
}

export const CATEGORIES: readonly CategoryOption[] = [
  'Study',
  'Coding',
  'Gym',
  'Personal',
  'Routine',
] as const;

export const LEAD_TIME_OPTIONS: readonly LeadMinutesOption[] = [1, 2, 5, 10] as const;

export const BUILTIN_RINGTONES: readonly BuiltinRingtoneMeta[] = [
  {
    id: 'builtin:digital',
    key: 'digital',
    name: 'Classic Digital Siren',
    description: 'Piercing 880Hz / 1174.66Hz square + triangle pulse every 0.7s',
  },
  {
    id: 'builtin:double-beep',
    key: 'double-beep',
    name: 'Urgent Double-Beep',
    description: 'Rapid high-pitch 1046.5Hz double-beep cadence every 0.6s',
  },
  {
    id: 'builtin:siren',
    key: 'siren',
    name: 'Emergency Pulse',
    description: 'Rising 750Hz to 1350Hz wake-up sweep every 0.8s',
  },
  {
    id: 'builtin:chime',
    key: 'chime',
    name: 'Gentle Morning Chime',
    description: 'Warm ascending harmonic wake-up chime',
  },
  {
    id: 'builtin:zen',
    key: 'zen',
    name: 'Soft Zen Bell',
    description: 'Deep resonant singing-bowl tone',
  },
] as const;

export const CATEGORY_ACCENTS: Record<
  CategoryOption,
  { text: string; bg: string; border: string }
> = {
  Study: {
    text: 'text-indigo-700 dark:text-indigo-300',
    bg: 'bg-indigo-50/80 dark:bg-indigo-950/40',
    border: 'border-indigo-200/80 dark:border-indigo-800/70',
  },
  Coding: {
    text: 'text-blue-700 dark:text-blue-300',
    bg: 'bg-blue-50/80 dark:bg-blue-950/40',
    border: 'border-blue-200/80 dark:border-blue-800/70',
  },
  Gym: {
    text: 'text-emerald-700 dark:text-emerald-300',
    bg: 'bg-emerald-50/80 dark:bg-emerald-950/40',
    border: 'border-emerald-200/80 dark:border-emerald-800/70',
  },
  Personal: {
    text: 'text-amber-700 dark:text-amber-300',
    bg: 'bg-amber-50/80 dark:bg-amber-950/40',
    border: 'border-amber-200/80 dark:border-amber-800/70',
  },
  Routine: {
    text: 'text-slate-700 dark:text-slate-300',
    bg: 'bg-slate-100/90 dark:bg-slate-800/70',
    border: 'border-slate-200/90 dark:border-slate-700/80',
  },
};
