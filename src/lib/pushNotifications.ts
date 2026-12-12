import { LeadMinutesOption, ScheduleRow, SnoozedAlarm } from '../types/schedule';
import {
  formatTime12h,
  getTaskTriggerTimestamp,
  getTodayKey,
  isRowEndTimeAlarmActive,
  shiftDateKey,
} from '../utils/storage';

const PUSH_SESSION_KEY = 'daysheet:webpush_session';
const PUSH_OPT_OUT_KEY = 'daysheet:webpush_opt_out';

export interface WebPushSession {
  deviceId: string;
  authToken: string;
  endpoint: string;
  vapidPublicKey: string;
  enabled: boolean;
}

export interface SyncPushAlarmPayload {
  alertKey: string;
  triggerAtMs: number;
  triggerAtUtcMs: number;
  dateKey: string;
  rowId: string;
  alarmType: 'start' | 'end';
  task: string;
  timeLabel: string;
  title: string;
  body: string;
}

export interface SyncTasksPayload {
  tasks: ScheduleRow[];
  reminderMode: string;
  leadTimeMinutes?: LeadMinutesOption;
  date: string;
  alarmEnabled: boolean;
  endTimeAlarmEnabled: boolean;
  alarms?: SyncPushAlarmPayload[];
}

export interface BackgroundPushStatus {
  connected: boolean;
  checking: boolean;
  reason: string;
  vapidConfigured?: boolean;
  subscriptionsCount?: number;
  scheduledTasksCount?: number;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof Notification !== 'undefined'
  );
}

/**
 * Safely detects if DayGrid is running inside a cross-origin preview iframe
 * (such as AI Studio preview) where browsers block Notification.requestPermission().
 */
export function isRunningInPreviewIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function hasUserOptedOutOfPush(): boolean {
  try {
    return localStorage.getItem(PUSH_OPT_OUT_KEY) === 'true';
  } catch {
    return false;
  }
}

