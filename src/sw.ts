/// <reference lib="webworker" />

declare const __DAYGRID_BUILD_VERSION__: string | undefined;

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null } | string>;
  __WB_MANIFEST_VERSION?: string;
  TimestampTrigger?: new (timestamp: number) => unknown;
};

interface SWScheduleRow {
  id: string;
  done: boolean;
  startTime: string;
  endTime: string;
  endTimeAlarm?: boolean;
  task: string;
  category: string;
  reason: string;
}

interface SWDayRecord {
  dateKey: string;
  rows: SWScheduleRow[];
  updatedAt: number;
}

interface SWAlarmConfig {
  key: string;
  leadMinutes: number;
  notificationsEnabled: boolean;
  endTimeAlarmEnabled?: boolean;
}

interface SWPushPayload {
  type?: string;
  alertKey?: string;
  dateKey?: string;
  rowId?: string;
  alarmType?: 'start' | 'end';
  task?: string;
  timeLabel?: string;
  title?: string;
  body?: string;
  url?: string;
}

const BUILD_VERSION =
  typeof __DAYGRID_BUILD_VERSION__ === 'string' && __DAYGRID_BUILD_VERSION__
    ? __DAYGRID_BUILD_VERSION__
    : self.__WB_MANIFEST_VERSION || new Date().toISOString().slice(0, 10);
const CACHE_NAME = `daygrid-shell-${BUILD_VERSION}`;
const IDB_NAME = 'DaySheetOfflineDB';
const IDB_VERSION = 2;
const STORE_SCHEDULES = 'schedules';
const STORE_SETTINGS = 'settings';
const STORE_NOTIFIED = 'notified';
const STORE_RINGTONES = 'ringtones';
const DEFAULT_MISSED_GRACE_MS = 2 * 60 * 60 * 1000; // 2 hours
const NAV_NETWORK_TIMEOUT_MS = 3000;

// Extract precache URLs injected by vite-plugin-pwa (falls back cleanly in dev)
const PRECACHE_ENTRIES = (self.__WB_MANIFEST || []).map((entry) =>
  typeof entry === 'string' ? entry : entry.url
);

const CORE_ASSETS = Array.from(
  new Set([
    '/',
    '/index.html',
    '/manifest.webmanifest',
    '/icon.svg',
    '/icon-192.png',
    '/icon-512.png',
    ...PRECACHE_ENTRIES,
  ])
);

function openIDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SCHEDULES)) {
        db.createObjectStore(STORE_SCHEDULES, { keyPath: 'dateKey' });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_NOTIFIED)) {
        db.createObjectStore(STORE_NOTIFIED, { keyPath: 'alertKey' });
      }
      if (!db.objectStoreNames.contains(STORE_RINGTONES)) {
        db.createObjectStore(STORE_RINGTONES, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function formatLocalDateKey(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getTriggerEpochMs(
  dateKey: string,
  timeHHMM: string,
  leadMinutes: number
): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(timeHHMM)) {
    return null;
  }
  const [y, m, d] = dateKey.split('-').map(Number);
  const [hh, mm] = timeHHMM.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime() - leadMinutes * 60_000;
}

function format12h(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h24 = parseInt(hStr, 10);
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mStr} ${suffix}`;
}

function buildSafeTaskUrl(dateKey?: string, rowId?: string): string {
  if (dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) && rowId && rowId.length <= 80) {
    return `/?date=${encodeURIComponent(dateKey)}&taskId=${encodeURIComponent(rowId)}`;
  }
  return '/';
}

async function readDayFromIDB(db: IDBDatabase, dateKey: string): Promise<SWScheduleRow[]> {
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_SCHEDULES, 'readonly');
    const req = tx.objectStore(STORE_SCHEDULES).get(dateKey);
    req.onsuccess = () => {
      const rec = req.result as SWDayRecord | undefined;
      resolve(Array.isArray(rec?.rows) ? rec.rows : []);
    };
    req.onerror = () => resolve([]);
  });
}

async function readConfigFromIDB(db: IDBDatabase): Promise<SWAlarmConfig> {
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_SETTINGS, 'readonly');
    const req = tx.objectStore(STORE_SETTINGS).get('alarmConfig');
    req.onsuccess = () => {
      const rec = req.result as SWAlarmConfig | undefined;
      resolve({
        key: 'alarmConfig',
        leadMinutes: typeof rec?.leadMinutes === 'number' ? rec.leadMinutes : 5,
        notificationsEnabled: rec?.notificationsEnabled ?? true,
        endTimeAlarmEnabled: rec?.endTimeAlarmEnabled ?? false,
      });
    };
    req.onerror = () =>
      resolve({
        key: 'alarmConfig',
        leadMinutes: 5,
        notificationsEnabled: true,
        endTimeAlarmEnabled: false,
      });
  });
}

async function hasNotified(db: IDBDatabase, alertKey: string): Promise<boolean> {
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NOTIFIED, 'readonly');
    const req = tx.objectStore(STORE_NOTIFIED).get(alertKey);
    req.onsuccess = () => resolve(Boolean(req.result));
    req.onerror = () => resolve(false);
  });
}

async function markNotified(db: IDBDatabase, alertKey: string): Promise<void> {
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NOTIFIED, 'readwrite');
    tx.objectStore(STORE_NOTIFIED).put({ alertKey, firedAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function markTaskDoneInIDB(dateKey: string, rowId: string): Promise<void> {
  try {
    const db = await openIDB();
    const rows = await readDayFromIDB(db, dateKey);
    const updated = rows.map((r) => (r.id === rowId ? { ...r, done: true } : r));
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_SCHEDULES, 'readwrite');
      tx.objectStore(STORE_SCHEDULES).put({
        dateKey,
        rows: updated,
        updatedAt: Date.now(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();

    const wasAlreadyComplete = rows.length > 0 && rows.every((r) => r.done);
    const isNowComplete = updated.length > 0 && updated.every((r) => r.done);

    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      client.postMessage({ type: 'TASK_MARKED_DONE', dateKey, rowId });
    }

    if (
      !wasAlreadyComplete &&
      isNowComplete &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      const taskWord = updated.length === 1 ? 'task' : 'tasks';
      const celebrationOptions: NotificationOptions & {
        vibrate?: number[];
        renotify?: boolean;
      } = {
        body: `You reached 100% daily completion! All ${updated.length} ${taskWord} finished today.`,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: `daysheet-celebration:${dateKey}`,
        renotify: true,
        vibrate: [200, 100, 200, 100, 400],
        data: {
          url: '/',
          dateKey,
        },
      };
      await self.registration.showNotification('Congratulations! 🎉', celebrationOptions);
    }
  } catch {
    // Non-fatal
  }
}

/**
 * Schedule OS-level Notification Triggers (TimestampTrigger where supported),
 * fire currently due alerts, and surface missed alerts within the grace window.
 */
async function syncBackgroundNotifications(
  overrideLead?: number,
  overrideEnabled?: boolean,
  overrideEndTimeAlarm?: boolean,
  includeMissedSummary = false
): Promise<void> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openIDB();
    const config = await readConfigFromIDB(db);
    const leadMinutes = overrideLead ?? config.leadMinutes ?? 5;
    const enabled = overrideEnabled ?? config.notificationsEnabled;
    const endTimeAlarmEnabled =
      overrideEndTimeAlarm ?? config.endTimeAlarmEnabled ?? false;

    // Cancel stale scheduled notifications first when API supports includeTriggered
    try {
      const existing = await self.registration.getNotifications({
        includeTriggered: true,
      } as GetNotificationOptions);
      for (const notif of existing) {
        if (notif.tag && notif.tag.startsWith('daysheet-alarm:')) {
          notif.close();
        }
      }
    } catch {
      // Older browser without includeTriggered support
    }

    if (!enabled) {
      db.close();
      return;
    }

    const now = Date.now();
    const todayDate = new Date();
    const tomorrowDate = new Date(
      todayDate.getFullYear(),
      todayDate.getMonth(),
      todayDate.getDate() + 1,
      12,
      0,
      0
    );

    const dateKeys = [formatLocalDateKey(todayDate), formatLocalDateKey(tomorrowDate)];
    const supportsTriggers =
      typeof self.TimestampTrigger === 'function' &&
      'showTrigger' in Notification.prototype;
    const missedLabels: string[] = [];
    let firstMissed: { dateKey: string; rowId: string } | null = null;

    for (const dateKey of dateKeys) {
      const rows = await readDayFromIDB(db, dateKey);
      for (const row of rows) {
        if (row.done) continue;

        const scheduleEntries: Array<{
          alertKey: string;
          triggerMs: number;
          windowEndMs: number;
          title: string;
          body: string;
          shortLabel: string;
        }> = [];

        // Start Time Alarm (leadMinutes before startTime)
        if (row.startTime) {
          const startTriggerMs = getTriggerEpochMs(dateKey, row.startTime, leadMinutes);
          if (startTriggerMs !== null) {
            const bodyParts = [`Starts at ${format12h(row.startTime)} (${row.category})`];
            if (row.reason && row.reason.trim()) {
              bodyParts.push(`Note: ${row.reason.trim()}`);
            }
            scheduleEntries.push({
              alertKey: `${dateKey}:${row.id}:${row.startTime}:${leadMinutes}`,
              triggerMs: startTriggerMs,
              windowEndMs: startTriggerMs + leadMinutes * 60_000 + 60_000,
              title: `Upcoming in ${leadMinutes} min: ${row.task || 'Scheduled Task'}`,
              body: bodyParts.join('\n'),
              shortLabel: `${row.task || 'Scheduled Task'} (${format12h(row.startTime)})`,
            });
          }
        }

        // Optional End Time Alarm (at exact endTime)
        const wantsEndAlarm =
          Boolean(row.endTime) &&
          (typeof row.endTimeAlarm === 'boolean'
            ? row.endTimeAlarm
            : endTimeAlarmEnabled);
        if (wantsEndAlarm && row.endTime) {
          const endTriggerMs = getTriggerEpochMs(dateKey, row.endTime, 0);
          if (endTriggerMs !== null) {
            const bodyParts = [`End Time: ${format12h(row.endTime)} (${row.category})`];
            if (row.reason && row.reason.trim()) {
              bodyParts.push(`Note: ${row.reason.trim()}`);
            }
            scheduleEntries.push({
              alertKey: `${dateKey}:${row.id}:end:${row.endTime}`,
              triggerMs: endTriggerMs,
              windowEndMs: endTriggerMs + 60_000,
              title: `End Time Reached: ${row.task || 'Scheduled Task'}`,
              body: bodyParts.join('\n'),
              shortLabel: `${row.task || 'Scheduled Task'} End (${format12h(row.endTime)})`,
            });
          }
        }

        for (const entry of scheduleEntries) {
          const deepLink = buildSafeTaskUrl(dateKey, row.id);
          const baseOptions: NotificationOptions & {
            showTrigger?: unknown;
            vibrate?: number[];
            renotify?: boolean;
            actions?: Array<{ action: string; title: string }>;
          } = {
            body: entry.body,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            tag: `daysheet-alarm:${entry.alertKey}`,
            requireInteraction: true,
            renotify: true,
            vibrate: [500, 150, 500, 150, 700],
            data: {
              url: deepLink,
              dateKey,
              rowId: row.id,
              alertKey: entry.alertKey,
            },
            actions: [
              { action: 'open', title: 'Open Task' },
              { action: 'mark-done', title: 'Mark Done' },
            ],
          };

          if (supportsTriggers && entry.triggerMs > now + 2000) {
            try {
              const TriggerCtor = self.TimestampTrigger!;
              const triggeredOptions = {
                ...baseOptions,
                showTrigger: new TriggerCtor(entry.triggerMs),
              } as NotificationOptions;
              await self.registration.showNotification(entry.title, triggeredOptions);
            } catch {
              // Fallback to Web Push / PeriodicSync / active check
            }
            continue;
          }

          if (now >= entry.triggerMs && now < entry.windowEndMs) {
            const alreadyFired = await hasNotified(db, entry.alertKey);
            if (!alreadyFired) {
              await markNotified(db, entry.alertKey);
              await self.registration.showNotification(entry.title, baseOptions);
            }
            continue;
          }

          // Catch-up for tasks whose alarm passed while device was off/closed (within 2h grace window)
          if (
            includeMissedSummary &&
            now >= entry.windowEndMs &&
            now - entry.triggerMs <= DEFAULT_MISSED_GRACE_MS
          ) {
            const alreadyFired = await hasNotified(db, entry.alertKey);
            if (!alreadyFired) {
              await markNotified(db, entry.alertKey);
              missedLabels.push(entry.shortLabel);
              if (!firstMissed) {
                firstMissed = { dateKey, rowId: row.id };
              }
            }
          }
        }
      }
    }

    if (missedLabels.length > 0) {
      const preview = missedLabels.slice(0, 3).join(', ');
      const extra = missedLabels.length > 3 ? ` +${missedLabels.length - 3} more` : '';
      const summaryOptions: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
        body: `${preview}${extra}`,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: `daysheet-missed:${formatLocalDateKey(todayDate)}`,
        requireInteraction: true,
        renotify: true,
        vibrate: [400, 120, 400],
        data: {
          url: firstMissed ? buildSafeTaskUrl(firstMissed.dateKey, firstMissed.rowId) : '/',
          dateKey: firstMissed?.dateKey,
          rowId: firstMissed?.rowId,
        },
      };
      await self.registration.showNotification(
        `Missed While Device Was Off (${missedLabels.length})`,
        summaryOptions
      );
    }
  } catch {
    // Ignore background storage errors gracefully
  } finally {
    db?.close();
  }
}

function fetchWithTimeout(request: Request, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(request, { signal: controller.signal }).finally(() => {
    clearTimeout(timerId);
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          CORE_ASSETS.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('daygrid-') && key !== CACHE_NAME)
            .map((staleKey) => caches.delete(staleKey))
        )
      )
      .then(() => self.clients.claim())
      .then(() => syncBackgroundNotifications(undefined, undefined, undefined, true))
  );
});

// Network-First (3s timeout) for HTML navigations, Stale-While-Revalidate for /assets/*, NEVER cache /api/*
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/sw.js') return;

  const acceptHeader = request.headers.get('accept') || '';
  const isHtmlNavigation =
    request.mode === 'navigate' || acceptHeader.includes('text/html');

  if (isHtmlNavigation) {
    event.respondWith(
      fetchWithTimeout(new Request(request, { cache: 'no-store' }), NAV_NETWORK_TIMEOUT_MS)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match('/index.html');
          return cached || (await caches.match('/')) || Response.error();
        })
    );
    return;
  }

  // Hashed static assets (/assets/*): Stale-While-Revalidate for instant offline + seamless updates
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response.ok && response.type === 'basic') {
              void cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => cached || Response.error());
        return cached || networkPromise;
      })
    );
    return;
  }

  // Other static files (manifest, icons): Network-First with cache fallback
  event.respondWith(
    fetchWithTimeout(request, NAV_NETWORK_TIMEOUT_MS)
      .then((response) => {
        if (response.ok && response.type === 'basic') {
          const clone = response.clone();
          void caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        return cached || Response.error();
      })
  );
});

// Server-driven Web Push (VAPID): wakes the Service Worker even when all tabs/Chrome are closed
self.addEventListener('push', (event) => {
  const handlePush = async () => {
    let payload: SWPushPayload & { tag?: string } = {
      title: 'DayGrid Reminder',
      body: 'You have a pending task!',
      url: '/',
    };
    if (event.data) {
      try {
        payload = { ...payload, ...(event.data.json() as SWPushPayload & { tag?: string }) };
      } catch {
        const rawText = event.data.text();
        payload = {
          ...payload,
          type: 'DEVTOOLS_PUSH',
          title: 'DayGrid Reminder',
          body: rawText || 'You have a pending task!',
        };
      }
    }

    const isTaskAlarm = payload.type === 'TASK_ALARM' && Boolean(payload.alertKey);

    if (isTaskAlarm && payload.alertKey) {
      let db: IDBDatabase | null = null;
      try {
        db = await openIDB();
        const alreadyFired = await hasNotified(db, payload.alertKey);
        if (alreadyFired) {
          db.close();
          return;
        }
        await markNotified(db, payload.alertKey);
      } catch {
        // Proceed to show notification even if IDB read fails
      } finally {
        db?.close();
      }
    }

    const title = payload.title || 'DayGrid Reminder';
    const body = payload.body || 'You have a pending task!';
    const safeUrl =
      typeof payload.url === 'string' && payload.url.startsWith('/')
        ? payload.url
        : buildSafeTaskUrl(payload.dateKey, payload.rowId);
    const hasTaskTarget = Boolean(payload.dateKey && payload.rowId);
    const isCelebration = payload.type === 'COMPLETION_CELEBRATION';

    const options: NotificationOptions & {
      vibrate?: number[];
      renotify?: boolean;
      silent?: boolean;
      actions?: Array<{ action: string; title: string }>;
    } = {
      body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag:
        payload.tag ||
        (isCelebration
          ? `daysheet-celebration:${payload.dateKey || 'today'}`
          : payload.alertKey
            ? `daysheet-alarm:${payload.alertKey}`
            : 'daygrid-reminder'),
      requireInteraction: !isCelebration,
      renotify: true,
      silent: false,
      vibrate: isCelebration ? [200, 100, 200, 100, 400] : [300, 100, 300, 100, 300],
      data: {
        url: safeUrl || '/',
        dateKey: payload.dateKey,
        rowId: payload.rowId,
        alertKey: payload.alertKey,
      },
      actions: hasTaskTarget
        ? [
            { action: 'open', title: 'Open DayGrid' },
            { action: 'mark-done', title: 'Mark Done' },
          ]
        : [{ action: 'open', title: 'Open DayGrid' }],
    };

    await self.registration.showNotification(title, options);
  };

  event.waitUntil(handlePush());
});

self.addEventListener('message', (event) => {
  const data = event.data as
    | {
        type?: string;
        leadMinutes?: number;
        notificationsEnabled?: boolean;
        endTimeAlarmEnabled?: boolean;
      }
    | undefined;
  if (!data) return;

  if (data.type === 'SYNC_SCHEDULES' || data.type === 'CHECK_DUE_NOW') {
    event.waitUntil(
      syncBackgroundNotifications(
        data.leadMinutes,
        data.notificationsEnabled,
        data.endTimeAlarmEnabled,
        false
      )
    );
  } else if (data.type === 'CHECK_MISSED_NOW') {
    event.waitUntil(
      syncBackgroundNotifications(
        data.leadMinutes,
        data.notificationsEnabled,
        data.endTimeAlarmEnabled,
        true
      )
    );
  }
});

// Periodic Background Sync fallback for installed PWAs when tab is closed
self.addEventListener('periodicsync', (event: Event) => {
  const syncEvent = event as ExtendableEvent & { tag?: string };
  if (syncEvent.tag === 'daysheet-alarm-check') {
    syncEvent.waitUntil(syncBackgroundNotifications(undefined, undefined, undefined, true));
  }
});

// Open or focus DayGrid directly to the triggered task when user taps a notification
self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const payload = (notification.data || {}) as {
    url?: string;
    dateKey?: string;
    rowId?: string;
  };
  notification.close();

  if (event.action === 'mark-done' && payload.dateKey && payload.rowId) {
    event.waitUntil(markTaskDoneInIDB(payload.dateKey, payload.rowId));
    return;
  }

  const targetUrl =
    typeof payload.url === 'string' && payload.url.startsWith('/')
      ? payload.url
      : buildSafeTaskUrl(payload.dateKey, payload.rowId);

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (windowClients) => {
        for (const client of windowClients) {
          if ('focus' in client) {
            await client.focus();
            if (payload.dateKey && payload.rowId) {
              client.postMessage({
                type: 'FOCUS_TASK',
                dateKey: payload.dateKey,
                rowId: payload.rowId,
              });
            }
            return client;
          }
        }
        return self.clients.openWindow(targetUrl || '/');
      })
  );
});
