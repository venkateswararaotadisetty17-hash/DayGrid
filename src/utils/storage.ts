import {
  AlertSoundMode,
  BackupPayload,
  CATEGORIES,
  CategoryOption,
  DEFAULT_RINGTONES,
  DaySummary,
  LeadMinutesOption,
  MonthlyStats,
  ScheduleRow,
} from '../types/schedule';

const DAY_KEY_PREFIX = 'daysheet:day:';
const TEMPLATE_KEY = 'daysheet:template';
const INIT_KEY = 'daysheet:initialized_v2';
const THEME_KEY = 'daysheet:theme';
const LEAD_MINUTES_KEY = 'daysheet:leadMinutes';
const NOTIF_ENABLED_KEY = 'daysheet:notificationsEnabled';
const SOUND_MODE_KEY = 'daysheet:soundMode';
const RINGTONE_ID_KEY = 'daysheet:ringtoneId';
const ALARM_VOLUME_KEY = 'daysheet:alarmVolume';
const RING_AT_EXACT_START_KEY = 'daysheet:ringAtExactStart';
const CONGRATULATED_DATE_KEY = 'congratulated_date';

export function createRowId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `row-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function toDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getTodayKey(): string {
  return toDateKey(new Date());
}

export function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const dt = parseDateKey(dateKey);
  dt.setDate(dt.getDate() + deltaDays);
  return toDateKey(dt);
}

export function shiftMonthPrefix(monthPrefix: string, deltaMonths: number): string {
  const [y, m] = monthPrefix.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1 + deltaMonths, 1, 12, 0, 0);
  const nextY = dt.getFullYear();
  const nextM = String(dt.getMonth() + 1).padStart(2, '0');
  return `${nextY}-${nextM}`;
}

export function formatHumanDate(dateKey: string): string {
  const dt = parseDateKey(dateKey);
  return dt.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatShortHumanDate(dateKey: string): string {
  const dt = parseDateKey(dateKey);
  return dt.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export function formatMonthLabel(dateKeyOrPrefix: string): string {
  const normalized =
    dateKeyOrPrefix.length === 7 ? `${dateKeyOrPrefix}-01` : dateKeyOrPrefix;
  const dt = parseDateKey(normalized);
  return dt.toLocaleDateString(undefined, {
    month: 'short',
    year: 'numeric',
  });
}

export function formatLongMonthLabel(dateKeyOrPrefix: string): string {
  const normalized =
    dateKeyOrPrefix.length === 7 ? `${dateKeyOrPrefix}-01` : dateKeyOrPrefix;
  const dt = parseDateKey(normalized);
  return dt.toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });
}

export function getRelativeDayLabel(dateKey: string): string | null {
  const today = getTodayKey();
  if (dateKey === today) return 'Today';
  if (dateKey === shiftDateKey(today, -1)) return 'Yesterday';
  if (dateKey === shiftDateKey(today, 1)) return 'Tomorrow';
  return null;
}

export function isValidTimeString(val: unknown): val is string {
  return typeof val === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(val.trim());
}

export function getTaskTriggerTimestamp(
  dateKey: string,
  startTime: string,
  leadMinutes: number
): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !isValidTimeString(startTime)) {
    return null;
  }
  const [year, month, day] = dateKey.split('-').map(Number);
  const [hours, minutes] = startTime.split(':').map(Number);
  const startDate = new Date(year, month - 1, day, hours, minutes, 0, 0);
  return startDate.getTime() - leadMinutes * 60_000;
}

export function formatTime12h(hhmm: string): string {
  if (!isValidTimeString(hhmm)) return hhmm || '';
  const [hStr, mStr] = hhmm.split(':');
  const h24 = parseInt(hStr, 10);
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mStr} ${suffix}`;
}