function setUserOptOutOfPush(optedOut: boolean): void {
  try {
    if (optedOut) {
      localStorage.setItem(PUSH_OPT_OUT_KEY, 'true');
    } else {
      localStorage.removeItem(PUSH_OPT_OUT_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadWebPushSession(): WebPushSession | null {
  try {
    const raw = localStorage.getItem(PUSH_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WebPushSession>;
    if (
      typeof parsed.deviceId === 'string' &&
      typeof parsed.authToken === 'string' &&
      typeof parsed.vapidPublicKey === 'string' &&
      parsed.enabled === true
    ) {
      return {
        deviceId: parsed.deviceId,
        authToken: parsed.authToken,
        endpoint: typeof parsed.endpoint === 'string' ? parsed.endpoint : '',
        vapidPublicKey: parsed.vapidPublicKey,
        enabled: true,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function saveWebPushSession(session: WebPushSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(PUSH_SESSION_KEY);
    } else {
      localStorage.setItem(PUSH_SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignore storage quota issues
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function getClientTimezone(): { timezone: string; timezoneOffsetMinutes: number } {
  let timezone = 'UTC';
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    timezone = 'UTC';
  }
  return {
    timezone,
    timezoneOffsetMinutes: new Date().getTimezoneOffset(),
  };
}

async function fetchServerVapidKey(): Promise<string> {
  const endpoints = ['/api/vapid-public-key', '/api/push/vapid-public-key'];
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, { cache: 'no-store' });
      if (!res.ok) continue;
      const data = (await res.json()) as { publicKey?: string };
      if (data.publicKey && data.publicKey.trim().length > 20) {
        return data.publicKey.trim();
      }
    } catch {
      // Try next fallback
    }
  }

  const envKey = (
    import.meta.env as Record<string, string | undefined>
  ).VITE_VAPID_PUBLIC_KEY?.trim();
  if (envKey && envKey.length > 20) {
    return envKey;
  }

  throw new Error('Could not load VAPID public key from server.');
}

async function registerSubscriptionWithServer(
  subscription: PushSubscription,
  existingToken?: string
): Promise<WebPushSession> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (existingToken) {
    headers.Authorization = `Bearer ${existingToken}`;
  }

  const { timezone, timezoneOffsetMinutes } = getClientTimezone();

  const res = await fetch('/api/subscribe', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      subscription: subscription.toJSON(),
      timezone,
      timezoneOffsetMinutes,
    }),
  });

  if (res.status !== 200 && res.status !== 201) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Could not register device for background push.');
  }

  const data = (await res.json()) as {
    deviceId: string;
    authToken?: string;
    vapidPublicKey: string;
  };

  const session: WebPushSession = {
    deviceId: data.deviceId,
    authToken: data.authToken || existingToken || '',
    endpoint: subscription.endpoint,
    vapidPublicKey: data.vapidPublicKey,
    enabled: true,
  };
  setUserOptOutOfPush(false);
  saveWebPushSession(session);
  return session;
}

let inFlightSubscribePromise: Promise<WebPushSession> | null = null;

/**
 * Ensures the browser has an active PushManager subscription synced with the DayGrid backend.
 * Deduplicates concurrent calls so parallel subscribe requests can never race and overwrite tokens.
 */
export async function ensurePushSubscription(
  requestPermissionIfDefault = true,
  forceReset = false
): Promise<WebPushSession> {
  if (inFlightSubscribePromise && !forceReset) {
    return inFlightSubscribePromise;
  }

  const run = async (): Promise<WebPushSession> => {
    if (!isWebPushSupported()) {
      throw new Error('Web Push is not supported in this browser.');
    }

    let permission = Notification.permission;
    if (permission === 'default' && requestPermissionIfDefault) {
      permission = await Notification.requestPermission();
    }
    if (permission !== 'granted') {
      throw new Error('Please allow browser notifications to enable background push.');
    }

    setUserOptOutOfPush(false);
    const vapidPublicKey = await fetchServerVapidKey();
    let existingReg = await navigator.serviceWorker.getRegistration('/');
    if (!existingReg) {
      existingReg = await navigator.serviceWorker.register('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      });
    } else {
      await existingReg.update().catch(() => undefined);
    }

    const registration = await navigator.serviceWorker.ready;
    const existingSession = loadWebPushSession();

    let subscription = await registration.pushManager.getSubscription();
    if (
      subscription &&
      (forceReset ||
        (existingSession && existingSession.vapidPublicKey !== vapidPublicKey))
    ) {
      await subscription.unsubscribe().catch(() => undefined);
      subscription = null;
      if (forceReset) {
        saveWebPushSession(null);
      }
    }

    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }

    return registerSubscriptionWithServer(
      subscription,
      forceReset ? undefined : existingSession?.authToken
    );
  };

  inFlightSubscribePromise = run().finally(() => {
    inFlightSubscribePromise = null;
  });
  return inFlightSubscribePromise;
}

export async function subscribeToBackgroundPush(): Promise<WebPushSession> {
  setUserOptOutOfPush(false);
  return ensurePushSubscription(true, false);
}

/**
 * Unsubscribes any stale PushManager subscription, verifies the latest Service Worker,
 * creates a brand-new subscription using the VAPID public key, and posts it to /api/subscribe.
 */
export async function resetAndResubscribePush(): Promise<WebPushSession> {
  setUserOptOutOfPush(false);
  return ensurePushSubscription(true, true);
}

/**
 * Clears all stale Service Worker HTTP caches (without touching localStorage or IndexedDB schedules),
 * triggers a Service Worker update check, and reloads the latest PWA shell.
 */
export async function resetCachesAndReloadApp(): Promise<void> {
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((key) => window.caches.delete(key)));
    }
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        registrations.map((reg) => reg.update().catch(() => undefined))
      );
    }
  } finally {
    window.location.reload();
  }
}

