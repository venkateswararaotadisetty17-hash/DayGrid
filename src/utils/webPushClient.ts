import { LeadMinutesOption, ScheduleRow } from '../types/schedule';
import { isNativeCapacitorApp } from './capacitorNativeAlarm';
import {
  formatTime12h,
  getTaskTriggerTimestamp,
  getTodayKey,
  shiftDateKey,
} from './storage';

const PUSH_META_KEY = 'daysheet:webpush_meta';

export interface WebPushMeta {
  deviceId: string;
  endpoint: string;
  vapidPublicKey: string;
  updatedAt: number;
}

export interface InAppBrowserInfo {
  isInAppBrowser: boolean;
  browserName: string | null;
  guidance: string | null;
}

export type PushSyncStatus =
  | 'subscribed'
  | 'default'
  | 'denied'
  | 'unsupported'
  | 'in-app-browser'
  | 'error';

export interface PushSyncResult {
  status: PushSyncStatus;
  deviceId?: string;
  vapidPublicKey?: string;
  error?: string;
}

export interface BackendAlarmPayload {
  alarmId: string;
  alertKey: string;
  triggerAtMs: number;
  dateKey: string;
  rowId: string;
  stage: 'pre_alarm' | 'exact_start';
  leadMinutes: number;
  startTime: string;
  reason: string;
  title: string;
  body: string;
  url: string;
}

/**
 * Resolves the live backend API base URL.
 * Uses VITE_API_URL when frontend is deployed separately (e.g. GitHub Pages -> Render),
 * or same-origin relative paths when served directly by the Node/Express server.
 */
export function getApiBaseUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_API_URL === 'string'
      ? import.meta.env.VITE_API_URL.trim()
      : '';

  if (envUrl) {
    return envUrl.replace(/\/+$/, '');
  }
  return '';
}

export function apiUrl(path: string): string {
  const base = getApiBaseUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export function isGitHubPagesWithoutApiUrl(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.hostname.endsWith('.github.io') && !getApiBaseUrl();
}

export function detectInAppBrowser(): InAppBrowserInfo {
  if (typeof window === 'undefined' || isNativeCapacitorApp()) {
    return { isInAppBrowser: false, browserName: null, guidance: null };
  }
  const ua = window.navigator.userAgent || '';
  let browserName: string | null = null;

  if (/whatsapp/i.test(ua)) {
    browserName = 'WhatsApp';
  } else if (/instagram/i.test(ua)) {
    browserName = 'Instagram';
  } else if (/fban|fbav|fb_iab|messenger/i.test(ua)) {
    browserName = 'Facebook';
  } else if (/\bgsa\/|googleapp/i.test(ua)) {
    browserName = 'Google App';
  } else if (/line\//i.test(ua)) {
    browserName = 'LINE';
  } else if (/snapchat/i.test(ua)) {
    browserName = 'Snapchat';
  } else if (/bytedancewebview|musical_ly|tiktok/i.test(ua)) {
    browserName = 'TikTok';
  } else if (/linkedinapp/i.test(ua)) {
    browserName = 'LinkedIn';
  } else if (/twitter|x-client/i.test(ua)) {
    browserName = 'X';
  } else if (/telegram/i.test(ua)) {
    browserName = 'Telegram';
  } else if (/android/i.test(ua) && /;\s*wv\)/i.test(ua)) {
    browserName = 'In-App Browser / Custom Tab';
  }

  if (!browserName) {
    return { isInAppBrowser: false, browserName: null, guidance: null };
  }

  return {
    isInAppBrowser: true,
    browserName,
    guidance: `Opened inside ${browserName}. Lock-screen alarms & push notifications are blocked in in-app browsers — tap ⋮ → Open in Chrome.`,
  };
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof Notification !== 'undefined'
  );
}

