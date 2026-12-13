/* eslint-disable no-restricted-globals */

const BUILD_VERSION =
  typeof __DAYGRID_BUILD_VERSION__ !== 'undefined' ? __DAYGRID_BUILD_VERSION__ : 'v5';
const CACHE_NAME = `daygrid-offline-${BUILD_VERSION}`;
const DB_NAME = 'daygrid_notifications_db';
const DB_VERSION = 1;
const STORE_TASKS = 'scheduled_tasks';
const STORE_META = 'settings';

// VitePWA injectManifest replaces self.__WB_MANIFEST during `npm run build`
const WB_MANIFEST = self.__WB_MANIFEST || [];
const PRECACHE_URLS = Array.from(
  new Set([
    '/',
    '/index.html',
    '/manifest.webmanifest',
    '/icon-192.png',
    '/icon-512.png',
    ...WB_MANIFEST.map((entry) => (typeof entry === 'string' ? entry : entry.url)),
  ])
);

function resolveAppUrl(rawUrl = '/?ring=1') {
  try {
    const scopeUrl = new URL(self.registration?.scope || '/', self.location.origin);
    if (!rawUrl || rawUrl === '/?ring=1') {
      const target = new URL('./', scopeUrl);
      target.searchParams.set('ring', '1');
      return target.href;
    }
    if (/^https?:\/\//i.test(rawUrl)) {
      return rawUrl;
    }
    const cleanRel = rawUrl.startsWith('/') ? `.${rawUrl}` : rawUrl;
    return new URL(cleanRel, scopeUrl).href;
  } catch {
    return '/?ring=1';
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map((url) =>
            fetch(new Request(url, { cache: 'reload' }))
              .then((res) => (res.ok ? cache.put(url, res) : undefined))
              .catch(() => {})
          )
        )
      )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  const isNavigation =
    event.request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname === '/index.html';
  const isHashedAsset = url.pathname.startsWith('/assets/');

  event.respondWith(
    (async () => {
      if (isHashedAsset) {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        try {
          const fresh = await fetch(event.request);
          if (fresh.ok) {
            const cache = await caches.open(CACHE_NAME);
            cache.put(event.request, fresh.clone()).catch(() => {});
          }
          return fresh;
        } catch {
          return Response.error();
        }
      }

      if (isNavigation) {
        try {
          const fresh = await fetch(event.request, { cache: 'no-cache' });
          if (fresh.ok) {
            const cache = await caches.open(CACHE_NAME);
            cache.put(event.request, fresh.clone()).catch(() => {});
          }
          return fresh;
        } catch {
          const cached = await caches.match(event.request);
          if (cached) return cached;
          const fallback = await caches.match('/index.html');
          if (fallback) return fallback;
          return Response.error();
        }
      }

      try {
        const fresh = await fetch(event.request);
        if (fresh.ok) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(event.request, fresh.clone()).catch(() => {});
        }
        return fresh;
      } catch {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        return Response.error();
      }
    })()
  );
});

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_TASKS)) {
        db.createObjectStore(STORE_TASKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAllScheduledTasks() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_TASKS, 'readonly');
    const req = tx.objectStore(STORE_TASKS).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function putScheduledTask(task) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_TASKS, 'readwrite');
    tx.objectStore(STORE_TASKS).put(task);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function checkAndFireDueNotifications() {
  const tasks = await getAllScheduledTasks();
  const now = Date.now();

  for (const task of tasks) {
    if (task.completed || task.notified || !task.triggerAt) continue;

    if (now >= task.triggerAt && now - task.triggerAt <= 60_000) {
      task.notified = true;
      await putScheduledTask(task);
      await showTaskNotification(task, false);
    }
  }
}

async function showTaskNotification(task, useTrigger = false) {
  const isPreAlarm = task.leadMinutes > 0;
  const title = isPreAlarm
    ? `Pre-Alarm (${task.leadMinutes}m before ${task.startTime}) · ${task.title || 'Scheduled Task'}`
    : `Starts Now (${task.startTime}) · ${task.title || 'Scheduled Task'}`;
  const body = task.reason
    ? `Why: ${task.reason}`
    : isPreAlarm
      ? `Starts in ${task.leadMinutes} minutes — get ready now.`
      : 'Your scheduled task starts right now.';

  const resolvedTaskId = task.taskId || task.id;
  const options = {
    body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: `daygrid-task-${task.id}`,
    renotify: true,
    requireInteraction: true,
    silent: false,
    vibrate: [500, 250, 500, 250, 500, 250, 500],
    data: {
      url: '/?ring=1',
      alarmId: resolvedTaskId,
      taskId: resolvedTaskId,
      dateKey: task.dateKey,
      soundMode: task.soundMode,
      startTime: task.startTime,
      title: task.title,
      reason: task.reason,
      leadMinutes: task.leadMinutes,
    },
    actions: [
      { action: 'stop_alarm', title: 'Stop Alarm' },
      { action: 'mark_done', title: 'Mark Done' },
    ],
  };

  if (useTrigger && 'showTrigger' in Notification.prototype && typeof TimestampTrigger !== 'undefined') {
    options.showTrigger = new TimestampTrigger(task.triggerAt);
  }

  await self.registration.showNotification(title, options);
}

