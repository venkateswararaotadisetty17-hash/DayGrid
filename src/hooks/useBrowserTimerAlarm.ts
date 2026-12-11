import { useEffect, useRef } from 'react';
import {
  ActiveAlarmAlert,
  LeadMinutesOption,
  ScheduleRow,
  SnoozedAlarm,
} from '../types/schedule';
import { BrowserAlarmEngine } from '../lib/alarmAudio';
import { startRingtonePlayback } from '../utils/alarmAudio';
import { hasAlertBeenNotifiedInIDB, markAlertNotifiedInIDB } from '../utils/idbSync';
import {
  formatTime12h,
  getTaskTriggerTimestamp,
  getTodayKey,
  isRowEndTimeAlarmActive,
  loadDaySchedule,
  shiftDateKey,
} from '../utils/storage';

export const BROWSER_FIRED_ALARMS_KEY = 'daygrid_browser_fired_alarms';
export const FIRED_ALARMS_LEGACY_KEY = 'daygrid_fired_alarms';

function loadFiredAlarmsSet(): Set<string> {
  const combined = new Set<string>();
  for (const key of [BROWSER_FIRED_ALARMS_KEY, FIRED_ALARMS_LEGACY_KEY]) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string') combined.add(item);
        }
      }
    } catch {
      // Ignore storage restriction
    }
  }
  return combined;
}

function saveFiredAlarmsSet(set: Set<string>): void {
  const serialized = JSON.stringify(Array.from(set).slice(-250));
  for (const key of [BROWSER_FIRED_ALARMS_KEY, FIRED_ALARMS_LEGACY_KEY]) {
    try {
      localStorage.setItem(key, serialized);
    } catch {
      // Ignore storage restriction
    }
  }
}

export interface BrowserTimerNotificationPayload {
  title: string;
  body: string;
  taskTitle: string;
  timeLabel?: string;
  rowId: string;
  dateKey?: string;
  alertKey?: string;
  requestIfDefault?: boolean;
  onPermissionChange?: (perm: NotificationPermission) => void;
  onBodyClickFallback?: () => void;
}

/**
 * Fires a high-priority native browser system notification via Service Worker
 * registration.showNotification(...) (with new Notification(...) fallback),
 * including Stop Alarm & Snooze 5m interactive buttons.
 */
export async function fireBrowserAlarmNotification(
  payload: BrowserTimerNotificationPayload
): Promise<boolean> {
  if (typeof Notification === 'undefined') {
    return false;
  }

  let permission = Notification.permission;
  if (permission === 'default' && payload.requestIfDefault) {
    try {
      permission = await Notification.requestPermission();
      payload.onPermissionChange?.(permission);
    } catch {
      return false;
    }
  }
  if (permission !== 'granted') {
    return false;
  }

  const tag = `daygrid-timer-${payload.rowId || 'alarm'}`;
  const swOptions: NotificationOptions & {
    vibrate?: number[];
    renotify?: boolean;
    silent?: boolean;
    actions?: Array<{ action: string; title: string }>;
  } = {
    body: payload.body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag,
    requireInteraction: true,
    renotify: true,
    silent: false,
    vibrate: [500, 200, 500, 200, 500],
    actions: [
      { action: 'stop', title: 'Stop Alarm' },
      { action: 'snooze', title: 'Snooze 5m' },
    ],
    data: {
      source: 'browser-timer',
      url: '/',
      title: payload.taskTitle,
      timeLabel: payload.timeLabel || '',
      dateKey: payload.dateKey || getTodayKey(),
      rowId: payload.rowId,
      alertKey: payload.alertKey,
    },
  };

  try {
    if ('serviceWorker' in navigator) {
      const existingReg = await navigator.serviceWorker.getRegistration();
      const reg = existingReg?.active
        ? existingReg
        : await Promise.race([
            navigator.serviceWorker.ready,
            new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1200)),
          ]);
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(payload.title, swOptions);
        return true;
      }
    }
  } catch {
    // Fall through cleanly to window Notification constructor
  }

  try {
    const basicOptions: NotificationOptions & {
      vibrate?: number[];
      renotify?: boolean;
      silent?: boolean;
    } = {
      body: payload.body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag,
      requireInteraction: true,
      renotify: true,
      silent: false,
      vibrate: [500, 200, 500, 200, 500],
    };
    const notification = new Notification(payload.title, basicOptions);
    notification.onclick = () => {
      window.focus();
      notification.close();
      payload.onBodyClickFallback?.();
    };
    return true;
  } catch {
    return false;
  }
}

export interface UseBrowserTimerAlarmOptions {
  alarmEnabled: boolean;
  dateKey: string;
  rows: ScheduleRow[];
  leadMinutes: LeadMinutesOption;
  endTimeAlarmEnabled: boolean;
  activeRingtoneId: string;
  activeRingtoneName: string;
  alarmVolume: number;
  alarmLoop: boolean;
  snoozedAlarms: SnoozedAlarm[];
  activeAlarm: ActiveAlarmAlert | null;
  onTickNow: (nowMs: number) => void;
  onTriggerAlarm: (alert: ActiveAlarmAlert) => void;
  onClearAlarmIfMatches: (alertKey: string) => void;
  onConsumeDueSnoozes: (nowMs: number) => void;
  onNotificationBodyStop: () => void;
}