export async function unsubscribeFromBackgroundPush(): Promise<void> {
  const session = loadWebPushSession();
  setUserOptOutOfPush(true);

  if (session) {
    await fetch('/api/push/unsubscribe', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.authToken}`,
      },
      body: JSON.stringify({
        deviceId: session.deviceId,
        endpoint: session.endpoint,
      }),
    }).catch(() => undefined);
  }

  if (isWebPushSupported()) {
    try {
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      if (existing) {
        await existing.unsubscribe();
      }
    } catch {
      // Non-fatal
    }
  }

  saveWebPushSession(null);
}

export function buildUpcomingPushAlarms(
  loadDay: (dateKey: string) => ScheduleRow[],
  leadMinutes: LeadMinutesOption,
  alarmEnabled: boolean,
  endTimeAlarmEnabled: boolean,
  snoozedAlarms: SnoozedAlarm[] = []
): SyncPushAlarmPayload[] {
  if (!alarmEnabled) return [];

  const now = Date.now();
  const todayKey = getTodayKey();
  const tomorrowKey = shiftDateKey(todayKey, 1);
  const dayAfterKey = shiftDateKey(todayKey, 2);
  const alarms: SyncPushAlarmPayload[] = [];

  for (const snooze of snoozedAlarms) {
    if (snooze.fireAtMs > now - 30_000) {
      const fireDate = new Date(snooze.fireAtMs);
      const hh = String(fireDate.getHours()).padStart(2, '0');
      const mm = String(fireDate.getMinutes()).padStart(2, '0');
      const timeLabel = formatTime12h(`${hh}:${mm}`);
      alarms.push({
        alertKey: snooze.alertKey,
        triggerAtMs: snooze.fireAtMs,
        triggerAtUtcMs: snooze.fireAtMs,
        dateKey: snooze.dateKey || todayKey,
        rowId: snooze.rowId || 'snoozed',
        alarmType: snooze.alarmType || 'start',
        task: snooze.task || 'Scheduled Task',
        timeLabel,
        title: `⏰ DayGrid Alarm: ${snooze.task || 'Scheduled Task'}`,
        body: `Scheduled for ${timeLabel} — Tap to Stop Alarm`,
      });
    }
  }

  for (const dateKey of [todayKey, tomorrowKey, dayAfterKey]) {
    const rows = loadDay(dateKey);
    for (const row of rows) {
      if (row.done) continue;

      if (row.startTime) {
        const triggerAtMs = getTaskTriggerTimestamp(dateKey, row.startTime, leadMinutes);
        if (triggerAtMs !== null && triggerAtMs > now - 60_000) {
          const timeLabel = formatTime12h(row.startTime);
          alarms.push({
            alertKey: `${dateKey}:${row.id}:${row.startTime}:${leadMinutes}`,
            triggerAtMs,
            triggerAtUtcMs: triggerAtMs,
            dateKey,
            rowId: row.id,
            alarmType: 'start',
            task: row.task || 'Scheduled Task',
            timeLabel,
            title: `⏰ DayGrid Alarm: ${row.task || 'Scheduled Task'}`,
            body: `Scheduled for ${timeLabel} — Tap to Stop Alarm`,
          });
        }
      }

      if (isRowEndTimeAlarmActive(row, endTimeAlarmEnabled)) {
        const endTriggerAtMs = getTaskTriggerTimestamp(dateKey, row.endTime, 0);
        if (endTriggerAtMs !== null && endTriggerAtMs > now - 60_000) {
          const timeLabel = formatTime12h(row.endTime);
          alarms.push({
            alertKey: `${dateKey}:${row.id}:end:${row.endTime}`,
            triggerAtMs: endTriggerAtMs,
            triggerAtUtcMs: endTriggerAtMs,
            dateKey,
            rowId: row.id,
            alarmType: 'end',
            task: row.task || 'Scheduled Task',
            timeLabel,
            title: `⏰ DayGrid Alarm: ${row.task || 'Scheduled Task'}`,
            body: `Scheduled for ${timeLabel} — Tap to Stop Alarm`,
          });
        }
      }
    }
  }

  return alarms;
}

export async function syncTasksToPushServer(
  payload: SyncTasksPayload,
  options?: { keepalive?: boolean }
): Promise<{ synced: number } | null> {
  if (!isWebPushSupported()) return null;
  let session = loadWebPushSession();
  if (!session) {
    if (Notification.permission === 'granted' && !hasUserOptedOutOfPush()) {
      try {
        session = await ensurePushSubscription(false);
      } catch {
        return null;
      }
    } else {
      return null;
    }
  }

  const { timezone, timezoneOffsetMinutes } = getClientTimezone();
  const parsedLead =
    payload.leadTimeMinutes ??
    (Number.parseInt(payload.reminderMode, 10) || 1);
  const enrichedTasks = payload.tasks.map((task) => {
    const triggerAtUtcMs =
      !task.done && task.startTime
        ? getTaskTriggerTimestamp(payload.date, task.startTime, parsedLead) ?? undefined
        : undefined;
    return {
      ...task,
      triggerAtUtcMs,
    };
  });

  const postSync = (activeSession: WebPushSession) =>
    fetch('/api/push/sync-tasks', {
      method: 'POST',
      keepalive: Boolean(options?.keepalive),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${activeSession.authToken}`,
      },
      body: JSON.stringify({
        deviceId: activeSession.deviceId,
        endpoint: activeSession.endpoint,
        tasks: enrichedTasks,
        leadTimeMinutes: parsedLead,
        reminderMode: payload.reminderMode,
        date: payload.date,
        alarmEnabled: payload.alarmEnabled,
        endTimeAlarmEnabled: payload.endTimeAlarmEnabled,
        alarms: payload.alarms,
        timezone,
        timezoneOffsetMinutes,
      }),
    });

  let res = await postSync(session);

  if (res.status === 401 && Notification.permission === 'granted') {
    try {
      session = await ensurePushSubscription(false);
      res = await postSync(session);
    } catch {
      return null;
    }
  }

  if (!res.ok) return null;
  return (await res.json()) as { synced: number };
}