export function loadPushMeta(): WebPushMeta | null {
  try {
    const raw = localStorage.getItem(PUSH_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WebPushMeta>;
    if (typeof parsed.deviceId === 'string' && typeof parsed.endpoint === 'string') {
      return {
        deviceId: parsed.deviceId,
        endpoint: parsed.endpoint,
        vapidPublicKey: typeof parsed.vapidPublicKey === 'string' ? parsed.vapidPublicKey : '',
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function savePushMeta(meta: WebPushMeta | null): void {
  try {
    if (!meta) {
      localStorage.removeItem(PUSH_META_KEY);
    } else {
      localStorage.setItem(PUSH_META_KEY, JSON.stringify(meta));
    }
  } catch {
    // Ignore storage errors
  }
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const cleaned = base64String.trim();
  const padding = '='.repeat((4 - (cleaned.length % 4)) % 4);
  const base64 = (cleaned + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function parseJsonResponse<T>(res: Response, fallbackError: string): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (isGitHubPagesWithoutApiUrl()) {
      throw new Error(
        'Backend API URL (VITE_API_URL) is not configured for this GitHub Pages build.'
      );
    }
    throw new Error(`${fallbackError} (HTTP ${res.status})`);
  }
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `${fallbackError} (HTTP ${res.status})`);
  }
  return data;
}

export async function getVapidPublicKey(): Promise<string> {
  const envKey =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_VAPID_PUBLIC_KEY === 'string'
      ? import.meta.env.VITE_VAPID_PUBLIC_KEY.trim()
      : '';

  if (envKey) {
    return envKey;
  }

  const res = await fetch(apiUrl('/api/vapid-public-key'), { cache: 'no-store' });
  const data = await parseJsonResponse<{ publicKey?: string }>(
    res,
    'Push server is unreachable'
  );
  if (!data.publicKey) {
    throw new Error('Server did not return a VAPID public key.');
  }
  return data.publicKey.trim();
}

export async function registerRootServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  return navigator.serviceWorker.register('/sw.js', {
    scope: '/',
    updateViaCache: 'none',
  });
}

/**
 * Ensures PushSubscription is active and POSTs the exact subscription JSON object
 * to backend `/api/subscribe`.
 */
export async function syncPushSubscription(options?: {
  requestPermission?: boolean;
}): Promise<PushSyncResult> {
  const inApp = detectInAppBrowser();
  if (inApp.isInAppBrowser) {
    return {
      status: 'in-app-browser',
      error: inApp.guidance || 'Tap ⋮ → Open in Chrome to enable push notifications.',
    };
  }

  if (!isWebPushSupported()) {
    return {
      status: 'unsupported',
      error: 'Web Push notifications are not supported in this browser.',
    };
  }

  let permission = Notification.permission;
  if (permission === 'default' && options?.requestPermission) {
    permission = await Notification.requestPermission();
  }

  if (permission === 'denied') {
    return {
      status: 'denied',
      error:
        'Notifications are blocked by your browser. Click the address bar lock/settings icon → Permissions → Notifications → Allow.',
    };
  }

  if (permission !== 'granted') {
    return {
      status: 'default',
      error: 'Notification permission has not been granted yet.',
    };
  }

  try {
    await registerRootServiceWorker();
    const registration = await navigator.serviceWorker.ready;
    const vapidPublicKey = await getVapidPublicKey();
    const prevMeta = loadPushMeta();

    let subscription = await registration.pushManager.getSubscription();
    if (subscription && prevMeta?.vapidPublicKey && prevMeta.vapidPublicKey !== vapidPublicKey) {
      await subscription.unsubscribe().catch(() => undefined);
      subscription = null;
    }

    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }

    const subJson = subscription.toJSON();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (prevMeta?.deviceId) {
      headers['X-Device-Id'] = prevMeta.deviceId;
    }

    const res = await fetch(apiUrl('/api/subscribe'), {
      method: 'POST',
      headers,
      body: JSON.stringify(subJson),
    });

    const data = await parseJsonResponse<{
      ok?: boolean;
      deviceId?: string;
      subscriptionId?: string;
      vapidPublicKey?: string;
    }>(res, 'Failed to sync push subscription');

    const deviceId = data.deviceId || data.subscriptionId || prevMeta?.deviceId || '';
    savePushMeta({
      deviceId,
      endpoint: subJson.endpoint || '',
      vapidPublicKey: data.vapidPublicKey || vapidPublicKey,
      updatedAt: Date.now(),
    });

    return {
      status: 'subscribed',
      deviceId,
      vapidPublicKey: data.vapidPublicKey || vapidPublicKey,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Could not subscribe to push notifications.';
    return {
      status: 'error',
      error: message,
    };
  }
}

export async function unsubscribeFromBackgroundPush(): Promise<void> {
  const meta = loadPushMeta();
  if (meta?.endpoint || meta?.deviceId) {
    await fetch(apiUrl('/api/unsubscribe'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: meta.endpoint, deviceId: meta.deviceId }),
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
  savePushMeta(null);
}

export function buildUpcomingBackendAlarms(
  loadDay: (dateKey: string) => ScheduleRow[],
  activeDateKey: string,
  activeRows: ScheduleRow[],
  leadMinutes: LeadMinutesOption,
  alarmEnabled: boolean,
  ringAtExactStart: boolean
): BackendAlarmPayload[] {
  if (!alarmEnabled) return [];

  const now = Date.now();
  const todayKey = getTodayKey();
  const tomorrowKey = shiftDateKey(todayKey, 1);
  const dateKeys = Array.from(new Set([todayKey, tomorrowKey]));
  const alarms: BackendAlarmPayload[] = [];

  for (const dKey of dateKeys) {
    const rows = dKey === activeDateKey ? activeRows : loadDay(dKey);
    for (const row of rows) {
      if (row.done || !row.startTime) continue;

      const taskTitle = row.task.trim() || 'Scheduled Task';
      const timeLabel = formatTime12h(row.startTime);
      const reasonText = row.reason.trim();

      if (leadMinutes > 0) {
        const preMs = getTaskTriggerTimestamp(dKey, row.startTime, leadMinutes);
        if (preMs !== null && preMs > now - 60_000) {
          const alertKey = `${row.id}_${dKey}_${row.startTime}_pre_${leadMinutes}`;
          alarms.push({
            alarmId: alertKey,
            alertKey,
            triggerAtMs: preMs,
            dateKey: dKey,
            rowId: row.id,
            stage: 'pre_alarm',
            leadMinutes,
            startTime: row.startTime,
            reason: reasonText,
            title: `Pre-Alarm (${leadMinutes}m before ${timeLabel}) · ${taskTitle}`,
            body: reasonText
              ? `Why: ${reasonText}`
              : `Starts in ${leadMinutes} minutes — get ready now.`,
            url: '/?ring=1',
          });
        }
      }

      if (leadMinutes === 0 || ringAtExactStart) {
        const exactMs = getTaskTriggerTimestamp(dKey, row.startTime, 0);
        if (exactMs !== null && exactMs > now - 60_000) {
          const alertKey = `${row.id}_${dKey}_${row.startTime}_exact`;
          alarms.push({
            alarmId: alertKey,
            alertKey,
            triggerAtMs: exactMs,
            dateKey: dKey,
            rowId: row.id,
            stage: 'exact_start',
            leadMinutes: 0,
            startTime: row.startTime,
            reason: reasonText,
            title: `Starts Now (${timeLabel}) · ${taskTitle}`,
            body: reasonText || 'Your scheduled task starts right now.',
            url: '/?ring=1',
          });
        }
      }
    }
  }

  return alarms;
}

export async function syncAlarmsToBackend(
  alarms: BackendAlarmPayload[]
): Promise<{ synced: number } | null> {
  if (!isWebPushSupported()) return null;
  if (Notification.permission !== 'granted') return null;

  let meta = loadPushMeta();
  if (!meta) {
    const syncRes = await syncPushSubscription({ requestPermission: false });
    if (syncRes.status !== 'subscribed') return null;
    meta = loadPushMeta();
  }

  try {
    const res = await fetch(apiUrl('/api/alarms'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: meta?.deviceId || '',
        endpoint: meta?.endpoint || '',
        alarms,
      }),
    });
    return await parseJsonResponse<{ synced: number }>(res, 'Failed to sync alarms');
  } catch {
    return null;
  }
}

export async function sendTestPushNotification(): Promise<{ sent: number }> {
  const syncRes = await syncPushSubscription({ requestPermission: true });
  if (syncRes.status !== 'subscribed') {
    throw new Error(syncRes.error || 'Could not enable push notifications.');
  }

  const registration = await navigator.serviceWorker.ready;
  const sub = await registration.pushManager.getSubscription();
  const meta = loadPushMeta();

  const res = await fetch(apiUrl('/api/test-push'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      deviceId: meta?.deviceId || syncRes.deviceId || '',
      subscription: sub ? sub.toJSON() : undefined,
      title: 'DayGrid Lock-Screen Alarm Test',
      body: 'Tap this notification to open DayGrid and ring the alarm siren!',
      url: '/?ring=1',
      alarmId: 'test-push',
    }),
  });

  return parseJsonResponse<{ sent: number }>(res, 'Test push failed');
}