/**
 * High-precision 1-second wall-clock scheduler & simultaneous browser alarm trigger:
 * - Compares Date.now() against triggerTimestamp with a 60s window so background tab
 *   throttling never skips the trigger minute.
 * - Deduplicates triggered alarms per task + date in localStorage and IndexedDB.
 * - Simultaneously starts BrowserAlarmEngine audio + vibration, fires a native browser
 *   OS notification (with Stop Alarm & Snooze 5m actions), and updates document.title.
 */
export function useBrowserTimerAlarm({
  alarmEnabled,
  dateKey,
  rows,
  leadMinutes,
  endTimeAlarmEnabled,
  activeRingtoneId,
  activeRingtoneName,
  alarmVolume,
  alarmLoop,
  snoozedAlarms,
  activeAlarm,
  onTickNow,
  onTriggerAlarm,
  onClearAlarmIfMatches,
  onConsumeDueSnoozes,
  onNotificationBodyStop,
}: UseBrowserTimerAlarmOptions): void {
  const firedRef = useRef<Set<string>>(loadFiredAlarmsSet());
  const snoozedRef = useRef<SnoozedAlarm[]>(snoozedAlarms);
  snoozedRef.current = snoozedAlarms;
  const baseTitleRef = useRef<string>(
    typeof document !== 'undefined' && document.title
      ? document.title
      : 'DayGrid — Daily Routine & Task Alarm'
  );

  // Update browser tab title while an alarm is actively ringing, and restore immediately when stopped
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (activeAlarm) {
      const taskLabel = activeAlarm.isTest
        ? 'Alarm Test'
        : activeAlarm.task || 'Scheduled Task';
      document.title = `🔔 ALARM: ${taskLabel} — DayGrid`;
    } else {
      document.title = baseTitleRef.current;
    }
    return () => {
      document.title = baseTitleRef.current;
    };
  }, [activeAlarm]);

  useEffect(() => {
    const triggerSimultaneousBrowserAlarm = (
      payload: ActiveAlarmAlert,
      categoryLabel?: string
    ) => {
      onTriggerAlarm(payload);

      const formattedTime =
        payload.timeLabel ||
        (payload.startTime ? formatTime12h(payload.startTime) : '');

      // 1) Immediately play loud continuous audio + vibration even on background tabs
      if (
        activeRingtoneId === 'builtin:digital' ||
        activeRingtoneId === 'builtin:double-beep' ||
        activeRingtoneId === 'builtin:siren'
      ) {
        void BrowserAlarmEngine.startAlarm(
          payload.task || 'Scheduled Task',
          formattedTime,
          {
            ringtoneId: activeRingtoneId,
            volume: alarmVolume,
            loop: alarmLoop,
            maxDurationMs: 120_000,
            onEnded: () => {
              if (!alarmLoop) return;
              onClearAlarmIfMatches(payload.alertKey);
            },
          }
        );
      } else {
        try {
          if (
            typeof navigator !== 'undefined' &&
            typeof navigator.vibrate === 'function'
          ) {
            navigator.vibrate([500, 200, 500, 200, 500, 200, 500]);
          }
        } catch {
          // Ignore unsupported vibrate
        }
        void startRingtonePlayback({
          ringtoneId: activeRingtoneId,
          taskTitle: payload.task || 'Scheduled Task',
          taskTime: formattedTime,
          volume: alarmVolume,
          loop: alarmLoop,
          maxDurationMs: 120_000,
          onEnded: () => {
            if (!alarmLoop) return;
            onClearAlarmIfMatches(payload.alertKey);
          },
        });
      }

      // 2) Simultaneously fire native browser system notification with Stop & Snooze 5m controls
      const isEnd = payload.alarmType === 'end';
      const notifTitle = payload.isSnoozed
        ? `Snoozed ${isEnd ? 'End Time' : 'Alarm'}: ${payload.task || 'Scheduled Task'}`
        : isEnd
          ? `End Time Reached: ${payload.task || 'Scheduled Task'}`
          : payload.leadMinutes > 0
            ? `Starts in ${payload.leadMinutes} min: ${payload.task || 'Scheduled Task'}`
            : `Alarm: ${payload.task || 'Scheduled Task'}`;
      const notifBody = [
        formattedTime
          ? `${isEnd ? 'End Time' : 'Start Time'}: ${formattedTime}${
              categoryLabel ? ` (${categoryLabel})` : ''
            }`
          : '',
        payload.reason.trim() ? `Note: ${payload.reason.trim()}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      void fireBrowserAlarmNotification({
        title: notifTitle,
        body: notifBody || 'Time for your scheduled task!',
        taskTitle: payload.task || 'Scheduled Task',
        timeLabel: formattedTime,
        rowId: payload.rowId,
        dateKey: payload.dateKey,
        alertKey: payload.alertKey,
        onBodyClickFallback: onNotificationBodyStop,
      });
    };

    const tickAndCheck = async () => {
      const now = Date.now();
      onTickNow(now);
      if (!alarmEnabled) return;

      // 1) Check due 5-minute snoozed alarms
      const dueSnoozes = snoozedRef.current.filter((s) => now >= s.fireAtMs);
      if (dueSnoozes.length > 0) {
        onConsumeDueSnoozes(now);
        for (const snooze of dueSnoozes) {
          triggerSimultaneousBrowserAlarm({
            alertKey: snooze.alertKey,
            dateKey: snooze.dateKey,
            rowId: snooze.rowId,
            task: snooze.task,
            startTime: snooze.startTime,
            timeLabel: snooze.startTime ? formatTime12h(snooze.startTime) : '',
            reason: snooze.reason,
            leadMinutes: snooze.leadMinutes,
            ringtoneName: activeRingtoneName,
            alarmType: snooze.alarmType,
            isSnoozed: true,
          });
        }
      }

      // 2) Check active tasks across Today & Tomorrow (handles 00:00 rollover)
      const todayKey = getTodayKey();
      const tomorrowKey = shiftDateKey(todayKey, 1);
      const checkPairs: Array<{ dKey: string; list: ScheduleRow[] }> = [
        { dKey: todayKey, list: dateKey === todayKey ? rows : loadDaySchedule(todayKey) },
        {
          dKey: tomorrowKey,
          list: dateKey === tomorrowKey ? rows : loadDaySchedule(tomorrowKey),
        },
      ];

      for (const { dKey, list } of checkPairs) {
        for (const row of list) {
          if (row.done) continue;

          // 2a) Start Time Alarm (leadMinutes before startTime)
          if (row.startTime) {
            const triggerMs = getTaskTriggerTimestamp(dKey, row.startTime, leadMinutes);
            if (
              triggerMs !== null &&
              now >= triggerMs &&
              now - triggerMs < 60_000
            ) {
              const alertKey = `${dKey}:${row.id}:${row.startTime}:${leadMinutes}`;
              if (!firedRef.current.has(alertKey)) {
                const alreadyInIDB = await hasAlertBeenNotifiedInIDB(alertKey);
                if (alreadyInIDB) {
                  firedRef.current.add(alertKey);
                  saveFiredAlarmsSet(firedRef.current);
                } else {
                  firedRef.current.add(alertKey);
                  saveFiredAlarmsSet(firedRef.current);
                  void markAlertNotifiedInIDB(alertKey);

                  triggerSimultaneousBrowserAlarm(
                    {
                      alertKey,
                      dateKey: dKey,
                      rowId: row.id,
                      task: row.task || 'Scheduled Task',
                      startTime: row.startTime,
                      timeLabel: formatTime12h(row.startTime),
                      reason: row.reason,
                      leadMinutes,
                      ringtoneName: activeRingtoneName,
                      alarmType: 'start',
                    },
                    row.category
                  );
                }
              }
            }
          }

          // 2b) Optional End Time Alarm (at exact endTime)
          if (isRowEndTimeAlarmActive(row, endTimeAlarmEnabled)) {
            const endTriggerMs = getTaskTriggerTimestamp(dKey, row.endTime, 0);
            if (
              endTriggerMs !== null &&
              now >= endTriggerMs &&
              now - endTriggerMs < 60_000
            ) {
              const alertKey = `${dKey}:${row.id}:end:${row.endTime}`;
              if (!firedRef.current.has(alertKey)) {
                const alreadyInIDB = await hasAlertBeenNotifiedInIDB(alertKey);
                if (alreadyInIDB) {
                  firedRef.current.add(alertKey);
                  saveFiredAlarmsSet(firedRef.current);
                } else {
                  firedRef.current.add(alertKey);
                  saveFiredAlarmsSet(firedRef.current);
                  void markAlertNotifiedInIDB(alertKey);

                  triggerSimultaneousBrowserAlarm(
                    {
                      alertKey,
                      dateKey: dKey,
                      rowId: row.id,
                      task: row.task || 'Scheduled Task',
                      startTime: row.endTime,
                      timeLabel: formatTime12h(row.endTime),
                      reason: row.reason,
                      leadMinutes: 0,
                      ringtoneName: activeRingtoneName,
                      alarmType: 'end',
                    },
                    row.category
                  );
                }
              }
            }
          }
        }
      }
    };

    void tickAndCheck();
    const intervalId = window.setInterval(() => {
      void tickAndCheck();
    }, 1000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void tickAndCheck();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    activeRingtoneId,
    activeRingtoneName,
    alarmEnabled,
    alarmLoop,
    alarmVolume,
    dateKey,
    endTimeAlarmEnabled,
    leadMinutes,
    onClearAlarmIfMatches,
    onConsumeDueSnoozes,
    onNotificationBodyStop,
    onTickNow,
    onTriggerAlarm,
    rows,
  ]);
}