export async function syncAlarmsToPushServer(
  alarms: SyncPushAlarmPayload[]
): Promise<{ synced: number } | null> {
  return syncTasksToPushServer({
    tasks: [],
    reminderMode: '5m',
    date: getTodayKey(),
    alarmEnabled: alarms.length > 0,
    endTimeAlarmEnabled: false,
    alarms,
  });
}

export async function sendDelayedTestNotification(options: {
  leadMinutes: LeadMinutesOption;
  dateKey?: string;
  rowId?: string;
  delayMs?: number;
}): Promise<{ scheduled?: boolean; delivered?: boolean; delayMs?: number }> {
  let session = loadWebPushSession();
  if (!session) {
    session = await subscribeToBackgroundPush();
  }

  const delayMs = options.delayMs ?? 5000;

  const postTest = (activeSession: WebPushSession) =>
    fetch('/api/push/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${activeSession.authToken}`,
      },
      body: JSON.stringify({
        deviceId: activeSession.deviceId,
        endpoint: activeSession.endpoint,
        leadMinutes: options.leadMinutes,
        dateKey: options.dateKey,
        rowId: options.rowId,
        delayMs,
      }),
    });

  let res = await postTest(session);
  if ((res.status === 401 || res.status === 410) && Notification.permission === 'granted') {
    session = await ensurePushSubscription(false);
    res = await postTest(session);
  }

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Background push test failed.');
  }

  return (await res.json()) as { scheduled?: boolean; delivered?: boolean; delayMs?: number };
}

export async function sendBackgroundPushTest(
  leadMinutes: LeadMinutesOption,
  dateKey?: string,
  rowId?: string,
  delayMs = 5000
): Promise<void> {
  await sendDelayedTestNotification({ leadMinutes, dateKey, rowId, delayMs });
}

