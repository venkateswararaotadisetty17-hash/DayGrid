import { ScheduleRow } from '../types/schedule';
import { getTodayKey, isValidTimeString } from './storage';

export interface NativeAlarmTaskInput {
  id?: string;
  task: string;
  startTime: string;
  endTime?: string;
  reason?: string;
  dateKey?: string;
}

export type NativeAlarmResult = 'android' | 'ics' | 'invalid';

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

function escapeICSValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function formatLocalICSDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}` +
    `${pad(date.getMonth() + 1)}` +
    `${pad(date.getDate())}T` +
    `${pad(date.getHours())}` +
    `${pad(date.getMinutes())}` +
    `${pad(date.getSeconds())}`
  );
}

function formatUTCStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}` +
    `${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}T` +
    `${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}` +
    `${pad(date.getUTCSeconds())}Z`
  );
}

function buildICSContent(task: NativeAlarmTaskInput, hour: number, minute: number): string {
  const dateKey =
    task.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(task.dateKey)
      ? task.dateKey
      : getTodayKey();
  const [year, month, day] = dateKey.split('-').map(Number);

  const startDate = new Date(year, month - 1, day, hour, minute, 0, 0);
  let endDate: Date;

  if (task.endTime && isValidTimeString(task.endTime)) {
    const [endH, endM] = task.endTime.trim().split(':').map(Number);
    endDate = new Date(year, month - 1, day, endH, endM, 0, 0);
    if (endDate.getTime() <= startDate.getTime()) {
      endDate.setDate(endDate.getDate() + 1);
    }
  } else {
    endDate = new Date(startDate.getTime() + 30 * 60_000);
  }

  const title = task.task.trim() || 'DayGrid Task';
  const description = task.reason?.trim()
    ? `DayGrid Task — ${task.reason.trim()}`
    : 'Scheduled via DayGrid';
  const uid = `${task.id || Date.now()}-${dateKey}@daygrid.site`;
  const dtStamp = formatUTCStamp(new Date());

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DayGrid//Native Mobile Alarm//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${formatLocalICSDateTime(startDate)}`,
    `DTEND:${formatLocalICSDateTime(endDate)}`,
    `SUMMARY:${escapeICSValue(title)}`,
    `DESCRIPTION:${escapeICSValue(description)}`,
    'BEGIN:VALARM',
    'TRIGGER:PT0S',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeICSValue(title)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

function downloadICSFile(icsContent: string, task: NativeAlarmTaskInput): void {
  const slug = (task.task.trim() || 'task')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const safeTime = task.startTime.replace(':', '');
  const filename = `daygrid-${slug || 'alarm'}-${safeTime}.ics`;

  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Opens the native Android Clock app pre-filled with the task's 24-hour time & label,
 * or downloads a standard `.ics` calendar alarm file on iOS and Desktop.
 */
export function openNativeMobileAlarm(
  task: ScheduleRow | NativeAlarmTaskInput
): NativeAlarmResult {
  if (!task.startTime || !isValidTimeString(task.startTime)) {
    return 'invalid';
  }

  const [hourStr, minuteStr] = task.startTime.trim().split(':');
  const hour = Number(hourStr);
  const minute = Number(minuteStr);
  if (Number.isNaN(hour) || Number.isNaN(minute)) {
    return 'invalid';
  }

  const title = task.task.trim() || 'DayGrid Task';

  if (isAndroidDevice()) {
    const encodedTitle = encodeURIComponent(title);
    const intentUri = `intent:#Intent;action=android.intent.action.SET_ALARM;i.android.intent.extra.alarm.HOUR=${hour};i.android.intent.extra.alarm.MINUTES=${minute};S.android.intent.extra.alarm.MESSAGE=${encodedTitle};B.android.intent.extra.alarm.SKIP_UI=false;end`;
    window.location.href = intentUri;
    return 'android';
  }

  const icsContent = buildICSContent(task, hour, minute);
  downloadICSFile(icsContent, task);
  return 'ics';
}