async function scheduleAllTriggers(tasks) {
  const existing = await self.registration.getNotifications({ includeTriggered: true }).catch(() => []);
  existing.forEach((n) => {
    if (n.tag && n.tag.startsWith('daygrid-task-')) n.close();
  });

  const now = Date.now();
  const supportsTimestampTrigger =
    'showTrigger' in Notification.prototype && typeof TimestampTrigger !== 'undefined';

  if (!supportsTimestampTrigger) return;

  for (const task of tasks) {
    if (!task.completed && !task.notified && task.triggerAt && task.triggerAt > now) {
      await showTaskNotification(task, true).catch(() => {});
    }
  }
}

/**
 * Web Push handler — wakes the Service Worker even when DayGrid is closed
 * and displays a high-priority lock-screen notification.
 */
self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let payload = {};
      if (event.data) {
        try {
          payload = event.data.json();
        } catch {
          const text = await Promise.resolve(event.data.text()).catch(() => '');
          payload = {
            title: 'DayGrid Alarm',
            body: text || 'Your scheduled task alarm is ringing!',
            url: '/?ring=1',
          };
        }
      }

      const title = payload.title || 'DayGrid Alarm';
      const body = payload.body || 'Time for your scheduled task!';
      const url = payload.url || '/?ring=1';
      const alarmId = payload.alarmId || payload.alertKey || null;

      await self.registration.showNotification(title, {
        body,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        tag: 'daygrid-alarm',
        renotify: true,
        requireInteraction: true,
        silent: false,
        vibrate: [500, 250, 500, 250, 500, 250, 500],
        data: {
          url,
          alarmId,
          title,
          body,
          dateKey: payload.dateKey || null,
          rowId: payload.rowId || null,
          startTime: payload.startTime || '',
          reason: payload.reason || '',
          leadMinutes: typeof payload.leadMinutes === 'number' ? payload.leadMinutes : 0,
          alarmType: payload.alarmType || 'start',
        },
        actions: [
          { action: 'open_alarm', title: 'Open & Ring' },
          ...(payload.dateKey && (payload.rowId || payload.taskId)
            ? [{ action: 'mark_done', title: 'Mark Done' }]
            : []),
        ],
      });
    })()
  );
});

self.addEventListener('message', (event) => {
  const msg = event.data || {};
  if (msg.type === 'SYNC_TASKS') {
    event.waitUntil(scheduleAllTriggers(msg.tasks || []));
  } else if (msg.type === 'CHECK_DUE_NOW') {
    event.waitUntil(checkAndFireDueNotifications());
  } else if (msg.type === 'SHOW_IMMEDIATE' && msg.task) {
    event.waitUntil(showTaskNotification(msg.task, false));
  } else if (msg.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'daygrid-check-reminders') {
    event.waitUntil(checkAndFireDueNotifications());
  }
});

self.addEventListener('notificationclick', (event) => {
  const action = event.action;
  const data = event.notification.data || {};
  const notifTitle = event.notification.title || data.title || 'DayGrid Alarm';
  const notifBody = event.notification.body || data.body || '';
  event.notification.close();

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      if (action === 'stop_alarm') {
        windowClients.forEach((client) => client.postMessage({ type: 'STOP_ALARM' }));
        return;
      }

      const resolvedTaskId = data.taskId || data.rowId;
      if (action === 'mark_done' && resolvedTaskId) {
        if (windowClients.length > 0) {
          windowClients.forEach((client) =>
            client.postMessage({
              type: 'MARK_TASK_DONE',
              taskId: resolvedTaskId,
              dateKey: data.dateKey,
            })
          );
          return;
        }
      }

      const ringPayload = {
        type: 'TRIGGER_ALARM_RING',
        alarm: {
          id: data.alarmId || resolvedTaskId || 'push-alarm',
          dateKey: data.dateKey || '',
          startTime: data.startTime || '',
          title: notifTitle,
          reason: data.reason || notifBody,
          leadMinutes: typeof data.leadMinutes === 'number' ? data.leadMinutes : 0,
          stage: data.leadMinutes > 0 ? 'pre_alarm' : 'exact_start',
          soundMode: data.soundMode || 'LOUD_ALARM',
          fromPush: true,
        },
      };

      // Focus an existing DayGrid tab and trigger the alarm ring overlay + siren
      for (const client of windowClients) {
        if ('focus' in client) {
          await client.focus();
          client.postMessage(ringPayload);
          if (resolvedTaskId && data.dateKey) {
            client.postMessage({
              type: 'FOCUS_TASK',
              taskId: resolvedTaskId,
              dateKey: data.dateKey,
            });
          }
          return;
        }
      }

      // App was completely closed — open DayGrid at /?ring=1
      if (self.clients.openWindow) {
        const targetUrl = resolveAppUrl(data.url || '/?ring=1');
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});
