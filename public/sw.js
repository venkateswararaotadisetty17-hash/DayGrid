/* DayGrid Service Worker — Installability (install/activate/fetch) + Web Push (push/notificationclick) */
const CACHE_NAME = 'daygrid-offline-v5';
const IDB_NAME = 'DaySheetOfflineDB';
const IDB_VERSION = 2;
const STORE_SCHEDULES = 'schedules';
const STORE_SETTINGS = 'settings';
const STORE_NOTIFIED = 'notified';
const STORE_RINGTONES = 'ringtones';
const DEFAULT_MISSED_GRACE_MS = 2 * 60 * 60 * 1000;

const CORE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
];

function openIDB() {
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

function formatLocalDateKey(dt) {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getTriggerEpochMs(dateKey, timeHHMM, leadMinutes) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(timeHHMM)) {
    return null;
  }
  const [y, m, d] = dateKey.split('-').map(Number);
  const [hh, mm] = timeHHMM.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0).getTime() - leadMinutes * 60000;
}

function format12h(hhmm) {
  const [hStr, mStr] = hhmm.split(':');
  const h24 = parseInt(hStr, 10);
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mStr} ${suffix}`;
}

function buildSafeTaskUrl(dateKey, rowId) {
  if (dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) && rowId && rowId.length <= 80) {
    return `/?date=${encodeURIComponent(dateKey)}&taskId=${encodeURIComponent(rowId)}`;
  }
  return '/';
}

function readDayFromIDB(db, dateKey) {
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_SCHEDULES, 'readonly');
    const req = tx.objectStore(STORE_SCHEDULES).get(dateKey);
    req.onsuccess = () => {
      const rec = req.result;
      resolve(Array.isArray(rec?.rows) ? rec.rows : []);
    };
    req.onerror = () => resolve([]);
  });
}

function readConfigFromIDB(db) {
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_SETTINGS, 'readonly');
    const req = tx.objectStore(STORE_SETTINGS).get('alarmConfig');
    req.onsuccess = () => {
      const rec = req.result;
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

function hasNotified(db, alertKey) {
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NOTIFIED, 'readonly');
    const req = tx.objectStore(STORE_NOTIFIED).get(alertKey);
    req.onsuccess = () => resolve(Boolean(req.result));
    req.onerror = () => resolve(false);
  });
}

function markNotified(db, alertKey) {
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NOTIFIED, 'readwrite');
    tx.objectStore(STORE_NOTIFIED).put({ alertKey, firedAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function markTaskDoneInIDB(dateKey, rowId) {
  try {
    const db = await openIDB();
    const rows = await readDayFromIDB(db, dateKey);
    const updated = rows.map((r) => (r.id === rowId ? { ...r, done: true } : r));
    await new Promise((resolve) => {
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
      await self.registration.showNotification('Congratulations! 🎉', {
        body: `You reached 100% daily completion! All ${updated.length} ${taskWord} finished today.`,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        tag: `daysheet-celebration:${dateKey}`,
        renotify: true,
        vibrate: [200, 100, 200, 100, 400],
        data: { url: '/', dateKey },
      });
    }
  } catch {
    // Non-fatal
  }
}

async function syncBackgroundNotifications(
  overrideLead,
  overrideEnabled,
  overrideEndTimeAlarm,
  includeMissedSummary = false
) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return;
  }

  let db = null;
  try {
    db = await openIDB();
    const config = await readConfigFromIDB(db);
    const leadMinutes = overrideLead ?? config.leadMinutes ?? 5;
    const enabled = overrideEnabled ?? config.notificationsEnabled;
    const endTimeAlarmEnabled = overrideEndTimeAlarm ?? config.endTimeAlarmEnabled ?? false;

    try {
      const existing = await self.registration.getNotifications({ includeTriggered: true });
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
      typeof self.TimestampTrigger === 'function' && 'showTrigger' in Notification.prototype;
    const missedLabels = [];
    let firstMissed = null;

    for (const dateKey of dateKeys) {
      const rows = await readDayFromIDB(db, dateKey);
      for (const row of rows) {
        if (row.done) continue;
        const scheduleEntries = [];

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
              windowEndMs: startTriggerMs + leadMinutes * 60000 + 60000,
              title: `Upcoming in ${leadMinutes} min: ${row.task || 'Scheduled Task'}`,
              body: bodyParts.join('\n'),
              shortLabel: `${row.task || 'Scheduled Task'} (${format12h(row.startTime)})`,
            });
          }
        }

        const wantsEndAlarm =
          Boolean(row.endTime) &&
          (typeof row.endTimeAlarm === 'boolean' ? row.endTimeAlarm : endTimeAlarmEnabled);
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
              windowEndMs: endTriggerMs + 60000,
              title: `End Time Reached: ${row.task || 'Scheduled Task'}`,
              body: bodyParts.join('\n'),
              shortLabel: `${row.task || 'Scheduled Task'} End (${format12h(row.endTime)})`,
            });
          }
        }

        for (const entry of scheduleEntries) {
          const deepLink = buildSafeTaskUrl(dateKey, row.id);
          const baseOptions = {
            body: entry.body,
            icon: '/icon-192.png',
            badge: '/icon-192.png',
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
              await self.registration.showNotification(entry.title, {
                ...baseOptions,
                showTrigger: new self.TimestampTrigger(entry.triggerMs),
              });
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
      await self.registration.showNotification(
        `Missed While Device Was Off (${missedLabels.length})`,
        {
          body: `${preview}${extra}`,
          icon: '/icon-192.png',
          badge: '/icon-192.png',
          tag: `daysheet-missed:${formatLocalDateKey(todayDate)}`,
          requireInteraction: true,
          renotify: true,
          vibrate: [400, 120, 400],
          data: {
            url: firstMissed ? buildSafeTaskUrl(firstMissed.dateKey, firstMissed.rowId) : '/',
            dateKey: firstMissed?.dateKey,
            rowId: firstMissed?.rowId,
          },
        }
      );
    }
  } catch {
    // Ignore background storage errors gracefully
  } finally {
    db?.close();
  }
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
          keys.filter((key) => key !== CACHE_NAME).map((staleKey) => caches.delete(staleKey))
        )
      )
      .then(() => self.clients.claim())
      .then(() => syncBackgroundNotifications(undefined, undefined, undefined, true))
  );
});

// Network-first with cache fallback for WebAPK standalone eligibility (bypasses /api/*)
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone));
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

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        return cached || Response.error();
      })
  );
});

// Server-driven Web Push (VAPID)
self.addEventListener('push', (event) => {
  const handlePush = async () => {
    let payload = {};
    if (event.data) {
      try {
        payload = event.data.json();
      } catch {
        const rawText = event.data.text();
        payload = {
          type: 'DEVTOOLS_PUSH',
          title: 'DayGrid Reminder',
          body: rawText || 'You have an upcoming scheduled task.',
        };
      }
    }

    const isTaskAlarm = payload.type === 'TASK_ALARM' && Boolean(payload.alertKey);

    if (isTaskAlarm && payload.alertKey) {
      let db = null;
      try {
        db = await openIDB();
        const alreadyFired = await hasNotified(db, payload.alertKey);
        if (alreadyFired) {
          db.close();
          return;
        }
        await markNotified(db, payload.alertKey);
      } catch {
        // Proceed even if IDB read fails
      } finally {
        db?.close();
      }
    }

    const title = payload.title || 'DayGrid Task Reminder';
    const body = payload.body || 'Open DayGrid to view your scheduled task.';
    const safeUrl = buildSafeTaskUrl(payload.dateKey, payload.rowId);
    const hasTaskTarget = Boolean(payload.dateKey && payload.rowId);
    const isCelebration = payload.type === 'COMPLETION_CELEBRATION';

    await self.registration.showNotification(title, {
      body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: isCelebration
        ? `daysheet-celebration:${payload.dateKey || 'today'}`
        : payload.alertKey
          ? `daysheet-alarm:${payload.alertKey}`
          : `daysheet-push:${Date.now()}`,
      requireInteraction: !isCelebration,
      renotify: true,
      vibrate: isCelebration ? [200, 100, 200, 100, 400] : [600, 150, 600, 150, 800],
      data: {
        url: safeUrl,
        dateKey: payload.dateKey,
        rowId: payload.rowId,
        alertKey: payload.alertKey,
      },
      actions: hasTaskTarget
        ? [
            { action: 'open', title: 'Open Task' },
            { action: 'mark-done', title: 'Mark Done' },
          ]
        : [{ action: 'open', title: 'Open DayGrid' }],
    });
  };

  event.waitUntil(handlePush());
});

self.addEventListener('message', (event) => {
  const data = event.data;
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

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'daysheet-alarm-check') {
    event.waitUntil(syncBackgroundNotifications(undefined, undefined, undefined, true));
  }
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const payload = notification.data || {};
  notification.close();

  if (event.action === 'mark-done' && payload.dateKey && payload.rowId) {
    event.waitUntil(markTaskDoneInIDB(payload.dateKey, payload.rowId));
    return;
  }

  const targetUrl = buildSafeTaskUrl(payload.dateKey, payload.rowId);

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
        return self.clients.openWindow(targetUrl);
      })
  );
});