export async function sendCelebrationPush(
  dateKey: string,
  totalTasks: number,
  streakDays: number
): Promise<boolean> {
  if (!isWebPushSupported()) return false;
  let session = loadWebPushSession();
  if (!session) return false;

  const postCelebrate = (activeSession: WebPushSession) =>
    fetch('/api/push/celebrate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${activeSession.authToken}`,
      },
      body: JSON.stringify({
        deviceId: activeSession.deviceId,
        endpoint: activeSession.endpoint,
        dateKey,
        totalTasks,
        streakDays,
      }),
    });

  try {
    let res = await postCelebrate(session);
    if ((res.status === 401 || res.status === 410) && Notification.permission === 'granted') {
      session = await ensurePushSubscription(false);
      res = await postCelebrate(session);
    }
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Verifies end-to-end closed-app Web Push readiness:
 * browser support, notification permission, server VAPID health, and active PushManager subscription.
 */
export async function checkBackgroundPushStatus(): Promise<BackgroundPushStatus> {
  if (!isWebPushSupported()) {
    return {
      connected: false,
      checking: false,
      reason: 'Browser does not support Service Worker Web Push (install PWA on Android/Chrome or iOS 16.4+).',
    };
  }

  if (Notification.permission === 'denied') {
    return {
      connected: false,
      checking: false,
      reason: 'Notifications are blocked in browser site settings — allow notifications for this site.',
    };
  }

  if (Notification.permission !== 'granted') {
    return {
      connected: false,
      checking: false,
      reason: 'Notification permission not granted yet.',
    };
  }

  let healthData: {
    vapidConfigured?: boolean;
    subscriptionsCount?: number;
    scheduledTasksCount?: number;
  } | null = null;

  try {
    const res = await fetch('/api/health', { cache: 'no-store' });
    if (!res.ok) {
      return {
        connected: false,
        checking: false,
        reason: 'Push server health check failed.',
      };
    }
    healthData = (await res.json()) as {
      vapidConfigured?: boolean;
      subscriptionsCount?: number;
      scheduledTasksCount?: number;
    };
  } catch {
    return {
      connected: false,
      checking: false,
      reason: 'Offline — cannot reach DayGrid push server.',
    };
  }

  if (!healthData?.vapidConfigured) {
    return {
      connected: false,
      checking: false,
      reason: 'Server VAPID keys are not configured.',
      vapidConfigured: false,
    };
  }

  try {
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2000)),
    ]);
    const subscription = registration
      ? await registration.pushManager.getSubscription()
      : null;
    let session = loadWebPushSession();

    // Auto-heal if the backend restarted (e.g. Render spin-down) and cleared stored subscriptions
    if (
      subscription &&
      !hasUserOptedOutOfPush() &&
      (!session || healthData.subscriptionsCount === 0)
    ) {
      try {
        session = await registerSubscriptionWithServer(subscription, session?.authToken);
        healthData.subscriptionsCount = Math.max(1, healthData.subscriptionsCount ?? 0);
      } catch {
        session = null;
      }
    }

    if (!subscription || !session) {
      return {
        connected: false,
        checking: false,
        reason: 'Device push subscription is not active yet.',
        vapidConfigured: true,
        subscriptionsCount: healthData.subscriptionsCount,
        scheduledTasksCount: healthData.scheduledTasksCount,
      };
    }

    return {
      connected: true,
      checking: false,
      reason: 'Ready to wake your phone even when DayGrid is closed or screen is locked.',
      vapidConfigured: true,
      subscriptionsCount: healthData.subscriptionsCount,
      scheduledTasksCount: healthData.scheduledTasksCount,
    };
  } catch {
    return {
      connected: false,
      checking: false,
      reason: 'Could not verify PushManager subscription.',
      vapidConfigured: true,
    };
  }
}

/**
 * Triggers POST /api/test-push with a server-side 10-second setTimeout
 * so the user can close DayGrid & lock their phone screen to verify closed-app delivery.
 */
export async function sendClosedAppTestAlarm(
  delaySeconds = 10
): Promise<{ scheduled: boolean; delaySeconds: number; delayMs: number }> {
  let session = loadWebPushSession();
  if (!session) {
    session = await subscribeToBackgroundPush();
  }

  const postClosedTest = (activeSession: WebPushSession) =>
    fetch('/api/test-push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${activeSession.authToken}`,
      },
      body: JSON.stringify({
        deviceId: activeSession.deviceId,
        endpoint: activeSession.endpoint,
        delaySeconds,
      }),
    });

  let res = await postClosedTest(session);
  if ((res.status === 401 || res.status === 410) && Notification.permission === 'granted') {
    session = await ensurePushSubscription(false);
    res = await postClosedTest(session);
  }

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Could not schedule closed-app push test.');
  }

  return (await res.json()) as {
    scheduled: boolean;
    delaySeconds: number;
    delayMs: number;
  };
}