export function formatAlarmLeadPreview(startTime: string, leadMinutes: number): string {
  if (!isValidTimeString(startTime)) return '';
  const [h, m] = startTime.split(':').map(Number);
  const rawTotal = h * 60 + m - leadMinutes;
  const wrappedPrevDay = rawTotal < 0;
  const normTotal = ((rawTotal % 1440) + 1440) % 1440;
  const hh = String(Math.floor(normTotal / 60)).padStart(2, '0');
  const mm = String(normTotal % 60).padStart(2, '0');
  const label12h = formatTime12h(`${hh}:${mm}`);
  return wrappedPrevDay ? `${label12h} prev` : label12h;
}

export function formatCountdown(msRemaining: number): string {
  const totalSeconds = Math.max(0, Math.ceil(msRemaining / 1000));
  if (totalSeconds < 60) {
    return `in ${totalSeconds}s`;
  }
  const totalMinutes = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (totalMinutes < 60) {
    return secs > 0 ? `in ${totalMinutes}m ${secs}s` : `in ${totalMinutes}m`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `in ${hours}h ${mins}m` : `in ${hours}h`;
}

export function formatPreciseCountdown(msRemaining: number): string {
  const totalSeconds = Math.max(0, Math.ceil(msRemaining / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function suggestNextTimeRange(rows: ScheduleRow[]): {
  startTime: string;
  endTime: string;
} {
  const pad = (n: number) => String(n).padStart(2, '0');
  const minsToHHMM = (total: number) => {
    const norm = ((total % 1440) + 1440) % 1440;
    return `${pad(Math.floor(norm / 60))}:${pad(norm % 60)}`;
  };

  for (let i = rows.length - 1; i >= 0; i--) {
    const candidate = rows[i].endTime || rows[i].startTime;
    if (isValidTimeString(candidate)) {
      const [h, m] = candidate.split(':').map(Number);
      const startMins = rows[i].endTime ? h * 60 + m : h * 60 + m + 60;
      return {
        startTime: minsToHHMM(startMins),
        endTime: minsToHHMM(startMins + 60),
      };
    }
  }
  return { startTime: '08:00', endTime: '09:00' };
}

function parseLegacyTimeSlot(slot: string): { startTime: string; endTime: string } {
  const matches = [...slot.matchAll(/(\d{1,2}):(\d{2})\s*(AM|PM)/gi)];
  const to24 = (m: RegExpMatchArray) => {
    let h = parseInt(m[1], 10);
    const min = m[2];
    const mer = m[3].toUpperCase();
    if (mer === 'PM' && h !== 12) h += 12;
    if (mer === 'AM' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${min}`;
  };
  return {
    startTime: matches[0] ? to24(matches[0]) : '',
    endTime: matches[1] ? to24(matches[1]) : '',
  };
}

function normalizeCategory(val: unknown): CategoryOption {
  if (typeof val === 'string') {
    if ((CATEGORIES as readonly string[]).includes(val)) {
      return val as CategoryOption;
    }
    if (val === 'Deep Work') return 'Coding';
    if (val === 'Health' || val === 'Admin') return 'Routine';
  }
  return 'Personal';
}

function sanitizeRow(raw: unknown): ScheduleRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  let startTime = isValidTimeString(obj.startTime) ? obj.startTime.trim() : '';
  let endTime = isValidTimeString(obj.endTime) ? obj.endTime.trim() : '';

  if (!startTime && typeof obj.timeSlot === 'string' && obj.timeSlot.trim()) {
    const parsed = parseLegacyTimeSlot(obj.timeSlot);
    startTime = parsed.startTime;
    endTime = endTime || parsed.endTime;
  }

  const reason =
    typeof obj.reason === 'string'
      ? obj.reason
      : typeof obj.notes === 'string'
        ? obj.notes
        : '';

  return {
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id : createRowId(),
    done: Boolean(obj.done),
    startTime,
    endTime,
    task: typeof obj.task === 'string' ? obj.task : '',
    category: normalizeCategory(obj.category),
    reason,
  };
}

export function createStarterTemplate(): ScheduleRow[] {
  return [
    {
      id: createRowId(),
      done: false,
      startTime: '06:00',
      endTime: '06:45',
      task: 'Morning hydration, walk & planning',
      category: 'Routine',
      reason: 'Start the day focused before opening messages',
    },
    {
      id: createRowId(),
      done: false,
      startTime: '07:00',
      endTime: '09:00',
      task: 'Deep coding block — primary project',
      category: 'Coding',
      reason: 'Ship core milestone during peak morning energy',
    },
    {
      id: createRowId(),
      done: false,
      startTime: '09:30',
      endTime: '11:00',
      task: 'Algorithms & system design study',
      category: 'Study',
      reason: 'Build daily consistency on fundamentals',
    },
    {
      id: createRowId(),
      done: false,
      startTime: '12:30',
      endTime: '13:30',
      task: 'Lunch break & screen-free reset',
      category: 'Personal',
      reason: 'Prevent afternoon fatigue and keep focus sharp',
    },
    {
      id: createRowId(),
      done: false,
      startTime: '17:30',
      endTime: '18:45',
      task: 'Strength training & cardio',
      category: 'Gym',
      reason: 'Maintain energy, posture, and sleep quality',
    },
  ];
}

export function ensureInitialized(): void {
  try {
    if (localStorage.getItem(INIT_KEY) === '1') return;

    const todayKey = getTodayKey();
    const existingRaw = localStorage.getItem(`${DAY_KEY_PREFIX}${todayKey}`);
    const starter = createStarterTemplate();

    if (existingRaw) {
      const migrated = loadDaySchedule(todayKey);
      localStorage.setItem(`${DAY_KEY_PREFIX}${todayKey}`, JSON.stringify(migrated));
    }

    const existingTpl = localStorage.getItem(TEMPLATE_KEY);
    if (!existingTpl) {
      localStorage.setItem(TEMPLATE_KEY, JSON.stringify(starter));
    } else {
      const migratedTpl = loadDefaultTemplate();
      localStorage.setItem(TEMPLATE_KEY, JSON.stringify(migratedTpl));
    }

    localStorage.setItem(INIT_KEY, '1');
  } catch {
    // Ignore storage restriction errors
  }
}

export function loadDaySchedule(dateKey: string): ScheduleRow[] {
  try {
    const raw = localStorage.getItem(`${DAY_KEY_PREFIX}${dateKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeRow)
      .filter((row): row is ScheduleRow => row !== null);
  } catch {
    return [];
  }
}

export function saveDaySchedule(dateKey: string, rows: ScheduleRow[]): void {
  try {
    localStorage.setItem(`${DAY_KEY_PREFIX}${dateKey}`, JSON.stringify(rows));
  } catch {
    // Ignore quota errors
  }
}

export function loadDefaultTemplate(): ScheduleRow[] {
  try {
    const raw = localStorage.getItem(TEMPLATE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeRow)
      .filter((row): row is ScheduleRow => row !== null);
  } catch {
    return [];
  }
}

export function saveDefaultTemplate(rows: ScheduleRow[]): void {
  try {
    const normalized = rows.map((row) => ({
      ...row,
      id: createRowId(),
      done: false,
    }));
    localStorage.setItem(TEMPLATE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore
  }
}

export function cloneRowsUnchecked(
  rows: ScheduleRow[],
  options?: { clearReason?: boolean }
): ScheduleRow[] {
  const clearReason = options?.clearReason ?? false;
  return rows.map((row) => ({
    ...row,
    id: createRowId(),
    done: false,
    reason: clearReason ? '' : row.reason,
  }));
}

export function loadSavedTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
  } catch {
    // Fallback
  }
  return 'light';
}

export function saveTheme(theme: 'light' | 'dark'): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore
  }
}

export function loadLeadMinutes(): LeadMinutesOption {
  try {
    const rawStr = localStorage.getItem(LEAD_MINUTES_KEY);
    if (rawStr !== null) {
      const raw = Number(rawStr);
      if (
        raw === 0 ||
        raw === 1 ||
        raw === 2 ||
        raw === 5 ||
        raw === 10 ||
        raw === 15 ||
        raw === 30
      ) {
        return raw;
      }
    }
  } catch {
    // Default 5 minutes
  }
  return 5;
}

export function saveLeadMinutes(minutes: LeadMinutesOption): void {
  try {
    localStorage.setItem(LEAD_MINUTES_KEY, String(minutes));
  } catch {
    // Ignore
  }
}

export function loadRingAtExactStart(): boolean {
  try {
    const raw = localStorage.getItem(RING_AT_EXACT_START_KEY);
    if (raw === '0') return false;
    if (raw === '1') return true;
  } catch {
    // Ignore
  }
  return true;
}

export function saveRingAtExactStart(enabled: boolean): void {
  try {
    localStorage.setItem(RING_AT_EXACT_START_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore
  }
}

export function loadNotificationsEnabled(): boolean {
  try {
    const raw = localStorage.getItem(NOTIF_ENABLED_KEY);
    if (raw === '0') return false;
    if (raw === '1') return true;
  } catch {
    // Ignore
  }
  return true;
}

export function saveNotificationsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(NOTIF_ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore
  }
}

export function loadSoundMode(): AlertSoundMode {
  try {
    const saved = localStorage.getItem(SOUND_MODE_KEY);
    if (saved === 'LOUD_ALARM' || saved === 'GENTLE_CHIME') {
      return saved;
    }
  } catch {
    // Ignore
  }
  return 'LOUD_ALARM';
}

export function saveSoundMode(mode: AlertSoundMode): void {
  try {
    localStorage.setItem(SOUND_MODE_KEY, mode);
  } catch {
    // Ignore
  }
}

export function loadRingtoneId(): string {
  try {
    const saved = localStorage.getItem(RINGTONE_ID_KEY);
    if (saved) {
      if (saved === 'LOUD_ALARM') return 'CRYSTAL_BELL';
      if (saved.startsWith('custom:')) return saved;
      if (DEFAULT_RINGTONES.some((r) => r.id === saved)) return saved;
    }
    const legacyMode = localStorage.getItem(SOUND_MODE_KEY);
    if (legacyMode === 'GENTLE_CHIME') return 'GENTLE_CHIME';
  } catch {
    // Ignore
  }
  return 'CRYSTAL_BELL';
}

export function saveRingtoneId(ringtoneId: string): void {
  try {
    localStorage.setItem(RINGTONE_ID_KEY, ringtoneId);
    const derivedMode: AlertSoundMode =
      ringtoneId === 'GENTLE_CHIME' || ringtoneId === 'SOFT_ZEN'
        ? 'GENTLE_CHIME'
        : 'LOUD_ALARM';
    localStorage.setItem(SOUND_MODE_KEY, derivedMode);
  } catch {
    // Ignore
  }
}

export function loadAlarmVolume(): number {
  try {
    const raw = Number(localStorage.getItem(ALARM_VOLUME_KEY));
    if (!Number.isNaN(raw) && raw >= 0.2 && raw <= 1) return raw;
  } catch {
    // Ignore
  }
  return 1.0;
}

export function saveAlarmVolume(volume: number): void {
  try {
    const clamped = Math.min(1, Math.max(0.2, volume));
    localStorage.setItem(ALARM_VOLUME_KEY, String(clamped));
  } catch {
    // Ignore
  }
}

export function loadCongratulatedDate(): string {
  try {
    return localStorage.getItem(CONGRATULATED_DATE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveCongratulatedDate(dateKey: string): void {
  try {
    if (!dateKey) {
      localStorage.removeItem(CONGRATULATED_DATE_KEY);
    } else {
      localStorage.setItem(CONGRATULATED_DATE_KEY, dateKey);
    }
  } catch {
    // Ignore
  }
}

export function clearCongratulatedDate(dateKey?: string): void {
  try {
    if (!dateKey || localStorage.getItem(CONGRATULATED_DATE_KEY) === dateKey) {
      localStorage.removeItem(CONGRATULATED_DATE_KEY);
    }
  } catch {
    // Ignore
  }
}

export function getAllStoredDays(): Record<string, ScheduleRow[]> {
  const days: Record<string, ScheduleRow[]> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(DAY_KEY_PREFIX)) {
        const dateKey = key.slice(DAY_KEY_PREFIX.length);
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
          days[dateKey] = loadDaySchedule(dateKey);
        }
      }
    }
  } catch {
    // Ignore
  }
  return days;
}

/**
 * Aggregate monthly completion across all logged days in YYYY-MM.
 */
export function computeMonthlyStats(
  dateKeyOrPrefix: string,
  activeDateKey?: string,
  activeRows?: ScheduleRow[]
): MonthlyStats {
  const monthPrefix = dateKeyOrPrefix.slice(0, 7);
  const allDays = getAllStoredDays();

  if (activeDateKey && activeRows && activeDateKey.startsWith(monthPrefix)) {
    allDays[activeDateKey] = activeRows;
  }

  let daysLogged = 0;
  let completedTasks = 0;
  let totalTasks = 0;

  for (const [key, dayRows] of Object.entries(allDays)) {
    if (!key.startsWith(monthPrefix)) continue;
    if (dayRows.length === 0) continue;
    daysLogged += 1;
    totalTasks += dayRows.length;
    for (const r of dayRows) {
      if (r.done) completedTasks += 1;
    }
  }

  const pendingTasks = Math.max(0, totalTasks - completedTasks);
  const percentage =
    totalTasks === 0 ? 0 : Math.round((completedTasks / totalTasks) * 100);

  return {
    monthPrefix,
    monthLabel: formatMonthLabel(monthPrefix),
    daysLogged,
    completedTasks,
    totalTasks,
    pendingTasks,
    percentage,
  };
}

/**
 * Per-day breakdown for any YYYY-MM month (powers the Monthly Calendar Overview modal).
 */
export function getMonthDailyBreakdown(
  monthPrefix: string,
  activeDateKey?: string,
  activeRows?: ScheduleRow[]
): Record<string, DaySummary> {
  const allDays = getAllStoredDays();
  if (activeDateKey && activeRows && activeDateKey.startsWith(monthPrefix)) {
    allDays[activeDateKey] = activeRows;
  }

  const result: Record<string, DaySummary> = {};
  for (const [key, dayRows] of Object.entries(allDays)) {
    if (!key.startsWith(monthPrefix) || dayRows.length === 0) continue;
    const completed = dayRows.reduce((acc, r) => acc + (r.done ? 1 : 0), 0);
    const total = dayRows.length;
    result[key] = {
      completed,
      total,
      percentage: Math.round((completed / total) * 100),
    };
  }
  return result;
}

/**
 * Count consecutive days achieving >= 80% completion (up through Today if Today >= 80%,
 * or through Yesterday while Today is still in progress).
 */
export function computeCurrentStreak(
  activeDateKey?: string,
  activeRows?: ScheduleRow[]
): number {
  const allDays = getAllStoredDays();
  if (activeDateKey && activeRows) {
    allDays[activeDateKey] = activeRows;
  }

  const meetsTarget = (dKey: string): boolean => {
    const dayRows = allDays[dKey];
    if (!dayRows || dayRows.length === 0) return false;
    const completed = dayRows.reduce((acc, r) => acc + (r.done ? 1 : 0), 0);
    return Math.round((completed / dayRows.length) * 100) >= 80;
  };

  const today = getTodayKey();
  let cursor = meetsTarget(today) ? today : shiftDateKey(today, -1);
  let streak = 0;

  // Walk backwards up to 365 days max
  for (let i = 0; i < 365; i++) {
    if (!meetsTarget(cursor)) break;
    streak += 1;
    cursor = shiftDateKey(cursor, -1);
  }

  return streak;
}

function escapeCSVField(value: string): string {
  const needsQuotes = /[",\r\n]/.test(value);
  const escaped = value.replace(/"/g, '""');
  return needsQuotes ? `"${escaped}"` : escaped;
}

export function exportScheduleToCSV(dateKey: string, rows: ScheduleRow[]): void {
  const headers = [
    'Done',
    'Start Time',
    'End Time',
    'Task / Activity',
    'Category',
    'Reason / Notes',
  ];
  const lines = [
    headers.map(escapeCSVField).join(','),
    ...rows.map((row) =>
      [
        row.done ? 'Yes' : 'No',
        row.startTime,
        row.endTime,
        row.task,
        row.category,
        row.reason,
      ]
        .map(escapeCSVField)
        .join(',')
    ),
  ];

  const csvContent = '\uFEFF' + lines.join('\r\n');
  triggerFileDownload(csvContent, `daygrid-${dateKey}.csv`, 'text/csv;charset=utf-8;');
}

export function exportBackupToJSON(leadMinutes: LeadMinutesOption): void {
  const payload: BackupPayload = {
    app: 'DayGrid',
    version: 2,
    exportedAt: new Date().toISOString(),
    leadMinutes,
    defaultTemplate: loadDefaultTemplate(),
    days: getAllStoredDays(),
  };

  const today = getTodayKey();
  const content = JSON.stringify(payload, null, 2);
  triggerFileDownload(
    content,
    `daygrid-backup-${today}.json`,
    'application/json;charset=utf-8;'
  );
}

export function importBackupFromJSON(
  rawText: string,
  activeDateKey: string
): { importedDays: number; importedRows: number; hasTemplate: boolean } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }

  if (Array.isArray(parsed)) {
    const cleanRows = parsed
      .map(sanitizeRow)
      .filter((row): row is ScheduleRow => row !== null);
    if (cleanRows.length === 0 && parsed.length > 0) {
      throw new Error('JSON array did not contain recognizable schedule rows.');
    }
    saveDaySchedule(activeDateKey, cleanRows);
    return { importedDays: 1, importedRows: cleanRows.length, hasTemplate: false };
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Unrecognized backup format.');
  }

  const record = parsed as Record<string, unknown>;
  let importedDays = 0;
  let importedRows = 0;
  let hasTemplate = false;

  if (
    record.leadMinutes === 0 ||
    record.leadMinutes === 1 ||
    record.leadMinutes === 2 ||
    record.leadMinutes === 5 ||
    record.leadMinutes === 10 ||
    record.leadMinutes === 15 ||
    record.leadMinutes === 30
  ) {
    saveLeadMinutes(record.leadMinutes);
  }

  if (Array.isArray(record.defaultTemplate)) {
    const cleanTemplate = record.defaultTemplate
      .map(sanitizeRow)
      .filter((row): row is ScheduleRow => row !== null);
    saveDefaultTemplate(cleanTemplate);
    hasTemplate = true;
  }

  if (record.days && typeof record.days === 'object' && !Array.isArray(record.days)) {
    const daysMap = record.days as Record<string, unknown>;
    for (const [dateKey, dayVal] of Object.entries(daysMap)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Array.isArray(dayVal)) continue;
      const cleanRows = dayVal
        .map(sanitizeRow)
        .filter((row): row is ScheduleRow => row !== null);
      saveDaySchedule(dateKey, cleanRows);
      importedDays += 1;
      importedRows += cleanRows.length;
    }
  }

  if (importedDays === 0 && !hasTemplate) {
    throw new Error('No valid schedule days or templates were found in this JSON file.');
  }

  return { importedDays, importedRows, hasTemplate };
}

function triggerFileDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
