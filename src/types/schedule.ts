export type CategoryOption = 'Study' | 'Coding' | 'Gym' | 'Personal' | 'Routine';

export interface ScheduleRow {
  id: string;
  done: boolean;
  startTime: string; // "HH:MM" 24-hour format
  endTime: string;   // Optional "HH:MM" 24-hour format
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

export type LeadMinutesOption = 0 | 1 | 2 | 5 | 10 | 15 | 30;

export type AlarmStage = 'pre_alarm' | 'exact_start';

export type AlertSoundMode = 'LOUD_ALARM' | 'GENTLE_CHIME';

export type DefaultRingtoneId =
  | 'CRYSTAL_BELL'
  | 'LOUD_ALARM'
  | 'CLASSIC_BELL'
  | 'URGENT_SIREN'
  | 'RADAR_PING'
  | 'MORNING_MELODY'
  | 'RETRO_ARCADE'
  | 'GENTLE_CHIME'
  | 'SOFT_ZEN';

export interface DefaultRingtoneOption {
  id: DefaultRingtoneId;
  name: string;
  description: string;
  style: 'loud' | 'melodic' | 'gentle';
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
  id: string;
  dateKey: string;
  startTime: string;
  title: string;
  reason: string;
  leadMinutes: number;
  stage?: AlarmStage;
  soundMode: AlertSoundMode;
  ringtoneId?: string;
  isTest?: boolean;
  fromPush?: boolean;
}

export interface NextAlarmPreview {
  dateKey: string;
  rowId: string;
  task: string;
  startTime: string;
  triggerAtMs: number;
  exactStartMs: number;
  triggerLabel: string;
  stage: AlarmStage;
  leadMinutesForStage: number;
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

export const LEAD_TIME_OPTIONS: readonly LeadMinutesOption[] = [0, 1, 2, 5, 10, 15, 30] as const;

export const DEFAULT_RINGTONES: readonly DefaultRingtoneOption[] = [
  {
    id: 'CRYSTAL_BELL',
    name: 'Crystal Bell Chime',
    description: 'Warm C5–E5–G5–B5 harmonic crystal bell with soft resonance',
    style: 'melodic',
  },
  {
    id: 'LOUD_ALARM',
    name: 'Crystal Bell (Deep)',
    description: 'Warm harmonic chime with gentle volume ramp-in',
    style: 'melodic',
  },
  {
    id: 'CLASSIC_BELL',
    name: 'Classic Alarm Bell',
    description: 'Bright metallic twin-bell clapper ring',
    style: 'loud',
  },
  {
    id: 'URGENT_SIREN',
    name: 'Urgent Pulse Siren',
    description: 'Rising 740Hz to 1480Hz wake-up sweep',
    style: 'loud',
  },
  {
    id: 'RADAR_PING',
    name: 'Radar Ping',
    description: 'Crisp four-note sonar wake-up cadence',
    style: 'loud',
  },
  {
    id: 'MORNING_MELODY',
    name: 'Morning Melody',
    description: 'Bright ascending harmonic arpeggio',
    style: 'melodic',
  },
  {
    id: 'RETRO_ARCADE',
    name: 'Retro Chiptune',
    description: 'Upbeat 8-bit square-wave wake-up jingle',
    style: 'melodic',
  },
  {
    id: 'GENTLE_CHIME',
    name: 'Gentle Chime',
    description: 'Soft two-note C6 to E6 offline chime',
    style: 'gentle',
  },
  {
    id: 'SOFT_ZEN',
    name: 'Soft Zen Bell',
    description: 'Warm resonant 528Hz singing-bowl tone',
    style: 'gentle',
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
